/** What the Electron preload exposes to the renderer as window.brenzDesktop. */
export interface DesktopBridge {
  platform: string;
  /** WebSocket URL of the Brenz server embedded in the desktop app. */
  serverUrl: string;
  token: string;
  appVersion: string;
}
