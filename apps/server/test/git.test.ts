import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectThread } from "@brenz/client";
import { DemoAgent, Engine, MemoryStore } from "../src";
import { GitWorktrees, githubWebUrl, parseNameStatus, parseNumstat } from "../src/worktrees";

const run = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, encoding: "utf8" });

async function setup() {
  const root = mkdtempSync(join(tmpdir(), "brenz-git-"));
  const origin = join(root, "origin.git");
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  writeFileSync(join(repo, "a.txt"), "one\ntwo\n");
  writeFileSync(join(repo, "old.txt"), "keep me\n");
  run(repo, "add", ".");
  run(repo, "commit", "-qm", "init");
  run(repo, "remote", "add", "origin", origin);
  run(repo, "push", "-q", "origin", "main");
  // A fake GitHub CLI that "creates" a PR and records its arguments.
  const gh = join(root, "gh");
  writeFileSync(gh, `#!/bin/sh\necho "$@" > "${join(root, "gh-args")}"\necho "Creating pull request..."\necho https://github.com/acme/repo/pull/7\n`);
  chmodSync(gh, 0o755);

  const engine = await Engine.create({
    store: new MemoryStore(),
    agents: { claude: new DemoAgent(100) },
    workspaces: new GitWorktrees(join(root, "worktrees"), { gh }),
  });
  const p = await engine.dispatch({ type: "project.create", name: "Repo", path: repo, agent: "claude" });
  const t = await engine.dispatch({ type: "thread.create", projectId: (p as { id: string }).id });
  const threadId = (t as { id: string }).id;
  const thread = engine.snapshot().threads.find((x) => x.id === threadId)!;
  return { root, origin, repo, engine, threadId, wt: thread.workspace.path!, thread };
}

test("diff shows edits, deletions and new files in the thread's worktree", async () => {
  const { engine, threadId, wt, thread, root } = await setup();
  expect(thread.workspace.baseSha).toMatch(/^[0-9a-f]{40}$/);
  expect(thread.workspace.baseBranch).toBe("main");

  const clean = await engine.threadDiff(threadId);
  expect(clean).toMatchObject({ available: true, files: [], dirty: false, commits: 0, branch: thread.workspace.branch });

  writeFileSync(join(wt, "a.txt"), "one\nTWO\nthree\n");
  rmSync(join(wt, "old.txt"));
  writeFileSync(join(wt, "new.ts"), "export const x = 1;\n");
  const diff = await engine.threadDiff(threadId);
  expect(diff.dirty).toBe(true);
  expect(diff.files).toEqual([
    { path: "a.txt", status: "modified", additions: 2, deletions: 1, binary: false },
    { path: "new.ts", status: "added", additions: 1, deletions: 0, binary: false },
    { path: "old.txt", status: "deleted", additions: 0, deletions: 1, binary: false },
  ]);
  expect(diff.patch).toContain("+TWO");
  expect(diff.patch).toContain("+++ b/new.ts");
  expect(diff.patch).toContain("-keep me");
  rmSync(root, { recursive: true, force: true });
});

test("commit and open PR from a thread", async () => {
  const { engine, threadId, wt, origin, root } = await setup();
  const early = await engine.dispatch({ type: "thread.openPullRequest", threadId });
  expect(early).toEqual({ ok: false, error: "No commits on this branch yet." });

  writeFileSync(join(wt, "a.txt"), "changed\n");
  const dirty = await engine.dispatch({ type: "thread.openPullRequest", threadId });
  expect(dirty).toEqual({ ok: false, error: "Commit the changes first." });

  // No git identity in CI: pass one through the environment like a user's ~/.gitconfig would.
  process.env.GIT_AUTHOR_NAME = process.env.GIT_COMMITTER_NAME = "Brenz Test";
  process.env.GIT_AUTHOR_EMAIL = process.env.GIT_COMMITTER_EMAIL = "test@brenz.app";
  const commit = await engine.dispatch({ type: "thread.commit", threadId, message: "Change a" });
  expect(commit.ok).toBe(true);
  const nothing = await engine.dispatch({ type: "thread.commit", threadId, message: "again" });
  expect(nothing).toEqual({ ok: false, error: "Nothing to commit." });

  const after = await engine.threadDiff(threadId);
  expect(after).toMatchObject({ dirty: false, commits: 1 });
  expect(after.files.map((f) => f.path)).toEqual(["a.txt"]); // committed changes still count vs base

  const pr = await engine.dispatch({ type: "thread.openPullRequest", threadId, title: "My PR" });
  expect(pr).toEqual({ ok: true, url: "https://github.com/acme/repo/pull/7" });
  const branch = engine.snapshot().threads.find((t) => t.id === threadId)!.workspace.branch!;
  expect(execFileSync("git", ["--git-dir", origin, "branch", "--list", branch], { encoding: "utf8" })).toContain(branch);
  expect(execFileSync("cat", [join(root, "gh-args")], { encoding: "utf8" })).toContain(`--head ${branch} --title My PR`);

  const items = projectThread(engine.threadEventsAfter(threadId, 0)).items;
  expect(items.map((i) => i.kind)).toEqual(["commit", "pull-request"]);
  expect(items[0]).toMatchObject({ message: "Change a", files: 1 });
  rmSync(root, { recursive: true, force: true });
});

test("git output parsers and GitHub URLs", () => {
  expect(parseNameStatus("M\0a.ts\0R087\0old.ts\0new.ts\0A\0b.ts\0")).toEqual([
    { path: "a.ts", status: "modified", additions: 0, deletions: 0, binary: false },
    { path: "new.ts", oldPath: "old.ts", status: "renamed", additions: 0, deletions: 0, binary: false },
    { path: "b.ts", status: "added", additions: 0, deletions: 0, binary: false },
  ]);
  const stats = parseNumstat("1\t2\ta.ts\0" + "3\t0\t\0old.ts\0new.ts\0" + "-\t-\timg.png\0");
  expect(stats.get("a.ts")).toEqual({ additions: 1, deletions: 2, binary: false });
  expect(stats.get("new.ts")).toEqual({ additions: 3, deletions: 0, binary: false });
  expect(stats.get("img.png")).toEqual({ additions: 0, deletions: 0, binary: true });
  expect(githubWebUrl("git@github.com:JangoCG/brenz.git")).toBe("https://github.com/JangoCG/brenz");
  expect(githubWebUrl("https://github.com/JangoCG/brenz")).toBe("https://github.com/JangoCG/brenz");
  expect(githubWebUrl("/tmp/origin.git")).toBeNull();
});
