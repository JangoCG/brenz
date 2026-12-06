import { currentTarget, type RunnerManifest } from "./feed";
import type { RuntimeDir } from "./runtime";

/** Downloads the manifest's binary for this machine into the runtime dir, checked against its sha256. */
export async function downloadUpdate(runtime: RuntimeDir, manifest: RunnerManifest): Promise<string> {
  const target = currentTarget();
  const file = manifest.files[target];
  if (!file) throw new Error(`Release ${manifest.tag} has no runner for ${target}.`);
  const response = await fetch(file.url, { signal: AbortSignal.timeout(10 * 60_000) });
  if (!response.ok) throw new Error(`Download of ${file.url} failed: HTTP ${response.status}.`);
  return runtime.install(manifest.version, new Uint8Array(await response.arrayBuffer()), file.sha256);
}
