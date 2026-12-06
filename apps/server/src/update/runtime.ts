import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

/**
 * Where a launched runner keeps its versions (all under the data dir, so updates need no sudo):
 *
 *   <data>/runtime/<version>/brenz   one immutable binary per installed version
 *   <data>/runtime/current.json      { version, previous }: what the launcher starts
 *   <data>/runtime/pending.json      an update the launcher has not finished (survives crashes)
 *   <data>/runtime/last-update.json  how the last update ended: committed or rolled_back
 *   <data>/runtime/launcher.pid      the launcher to signal (SIGHUP) when an update is staged
 *   <data>/snapshots/<update id>/    the event store before that update, for rollback
 */
export const Current = z.object({ version: z.string(), previous: z.string().optional() });
export type Current = z.infer<typeof Current>;

export const PendingUpdate = z.object({ id: z.string(), from: z.string(), to: z.string(), requestedAt: z.string() });
export type PendingUpdate = z.infer<typeof PendingUpdate>;

export const UpdateResult = z.object({
  id: z.string(),
  from: z.string(),
  to: z.string(),
  status: z.enum(["committed", "rolled_back", "refused"]),
  reason: z.string().optional(),
  at: z.string(),
});
export type UpdateResult = z.infer<typeof UpdateResult>;

export class RuntimeDir {
  readonly root: string;
  constructor(readonly dataDir: string) {
    this.root = join(dataDir, "runtime");
  }

  binary(version: string) {
    return join(this.root, safeVersion(version), "brenz");
  }
  get currentFile() {
    return join(this.root, "current.json");
  }
  get pendingFile() {
    return join(this.root, "pending.json");
  }
  get lastUpdateFile() {
    return join(this.root, "last-update.json");
  }
  get pidFile() {
    return join(this.root, "launcher.pid");
  }
  /** The runner's durable state that an update can migrate: the event store. */
  get storeDir() {
    return join(this.dataDir, "server");
  }
  snapshotDir(updateId: string) {
    return join(this.dataDir, "snapshots", updateId);
  }

  current(): Current | null {
    return readJson(this.currentFile, Current);
  }
  pending(): PendingUpdate | null {
    return readJson(this.pendingFile, PendingUpdate);
  }
  lastUpdate(): UpdateResult | null {
    return readJson(this.lastUpdateFile, UpdateResult);
  }

  setCurrent(current: Current) {
    writeDurable(this.currentFile, JSON.stringify(current, null, 2));
  }
  setPending(from: string, to: string): PendingUpdate {
    const pending = { id: randomUUID(), from, to, requestedAt: new Date().toISOString() };
    writeDurable(this.pendingFile, JSON.stringify(pending, null, 2));
    return pending;
  }
  clearPending() {
    rmSync(this.pendingFile, { force: true });
  }
  setLastUpdate(result: UpdateResult) {
    writeDurable(this.lastUpdateFile, JSON.stringify(result, null, 2));
  }

  /** Installs a binary for `version` from bytes, after checking its sha256. Never replaces an installed version. */
  install(version: string, bytes: Uint8Array, sha256?: string): string {
    const target = this.binary(version);
    if (sha256) {
      const actual = createHash("sha256").update(bytes).digest("hex");
      if (actual !== sha256) throw new Error(`Checksum mismatch for ${version}: expected ${sha256}, got ${actual}.`);
    }
    if (existsSync(target)) return target;
    writeDurable(target, bytes, 0o755);
    return target;
  }
}

/** Write to a temp file, fsync, rename, fsync the directory: a crash leaves the old file or the new one. */
export function writeDurable(path: string, data: string | Uint8Array, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  const fd = openSync(tmp, "w", mode);
  try {
    writeSync(fd, typeof data === "string" ? Buffer.from(data) : data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  chmodSync(tmp, mode);
  renameSync(tmp, path);
  try {
    const dirFd = openSync(dirname(path), "r");
    fsyncSync(dirFd);
    closeSync(dirFd);
  } catch {
    // directories cannot be fsynced everywhere
  }
}

function readJson<T>(path: string, schema: z.ZodType<T>): T | null {
  if (!existsSync(path)) return null;
  try {
    return schema.parse(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return null;
  }
}

const safeVersion = (version: string) => {
  if (!/^[0-9A-Za-z.+-]+$/.test(version)) throw new Error(`Invalid version "${version}".`);
  return version;
};
