import type { BrenzClient, ClientState } from "@brenz/client";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { type Runner, RunnerRegistry } from "./registry";
import { secureRunnerStorage } from "./secureStorage";
import type { RunnerSnapshot } from "./threadList";

const RegistryContext = createContext<RunnerRegistry | null>(null);

export function RunnersProvider({ children, registry: given }: { children: ReactNode; registry?: RunnerRegistry }) {
  const registry = useMemo(() => given ?? new RunnerRegistry(secureRunnerStorage), [given]);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    let alive = true;
    void registry.load().finally(() => alive && setLoaded(true));
    return () => {
      alive = false;
      registry.close();
    };
  }, [registry]);
  if (!loaded) return null;
  return <RegistryContext.Provider value={registry}>{children}</RegistryContext.Provider>;
}

export function useRegistry(): RunnerRegistry {
  const registry = useContext(RegistryContext);
  if (!registry) throw new Error("useRegistry outside RunnersProvider");
  return registry;
}

export function useRunners(): Runner[] {
  const registry = useRegistry();
  return useSyncExternalStore(registry.subscribe, registry.getRunners);
}

export function useRunner(id: string): Runner | undefined {
  return useRunners().find((r) => r.id === id);
}

export function useClientState(client: BrenzClient): ClientState {
  return useSyncExternalStore(client.subscribe, client.getState);
}

/** Snapshots of every runner's client state; re-renders when any of them changes. */
export function useRunnerSnapshots(): RunnerSnapshot[] {
  const runners = useRunners();
  const [, setTick] = useState(0);
  useEffect(() => {
    const unsubs = runners.map((r) => r.client.subscribe(() => setTick((t) => t + 1)));
    return () => unsubs.forEach((u) => u());
  }, [runners]);
  return runners.map((r) => ({ id: r.id, name: r.name, state: r.client.getState() }));
}

/** Follow one thread live while the screen is mounted. */
export function useOpenThread(client: BrenzClient | undefined, threadId: string) {
  useEffect(() => (client ? client.openThread(threadId) : undefined), [client, threadId]);
}
