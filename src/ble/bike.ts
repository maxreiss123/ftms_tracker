import { BleClient } from '@capacitor-community/bluetooth-le';
import { BleLink, sig, type LinkEvents } from './link';
import {
  CrankCadence,
  WheelSpeed,
  parseCsc,
  parseCyclingPower,
  parseIndoorBikeData,
  type BikeSample,
  type CrankData,
  type WheelData,
} from './parsers';

export const FTMS_SERVICE = sig(0x1826);
export const INDOOR_BIKE_DATA = sig(0x2ad2);
export const CYCLING_POWER_SERVICE = sig(0x1818);
export const CYCLING_POWER_MEASUREMENT = sig(0x2a63);
export const CSC_SERVICE = sig(0x1816);
export const CSC_MEASUREMENT = sig(0x2a5b);

const BIKE_SERVICES = [FTMS_SERVICE, CYCLING_POWER_SERVICE, CSC_SERVICE];

/** Connection to a smart bike (FTMS, or Cycling Power + Speed & Cadence). */
export function createBikeLink(events: LinkEvents & { onSample(sample: BikeSample): void }): BleLink {
  const cadence = new CrankCadence();
  const wheel = new WheelSpeed();

  const fromRevolutions = (crank?: CrankData, wheelData?: WheelData): BikeSample => {
    const now = Date.now();
    const sample: BikeSample = {};
    if (crank) sample.cadenceRpm = cadence.update(crank, now);
    if (wheelData) sample.speedKmh = wheel.update(wheelData, now);
    return sample;
  };

  return new BleLink(
    {
      services: BIKE_SERVICES,
      optionalServices: BIKE_SERVICES,
      picker: {
        scanning: 'Looking for your bike…',
        availableDevices: 'Bikes nearby',
        noDeviceFound: 'No bike found. Pedal a few strokes to wake it up.',
      },
      unsupportedMessage:
        'This device does not send bike data (no FTMS, Cycling Power or Speed & Cadence service).',
      lostMessage: 'Lost the connection to the bike. Tap Connect to try again.',

      async subscribe(id, has) {
        cadence.reset();
        wheel.reset();
        const sources: string[] = [];

        if (has(FTMS_SERVICE, INDOOR_BIKE_DATA)) {
          // FTMS carries everything we need; prefer it over the other profiles.
          await BleClient.startNotifications(id, FTMS_SERVICE, INDOOR_BIKE_DATA, (v) =>
            events.onSample(parseIndoorBikeData(v)),
          );
          sources.push('FTMS');
          return sources;
        }

        const hasPower = has(CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT);
        if (hasPower) {
          await BleClient.startNotifications(id, CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT, (v) => {
            const m = parseCyclingPower(v);
            events.onSample({ powerW: m.powerW, ...fromRevolutions(m.crank, m.wheel) });
          });
          sources.push('Cycling Power');
        }
        if (has(CSC_SERVICE, CSC_MEASUREMENT)) {
          await BleClient.startNotifications(id, CSC_SERVICE, CSC_MEASUREMENT, (v) => {
            const m = parseCsc(v);
            // With a power meter present, let it own cadence and only take speed from here.
            events.onSample(fromRevolutions(hasPower ? undefined : m.crank, m.wheel));
          });
          sources.push('Speed & Cadence');
        }
        return sources;
      },
    },
    events,
  );
}
