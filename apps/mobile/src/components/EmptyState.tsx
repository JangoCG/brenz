import type { ReactNode } from "react";
import { View } from "react-native";
import { AppText } from "./AppText";

export function EmptyState({ title, body, children, icon }: { title: string; body?: string; children?: ReactNode; icon?: ReactNode }) {
  return (
    <View style={{ alignItems: "center", paddingHorizontal: 32, paddingVertical: 48, gap: 10 }}>
      {icon}
      <AppText size="lg" weight="bold" style={{ textAlign: "center" }}>
        {title}
      </AppText>
      {body ? (
        <AppText size="sm" tone="secondary" style={{ textAlign: "center" }}>
          {body}
        </AppText>
      ) : null}
      {children ? <View style={{ marginTop: 12, alignSelf: "stretch", gap: 10 }}>{children}</View> : null}
    </View>
  );
}
