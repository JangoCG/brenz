import { type Token, type Tokens, lexer } from "marked";
import { memo, type ReactNode } from "react";
import { Linking, ScrollView, Text, View } from "react-native";
import { type Colors, fonts, text, useColors } from "../theme";

/**
 * Small Markdown renderer for assistant messages (marked's lexer -> RN Text).
 * T3 uses a patched native markdown view; this keeps the mobile app pure JS
 * until we need selection, math or syntax highlighting.
 */
export const Markdown = memo(function Markdown({ source }: { source: string }) {
  const c = useColors();
  const tokens = safeLex(source);
  return <View style={{ gap: 8 }}>{tokens.map((t, i) => block(t, i, c))}</View>;
});

function safeLex(source: string): Token[] {
  try {
    return lexer(source, { gfm: true });
  } catch {
    return [{ type: "paragraph", raw: source, text: source, tokens: [{ type: "text", raw: source, text: source }] } as Tokens.Paragraph];
  }
}

const body = { ...text.base, fontFamily: fonts.regular };

function block(token: Token, key: number, c: Colors): ReactNode {
  switch (token.type) {
    case "space":
      return null;
    case "heading": {
      const t = token as Tokens.Heading;
      const size = t.depth <= 1 ? text.xl : t.depth === 2 ? text.lg : text.base;
      return (
        <Text key={key} style={[size, { fontFamily: fonts.bold, color: c.foreground, marginTop: 4 }]}>
          {inline(t.tokens, c)}
        </Text>
      );
    }
    case "paragraph":
      return (
        <Text key={key} style={[body, { color: c.foreground }]} selectable>
          {inline((token as Tokens.Paragraph).tokens, c)}
        </Text>
      );
    case "code":
      return (
        <ScrollView
          key={key}
          horizontal
          style={{ backgroundColor: c.codeBackground, borderRadius: 10, borderWidth: 1, borderColor: c.border }}
          contentContainerStyle={{ padding: 12 }}
        >
          <Text selectable style={[text.xs, { fontFamily: fonts.mono, color: c.codeForeground }]}>
            {(token as Tokens.Code).text}
          </Text>
        </ScrollView>
      );
    case "blockquote":
      return (
        <View key={key} style={{ borderLeftWidth: 3, borderLeftColor: c.border, paddingLeft: 10, gap: 6 }}>
          {(token as Tokens.Blockquote).tokens.map((t, i) => block(t, i, c))}
        </View>
      );
    case "list": {
      const list = token as Tokens.List;
      const start = typeof list.start === "number" ? list.start : 1;
      return (
        <View key={key} style={{ gap: 4 }}>
          {list.items.map((item, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8, paddingRight: 8 }}>
              <Text style={[body, { color: c.foregroundSecondary, minWidth: 16 }]}>
                {item.task ? (item.checked ? "☑" : "☐") : list.ordered ? `${start + i}.` : "•"}
              </Text>
              <View style={{ flex: 1, gap: 4 }}>
                {item.tokens.map((t, j) =>
                  t.type === "text" ? (
                    <Text key={j} style={[body, { color: c.foreground }]}>
                      {inline((t as Tokens.Text).tokens ?? [t], c)}
                    </Text>
                  ) : (
                    block(t, j, c)
                  ),
                )}
              </View>
            </View>
          ))}
        </View>
      );
    }
    case "hr":
      return <View key={key} style={{ height: 1, backgroundColor: c.border, marginVertical: 4 }} />;
    case "table": {
      const table = token as Tokens.Table;
      return (
        <ScrollView key={key} horizontal>
          <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: 8 }}>
            {[table.header, ...table.rows].map((row, r) => (
              <View key={r} style={{ flexDirection: "row", borderTopWidth: r ? 1 : 0, borderColor: c.border }}>
                {row.map((cell, i) => (
                  <Text key={i} style={[text.sm, { width: 140, padding: 6, color: c.foreground, fontFamily: r ? fonts.regular : fonts.bold }]}>
                    {inline(cell.tokens, c)}
                  </Text>
                ))}
              </View>
            ))}
          </View>
        </ScrollView>
      );
    }
    default:
      return "text" in token && typeof token.text === "string" ? (
        <Text key={key} style={[body, { color: c.foreground }]}>
          {token.text}
        </Text>
      ) : null;
  }
}

function inline(tokens: Token[] | undefined, c: Colors): ReactNode[] {
  if (!tokens) return [];
  return tokens.map((t, i) => {
    switch (t.type) {
      case "strong":
        return (
          <Text key={i} style={{ fontFamily: fonts.bold }}>
            {inline((t as Tokens.Strong).tokens, c)}
          </Text>
        );
      case "em":
        return (
          <Text key={i} style={{ fontStyle: "italic" }}>
            {inline((t as Tokens.Em).tokens, c)}
          </Text>
        );
      case "del":
        return (
          <Text key={i} style={{ textDecorationLine: "line-through" }}>
            {inline((t as Tokens.Del).tokens, c)}
          </Text>
        );
      case "codespan":
        return (
          <Text key={i} style={{ fontFamily: fonts.mono, fontSize: 14, backgroundColor: c.codeBackground, color: c.codeForeground }}>
            {` ${decode((t as Tokens.Codespan).text)} `}
          </Text>
        );
      case "link": {
        const link = t as Tokens.Link;
        return (
          <Text key={i} style={{ color: c.link }} onPress={() => void Linking.openURL(link.href).catch(() => {})}>
            {inline(link.tokens, c)}
          </Text>
        );
      }
      case "br":
        return "\n";
      case "text":
        return "tokens" in t && t.tokens ? inline(t.tokens as Token[], c) : decode((t as Tokens.Text).text);
      case "escape":
        return (t as Tokens.Escape).text;
      default:
        return "text" in t && typeof t.text === "string" ? decode(t.text) : "";
    }
  });
}

function decode(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e] ?? _);
}
