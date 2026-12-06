import type { AgentKind } from "@brenz/protocol";

export const AGENT_LABEL: Record<AgentKind, string> = { claude: "Claude Code", codex: "Codex", demo: "Demo agent" };

export const AGENT_HINT: Record<AgentKind, string> = {
  claude: "Your Claude login (claude CLI)",
  codex: "Your ChatGPT or OpenAI login (codex CLI)",
  demo: "Scripted runs, no account needed",
};

/** Agents a thread in this project can use on this runner. Demo projects have no folder. */
export function agentsFor(projectPath: string | null, available: readonly AgentKind[]): AgentKind[] {
  return projectPath ? available.filter((a) => a !== "demo") : available.filter((a) => a === "demo");
}
