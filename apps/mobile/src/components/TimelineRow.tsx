// Message layout follows T3 Code's ThreadFeed (MIT, Copyright (c) 2026 T3 Tools Inc.):
// user messages as right-aligned bubbles, assistant text full width, tool calls as compact rows.
import type { TimelineItem } from "@brenz/client";
import { IconAlertTriangle, IconCheck, IconChevronRight, IconTerminal2 } from "@tabler/icons-react-native";
import { memo, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { fonts, useColors } from "../theme";
import { AppText } from "./AppText";
import { Markdown } from "./Markdown";
import { ApprovalCard } from "./ApprovalCard";

export const TimelineRow = memo(function TimelineRow({ item }: { item: TimelineItem }) {
  const c = useColors();
  switch (item.kind) {
    case "user":
      return (
        <View style={{ alignItems: "flex-end", paddingLeft: 48 }}>
          <View style={{ backgroundColor: c.userBubble, borderRadius: 20, paddingHorizontal: 14, paddingVertical: 9 }}>
            <AppText selectable style={{ color: c.userBubbleForeground }}>
              {item.text}
            </AppText>
          </View>
        </View>
      );
    case "assistant":
      return (
        <View>
          <Markdown source={item.text || (item.streaming ? "…" : "")} />
        </View>
      );
    case "tool":
      return <ToolRow item={item} />;
    case "turn-end":
      return <TurnEnd item={item} />;
    case "approval":
      // Pending approvals are pinned above the composer; the feed shows the outcome.
      return item.status === "pending" ? null : <ApprovalCard approval={item} />;
  }
});

function ToolRow({ item }: { item: Extract<TimelineItem, { kind: "tool" }> }) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const Icon = item.status === "error" ? IconAlertTriangle : item.status === "done" ? IconCheck : null;
  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: c.card, overflow: "hidden" }}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 8, opacity: pressed ? 0.7 : 1 })}
      >
        <IconTerminal2 size={15} color={c.iconMuted} />
        <AppText size="xs" numberOfLines={1} style={{ flex: 1, fontFamily: fonts.mono }} tone="secondary">
          {item.title || item.name}
        </AppText>
        {Icon ? (
          <Icon size={15} color={item.status === "error" ? c.dangerForeground : c.success} />
        ) : (
          <ActivityIndicator size="small" color={c.iconMuted} />
        )}
        <View style={{ transform: [{ rotate: open ? "90deg" : "0deg" }] }}>
          <IconChevronRight size={14} color={c.chevron} />
        </View>
      </Pressable>
      {open && item.output ? (
        <View style={{ borderTopWidth: 1, borderColor: c.border, padding: 10, backgroundColor: c.codeBackground }}>
          <AppText size="2xs" mono selectable numberOfLines={40} style={{ color: c.codeForeground }}>
            {item.output}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

function TurnEnd({ item }: { item: Extract<TimelineItem, { kind: "turn-end" }> }) {
  const c = useColors();
  const parts: string[] = [];
  if (item.outcome === "interrupted") parts.push("Stopped");
  else if (item.outcome === "failed") parts.push("Failed");
  else parts.push("Done");
  if (item.durationMs) parts.push(formatDuration(item.durationMs));
  if (item.costUsd) parts.push(`$${item.costUsd.toFixed(2)}`);
  return (
    <View style={{ gap: 6 }}>
      {item.error ? (
        <View style={{ backgroundColor: c.danger, borderColor: c.dangerBorder, borderWidth: 1, borderRadius: 12, padding: 10 }}>
          <AppText size="sm" tone="danger" selectable>
            {item.error}
          </AppText>
        </View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ flex: 1, height: 1, backgroundColor: c.separator }} />
        <AppText size="3xs" tone="tertiary">
          {parts.join(" · ")}
        </AppText>
        <View style={{ flex: 1, height: 1, backgroundColor: c.separator }} />
      </View>
    </View>
  );
}

function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${s % 60}s`;
}
