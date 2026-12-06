#!/usr/bin/env node
// Builds the files of the `update-feed` release from one release's assets.
//
// Brenz installs never list GitHub releases. They read a fixed URL:
//   https://github.com/<repo>/releases/download/update-feed/<file>
//
//   latest-mac.yml / nightly-mac.yml      electron-updater manifests (desktop, generic provider)
//   runner-latest.json / runner-nightly.json   runner binaries + sha256 (`brenz update`)
//
// electron-builder writes the .yml with file names relative to the feed; they are rewritten to
// absolute URLs of the versioned release, so the feed holds only small pointer files. T3 Code
// keeps a similar `update-feed` release (nightly.json) next to GitHub's releases.atom; one feed
// for both channels avoids the atom feed's 10-tag window. A mirror (BRENZ_UPDATE_FEED_URL) only
// has to serve these files.
//
// A stable release writes both channels, so nightly installs move to it until the next nightly.
//
//   node scripts/release/update-feed.mjs --assets dist --out feed --tag v0.1.1 --channel stable --repo jangocg/brenz
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";

export function absolutizeUpdaterManifest(yml, releaseBase) {
  return yml.replace(/^(\s*(?:-\s+)?(?:url|path):\s+)(['"]?)([^'"\n]+)\2\s*$/gm, (line, prefix, _quote, file) =>
    /^https?:\/\//.test(file) ? line : `${prefix}${releaseBase}/${encodeURIComponent(file)}`,
  );
}

export function parseSha256Sums(text) {
  const sums = {};
  for (const line of text.split("\n")) {
    const match = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line.trim());
    if (match) sums[match[2]] = match[1];
  }
  return sums;
}

export function runnerManifest({ version, tag, channel, sums, releaseBase }) {
  const files = {};
  for (const [name, sha256] of Object.entries(sums)) {
    const target = /^brenz-((?:linux|darwin)-(?:x64|arm64))$/.exec(name)?.[1];
    if (target) files[target] = { url: `${releaseBase}/${name}`, sha256 };
  }
  return { version, tag, channel, files };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      assets: { type: "string" },
      out: { type: "string" },
      tag: { type: "string" },
      channel: { type: "string" },
      repo: { type: "string" },
    },
  });
  const { assets, out, tag, channel, repo } = values;
  if (!assets || !out || !tag || !repo || (channel !== "stable" && channel !== "nightly")) {
    console.error("Usage: update-feed.mjs --assets <dir> --out <dir> --tag <tag> --channel stable|nightly --repo <owner/name>");
    process.exit(1);
  }
  const releaseBase = `https://github.com/${repo}/releases/download/${tag}`;
  const version = tag.replace(/^v/, "");
  const feeds = channel === "stable" ? ["latest", "nightly"] : ["nightly"];
  mkdirSync(out, { recursive: true });

  const manifests = readdirSync(assets).filter((name) => /^(latest|nightly)(-[a-z0-9]+)?-mac\.yml$|^(latest|nightly)(-[a-z0-9]+)?\.yml$/.test(name));
  for (const name of manifests) {
    const yml = absolutizeUpdaterManifest(readFileSync(join(assets, name), "utf8"), releaseBase);
    const suffix = name.replace(/^(latest|nightly)/, "");
    for (const feed of feeds) writeFileSync(join(out, `${feed}${suffix}`), yml);
  }

  const sumsFile = join(assets, "SHA256SUMS");
  if (existsSync(sumsFile)) {
    const manifest = runnerManifest({ version, tag, channel, sums: parseSha256Sums(readFileSync(sumsFile, "utf8")), releaseBase });
    for (const feed of feeds) writeFileSync(join(out, `runner-${feed}.json`), `${JSON.stringify(manifest, null, 2)}\n`);
  }

  for (const name of readdirSync(out)) {
    const hash = createHash("sha256").update(readFileSync(join(out, name))).digest("hex").slice(0, 12);
    console.log(`${name}  ${hash}`);
  }
}
