import { describe, expect, it } from 'vitest';
import {
  CrankCadence,
  WheelSpeed,
  parseCsc,
  parseCyclingPower,
  parseHeartRate,
  parseIndoorBikeData,
} from '../src/ble/parsers';
import { encodeIndoorBikeData } from '../src/demo';

const bytes = (...b: number[]) => new DataView(new Uint8Array(b).buffer);

describe('parseIndoorBikeData (FTMS 0x2AD2)', () => {
  it('reads speed, cadence and power', () => {
    // flags 0x0044: cadence (bit 2) + power (bit 6); bit 0 clear => speed present
    // speed 2850 => 28.50 km/h, cadence 180 => 90 rpm, power 215 W
    const v = bytes(0x44, 0x00, 0x22, 0x0b, 0xb4, 0x00, 0xd7, 0x00);
    expect(parseIndoorBikeData(v)).toEqual({ speedKmh: 28.5, cadenceRpm: 90, powerW: 215 });
  });

  it('skips speed when the "More Data" bit is set', () => {
    // flags 0x0041: more data + power
    const v = bytes(0x41, 0x00, 0x2c, 0x01);
    expect(parseIndoorBikeData(v)).toEqual({ powerW: 300 });
  });

  it('walks every optional field in order', () => {
    // flags: avg speed(1) cadence(2) avg cadence(3) distance(4) resistance(5)
    //        power(6) avg power(7) energy(8) heart rate(9)
    const flags = 0b11_1111_1110;
    const v = bytes(
      flags & 0xff, flags >> 8,
      0xe8, 0x03, // speed 10.00 km/h
      0x00, 0x00, // avg speed
      0xa0, 0x00, // cadence 80 rpm
      0x00, 0x00, // avg cadence
      0x10, 0x27, 0x00, // distance 10000 m
      0x05, 0x00, // resistance
      0x96, 0x00, // power 150 W
      0x00, 0x00, // avg power
      0x2a, 0x00, 0x00, 0x00, 0x00, // energy 42 kcal (+ per hour, per minute)
      0x8c, // heart rate 140
    );
    expect(parseIndoorBikeData(v)).toEqual({
      speedKmh: 10,
      cadenceRpm: 80,
      totalDistanceM: 10000,
      powerW: 150,
      totalEnergyKcal: 42,
      heartRateBpm: 140,
    });
  });

  it('ignores energy marked "not available"', () => {
    const flags = 1 << 8;
    const v = bytes(flags & 0xff, flags >> 8, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff);
    expect(parseIndoorBikeData(v)).toEqual({ speedKmh: 0 });
  });

  it('keeps fields parsed before a truncated end', () => {
    const v = bytes(0x44, 0x00, 0x22, 0x0b, 0xb4); // cadence cut in half
    expect(parseIndoorBikeData(v)).toEqual({ speedKmh: 28.5 });
  });

  it('round-trips the demo encoder', () => {
    const v = encodeIndoorBikeData({ speedKmh: 31.27, cadenceRpm: 88.5, powerW: 201, totalEnergyKcal: 7 });
    expect(parseIndoorBikeData(v)).toEqual({
      speedKmh: 31.27,
      cadenceRpm: 88.5,
      powerW: 201,
      totalEnergyKcal: 7,
    });
  });
});

describe('parseCyclingPower (0x2A63)', () => {
  it('reads power and crank data after skipped fields', () => {
    // flags: balance(0) + crank(5) = 0x21; power 250; balance byte; crank revs 1000, time 2048
    const v = bytes(0x21, 0x00, 0xfa, 0x00, 0x32, 0xe8, 0x03, 0x00, 0x08);
    expect(parseCyclingPower(v)).toEqual({ powerW: 250, crank: { revs: 1000, eventTime: 2048 } });
  });

  it('reads wheel data with a 1/2048 s time base', () => {
    const v = bytes(0x10, 0x00, 0x64, 0x00, 0x0a, 0x00, 0x00, 0x00, 0x00, 0x10);
    expect(parseCyclingPower(v)).toEqual({
      powerW: 100,
      wheel: { revs: 10, eventTime: 4096, timeBase: 2048 },
    });
  });
});

describe('parseCsc (0x2A5B)', () => {
  it('reads wheel and crank data', () => {
    const v = bytes(0x03, 0x05, 0x00, 0x00, 0x00, 0x00, 0x04, 0x02, 0x00, 0x00, 0x08);
    expect(parseCsc(v)).toEqual({
      wheel: { revs: 5, eventTime: 1024, timeBase: 1024 },
      crank: { revs: 2, eventTime: 2048 },
    });
  });
});

describe('CrankCadence', () => {
  it('computes rpm from revolution deltas, across counter roll-over', () => {
    const c = new CrankCadence();
    expect(c.update({ revs: 65534, eventTime: 65000 }, 0)).toBe(0);
    // 3 revs in 2 s (2048 ticks, rolling over) => 90 rpm
    expect(c.update({ revs: 1, eventTime: (65000 + 2048) % 65536 }, 2000)).toBeCloseTo(90);
  });

  it('holds the value briefly, then drops to zero when pedalling stops', () => {
    const c = new CrankCadence();
    c.update({ revs: 0, eventTime: 0 }, 0);
    expect(c.update({ revs: 1, eventTime: 768 }, 750)).toBeCloseTo(80);
    expect(c.update({ revs: 1, eventTime: 768 }, 1750)).toBeCloseTo(80);
    expect(c.update({ revs: 1, eventTime: 768 }, 4000)).toBe(0);
  });
});

describe('WheelSpeed', () => {
  it('computes km/h from wheel revolutions', () => {
    const w = new WheelSpeed(2.0);
    w.update({ revs: 0, eventTime: 0, timeBase: 1024 }, 0);
    // 5 revs * 2 m in 1 s => 10 m/s => 36 km/h
    expect(w.update({ revs: 5, eventTime: 1024, timeBase: 1024 }, 1000)).toBeCloseTo(36);
  });
});

describe('parseHeartRate (0x2A37)', () => {
  it('reads 8-bit and 16-bit heart rates', () => {
    expect(parseHeartRate(bytes(0x00, 0x48))).toBe(72);
    expect(parseHeartRate(bytes(0x16, 0x8c, 0x20, 0x03))).toBe(140); // with RR interval after it
    expect(parseHeartRate(bytes(0x01, 0x2c, 0x01))).toBe(300);
  });

  it('returns undefined for an empty packet', () => {
    expect(parseHeartRate(bytes())).toBeUndefined();
  });

  it('parses the heart rate the demo bike encodes', () => {
    const v = encodeIndoorBikeData({ speedKmh: 30, cadenceRpm: 90, powerW: 200, heartRateBpm: 151 });
    expect(parseIndoorBikeData(v).heartRateBpm).toBe(151);
  });
});
