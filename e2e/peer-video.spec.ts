import { ETestId } from '../src/constant/testIds';
import {
  RECOVERY_TIMEOUT,
  establishCall,
  expect,
  expectCallUninterrupted,
  expectRecoversAfterMediaDrop,
  test,
} from './fixtures';

test.use({ callRoute: '/call' });

test.describe('PeerVideo', () => {
  test.describe('when the host and the guest join one after another', () => {
    test('the guest connects with video and audio both ways', async ({ host, guest }) => {
      await host.open(host.name);
      await expect(host.page.getByTestId(ETestId.HOST_INVITE)).toBeVisible();

      await guest.open(host.name);
      await host.expectConnected();
      await expect(host.page.getByTestId(ETestId.HOST_INVITE)).toBeHidden();
      for (const kind of ['audio', 'video'] as const) {
        await host.expectReceiving(kind);
        await guest.expectReceiving(kind);
      }
    });
  });

  test.describe('when the guest reloads the page', () => {
    test('the call recovers', async ({ host, guest }) => {
      await establishCall(host, guest, ['video']);

      await guest.reload();
      await guest.expectConnected();
      await host.expectReceiving('video');
      await guest.expectReceiving('video');
    });
  });

  test.describe('when the media connection drops', () => {
    test('the call recovers', async ({ host, guest }) => {
      await establishCall(host, guest, ['video']);
      await expectRecoversAfterMediaDrop(guest, host, 'video');
    });
  });

  test.describe('when signaling briefly drops for both', () => {
    test('the call is not interrupted', async ({ host, guest }) => {
      await establishCall(host, guest, ['video']);

      host.proxy.dropAll();
      guest.proxy.dropAll();
      await expectCallUninterrupted([host, guest], 8000);
      await expect.poll(() => host.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);
    });
  });

  test.describe('when the host reloads the page', () => {
    test('the call recovers', async ({ host, guest }) => {
      await establishCall(host, guest, ['video']);

      await host.reload();
      await host.expectConnected();
      await host.expectReceiving('video');
      await guest.expectReceiving('video');
    });
  });

  test.describe('when the page is open in two tabs', () => {
    test('the old tab offers to continue there and takes the call back on click', async ({ host, guest }) => {
      const firstTab = await host.open(host.name);
      const secondTab = await host.open(host.name);
      await expect(firstTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeVisible();

      await guest.open(host.name);
      await host.expectConnected();

      await firstTab.getByRole('button', { name: 'Продолжить здесь' }).click();
      host.page = firstTab;

      await expect(secondTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeVisible();
      await host.expectConnected();
      await host.expectReceiving('video');
      await guest.expectReceiving('video');
    });
  });
});
