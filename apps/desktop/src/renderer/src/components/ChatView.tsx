// Layout follows T3 Code's ChatView / ChatHeader / ChatComposer (MIT, Copyright (c) 2026 T3 Tools Inc.).
import { type BrenzClient, projectThread } from "@brenz/client";
import type { AccessMode, AgentKind, Project, Thread } from "@brenz/protocol";
import {
  ArrowUpIcon,
  CheckIcon,
  ChevronDownIcon,
  FileDiffIcon,
  FileEditIcon,
  GitPullRequestArrowIcon,
  FolderIcon,
  GitBranchIcon,
  LockIcon,
  LockOpenIcon,
  ServerIcon,
  SquareIcon,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
import type { Runner } from "../connection";
import { AGENT_HINT, AGENT_LABEL, agentsFor } from "~/lib/agents";
import { useClientState, useOpenThread, useThreadEvents } from "../state";
import { BrenzMark } from "./BrenzLogo";
import { type ApprovalItem, ApprovalPanel } from "./ApprovalPanel";
import { ComposerSurface, composerMainSurfaceClassName } from "./ComposerSurface";
import { DiffPanel } from "./DiffPanel";
import { Timeline } from "./Timeline";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import { Kbd } from "./ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";

export function ChatView({ runner, thread, project }: { runner: Runner; thread: Thread; project: Project }) {
  useOpenThread(runner.client, thread.id);
  const events = useThreadEvents(runner.client, thread.id);
  const view = useMemo(() => projectThread(events), [events]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  // Follow new output while the user is at the bottom (like a terminal).
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [view]);
  useEffect(() => {
    stickToBottom.current = true;
  }, [thread.id]);
  const canDiff = Boolean(thread.workspace.path);
  const [diffOpen, setDiffOpenState] = useState(() => localStorage.getItem(DIFF_OPEN_KEY) === "1");
  const setDiffOpen = (open: boolean) => {
    setDiffOpenState(open);
    localStorage.setItem(DIFF_OPEN_KEY, open ? "1" : "0");
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1">
    <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background">
      <ChatHeader
        runner={runner}
        thread={thread}
        project={project}
        diff={canDiff ? { open: diffOpen, toggle: () => setDiffOpen(!diffOpen) } : null}
      />
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {view.items.length === 0 ? (
          <EmptyThread project={project} />
        ) : (
          <Timeline items={view.items} activeTurnStartedAt={view.activeTurn?.startedAt ?? null} />
        )}
      </div>
      <Composer
        client={runner.client}
        thread={thread}
        project={project}
        running={thread.status === "running" || view.activeTurn !== null}
        approvals={view.pendingApprovals}
        started={events.some((e) => e.type === "turn.started")}
      />
    </main>
    {canDiff && diffOpen ? <DiffPanel client={runner.client} thread={thread} onClose={() => setDiffOpen(false)} /> : null}
    </div>
  );
}

const DIFF_OPEN_KEY = "brenz:diffOpen";

function ChatHeader({
  runner,
  thread,
  project,
  diff,
}: {
  runner: Runner;
  thread: Thread;
  project: Project;
  diff: { open: boolean; toggle: () => void } | null;
}) {
  return (
    <header
      data-chat-header
      className={cn(
        "flex h-(--workspace-topbar-height) shrink-0 items-center gap-3 border-b border-border px-(--workspace-gutter)",
        isElectron && "drag-region",
      )}
    >
      <h1 className="min-w-16 truncate text-sm font-medium text-foreground">{thread.title}</h1>
      <Badge variant="outline" className="shrink-0 gap-1 font-normal text-muted-foreground">
        <FolderIcon className="size-3" />
        {project.name}
      </Badge>
      {runner.kind === "remote" ? (
        <Badge variant="outline" className="shrink-0 gap-1 font-normal text-muted-foreground">
          <ServerIcon className="size-3" />
          {runner.name}
        </Badge>
      ) : null}
      {thread.workspace.branch ? (
        <Badge variant="outline" className="min-w-0 shrink gap-1 font-normal text-muted-foreground" title={thread.workspace.path ?? ""}>
          <GitBranchIcon className="size-3 shrink-0" />
          <span className="truncate font-mono">{thread.workspace.branch}</span>
        </Badge>
      ) : null}
      <div className="flex-1" />
      {thread.workspace.path && !diff?.open ? (
        <span className="hidden min-w-0 truncate font-mono text-2xs text-muted-foreground xl:inline">{thread.workspace.path}</span>
      ) : null}
      {thread.pullRequestUrl ? (
        <Button variant="ghost-muted" size="xs" onClick={() => window.open(thread.pullRequestUrl!, "_blank")}>
          <GitPullRequestArrowIcon />
          PR #{thread.pullRequestUrl.match(/\/pull\/(\d+)/)?.[1] ?? ""}
        </Button>
      ) : null}
      {diff ? (
        <Button
          variant={diff.open ? "outline" : "ghost-muted"}
          size="xs"
         
          data-diff-toggle
          aria-pressed={diff.open}
          onClick={diff.toggle}
        >
          <FileDiffIcon />
          Changes
        </Button>
      ) : null}
    </header>
  );
}

function EmptyThread({ project }: { project: Project }) {
  return (
    <div className="mx-auto flex h-full max-w-(--chat-content-max-width) flex-col items-center justify-center gap-3 px-8 text-center">
      <BrenzMark className="size-10 opacity-90" />
      <h2 className="text-xl font-semibold tracking-tight text-foreground">What should we build in {project.name}?</h2>
      <p className="max-w-md text-sm text-muted-foreground">
        {project.path
          ? "Claude Code or Codex runs in this thread's own worktree with your own login. Pick the agent below, then ask for a change, a fix or an explanation."
          : "This is a demo project. The demo agent streams a scripted run so you can see how threads work."}
      </p>
    </div>
  );
}


const ACCESS_MODES: { mode: AccessMode; label: string; description: string; icon: typeof LockIcon }[] = [
  { mode: "supervised", label: "Supervised", description: "Ask before every command and file edit.", icon: LockIcon },
  { mode: "autoEdit", label: "Auto-accept edits", description: "Edit files freely, ask before commands.", icon: FileEditIcon },
  { mode: "full", label: "Full access", description: "Never ask. Use only in trusted repos.", icon: LockOpenIcon },
];

const ACCESS_MODE_KEY = "brenz:accessMode";
function initialAccessMode(): AccessMode {
  const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(ACCESS_MODE_KEY);
  return ACCESS_MODES.some((m) => m.mode === saved) ? (saved as AccessMode) : "supervised";
}

function Composer({
  client,
  thread,
  project,
  running,
  approvals,
  started,
}: {
  client: BrenzClient;
  thread: Thread;
  project: Project;
  running: boolean;
  approvals: ApprovalItem[];
  /** The thread had a turn, so its agent is fixed. */
  started: boolean;
}) {
  const server = useClientState(client, (s) => s.server);
  const choices = agentsFor(project.path, server?.agents ?? [project.agent]);
  const threadAgent = thread.agent ?? project.agent;
  const [picked, setPicked] = useState<AgentKind | null>(null);
  const agent = started || !picked ? threadAgent : picked;
  useEffect(() => setPicked(null), [thread.id]);
  const [text, setText] = useState("");
  const [accessMode, setAccessModeState] = useState<AccessMode>(initialAccessMode);
  const setAccessMode = (mode: AccessMode) => {
    setAccessModeState(mode);
    localStorage.setItem(ACCESS_MODE_KEY, mode);
  };
  const current = ACCESS_MODES.find((m) => m.mode === accessMode) ?? ACCESS_MODES[0]!;
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    textareaRef.current?.focus();
    setError(null);
  }, [thread.id]);

  // Auto-grow up to ~12 lines.
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text]);

  const canSend = text.trim().length > 0 && !running && !sending;

  async function send() {
    if (!canSend) return;
    setSending(true);
    setError(null);
    const result = await client.dispatch({
      type: "thread.sendMessage",
      threadId: thread.id,
      text: text.trim(),
      accessMode,
      ...(agent !== threadAgent ? { agent } : {}),
    });
    setSending(false);
    if (result.ok) setText("");
    else setError(result.error);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <div className="shrink-0 px-(--workspace-gutter) pb-4">
      {error ? (
        <div className="mx-auto mb-2 max-w-(--chat-content-max-width) rounded-lg border border-destructive/25 bg-error-surface px-3 py-1.5 text-sm text-destructive">
          {error}
        </div>
      ) : null}
      <ComposerSurface.Shell>
        <ComposerSurface.Host>
          <div className={composerMainSurfaceClassName()}>
            {approvals.length > 0 ? (
              <ApprovalPanel client={client} threadId={thread.id} approvals={approvals} agentLabel={AGENT_LABEL[threadAgent]} />
            ) : null}
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKeyDown}
              rows={1}
              placeholder={
                approvals.length > 0
                  ? "Waiting for your approval…"
                  : running
                    ? "Agent is working…"
                    : `Ask ${AGENT_LABEL[agent]} anything`
              }
              className="block max-h-70 min-h-14 w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-sm leading-relaxed text-foreground outline-none placeholder:text-placeholder"
            />
            <div className="flex items-center gap-1 px-2 pb-2">
              {started || choices.length < 2 ? (
                <Badge variant="secondary" className="font-normal text-muted-foreground" data-agent={agent}>
                  {AGENT_LABEL[agent]}
                </Badge>
              ) : (
                <Menu>
                  <MenuTrigger render={<Button variant="ghost-muted" size="xs" data-agent-picker={agent} />}>
                    {AGENT_LABEL[agent]}
                    <ChevronDownIcon className="size-3 opacity-60" />
                  </MenuTrigger>
                  <MenuPopup side="top" align="start" width="content">
                    {choices.map((a) => (
                      <MenuItem key={a} onClick={() => setPicked(a)}>
                        <span className="flex flex-col">
                          <span>{AGENT_LABEL[a]}</span>
                          <span className="text-xs text-muted-foreground">{AGENT_HINT[a]}</span>
                        </span>
                        {a === agent ? <CheckIcon className="ms-auto" /> : null}
                      </MenuItem>
                    ))}
                  </MenuPopup>
                </Menu>
              )}
              <Menu>
                <MenuTrigger render={<Button variant="ghost-muted" size="xs" data-access-mode={accessMode} />}>
                  <current.icon className={cn(accessMode === "full" && "text-warning")} />
                  {current.label}
                  <ChevronDownIcon className="size-3 opacity-60" />
                </MenuTrigger>
                <MenuPopup side="top" align="start" width="content">
                  {ACCESS_MODES.map((m) => (
                    <MenuItem key={m.mode} onClick={() => setAccessMode(m.mode)}>
                      <m.icon className={cn(m.mode === "full" && "text-warning")} />
                      <span className="flex flex-col">
                        <span>{m.label}</span>
                        <span className="text-xs text-muted-foreground">{m.description}</span>
                      </span>
                      {m.mode === accessMode ? <CheckIcon className="ms-auto" /> : null}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
              <div className="flex-1" />
              <span className="me-1 hidden items-center gap-1 text-2xs text-muted-foreground sm:flex">
                <Kbd>⏎</Kbd> send · <Kbd>⇧⏎</Kbd> newline
              </span>
              {running ? (
                <Button
                  size="icon-sm-pill"
                  variant="outline"
                  aria-label="Stop"
                  onClick={() => void client.dispatch({ type: "thread.interrupt", threadId: thread.id })}
                >
                  <SquareIcon className="size-3 fill-current" />
                </Button>
              ) : (
                <Button size="icon-sm-pill" aria-label="Send" disabled={!canSend} onClick={() => void send()}>
                  <ArrowUpIcon />
                </Button>
              )}
            </div>
          </div>
        </ComposerSurface.Host>
      </ComposerSurface.Shell>
    </div>
  );
}
