#!/usr/bin/env bash
# Builds a signed and notarized Brenz dmg on a Mac.
#
# Signing: electron-builder picks the "Developer ID Application" identity from the keychain
#   (or CSC_NAME / CSC_LINK + CSC_KEY_PASSWORD in CI).
# Notarization, one of:
#   APPLE_KEYCHAIN_PROFILE  a `xcrun notarytool store-credentials` profile (default: polaris-notary)
#   APPLE_API_KEY, APPLE_API_KEY_ID, APPLE_API_ISSUER  an App Store Connect API key (CI)
#
# electron-builder notarizes and staples the .app; this script then notarizes and staples the dmg,
# so the download itself passes Gatekeeper too.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${APPLE_API_KEY:-}" ]; then
  export APPLE_KEYCHAIN_PROFILE="${APPLE_KEYCHAIN_PROFILE:-polaris-notary}"
  xcrun notarytool history --keychain-profile "$APPLE_KEYCHAIN_PROFILE" >/dev/null ||
    { echo "Notarization profile '$APPLE_KEYCHAIN_PROFILE' not found. Run: xcrun notarytool store-credentials $APPLE_KEYCHAIN_PROFILE" >&2; exit 1; }
  notary=(--keychain-profile "$APPLE_KEYCHAIN_PROFILE")
else
  notary=(--key "$APPLE_API_KEY" --key-id "${APPLE_API_KEY_ID:?}" --issuer "${APPLE_API_ISSUER:?}")
fi

rm -rf release
bun run dist:mac

for dmg in release/*.dmg; do
  echo "Notarizing $dmg"
  xcrun notarytool submit "$dmg" "${notary[@]}" --wait
  xcrun stapler staple "$dmg"
  xcrun stapler validate "$dmg"
  spctl -a -t open --context context:primary-signature -vv "$dmg"
done
