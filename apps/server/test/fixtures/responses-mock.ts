// Minimal fake of the OpenAI Responses API (SSE) for driving `codex app-server` in tests.
// First request: call the shell tool to write a file. After the tool output: a final message.
const port = Number(process.env.MOCK_PORT ?? 8766);
let n = 0;
Bun.serve({
  port,
  async fetch(req) {
    const url = new URL(req.url);
    if (req.method !== "POST" || !url.pathname.endsWith("/responses")) return new Response("{}", { status: url.pathname.endsWith("/models") ? 200 : 404 });
    const body: any = await req.json();
    if (process.env.MOCK_DEBUG) console.log(JSON.stringify({ tools: (body.tools ?? []).map((t: any) => t.name ?? t.type), last: body.input?.at(-1) }).slice(0, 1500));
    const input: any[] = body.input ?? [];
    const output = input.findLast((i: any) => i.type === "function_call_output" || i.type === "custom_tool_call_output");
    const tools = (body.tools ?? []).map((t: any) => t.name ?? t.type);
    const id = `resp_${++n}`;
    const items: any[] = [];
    if (output) {
      const text = typeof output.output === "string" ? output.output : JSON.stringify(output.output);
      items.push({ type: "message", id: `msg_${n}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: `Tool said: ${text.slice(0, 300)}`, annotations: [] }] });
    } else {
      const shell = ["exec_command", "shell_command", "shell"].find((t) => tools.includes(t)) ?? tools[0];
      const cmd = "echo codex > approved.txt && cat approved.txt";
      const args = shell === "exec_command" ? { cmd } : shell === "shell_command" ? { command: cmd } : { command: ["bash", "-lc", cmd] };
      items.push({ type: "message", id: `msg_${n}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: "Let me run it.", annotations: [] }] });
      items.push({ type: "function_call", id: `fc_${n}`, call_id: `call_${n}`, name: shell, arguments: JSON.stringify(args), status: "completed" });
    }
    const resp = { id, object: "response", status: "completed", model: body.model, output: items, usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
    const ev: string[] = [];
    let seq = 0;
    const push = (type: string, data: any) => ev.push(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`);
    push("response.created", { response: { ...resp, status: "in_progress", output: [] } });
    items.forEach((item, output_index) => {
      push("response.output_item.added", { output_index, item: item.type === "message" ? { ...item, content: [], status: "in_progress" } : item });
      if (item.type === "message") push("response.output_text.delta", { output_index, item_id: item.id, content_index: 0, delta: item.content[0].text });
      push("response.output_item.done", { output_index, item });
    });
    push("response.completed", { response: resp });
    return new Response(ev.join(""), { headers: { "content-type": "text/event-stream" } });
  },
});
console.log("responses mock on", port);
