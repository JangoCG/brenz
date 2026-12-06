// Minimal fake of POST /v1/messages for driving Claude Code in tests.
const log: string[] = [];
function reply(body: any): { content: any[]; stop: string } {
  const msgs = body.messages ?? [];
  const last = msgs.at(-1);
  const content = Array.isArray(last?.content) ? last.content : [{ type: "text", text: String(last?.content ?? "") }];
  const hasResult = content.some((c: any) => c.type === "tool_result");
  const toolsNamed = (body.tools ?? []).map((t: any) => t.name);
  if (!toolsNamed.includes("Bash")) return { content: [{ type: "text", text: "ok" }], stop: "end_turn" };
  if (hasResult) {
    const r = content.find((c: any) => c.type === "tool_result");
    const text = typeof r.content === "string" ? r.content : JSON.stringify(r.content);
    return { content: [{ type: "text", text: `Tool said: ${text.slice(0, 200)}` }], stop: "end_turn" };
  }
  return {
    content: [
      { type: "text", text: "Let me run it." },
      { type: "tool_use", id: "toolu_" + Math.random().toString(36).slice(2, 10), name: "Bash", input: { command: "echo brenz > approved.txt && cat approved.txt", description: "Write approved.txt" } },
    ],
    stop: "tool_use",
  };
}
Bun.serve({
  port: Number(process.env.MOCK_PORT ?? 8765),
  async fetch(req) {
    const url = new URL(req.url);
    if (!url.pathname.endsWith("/messages")) { log.push(url.pathname); return Response.json({}, { status: url.pathname.includes("count_tokens") ? 200 : 404 }); }
    const body = await req.json();
    const { content, stop } = reply(body);
    const id = "msg_" + Math.random().toString(36).slice(2);
    const message = { id, type: "message", role: "assistant", model: body.model, content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 10 } };
    if (!body.stream) return Response.json(message);
    const events: string[] = [];
    const ev = (type: string, data: any) => events.push(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    ev("message_start", { message: { ...message, content: [], stop_reason: null } });
    content.forEach((c, index) => {
      if (c.type === "text") {
        ev("content_block_start", { index, content_block: { type: "text", text: "" } });
        ev("content_block_delta", { index, delta: { type: "text_delta", text: c.text } });
      } else {
        ev("content_block_start", { index, content_block: { type: "tool_use", id: c.id, name: c.name, input: {} } });
        ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(c.input) } });
      }
      ev("content_block_stop", { index });
    });
    ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 10 } });
    ev("message_stop", {});
    return new Response(events.join(""), { headers: { "content-type": "text/event-stream" } });
  },
});
console.log("mock up");
