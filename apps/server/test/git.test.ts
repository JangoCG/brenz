import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parsePatch } from "@brenz/client";
import { DemoAgent, Engine, MemoryStore } from "../src";
import { compareUrl, GitWorktrees } from "../src/node";

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function setup() {
  const root = mkdtempSync(join(tmpdir(), "brenz-git-"));
  const origin = join(root, "origin.git");
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
  const repo = join(root, "repo");
  execFileSync("git", ["clone", "-q", origin, repo]);
  sh(repo, "config", "user.email", "dev@example.com");
  sh(repo, "config", "user.name", "Dev");
  sh(repo, "checkout", "-q", "-b", "main");
  writeFileSync(join(repo, "cart.ts"), "export const total = (a: number) => a - 1;\n");
  sh(repo, "add", ".");
  sh(repo, "commit", "-qm", "init");
  sh(repo, "push", "-q", "-u", "origin", "main");
  return { root, origin, repo };
}

async function engineFor(root: string, repo: string, gh?: string) {
  const engine = await Engine.create({
    store: new MemoryStore(),
    agents: { claude: new DemoAgent(200) },
    workspaces: new GitWorktrees(join(root, "worktrees"), { gh }),
  });
  const p = (await engine.dispatch({ type: "project.create", name: "Shop", path: repo, agent: "claude" })) as { id: string };
  const t = (await engine.dispatch({ type: "thread.create", projectId: p.id })) as { id: string };
  return { engine, threadId: t.id };
}

test("diff shows committed, uncommitted and untracked changes vs. the base branch", async () => {
  const { root, repo } = setup();
  const { engine, threadId } = await engineFor(root, repo);
  const thread = engine.snapshot().threads[0]!;
  expect(thread.workspace).toMatchObject({ mode: "worktree", baseRef: "main" });
  const wt = thread.workspace.path!;

  expect((await engine.threadDiff(threadId)).patch).toBe("");
  writeFileSync(join(wt, "cart.ts"), "export const total = (a: number) => a * 0.9;\n");
  writeFileSync(join(wt, "new.ts"), "export {};\n");
  // The base moving on doesn't leak into the thread's diff.
  writeFileSync(join(repo, "other.ts"), "x\n");
  sh(repo, "add", ".");
  sh(repo, "commit", "-qm", "unrelated");

  const diff = await engine.threadDiff(threadId);
  expect(diff).toMatchObject({ baseRef: "main", branch: thread.workspace.branch, commitsAhead: 0, uncommittedFiles: 2, canOpenPullRequest: true });
  const files = parsePatch(diff.patch);
  expect(files.map((f) => [f.path, f.status, f.additions, f.deletions])).toEqual([
    ["cart.ts", "modified", 1, 1],
    ["new.ts", "added", 1, 0],
  ]);

  // Commit everything with the thread title as default message.
  const commit = await engine.dispatch({ type: "thread.commit", threadId, message: "Apply discount" });
  expect(commit.ok).toBe(true);
  expect(sh(wt, "log", "-1", "--format=%s")).toBe("Apply discount");
  const after = await engine.threadDiff(threadId);
  expect(after).toMatchObject({ commitsAhead: 1, uncommittedFiles: 0 });
  expect(parsePatch(after.patch).length).toBe(2);
  expect(engine.threadEventsAfter(threadId, 0).at(-1)).toMatchObject({ type: "git.committed", files: 2, message: "Apply discount" });
  expect((await engine.dispatch({ type: "thread.commit", threadId })).ok).toBe(false); // nothing left
});

test("open pull request commits leftovers, pushes and uses gh", async () => {
  const { root, origin, repo } = setup();
  const gh = join(root, "gh");
  writeFileSync(
    gh,
    `#!/bin/sh\necho "$@" >> ${join(root, "gh.log")}\nif [ "$1 $2" = "pr view" ]; then exit 1; fi\necho https://github.com/acme/shop/pull/7\n`,
  );
  chmodSync(gh, 0o755);
  const { engine, threadId } = await engineFor(root, repo, gh);
  const thread = engine.snapshot().threads[0]!;
  writeFileSync(join(thread.workspace.path!, "cart.ts"), "changed\n");

  const result = await engine.dispatch({ type: "thread.openPullRequest", threadId, title: "Fix discount" });
  expect(result).toEqual({ ok: true, url: "https://github.com/acme/shop/pull/7" });
  expect(sh(origin, "log", "-1", "--format=%s", thread.workspace.branch!)).toBe("Fix discount");
  expect(readFileSync(join(root, "gh.log"), "utf8")).toContain(`pr create --head ${thread.workspace.branch} --base main --title Fix discount`);
  expect(engine.snapshot().threads[0]?.pullRequestUrl).toBe("https://github.com/acme/shop/pull/7");
  expect(engine.threadEventsAfter(threadId, 0).map((e) => e.type)).toEqual(["git.committed", "pullRequest.opened"]);
});

test("without gh, open pull request returns GitHub's compare page", async () => {
  const { root, origin, repo } = setup();
  sh(repo, "remote", "set-url", "origin", "git@github.com:acme/shop.git");
  sh(repo, "remote", "set-url", "--push", "origin", origin);
  const { engine, threadId } = await engineFor(root, repo, join(root, "no-gh"));
  writeFileSync(join(engine.snapshot().threads[0]!.workspace.path!, "a.txt"), "a\n");
  const result = await engine.dispatch({ type: "thread.openPullRequest", threadId });
  const branch = engine.snapshot().threads[0]!.workspace.branch!;
  expect(result).toEqual({ ok: true, url: `https://github.com/acme/shop/compare/main...${encodeURIComponent(branch)}?expand=1` });
  expect(engine.snapshot().threads[0]?.pullRequestUrl ?? null).toBeNull();
});

test("compareUrl understands https and ssh GitHub remotes", () => {
  expect(compareUrl("https://github.com/JangoCG/brenz.git", "main", "brenz/x")).toBe(
    "https://github.com/JangoCG/brenz/compare/main...brenz%2Fx?expand=1",
  );
  expect(compareUrl("git@github.com:JangoCG/brenz", "main", "b")).toBe("https://github.com/JangoCG/brenz/compare/main...b?expand=1");
  expect(compareUrl("https://gitlab.com/a/b.git", "main", "b")).toBeNull();
});
