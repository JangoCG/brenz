import { Text, type TextProps } from "react-native";
import { fonts, text, useColors } from "../theme";

type Size = keyof typeof text;
type Tone = "default" | "secondary" | "tertiary" | "primary" | "danger" | "inverse";
type Weight = "regular" | "medium" | "bold";

/** T3's AppText: DM Sans, fixed type scale, semantic tones. */
export function AppText({
  size = "base",
  tone = "default",
  weight = "regular",
  mono,
  style,
  ...props
}: TextProps & { size?: Size; tone?: Tone; weight?: Weight; mono?: boolean }) {
  const c = useColors();
  const color = {
    default: c.foreground,
    secondary: c.foregroundSecondary,
    tertiary: c.foregroundTertiary,
    primary: c.primary,
    danger: c.dangerForeground,
    inverse: c.prominentActionForeground,
  }[tone];
  return (
    <Text
      {...props}
      style={[text[size], { color, fontFamily: mono ? fonts.mono : fonts[weight] }, style]}
    />
  );
}
