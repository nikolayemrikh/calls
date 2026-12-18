import net from 'node:net';

type TPipe = {
  client: net.Socket;
  upstream: net.Socket | null;
  isFrozen: boolean;
};

type TMode = 'pass' | 'refuse';

export class SignalingProxy {
  private server: net.Server | null = null;
  private pipes = new Set<TPipe>();
  private mode: TMode = 'pass';
  private connectDelayMs = 0;

  constructor(private readonly upstreamPort: number) {}

  async start(): Promise<number> {
    const server = net.createServer((client) => this.handleClient(client));
    this.server = server;
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Signaling proxy has no TCP address');
    return address.port;
  }

  async stop(): Promise<void> {
    for (const pipe of this.pipes) this.destroyPipe(pipe);
    await new Promise<void>((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  setMode(mode: TMode) {
    this.mode = mode;
  }

  setConnectDelay(ms: number) {
    this.connectDelayMs = ms;
  }

  dropAll() {
    for (const pipe of this.pipes) this.destroyPipe(pipe);
  }

  freezeAll() {
    for (const pipe of this.pipes) pipe.isFrozen = true;
  }

  unfreezeAll() {
    for (const pipe of this.pipes) pipe.isFrozen = false;
  }

  get activeCount() {
    return [...this.pipes].filter((pipe) => !pipe.isFrozen && pipe.upstream).length;
  }

  private handleClient(client: net.Socket) {
    if (this.mode === 'refuse') {
      client.destroy();
      return;
    }

    const pipe: TPipe = { client, upstream: null, isFrozen: false };
    this.pipes.add(pipe);
    const pending: (string | Buffer)[] = [];

    client.on('data', (data) => {
      if (pipe.isFrozen) return;
      if (pipe.upstream) pipe.upstream.write(data);
      else pending.push(data);
    });
    client.on('error', () => undefined);
    client.on('close', () => {
      if (pipe.isFrozen) return;
      this.destroyPipe(pipe);
    });

    setTimeout(() => {
      if (client.destroyed || pipe.isFrozen) return;
      const upstream = net.connect(this.upstreamPort, '127.0.0.1');
      pipe.upstream = upstream;
      upstream.on('connect', () => {
        for (const chunk of pending.splice(0)) upstream.write(chunk);
      });
      upstream.on('data', (data) => {
        if (!pipe.isFrozen) client.write(data);
      });
      upstream.on('error', () => undefined);
      upstream.on('close', () => {
        if (pipe.isFrozen) return;
        this.destroyPipe(pipe);
      });
    }, this.connectDelayMs).unref();
  }

  private destroyPipe(pipe: TPipe) {
    this.pipes.delete(pipe);
    pipe.client.destroy();
    pipe.upstream?.destroy();
  }
}
