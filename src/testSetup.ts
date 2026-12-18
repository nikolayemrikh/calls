import { vi } from 'vitest';

class TestMediaStream extends EventTarget {}

class TestBroadcastChannel extends EventTarget {
  private static channels = new Set<TestBroadcastChannel>();

  onmessage: ((event: MessageEvent<unknown>) => void) | null = null;

  constructor(readonly name: string) {
    super();
    TestBroadcastChannel.channels.add(this);
  }

  postMessage(data: unknown) {
    for (const channel of TestBroadcastChannel.channels) {
      if (channel === this || channel.name !== this.name) continue;
      queueMicrotask(() => channel.deliver(data));
    }
  }

  close() {
    TestBroadcastChannel.channels.delete(this);
  }

  private deliver(data: unknown) {
    if (!TestBroadcastChannel.channels.has(this)) return;
    const event = new MessageEvent('message', { data });
    this.dispatchEvent(event);
    this.onmessage?.(event);
  }
}

if (typeof MediaStream === 'undefined') vi.stubGlobal('MediaStream', TestMediaStream);
vi.stubGlobal('BroadcastChannel', TestBroadcastChannel);
