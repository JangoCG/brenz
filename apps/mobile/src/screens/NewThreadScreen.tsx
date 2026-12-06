import type { AccessMode, AgentKind, WorkspaceMode } from "@brenz/protocol";
import { AccessModeChip } from "../components/AccessModeChip";
import { IconFolder, IconGitBranch } from "@tabler/icons-react-native";
import { useEffect, useState } from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText } from "../components/AppText";
import { Composer } from "../components/Composer";
import { EmptyState } from "../components/EmptyState";
import { StatusDot } from "../components/StatusDot";
import { TERMS } from "../lib/terms";
import type { ScreenProps } from "../navigation";
import { useClientState, useRunners } from "../runners/RunnersProvider";
import { runnerHealth } from "../runners/threadList";
import { useColors } from "../theme";

/** Pick runner + project, type (or dictate) the first prompt. Like T3's NewTaskDraftScreen, much smaller. */
export function NewThreadScreen({ navigation, route }: ScreenProps<"NewThread">) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const runners = useRunners();
  const [runnerId, setRunnerId] = useState(route.params?.runnerId ?? runners[0]?.id);
  const runner = runners.find((r) => r.id === runnerId) ?? runners[0];
  if (!runner) return <EmptyState title={`No ${TERMS.runners} yet`} />;
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: c.screen }} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={100}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 18 }} keyboardShouldPersistTaps="handled">
        {runners.length > 1 ? (
          <Section title={TERMS.Runner}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {runners.map((r) => (
                <RunnerChip key={r.id} runner={r} selected={r.id === runner.id} onPress={() => setRunnerId(r.id)} />
              ))}
            </ScrollView>
          </Section>
        ) : null}
        <ProjectPicker key={runner.id} runner={runner} initialProjectId={route.params?.projectId} onCreated={(threadId) => navigation.replace("Thread", { runnerId: runner.id, threadId })} bottomInset={insets.bottom} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function RunnerChip({ runner, selected, onPress }: { runner: ReturnType<typeof useRunners>[number]; selected: boolean; onPress: () => void }) {
  const c = useColors();
  const state = useClientState(runner.client);
  return (
    <Pressable
      onPress={onPress}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 12, height: 34, borderRadius: 17, backgroundColor: selected ? c.prominentAction : c.groupedCard }}
    >
      <StatusDot status={runnerHealth(state)} size={7} />
      <AppText size="sm" weight="medium" style={{ color: selected ? c.prominentActionForeground : c.foreground }}>
        {runner.name}
      </AppText>
    </Pressable>
  );
}

function ProjectPicker({
  runner,
  initialProjectId,
  onCreated,
  bottomInset,
}: {
  runner: ReturnType<typeof useRunners>[number];
  initialProjectId?: string;
  onCreated: (threadId: string) => void;
  bottomInset: number;
}) {
  const c = useColors();
  const state = useClientState(runner.client);
  const [projectId, setProjectId] = useState(initialProjectId);
  const [mode, setMode] = useState<WorkspaceMode>("worktree");
  const [accessMode, setAccessMode] = useState<AccessMode>("supervised");
  const project = state.projects.find((p) => p.id === projectId);
  const agents = (state.server?.agents ?? []).filter((a) => a !== "demo" || project?.agent === "demo");
  const [agent, setAgent] = useState<AgentKind | undefined>(undefined);
  const chosenAgent = agent ?? project?.agent;
  useEffect(() => {
    if (!projectId && state.projects[0]) setProjectId(state.projects[0].id);
  }, [projectId, state.projects]);

  async function start(text: string) {
    if (!project) return false;
    try {
      const created = await runner.client.dispatch({ type: "thread.create", projectId: project.id, workspace: project.path ? mode : "local", agent: chosenAgent });
      if (!created.ok || !created.id) throw new Error(created.ok ? "No thread id" : created.error);
      const sent = await runner.client.dispatch({ type: "thread.sendMessage", threadId: created.id, text, accessMode });
      if (!sent.ok) throw new Error(sent.error);
      onCreated(created.id);
      return true;
    } catch (error) {
      Alert.alert("Couldn't start thread", error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  if (!state.ready) return <EmptyState title={state.error ?? `Connecting to ${runner.name}…`} />;
  if (state.projects.length === 0)
    return <EmptyState title="No projects on this runner" body="Add a project (a folder with a git repo) in the Brenz desktop app first." />;

  return (
    <>
      <Section title="Project">
        <View style={{ borderRadius: 14, backgroundColor: c.card, borderWidth: 1, borderColor: c.border, overflow: "hidden" }}>
          {state.projects.map((p, i) => (
            <Pressable
              key={p.id}
              onPress={() => setProjectId(p.id)}
              style={({ pressed }) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderTopWidth: i ? 1 : 0,
                borderColor: c.separator,
                backgroundColor: pressed ? c.groupedCard : "transparent",
              })}
            >
              <IconFolder size={18} color={p.id === projectId ? c.primary : c.iconMuted} />
              <View style={{ flex: 1 }}>
                <AppText weight={p.id === projectId ? "bold" : "regular"}>{p.name}</AppText>
                {p.path ? (
                  <AppText size="2xs" tone="tertiary" numberOfLines={1}>
                    {p.path}
                  </AppText>
                ) : null}
              </View>
              {p.id === projectId ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: c.primary }} /> : null}
            </Pressable>
          ))}
        </View>
      </Section>
      {agents.length > 1 ? (
        <Section title="Agent">
          <View style={{ flexDirection: "row", gap: 8 }}>
            {agents.map((a) => (
              <Pressable
                key={a}
                onPress={() => setAgent(a)}
                style={{ paddingHorizontal: 14, height: 34, borderRadius: 17, justifyContent: "center", backgroundColor: a === chosenAgent ? c.prominentAction : c.groupedCard }}
              >
                <AppText size="sm" weight="medium" style={{ color: a === chosenAgent ? c.prominentActionForeground : c.foreground }}>
                  {AGENT_LABELS[a] ?? a}
                </AppText>
              </Pressable>
            ))}
          </View>
        </Section>
      ) : null}
      <View style={{ paddingBottom: bottomInset }}>
        <Composer
          autoFocus
          onSend={start}
          placeholder="What should the agent do?"
          footer={
            <View style={{ flexDirection: "row", gap: 6 }}>
            <AccessModeChip value={accessMode} onChange={setAccessMode} />
            {project?.path ? (
              <Pressable
                onPress={() => setMode((m) => (m === "worktree" ? "local" : "worktree"))}
                style={{ flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 10, height: 28, borderRadius: 14, backgroundColor: c.groupedCard }}
              >
                <IconGitBranch size={14} color={c.iconMuted} />
                <AppText size="2xs" tone="secondary">
                  {mode === "worktree" ? "New worktree" : "Project folder"}
                </AppText>
              </Pressable>
            ) : null}
            </View>
          }
        />
      </View>
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ gap: 8 }}>
      <AppText size="2xs" tone="secondary" weight="medium" style={{ textTransform: "uppercase", letterSpacing: 0.6, paddingHorizontal: 4 }}>
        {title}
      </AppText>
      {children}
    </View>
  );
}

const AGENT_LABELS: Partial<Record<AgentKind, string>> = { claude: "Claude Code", codex: "Codex", demo: "Demo" };
