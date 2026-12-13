import { BleClient, type BleDevice } from '@capacitor-community/bluetooth-le';
import { Capacitor } from '@capacitor/core';

/** Expands a 16-bit Bluetooth SIG id into the full 128-bit UUID string. */
export const sig = (id: number) => `0000${id.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;

/** Accepts "1826", "0x1826" or a full UUID in any case. */
export function normalizeUuid(uuid: string): string {
  const u = uuid.toLowerCase().replace(/^0x/, '');
  if (/^[0-9a-f]{4}$/.test(u)) return `0000${u}-0000-1000-8000-00805f9b34fb`;
  if (/^[0-9a-f]{8}$/.test(u)) return `${u}-0000-1000-8000-00805f9b34fb`;
  return u;
}

export type ConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface LinkEvents {
  onState(state: ConnectionState, detail?: { name?: string; sources?: string[] }): void;
  onError(message: string): void;
}

/** Texts of the native device picker (Android/iOS); the browser uses its own. */
export interface PickerTexts {
  scanning: string;
  availableDevices: string;
  noDeviceFound: string;
}

/** What a kind of device (bike, heart-rate sensor) needs from the link. */
export interface LinkProfile {
  picker: PickerTexts;
  /** Services the device picker filters on (any of them). */
  services: string[];
  /** Services we may read; Web Bluetooth only exposes the ones listed here. */
  optionalServices: string[];
  /**
   * Start notifications on a freshly connected device. Returns the names of
   * the data sources used; an empty list means the device is not supported.
   */
  subscribe(deviceId: string, has: (service: string, characteristic: string) => boolean): Promise<string[]>;
  unsupportedMessage: string;
  lostMessage: string;
}

export class UserCancelledError extends Error {}
export class BluetoothOffError extends Error {}

/** True when this browser / app can talk Bluetooth LE at all. */
export function bluetoothAvailable(): boolean {
  if (Capacitor.isNativePlatform()) return true;
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

let initialized = false;

/** Initialises Bluetooth once and makes sure it is switched on. */
async function ensureBluetooth(): Promise<void> {
  if (!initialized) {
    // Some Web Bluetooth browsers (e.g. Bluefy on iPad) lack getAvailability().
    const web = typeof navigator !== 'undefined' ? (navigator as { bluetooth?: Record<string, unknown> }).bluetooth : undefined;
    if (!Capacitor.isNativePlatform() && web && typeof web.getAvailability !== 'function') {
      web.getAvailability = async () => true;
    }
    // Android 12+: scan without asking for location permission.
    await BleClient.initialize({ androidNeverForLocation: true });
    initialized = true;
  }
  if (await BleClient.isEnabled()) return;
  // Android can show the system "turn on Bluetooth?" prompt; iOS cannot.
  if (Capacitor.getPlatform() === 'android') {
    await BleClient.requestEnable().catch(() => undefined);
    if (await BleClient.isEnabled()) return;
  }
  throw new BluetoothOffError();
}

const RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_MS = 2000;

/** One Bluetooth device: pick, connect, subscribe, reconnect after drop-outs. */
export class BleLink {
  private device?: BleDevice;
  private wantConnected = false;
  private reconnecting = false;

  constructor(
    private readonly profile: LinkProfile,
    private readonly events: LinkEvents,
  ) {}

  get deviceName(): string | undefined {
    return this.device?.name;
  }

  /**
   * Opens the system device picker and connects to the chosen device.
   * @param showAll List every Bluetooth device, for devices that don't
   *                advertise their services.
   */
  async pickAndConnect(showAll = false): Promise<void> {
    await ensureBluetooth();
    // The native picker's texts are global: set them for this kind of device.
    await BleClient.setDisplayStrings({
      ...this.profile.picker,
      cancel: 'Cancel',
      ...(showAll ? { availableDevices: 'All Bluetooth devices nearby' } : {}),
    }).catch(() => undefined);
    let device: BleDevice;
    try {
      device = await BleClient.requestDevice(
        showAll
          ? { optionalServices: this.profile.optionalServices }
          : { services: this.profile.services, optionalServices: this.profile.optionalServices },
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

  private async open(state: 'connecting' | 'reconnecting'): Promise<void> {
    const device = this.device;
    if (!device) return;
    this.events.onState(state, { name: device.name });

    await BleClient.connect(device.deviceId, () => void this.handleDisconnect(device));
    const services = await BleClient.getServices(device.deviceId);
    const available = new Set<string>();
    for (const s of services) {
      for (const c of s.characteristics) {
        available.add(`${normalizeUuid(s.uuid)}/${normalizeUuid(c.uuid)}`);
      }
    }
    const has = (service: string, characteristic: string) => available.has(`${service}/${characteristic}`);

    const sources = await this.profile.subscribe(device.deviceId, has);
    if (sources.length === 0) throw new Error(this.profile.unsupportedMessage);
    this.events.onState('connected', { name: device.name, sources });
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
      this.events.onError(this.profile.lostMessage);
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
