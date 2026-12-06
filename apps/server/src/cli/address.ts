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

/**
 * Where the Tailscale CLI lives. On a Mac the App Store / standalone app does not put
 * `tailscale` on PATH, but the binary inside the app bundle speaks the same CLI.
 */
const TAILSCALE_BINARIES = [
  "tailscale",
  "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
  "/opt/homebrew/bin/tailscale",
  "/usr/local/bin/tailscale",
];

/** `tailscale status --json` -> this machine's tailnet name and IPs, or null without Tailscale. */
export async function tailscaleSelf(timeoutMs = 2_000): Promise<TailscaleSelf | null> {
  for (const binary of TAILSCALE_BINARIES) {
    if (binary.startsWith("/") && !existsSync(binary)) continue;
    const self = await new Promise<TailscaleSelf | null | "missing">((resolve) => {
      execFile(binary, ["status", "--json"], { timeout: timeoutMs }, (error, stdout) => {
        if (error) return resolve((error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : parseTailscaleStatus(stdout ?? ""));
        resolve(parseTailscaleStatus(stdout));
      });
    });
    if (self !== "missing") return self;
  }
  // No CLI found: a tailnet address on a network interface still tells us Tailscale is up.
  const ips = tailnetInterfaceAddresses();
  return ips.length > 0 ? { dnsName: null, ips } : null;
}

/** Tailscale hands out IPv4 addresses from 100.64.0.0/10 (CGNAT space). */
export function isTailnetIPv4(address: string) {
  const [a, b] = address.split(".").map(Number);
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

export function tailnetInterfaceAddresses(interfaces = networkInterfaces()): string[] {
  const ips: string[] = [];
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal && isTailnetIPv4(address.address)) ips.push(address.address);
    }
  }
  return ips;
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

/** First non-internal, private IPv4 address (home network), or null. */
export function lanAddress(interfaces = networkInterfaces()): string | null {
  let fallback: string | null = null;
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family !== "IPv4" || address.internal || isTailnetIPv4(address.address)) continue;
      if (address.address.startsWith("169.254.")) continue; // link-local: no DHCP, nobody can reach it
      if (isPrivateIPv4(address.address)) return address.address;
      fallback ??= address.address;
    }
  }
  return fallback;
}

export function isPrivateIPv4(address: string) {
  const [a, b] = address.split(".").map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b !== undefined && b >= 16 && b <= 31);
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
