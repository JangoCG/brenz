import type { AccessMode, ApprovalDecision, ApprovalKind, Project, Thread, ThreadEventInput } from "@brenz/protocol";

/** What an agent emits during a turn. turn.started/turn.completed are emitted by the engine. */
export type AgentEvent =
  | Exclude<
      ThreadEventInput,
      { type: "turn.started" | "turn.completed" | "user.message" | "thread.renamed" | "approval.requested" | "approval.resolved" }
    >
  | { type: "agent.session"; sessionId: string };

export interface AgentTurnInput {
  project: Project;
  thread: Thread;
  turnId: string;
  prompt: string;
  accessMode: AccessMode;
  /** Resume token from a previous turn of this thread (e.g. Claude session id). */
  resume: string | null;
  /**
   * Ask the user for permission (shown as an approval card in the app). Resolves once they answer,
   * or with "cancel" when the turn is stopped first. Like a blocking Spring `@PreAuthorize` that
   * waits for a human.
   */
  requestApproval(request: ApprovalRequest): Promise<ApprovalDecision>;
}

export interface ApprovalRequest {
  kind: ApprovalKind;
  title: string;
  detail?: string | null;
  reason?: string | null;
  toolCallId?: string | null;
}

export interface AgentTurnResult {
  outcome: "completed" | "failed" | "interrupted";
  error?: string;
  costUsd?: number;
}

export interface AgentTurn {
  events: AsyncIterable<AgentEvent>;
  /** Resolves when the turn is over; events must be fully drained by then. */
  result: Promise<AgentTurnResult>;
  interrupt(): void;
}

/**
 * An agent adapter (Claude Code CLI, demo script, later Codex/ACP, or a
 * process on a remote runner). Like a Spring strategy bean selected by
 * project.agent.
 */
export interface Agent {
  startTurn(input: AgentTurnInput): AgentTurn;
}

/** Small async queue used by agents to turn callbacks into an AsyncIterable. */
export class EventQueue<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiters: ((r: IteratorResult<T>) => void)[] = [];
  private done = false;

  push(item: T) {
    if (this.done) return;
    const waiter = this.waiters.shift();
    if (waiter) waiter({ value: item, done: false });
    else this.items.push(item);
  }
  end() {
    this.done = true;
    for (const w of this.waiters.splice(0)) w({ value: undefined, done: true });
  }
  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item !== undefined) return Promise.resolve({ value: item, done: false });
        if (this.done) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => this.waiters.push(resolve));
      },
    };
  }
}
