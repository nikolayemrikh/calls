import { describe, expect, test } from 'vitest';

import { getMediaErrorKind, isMediaErrorFatal } from '.';
import { EMediaErrorKind } from '../enums';
import { MediaUnsupportedError } from '../errors';

class NamedMediaError extends Error {
  constructor(name: string) {
    super('media error');
    this.name = name;
  }
}

const createError = (name: string) => new NamedMediaError(name);

describe('getMediaErrorKind', () => {
  describe('when the browser returns a known getUserMedia error', () => {
    test.each([
      ['NotAllowedError', EMediaErrorKind.notAllowed],
      ['PermissionDeniedError', EMediaErrorKind.notAllowed],
      ['SecurityError', EMediaErrorKind.notAllowed],
      ['NotFoundError', EMediaErrorKind.notFound],
      ['DevicesNotFoundError', EMediaErrorKind.notFound],
      ['OverconstrainedError', EMediaErrorKind.overconstrained],
      ['ConstraintNotSatisfiedError', EMediaErrorKind.overconstrained],
      ['NotReadableError', EMediaErrorKind.notReadable],
      ['TrackStartError', EMediaErrorKind.notReadable],
      ['AbortError', EMediaErrorKind.notReadable],
    ])('maps %s to %s', (name, kind) => {
      expect(getMediaErrorKind(createError(name))).toBe(kind);
    });
  });

  describe('when mediaDevices are not available at all', () => {
    test('returns unsupported', () => {
      expect(getMediaErrorKind(new MediaUnsupportedError())).toBe(EMediaErrorKind.unsupported);
    });
  });

  describe('when the error is unknown or not an Error', () => {
    test.each([[createError('SomethingNewError')], ['string error'], [null]])('returns unknown for %s', (error) => {
      expect(getMediaErrorKind(error)).toBe(EMediaErrorKind.unknown);
    });
  });
});

describe('isMediaErrorFatal', () => {
  describe('when the error may go away by itself', () => {
    test.each([EMediaErrorKind.notReadable, EMediaErrorKind.unknown])('%s is not fatal', (kind) => {
      expect(isMediaErrorFatal(kind)).toBe(false);
    });
  });

  describe('when the user has to act to fix it', () => {
    test.each([
      EMediaErrorKind.unsupported,
      EMediaErrorKind.notAllowed,
      EMediaErrorKind.notFound,
      EMediaErrorKind.overconstrained,
    ])('%s is fatal', (kind) => {
      expect(isMediaErrorFatal(kind)).toBe(true);
    });
  });
});
