import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface ToolCheck {
  name: string;
  /** Installed version, or null when the binary is missing. */
  version: string | null;
  /** null when signing in does not apply (git). */
  signedIn: boolean | null;
  hint?: string;
}

function version(binary: string, args = ["--version"]): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(binary, args, { timeout: 10_000 }, (error, stdout) => {
      if (error) return resolve(null);
      resolve(stdout.trim().split("\n")[0] ?? "");
    });
  });
}

export function claudeSignedIn(env: NodeJS.ProcessEnv = process.env, home = homedir()) {
  return Boolean(
    env.CLAUDE_CODE_OAUTH_TOKEN ||
      env.ANTHROPIC_API_KEY ||
      existsSync(join(env.CLAUDE_CONFIG_DIR ?? join(home, ".claude"), ".credentials.json")),
  );
}

export function codexSignedIn(env: NodeJS.ProcessEnv = process.env, home = homedir()) {
  return Boolean(env.OPENAI_API_KEY || existsSync(join(env.CODEX_HOME ?? join(home, ".codex"), "auth.json")));
}

/** What a runner needs: git for worktrees, and at least one signed-in agent CLI. */
export async function checkTools(env: NodeJS.ProcessEnv = process.env): Promise<ToolCheck[]> {
  const [git, claude, codex] = await Promise.all([version("git"), version("claude"), version("codex")]);
  return [
    { name: "git", version: git, signedIn: null, hint: git ? undefined : "Install git (apt install git)." },
    {
      name: "claude",
      version: claude,
      signedIn: claude ? claudeSignedIn(env) : false,
      hint: !claude
        ? "Install Claude Code: curl -fsSL https://claude.ai/install.sh | bash"
        : claudeSignedIn(env)
          ? undefined
          : "Sign in with your Claude subscription: brenz login claude",
    },
    {
      name: "codex",
      version: codex,
      signedIn: codex ? codexSignedIn(env) : false,
      hint: !codex
        ? "Optional. Install Codex: npm install -g @openai/codex"
        : codexSignedIn(env)
          ? undefined
          : "Sign in with your ChatGPT subscription: brenz login codex",
    },
  ];
}

export function formatChecks(checks: ToolCheck[]): string {
  return checks
    .map((check) => {
      const mark = !check.version ? "✗" : check.signedIn === false ? "!" : "✓";
      const state = !check.version ? "not installed" : check.signedIn === false ? "not signed in" : check.version;
      return `  ${mark} ${check.name.padEnd(7)}${state}${check.hint ? `\n            ${check.hint}` : ""}`;
    })
    .join("\n");
}
