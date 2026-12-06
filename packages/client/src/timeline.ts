import type { ThreadEvent } from "@brenz/protocol";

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
    }
  }
  return { items, activeTurn, title };
}
