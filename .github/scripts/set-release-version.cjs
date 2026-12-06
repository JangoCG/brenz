// Adapted from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.), .github/scripts/set-release-version.cjs.
//
// Writes one release version into every package that ships with a release. The mobile app is
// versioned on its own (store versions cannot carry "-nightly"), see docs/releases.md.
//
//   node .github/scripts/set-release-version.cjs 0.2.0-nightly.20261206.14
const fs = require("node:fs");

const RELEASE_PACKAGE_FILES = [
  "apps/desktop/package.json",
  "apps/server/package.json",
  "packages/cli/package.json",
];
const VERSION_LINE = /^( {2}"version": ")[^"]*(",?)$/gm;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$/;

// Replaces one string literal, so the result needs no formatter and no dependencies.
function setReleaseVersion(source, version) {
  if (!VERSION.test(version)) throw new Error(`Invalid release version: '${version}'.`);
  if (source.match(VERSION_LINE)?.length !== 1) throw new Error("Expected exactly one top-level version in the manifest");
  return source.replace(VERSION_LINE, `$1${version}$2`);
}

if (require.main === module) {
  // Check every manifest before writing any, so a failure leaves none half-updated.
  const updates = RELEASE_PACKAGE_FILES.map((file) => [file, setReleaseVersion(fs.readFileSync(file, "utf8"), process.argv[2] ?? "")]);
  for (const [file, next] of updates) fs.writeFileSync(file, next);
}

module.exports = { RELEASE_PACKAGE_FILES, setReleaseVersion };
