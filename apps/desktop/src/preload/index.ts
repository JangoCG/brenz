import { contextBridge, ipcRenderer } from "electron";
import type { DesktopBridge } from "./bridge";

// The main process starts the embedded server before creating the window and
// answers this synchronously, so the renderer can connect right away.
const info = ipcRenderer.sendSync("brenz:server-info") as Omit<DesktopBridge, "platform">;

const bridge: DesktopBridge = { platform: process.platform, ...info };
contextBridge.exposeInMainWorld("brenzDesktop", bridge);
