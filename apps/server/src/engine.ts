import {
  type AgentKind,
  type ApprovalDecision,
  Command,
  type CommandResult,
  type ParsedCommand,
  PROTOCOL_VERSION,
  type Project,
  type Thread,
  type ThreadEvent,
  type ThreadDiff,
  type ThreadEventInput,
  type WorkspaceEvent,
  type WorkspaceSnapshot,
} from "@brenz/protocol";
import type { Agent, AgentTurn, ApprovalRequest } from "./agents/agent";
import { newId, now } from "./ids";
import { foldWorkspace, type Store } from "./store";

export interface EngineOptions {
  store: Store;
  agents: Partial<Record<AgentKind, Agent>>;
  version?: string;
  /** Creates per-thread git worktrees (Node only). Without it every thread works in the project folder. */
  workspaces?: WorkspaceProvider;
  /** Provided by the desktop shell (native dialog). */
  pickFolder?: () => Promise<string | null>;
}

type Listener<T> = (value: T) => void;

export interface WorkspaceProvider {
  /** Returns null if the folder is not a git repository (thread then works in the folder itself). */
  createWorktree(
    project: Project,
    threadId: string,
  ): Promise<{ path: string; branch: string; baseRef?: string | null; baseCommit?: string | null } | null>;
  /** What the thread changed vs. its base (git only). */
  diff?(thread: Thread): Promise<ThreadDiff>;
  commit?(thread: Thread, message: string): Promise<{ commit: string; files: number }>;
  openPullRequest?(thread: Thread, input: { title: string; body: string }): Promise<{ url: string; base: string; created: boolean }>;
}

/**
 * The orchestrator. Comparable to an application service in Spring or a set of
 * Rails models + jobs: it validates commands, appends events, keeps the
 * read-side (projects/threads) up to date and drives agent turns.
 *
 * Every state change goes through `appendWorkspace` / `appendThread`, so the
 * event log is always the source of truth.
 */
export class Engine {
  private workspaceSeq = 0;
  private workspaceLog: WorkspaceEvent[] = [];
  private projects = new Map<string, Project>();
  private threads = new Map<string, Thread>();
  private threadLogs = new Map<string, ThreadEvent[]>();
  private agentSessions: Record<string, string> = {};
  private running = new Map<string, AgentTurn>();
  /** Open approval requests per thread: requestId -> resolver. */
  private approvals = new Map<string, Map<string, (decision: ApprovalDecision) => void>>();
  private workspaceListeners = new Set<Listener<WorkspaceEvent>>();
  private threadListeners = new Map<string, Set<Listener<ThreadEvent>>>();

  private constructor(private readonly options: EngineOptions) {}

  static async create(options: EngineOptions): Promise<Engine> {
    const engine = new Engine(options);
    await engine.load();
    return engine;
  }

  private async load() {
    const data = await this.options.store.load();
    this.workspaceLog = data.workspaceEvents;
    this.workspaceSeq = data.workspaceEvents.at(-1)?.seq ?? 0;
    this.agentSessions = data.agentSessions;
    const { projects, threads } = foldWorkspace(data.workspaceEvents);
    this.projects = projects;
    this.threads = threads;
    for (const thread of threads.values()) {
      this.threadLogs.set(thread.id, await this.options.store.loadThreadEvents(thread.id));
      // Nobody can answer an approval from a previous process any more.
      const log = this.threadLogs.get(thread.id) ?? [];
      const answered = new Set(log.flatMap((e) => (e.type === "approval.resolved" ? [e.requestId] : [])));
      for (const e of [...log])
        if (e.type === "approval.requested" && !answered.has(e.requestId))
          this.appendThread(thread.id, { type: "approval.resolved", requestId: e.requestId, decision: "expired" });
      if (thread.pendingApprovals) this.updateThread(thread.id, { pendingApprovals: 0 });
      // A turn that was running when the process died is over now.
      if (thread.status === "running") {
        const turn = [...(this.threadLogs.get(thread.id) ?? [])].reverse().find((e) => e.type === "turn.started");
        if (turn?.type === "turn.started")
          this.appendThread(thread.id, { type: "turn.completed", turnId: turn.turnId, outcome: "interrupted", error: "Brenz was restarted." });
        this.updateThread(thread.id, { status: "idle" });
      }
    }
  }

  // --- queries ----------------------------------------------------------------

  get serverInfo(): WorkspaceSnapshot["server"] {
    return {
      version: this.options.version ?? "0.0.1",
      protocol: PROTOCOL_VERSION,
      agents: Object.keys(this.options.agents) as AgentKind[],
      canPickFolder: Boolean(this.options.pickFolder),
    };
  }

  snapshot(): WorkspaceSnapshot {
    return {
      seq: this.workspaceSeq,
      projects: [...this.projects.values()],
      threads: [...this.threads.values()],
      server: this.serverInfo,
    };
  }

  workspaceEventsAfter(seq: number): WorkspaceEvent[] {
    return this.workspaceLog.filter((e) => e.seq > seq);
  }

  threadEventsAfter(threadId: string, seq: number): ThreadEvent[] {
    const log = this.threadLogs.get(threadId);
    if (!log) throw new Error(`Unknown thread ${threadId}`);
    return log.filter((e) => e.seq > seq);
  }

  threadDiff(threadId: string): Promise<ThreadDiff> {
    const thread = this.requireThread(threadId);
    const diff = this.options.workspaces?.diff;
    if (!diff || !thread.workspace.path) throw new Error("This thread has no git workspace to diff.");
    return diff.call(this.options.workspaces, thread);
  }

  pickFolder(): Promise<string | null> {
    return this.options.pickFolder ? this.options.pickFolder() : Promise.resolve(null);
  }

  // --- subscriptions ------------------------------------------------------------

  onWorkspaceEvent(listener: Listener<WorkspaceEvent>): () => void {
    this.workspaceListeners.add(listener);
    return () => this.workspaceListeners.delete(listener);
  }

  onThreadEvent(threadId: string, listener: Listener<ThreadEvent>): () => void {
    const set = this.threadListeners.get(threadId) ?? new Set();
    set.add(listener);
    this.threadListeners.set(threadId, set);
    return () => set.delete(listener);
  }

  // --- commands -----------------------------------------------------------------

  async dispatch(raw: unknown): Promise<CommandResult> {
    const parsed = Command.safeParse(raw);
    if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => i.message).join(", ") };
    try {
      return await this.handle(parsed.data);
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async handle(command: ParsedCommand): Promise<CommandResult> {
    switch (command.type) {
      case "project.create": {
        if (!this.options.agents[command.agent]) throw new Error(`Agent "${command.agent}" is not available here.`);
        if (command.agent !== "demo" && !command.path) throw new Error("Pick a folder for this project.");
        const project: Project = { id: newId("prj"), name: command.name, path: command.path, agent: command.agent, createdAt: now() };
        this.appendWorkspace({ type: "project.upserted", project });
        return { ok: true, id: project.id };
      }
      case "project.delete": {
        const project = this.requireProject(command.projectId);
        for (const t of this.threads.values())
          if (t.projectId === project.id) {
            this.resolveApprovals(t.id, "cancel");
            this.running.get(t.id)?.interrupt();
          }
        this.appendWorkspace({ type: "project.deleted", projectId: project.id });
        return { ok: true };
      }
      case "thread.create": {
        const project = this.requireProject(command.projectId);
        const at = now();
        const id = newId("thr");
        let workspace: Thread["workspace"] = { mode: "local", path: project.path, branch: null };
        if (command.workspace === "worktree" && project.path && this.options.workspaces) {
          const worktree = await this.options.workspaces.createWorktree(project, id);
          if (worktree) workspace = { mode: "worktree", ...worktree };
        }
        const agent = command.agent ?? project.agent;
        this.requireAgent(project, agent);
        const thread: Thread = {
          id,
          projectId: command.projectId,
          title: command.title ?? "New thread",
          agent,
          workspace,
          status: "idle",
          createdAt: at,
          updatedAt: at,
          lastSeq: 0,
        };
        this.threadLogs.set(thread.id, []);
        this.appendWorkspace({ type: "thread.upserted", thread });
        return { ok: true, id: thread.id };
      }
      case "thread.delete": {
        this.requireThread(command.threadId);
        this.resolveApprovals(command.threadId, "cancel");
        this.running.get(command.threadId)?.interrupt();
        this.appendWorkspace({ type: "thread.deleted", threadId: command.threadId });
        return { ok: true };
      }
      case "thread.rename": {
        this.requireThread(command.threadId);
        this.appendThread(command.threadId, { type: "thread.renamed", title: command.title });
        this.updateThread(command.threadId, { title: command.title });
        return { ok: true };
      }
      case "thread.interrupt": {
        this.resolveApprovals(command.threadId, "cancel");
        this.running.get(command.threadId)?.interrupt();
        return { ok: true };
      }
      case "thread.respondApproval": {
        this.requireThread(command.threadId);
        const resolve = this.approvals.get(command.threadId)?.get(command.requestId);
        if (!resolve) throw new Error("This approval request is no longer open.");
        this.resolveApproval(command.threadId, command.requestId, command.decision);
        if (command.decision === "cancel") {
          this.resolveApprovals(command.threadId, "cancel");
          this.running.get(command.threadId)?.interrupt();
        }
        return { ok: true };
      }
      case "thread.sendMessage":
        return this.sendMessage(command);
      case "thread.commit": {
        const thread = this.requireIdleGitThread(command.threadId, "commit");
        const message = command.message?.trim() || thread.title;
        const { commit, files } = await this.options.workspaces!.commit!(thread, message);
        this.appendThread(thread.id, { type: "git.committed", commit, message, files });
        this.updateThread(thread.id, {});
        return { ok: true, id: commit };
      }
      case "thread.openPullRequest": {
        let thread = this.requireIdleGitThread(command.threadId, "openPullRequest");
        const title = command.title?.trim() || thread.title;
        // Uncommitted work goes into the pull request too.
        const diff = await this.options.workspaces!.diff?.(thread);
        if (diff && diff.uncommittedFiles > 0 && this.options.workspaces!.commit) {
          const { commit, files } = await this.options.workspaces!.commit(thread, title);
          this.appendThread(thread.id, { type: "git.committed", commit, message: title, files });
        }
        const body = command.body ?? `Opened from the Brenz thread "${thread.title}".`;
        const pr = await this.options.workspaces!.openPullRequest!(thread, { title, body });
        thread = this.requireThread(thread.id);
        if (pr.created || thread.pullRequestUrl !== pr.url)
          this.appendThread(thread.id, { type: "pullRequest.opened", url: pr.url, branch: thread.workspace.branch ?? "", base: pr.base });
        // Only a real PR link is remembered; a compare page is just where the user finishes it.
        this.updateThread(thread.id, /\/pull\/\d+/.test(pr.url) ? { pullRequestUrl: pr.url } : {});
        return { ok: true, url: pr.url };
      }
    }
  }

  private sendMessage(command: Extract<ParsedCommand, { type: "thread.sendMessage" }>): CommandResult {
    const thread = this.requireThread(command.threadId);
    if (this.running.has(thread.id)) throw new Error("The agent is still working. Stop it first or wait.");
    const project = this.requireProject(thread.projectId);
    const hasTurns = this.threadLogs.get(thread.id)?.some((e) => e.type === "turn.started") ?? false;
    let agentKind = thread.agent ?? project.agent;
    if (command.agent && command.agent !== agentKind) {
      if (hasTurns) throw new Error("This thread already talks to another agent. Start a new thread to switch.");
      this.requireAgent(project, command.agent);
      agentKind = command.agent;
      this.updateThread(thread.id, { agent: agentKind });
    }
    const agent = this.requireAgent(project, agentKind);

    const messageId = newId("msg");
    this.appendThread(thread.id, { type: "user.message", messageId, text: command.text });
    const isFirst = !this.threadLogs.get(thread.id)?.some((e) => e.type === "turn.started");
    if (isFirst && thread.title === "New thread") {
      const title = deriveTitle(command.text);
      this.appendThread(thread.id, { type: "thread.renamed", title });
      this.updateThread(thread.id, { title });
    }

    const turnId = newId("turn");
    const startedAt = Date.now();
    this.appendThread(thread.id, { type: "turn.started", turnId });
    this.updateThread(thread.id, { status: "running" });

    const turn = agent.startTurn({
      project,
      thread: this.requireThread(thread.id),
      turnId,
      prompt: command.text,
      accessMode: command.accessMode,
      resume: this.agentSessions[thread.id] ?? null,
      requestApproval: (request) => this.requestApproval(thread.id, turnId, request),
    });
    this.running.set(thread.id, turn);

    void (async () => {
      try {
        for await (const event of turn.events) {
          if (!this.threads.has(thread.id)) continue; // deleted meanwhile
          if (event.type === "agent.session") {
            this.agentSessions[thread.id] = event.sessionId;
            this.options.store.saveAgentSession(thread.id, event.sessionId);
          } else this.appendThread(thread.id, event);
        }
        const result = await turn.result;
        if (!this.threads.has(thread.id)) return;
        this.appendThread(thread.id, {
          type: "turn.completed",
          turnId,
          outcome: result.outcome,
          error: result.error,
          costUsd: result.costUsd,
          durationMs: Date.now() - startedAt,
        });
        this.updateThread(thread.id, { status: result.outcome === "failed" ? "error" : "idle" });
      } catch (error) {
        if (!this.threads.has(thread.id)) return;
        this.appendThread(thread.id, {
          type: "turn.completed",
          turnId,
          outcome: "failed",
          error: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - startedAt,
        });
        this.updateThread(thread.id, { status: "error" });
      } finally {
        this.running.delete(thread.id);
        if (this.threads.has(thread.id)) this.resolveApprovals(thread.id, "expired");
      }
    })();

    return { ok: true, id: messageId };
  }

  // --- approvals ------------------------------------------------------------------

  private requestApproval(threadId: string, turnId: string, request: ApprovalRequest): Promise<ApprovalDecision> {
    if (!this.threads.has(threadId) || this.running.get(threadId) === undefined) return Promise.resolve("cancel");
    const requestId = newId("apr");
    return new Promise((resolve) => {
      const open = this.approvals.get(threadId) ?? new Map();
      open.set(requestId, resolve);
      this.approvals.set(threadId, open);
      this.appendThread(threadId, {
        type: "approval.requested",
        turnId,
        requestId,
        toolCallId: request.toolCallId ?? null,
        kind: request.kind,
        title: request.title,
        detail: request.detail ?? null,
        reason: request.reason ?? null,
      });
      this.updateThread(threadId, { pendingApprovals: open.size });
    });
  }

  private resolveApproval(threadId: string, requestId: string, decision: ApprovalDecision | "expired") {
    const open = this.approvals.get(threadId);
    const resolve = open?.get(requestId);
    if (!open || !resolve) return;
    open.delete(requestId);
    this.appendThread(threadId, { type: "approval.resolved", requestId, decision });
    this.updateThread(threadId, { pendingApprovals: open.size });
    resolve(decision === "expired" ? "cancel" : decision);
  }

  /** Answer every open request of a thread (stop, turn over, thread deleted). */
  private resolveApprovals(threadId: string, decision: ApprovalDecision | "expired") {
    for (const requestId of [...(this.approvals.get(threadId)?.keys() ?? [])]) this.resolveApproval(threadId, requestId, decision);
  }

  /** Stop all running agents (app quit). */
  shutdown() {
    for (const turn of this.running.values()) turn.interrupt();
  }

  // --- event appends --------------------------------------------------------------

  private appendWorkspace(input: WorkspaceEvent extends infer E ? (E extends WorkspaceEvent ? Omit<E, "seq"> : never) : never) {
    const event = { ...input, seq: ++this.workspaceSeq } as WorkspaceEvent;
    this.workspaceLog.push(event);
    this.options.store.appendWorkspaceEvent(event);
    switch (event.type) {
      case "project.upserted":
        this.projects.set(event.project.id, event.project);
        break;
      case "project.deleted":
        this.projects.delete(event.projectId);
        for (const [id, t] of this.threads) if (t.projectId === event.projectId) this.threads.delete(id);
        break;
      case "thread.upserted":
        this.threads.set(event.thread.id, event.thread);
        break;
      case "thread.deleted":
        this.threads.delete(event.threadId);
        break;
    }
    for (const l of this.workspaceListeners) l(event);
  }

  private appendThread(threadId: string, input: ThreadEventInput) {
    const log = this.threadLogs.get(threadId);
    if (!log) throw new Error(`Unknown thread ${threadId}`);
    const event = { ...input, threadId, seq: (log.at(-1)?.seq ?? 0) + 1, at: now() } as ThreadEvent;
    log.push(event);
    this.options.store.appendThreadEvent(event);
    for (const l of this.threadListeners.get(threadId) ?? []) l(event);
  }

  private updateThread(threadId: string, patch: Partial<Pick<Thread, "title" | "status" | "pendingApprovals" | "agent" | "pullRequestUrl">>) {
    const thread = this.requireThread(threadId);
    const lastSeq = this.threadLogs.get(threadId)?.at(-1)?.seq ?? 0;
    this.appendWorkspace({ type: "thread.upserted", thread: { ...thread, ...patch, lastSeq, updatedAt: now() } });
  }

  private requireIdleGitThread(threadId: string, op: "commit" | "openPullRequest"): Thread {
    const thread = this.requireThread(threadId);
    if (!thread.workspace.path || !this.options.workspaces?.[op]) throw new Error("This thread has no git workspace.");
    if (this.running.has(threadId)) throw new Error("The agent is still working. Wait for it to finish or stop it first.");
    return thread;
  }

  private requireAgent(project: Project, kind: AgentKind): Agent {
    const agent = this.options.agents[kind];
    if (!agent) throw new Error(`Agent "${kind}" is not available on this runner.`);
    if (kind !== "demo" && !project.path) throw new Error("Demo projects can only use the demo agent.");
    return agent;
  }

  private requireProject(id: string): Project {
    const p = this.projects.get(id);
    if (!p) throw new Error(`Unknown project ${id}`);
    return p;
  }

  private requireThread(id: string): Thread {
    const t = this.threads.get(id);
    if (!t) throw new Error(`Unknown thread ${id}`);
    return t;
  }
}

function deriveTitle(text: string): string {
  const line = text.trim().split("\n")[0] ?? "";
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line || "New thread";
}
