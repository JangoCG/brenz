import { decodePairing, normalizeRunnerUrl, PROTOCOL_VERSION } from "@brenz/protocol";
import { type FormEvent, useEffect, useState } from "react";
import { useRegistry } from "../state";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./ui/dialog";
import { Spinner } from "./ui/spinner";
import { TERMS } from "~/lib/terms";
import { Input } from "./ui/input";

const SETUP_COMMAND = "curl -fsSL https://brenz.app/install.sh | sh";

/**
 * Connect a remote runner: any computer running `brenz serve` (home server, VM,
 * cloud box). The runner prints a pairing link (brenz://pair?…); pasting it, or
 * opening it as a link, fills everything in. Manual address + token still works.
 */
export function AddRunnerDialog({
  open,
  onOpenChange,
  pairingLink,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** A brenz://pair link the app was opened with. */
  pairingLink?: string | null;
}) {
  const registry = useRegistry();
  const [pairing, setPairing] = useState("");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [manual, setManual] = useState(false);

  function applyPairing(text: string) {
    setPairing(text);
    const info = decodePairing(text);
    if (!info) {
      setError(text.trim() ? "That isn't a Brenz pairing link. It starts with brenz://pair" : null);
      return;
    }
    setUrl(info.url);
    setToken(info.token);
    setName(info.name ?? "");
    setError(null);
  }

  useEffect(() => {
    if (open && pairingLink) applyPairing(pairingLink);
  }, [open, pairingLink]);

  function reset() {
    setPairing("");
    setName("");
    setUrl("");
    setToken("");
    setError(null);
    setChecking(false);
    setManual(false);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const normalized = normalizeRunnerUrl(url);
    if (!normalized) return setError("That doesn't look like a valid address.");
    setChecking(true);
    setError(null);
    const probe = await probeRunner(normalized, token.trim());
    setChecking(false);
    if (!probe.ok) return setError(probe.error);
    registry.addRemote({ name: name.trim() || new URL(normalized).hostname.split(".")[0]!, url: normalized, token: token.trim() });
    reset();
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Connect remote {TERMS.runner}</DialogTitle>
            <DialogDescription>
              Threads on a remote {TERMS.runner} keep running when your Mac is closed. Set one up on any Linux box with:
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <pre className="overflow-x-auto rounded-lg border border-border bg-code px-3 py-2 font-mono text-xs select-all">
              {SETUP_COMMAND}
            </pre>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Pairing link</span>
              <Input
                autoFocus
                value={pairing}
                onChange={(e) => applyPairing(e.target.value)}
                placeholder="brenz://pair?… (printed by brenz serve)"
                className="font-mono text-xs"
              />
            </label>
            {!manual ? (
              <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setManual(true)}>
                Or enter address and token
              </button>
            ) : (
              <div className="space-y-4">
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">Address</span>
                  <Input
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="homebox (Tailscale name) or 10.0.0.5:4773"
                    className="font-mono text-xs"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">Token</span>
                  <Input value={token} onChange={(e) => setToken(e.target.value)} placeholder="brenz pair shows it" />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium">Name</span>
                  <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Defaults to the host name" />
                </label>
              </div>
            )}
            {decodePairing(pairing) ? (
              <p className="text-xs text-muted-foreground">
                {name || TERMS.Runner} at <span className="font-mono">{url}</span>
              </p>
            ) : null}
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={checking || !url}>
              {checking ? <Spinner className="size-3.5" /> : null}
              Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Opens the runner's WebSocket and says hello, so a typo or a wrong token shows up before saving. */
export function probeRunner(url: string, token: string, timeoutMs = 6_000): Promise<{ ok: true } | { ok: false; error: string }> {
  return new Promise((resolve) => {
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      return resolve({ ok: false, error: "That doesn't look like a valid address." });
    }
    let settled = false;
    const done = (result: { ok: true } | { ok: false; error: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      resolve(result);
    };
    const unreachable = `Can't reach ${new URL(url).host}. Is the ${TERMS.runner} running, and is this device on the same Tailscale network?`;
    const timer = setTimeout(() => done({ ok: false, error: unreachable }), timeoutMs);
    socket.onopen = () =>
      socket.send(JSON.stringify({ kind: "hello", id: "probe", protocol: PROTOCOL_VERSION, token: token || undefined }));
    socket.onerror = () => done({ ok: false, error: unreachable });
    socket.onclose = () => done({ ok: false, error: unreachable });
    socket.onmessage = (message) => {
      try {
        const frame = JSON.parse(String(message.data)) as { kind: string; id?: string; ok?: boolean; error?: string };
        if (frame.kind !== "response" || frame.id !== "probe") return;
        if (frame.ok) done({ ok: true });
        else if (frame.error === "Invalid token") done({ ok: false, error: "Wrong token. Run `brenz pair` on the runner to see the current one." });
        else done({ ok: false, error: frame.error ?? "The runner refused the connection." });
      } catch {
        done({ ok: false, error: "That address answered, but it isn't a Brenz runner." });
      }
    };
  });
}
