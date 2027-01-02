import { Capacitor, registerPlugin } from '@capacitor/core';

export interface BluetoothDeviceInfo {
  name: string;
  address: string;
  connected: boolean;
  isAudio?: boolean;
}

export interface BluetoothListResult {
  ok: boolean;
  devices: BluetoothDeviceInfo[];
  permissionRequired?: boolean;
  bluetoothOff?: boolean;
  message?: string;
}

export interface BluetoothConnectResult {
  ok: boolean;
  connected?: boolean;
  alreadyConnected?: boolean;
  openedSettings?: boolean;
  permissionRequired?: boolean;
  bluetoothOff?: boolean;
  deviceName?: string;
  address?: string;
  message?: string;
}

export type VolumeStreamType = 'music' | 'ring' | 'alarm';
export type VolumeActionType = 'set' | 'up' | 'down' | 'mute' | 'unmute';

export interface VolumeResult {
  ok: boolean;
  stream?: string;
  action?: string;
  level?: number;
  muted?: boolean;
  message?: string;
}

export interface PlayMusicResult {
  ok: boolean;
  app?: string;
  query?: string;
  message?: string;
}

export type MediaCommandType = 'play' | 'pause' | 'next' | 'previous' | 'toggle';

export interface MediaControlResult {
  ok: boolean;
  command?: string;
  message?: string;
}

interface DeviceControlPluginInterface {
  listBluetoothDevices(): Promise<BluetoothListResult>;
  connectBluetoothDevice(options: { query?: string }): Promise<BluetoothConnectResult>;
  setVolume(options: {
    stream?: VolumeStreamType;
    level?: number;
    action?: VolumeActionType;
  }): Promise<VolumeResult>;
  getVolumeStatus(): Promise<VolumeResult>;
  playMusic(options: { query?: string; app?: string }): Promise<PlayMusicResult>;
  mediaControl(options: { command: MediaCommandType }): Promise<MediaControlResult>;
}

const DeviceControlNative = registerPlugin<DeviceControlPluginInterface>('DeviceControlPlugin');

function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function listBluetoothDevices(): Promise<BluetoothListResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      devices: [],
      message: 'Bluetooth cihaz kontrolü yalnızca Android uygulamasında kullanılabilir.',
    };
  }
  try {
    return await DeviceControlNative.listBluetoothDevices();
  } catch (err) {
    return {
      ok: false,
      devices: [],
      message: err instanceof Error ? err.message : 'Bluetooth listesi alınamadı.',
    };
  }
}

export async function connectBluetoothDevice(query?: string): Promise<BluetoothConnectResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      message: 'Bluetooth bağlantısı yalnızca Android uygulamasında kullanılabilir.',
    };
  }
  try {
    return await DeviceControlNative.connectBluetoothDevice({ query: query || '' });
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Bluetooth bağlantısı kurulamadı.',
    };
  }
}

export async function setDeviceVolume(options: {
  stream?: VolumeStreamType;
  level?: number;
  action?: VolumeActionType;
}): Promise<VolumeResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      message: 'Ses seviyesi kontrolü yalnızca Android uygulamasında kullanılabilir.',
    };
  }
  try {
    return await DeviceControlNative.setVolume(options);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Ses ayarlanamadı.',
    };
  }
}

export async function getDeviceVolumeStatus(): Promise<VolumeResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      level: 0,
      muted: false,
      message: 'Ses durumu yalnızca Android uygulamasında okunabilir.',
    };
  }
  try {
    return await DeviceControlNative.getVolumeStatus();
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Ses durumu okunamadı.',
    };
  }
}

export async function playDeviceMusic(options: {
  query?: string;
  app?: string;
}): Promise<PlayMusicResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      message: 'Müzik başlatma yalnızca Android uygulamasında kullanılabilir.',
    };
  }
  try {
    return await DeviceControlNative.playMusic(options);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Müzik başlatılamadı.',
    };
  }
}

export async function sendDeviceMediaControl(
  command: MediaCommandType
): Promise<MediaControlResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      message: 'Medya tuşları yalnızca Android uygulamasında kullanılabilir.',
    };
  }
  try {
    return await DeviceControlNative.mediaControl({ command });
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Medya komutu gönderilemedi.',
    };
  }
}
