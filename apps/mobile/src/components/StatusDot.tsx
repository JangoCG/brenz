import type { ThreadStatus } from "@brenz/protocol";
import { useEffect, useRef } from "react";
import { Animated, View } from "react-native";
import type { RunnerHealth } from "../runners/threadList";
import { useColors } from "../theme";

export function StatusDot({ status, size = 8 }: { status: ThreadStatus | RunnerHealth; size?: number }) {
  const c = useColors();
  const pulse = useRef(new Animated.Value(1)).current;
  const animated = status === "running" || status === "connecting";
  useEffect(() => {
    if (!animated) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.3, duration: 700, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 700, useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [animated, pulse]);
  const color = {
    running: c.primary,
    connecting: c.foregroundTertiary,
    idle: c.chevron,
    online: c.success,
    offline: c.foregroundTertiary,
    error: c.dangerForeground,
  }[status];
  return (
    <Animated.View style={{ opacity: animated ? pulse : 1 }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </Animated.View>
  );
}
