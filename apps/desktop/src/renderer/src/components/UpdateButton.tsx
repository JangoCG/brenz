import { ArrowDownCircleIcon, CircleAlertIcon, RefreshCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { DesktopUpdateChannel, DesktopUpdateState } from "../../../preload/bridge";
import { desktop } from "../env";
import { Menu, MenuGroupLabel, MenuItem, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuTrigger } from "./ui/menu";

/** Sidebar footer row: app version, update progress, "Restart to update", and the update channel. */
export function UpdateButton() {
  const updates = desktop?.updates;
  const [state, setState] = useState<DesktopUpdateState | null>(null);

  useEffect(() => {
    if (!updates) return;
    void updates.get().then(setState);
    return updates.onState(setState);
  }, [updates]);

  if (!updates || !state) return null;

  if (state.status === "ready") {
    return (
      <button
        type="button"
        onClick={() => void updates.install()}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sm font-medium text-primary outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ArrowDownCircleIcon className="size-4 shrink-0" />
        Restart to update to {state.availableVersion}
      </button>
    );
  }

  const label =
    state.status === "downloading"
      ? `Downloading ${state.availableVersion ?? "update"}… ${state.progress ?? 0}%`
      : state.status === "checking"
        ? "Checking for updates…"
        : `Brenz ${state.currentVersion}`;

  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-xs text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          />
        }
      >
        {state.status === "error" ? (
          <CircleAlertIcon className="size-4 shrink-0 text-warning" />
        ) : (
          <RefreshCwIcon className={state.status === "checking" ? "size-4 shrink-0 motion-safe:animate-spin" : "size-4 shrink-0"} />
        )}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {state.channel === "nightly" ? <span className="text-[10px] uppercase tracking-wide">Nightly</span> : null}
      </MenuTrigger>
      <MenuPopup align="start" side="top">
        {state.status === "error" || state.status === "disabled" ? <MenuItem disabled>{state.error}</MenuItem> : null}
        <MenuItem disabled={state.status === "disabled" || state.status === "checking"} onClick={() => void updates.check()}>
          Check for updates
        </MenuItem>
        <MenuSeparator />
        <MenuGroupLabel>Update channel</MenuGroupLabel>
        <MenuRadioGroup value={state.channel} onValueChange={(value) => void updates.setChannel(value as DesktopUpdateChannel)}>
          <MenuRadioItem value="stable">Stable</MenuRadioItem>
          <MenuRadioItem value="nightly">Nightly (every 6 hours with new commits)</MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
