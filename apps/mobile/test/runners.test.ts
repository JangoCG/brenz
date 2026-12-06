import { BrenzClient, projectThread, WebSocketChannel } from "@brenz/client";
import { encodePairing, decodePairing } from "@brenz/protocol";
import { DemoAgent, Engine, MemoryStore } from "@brenz/server";
import { startWebSocketServer } from "@brenz/server/node";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { memoryStorage, probeRunner, RunnerRegistry } from "../src/runners/registry";
import { mergeThreads, runnerHealth } from "../src/runners/threadList";

let engine: Engine;
let server: { port: number; close(): void };
let url: string;
const token = "secret-token";

beforeAll(async () => {
  engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent() } });
  const project = await engine.dispatch({ type: "project.create", name: "shop", path: null, agent: "demo" });
  if (!project.ok) throw new Error(project.error);
  server = await startWebSocketServer(engine, { port: 0, token });
  url = `ws://127.0.0.1:${server.port}/ws`;
});
afterAll(() => {
  engine.shutdown();
  server.close();
});

const waitFor = async (fn: () => boolean, ms = 5_000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error("timeout");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("probeRunner", () => {
  test("accepts the right token", async () => {
    const info = await probeRunner(url, token);
    expect(info.projects).toBe(1);
  });
  test("reports a wrong token", async () => {
    await expect(probeRunner(url, "nope")).rejects.toThrow("The runner rejected the token.");
  });
  test("times out on an unreachable runner", async () => {
    await expect(probeRunner("ws://127.0.0.1:1/ws", token, { timeoutMs: 300 })).rejects.toThrow("Couldn't reach");
  });
});

describe("RunnerRegistry", () => {
  test("persists runners and dedupes by url", async () => {
    const storage = memoryStorage();
    const registry = new RunnerRegistry(storage);
    await registry.load();
    const a = await registry.add({ name: "homebox", url, token });
    await registry.add({ name: "", url, token });
    expect(registry.getRunners()).toHaveLength(1);
    expect((await storage.load())[0]).toMatchObject({ id: a.id, name: "homebox", url, token });

    const reloaded = new RunnerRegistry(storage);
    await reloaded.load();
    const runner = reloaded.getRunners()[0]!;
    await waitFor(() => runnerHealth(runner.client.getState()) === "online");
    await reloaded.remove(runner.id);
    expect(await storage.load()).toEqual([]);
    registry.close();
  });

  test("phone flow: create thread, stream the demo agent, list it across runners", async () => {
    const client = new BrenzClient(new WebSocketChannel(url), { token });
    await waitFor(() => client.getState().ready);
    const projectId = client.getState().projects[0]!.id;
    const created = await client.dispatch({ type: "thread.create", projectId, workspace: "local" });
    if (!created.ok || !created.id) throw new Error("create failed");
    const release = client.openThread(created.id);
    const answered = new Set<string>();
    const sent = await client.dispatch({ type: "thread.sendMessage", threadId: created.id, text: "hi from the phone" });
    expect(sent.ok).toBe(true);
    const threadId = created.id;
    const events = () => client.getState().threadStates[threadId]?.events ?? [];
    // Supervised mode: the demo agent asks before running commands; answer like the approval card does.
    let approvals = 0;
    await waitFor(() => {
      const view = projectThread(events());
      for (const a of view.pendingApprovals) {
        if (answered.has(a.id)) continue;
        answered.add(a.id);
        approvals++;
        void client.dispatch({ type: "thread.respondApproval", threadId, requestId: a.id, decision: "accept" });
      }
      return events().some((e) => e.type === "turn.completed");
    }, 15_000);
    expect(approvals).toBeGreaterThan(0);
    const view = projectThread(events());
    expect(view.items.find((i) => i.kind === "turn-end")).toMatchObject({ outcome: "completed" });
    expect(view.items.some((i) => i.kind === "approval" && i.status === "accept")).toBe(true);
    const rows = mergeThreads([{ id: "r1", name: "homebox", state: client.getState() }]);
    expect(rows.some((r) => r.thread.id === created.id && r.project?.name === "shop" && r.runnerName === "homebox")).toBe(true);
    expect(mergeThreads([{ id: "r1", name: "homebox", state: client.getState() }], "zzz")).toHaveLength(0);
    release();
    client.close();
  }, 20_000);
});

test("pairing links from `brenz pair` open the add-runner flow", () => {
  const link = encodePairing({ url, token, name: "homebox" });
  expect(decodePairing(link)).toEqual({ url, token, name: "homebox" });
});
