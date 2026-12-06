import { type ChildProcess, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fetchRunnerManifest } from "./feed";
import { type PendingUpdate, RuntimeDir, type UpdateResult } from "./runtime";
import { restoreSnapshot, takeSnapshot } from "./snapshot";
import { compareVersions, type UpdateChannel } from "./version";
import { downloadUpdate } from "./download";

/**
 * `brenz launch`: the stable process that systemd (or launchd) runs. It never updates itself; it
 * starts `<data>/runtime/<version>/brenz serve …` as a child and swaps that child on update.
 * Same commit boundary as T3 Code's service launcher (docs/internals/07_server-updates.md there):
 *
 *   1. the update is recorded durably (pending.json) before the old child stops
 *   2. after it stops, the event store is snapshotted once per update
 *   3. the new version starts as a trial (BRENZ_TRIAL=1): it loads the store, binds HTTP, and
 *      refuses clients until committed
 *   4. healthy within the timeout: the launcher writes current.json, then tells the child to
 *      accept clients (SIGUSR2)
 *   5. otherwise: stop the trial, restore the snapshot, start the old version again
 *
 * Clients read the outcome from /healthz (`update`), keyed by the update id.
 * Keep this file compatible with older runtimes: a launcher stays installed across many updates.
 */
export interface LauncherOptions {
  dataDir: string;
  /** Arguments passed to `brenz serve`. */
  serveArgs: string[];
  /** Where the runtime answers /healthz, e.g. http://127.0.0.1:4773. */
  healthUrl: string;
  /** The binary to seed the runtime with on first launch, and its version. */
  seed: { binary: string; version: string };
  trialTimeoutMs?: number;
  /** For tests: how to run a runtime binary. */
  command?: (binary: string, args: string[]) => [string, string[]];
  log?: (message: string) => void;
}

export class Launcher {
  readonly runtime: RuntimeDir;
  private child: ChildProcess | null = null;
  /** The child is an uncommitted trial: its exit is the trial's business, not a crash to restart. */
  private childIsTrial = false;
  private stopping = false;
  private busy: Promise<void> = Promise.resolve();
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly log: (message: string) => void;

  constructor(private readonly options: LauncherOptions) {
    this.runtime = new RuntimeDir(options.dataDir);
    this.log = options.log ?? ((message) => console.log(`[launcher] ${message}`));
  }

  async start() {
    this.seed();
    mkdirSync(dirname(this.runtime.pidFile), { recursive: true });
    writeFileSync(this.runtime.pidFile, String(process.pid));
    const pending = this.runtime.pending();
    if (pending) {
      this.log(`Finishing update ${pending.from} -> ${pending.to} that was interrupted.`);
      await this.applyUpdate(pending);
    } else {
      await this.startChild(this.runtime.current()!.version, false);
    }
  }

  /** Applies pending.json if there is one (what SIGHUP does). */
  requestUpdate(): Promise<void> {
    this.busy = this.busy.then(async () => {
      const pending = this.runtime.pending();
      if (pending) await this.applyUpdate(pending);
    });
    return this.busy;
  }

  async checkForUpdate(channel: UpdateChannel): Promise<void> {
    const current = this.runtime.current()!.version;
    const manifest = await fetchRunnerManifest(channel);
    if (compareVersions(manifest.version, current) <= 0) return;
    this.log(`Updating ${current} -> ${manifest.version} (${channel}).`);
    await downloadUpdate(this.runtime, manifest);
    this.runtime.setPending(current, manifest.version);
    await this.requestUpdate();
  }

  async stop() {
    this.stopping = true;
    if (this.restartTimer) clearTimeout(this.restartTimer);
    await this.stopCurrentChild();
    rmSync(this.runtime.pidFile, { force: true });
  }

  private async stopCurrentChild() {
    const child = this.child;
    this.child = null;
    await stopChild(child);
  }

  /**
   * First launch: the launcher's own binary becomes the first runtime. A launcher newer than the
   * current runtime (the install script ran again) goes in as a normal update, with trial and rollback.
   */
  private seed() {
    const { binary, version } = this.options.seed;
    const target = this.runtime.binary(version);
    if (!existsSync(target)) {
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(binary, target);
    }
    const current = this.runtime.current();
    if (!current) this.runtime.setCurrent({ version });
    else if (compareVersions(version, current.version) > 0 && !this.runtime.pending()) this.runtime.setPending(current.version, version);
  }

  private async applyUpdate(pending: PendingUpdate) {
    const { runtime } = this;
    const finish = (status: UpdateResult["status"], reason?: string) => {
      runtime.setLastUpdate({ id: pending.id, from: pending.from, to: pending.to, status, reason, at: new Date().toISOString() });
      runtime.clearPending();
    };
    if (!existsSync(runtime.binary(pending.to))) {
      finish("refused", `Version ${pending.to} is not installed.`);
      if (!this.child) await this.startChild(pending.from, false);
      return;
    }

    await this.stopCurrentChild();
    const snapshotDir = runtime.snapshotDir(pending.id);
    try {
      takeSnapshot(runtime.storeDir, snapshotDir);
    } catch (error) {
      finish("refused", errorMessage(error));
      this.log(`Update refused: ${errorMessage(error)}`);
      await this.startChild(pending.from, false);
      return;
    }

    const failure = await this.trial(pending);
    if (!failure) {
      runtime.setCurrent({ version: pending.to, previous: pending.from });
      finish("committed");
      this.childIsTrial = false;
      this.child?.kill("SIGUSR2");
      this.log(`Updated to ${pending.to}.`);
      return;
    }

    this.log(`Update to ${pending.to} failed (${failure}); rolling back to ${pending.from}.`);
    await this.stopCurrentChild();
    restoreSnapshot(runtime.storeDir, snapshotDir);
    runtime.setCurrent({ version: pending.from, previous: runtime.current()?.previous });
    finish("rolled_back", failure);
    await this.startChild(pending.from, false);
  }

  /** Starts `to` as a trial and waits until it is healthy. Returns why it failed, or null. */
  private async trial(pending: PendingUpdate): Promise<string | null> {
    const child = await this.startChild(pending.to, true, pending.id);
    let exited: string | null = null;
    child.once("exit", (code, signal) => {
      exited = `exited during the trial (${signal ?? `code ${code}`})`;
    });
    const deadline = Date.now() + (this.options.trialTimeoutMs ?? 60_000);
    while (Date.now() < deadline) {
      if (exited) return exited;
      const health = await probe(this.options.healthUrl);
      if (health?.version === pending.to && health.trial === true) return null;
      await sleep(250);
    }
    return exited ?? `not healthy within ${Math.round((this.options.trialTimeoutMs ?? 60_000) / 1000)}s`;
  }

  private async startChild(version: string, trial: boolean, updateId?: string): Promise<ChildProcess> {
    const binary = this.runtime.binary(version);
    const [command, args] = this.options.command?.(binary, this.options.serveArgs) ?? [binary, ["serve", ...this.options.serveArgs]];
    const child = spawn(command, args, {
      stdio: "inherit",
      env: {
        ...process.env,
        BRENZ_LAUNCHED: "1",
        BRENZ_TRIAL: trial ? "1" : "",
        BRENZ_UPDATE_ID: updateId ?? "",
      },
    });
    this.child = child;
    this.childIsTrial = trial;
    child.once("exit", (code, signal) => {
      if (this.child !== child || this.stopping || this.childIsTrial) return;
      this.child = null;
      this.log(`Runner ${version} exited (${signal ?? `code ${code}`}); restarting in 2s.`);
      this.restartTimer = setTimeout(() => {
        if (!this.child && !this.stopping) void this.startChild(this.runtime.current()!.version, false);
      }, 2_000);
    });
    return child;
  }
}

/** SIGTERM, then SIGKILL after 10s. */
async function stopChild(child: ChildProcess | null) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(timeout);
}

async function probe(url: string): Promise<{ version?: string; trial?: boolean } | null> {
  try {
    const response = await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(2_000) });
    return response.ok ? ((await response.json()) as { version?: string; trial?: boolean }) : null;
  } catch {
    return null;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
