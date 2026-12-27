import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.nerooo58.werostudio',
  appName: 'Wero Studio',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#0E1014',
  },
};

export default config;
