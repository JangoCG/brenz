import type { ExpoConfig } from "expo/config";

// Brenz mobile. Forked from T3 Code's mobile app (MIT); T3 names, logos and icons are not used.
const variant = process.env.APP_VARIANT ?? "development";
const dev = variant === "development";

const config: ExpoConfig = {
  name: dev ? "Brenz Dev" : "Brenz",
  slug: "brenz",
  scheme: dev ? ["brenz", "brenz-dev"] : "brenz",
  version: "0.0.1",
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
