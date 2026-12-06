#!/usr/bin/env bash
# Local release, what .github/workflows/release.yml does in CI, run on your Mac.
# Usually called through the Makefile (make help).
#
#   scripts/release/local.sh nightly            build + publish a nightly
#   scripts/release/local.sh stable [0.2.0]     build + publish a stable release (default: next patch)
#   scripts/release/local.sh preview            build everything into dist/release, publish nothing
#
# Env: SKIP_DESKTOP=1 (runner only), SKIP_RUNNER=1 (desktop only), REPO (default jangocg/brenz).
# Signing/notarization: the Developer ID certificate in the keychain and the notarytool profile
# (APPLE_KEYCHAIN_PROFILE, default polaris-notary), see docs/macos-release.md.
set -euo pipefail
cd "$(dirname "$0")/../.."

channel="${1:-}"
requested="${2:-}"
REPO="${REPO:-jangocg/brenz}"
say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

case "$channel" in nightly | stable | preview) ;; *) die "Usage: $0 nightly|stable [version]|preview" ;; esac
publish=true
[ "$channel" = preview ] && publish=false

if $publish; then
  command -v gh >/dev/null || die "Needs the GitHub CLI (brew install gh) signed in: gh auth login"
  gh auth status >/dev/null 2>&1 || die "Sign in first: gh auth login"
  [ -z "$(git status --porcelain)" ] || die "Commit or stash your changes first: a release must match a commit."
  git fetch -q origin main
  [ "$(git rev-parse HEAD)" = "$(git rev-parse origin/main)" ] || die "Releases are made from main at origin/main (git checkout main && git pull)."
fi
if [ -z "${SKIP_DESKTOP:-}" ] && [ "$(uname -s)" != Darwin ]; then
  die "The desktop app builds on macOS only (or set SKIP_DESKTOP=1)."
fi

# --- version (same scheme as CI: scripts/release/resolve-version.mjs) ----------
if [ "$channel" = stable ]; then
  if [ -z "$requested" ]; then
    requested="$(node -e 'const v=require("./apps/desktop/package.json").version.match(/^(\d+)\.(\d+)\.(\d+)/);console.log(`${v[1]}.${v[2]}.${+v[3]+1}`)')"
  fi
  meta="$(node scripts/release/resolve-version.mjs --channel stable --version "$requested")"
else
  # Minutes since midnight UTC + 1: increases through the day, like CI's run number.
  run=$((10#$(date -u +%H) * 60 + 10#$(date -u +%M) + 1))
  meta="$(node scripts/release/resolve-version.mjs --channel "$channel" --date "$(date -u +%Y%m%d)" --run "$run" --sha "$(git rev-parse HEAD)")"
fi
# resolve-version.mjs prints channel=, version=, tag=, name=, prerelease=
field() { printf '%s\n' "$meta" | sed -n "s/^$1=//p"; }
version="$(field version)"
tag="$(field tag)"
name="$(field name)"
if $publish && gh release view "$tag" --repo "$REPO" >/dev/null 2>&1; then die "Release $tag already exists."; fi
say "Releasing $name"

out="dist/release/$tag"
rm -rf "$out"
mkdir -p "$out"
version_files=(apps/desktop/package.json apps/server/package.json packages/cli/package.json)
restore_versions() { git checkout -q -- "${version_files[@]}" 2>/dev/null || true; }
trap restore_versions EXIT
node .github/scripts/set-release-version.cjs "$version"

bun install --frozen-lockfile >/dev/null

# --- runner binaries ------------------------------------------------------------
if [ -z "${SKIP_RUNNER:-}" ]; then
  say "Runner binaries"
  for target in linux-x64 linux-arm64 darwin-x64 darwin-arm64; do
    bun build apps/server/src/bin.ts --compile --target="bun-$target" --outfile "$out/brenz-$target" >/dev/null
  done
  host="$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m | sed 's/x86_64/x64/;s/aarch64/arm64/')"
  [ "$("$out/brenz-$host" version)" = "$version" ] || die "brenz-$host does not report $version."
fi

# --- desktop app (signed + notarized) ----------------------------------------------
if [ -z "${SKIP_DESKTOP:-}" ]; then
  say "Desktop app (build, sign, notarize)"
  (cd apps/desktop && ./scripts/release-mac.sh)
  cp apps/desktop/release/*.dmg apps/desktop/release/*.zip apps/desktop/release/*.blockmap "$out/"
  for yml in apps/desktop/release/*.yml; do
    case "$(basename "$yml")" in builder-debug.yml) ;; *) cp "$yml" "$out/" ;; esac
  done
fi

cp apps/web/public/install.sh "$out/install.sh"
(cd "$out" && shasum -a 256 $(ls | grep -v -e '\.yml$' -e '\.blockmap$') > SHA256SUMS)
say "Built into $out:"
ls -1 "$out"

if ! $publish; then
  say "Preview: nothing published."
  exit 0
fi

# --- GitHub release, then the update feed ------------------------------------------
say "Publishing $tag"
flags=(--latest)
[ "$channel" = nightly ] && flags=(--prerelease --latest=false)
gh release create "$tag" "$out"/* --repo "$REPO" --target "$(git rev-parse HEAD)" --title "$name" --generate-notes "${flags[@]}"

say "Updating the update feed"
feed="$out/.feed"
node scripts/release/update-feed.mjs --assets "$out" --out "$feed" --tag "$tag" --channel "$channel" --repo "$REPO"
gh release view update-feed --repo "$REPO" >/dev/null 2>&1 ||
  gh release create update-feed --repo "$REPO" --prerelease --latest=false --title "Update feed" \
    --notes "Brenz installs read this release to find the newest version of each channel. Do not delete it. See docs/releases.md."
gh release upload update-feed "$feed"/* --repo "$REPO" --clobber
gh release edit update-feed --repo "$REPO" --draft=false --prerelease --latest=false >/dev/null

if [ "$channel" = stable ]; then
  # Like CI's finalize job: main carries the stable version, so the next nightly previews the next patch.
  trap - EXIT
  git commit -qm "chore(release): prepare $tag" -- "${version_files[@]}"
  git push -q origin HEAD:main
  say "Committed and pushed the version bump to main."
fi
say "Done: https://github.com/$REPO/releases/tag/$tag"
