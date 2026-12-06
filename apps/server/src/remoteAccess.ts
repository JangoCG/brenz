import { DEFAULT_RUNNER_PORT, encodePairing } from "@brenz/protocol";
import QRCode from "qrcode";
import { lanAddress, type TailscaleSelf, tailscaleSelf } from "./cli/address";
import { loadRunnerConfig, newToken, type RunnerConfig, updateRunnerConfig } from "./cli/config";
import type { Engine } from "./engine";
import { startWebSocketServer } from "./websocketServer";

/**
 * "Allow phone and other devices" for the runner embedded in the desktop app.
 *
 * The desktop app's own window talks to its runner on 127.0.0.1 with a throwaway
 * token. This adds a second listener, off by default, so the phone app can reach
 * the same runner (same projects and threads):
 *  - tailscale: bound to this Mac's tailnet IP only, advertised by MagicDNS name.
 *    Works from anywhere the phone is on your tailnet. Recommended.
 *  - lan: bound to the Wi-Fi/Ethernet IP only. Anyone on that network can try to
 *    connect, so the token is all that protects it; the UI says so.
 * It never binds 0.0.0.0. The token lives in runner.json (0600), so a paired phone
 * stays paired across restarts until you reset pairing.
 *
 * Like a Spring `SmartLifecycle` bean: settings in, a listener that follows them.
 */
export type RemoteNetwork = "tailscale" | "lan";

export interface RemoteAccessSettings {
  enabled: boolean;
  network: RemoteNetwork;
  port: number;
}

export interface RemoteAccessStatus extends RemoteAccessSettings {
  /** off: disabled. on: listening. unavailable: enabled, but the chosen network isn't there. error: listen failed. */
  state: "off" | "on" | "unavailable" | "error";
  /** Runner name shown on the phone. */
  name: string;
  /** What the phone connects to, e.g. ws://my-mac.tail1234.ts.net:4773/ws */
  url: string | null;
  /** The address actually bound, e.g. 100.101.102.103 */
  boundHost: string | null;
  pairingLink: string | null;
  /** SVG markup of the pairing QR code. */
  qrSvg: string | null;
  message: string | null;
  /** What is available right now, so the UI can guide. */
  tailscale: { available: boolean; name: string | null; ip: string | null };
  lan: { ip: string | null };
}

export interface NetworkSnapshot {
  tailscale: TailscaleSelf | null;
  lan: string | null;
}

export interface Binding {
  host: string;
  url: string;
}

/** Pure: which address to bind and advertise, or why not. */
export function planBinding(network: RemoteNetwork, port: number, net: NetworkSnapshot): Binding | { error: string } {
  if (network === "tailscale") {
    const ip = net.tailscale?.ips.find((address) => address.includes(".")) ?? net.tailscale?.ips[0];
    if (!ip) return { error: "Tailscale isn't running on this Mac. Open Tailscale, sign in, then try again." };
    const host = net.tailscale?.dnsName ?? ip;
    return { host: ip, url: `ws://${bracket(host)}:${port}/ws` };
  }
  if (!net.lan) return { error: "This Mac isn't on a local network right now." };
  return { host: net.lan, url: `ws://${net.lan}:${port}/ws` };
}

function bracket(host: string) {
  return host.includes(":") ? `[${host}]` : host;
}

export interface RemoteAccessOptions {
  engine: Engine;
  /** Where runner.json lives (token, name, settings). */
  dataDir: string;
  /** Injectable for tests. */
  detectNetwork?: () => Promise<NetworkSnapshot>;
  /** Ports tried after the configured one is taken (e.g. by a `brenz serve` on the same Mac). */
  portAttempts?: number;
}

export const DEFAULT_REMOTE_ACCESS: RemoteAccessSettings = { enabled: false, network: "tailscale", port: DEFAULT_RUNNER_PORT };

export async function detectNetwork(): Promise<NetworkSnapshot> {
  return { tailscale: await tailscaleSelf(), lan: lanAddress() };
}

export class RemoteAccess {
  private server: { port: number; close(): void } | null = null;
  private bound: Binding | null = null;
  private state: RemoteAccessStatus["state"] = "off";
  private message: string | null = null;
  private net: NetworkSnapshot = { tailscale: null, lan: null };
  /** Serializes start/stop so overlapping clicks can't leave two listeners. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: RemoteAccessOptions) {}

  private config(): RunnerConfig {
    return loadRunnerConfig(this.options.dataDir);
  }

  settings(): RemoteAccessSettings {
    return { ...DEFAULT_REMOTE_ACCESS, ...this.config().remoteAccess };
  }

  /** Applies saved settings (call on app start) and re-checks the network. */
  refresh(): Promise<RemoteAccessStatus> {
    return this.run(() => this.apply(false));
  }

  update(change: Partial<Pick<RemoteAccessSettings, "enabled" | "network">>): Promise<RemoteAccessStatus> {
    return this.run(async () => {
      updateRunnerConfig(this.options.dataDir, (c) => ({ ...c, remoteAccess: { ...DEFAULT_REMOTE_ACCESS, ...c.remoteAccess, ...change } }));
      return this.apply(true);
    });
  }

  /** New token: every paired device has to scan the new code. Open connections are dropped. */
  resetPairing(): Promise<RemoteAccessStatus> {
    return this.run(async () => {
      updateRunnerConfig(this.options.dataDir, (c) => ({ ...c, token: newToken() }));
      return this.apply(true);
    });
  }

  stop() {
    this.server?.close();
    this.server = null;
    this.bound = null;
  }

  status(): Promise<RemoteAccessStatus> {
    return this.run(() => this.describe());
  }

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async apply(force: boolean): Promise<RemoteAccessStatus> {
    const settings = this.settings();
    this.net = await (this.options.detectNetwork ?? detectNetwork)();
    if (!settings.enabled) {
      this.stop();
      this.state = "off";
      this.message = null;
      return this.describe();
    }
    const plan = planBinding(settings.network, settings.port, this.net);
    if ("error" in plan) {
      this.stop();
      this.state = "unavailable";
      this.message = plan.error;
      return this.describe();
    }
    // Same address and still listening: keep connections open.
    if (!force && this.server && this.bound?.host === plan.host && this.bound.url === plan.url) return this.describe();
    this.stop();
    const config = this.config();
    const attempts = this.options.portAttempts ?? 10;
    let lastError: unknown = null;
    for (let i = 0; i < attempts; i++) {
      const port = settings.port + i;
      try {
        this.server = await startWebSocketServer(this.options.engine, { host: plan.host, port, token: config.token });
        const url = plan.url.replace(`:${settings.port}/ws`, `:${port}/ws`);
        this.bound = { host: plan.host, url };
        if (port !== settings.port) {
          // Remember it, so the phone's saved address keeps working after a restart.
          updateRunnerConfig(this.options.dataDir, (c) => ({ ...c, remoteAccess: { ...settings, port } }));
        }
        this.state = "on";
        this.message = settings.network === "lan" ? "Anyone on this network can reach this Mac's runner. The pairing code is the only lock." : null;
        return this.describe();
      } catch (error) {
        lastError = error;
        if (!portTaken(error)) break;
      }
    }
    this.state = "error";
    this.message = `Couldn't listen on ${plan.host}: ${(lastError as Error)?.message ?? "unknown error"}`;
    return this.describe();
  }

  private async describe(): Promise<RemoteAccessStatus> {
    const config = this.config();
    const settings = this.settings();
    const on = this.state === "on" && this.bound !== null;
    const pairingLink = on ? encodePairing({ url: this.bound!.url, token: config.token, name: config.name }) : null;
    const tsIp = this.net.tailscale?.ips.find((a) => a.includes(".")) ?? this.net.tailscale?.ips[0] ?? null;
    return {
      ...settings,
      state: this.state,
      name: config.name,
      url: on ? this.bound!.url : null,
      boundHost: on ? this.bound!.host : null,
      pairingLink,
      qrSvg: pairingLink ? await QRCode.toString(pairingLink, { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : null,
      message: this.message,
      tailscale: { available: tsIp !== null, name: this.net.tailscale?.dnsName ?? null, ip: tsIp },
      lan: { ip: this.net.lan },
    };
  }
}

function portTaken(error: unknown) {
  // Node sets code EADDRINUSE; Bun's node:http shim only says "Is port N in use?".
  return (error as NodeJS.ErrnoException)?.code === "EADDRINUSE" || /in use/i.test(String((error as Error)?.message));
}
