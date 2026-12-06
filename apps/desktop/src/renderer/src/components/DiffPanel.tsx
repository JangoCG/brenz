// Layout follows T3 Code's DiffPanel (MIT, Copyright (c) 2026 T3 Tools Inc.): a side panel with the
// thread's changes per file, plus git actions.
import { type BrenzClient, type DiffFile, parsePatch } from "@brenz/client";
import type { Thread, ThreadDiff } from "@brenz/protocol";
import {
  ChevronRightIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitPullRequestArrowIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "~/lib/utils";
import { PatchText } from "./PatchText";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Spinner } from "./ui/spinner";

export function DiffPanel({ client, thread, onClose }: { client: BrenzClient; thread: Thread; onClose: () => void }) {
  const [diff, setDiff] = useState<ThreadDiff | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<"commit" | "pr" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [committing, setCommitting] = useState(false);
  const [message, setMessage] = useState("");
  const running = thread.status === "running";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setDiff(await client.threadDiff(thread.id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [client, thread.id]);

  // Reload when the thread changes or a turn ends (not on every streamed token).
  // biome-ignore lint/correctness/useExhaustiveDependencies: refresh triggers
  useEffect(() => {
    if (!running) void load();
  }, [load, running, thread.updatedAt]);
  useEffect(() => {
    setNotice(null);
    setCommitting(false);
    setMessage("");
  }, [thread.id]);

  const files = useMemo(() => (diff ? parsePatch(diff.patch) : []), [diff]);
  const additions = files.reduce((n, f) => n + f.additions, 0);
  const deletions = files.reduce((n, f) => n + f.deletions, 0);

  async function commit(e: FormEvent) {
    e.preventDefault();
    setBusy("commit");
    setNotice(null);
    const result = await client.dispatch({ type: "thread.commit", threadId: thread.id, message: message.trim() || undefined });
    setBusy(null);
    if (!result.ok) return setError(result.error);
    setCommitting(false);
    setMessage("");
    setNotice(`Committed ${result.id?.slice(0, 7) ?? ""}`);
    void load();
  }

  async function openPullRequest() {
    if (thread.pullRequestUrl) return void window.open(thread.pullRequestUrl, "_blank");
    setBusy("pr");
    setNotice(null);
    const result = await client.dispatch({ type: "thread.openPullRequest", threadId: thread.id });
    setBusy(null);
    if (!result.ok) return setError(result.error);
    if (result.url) {
      window.open(result.url, "_blank");
      setNotice(/\/pull\/\d+/.test(result.url) ? "Pull request opened" : "Branch pushed. Finish the pull request in your browser.");
    }
    void load();
  }

  return (
    <aside
      data-diff-panel
      className="flex h-full w-[min(46rem,50%)] min-w-[22rem] shrink-0 flex-col border-l border-border bg-background"
    >
      <header className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 border-b border-border px-3">
        <span className="text-sm font-medium text-foreground">Changes</span>
        {files.length > 0 ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            {files.length} file{files.length === 1 ? "" : "s"} <span className="text-success">+{additions}</span>{" "}
            <span className="text-destructive">−{deletions}</span>
          </span>
        ) : null}
        <div className="flex-1" />
        <Button variant="ghost-muted" size="icon-xs" aria-label="Refresh" onClick={() => void load()} disabled={loading}>
          <RefreshCwIcon className={cn(loading && "animate-spin")} />
        </Button>
        <Button variant="ghost-muted" size="icon-xs" aria-label="Close changes" onClick={onClose}>
          <XIcon />
        </Button>
      </header>

      <div className="flex shrink-0 flex-col gap-2 border-b border-border px-3 py-2.5">
        {diff ? (
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <GitBranchIcon className="size-3.5 shrink-0" />
            <span className="truncate font-mono">{diff.branch ?? "working tree"}</span>
            {diff.baseRef ? (
              <>
                <span>→</span>
                <span className="truncate font-mono">{diff.baseRef}</span>
              </>
            ) : null}
            <span className="ms-auto shrink-0">
              {diff.commitsAhead > 0 ? `${diff.commitsAhead} commit${diff.commitsAhead === 1 ? "" : "s"}` : null}
              {diff.commitsAhead > 0 && diff.uncommittedFiles > 0 ? " · " : null}
              {diff.uncommittedFiles > 0 ? `${diff.uncommittedFiles} uncommitted` : null}
            </span>
          </div>
        ) : null}
        {committing ? (
          <form onSubmit={commit} className="flex gap-2">
            <Input
              autoFocus
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={thread.title}
              aria-label="Commit message"
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={busy !== null}>
              {busy === "commit" ? <Spinner className="size-3.5" /> : null}
              Commit
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setCommitting(false)}>
              Cancel
            </Button>
          </form>
        ) : (
          <div className="flex gap-2">
            <Button
              size="sm"
              variant="outline"
              data-commit
              disabled={running || busy !== null || !diff || diff.uncommittedFiles === 0}
              onClick={() => setCommitting(true)}
            >
              <GitCommitHorizontalIcon />
              Commit
            </Button>
            {thread.pullRequestUrl ? (
              <Button size="sm" variant="outline" onClick={() => void openPullRequest()}>
                <ExternalLinkIcon />
                View pull request
              </Button>
            ) : (
              <Button
                size="sm"
                data-open-pr
                disabled={running || busy !== null || !diff?.canOpenPullRequest || files.length === 0}
                onClick={() => void openPullRequest()}
                title={diff && !diff.canOpenPullRequest ? "Needs a thread branch and an origin remote" : undefined}
              >
                {busy === "pr" ? <Spinner className="size-3.5" /> : <GitPullRequestArrowIcon />}
                Open pull request
              </Button>
            )}
          </div>
        )}
        {notice ? <p className="text-xs text-success">{notice}</p> : null}
        {error ? <p className="text-xs text-destructive">{error}</p> : null}
        {running ? <p className="text-xs text-muted-foreground">The agent is working. Changes refresh when it's done.</p> : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!diff && loading ? (
          <div className="flex justify-center p-6">
            <Spinner className="size-4" />
          </div>
        ) : files.length === 0 && diff ? (
          <p className="p-6 text-center text-sm text-muted-foreground">No changes yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {files.map((f) => (
              <FileDiff key={`${f.oldPath ?? ""}:${f.path}`} file={f} defaultOpen={files.length <= 8} />
            ))}
          </ul>
        )}
        {diff?.truncated ? <p className="p-3 text-xs text-muted-foreground">Diff too large, showing the first part only.</p> : null}
      </div>
    </aside>
  );
}

const STATUS: Record<DiffFile["status"], { letter: string; className: string }> = {
  added: { letter: "A", className: "text-success" },
  deleted: { letter: "D", className: "text-destructive" },
  modified: { letter: "M", className: "text-warning" },
  renamed: { letter: "R", className: "text-info" },
  binary: { letter: "B", className: "text-muted-foreground" },
};

function FileDiff({ file, defaultOpen }: { file: DiffFile; defaultOpen: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const hunks = useMemo(() => {
    const i = file.patch.indexOf("\n@@");
    return i === -1 ? "" : file.patch.slice(i + 1);
  }, [file.patch]);
  const dir = file.path.includes("/") ? file.path.slice(0, file.path.lastIndexOf("/") + 1) : "";
  const name = file.path.slice(dir.length);
  return (
    <li data-diff-file={file.path}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="sticky top-0 z-10 flex w-full min-w-0 cursor-pointer items-center gap-2 bg-background px-3 py-1.5 text-left text-xs hover:bg-accent"
      >
        <ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <span className={cn("w-3 shrink-0 font-mono font-semibold", STATUS[file.status].className)}>{STATUS[file.status].letter}</span>
        <span className="min-w-0 truncate font-mono">
          <span className="text-muted-foreground">{dir}</span>
          <span className="text-foreground">{name}</span>
          {file.oldPath ? <span className="text-muted-foreground"> ← {file.oldPath}</span> : null}
        </span>
        <span className="ms-auto shrink-0 tabular-nums">
          <span className="text-success">+{file.additions}</span> <span className="text-destructive">−{file.deletions}</span>
        </span>
      </button>
      {open ? (
        hunks ? (
          <PatchText patch={hunks} className="border-t border-border bg-code" />
        ) : (
          <p className="border-t border-border bg-code px-3 py-2 text-xs text-muted-foreground">
            {file.status === "binary" ? "Binary file" : "No content changes"}
          </p>
        )
      ) : null}
    </li>
  );
}
