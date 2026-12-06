// Color tokens and type scale taken from T3 Code's mobile app (MIT, Copyright (c) 2026 T3 Tools Inc.),
// generated-uniwind-themes.css "light" and "dark" variants. Brand colors are Brenz's own.
import { Platform, useColorScheme } from "react-native";

const light = {
  screen: "#fcfcfc",
  card: "#ffffff",
  groupedCard: "#f4f4f5",
  foreground: "#27272a",
  foregroundSecondary: "#6f6f79",
  foregroundTertiary: "#71717b",
  border: "#e4e4e7",
  separator: "rgba(228, 228, 231, 0.55)",
  subtle: "#fafafa",
  primary: "#1b4ed8",
  primaryForeground: "#ffffff",
  prominentAction: "#27272a",
  prominentActionForeground: "#fcfcfc",
  warning: "#fcf4e8",
  warningForeground: "#bb4d00",
  danger: "#fcebec",
  dangerBorder: "rgba(251, 44, 54, 0.32)",
  dangerForeground: "#c10007",
  success: "#059669",
  input: "#ffffff",
  inputBorder: "#d4d4d8",
  placeholder: "#6f6f79",
  icon: "#27272a",
  iconMuted: "#71717b",
  header: "rgba(252, 252, 252, 0.97)",
  composerSurface: "rgba(244, 244, 245, 0.94)",
  composerBorder: "rgba(228, 228, 231, 0.8)",
  userBubble: "#efeff1",
  userBubbleForeground: "#27272a",
  codeBackground: "#f4f4f5",
  codeForeground: "#27272a",
  link: "#1b4ed8",
  chevron: "rgba(113, 113, 123, 0.42)",
  backdrop: "rgba(0, 0, 0, 0.22)",
};

const dark: typeof light = {
  screen: "#0a0a0a",
  card: "#111111",
  groupedCard: "#1a1b1b",
  foreground: "#f5f5f5",
  foregroundSecondary: "#838383",
  foregroundTertiary: "#818181",
  border: "#191919",
  separator: "rgba(40, 40, 40, 0.7)",
  subtle: "#111111",
  primary: "#346bf1",
  primaryForeground: "#ffffff",
  prominentAction: "#f5f5f5",
  prominentActionForeground: "#0a0a0a",
  warning: "#312108",
  warningForeground: "#ffb900",
  danger: "#301214",
  dangerBorder: "rgba(251, 65, 74, 0.32)",
  dangerForeground: "#ff6467",
  success: "#34d399",
  input: "#111111",
  inputBorder: "#262626",
  placeholder: "#838383",
  icon: "#f5f5f5",
  iconMuted: "#818181",
  header: "rgba(10, 10, 10, 0.97)",
  composerSurface: "rgba(26, 27, 27, 0.9)",
  composerBorder: "rgba(40, 40, 40, 0.8)",
  userBubble: "#161616",
  userBubbleForeground: "#f5f5f5",
  codeBackground: "#161616",
  codeForeground: "#f5f5f5",
  link: "#3b70f1",
  chevron: "rgba(129, 129, 129, 0.42)",
  backdrop: "rgba(0, 0, 0, 0.5)",
};

export type Colors = typeof light;
export const palettes = { light, dark };

/** Brenz brand (same artwork as desktop and landing page). */
export const brand = { deep: "#0f3d3e", river: "#7fd1b9", sand: "#f4efe6" };

export const fonts = {
  regular: "DMSans_400Regular",
  medium: "DMSans_500Medium",
  bold: "DMSans_700Bold",
  mono: Platform.select({ ios: "Menlo", android: "monospace", default: "ui-monospace, Menlo, monospace" }),
};

/** T3's type scale (global.css): [fontSize, lineHeight]. */
export const text = {
  "3xs": { fontSize: 11, lineHeight: 14 },
  "2xs": { fontSize: 12, lineHeight: 16 },
  xs: { fontSize: 13, lineHeight: 17 },
  sm: { fontSize: 14, lineHeight: 19 },
  base: { fontSize: 16, lineHeight: 23 },
  lg: { fontSize: 18, lineHeight: 23 },
  xl: { fontSize: 21, lineHeight: 28 },
  "2xl": { fontSize: 26, lineHeight: 32 },
} as const;

export function useColors(): Colors {
  return useColorScheme() === "dark" ? dark : light;
}
