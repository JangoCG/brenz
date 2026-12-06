// Manual e2e: real Claude Code (Agent SDK) against a fake Anthropic API. Not part of `bun test`.
//   bun test/fixtures/anthropic-mock.ts &   # fake API on :8765
//   MOCK_URL=http://127.0.0.1:8765 REPO=/path/to/git/repo bun test/claude-e2e.manual.ts [accept|decline|cancel]
import { Engine, MemoryStore } from "../src";
import { ClaudeCodeAgent } from "../src/node";

const decision = (process.argv[2] ?? "accept") as "accept" | "decline" | "cancel";
const engine = await Engine.create({
  store: new MemoryStore(),
  agents: {
    claude: new ClaudeCodeAgent({
      env: { ANTHROPIC_BASE_URL: process.env.MOCK_URL!, ANTHROPIC_API_KEY: "test", CLAUDE_CODE_OAUTH_TOKEN: "", DISABLE_TELEMETRY: "1", CLAUDE_CONFIG_DIR: `${process.env.TMPDIR ?? "/tmp"}/brenz-claude-e2e` },
    }),
  },
});
const p = (await engine.dispatch({ type: "project.create", name: "R", path: process.env.REPO!, agent: "claude" })) as { id: string };
const t = (await engine.dispatch({ type: "thread.create", projectId: p.id, workspace: "local" })) as { id: string };
engine.onThreadEvent(t.id, (e) => {
  console.log(e.seq, e.type, JSON.stringify(e).slice(0, 220));
  if (e.type === "approval.requested")
    setTimeout(() => engine.dispatch({ type: "thread.respondApproval", threadId: t.id, requestId: e.requestId, decision }).then((r) => console.log("respond", r)), 200);
  if (e.type === "turn.completed") setTimeout(() => process.exit(0), 100);
});
console.log(await engine.dispatch({ type: "thread.sendMessage", threadId: t.id, text: "write a file", accessMode: "supervised" }));
setTimeout(() => { console.log("TIMEOUT"); process.exit(1); }, 60000);
