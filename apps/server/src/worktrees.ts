import { execFile } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { DiffFile, Project, ThreadDiff, ThreadWorkspace } from "@brenz/protocol";
import type { WorkspaceProvider } from "./engine";

const execAsync = promisify(execFile);
const MAX_PATCH = 2_000_000;

async function git(cwd: string, args: string[], okCodes: number[] = [0]): Promise<string> {
  try {
    const { stdout } = await execAsync("git", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    const e = error as { code?: number; stdout?: string; stderr?: string; message: string };
    if (typeof e.code === "number" && okCodes.includes(e.code)) return e.stdout ?? "";
    throw new Error((e.stderr ?? "").trim() || e.message);
  }
}

/**
 * Git side of a thread: one worktree + branch per thread (like T3 Code /
 * Conductor), plus diff, commit and "open PR" for the review panel.
 *
 *   <baseDir>/<project-name>-<project-id>/<thread-id>   on branch brenz/<thread-id>
 *
 * branched from the repo's current HEAD. Threads can then run in parallel
 * without editing the same files, and each thread's work is a normal branch
 * you can review, merge or push.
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
      const base = await this.describe(repo);
      if (!base) return null; // needs at least one commit
      const dir = join(this.baseDir, `${slug(project.name)}-${project.id}`);
      mkdirSync(dir, { recursive: true });
      const path = join(dir, threadId);
      const branch = `brenz/${threadId.replace(/^thr_/, "")}`;
      await git(repo, ["worktree", "add", "-b", branch, path, base.baseSha]);
      return { path, branch, ...base };
    } catch {
      return null; // not a git repo: work in the folder itself
    }
  }

  async describe(path: string) {
    try {
      const baseSha = (await git(path, ["rev-parse", "--verify", "HEAD"])).trim();
      const head = (await git(path, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
      return { baseSha, ...(head && head !== "HEAD" ? { baseBranch: head } : {}) };
    } catch {
      return null;
    }
  }

  async diff(workspace: ThreadWorkspace): Promise<ThreadDiff> {
    const cwd = workspace.path;
    const empty: ThreadDiff = { available: false, base: null, branch: workspace.branch, files: [], patch: "", truncated: false, dirty: false, commits: 0 };
    if (!cwd || !(await this.describe(cwd))) return empty;
    const base = workspace.baseSha ?? (await fallbackBase(cwd));

    const [nameStatus, numstat, untrackedRaw, tracked, status, commits] = await Promise.all([
      git(cwd, ["diff", "--name-status", "-z", "--find-renames", base]),
      git(cwd, ["diff", "--numstat", "-z", "--find-renames", base]),
      git(cwd, ["ls-files", "--others", "--exclude-standard", "-z"]),
      git(cwd, ["diff", "--no-color", "--find-renames", base]),
      git(cwd, ["status", "--porcelain"]),
      git(cwd, ["rev-list", "--count", `${base}..HEAD`]),
    ]);

    const files = parseNameStatus(nameStatus);
    const stats = parseNumstat(numstat);
    for (const f of files) {
      const s = stats.get(f.path);
      if (s) Object.assign(f, s);
    }

    let patch = tracked;
    for (const path of untrackedRaw.split("\0").filter(Boolean)) {
      const content = safeRead(join(cwd, path));
      const binary = content === null || content.includes(0);
      const additions = binary ? 0 : countLines(content);
      files.push({ path, status: "added", additions, deletions: 0, binary });
      if (patch.length < MAX_PATCH) patch += await git(cwd, ["diff", "--no-color", "--no-index", "--", "/dev/null", path], [1]);
    }
    files.sort((a, b) => a.path.localeCompare(b.path));

    const truncated = patch.length > MAX_PATCH;
    return {
      available: true,
      base: base.slice(0, 12),
      branch: workspace.branch,
      files,
      patch: truncated ? patch.slice(0, patch.lastIndexOf("\ndiff --git", MAX_PATCH) + 1 || MAX_PATCH) : patch,
      truncated,
      dirty: status.trim().length > 0,
      commits: Number(commits.trim()) || 0,
    };
  }

  async commit(workspace: ThreadWorkspace, message: string) {
    const cwd = requirePath(workspace);
    await git(cwd, ["add", "-A"]);
    const staged = (await git(cwd, ["diff", "--cached", "--name-only", "-z"])).split("\0").filter(Boolean);
    if (staged.length === 0) throw new Error("Nothing to commit.");
    await git(cwd, ["commit", "-q", "-m", message]);
    const sha = (await git(cwd, ["rev-parse", "HEAD"])).trim();
    return { sha, files: staged.length };
  }

  async openPullRequest(workspace: ThreadWorkspace, pr: { title: string; body: string }) {
    const cwd = requirePath(workspace);
    const branch = workspace.branch;
    if (!branch) throw new Error("Open PR works for threads that have their own worktree and branch.");
    if ((await git(cwd, ["status", "--porcelain"])).trim()) throw new Error("Commit the changes first.");
    const base = workspace.baseSha ?? (await fallbackBase(cwd));
    if ((await git(cwd, ["rev-list", "--count", `${base}..HEAD`])).trim() === "0") throw new Error("No commits on this branch yet.");
    const remote = (await git(cwd, ["remote", "get-url", "origin"]).catch(() => "")).trim();
    if (!remote) throw new Error("This repository has no `origin` remote to push to.");

    await git(cwd, ["push", "-u", "origin", branch]);

    const baseBranch = workspace.baseBranch ?? (await defaultBranch(cwd));
    try {
      const args = ["pr", "create", "--head", branch, "--title", pr.title, "--body", pr.body];
      if (baseBranch) args.push("--base", baseBranch);
      const { stdout } = await execAsync(this.options.gh ?? "gh", args, { cwd });
      const url = stdout.trim().split("\n").at(-1) ?? "";
      if (/^https?:\/\//.test(url)) return { url, created: true };
    } catch (error) {
      // Already open: gh prints the existing PR's URL.
      const stderr = String((error as { stderr?: string }).stderr ?? "");
      const existing = stderr.match(/https?:\/\/\S+\/pull\/\d+/);
      if (existing) return { url: existing[0], created: true };
      // gh missing or not signed in: fall back to the compare page.
    }
    const web = githubWebUrl(remote);
    if (!web) throw new Error("Pushed the branch, but couldn't open a pull request: install the GitHub CLI (`gh`) and sign in.");
    const compare = baseBranch ? `${encodeURIComponent(baseBranch)}...${encodeURIComponent(branch)}` : encodeURIComponent(branch);
    const query = new URLSearchParams({ expand: "1", title: pr.title, body: pr.body });
    return { url: `${web}/compare/${compare}?${query}`, created: false };
  }
}

function requirePath(workspace: ThreadWorkspace): string {
  if (!workspace.path) throw new Error("This thread has no folder.");
  return workspace.path;
}

/** Threads created before baseSha was recorded: compare against the default branch. */
async function fallbackBase(cwd: string): Promise<string> {
  for (const ref of ["origin/HEAD", "origin/main", "main", "origin/master", "master"]) {
    try {
      return (await git(cwd, ["merge-base", "HEAD", ref])).trim();
    } catch {}
  }
  return "HEAD";
}

async function defaultBranch(cwd: string): Promise<string | null> {
  try {
    return (await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).trim().replace(/^origin\//, "") || null;
  } catch {
    return null;
  }
}

/** git@github.com:o/r.git, https://github.com/o/r(.git), ssh://git@github.com/o/r -> https://github.com/o/r */
export function githubWebUrl(remote: string): string | null {
  const m = remote.trim().match(/github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/);
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

const STATUS: Record<string, DiffFile["status"]> = { A: "added", M: "modified", D: "deleted", R: "renamed", T: "modified", C: "added" };

export function parseNameStatus(raw: string): DiffFile[] {
  const tokens = raw.split("\0").filter((t) => t !== "");
  const files: DiffFile[] = [];
  for (let i = 0; i < tokens.length; ) {
    const code = tokens[i++]!;
    const kind = code[0]!;
    if (kind === "R" || kind === "C") {
      const oldPath = tokens[i++]!;
      const path = tokens[i++]!;
      files.push({ path, oldPath, status: STATUS[kind]!, additions: 0, deletions: 0, binary: false });
    } else {
      files.push({ path: tokens[i++]!, status: STATUS[kind] ?? "modified", additions: 0, deletions: 0, binary: false });
    }
  }
  return files;
}

export function parseNumstat(raw: string): Map<string, { additions: number; deletions: number; binary: boolean }> {
  const out = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  const tokens = raw.split("\0");
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (!t) continue;
    const [add, del, path] = t.split("\t");
    const binary = add === "-";
    const stat = { additions: binary ? 0 : Number(add), deletions: binary ? 0 : Number(del), binary };
    if (path) out.set(path, stat);
    else {
      // rename: "add\tdel\t" then old path, new path as separate tokens
      i += 2;
      if (tokens[i]) out.set(tokens[i]!, stat);
    }
  }
  return out;
}

function safeRead(path: string): Buffer | null {
  try {
    return readFileSync(path);
  } catch {
    return null;
  }
}

function countLines(content: Buffer): number {
  if (content.length === 0) return 0;
  let n = 0;
  for (const byte of content) if (byte === 10) n++;
  return content[content.length - 1] === 10 ? n : n + 1;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "project";
