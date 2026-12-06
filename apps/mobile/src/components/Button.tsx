import { ActivityIndicator, Pressable, type StyleProp, type ViewStyle } from "react-native";
import { useColors } from "../theme";
import { AppText } from "./AppText";

export function Button({
  title,
  onPress,
  variant = "prominent",
  disabled,
  loading,
  style,
}: {
  title: string;
  onPress?: () => void;
  variant?: "prominent" | "secondary" | "danger";
  disabled?: boolean;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const bg = { prominent: c.prominentAction, secondary: c.groupedCard, danger: c.danger }[variant];
  const fg = { prominent: c.prominentActionForeground, secondary: c.foreground, danger: c.dangerForeground }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        {
          height: 48,
          borderRadius: 24,
          paddingHorizontal: 20,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: bg,
          opacity: disabled ? 0.4 : pressed ? 0.75 : 1,
        },
        style,
      ]}
    >
      {loading ? <ActivityIndicator color={fg} /> : <AppText weight="medium" style={{ color: fg }}>{title}</AppText>}
    </Pressable>
  );
}
