import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { connect } from "./connection";
import type { Engine } from "./engine";

export interface WebSocketServerOptions {
  port: number;
  /** 127.0.0.1 by default: only this machine. Use 0.0.0.0 or a Tailscale IP to expose it, with a token. */
  host?: string;
  token?: string;
  /** Reported by /healthz, so the launcher can tell a new version came up. */
  version?: string;
  /**
   * Closed while the runner is an uncommitted update trial (see update/launcher.ts): /healthz
   * answers, clients are turned away until the launcher commits the update.
   */
  gate?: { open(): boolean };
  /** Extra /healthz fields, e.g. how the last update ended. */
  health?: () => Record<string, unknown>;
}

/**
 * Serves the Brenz protocol as JSON frames over a plain WebSocket at ws://host:port/ws.
 * GET /healthz answers 200 with the version (for Docker health checks, the update launcher and
 * "is it up?" probes); it reveals nothing else.
 */
export function startWebSocketServer(engine: Engine, options: WebSocketServerOptions): Promise<{ port: number; close(): void }> {
  const http = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          app: "brenz-runner",
          version: options.version,
          trial: options.gate ? !options.gate.open() : false,
          ...options.health?.(),
        }),
      );
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("Brenz runner: connect with the Brenz app at /ws\n");
  });
  const wss = new WebSocketServer({ server: http, path: "/ws" });
  wss.on("connection", (socket) => {
    if (options.gate && !options.gate.open()) {
      socket.close(1013, "Runner is updating, try again shortly");
      return;
    }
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
    http.once("error", reject);
    // ws re-emits the server's errors; without a listener a taken port would crash the process.
    wss.on("error", reject);
    http.listen(options.port, options.host ?? "127.0.0.1", () => {
      const address = http.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      resolve({
        port,
        close: () => {
          for (const client of wss.clients) client.terminate();
          wss.close();
          http.close();
        },
      });
    });
  });
}
