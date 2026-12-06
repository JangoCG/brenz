import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ClaudeStreamMapper } from "../src/agents/claude";

test("maps real Claude Code stream-json output to Brenz events", () => {
  const lines = readFileSync(join(import.meta.dir, "fixtures/claude-stream.jsonl"), "utf8").trim().split("\n");
  const mapper = new ClaudeStreamMapper("turn_1", "/tmp/cltest");
  const events = lines.flatMap((l) => mapper.map(JSON.parse(l)));
  const types = events.map((e) => e.type);

  expect(events[0]).toEqual({ type: "agent.session", sessionId: expect.any(String) });
  const calls = events.filter((e) => e.type === "tool.call");
  expect(calls.map((c) => c.type === "tool.call" && c.title)).toEqual(["Read a.txt", "ls"]);
  expect(types.filter((t) => t === "tool.result")).toHaveLength(2);

  // Deltas and the final message share one message id, so the UI can stream then settle.
  const final = events.findLast((e) => e.type === "assistant.message");
  const deltas = events.filter((e) => e.type === "assistant.delta" && final?.type === "assistant.message" && e.messageId === final.messageId);
  expect(deltas.length).toBeGreaterThan(0);
  expect(deltas.map((d) => (d.type === "assistant.delta" ? d.text : "")).join("")).toBe(
    final?.type === "assistant.message" ? final.text : "",
  );
});
