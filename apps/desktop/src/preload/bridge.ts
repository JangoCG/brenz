/** What the Electron preload exposes to the renderer as window.brenzDesktop. */
export interface DesktopBridge {
  platform: string;
  /** WebSocket URL of the Brenz server embedded in the desktop app. */
  serverUrl: string;
  token: string;
  appVersion: string;
  /** brenz:// links the app was opened with (e.g. a runner pairing link). Returns an unsubscribe function. */
  onOpenUrl?: (listener: (url: string) => void) => () => void;
}
