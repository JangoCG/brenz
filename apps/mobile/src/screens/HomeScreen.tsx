// Home list modelled on T3 Code's HomeScreen (MIT, Copyright (c) 2026 T3 Tools Inc.):
// one list of threads across all runners, newest activity first, with a search field.
import { IconPencilPlus, IconSearch, IconServer2 } from "@tabler/icons-react-native";
import { useLayoutEffect, useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/AppText";
import { BrenzMark } from "../components/BrenzMark";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { IconButton } from "../components/IconButton";
import { StatusDot } from "../components/StatusDot";
import { formatRelative, useNow } from "../lib/relativeTime";
import { TERMS } from "../lib/terms";
import type { ScreenProps } from "../navigation";
import { useRunnerSnapshots } from "../runners/RunnersProvider";
import { mergeThreads, runnerHealth, type ThreadRow } from "../runners/threadList";
import { fonts, text, useColors } from "../theme";

export function HomeScreen({ navigation }: ScreenProps<"Home">) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const snapshots = useRunnerSnapshots();
  const [query, setQuery] = useState("");
  const now = useNow();
  const rows = useMemo(() => mergeThreads(snapshots, query), [snapshots, query]);
  const unhealthy = snapshots.filter((s) => runnerHealth(s.state) !== "online");
  const anyReady = snapshots.some((s) => s.state.ready);

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <BrenzMark size={22} />
          <AppText size="lg" weight="bold">
            Brenz
          </AppText>
        </View>
      ),
      headerRight: () => (
        <View style={{ flexDirection: "row", gap: 4 }}>
          <IconButton icon={IconServer2} label={TERMS.Runners} onPress={() => navigation.navigate("Runners")} />
          {snapshots.length ? (
            <IconButton icon={IconPencilPlus} label="New thread" onPress={() => navigation.navigate("NewThread")} />
          ) : null}
        </View>
      ),
    });
  }, [navigation, snapshots.length]);

  if (snapshots.length === 0) {
    return (
      <View style={{ flex: 1, backgroundColor: c.screen, justifyContent: "center", paddingBottom: insets.bottom }}>
        <EmptyState
          icon={<BrenzMark size={56} />}
          title={`Connect a ${TERMS.runner}`}
          body={`Brenz runs your agents on your own computers. Open Brenz on your Mac (or run "brenz serve" on a server) and scan its pairing code.`}
        >
          <Button title="Scan pairing code" onPress={() => navigation.navigate("Scan")} />
          <Button title="Enter address manually" variant="secondary" onPress={() => navigation.navigate("AddRunner")} />
        </EmptyState>
      </View>
    );
  }

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: c.screen }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      data={rows}
      keyExtractor={(r) => r.key}
      refreshControl={<RefreshControl refreshing={false} onRefresh={() => {}} />}
      ListHeaderComponent={
        <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 4, gap: 10 }}>
          <View
            style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.groupedCard, borderRadius: 12, paddingHorizontal: 10, height: 38 }}
          >
            <IconSearch size={16} color={c.iconMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search threads"
              placeholderTextColor={c.placeholder}
              clearButtonMode="while-editing"
              style={[text.sm, { flex: 1, color: c.foreground, fontFamily: fonts.regular }]}
            />
          </View>
          {unhealthy.length ? (
            <Pressable onPress={() => navigation.navigate("Runners")}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                {unhealthy.map((s) => (
                  <View
                    key={s.id}
                    style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: c.groupedCard }}
                  >
                    <StatusDot status={runnerHealth(s.state)} size={7} />
                    <AppText size="2xs" tone="secondary">
                      {s.name}: {healthLabel(runnerHealth(s.state))}
                    </AppText>
                  </View>
                ))}
              </View>
            </Pressable>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        anyReady ? (
          <EmptyState
            title={query ? "No matching threads" : "No threads yet"}
            body={query ? undefined : "Start one here, or on your Mac. Threads from all your runners show up in this list."}
          >
            {query ? null : <Button title="New thread" onPress={() => navigation.navigate("NewThread")} />}
          </EmptyState>
        ) : (
          <EmptyState title={`Connecting to your ${TERMS.runners}…`} />
        )
      }
      ItemSeparatorComponent={() => <View style={{ height: 1, backgroundColor: c.separator, marginLeft: 36 }} />}
      renderItem={({ item }) => (
        <ThreadListRow row={item} now={now} onPress={() => navigation.navigate("Thread", { runnerId: item.runnerId, threadId: item.thread.id })} />
      )}
    />
  );
}

function healthLabel(h: ReturnType<typeof runnerHealth>) {
  return { online: "online", connecting: "connecting…", offline: "offline", error: "error" }[h];
}

function ThreadListRow({ row, now, onPress }: { row: ThreadRow; now: number; onPress: () => void }) {
  const c = useColors();
  const { thread } = row;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12, backgroundColor: pressed ? c.groupedCard : "transparent" })}
    >
      <View style={{ width: 8, alignItems: "center" }}>
        <StatusDot status={thread.status} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText weight="medium" numberOfLines={1}>
          {thread.title}
        </AppText>
        <AppText size="xs" tone="secondary" numberOfLines={1}>
          {[row.project?.name, thread.workspace.branch, row.runnerName].filter(Boolean).join(" · ")}
        </AppText>
      </View>
      {thread.pendingApprovals ? (
        <View style={{ backgroundColor: c.warning, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
          <AppText size="2xs" weight="medium" style={{ color: c.warningForeground }}>
            Needs approval
          </AppText>
        </View>
      ) : (
        <AppText size="2xs" tone="tertiary">
          {thread.status === "running" ? "working" : formatRelative(thread.updatedAt, now)}
        </AppText>
      )}
    </Pressable>
  );
}
