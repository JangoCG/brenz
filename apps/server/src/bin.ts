#!/usr/bin/env bun
/**
 * `brenz`: run a Brenz runner headless, e.g. on a home server or VM that the
 * desktop and phone apps reach over Tailscale. Threads keep running there
 * while your laptop is closed.
 *
 *   brenz serve [--host 0.0.0.0] [--port 4773]   start the runner, print pairing link + QR
 *   brenz pair [--rotate]                        print the pairing link again (new token with --rotate)
 *   brenz login claude|codex                     sign the agent CLIs in with your own subscription
 *   brenz doctor                                 check git, claude and codex
 *
 * Every option also reads an env var (BRENZ_HOST, BRENZ_PORT, BRENZ_TOKEN, BRENZ_DATA,
 * BRENZ_NAME, BRENZ_PUBLIC_URL), which is how the Docker image is configured.
 */
import { watchFile } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { advertisedAddress, inDocker } from "./cli/address";
import { configPath, loadRunnerConfig, newToken, readRunnerConfig, updateRunnerConfig } from "./cli/config";
import { checkTools, formatChecks } from "./cli/doctor";
import { loginClaude, loginCodex } from "./cli/login";
import { pairingBlock } from "./cli/pairing";
import { DemoAgent, Engine } from "./index";
import { ClaudeCodeAgent, CodexAgent, FileStore, GitWorktrees, startWebSocketServer } from "./node";

const USAGE = `Usage:
  brenz serve [--host 0.0.0.0] [--port 4773] [--name homebox] [--public-url ws://host:4773/ws] [--token <secret>]
  brenz pair [--rotate]
  brenz login claude [<sk-ant-oat… token>]
  brenz login codex
  brenz doctor

Options (and env vars): --data (BRENZ_DATA, default ~/.brenz), --host (BRENZ_HOST),
--port (BRENZ_PORT), --token (BRENZ_TOKEN), --name (BRENZ_NAME), --public-url (BRENZ_PUBLIC_URL).`;

const env = process.env;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string", default: env.BRENZ_PORT ?? "4773" },
    host: { type: "string", default: env.BRENZ_HOST ?? "127.0.0.1" },
    token: { type: "string", default: env.BRENZ_TOKEN },
    data: { type: "string", default: env.BRENZ_DATA ?? join(homedir(), ".brenz") },
    name: { type: "string", default: env.BRENZ_NAME },
    "public-url": { type: "string", default: env.BRENZ_PUBLIC_URL },
    rotate: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const dataDir = values.data!;
const command = values.help ? "help" : (positionals[0] ?? "serve");

switch (command) {
  case "serve":
    await serve();
    break;
  case "pair":
    await pair();
    break;
  case "login":
    process.exit(await login(positionals[1]));
    break;
  case "doctor": {
    const checks = await checkTools(withAgentEnv());
    console.log(`Brenz runner check (data: ${dataDir})\n\n${formatChecks(checks)}`);
    const ready = checks.some((c) => (c.name === "claude" || c.name === "codex") && c.version && c.signedIn);
    process.exit(checks[0]?.version && ready ? 0 : 1);
    break;
  }
  case "help":
    console.log(USAGE);
    break;
  default:
    console.error(`Unknown command "${command}".\n\n${USAGE}`);
    process.exit(1);
}

/** process.env plus the agent env saved by `brenz login`. */
function withAgentEnv(): NodeJS.ProcessEnv {
  return { ...env, ...readRunnerConfig(dataDir)?.agentEnv };
}

async function serve() {
  let config = loadRunnerConfig(dataDir);
  if (values.name && values.name !== config.name) config = updateRunnerConfig(dataDir, (c) => ({ ...c, name: values.name! }));
  const token = values.token || config.token;
  const applyAgentEnv = (agentEnv: Record<string, string> | undefined) => Object.assign(process.env, agentEnv);
  applyAgentEnv(config.agentEnv);
  // `brenz login claude` in another shell (or `docker exec`) takes effect without a restart.
  watchFile(configPath(dataDir), { interval: 2_000 }, () => applyAgentEnv(readRunnerConfig(dataDir)?.agentEnv));

  const engine = await Engine.create({
    store: new FileStore(join(dataDir, "server")),
    workspaces: new GitWorktrees(join(dataDir, "worktrees")),
    agents: { claude: new ClaudeCodeAgent(), codex: new CodexAgent(), demo: new DemoAgent() },
  });
  const server = await startWebSocketServer(engine, { port: Number(values.port), host: values.host, token });
  const address = await advertisedAddress({ host: values.host!, port: server.port, publicUrl: values["public-url"] });
  updateRunnerConfig(dataDir, (c) => ({ ...c, advertisedUrl: address.url }));

  console.log(`Brenz runner "${config.name}" listening on ${values.host}:${server.port}`);
  console.log(`Data: ${dataDir}\n`);
  console.log(formatChecks(await checkTools(process.env)));
  console.log(await pairingBlock({ url: address.url, token, name: config.name }));
  console.log(addressNote(address.via));

  const stop = () => {
    engine.shutdown();
    server.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}

function addressNote(via: Awaited<ReturnType<typeof advertisedAddress>>["via"]): string {
  switch (via) {
    case "public-url":
      return "Address from --public-url / BRENZ_PUBLIC_URL.";
    case "tailscale":
      return "Address is this machine's Tailscale name: works from every device on your tailnet.";
    case "local":
      return "Only reachable from this machine. Use --host 0.0.0.0 (or your Tailscale IP) to pair other devices.";
    case "lan":
      return inDocker()
        ? "Inside Docker the runner can't see your Tailscale name. Set BRENZ_PUBLIC_URL (e.g. ws://homebox.tail1234.ts.net:4773/ws) so the pairing link points at the host."
        : "Address is this machine's local network IP. Install Tailscale to reach the runner from anywhere.";
  }
}

async function pair() {
  let config = loadRunnerConfig(dataDir);
  if (values.rotate) {
    config = updateRunnerConfig(dataDir, (c) => ({ ...c, token: newToken() }));
    console.log("New token saved. Restart the runner; devices paired with the old token must pair again.");
  }
  const url =
    values["public-url"] || !config.advertisedUrl
      ? (await advertisedAddress({ host: values.host === "127.0.0.1" ? "0.0.0.0" : values.host!, port: Number(values.port), publicUrl: values["public-url"] })).url
      : config.advertisedUrl;
  console.log(await pairingBlock({ url, token: values.token || config.token, name: config.name }));
}

async function login(agent: string | undefined): Promise<number> {
  if (agent === "claude") return loginClaude(dataDir, positionals[2]);
  if (agent === "codex") return loginCodex();
  console.error(`Usage: brenz login claude|codex`);
  return 1;
}
