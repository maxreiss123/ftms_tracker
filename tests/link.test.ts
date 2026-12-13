import { beforeEach, describe, expect, it, vi } from 'vitest';

// Record every call the links make to the Bluetooth plugin, in order.
const calls: Array<[string, unknown]> = [];
const services: Record<string, Array<{ uuid: string; characteristics: Array<{ uuid: string }> }>> = {};

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
}));

vi.mock('@capacitor-community/bluetooth-le', () => ({
  BleClient: {
    initialize: vi.fn(async () => undefined),
    isEnabled: vi.fn(async () => true),
    requestEnable: vi.fn(async () => undefined),
    setDisplayStrings: vi.fn(async (s: unknown) => void calls.push(['setDisplayStrings', s])),
    requestDevice: vi.fn(async (o: { services?: string[]; optionalServices?: string[] }) => {
      calls.push(['requestDevice', o]);
      const isHr = (o.optionalServices ?? []).some((s) => s.startsWith('0000180d'));
      return { deviceId: isHr ? 'watch' : 'bike', name: isHr ? 'HUAWEI WATCH' : 'MATRIX' };
    }),
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    getServices: vi.fn(async (id: string) => services[id] ?? []),
    startNotifications: vi.fn(async () => undefined),
  },
}));

const { createHeartRateLink } = await import('../src/ble/heartrate');
const { createBikeLink } = await import('../src/ble/bike');

const noop = { onState: () => undefined, onError: () => undefined };

describe('device picker texts', () => {
  beforeEach(() => {
    calls.length = 0;
    services.watch = [{ uuid: '180d', characteristics: [{ uuid: '2a37' }] }];
    services.bike = [{ uuid: '1826', characteristics: [{ uuid: '2ad2' }] }];
  });

  it('says "heart rate sensor", not "bike", when looking for the watch', async () => {
    await createHeartRateLink({ ...noop, onHeartRate: () => undefined }).pickAndConnect();
    const [first, second] = calls;
    expect(first[0]).toBe('setDisplayStrings');
    expect(first[1]).toMatchObject({
      scanning: 'Looking for your heart rate sensor…',
      availableDevices: 'Heart rate sensors nearby',
    });
    expect(JSON.stringify(first[1])).not.toMatch(/bike/i);
    expect(second[0]).toBe('requestDevice');
  });

  it('uses bike texts for the bike', async () => {
    await createBikeLink({ ...noop, onSample: () => undefined }).pickAndConnect();
    expect(calls[0]).toEqual([
      'setDisplayStrings',
      expect.objectContaining({ scanning: 'Looking for your bike…' }),
    ]);
  });

  it('lists every device without a service filter for "show all"', async () => {
    await createHeartRateLink({ ...noop, onHeartRate: () => undefined }).pickAndConnect(true);
    expect(calls[0][1]).toMatchObject({ availableDevices: 'All Bluetooth devices nearby' });
    expect(calls[1][1]).not.toHaveProperty('services');
  });
});
