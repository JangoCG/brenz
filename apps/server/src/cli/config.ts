import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";

/**
 * Persistent settings of a headless runner, in <data>/runner.json (mode 0600).
 * Keeping the token here means a paired device stays paired across restarts.
 */
export interface RunnerConfig {
  token: string;
  name: string;
  /** Last address the runner advertised; `brenz pair` reuses it without starting a server. */
  advertisedUrl?: string;
  /** Extra env for agent CLIs, e.g. CLAUDE_CODE_OAUTH_TOKEN from `brenz login claude`. */
  agentEnv?: Record<string, string>;
  /** Desktop app only: "Allow phone and other devices" (see remoteAccess.ts). */
  remoteAccess?: { enabled: boolean; network: "tailscale" | "lan"; port: number };
}

export function configPath(dataDir: string) {
  return join(dataDir, "runner.json");
}

export function newToken() {
  return randomBytes(24).toString("base64url");
}

export function readRunnerConfig(dataDir: string): RunnerConfig | null {
  const path = configPath(dataDir);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<RunnerConfig>;
    if (typeof parsed.token !== "string" || !parsed.token) return null;
    return { name: defaultName(), ...parsed } as RunnerConfig;
  } catch {
    return null;
  }
}

/** Reads runner.json, creating it with a fresh token on first start. */
export function loadRunnerConfig(dataDir: string): RunnerConfig {
  const existing = readRunnerConfig(dataDir);
  if (existing) return existing;
  const config: RunnerConfig = { token: newToken(), name: defaultName() };
  writeRunnerConfig(dataDir, config);
  return config;
}

export function writeRunnerConfig(dataDir: string, config: RunnerConfig) {
  const path = configPath(dataDir);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export function updateRunnerConfig(dataDir: string, change: (config: RunnerConfig) => RunnerConfig): RunnerConfig {
  const next = change(loadRunnerConfig(dataDir));
  writeRunnerConfig(dataDir, next);
  return next;
}

export function defaultName(host = hostname()) {
  if (process.env.BRENZ_NAME) return process.env.BRENZ_NAME;
  const short = host.split(".")[0] ?? "";
  // Docker's default hostname is the container id: not a name anyone recognizes.
  if (!short || /^[0-9a-f]{12}$/.test(short)) return "runner";
  return short;
}
