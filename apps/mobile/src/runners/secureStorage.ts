import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import type { RunnerStorage, SavedRunner } from "./registry";

const KEY = "brenz.runners.v1";

/** Runner list incl. tokens in the iOS Keychain / Android Keystore. localStorage on web (dev only). */
export const secureRunnerStorage: RunnerStorage = {
  async load() {
    try {
      const raw = Platform.OS === "web" ? globalThis.localStorage?.getItem(KEY) : await SecureStore.getItemAsync(KEY);
      return raw ? (JSON.parse(raw) as SavedRunner[]) : [];
    } catch {
      return [];
    }
  },
  async save(runners) {
    const raw = JSON.stringify(runners);
    if (Platform.OS === "web") globalThis.localStorage?.setItem(KEY, raw);
    else await SecureStore.setItemAsync(KEY, raw);
  },
};
