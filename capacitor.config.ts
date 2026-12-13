import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.maxreiss123.ftmstracker',
  appName: 'FTMS Tracker',
  webDir: 'dist',
  backgroundColor: '#0b0f14',
  plugins: {
    BluetoothLe: {
      displayStrings: {
        // Defaults only: each scan sets its own texts (see src/ble/*.ts).
        scanning: 'Searching…',
        cancel: 'Cancel',
        availableDevices: 'Devices nearby',
        noDeviceFound: 'No device found',
      },
    },
  },
};

export default config;
