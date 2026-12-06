import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePairing, PROTOCOL_VERSION } from "@brenz/protocol";
import { isTailnetIPv4, lanAddress, tailnetInterfaceAddresses } from "../src/cli/address";
import { DemoAgent, Engine, MemoryStore } from "../src/index";
import { type NetworkSnapshot, planBinding, RemoteAccess } from "../src/node";

const TAILNET: NetworkSnapshot = { tailscale: { dnsName: "my-mac.tail1234.ts.net", ips: ["127.0.0.1"] }, lan: "127.0.0.1" };

describe("planBinding", () => {
  test("tailscale binds the tailnet IP and advertises the MagicDNS name", () => {
    const net = { tailscale: { dnsName: "my-mac.tail1234.ts.net", ips: ["fd7a:115c::1", "100.101.102.103"] }, lan: "192.168.1.20" };
    expect(planBinding("tailscale", 4773, net)).toEqual({ host: "100.101.102.103", url: "ws://my-mac.tail1234.ts.net:4773/ws" });
  });

  test("tailscale without MagicDNS falls back to the IP", () => {
    expect(planBinding("tailscale", 4773, { tailscale: { dnsName: null, ips: ["100.64.0.7"] }, lan: null })).toEqual({
      host: "100.64.0.7",
      url: "ws://100.64.0.7:4773/ws",
    });
  });

  test("tailscale missing is an error, never a silent fallback to the LAN", () => {
    const plan = planBinding("tailscale", 4773, { tailscale: null, lan: "192.168.1.20" });
    expect("error" in plan && plan.error).toContain("Tailscale");
  });

  test("lan binds the LAN IP, never 0.0.0.0", () => {
    expect(planBinding("lan", 4773, { tailscale: null, lan: "192.168.1.20" })).toEqual({
      host: "192.168.1.20",
      url: "ws://192.168.1.20:4773/ws",
    });
    expect("error" in planBinding("lan", 4773, { tailscale: null, lan: null })).toBe(true);
  });
});

describe("address detection", () => {
  const iface = (address: string, internal = false) => ({ address, family: "IPv4" as const, internal, netmask: "", mac: "", cidr: null });

  test("tailnet range is 100.64.0.0/10", () => {
    expect(isTailnetIPv4("100.64.0.1")).toBe(true);
    expect(isTailnetIPv4("100.127.255.1")).toBe(true);
    expect(isTailnetIPv4("100.128.0.1")).toBe(false);
    expect(isTailnetIPv4("10.0.0.1")).toBe(false);
  });

  test("finds the tailnet address on utun and the Wi-Fi address on en0", () => {
    const interfaces = {
      lo0: [iface("127.0.0.1", true)],
      utun4: [iface("100.101.102.103")],
      bridge100: [iface("169.254.3.4")],
      en0: [iface("192.168.178.42")],
    };
    expect(tailnetInterfaceAddresses(interfaces)).toEqual(["100.101.102.103"]);
    expect(lanAddress(interfaces)).toBe("192.168.178.42");
  });
});

describe("RemoteAccess", () => {
  let access: RemoteAccess | null = null;
  let engine: Engine | null = null;
  afterEach(() => {
    access?.stop();
    engine?.shutdown();
  });

  async function setup(net: NetworkSnapshot = TAILNET, port?: number) {
    const dataDir = mkdtempSync(join(tmpdir(), "brenz-remote-"));
    engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent() } });
    access = new RemoteAccess({ engine, dataDir, detectNetwork: async () => net });
    if (port) {
      // Tests can't bind 100.x, so pin a free port on 127.0.0.1 through the saved settings.
      const { updateRunnerConfig } = await import("../src/cli/config");
      updateRunnerConfig(dataDir, (c) => ({ ...c, remoteAccess: { enabled: false, network: "tailscale", port } }));
    }
    return { dataDir, access };
  }

  test("is off by default and listens on nothing", async () => {
    const { access } = await setup();
    const status = await access.refresh();
    expect(status.enabled).toBe(false);
    expect(status.state).toBe("off");
    expect(status.pairingLink).toBeNull();
  });

  test("enabling listens, the pairing link connects, the token is required", async () => {
    const port = await freePort();
    const { access, dataDir } = await setup(TAILNET, port);
    const status = await access.update({ enabled: true });
    expect(status.state).toBe("on");
    expect(status.boundHost).toBe("127.0.0.1");
    expect(status.qrSvg).toContain("<svg");
    const info = decodePairing(status.pairingLink!)!;
    expect(info.url).toBe(`ws://my-mac.tail1234.ts.net:${port}/ws`);

    // Settings and token persist in runner.json, readable by the owner only.
    const saved = JSON.parse(readFileSync(join(dataDir, "runner.json"), "utf8"));
    expect(saved.remoteAccess.enabled).toBe(true);
    expect(saved.token).toBe(info.token);
    expect(statSync(join(dataDir, "runner.json")).mode & 0o077).toBe(0);

    const local = `ws://127.0.0.1:${port}/ws`;
    expect(await hello(local, info.token)).toBe("ok");
    expect(await hello(local, "wrong")).toBe("Invalid token");
    expect(await hello(local, undefined)).toBe("Invalid token");
  });

  test("the token survives a restart, reset pairing replaces it", async () => {
    const port = await freePort();
    const { access, dataDir } = await setup(TAILNET, port);
    const first = decodePairing((await access.update({ enabled: true })).pairingLink!)!.token;
    access.stop();

    const again = new RemoteAccess({ engine: engine!, dataDir, detectNetwork: async () => TAILNET });
    const restored = await again.refresh();
    expect(decodePairing(restored.pairingLink!)!.token).toBe(first);

    const reset = await again.resetPairing();
    const second = decodePairing(reset.pairingLink!)!.token;
    expect(second).not.toBe(first);
    const local = `ws://127.0.0.1:${port}/ws`;
    expect(await hello(local, first)).toBe("Invalid token");
    expect(await hello(local, second)).toBe("ok");
    again.stop();
  });

  test("disabling closes the listener", async () => {
    const port = await freePort();
    const { access } = await setup(TAILNET, port);
    const token = decodePairing((await access.update({ enabled: true })).pairingLink!)!.token;
    expect((await access.update({ enabled: false })).state).toBe("off");
    expect(await hello(`ws://127.0.0.1:${port}/ws`, token)).toBe("unreachable");
  });

  test("enabled without Tailscale reports unavailable and listens on nothing", async () => {
    const { access } = await setup({ tailscale: null, lan: "127.0.0.1" });
    const status = await access.update({ enabled: true });
    expect(status.state).toBe("unavailable");
    expect(status.message).toContain("Tailscale");
    expect(status.pairingLink).toBeNull();
  });

  test("LAN mode warns, and a taken port moves to the next free one and is remembered", async () => {
    const blocker = createServer();
    const port = await new Promise<number>((resolve) => blocker.listen(0, "127.0.0.1", () => resolve((blocker.address() as { port: number }).port)));
    try {
      const { access } = await setup(TAILNET, port);
      const status = await access.update({ enabled: true, network: "lan" });
      expect(status.state).toBe("on");
      expect(status.message).toContain("network");
      expect(status.port).not.toBe(port);
      expect(status.url).toBe(`ws://127.0.0.1:${status.port}/ws`);
    } finally {
      blocker.close();
    }
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

/** Raw hello over a WebSocket: "ok", the server's error, or "unreachable". */
function hello(url: string, token: string | undefined): Promise<string> {
  return new Promise((resolve) => {
    const socket = new WebSocket(url);
    const done = (result: string) => {
      clearTimeout(timer);
      socket.close();
      resolve(result);
    };
    const timer = setTimeout(() => done("unreachable"), 2_000);
    socket.onopen = () => socket.send(JSON.stringify({ kind: "hello", id: "h", protocol: PROTOCOL_VERSION, token }));
    socket.onerror = () => done("unreachable");
    socket.onmessage = (message) => {
      const frame = JSON.parse(String(message.data)) as { kind: string; id?: string; ok?: boolean; error?: string };
      if (frame.kind === "response" && frame.id === "h") done(frame.ok ? "ok" : (frame.error ?? "error"));
    };
  });
}
