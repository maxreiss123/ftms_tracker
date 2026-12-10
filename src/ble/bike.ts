import { BleClient, type BleDevice } from '@capacitor-community/bluetooth-le';
import { Capacitor } from '@capacitor/core';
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

/** Expands a 16-bit Bluetooth SIG id into the full 128-bit UUID string. */
const sig = (id: number) => `0000${id.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;

export const FTMS_SERVICE = sig(0x1826);
export const INDOOR_BIKE_DATA = sig(0x2ad2);
export const CYCLING_POWER_SERVICE = sig(0x1818);
export const CYCLING_POWER_MEASUREMENT = sig(0x2a63);
export const CSC_SERVICE = sig(0x1816);
export const CSC_MEASUREMENT = sig(0x2a5b);

const ALL_SERVICES = [FTMS_SERVICE, CYCLING_POWER_SERVICE, CSC_SERVICE];

/** Accepts "1826", "0x1826" or a full UUID in any case. */
function normalizeUuid(uuid: string): string {
  const u = uuid.toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(u)) return `0000${u}-0000-1000-8000-00805f9b34fb`;
  if (/^[0-9a-f]{8}$/.test(u)) return `${u}-0000-1000-8000-00805f9b34fb`;
  return u;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';
export type DataSource = 'FTMS' | 'Cycling Power' | 'Speed & Cadence';

export interface BikeEvents {
  onSample(sample: BikeSample): void;
  onState(state: ConnectionState, detail?: { name?: string; sources?: DataSource[] }): void;
  onError(message: string): void;
}

export class UserCancelledError extends Error {}
export class BluetoothOffError extends Error {}

/** True when this browser / app can talk Bluetooth LE at all. */
export function bluetoothAvailable(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

const RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_MS = 2000;

export class BikeConnection {
  private device?: BleDevice;
  private initialized = false;
  private wantConnected = false;
  private reconnecting = false;
  private readonly cadence = new CrankCadence();
  private readonly wheel = new WheelSpeed();

  constructor(private readonly events: BikeEvents) {}

  get deviceName(): string | undefined {
    return this.device?.name;
  }

  /**
   * Opens the system device picker and connects to the chosen bike.
   * @param showAll List every Bluetooth device, for bikes that don't advertise
   *                their fitness services.
   */
  async pickAndConnect(showAll = false): Promise<void> {
    await this.initialize();
    let device: BleDevice;
    try {
      device = await BleClient.requestDevice(
        showAll
          ? { optionalServices: ALL_SERVICES }
          : { services: ALL_SERVICES, optionalServices: ALL_SERVICES },
      );
    } catch (err) {
      if (isCancel(err)) throw new UserCancelledError();
      throw err;
    }
    await this.disconnect();
    this.device = device;
    this.wantConnected = true;
    try {
      await this.open('connecting');
    } catch (err) {
      this.wantConnected = false;
      await BleClient.disconnect(device.deviceId).catch(() => undefined);
      this.events.onState('disconnected');
      throw err;
    }
  }

  async disconnect(): Promise<void> {
    this.wantConnected = false;
    if (this.device) {
      await BleClient.disconnect(this.device.deviceId).catch(() => undefined);
      this.events.onState('disconnected');
    }
  }

  private async initialize(): Promise<void> {
    if (!this.initialized) {
      // Android 12+: scan without asking for location permission.
      await BleClient.initialize({ androidNeverForLocation: true });
      this.initialized = true;
    }
    if (await BleClient.isEnabled()) return;
    // Android can show the system "turn on Bluetooth?" prompt; iOS cannot.
    if (Capacitor.getPlatform() === 'android') {
      await BleClient.requestEnable().catch(() => undefined);
      if (await BleClient.isEnabled()) return;
    }
    throw new BluetoothOffError();
  }

  private async open(state: 'connecting' | 'reconnecting'): Promise<void> {
    const device = this.device;
    if (!device) return;
    this.events.onState(state, { name: device.name });
    this.cadence.reset();
    this.wheel.reset();

    await BleClient.connect(device.deviceId, () => void this.handleDisconnect(device));
    const services = await BleClient.getServices(device.deviceId);
    const available = new Set<string>();
    for (const s of services) {
      for (const c of s.characteristics) {
        available.add(`${normalizeUuid(s.uuid)}/${normalizeUuid(c.uuid)}`);
      }
    }
    const has = (service: string, characteristic: string) => available.has(`${service}/${characteristic}`);

    const id = device.deviceId;
    const sources: DataSource[] = [];

    if (has(FTMS_SERVICE, INDOOR_BIKE_DATA)) {
      // FTMS carries everything we need; prefer it over the other profiles.
      await BleClient.startNotifications(id, FTMS_SERVICE, INDOOR_BIKE_DATA, (v) =>
        this.events.onSample(parseIndoorBikeData(v)),
      );
      sources.push('FTMS');
    } else {
      const hasPower = has(CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT);
      if (hasPower) {
        await BleClient.startNotifications(id, CYCLING_POWER_SERVICE, CYCLING_POWER_MEASUREMENT, (v) => {
          const m = parseCyclingPower(v);
          this.events.onSample({ powerW: m.powerW, ...this.fromRevolutions(m.crank, m.wheel) });
        });
        sources.push('Cycling Power');
      }
      if (has(CSC_SERVICE, CSC_MEASUREMENT)) {
        await BleClient.startNotifications(id, CSC_SERVICE, CSC_MEASUREMENT, (v) => {
          const m = parseCsc(v);
          // With a power meter present, let it own cadence and only take speed from here.
          this.events.onSample(this.fromRevolutions(hasPower ? undefined : m.crank, m.wheel));
        });
        sources.push('Speed & Cadence');
      }
    }

    if (sources.length === 0) {
      throw new Error(
        'This device does not send bike data (no FTMS, Cycling Power or Speed & Cadence service).',
      );
    }
    this.events.onState('connected', { name: device.name, sources });
  }

  private fromRevolutions(crank?: CrankData, wheel?: WheelData): BikeSample {
    const now = Date.now();
    const sample: BikeSample = {};
    if (crank) sample.cadenceRpm = this.cadence.update(crank, now);
    if (wheel) sample.speedKmh = this.wheel.update(wheel, now);
    return sample;
  }

  private async handleDisconnect(device: BleDevice): Promise<void> {
    if (!this.wantConnected || this.reconnecting || this.device?.deviceId !== device.deviceId) return;
    this.reconnecting = true;
    try {
      for (let attempt = 1; attempt <= RECONNECT_ATTEMPTS && this.wantConnected; attempt++) {
        this.events.onState('reconnecting', { name: device.name });
        await sleep(RECONNECT_DELAY_MS);
        if (!this.wantConnected) return;
        try {
          await this.open('reconnecting');
          return;
        } catch {
          await BleClient.disconnect(device.deviceId).catch(() => undefined);
        }
      }
    } finally {
      this.reconnecting = false;
    }
    if (this.wantConnected && this.device?.deviceId === device.deviceId) {
      this.wantConnected = false;
      this.events.onState('disconnected');
      this.events.onError('Lost the connection to the bike. Tap Connect to try again.');
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isCancel(err: unknown): boolean {
  const name = err instanceof Error ? err.name : '';
  const message = err instanceof Error ? err.message : String(err);
  return name === 'NotFoundError' || /cancel/i.test(message);
}
