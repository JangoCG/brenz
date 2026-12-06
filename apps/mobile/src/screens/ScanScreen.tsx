import { CameraView, useCameraPermissions } from "expo-camera";
import { useRef, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/AppText";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import type { ScreenProps } from "../navigation";
import { decodePairing } from "@brenz/protocol";
import { useColors } from "../theme";

/** Scan the QR code that `brenz serve` or the desktop app shows. */
export function ScanScreen({ navigation }: ScreenProps<"Scan">) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [hint, setHint] = useState<string | null>(null);
  const handled = useRef(false);

  if (!permission) return <View style={{ flex: 1, backgroundColor: c.screen }} />;
  if (!permission.granted)
    return (
      <View style={{ flex: 1, backgroundColor: c.screen, justifyContent: "center" }}>
        <EmptyState title="Camera access" body="Brenz uses the camera only to read the pairing QR code.">
          <Button title="Allow camera" onPress={() => void requestPermission()} />
          <Button title="Enter address instead" variant="secondary" onPress={() => navigation.replace("AddRunner")} />
        </EmptyState>
      </View>
    );

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      <CameraView
        style={{ flex: 1 }}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={({ data }) => {
          if (handled.current) return;
          const pairing = decodePairing(data);
          if (!pairing) return setHint("That QR code isn't a Brenz pairing code.");
          handled.current = true;
          navigation.replace("AddRunner", { url: pairing.url, token: pairing.token, name: pairing.name });
        }}
      />
      <View style={{ position: "absolute", left: 0, right: 0, bottom: insets.bottom + 24, alignItems: "center", gap: 12, paddingHorizontal: 24 }}>
        <View style={{ backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 }}>
          <AppText size="sm" style={{ color: "#fff", textAlign: "center" }}>
            {hint ?? "Point the camera at the pairing code on your Mac or in the terminal."}
          </AppText>
        </View>
        <Button title="Enter address manually" variant="secondary" onPress={() => navigation.replace("AddRunner")} />
      </View>
    </View>
  );
}
