import { expect, test } from "bun:test";
import { CodexEventMapper } from "../src/node";
import { shellTitle } from "../src/agents/codex";

test("shellTitle unwraps Codex' login shell", () => {
  expect(shellTitle("/bin/bash -lc 'bun test'")).toBe("bun test");
  expect(shellTitle("/bin/zsh -lc 'echo '\\''hi'\\'''")).toBe("echo 'hi'");
  expect(shellTitle("git status")).toBe("git status");
});

test("maps app-server items to Brenz events", () => {
  const m = new CodexEventMapper("turn_1", "/repo");
  expect(m.map("item/agentMessage/delta", { itemId: "a1", delta: "Hel" })).toEqual([
    { type: "assistant.delta", turnId: "turn_1", messageId: "a1", text: "Hel" },
  ]);
  expect(m.map("item/completed", { item: { type: "agentMessage", id: "a1", text: "Hello" } })).toEqual([
    { type: "assistant.message", turnId: "turn_1", messageId: "a1", text: "Hello" },
  ]);
  const cmd = { type: "commandExecution", id: "c1", command: "/bin/bash -lc 'bun test'", aggregatedOutput: null, exitCode: null, status: "inProgress" };
  expect(m.map("item/started", { item: cmd })).toMatchObject([{ type: "tool.call", toolCallId: "c1", name: "Bash", title: "bun test" }]);
  expect(m.map("item/completed", { item: { ...cmd, aggregatedOutput: "1 fail", exitCode: 1, status: "failed" } })).toEqual([
    { type: "tool.result", turnId: "turn_1", toolCallId: "c1", output: "1 fail", isError: true },
  ]);
  // A file change that only shows up completed still gets its call row, with a git-style diff.
  const change = { path: "/repo/src/a.ts", kind: { type: "update", move_path: null }, diff: "@@ -1 +1 @@\n-a\n+b\n" };
  const events = m.map("item/completed", { item: { type: "fileChange", id: "f1", changes: [change], status: "completed" } });
  expect(events[0]).toMatchObject({ type: "tool.call", name: "Edit", title: "Edit src/a.ts" });
  expect(events[1]).toMatchObject({ type: "tool.result", output: "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n", isError: false });
  m.map("error", { error: { message: "quota exceeded" }, willRetry: false });
  expect(m.lastError).toBe("quota exceeded");
});
