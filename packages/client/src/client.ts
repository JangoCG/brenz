import type {
  Command,
  CommandResult,
  Project,
  Thread,
  ThreadDiff,
  ThreadEvent,
  WorkspaceEvent,
  WorkspaceSnapshot,
} from "@brenz/protocol";
import { PROTOCOL_VERSION } from "@brenz/protocol";
import { type Channel, type ConnectionStatus, Emitter } from "./channel";
import { Connection } from "./connection";

export interface ThreadState {
  events: ThreadEvent[];
  lastSeq: number;
  loaded: boolean;
}

export interface ClientState {
  status: ConnectionStatus;
  ready: boolean;
  error: string | null;
  server: WorkspaceSnapshot["server"] | null;
  workspaceSeq: number;
  projects: Project[];
  threads: Thread[];
  threadStates: Record<string, ThreadState>;
}

const initialState: ClientState = {
  status: "connecting",
  ready: false,
  error: null,
  server: null,
  workspaceSeq: 0,
  projects: [],
  threads: [],
  threadStates: {},
};

/**
 * The client-side cache of server state. Immutable snapshots (new object on
 * every change), so React can read it with useSyncExternalStore.
 *
 * Sync rules:
 *  - Workspace: snapshot once, then subscribe "after seq".
 *  - Threads: only threads the UI has open are subscribed. Each keeps its
 *    lastSeq; events at or below it are ignored (dedupe), so replays after a
 *    reconnect are harmless.
 */
export class BrenzClient {
  private state: ClientState = initialState;
  private changes = new Emitter<ClientState>();
  private connection: Connection;
  private workspaceUnsub: (() => void) | null = null;
  private threadSubs = new Map<string, { refs: number; unsub: (() => void) | null }>();

  constructor(
    readonly channel: Channel,
    private readonly options: { token?: string } = {},
  ) {
    this.connection = new Connection(channel);
    this.state = { ...this.state, status: channel.status };
    channel.onStatus((status) => {
      this.set({ status });
      if (status === "open") void this.sync();
    });
    if (channel.status === "open") void this.sync();
  }

  // --- store API ------------------------------------------------------------
  getState = (): ClientState => this.state;
  subscribe = (listener: () => void): (() => void) => this.changes.on(listener);

  private set(patch: Partial<ClientState>) {
    this.state = { ...this.state, ...patch };
    this.changes.emit(this.state);
  }

  // --- sync -----------------------------------------------------------------
  private async sync() {
    try {
      const { server } = await this.connection.request({
        kind: "hello",
        protocol: PROTOCOL_VERSION,
        token: this.options.token,
      });
      if (!this.state.ready) {
        const snapshot = await this.connection.request({ kind: "snapshot" });
        this.set({
          server,
          workspaceSeq: snapshot.seq,
          projects: snapshot.projects,
          threads: snapshot.threads,
        });
      } else this.set({ server });
      this.workspaceUnsub = await this.connection.subscribeWorkspace(this.state.workspaceSeq, (e) =>
        this.applyWorkspaceEvent(e),
      );
      this.set({ ready: true, error: null });
      for (const threadId of this.threadSubs.keys()) void this.subscribeThread(threadId);
    } catch (error) {
      this.set({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  private applyWorkspaceEvent(e: WorkspaceEvent) {
    if (e.seq <= this.state.workspaceSeq) return;
    let { projects, threads } = this.state;
    switch (e.type) {
      case "project.upserted":
        projects = upsert(projects, e.project);
        break;
      case "project.deleted":
        projects = projects.filter((p) => p.id !== e.projectId);
        threads = threads.filter((t) => t.projectId !== e.projectId);
        break;
      case "thread.upserted":
        threads = upsert(threads, e.thread);
        break;
      case "thread.deleted":
        threads = threads.filter((t) => t.id !== e.threadId);
        break;
    }
    this.set({ projects, threads, workspaceSeq: e.seq });
  }

  // --- threads --------------------------------------------------------------
  /** Start following a thread (refcounted). Returns a release function. */
  openThread(threadId: string): () => void {
    const sub = this.threadSubs.get(threadId);
    if (sub) sub.refs++;
    else {
      this.threadSubs.set(threadId, { refs: 1, unsub: null });
      if (this.state.ready) void this.subscribeThread(threadId);
    }
    return () => {
      const s = this.threadSubs.get(threadId);
      if (!s || --s.refs > 0) return;
      s.unsub?.();
      this.threadSubs.delete(threadId);
    };
  }

  private async subscribeThread(threadId: string) {
    const sub = this.threadSubs.get(threadId);
    if (!sub) return;
    const afterSeq = this.state.threadStates[threadId]?.lastSeq ?? 0;
    try {
      const unsub = await this.connection.subscribeThread(threadId, afterSeq, (e) => this.applyThreadEvent(e));
      if (this.threadSubs.get(threadId) !== sub) return unsub();
      sub.unsub = unsub;
      this.patchThread(threadId, (t) => ({ ...t, loaded: true }));
    } catch (error) {
      this.set({ error: error instanceof Error ? error.message : String(error) });
    }
  }

  private applyThreadEvent(e: ThreadEvent) {
    this.patchThread(e.threadId, (t) => {
      if (e.seq <= t.lastSeq) return t; // already have it
      if (e.seq !== t.lastSeq + 1) {
        // Gap: fetch the missing range, then this event comes along with it.
        void this.backfill(e.threadId, t.lastSeq);
        return t;
      }
      return { ...t, events: [...t.events, e], lastSeq: e.seq };
    });
  }

  private async backfill(threadId: string, afterSeq: number) {
    const events = await this.connection.request({ kind: "threadEvents", threadId, afterSeq });
    for (const e of events) this.applyThreadEvent(e);
  }

  private patchThread(threadId: string, fn: (t: ThreadState) => ThreadState) {
    const current = this.state.threadStates[threadId] ?? { events: [], lastSeq: 0, loaded: false };
    const next = fn(current);
    if (next === current) return;
    this.set({ threadStates: { ...this.state.threadStates, [threadId]: next } });
  }

  // --- commands -------------------------------------------------------------
  async dispatch(command: Command): Promise<CommandResult> {
    return this.connection.request({ kind: "command", command });
  }

  /** Changes in the thread's workspace since it started (computed on demand by the runner). */
  threadDiff(threadId: string): Promise<ThreadDiff> {
    return this.connection.request({ kind: "threadDiff", threadId });
  }

  async pickFolder(): Promise<string | null> {
    const { path } = await this.connection.request({ kind: "pickFolder" });
    return path;
  }

  close() {
    this.workspaceUnsub?.();
    this.channel.close();
  }
}

function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  const i = list.findIndex((x) => x.id === item.id);
  if (i === -1) return [...list, item];
  const next = list.slice();
  next[i] = item;
  return next;
}
