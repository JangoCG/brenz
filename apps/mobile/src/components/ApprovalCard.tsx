// Modelled on T3 Code's PendingApprovalCard (MIT, Copyright (c) 2026 T3 Tools Inc.).
import type { TimelineItem } from "@brenz/client";
import type { ApprovalDecision } from "@brenz/protocol";
import { IconShieldCheck } from "@tabler/icons-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useColors } from "../theme";
import { AppText } from "./AppText";

type Approval = Extract<TimelineItem, { kind: "approval" }>;

const statusLabel: Record<Exclude<Approval["status"], "pending">, string> = {
  accept: "Allowed",
  acceptForSession: "Allowed for this thread",
  decline: "Declined",
  cancel: "Declined and stopped",
  expired: "Expired",
};

export function ApprovalCard({ approval, onRespond }: { approval: Approval; onRespond?: (decision: ApprovalDecision) => Promise<void> }) {
  const c = useColors();
  const [busy, setBusy] = useState<ApprovalDecision | null>(null);

  async function respond(decision: ApprovalDecision) {
    if (!onRespond || busy) return;
    setBusy(decision);
    try {
      await onRespond(decision);
    } finally {
      setBusy(null);
    }
  }

  if (approval.status !== "pending")
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 4 }}>
        <IconShieldCheck size={15} color={c.iconMuted} />
        <AppText size="xs" tone="secondary" numberOfLines={1} style={{ flex: 1 }}>
          {approval.title}
        </AppText>
        <AppText size="2xs" tone="tertiary">
          {statusLabel[approval.status]}
        </AppText>
      </View>
    );

  return (
    <View style={{ borderRadius: 16, borderWidth: 1, borderColor: c.warningForeground + "55", backgroundColor: c.warning, padding: 12, gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <IconShieldCheck size={17} color={c.warningForeground} />
        <AppText size="sm" weight="bold" style={{ flex: 1, color: c.warningForeground }}>
          {approval.approvalKind === "command" ? "Run command?" : approval.approvalKind === "fileChange" ? "Edit files?" : "Allow?"}
        </AppText>
      </View>
      <AppText size="sm" weight="medium">
        {approval.title}
      </AppText>
      {approval.reason ? (
        <AppText size="xs" tone="secondary">
          {approval.reason}
        </AppText>
      ) : null}
      {approval.detail ? (
        <ScrollView style={{ maxHeight: 180, backgroundColor: c.codeBackground, borderRadius: 10 }} contentContainerStyle={{ padding: 10 }}>
          <AppText size="2xs" mono selectable>
            {approval.detail}
          </AppText>
        </ScrollView>
      ) : null}
      {onRespond ? (
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Choice label="Allow" onPress={() => void respond("accept")} busy={busy === "accept"} prominent />
          <Choice label="Always in thread" onPress={() => void respond("acceptForSession")} busy={busy === "acceptForSession"} />
          <Choice label="Decline" onPress={() => void respond("decline")} busy={busy === "decline"} />
        </View>
      ) : null}
    </View>
  );
}

function Choice({ label, onPress, prominent, busy }: { label: string; onPress: () => void; prominent?: boolean; busy?: boolean }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={busy}
      style={({ pressed }) => ({
        paddingHorizontal: 14,
        height: 34,
        borderRadius: 17,
        justifyContent: "center",
        backgroundColor: prominent ? c.prominentAction : c.card,
        borderWidth: prominent ? 0 : 1,
        borderColor: c.border,
        opacity: busy ? 0.5 : pressed ? 0.7 : 1,
      })}
    >
      <AppText size="sm" weight="medium" style={{ color: prominent ? c.prominentActionForeground : c.foreground }}>
        {label}
      </AppText>
    </Pressable>
  );
}
