import pkg from "../../package.json" with { type: "json" };

/** This runner's version. Release builds write it into package.json first (set-release-version.cjs). */
export const RUNNER_VERSION: string = pkg.version;

export type UpdateChannel = "stable" | "nightly";

export const isNightly = (version: string) => /-nightly\./.test(version);

/**
 * Semver order, enough for Brenz versions: X.Y.Z, then X.Y.Z-nightly.<date>.<run> below X.Y.Z.
 * Returns <0, 0 or >0.
 */
export function compareVersions(a: string, b: string): number {
  const [coreA = "", preA] = splitVersion(a);
  const [coreB = "", preB] = splitVersion(b);
  const numsA = coreA.split(".").map(Number);
  const numsB = coreB.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (numsA[i] ?? 0) - (numsB[i] ?? 0);
    if (diff) return diff;
  }
  if (!preA || !preB) return preA ? -1 : preB ? 1 : 0;
  const partsA = preA.split(".");
  const partsB = preB.split(".");
  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const x = partsA[i];
    const y = partsB[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : Number.NaN;
    const ny = /^\d+$/.test(y) ? Number(y) : Number.NaN;
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx - ny;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

function splitVersion(version: string): [string, string | undefined] {
  const clean = version.replace(/^v/, "").split("+")[0] ?? "";
  const dash = clean.indexOf("-");
  return dash === -1 ? [clean, undefined] : [clean.slice(0, dash), clean.slice(dash + 1)];
}
