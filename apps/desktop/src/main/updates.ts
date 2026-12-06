import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { app, BrowserWindow, ipcMain } from "electron";
import electronUpdater from "electron-updater";
import type { DesktopUpdateChannel, DesktopUpdateState } from "../preload/bridge";

/**
 * Desktop auto-update, the way T3 Code does it: electron-updater reading a feed of GitHub release
 * assets, two channels (stable = "latest", nightly), check on launch and every few hours,
 * download in the background, install on quit or when the person clicks "Restart to update".
 *
 * The feed is the `update-feed` release (see scripts/release/update-feed.mjs and
 * docs/releases.md). Its URL is baked into app-update.yml by electron-builder (`build.publish`);
 * BRENZ_UPDATE_FEED_URL points an install at a mirror instead.
 *
 * Installing quits the app, which stops the embedded runner through `before-quit`: there is no
 * separate backend process to hand over, unlike T3's two-phase handoff.
 */
const { autoUpdater } = electronUpdater;
const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;

const isNightlyVersion = (version: string) => /-nightly\./.test(version);

let state: DesktopUpdateState;
let checking: Promise<void> | null = null;

function settingsPath() {
  return join(app.getPath("userData"), "updates.json");
}

function readChannel(): DesktopUpdateChannel {
  try {
    const saved = JSON.parse(readFileSync(settingsPath(), "utf8")) as { channel?: unknown };
    if (saved.channel === "stable" || saved.channel === "nightly") return saved.channel;
  } catch {
    // no settings yet
  }
  return isNightlyVersion(app.getVersion()) ? "nightly" : "stable";
}

function writeChannel(channel: DesktopUpdateChannel) {
  const path = settingsPath();
  if (!existsSync(dirname(path))) mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify({ channel }, null, 2));
}

function setState(next: Partial<DesktopUpdateState>) {
  state = { ...state, ...next };
  for (const window of BrowserWindow.getAllWindows()) window.webContents.send("brenz:update-state", state);
}

function applyChannel(channel: DesktopUpdateChannel) {
  // Setting `channel` turns allowDowngrade on; an older build can lack migrations this one ran.
  autoUpdater.channel = channel === "nightly" ? "nightly" : "latest";
  autoUpdater.allowPrerelease = channel === "nightly";
  autoUpdater.allowDowngrade = false;
}

async function check(): Promise<void> {
  if (state.status === "disabled" || state.status === "ready") return;
  checking ??= (async () => {
    try {
      setState({ status: "checking", error: undefined });
      const result = await autoUpdater.checkForUpdates();
      if (!result?.isUpdateAvailable) setState({ status: "idle", checkedAt: Date.now() });
    } catch (error) {
      setState({ status: "error", error: error instanceof Error ? error.message : String(error), checkedAt: Date.now() });
    } finally {
      checking = null;
    }
  })();
  return checking;
}

export function setupUpdates() {
  const channel = readChannel();
  state = { status: "idle", channel, currentVersion: app.getVersion() };

  // Dev builds have no app-update.yml; unsigned macOS builds cannot be replaced by Squirrel.Mac.
  const disabledReason = !app.isPackaged
    ? "Updates are off in development builds."
    : process.env.BRENZ_DISABLE_UPDATES === "1"
      ? "Updates are turned off (BRENZ_DISABLE_UPDATES)."
      : undefined;

  ipcMain.handle("brenz:update-get", () => state);
  ipcMain.handle("brenz:update-check", () => check().then(() => state));
  ipcMain.handle("brenz:update-install", () => {
    if (state.status === "ready") autoUpdater.quitAndInstall();
  });
  ipcMain.handle("brenz:update-set-channel", (_event, next: unknown) => {
    if (next !== "stable" && next !== "nightly") return state;
    writeChannel(next);
    applyChannel(next);
    setState({ channel: next, status: state.status === "disabled" ? "disabled" : "idle", availableVersion: undefined });
    void check();
    return state;
  });

  if (disabledReason) {
    setState({ status: "disabled", error: disabledReason });
    return;
  }

  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = console;
  if (process.env.BRENZ_UPDATE_FEED_URL) {
    autoUpdater.setFeedURL({ provider: "generic", url: process.env.BRENZ_UPDATE_FEED_URL });
  }
  applyChannel(channel);

  autoUpdater.on("update-available", (info) => setState({ status: "downloading", availableVersion: info.version, progress: 0 }));
  autoUpdater.on("download-progress", (progress) => setState({ status: "downloading", progress: Math.round(progress.percent) }));
  autoUpdater.on("update-downloaded", (info) => setState({ status: "ready", availableVersion: info.version, progress: 100 }));
  autoUpdater.on("error", (error) => setState({ status: "error", error: error.message }));

  void check();
  setInterval(() => void check(), CHECK_EVERY_MS).unref();
}
