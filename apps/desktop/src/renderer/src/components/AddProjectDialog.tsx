import type { AgentKind } from "@brenz/protocol";
import { BotIcon, FolderOpenIcon, SparklesIcon, TerminalSquareIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { cn } from "~/lib/utils";
import type { Runner } from "../connection";
import { useClientState, useRunners } from "../state";
import { Button } from "./ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "./ui/dialog";
import { TERMS } from "~/lib/terms";
import { Input } from "./ui/input";

export function AddProjectDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (runnerId: string, projectId: string) => void;
}) {
  const runners = useRunners();
  const [runnerId, setRunnerId] = useState<string>(runners[0]?.id ?? "");
  const runner: Runner | undefined = runners.find((o) => o.id === runnerId) ?? runners[0];
  return runner ? (
    <AddProjectForm key={runner.id} runner={runner} runners={runners} onRunnerChange={setRunnerId} open={open} onOpenChange={onOpenChange} onCreated={onCreated} />
  ) : null;
}

function AddProjectForm({
  runner,
  runners,
  onRunnerChange,
  open,
  onOpenChange,
  onCreated,
}: {
  runner: Runner;
  runners: Runner[];
  onRunnerChange: (id: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (runnerId: string, projectId: string) => void;
}) {
  const client = runner.client;
  const server = useClientState(client, (s) => s.server);
  const agents = server?.agents ?? ["demo"];
  const [agent, setAgent] = useState<AgentKind>(agents.includes("claude") ? "claude" : "demo");
  const [path, setPath] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function pickFolder() {
    const picked = await client.pickFolder();
    if (!picked) return;
    setPath(picked);
    if (!name) setName(picked.split(/[\\/]/).filter(Boolean).at(-1) ?? "");
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const finalName = name.trim() || path.split(/[\\/]/).filter(Boolean).at(-1) || "Demo project";
    const result = await client.dispatch({
      type: "project.create",
      name: finalName,
      path: agent === "demo" ? path.trim() || null : path.trim(),
      agent,
    });
    if (!result.ok) return setError(result.error);
    setError(null);
    setPath("");
    setName("");
    onOpenChange(false);
    if (result.id) onCreated(runner.id, result.id);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>Add project</DialogTitle>
            <DialogDescription>
              A project is a repository folder on a {TERMS.runner} (this Mac or a remote one). Each thread gets its own git worktree and branch.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {runners.length > 1 ? (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium">Runs on</span>
                <select
                  value={runner.id}
                  onChange={(e) => onRunnerChange(e.target.value)}
                  className="h-8 w-full rounded-lg border border-input bg-popover px-2 text-sm"
                >
                  {runners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                      {o.kind === "remote" ? " (keeps running when your Mac sleeps)" : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="grid grid-cols-3 gap-2">
              <AgentOption
                selected={agent === "claude"}
                disabled={!agents.includes("claude")}
                onSelect={() => setAgent("claude")}
                icon={<SparklesIcon className="size-4" />}
                title="Claude Code"
                description={agents.includes("claude") ? "Uses the claude CLI and your login" : "Needs the desktop app"}
              />
              <AgentOption
                selected={agent === "codex"}
                disabled={!agents.includes("codex")}
                onSelect={() => setAgent("codex")}
                icon={<TerminalSquareIcon className="size-4" />}
                title="Codex"
                description={agents.includes("codex") ? "Uses the codex CLI and your login" : "Needs the desktop app"}
              />
              <AgentOption
                selected={agent === "demo"}
                onSelect={() => setAgent("demo")}
                icon={<BotIcon className="size-4" />}
                title="Demo agent"
                description="Scripted runs, no account needed"
              />
            </div>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Folder</span>
              <div className="flex gap-2">
                <Input
                  value={path}
                  onChange={(e) => setPath(e.target.value)}
                  placeholder={agent === "demo" ? "Optional" : runner.kind === "remote" ? `/home/you/code/my-repo (path on the ${TERMS.runner})` : "/Users/you/code/my-repo"}
                  className="font-mono text-xs"
                />
                {server?.canPickFolder ? (
                  <Button type="button" variant="outline" onClick={() => void pickFolder()}>
                    <FolderOpenIcon />
                    Choose…
                  </Button>
                ) : null}
              </div>
            </label>
            <label className="block space-y-1.5">
              <span className="text-sm font-medium">Name</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Defaults to the folder name" />
            </label>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={agent !== "demo" && !path.trim()}>
              Add project
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function AgentOption(props: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onSelect}
      data-selected={props.selected || undefined}
      className={cn(
        "flex cursor-pointer flex-col items-start gap-1 rounded-xl border border-border bg-card p-3 text-left outline-none transition-colors",
        "hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        "data-selected:border-primary data-selected:ring-1 data-selected:ring-primary",
      )}
    >
      <span className="flex items-center gap-1.5 text-sm font-medium">
        {props.icon}
        {props.title}
      </span>
      <span className="text-xs text-muted-foreground">{props.description}</span>
    </button>
  );
}
