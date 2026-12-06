/**
 * Pairing: everything a device needs to connect to a runner, in one string.
 *
 *   brenz://pair?url=ws%3A%2F%2Fhomebox.tail1234.ts.net%3A4773%2Fws&token=…&name=homebox
 *
 * `brenz serve` / `brenz pair` print it as text and as a QR code. The desktop app
 * accepts it pasted (or opened as a link), the phone app scans the QR.
 */

export const DEFAULT_RUNNER_PORT = 4773;

export interface PairingInfo {
  /** WebSocket URL of the runner, e.g. ws://homebox:4773/ws */
  url: string;
  token: string;
  /** Display name, defaults to the host name. */
  name?: string;
}

export function encodePairing(info: PairingInfo): string {
  const params = new URLSearchParams({ url: info.url, token: info.token });
  if (info.name) params.set("name", info.name);
  return `brenz://pair?${params.toString()}`;
}

/** Parses a pairing link (brenz://pair?… or https://brenz.app/pair?…). Returns null if the text is not one. */
export function decodePairing(text: string): PairingInfo | null {
  const trimmed = text.trim();
  if (!/^(brenz:\/\/pair|https:\/\/(www\.)?brenz\.app\/pair)\b/i.test(trimmed)) return null;
  const query = trimmed.slice(trimmed.indexOf("?") + 1);
  if (query === trimmed) return null;
  const params = new URLSearchParams(query);
  const url = params.get("url");
  const token = params.get("token");
  if (!url || !token) return null;
  const normalized = normalizeRunnerUrl(url);
  if (!normalized) return null;
  const name = params.get("name")?.trim();
  return name ? { url: normalized, token, name } : { url: normalized, token };
}

/**
 * Turns what a person types into a runner WebSocket URL:
 *   homebox            -> ws://homebox:4773/ws
 *   10.0.0.5:4000      -> ws://10.0.0.5:4000/ws
 *   wss://runner.example.com -> wss://runner.example.com/ws
 *   https://runner.example.com -> wss://runner.example.com/ws
 * Returns null when it is not a usable address.
 */
export function normalizeRunnerUrl(input: string): string | null {
  let text = input.trim();
  if (!text) return null;
  text = text.replace(/^http(s?):\/\//i, (_m, s: string) => `ws${s}://`);
  if (!/^wss?:\/\//i.test(text)) text = `ws://${text}`;
  try {
    const url = new URL(text);
    if (!url.hostname) return null;
    if (!url.port && url.protocol === "ws:") url.port = String(DEFAULT_RUNNER_PORT);
    if (url.pathname === "/" || url.pathname === "") url.pathname = "/ws";
    return url.toString();
  } catch {
    return null;
  }
}
