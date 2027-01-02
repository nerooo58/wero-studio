import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import {
  DEFAULT_WAKE_PHRASES,
  loadWakePhrases,
  loadWakeWordEnabled,
  saveWakePhrases,
  saveWakeWordEnabled,
} from './pedroStorage';

interface WakeWordPluginInterface {
  isEnabled(): Promise<{ enabled: boolean; running: boolean; phrases?: string }>;
  getWakePhrases(): Promise<{ phrases: string }>;
  setWakePhrases(options: { phrases: string }): Promise<{ phrases: string }>;
  setEnabled(options: { enabled: boolean }): Promise<{
    enabled: boolean;
    running: boolean;
    permissionRequired?: boolean;
  }>;
  consumeLaunchTrigger(): Promise<{ triggered: boolean }>;
  notifySessionState(options: { active: boolean }): Promise<{ paused: boolean }>;
  addListener(
    eventName: 'wakeWordTriggered',
    listenerFunc: (data: { triggered: boolean }) => void
  ): Promise<PluginListenerHandle>;
}

const WakeWordNative = registerPlugin<WakeWordPluginInterface>('WakeWordPlugin');

function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export async function getWakeWordServiceState(): Promise<{
  enabled: boolean;
  running: boolean;
  phrases: string;
  nativeSupported: boolean;
}> {
  if (!isNativeAndroid()) {
    return {
      enabled: loadWakeWordEnabled(),
      running: false,
      phrases: loadWakePhrases(),
      nativeSupported: false,
    };
  }
  try {
    const res = await WakeWordNative.isEnabled();
    saveWakeWordEnabled(Boolean(res.enabled));
    const phrases = res.phrases?.trim() || loadWakePhrases() || DEFAULT_WAKE_PHRASES;
    saveWakePhrases(phrases);
    return {
      enabled: Boolean(res.enabled),
      running: Boolean(res.running),
      phrases,
      nativeSupported: true,
    };
  } catch {
    return {
      enabled: loadWakeWordEnabled(),
      running: false,
      phrases: loadWakePhrases(),
      nativeSupported: false,
    };
  }
}

export async function setWakeWordPhrases(raw: string): Promise<string> {
  const cleaned = saveWakePhrases(raw);
  if (!isNativeAndroid()) {
    return cleaned;
  }
  try {
    const res = await WakeWordNative.setWakePhrases({ phrases: cleaned });
    const synced = res.phrases?.trim() || cleaned;
    saveWakePhrases(synced);
    return synced;
  } catch {
    return cleaned;
  }
}

export async function setWakeWordServiceEnabled(enabled: boolean): Promise<{
  enabled: boolean;
  running: boolean;
  permissionRequired?: boolean;
  nativeSupported: boolean;
}> {
  saveWakeWordEnabled(enabled);
  if (!isNativeAndroid()) {
    return { enabled, running: false, nativeSupported: false };
  }
  try {
    const res = await WakeWordNative.setEnabled({ enabled });
    return {
      enabled: Boolean(res.enabled),
      running: Boolean(res.running),
      permissionRequired: res.permissionRequired,
      nativeSupported: true,
    };
  } catch {
    return { enabled, running: false, nativeSupported: true };
  }
}

export async function consumeWakeWordLaunchTrigger(): Promise<boolean> {
  if (!isNativeAndroid()) return false;
  try {
    const res = await WakeWordNative.consumeLaunchTrigger();
    return Boolean(res.triggered);
  } catch {
    return false;
  }
}

export async function notifyWakeWordSessionActive(active: boolean): Promise<void> {
  if (!isNativeAndroid()) return;
  try {
    await WakeWordNative.notifySessionState({ active });
  } catch {
    // Ignore when bridge isn't registered
  }
}

export async function subscribeWakeWordTriggered(
  onTrigger: () => void
): Promise<() => void> {
  if (!isNativeAndroid()) return () => {};
  try {
    const handle = await WakeWordNative.addListener('wakeWordTriggered', (data) => {
      if (data?.triggered) {
        onTrigger();
      }
    });
    return () => {
      void handle.remove();
    };
  } catch {
    return () => {};
  }
}
