#!/usr/bin/env bun
/**
 * `brenz serve`: run a Brenz runner headless, e.g. on a home server or VM
 * that the desktop app reaches over Tailscale. Threads keep running there
 * while your laptop is closed.
 *
 *   bun apps/server/src/bin.ts serve --host 0.0.0.0 --token <secret>
 */
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { DemoAgent, Engine } from "./index";
import { ClaudeCodeAgent, CodexAgent, FileStore, GitWorktrees, startWebSocketServer } from "./node";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: "4773" },
    host: { type: "string", default: "127.0.0.1" },
    token: { type: "string" },
    data: { type: "string", default: join(homedir(), ".brenz") },
  },
});

const command = positionals[0] ?? "serve";
if (command !== "serve") {
  console.error(`Unknown command "${command}". Usage: brenz serve [--host 0.0.0.0] [--port 4773] [--token <secret>]`);
  process.exit(1);
}

const exposed = values.host !== "127.0.0.1" && values.host !== "localhost";
const token = values.token ?? (exposed ? randomBytes(16).toString("hex") : undefined);

const engine = await Engine.create({
  store: new FileStore(join(values.data!, "server")),
  workspaces: new GitWorktrees(join(values.data!, "worktrees")),
  agents: { claude: new ClaudeCodeAgent(), codex: new CodexAgent(), demo: new DemoAgent() },
});
const server = await startWebSocketServer(engine, { port: Number(values.port), host: values.host, token });
console.log(`Brenz runner listening on ws://${values.host}:${server.port}/ws`);
console.log(`Data: ${values.data}`);
if (token) console.log(`Token: ${token}   (enter it in the desktop app under "Connect runner")`);

const stop = () => {
  engine.shutdown();
  server.close();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
