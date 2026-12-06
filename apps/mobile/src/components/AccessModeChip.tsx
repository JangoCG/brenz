import type { AccessMode } from "@brenz/protocol";
import { IconLockOpen, IconPencilCheck, IconShieldLock } from "@tabler/icons-react-native";
import { Pressable } from "react-native";
import { useColors } from "../theme";
import { AppText } from "./AppText";

const MODES: { value: AccessMode; label: string; icon: typeof IconShieldLock }[] = [
  { value: "supervised", label: "Ask first", icon: IconShieldLock },
  { value: "autoEdit", label: "Auto-edit", icon: IconPencilCheck },
  { value: "full", label: "Full access", icon: IconLockOpen },
];

/** Tap to cycle the access mode for the next prompt (same three modes as desktop). */
export function AccessModeChip({ value, onChange }: { value: AccessMode; onChange: (mode: AccessMode) => void }) {
  const c = useColors();
  const i = Math.max(0, MODES.findIndex((m) => m.value === value));
  const mode = MODES[i]!;
  const Icon = mode.icon;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Access: ${mode.label}. Tap to change.`}
      onPress={() => onChange(MODES[(i + 1) % MODES.length]!.value)}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, height: 28, borderRadius: 14, backgroundColor: value === "full" ? c.warning : c.groupedCard }}
    >
      <Icon size={14} color={value === "full" ? c.warningForeground : c.iconMuted} />
      <AppText size="2xs" style={{ color: value === "full" ? c.warningForeground : c.foregroundSecondary }}>
        {mode.label}
      </AppText>
    </Pressable>
  );
}
