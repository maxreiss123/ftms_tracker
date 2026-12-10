import type { BikeSample } from './ble/parsers';

/** What the UI shows. `null` means "no data from the bike (yet)". */
export interface Metrics {
  powerW: number | null;
  cadenceRpm: number | null;
  speedKmh: number | null;
  /** True when speed is calculated from power because the bike sends none. */
  speedEstimated: boolean;
  caloriesKcal: number;
  /** True when calories come from the bike's own counter. */
  caloriesFromBike: boolean;
  distanceKm: number;
  /** Time spent pedalling; pauses automatically when you stop. */
  movingTimeS: number;
  avgPowerW: number | null;
  heartRateBpm: number | null;
}

/** Physics used to turn watts into a road-equivalent speed on flat ground. */
export interface SpeedModel {
  /** Rider + bike, kg. */
  totalMassKg: number;
  /** Drag area, m² (0.32 ≈ riding on the hoods). */
  cda: number;
  /** Rolling resistance coefficient. */
  crr: number;
  /** kg/m³ at sea level, 15 °C. */
  airDensity: number;
  drivetrainEfficiency: number;
}

export const DEFAULT_SPEED_MODEL: SpeedModel = {
  totalMassKg: 85,
  cda: 0.32,
  crr: 0.005,
  airDensity: 1.225,
  drivetrainEfficiency: 0.97,
};

/**
 * Typical human gross efficiency on a bike: about 24 % of the food energy
 * burned ends up as mechanical work at the pedals. This is the same rule of
 * thumb most cycling apps use, and it makes 1 kJ of work ≈ 1 kcal burned.
 */
export const GROSS_EFFICIENCY = 0.24;
const JOULES_PER_KCAL = 4184;

/** Live values older than this are treated as "stopped". */
export const STALE_MS = 3000;
/** Longest gap that is integrated in one step (guards against app suspension). */
const MAX_STEP_MS = 2000;

/** Flat-road speed for a given power: solves P = v·(Crr·m·g + ½·ρ·CdA·v²). */
export function estimateSpeedKmh(powerW: number, model: SpeedModel = DEFAULT_SPEED_MODEL): number {
  const wheelPower = powerW * model.drivetrainEfficiency;
  if (!(wheelPower > 0)) return 0;
  const a = 0.5 * model.airDensity * model.cda;
  const b = model.crr * model.totalMassKg * 9.81;
  // Depressed cubic v³ + p·v + q = 0 with p > 0 has exactly one real root (Cardano).
  const p = b / a;
  const q = -wheelPower / a;
  const d = Math.sqrt((q * q) / 4 + (p * p * p) / 27);
  const v = Math.cbrt(-q / 2 + d) + Math.cbrt(-q / 2 - d);
  return v * 3.6;
}

export function caloriesFromWork(workJ: number): number {
  return workJ / GROSS_EFFICIENCY / JOULES_PER_KCAL;
}

/**
 * Follows a running total that the bike reports (energy, distance) and counts
 * only what was added since we started listening, so a reset in the app or a
 * reset on the bike's console never makes the number jump.
 */
class CounterDelta {
  private last?: number;
  total = 0;
  /** The bike's counter has gone up at least once, so it is really counting. */
  reporting = false;

  push(value: number): void {
    if (this.last !== undefined && value > this.last) {
      this.total += value - this.last;
      this.reporting = true;
    }
    this.last = value; // a smaller value means the bike restarted its counter
  }

  resetTotal(): void {
    this.total = 0;
  }
}

/** Merges bike samples and integrates time, work, calories and distance. */
export class WorkoutSession {
  private power: number | null = null;
  private cadence: number | null = null;
  private reportedSpeed: number | null = null;
  private speedEverNonZero = false;
  private heartRate: number | null = null;
  private lastSampleAt = -Infinity;
  private lastStepAt: number | null = null;

  private workJ = 0;
  private movingMs = 0;
  private integratedDistanceM = 0;
  private readonly bikeEnergy = new CounterDelta();
  private readonly bikeDistance = new CounterDelta();

  constructor(private readonly speedModel: SpeedModel = DEFAULT_SPEED_MODEL) {}

  /** Feed one (possibly partial) sample; missing fields keep their last value. */
  ingest(sample: BikeSample, now: number): void {
    this.advance(now);
    if (sample.powerW !== undefined) this.power = Math.max(0, sample.powerW);
    if (sample.cadenceRpm !== undefined) this.cadence = sample.cadenceRpm;
    if (sample.speedKmh !== undefined) {
      this.reportedSpeed = sample.speedKmh;
      if (sample.speedKmh > 0) this.speedEverNonZero = true;
    }
    if (sample.heartRateBpm !== undefined) this.heartRate = sample.heartRateBpm;
    if (sample.totalEnergyKcal !== undefined) this.bikeEnergy.push(sample.totalEnergyKcal);
    if (sample.totalDistanceM !== undefined) this.bikeDistance.push(sample.totalDistanceM);
    this.lastSampleAt = now;
  }

  snapshot(now: number): Metrics {
    this.advance(now);
    const live = this.liveValues(now);
    const movingTimeS = this.movingMs / 1000;
    return {
      powerW: live.power,
      cadenceRpm: live.cadence,
      speedKmh: live.speed,
      speedEstimated: live.speedEstimated,
      caloriesKcal: this.bikeEnergy.reporting ? this.bikeEnergy.total : caloriesFromWork(this.workJ),
      caloriesFromBike: this.bikeEnergy.reporting,
      distanceKm:
        (this.bikeDistance.reporting ? this.bikeDistance.total : this.integratedDistanceM) / 1000,
      movingTimeS,
      avgPowerW: this.power === null || movingTimeS < 1 ? null : this.workJ / movingTimeS,
      heartRateBpm: live.fresh ? this.heartRate : null,
    };
  }

  /** Zero the totals (time, calories, distance) but stay connected. */
  reset(now: number): void {
    this.workJ = 0;
    this.movingMs = 0;
    this.integratedDistanceM = 0;
    this.bikeEnergy.resetTotal();
    this.bikeDistance.resetTotal();
    this.lastStepAt = now;
  }

  /** Forget the live values, e.g. after the bike disconnects. Totals are kept. */
  clearLive(): void {
    this.power = null;
    this.cadence = null;
    this.reportedSpeed = null;
    this.heartRate = null;
    this.lastSampleAt = -Infinity;
  }

  private liveValues(now: number) {
    const fresh = now - this.lastSampleAt <= STALE_MS;
    // Stale data means the bike stopped sending: show 0, not the last value.
    const orZero = (v: number | null) => (v === null ? null : fresh ? v : 0);
    const power = orZero(this.power);
    const cadence = orZero(this.cadence);

    // Prefer the bike's speed; some bikes send the field but leave it at 0,
    // so only trust it once it has moved. Otherwise estimate it from power.
    const useReported = this.reportedSpeed !== null && this.speedEverNonZero;
    const speedEstimated = !useReported && power !== null;
    const speed = useReported
      ? orZero(this.reportedSpeed)
      : power !== null
        ? estimateSpeedKmh(power, this.speedModel)
        : null;

    return { fresh, power, cadence, speed, speedEstimated };
  }

  private advance(now: number): void {
    if (this.lastStepAt === null) {
      this.lastStepAt = now;
      return;
    }
    const dtMs = Math.min(now - this.lastStepAt, MAX_STEP_MS);
    this.lastStepAt = now;
    if (dtMs <= 0) return;

    const { power, cadence, speed } = this.liveValues(now);
    const moving = (power ?? 0) > 0 || (cadence ?? 0) > 0 || (speed ?? 0) > 0;
    if (!moving) return;

    const dt = dtMs / 1000;
    this.movingMs += dtMs;
    this.workJ += (power ?? 0) * dt;
    this.integratedDistanceM += ((speed ?? 0) / 3.6) * dt;
  }
}
