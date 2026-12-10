import './styles.css';
import { Capacitor } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';
import {
  BikeConnection,
  BluetoothOffError,
  UserCancelledError,
  bluetoothAvailable,
  type ConnectionState,
  type DataSource,
} from './ble/bike';
import type { BikeSample } from './ble/parsers';
import { DemoBike } from './demo';
import { WorkoutSession, type Metrics } from './metrics';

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
  showAll: $<HTMLButtonElement>('show-all'),
  demo: $<HTMLButtonElement>('demo'),
  notice: $('notice'),
  noticeText: $('notice-text'),
  noticeClose: $<HTMLButtonElement>('notice-close'),
  power: $('power'),
  powerSub: $('power-sub'),
  cadence: $('cadence'),
  speed: $('speed'),
  speedSub: $('speed-sub'),
  calories: $('calories'),
  caloriesSub: $('calories-sub'),
  time: $('time'),
  distance: $('distance'),
  avgPower: $('avg-power'),
  hrWrap: $('hr-wrap'),
  hr: $('hr'),
};

const session = new WorkoutSession();
let state: ConnectionState | 'demo' = 'disconnected';
let maxPower = 0;

const onSample = (sample: BikeSample) => {
  session.ingest(sample, Date.now());
  if (sample.powerW !== undefined) maxPower = Math.max(maxPower, sample.powerW);
};

const bike = new BikeConnection({
  onSample,
  onState: (next, detail) => setState(next, detail),
  onError: (message) => showNotice(message),
});

const demo = new DemoBike(onSample);

// ---------- rendering ----------

const dash = '–';
const NBSP = '\u00a0'; // keeps empty captions from collapsing
const fmtInt = (v: number | null) => (v === null ? dash : String(Math.round(v)));
const fmtSpeed = (v: number | null) => (v === null ? dash : v.toFixed(1));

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
  setText(ui.caloriesSub, kcal > 0 ? (m.caloriesFromBike ? 'from bike' : 'from power') : NBSP);
  setText(ui.time, fmtDuration(m.movingTimeS));
  setText(ui.distance, m.distanceKm.toFixed(2));
  setText(ui.avgPower, fmtInt(m.avgPowerW));
  ui.hrWrap.hidden = m.heartRateBpm === null;
  if (m.heartRateBpm !== null) setText(ui.hr, String(m.heartRateBpm));
}

setInterval(() => render(session.snapshot(Date.now())), 250);
render(session.snapshot(Date.now()));

// ---------- connection state ----------

function setState(next: ConnectionState | 'demo', detail?: { name?: string; sources?: DataSource[] }): void {
  state = next;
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

  if (next === 'disconnected') {
    session.clearLive();
    render(session.snapshot(Date.now()));
  }
  if (next === 'connected') hideNotice();
  void setAwake(live || next === 'demo');
}

async function connect(showAll: boolean): Promise<void> {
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
    showNotice(friendlyError(err));
  }
}

function stopDemo(): void {
  demo.stop();
  setState('disconnected');
}

ui.connect.addEventListener('click', () => {
  if (state === 'connected' || state === 'reconnecting') void bike.disconnect();
  else void connect(false);
});

ui.showAll.addEventListener('click', () => void connect(true));

ui.demo.addEventListener('click', () => {
  if (demo.running) {
    stopDemo();
    return;
  }
  hideNotice();
  demo.start();
  setState('demo');
});

ui.reset.addEventListener('click', () => {
  const m = session.snapshot(Date.now());
  const hasData = m.movingTimeS > 0 || m.caloriesKcal > 0;
  if (hasData && !window.confirm('Reset time, distance and calories to zero?')) return;
  session.reset(Date.now());
  maxPower = 0;
  render(session.snapshot(Date.now()));
});

// ---------- notices & errors ----------

function showNotice(message: string): void {
  ui.noticeText.textContent = message;
  ui.notice.hidden = false;
}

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
    ? 'Safari on iPad/iPhone cannot use Bluetooth. Install the FTMS Tracker app, or open this page in the free "Bluefy" browser from the App Store.'
    : 'This browser cannot use Bluetooth. Please use Chrome or Edge, or install the FTMS Tracker app.';
}

const BLUETOOTH_OFF = 'Bluetooth is turned off. Turn it on and try again.';

function friendlyError(err: unknown): string {
  if (err instanceof BluetoothOffError) return BLUETOOTH_OFF;
  const message = err instanceof Error ? err.message : String(err);
  if (/disabled|powered off|not enabled|radio/i.test(message)) return BLUETOOTH_OFF;
  if (/permission|denied|unauthori[sz]ed/i.test(message))
    return 'Bluetooth permission was denied. Allow Bluetooth (Nearby devices) for this app in your device settings.';
  if (/no device found/i.test(message))
    return 'No bike found. Pedal a few strokes to wake the console, close other apps connected to the bike (Zwift, Matrix app…), then try again.';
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
