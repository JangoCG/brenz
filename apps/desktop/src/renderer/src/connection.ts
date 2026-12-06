import { BrenzClient, createLoopbackChannel, Emitter, WebSocketChannel } from "@brenz/client";
import { connect, DemoAgent, Engine, MemoryStore } from "@brenz/server";
import { TERMS } from "~/lib/terms";
import { desktop } from "./env";

/**
 * An runner is one Brenz server: it owns projects, threads, worktrees and agents.
 *  - local:  embedded in this desktop app (main process), stops when the Mac sleeps
 *  - remote: `brenz serve` on another runner (home server, VM), reached via Tailscale or a URL;
 *            its threads keep running while the laptop is closed, the app catches up on reconnect
 *  - demo:   engine inside the page (plain browser, no backend)
 */
export interface Runner {
  id: string;
  name: string;
  kind: "local" | "remote" | "demo";
  url: string | null;
  client: BrenzClient;
}

interface SavedRemote {
  id: string;
  name: string;
  url: string;
  token: string;
}

const REMOTES_KEY = "brenz.remoteRunners";

export class RunnerRegistry {
  private runners: Runner[] = [];
  private changes = new Emitter<Runner[]>();

  getRunners = () => this.runners;
  subscribe = (listener: () => void) => this.changes.on(listener);

  static async create(): Promise<RunnerRegistry> {
    const registry = new RunnerRegistry();
    if (desktop) {
      registry.runners.push({
        id: "local",
        name: TERMS.localRunner,
        kind: "local",
        url: desktop.serverUrl,
        client: new BrenzClient(new WebSocketChannel(desktop.serverUrl), { token: desktop.token }),
      });
    } else {
      // ?server=ws://host:4773/ws&token=… connects a plain browser to a real runner.
      const params = new URLSearchParams(window.location.search);
      const server = params.get("server");
      if (server) {
        registry.runners.push(remoteRunner({ id: "url", name: new URL(server).hostname, url: server, token: params.get("token") ?? "" }));
      } else {
        const engine = await Engine.create({ store: new MemoryStore(), agents: { demo: new DemoAgent() } });
        await seedDemo(engine);
        registry.runners.push({
          id: "demo",
          name: `Demo ${TERMS.runner}`,
          kind: "demo",
          url: null,
          client: new BrenzClient(createLoopbackChannel((push) => connect(engine, push))),
        });
      }
    }
    for (const saved of loadRemotes()) registry.runners.push(remoteRunner(saved));
    return registry;
  }

  addRemote(input: { name: string; url: string; token: string }): Runner {
    const saved: SavedRemote = { id: `remote-${Date.now().toString(36)}`, ...input };
    saveRemotes([...loadRemotes(), saved]);
    const runner = remoteRunner(saved);
    this.runners = [...this.runners, runner];
    this.changes.emit(this.runners);
    return runner;
  }

  removeRemote(id: string) {
    const runner = this.runners.find((o) => o.id === id);
    if (!runner || runner.kind !== "remote") return;
    runner.client.close();
    saveRemotes(loadRemotes().filter((r) => r.id !== id));
    this.runners = this.runners.filter((o) => o.id !== id);
    this.changes.emit(this.runners);
  }
}

function remoteRunner(saved: SavedRemote): Runner {
  return {
    id: saved.id,
    name: saved.name,
    kind: "remote",
    url: saved.url,
    client: new BrenzClient(new WebSocketChannel(saved.url), { token: saved.token || undefined }),
  };
}

function loadRemotes(): SavedRemote[] {
  try {
    return JSON.parse(localStorage.getItem(REMOTES_KEY) ?? "[]") as SavedRemote[];
  } catch {
    return [];
  }
}

function saveRemotes(remotes: SavedRemote[]) {
  localStorage.setItem(REMOTES_KEY, JSON.stringify(remotes));
}

async function seedDemo(engine: Engine) {
  const project = await engine.dispatch({ type: "project.create", name: "shop-cart", path: null, agent: "demo" });
  if (!project.ok || !project.id) return;
  await engine.dispatch({ type: "project.create", name: "brenz", path: null, agent: "demo" });
  const thread = await engine.dispatch({ type: "thread.create", projectId: project.id });
  if (thread.ok && thread.id) {
    await engine.dispatch({ type: "thread.sendMessage", threadId: thread.id, text: "Fix the failing discount test" });
  }
}
