import { ETestId } from '../src/constant/testIds';
import {
  RECOVERY_TIMEOUT,
  establishCall,
  expect,
  expectCallUninterrupted,
  expectRecoversAfterMediaDrop,
  test,
} from './fixtures';

test.describe('PeerAudio', () => {
  test.describe('when the host and the guest join one after another', () => {
    test('the host joins first and waits, the guest connects with audio both ways', async ({ host, guest }) => {
      await host.open(host.name);
      await expect(host.page.getByTestId(ETestId.HOST_INVITE)).toBeVisible();

      await guest.open(host.name);
      await host.expectInAudioCallWith(guest);
      await guest.expectInAudioCallWith(host);
      await host.expectReceiving('audio');
      await guest.expectReceiving('audio');
    });

    test('a guest who joined before the host gets through once the host appears', async ({ host, guest }) => {
      await guest.open(host.name);
      await expect(guest.page.getByTestId(ETestId.WAITING_FOR_HOST)).toBeVisible();
      await guest.page.waitForTimeout(3000);

      await host.open(host.name);
      await host.expectInAudioCallWith(guest);
      await guest.expectInAudioCallWith(host);
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when a participant reloads the page', () => {
    test('the call recovers after the guest reloads', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await guest.reload();
      await guest.expectInAudioCallWith(host);
      await host.expectInAudioCallWith(guest);
      await host.expectReceiving('audio');
      await guest.expectReceiving('audio');
    });

    test('the call recovers after the host reloads', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await host.reload();
      await host.expectInAudioCallWith(guest);
      await guest.expectInAudioCallWith(host);
      await host.expectReceiving('audio');
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when a participant leaves', () => {
    test('the host waits for the guest again and the returning guest gets through', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await guest.page.close();
      await expect(host.page.getByTestId(ETestId.HOST_INVITE)).toBeVisible({ timeout: RECOVERY_TIMEOUT });

      await guest.open(host.name);
      await host.expectInAudioCallWith(guest);
      await host.expectReceiving('audio');
    });

    test('the guest waits for the host again and gets through when the host returns', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await host.page.close();
      await expect(guest.page.getByTestId(ETestId.WAITING_FOR_HOST)).toBeVisible({ timeout: RECOVERY_TIMEOUT });

      await host.open(host.name);
      await guest.expectInAudioCallWith(host);
      await guest.expectReceiving('audio');
    });
  });

  test.describe("when the host's tab crashes without closing the signaling connection", () => {
    test('a new host tab accepts the call right away', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.freezeAll();
      await host.crash();

      await host.open(host.name);
      await host.expectInAudioCallWith(guest);
      await guest.expectInAudioCallWith(host);
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when the page is open in two tabs', () => {
    test('the call moves to the new tab and the old one offers to continue there', async ({ host, guest }) => {
      const firstTab = await host.open(host.name);
      const secondTab = await host.open(host.name);

      await expect(firstTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeVisible();
      await expect(secondTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeHidden();

      await guest.open(host.name);
      await host.expectInAudioCallWith(guest);
      await guest.expectReceiving('audio');
    });

    test('the continue-here button brings the call back to the old tab', async ({ host, guest }) => {
      const firstTab = await host.open(host.name);
      const secondTab = await host.open(host.name);
      await guest.open(host.name);
      await host.expectInAudioCallWith(guest);

      await firstTab.getByRole('button', { name: 'Продолжить здесь' }).click();
      host.page = firstTab;

      await expect(secondTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeVisible();
      await host.expectInAudioCallWith(guest);
      await guest.expectInAudioCallWith(host);
      await host.expectReceiving('audio');
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when the media connection drops', () => {
    test('the call recovers after a drop on the guest side', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);
      await expectRecoversAfterMediaDrop(guest, host, 'audio');
      await guest.expectInAudioCallWith(host);
    });

    test('the call recovers after a drop on the host side', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);
      await expectRecoversAfterMediaDrop(host, guest, 'audio');
      await host.expectInAudioCallWith(guest);
    });
  });

  test.describe('when signaling briefly drops for both', () => {
    test('the call is not interrupted and signaling recovers', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.dropAll();
      guest.proxy.dropAll();
      await expectCallUninterrupted([host, guest], 8000);
      await expect.poll(() => host.proxy.activeCount).toBe(1);
      await expect.poll(() => guest.proxy.activeCount).toBe(1);

      await expectRecoversAfterMediaDrop(guest, host, 'audio');
    });
  });

  test.describe('when the signaling server is slow to accept a reconnect', () => {
    test('the call is not interrupted', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.setConnectDelay(4000);
      host.proxy.dropAll();
      await expectCallUninterrupted([host, guest], 15_000);
      await expect.poll(() => host.proxy.activeCount).toBe(1);
    });
  });

  test.describe('when the signaling server is unreachable for 20 seconds', () => {
    test('the call is not interrupted and signaling recovers once the server is back', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.setMode('refuse');
      host.proxy.dropAll();
      await expectCallUninterrupted([host, guest], 20_000);

      host.proxy.setMode('pass');
      await expect.poll(() => host.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);
      await expectRecoversAfterMediaDrop(guest, host, 'audio');
    });
  });

  test.describe("when the host's signaling socket silently dies", () => {
    test('after the online event the host reconnects and accepts calls again', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.freezeAll();
      await host.dispatchWindowEvent('online');
      await expect.poll(() => host.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);

      await expectRecoversAfterMediaDrop(guest, host, 'audio');
    });
  });

  test.describe('when the first connection to the signaling server hangs', () => {
    test('the peer is recreated and the host accepts the call', async ({ host, guest }) => {
      host.proxy.setConnectDelay(600_000);
      await host.open(host.name);
      await host.page.waitForTimeout(2000);
      host.proxy.setConnectDelay(0);

      await guest.open(host.name);
      await host.expectInAudioCallWith(guest);
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when the microphone disappears during the call', () => {
    test('the microphone is requested again and the new track is sent to the remote side', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);
      const before = await guest.sentAudioTrack();
      expect(before?.readyState).toBe('live');

      await guest.endSentAudioTrack();
      await expect
        .poll(() => guest.sentAudioTrack(), { timeout: 10_000 })
        .toMatchObject({ readyState: 'live', enabled: true });
      expect((await guest.sentAudioTrack())?.id).not.toBe(before?.id);
    });
  });

  test.describe('when the microphone is muted', () => {
    test('it stays muted after reconnecting', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await guest.page.getByRole('button', { name: 'Микрофон включён' }).click();
      await expect.poll(async () => (await guest.sentAudioTrack())?.enabled).toBe(false);

      await guest.closeConnectedPeerConnections();
      await guest.expectConnected();
      await expect(guest.page.getByRole('button', { name: 'Микрофон выключен' })).toBeVisible();
      await expect.poll(async () => (await guest.sentAudioTrack())?.enabled).toBe(false);
    });
  });

  test.describe("when the host's signaling socket silently dies and the user returns to the tab", () => {
    test('the host reconnects and accepts calls again', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.freezeAll();
      await host.dispatchVisibilityChange();
      await expect.poll(() => host.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);

      await expectRecoversAfterMediaDrop(guest, host, 'audio');
    });
  });

  test.describe("when the host's signaling socket silently dies and the network changes", () => {
    test('the host reconnects and accepts calls again', async ({ host, guest, browserName }) => {
      test.skip(browserName === 'webkit', 'WebKit has no navigator.connection');
      await establishCall(host, guest, ['audio']);

      host.proxy.freezeAll();
      await host.dispatchNetworkChange();
      await expect.poll(() => host.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);

      await expectRecoversAfterMediaDrop(guest, host, 'audio');
    });
  });

  test.describe("when the guest's signaling socket silently dies", () => {
    test('after the online event the guest reconnects and gets through again', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      guest.proxy.freezeAll();
      await guest.dispatchWindowEvent('online');
      await expect.poll(() => guest.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);

      await expectRecoversAfterMediaDrop(host, guest, 'audio');
    });
  });

  test.describe("when the guest's tab crashes without closing the signaling connection", () => {
    test('a new guest tab gets through right away', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      guest.proxy.freezeAll();
      await guest.crash();

      await guest.open(host.name);
      await guest.expectInAudioCallWith(host);
      await host.expectInAudioCallWith(guest);
      await host.expectReceiving('audio');
    });
  });

  test.describe("when the signaling server is slow to accept the guest's reconnect", () => {
    test('the call is not interrupted', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      guest.proxy.setConnectDelay(4000);
      guest.proxy.dropAll();
      await expectCallUninterrupted([host, guest], 15_000);
      await expect.poll(() => guest.proxy.activeCount).toBe(1);
    });
  });

  test.describe('when the signaling server is unreachable for the guest for 20 seconds', () => {
    test('the call is not interrupted and the guest gets through again once the server is back', async ({
      host,
      guest,
    }) => {
      await establishCall(host, guest, ['audio']);

      guest.proxy.setMode('refuse');
      guest.proxy.dropAll();
      await expectCallUninterrupted([host, guest], 20_000);

      guest.proxy.setMode('pass');
      await expect.poll(() => guest.proxy.activeCount, { timeout: RECOVERY_TIMEOUT }).toBe(1);
      await expectRecoversAfterMediaDrop(host, guest, 'audio');
    });
  });

  test.describe("when the guest's call is lost on the way to the host", () => {
    test('the guest calls again after the timeout and gets through', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      host.proxy.freezeAll();
      await guest.closeConnectedPeerConnections();
      await guest.page.waitForTimeout(3000);
      host.proxy.unfreezeAll();

      await guest.expectConnected();
      await host.expectConnected();
      await guest.expectReceiving('audio');
      await host.expectReceiving('audio');
    });
  });

  test.describe('when the browser blocks autoplay', () => {
    test('the button turns on the remote audio', async ({ host, guest }) => {
      await host.open(host.name);
      await guest.open(host.name);
      await guest.setMediaControls({ isPlayBlocked: true });

      const enableSoundButton = guest.page.getByRole('button', { name: 'Нажмите, чтобы слышать собеседника' });
      await expect(enableSoundButton).toBeVisible({ timeout: RECOVERY_TIMEOUT });

      await guest.setMediaControls({ isPlayBlocked: false });
      await enableSoundButton.click();
      await expect(enableSoundButton).toBeHidden();
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when playback of the old stream is rejected after reconnecting', () => {
    test('the enable-sound button does not appear', async ({ host, guest }) => {
      await host.open(host.name);
      await guest.open(host.name);
      await guest.setMediaControls({ nextPlayRejectDelayMs: 8000 });
      await guest.expectInAudioCallWith(host);
      await guest.expectConnected();

      await guest.closeConnectedPeerConnections();
      await guest.expectConnected();
      await guest.page.waitForTimeout(8000);

      await expect(guest.page.getByRole('button', { name: 'Нажмите, чтобы слышать собеседника' })).toBeHidden();
      await guest.expectReceiving('audio');
    });
  });

  test.describe('when the microphone disappears and there is no other one', () => {
    test('an error is shown and the retry button brings the audio back once a microphone is connected', async ({
      host,
      guest,
    }) => {
      await establishCall(host, guest, ['audio']);

      await guest.setMediaControls({ getUserMediaErrorName: 'NotFoundError' });
      await guest.endSentAudioTrack();
      await expect(guest.page.getByTestId(ETestId.MEDIA_ERROR)).toContainText('Микрофон не найден');

      await guest.setMediaControls({ getUserMediaErrorName: null });
      await guest.page.getByRole('button', { name: 'Повторить' }).click();
      await guest.expectInAudioCallWith(host);
      await expect
        .poll(() => guest.sentAudioTrack(), { timeout: 10_000 })
        .toMatchObject({ readyState: 'live', enabled: true });
    });
  });

  test.describe('when the microphone is muted and the page is reloaded', () => {
    test('the microphone stays muted', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await guest.page.getByRole('button', { name: 'Микрофон включён' }).click();
      await guest.reload();

      await expect(guest.page.getByRole('button', { name: 'Микрофон выключен' })).toBeVisible();
      await guest.expectConnected();
      await expect.poll(async () => (await guest.sentAudioTrack())?.enabled).toBe(false);
    });
  });

  test.describe('when another microphone is selected in the settings', () => {
    test('its audio is sent to the remote side and the choice survives a reload', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);
      const initialDeviceId = await guest.sentAudioDeviceId();

      await guest.page.getByRole('button', { name: 'Настройки' }).click();
      await guest.page.getByRole('combobox', { name: 'Микрофон' }).click();
      await guest.page.getByRole('option').last().click();

      await expect.poll(() => guest.sentAudioDeviceId()).not.toBe(initialDeviceId);
      const selectedDeviceId = await guest.sentAudioDeviceId();
      expect(await guest.page.evaluate(() => localStorage.getItem('audio_input_device_id'))).toBe(selectedDeviceId);

      await guest.reload();
      await guest.expectConnected();
      await expect.poll(() => guest.sentAudioDeviceId()).toBe(selectedDeviceId);
    });
  });

  test.describe('when another speaker is selected in the settings', () => {
    test('the remote audio plays through it and the choice survives a reload', async ({ host, guest }) => {
      await establishCall(host, guest, ['audio']);

      await guest.page.getByRole('button', { name: 'Настройки' }).click();
      const outputSelect = guest.page.getByRole('combobox', { name: 'Динамик' });
      test.skip((await outputSelect.count()) === 0, 'the browser does not support choosing the output device');
      await outputSelect.click();
      await guest.page.getByRole('option').last().click();

      const readSinkId = () =>
        guest.page.getByTestId(ETestId.REMOTE_MEDIA).evaluate((element) => {
          if (!(element instanceof HTMLMediaElement)) return null;
          return element.sinkId;
        });
      const readStoredDeviceId = () => guest.page.evaluate(() => localStorage.getItem('audio_output_device_id'));

      await expect.poll(readStoredDeviceId).not.toBeNull();
      const selectedDeviceId = await readStoredDeviceId();
      await expect.poll(readSinkId).toBe(selectedDeviceId);

      await guest.reload();
      await expect.poll(readSinkId).toBe(selectedDeviceId);
    });
  });
});
