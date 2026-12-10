import { describe, expect, it } from 'vitest';
import { WorkoutSession, caloriesFromWork, estimateSpeedKmh } from '../src/metrics';

/** Feeds `seconds` of 1 Hz samples starting at `start` ms; returns the end time. */
function ride(
  s: WorkoutSession,
  start: number,
  seconds: number,
  sample: Parameters<WorkoutSession['ingest']>[0] | ((i: number) => Parameters<WorkoutSession['ingest']>[0]),
): number {
  for (let i = 0; i <= seconds; i++) {
    s.ingest(typeof sample === 'function' ? sample(i) : sample, start + i * 1000);
  }
  return start + seconds * 1000;
}

describe('estimateSpeedKmh', () => {
  it('gives plausible flat-road speeds', () => {
    expect(estimateSpeedKmh(0)).toBe(0);
    expect(estimateSpeedKmh(100)).toBeGreaterThan(22);
    expect(estimateSpeedKmh(100)).toBeLessThan(28);
    expect(estimateSpeedKmh(200)).toBeGreaterThan(29);
    expect(estimateSpeedKmh(200)).toBeLessThan(35);
  });

  it('satisfies the power balance it solves', () => {
    const v = estimateSpeedKmh(250) / 3.6;
    const wheelPower = v * (0.005 * 85 * 9.81 + 0.5 * 1.225 * 0.32 * v * v);
    expect(wheelPower).toBeCloseTo(250 * 0.97, 6);
  });

  it('increases with power', () => {
    expect(estimateSpeedKmh(300)).toBeGreaterThan(estimateSpeedKmh(299));
  });
});

describe('caloriesFromWork', () => {
  it('is about 1 kcal per kJ of work', () => {
    expect(caloriesFromWork(100_000)).toBeCloseTo(99.6, 1);
  });
});

describe('WorkoutSession', () => {
  it('shows dashes before any data', () => {
    const m = new WorkoutSession().snapshot(0);
    expect(m.powerW).toBeNull();
    expect(m.cadenceRpm).toBeNull();
    expect(m.speedKmh).toBeNull();
    expect(m.caloriesKcal).toBe(0);
    expect(m.movingTimeS).toBe(0);
  });

  it('integrates time, work and distance while pedalling', () => {
    const s = new WorkoutSession();
    const end = ride(s, 0, 60, { powerW: 200, cadenceRpm: 90, speedKmh: 30 });
    const m = s.snapshot(end);
    expect(m.movingTimeS).toBeCloseTo(60);
    expect(m.powerW).toBe(200);
    expect(m.cadenceRpm).toBe(90);
    expect(m.speedKmh).toBe(30);
    expect(m.speedEstimated).toBe(false);
    expect(m.avgPowerW).toBeCloseTo(200);
    expect(m.caloriesKcal).toBeCloseTo(caloriesFromWork(200 * 60));
    expect(m.caloriesFromBike).toBe(false);
    expect(m.distanceKm).toBeCloseTo(0.5); // 30 km/h for 1 minute
  });

  it('merges partial packets instead of dropping fields', () => {
    const s = new WorkoutSession();
    s.ingest({ powerW: 150 }, 0);
    s.ingest({ cadenceRpm: 85, speedKmh: 27 }, 500);
    const m = s.snapshot(600);
    expect(m).toMatchObject({ powerW: 150, cadenceRpm: 85, speedKmh: 27 });
  });

  it('estimates speed from power when the bike sends none, or only zeros', () => {
    const s = new WorkoutSession();
    ride(s, 0, 5, { powerW: 200, cadenceRpm: 90, speedKmh: 0 });
    const m = s.snapshot(5000);
    expect(m.speedEstimated).toBe(true);
    expect(m.speedKmh).toBeCloseTo(estimateSpeedKmh(200));
  });

  it('pauses the timer when pedalling stops and shows zeros for stale data', () => {
    const s = new WorkoutSession();
    let t = ride(s, 0, 30, { powerW: 180, cadenceRpm: 80 });
    t = ride(s, t + 1000, 30, { powerW: 0, cadenceRpm: 0 });
    const m = s.snapshot(t);
    expect(m.movingTimeS).toBeCloseTo(31, 0);

    // Bike goes silent: after the stale window values read 0 and time stops.
    const later = s.snapshot(t + 10_000);
    expect(later.powerW).toBe(0);
    expect(later.movingTimeS).toBeCloseTo(m.movingTimeS, 0);
  });

  it('uses the bike calorie counter once it is counting, ignoring earlier totals', () => {
    const s = new WorkoutSession();
    ride(s, 0, 10, (i) => ({ powerW: 200, totalEnergyKcal: 500 + Math.floor(i / 2) }));
    const m = s.snapshot(10_000);
    expect(m.caloriesFromBike).toBe(true);
    expect(m.caloriesKcal).toBe(5);
  });

  it('survives the bike resetting its own counters', () => {
    const s = new WorkoutSession();
    s.ingest({ totalEnergyKcal: 40, totalDistanceM: 3000, powerW: 100 }, 0);
    s.ingest({ totalEnergyKcal: 42, totalDistanceM: 3100, powerW: 100 }, 1000);
    s.ingest({ totalEnergyKcal: 0, totalDistanceM: 0, powerW: 100 }, 2000); // console reset
    s.ingest({ totalEnergyKcal: 3, totalDistanceM: 50, powerW: 100 }, 3000);
    const m = s.snapshot(3000);
    expect(m.caloriesKcal).toBe(5);
    expect(m.distanceKm).toBeCloseTo(0.15);
  });

  it('reset zeroes totals but keeps live values', () => {
    const s = new WorkoutSession();
    const t = ride(s, 0, 20, (i) => ({ powerW: 220, cadenceRpm: 92, totalEnergyKcal: i }));
    s.reset(t);
    const m = s.snapshot(t);
    expect(m.movingTimeS).toBe(0);
    expect(m.caloriesKcal).toBe(0);
    expect(m.distanceKm).toBe(0);
    expect(m.powerW).toBe(220);

    s.ingest({ powerW: 220, cadenceRpm: 92, totalEnergyKcal: 23 }, t + 1000);
    expect(s.snapshot(t + 1000).caloriesKcal).toBe(3);
  });

  it('does not count a long gap (app in background) as riding time', () => {
    const s = new WorkoutSession();
    s.ingest({ powerW: 200, cadenceRpm: 90 }, 0);
    s.ingest({ powerW: 200, cadenceRpm: 90 }, 60_000);
    expect(s.snapshot(60_000).movingTimeS).toBeLessThanOrEqual(2);
  });
});
