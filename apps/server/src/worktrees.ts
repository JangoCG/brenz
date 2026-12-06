import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Project } from "@brenz/protocol";
import type { WorkspaceProvider } from "./engine";

const exec = promisify(execFile);

/**
 * One git worktree + branch per thread, like T3 Code / Conductor:
 *   <baseDir>/<project-name>-<project-id>/<thread-id>   on branch brenz/<thread-id>
 * branched from the repo's current HEAD. Threads can then run in parallel
 * without editing the same files, and each thread's work is a normal branch
 * you can review, merge or push.
 */
export class GitWorktrees implements WorkspaceProvider {
  constructor(private readonly baseDir: string) {}

  async createWorktree(project: Project, threadId: string) {
    if (!project.path) return null;
    try {
      const { stdout } = await exec("git", ["rev-parse", "--show-toplevel"], { cwd: project.path });
      const repo = stdout.trim();
      await exec("git", ["rev-parse", "--verify", "HEAD"], { cwd: repo }); // needs at least one commit
      const dir = join(this.baseDir, `${slug(project.name)}-${project.id}`);
      mkdirSync(dir, { recursive: true });
      const path = join(dir, threadId);
      const branch = `brenz/${threadId.replace(/^thr_/, "")}`;
      await exec("git", ["worktree", "add", "-b", branch, path, "HEAD"], { cwd: repo });
      return { path, branch };
    } catch {
      return null; // not a git repo or no commits yet: work in the folder itself
    }
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "project";
