/**
 * Brenz client <-> server contract.
 *
 * Model (think "event-sourced aggregate per thread"):
 *  - The server owns the truth. Clients never mutate state directly, they
 *    send Commands (like a Rails controller action / Spring @PostMapping).
 *  - Every change to a thread is recorded as a ThreadEvent with a strictly
 *    increasing per-thread `seq` (1, 2, 3 …), like rows in an append-only
 *    `thread_events` table.
 *  - The sidebar (projects + thread list) is a separate, small stream of
 *    WorkspaceEvents with its own global `seq`.
 *  - Sync = snapshot + "events after seq" + live subscription. A client that
 *    reconnects asks for everything after the last seq it has seen, so it
 *    never misses or double-applies an event.
 *
 * Transport-agnostic: the same frames go over a WebSocket, Electron IPC or an
 * in-process loopback (see @brenz/client).
 */
import { z } from "zod";

export const PROTOCOL_VERSION = 1;

// ---------------------------------------------------------------------------
// Entities
// ---------------------------------------------------------------------------

export const AgentKind = z.enum(["claude", "codex", "demo"]);
export type AgentKind = z.infer<typeof AgentKind>;

/**
 * How much the agent may do without asking (modeled on T3 Code's runtime modes):
 *  - supervised: every command and file edit needs your approval in the app.
 *  - autoEdit:   file edits are applied without asking, commands still need approval.
 *  - full:       no permission checks at all.
 */
export const AccessMode = z.enum(["supervised", "autoEdit", "full"]);
export type AccessMode = z.infer<typeof AccessMode>;

export const Project = z.object({
  id: z.string(),
  name: z.string(),
  /** Absolute path of the repository on the machine that runs the agent. Null for demo projects. */
  path: z.string().nullable(),
  agent: AgentKind,
  createdAt: z.string(),
});
export type Project = z.infer<typeof Project>;

export const ThreadStatus = z.enum(["idle", "running", "error"]);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

export const WorkspaceMode = z.enum(["local", "worktree"]);
export type WorkspaceMode = z.infer<typeof WorkspaceMode>;

/** Where a thread's agent works: the project folder itself, or its own git worktree + branch. */
export const ThreadWorkspace = z.object({
  mode: WorkspaceMode,
  /** Working directory of the agent. Null for demo projects without a folder. */
  path: z.string().nullable(),
  branch: z.string().nullable(),
  /** Commit the thread started from; the diff view compares against it. */
  baseSha: z.string().optional(),
  /** Branch the repository was on when the thread started; target of "Open PR". */
  baseBranch: z.string().optional(),
});
export type ThreadWorkspace = z.infer<typeof ThreadWorkspace>;

export const Thread = z.object({
  id: z.string(),
  projectId: z.string(),
  title: z.string(),
  /** Agent this thread talks to. Missing = the project's default agent. */
  agent: AgentKind.optional(),
  workspace: ThreadWorkspace,
  status: ThreadStatus,
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Seq of the newest ThreadEvent in this thread. */
  lastSeq: z.number().int().nonnegative(),
  /** Approval requests the agent is waiting on (sidebar shows "Needs approval"). Missing = 0. */
  pendingApprovals: z.number().int().nonnegative().optional(),
});
export type Thread = z.infer<typeof Thread>;

// ---------------------------------------------------------------------------
// Thread events (per thread, ordered by seq)
// ---------------------------------------------------------------------------

const eventBase = {
  threadId: z.string(),
  seq: z.number().int().positive(),
  at: z.string(),
};

export const UserMessageEvent = z.object({
  ...eventBase,
  type: z.literal("user.message"),
  messageId: z.string(),
  text: z.string(),
});

export const TurnStartedEvent = z.object({
  ...eventBase,
  type: z.literal("turn.started"),
  turnId: z.string(),
});

/** Streaming chunk of assistant text. Clients append `text` to message `messageId`. */
export const AssistantDeltaEvent = z.object({
  ...eventBase,
  type: z.literal("assistant.delta"),
  turnId: z.string(),
  messageId: z.string(),
  text: z.string(),
});

/** Final, complete assistant message. Replaces whatever deltas built up. */
export const AssistantMessageEvent = z.object({
  ...eventBase,
  type: z.literal("assistant.message"),
  turnId: z.string(),
  messageId: z.string(),
  text: z.string(),
});

export const ToolCallEvent = z.object({
  ...eventBase,
  type: z.literal("tool.call"),
  turnId: z.string(),
  toolCallId: z.string(),
  name: z.string(),
  /** Short human summary, e.g. "Read src/app.ts" or "bun test". */
  title: z.string(),
  input: z.unknown(),
});

export const ToolResultEvent = z.object({
  ...eventBase,
  type: z.literal("tool.result"),
  turnId: z.string(),
  toolCallId: z.string(),
  output: z.string(),
  isError: z.boolean(),
});

export const TurnCompletedEvent = z.object({
  ...eventBase,
  type: z.literal("turn.completed"),
  turnId: z.string(),
  outcome: z.enum(["completed", "failed", "interrupted"]),
  error: z.string().optional(),
  durationMs: z.number().optional(),
  costUsd: z.number().optional(),
});

export const ApprovalKind = z.enum(["command", "fileChange", "other"]);
export type ApprovalKind = z.infer<typeof ApprovalKind>;

/** Same vocabulary as Codex' app-server and T3 Code. cancel = decline and stop the turn. */
export const ApprovalDecision = z.enum(["accept", "acceptForSession", "decline", "cancel"]);
export type ApprovalDecision = z.infer<typeof ApprovalDecision>;

/** The agent wants to do something that needs the user's OK (supervised / autoEdit mode). */
export const ApprovalRequestedEvent = z.object({
  ...eventBase,
  type: z.literal("approval.requested"),
  turnId: z.string(),
  requestId: z.string(),
  /** The tool call this approval is for, if the agent reported one. */
  toolCallId: z.string().nullable(),
  kind: ApprovalKind,
  /** One line, e.g. "Run bun test" or "Edit src/app.ts". */
  title: z.string(),
  /** Full command, diff or JSON input, shown in a code block. */
  detail: z.string().nullable(),
  /** Why the agent asks, if it said (e.g. "needs network access"). */
  reason: z.string().nullable(),
});

/** expired = the turn ended (stopped, crashed, runner restarted) before anyone answered. */
export const ApprovalResolvedEvent = z.object({
  ...eventBase,
  type: z.literal("approval.resolved"),
  requestId: z.string(),
  decision: z.union([ApprovalDecision, z.literal("expired")]),
});

/** The user committed the thread's changes from a client. */
export const WorkspaceCommittedEvent = z.object({
  ...eventBase,
  type: z.literal("workspace.committed"),
  sha: z.string(),
  message: z.string(),
  files: z.number().int().nonnegative(),
});

/** The thread's branch was pushed and a pull request opened (or a compare page, if `gh` is missing). */
export const PullRequestOpenedEvent = z.object({
  ...eventBase,
  type: z.literal("workspace.pullRequestOpened"),
  url: z.string(),
  branch: z.string(),
  /** false = no `gh` CLI, url is the GitHub compare page to finish the PR in the browser. */
  created: z.boolean(),
});

export const ThreadRenamedEvent = z.object({
  ...eventBase,
  type: z.literal("thread.renamed"),
  title: z.string(),
});

export const ThreadEvent = z.discriminatedUnion("type", [
  UserMessageEvent,
  TurnStartedEvent,
  AssistantDeltaEvent,
  AssistantMessageEvent,
  ToolCallEvent,
  ToolResultEvent,
  TurnCompletedEvent,
  ThreadRenamedEvent,
  ApprovalRequestedEvent,
  ApprovalResolvedEvent,
  WorkspaceCommittedEvent,
  PullRequestOpenedEvent,
]);
export type ThreadEvent = z.infer<typeof ThreadEvent>;
export type ThreadEventType = ThreadEvent["type"];

/** An event before the server assigned seq/at/threadId (what agents emit). */
export type ThreadEventInput = ThreadEvent extends infer E
  ? E extends ThreadEvent
    ? Omit<E, "seq" | "at" | "threadId">
    : never
  : never;

// ---------------------------------------------------------------------------
// Workspace events (sidebar stream, one global seq)
// ---------------------------------------------------------------------------

export const WorkspaceEvent = z.discriminatedUnion("type", [
  z.object({ seq: z.number().int().positive(), type: z.literal("project.upserted"), project: Project }),
  z.object({ seq: z.number().int().positive(), type: z.literal("project.deleted"), projectId: z.string() }),
  z.object({ seq: z.number().int().positive(), type: z.literal("thread.upserted"), thread: Thread }),
  z.object({ seq: z.number().int().positive(), type: z.literal("thread.deleted"), threadId: z.string() }),
]);
export type WorkspaceEvent = z.infer<typeof WorkspaceEvent>;

export const WorkspaceSnapshot = z.object({
  /** Seq of the newest WorkspaceEvent folded into this snapshot. */
  seq: z.number().int().nonnegative(),
  projects: z.array(Project),
  threads: z.array(Thread),
  server: z.object({
    version: z.string(),
    protocol: z.number().int(),
    /** Agents this server can run, e.g. ["claude", "demo"]. */
    agents: z.array(AgentKind),
    /** Whether the server can open a native folder picker (desktop-embedded server). */
    canPickFolder: z.boolean(),
  }),
});
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshot>;

// ---------------------------------------------------------------------------
// Commands (client -> server, the only way to change state)
// ---------------------------------------------------------------------------

export const Command = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("project.create"),
    name: z.string().min(1),
    path: z.string().nullable(),
    agent: AgentKind,
  }),
  z.object({ type: z.literal("project.delete"), projectId: z.string() }),
  z.object({
    type: z.literal("thread.create"),
    projectId: z.string(),
    title: z.string().optional(),
    /** worktree (default) = isolated git worktree + branch per thread, so threads don't step on each other. */
    workspace: WorkspaceMode.default("worktree"),
    /** Defaults to the project's agent. */
    agent: AgentKind.optional(),
  }),
  z.object({ type: z.literal("thread.delete"), threadId: z.string() }),
  z.object({ type: z.literal("thread.rename"), threadId: z.string(), title: z.string().min(1) }),
  z.object({
    type: z.literal("thread.sendMessage"),
    threadId: z.string(),
    text: z.string().min(1),
    /** See AccessMode. Applies to this turn. */
    accessMode: AccessMode.default("supervised"),
    /** Switch the thread's agent. Only allowed before its first turn. */
    agent: AgentKind.optional(),
  }),
  z.object({ type: z.literal("thread.interrupt"), threadId: z.string() }),
  /** Stage everything in the thread's workspace and commit it. Result id = commit sha. */
  z.object({ type: z.literal("thread.commit"), threadId: z.string(), message: z.string().min(1) }),
  /** Push the thread's branch and open a pull request. Result url = the PR (or compare page). */
  z.object({
    type: z.literal("thread.openPullRequest"),
    threadId: z.string(),
    title: z.string().optional(),
    body: z.string().optional(),
  }),
  /** Answer an approval.requested event. */
  z.object({
    type: z.literal("thread.respondApproval"),
    threadId: z.string(),
    requestId: z.string(),
    decision: ApprovalDecision,
  }),
]);
/** What clients send (defaults may be omitted). */
export type Command = z.input<typeof Command>;
/** What the server works with after parsing. */
export type ParsedCommand = z.output<typeof Command>;
export type CommandType = Command["type"];

export const CommandResult = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), id: z.string().optional(), url: z.string().optional() }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);
export type CommandResult = z.infer<typeof CommandResult>;

// ---------------------------------------------------------------------------
// Diff (read-only query, not an event: it's computed from the worktree on demand)
// ---------------------------------------------------------------------------

export const DiffFile = z.object({
  path: z.string(),
  /** For renames. */
  oldPath: z.string().optional(),
  status: z.enum(["added", "modified", "deleted", "renamed"]),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  binary: z.boolean(),
});
export type DiffFile = z.infer<typeof DiffFile>;

export const ThreadDiff = z.object({
  /** False if the thread has no git workspace (demo project, plain folder). */
  available: z.boolean(),
  /** What the changes are compared against (short sha or ref). */
  base: z.string().nullable(),
  branch: z.string().nullable(),
  files: z.array(DiffFile),
  /** Unified diff of all files (git diff format). */
  patch: z.string(),
  /** Patch was cut because it got too large. */
  truncated: z.boolean(),
  /** Uncommitted changes exist (committed-but-unpushed changes are in the diff too). */
  dirty: z.boolean(),
  /** Commits on the thread's branch since base. */
  commits: z.number().int().nonnegative(),
});
export type ThreadDiff = z.infer<typeof ThreadDiff>;

// ---------------------------------------------------------------------------
// Wire frames (identical for WebSocket, IPC and in-process loopback)
// ---------------------------------------------------------------------------

/** Requests carry an `id`; the server answers with a `response` frame with the same id. */
export const ClientFrame = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("hello"), id: z.string(), protocol: z.number().int(), token: z.string().optional() }),
  z.object({ kind: z.literal("snapshot"), id: z.string() }),
  z.object({
    kind: z.literal("threadEvents"),
    id: z.string(),
    threadId: z.string(),
    afterSeq: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal("command"), id: z.string(), command: Command }),
  /** Live subscription. The server first replays everything after `afterSeq`, then streams. */
  z.object({ kind: z.literal("subscribeWorkspace"), id: z.string(), afterSeq: z.number().int().nonnegative() }),
  z.object({
    kind: z.literal("subscribeThread"),
    id: z.string(),
    threadId: z.string(),
    afterSeq: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal("unsubscribe"), id: z.string(), subscriptionId: z.string() }),
  z.object({ kind: z.literal("pickFolder"), id: z.string() }),
  /** Changes in the thread's workspace compared to where the thread started. */
  z.object({ kind: z.literal("threadDiff"), id: z.string(), threadId: z.string() }),
]);
export type ClientFrame = z.input<typeof ClientFrame>;
export type ClientFrameKind = ClientFrame["kind"];

export const ServerFrame = z.union([
  z.object({ kind: z.literal("response"), id: z.string(), ok: z.literal(true), result: z.unknown() }),
  z.object({ kind: z.literal("response"), id: z.string(), ok: z.literal(false), error: z.string() }),
  z.object({ kind: z.literal("workspaceEvent"), subscriptionId: z.string(), event: WorkspaceEvent }),
  z.object({ kind: z.literal("threadEvent"), subscriptionId: z.string(), event: ThreadEvent }),
]);
export type ServerFrame =
  | { kind: "response"; id: string; ok: true; result: unknown }
  | { kind: "response"; id: string; ok: false; error: string }
  | { kind: "workspaceEvent"; subscriptionId: string; event: WorkspaceEvent }
  | { kind: "threadEvent"; subscriptionId: string; event: ThreadEvent };

/** Result types per request kind, so clients get typed responses. */
export interface ResponseMap {
  hello: { server: WorkspaceSnapshot["server"] };
  snapshot: WorkspaceSnapshot;
  threadEvents: ThreadEvent[];
  command: CommandResult;
  subscribeWorkspace: { subscriptionId: string };
  subscribeThread: { subscriptionId: string };
  unsubscribe: null;
  pickFolder: { path: string | null };
  threadDiff: ThreadDiff;
}
export * from "./pairing";
