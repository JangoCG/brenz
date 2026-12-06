import type { ClientFrame, ResponseMap, ServerFrame, ThreadEvent, WorkspaceEvent } from "@brenz/protocol";
import type { Channel } from "./channel";

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;
export type Request = DistributiveOmit<ClientFrame, "id">;

let counter = 0;
const nextId = () => `r${Date.now().toString(36)}${(counter++).toString(36)}`;

/**
 * Request/response + subscription routing on top of a Channel.
 * Comparable to a typed RestTemplate/WebClient plus a message listener container.
 */
export class Connection {
  private pending = new Map<string, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private subscriptions = new Map<string, (event: ThreadEvent | WorkspaceEvent) => void>();

  constructor(readonly channel: Channel) {
    channel.onFrame((frame) => this.handle(frame));
    channel.onStatus((status) => {
      if (status !== "closed") return;
      // Server-side subscriptions die with the socket; callers resubscribe on reopen.
      this.subscriptions.clear();
      for (const [, p] of this.pending) p.reject(new Error("Connection closed"));
      this.pending.clear();
    });
  }

  request<K extends Request["kind"]>(frame: Extract<Request, { kind: K }>): Promise<ResponseMap[K]> {
    const id = nextId();
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.channel.send({ ...frame, id } as ClientFrame);
    });
  }

  async subscribeWorkspace(afterSeq: number, onEvent: (e: WorkspaceEvent) => void): Promise<() => void> {
    return this.subscribe({ kind: "subscribeWorkspace", afterSeq }, onEvent as (e: ThreadEvent | WorkspaceEvent) => void);
  }

  async subscribeThread(threadId: string, afterSeq: number, onEvent: (e: ThreadEvent) => void): Promise<() => void> {
    return this.subscribe({ kind: "subscribeThread", threadId, afterSeq }, onEvent as (e: ThreadEvent | WorkspaceEvent) => void);
  }

  /** The request id doubles as subscription id, so replayed events can arrive before the response. */
  private async subscribe(
    frame: Extract<Request, { kind: "subscribeWorkspace" | "subscribeThread" }>,
    onEvent: (e: ThreadEvent | WorkspaceEvent) => void,
  ) {
    const id = nextId();
    this.subscriptions.set(id, onEvent);
    try {
      await new Promise((resolve, reject) => {
        this.pending.set(id, { resolve, reject });
        this.channel.send({ ...frame, id } as ClientFrame);
      });
    } catch (error) {
      this.subscriptions.delete(id);
      throw error;
    }
    return () => {
      if (!this.subscriptions.delete(id)) return;
      if (this.channel.status === "open") this.request({ kind: "unsubscribe", subscriptionId: id }).catch(() => {});
    };
  }

  private handle(frame: ServerFrame) {
    if (frame.kind === "response") {
      const p = this.pending.get(frame.id);
      if (!p) return;
      this.pending.delete(frame.id);
      if (frame.ok) p.resolve(frame.result);
      else p.reject(new Error(frame.error));
      return;
    }
    this.subscriptions.get(frame.subscriptionId)?.(frame.event);
  }
}
