import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { updateRunnerConfig } from "./config";

function run(binary: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(binary, args, { stdio: "inherit" });
    child.on("error", () => resolve(127));
    child.on("exit", (code) => resolve(code ?? 1));
  });
}

/**
 * `brenz login claude`: runs `claude setup-token` (sign in with your Claude
 * subscription in any browser, get a long-lived token), then stores the token
 * in runner.json. The running runner picks it up without a restart.
 */
export async function loginClaude(dataDir: string, token?: string): Promise<number> {
  if (!token) {
    console.log("Starting `claude setup-token`. Open the link it prints in any browser and sign in with your Claude account.\n");
    const code = await run("claude", ["setup-token"]);
    if (code === 127) {
      console.error("The claude CLI is not installed. Install it with: curl -fsSL https://claude.ai/install.sh | bash");
      return 1;
    }
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    token = (await rl.question("\nPaste the token it printed (starts with sk-ant-oat): ")).trim();
    rl.close();
  }
  if (!token) {
    console.error("No token given, nothing changed.");
    return 1;
  }
  updateRunnerConfig(dataDir, (config) => ({
    ...config,
    agentEnv: { ...config.agentEnv, CLAUDE_CODE_OAUTH_TOKEN: token },
  }));
  console.log("Saved. Claude threads on this runner now use your subscription.");
  return 0;
}

/**
 * `brenz login codex`: device-code login with your ChatGPT account. Codex keeps
 * the credentials in ~/.codex (inside the Docker volume when using the image).
 */
export async function loginCodex(): Promise<number> {
  const code = await run("codex", ["login", "--device-auth"]);
  if (code === 127) {
    console.error("The codex CLI is not installed. Install it with: npm install -g @openai/codex");
    return 1;
  }
  return code;
}
