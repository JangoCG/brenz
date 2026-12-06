import type { ClientFrame, ServerFrame } from "@brenz/protocol";
import { type Channel, type ConnectionStatus, Emitter } from "./channel";

export interface WebSocketChannelOptions {
  /** Max delay between reconnect attempts. */
  maxBackoffMs?: number;
  WebSocketImpl?: typeof WebSocket;
}

/** JSON frames over a plain WebSocket, with automatic reconnect and backoff. */
export class WebSocketChannel implements Channel {
  private socket: WebSocket | null = null;
  private frames = new Emitter<ServerFrame>();
  private statuses = new Emitter<ConnectionStatus>();
  private queue: ClientFrame[] = [];
  private attempt = 0;
  private closedByUser = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  status: ConnectionStatus = "connecting";

  constructor(
    private readonly url: string,
    private readonly options: WebSocketChannelOptions = {},
  ) {
    this.connect();
  }

  private connect() {
    const Impl = this.options.WebSocketImpl ?? WebSocket;
    this.setStatus("connecting");
    const socket = new Impl(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.attempt = 0;
      this.setStatus("open");
      const pending = this.queue;
      this.queue = [];
      for (const frame of pending) socket.send(JSON.stringify(frame));
    };
    socket.onmessage = (message) => {
      this.frames.emit(JSON.parse(String(message.data)) as ServerFrame);
    };
    socket.onclose = () => {
      this.socket = null;
      this.setStatus("closed");
      if (this.closedByUser) return;
      const delay = Math.min(this.options.maxBackoffMs ?? 5_000, 250 * 2 ** this.attempt++);
      this.timer = setTimeout(() => this.connect(), delay);
    };
  }

  private setStatus(status: ConnectionStatus) {
    if (this.status === status) return;
    this.status = status;
    this.statuses.emit(status);
  }

  send(frame: ClientFrame) {
    if (this.socket && this.status === "open") this.socket.send(JSON.stringify(frame));
    else this.queue.push(frame);
  }
  onFrame(listener: (frame: ServerFrame) => void) {
    return this.frames.on(listener);
  }
  onStatus(listener: (status: ConnectionStatus) => void) {
    return this.statuses.on(listener);
  }
  close() {
    this.closedByUser = true;
    if (this.timer) clearTimeout(this.timer);
    this.socket?.close();
  }
}
