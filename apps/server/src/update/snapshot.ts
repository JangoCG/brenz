import { cpSync, existsSync, renameSync, rmSync, statfsSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Copies the event store before an update so a failed trial (bad migration, crash on start) can be
 * undone without down-migrations. Covers everything in the store dir, SQLite main/WAL/SHM files
 * included once the store moves to SQLite. Worktrees and repos are outside this boundary.
 *
 * A snapshot for an update id is taken once and never overwritten: a retry after a crash must not
 * replace the good copy with a half-migrated one.
 */
export function takeSnapshot(storeDir: string, snapshotDir: string): "taken" | "exists" | "empty" {
  if (existsSync(snapshotDir)) return "exists";
  if (!existsSync(storeDir)) return "empty";
  const needed = dirSize(storeDir);
  const free = freeBytes(snapshotDir);
  if (free !== null && free < needed * 1.2 + 16 * 1024 * 1024) {
    throw new Error(`Not enough disk space for a snapshot: need ${formatBytes(needed)}, ${formatBytes(free)} free.`);
  }
  const tmp = `${snapshotDir}.partial`;
  rmSync(tmp, { recursive: true, force: true });
  cpSync(storeDir, join(tmp, "store"), { recursive: true });
  renameSync(tmp, snapshotDir);
  return "taken";
}

export function restoreSnapshot(storeDir: string, snapshotDir: string) {
  const saved = join(snapshotDir, "store");
  rmSync(storeDir, { recursive: true, force: true });
  if (existsSync(saved)) cpSync(saved, storeDir, { recursive: true });
}

function dirSize(dir: string): number {
  let total = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    total += entry.isDirectory() ? dirSize(path) : statSync(path).size;
  }
  return total;
}

function freeBytes(near: string): number | null {
  let dir = near;
  while (!existsSync(dir)) {
    const parent = join(dir, "..");
    if (parent === dir) return null;
    dir = parent;
  }
  try {
    const stats = statfsSync(dir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

const formatBytes = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
