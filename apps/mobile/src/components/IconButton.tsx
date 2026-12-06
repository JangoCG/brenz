import type { ComponentType } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "../theme";

type Icon = ComponentType<{ size?: number; color?: string; strokeWidth?: number }>;

/** Round icon button, T3 style (prominent = filled dark/light, plain = icon only). */
export function IconButton({
  icon: Icon,
  onPress,
  label,
  variant = "plain",
  size = 36,
  disabled,
  style,
  color,
}: {
  icon: Icon;
  onPress?: () => void;
  label: string;
  variant?: "plain" | "prominent" | "danger" | "tinted";
  size?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  color?: string;
}) {
  const c = useColors();
  const bg = { plain: "transparent", prominent: c.prominentAction, danger: c.dangerForeground, tinted: c.groupedCard }[variant];
  const fg = color ?? { plain: c.icon, prominent: c.prominentActionForeground, danger: "#fff", tinted: c.icon }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: bg,
          opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
        },
        style,
      ]}
    >
      <Icon size={Math.round(size * 0.5)} color={fg} strokeWidth={2} />
    </Pressable>
  );
}
