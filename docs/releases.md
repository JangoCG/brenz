# Releases and updates

> **For now, releases are made locally** (see "Releasing from a Mac" below). The automatic
> triggers of `release.yml` (nightly schedule, `v*` tags) and `mobile-eas.yml` (push to `main`)
> are commented out; both workflows still run when started by hand. Uncomment the triggers to
> switch to CI releases as described in the rest of this page.

Brenz releases the way [T3 Code](https://github.com/pingdotgg/t3code) does: one workflow
(`.github/workflows/release.yml`), a nightly channel that ships automatically, and stable
releases that promote a nightly that people already ran. Every part updates itself:

| Part | Ships as | Updates with |
| --- | --- | --- |
| Desktop app (`apps/desktop`) | signed, notarized dmg + zip (Apple silicon) | electron-updater, from the update feed |
| Runner (`apps/server`) | `brenz-<os>-<arch>` binaries, Docker image, npm `brenz` | `brenz launch` / `brenz update`, with store snapshot and rollback |
| Mobile app (`apps/mobile`) | App Store / Play builds on EAS | EAS Update (OTA), fingerprint decides OTA vs. new store build |

## Channels

| | nightly | stable |
| --- | --- | --- |
| When | automatically: every 30 min the workflow checks `main`, and releases it when there are new commits and the last nightly is ≥ 6 h old | manually: Actions → Release → Run workflow → channel `stable`, or push a tag `vX.Y.Z` |
| What | `main` at that moment | the commit of the latest published nightly (not `main`'s head) |
| Version | `X.Y.(Z+1)-nightly.<yyyymmdd>.<run>` | `X.Y.Z`: the version the nightly previewed, or the `version` input |
| GitHub release | prerelease, never "latest" | "latest" |
| Docker tag | `:nightly`, `:<version>` | `:latest`, `:<version>` |
| npm dist-tag | `nightly` | `latest` |
| Desktop feed | `nightly-mac.yml` | `latest-mac.yml` (and `nightly-mac.yml`) |

A nightly previews the next patch version, so `0.1.1-nightly.*` sorts above `0.1.0` and below
`0.1.1`. After a stable release, the workflow commits the new version to `main` (`chore(release):
prepare vX.Y.Z`) so the next nightly previews the one after it. A stable release also moves nightly
installs onto it, until the next nightly.

**preview** (manual dispatch, any branch) builds everything and publishes nothing: use it to test
signing and notarization. Set the repository variable `PAUSE_NIGHTLY=true` to stop automatic
nightlies.

## The update feed

Installs never list GitHub releases. They read small files from one fixed release, `update-feed`:

```
https://github.com/jangocg/brenz/releases/download/update-feed/
  latest-mac.yml      nightly-mac.yml       desktop (electron-updater manifests)
  runner-latest.json  runner-nightly.json   runner binaries with sha256
```

`scripts/release/update-feed.mjs` writes them from a release's assets, with absolute URLs to that
release's files. The workflow uploads them only after the release is published, so a feed never
names a file that is not there yet. T3 Code keeps a similar `update-feed` release next to GitHub's
`releases.atom`; one feed for both channels avoids the atom feed's 10-tag window.

A mirror only has to serve these files plus the release files they name:
`BRENZ_UPDATE_FEED_URL=https://mirror.example/brenz` works for the desktop app and the runner.

The repository is public, so the feed and all downloads work without a token. If it goes private,
every install loses updates and the install script stops working (GitHub release downloads of a
private repo need a token): mirror the feed and releases somewhere public first.

## Desktop app

- `apps/desktop/src/main/updates.ts`: electron-updater with the generic provider (URL baked into
  `app-update.yml` from `build.publish` in `apps/desktop/package.json`). Checks on launch and every
  4 hours, downloads in the background, installs on quit or via "Restart to update".
- The sidebar footer shows the version, download progress and "Restart to update to …"; its menu
  switches between Stable and Nightly. The choice is saved in `<userData>/updates.json`; a nightly
  build starts on the nightly channel.
- Downgrades are off, so switching from nightly to stable waits for a stable release newer than
  the installed nightly.
- Off in dev builds and with `BRENZ_DISABLE_UPDATES=1`.
- macOS only replaces signed apps: without the Apple secrets the CI build is unsigned and never
  updates. Signing: [macos-release.md](macos-release.md).

## Runner

`brenz launch` (what the systemd service runs) is a supervisor that never updates itself. It
runs `~/.brenz/runtime/<version>/brenz serve` and swaps that child on update, with the same commit
boundary as T3 Code's server launcher:

1. `pending.json` is written durably (temp file, fsync, rename) before the old runner stops
2. the event store (`~/.brenz/server`) is snapshotted once per update, if the disk has room
3. the new version starts as a trial (`BRENZ_TRIAL=1`): it loads the store and binds HTTP, but
   turns clients away
4. healthy within 60 s: `current.json` moves to the new version, the runner opens (SIGUSR2)
5. otherwise: stop it, restore the snapshot, start the previous version again

`brenz update` downloads and verifies the binary, writes `pending.json` and signals the launcher
(SIGHUP). `BRENZ_AUTO_UPDATE=stable|nightly` makes the launcher check every 6 hours.
`/healthz` reports the version and the last update's outcome. Running the install script again
with a newer binary goes through the same trial. Code: `apps/server/src/update/`, tests:
`apps/server/test/update.test.ts`. The launcher stays installed across many updates, so new
runners must keep working under older launchers.

The npm package `brenz` (`packages/cli`) is a launcher like T3's `t3` package: `npx brenz@nightly
serve` downloads that version's binary from the release, checks it against `SHA256SUMS` and runs it.

## Mobile app

- `apps/mobile/app.config.ts`: `runtimeVersion.policy = "fingerprint"` (dev builds: `appVersion`),
  `updates.url = https://u.expo.dev/<EAS_PROJECT_ID>`. OTA updates stay off until `EAS_PROJECT_ID`
  is set.
- `.github/workflows/mobile-eas.yml`, on every push to `main` that touches the app: computes the
  iOS and Android fingerprints, starts an EAS store build (with auto-submit) for a platform that has
  no build for its fingerprint, and publishes an OTA update to the `production` channel. Manual
  runs can force `build` or `update`.
- Store versions are separate from the desktop/runner version (they cannot carry `-nightly`):
  `BRENZ_MOBILE_VERSION` or the default in `app.config.ts`; build numbers auto-increment on EAS.

## What to set up

Nothing secret is in the repository. Add these in GitHub → Settings → Secrets and variables →
Actions, and on expo.dev.

**macOS signing** (secrets, details in [macos-release.md](macos-release.md)):

| Secret | Content |
| --- | --- |
| `APPLE_CERTIFICATE_P12` | Developer ID Application certificate as `.p12`, base64 |
| `APPLE_CERTIFICATE_PASSWORD` | its export password |
| `APPLE_API_KEY` | content of the App Store Connect API key `AuthKey_XXXX.p8` (role Developer is enough) |
| `APPLE_API_KEY_ID` | its key id |
| `APPLE_API_ISSUER` | its issuer id |

**npm** (optional, the `brenz` package):

1. Publish once by hand (`cd packages/cli && npm publish --access public`) to create the package,
   then on npmjs.com → package settings → Trusted publishing, add GitHub Actions with repository
   `jangocg/brenz` and workflow `release.yml`.
2. Set the repository variable `NPM_PUBLISH=true`. (Instead of trusted publishing, a secret
   `NPM_TOKEN` with an automation token also works.)

**Mobile (EAS)**:

1. `cd apps/mobile && bunx eas-cli init` creates the expo.dev project; put its project id in the
   repository variable `EAS_PROJECT_ID`.
2. On expo.dev → Account settings → Access tokens, create a token; save it as the secret `EXPO_TOKEN`.
3. Store credentials for non-interactive builds: run `bunx eas-cli credentials` once per platform
   (iOS: let EAS manage the distribution certificate and provisioning profile with your Apple
   account; Android: let EAS create the upload keystore).
4. Auto-submit: for iOS create the app in App Store Connect and add its `ascAppId` to
   `submit.production.ios` in `apps/mobile/eas.json` (plus an App Store Connect API key in EAS,
   `eas credentials` → App Store Connect API Key); for Android upload the first build to Play
   Console by hand and add a Google service account key in EAS.

**Repository settings**:

- Actions → General → Workflow permissions: "Read and write" is not needed (jobs ask for what
  they need), but if `main` gets branch protection, allow GitHub Actions to push the version bump
  (or give the `finalize` job a GitHub App token, as T3 does).
- The GitHub Container Registry package `brenz-runner` must be public for `docker pull` without
  login (Packages → brenz-runner → Package settings → Change visibility).
- Optional variables: `PAUSE_NIGHTLY=true` (stop nightlies), `NPM_PUBLISH=true`.

## Cutting the first releases

1. Merge to `main`. Within 30 minutes the first nightly (`0.0.2-nightly.<date>.<run>`) is built
   and published, plus the `update-feed` release. Or run the workflow with channel `nightly`.
2. Install the nightly dmg. Later nightlies arrive through "Restart to update".
3. When a nightly is good: run the workflow with channel `stable` (optionally `version: 0.1.0`).
   Until a first stable release exists, `https://github.com/jangocg/brenz/releases/latest` and the
   install script's default download have nothing to serve; use `BRENZ_CHANNEL=nightly`.

## Releasing from a Mac

Uses the Developer ID certificate in the keychain and the `polaris-notary` notarytool profile
(see [macos-release.md](macos-release.md)), so no secrets on GitHub are needed.

```sh
node .github/scripts/set-release-version.cjs 0.1.0      # don't commit pre-release versions
cd apps/desktop && bun run release:mac && cd ../..        # dmg + zip + latest-mac.yml in apps/desktop/release

gh release create v0.1.0 apps/desktop/release/*.{dmg,zip,blockmap,yml} --title "Brenz 0.1.0" --generate-notes

node scripts/release/update-feed.mjs --assets apps/desktop/release --out feed --tag v0.1.0 --channel stable --repo jangocg/brenz
gh release view update-feed >/dev/null 2>&1 || gh release create update-feed --prerelease --latest=false --title "Update feed" --notes "Do not delete. See docs/releases.md."
gh release upload update-feed feed/* --clobber
```

For a nightly use a version like `0.1.1-nightly.20261206.1`, `gh release create … --prerelease
--latest=false` and `--channel nightly`. Runner binaries: `bun build apps/server/src/bin.ts
--compile --target=bun-linux-x64 --outfile dist/brenz-linux-x64` (and the other targets), then
`sha256sum brenz-* > SHA256SUMS` in `dist/`, add both to the release and pass `--assets` a folder
that holds the desktop files and `SHA256SUMS`.

Mobile without the EAS queue: `cd apps/mobile && eas build --local --platform ios --profile
production`, then `eas submit -p ios --path <file>.ipa`; OTA updates with `eas update --channel
production`.
