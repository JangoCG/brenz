import { execFile } from "node:child_process";

/**
 * Apps started from Finder/Dock on macOS get a minimal PATH (/usr/bin:/bin…),
 * so `claude` installed via npm/bun/homebrew would not be found. Ask the
 * user's login shell for its PATH once at startup.
 */
export function fixPath(): Promise<void> {
  if (process.platform === "win32") return Promise.resolve();
  const shell = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  return new Promise((resolve) => {
    execFile(shell, ["-ilc", "printf '__BRENZ_PATH__%s' \"$PATH\""], { timeout: 5000 }, (error, stdout) => {
      const match = error ? null : /__BRENZ_PATH__(.*)$/.exec(stdout.trim());
      if (match?.[1]) process.env.PATH = match[1];
      resolve();
    });
  });
}
