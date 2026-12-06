// Manual e2e: real `codex app-server` against a fake Responses API. Not part of `bun test`.
//   bun test/fixtures/responses-mock.ts &   # fake API on :8766
//   CODEX=/path/to/codex REPO=/path/to/git/repo bun test/codex-e2e.manual.ts [accept|decline|cancel] [supervised|autoEdit|full]
import { mkdirSync } from "node:fs";
import { Engine, MemoryStore } from "../src";
import { CodexAgent } from "../src/node";

const decision = (process.argv[2] ?? "accept") as "accept" | "decline" | "cancel";
const accessMode = (process.argv[3] ?? "supervised") as "supervised" | "autoEdit" | "full";
const home = `${process.env.TMPDIR ?? "/tmp"}/brenz-codex-e2e/home`;
mkdirSync(home, { recursive: true });
const engine = await Engine.create({
  store: new MemoryStore(),
  agents: {
    codex: new CodexAgent({
      binary: process.env.CODEX ?? "codex",
      args: [
        "-c", 'model_provider="mock"',
        "-c", 'model="mock-model"',
        "-c", `model_providers.mock={ name = "mock", base_url = "${process.env.MOCK_URL ?? "http://127.0.0.1:8766/v1"}", wire_api = "responses", env_key = "MOCK_KEY", supports_websockets = false }`,
      ],
      env: { CODEX_HOME: home, MOCK_KEY: "test" },
    }),
  },
});
const p = (await engine.dispatch({ type: "project.create", name: "R", path: process.env.REPO!, agent: "codex" })) as { id: string };
const t = (await engine.dispatch({ type: "thread.create", projectId: p.id, workspace: "local" })) as { id: string };
let turns = 0;
engine.onThreadEvent(t.id, (e) => {
  console.log(e.seq, e.type, JSON.stringify(e).slice(0, 240));
  if (e.type === "approval.requested")
    setTimeout(() => engine.dispatch({ type: "thread.respondApproval", threadId: t.id, requestId: e.requestId, decision }).then((r) => console.log("respond", r)), 200);
  if (e.type === "turn.completed") {
    if (++turns < Number(process.env.TURNS ?? 1))
      setTimeout(() => engine.dispatch({ type: "thread.sendMessage", threadId: t.id, text: "again", accessMode }), 100);
    else setTimeout(() => process.exit(0), 100);
  }
});
console.log(await engine.dispatch({ type: "thread.sendMessage", threadId: t.id, text: "write a file", accessMode }));
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, 60000);
