import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The renderer as a plain web app, without Electron. With no desktop bridge
 * present it runs the Brenz engine in the page with the demo agent, which is
 * handy for UI work and screenshots. Pass ?server=ws://host:port/ws to connect
 * to a real Brenz server instead.
 */
export default defineConfig({
  root: resolve(__dirname, "src/renderer"),
  resolve: { alias: { "~": resolve(__dirname, "src/renderer/src") } },
  plugins: [react(), tailwindcss()],
  build: { outDir: resolve(__dirname, "out/web"), emptyOutDir: true },
});
