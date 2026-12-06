import type { NativeStackScreenProps } from "@react-navigation/native-stack";

export type RootStack = {
  Home: undefined;
  Thread: { runnerId: string; threadId: string };
  NewThread: { runnerId?: string; projectId?: string } | undefined;
  Runners: undefined;
  AddRunner: { url?: string; token?: string; name?: string } | undefined;
  Scan: undefined;
};

export type ScreenProps<K extends keyof RootStack> = NativeStackScreenProps<RootStack, K>;
