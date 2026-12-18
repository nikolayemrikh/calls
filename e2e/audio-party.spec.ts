import { ETestId } from '../src/constant/testIds';
import { expect, expectFullPartyConnected, openFullParty, test } from './fixtures';

test.describe('PeerAudioParty', () => {
  test.describe('when the party is set up through the interface and the shared link', () => {
    test('everyone connects to everyone with audio', async ({ party }) => {
      const [first, second, third] = party;

      await first.openParty();
      await first.addPartyMember(second);
      await first.addPartyMember(third);
      await first.expectPartyMemberDisconnected(second);

      await second.openParty([first, third]);
      await third.openParty([first, second]);

      await expectFullPartyConnected(party);
    });

    test('the shared link is removed from the address bar and the list is kept in storage', async ({ party }) => {
      const [first, second, third] = party;

      await first.openParty([second, third]);
      await expect(first.page).toHaveURL(/\/audio_party$/);

      await first.page.reload();
      await expect(first.partyMember(second)).toBeVisible();
      await expect(first.partyMember(third)).toBeVisible();
      await expect(first.partyMember(first)).toHaveCount(0);
    });
  });

  test.describe('when a member is offline at first', () => {
    test('the others connect, and the late member joins once they open the page', async ({ party }) => {
      const [first, second, third] = party;

      await first.openParty([second, third]);
      await second.openParty([first, third]);
      await first.expectPartyMemberConnected(second);
      await second.expectPartyMemberConnected(first);
      await first.page.waitForTimeout(5000);
      await first.expectPartyMemberDisconnected(third);

      await third.openParty([first, second]);

      await expectFullPartyConnected(party);
    });
  });

  test.describe('when a member reloads the page', () => {
    test('they reconnect to everyone', async ({ party }) => {
      const [, second] = party;
      await openFullParty(party);
      await expectFullPartyConnected(party);

      await second.reload();

      await expectFullPartyConnected(party);
    });
  });

  test.describe('when a member leaves', () => {
    test('the others stay connected and the member reconnects on return', async ({ party }) => {
      const [first, second, third] = party;
      await openFullParty(party);
      await expectFullPartyConnected(party);

      await third.page.close();

      await first.expectPartyMemberDisconnected(third);
      await second.expectPartyMemberDisconnected(third);
      await first.expectReceivingAudioFrom(1);
      await second.expectReceivingAudioFrom(1);

      await third.openParty();

      await expectFullPartyConnected(party);
    });

    test('a crashed member reconnects once they open the page again', async ({ party }) => {
      const [first, , third] = party;
      await openFullParty(party);
      await expectFullPartyConnected(party);

      await first.crash();
      await first.openParty();

      await expectFullPartyConnected(party);
      await expect(third.page.getByTestId(ETestId.PARTY_MEMBER)).toHaveCount(2);
    });
  });

  test.describe('when a member is removed from the list', () => {
    test('the connection with them is closed and stays closed', async ({ party }) => {
      const [first, second, third] = party;
      await openFullParty(party);
      await expectFullPartyConnected(party);

      await first.removePartyMember(third);

      await third.expectPartyMemberDisconnected(first);
      await first.expectReceivingAudioFrom(1);
      await third.expectReceivingAudioFrom(1);
      await second.expectReceivingAudioFrom(2);

      await first.page.waitForTimeout(5000);
      await third.expectPartyMemberDisconnected(first);
      await expect(first.partyMember(third)).toHaveCount(0);
    });
  });

  test.describe('when only one side has the other in the list', () => {
    test('they do not connect', async ({ party }) => {
      const [first, second] = party;

      await first.openParty([second]);
      await second.openParty();
      await first.page.waitForTimeout(8000);

      await first.expectPartyMemberDisconnected(second);
      await expect.poll(() => first.connectedPeerConnections()).toHaveLength(0);
      await expect.poll(() => second.connectedPeerConnections()).toHaveLength(0);
    });

    test('they connect once the other side adds them', async ({ party }) => {
      const [first, second] = party;

      await first.openParty([second]);
      await second.openParty();
      await second.addPartyMember(first);

      await first.expectPartyMemberConnected(second);
      await second.expectPartyMemberConnected(first);
      await first.expectReceivingAudioFrom(1);
      await second.expectReceivingAudioFrom(1);
    });
  });

  test.describe('when signaling drops for a member', () => {
    test('the party is not interrupted and signaling recovers', async ({ party }) => {
      const [first, second, third] = party;
      await openFullParty(party);
      await expectFullPartyConnected(party);

      first.proxy.dropAll();
      await expect.poll(() => first.proxy.activeCount, { timeout: 30_000 }).toBeGreaterThan(0);

      await expectFullPartyConnected(party);

      await third.reload();
      await expectFullPartyConnected([first, second, third]);
    });
  });

  test.describe('when the media connection drops', () => {
    test('the member is called again and audio comes back', async ({ party }) => {
      const [first] = party;
      await openFullParty(party);
      await expectFullPartyConnected(party);

      await first.closeConnectedPeerConnections();

      await expectFullPartyConnected(party);
    });
  });

  test.describe('when the party is open in two tabs', () => {
    test('the old tab offers to continue there and takes the party back on click', async ({ party }) => {
      const [first, second] = party;
      await first.openParty([second]);
      await second.openParty([first]);
      await first.expectPartyMemberConnected(second);

      const oldTab = first.page;
      await first.openParty();
      await expect(oldTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeVisible();
      await first.expectPartyMemberConnected(second);

      await oldTab.getByRole('button', { name: 'Продолжить здесь' }).click();
      await expect(first.page.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toBeVisible();
      await expect(oldTab.getByTestId(ETestId.ACTIVE_IN_ANOTHER_TAB)).toHaveCount(0);
      first.page = oldTab;
      await first.expectPartyMemberConnected(second);
      await first.expectReceivingAudioFrom(1);
    });
  });
});
