import { BleClient } from '@capacitor-community/bluetooth-le';
import { BleLink, sig, type LinkEvents } from './link';
import { parseHeartRate } from './parsers';

export const HEART_RATE_SERVICE = sig(0x180d);
export const HEART_RATE_MEASUREMENT = sig(0x2a37);

/**
 * Connection to anything that sends heart rate with the standard Bluetooth
 * Heart Rate profile: chest straps, and watches in "heart rate broadcast" mode
 * (e.g. Huawei: Settings → HR Data Broadcasts on the watch).
 */
export function createHeartRateLink(events: LinkEvents & { onHeartRate(bpm: number): void }): BleLink {
  return new BleLink(
    {
      services: [HEART_RATE_SERVICE],
      optionalServices: [HEART_RATE_SERVICE],
      picker: {
        scanning: 'Looking for your heart rate sensor…',
        availableDevices: 'Heart rate sensors nearby',
        noDeviceFound: 'No sensor found. On the watch, start Settings → HR Data Broadcasts.',
      },
      unsupportedMessage: 'This device does not send heart rate (no Bluetooth Heart Rate service).',
      lostMessage: 'Lost the connection to the heart rate sensor. Tap Connect to try again.',

      async subscribe(id, has) {
        if (!has(HEART_RATE_SERVICE, HEART_RATE_MEASUREMENT)) return [];
        await BleClient.startNotifications(id, HEART_RATE_SERVICE, HEART_RATE_MEASUREMENT, (v) => {
          const bpm = parseHeartRate(v);
          if (bpm !== undefined) events.onHeartRate(bpm);
        });
        return ['Heart Rate'];
      },
    },
    events,
  );
}
