import './styles.css';
import { Capacitor } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { createBikeLink } from './ble/bike';
import { createHeartRateLink } from './ble/heartrate';
import {
  BluetoothOffError,
  UserCancelledError,
  bluetoothAvailable,
  type ConnectionState,
} from './ble/link';
import type { BikeSample } from './ble/parsers';
import { DemoBike } from './demo';
import { WorkoutSession, type CaloriePreference, type CalorieSource, type Metrics } from './metrics';
import { loadSettings, saveSettings, type Settings } from './settings';

function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
}

const ui = {
  status: $('status'),
  statusText: $('status-text'),
  connect: $<HTMLButtonElement>('connect'),
  reset: $<HTMLButtonElement>('reset'),
  settings: $<HTMLButtonElement>('settings'),
  showAll: $<HTMLButtonElement>('show-all'),
  demo: $<HTMLButtonElement>('demo'),
  notice: $('notice'),
  noticeText: $('notice-text'),
  noticeAction: $<HTMLButtonElement>('notice-action'),
  noticeClose: $<HTMLButtonElement>('notice-close'),
  power: $('power'),
  powerSub: $('power-sub'),
  cadence: $('cadence'),
  speed: $('speed'),
  speedSub: $('speed-sub'),
  calories: $('calories'),
  caloriesSub: $('calories-sub'),
  hr: $('hr'),
  hrSub: $('hr-sub'),
  hrConnect: $<HTMLButtonElement>('hr-connect'),
  time: $('time'),
  distance: $('distance'),
  avgPower: $('avg-power'),
  powerKcal: $('power-kcal'),
  dialog: $<HTMLDialogElement>('settings-dialog'),
  form: $<HTMLFormElement>('settings-form'),
  settingsCancel: $<HTMLButtonElement>('settings-cancel'),
};

let settings: Settings = loadSettings();
const session = new WorkoutSession({ profile: settings, calories: settings.calories });
let bikeState: ConnectionState | 'demo' = 'disconnected';
let hrState: ConnectionState = 'disconnected';
let maxPower = 0;

const onSample = (sample: BikeSample) => {
  session.ingest(sample, Date.now());
  if (sample.powerW !== undefined) maxPower = Math.max(maxPower, sample.powerW);
};

const bike = createBikeLink({
  onSample,
  onState: (next, detail) => setBikeState(next, detail),
  onError: (message) => showNotice(message),
});

const heartRate = createHeartRateLink({
  onHeartRate: (bpm) => session.ingestHeartRate(bpm, Date.now()),
  onState: (next) => setHrState(next),
  onError: (message) => showNotice(message),
});

const demo = new DemoBike(onSample);

// ---------- rendering ----------

const dash = '–';
const NBSP = ' '; // keeps empty captions from collapsing
const fmtInt = (v: number | null) => (v === null ? dash : String(Math.round(v)));
const fmtSpeed = (v: number | null) => (v === null ? dash : v.toFixed(1));

const CALORIE_LABEL: Record<CalorieSource, string> = {
  'heart-rate': 'from heart rate',
  power: 'from power',
  bike: 'from bike console',
};

function fmtDuration(totalSeconds: number): string {
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function setText(el: HTMLElement, text: string): void {
  if (el.textContent !== text) el.textContent = text;
}

function render(m: Metrics): void {
  setText(ui.power, fmtInt(m.powerW));
  setText(ui.powerSub, maxPower > 0 ? `max ${Math.round(maxPower)} W` : NBSP);
  setText(ui.cadence, fmtInt(m.cadenceRpm));
  setText(ui.speed, fmtSpeed(m.speedKmh));
  setText(ui.speedSub, m.speedKmh !== null && m.speedEstimated ? 'estimated from power' : NBSP);
  const kcal = Math.floor(m.caloriesKcal);
  setText(ui.calories, String(kcal));
  setText(ui.caloriesSub, kcal > 0 && m.caloriesSource ? CALORIE_LABEL[m.caloriesSource] : NBSP);
  setText(ui.hr, fmtInt(m.heartRateBpm));
  renderHeartRateCaption(m);
  setText(ui.time, fmtDuration(m.movingTimeS));
  setText(ui.distance, m.distanceKm.toFixed(2));
  setText(ui.avgPower, fmtInt(m.avgPowerW));
  setText(ui.powerKcal, String(Math.floor(m.powerKcal)));
}

function renderHeartRateCaption(m: Metrics): void {
  const name = heartRate.deviceName || 'sensor';
  let caption = '';
  let button: string | null = 'Connect';
  let quiet = false;
  if (hrState === 'connected') {
    caption = name;
    button = '✕';
    quiet = true;
  } else if (hrState === 'connecting' || hrState === 'reconnecting') {
    caption = hrState === 'connecting' ? 'Connecting…' : 'Reconnecting…';
    button = null;
  } else if (m.heartRateSource === 'bike') {
    caption = bikeState === 'demo' ? 'demo' : 'via bike';
  }
  setText(ui.hrSub, caption);
  ui.hrConnect.hidden = button === null;
  if (button !== null) setText(ui.hrConnect, button);
  ui.hrConnect.classList.toggle('quiet', quiet);
  ui.hrConnect.setAttribute('aria-label', quiet ? `Disconnect ${name}` : 'Connect heart rate sensor');
}

setInterval(() => render(session.snapshot(Date.now())), 250);
render(session.snapshot(Date.now()));

// ---------- bike connection ----------

function setBikeState(next: ConnectionState | 'demo', detail?: { name?: string; sources?: string[] }): void {
  bikeState = next;
  ui.status.dataset.state = next;
  const name = detail?.name || bike.deviceName || 'bike';
  const text: Record<typeof next, string> = {
    disconnected: 'Not connected',
    connecting: `Connecting to ${name}…`,
    reconnecting: `Connection lost, reconnecting to ${name}…`,
    connected: `${name}${detail?.sources ? ` · ${detail.sources.join(' + ')}` : ''}`,
    demo: 'Demo ride',
  };
  setText(ui.statusText, text[next]);

  const busy = next === 'connecting';
  const live = next === 'connected' || next === 'reconnecting';
  ui.connect.disabled = busy;
  ui.connect.textContent = busy ? 'Connecting…' : live ? 'Disconnect' : 'Connect bike';
  ui.connect.classList.toggle('danger', live);
  ui.showAll.disabled = busy || live;
  ui.demo.textContent = next === 'demo' ? 'Stop demo' : 'Try demo';
  ui.demo.disabled = busy || live;

  if (next === 'disconnected') session.clearLive();
  if (next === 'connected') hideNotice();
  render(session.snapshot(Date.now()));
  void setAwake(live || next === 'demo');
}

async function connectBike(showAll: boolean): Promise<void> {
  hideNotice();
  if (!bluetoothAvailable()) {
    showNotice(noBluetoothMessage());
    return;
  }
  if (demo.running) stopDemo();
  try {
    await bike.pickAndConnect(showAll);
  } catch (err) {
    if (err instanceof UserCancelledError) return;
    showNotice(friendlyError(err, 'bike'));
  }
}

function stopDemo(): void {
  demo.stop();
  setBikeState('disconnected');
}

ui.connect.addEventListener('click', () => {
  if (bikeState === 'connected' || bikeState === 'reconnecting') void bike.disconnect();
  else void connectBike(false);
});

ui.showAll.addEventListener('click', () => void connectBike(true));

ui.demo.addEventListener('click', () => {
  if (demo.running) {
    stopDemo();
    return;
  }
  hideNotice();
  demo.start();
  setBikeState('demo');
});

ui.reset.addEventListener('click', () => {
  const m = session.snapshot(Date.now());
  const hasData = m.movingTimeS > 0 || m.caloriesKcal > 0;
  if (hasData && !window.confirm('Reset time, distance and calories to zero?')) return;
  session.reset(Date.now());
  maxPower = 0;
  render(session.snapshot(Date.now()));
});

// ---------- heart rate connection ----------

function setHrState(next: ConnectionState): void {
  hrState = next;
  if (next === 'disconnected') session.clearHeartRate();
  if (next === 'connected') {
    hideNotice();
    if (!settings.saved && settings.calories !== 'power' && settings.calories !== 'bike') {
      showNotice('Heart-rate calories depend on your weight, age and sex. Set them in Settings (⚙).');
    }
  }
  render(session.snapshot(Date.now()));
}

async function connectHeartRate(showAll: boolean): Promise<void> {
  hideNotice();
  if (!bluetoothAvailable()) {
    showNotice(noBluetoothMessage());
    return;
  }
  try {
    await heartRate.pickAndConnect(showAll);
  } catch (err) {
    const notFound = err instanceof UserCancelledError || /no device found/i.test(String(err));
    if (notFound && !showAll) {
      // Some watches don't announce the heart-rate service while scanning.
      showNotice(
        'Watch not in the list? First start Settings → HR Data Broadcasts on the watch. ' +
          'If it still does not appear, list every Bluetooth device and pick the watch by name.',
        { label: 'Show all devices', run: () => void connectHeartRate(true) },
      );
      return;
    }
    if (err instanceof UserCancelledError) return;
    showNotice(friendlyError(err, 'heart-rate'));
  }
}

ui.hrConnect.addEventListener('click', () => {
  if (hrState === 'connected') void heartRate.disconnect();
  else void connectHeartRate(false);
});

// ---------- settings ----------

function openSettings(): void {
  const f = ui.form.elements;
  (f.namedItem('weightKg') as HTMLInputElement).value = String(settings.weightKg);
  (f.namedItem('ageYears') as HTMLInputElement).value = String(settings.ageYears);
  for (const radio of ui.form.querySelectorAll<HTMLInputElement>('input[name="sex"]')) {
    radio.checked = radio.value === settings.sex;
  }
  (f.namedItem('calories') as HTMLSelectElement).value = settings.calories;
  ui.dialog.showModal();
}

ui.settings.addEventListener('click', openSettings);
ui.settingsCancel.addEventListener('click', () => ui.dialog.close());

ui.form.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(ui.form);
  settings = {
    weightKg: Number(data.get('weightKg')),
    ageYears: Number(data.get('ageYears')),
    sex: data.get('sex') === 'female' ? 'female' : 'male',
    calories: (data.get('calories') as CaloriePreference) || 'auto',
    saved: true,
  };
  saveSettings(settings);
  session.setProfile(settings);
  session.setCaloriePreference(settings.calories);
  ui.dialog.close();
  render(session.snapshot(Date.now()));
});

// ---------- notices & errors ----------

let noticeActionHandler: (() => void) | null = null;

function showNotice(message: string, action?: { label: string; run: () => void }): void {
  ui.noticeText.textContent = message;
  noticeActionHandler = action?.run ?? null;
  ui.noticeAction.hidden = !action;
  if (action) ui.noticeAction.textContent = action.label;
  ui.notice.hidden = false;
}

ui.noticeAction.addEventListener('click', () => {
  const run = noticeActionHandler;
  hideNotice();
  run?.();
});

function hideNotice(): void {
  ui.notice.hidden = true;
}

ui.noticeClose.addEventListener('click', hideNotice);

function isAppleMobile(): boolean {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac; touch support gives it away.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

function noBluetoothMessage(): string {
  if (Capacitor.isNativePlatform()) return 'This device does not support Bluetooth LE.';
  return isAppleMobile()
    ? 'Safari on iPad/iPhone cannot use Bluetooth. Open this page in the free "Bluefy" browser from the App Store, or install the FTMS Tracker app.'
    : 'This browser cannot use Bluetooth. Please use Chrome or Edge, or install the FTMS Tracker app.';
}

const BLUETOOTH_OFF = 'Bluetooth is turned off. Turn it on and try again.';

function friendlyError(err: unknown, what: 'bike' | 'heart-rate'): string {
  if (err instanceof BluetoothOffError) return BLUETOOTH_OFF;
  const message = err instanceof Error ? err.message : String(err);
  if (/disabled|powered off|not enabled|radio/i.test(message)) return BLUETOOTH_OFF;
  if (/permission|denied|unauthori[sz]ed/i.test(message))
    return 'Bluetooth permission was denied. Allow Bluetooth (Nearby devices) for this app in your device settings.';
  if (/no device found/i.test(message)) {
    return what === 'bike'
      ? 'No bike found. Pedal a few strokes to wake the console, close other apps connected to the bike (Zwift, Matrix app…), then try again.'
      : 'No heart rate sensor found. On a Huawei watch, open Settings → HR Data Broadcasts first. A chest strap switches on when you wear it.';
  }
  if (/unsupported|not available|not supported/i.test(message)) return noBluetoothMessage();
  return `Could not connect: ${message}`;
}

if (!bluetoothAvailable()) showNotice(noBluetoothMessage());

// ---------- keep the screen on while riding ----------

let wantAwake = false;

async function setAwake(on: boolean): Promise<void> {
  wantAwake = on;
  try {
    if (on) await KeepAwake.keepAwake();
    else await KeepAwake.allowSleep();
  } catch {
    // Not supported (e.g. older browsers): the screen may dim, nothing else breaks.
  }
}

// Browsers drop the wake lock when the page is hidden; take it again on return.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wantAwake) void setAwake(true);
});

// ---------- offline support for the web version ----------

if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
