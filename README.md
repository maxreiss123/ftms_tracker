# FTMS Tracker

A simple full-screen dashboard for your indoor bike (built with a Matrix indoor
cycle in mind). It connects over Bluetooth and shows, in big numbers you can
read while riding:

| Power | Cadence | Speed | Calories | Heart rate |
| ----- | ------- | ----- | -------- | ---------- |
| W     | rpm     | km/h  | kcal     | bpm        |

…plus riding time, distance, average and max power, and the calories burned
according to your pedal power.
The screen stays on while you ride, and the timer pauses by itself when you
stop pedalling. Heart rate comes from a watch or chest strap (see
[Heart rate](#heart-rate)).

The same code runs as:

- a native **Android** app (APK),
- a native **iPad / iPhone** app,
- a **web app** you can install from the browser (Android Chrome, desktop Chrome/Edge).

## Download

| Device | File | How |
| ------ | ---- | --- |
| Android | [**ftms-tracker.apk**](https://github.com/maxreiss123/ftms_tracker/releases/latest/download/ftms-tracker.apk) | Tap the link on the phone/tablet, open the file, tap **Install**. |
| iPad / iPhone | Web version in the *Bluefy* browser, or [ftms-tracker-unsigned.ipa](https://github.com/maxreiss123/ftms_tracker/releases/latest/download/ftms-tracker-unsigned.ipa) | The IPA can't be installed directly, see [below](#install-on-ipad-or-iphone). |

All versions are on the [Releases page](https://github.com/maxreiss123/ftms_tracker/releases).

## Which bikes work?

Any bike or trainer that sends data over Bluetooth using one of the standard
fitness profiles:

1. **FTMS – Fitness Machine Service** (preferred; used by Matrix and most smart bikes),
2. **Cycling Power**, optionally with **Speed & Cadence**.

When the bike doesn't send speed, the app calculates a road-equivalent speed
from your power (like Zwift does) and labels it *estimated from power*.
Calories are calculated from your heart rate when a sensor is connected,
otherwise from your power output (see [below](#how-the-numbers-are-calculated)).

> Bluetooth bikes usually accept **one connection at a time**. Close the
> Matrix app, Zwift, Kinomap etc. before connecting, and pedal a few strokes
> so the console wakes up and starts advertising.

## Install on Android

**Option A – the app (APK)**

1. On the phone/tablet, open the
   [ftms-tracker.apk download link](https://github.com/maxreiss123/ftms_tracker/releases/latest/download/ftms-tracker.apk).
2. Open the downloaded file. If Android asks, allow your browser to
   *install unknown apps*, then tap **Install**.
3. Start the app, tap **Connect bike**, allow *Nearby devices*, pick your bike.

New versions install over the old one; no need to uninstall first.

**Option B – web app (no install file needed)**

Once GitHub Pages is enabled (see [Web version](#web-version)), open the page
in **Chrome** and choose **⋮ → Install app / Add to Home screen**.

## Install on iPad (or iPhone)

Apple doesn't let browsers like Safari talk to Bluetooth devices, so on iPad
you need either a Bluetooth-capable browser or the native app. Apple also
blocks downloaded app files: an IPA only installs after it has been signed for
your device. Opening the IPA directly, or using an online/on-device signing
service, ends with *"This app cannot be installed because its integrity could
not be verified"*.

**Option A – web version in Bluefy (easiest, no computer)**

Install the free **Bluefy – Web BLE Browser** from the App Store and open the
web version's address in it (see [Web version](#web-version)). Add it to the
home screen from Bluefy's menu if you like.

**Option B – sideload the ready-made IPA (needs a Windows PC or Mac)**

Download
[ftms-tracker-unsigned.ipa](https://github.com/maxreiss123/ftms_tracker/releases/latest/download/ftms-tracker-unsigned.ipa)
on your computer, connect the iPad with a cable and install it with
**Sideloadly** or **AltStore**, signing in with your Apple ID. Then, on the iPad:

1. *Settings → Privacy & Security → Developer Mode* → on (the iPad restarts).
2. *Settings → General → VPN & Device Management* → trust your Apple ID.

With a free Apple ID the app has to be refreshed every 7 days. AltStore does
that by itself while your computer is on the same Wi-Fi.

**Option C – build with Xcode (needs a Mac)**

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
developer account removes that limit (and allows TestFlight).

## Web version

`.github/workflows/pages.yml` publishes the web app to GitHub Pages on every
push to the default branch, once Pages is turned on under **Settings → Pages →
Build and deployment → Source: GitHub Actions** (then run *Deploy web app to
GitHub Pages* once from the Actions tab, or push). The app is then at
`https://maxreiss123.github.io/ftms_tracker/`. While Pages is off, the
workflow just skips.

Web Bluetooth works in Chrome/Edge on Android, Windows, macOS, Linux and
ChromeOS, but not in Safari or Firefox.

## Heart rate

The app connects to anything that sends heart rate over the standard Bluetooth
heart-rate profile:

- **Huawei watches**: on the watch open **Settings → HR Data Broadcasts**
  and start it (or start a workout with broadcasting on). Then tap
  **Heart rate → Connect** in the app and pick the watch. Not every Huawei model
  has this menu; if yours doesn't, it can't share its heart rate with other apps.
  Watches that allow only one connection disconnect from the Huawei Health app
  while broadcasting.
  If the watch is not in the list, tap **Show all devices** in the message
  that appears and pick the watch by name: some watches don't announce
  themselves as heart-rate sensors while scanning.
- **Chest straps** (Polar, Garmin HRM-Dual/Pro, Wahoo, …): put it on, then connect.
- Garmin, Coros, Suunto and other watches with a "broadcast heart rate" mode.

## Using it

- **Connect bike**: opens the device list, filtered to fitness devices.
- **Heart rate → Connect**: pairs a heart-rate sensor (watch or chest strap).
- **⚙ Settings**: your weight, age and sex (for heart-rate calories and the
  speed estimate) and where calories come from.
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
| Speed    | Bike if it reports a real speed. Otherwise estimated from power for a flat road: your weight + 10 kg bike, CdA 0.32 m², Crr 0.005. |
| Calories | *Automatic* (default): from heart rate while a heart rate is available (Keytel et al. 2005 formula, using weight, age and sex; similar to sports watches), otherwise from power: mechanical work ÷ 24 % muscle efficiency (≈ 1 kcal per kJ). The bike console's own counter is used only if you choose it in Settings: some bikes report the mechanical work there, which is only about a quarter of what you burn. |
| By power | Calories burned according to your pedal power (work ÷ 24 % efficiency), shown next to the heart-rate calories for comparison. |
| Heart rate | Heart-rate sensor if connected, otherwise the bike's (if it has a receiver). |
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
  ble/parsers.ts   FTMS Indoor Bike Data, Cycling Power, CSC and Heart Rate parsers
  ble/link.ts      Scanning, connecting, auto-reconnect (shared)
  ble/bike.ts      Bike profiles (FTMS, Cycling Power, Speed & Cadence)
  ble/heartrate.ts Heart-rate sensor profile
  metrics.ts       Merges samples; time, calories, distance, speed estimate
  settings.ts      Weight, age, sex and calorie source (saved on the device)
  demo.ts          Simulated bike for the demo mode
  main.ts          UI
tests/             Vitest unit tests
android/ ios/      Capacitor native projects
```

### Continuous integration

`.github/workflows/build.yml` runs on every push. It runs the tests, builds
the Android APK and an unsigned iOS IPA, and uploads them as run artifacts.

On the default branch it also publishes both files as the GitHub Release
`v<version>`, using `version` from `package.json`, which is what the
download links above point to. Pushes with the same version refresh that
release's files. Bump the version (for example `npm version patch`) to start
a new release. Pushing a `v*` tag works too.

The APK is signed with the debug key in `android/app/debug.keystore`, so every
build can be installed over the previous one. That key is meant for personal
sideloading; use your own private key if you ever publish to the Play Store.
