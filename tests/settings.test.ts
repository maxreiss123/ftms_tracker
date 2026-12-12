import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveSettings, type Settings } from '../src/settings';

function memoryStorage(initial?: string) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set('ftms-tracker.settings.v1', initial);
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('settings', () => {
  it('starts with defaults', () => {
    expect(loadSettings(memoryStorage())).toEqual(DEFAULT_SETTINGS);
  });

  it('round-trips saved values', () => {
    const store = memoryStorage();
    const s: Settings = { weightKg: 82.5, ageYears: 51, sex: 'female', calories: 'power', saved: true };
    saveSettings(s, store);
    expect(loadSettings(store)).toEqual(s);
  });

  it('replaces broken or out-of-range values with defaults', () => {
    const store = memoryStorage('{"weightKg":-3,"ageYears":"x","sex":"?","calories":"magic"}');
    expect(loadSettings(store)).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(memoryStorage('not json'))).toEqual(DEFAULT_SETTINGS);
  });
});
