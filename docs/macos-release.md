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

## In GitHub Actions (not set up yet)

Run on `macos-latest` (arm64). electron-builder reads its credentials from the environment, so no keychain profile is needed:

| Secret | Env var for electron-builder | Content |
| --- | --- | --- |
| `APPLE_CERTIFICATE_P12` | `CSC_LINK` | the Developer ID Application `.p12`, base64 |
| `APPLE_CERTIFICATE_PASSWORD` | `CSC_KEY_PASSWORD` | its password |
| `APPLE_API_KEY` | `APPLE_API_KEY` | path to the App Store Connect `.p8`; write the secret to a file in `$RUNNER_TEMP` first |
| `APPLE_API_KEY_ID` | `APPLE_API_KEY_ID` | key id |
| `APPLE_API_ISSUER` | `APPLE_API_ISSUER` | issuer id |

The secret names match the ones the murr release workflow already uses. Then `bun install --frozen-lockfile` and `bun run release:mac` in `apps/desktop`: with `APPLE_API_KEY` set, the script uses the API key for the dmg as well. Gate the secrets to tag builds, as murr does, and upload `apps/desktop/release/*.dmg` to the release.
