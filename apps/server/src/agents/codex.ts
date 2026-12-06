import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { isAbsolute, relative } from "node:path";
import { createInterface } from "node:readline";
import type { AccessMode, ApprovalDecision } from "@brenz/protocol";
import { type Agent, type AgentEvent, type AgentTurn, type AgentTurnInput, type AgentTurnResult, EventQueue } from "./agent";

export interface CodexAgentOptions {
  /** Path or name of the codex binary. Default: "codex" from PATH. */
  binary?: string;
  /** Extra args before `app-server`, e.g. ["-c", 'model="gpt-6.2"']. */
  args?: string[];
  env?: Record<string, string>;
  model?: string;
}

/**
 * Codex' approval and sandbox settings per Brenz access mode (same mapping as T3 Code):
 *  - supervised: read-only sandbox, ask for anything that isn't known-safe ("untrusted").
 *  - autoEdit:   may write inside the workspace, asks when it needs more.
 *  - full:       never asks, no sandbox.
 */
const CODEX_POLICY: Record<AccessMode, { approvalPolicy: string; sandbox: string }> = {
  supervised: { approvalPolicy: "untrusted", sandbox: "read-only" },
  autoEdit: { approvalPolicy: "on-request", sandbox: "workspace-write" },
  full: { approvalPolicy: "never", sandbox: "danger-full-access" },
};

/**
 * Runs OpenAI Codex through `codex app-server` (JSON-RPC over stdio, the protocol the Codex IDE
 * extensions and T3 Code use), one process per turn. The user's own `codex login` (ChatGPT plan or
 * API key) is used. Codex threads are resumed by id, so the conversation continues across turns.
 *
 * Codex asks for approvals as JSON-RPC *requests* from the server to us
 * (item/commandExecution/requestApproval, item/fileChange/requestApproval); we forward them to
 * the user and answer with their decision.
 */
export class CodexAgent implements Agent {
  constructor(private readonly options: CodexAgentOptions = {}) {}

  startTurn(input: AgentTurnInput): AgentTurn {
    const cwd = input.thread.workspace.path ?? input.project.path;
    const queue = new EventQueue<AgentEvent>();
    if (!cwd) {
      queue.end();
      return { events: queue, result: Promise.resolve({ outcome: "failed", error: "Project has no folder." }), interrupt() {} };
    }

    const child = spawn(this.options.binary ?? "codex", [...(this.options.args ?? []), "app-server"], {
      cwd,
      env: { ...process.env, ...this.options.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const rpc = new JsonRpc(child);
    const mapper = new CodexEventMapper(input.turnId, cwd);
    const policy = CODEX_POLICY[input.accessMode];
    let codexThreadId: string | null = null;
    let codexTurnId: string | null = null;
    let interrupted = false;
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr = (stderr + String(chunk)).slice(-4000);
    });

    const ask = async (request: Parameters<AgentTurnInput["requestApproval"]>[0]): Promise<ApprovalDecision> =>
      interrupted ? "cancel" : input.requestApproval(request);

    rpc.onRequest("item/commandExecution/requestApproval", async (p: CommandApprovalParams) => {
      const decision = await ask({
        kind: "command",
        title: p.command ? `Run ${shellTitle(p.command)}` : "Run a command",
        detail: p.command ? shellTitle(p.command) : null,
        reason: p.reason ?? null,
        toolCallId: p.itemId,
      });
      return { decision };
    });
    rpc.onRequest("item/fileChange/requestApproval", async (p: FileChangeApprovalParams) => {
      const item = mapper.fileChange(p.itemId);
      const decision = await ask({
        kind: "fileChange",
        title: item ? fileChangeTitle(item.changes, cwd) : "Change files",
        detail: item ? item.changes.map((c) => changeDiff(c, cwd)).join("\n") : null,
        reason: p.reason ?? (p.grantRoot ? `Write access to ${p.grantRoot}` : null),
        toolCallId: p.itemId,
      });
      return { decision };
    });
    rpc.onRequest("item/permissions/requestApproval", async (p: PermissionsApprovalParams) => {
      const decision = await ask({
        kind: "other",
        title: "Grant extra permissions",
        detail: JSON.stringify(p.permissions, null, 2),
        reason: p.reason ?? null,
        toolCallId: p.itemId,
      });
      const granted = decision === "accept" || decision === "acceptForSession";
      return {
        permissions: granted ? stripNulls(p.permissions) : {},
        scope: decision === "acceptForSession" ? "session" : "turn",
      };
    });
    rpc.onRequest("mcpServer/elicitation/request", async () => ({ action: "decline", content: null, _meta: null }));
    rpc.onRequest("item/tool/requestUserInput", async () => ({ answers: {} }));

    const result = new Promise<AgentTurnResult>((resolve) => {
      let settled = false;
      const finish = (r: AgentTurnResult) => {
        if (settled) return;
        settled = true;
        queue.end();
        resolve(r);
        if (child.exitCode === null) {
          child.stdin.end();
          setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 500).unref?.();
        }
      };

      rpc.onNotification((method, params) => {
        if (method === "turn/completed") {
          const turn = (params as { turn: { id: string; status: string; error: { message: string } | null } }).turn;
          if (codexTurnId && turn.id !== codexTurnId) return;
          if (turn.status === "interrupted" || interrupted) return finish({ outcome: "interrupted" });
          if (turn.status === "failed") return finish({ outcome: "failed", error: turn.error?.message ?? mapper.lastError ?? "Codex failed" });
          return finish({ outcome: "completed" });
        }
        for (const event of mapper.map(method, params)) queue.push(event);
      });

      child.on("error", (error) =>
        finish({
          outcome: "failed",
          error:
            (error as NodeJS.ErrnoException).code === "ENOENT"
              ? "The `codex` CLI was not found. Install Codex (npm i -g @openai/codex) and run `codex login`."
              : error.message,
        }),
      );
      child.on("close", (code) => {
        if (interrupted) return finish({ outcome: "interrupted" });
        finish({ outcome: "failed", error: mapper.lastError ?? (stderr.trim() || `codex exited with ${code}`) });
      });

      void (async () => {
        try {
          await rpc.request("initialize", {
            clientInfo: { name: "brenz", title: "Brenz", version: "0.0.1" },
            capabilities: { experimentalApi: false, requestAttestation: false },
          });
          rpc.notify("initialized");
          const threadParams = {
            cwd,
            approvalPolicy: policy.approvalPolicy,
            sandbox: policy.sandbox,
            ...(this.options.model ? { model: this.options.model } : {}),
          };
          let started: { thread: { id: string } };
          try {
            started = input.resume
              ? await rpc.request("thread/resume", { threadId: input.resume, ...threadParams })
              : await rpc.request("thread/start", threadParams);
          } catch (error) {
            if (!input.resume) throw error;
            // The Codex thread is gone (e.g. ~/.codex was cleared): start a fresh one.
            started = await rpc.request("thread/start", threadParams);
          }
          codexThreadId = started.thread.id;
          queue.push({ type: "agent.session", sessionId: codexThreadId });
          if (interrupted) return finish({ outcome: "interrupted" });
          const turn: { turn: { id: string } } = await rpc.request("turn/start", {
            threadId: codexThreadId,
            input: [{ type: "text", text: input.prompt, text_elements: [] }],
          });
          codexTurnId = turn.turn.id;
          if (interrupted) void rpc.request("turn/interrupt", { threadId: codexThreadId, turnId: codexTurnId }).catch(() => {});
        } catch (error) {
          finish({ outcome: interrupted ? "interrupted" : "failed", error: interrupted ? undefined : describe(error) });
        }
      })();
    });

    return {
      events: queue,
      result,
      interrupt() {
        if (interrupted) return;
        interrupted = true;
        if (codexThreadId && codexTurnId)
          void rpc.request("turn/interrupt", { threadId: codexThreadId, turnId: codexTurnId }).catch(() => {});
        setTimeout(() => child.exitCode === null && child.kill("SIGTERM"), 3000).unref?.();
      },
    };
  }
}

function describe(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

function stripNulls(value: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v != null));
}

// --- JSON-RPC over stdio (newline-delimited JSON, no "jsonrpc" field) ------------

type Handler = (params: never) => Promise<unknown>;

class JsonRpc {
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: never) => void; reject: (e: unknown) => void }>();
  private handlers = new Map<string, Handler>();
  private notificationListener: (method: string, params: unknown) => void = () => {};

  constructor(private readonly child: ChildProcessWithoutNullStreams) {
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (!line.trim()) return;
      let msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { message: string } };
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.method && msg.id !== undefined) void this.answer(msg.id, msg.method, msg.params);
      else if (msg.method) this.notificationListener(msg.method, msg.params);
      else if (msg.id !== undefined) {
        const p = this.pending.get(Number(msg.id));
        if (!p) return;
        this.pending.delete(Number(msg.id));
        if (msg.error) p.reject(msg.error);
        else p.resolve(msg.result as never);
      }
    });
    child.on("close", () => {
      for (const p of this.pending.values()) p.reject(new Error("codex app-server exited"));
      this.pending.clear();
    });
  }

  request<T = never>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: never) => void, reject });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: unknown) {
    this.write(params === undefined ? { method } : { method, params });
  }

  onRequest<P>(method: string, handler: (params: P) => Promise<unknown>) {
    this.handlers.set(method, handler as Handler);
  }

  onNotification(listener: (method: string, params: unknown) => void) {
    this.notificationListener = listener;
  }

  private async answer(id: number | string, method: string, params: unknown) {
    const handler = this.handlers.get(method);
    if (!handler) return this.write({ id, error: { code: -32601, message: `Brenz does not handle ${method}` } });
    try {
      this.write({ id, result: await handler(params as never) });
    } catch (error) {
      this.write({ id, error: { code: -32603, message: describe(error) } });
    }
  }

  private write(message: unknown) {
    if (this.child.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`);
  }
}

// --- app-server notifications -> Brenz events ----------------------------------

interface CommandApprovalParams {
  itemId: string;
  command?: string | null;
  reason?: string | null;
}
interface FileChangeApprovalParams {
  itemId: string;
  reason?: string | null;
  grantRoot?: string | null;
}
interface PermissionsApprovalParams {
  itemId: string;
  reason: string | null;
  permissions: Record<string, unknown>;
}
interface FileUpdateChange {
  path: string;
  kind: { type: "add" | "delete" | "update"; move_path?: string | null };
  diff: string;
}
type CodexItem =
  | { type: "agentMessage"; id: string; text: string }
  | { type: "commandExecution"; id: string; command: string; aggregatedOutput: string | null; exitCode: number | null; status: string }
  | { type: "fileChange"; id: string; changes: FileUpdateChange[]; status: string }
  | {
      type: "mcpToolCall";
      id: string;
      server: string;
      tool: string;
      arguments: unknown;
      status: string;
      result: { content: unknown[] } | null;
      error: { message: string } | null;
    }
  | { type: "webSearch"; id: string; query?: string }
  | { type: string; id: string };

/** Stateful mapper from Codex app-server notifications to Brenz events. Exported for tests. */
export class CodexEventMapper {
  private fileChanges = new Map<string, Extract<CodexItem, { type: "fileChange" }>>();
  private started = new Set<string>();
  lastError: string | null = null;

  constructor(
    private readonly turnId: string,
    private readonly cwd: string,
  ) {}

  fileChange(itemId: string) {
    return this.fileChanges.get(itemId);
  }

  map(method: string, params: unknown): AgentEvent[] {
    const p = params as Record<string, unknown>;
    switch (method) {
      case "item/agentMessage/delta":
        return [{ type: "assistant.delta", turnId: this.turnId, messageId: String(p.itemId), text: String(p.delta ?? "") }];
      case "item/started":
        return this.itemStarted(p.item as CodexItem);
      case "item/completed":
        return this.itemCompleted(p.item as CodexItem);
      case "error": {
        const e = p as { error?: { message?: string }; willRetry?: boolean };
        if (!e.willRetry && e.error?.message) this.lastError = e.error.message;
        return [];
      }
      default:
        return [];
    }
  }

  private itemStarted(item: CodexItem): AgentEvent[] {
    const call = this.toolCall(item);
    if (!call) return [];
    this.started.add(item.id);
    return [call];
  }

  private itemCompleted(item: CodexItem): AgentEvent[] {
    if (item.type === "agentMessage") {
      const text = (item as { text: string }).text;
      return text.trim() ? [{ type: "assistant.message", turnId: this.turnId, messageId: item.id, text }] : [];
    }
    const out: AgentEvent[] = [];
    if (!this.started.has(item.id)) {
      const call = this.toolCall(item);
      if (call) out.push(call);
    }
    const result = this.toolResult(item);
    if (result) out.push(result);
    return out;
  }

  private toolCall(item: CodexItem): AgentEvent | null {
    const base = { type: "tool.call" as const, turnId: this.turnId, toolCallId: item.id };
    switch (item.type) {
      case "commandExecution": {
        const i = item as Extract<CodexItem, { type: "commandExecution" }>;
        return { ...base, name: "Bash", title: shellTitle(i.command), input: { command: i.command } };
      }
      case "fileChange": {
        const i = item as Extract<CodexItem, { type: "fileChange" }>;
        this.fileChanges.set(i.id, i);
        const name = i.changes.length === 1 && i.changes[0]?.kind.type === "add" ? "Write" : "Edit";
        return { ...base, name, title: fileChangeTitle(i.changes, this.cwd), input: { files: i.changes.map((c) => c.path) } };
      }
      case "mcpToolCall": {
        const i = item as Extract<CodexItem, { type: "mcpToolCall" }>;
        return { ...base, name: `${i.server}.${i.tool}`, title: `${i.server}: ${i.tool}`, input: i.arguments };
      }
      case "webSearch": {
        const q = (item as { query?: string }).query ?? "";
        return { ...base, name: "WebSearch", title: `Search web "${q}"`, input: { query: q } };
      }
      default:
        return null;
    }
  }

  private toolResult(item: CodexItem): AgentEvent | null {
    const base = { type: "tool.result" as const, turnId: this.turnId, toolCallId: item.id };
    switch (item.type) {
      case "commandExecution": {
        const i = item as Extract<CodexItem, { type: "commandExecution" }>;
        const declined = i.status === "declined";
        return {
          ...base,
          output: declined ? "The user declined this command." : (i.aggregatedOutput ?? ""),
          isError: declined || i.status === "failed" || (i.exitCode != null && i.exitCode !== 0),
        };
      }
      case "fileChange": {
        const i = item as Extract<CodexItem, { type: "fileChange" }>;
        const declined = i.status === "declined";
        return {
          ...base,
          output: declined ? "The user declined this change." : i.changes.map((c) => changeDiff(c, this.cwd)).join("\n"),
          isError: declined || i.status === "failed",
        };
      }
      case "mcpToolCall": {
        const i = item as Extract<CodexItem, { type: "mcpToolCall" }>;
        if (i.error) return { ...base, output: i.error.message, isError: true };
        const content = i.result?.content ?? [];
        const text = content
          .map((c) => (c && typeof c === "object" && "text" in c ? String((c as { text: unknown }).text) : JSON.stringify(c)))
          .join("\n");
        return { ...base, output: text, isError: i.status === "failed" };
      }
      case "webSearch":
        return { ...base, output: "", isError: false };
      default:
        return null;
    }
  }
}

/** `/bin/bash -lc 'bun test'` -> `bun test` (Codex wraps every command in a login shell). */
export function shellTitle(command: string): string {
  const m = /^(?:\/(?:usr\/)?bin\/)?(?:ba|z)?sh -l?c '((?:[^']|'\\'')*)'$/.exec(command.trim());
  return m?.[1] ? m[1].replace(/'\\''/g, "'") : command;
}

function rel(path: string, cwd: string) {
  return isAbsolute(path) && path.startsWith(cwd) ? relative(cwd, path) || "." : path;
}

function fileChangeTitle(changes: FileUpdateChange[], cwd: string): string {
  const first = changes[0];
  if (!first) return "Change files";
  const verb = first.kind.type === "add" ? "Create" : first.kind.type === "delete" ? "Delete" : "Edit";
  const more = changes.length > 1 ? ` (+${changes.length - 1} more)` : "";
  return `${verb} ${rel(first.path, cwd)}${more}`;
}

/** Codex sends a hunk-only diff per file; add the file header so it reads like `git diff`. */
function changeDiff(change: FileUpdateChange, cwd: string): string {
  const path = rel(change.path, cwd);
  if (/^(---|diff --git)/m.test(change.diff)) return change.diff;
  const from = change.kind.type === "add" ? "/dev/null" : `a/${path}`;
  const to = change.kind.type === "delete" ? "/dev/null" : `b/${change.kind.move_path ? rel(change.kind.move_path, cwd) : path}`;
  return `--- ${from}\n+++ ${to}\n${change.diff}`;
}
