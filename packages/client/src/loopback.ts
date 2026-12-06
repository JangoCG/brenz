import type { ClientFrame, ServerFrame } from "@brenz/protocol";
import { type Channel, type ConnectionStatus, Emitter } from "./channel";

/**
 * Server side of a loopback: whatever accepts client frames and pushes server
 * frames. @brenz/server's `connect()` returns exactly this shape.
 */
export interface FrameHandler {
  receive(frame: ClientFrame): void;
  close(): void;
}

/**
 * In-process channel: client and server in the same JS runtime. Frames are
 * still JSON round-tripped so behaviour matches a real network transport.
 */
export function createLoopbackChannel(connect: (push: (frame: ServerFrame) => void) => FrameHandler): Channel {
  const frames = new Emitter<ServerFrame>();
  const statuses = new Emitter<ConnectionStatus>();
  const handler = connect((frame) => {
    const copy = JSON.parse(JSON.stringify(frame)) as ServerFrame;
    queueMicrotask(() => frames.emit(copy));
  });
  return {
    status: "open",
    send(frame) {
      const copy = JSON.parse(JSON.stringify(frame)) as ClientFrame;
      queueMicrotask(() => handler.receive(copy));
    },
    onFrame: (l) => frames.on(l),
    onStatus: (l) => statuses.on(l),
    close() {
      handler.close();
      statuses.emit("closed");
    },
  };
}
