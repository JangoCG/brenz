#!/usr/bin/env node
// npm launcher for the Brenz runner, like T3 Code's `t3` package: `npx brenz@<version> serve`.
// Downloads the `brenz` binary of exactly this package's version from the GitHub release,
// checks it against the release's SHA256SUMS, caches it in ~/.brenz/npm/<version>/ and runs it.
// BRENZ_RELEASES_URL points it at a mirror of the release downloads.
"use strict";
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { version } = require("../package.json");
const releases = (process.env.BRENZ_RELEASES_URL || "https://github.com/jangocg/brenz/releases/download").replace(/\/+$/, "");

function target() {
  const platform = { darwin: "darwin", linux: "linux" }[process.platform];
  const arch = { x64: "x64", arm64: "arm64" }[process.arch];
  if (!platform || !arch) throw new Error(`Brenz has no runner for ${process.platform}-${process.arch}.`);
  return `${platform}-${arch}`;
}

async function download(url) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`GET ${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function ensureBinary() {
  const name = `brenz-${target()}`;
  const dir = path.join(os.homedir(), ".brenz", "npm", version);
  const binary = path.join(dir, "brenz");
  if (fs.existsSync(binary)) return binary;

  const base = `${releases}/v${version}`;
  process.stderr.write(`Downloading Brenz ${version} (${name})…\n`);
  const [bytes, sums] = await Promise.all([download(`${base}/${name}`), download(`${base}/SHA256SUMS`).then(String)]);
  const expected = sums.split("\n").map((line) => line.trim().split(/\s+\*?/)).find(([, file]) => file === name)?.[0];
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (!expected || expected !== actual) throw new Error(`Checksum mismatch for ${name}: expected ${expected}, got ${actual}.`);

  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${binary}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, bytes, { mode: 0o755 });
  fs.renameSync(tmp, binary);
  return binary;
}

ensureBinary().then(
  (binary) => {
    const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
    if (result.error) throw result.error;
    process.exit(result.status ?? (result.signal ? 1 : 0));
  },
  (error) => {
    process.stderr.write(`brenz: ${error.message}\n`);
    process.exit(1);
  },
);
