import { IconQrcode } from "@tabler/icons-react-native";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { AppText } from "../components/AppText";
import { Button } from "../components/Button";
import { TERMS } from "../lib/terms";
import type { ScreenProps } from "../navigation";
import { decodePairing, normalizeRunnerUrl } from "@brenz/protocol";
import { probeRunner } from "../runners/registry";
import { useRegistry } from "../runners/RunnersProvider";
import { fonts, text, useColors } from "../theme";

/**
 * Add a runner by address + token. Opened directly, from the QR scanner, or
 * from a brenz://pair?… link (params prefilled, connects right away).
 */
export function AddRunnerScreen({ navigation, route }: ScreenProps<"AddRunner">) {
  const c = useColors();
  const registry = useRegistry();
  const [url, setUrl] = useState(route.params?.url ?? "");
  const [token, setToken] = useState(route.params?.token ?? "");
  const [name, setName] = useState(route.params?.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect(input = { url, token, name }) {
    setError(null);
    const normalized = normalizeRunnerUrl(input.url);
    if (!normalized) return setError("That doesn't look like a valid address.");
    setBusy(true);
    try {
      await probeRunner(normalized, input.token.trim());
      await registry.add({ name: input.name.trim() || new URL(normalized).hostname, url: normalized, token: input.token.trim() });
      navigation.popToTop();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  // Arrived via pairing link or QR: connect without another tap.
  useEffect(() => {
    if (route.params?.url) void connect({ url: route.params.url, token: route.params.token ?? "", name: route.params.name ?? "" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.url, route.params?.token]);

  async function paste() {
    const value = await Clipboard.getStringAsync();
    const pairing = decodePairing(value);
    if (pairing) {
      setUrl(pairing.url);
      setToken(pairing.token);
      if (pairing.name) setName(pairing.name);
      void connect({ url: pairing.url, token: pairing.token, name: pairing.name ?? "" });
    } else setError("The clipboard doesn't contain a Brenz pairing link.");
  }

  const input = [text.base, { fontFamily: fonts.regular, color: c.foreground, backgroundColor: c.input, borderColor: c.inputBorder, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, height: 46 }];

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.screen }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
        <AppText size="sm" tone="secondary">
          Scan or paste the pairing link that the {TERMS.runner} prints. To get one, run this on the {TERMS.runner}:
        </AppText>
        <View style={{ backgroundColor: c.codeBackground, borderRadius: 10, padding: 12, borderWidth: 1, borderColor: c.border }}>
          <AppText size="xs" mono selectable>
            brenz pair
          </AppText>
        </View>
        <Field label="Address">
          <TextInput
            value={url}
            onChangeText={setUrl}
            placeholder="homebox (Tailscale name) or ws://100.64.0.5:4773/ws"
            placeholderTextColor={c.placeholder}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            style={input}
          />
        </Field>
        <Field label="Token">
          <TextInput
            value={token}
            onChangeText={setToken}
            placeholder="Printed by brenz serve"
            placeholderTextColor={c.placeholder}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
            style={input}
          />
        </Field>
        <Field label="Name (optional)">
          <TextInput value={name} onChangeText={setName} placeholder="Defaults to the host name" placeholderTextColor={c.placeholder} style={input} />
        </Field>
        {error ? (
          <View style={{ backgroundColor: c.danger, borderColor: c.dangerBorder, borderWidth: 1, borderRadius: 12, padding: 12 }}>
            <AppText size="sm" tone="danger">
              {error}
            </AppText>
          </View>
        ) : null}
        <Button title={busy ? "Connecting…" : "Connect"} loading={busy} disabled={!url.trim()} onPress={() => void connect()} />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Button title="Scan QR code" variant="secondary" style={{ flex: 1 }} onPress={() => navigation.navigate("Scan")} />
          <Button title="Paste link" variant="secondary" style={{ flex: 1 }} onPress={() => void paste()} />
        </View>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start", paddingTop: 4 }}>
          <IconQrcode size={16} color={c.iconMuted} />
          <AppText size="xs" tone="secondary" style={{ flex: 1 }}>
            Your phone connects straight to the {TERMS.runner}. Use Tailscale (both devices in the same tailnet) or any address the phone can reach. Tokens stay in the phone's keychain.
          </AppText>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 6 }}>
      <AppText size="xs" weight="medium" tone="secondary">
        {label}
      </AppText>
      {children}
    </View>
  );
}
