import { relative, isAbsolute } from "node:path";
import { type CanUseTool, type PermissionMode, type PermissionResult, query } from "@anthropic-ai/claude-agent-sdk";
import type { AccessMode, ApprovalKind } from "@brenz/protocol";
import { newId } from "../ids";
import {
  type Agent,
  type AgentEvent,
  type AgentTurn,
  type AgentTurnInput,
  type AgentTurnResult,
  type ApprovalRequest,
  EventQueue,
} from "./agent";

export interface ClaudeAgentOptions {
  /** Path of a `claude` executable. Default: the Claude Code build that ships with the Agent SDK. */
  binary?: string;
  /** Extra env, e.g. CLAUDE_CODE_OAUTH_TOKEN from `claude setup-token`. */
  env?: Record<string, string>;
  model?: string;
}

const PERMISSION_MODE: Record<AccessMode, PermissionMode> = {
  supervised: "default",
  autoEdit: "acceptEdits",
  full: "bypassPermissions",
};

/**
 * Runs Claude Code through the official Agent SDK (`@anthropic-ai/claude-agent-sdk`), one
 * `query()` per turn, resumed by session id. Same engine and login as the `claude` CLI (your own
 * Claude subscription), but with a `canUseTool` callback: whenever Claude wants to run a command
 * or edit a file that its permission mode doesn't allow, we ask the user in the app and wait.
 * The SDK yields the same messages as `claude -p --output-format stream-json`, so the mapper below
 * is shared with that format.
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

    const abort = new AbortController();
    let interrupted = false;

    const canUseTool: CanUseTool = async (toolName, toolInput, options): Promise<PermissionResult> => {
      if (toolName === "AskUserQuestion")
        return {
          behavior: "deny",
          message: "Brenz can't show interactive questions yet. Ask the user in your reply instead and end your turn.",
          toolUseID: options.toolUseID,
        };
      const request = approvalRequest(toolName, toolInput, cwd, options);
      const decision = await input.requestApproval(request);
      switch (decision) {
        case "accept":
          return { behavior: "allow", updatedInput: toolInput, toolUseID: options.toolUseID };
        case "acceptForSession":
          return {
            behavior: "allow",
            updatedInput: toolInput,
            updatedPermissions: options.suggestions,
            toolUseID: options.toolUseID,
          };
        case "decline":
          return { behavior: "deny", message: "The user declined this action.", toolUseID: options.toolUseID };
        case "cancel":
          return { behavior: "deny", message: "The user stopped the turn.", interrupt: true, toolUseID: options.toolUseID };
      }
    };

    const stream = query({
      prompt: input.prompt,
      options: {
        cwd,
        abortController: abort,
        includePartialMessages: true,
        permissionMode: PERMISSION_MODE[input.accessMode],
        allowDangerouslySkipPermissions: input.accessMode === "full",
        canUseTool,
        systemPrompt: { type: "preset", preset: "claude_code" },
        settingSources: ["user", "project", "local"],
        env: { ...process.env, ...this.options.env } as Record<string, string>,
        ...(input.resume ? { resume: input.resume } : {}),
        ...(this.options.model ? { model: this.options.model } : {}),
        ...(this.options.binary ? { pathToClaudeCodeExecutable: this.options.binary } : {}),
      },
    });

    const mapper = new ClaudeStreamMapper(input.turnId, cwd);
    const result = (async (): Promise<AgentTurnResult> => {
      let final: AgentTurnResult | null = null;
      try {
        for await (const message of stream) {
          for (const event of mapper.map(message as ClaudeLine)) queue.push(event);
          if (message.type === "result") {
            const m = message as Extract<ClaudeLine, { type: "result" }>;
            final = {
              outcome: m.is_error ? "failed" : "completed",
              error: m.is_error ? resultError(m) : undefined,
              costUsd: typeof m.total_cost_usd === "number" ? m.total_cost_usd : undefined,
            };
          }
        }
        if (interrupted) return { outcome: "interrupted" };
        return final ?? { outcome: "completed" };
      } catch (error) {
        if (interrupted) return { outcome: "interrupted" };
        return { outcome: "failed", error: describeError(error) };
      } finally {
        queue.end();
      }
    })();

    return {
      events: queue,
      result,
      interrupt() {
        if (interrupted) return;
        interrupted = true;
        void stream.interrupt().catch(() => {});
        // Give Claude a moment to stop cleanly, then kill the process.
        setTimeout(() => abort.abort(), 3000).unref?.();
      },
    };
  }
}

function resultError(m: Extract<ClaudeLine, { type: "result" }>): string {
  if (typeof m.result === "string" && m.result) return m.result;
  const errors = (m as { errors?: unknown }).errors;
  if (Array.isArray(errors) && errors.length) return errors.map(String).join("\n");
  return String(m.subtype ?? "Claude failed");
}

function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/ENOENT|not found|spawn/i.test(message) && /claude/i.test(message))
    return "Claude Code could not be started. Install Claude Code and run `claude` once to sign in.";
  return message;
}

/** What the approval card shows for a Claude tool call. */
export function approvalRequest(
  toolName: string,
  input: Record<string, unknown>,
  cwd: string,
  options: { toolUseID?: string; title?: string; decisionReason?: string; blockedPath?: string } = {},
): ApprovalRequest {
  const str = (key: string) => (typeof input[key] === "string" ? (input[key] as string) : null);
  let kind: ApprovalKind = "other";
  let detail: string | null = null;
  if (toolName === "Bash") {
    kind = "command";
    detail = str("command");
  } else if (toolName === "Edit" || toolName === "MultiEdit" || toolName === "Write" || toolName === "NotebookEdit") {
    kind = "fileChange";
    detail = editPreview(toolName, input);
  } else detail = JSON.stringify(input, null, 2);
  const title =
    kind === "command" ? (str("description") ?? `Run ${str("command") ?? "command"}`) : (options.title ?? toolTitle(toolName, input, cwd));
  return {
    kind,
    title,
    detail,
    reason: options.decisionReason ?? (options.blockedPath ? `Outside the workspace: ${options.blockedPath}` : null),
    toolCallId: options.toolUseID ?? null,
  };
}

function editPreview(toolName: string, input: Record<string, unknown>): string {
  const path = String(input.file_path ?? input.notebook_path ?? "file");
  const lines = (text: unknown, prefix: string) =>
    String(text ?? "")
      .split("\n")
      .map((l) => prefix + l)
      .join("\n");
  const header = `--- a/${path}\n+++ b/${path}`;
  if (toolName === "Write") return `${header}\n${lines(input.content, "+")}`;
  if (toolName === "MultiEdit" && Array.isArray(input.edits))
    return [header, ...input.edits.map((e: Record<string, unknown>) => `@@\n${lines(e.old_string, "-")}\n${lines(e.new_string, "+")}`)].join("\n");
  if (toolName === "NotebookEdit") return `${header}\n${lines(input.new_source, "+")}`;
  return `${header}\n@@\n${lines(input.old_string, "-")}\n${lines(input.new_string, "+")}`;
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
