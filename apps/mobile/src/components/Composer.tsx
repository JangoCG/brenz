// Layout follows T3 Code's ThreadComposer (MIT, Copyright (c) 2026 T3 Tools Inc.):
// a rounded surface with the input on top and a toolbar row (mic, send/stop) below.
import { IconArrowUp, IconMicrophone, IconPlayerStopFilled, IconX } from "@tabler/icons-react-native";
import { useState } from "react";
import { ActivityIndicator, Pressable, TextInput, View } from "react-native";
import { fonts, text, useColors } from "../theme";
import { useDictation } from "../voice/useDictation";
import { AppText } from "./AppText";
import { IconButton } from "./IconButton";

export function Composer({
  onSend,
  onStop,
  running,
  disabled,
  placeholder = "Ask anything…",
  footer,
  autoFocus,
}: {
  onSend: (text: string) => Promise<boolean> | boolean;
  onStop?: () => void;
  running?: boolean;
  disabled?: boolean;
  placeholder?: string;
  footer?: React.ReactNode;
  autoFocus?: boolean;
}) {
  const c = useColors();
  const [value, setValue] = useState("");
  const [sending, setSending] = useState(false);
  const dictation = useDictation((spoken) => setValue((v) => (v.trim() ? `${v.trimEnd()} ${spoken}` : spoken)));
  const canSend = value.trim().length > 0 && !disabled && !running && !sending && dictation.state !== "recording";

  async function send() {
    if (!canSend) return;
    setSending(true);
    try {
      if (await onSend(value.trim())) setValue("");
    } finally {
      setSending(false);
    }
  }

  return (
    <View
      style={{
        backgroundColor: c.composerSurface,
        borderColor: c.composerBorder,
        borderWidth: 1,
        borderRadius: 24,
        paddingTop: 10,
        paddingHorizontal: 14,
        paddingBottom: 8,
        gap: 6,
      }}
    >
      {dictation.state === "recording" ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.dangerForeground }} />
          <AppText tone="secondary" style={{ flex: 1 }}>
            Listening… tap the mic to finish
          </AppText>
          <IconButton icon={IconX} label="Cancel dictation" onPress={() => void dictation.cancel()} size={30} />
        </View>
      ) : (
        <TextInput
          value={value}
          onChangeText={setValue}
          placeholder={dictation.state === "transcribing" ? "Transcribing…" : placeholder}
          placeholderTextColor={c.placeholder}
          multiline
          autoFocus={autoFocus}
          editable={!disabled}
          style={[text.base, { fontFamily: fonts.regular, color: c.foreground, maxHeight: 160, minHeight: 40, paddingVertical: 4 }]}
        />
      )}
      {dictation.error ? (
        <Pressable onPress={dictation.clearError}>
          <AppText size="2xs" tone="danger">
            {dictation.error}
          </AppText>
        </Pressable>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <View style={{ flex: 1, flexDirection: "row", alignItems: "center" }}>{footer}</View>
        {dictation.state === "transcribing" ? <ActivityIndicator color={c.iconMuted} /> : null}
        {dictation.state === "idle" || dictation.state === "recording" ? (
          <IconButton
            icon={IconMicrophone}
            label={dictation.state === "recording" ? "Finish dictation" : "Dictate"}
            variant={dictation.state === "recording" ? "danger" : "plain"}
            onPress={() => void (dictation.state === "recording" ? dictation.stop() : dictation.start())}
            size={34}
          />
        ) : null}
        {running ? (
          <IconButton icon={IconPlayerStopFilled} label="Stop agent" variant="prominent" onPress={onStop} size={34} />
        ) : (
          <IconButton icon={IconArrowUp} label="Send" variant="prominent" disabled={!canSend} onPress={() => void send()} size={34} />
        )}
      </View>
    </View>
  );
}
