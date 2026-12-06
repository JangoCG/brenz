import type { BrenzClient, ClientState } from "@brenz/client";
import { createContext, use, useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { Runner, RunnerRegistry } from "./connection";

const RegistryContext = createContext<RunnerRegistry | null>(null);
export const RegistryProvider = RegistryContext.Provider;

export function useRegistry(): RunnerRegistry {
  const value = use(RegistryContext);
  if (!value) throw new Error("RegistryProvider missing");
  return value;
}

export function useRunners(): Runner[] {
  const registry = useRegistry();
  return useSyncExternalStore(registry.subscribe, registry.getRunners, registry.getRunners);
}

/** Select a slice of one runner's client state; re-renders only when the slice changes (by reference). */
export function useClientState<T>(client: BrenzClient, selector: (state: ClientState) => T): T {
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const getSnapshot = useCallback(() => selectorRef.current(client.getState()), [client]);
  return useSyncExternalStore(client.subscribe, getSnapshot, getSnapshot);
}

/** Same, across all runners (e.g. "is anything ready yet?"). */
export function useAllRunnerStates<T>(runners: Runner[], selector: (state: ClientState) => T): T[] {
  const key = useRef<{ inputs: unknown[]; output: T[] }>({ inputs: [], output: [] });
  const selectorRef = useRef(selector);
  selectorRef.current = selector;
  const getSnapshot = useCallback(() => {
    const inputs = runners.map((o) => selectorRef.current(o.client.getState()));
    if (inputs.length === key.current.inputs.length && inputs.every((v, i) => Object.is(v, key.current.inputs[i])))
      return key.current.output;
    key.current = { inputs, output: inputs };
    return inputs;
  }, [runners]);
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubs = runners.map((o) => o.client.subscribe(listener));
      return () => unsubs.forEach((u) => u());
    },
    [runners],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** Keep a thread subscribed while the component is mounted. */
export function useOpenThread(client: BrenzClient, threadId: string) {
  useEffect(() => client.openThread(threadId), [client, threadId]);
}

const EMPTY: never[] = [];
export function useThreadEvents(client: BrenzClient, threadId: string) {
  return useClientState(client, (s) => s.threadStates[threadId]?.events ?? EMPTY);
}

export interface Selection {
  runnerId: string;
  threadId: string;
}
