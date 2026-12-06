import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { DemoAgent, Engine } from "@brenz/server";
import {
  ClaudeCodeAgent,
  CodexAgent,
  FileStore,
  GitWorktrees,
  RemoteAccess,
  type RemoteAccessSettings,
  startWebSocketServer,
} from "@brenz/server/node";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, powerMonitor, shell } from "electron";
import { fixPath } from "./shellPath";
import { setupUpdates } from "./updates";

/**
 * Local-first: this Mac is a Brenz runner. The server (engine + agents) runs inside the Electron
 * main process and listens on 127.0.0.1 with a random token. The renderer is
 * just a client of that WebSocket, exactly like a remote client would be.
 *
 * "Connect phone" (off by default) adds a second listener on the Tailscale (or LAN)
 * address with a persistent token, so the phone app can pair with this Mac.
 */
let engine: Engine | null = null;
let server: { port: number; close(): void } | null = null;
let remoteAccess: RemoteAccess | null = null;
const token = randomBytes(24).toString("hex");

async function startServer() {
  await fixPath();
  engine = await Engine.create({
    store: new FileStore(join(app.getPath("userData"), "server")),
    workspaces: new GitWorktrees(join(app.getPath("home"), ".brenz", "worktrees")),
    agents: { claude: new ClaudeCodeAgent(), codex: new CodexAgent(), demo: new DemoAgent() },
    version: app.getVersion(),
    pickFolder: async () => {
      const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
      const options: Electron.OpenDialogOptions = {
        title: "Choose a project folder",
        properties: ["openDirectory", "createDirectory"],
      };
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      return result.canceled ? null : (result.filePaths[0] ?? null);
    },
  });
  server = await startWebSocketServer(engine, { port: 0, host: "127.0.0.1", token });

  // Same data dir as the engine: runner.json (0600) holds the phone token and the setting.
  remoteAccess = new RemoteAccess({ engine, dataDir: join(app.getPath("userData"), "server") });
  void remoteAccess.refresh();
  // Wi-Fi changes, Tailscale coming up later, waking from sleep: follow the address.
  powerMonitor.on("resume", () => void remoteAccess?.refresh());
  setInterval(() => void remoteAccess?.refresh(), 60_000).unref();
}

ipcMain.handle("brenz:remote-access:refresh", () => remoteAccess?.refresh());
ipcMain.handle("brenz:remote-access:update", (_event, change: Partial<Pick<RemoteAccessSettings, "enabled" | "network">>) => {
  const safe: Partial<Pick<RemoteAccessSettings, "enabled" | "network">> = {};
  if (typeof change?.enabled === "boolean") safe.enabled = change.enabled;
  if (change?.network === "tailscale" || change?.network === "lan") safe.network = change.network;
  return remoteAccess?.update(safe);
});
ipcMain.handle("brenz:remote-access:reset-pairing", () => remoteAccess?.resetPairing());

// brenz://pair?… links (printed by `brenz serve`) open the "Connect runner" dialog, filled in.
let mainWindow: BrowserWindow | null = null;
let pendingUrl: string | null = process.argv.find((arg) => arg.startsWith("brenz://")) ?? null;

function openBrenzUrl(url: string) {
  if (!mainWindow || mainWindow.webContents.isLoading()) {
    pendingUrl = url;
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  mainWindow.webContents.send("brenz:open-url", url);
}

if (!app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", (_event, argv) => {
  const url = argv.find((arg) => arg.startsWith("brenz://"));
  if (url) openBrenzUrl(url);
  else mainWindow?.focus();
});
app.on("open-url", (event, url) => {
  event.preventDefault();
  openBrenzUrl(url);
});
if (process.defaultApp) {
  if (process.argv[1]) app.setAsDefaultProtocolClient("brenz", process.execPath, [process.argv[1]]);
} else {
  app.setAsDefaultProtocolClient("brenz");
}

ipcMain.on("brenz:server-info", (event) => {
  event.returnValue = { serverUrl: `ws://127.0.0.1:${server?.port}/ws`, token, appVersion: app.getVersion() };
});

function createWindow() {
  const isMac = process.platform === "darwin";
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: "Brenz",
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    ...(isMac
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 16, y: 18 } }
      : { titleBarStyle: "hidden" as const, titleBarOverlay: true }),
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      sandbox: false,
    },
  });
  mainWindow = window;
  window.once("ready-to-show", () => window.show());
  window.webContents.on("did-finish-load", () => {
    if (pendingUrl) {
      const url = pendingUrl;
      pendingUrl = null;
      openBrenzUrl(url);
    }
  });
  window.on("closed", () => {
    if (mainWindow === window) mainWindow = null;
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(process.env.ELECTRON_RENDERER_URL);
  else void window.loadFile(join(__dirname, "../renderer/index.html"));
}

app.whenReady().then(async () => {
  await startServer();
  setupUpdates();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  engine?.shutdown();
  server?.close();
  remoteAccess?.stop();
});
