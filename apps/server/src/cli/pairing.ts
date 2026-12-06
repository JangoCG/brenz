import { encodePairing, type PairingInfo } from "@brenz/protocol";
import QRCode from "qrcode";

/** Pairing link + a QR code that fits in a terminal (ANSI half blocks). */
export async function pairingBlock(info: PairingInfo): Promise<string> {
  const link = encodePairing(info);
  const qr = await QRCode.toString(link, { type: "terminal", small: true, errorCorrectionLevel: "L" });
  return [
    "",
    "Pair a device: scan the QR code with the Brenz phone app, or copy the link",
    "into the desktop app (Add runner > Paste pairing link):",
    "",
    qr.trimEnd(),
    "",
    `  ${link}`,
    "",
  ].join("\n");
}
