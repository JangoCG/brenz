import { type FormEvent, useState } from "react";
import { useRegistry } from "../state";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./ui/dialog";
import { TERMS } from "~/lib/terms";
import { Input } from "./ui/input";

/**
 * Connect a remote runner: any computer running `brenz serve` (home server, VM,
 * cloud box). Reach it via Tailscale (e.g. ws://homebox:4773/ws) or a URL.
 */
export function AddRunnerDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const registry = useRegistry();
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    let normalized = url.trim();
    if (!/^wss?:\/\//.test(normalized)) normalized = `ws://${normalized}`;
    try {
      const parsed = new URL(normalized);
      if (!parsed.port && parsed.protocol === "ws:") parsed.port = "4773";
      if (parsed.pathname === "/" || parsed.pathname === "") parsed.pathname = "/ws";
      normalized = parsed.toString();
      registry.addRemote({ name: name.trim() || parsed.hostname, url: normalized, token: token.trim() });
    } catch {
      return setError("That doesn't look like a valid address.");
    }
    setName("");
    setUrl("");
    setToken("");
    setError(null);
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Connect remote {TERMS.runner}</DialogTitle>
            <DialogDescription>
              Threads on a remote {TERMS.runner} keep running when your Mac is closed. On the other computer run:
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <pre className="overflow-x-auto rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs">
              brenz serve --host 0.0.0.0
            </pre>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Address</span>
              <Input
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="homebox:4773 (Tailscale name) or ws://10.0.0.5:4773/ws"
                className="font-mono text-xs"
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Token</span>
              <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="Printed by brenz serve" />
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Name</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Defaults to the host name" />
            </label>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit">Connect</Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
