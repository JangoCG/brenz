import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { TooltipProvider } from "./components/ui/tooltip";
import { RunnerRegistry } from "./connection";
import { desktop } from "./env";
import { RegistryProvider } from "./state";

if (desktop) {
  document.documentElement.classList.add("electron");
  if (desktop.platform === "darwin") document.documentElement.classList.add("electron-mac");
}

const registry = await RunnerRegistry.create();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <RegistryProvider value={registry}>
      <TooltipProvider>
        <App />
      </TooltipProvider>
    </RegistryProvider>
  </StrictMode>,
);
