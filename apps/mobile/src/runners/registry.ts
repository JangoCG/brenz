import { BrenzClient, type Channel, Emitter, WebSocketChannel } from "@brenz/client";

/**
 * A runner is one Brenz server (`brenz serve` or the desktop app's embedded
 * runner). The phone talks to each runner directly, over Tailscale or a URL,
 * with the runner's pairing token. There is no central server and no account.
 */
export interface Runner {
  id: string;
  name: string;
  url: string;
  client: BrenzClient;
}

export interface SavedRunner {
  id: string;
  name: string;
  url: string;
  token: string;
}

/** Where runner entries (incl. tokens) are kept. SecureStore on device, memory in tests. */
export interface RunnerStorage {
  load(): Promise<SavedRunner[]>;
  save(runners: SavedRunner[]): Promise<void>;
}

export type ChannelFactory = (url: string) => Channel;

const defaultChannel: ChannelFactory = (url) => new WebSocketChannel(url, { maxBackoffMs: 10_000 });

/** Like the desktop's RunnerRegistry, minus the embedded local runner. */
export class RunnerRegistry {
  private runners: Runner[] = [];
  private saved: SavedRunner[] = [];
  private changes = new Emitter<Runner[]>();

  constructor(
    private readonly storage: RunnerStorage,
    private readonly channel: ChannelFactory = defaultChannel,
  ) {}

  getRunners = (): Runner[] => this.runners;
  subscribe = (listener: () => void): (() => void) => this.changes.on(listener);

  async load(): Promise<void> {
    this.saved = await this.storage.load();
    this.runners = this.saved.map((s) => this.open(s));
    this.changes.emit(this.runners);
  }

  get(id: string): Runner | undefined {
    return this.runners.find((r) => r.id === id);
  }

  /** Adds a runner, or updates name/token if one with the same URL exists. */
  async add(input: { name: string; url: string; token: string }): Promise<Runner> {
    const existing = this.saved.find((s) => s.url === input.url);
    if (existing) {
      const updated: SavedRunner = { ...existing, name: input.name || existing.name, token: input.token };
      this.saved = this.saved.map((s) => (s.id === existing.id ? updated : s));
      this.get(existing.id)?.client.close();
      const runner = this.open(updated);
      this.runners = this.runners.map((r) => (r.id === existing.id ? runner : r));
      await this.persist();
      return runner;
    }
    const saved: SavedRunner = { id: `runner-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, ...input };
    this.saved = [...this.saved, saved];
    const runner = this.open(saved);
    this.runners = [...this.runners, runner];
    await this.persist();
    return runner;
  }

  async rename(id: string, name: string): Promise<void> {
    this.saved = this.saved.map((s) => (s.id === id ? { ...s, name } : s));
    this.runners = this.runners.map((r) => (r.id === id ? { ...r, name } : r));
    await this.persist();
  }

  async remove(id: string): Promise<void> {
    this.get(id)?.client.close();
    this.saved = this.saved.filter((s) => s.id !== id);
    this.runners = this.runners.filter((r) => r.id !== id);
    await this.persist();
  }

  close() {
    for (const r of this.runners) r.client.close();
  }

  private open(saved: SavedRunner): Runner {
    return {
      id: saved.id,
      name: saved.name,
      url: saved.url,
      client: new BrenzClient(this.channel(saved.url), { token: saved.token || undefined }),
    };
  }

  private async persist() {
    this.changes.emit(this.runners);
    await this.storage.save(this.saved);
  }
}

export function memoryStorage(initial: SavedRunner[] = []): RunnerStorage {
  let data = initial;
  return {
    load: async () => data,
    save: async (runners) => {
      data = runners;
    },
  };
}

/**
 * Connects once and waits for the hello + snapshot, so "Add runner" can say
 * "wrong token" or "can't reach it" before saving anything.
 */
export function probeRunner(
  url: string,
  token: string,
  options: { timeoutMs?: number; channel?: ChannelFactory } = {},
): Promise<{ projects: number; threads: number; version: string }> {
  const client = new BrenzClient((options.channel ?? defaultChannel)(url), { token: token || undefined });
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      client.close();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new Error("Couldn't reach the runner. Is it running, and is this phone on the same Tailscale network?"))),
      options.timeoutMs ?? 8_000,
    );
    const check = () => {
      const s = client.getState();
      if (s.ready && s.server) finish(() => resolve({ projects: s.projects.length, threads: s.threads.length, version: s.server!.version }));
      else if (s.error) finish(() => reject(new Error(s.error === "Invalid token" ? "The runner rejected the token." : s.error!)));
    };
    const unsubscribe = client.subscribe(check);
    check();
  });
}
