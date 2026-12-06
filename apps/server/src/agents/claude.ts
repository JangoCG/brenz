import { spawn } from "node:child_process";
import { relative, isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { newId } from "../ids";
import { type Agent, type AgentEvent, type AgentTurn, type AgentTurnInput, type AgentTurnResult, EventQueue } from "./agent";

export interface ClaudeAgentOptions {
  /** Path or name of the claude binary. Default: "claude" from PATH. */
  binary?: string;
  /** Extra env, e.g. CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`. */
  env?: Record<string, string>;
  model?: string;
}

/**
 * Runs the official Claude Code CLI headless, one process per turn:
 *
 *   claude -p <prompt> --output-format stream-json --verbose --include-partial-messages [--resume <session>]
 *
 * and maps its JSON lines to Brenz events. The user's own Claude login/subscription is used.
 */
export class ClaudeCodeAgent implements Agent {
  constructor(private readonly options: ClaudeAgentOptions = {}) {}

  startTurn(input: AgentTurnInput): AgentTurn {
    const cwd = input.thread.workspace.path ?? input.project.path;
    const queue = new EventQueue<AgentEvent>();
    if (!cwd) {
      queue.end();
      return {
        events: queue,
        result: Promise.resolve({ outcome: "failed", error: "Project has no folder." }),
        interrupt() {},
      };
    }

    const args = [
      "-p",
      input.prompt,
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--permission-mode",
      input.accessMode === "full" ? "bypassPermissions" : "acceptEdits",
    ];
    if (input.resume) args.push("--resume", input.resume);
    if (this.options.model) args.push("--model", this.options.model);

    const child = spawn(this.options.binary ?? "claude", args, {
      cwd,
      env: { ...process.env, ...this.options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    const mapper = new ClaudeStreamMapper(input.turnId, cwd);
    let final: AgentTurnResult | null = null;
    let interrupted = false;
    let stderr = "";

    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.trim()) return;
      let message: ClaudeLine;
      try {
        message = JSON.parse(line) as ClaudeLine;
      } catch {
        return;
      }
      for (const event of mapper.map(message)) queue.push(event);
      if (message.type === "result") {
        final = {
          outcome: message.is_error ? "failed" : "completed",
          error: message.is_error ? String(message.result ?? message.subtype ?? "Claude failed") : undefined,
          costUsd: typeof message.total_cost_usd === "number" ? message.total_cost_usd : undefined,
        };
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });

    const result = new Promise<AgentTurnResult>((resolve) => {
      const finish = (r: AgentTurnResult) => {
        queue.end();
        resolve(r);
      };
      child.on("error", (error) =>
        finish({
          outcome: "failed",
          error:
            (error as NodeJS.ErrnoException).code === "ENOENT"
              ? "The `claude` CLI was not found. Install Claude Code and run `claude` once to sign in."
              : error.message,
        }),
      );
      child.on("close", (code) => {
        if (interrupted) return finish({ outcome: "interrupted" });
        if (final) return finish(final);
        finish({ outcome: code === 0 ? "completed" : "failed", error: code === 0 ? undefined : stderr.trim() || `claude exited with ${code}` });
      });
    });

    return {
      events: queue,
      result,
      interrupt() {
        interrupted = true;
        child.kill("SIGINT");
        setTimeout(() => child.exitCode === null && child.kill("SIGKILL"), 3000).unref?.();
      },
    };
  }
}

// --- stream-json mapping -----------------------------------------------------

type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; tool_use_id: string; content: unknown; is_error?: boolean }
  | { type: string; [key: string]: unknown };

type ClaudeLine =
  | { type: "system"; subtype: string; session_id?: string }
  | { type: "stream_event"; event: StreamEvent; parent_tool_use_id?: string | null; api_message_id?: string }
  | { type: "assistant"; message: { id: string; content: ContentBlock[] }; parent_tool_use_id?: string | null }
  | { type: "user"; message: { content: ContentBlock[] | string }; parent_tool_use_id?: string | null }
  | {
      type: "result";
      subtype?: string;
      is_error?: boolean;
      result?: string;
      total_cost_usd?: number;
      session_id?: string;
    }
  | { type: string; [key: string]: unknown };

type StreamEvent =
  | { type: "message_start"; message: { id: string } }
  | { type: "content_block_start"; index: number; content_block: { type: string } }
  | { type: "content_block_delta"; index: number; delta: { type: string; text?: string } }
  | { type: string; [key: string]: unknown };

/** Stateful mapper from Claude Code stream-json lines to Brenz events. Exported for tests. */
export class ClaudeStreamMapper {
  private currentMessageId: string | null = null;
  /** Brenz message id of the text block currently streaming, per API message. */
  private pendingText = new Map<string, string[]>();

  constructor(
    private readonly turnId: string,
    private readonly cwd: string,
  ) {}

  map(line: ClaudeLine): AgentEvent[] {
    // Sub-agent chatter (Task tool) is hidden for now; its tool call row shows the result.
    if ("parent_tool_use_id" in line && line.parent_tool_use_id) return [];
    switch (line.type) {
      case "system": {
        const l = line as Extract<ClaudeLine, { type: "system" }>;
        return l.subtype === "init" && l.session_id ? [{ type: "agent.session", sessionId: l.session_id }] : [];
      }
      case "stream_event":
        return this.mapStreamEvent(line as Extract<ClaudeLine, { type: "stream_event" }>);
      case "assistant":
        return this.mapAssistant(line as Extract<ClaudeLine, { type: "assistant" }>);
      case "user":
        return this.mapUser(line as Extract<ClaudeLine, { type: "user" }>);
      default:
        return [];
    }
  }

  private mapStreamEvent(line: Extract<ClaudeLine, { type: "stream_event" }>): AgentEvent[] {
    const e = line.event;
    if (e.type === "message_start") {
      this.currentMessageId = (e as { message: { id: string } }).message.id;
      return [];
    }
    const apiId = line.api_message_id ?? this.currentMessageId ?? "unknown";
    if (e.type === "content_block_start" && (e as { content_block: { type: string } }).content_block.type === "text") {
      const id = `${apiId}:${(e as { index: number }).index}`;
      const list = this.pendingText.get(apiId) ?? [];
      list.push(id);
      this.pendingText.set(apiId, list);
      return [];
    }
    if (e.type === "content_block_delta") {
      const d = e as { index: number; delta: { type: string; text?: string } };
      if (d.delta.type !== "text_delta" || !d.delta.text) return [];
      return [{ type: "assistant.delta", turnId: this.turnId, messageId: `${apiId}:${d.index}`, text: d.delta.text }];
    }
    return [];
  }

  private mapAssistant(line: Extract<ClaudeLine, { type: "assistant" }>): AgentEvent[] {
    const out: AgentEvent[] = [];
    for (const block of line.message.content) {
      if (block.type === "text") {
        const text = (block as { text: string }).text;
        if (!text.trim()) continue;
        const messageId = this.pendingText.get(line.message.id)?.shift() ?? newId("msg");
        out.push({ type: "assistant.message", turnId: this.turnId, messageId, text });
      } else if (block.type === "tool_use") {
        const b = block as { id: string; name: string; input: Record<string, unknown> };
        out.push({
          type: "tool.call",
          turnId: this.turnId,
          toolCallId: b.id,
          name: b.name,
          title: toolTitle(b.name, b.input, this.cwd),
          input: b.input,
        });
      }
    }
    return out;
  }

  private mapUser(line: Extract<ClaudeLine, { type: "user" }>): AgentEvent[] {
    if (typeof line.message.content === "string") return [];
    const out: AgentEvent[] = [];
    for (const block of line.message.content) {
      if (block.type !== "tool_result") continue;
      const b = block as { tool_use_id: string; content: unknown; is_error?: boolean };
      out.push({
        type: "tool.result",
        turnId: this.turnId,
        toolCallId: b.tool_use_id,
        output: stringifyToolContent(b.content),
        isError: b.is_error === true,
      });
    }
    return out;
  }
}

function stringifyToolContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content
      .map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : ""))
      .filter(Boolean)
      .join("\n");
  return content == null ? "" : JSON.stringify(content, null, 2);
}

export function toolTitle(name: string, input: Record<string, unknown>, cwd: string): string {
  const str = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : null);
  const path = (key: string) => {
    const p = str(key);
    if (!p) return null;
    return isAbsolute(p) && p.startsWith(cwd) ? relative(cwd, p) || "." : p;
  };
  switch (name) {
    case "Bash":
      return str("description") && !str("command") ? str("description")! : (str("command") ?? "Run command");
    case "Read":
      return `Read ${path("file_path") ?? "file"}`;
    case "Write":
      return `Write ${path("file_path") ?? "file"}`;
    case "Edit":
    case "MultiEdit":
      return `Edit ${path("file_path") ?? "file"}`;
    case "Grep":
      return `Search "${str("pattern") ?? ""}"`;
    case "Glob":
      return `Find ${str("pattern") ?? "files"}`;
    case "WebFetch":
      return `Fetch ${str("url") ?? ""}`;
    case "WebSearch":
      return `Search web "${str("query") ?? ""}"`;
    case "TodoWrite":
      return "Update plan";
    case "Task":
    case "Agent":
      return str("description") ?? "Run sub-agent";
    default:
      return name;
  }
}
