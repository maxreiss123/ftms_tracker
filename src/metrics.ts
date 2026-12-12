import type { BikeSample } from './ble/parsers';

/** Where the calorie number comes from. */
export type CalorieSource = 'heart-rate' | 'power' | 'bike';
/** What the user asked for; `auto` picks the best available source. */
export type CaloriePreference = 'auto' | CalorieSource;

export interface Profile {
  weightKg: number;
  ageYears: number;
  sex: 'male' | 'female';
}

export const DEFAULT_PROFILE: Profile = { weightKg: 75, ageYears: 40, sex: 'male' };

/** What the UI shows. `null` means "no data (yet)". */
export interface Metrics {
  powerW: number | null;
  cadenceRpm: number | null;
  speedKmh: number | null;
  /** True when speed is calculated from power because the bike sends none. */
  speedEstimated: boolean;
  caloriesKcal: number;
  /** The source actually used for `caloriesKcal` (null before any data). */
  caloriesSource: CalorieSource | null;
  /** Mechanical work at the pedals, kJ. */
  workKj: number;
  /** Food energy burned for that work (power-based estimate), kcal. */
  powerKcal: number;
  distanceKm: number;
  /** Time spent pedalling; pauses automatically when you stop. */
  movingTimeS: number;
  avgPowerW: number | null;
  heartRateBpm: number | null;
  /** Where the heart rate comes from. */
  heartRateSource: 'sensor' | 'bike' | null;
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

const BIKE_MASS_KG = 10;

export const DEFAULT_SPEED_MODEL: SpeedModel = {
  totalMassKg: DEFAULT_PROFILE.weightKg + BIKE_MASS_KG,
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

/** Live bike values older than this are treated as "stopped". */
export const STALE_MS = 3000;
/** Heart rate older than this is not used. */
const HR_STALE_MS = 5000;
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

/** Food energy burned for a given amount of mechanical work. */
export function caloriesFromWork(workJ: number): number {
  return workJ / GROSS_EFFICIENCY / JOULES_PER_KCAL;
}

/**
 * Energy expenditure from heart rate during exercise, kcal per minute.
 * Keytel et al. (2005), J Sports Sci 23(3):289-297, the kind of estimate
 * sports watches use. Only meaningful while exercising.
 */
export function heartRateKcalPerMin(heartRate: number, profile: Profile): number {
  const { weightKg: w, ageYears: a } = profile;
  const kjPerMin =
    profile.sex === 'female'
      ? -20.4022 + 0.4472 * heartRate - 0.1263 * w + 0.074 * a
      : -55.0969 + 0.6309 * heartRate + 0.1988 * w + 0.2017 * a;
  return Math.max(0, kjPerMin / 4.184);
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

/** Merges bike and heart-rate samples and integrates time, work, calories and distance. */
export class WorkoutSession {
  private power: number | null = null;
  private cadence: number | null = null;
  private reportedSpeed: number | null = null;
  private speedEverNonZero = false;
  private bikeHeartRate: number | null = null;
  private bikeHeartRateAt = -Infinity;
  private sensorHeartRate: number | null = null;
  private sensorHeartRateAt = -Infinity;
  private lastSampleAt = -Infinity;
  private lastStepAt: number | null = null;

  private workJ = 0;
  private movingMs = 0;
  private integratedDistanceM = 0;
  /** Heart-rate calories; steps without a heart rate fall back to power. */
  private heartRateKcal = 0;
  private heartRateUsed = false;
  private readonly bikeEnergy = new CounterDelta();
  private readonly bikeDistance = new CounterDelta();

  private profile: Profile = DEFAULT_PROFILE;
  private speedModel: SpeedModel = DEFAULT_SPEED_MODEL;
  private caloriePreference: CaloriePreference = 'auto';

  constructor(options?: { profile?: Profile; calories?: CaloriePreference }) {
    if (options?.profile) this.setProfile(options.profile);
    if (options?.calories) this.caloriePreference = options.calories;
  }

  setProfile(profile: Profile): void {
    this.profile = profile;
    this.speedModel = { ...DEFAULT_SPEED_MODEL, totalMassKg: profile.weightKg + BIKE_MASS_KG };
  }

  setCaloriePreference(preference: CaloriePreference): void {
    this.caloriePreference = preference;
  }

  /** Feed one (possibly partial) bike sample; missing fields keep their last value. */
  ingest(sample: BikeSample, now: number): void {
    this.advance(now);
    if (sample.powerW !== undefined) this.power = Math.max(0, sample.powerW);
    if (sample.cadenceRpm !== undefined) this.cadence = sample.cadenceRpm;
    if (sample.speedKmh !== undefined) {
      this.reportedSpeed = sample.speedKmh;
      if (sample.speedKmh > 0) this.speedEverNonZero = true;
    }
    if (sample.heartRateBpm !== undefined) {
      this.bikeHeartRate = sample.heartRateBpm;
      this.bikeHeartRateAt = now;
    }
    if (sample.totalEnergyKcal !== undefined) this.bikeEnergy.push(sample.totalEnergyKcal);
    if (sample.totalDistanceM !== undefined) this.bikeDistance.push(sample.totalDistanceM);
    this.lastSampleAt = now;
  }

  /** Heart rate from a separate sensor (watch, chest strap). Wins over the bike's. */
  ingestHeartRate(bpm: number, now: number): void {
    this.advance(now);
    this.sensorHeartRate = bpm > 0 ? bpm : null;
    this.sensorHeartRateAt = now;
  }

  snapshot(now: number): Metrics {
    this.advance(now);
    const live = this.liveValues(now);
    const hr = this.currentHeartRate(now);
    const movingTimeS = this.movingMs / 1000;
    const calories = this.pickCalories();
    return {
      powerW: live.power,
      cadenceRpm: live.cadence,
      speedKmh: live.speed,
      speedEstimated: live.speedEstimated,
      caloriesKcal: calories.kcal,
      caloriesSource: calories.source,
      workKj: this.workJ / 1000,
      powerKcal: caloriesFromWork(this.workJ),
      distanceKm:
        (this.bikeDistance.reporting ? this.bikeDistance.total : this.integratedDistanceM) / 1000,
      movingTimeS,
      avgPowerW: this.power === null || movingTimeS < 1 ? null : this.workJ / movingTimeS,
      heartRateBpm: hr?.bpm ?? null,
      heartRateSource: hr?.source ?? null,
    };
  }

  /** Zero the totals (time, calories, distance) but stay connected. */
  reset(now: number): void {
    this.workJ = 0;
    this.movingMs = 0;
    this.integratedDistanceM = 0;
    this.heartRateKcal = 0;
    this.heartRateUsed = false;
    this.bikeEnergy.resetTotal();
    this.bikeDistance.resetTotal();
    this.lastStepAt = now;
  }

  /** Forget the live bike values, e.g. after the bike disconnects. Totals are kept. */
  clearLive(): void {
    this.power = null;
    this.cadence = null;
    this.reportedSpeed = null;
    this.bikeHeartRate = null;
    this.lastSampleAt = -Infinity;
  }

  /** Forget the sensor heart rate, e.g. after the watch disconnects. */
  clearHeartRate(): void {
    this.sensorHeartRate = null;
    this.sensorHeartRateAt = -Infinity;
  }

  private pickCalories(): { kcal: number; source: CalorieSource | null } {
    const fromPower = { kcal: caloriesFromWork(this.workJ), source: 'power' as const };
    const hasPower = this.power !== null || this.workJ > 0;
    switch (this.caloriePreference) {
      case 'bike':
        if (this.bikeEnergy.reporting) return { kcal: this.bikeEnergy.total, source: 'bike' };
        break;
      case 'power':
        break;
      default: // 'auto' and 'heart-rate'
        if (this.heartRateUsed) return { kcal: this.heartRateKcal, source: 'heart-rate' };
        // A bike's own counter is only the last resort: some report the
        // mechanical work in kcal, about a quarter of what the body burns.
        if (!hasPower && this.bikeEnergy.reporting) {
          return { kcal: this.bikeEnergy.total, source: 'bike' };
        }
    }
    return hasPower ? fromPower : { kcal: 0, source: null };
  }

  private currentHeartRate(now: number): { bpm: number; source: 'sensor' | 'bike' } | null {
    if (this.sensorHeartRate !== null && now - this.sensorHeartRateAt <= HR_STALE_MS) {
      return { bpm: this.sensorHeartRate, source: 'sensor' };
    }
    if (this.bikeHeartRate !== null && now - this.bikeHeartRateAt <= HR_STALE_MS) {
      return { bpm: this.bikeHeartRate, source: 'bike' };
    }
    return null;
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

    return { power, cadence, speed, speedEstimated };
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
    const stepWorkJ = (power ?? 0) * dt;
    this.movingMs += dtMs;
    this.workJ += stepWorkJ;
    this.integratedDistanceM += ((speed ?? 0) / 3.6) * dt;

    const hr = this.currentHeartRate(now);
    if (hr) {
      this.heartRateKcal += heartRateKcalPerMin(hr.bpm, this.profile) * (dt / 60);
      this.heartRateUsed = true;
    } else {
      this.heartRateKcal += caloriesFromWork(stepWorkJ);
    }
  }
}
