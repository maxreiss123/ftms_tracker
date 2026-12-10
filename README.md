# FTMS Tracker

A simple full-screen dashboard for your indoor bike (built with a Matrix indoor
cycle in mind). It connects over Bluetooth and shows, in big numbers you can
read while riding:

| Power | Cadence | Speed | Calories |
| ----- | ------- | ----- | -------- |
| W     | rpm     | km/h  | kcal     |

…plus riding time, distance, average and max power. The screen stays on while
you ride, and the timer pauses by itself when you stop pedalling.

The same code runs as:

- a native **Android** app (APK),
- a native **iPad / iPhone** app,
- a **web app** you can install from the browser (Android Chrome, desktop Chrome/Edge).

## Which bikes work?

Any bike or trainer that sends data over Bluetooth using one of the standard
fitness profiles:

1. **FTMS – Fitness Machine Service** (preferred; used by Matrix and most smart bikes),
2. **Cycling Power**, optionally with **Speed & Cadence**.

When the bike doesn't send speed, the app calculates a road-equivalent speed
from your power (like Zwift does) and labels it *estimated from power*.
Calories come from the bike's own counter when it has one. Otherwise they are
calculated from your power output.

> Bluetooth bikes usually accept **one connection at a time**. Close the
> Matrix app, Zwift, Kinomap etc. before connecting, and pedal a few strokes
> so the console wakes up and starts advertising.

## Install on Android

**Option A – the app (APK)**

1. Open the repository's **Actions** tab → latest *Build apps* run →
   download **ftms-tracker-android** (it's a zip with `ftms-tracker.apk` inside).
   If a release exists, you can also grab `ftms-tracker.apk` from **Releases**.
2. Open the APK on your phone/tablet and allow *Install unknown apps* when asked.
3. Start the app, tap **Connect bike**, allow *Nearby devices*, pick your bike.

**Option B – web app (no install file needed)**

Once GitHub Pages is enabled (see [Web version](#web-version)), open the page
in **Chrome** and choose **⋮ → Install app / Add to Home screen**.

## Install on iPad (or iPhone)

Apple doesn't let browsers like Safari talk to Bluetooth devices, so on iPad
you need either the native app or a Bluetooth-capable browser.

**Option A – build with Xcode (needs a Mac)**

```bash
npm install
npm run ios          # builds the web part, syncs, opens Xcode
```

In Xcode: select the **App** target → *Signing & Capabilities* → choose your
team (a free Apple ID works). If Xcode says the bundle id is taken, change
`io.github.maxreiss123.ftmstracker` to something unique. Plug in the iPad,
select it as the run destination and press ▶. On the iPad, trust the developer
under *Settings → General → VPN & Device Management*.
With a free Apple ID the app has to be re-installed every 7 days; a paid
developer account removes that limit.

**Option B – sideload the ready-made IPA (Windows or Mac, no Xcode)**

Download **ftms-tracker-ios** from the latest *Build apps* run (or
`ftms-tracker-unsigned.ipa` from **Releases**) and install it with a sideloading
tool such as **Sideloadly** or **AltStore** using your Apple ID. The same 7-day
limit applies to free Apple IDs.

**Option C – no install at all**

Install the free **Bluefy – Web BLE Browser** from the App Store and open the
web version's URL in it.

## Web version

`.github/workflows/pages.yml` publishes the web app to GitHub Pages on every
push to `main`. Turn it on once under **Settings → Pages → Build and
deployment → Source: GitHub Actions**. The app will then be at
`https://<your-user>.github.io/ftms_tracker/`.

Web Bluetooth works in Chrome/Edge on Android, Windows, macOS, Linux and
ChromeOS, but not in Safari or Firefox.

## Using it

- **Connect bike**: opens the device list, filtered to fitness devices.
- **Bike not listed? Show all devices**: for bikes that don't advertise their
  fitness service; pick the bike by name.
- **Reset**: sets time, distance and calories back to zero (stays connected).
- **Try demo**: a simulated interval ride, to try the app without the bike.
- If the connection drops, the app reconnects by itself.

### How the numbers are calculated

| Value    | Source |
| -------- | ------ |
| Power    | Bike (FTMS or Cycling Power). |
| Cadence  | Bike (FTMS), or from crank revolutions (Cycling Power / Speed & Cadence). |
| Speed    | Bike if it reports a real speed. Otherwise estimated from power for a flat road: 85 kg rider + bike, CdA 0.32 m², Crr 0.005. |
| Calories | Bike's energy counter if it counts. Otherwise mechanical work ÷ 24 % muscle efficiency (≈ 1 kcal per kJ). |
| Distance | Bike's distance counter if it counts, otherwise speed × time. |
| Time     | Counts only while you pedal. |

## Development

Requires Node.js 22+.

```bash
npm install
npm run dev        # http://localhost:5173 (Web Bluetooth works on localhost)
npm test           # unit tests for the Bluetooth parsers and workout maths
npm run build      # production web build in dist/
npm run android    # build + open in Android Studio
npm run ios        # build + open in Xcode (macOS)
```

After changing web code, run `npx cap sync` before building the native apps.
`npm run android` and `npm run ios` do this for you.

```
src/
  ble/parsers.ts   FTMS Indoor Bike Data, Cycling Power and CSC packet parsers
  ble/bike.ts      Scanning, connecting, notifications, auto-reconnect
  metrics.ts       Merges samples; time, calories, distance, speed estimate
  demo.ts          Simulated bike for the demo mode
  main.ts          UI
tests/             Vitest unit tests
android/ ios/      Capacitor native projects
```

### Continuous integration

`.github/workflows/build.yml` runs on every push. It runs the tests, builds
the Android APK and an unsigned iOS IPA, and uploads them as run artifacts.
Pushing a tag such as `v1.0.0` also attaches both files to a GitHub Release.
