#!/usr/bin/env bash
# Build Brenz for iOS on this Mac and upload it to TestFlight. No EAS account needed.
#
#   ASC_KEY_ID=… ASC_ISSUER_ID=… ASC_KEY_PATH=/path/AuthKey_….p8 BUILD_NUMBER=2 bun run release:ios
#
# The App Store Connect API key lets Xcode sign the archive and upload the build.
# Export signs manually with the local "Apple Distribution" certificate and the
# App Store profile "Brenz App Store" (installed in ~/Library/MobileDevice), because
# the API key has no access to cloud-managed distribution certificates.
set -euo pipefail

: "${ASC_KEY_ID:?set ASC_KEY_ID}"
: "${ASC_ISSUER_ID:?set ASC_ISSUER_ID}"
: "${ASC_KEY_PATH:?set ASC_KEY_PATH to the .p8 file}"
: "${BUILD_NUMBER:?set BUILD_NUMBER (must be higher than the last TestFlight build)}"
TEAM_ID="${TEAM_ID:-2Z9537NCT7}"
PROFILE_NAME="${PROFILE_NAME:-Brenz App Store}"

cd "$(dirname "$0")/.."
out="build/ios-release"
rm -rf "$out"
mkdir -p "$out"

APP_VARIANT=production BUILD_NUMBER="$BUILD_NUMBER" CI=1 npx expo prebuild --platform ios --clean

auth=(
  -allowProvisioningUpdates
  -authenticationKeyPath "$ASC_KEY_PATH"
  -authenticationKeyID "$ASC_KEY_ID"
  -authenticationKeyIssuerID "$ASC_ISSUER_ID"
)

xcodebuild archive \
  -workspace ios/Brenz.xcworkspace -scheme Brenz -configuration Release \
  -destination "generic/platform=iOS" -archivePath "$out/Brenz.xcarchive" \
  DEVELOPMENT_TEAM="$TEAM_ID" CODE_SIGN_STYLE=Automatic \
  "${auth[@]}"

cat > "$out/ExportOptions.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>teamID</key><string>$TEAM_ID</string>
  <key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Apple Distribution</string>
  <key>provisioningProfiles</key>
  <dict><key>app.brenz.mobile</key><string>$PROFILE_NAME</string></dict>
  <key>manageAppVersionAndBuildNumber</key><false/>
</dict>
</plist>
EOF

xcodebuild -exportArchive \
  -archivePath "$out/Brenz.xcarchive" -exportPath "$out/export" \
  -exportOptionsPlist "$out/ExportOptions.plist" \
  "${auth[@]}"

echo "Uploaded build $BUILD_NUMBER. It shows up in TestFlight once Apple has processed it."
