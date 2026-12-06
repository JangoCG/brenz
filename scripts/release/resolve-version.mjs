#!/usr/bin/env node
// Picks the version, tag and channel of a release and writes them to $GITHUB_OUTPUT.
// Same scheme as T3 Code's scripts/resolve-nightly-release.ts:
//
//   nightly  <desktop version with patch + 1>-nightly.<yyyymmdd>.<run number>   e.g. 0.1.1-nightly.20261206.42
//   preview  same, with -preview.                                               never published
//   stable   the version a nightly previewed (0.1.1), or --version, or the pushed tag
//
// A nightly previews the next patch, so 0.1.1-nightly.* sorts above 0.1.0 and below 0.1.1:
// nightly installs move to the stable release, and on to the next nightly after it.
//
//   node scripts/release/resolve-version.mjs --channel nightly --date 20261206 --run 42 --sha abc1234
//   node scripts/release/resolve-version.mjs --channel stable --version 0.2.0
import { appendFileSync, readFileSync } from "node:fs";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    channel: { type: "string" },
    version: { type: "string" },
    date: { type: "string" },
    run: { type: "string" },
    sha: { type: "string" },
  },
});

export function nextPatch(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  if (!match) throw new Error(`Invalid desktop package version '${version}'.`);
  return `${match[1]}.${match[2]}.${Number(match[3]) + 1}`;
}

export function resolveRelease({ channel, version, date, run, sha, currentVersion }) {
  if (channel === "nightly" || channel === "preview") {
    if (!/^\d{8}$/.test(date ?? "")) throw new Error(`Invalid date '${date}', expected yyyymmdd.`);
    if (!/^[1-9]\d*$/.test(run ?? "")) throw new Error(`Invalid run number '${run}'.`);
    const base = nextPatch(currentVersion);
    const full = `${base}-${channel}.${date}.${run}`;
    const shortSha = (sha ?? "").slice(0, 7);
    return { channel, version: full, tag: `v${full}`, name: `Brenz ${full}${shortSha ? ` (${shortSha})` : ""}`, prerelease: true };
  }
  if (channel === "stable") {
    const clean = (version ?? "").replace(/^v/, "");
    if (!/^\d+\.\d+\.\d+$/.test(clean)) throw new Error(`Invalid stable version '${version}', expected X.Y.Z.`);
    return { channel, version: clean, tag: `v${clean}`, name: `Brenz ${clean}`, prerelease: false };
  }
  throw new Error(`Unknown channel '${channel}'.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const currentVersion = JSON.parse(readFileSync(new URL("../../apps/desktop/package.json", import.meta.url), "utf8")).version;
  const release = resolveRelease({ ...values, currentVersion });
  const lines = Object.entries(release).map(([key, value]) => `${key}=${value}`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}
