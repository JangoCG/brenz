import { describe, expect, test } from "bun:test";
import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodePairing, encodePairing, normalizeRunnerUrl } from "@brenz/protocol";
import { advertisedAddress, parseTailscaleStatus } from "../src/cli/address";
import { configPath, defaultName, loadRunnerConfig, readRunnerConfig, updateRunnerConfig } from "../src/cli/config";
import { claudeSignedIn, codexSignedIn } from "../src/cli/doctor";
import { DemoAgent, Engine, MemoryStore } from "../src/index";
import { startWebSocketServer } from "../src/node";

describe("pairing links", () => {
  test("round trip", () => {
    const info = { url: "ws://homebox.tail1234.ts.net:4773/ws", token: "abc+/=", name: "homebox" };
    const link = encodePairing(info);
    expect(link.startsWith("brenz://pair?")).toBe(true);
    expect(decodePairing(link)).toEqual(info);
  });

  test("accepts the https form and surrounding whitespace", () => {
    const link = encodePairing({ url: "wss://runner.example.com/ws", token: "t" }).replace("brenz://pair", "https://brenz.app/pair");
    expect(decodePairing(`  ${link}\n`)).toEqual({ url: "wss://runner.example.com/ws", token: "t" });
  });

  test("rejects other text", () => {
    expect(decodePairing("ws://homebox:4773/ws")).toBeNull();
    expect(decodePairing("brenz://pair?url=ws%3A%2F%2Fx")).toBeNull(); // no token
    expect(decodePairing("brenz://pair")).toBeNull();
  });

  test("normalizes typed addresses", () => {
    expect(normalizeRunnerUrl("homebox")).toBe("ws://homebox:4773/ws");
    expect(normalizeRunnerUrl("10.0.0.5:4000")).toBe("ws://10.0.0.5:4000/ws");
    expect(normalizeRunnerUrl("https://runner.example.com")).toBe("wss://runner.example.com/ws");
    expect(normalizeRunnerUrl("ws://homebox:4773/ws")).toBe("ws://homebox:4773/ws");
    expect(normalizeRunnerUrl("  ")).toBeNull();
    expect(normalizeRunnerUrl("ws://")).toBeNull();
  });
});

describe("runner config", () => {
  test("creates a private config with a token once, then keeps it", () => {
    const dir = mkdtempSync(join(tmpdir(), "brenz-config-"));
    const first = loadRunnerConfig(dir);
    expect(first.token.length).toBeGreaterThanOrEqual(32);
    expect(statSync(configPath(dir)).mode & 0o777).toBe(0o600);
    expect(loadRunnerConfig(dir).token).toBe(first.token);
    updateRunnerConfig(dir, (c) => ({ ...c, agentEnv: { CLAUDE_CODE_OAUTH_TOKEN: "x" } }));
    expect(readRunnerConfig(dir)?.agentEnv).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: "x" });
    expect(readRunnerConfig(dir)?.token).toBe(first.token);
  });

  test("default name skips Docker container ids", () => {
    expect(defaultName("3f2a9c1b7d4e")).toBe("runner");
    expect(defaultName("homebox.local")).toBe("homebox");
  });
});

describe("advertised address", () => {
  const tailscale = parseTailscaleStatus(
    JSON.stringify({ BackendState: "Running", Self: { DNSName: "homebox.tail1234.ts.net.", TailscaleIPs: ["100.64.0.7"] } }),
  );

  test("parses tailscale status", () => {
    expect(tailscale).toEqual({ dnsName: "homebox.tail1234.ts.net", ips: ["100.64.0.7"] });
    expect(parseTailscaleStatus(JSON.stringify({ BackendState: "Stopped", Self: {} }))).toBeNull();
    expect(parseTailscaleStatus("nope")).toBeNull();
  });

  test("prefers public URL, then Tailscale, then LAN", async () => {
    expect(await advertisedAddress({ host: "0.0.0.0", port: 4773, publicUrl: "box.example.com", tailscale })).toEqual({
      url: "ws://box.example.com:4773/ws",
      via: "public-url",
    });
    expect(await advertisedAddress({ host: "0.0.0.0", port: 4773, tailscale })).toEqual({
      url: "ws://homebox.tail1234.ts.net:4773/ws",
      via: "tailscale",
    });
    expect(await advertisedAddress({ host: "100.64.0.7", port: 4773, tailscale })).toMatchObject({ via: "tailscale" });
    expect(await advertisedAddress({ host: "127.0.0.1", port: 4773, tailscale })).toEqual({
      url: "ws://127.0.0.1:4773/ws",
      via: "local",
    });
    expect((await advertisedAddress({ host: "0.0.0.0", port: 4773, tailscale: null })).via).toBe("lan");
  });
});

describe("sign-in detection", () => {
  const home = mkdtempSync(join(tmpdir(), "brenz-home-"));
  test("claude", () => {
    expect(claudeSignedIn({}, home)).toBe(false);
    expect(claudeSignedIn({ CLAUDE_CODE_OAUTH_TOKEN: "x" }, home)).toBe(true);
  });
  test("codex", () => {
    expect(codexSignedIn({}, home)).toBe(false);
    expect(codexSignedIn({ OPENAI_API_KEY: "x" }, home)).toBe(true);
  });
});

describe("websocket server", () => {
  test("an update trial answers /healthz but turns clients away until committed", async () => {
    const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent() } });
    let open = false;
    const server = await startWebSocketServer(engine, { port: 0, version: "1.2.3", gate: { open: () => open } });
    try {
      expect(await (await fetch(`http://127.0.0.1:${server.port}/healthz`)).json()).toEqual({ ok: true, app: "brenz-runner", version: "1.2.3", trial: true });
      const closeCode = await new Promise<number>((resolve) => {
        const socket = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
        socket.onclose = (event) => resolve(event.code);
      });
      expect(closeCode).toBe(1013);
      open = true;
      expect(await (await fetch(`http://127.0.0.1:${server.port}/healthz`)).json()).toMatchObject({ trial: false });
    } finally {
      server.close();
    }
  });

  test("serves /healthz and requires the token", async () => {
    const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent() } });
    const server = await startWebSocketServer(engine, { port: 0, token: "secret" });
    try {
      const health = await fetch(`http://127.0.0.1:${server.port}/healthz`);
      expect(health.status).toBe(200);
      expect(await health.json()).toEqual({ ok: true, app: "brenz-runner", trial: false });
      expect((await fetch(`http://127.0.0.1:${server.port}/other`)).status).toBe(404);

      const hello = (token: string) =>
        new Promise<{ ok: boolean; error?: string }>((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
          ws.onopen = () => ws.send(JSON.stringify({ kind: "hello", id: "1", protocol: 1, token }));
          ws.onmessage = (m) => {
            ws.close();
            resolve(JSON.parse(String(m.data)));
          };
        });
      expect((await hello("secret")).ok).toBe(true);
      expect(await hello("wrong")).toMatchObject({ ok: false, error: "Invalid token" });
    } finally {
      server.close();
      engine.shutdown();
    }
  });
});
