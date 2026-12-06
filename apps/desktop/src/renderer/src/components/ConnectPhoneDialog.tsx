import type { RemoteAccessStatus, RemoteNetwork } from "@brenz/server/node";
import { CheckIcon, CopyIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "~/lib/utils";
import { TERMS } from "~/lib/terms";
import { desktop } from "../env";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./ui/dialog";
import { Spinner } from "./ui/spinner";

/**
 * "Connect phone": lets the Brenz phone app reach the runner embedded in this app.
 * Off by default. On = a second listener on the Tailscale address (or the home
 * network, with a warning) with a persistent token, shown here as a QR code.
 */
export function ConnectPhoneDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const api = desktop?.remoteAccess;
  const [status, setStatus] = useState<RemoteAccessStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  // While open, re-check every few seconds: Tailscale may get started meanwhile.
  useEffect(() => {
    if (!open || !api) return;
    let alive = true;
    const load = () => api.refresh().then((s) => alive && setStatus(s));
    void load();
    const timer = setInterval(load, 5_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [open, api]);

  async function change(action: () => Promise<RemoteAccessStatus>) {
    setBusy(true);
    try {
      setStatus(await action());
    } finally {
      setBusy(false);
    }
  }

  if (!api) return null;

  const enabled = status?.enabled ?? false;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setConfirmReset(false);
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>Connect your phone</DialogTitle>
          <DialogDescription>
            Follow and steer threads on {TERMS.localRunner} from the Brenz phone app: replies, approvals and diffs. The phone reaches
            this Mac while it is awake.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border px-3 py-2.5">
            <span className="space-y-0.5">
              <span className="block text-sm font-medium">Allow phone and other devices</span>
              <span className="block text-xs text-muted-foreground">Off: only this app can talk to {TERMS.localRunner}.</span>
            </span>
            <Switch
              checked={enabled}
              disabled={!status || busy}
              onChange={(next) => void change(() => api.update({ enabled: next }))}
              label="Allow phone and other devices"
            />
          </label>

          {status && enabled ? (
            <>
              <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Network">
                <NetworkOption
                  network="tailscale"
                  current={status.network}
                  disabled={busy}
                  title="Tailscale"
                  badge="Recommended"
                  detail={status.tailscale.available ? (status.tailscale.name ?? status.tailscale.ip ?? "") : "Not running on this Mac"}
                  onSelect={(network) => void change(() => api.update({ network }))}
                />
                <NetworkOption
                  network="lan"
                  current={status.network}
                  disabled={busy}
                  title="Home network"
                  detail={status.lan.ip ? `${status.lan.ip} · same Wi-Fi only` : "No network"}
                  onSelect={(network) => void change(() => api.update({ network }))}
                />
              </div>

              {status.state === "on" && status.pairingLink && status.qrSvg ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-4">
                    <div
                      aria-label="Pairing QR code"
                      role="img"
                      className="size-36 shrink-0 overflow-hidden rounded-lg bg-white p-1 [&_svg]:size-full"
                      // Our own SVG from the qrcode package, generated in the main process.
                      dangerouslySetInnerHTML={{ __html: status.qrSvg }}
                    />
                    <div className="min-w-0 space-y-2 text-sm">
                      <p className="font-medium">Scan with the Brenz app</p>
                      <ol className="list-decimal space-y-1 pl-4 text-xs text-muted-foreground">
                        <li>Open Brenz on your phone</li>
                        <li>Tap Scan pairing code</li>
                        <li>{status.network === "tailscale" ? "Keep Tailscale on, on the phone too" : "Stay on the same Wi-Fi"}</li>
                      </ol>
                      <p className="truncate font-mono text-2xs text-muted-foreground" title={status.url ?? ""}>
                        {status.url}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(status.pairingLink!);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 1500);
                      }}
                    >
                      {copied ? <CheckIcon /> : <CopyIcon />}
                      {copied ? "Copied" : "Copy pairing link"}
                    </Button>
                    <div className="flex-1" />
                    {confirmReset ? (
                      <>
                        <span className="text-xs text-muted-foreground">Unpairs every device.</span>
                        <Button
                          size="xs"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => void change(() => api.resetPairing()).then(() => setConfirmReset(false))}
                        >
                          Reset
                        </Button>
                      </>
                    ) : (
                      <Button size="xs" variant="ghost-muted" onClick={() => setConfirmReset(true)}>
                        <RotateCcwIcon />
                        Reset pairing
                      </Button>
                    )}
                  </div>
                </div>
              ) : null}

              {status.message ? (
                <p
                  className={cn(
                    "flex gap-2 rounded-lg px-3 py-2 text-xs",
                    status.state === "on" ? "bg-warning/10 text-warning-foreground" : "bg-destructive/10 text-destructive",
                  )}
                >
                  <TriangleAlertIcon className="mt-px size-3.5 shrink-0" />
                  <span>{status.message}</span>
                </p>
              ) : null}
            </>
          ) : null}
          {!status ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Spinner className="size-3.5" /> Checking network…
            </div>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function NetworkOption({
  network,
  current,
  title,
  badge,
  detail,
  disabled,
  onSelect,
}: {
  network: RemoteNetwork;
  current: RemoteNetwork;
  title: string;
  badge?: string;
  detail: string;
  disabled: boolean;
  onSelect: (network: RemoteNetwork) => void;
}) {
  const selected = network === current;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      disabled={disabled}
      onClick={() => !selected && onSelect(network)}
      className={cn(
        "cursor-pointer rounded-lg border px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default",
        selected ? "border-primary bg-primary/5" : "border-border hover:bg-accent",
      )}
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {title}
        {badge ? <span className="rounded-full bg-success/15 px-1.5 text-2xs font-normal text-success">{badge}</span> : null}
      </span>
      <span className="block truncate text-xs text-muted-foreground" title={detail}>
        {detail}
      </span>
    </button>
  );
}

function Switch({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60",
        checked ? "bg-primary" : "bg-input",
      )}
    >
      <span
        className={cn(
          "inline-block size-4 rounded-full bg-background shadow-sm transition-transform",
          checked ? "translate-x-4.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}
