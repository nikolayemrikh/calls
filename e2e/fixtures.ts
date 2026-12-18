import { BrowserContext, BrowserType, LaunchOptions, Page, test as base, expect } from '@playwright/test';
import { v4 as uuid } from 'uuid';

import { ETestId } from '../src/constant/testIds';
import { SignalingProxy } from './SignalingProxy';
import { browserPatch } from './browserPatch';
import { SIGNALING_PORT } from './constants';

type TMediaKind = 'audio' | 'video';

export const RECOVERY_TIMEOUT = 30_000;

export class User {
  private currentPage: Page | null = null;

  get page(): Page {
    if (!this.currentPage) throw new Error(`${this.name} has no open page`);
    return this.currentPage;
  }

  set page(page: Page) {
    this.currentPage = page;
  }

  constructor(
    readonly name: string,
    readonly context: BrowserContext,
    readonly proxy: SignalingProxy,
    private readonly callRoute: string
  ) {}

  async open(hostName: string) {
    this.page = await this.context.newPage();
    this.page.on('console', (message) => {
      if (process.env.E2E_DEBUG) console.debug(`[${this.name}] ${message.text()}`);
    });
    await this.page.goto(`${this.callRoute}/${hostName}`);
    return this.page;
  }

  async reload() {
    await this.page.reload();
  }

  async crash() {
    await this.page.close({ runBeforeUnload: false });
  }

  async expectInAudioCallWith(other: User) {
    await expect(this.page.getByTestId(ETestId.CALL_IN_PROGRESS)).toBeVisible({ timeout: RECOVERY_TIMEOUT });
    await expect(this.page.getByTestId(ETestId.REMOTE_USERNAME)).toHaveText(`Собеседник: ${other.name}`);
  }

  async expectConnected() {
    await expect.poll(() => this.connectedPeerConnections(), { timeout: RECOVERY_TIMEOUT }).toHaveLength(1);
  }

  connectedPeerConnections() {
    return this.page.evaluate(() =>
      window.__e2e.peerConnections.flatMap((pc, index) => (pc.connectionState === 'connected' ? [index] : []))
    );
  }

  peerConnectionsCount() {
    return this.page.evaluate(() => window.__e2e.peerConnections.length);
  }

  peerConnectionState(index: number) {
    return this.page.evaluate((i) => window.__e2e.peerConnections[i]?.connectionState, index);
  }

  bytesReceived(kind: TMediaKind) {
    return this.page.evaluate(async (mediaKind) => {
      let total = 0;
      for (const pc of window.__e2e.peerConnections) {
        if (pc.connectionState !== 'connected') continue;
        const stats = await pc.getStats();
        stats.forEach((report) => {
          if (report.type === 'inbound-rtp' && report.kind === mediaKind) total += report.bytesReceived ?? 0;
        });
      }
      return total;
    }, kind);
  }

  async expectReceiving(kind: TMediaKind) {
    await expect
      .poll(
        () =>
          this.page.getByTestId(ETestId.REMOTE_MEDIA).evaluate((element, mediaKind) => {
            if (!(element instanceof HTMLMediaElement) || !(element.srcObject instanceof MediaStream)) return null;
            return element.srcObject.getTracks().find((track) => track.kind === mediaKind)?.readyState ?? null;
          }, kind),
        { timeout: RECOVERY_TIMEOUT }
      )
      .toBe('live');

    const before = await this.bytesReceived(kind);
    await expect.poll(() => this.bytesReceived(kind), { intervals: [500] }).toBeGreaterThan(before);
  }

  async closeConnectedPeerConnections() {
    const closedCount = await this.page.evaluate(() => {
      const connected = window.__e2e.peerConnections.filter((pc) => pc.connectionState === 'connected');
      for (const pc of connected) pc.close();
      return connected.length;
    });
    expect(closedCount, `${this.name}: has a connected media connection`).toBeGreaterThan(0);
  }

  sentAudioTrack() {
    return this.page.evaluate(() => {
      for (const pc of window.__e2e.peerConnections) {
        if (pc.connectionState !== 'connected') continue;
        const track = pc.getSenders().find((sender) => sender.track?.kind === 'audio')?.track;
        if (track) return { id: track.id, readyState: track.readyState, enabled: track.enabled };
      }
      return null;
    });
  }

  endSentAudioTrack() {
    return this.page.evaluate(() => {
      for (const pc of window.__e2e.peerConnections) {
        const track = pc.getSenders().find((sender) => sender.track?.kind === 'audio')?.track;
        if (!track) continue;
        track.stop();
        track.dispatchEvent(new Event('ended'));
      }
    });
  }

  dispatchWindowEvent(type: string) {
    return this.page.evaluate((eventType) => window.dispatchEvent(new Event(eventType)), type);
  }

  dispatchVisibilityChange() {
    return this.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  }

  dispatchNetworkChange() {
    return this.page.evaluate(() => {
      if (!('connection' in navigator)) throw new Error('navigator.connection is not supported');
      const { connection } = navigator;
      if (!(connection instanceof EventTarget)) throw new Error('navigator.connection is not an EventTarget');
      connection.dispatchEvent(new Event('change'));
    });
  }

  setMediaControls(controls: Partial<Window['__e2e']['media']>) {
    return this.page.evaluate((patch) => {
      window.__e2e.media = { ...window.__e2e.media, ...patch };
    }, controls);
  }

  sentAudioDeviceId() {
    return this.page.evaluate(() => {
      for (const pc of window.__e2e.peerConnections) {
        if (pc.connectionState !== 'connected') continue;
        const track = pc.getSenders().find((sender) => sender.track?.kind === 'audio')?.track;
        if (track) return track.getSettings().deviceId ?? null;
      }
      return null;
    });
  }
}

type TCreateUserParams = {
  browserType: BrowserType;
  launchOptions: LaunchOptions;
  baseURL: string | undefined;
  permissions: string[] | undefined;
  userDataDir: string;
  role: string;
  callRoute: string;
};

const createUser = async ({
  browserType,
  launchOptions,
  baseURL,
  permissions,
  userDataDir,
  role,
  callRoute,
}: TCreateUserParams): Promise<User> => {
  const name = `${role}-${uuid()}`;
  const proxy = new SignalingProxy(SIGNALING_PORT);
  const proxyPort = await proxy.start();
  const context = await browserType.launchPersistentContext(userDataDir, { ...launchOptions, baseURL, permissions });
  for (const page of context.pages()) await page.close();
  await context.route(/sentry\.io/, (route) => route.abort());
  await context.addInitScript(browserPatch, { signalingPort: SIGNALING_PORT, proxyPort, username: name });
  return new User(name, context, proxy, callRoute);
};

const disposeUser = async (user: User) => {
  await user.context.close();
  await user.proxy.stop();
};

export const test = base.extend<{ callRoute: string; host: User; guest: User }>({
  callRoute: ['/audio_call', { option: true }],
  host: async ({ playwright, browserName, launchOptions, baseURL, permissions, callRoute }, use, testInfo) => {
    const user = await createUser({
      browserType: playwright[browserName],
      launchOptions,
      baseURL,
      permissions,
      userDataDir: testInfo.outputPath('profile-host'),
      role: 'host',
      callRoute,
    });
    await use(user);
    await disposeUser(user);
  },
  guest: async ({ playwright, browserName, launchOptions, baseURL, permissions, callRoute }, use, testInfo) => {
    const user = await createUser({
      browserType: playwright[browserName],
      launchOptions,
      baseURL,
      permissions,
      userDataDir: testInfo.outputPath('profile-guest'),
      role: 'guest',
      callRoute,
    });
    await use(user);
    await disposeUser(user);
  },
});

export { expect };

export const establishCall = async (host: User, guest: User, kinds: TMediaKind[]) => {
  await host.open(host.name);
  await guest.open(host.name);
  await host.expectConnected();
  await guest.expectConnected();
  for (const kind of kinds) {
    await host.expectReceiving(kind);
    await guest.expectReceiving(kind);
  }
};

export const expectCallUninterrupted = async (users: User[], durationMs: number) => {
  const initial = await Promise.all(
    users.map(async (user) => ({
      user,
      connected: await user.connectedPeerConnections(),
      count: await user.peerConnectionsCount(),
    }))
  );
  for (const { connected } of initial) expect(connected).toHaveLength(1);

  const deadline = Date.now() + durationMs;
  while (Date.now() < deadline) {
    for (const { user, connected, count } of initial) {
      expect(await user.peerConnectionState(connected[0]), `${user.name}: the original connection is alive`).toBe(
        'connected'
      );
      expect(await user.peerConnectionsCount(), `${user.name}: the call was not recreated`).toBe(count);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
};

export const expectRecoversAfterMediaDrop = async (dropper: User, other: User, kind: TMediaKind) => {
  await dropper.closeConnectedPeerConnections();
  await dropper.expectConnected();
  await other.expectConnected();
  await dropper.expectReceiving(kind);
  await other.expectReceiving(kind);
};
