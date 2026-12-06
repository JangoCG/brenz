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
  await client.dispatch({ type: "thread.sendMessage", threadId, text: "please fix the failing test", accessMode: "full" });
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
  expect(localThread.workspace).toMatchObject({ mode: "local", path: repo, branch: null, baseSha: expect.any(String) });
});

async function demoThread(engine: Engine) {
  const p = await engine.dispatch({ type: "project.create", name: "D", path: null, agent: "demo" });
  const t = await engine.dispatch({ type: "thread.create", projectId: (p as { id: string }).id });
  return (t as { id: string }).id;
}

test("supervised turn waits for approval, then runs the command", async () => {
  const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent(200) } });
  const threadId = await demoThread(engine);
  await engine.dispatch({ type: "thread.sendMessage", threadId, text: "fix the test", accessMode: "supervised" });
  await until(() => engine.snapshot().threads[0]?.pendingApprovals === 1);
  const request = engine.threadEventsAfter(threadId, 0).find((e) => e.type === "approval.requested");
  expect(request).toMatchObject({ kind: "command", title: "Run bun test", detail: "bun test" });
  if (request?.type !== "approval.requested") throw new Error("no request");
  // Nothing runs while we wait.
  await new Promise((r) => setTimeout(r, 50));
  expect(engine.threadEventsAfter(threadId, 0).some((e) => e.type === "tool.result")).toBe(false);

  expect(await engine.dispatch({ type: "thread.respondApproval", threadId, requestId: request.requestId, decision: "accept" })).toEqual({ ok: true });
  // Answering twice is an error.
  expect((await engine.dispatch({ type: "thread.respondApproval", threadId, requestId: request.requestId, decision: "accept" })).ok).toBe(false);
  // Decline everything else (the edit, the second test run).
  const answered = new Set([request.requestId]);
  while (engine.snapshot().threads[0]?.status === "running") {
    for (const e of engine.threadEventsAfter(threadId, 0))
      if (e.type === "approval.requested" && !answered.has(e.requestId)) {
        answered.add(e.requestId);
        await engine.dispatch({ type: "thread.respondApproval", threadId, requestId: e.requestId, decision: "decline" });
      }
    await new Promise((r) => setTimeout(r, 5));
  }
  const events = engine.threadEventsAfter(threadId, 0);
  const view = projectThread(events);
  expect(view.pendingApprovals).toEqual([]);
  expect(view.items.filter((i) => i.kind === "approval").map((i) => (i as { status: string }).status)).toEqual([
    "accept",
    "decline",
    "decline",
  ]);
  expect(events.filter((e) => e.type === "tool.result" && e.output === "The user declined this action.").length).toBe(2);
  expect(engine.snapshot().threads[0]?.pendingApprovals).toBe(0);
  expect(events.at(-1)).toMatchObject({ type: "turn.completed", outcome: "completed" });
});

test("full access never asks; autoEdit only asks for commands", async () => {
  const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent(200) } });
  const full = await demoThread(engine);
  await engine.dispatch({ type: "thread.sendMessage", threadId: full, text: "fix it", accessMode: "full" });
  await until(() => engine.threadEventsAfter(full, 0).some((e) => e.type === "turn.completed"));
  expect(engine.threadEventsAfter(full, 0).some((e) => e.type === "approval.requested")).toBe(false);

  const auto = await demoThread(engine);
  await engine.dispatch({ type: "thread.sendMessage", threadId: auto, text: "fix it", accessMode: "autoEdit" });
  const kinds: string[] = [];
  while (!engine.threadEventsAfter(auto, 0).some((e) => e.type === "turn.completed")) {
    for (const e of engine.threadEventsAfter(auto, 0))
      if (e.type === "approval.requested" && !kinds.includes(e.requestId)) {
        kinds.push(e.requestId);
        expect(e.kind).toBe("command");
        await engine.dispatch({ type: "thread.respondApproval", threadId: auto, requestId: e.requestId, decision: "accept" });
      }
    await new Promise((r) => setTimeout(r, 5));
  }
  expect(kinds.length).toBe(2);
});

test("stopping a turn expires its open approval; cancel stops the turn", async () => {
  const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent(200) } });
  const a = await demoThread(engine);
  await engine.dispatch({ type: "thread.sendMessage", threadId: a, text: "fix" });
  await until(() => engine.snapshot().threads.find((t) => t.id === a)?.pendingApprovals === 1);
  await engine.dispatch({ type: "thread.interrupt", threadId: a });
  await until(() => engine.threadEventsAfter(a, 0).some((e) => e.type === "turn.completed"));
  const ev = engine.threadEventsAfter(a, 0);
  expect(ev.find((e) => e.type === "approval.resolved")).toMatchObject({ decision: "cancel" });
  expect(ev.at(-1)).toMatchObject({ type: "turn.completed", outcome: "interrupted" });

  const b = await demoThread(engine);
  await engine.dispatch({ type: "thread.sendMessage", threadId: b, text: "fix" });
  await until(() => engine.snapshot().threads.find((t) => t.id === b)?.pendingApprovals === 1);
  const req = engine.threadEventsAfter(b, 0).find((e) => e.type === "approval.requested");
  await engine.dispatch({ type: "thread.respondApproval", threadId: b, requestId: (req as { requestId: string }).requestId, decision: "cancel" });
  await until(() => engine.threadEventsAfter(b, 0).some((e) => e.type === "turn.completed"));
  expect(engine.threadEventsAfter(b, 0).at(-1)).toMatchObject({ outcome: "interrupted" });
  expect(engine.snapshot().threads.find((t) => t.id === b)?.status).toBe("idle");
});

test("approvals left open by a crash are expired on restart", async () => {
  const store = new MemoryStore();
  const engine = await Engine.create({ store, agents: { demo: new DemoAgent(200) } });
  const threadId = await demoThread(engine);
  await engine.dispatch({ type: "thread.sendMessage", threadId, text: "fix" });
  await until(() => engine.snapshot().threads[0]?.pendingApprovals === 1);
  // "Crash": a second engine loads the same store while the first never answered.
  const restarted = await Engine.create({ store, agents: { demo: new DemoAgent(200) } });
  const events = restarted.threadEventsAfter(threadId, 0);
  expect(events.some((e) => e.type === "approval.resolved" && e.decision === "expired")).toBe(true);
  expect(restarted.snapshot().threads[0]).toMatchObject({ status: "idle", pendingApprovals: 0 });
  engine.shutdown();
});

test("a thread can switch agents only before its first turn", async () => {
  const fake = new DemoAgent(200);
  const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent(200), claude: fake, codex: fake } });
  const p = (await engine.dispatch({ type: "project.create", name: "R", path: "/tmp", agent: "claude" })) as { id: string };
  const t = (await engine.dispatch({ type: "thread.create", projectId: p.id, workspace: "local" })) as { id: string };
  expect(engine.snapshot().threads[0]?.agent).toBe("claude");
  await engine.dispatch({ type: "thread.sendMessage", threadId: t.id, text: "hi", accessMode: "full", agent: "codex" });
  expect(engine.snapshot().threads[0]?.agent).toBe("codex");
  await until(() => engine.snapshot().threads[0]?.status === "idle");
  const again = await engine.dispatch({ type: "thread.sendMessage", threadId: t.id, text: "hi", agent: "claude" });
  expect(again).toMatchObject({ ok: false });
  // Demo projects have no folder, so only the demo agent works there.
  const d = (await engine.dispatch({ type: "project.create", name: "D", path: null, agent: "demo" })) as { id: string };
  expect(await engine.dispatch({ type: "thread.create", projectId: d.id, agent: "codex" })).toMatchObject({ ok: false });
});
