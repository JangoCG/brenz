import { execFile } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Project, Thread, ThreadDiff } from "@brenz/protocol";
import type { WorkspaceProvider } from "./engine";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[], options: { okCodes?: number[] } = {}): Promise<string> {
  try {
    const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string; message: string };
    if (typeof e.code === "number" && options.okCodes?.includes(e.code)) return e.stdout ?? "";
    throw new Error((e.stderr || e.message).trim());
  }
}

/** Patches bigger than this are cut (the UI says so); a diff panel can't show more anyway. */
const MAX_PATCH = 2 * 1024 * 1024;

/**
 * One git worktree + branch per thread, like T3 Code / Conductor:
 *   <baseDir>/<project-name>-<project-id>/<thread-id>   on branch brenz/<thread-id>
 * branched from the repo's current HEAD. Threads can then run in parallel
 * without editing the same files, and each thread's work is a normal branch
 * you can review, commit, push and open a pull request for.
 */
export class GitWorktrees implements WorkspaceProvider {
  constructor(
    private readonly baseDir: string,
    private readonly options: { gh?: string } = {},
  ) {}

  async createWorktree(project: Project, threadId: string) {
    if (!project.path) return null;
    try {
      const repo = (await git(project.path, ["rev-parse", "--show-toplevel"])).trim();
      const baseCommit = (await git(repo, ["rev-parse", "--verify", "HEAD"])).trim(); // needs at least one commit
      const head = (await git(repo, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
      const dir = join(this.baseDir, `${slug(project.name)}-${project.id}`);
      mkdirSync(dir, { recursive: true });
      const path = join(dir, threadId);
      const branch = `brenz/${threadId.replace(/^thr_/, "")}`;
      await git(repo, ["worktree", "add", "-b", branch, path, "HEAD"]);
      return { path, branch, baseRef: head === "HEAD" ? null : head, baseCommit };
    } catch {
      return null; // not a git repo or no commits yet: work in the folder itself
    }
  }

  async diff(thread: Thread): Promise<ThreadDiff> {
    const cwd = requirePath(thread);
    const base = await this.base(thread, cwd);
    const head = (await git(cwd, ["rev-parse", "HEAD"])).trim();
    // Tracked changes (committed on the branch + uncommitted), then untracked files as additions.
    let patch = await git(cwd, ["diff", "--no-color", "--no-ext-diff", "--find-renames", base]);
    const untracked = (await git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
    let truncated = false;
    for (const file of untracked) {
      if (patch.length > MAX_PATCH) {
        truncated = true;
        break;
      }
      patch += await git(cwd, ["diff", "--no-color", "--no-index", "--", "/dev/null", file], { okCodes: [1] });
    }
    if (patch.length > MAX_PATCH) {
      patch = patch.slice(0, patch.lastIndexOf("\ndiff --git", MAX_PATCH) + 1 || MAX_PATCH);
      truncated = true;
    }
    const status = (await git(cwd, ["status", "--porcelain", "-z"])).split("\0").filter((l) => /^.. /.test(l));
    const commitsAhead = Number((await git(cwd, ["rev-list", "--count", `${base}..${head}`])).trim()) || 0;
    const branch = thread.workspace.branch;
    const baseRef = thread.workspace.baseRef ?? null;
    return {
      patch,
      baseRef,
      baseCommit: base,
      branch,
      commitsAhead,
      uncommittedFiles: status.length,
      truncated,
      canOpenPullRequest: Boolean(branch && branch !== baseRef && (await remoteUrl(cwd))),
    };
  }

  async commit(thread: Thread, message: string) {
    const cwd = requirePath(thread);
    await git(cwd, ["add", "-A"]);
    const staged = (await git(cwd, ["diff", "--cached", "--name-only", "-z"])).split("\0").filter(Boolean);
    if (staged.length === 0) throw new Error("Nothing to commit.");
    // Use the user's git identity; fall back to a neutral one so a fresh machine can still commit.
    const hasIdentity = Boolean((await git(cwd, ["config", "user.email"], { okCodes: [1] })).trim());
    const identity = hasIdentity ? [] : ["-c", "user.name=Brenz", "-c", "user.email=brenz@localhost"];
    await git(cwd, [...identity, "commit", "-m", message]);
    const commit = (await git(cwd, ["rev-parse", "HEAD"])).trim();
    return { commit, files: staged.length };
  }

  async openPullRequest(thread: Thread, input: { title: string; body: string }) {
    const cwd = requirePath(thread);
    const branch = thread.workspace.branch;
    if (!branch) throw new Error("This thread works directly in the project folder, so it has no branch to open a pull request from.");
    const base = thread.workspace.baseRef ?? (await defaultBranch(cwd));
    if (!base || base === branch) throw new Error("No base branch to open a pull request against.");
    const remote = await remoteUrl(cwd);
    if (!remote) throw new Error('The repository has no "origin" remote to push to.');

    await git(cwd, ["push", "-u", "origin", `${branch}:${branch}`]);

    const gh = this.options.gh ?? "gh";
    const existing = await run(gh, ["pr", "view", branch, "--json", "url", "--jq", ".url"], cwd);
    if (existing.ok && existing.stdout.trim()) return { url: existing.stdout.trim(), base, created: false };
    const created = await run(
      gh,
      ["pr", "create", "--head", branch, "--base", base, "--title", input.title, "--body", input.body],
      cwd,
    );
    const url = created.ok ? created.stdout.trim().split("\n").filter(Boolean).at(-1) : undefined;
    if (url && /^https?:\/\//.test(url)) return { url, base, created: true };
    // No GitHub CLI (or not signed in): hand the user the compare page instead.
    const compare = compareUrl(remote, base, branch);
    if (compare) return { url: compare, base, created: false };
    throw new Error(`Pushed ${branch}, but could not open a pull request: ${created.stderr.trim() || "unknown remote"}`);
  }

  /** The commit to diff against: where the thread's branch left its base. */
  private async base(thread: Thread, cwd: string): Promise<string> {
    const { baseRef, baseCommit, mode } = thread.workspace;
    if (mode === "local") return (await git(cwd, ["rev-parse", "HEAD"])).trim();
    for (const ref of [baseRef, baseCommit]) {
      if (!ref) continue;
      const mb = await git(cwd, ["merge-base", "HEAD", ref], { okCodes: [1, 128] }).catch(() => "");
      if (mb.trim()) return mb.trim();
    }
    const fallback = await defaultBranch(cwd);
    if (fallback) {
      const mb = await git(cwd, ["merge-base", "HEAD", fallback], { okCodes: [1, 128] }).catch(() => "");
      if (mb.trim()) return mb.trim();
    }
    return (await git(cwd, ["rev-parse", "HEAD"])).trim();
  }
}

function requirePath(thread: Thread): string {
  if (!thread.workspace.path) throw new Error("This thread has no folder.");
  return thread.workspace.path;
}

async function remoteUrl(cwd: string): Promise<string | null> {
  const url = (await git(cwd, ["remote", "get-url", "origin"], { okCodes: [2, 128] }).catch(() => "")).trim();
  return url || null;
}

async function defaultBranch(cwd: string): Promise<string | null> {
  const ref = (await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], { okCodes: [1, 128] }).catch(() => "")).trim();
  if (ref) return ref.replace(/^origin\//, "");
  for (const name of ["main", "master"]) {
    const ok = (await git(cwd, ["rev-parse", "--verify", "--quiet", name], { okCodes: [1, 128] }).catch(() => "")).trim();
    if (ok) return name;
  }
  return null;
}

/** https://github.com/o/r/compare/base...branch?expand=1 for GitHub remotes (https or ssh). */
export function compareUrl(remote: string, base: string, branch: string): string | null {
  const m = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?\/?$/.exec(remote.trim());
  if (!m) return null;
  return `https://github.com/${m[1]}/${m[2]}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;
}

async function run(cmd: string, args: string[], cwd: string): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, { cwd });
    return { ok: true, stdout, stderr };
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message: string };
    return { ok: false, stdout: e.stdout ?? "", stderr: e.stderr || e.message };
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "project";
