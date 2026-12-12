/**
 * Pure parsers for the Bluetooth SIG fitness characteristics a smart indoor
 * bike may expose. All multi-byte fields are little-endian.
 *
 *  - FTMS  Indoor Bike Data          (service 0x1826, characteristic 0x2AD2)
 *  - Cycling Power Measurement       (service 0x1818, characteristic 0x2A63)
 *  - CSC Measurement (speed/cadence) (service 0x1816, characteristic 0x2A5B)
 */

/** Values reported by the bike. A field is only set when the packet contained it. */
export interface BikeSample {
  speedKmh?: number;
  cadenceRpm?: number;
  powerW?: number;
  /** Cumulative distance since the bike's own workout started, metres. */
  totalDistanceM?: number;
  /** Cumulative energy since the bike's own workout started, kcal. */
  totalEnergyKcal?: number;
  heartRateBpm?: number;
}

/** Cumulative crank revolutions; event time in 1/1024 s (rolls over at 64 s). */
export interface CrankData {
  revs: number;
  eventTime: number;
}

/** Cumulative wheel revolutions; event time in 1/`timeBase` s. */
export interface WheelData {
  revs: number;
  eventTime: number;
  timeBase: number;
}

export interface CyclingPowerMeasurement {
  powerW: number;
  wheel?: WheelData;
  crank?: CrankData;
}

export interface CscMeasurement {
  wheel?: WheelData;
  crank?: CrankData;
}

/** Sequential little-endian reader that throws on truncated packets. */
class Reader {
  private offset: number;

  constructor(
    private readonly view: DataView,
    start = 0,
  ) {
    this.offset = start;
  }

  private take(bytes: number): number {
    if (this.offset + bytes > this.view.byteLength) throw new RangeError('truncated packet');
    const at = this.offset;
    this.offset += bytes;
    return at;
  }

  u8(): number {
    return this.view.getUint8(this.take(1));
  }
  u16(): number {
    return this.view.getUint16(this.take(2), true);
  }
  s16(): number {
    return this.view.getInt16(this.take(2), true);
  }
  u24(): number {
    const at = this.take(3);
    return this.view.getUint16(at, true) | (this.view.getUint8(at + 2) << 16);
  }
  u32(): number {
    return this.view.getUint32(this.take(4), true);
  }
  skip(bytes: number): void {
    this.take(bytes);
  }
}

const bit = (flags: number, n: number) => (flags & (1 << n)) !== 0;

/**
 * FTMS Indoor Bike Data (0x2AD2).
 *
 * Note the inverted bit 0 ("More Data"): instantaneous speed is present when
 * the bit is CLEAR. Bikes may split their data over several notifications, so
 * callers should merge samples rather than replace them.
 */
export function parseIndoorBikeData(view: DataView): BikeSample {
  const out: BikeSample = {};
  try {
    const r = new Reader(view);
    const flags = r.u16();

    if (!bit(flags, 0)) out.speedKmh = r.u16() / 100; // 0.01 km/h
    if (bit(flags, 1)) r.skip(2); // average speed
    if (bit(flags, 2)) out.cadenceRpm = r.u16() / 2; // 0.5 rpm
    if (bit(flags, 3)) r.skip(2); // average cadence
    if (bit(flags, 4)) out.totalDistanceM = r.u24(); // m
    if (bit(flags, 5)) r.skip(2); // resistance level
    if (bit(flags, 6)) out.powerW = r.s16(); // W
    if (bit(flags, 7)) r.skip(2); // average power
    if (bit(flags, 8)) {
      const total = r.u16(); // kcal
      r.skip(3); // energy per hour (u16) + energy per minute (u8)
      if (total !== 0xffff) out.totalEnergyKcal = total; // 0xFFFF = not available
    }
    if (bit(flags, 9)) {
      const hr = r.u8();
      if (hr > 0) out.heartRateBpm = hr;
    }
    // Remaining fields (MET, elapsed/remaining time) are not used.
  } catch {
    // Truncated packet: keep whatever was parsed before the end.
  }
  return out;
}

/** Cycling Power Measurement (0x2A63). */
export function parseCyclingPower(view: DataView): CyclingPowerMeasurement {
  const r = new Reader(view);
  const flags = r.u16();
  const out: CyclingPowerMeasurement = { powerW: r.s16() };
  try {
    if (bit(flags, 0)) r.skip(1); // pedal power balance
    if (bit(flags, 2)) r.skip(2); // accumulated torque
    if (bit(flags, 4)) out.wheel = { revs: r.u32(), eventTime: r.u16(), timeBase: 2048 };
    if (bit(flags, 5)) out.crank = { revs: r.u16(), eventTime: r.u16() };
  } catch {
    // Truncated optional data: power alone is still useful.
  }
  return out;
}

/** CSC Measurement (0x2A5B). */
export function parseCsc(view: DataView): CscMeasurement {
  const out: CscMeasurement = {};
  try {
    const r = new Reader(view);
    const flags = r.u8();
    if (bit(flags, 0)) out.wheel = { revs: r.u32(), eventTime: r.u16(), timeBase: 1024 };
    if (bit(flags, 1)) out.crank = { revs: r.u16(), eventTime: r.u16() };
  } catch {
    // Truncated packet.
  }
  return out;
}

/** After this long without a new crank/wheel event the value drops to zero. */
const STOP_AFTER_MS = 3000;
const MAX_PLAUSIBLE_RPM = 250;

/** Turns cumulative crank revolution counters into cadence (rpm). */
export class CrankCadence {
  private last?: CrankData;
  private lastEventAt = 0;
  private rpm = 0;

  update(crank: CrankData, now: number): number {
    if (this.last) {
      const dRevs = (crank.revs - this.last.revs + 0x10000) % 0x10000;
      const dTime = (crank.eventTime - this.last.eventTime + 0x10000) % 0x10000;
      if (dRevs > 0 && dTime > 0) {
        const rpm = (dRevs * 60 * 1024) / dTime;
        if (rpm <= MAX_PLAUSIBLE_RPM) this.rpm = rpm;
        this.lastEventAt = now;
      } else if (now - this.lastEventAt > STOP_AFTER_MS) {
        this.rpm = 0;
      }
    } else {
      this.lastEventAt = now;
    }
    this.last = crank;
    return this.rpm;
  }

  reset(): void {
    this.last = undefined;
    this.rpm = 0;
  }
}

/** Turns cumulative (virtual) wheel revolution counters into speed (km/h). */
export class WheelSpeed {
  private last?: WheelData;
  private lastEventAt = 0;
  private kmh = 0;

  /** @param circumferenceM Wheel circumference; 2.105 m is a 700x25c road wheel. */
  constructor(private readonly circumferenceM = 2.105) {}

  update(wheel: WheelData, now: number): number {
    if (this.last) {
      const dRevs = (wheel.revs - this.last.revs + 0x100000000) % 0x100000000;
      const dTime = (wheel.eventTime - this.last.eventTime + 0x10000) % 0x10000;
      if (dRevs > 0 && dTime > 0) {
        const kmh = ((dRevs * this.circumferenceM) / (dTime / wheel.timeBase)) * 3.6;
        if (kmh < 120) this.kmh = kmh;
        this.lastEventAt = now;
      } else if (now - this.lastEventAt > STOP_AFTER_MS) {
        this.kmh = 0;
      }
    } else {
      this.lastEventAt = now;
    }
    this.last = wheel;
    return this.kmh;
  }

  reset(): void {
    this.last = undefined;
    this.kmh = 0;
  }
}

/**
 * Heart Rate Measurement (0x2A37): flags (u8), then the heart rate as u8 or,
 * when flag bit 0 is set, u16. Returns undefined for an empty packet.
 */
export function parseHeartRate(view: DataView): number | undefined {
  try {
    const r = new Reader(view);
    const flags = r.u8();
    return bit(flags, 0) ? r.u16() : r.u8();
  } catch {
    return undefined;
  }
}
