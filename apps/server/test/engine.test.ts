import { expect, test } from "bun:test";
import { BrenzClient, createLoopbackChannel, projectThread } from "@brenz/client";
import { connect, DemoAgent, Engine, MemoryStore } from "../src";

async function until(check: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 5));
  }
}

test("client syncs workspace and streams a demo turn end to end", async () => {
  const store = new MemoryStore();
  const engine = await Engine.create({ store, agents: { demo: new DemoAgent(200) } });
  const client = new BrenzClient(createLoopbackChannel((push) => connect(engine, push)));
  await until(() => client.getState().ready);

  const project = await client.dispatch({ type: "project.create", name: "Demo", path: null, agent: "demo" });
  expect(project.ok).toBe(true);
  const thread = await client.dispatch({ type: "thread.create", projectId: (project as { id: string }).id });
  const threadId = (thread as { id: string }).id;
  await until(() => client.getState().threads.some((t) => t.id === threadId));

  client.openThread(threadId);
  await client.dispatch({ type: "thread.sendMessage", threadId, text: "please fix the failing test" });
  await until(() => client.getState().threads.find((t) => t.id === threadId)?.status === "idle" &&
    (client.getState().threadStates[threadId]?.events.some((e) => e.type === "turn.completed") ?? false));

  const state = client.getState();
  expect(state.threads.find((t) => t.id === threadId)?.title).toBe("please fix the failing test");
  const view = projectThread(state.threadStates[threadId]!.events);
  expect(view.activeTurn).toBeNull();
  expect(view.items[0]).toMatchObject({ kind: "user", text: "please fix the failing test" });
  expect(view.items.filter((i) => i.kind === "tool").length).toBe(4);
  expect(view.items.at(-1)).toMatchObject({ kind: "turn-end", outcome: "completed" });

  // seqs are gapless and match the server log
  const seqs = state.threadStates[threadId]!.events.map((e) => e.seq);
  expect(seqs).toEqual(seqs.map((_, i) => i + 1));
  expect(engine.threadEventsAfter(threadId, 0).length).toBe(seqs.length);

  // A second client that connects later gets the same state via snapshot + replay.
  const late = new BrenzClient(createLoopbackChannel((push) => connect(engine, push)));
  await until(() => late.getState().ready);
  late.openThread(threadId);
  await until(() => late.getState().threadStates[threadId]?.lastSeq === seqs.length);
  expect(late.getState().threads).toEqual(state.threads);
});

test("interrupt stops a running turn", async () => {
  const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent(1) } });
  const p = await engine.dispatch({ type: "project.create", name: "D", path: null, agent: "demo" });
  const t = await engine.dispatch({ type: "thread.create", projectId: (p as { id: string }).id });
  const threadId = (t as { id: string }).id;
  await engine.dispatch({ type: "thread.sendMessage", threadId, text: "hi" });
  expect(engine.snapshot().threads[0]?.status).toBe("running");
  await engine.dispatch({ type: "thread.interrupt", threadId });
  await until(() => engine.snapshot().threads[0]?.status === "idle");
  const last = engine.threadEventsAfter(threadId, 0).at(-1);
  expect(last).toMatchObject({ type: "turn.completed", outcome: "interrupted" });
});

test("engine restores state from the store after a restart", async () => {
  const store = new MemoryStore();
  const a = await Engine.create({ store, agents: { demo: new DemoAgent(1) } });
  const p = await a.dispatch({ type: "project.create", name: "D", path: null, agent: "demo" });
  const t = await a.dispatch({ type: "thread.create", projectId: (p as { id: string }).id });
  const threadId = (t as { id: string }).id;
  await a.dispatch({ type: "thread.sendMessage", threadId, text: "hello" });
  // "crash" while running
  const b = await Engine.create({ store, agents: { demo: new DemoAgent(1) } });
  a.shutdown();
  expect(b.snapshot().threads[0]?.status).toBe("idle");
  expect(b.threadEventsAfter(threadId, 0).at(-1)).toMatchObject({ type: "turn.completed", outcome: "interrupted" });
});

test("threads get their own git worktree and branch", async () => {
  const { mkdtempSync, writeFileSync, existsSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { GitWorktrees } = await import("../src/node");
  const root = mkdtempSync(join(tmpdir(), "brenz-wt-"));
  const repo = join(root, "repo");
  execFileSync("git", ["init", "-q", repo]);
  writeFileSync(join(repo, "a.txt"), "hi");
  execFileSync("git", ["-C", repo, "add", "."]);
  execFileSync("git", ["-C", repo, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);

  const engine = await Engine.create({
    store: new MemoryStore(),
    agents: { demo: new DemoAgent(100) },
    workspaces: new GitWorktrees(join(root, "worktrees")),
  });
  const p = await engine.dispatch({ type: "project.create", name: "Repo", path: repo, agent: "demo" });
  const t = await engine.dispatch({ type: "thread.create", projectId: (p as { id: string }).id });
  const thread = engine.snapshot().threads.find((x) => x.id === (t as { id: string }).id)!;
  expect(thread.workspace.mode).toBe("worktree");
  expect(thread.workspace.branch).toStartWith("brenz/");
  expect(existsSync(join(thread.workspace.path!, "a.txt"))).toBe(true);

  const local = await engine.dispatch({ type: "thread.create", projectId: (p as { id: string }).id, workspace: "local" });
  const localThread = engine.snapshot().threads.find((x) => x.id === (local as { id: string }).id)!;
  expect(localThread.workspace).toEqual({ mode: "local", path: repo, branch: null });
});
