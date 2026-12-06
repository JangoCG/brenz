import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { normalizeRunnerUrl } from "@brenz/protocol";

export interface Advertised {
  url: string;
  /** Where the address came from, so `brenz serve` can explain it. */
  via: "public-url" | "tailscale" | "lan" | "local";
}

export interface TailscaleSelf {
  /** MagicDNS name without the trailing dot, e.g. homebox.tail1234.ts.net */
  dnsName: string | null;
  ips: string[];
}

/** `tailscale status --json` -> this machine's tailnet name and IPs, or null without Tailscale. */
export function tailscaleSelf(timeoutMs = 2_000): Promise<TailscaleSelf | null> {
  return new Promise((resolve) => {
    execFile("tailscale", ["status", "--json"], { timeout: timeoutMs }, (error, stdout) => {
      if (error) return resolve(null);
      resolve(parseTailscaleStatus(stdout));
    });
  });
}

export function parseTailscaleStatus(json: string): TailscaleSelf | null {
  try {
    const status = JSON.parse(json) as {
      BackendState?: string;
      Self?: { DNSName?: string; TailscaleIPs?: string[] };
    };
    if (status.BackendState && status.BackendState !== "Running") return null;
    const self = status.Self;
    if (!self) return null;
    const dnsName = self.DNSName ? self.DNSName.replace(/\.$/, "") : null;
    return { dnsName: dnsName || null, ips: self.TailscaleIPs ?? [] };
  } catch {
    return null;
  }
}

/** First non-internal IPv4 address (home network), or null. */
export function lanAddress(): string | null {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal && !address.address.startsWith("100.")) return address.address;
    }
  }
  return null;
}

export function inDocker() {
  return existsSync("/.dockerenv") || process.env.BRENZ_IN_DOCKER === "1";
}

/**
 * The address other devices should use. Order: an explicit public URL, the
 * Tailscale name (works from anywhere on your tailnet), the LAN address.
 */
export async function advertisedAddress(input: {
  host: string;
  port: number;
  publicUrl?: string;
  tailscale?: TailscaleSelf | null;
}): Promise<Advertised> {
  if (input.publicUrl) {
    const url = normalizeRunnerUrl(input.publicUrl);
    if (url) return { url, via: "public-url" };
  }
  const local = input.host === "127.0.0.1" || input.host === "localhost" || input.host === "::1";
  const tailscale = input.tailscale === undefined ? await tailscaleSelf() : input.tailscale;
  const listensOnTailscale = !local && (input.host === "0.0.0.0" || input.host === "::" || tailscale?.ips.includes(input.host));
  if (tailscale && listensOnTailscale) {
    const host = tailscale.dnsName ?? tailscale.ips[0];
    if (host) return { url: `ws://${host}:${input.port}/ws`, via: "tailscale" };
  }
  if (local) return { url: `ws://127.0.0.1:${input.port}/ws`, via: "local" };
  const host = input.host === "0.0.0.0" || input.host === "::" ? (lanAddress() ?? input.host) : input.host;
  return { url: `ws://${host}:${input.port}/ws`, via: "lan" };
}
