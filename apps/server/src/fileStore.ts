import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ThreadEvent, WorkspaceEvent } from "@brenz/protocol";
import type { Store, StoreData } from "./store";

/**
 * Append-only JSONL files:
 *   <dir>/workspace.jsonl        workspace events
 *   <dir>/threads/<id>.jsonl     thread events
 *   <dir>/sessions.json          agent resume tokens
 * Good enough for the MVP; the Store interface lets us swap in SQLite.
 */
export class FileStore implements Store {
  constructor(private readonly dir: string) {
    mkdirSync(join(dir, "threads"), { recursive: true });
  }

  async load(): Promise<StoreData> {
    const sessionsFile = join(this.dir, "sessions.json");
    return {
      workspaceEvents: readJsonl<WorkspaceEvent>(join(this.dir, "workspace.jsonl")),
      agentSessions: existsSync(sessionsFile) ? JSON.parse(readFileSync(sessionsFile, "utf8")) : {},
    };
  }
  appendWorkspaceEvent(event: WorkspaceEvent) {
    appendFileSync(join(this.dir, "workspace.jsonl"), `${JSON.stringify(event)}\n`);
  }
  appendThreadEvent(event: ThreadEvent) {
    appendFileSync(join(this.dir, "threads", `${safe(event.threadId)}.jsonl`), `${JSON.stringify(event)}\n`);
  }
  async loadThreadEvents(threadId: string) {
    return readJsonl<ThreadEvent>(join(this.dir, "threads", `${safe(threadId)}.jsonl`));
  }
  saveAgentSession(threadId: string, sessionId: string) {
    const file = join(this.dir, "sessions.json");
    const all = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
    all[threadId] = sessionId;
    writeFileSync(file, JSON.stringify(all, null, 2));
  }
}

const safe = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_");

function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim())
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as T];
      } catch {
        return []; // torn last line after a crash
      }
    });
}
