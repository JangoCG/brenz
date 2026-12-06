// Approval UI modeled on T3 Code's ComposerPendingApprovalActions / TimelinePendingApprovalRow
// (MIT, Copyright (c) 2026 T3 Tools Inc.).
import type { BrenzClient, TimelineItem } from "@brenz/client";
import type { ApprovalDecision } from "@brenz/protocol";
import { EllipsisIcon, FileEditIcon, ShieldIcon, SquareTerminalIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { PatchText } from "./PatchText";
import { Button } from "./ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./ui/menu";

export type ApprovalItem = Extract<TimelineItem, { kind: "approval" }>;

const KIND_LABEL: Record<ApprovalItem["approvalKind"], string> = {
  command: "wants to run a command",
  fileChange: "wants to change a file",
  other: "wants to use a tool",
};

export const APPROVAL_ICON = { command: SquareTerminalIcon, fileChange: FileEditIcon, other: WrenchIcon };

export function ApprovalDetail({ item, className }: { item: ApprovalItem; className?: string }) {
  if (!item.detail) return null;
  return (
    <div className={cn("overflow-hidden rounded-lg border border-border bg-code", className)}>
      {item.approvalKind === "fileChange" ? (
        <PatchText patch={item.detail} className="max-h-56" />
      ) : (
        <pre className="max-h-40 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap text-foreground/90">{item.detail}</pre>
      )}
    </div>
  );
}

/** Docked above the composer while the agent waits for an answer. */
export function ApprovalPanel({
  client,
  threadId,
  approvals,
  agentLabel,
}: {
  client: BrenzClient;
  threadId: string;
  approvals: ApprovalItem[];
  agentLabel: string;
}) {
  const [responding, setResponding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const item = approvals[0];
  if (!item) return null;
  const Icon = APPROVAL_ICON[item.approvalKind];

  async function respond(decision: ApprovalDecision) {
    if (!item) return;
    setResponding(item.id);
    setError(null);
    const result = await client.dispatch({ type: "thread.respondApproval", threadId, requestId: item.id, decision });
    setResponding(null);
    if (!result.ok) setError(result.error);
  }
  const busy = responding === item.id;

  return (
    <div data-approval-panel className="border-b border-border px-4 pt-3 pb-3">
      <div className="flex items-center gap-2 text-sm">
        <ShieldIcon className="size-4 shrink-0 text-warning" />
        <span className="font-medium text-foreground">
          {agentLabel} {KIND_LABEL[item.approvalKind]}
        </span>
        {approvals.length > 1 ? <span className="text-xs text-muted-foreground">1 of {approvals.length}</span> : null}
      </div>
      <div className="mt-1.5 ms-6 flex min-w-0 items-center gap-2 text-sm text-foreground/90">
        <Icon className="size-3.5 shrink-0 text-muted-foreground" />
        <span className={cn("min-w-0 truncate", item.approvalKind === "command" && "font-mono text-xs")}>{item.title}</span>
      </div>
      {item.reason ? <p className="mt-1 ms-6 text-xs text-muted-foreground">{item.reason}</p> : null}
      <ApprovalDetail item={item} className="mt-2 ms-6" />
      {error ? <p className="mt-2 ms-6 text-xs text-destructive">{error}</p> : null}
      <div className="mt-3 flex items-center justify-end gap-2">
        <Menu>
          <MenuTrigger disabled={busy} render={<Button size="icon-sm" variant="outline" aria-label="More approval options" />}>
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup side="top" align="end" width="content">
            <MenuItem onClick={() => void respond("acceptForSession")}>Always allow this session</MenuItem>
            <MenuItem variant="destructive" onClick={() => void respond("cancel")}>
              Decline and stop
            </MenuItem>
          </MenuPopup>
        </Menu>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void respond("decline")}>
          Decline
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void respond("accept")} data-approve>
          Approve
        </Button>
      </div>
    </div>
  );
}

const STATUS_TEXT: Record<ApprovalItem["status"], string> = {
  pending: "Waiting for approval",
  accept: "Approved",
  acceptForSession: "Approved for this session",
  decline: "Declined",
  cancel: "Declined, turn stopped",
  expired: "Expired",
};

/** The approval as a row in the timeline (the record of who allowed what). */
export function ApprovalRow({ item }: { item: ApprovalItem }) {
  const [open, setOpen] = useState(false);
  const Icon = APPROVAL_ICON[item.approvalKind];
  const approved = item.status === "accept" || item.status === "acceptForSession";
  return (
    <div className="min-w-0 px-1" data-approval-row={item.status}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!item.detail}
        className="flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg py-0.5 text-left text-sm text-muted-foreground outline-none hover:text-foreground disabled:cursor-default"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          <ShieldIcon className={cn("size-4", item.status === "pending" ? "text-warning" : approved ? "text-success" : "")} />
        </span>
        <Icon className="size-3.5 shrink-0" />
        <span className={cn("min-w-0 truncate", item.approvalKind === "command" && "font-mono text-xs")}>{item.title}</span>
        <span
          className={cn(
            "shrink-0 text-xs",
            item.status === "pending" ? "text-warning" : approved ? "text-success" : "text-muted-foreground",
          )}
        >
          {STATUS_TEXT[item.status]}
        </span>
      </button>
      {open ? <ApprovalDetail item={item} className="mt-1 ms-7" /> : null}
    </div>
  );
}
