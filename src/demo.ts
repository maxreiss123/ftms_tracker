import { parseIndoorBikeData, type BikeSample } from './ble/parsers';
import { estimateSpeedKmh } from './metrics';

/** Builds an FTMS Indoor Bike Data packet: speed, cadence, power and total energy. */
export function encodeIndoorBikeData(v: {
  speedKmh: number;
  cadenceRpm: number;
  powerW: number;
  totalEnergyKcal?: number;
}): DataView {
  const withEnergy = v.totalEnergyKcal !== undefined;
  // bit 2 cadence, bit 6 power, bit 8 energy; bit 0 clear => speed present
  const flags = (1 << 2) | (1 << 6) | (withEnergy ? 1 << 8 : 0);
  const view = new DataView(new ArrayBuffer(8 + (withEnergy ? 5 : 0)));
  view.setUint16(0, flags, true);
  view.setUint16(2, Math.round(v.speedKmh * 100), true);
  view.setUint16(4, Math.round(v.cadenceRpm * 2), true);
  view.setInt16(6, Math.round(v.powerW), true);
  if (withEnergy) {
    view.setUint16(8, v.totalEnergyKcal!, true);
    view.setUint16(10, 0xffff, true);
    view.setUint8(12, 0xff);
  }
  return view;
}

/** A pretend bike riding intervals, one packet per second like a real one. */
export class DemoBike {
  private timer?: ReturnType<typeof setInterval>;
  private t = 0;

  constructor(private readonly onSample: (sample: BikeSample) => void) {}

  get running(): boolean {
    return this.timer !== undefined;
  }

  start(): void {
    if (this.timer) return;
    this.emit();
    this.timer = setInterval(() => this.emit(), 1000);
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private emit(): void {
    this.t += 1;
    const hard = Math.floor(this.t / 30) % 2 === 1; // 30 s easy / 30 s hard
    const wobble = Math.sin(this.t / 3) * 8 + (Math.random() - 0.5) * 10;
    const powerW = (hard ? 260 : 160) + wobble;
    const cadenceRpm = (hard ? 95 : 82) + Math.sin(this.t / 5) * 3;
    const speedKmh = estimateSpeedKmh(powerW);
    this.onSample(parseIndoorBikeData(encodeIndoorBikeData({ speedKmh, cadenceRpm, powerW })));
  }
}
