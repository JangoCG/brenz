import type { Project, Thread, ThreadEvent, WorkspaceEvent } from "@brenz/protocol";

/**
 * Persistence port. The engine only talks to this interface (think Spring Data
 * repository). MemoryStore is used for demos/tests, FileStore (./node) writes
 * append-only JSONL logs. A SQLite store can replace it later without touching
 * the engine.
 */
export interface Store {
  load(): Promise<StoreData>;
  appendWorkspaceEvent(event: WorkspaceEvent): void;
  appendThreadEvent(event: ThreadEvent): void;
  loadThreadEvents(threadId: string): Promise<ThreadEvent[]>;
  /** Agent-specific resume info, e.g. the Claude session id of a thread. */
  saveAgentSession(threadId: string, sessionId: string): void;
}

export interface StoreData {
  workspaceEvents: WorkspaceEvent[];
  agentSessions: Record<string, string>;
}

export class MemoryStore implements Store {
  workspaceEvents: WorkspaceEvent[] = [];
  threadEvents = new Map<string, ThreadEvent[]>();
  agentSessions: Record<string, string> = {};

  async load() {
    return { workspaceEvents: [...this.workspaceEvents], agentSessions: { ...this.agentSessions } };
  }
  appendWorkspaceEvent(event: WorkspaceEvent) {
    this.workspaceEvents.push(event);
  }
  appendThreadEvent(event: ThreadEvent) {
    const list = this.threadEvents.get(event.threadId) ?? [];
    list.push(event);
    this.threadEvents.set(event.threadId, list);
  }
  async loadThreadEvents(threadId: string) {
    return [...(this.threadEvents.get(threadId) ?? [])];
  }
  saveAgentSession(threadId: string, sessionId: string) {
    this.agentSessions[threadId] = sessionId;
  }
}

/** Fold workspace events into current projects/threads (event sourcing "replay"). */
export function foldWorkspace(events: WorkspaceEvent[]) {
  const projects = new Map<string, Project>();
  const threads = new Map<string, Thread>();
  for (const e of events) {
    if (e.type === "project.upserted") projects.set(e.project.id, e.project);
    else if (e.type === "project.deleted") {
      projects.delete(e.projectId);
      for (const [id, t] of threads) if (t.projectId === e.projectId) threads.delete(id);
    } else if (e.type === "thread.upserted") threads.set(e.thread.id, e.thread);
    else if (e.type === "thread.deleted") threads.delete(e.threadId);
  }
  return { projects, threads };
}
