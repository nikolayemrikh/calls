import { vi } from 'vitest';

type TListener = (...args: never[]) => void;

class FakeEmitter {
  private listeners = new Map<string, TListener[]>();

  on(event: string, listener: TListener) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }

  emit(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) Reflect.apply(listener, undefined, args);
  }
}

export class FakeMediaConnection extends FakeEmitter {
  open = false;
  isClosed = false;
  answer = vi.fn(() => {
    this.open = true;
  });

  constructor(readonly peer: string) {
    super();
  }

  close() {
    this.isClosed = true;
    if (!this.open) return;
    this.open = false;
    this.emit('close');
  }
}

class FakeSocket extends FakeEmitter {
  send = vi.fn();
}

export class FakePeer extends FakeEmitter {
  static instances: FakePeer[] = [];

  readonly socket = new FakeSocket();
  readonly calls: FakeMediaConnection[] = [];
  open = false;
  disconnected = false;
  destroyed = false;

  reconnect = vi.fn(() => {
    if (this.destroyed) throw new Error('destroyed');
    this.disconnected = false;
  });

  constructor(readonly id: string) {
    super();
    FakePeer.instances.push(this);
  }

  static get latest(): FakePeer {
    const peer = FakePeer.instances[FakePeer.instances.length - 1];
    if (!peer) throw new Error('No peer was created');
    return peer;
  }

  call(peerId: string) {
    const connection = new FakeMediaConnection(peerId);
    this.calls.push(connection);
    return connection;
  }

  get lastCall(): FakeMediaConnection {
    const connection = this.calls[this.calls.length - 1];
    if (!connection) throw new Error('No call was made');
    return connection;
  }

  simulateOpen() {
    this.open = true;
    this.disconnected = false;
    this.emit('open', this.id);
  }

  simulateSocketLoss() {
    this.open = false;
    this.disconnected = true;
    this.emit('disconnected', this.id);
  }

  disconnect() {
    if (this.disconnected) return;
    this.simulateSocketLoss();
  }

  destroy() {
    if (this.destroyed) return;
    this.disconnect();
    this.destroyed = true;
    this.emit('close');
  }
}
