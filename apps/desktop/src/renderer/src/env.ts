import type { DesktopBridge } from "../../preload/bridge";

declare global {
  interface Window {
    brenzDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined = typeof window !== "undefined" ? window.brenzDesktop : undefined;
export const isElectron = Boolean(desktop);
