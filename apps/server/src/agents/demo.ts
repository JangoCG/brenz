import { newId } from "../ids";
import { type Agent, type AgentEvent, type AgentTurn, type AgentTurnInput, type AgentTurnResult, EventQueue } from "./agent";

type Step =
  | { say: string }
  | { tool: string; title: string; input: unknown; output: string; isError?: boolean; ms?: number };

/**
 * Scripted agent for demos and UI work: no API key, no CLI, deterministic.
 * It streams text in small chunks and runs fake tool calls with delays, so it
 * exercises exactly the same event path as a real agent.
 */
export class DemoAgent implements Agent {
  constructor(private readonly speed = 1) {}

  startTurn(input: AgentTurnInput): AgentTurn {
    const queue = new EventQueue<AgentEvent>();
    let interrupted = false;
    let wake: (() => void) | null = null;
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(resolve, ms / this.speed);
        wake = () => {
          clearTimeout(t);
          resolve();
        };
      });

    const result = (async (): Promise<AgentTurnResult> => {
      queue.push({ type: "agent.session", sessionId: input.resume ?? newId("demo") });
      await sleep(350);
      for (const step of script(input.prompt)) {
        if (interrupted) break;
        if ("say" in step) {
          const messageId = newId("msg");
          let text = "";
          for (const chunk of chunks(step.say)) {
            if (interrupted) break;
            text += chunk;
            queue.push({ type: "assistant.delta", turnId: input.turnId, messageId, text: chunk });
            await sleep(18);
          }
          queue.push({ type: "assistant.message", turnId: input.turnId, messageId, text });
        } else {
          const toolCallId = newId("tool");
          queue.push({ type: "tool.call", turnId: input.turnId, toolCallId, name: step.tool, title: step.title, input: step.input });
          const kind = step.tool === "Bash" ? "command" : step.tool === "Edit" ? "fileChange" : null;
          const asks = kind === "command" ? input.accessMode !== "full" : kind === "fileChange" && input.accessMode === "supervised";
          if (kind && asks) {
            const decision = await input.requestApproval({
              kind,
              toolCallId,
              title: kind === "command" ? `Run ${step.title}` : step.title,
              detail: kind === "command" ? String((step.input as { command?: string }).command ?? step.title) : demoDiff(step.input),
            });
            if (interrupted || decision === "cancel") break;
            if (decision === "decline") {
              queue.push({ type: "tool.result", turnId: input.turnId, toolCallId, output: "The user declined this action.", isError: true });
              await sleep(150);
              continue;
            }
          }
          await sleep(step.ms ?? 600);
          if (interrupted) break;
          queue.push({
            type: "tool.result",
            turnId: input.turnId,
            toolCallId,
            output: step.output,
            isError: step.isError ?? false,
          });
          await sleep(150);
        }
      }
      queue.end();
      return interrupted ? { outcome: "interrupted" } : { outcome: "completed", costUsd: 0 };
    })();

    return {
      events: queue,
      result,
      interrupt() {
        interrupted = true;
        wake?.();
      },
    };
  }
}

function demoDiff(input: unknown): string {
  const i = input as { file_path?: string; old_string?: string; new_string?: string };
  return `--- a/${i.file_path}\n+++ b/${i.file_path}\n-${i.old_string ?? ""}\n+${i.new_string ?? ""}`;
}

function chunks(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [text];
}

function script(prompt: string): Step[] {
  const p = prompt.toLowerCase();
  if (p.includes("test") || p.includes("fix")) {
    return [
      { say: "I'll start by running the test suite to see what's failing." },
      {
        tool: "Bash",
        title: "bun test",
        input: { command: "bun test" },
        output:
          "bun test v1.4.4\n\nsrc/cart.test.ts:\n✓ adds items [0.41ms]\n✗ applies discount [1.02ms]\n  expect(received).toBe(expected)\n  Expected: 90\n  Received: 100\n\n 1 pass\n 1 fail",
        isError: true,
        ms: 1200,
      },
      { say: "One failure in `applies discount`. Let me look at the implementation." },
      {
        tool: "Read",
        title: "Read src/cart.ts",
        input: { file_path: "src/cart.ts" },
        output:
          "export function total(items: Item[], discount = 0) {\n  const sum = items.reduce((a, i) => a + i.price, 0);\n  return sum - discount;\n}",
      },
      {
        tool: "Edit",
        title: "Edit src/cart.ts",
        input: { file_path: "src/cart.ts", old_string: "return sum - discount;", new_string: "return sum * (1 - discount);" },
        output: "The file src/cart.ts has been updated.",
      },
      { tool: "Bash", title: "bun test", input: { command: "bun test" }, output: " 2 pass\n 0 fail", ms: 900 },
      {
        say: "Fixed. `total()` treated the discount as an absolute amount, but the tests (and callers) pass a **percentage** (`0.1`). It now computes `sum * (1 - discount)`.\n\nAll tests pass:\n\n```\n 2 pass\n 0 fail\n```",
      },
    ];
  }
  return [
    { say: "Let me take a quick look at the project first." },
    {
      tool: "Bash",
      title: "ls",
      input: { command: "ls" },
      output: "README.md\npackage.json\nsrc\ntsconfig.json",
      ms: 400,
    },
    {
      tool: "Read",
      title: "Read README.md",
      input: { file_path: "README.md" },
      output: "# Demo project\n\nA tiny shopping cart library used to demo Brenz.",
    },
    {
      say: `This is the **demo agent**, so I can't really work on "${prompt.slice(0, 80)}", but here's what a real run looks like:\n\n- I read files and run commands as **tool calls** (the rows above).\n- Text streams in as I write it.\n- When I'm done the turn ends with a summary row.\n\nAdd a project with a real folder and the **Claude Code** agent to run the \`claude\` CLI on your repo. Try asking me to *fix the failing test* for a longer demo.`,
    },
  ];
}
