import { IconPlus, IconTrash } from "@tabler/icons-react-native";
import { useLayoutEffect } from "react";
import { Alert, FlatList, Platform, View } from "react-native";
import { AppText } from "../components/AppText";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { IconButton } from "../components/IconButton";
import { StatusDot } from "../components/StatusDot";
import { TERMS } from "../lib/terms";
import type { ScreenProps } from "../navigation";
import type { Runner } from "../runners/registry";
import { useClientState, useRegistry, useRunners } from "../runners/RunnersProvider";
import { runnerHealth } from "../runners/threadList";
import { useColors } from "../theme";

export function RunnersScreen({ navigation }: ScreenProps<"Runners">) {
  const c = useColors();
  const runners = useRunners();
  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () => <IconButton icon={IconPlus} label={`Add ${TERMS.runner}`} onPress={() => navigation.navigate("Scan")} />,
    });
  }, [navigation]);
  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.screen }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ padding: 16, gap: 10 }}
      data={runners}
      keyExtractor={(r) => r.id}
      renderItem={({ item }) => <RunnerCard runner={item} />}
      ListEmptyComponent={<EmptyState title={`No ${TERMS.runners} yet`} />}
      ListFooterComponent={
        <View style={{ gap: 10, paddingTop: 12 }}>
          <Button title="Scan pairing code" onPress={() => navigation.navigate("Scan")} />
          <Button title="Enter address manually" variant="secondary" onPress={() => navigation.navigate("AddRunner")} />
          <AppText size="xs" tone="secondary" style={{ paddingTop: 6 }}>
            A {TERMS.runner} is a computer that runs your agents: your Mac with the Brenz app, or a server with "brenz serve". The phone connects to it directly, for example over Tailscale. Agents keep running there when you close the app.
          </AppText>
        </View>
      }
    />
  );
}

function RunnerCard({ runner }: { runner: Runner }) {
  const c = useColors();
  const registry = useRegistry();
  const state = useClientState(runner.client);
  const health = runnerHealth(state);
  const running = state.threads.filter((t) => t.status === "running").length;

  function remove() {
    const doRemove = () => void registry.remove(runner.id);
    if (Platform.OS === "web") return doRemove();
    Alert.alert(`Remove ${runner.name}?`, "The runner and its threads stay as they are. You can pair again later.", [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: doRemove },
    ]);
  }

  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: 16, backgroundColor: c.card, borderWidth: 1, borderColor: c.border }}>
      <StatusDot status={health} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText weight="bold">{runner.name}</AppText>
        <AppText size="2xs" tone="tertiary" numberOfLines={1} mono>
          {runner.url}
        </AppText>
        <AppText size="xs" tone={health === "error" ? "danger" : "secondary"}>
          {health === "online"
            ? `${state.projects.length} projects · ${state.threads.length} threads${running ? ` · ${running} working` : ""} · v${state.server?.version}`
            : health === "error"
              ? state.error
              : health === "connecting"
                ? "Connecting…"
                : "Offline. Retrying in the background."}
        </AppText>
      </View>
      <IconButton icon={IconTrash} label={`Remove ${runner.name}`} onPress={remove} color={c.iconMuted} />
    </View>
  );
}
