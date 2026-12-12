import { DEFAULT_PROFILE, type CaloriePreference, type Profile } from './metrics';

export interface Settings extends Profile {
  calories: CaloriePreference;
  /** False until the user has saved the settings dialog once. */
  saved: boolean;
}

const KEY = 'ftms-tracker.settings.v1';

export const DEFAULT_SETTINGS: Settings = { ...DEFAULT_PROFILE, calories: 'auto', saved: false };

const inRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Reads settings from local storage, ignoring anything malformed. */
export function loadSettings(storage: Pick<Storage, 'getItem'> = localStorage): Settings {
  try {
    const raw = JSON.parse(storage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS };
    return {
      weightKg: inRange(raw.weightKg, 25, 250) ? raw.weightKg : DEFAULT_SETTINGS.weightKg,
      ageYears: inRange(raw.ageYears, 10, 100) ? raw.ageYears : DEFAULT_SETTINGS.ageYears,
      sex: raw.sex === 'female' ? 'female' : 'male',
      calories: (['auto', 'heart-rate', 'power', 'bike'] as const).includes(raw.calories as CaloriePreference)
        ? (raw.calories as CaloriePreference)
        : 'auto',
      saved: raw.saved === true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings, storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage full or disabled: settings just won't persist.
  }
}
