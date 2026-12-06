import { projectThread } from "@brenz/client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, KeyboardAvoidingView, Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/AppText";
import { ApprovalCard } from "../components/ApprovalCard";
import { Composer } from "../components/Composer";
import { AccessModeChip } from "../components/AccessModeChip";
import type { AccessMode, ApprovalDecision } from "@brenz/protocol";
import { EmptyState } from "../components/EmptyState";
import { StatusDot } from "../components/StatusDot";
import { TimelineRow } from "../components/TimelineRow";
import type { ScreenProps } from "../navigation";
import { useClientState, useOpenThread, useRunner } from "../runners/RunnersProvider";
import { runnerHealth } from "../runners/threadList";
import { useColors } from "../theme";

export function ThreadScreen({ navigation, route }: ScreenProps<"Thread">) {
  const { runnerId, threadId } = route.params;
  const runner = useRunner(runnerId);
  if (!runner) return <EmptyState title="Runner removed" />;
  return <ThreadView runner={runner} threadId={threadId} navigation={navigation} />;
}

function ThreadView({
  runner,
  threadId,
  navigation,
}: {
  runner: NonNullable<ReturnType<typeof useRunner>>;
  threadId: string;
  navigation: ScreenProps<"Thread">["navigation"];
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const state = useClientState(runner.client);
  useOpenThread(runner.client, threadId);
  const thread = state.threads.find((t) => t.id === threadId);
  const project = state.projects.find((p) => p.id === thread?.projectId);
  const threadState = state.threadStates[threadId];
  const view = useMemo(() => projectThread(threadState?.events ?? []), [threadState?.events]);
  const running = thread?.status === "running" || view.activeTurn !== null;
  const health = runnerHealth(state);
  const list = useRef<FlatList>(null);
  const [accessMode, setAccessMode] = useState<AccessMode>("supervised");
  const pending = view.pendingApprovals[0];

  async function respond(requestId: string, decision: ApprovalDecision) {
    const result = await runner.client.dispatch({ type: "thread.respondApproval", threadId, requestId, decision });
    if (!result.ok) Alert.alert("Couldn't answer", result.error);
  }

  useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <View style={{ alignItems: "center", maxWidth: 240 }}>
          <AppText weight="bold" numberOfLines={1}>
            {thread?.title ?? "Thread"}
          </AppText>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
            <StatusDot status={health === "online" ? (thread?.status ?? "idle") : health} size={6} />
            <AppText size="3xs" tone="secondary" numberOfLines={1}>
              {[project?.name, thread?.workspace.branch, runner.name].filter(Boolean).join(" · ")}
            </AppText>
          </View>
        </View>
      ),
    });
  }, [navigation, thread?.title, thread?.status, thread?.workspace.branch, project?.name, runner.name, health]);

  // Keep the newest output in view while streaming.
  const count = view.items.length;
  const lastText = view.items.at(-1)?.kind === "assistant" ? (view.items.at(-1) as { text: string }).text.length : 0;
  useEffect(() => {
    if (count) requestAnimationFrame(() => list.current?.scrollToEnd({ animated: true }));
  }, [count, lastText]);

  async function send(text: string) {
    try {
      const result = await runner.client.dispatch({ type: "thread.sendMessage", threadId, text, accessMode });
      if (!result.ok) Alert.alert("Couldn't send", result.error);
      return result.ok;
    } catch (error) {
      Alert.alert("Couldn't send", error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: c.screen }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 100 : 0}
    >
      {health !== "online" ? (
        <View style={{ backgroundColor: c.warning, paddingHorizontal: 16, paddingVertical: 8 }}>
          <AppText size="xs" style={{ color: c.warningForeground }}>
            {health === "error" && state.error ? state.error : `${runner.name} is ${health === "connecting" ? "connecting…" : "offline"}. The agent keeps working there; this view catches up when it's back.`}
          </AppText>
        </View>
      ) : null}
      <FlatList
        ref={list}
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, gap: 14 }}
        data={view.items}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => <TimelineRow item={item} />}
        keyboardDismissMode="interactive"
        ListEmptyComponent={
          threadState?.loaded ? <EmptyState title="Nothing here yet" body="Send a prompt to start the agent." /> : <EmptyState title="Loading…" />
        }
        ListFooterComponent={
          running ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 }}>
              <StatusDot status="running" size={7} />
              <AppText size="xs" tone="secondary">
                Working…
              </AppText>
            </View>
          ) : undefined
        }
      />
      <View style={{ paddingHorizontal: 10, paddingTop: 6, paddingBottom: Math.max(insets.bottom, 10), gap: 8 }}>
        {pending ? <ApprovalCard key={pending.id} approval={pending} onRespond={(d) => respond(pending.id, d)} /> : null}
        <Composer
          footer={<AccessModeChip value={accessMode} onChange={setAccessMode} />}
          onSend={send}
          running={running}
          disabled={health !== "online"}
          onStop={() => void runner.client.dispatch({ type: "thread.interrupt", threadId })}
          placeholder={running ? "The agent is working. Stop it to change course." : "Reply to the agent…"}
        />
      </View>
    </KeyboardAvoidingView>
  );
}
