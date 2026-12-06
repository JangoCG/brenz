# Releasing the macOS app

The desktop app (`apps/desktop`) ships as a signed, notarized dmg for Apple silicon.

| | |
| --- | --- |
| Bundle id | `app.brenz.desktop` |
| Product name | Brenz |
| URL scheme | `brenz://` |
| Signing | Developer ID Application, hardened runtime |
| Entitlements | `apps/desktop/build/entitlements.mac.plist` (app), `entitlements.mac.inherit.plist` (helpers and the bundled Claude Code binary) |

`apps/desktop/build/sign.cjs` signs by certificate hash: electron-builder signs by certificate name, and codesign cannot find a name with non-ASCII characters such as "GÜRTUSGIL".

All signing settings live in the `build` field of `apps/desktop/package.json` plus the two plists, so they move with the app if the repo is restructured.

## On a Mac

```bash
cd apps/desktop
bun run release:mac
```

This builds, signs, notarizes and staples the `.app`, then notarizes and staples the dmg. The result is `apps/desktop/release/Brenz-<version>-arm64.dmg`.

It needs:

- a `Developer ID Application` certificate in the login keychain (electron-builder finds it; set `CSC_NAME` to pick one), and
- a notarytool keychain profile, `polaris-notary` unless `APPLE_KEYCHAIN_PROFILE` names another. Create one with `xcrun notarytool store-credentials <name>`.

`bun run dist:mac` alone builds and signs; without notarization credentials it skips notarization with a warning.

Check a build:

```bash
spctl -a -t open --context context:primary-signature -vv release/Brenz-*.dmg
xcrun stapler validate release/Brenz-*.dmg
```

## Intel Macs

Only arm64 is built. The Claude agent runs the Claude Code binary from `@anthropic-ai/claude-agent-sdk-darwin-<arch>`, and an arm64 Mac installs only the arm64 package. An x64 dmg needs that package installed for x64 (or a build on an x64 runner) before `x64` goes back into `mac.target`.

## In GitHub Actions

`.github/workflows/release.yml` builds the app on `macos-latest` (arm64) for every nightly and
stable release (see [releases.md](releases.md)). electron-builder reads its credentials from the
environment, so no keychain profile is needed:

| Secret | Env var for electron-builder | Content |
| --- | --- | --- |
| `APPLE_CERTIFICATE_P12` | `CSC_LINK` | the Developer ID Application `.p12`, base64 (`base64 -i cert.p12 \| pbcopy`) |
| `APPLE_CERTIFICATE_PASSWORD` | `CSC_KEY_PASSWORD` | its password |
| `APPLE_API_KEY` | `APPLE_API_KEY` | the content of the App Store Connect `AuthKey_XXXX.p8`; the workflow writes it to a file in `$RUNNER_TEMP` |
| `APPLE_API_KEY_ID` | `APPLE_API_KEY_ID` | key id |
| `APPLE_API_ISSUER` | `APPLE_API_ISSUER` | issuer id |

Without `APPLE_CERTIFICATE_P12` the workflow still builds, unsigned, with a warning. macOS does not
let electron-updater replace an unsigned app, so installs from such a build never update.

The build makes a dmg (for downloads) and a zip (what electron-updater installs), plus
`latest-mac.yml` or `nightly-mac.yml`, the updater manifest for the channel.
