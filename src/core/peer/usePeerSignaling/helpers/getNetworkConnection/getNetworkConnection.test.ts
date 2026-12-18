import { afterEach, describe, expect, test } from 'vitest';

import { getNetworkConnection } from '.';

const setNavigatorConnection = (connection: unknown) => {
  Object.defineProperty(navigator, 'connection', { value: connection, configurable: true });
};

describe('getNetworkConnection', () => {
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'connection');
  });

  describe('when the browser does not support navigator.connection', () => {
    test('returns null', () => {
      expect(getNetworkConnection()).toBeNull();
    });
  });

  describe('when navigator.connection can dispatch events', () => {
    test('returns it', () => {
      const connection = new EventTarget();
      setNavigatorConnection(connection);

      expect(getNetworkConnection()).toBe(connection);
    });
  });

  describe('when navigator.connection is not an EventTarget', () => {
    test('returns null', () => {
      setNavigatorConnection({ effectiveType: '4g' });

      expect(getNetworkConnection()).toBeNull();
    });
  });
});
