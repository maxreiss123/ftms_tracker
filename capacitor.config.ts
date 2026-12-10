import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.github.maxreiss123.ftmstracker',
  appName: 'FTMS Tracker',
  webDir: 'dist',
  backgroundColor: '#0b0f14',
  plugins: {
    BluetoothLe: {
      displayStrings: {
        scanning: 'Looking for your bike…',
        cancel: 'Cancel',
        availableDevices: 'Bikes nearby',
        noDeviceFound: 'No bike found. Start pedalling to wake it up.',
      },
    },
  },
};

export default config;
