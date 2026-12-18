import { describe, expect, test } from 'vitest';

import { getDefaultAudioOutputDeviceId } from '.';

const createOutput = (deviceId: string): MediaDeviceInfo => ({
  deviceId,
  groupId: '',
  kind: 'audiooutput',
  label: deviceId,
  toJSON: () => ({}),
});

describe('getDefaultAudioOutputDeviceId', () => {
  describe('when the list has a default device', () => {
    test('returns it even if it is not first', () => {
      expect(getDefaultAudioOutputDeviceId([createOutput('speakers'), createOutput('default')])).toBe('default');
    });
  });

  describe('when there is no default device', () => {
    test('returns the first device', () => {
      expect(getDefaultAudioOutputDeviceId([createOutput('speakers'), createOutput('headphones')])).toBe('speakers');
    });
  });

  describe('when there are no devices', () => {
    test('returns null', () => {
      expect(getDefaultAudioOutputDeviceId([])).toBeNull();
    });
  });
});
