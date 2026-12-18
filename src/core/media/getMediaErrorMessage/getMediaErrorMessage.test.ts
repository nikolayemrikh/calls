import { describe, expect, test, vi } from 'vitest';

import { getMediaErrorMessage } from '.';
import { EMediaErrorKind, EMediaKind } from '../enums';
import { isInAppBrowser } from '../isInAppBrowser';

vi.mock('../isInAppBrowser', () => ({ isInAppBrowser: vi.fn(() => false) }));

describe('getMediaErrorMessage', () => {
  describe('when the user has to act to fix it', () => {
    test.each([EMediaErrorKind.notAllowed, EMediaErrorKind.notFound, EMediaErrorKind.overconstrained])(
      '%s offers a retry',
      (kind) => {
        expect(getMediaErrorMessage(kind, EMediaKind.audio).isRetriable).toBe(true);
      }
    );
  });

  describe('when retrying from the page will not help', () => {
    test.each([EMediaErrorKind.unsupported, EMediaErrorKind.notReadable, EMediaErrorKind.unknown])(
      '%s offers no retry',
      (kind) => {
        expect(getMediaErrorMessage(kind, EMediaKind.audio).isRetriable).toBe(false);
      }
    );
  });

  describe('when the page needs only the microphone', () => {
    test('mentions the microphone', () => {
      expect(getMediaErrorMessage(EMediaErrorKind.notFound, EMediaKind.audio).title).toBe('Микрофон не найден');
      expect(getMediaErrorMessage(EMediaErrorKind.notAllowed, EMediaKind.audio).title).toBe('Нет доступа к микрофону');
    });
  });

  describe('when the page needs the camera and the microphone', () => {
    test('mentions both devices', () => {
      expect(getMediaErrorMessage(EMediaErrorKind.notFound, EMediaKind.videoAndAudio).title).toBe(
        'Камера или микрофон не найдены'
      );
      expect(getMediaErrorMessage(EMediaErrorKind.notAllowed, EMediaKind.videoAndAudio).title).toBe(
        'Нет доступа к камере и микрофону'
      );
    });
  });

  describe('when the page is open in an in-app browser', () => {
    test('suggests opening the link in a regular browser', () => {
      vi.mocked(isInAppBrowser).mockReturnValue(true);

      expect(getMediaErrorMessage(EMediaErrorKind.notAllowed, EMediaKind.audio).description).toContain(
        'Откройте ссылку в Chrome или Safari'
      );
    });
  });
});
