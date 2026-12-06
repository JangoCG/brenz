// Row layout follows T3 Code's MessagesTimeline (MIT, Copyright (c) 2026 T3 Tools Inc.).
import type { TimelineItem } from "@brenz/client";
import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  FileEditIcon,
  FileTextIcon,
  GlobeIcon,
  ListTodoIcon,
  type LucideIcon,
  SearchIcon,
  SquareTerminalIcon,
  WrenchIcon,
  BotIcon,
  CircleStopIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
} from "lucide-react";
import { memo, useState } from "react";
import { cn } from "~/lib/utils";
import { ApprovalRow } from "./ApprovalPanel";
import { ChatMarkdown } from "./ChatMarkdown";
import { Elapsed, formatDuration } from "./RelativeTime";
import { Spinner } from "./ui/spinner";

export function Timeline({ items, activeTurnStartedAt }: { items: TimelineItem[]; activeTurnStartedAt: string | null }) {
  return (
    <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-3 px-(--workspace-gutter) pt-4 pb-6">
      {items.map((item) => (
        <TimelineRow key={item.id} item={item} />
      ))}
      {activeTurnStartedAt ? <WorkingRow since={activeTurnStartedAt} /> : null}
    </div>
  );
}

const TimelineRow = memo(function TimelineRow({ item }: { item: TimelineItem }) {
  switch (item.kind) {
    case "user":
      return <UserMessageRow text={item.text} />;
    case "assistant":
      return (
        <div className="min-w-0 px-1 py-0.5">
          <ChatMarkdown text={item.text} />
          {item.streaming ? <span className="ms-0.5 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-foreground/60 align-text-bottom" /> : null}
        </div>
      );
    case "tool":
      return <ToolRow item={item} />;
    case "turn-end":
      return <TurnEndRow item={item} />;
    case "approval":
      return <ApprovalRow item={item} />;
    case "commit":
      return (
        <div className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
          <span className="flex size-5 shrink-0 items-center justify-center">
            <GitCommitHorizontalIcon className="size-3.5" />
          </span>
          <span className="shrink-0">Committed</span>
          <span className="shrink-0 font-mono">{item.sha.slice(0, 7)}</span>
          <span className="min-w-0 truncate text-foreground/80">{item.message.split("\n")[0]}</span>
          <span className="shrink-0">· {item.files === 1 ? "1 file" : `${item.files} files`}</span>
        </div>
      );
    case "pull-request":
      return (
        <div className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
          <span className="flex size-5 shrink-0 items-center justify-center">
            <GitPullRequestIcon className="size-3.5" />
          </span>
          <span className="shrink-0">{item.created ? "Opened pull request" : "Pushed branch"}</span>
          <a href={item.url} target="_blank" rel="noreferrer" className="min-w-0 truncate text-foreground/80 underline-offset-2 hover:underline">
            {item.created ? item.url.replace(/^https?:\/\/(www\.)?github\.com\//, "") : "Finish the pull request on GitHub"}
          </a>
        </div>
      );
  }
});

function UserMessageRow({ text }: { text: string }) {
  return (
    <div className="group flex flex-col items-end gap-1">
      <div className="max-w-[80%] rounded-2xl bg-message px-3.5 py-2 text-message-foreground">
        <ChatMarkdown text={text} className="user-message-markdown" />
      </div>
    </div>
  );
}

const TOOL_ICONS: Record<string, LucideIcon> = {
  Bash: SquareTerminalIcon,
  Read: FileTextIcon,
  Write: FileEditIcon,
  Edit: FileEditIcon,
  MultiEdit: FileEditIcon,
  Grep: SearchIcon,
  Glob: SearchIcon,
  WebFetch: GlobeIcon,
  WebSearch: GlobeIcon,
  TodoWrite: ListTodoIcon,
  Task: BotIcon,
  Agent: BotIcon,
};

function ToolRow({ item }: { item: Extract<TimelineItem, { kind: "tool" }> }) {
  const [open, setOpen] = useState(false);
  const Icon = TOOL_ICONS[item.name] ?? WrenchIcon;
  const isCommand = item.name === "Bash";
  const hasBody = Boolean(item.output) || item.input != null;

  return (
    <div className="min-w-0 px-1">
      <button
        type="button"
        disabled={!hasBody}
        onClick={() => setOpen((v) => !v)}
        className="group/tool flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-lg py-0.5 text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
      >
        <span className="flex size-5 shrink-0 items-center justify-center">
          {item.status === "running" ? (
            <Spinner className="size-3.5" />
          ) : (
            <Icon className={cn("size-4 stroke-2", item.status === "error" && "text-tool-error-icon")} />
          )}
        </span>
        <span
          className={cn(
            "min-w-0 truncate",
            isCommand && "font-mono text-xs",
            item.status === "running" && "live-tool-shine",
          )}
        >
          {item.title}
        </span>
        {item.status === "error" ? <CircleAlertIcon className="size-3.5 shrink-0 text-tool-error-icon" /> : null}
        {hasBody ? (
          <ChevronRightIcon
            className={cn("size-3.5 shrink-0 opacity-0 transition-transform group-hover/tool:opacity-100", open && "rotate-90 opacity-100")}
          />
        ) : null}
      </button>
      {open ? (
        <div className="mt-1 ms-7 overflow-hidden rounded-lg border border-border bg-code">
          {!isCommand && item.input != null ? (
            <pre className="max-h-48 overflow-auto border-b border-border px-3 py-2 font-mono text-xs text-muted-foreground">
              {JSON.stringify(item.input, null, 2)}
            </pre>
          ) : null}
          <pre
            className={cn(
              "max-h-80 overflow-auto px-3 py-2 font-mono text-xs whitespace-pre-wrap",
              item.status === "error" ? "text-error-foreground" : "text-foreground/80",
            )}
          >
            {item.output ?? "…"}
          </pre>
        </div>
      ) : null}
    </div>
  );
}

function TurnEndRow({ item }: { item: Extract<TimelineItem, { kind: "turn-end" }> }) {
  const parts: string[] = [];
  if (item.durationMs != null) parts.push(`Worked for ${formatDuration(item.durationMs)}`);
  if (item.costUsd) parts.push(`$${item.costUsd.toFixed(2)}`);

  if (item.outcome === "failed") {
    return (
      <div className="rounded-xl border border-destructive/25 bg-error-surface px-3 py-2">
        <div className="flex items-center gap-2 text-sm font-medium text-destructive">
          <CircleAlertIcon className="size-4" />
          Turn failed
        </div>
        {item.error ? (
          <p className="ms-6 py-1 text-sm leading-relaxed wrap-break-word whitespace-pre-wrap text-foreground/80">{item.error}</p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3 py-1 text-xs text-muted-foreground">
      <div className="h-px flex-1 bg-border" />
      <span className="flex items-center gap-1.5 tabular-nums">
        {item.outcome === "interrupted" ? <CircleStopIcon className="size-3.5" /> : <CheckIcon className="size-3.5" />}
        {item.outcome === "interrupted" ? "Stopped" : parts.join(" · ") || "Done"}
        {item.outcome === "interrupted" && item.error ? ` · ${item.error}` : null}
      </span>
      <div className="h-px flex-1 bg-border" />
    </div>
  );
}

function WorkingRow({ since }: { since: string }) {
  return (
    <div className="flex items-center gap-2 px-1 text-sm text-muted-foreground">
      <span className="flex size-5 items-center justify-center">
        <span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
      </span>
      <span className="live-tool-shine">Working</span>
      <span className="text-xs">
        <Elapsed since={since} />
      </span>
    </div>
  );
}
