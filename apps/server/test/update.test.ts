import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Launcher } from "../src/update/launcher";
import { compareVersions } from "../src/update/version";

/** A stand-in runner: "migrates" the store by writing its version, then serves /healthz like `brenz serve`. */
function fakeRunner(version: string, mode: "ok" | "crash" | "hang" = "ok") {
  return `
const fs = require("node:fs");
const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const data = arg("--data");
fs.mkdirSync(data + "/server", { recursive: true });
fs.writeFileSync(data + "/server/schema", ${JSON.stringify(version)});
if (${JSON.stringify(mode)} === "crash") process.exit(3);
let open = process.env.BRENZ_TRIAL !== "1";
process.on("SIGUSR2", () => { open = true; });
process.on("SIGTERM", () => process.exit(0));
if (${JSON.stringify(mode)} !== "hang") {
  Bun.serve({ port: Number(arg("--port")), hostname: "127.0.0.1", fetch: () => Response.json({ version: ${JSON.stringify(version)}, trial: !open }) });
} else setInterval(() => {}, 1000);
`;
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

const launchers: Launcher[] = [];
afterEach(async () => {
  for (const launcher of launchers.splice(0)) await launcher.stop();
});

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "brenz-update-"));
  const port = await freePort();
  const seed = join(dataDir, "seed.js");
  writeFileSync(seed, fakeRunner("1.0.0"));
  const launcher = new Launcher({
    dataDir,
    serveArgs: ["--port", String(port), "--data", dataDir],
    healthUrl: `http://127.0.0.1:${port}`,
    seed: { binary: seed, version: "1.0.0" },
    trialTimeoutMs: 3_000,
    command: (binary, args) => [process.execPath, [binary, ...args]],
    log: () => {},
  });
  launchers.push(launcher);
  const health = async () => (await fetch(`http://127.0.0.1:${port}/healthz`)).json() as Promise<{ version: string; trial: boolean }>;
  const waitHealthy = async () => {
    for (let i = 0; i < 40; i++) {
      try {
        return await health();
      } catch {
        await Bun.sleep(100);
      }
    }
    throw new Error("runner did not come up");
  };
  return { dataDir, launcher, health, waitHealthy, schema: () => readFileSync(join(dataDir, "server", "schema"), "utf8") };
}

test("an update that starts healthy is committed and the trial opens its gate", async () => {
  const { dataDir, launcher, waitHealthy, health, schema } = await setup();
  await launcher.start();
  expect((await waitHealthy()).version).toBe("1.0.0");

  launcher.runtime.install("1.1.0", new TextEncoder().encode(fakeRunner("1.1.0")));
  const pending = launcher.runtime.setPending("1.0.0", "1.1.0");
  await launcher.requestUpdate();

  expect(launcher.runtime.current()).toEqual({ version: "1.1.0", previous: "1.0.0" });
  expect(launcher.runtime.lastUpdate()).toMatchObject({ id: pending.id, status: "committed" });
  expect(launcher.runtime.pending()).toBeNull();
  expect(schema()).toBe("1.1.0");
  await Bun.sleep(100);
  expect(await health()).toEqual({ version: "1.1.0", trial: false });
  // The store as it was before the update is kept.
  expect(readFileSync(join(dataDir, "snapshots", pending.id, "store", "schema"), "utf8")).toBe("1.0.0");
});

test("an update that crashes on start is rolled back, store included", async () => {
  const { launcher, waitHealthy, schema } = await setup();
  await launcher.start();
  await waitHealthy();

  launcher.runtime.install("1.1.0", new TextEncoder().encode(fakeRunner("1.1.0", "crash")));
  launcher.runtime.setPending("1.0.0", "1.1.0");
  await launcher.requestUpdate();

  expect(launcher.runtime.current()?.version).toBe("1.0.0");
  expect(launcher.runtime.lastUpdate()).toMatchObject({ status: "rolled_back", from: "1.0.0", to: "1.1.0" });
  expect((await waitHealthy()).version).toBe("1.0.0");
  // 1.1.0 "migrated" the store before crashing; the snapshot put 1.0.0's back (and 1.0.0 rewrote it on start).
  expect(schema()).toBe("1.0.0");
});

test("an update that never becomes healthy is rolled back after the trial timeout", async () => {
  const { launcher, waitHealthy } = await setup();
  await launcher.start();
  await waitHealthy();

  launcher.runtime.install("1.1.0", new TextEncoder().encode(fakeRunner("1.1.0", "hang")));
  launcher.runtime.setPending("1.0.0", "1.1.0");
  await launcher.requestUpdate();

  expect(launcher.runtime.lastUpdate()).toMatchObject({ status: "rolled_back", reason: "not healthy within 3s" });
  expect((await waitHealthy()).version).toBe("1.0.0");
}, 10_000);

test("an update interrupted by a crash of the launcher is finished on the next start", async () => {
  const { launcher, waitHealthy } = await setup();
  launcher.runtime.setCurrent({ version: "1.0.0" });
  launcher.runtime.install("1.0.0", new TextEncoder().encode(fakeRunner("1.0.0")));
  launcher.runtime.install("1.1.0", new TextEncoder().encode(fakeRunner("1.1.0")));
  launcher.runtime.setPending("1.0.0", "1.1.0");

  await launcher.start();
  expect(launcher.runtime.current()?.version).toBe("1.1.0");
  expect((await waitHealthy()).version).toBe("1.1.0");
});

test("a newer launcher (install script run again) updates the runtime through a trial", async () => {
  const { launcher, waitHealthy } = await setup();
  launcher.runtime.install("0.9.0", new TextEncoder().encode(fakeRunner("0.9.0")));
  launcher.runtime.setCurrent({ version: "0.9.0" });

  await launcher.start();
  expect(launcher.runtime.current()).toEqual({ version: "1.0.0", previous: "0.9.0" });
  expect(launcher.runtime.lastUpdate()).toMatchObject({ from: "0.9.0", to: "1.0.0", status: "committed" });
  expect((await waitHealthy()).version).toBe("1.0.0");
});

test("checksums are verified before a version is installed", async () => {
  const { launcher } = await setup();
  expect(() => launcher.runtime.install("2.0.0", new Uint8Array([1, 2, 3]), "0".repeat(64))).toThrow(/Checksum mismatch/);
  expect(existsSync(launcher.runtime.binary("2.0.0"))).toBe(false);
});

test("versions sort like semver, nightlies before their release", () => {
  const sorted = ["0.1.1", "0.1.0", "0.1.1-nightly.20261206.3", "0.1.1-nightly.20261206.12", "0.2.0-nightly.20261101.1", "0.1.10"].sort(compareVersions);
  expect(sorted).toEqual(["0.1.0", "0.1.1-nightly.20261206.3", "0.1.1-nightly.20261206.12", "0.1.1", "0.1.10", "0.2.0-nightly.20261101.1"]);
});
