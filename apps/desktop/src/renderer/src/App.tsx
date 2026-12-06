import { useEffect, useState } from "react";
import { decodePairing } from "@brenz/protocol";
import { desktop, isElectron } from "~/env";
import { cn } from "~/lib/utils";
import { AddRunnerDialog } from "./components/AddRunnerDialog";
import { ConnectPhoneDialog } from "./components/ConnectPhoneDialog";
import { AddProjectDialog } from "./components/AddProjectDialog";
import { BrenzMark } from "./components/BrenzLogo";
import { ChatView } from "./components/ChatView";
import { Sidebar } from "./components/Sidebar";
import { Button } from "./components/ui/button";
import { Spinner } from "./components/ui/spinner";
import type { Runner } from "./connection";
import { TERMS } from "~/lib/terms";
import { type Selection, useAllRunnerStates, useClientState, useRunners } from "./state";

const SELECTED_KEY = "brenz.selection";

function loadSelection(): Selection | null {
  try {
    return JSON.parse(localStorage.getItem(SELECTED_KEY) ?? "null") as Selection | null;
  } catch {
    return null;
  }
}

export function App() {
  const runners = useRunners();
  const readiness = useAllRunnerStates(runners, (s) => s.ready);
  const anyReady = readiness.some(Boolean);
  const [selection, setSelection] = useState<Selection | null>(loadSelection);
  const [addProjectOpen, setAddProjectOpen] = useState(false);
  const [addRunnerOpen, setAddRunnerOpen] = useState(false);
  const [connectPhoneOpen, setConnectPhoneOpen] = useState(false);
  const [pairingLink, setPairingLink] = useState<string | null>(null);
  const selectedRunner = runners.find((o) => o.id === selection?.runnerId) ?? null;

  // Opening a brenz://pair link (from `brenz serve`) fills in the "Connect runner" dialog.
  useEffect(
    () =>
      desktop?.onOpenUrl?.((url) => {
        if (!decodePairing(url)) return;
        setPairingLink(url);
        setAddRunnerOpen(true);
      }),
    [],
  );

  useEffect(() => {
    localStorage.setItem(SELECTED_KEY, JSON.stringify(selection));
  }, [selection]);

  async function newThread(runnerId: string, projectId: string) {
    const runner = runners.find((o) => o.id === runnerId);
    const result = await runner?.client.dispatch({ type: "thread.create", projectId });
    if (result?.ok && result.id) setSelection({ runnerId, threadId: result.id });
  }

  if (!anyReady) {
    const error = runners[0]?.client.getState().error;
    return (
      <div className={cn("flex h-dvh items-center justify-center gap-2 text-sm text-muted-foreground", isElectron && "drag-region")}>
        <Spinner className="size-4" />
        {error ? `Can't reach the Brenz ${TERMS.runner}: ${error}` : "Connecting…"}
      </div>
    );
  }

  return (
    <div className="flex h-dvh min-h-0">
      <Sidebar
        selection={selection}
        onSelect={setSelection}
        onNewThread={(runnerId, projectId) => void newThread(runnerId, projectId)}
        onAddProject={() => setAddProjectOpen(true)}
        onAddRunner={() => setAddRunnerOpen(true)}
        onConnectPhone={desktop?.remoteAccess ? () => setConnectPhoneOpen(true) : undefined}
      />
      {selectedRunner && selection ? (
        <SelectedThread runner={selectedRunner} threadId={selection.threadId} onAddProject={() => setAddProjectOpen(true)} />
      ) : (
        <DefaultSelection runners={runners} onSelect={setSelection} onAddProject={() => setAddProjectOpen(true)} />
      )}
      {runners.some((o) => o.kind === "demo") ? (
        <div className="fixed top-3 right-4 z-40 rounded-full border border-border bg-popover px-2.5 py-1 text-2xs text-muted-foreground">
          Browser demo · in-page server
        </div>
      ) : null}
      <AddProjectDialog
        open={addProjectOpen}
        onOpenChange={setAddProjectOpen}
        onCreated={(runnerId, projectId) => void newThread(runnerId, projectId)}
      />
      <ConnectPhoneDialog open={connectPhoneOpen} onOpenChange={setConnectPhoneOpen} />
      <AddRunnerDialog
        open={addRunnerOpen}
        pairingLink={pairingLink}
        onOpenChange={(open) => {
          setAddRunnerOpen(open);
          if (!open) setPairingLink(null);
        }}
      />
    </div>
  );
}

function SelectedThread({ runner, threadId, onAddProject }: { runner: Runner; threadId: string; onAddProject: () => void }) {
  const thread = useClientState(runner.client, (s) => s.threads.find((t) => t.id === threadId) ?? null);
  const project = useClientState(runner.client, (s) => (thread ? (s.projects.find((p) => p.id === thread.projectId) ?? null) : null));
  const status = useClientState(runner.client, (s) => s.status);
  return (
    <>
      {thread && project ? (
        <ChatView key={`${runner.id}:${thread.id}`} runner={runner} thread={thread} project={project} />
      ) : (
        <NoThread hasProjects onAddProject={onAddProject} />
      )}
      {status !== "open" ? (
        <div className="fixed right-4 bottom-4 z-50 flex items-center gap-2 rounded-full border border-border bg-popover px-3 py-1.5 text-xs text-muted-foreground shadow-md">
          <Spinner className="size-3.5" /> Reconnecting to {runner.name}…
        </div>
      ) : null}
    </>
  );
}

/** With nothing selected yet, jump to the newest thread on the first runner that has one. */
function DefaultSelection({
  runners,
  onSelect,
  onAddProject,
}: {
  runners: Runner[];
  onSelect: (s: Selection) => void;
  onAddProject: () => void;
}) {
  const threadLists = useAllRunnerStates(runners, (s) => s.threads);
  const projectCounts = useAllRunnerStates(runners, (s) => s.projects.length);
  useEffect(() => {
    for (const [i, threads] of threadLists.entries()) {
      const newest = [...threads].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      const runner = runners[i];
      if (newest && runner) return onSelect({ runnerId: runner.id, threadId: newest.id });
    }
  }, [threadLists, runners, onSelect]);
  return <NoThread hasProjects={projectCounts.some((n) => n > 0)} onAddProject={onAddProject} />;
}

function NoThread({ hasProjects, onAddProject }: { hasProjects: boolean; onAddProject: () => void }) {
  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-background">
      <header className={cn("h-(--workspace-topbar-height) shrink-0 border-b border-border", isElectron && "drag-region")} />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-8 text-center">
        <BrenzMark className="size-12" />
        <h2 className="text-xl font-semibold tracking-tight">{hasProjects ? "Pick a thread to continue" : "Welcome to Brenz"}</h2>
        <p className="max-w-sm text-sm text-muted-foreground">
          {hasProjects
            ? "Select a thread in the sidebar or start a new one."
            : "Add a repository folder and let an agent work on it. Everything runs on your own computers, no account needed."}
        </p>
        {hasProjects ? null : <Button onClick={onAddProject}>Add project</Button>}
      </div>
    </main>
  );
}
