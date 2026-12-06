// Review panel per thread. Layout follows T3 Code's diff panel (MIT, Copyright (c) 2026 T3 Tools Inc.).
import type { BrenzClient } from "@brenz/client";
import type { DiffFile, Thread, ThreadDiff } from "@brenz/protocol";
import {
  ChevronRightIcon,
  FileMinusIcon,
  FilePenIcon,
  FilePlusIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "~/lib/utils";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

export function DiffPanel({ client, thread, onClose }: { client: BrenzClient; thread: Thread; onClose: () => void }) {
  const [diff, setDiff] = useState<ThreadDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; url?: string } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<"commit" | "pr" | null>(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await client.threadDiff(thread.id);
      if (id === request.current) {
        setDiff(next);
        setError(null);
      }
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [client, thread.id]);

  // Reload when the panel opens, the thread changes, and whenever the agent finishes a turn.
  useEffect(() => {
    setDiff(null);
    setNotice(null);
    setMessage("");
  }, [thread.id]);
  useEffect(() => {
    if (thread.status !== "running") void load();
  }, [load, thread.status, thread.lastSeq]);

  const running = thread.status === "running";
  const commitMessage = message.trim() || thread.title;

  async function commit() {
    setBusy("commit");
    setNotice(null);
    const result = await client.dispatch({ type: "thread.commit", threadId: thread.id, message: commitMessage });
    setBusy(null);
    if (result.ok) {
      setMessage("");
      setNotice({ text: `Committed ${result.id?.slice(0, 7) ?? ""}` });
    } else setError(result.error);
    void load();
  }

  async function openPullRequest() {
    setBusy("pr");
    setNotice(null);
    const result = await client.dispatch({ type: "thread.openPullRequest", threadId: thread.id });
    setBusy(null);
    if (result.ok && result.url) {
      setNotice({ text: "Pull request ready", url: result.url });
      window.open(result.url, "_blank", "noopener");
    } else if (!result.ok) setError(result.error);
    void load();
  }

  const totals = useMemo(
    () => (diff?.files ?? []).reduce((acc, f) => ({ add: acc.add + f.additions, del: acc.del + f.deletions }), { add: 0, del: 0 }),
    [diff],
  );

  return (
    <aside
      aria-label="Changes"
      className="flex h-full min-h-0 w-[min(46rem,48%)] min-w-80 shrink-0 flex-col border-l border-border bg-background"
    >
      <header className="flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 className="text-sm font-medium">Changes</h2>
        {diff?.available && diff.files.length > 0 ? (
          <span className="text-xs text-muted-foreground tabular-nums">
            {diff.files.length === 1 ? "1 file" : `${diff.files.length} files`} <DiffStat additions={totals.add} deletions={totals.del} />
          </span>
        ) : null}
        <div className="flex-1" />
        {diff?.base ? (
          <span className="hidden truncate font-mono text-2xs text-muted-foreground md:inline" title="Compared against">
            vs {diff.base.slice(0, 7)}
          </span>
        ) : null}
        <Button variant="ghost-muted" size="icon-xs" aria-label="Refresh" onClick={() => void load()} disabled={loading}>
          {loading ? <Spinner className="size-3.5" /> : <RefreshCwIcon />}
        </Button>
        <Button variant="ghost-muted" size="icon-xs" aria-label="Close changes" onClick={onClose}>
          <XIcon />
        </Button>
      </header>

      {diff?.available ? (
        <div className="shrink-0 space-y-2 border-b border-border p-3">
          <div className="flex gap-2">
            <input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={thread.title}
              aria-label="Commit message"
              className="h-8 min-w-0 flex-1 rounded-(--control-radius) border border-input bg-background px-2.5 text-sm outline-none placeholder:text-placeholder focus-visible:ring-2 focus-visible:ring-ring"
              onKeyDown={(e) => {
                if (e.key === "Enter" && diff.dirty && !running && !busy) void commit();
              }}
            />
            <Button size="sm" variant="outline" disabled={!diff.dirty || running || busy !== null} onClick={() => void commit()}>
              {busy === "commit" ? <Spinner className="size-3.5" /> : <GitCommitHorizontalIcon />}
              Commit
            </Button>
            <Button
              size="sm"
              disabled={!diff.branch || diff.dirty || diff.commits === 0 || running || busy !== null}
              title={
                !diff.branch
                  ? "Only threads with their own worktree can open a PR"
                  : diff.dirty
                    ? "Commit the changes first"
                    : diff.commits === 0
                      ? "No commits on this branch yet"
                      : `Push ${diff.branch} and open a pull request`
              }
              onClick={() => void openPullRequest()}
            >
              {busy === "pr" ? <Spinner className="size-3.5" /> : <GitPullRequestIcon />}
              Open PR
            </Button>
          </div>
          {running ? <p className="text-xs text-muted-foreground">The agent is working. Commit and PR unlock when it's done.</p> : null}
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          {notice ? (
            <p className="text-xs text-muted-foreground">
              {notice.text}
              {notice.url ? (
                <>
                  {": "}
                  <a href={notice.url} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">
                    open
                  </a>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {!diff ? (
          error ? (
            <p className="p-4 text-sm text-destructive">{error}</p>
          ) : (
            <div className="flex justify-center p-6">
              <Spinner className="size-4" />
            </div>
          )
        ) : !diff.available ? (
          <Empty text="This thread has no git workspace, so there is nothing to compare. Threads in a git repository get their own worktree." />
        ) : diff.files.length === 0 ? (
          <Empty
            text={diff.commits > 0 ? "Everything is committed. Open a PR to push the branch." : "No changes yet. Edits by the agent show up here."}
          />
        ) : (
          <DiffBody diff={diff} />
        )}
      </div>
    </aside>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="mx-auto max-w-sm px-6 py-10 text-center text-sm text-muted-foreground">{text}</p>;
}

export function DiffStat({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
      <span className="text-diff-addition-foreground">+{additions}</span>
      <span className="text-diff-deletion-foreground">-{deletions}</span>
    </span>
  );
}

const DiffBody = memo(function DiffBody({ diff }: { diff: ThreadDiff }) {
  const sections = useMemo(() => splitPatch(diff.patch), [diff.patch]);
  return (
    <div className="flex flex-col gap-2 p-3">
      {diff.files.map((file) => (
        <FileDiff key={file.path} file={file} lines={sections.get(file.path) ?? null} />
      ))}
      {diff.truncated ? <p className="px-1 text-xs text-muted-foreground">The diff is too large to show in full.</p> : null}
    </div>
  );
});

const FILE_ICON = { added: FilePlusIcon, deleted: FileMinusIcon, modified: FilePenIcon, renamed: FilePenIcon } as const;

function FileDiff({ file, lines }: { file: DiffFile; lines: string[] | null }) {
  const [open, setOpen] = useState(true);
  const Icon = FILE_ICON[file.status];
  return (
    <section className="overflow-hidden rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full cursor-pointer items-center gap-2 bg-muted/40 px-2.5 py-1.5 text-left text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ChevronRightIcon className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <Icon
          className={cn(
            "size-3.5 shrink-0",
            file.status === "added" ? "text-diff-addition-foreground" : file.status === "deleted" ? "text-diff-deletion-foreground" : "text-muted-foreground",
          )}
        />
        <span className="min-w-0 flex-1 truncate font-mono" title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}>
          {file.oldPath ? `${file.oldPath} → ` : ""}
          {file.path}
        </span>
        {file.binary ? <span className="text-muted-foreground">binary</span> : <DiffStat additions={file.additions} deletions={file.deletions} />}
      </button>
      {open && lines && !file.binary ? (
        <pre className="overflow-x-auto bg-code py-1 font-mono text-xs leading-5">
          {lines.map((line, i) => (
            <DiffLine key={i} line={line} />
          ))}
        </pre>
      ) : null}
    </section>
  );
}

function DiffLine({ line }: { line: string }) {
  if (line.startsWith("@@")) {
    return <div className="bg-muted/60 px-3 text-muted-foreground">{line}</div>;
  }
  const kind = line[0];
  return (
    <div
      className={cn(
        "px-3 whitespace-pre",
        kind === "+" && "bg-diff-addition/10 text-diff-addition-foreground",
        kind === "-" && "bg-diff-deletion/10 text-diff-deletion-foreground",
        kind !== "+" && kind !== "-" && "text-foreground/80",
      )}
    >
      {line || " "}
    </div>
  );
}

/** Split a multi-file unified diff into hunk lines per (new) path. */
export function splitPatch(patch: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let current: string[] | null = null;
  let inHunk = false; // after the first @@, "--- x" is a removed line, not a header
  for (const line of patch.replace(/\n+$/, "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      current = [];
      inHunk = false;
      continue;
    }
    if (!current) continue;
    if (line.startsWith("@@")) inHunk = true;
    if (!inHunk && line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/^b\//, "");
      if (path !== "/dev/null") out.set(path, current);
      continue;
    }
    if (!inHunk && line.startsWith("--- ")) {
      const path = line.slice(4).replace(/^a\//, "");
      if (path !== "/dev/null") out.set(path, current); // deleted files keep their old path
      continue;
    }
    if (inHunk) current.push(line);
  }
  return out;
}
