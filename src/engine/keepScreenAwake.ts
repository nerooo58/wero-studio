import { Capacitor, registerPlugin } from '@capacitor/core';

interface MediaGalleryKeepAwakeBridge {
  setKeepScreenOn?(options: { enabled: boolean }): Promise<{ active: boolean }>;
}

const MediaGalleryKeepAwake = registerPlugin<MediaGalleryKeepAwakeBridge>('MediaGallery');

export interface KeepScreenAwakeAdapter {
  setNativeKeepScreenOn: (enabled: boolean) => Promise<boolean>;
  requestWebWakeLock: () => Promise<WakeLockSentinel | null>;
  isVisible: () => boolean;
  onVisibilityChange: (listener: () => void) => () => void;
}

export interface KeepScreenAwakeHandle {
  active: boolean;
  release: () => Promise<void>;
}

export interface KeepScreenAwakeController {
  acquire: (reason?: string) => Promise<KeepScreenAwakeHandle>;
  isActive: () => boolean;
  getHolderCount: () => number;
  subscribe: (listener: (active: boolean) => void) => () => void;
  refreshNow: () => Promise<boolean>;
}

const defaultAdapter: KeepScreenAwakeAdapter = {
  async setNativeKeepScreenOn(enabled: boolean): Promise<boolean> {
    if (
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android' &&
      MediaGalleryKeepAwake.setKeepScreenOn
    ) {
      try {
        const res = await MediaGalleryKeepAwake.setKeepScreenOn({ enabled });
        return Boolean(res?.active);
      } catch {
        return false;
      }
    }
    return false;
  },
  async requestWebWakeLock(): Promise<WakeLockSentinel | null> {
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) {
      try {
        return await navigator.wakeLock.request('screen');
      } catch {
        return null;
      }
    }
    return null;
  },
  isVisible(): boolean {
    if (typeof document === 'undefined') return true;
    return document.visibilityState !== 'hidden';
  },
  onVisibilityChange(listener: () => void): () => void {
    if (typeof document === 'undefined') return () => {};
    document.addEventListener('visibilitychange', listener);
    return () => {
      document.removeEventListener('visibilitychange', listener);
    };
  },
};

export function createKeepScreenAwakeController(
  adapter: KeepScreenAwakeAdapter = defaultAdapter
): KeepScreenAwakeController {
  const holders = new Set<symbol>();
  const listeners = new Set<(active: boolean) => void>();
  let wakeLock: WakeLockSentinel | null = null;
  let nativeActive = false;
  let webActive = false;
  let detachVisibility: (() => void) | null = null;
  let pendingSync: Promise<boolean> | null = null;

  const notify = () => {
    const active = nativeActive || webActive;
    for (const listener of listeners) {
      try {
        listener(active);
      } catch {
        // ignore subscriber errors
      }
    }
  };

  const handleWakeLockRelease = () => {
    wakeLock = null;
    webActive = false;
    notify();
  };

  const enableLocks = async (): Promise<boolean> => {
    if (holders.size === 0) return false;

    const nativeRes = await adapter.setNativeKeepScreenOn(true).catch(() => false);
    nativeActive = nativeRes;

    if (holders.size === 0) {
      if (nativeActive) {
        await adapter.setNativeKeepScreenOn(false).catch(() => false);
        nativeActive = false;
      }
      notify();
      return false;
    }

    if (adapter.isVisible() && !wakeLock) {
      const sentinel = await adapter.requestWebWakeLock().catch(() => null);
      if (sentinel) {
        if (holders.size === 0) {
          await sentinel.release().catch(() => {});
        } else {
          wakeLock = sentinel;
          webActive = true;
          try {
            sentinel.addEventListener?.('release', handleWakeLockRelease, { once: true });
          } catch {
            // ignore mock/legacy sentinel without EventTarget
          }
        }
      }
    }

    notify();
    return nativeActive || webActive;
  };

  const disableLocks = async (): Promise<void> => {
    if (wakeLock) {
      const old = wakeLock;
      wakeLock = null;
      webActive = false;
      try {
        old.removeEventListener?.('release', handleWakeLockRelease);
      } catch {
        // ignore
      }
      await old.release().catch(() => {});
    }
    if (nativeActive) {
      nativeActive = false;
      await adapter.setNativeKeepScreenOn(false).catch(() => false);
    }
    if (detachVisibility) {
      detachVisibility();
      detachVisibility = null;
    }
    notify();
  };

  const ensureVisibilityListener = () => {
    if (detachVisibility) return;
    detachVisibility = adapter.onVisibilityChange(() => {
      if (holders.size > 0 && adapter.isVisible()) {
        void enableLocks();
      }
    });
  };

  const refreshNow = (): Promise<boolean> => {
    if (pendingSync) return pendingSync;
    const task = (holders.size > 0 ? enableLocks() : disableLocks().then(() => false)).finally(
      () => {
        pendingSync = null;
      }
    );
    pendingSync = task;
    return task;
  };

  return {
    async acquire(): Promise<KeepScreenAwakeHandle> {
      const token = Symbol('keep-screen-awake');
      holders.add(token);
      ensureVisibilityListener();
      const active = await refreshNow();

      let released = false;
      return {
        active,
        async release(): Promise<void> {
          if (released) return;
          released = true;
          holders.delete(token);
          if (holders.size === 0) {
            await disableLocks();
          }
        },
      };
    },
    isActive(): boolean {
      return nativeActive || webActive;
    },
    getHolderCount(): number {
      return holders.size;
    },
    subscribe(listener: (active: boolean) => void): () => void {
      listeners.add(listener);
      listener(nativeActive || webActive);
      return () => {
        listeners.delete(listener);
      };
    },
    refreshNow,
  };
}

export const keepScreenAwake = createKeepScreenAwakeController();
