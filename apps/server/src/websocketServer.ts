import { WebSocketServer } from "ws";
import { connect } from "./connection";
import type { Engine } from "./engine";

export interface WebSocketServerOptions {
  port: number;
  /** 127.0.0.1 by default: only this machine. Use 0.0.0.0 or a Tailscale IP to expose it, with a token. */
  host?: string;
  token?: string;
}

/** Serves the Brenz protocol as JSON frames over a plain WebSocket at ws://host:port/ws. */
export function startWebSocketServer(engine: Engine, options: WebSocketServerOptions): Promise<{ port: number; close(): void }> {
  const wss = new WebSocketServer({ port: options.port, host: options.host ?? "127.0.0.1", path: "/ws" });
  wss.on("connection", (socket) => {
    const conn = connect(engine, (frame) => socket.readyState === socket.OPEN && socket.send(JSON.stringify(frame)), {
      token: options.token,
    });
    socket.on("message", (data) => {
      try {
        conn.receive(JSON.parse(String(data)));
      } catch {
        // ignore malformed JSON
      }
    });
    socket.on("close", () => conn.close());
  });
  return new Promise((resolve, reject) => {
    wss.once("error", reject);
    wss.once("listening", () => {
      const address = (wss as unknown as { address(): { port: number } }).address();
      resolve({ port: address.port, close: () => wss.close() });
    });
  });
}
