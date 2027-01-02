import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { loadOverlayEnabled, saveOverlayEnabled } from './pedroStorage';

export type OverlayOrbState = 'idle' | 'listening' | 'speaking' | 'thinking';
export type OverlayActionType = 'toggleMic' | 'closeOverlay' | 'overlayShown' | 'overlayHidden';

export interface OverlayServiceState {
  enabled: boolean;
  running: boolean;
  hasPermission: boolean;
  state: OverlayOrbState;
  nativeSupported: boolean;
}

export interface OverlayCaptureFrameResult {
  ok: boolean;
  mimeType: string;
  base64?: string;
  width?: number;
  height?: number;
  error?: string;
  permissionDenied?: boolean;
}

export interface OverlayToggleResult {
  ok: boolean;
  enabled: boolean;
  running: boolean;
  hasPermission: boolean;
  permissionRequired?: boolean;
  openedSettings?: boolean;
  nativeSupported: boolean;
}

interface OverlayPluginInterface {
  getState(): Promise<{
    enabled: boolean;
    running: boolean;
    hasPermission: boolean;
    state?: string;
  }>;
  requestOverlayPermission(): Promise<{
    granted: boolean;
    openedSettings: boolean;
  }>;
  startOverlay(options?: { state?: OverlayOrbState }): Promise<{
    ok: boolean;
    started: boolean;
    permissionRequired?: boolean;
    hasPermission: boolean;
    enabled: boolean;
    running: boolean;
    state?: string;
  }>;
  stopOverlay(): Promise<{
    ok: boolean;
    stopped: boolean;
    enabled: boolean;
    running: boolean;
  }>;
  syncState(options: { state: OverlayOrbState }): Promise<{
    ok: boolean;
    state: string;
  }>;
  captureSingleScreenFrame(): Promise<OverlayCaptureFrameResult>;
  addListener(
    eventName: 'overlayAction',
    listenerFunc: (data: { action?: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'overlayPermissionChanged',
    listenerFunc: (data: { granted?: boolean }) => void
  ): Promise<PluginListenerHandle>;
}

const OverlayNative = registerPlugin<OverlayPluginInterface>('OverlayPlugin');

let pendingStartAfterPermission = false;
let lastKnownOrbState: OverlayOrbState = 'idle';

function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function resolveOverlayStatusBadge(st: Pick<OverlayServiceState, 'enabled' | 'running' | 'hasPermission' | 'nativeSupported'>): string {
  if (st.nativeSupported && !st.hasPermission && (st.enabled || pendingStartAfterPermission)) {
    return 'İzin Gerekli';
  }
  if (st.nativeSupported && st.hasPermission && (st.running || st.enabled)) {
    return 'Aktif (Tek Oturum)';
  }
  if (!st.nativeSupported && st.enabled) {
    return 'Aktif (Tek Oturum)';
  }
  if (st.nativeSupported && !st.hasPermission) {
    return 'İzin Gerekli';
  }
  return 'Kapalı';
}

export async function getOverlayServiceState(): Promise<OverlayServiceState> {
  if (!isNativeAndroid()) {
    return {
      enabled: loadOverlayEnabled(),
      running: false,
      hasPermission: true,
      state: lastKnownOrbState,
      nativeSupported: false,
    };
  }
  try {
    const res = await OverlayNative.getState();
    saveOverlayEnabled(Boolean(res.enabled));
    return {
      enabled: Boolean(res.enabled),
      running: Boolean(res.running),
      hasPermission: Boolean(res.hasPermission),
      state: (res.state as OverlayOrbState) || lastKnownOrbState,
      nativeSupported: true,
    };
  } catch {
    return {
      enabled: loadOverlayEnabled(),
      running: false,
      hasPermission: false,
      state: lastKnownOrbState,
      nativeSupported: true,
    };
  }
}

export async function enableOverlayMode(
  currentState: OverlayOrbState = lastKnownOrbState
): Promise<OverlayToggleResult> {
  lastKnownOrbState = currentState;
  if (!isNativeAndroid()) {
    saveOverlayEnabled(true);
    return {
      ok: true,
      enabled: true,
      running: true,
      hasPermission: true,
      nativeSupported: false,
    };
  }

  try {
    const startRes = await OverlayNative.startOverlay({ state: currentState });
    if (startRes.permissionRequired || !startRes.hasPermission) {
      pendingStartAfterPermission = true;
      const permRes = await OverlayNative.requestOverlayPermission();
      if (permRes.granted) {
        pendingStartAfterPermission = false;
        const retry = await OverlayNative.startOverlay({ state: currentState });
        saveOverlayEnabled(Boolean(retry.enabled));
        return {
          ok: Boolean(retry.started),
          enabled: Boolean(retry.enabled),
          running: Boolean(retry.running),
          hasPermission: Boolean(retry.hasPermission),
          permissionRequired: Boolean(retry.permissionRequired),
          nativeSupported: true,
        };
      }
      return {
        ok: false,
        enabled: false,
        running: false,
        hasPermission: false,
        permissionRequired: true,
        openedSettings: Boolean(permRes.openedSettings),
        nativeSupported: true,
      };
    }

    pendingStartAfterPermission = false;
    saveOverlayEnabled(Boolean(startRes.enabled));
    return {
      ok: Boolean(startRes.started),
      enabled: Boolean(startRes.enabled),
      running: Boolean(startRes.running),
      hasPermission: Boolean(startRes.hasPermission),
      permissionRequired: false,
      nativeSupported: true,
    };
  } catch {
    return {
      ok: false,
      enabled: loadOverlayEnabled(),
      running: false,
      hasPermission: false,
      nativeSupported: true,
    };
  }
}

export async function disableOverlayMode(): Promise<OverlayToggleResult> {
  pendingStartAfterPermission = false;
  saveOverlayEnabled(false);
  if (!isNativeAndroid()) {
    return {
      ok: true,
      enabled: false,
      running: false,
      hasPermission: true,
      nativeSupported: false,
    };
  }
  try {
    await OverlayNative.stopOverlay();
  } catch {
    // Ignore stop errors when service wasn't started
  }
  const st = await getOverlayServiceState();
  return {
    ok: true,
    enabled: false,
    running: false,
    hasPermission: st.hasPermission,
    nativeSupported: true,
  };
}

export async function syncOverlayOrbState(state: OverlayOrbState): Promise<void> {
  lastKnownOrbState = state;
  if (!isNativeAndroid()) return;
  try {
    await OverlayNative.syncState({ state });
  } catch {
    // Ignore when native plugin isn't attached
  }
}

export async function captureSingleScreenFrame(): Promise<OverlayCaptureFrameResult> {
  if (!isNativeAndroid()) {
    return {
      ok: false,
      mimeType: 'image/jpeg',
      error: 'Tek kare ekran yakalama yalnızca Android uygulamasında kullanılabilir.',
    };
  }
  try {
    return await OverlayNative.captureSingleScreenFrame();
  } catch (err) {
    return {
      ok: false,
      mimeType: 'image/jpeg',
      error: err instanceof Error ? err.message : 'Ekran karesi alınamadı.',
    };
  }
}

export async function subscribeOverlayEvents(handlers: {
  onAction?: (action: OverlayActionType) => void;
  onPermissionChanged?: (granted: boolean) => void;
}): Promise<() => void> {
  if (!isNativeAndroid()) {
    return () => {};
  }

  const handles: PluginListenerHandle[] = [];
  try {
    const h1 = await OverlayNative.addListener('overlayAction', (data) => {
      const action = data?.action as OverlayActionType | undefined;
      if (!action) return;
      if (action === 'closeOverlay') {
        pendingStartAfterPermission = false;
        saveOverlayEnabled(false);
      } else if (action === 'overlayShown') {
        saveOverlayEnabled(true);
      }
      handlers.onAction?.(action);
    });
    handles.push(h1);

    const h2 = await OverlayNative.addListener('overlayPermissionChanged', (data) => {
      const granted = Boolean(data?.granted);
      if (granted && pendingStartAfterPermission) {
        pendingStartAfterPermission = false;
        void enableOverlayMode(lastKnownOrbState);
      }
      handlers.onPermissionChanged?.(granted);
    });
    handles.push(h2);
  } catch {
    // Ignore listener registration errors
  }

  return () => {
    for (const h of handles) {
      void h.remove();
    }
  };
}
