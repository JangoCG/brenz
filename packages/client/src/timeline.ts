import type { ApprovalDecision, ApprovalKind, ThreadEvent } from "@brenz/protocol";

export type TimelineItem =
  | { kind: "user"; id: string; text: string; at: string }
  | { kind: "assistant"; id: string; turnId: string; text: string; streaming: boolean; at: string }
  | {
      kind: "tool";
      id: string;
      turnId: string;
      name: string;
      title: string;
      input: unknown;
      output: string | null;
      status: "running" | "done" | "error";
      at: string;
    }
  | {
      kind: "approval";
      /** = requestId */
      id: string;
      turnId: string;
      toolCallId: string | null;
      approvalKind: ApprovalKind;
      title: string;
      detail: string | null;
      reason: string | null;
      status: "pending" | ApprovalDecision | "expired";
      at: string;
    }
  | { kind: "git"; id: string; text: string; url: string | null; at: string }
  | {
      kind: "turn-end";
      id: string;
      turnId: string;
      outcome: "completed" | "failed" | "interrupted";
      error?: string;
      durationMs?: number;
      costUsd?: number;
      startedAt: string | null;
      at: string;
    };

export interface ThreadView {
  items: TimelineItem[];
  /** Id of the turn currently running, if any. */
  activeTurn: { turnId: string; startedAt: string } | null;
  title: string | null;
  /** Approval requests still waiting for an answer, oldest first. */
  pendingApprovals: Extract<TimelineItem, { kind: "approval" }>[];
}

/**
 * Pure projection of a thread's event log into what the UI renders.
 * Same idea as a read model / Rails "presenter": the event log is the truth,
 * this is just one way of looking at it.
 */
export function projectThread(events: readonly ThreadEvent[]): ThreadView {
  const items: TimelineItem[] = [];
  const assistantIndex = new Map<string, number>();
  const toolIndex = new Map<string, number>();
  const turnStarts = new Map<string, string>();
  const approvalIndex = new Map<string, number>();
  let activeTurn: ThreadView["activeTurn"] = null;
  let title: string | null = null;

  for (const e of events) {
    switch (e.type) {
      case "user.message":
        items.push({ kind: "user", id: e.messageId, text: e.text, at: e.at });
        break;
      case "turn.started":
        turnStarts.set(e.turnId, e.at);
        activeTurn = { turnId: e.turnId, startedAt: e.at };
        break;
      case "assistant.delta": {
        const i = assistantIndex.get(e.messageId);
        const existing = i === undefined ? undefined : items[i];
        if (existing?.kind === "assistant") existing.text += e.text;
        else {
          assistantIndex.set(e.messageId, items.length);
          items.push({ kind: "assistant", id: e.messageId, turnId: e.turnId, text: e.text, streaming: true, at: e.at });
        }
        break;
      }
      case "assistant.message": {
        const i = assistantIndex.get(e.messageId);
        const existing = i === undefined ? undefined : items[i];
        if (existing?.kind === "assistant") {
          existing.text = e.text;
          existing.streaming = false;
        } else {
          assistantIndex.set(e.messageId, items.length);
          items.push({ kind: "assistant", id: e.messageId, turnId: e.turnId, text: e.text, streaming: false, at: e.at });
        }
        break;
      }
      case "tool.call":
        toolIndex.set(e.toolCallId, items.length);
        items.push({
          kind: "tool",
          id: e.toolCallId,
          turnId: e.turnId,
          name: e.name,
          title: e.title,
          input: e.input,
          output: null,
          status: "running",
          at: e.at,
        });
        break;
      case "tool.result": {
        const i = toolIndex.get(e.toolCallId);
        const existing = i === undefined ? undefined : items[i];
        if (existing?.kind === "tool") {
          existing.output = e.output;
          existing.status = e.isError ? "error" : "done";
        }
        break;
      }
      case "turn.completed":
        for (const item of items) {
          if (item.kind === "tool" && item.turnId === e.turnId && item.status === "running")
            item.status = e.outcome === "completed" ? "done" : "error";
          if (item.kind === "assistant" && item.turnId === e.turnId) item.streaming = false;
        }
        items.push({
          kind: "turn-end",
          id: `${e.turnId}:end`,
          turnId: e.turnId,
          outcome: e.outcome,
          error: e.error,
          durationMs: e.durationMs,
          costUsd: e.costUsd,
          startedAt: turnStarts.get(e.turnId) ?? null,
          at: e.at,
        });
        if (activeTurn?.turnId === e.turnId) activeTurn = null;
        break;
      case "thread.renamed":
        title = e.title;
        break;
      case "git.committed":
        items.push({
          kind: "git",
          id: `${e.seq}:git`,
          text: `Committed ${e.files} file${e.files === 1 ? "" : "s"}: ${e.message}`,
          url: null,
          at: e.at,
        });
        break;
      case "pullRequest.opened":
        items.push({
          kind: "git",
          id: `${e.seq}:pr`,
          text: /\/pull\/\d+/.test(e.url)
            ? `Pull request opened: ${e.branch} → ${e.base}`
            : `Pushed ${e.branch}, pull request ready to create`,
          url: e.url,
          at: e.at,
        });
        break;
      case "approval.requested":
        approvalIndex.set(e.requestId, items.length);
        items.push({
          kind: "approval",
          id: e.requestId,
          turnId: e.turnId,
          toolCallId: e.toolCallId,
          approvalKind: e.kind,
          title: e.title,
          detail: e.detail,
          reason: e.reason,
          status: "pending",
          at: e.at,
        });
        break;
      case "approval.resolved": {
        const i = approvalIndex.get(e.requestId);
        const existing = i === undefined ? undefined : items[i];
        if (existing?.kind === "approval") existing.status = e.decision;
        break;
      }
    }
  }
  const pendingApprovals = items.filter(
    (i): i is Extract<TimelineItem, { kind: "approval" }> => i.kind === "approval" && i.status === "pending",
  );
  return { items, activeTurn, title, pendingApprovals };
}
