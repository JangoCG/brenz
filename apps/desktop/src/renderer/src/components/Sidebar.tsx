// Layout and styling follow T3 Code's sidebar (MIT, Copyright (c) 2026 T3 Tools Inc.).
import type { BrenzClient } from "@brenz/client";
import type { Project, Thread } from "@brenz/protocol";
import {
  ChevronRightIcon,
  CircleAlertIcon,
  FolderIcon,
  FolderPlusIcon,
  LaptopIcon,
  MoreHorizontalIcon,
  ServerIcon,
  ShieldIcon,
  SmartphoneIcon,
  SquarePenIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { cn } from "~/lib/utils";
import type { Runner } from "../connection";
import { type Selection, useClientState, useRunners, useRegistry } from "../state";
import { BrenzWordmark } from "./BrenzLogo";
import { formatRelative, useNow } from "./RelativeTime";
import { Button } from "./ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "./ui/menu";
import { ScrollArea } from "./ui/scroll-area";
import { Spinner } from "./ui/spinner";
import { TERMS } from "~/lib/terms";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";
import { UpdateButton } from "./UpdateButton";

interface SidebarProps {
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
  onNewThread: (runnerId: string, projectId: string) => void;
  onAddProject: () => void;
  onAddRunner: () => void;
  /** Desktop only: open "Connect your phone". */
  onConnectPhone?: () => void;
}

export function Sidebar({ selection, onSelect, onNewThread, onAddProject, onAddRunner, onConnectPhone }: SidebarProps) {
  const runners = useRunners();
  const now = useNow();
  const selectedRunner = runners.find((o) => o.id === selection?.runnerId) ?? runners[0];

  return (
    <aside
      data-app-sidebar
      className="flex h-full w-(--sidebar-width) shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground [--sidebar-width:16rem]"
    >
      {/* Title bar row: room for macOS traffic lights, draggable. */}
      <div className="drag-region flex h-(--workspace-topbar-height) shrink-0 items-center gap-2 pr-2 pl-[var(--sidebar-titlebar-inset,0.75rem)] [.electron-mac_&]:[--sidebar-titlebar-inset:5.25rem]">
        <BrenzWordmark />
        <div className="flex-1" />
        {selectedRunner ? <NewThreadButton runner={selectedRunner} selection={selection} onNewThread={onNewThread} /> : null}
      </div>

      <ScrollArea className="min-h-0 flex-1" scrollbarGutter>
        <div className="flex flex-col gap-4 px-(--sidebar-content-inset) pb-2">
          {runners.map((runner) => (
            <RunnerSection
              key={runner.id}
              runner={runner}
              showHeader={runners.length > 1 || runner.kind !== "local"}
              selection={selection}
              onSelect={onSelect}
              onNewThread={onNewThread}
              now={now}
            />
          ))}
        </div>
      </ScrollArea>

      <div className="shrink-0 border-t border-sidebar-border p-(--sidebar-content-inset)">
        <SidebarFooterButton icon={FolderPlusIcon} label="Add project" onClick={onAddProject} />
        <SidebarFooterButton icon={ServerIcon} label={`Connect ${TERMS.runner}`} onClick={onAddRunner} />
        {onConnectPhone ? <SidebarFooterButton icon={SmartphoneIcon} label="Connect phone" onClick={onConnectPhone} /> : null}
        <UpdateButton />
      </div>
    </aside>
  );
}

function SidebarFooterButton({ icon: Icon, label, onClick }: { icon: typeof ServerIcon; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left text-sm text-sidebar-muted-foreground outline-none hover:bg-sidebar-row-hover hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <Icon className="size-4 shrink-0" />
      {label}
    </button>
  );
}

function NewThreadButton({
  runner,
  selection,
  onNewThread,
}: {
  runner: Runner;
  selection: Selection | null;
  onNewThread: (runnerId: string, projectId: string) => void;
}) {
  const threads = useClientState(runner.client, (s) => s.threads);
  const projects = useClientState(runner.client, (s) => s.projects);
  const projectId = threads.find((t) => t.id === selection?.threadId)?.projectId ?? projects[0]?.id;
  if (!projectId) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="icon-xs" aria-label="New thread" onClick={() => onNewThread(runner.id, projectId)} />}
      >
        <SquarePenIcon />
      </TooltipTrigger>
      <TooltipPopup>New thread</TooltipPopup>
    </Tooltip>
  );
}

function RunnerSection({
  runner,
  showHeader,
  selection,
  onSelect,
  onNewThread,
  now,
}: {
  runner: Runner;
  showHeader: boolean;
  selection: Selection | null;
  onSelect: (selection: Selection | null) => void;
  onNewThread: (runnerId: string, projectId: string) => void;
  now: number;
}) {
  const registry = useRegistry();
  const projects = useClientState(runner.client, (s) => s.projects);
  const threads = useClientState(runner.client, (s) => s.threads);
  const status = useClientState(runner.client, (s) => s.status);
  const ready = useClientState(runner.client, (s) => s.ready);
  const error = useClientState(runner.client, (s) => s.error);
  const selectedThreadId = selection?.runnerId === runner.id ? selection.threadId : null;

  const threadsByProject = useMemo(() => {
    const map = new Map<string, Thread[]>();
    for (const t of threads) {
      const list = map.get(t.projectId) ?? [];
      list.push(t);
      map.set(t.projectId, list);
    }
    for (const list of map.values()) list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return map;
  }, [threads]);

  const RunnerIcon = runner.kind === "remote" ? ServerIcon : LaptopIcon;

  return (
    <section className="group/runner">
      {showHeader ? (
        <div className="flex h-7 items-center gap-2 px-(--sidebar-row-content-inset) text-xs font-medium text-sidebar-muted-foreground">
          <RunnerIcon className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{runner.name}</span>
          <span
            title={status === "open" && ready ? "Connected" : (error ?? "Connecting…")}
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              status === "open" && ready ? "bg-success" : error ? "bg-destructive" : "bg-warning motion-safe:animate-pulse",
            )}
          />
          <div className="flex-1" />
          {runner.kind === "remote" ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost-muted"
                    size="icon-xs"
                    aria-label="Runner actions"
                    className="opacity-0 group-hover/runner:opacity-100 focus-visible:opacity-100"
                  />
                }
              >
                <MoreHorizontalIcon />
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuItem disabled>{runner.url}</MenuItem>
                <MenuSeparator />
                <MenuItem
                  variant="destructive"
                  onClick={() => {
                    if (selection?.runnerId === runner.id) onSelect(null);
                    registry.removeRemote(runner.id);
                  }}
                >
                  <Trash2Icon />
                  Disconnect
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
      ) : null}
      <ul className="flex flex-col">
        {ready && projects.length === 0 ? (
          <li className="px-(--sidebar-row-content-inset) py-1.5 text-xs text-sidebar-muted-foreground">No projects yet</li>
        ) : null}
        {projects.map((project) => (
          <ProjectFolder
            key={project.id}
            client={runner.client}
            project={project}
            threads={threadsByProject.get(project.id) ?? []}
            selectedThreadId={selectedThreadId}
            onSelectThread={(threadId) => onSelect(threadId ? { runnerId: runner.id, threadId } : null)}
            onNewThread={(projectId) => onNewThread(runner.id, projectId)}
            now={now}
          />
        ))}
      </ul>
    </section>
  );
}

function ProjectFolder({
  client,
  project,
  threads,
  selectedThreadId,
  onSelectThread,
  onNewThread,
  now,
}: {
  client: BrenzClient;
  project: Project;
  threads: Thread[];
  selectedThreadId: string | null;
  onSelectThread: (id: string | null) => void;
  onNewThread: (projectId: string) => void;
  now: number;
}) {
  const [open, setOpen] = useState(true);
  const running = threads.filter((t) => t.status === "running").length;

  return (
    <li className="group/project-folder relative mt-2 list-none first:mt-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <FolderIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">{project.name}</span>
        {running > 0 ? <span className="size-1.5 shrink-0 rounded-full bg-primary motion-safe:animate-pulse" /> : null}
        <ChevronRightIcon
          className={cn(
            "size-3.5 shrink-0 text-sidebar-muted-foreground transition-transform group-hover/project-folder:invisible",
            open && "rotate-90",
          )}
        />
      </button>
      <span className="absolute top-0 right-1 flex h-8 items-center gap-0.5 opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100">
        <Button variant="ghost-muted" size="icon-xs" aria-label={`New thread in ${project.name}`} onClick={() => onNewThread(project.id)}>
          <SquarePenIcon />
        </Button>
        <Menu>
          <MenuTrigger render={<Button variant="ghost-muted" size="icon-xs" aria-label="Project actions" />}>
            <MoreHorizontalIcon />
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuItem disabled>{project.path ?? "Demo project (no folder)"}</MenuItem>
            <MenuSeparator />
            <MenuItem
              variant="destructive"
              onClick={() => {
                if (threads.some((t) => t.id === selectedThreadId)) onSelectThread(null);
                void client.dispatch({ type: "project.delete", projectId: project.id });
              }}
            >
              <Trash2Icon />
              Remove project
            </MenuItem>
          </MenuPopup>
        </Menu>
      </span>

      {open ? (
        <ul className="mt-0.5 flex flex-col gap-px">
          {threads.length === 0 ? (
            <li className="px-(--sidebar-row-content-inset) py-1.5 ps-[calc(var(--sidebar-row-content-inset)+1.625rem)] text-xs text-sidebar-muted-foreground">
              No threads yet
            </li>
          ) : null}
          {threads.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              selected={thread.id === selectedThreadId}
              onSelect={() => onSelectThread(thread.id)}
              onDelete={() => {
                if (thread.id === selectedThreadId) onSelectThread(null);
                void client.dispatch({ type: "thread.delete", threadId: thread.id });
              }}
              now={now}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function ThreadRow({
  thread,
  selected,
  onSelect,
  onDelete,
  now,
}: {
  thread: Thread;
  selected: boolean;
  onSelect: () => void;
  onDelete: () => void;
  now: number;
}) {
  return (
    <li className="group/thread relative list-none">
      <button
        type="button"
        onClick={onSelect}
        data-selected={selected || undefined}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) px-(--sidebar-row-content-inset) ps-[calc(var(--sidebar-row-content-inset)+1.625rem)] text-left text-sm outline-none",
          "text-sidebar-foreground/80 hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          "data-selected:bg-sidebar-row-selected data-selected:text-sidebar-foreground data-selected:shadow-xs/5 dark:data-selected:shadow-none",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{thread.title}</span>
        <span className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-sidebar-muted-foreground group-hover/thread:invisible">
          {thread.pendingApprovals ? (
            <span className="flex items-center gap-1 text-warning" title="Waiting for your approval">
              <ShieldIcon className="size-3.5" />
              Approve
            </span>
          ) : thread.status === "running" ? (
            <Spinner className="size-3.5 text-primary" />
          ) : thread.status === "error" ? (
            <CircleAlertIcon className="size-3.5 text-destructive" />
          ) : (
            formatRelative(thread.updatedAt, now)
          )}
        </span>
      </button>
      <span className="absolute inset-y-0 right-1 flex items-center opacity-0 focus-within:opacity-100 group-hover/thread:opacity-100">
        <Button variant="ghost-destructive" size="icon-xs" aria-label="Delete thread" onClick={onDelete}>
          <Trash2Icon />
        </Button>
      </span>
    </li>
  );
}
