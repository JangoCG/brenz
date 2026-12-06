import type { RemoteAccessSettings, RemoteAccessStatus } from "@brenz/server/node";

/** What the Electron preload exposes to the renderer as window.brenzDesktop. */
export interface DesktopBridge {
  platform: string;
  /** WebSocket URL of the Brenz server embedded in the desktop app. */
  serverUrl: string;
  token: string;
  appVersion: string;
  /** brenz:// links the app was opened with (e.g. a runner pairing link). Returns an unsubscribe function. */
  onOpenUrl?: (listener: (url: string) => void) => () => void;
  /** "Connect phone": expose this Mac's runner on Tailscale/LAN for the phone app. */
  remoteAccess?: {
    /** Re-checks the network (Tailscale may have come up) and returns the current state. */
    refresh(): Promise<RemoteAccessStatus>;
    update(change: Partial<Pick<RemoteAccessSettings, "enabled" | "network">>): Promise<RemoteAccessStatus>;
    /** New token: paired devices must scan again. */
    resetPairing(): Promise<RemoteAccessStatus>;
  };
  /** App updates (electron-updater). Missing in the browser build. */
  updates?: DesktopUpdates;
}

export type DesktopUpdateChannel = "stable" | "nightly";

export interface DesktopUpdateState {
  status: "idle" | "checking" | "downloading" | "ready" | "error" | "disabled";
  channel: DesktopUpdateChannel;
  currentVersion: string;
  availableVersion?: string;
  /** Download progress in percent while downloading. */
  progress?: number;
  error?: string;
  checkedAt?: number;
}

export interface DesktopUpdates {
  get(): Promise<DesktopUpdateState>;
  check(): Promise<DesktopUpdateState>;
  /** Quits and installs a downloaded update. */
  install(): Promise<void>;
  setChannel(channel: DesktopUpdateChannel): Promise<DesktopUpdateState>;
  onState(listener: (state: DesktopUpdateState) => void): () => void;
}
