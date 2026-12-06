// Signs the app by certificate hash instead of name.
//
// electron-builder hands @electron/osx-sign the identity's name, and codesign then fails with
// "no identity found" when the name has non-ASCII characters (here "GÜRTUSGIL": the keychain and
// the argument use different Unicode normalizations). The SHA-1 hash has no such problem.
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");

const fromBuilder = createRequire(require.resolve("app-builder-lib", { paths: [require.resolve("electron-builder")] }));
const { signAsync } = fromBuilder("@electron/osx-sign");

// The first valid "Developer ID Application" identity; CSC_NAME narrows it (name or hash).
function identityHash(keychain) {
  const args = ["find-identity", "-v", "-p", "codesigning"];
  if (keychain) args.push(keychain);
  const qualifier = process.env.CSC_NAME?.trim().normalize("NFC");
  for (const line of execFileSync("security", args, { encoding: "utf8" }).normalize("NFC").split("\n")) {
    const match = line.match(/^\s*\d+\)\s+([0-9A-F]{40})\s+"(Developer ID Application:.*)"$/);
    if (match && (!qualifier || line.includes(qualifier))) return match[1];
  }
  throw new Error(`No Developer ID Application identity${qualifier ? ` matching ${qualifier}` : ""} in the keychain.`);
}

exports.default = async function sign(opts) {
  await signAsync({ ...opts, identity: identityHash(opts.keychain), identityValidation: false });
};
