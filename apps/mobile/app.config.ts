import type { ExpoConfig } from "expo/config";

// Brenz mobile. Forked from T3 Code's mobile app (MIT); T3 names, logos and icons are not used.
const variant = process.env.APP_VARIANT ?? "development";
const dev = variant === "development";

// Over-the-air updates via EAS Update, as in T3 Code: a store build takes JS updates published for
// its runtime version. With the "fingerprint" policy, the runtime version is a hash of the native
// project, so an OTA only reaches builds whose native code matches; a native change needs a new
// store build (the mobile-eas workflow builds one). Dev builds skip fingerprinting.
// EAS_PROJECT_ID comes from `eas init` (expo.dev project settings), see docs/releases.md.
const easProjectId = process.env.EAS_PROJECT_ID?.trim();
const runtimeVersionPolicy = (process.env.MOBILE_VERSION_POLICY ?? (dev ? "appVersion" : "fingerprint")) as "appVersion" | "fingerprint";

const config: ExpoConfig = {
  name: dev ? "Brenz Dev" : "Brenz",
  slug: "brenz",
  scheme: dev ? ["brenz", "brenz-dev"] : "brenz",
  version: process.env.BRENZ_MOBILE_VERSION ?? "0.0.1",
  runtimeVersion: { policy: runtimeVersionPolicy },
  updates: {
    enabled: Boolean(easProjectId) && process.env.BRENZ_MOBILE_UPDATES_ENABLED !== "0",
    ...(easProjectId ? { url: `https://u.expo.dev/${easProjectId}` } : {}),
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
  },
  ...(easProjectId ? { extra: { eas: { projectId: easProjectId } } } : {}),
  orientation: "portrait",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: dev ? "app.brenz.mobile.dev" : "app.brenz.mobile",
    supportsTablet: true,
    // Local release builds pass BUILD_NUMBER; EAS manages it remotely (eas.json appVersionSource).
    buildNumber: process.env.BUILD_NUMBER ?? "1",
    infoPlist: {
      // Only standard HTTPS/TLS from the OS, so no export compliance documents are needed.
      ITSAppUsesNonExemptEncryption: false,
      NSCameraUsageDescription: "Brenz uses the camera to scan the pairing code of your runner.",
      NSMicrophoneUsageDescription: "Brenz uses the microphone for dictating prompts. Speech is transcribed on this device.",
      NSSpeechRecognitionUsageDescription: "Brenz transcribes your dictated prompts on this device.",
      // Runners are reached over Tailscale or the LAN, usually as plain ws://.
      NSAppTransportSecurity: { NSAllowsArbitraryLoads: true, NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription: "Brenz connects to runners on your local network or tailnet.",
    },
  },
  android: {
    package: dev ? "app.brenz.mobile.dev" : "app.brenz.mobile",
    adaptiveIcon: { foregroundImage: "./assets/adaptive-icon.png", backgroundColor: "#0f3d3e" },
    permissions: ["android.permission.CAMERA", "android.permission.RECORD_AUDIO"],
    usesCleartextTraffic: true,
  } as ExpoConfig["android"],
  web: { favicon: "./assets/favicon.png" },
  plugins: [
    "expo-font",
    "expo-secure-store",
    ["expo-camera", { cameraPermission: "Brenz uses the camera to scan the pairing code of your runner.", recordAudioAndroid: false }],
    ["expo-audio", { microphonePermission: "Brenz uses the microphone for dictating prompts. Speech is transcribed on this device." }],
    ["expo-splash-screen", { image: "./assets/splash-icon.png", imageWidth: 160, resizeMode: "contain", backgroundColor: "#0f3d3e" }],
  ],
};

export default config;
