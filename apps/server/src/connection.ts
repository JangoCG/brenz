import { ClientFrame, PROTOCOL_VERSION, type ServerFrame } from "@brenz/protocol";
import type { Engine } from "./engine";

export interface ConnectionOptions {
  /** If set, the client's hello must carry this token (remote access). */
  token?: string;
}

/**
 * One client connection, independent of the transport (WebSocket, IPC,
 * loopback). Like a Rails ActionCable channel instance or a Spring
 * WebSocketHandler session: it parses frames, answers requests and pushes
 * subscribed events.
 */
export function connect(engine: Engine, push: (frame: ServerFrame) => void, options: ConnectionOptions = {}) {
  const subscriptions = new Map<string, () => void>();
  let authed = !options.token;

  const respond = (id: string, result: unknown) => push({ kind: "response", id, ok: true, result });
  const fail = (id: string, error: string) => push({ kind: "response", id, ok: false, error });

  async function receive(raw: unknown) {
    const parsed = ClientFrame.safeParse(raw);
    if (!parsed.success) {
      const id = typeof raw === "object" && raw && "id" in raw ? String((raw as { id: unknown }).id) : "?";
      return fail(id, `Bad frame: ${parsed.error.issues[0]?.message ?? "invalid"}`);
    }
    const frame = parsed.data;
    try {
      if (frame.kind === "hello") {
        if (options.token && !sameToken(options.token, frame.token)) return fail(frame.id, "Invalid token");
        if (frame.protocol !== PROTOCOL_VERSION)
          return fail(frame.id, `Protocol mismatch: client ${frame.protocol}, server ${PROTOCOL_VERSION}`);
        authed = true;
        return respond(frame.id, { server: engine.serverInfo });
      }
      if (!authed) return fail(frame.id, "Say hello first");
      switch (frame.kind) {
        case "snapshot":
          return respond(frame.id, engine.snapshot());
        case "threadEvents":
          return respond(frame.id, engine.threadEventsAfter(frame.threadId, frame.afterSeq));
        case "command":
          return respond(frame.id, await engine.dispatch(frame.command));
        case "threadDiff":
          return respond(frame.id, await engine.threadDiff(frame.threadId));
        case "pickFolder":
          return respond(frame.id, { path: await engine.pickFolder() });
        case "unsubscribe":
          subscriptions.get(frame.subscriptionId)?.();
          subscriptions.delete(frame.subscriptionId);
          return respond(frame.id, null);
        case "subscribeWorkspace": {
          const subscriptionId = frame.id;
          // Replay, then live. Both happen synchronously, so nothing slips in between.
          for (const event of engine.workspaceEventsAfter(frame.afterSeq)) push({ kind: "workspaceEvent", subscriptionId, event });
          subscriptions.set(subscriptionId, engine.onWorkspaceEvent((event) => push({ kind: "workspaceEvent", subscriptionId, event })));
          return respond(frame.id, { subscriptionId });
        }
        case "subscribeThread": {
          const subscriptionId = frame.id;
          for (const event of engine.threadEventsAfter(frame.threadId, frame.afterSeq))
            push({ kind: "threadEvent", subscriptionId, event });
          subscriptions.set(
            subscriptionId,
            engine.onThreadEvent(frame.threadId, (event) => push({ kind: "threadEvent", subscriptionId, event })),
          );
          return respond(frame.id, { subscriptionId });
        }
      }
    } catch (error) {
      fail(frame.id, error instanceof Error ? error.message : String(error));
    }
  }

  return {
    receive: (frame: unknown) => void receive(frame),
    close() {
      for (const unsub of subscriptions.values()) unsub();
      subscriptions.clear();
    },
  };
}

/** Constant-time comparison (runs in the browser demo too, so no node:crypto). */
function sameToken(expected: string, given: string | undefined): boolean {
  if (typeof given !== "string" || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}
