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
 *   brenz launch [serve options]                 run `serve` under the update launcher (what the service runs)
 *   brenz update [--channel stable|nightly]      install the newest release; rolls back if it fails to start
 *   brenz version
 *
 * Every option also reads an env var (BRENZ_HOST, BRENZ_PORT, BRENZ_TOKEN, BRENZ_DATA,
 * BRENZ_NAME, BRENZ_PUBLIC_URL), which is how the Docker image is configured.
 */
import { existsSync, readFileSync, watchFile } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { advertisedAddress, inDocker } from "./cli/address";
import { configPath, loadRunnerConfig, newToken, readRunnerConfig, updateRunnerConfig } from "./cli/config";
import { checkTools, formatChecks } from "./cli/doctor";
import { loginClaude, loginCodex } from "./cli/login";
import { pairingBlock } from "./cli/pairing";
import { DemoAgent, Engine } from "./index";
import { ClaudeCodeAgent, CodexAgent, FileStore, GitWorktrees, startWebSocketServer } from "./node";
import { downloadUpdate } from "./update/download";
import { fetchRunnerManifest } from "./update/feed";
import { Launcher } from "./update/launcher";
import { RuntimeDir } from "./update/runtime";
import { compareVersions, isNightly, RUNNER_VERSION, type UpdateChannel } from "./update/version";

const USAGE = `Usage:
  brenz serve [--host 0.0.0.0] [--port 4773] [--name homebox] [--public-url ws://host:4773/ws] [--token <secret>]
  brenz pair [--rotate]
  brenz login claude [<sk-ant-oat… token>]
  brenz login codex
  brenz doctor
  brenz launch [serve options] [--auto-update stable|nightly|off]
  brenz update [--channel stable|nightly] [--check]
  brenz version

Options (and env vars): --data (BRENZ_DATA, default ~/.brenz), --host (BRENZ_HOST),
--port (BRENZ_PORT), --token (BRENZ_TOKEN), --name (BRENZ_NAME), --public-url (BRENZ_PUBLIC_URL),
--auto-update (BRENZ_AUTO_UPDATE), update feed mirror: BRENZ_UPDATE_FEED_URL.`;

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
    channel: { type: "string" },
    check: { type: "boolean", default: false },
    "auto-update": { type: "string", default: env.BRENZ_AUTO_UPDATE ?? "off" },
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
  case "launch":
    await launch();
    break;
  case "update":
    process.exit(await update());
    break;
  case "version": {
    const current = new RuntimeDir(dataDir).current();
    console.log(current && current.version !== RUNNER_VERSION ? `${RUNNER_VERSION} (launcher), runner ${current.version}` : RUNNER_VERSION);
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

  // Started by `brenz launch` as an update trial: load the store and answer /healthz, but take no
  // clients until the launcher has committed this version (SIGUSR2).
  let gateOpen = env.BRENZ_TRIAL !== "1";
  process.on("SIGUSR2", () => {
    gateOpen = true;
  });
  const runtime = new RuntimeDir(dataDir);

  const engine = await Engine.create({
    store: new FileStore(join(dataDir, "server")),
    workspaces: new GitWorktrees(join(dataDir, "worktrees")),
    agents: { claude: new ClaudeCodeAgent(), codex: new CodexAgent(), demo: new DemoAgent() },
    version: RUNNER_VERSION,
  });
  const server = await startWebSocketServer(engine, {
    port: Number(values.port),
    host: values.host,
    token,
    version: RUNNER_VERSION,
    gate: { open: () => gateOpen },
    health: () => ({ update: runtime.lastUpdate() ?? undefined }),
  });
  const address = await advertisedAddress({ host: values.host!, port: server.port, publicUrl: values["public-url"] });
  updateRunnerConfig(dataDir, (c) => ({ ...c, advertisedUrl: address.url }));

  console.log(`Brenz runner "${config.name}" ${RUNNER_VERSION} listening on ${values.host}:${server.port}`);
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

/** The address the launcher probes: the runner itself listens on `--host`. */
function localHealthUrl(): string {
  const host = values.host!;
  const probeHost = host === "0.0.0.0" || host === "::" || host === "" ? "127.0.0.1" : host.includes(":") ? `[${host}]` : host;
  return `http://${probeHost}:${values.port}`;
}

function parseChannel(value: string | undefined): UpdateChannel | "off" | null {
  return value === "stable" || value === "nightly" || value === "off" ? value : null;
}

async function launch() {
  if (inDocker()) {
    console.error("Inside Docker, update by pulling a new image (ghcr.io/jangocg/brenz-runner). Run `brenz serve` instead.");
    process.exit(1);
  }
  if (basename(process.execPath).startsWith("bun") || basename(process.execPath).startsWith("node")) {
    console.error("`brenz launch` runs the compiled brenz binary (see https://brenz.app/install.sh). From source, use `brenz serve`.");
    process.exit(1);
  }
  const autoUpdate = parseChannel(values["auto-update"]);
  if (!autoUpdate) {
    console.error(`--auto-update must be stable, nightly or off (got "${values["auto-update"]}").`);
    process.exit(1);
  }
  const launchIndex = process.argv.indexOf("launch");
  const serveArgs = [...process.argv.slice(launchIndex + 1), "--data", dataDir];
  const launcher = new Launcher({
    dataDir,
    serveArgs,
    healthUrl: localHealthUrl(),
    seed: { binary: process.execPath, version: RUNNER_VERSION },
  });
  await launcher.start();
  process.on("SIGHUP", () => void launcher.requestUpdate());
  const stop = async () => {
    await launcher.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void stop());
  process.on("SIGTERM", () => void stop());
  if (autoUpdate !== "off") {
    const check = () => launcher.checkForUpdate(autoUpdate).catch((error) => console.error(`[launcher] Update check failed: ${error}`));
    setTimeout(check, 5 * 60 * 1000);
    setInterval(check, 6 * 60 * 60 * 1000);
  }
}

async function update(): Promise<number> {
  const runtime = new RuntimeDir(dataDir);
  const current = runtime.current()?.version ?? RUNNER_VERSION;
  const channel = parseChannel(values.channel ?? (isNightly(current) ? "nightly" : "stable"));
  if (!channel || channel === "off") {
    console.error("--channel must be stable or nightly.");
    return 1;
  }
  if (inDocker()) {
    console.error(`Inside Docker, update the image instead: docker pull ghcr.io/jangocg/brenz-runner:${channel === "nightly" ? "nightly" : "latest"}`);
    return 1;
  }
  const manifest = await fetchRunnerManifest(channel);
  if (compareVersions(manifest.version, current) <= 0) {
    console.log(`Brenz runner ${current} is up to date (${channel}: ${manifest.version}).`);
    return 0;
  }
  if (values.check) {
    console.log(`Update available: ${current} -> ${manifest.version} (${channel}). Install it with: brenz update`);
    return 0;
  }
  if (!runtime.current()) {
    console.error("This runner is not managed by `brenz launch`. Install the service again to get updates:\n  curl -fsSL https://brenz.app/install.sh | sh");
    return 1;
  }
  console.log(`Downloading ${manifest.tag}…`);
  await downloadUpdate(runtime, manifest);
  const pending = runtime.setPending(current, manifest.version);
  const pid = existsSync(runtime.pidFile) ? Number(readFileSync(runtime.pidFile, "utf8")) : 0;
  try {
    if (!pid) throw new Error("no launcher");
    process.kill(pid, "SIGHUP");
  } catch {
    console.log(`Staged ${manifest.version}. It is installed when the runner starts next (e.g. sudo systemctl restart brenz).`);
    return 0;
  }
  console.log(`Installing ${manifest.version}: the runner restarts, and rolls back if the new version fails to start…`);
  for (let i = 0; i < 240; i++) {
    const result = runtime.lastUpdate();
    if (result?.id === pending.id) {
      if (result.status === "committed") console.log(`Updated to ${result.to}.`);
      else console.error(`Update ${result.status === "refused" ? "refused" : "rolled back"}: ${result.reason ?? "unknown reason"}. Still on ${result.from}.`);
      return result.status === "committed" ? 0 : 1;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  console.error("The launcher did not finish the update within 2 minutes. Check the runner's logs.");
  return 1;
}
