import type { ClientFrame, ServerFrame } from "@brenz/protocol";

export type ConnectionStatus = "connecting" | "open" | "closed";

/**
 * The only thing a transport has to provide: send client frames, receive
 * server frames, report connection status. Think of it as the "adapter" in
 * ports & adapters (Spring: an interface with several @Component
 * implementations). WebSocket, Electron IPC and an in-process loopback all
 * implement it; a Rails ActionCable channel could too.
 */
export interface Channel {
  send(frame: ClientFrame): void;
  onFrame(listener: (frame: ServerFrame) => void): () => void;
  onStatus(listener: (status: ConnectionStatus) => void): () => void;
  readonly status: ConnectionStatus;
  close(): void;
}

export class Emitter<T> {
  private listeners = new Set<(value: T) => void>();
  on(listener: (value: T) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(value: T): void {
    for (const listener of [...this.listeners]) listener(value);
  }
}
