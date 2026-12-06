import { z } from "zod";
import type { UpdateChannel } from "./version";

/**
 * The update feed: small pointer files on the `update-feed` GitHub release, written by
 * scripts/release/update-feed.mjs. BRENZ_UPDATE_FEED_URL points a runner at a mirror.
 */
export const DEFAULT_FEED_URL = "https://github.com/jangocg/brenz/releases/download/update-feed";

export const RunnerManifest = z.object({
  version: z.string(),
  tag: z.string(),
  channel: z.enum(["stable", "nightly"]),
  files: z.record(z.string(), z.object({ url: z.url(), sha256: z.string().regex(/^[0-9a-f]{64}$/) })),
});
export type RunnerManifest = z.infer<typeof RunnerManifest>;

export function feedUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.BRENZ_UPDATE_FEED_URL || DEFAULT_FEED_URL).replace(/\/+$/, "");
}

/** "linux-x64", "darwin-arm64", …: the suffix of the release binaries (brenz-<target>). */
export function currentTarget(): string {
  const os = process.platform === "darwin" ? "darwin" : process.platform === "linux" ? "linux" : null;
  const arch = process.arch === "x64" ? "x64" : process.arch === "arm64" ? "arm64" : null;
  if (!os || !arch) throw new Error(`No runner builds for ${process.platform}-${process.arch}.`);
  return `${os}-${arch}`;
}

export async function fetchRunnerManifest(channel: UpdateChannel, base = feedUrl()): Promise<RunnerManifest> {
  const file = channel === "nightly" ? "runner-nightly.json" : "runner-latest.json";
  const response = await fetch(`${base}/${file}`, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Update feed answered HTTP ${response.status} for ${file}.`);
  return RunnerManifest.parse(await response.json());
}
