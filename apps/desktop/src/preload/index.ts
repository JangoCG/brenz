import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "./bridge";

// The main process starts the embedded server before creating the window and
// answers this synchronously, so the renderer can connect right away.
const info = ipcRenderer.sendSync("brenz:server-info") as Omit<DesktopBridge, "platform">;

const bridge: DesktopBridge = {
  platform: process.platform,
  ...info,
  onOpenUrl(listener) {
    const handler = (_event: Electron.IpcRendererEvent, url: string) => listener(url);
    ipcRenderer.on("brenz:open-url", handler);
    return () => ipcRenderer.off("brenz:open-url", handler);
  },
  remoteAccess: {
    refresh: () => ipcRenderer.invoke("brenz:remote-access:refresh"),
    update: (change) => ipcRenderer.invoke("brenz:remote-access:update", change),
    resetPairing: () => ipcRenderer.invoke("brenz:remote-access:reset-pairing"),
  },
};
contextBridge.exposeInMainWorld("brenzDesktop", bridge);
