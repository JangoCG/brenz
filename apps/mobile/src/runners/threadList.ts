import type { ClientState } from "@brenz/client";
import type { Project, Thread } from "@brenz/protocol";

export interface ThreadRow {
  key: string;
  runnerId: string;
  runnerName: string;
  thread: Thread;
  project: Project | undefined;
}

export interface RunnerSnapshot {
  id: string;
  name: string;
  state: ClientState;
}

/** All threads of all runners: waiting for approval, then working, then newest activity (like T3's home list). */
export function mergeThreads(runners: readonly RunnerSnapshot[], query = ""): ThreadRow[] {
  const q = query.trim().toLowerCase();
  const rows: ThreadRow[] = [];
  for (const runner of runners) {
    const projects = new Map(runner.state.projects.map((p) => [p.id, p]));
    for (const thread of runner.state.threads) {
      const project = projects.get(thread.projectId);
      if (q && !`${thread.title} ${project?.name ?? ""} ${runner.name}`.toLowerCase().includes(q)) continue;
      rows.push({ key: `${runner.id}:${thread.id}`, runnerId: runner.id, runnerName: runner.name, thread, project });
    }
  }
  const rank = (t: Thread) => (t.pendingApprovals ? 0 : t.status === "running" ? 1 : 2);
  rows.sort((a, b) => {
    if (rank(a.thread) !== rank(b.thread)) return rank(a.thread) - rank(b.thread);
    return b.thread.updatedAt.localeCompare(a.thread.updatedAt);
  });
  return rows;
}

export type RunnerHealth = "online" | "connecting" | "offline" | "error";

export function runnerHealth(state: ClientState): RunnerHealth {
  if (state.status === "open" && state.ready) return "online";
  if (state.error && state.status !== "connecting") return "error";
  if (state.status === "closed") return "offline";
  return "connecting";
}
