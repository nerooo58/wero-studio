import { YouTubeRedirectMode, YouTubeVisibility } from './types';

const WEB_CLIENT_ID_KEY = 'wero_yt_public_client_id_v1';
const REDIRECT_MODE_KEY = 'wero_yt_redirect_mode_v1';
const DEFAULT_VISIBILITY_KEY = 'wero_yt_default_visibility_v1';
const ULTRA_AUTOMATION_KEY = 'wero_youtube_ultra_automation_v1';

/**
 * Stores ONLY non-secret public preferences (redirect mode, default visibility, ultra automation)
 * and, on web browsers where native SharedPreferences don't exist, the user-entered
 * public OAuth Client ID. Access/refresh tokens are NEVER stored in localStorage.
 */
export function loadLocalYouTubeClientId(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (window.localStorage.getItem(WEB_CLIENT_ID_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function saveLocalYouTubeClientId(clientId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const clean = clientId.trim();
    if (clean) {
      window.localStorage.setItem(WEB_CLIENT_ID_KEY, clean);
    } else {
      window.localStorage.removeItem(WEB_CLIENT_ID_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadYouTubeRedirectMode(): YouTubeRedirectMode {
  if (typeof window === 'undefined') return 'play_services';
  try {
    const val = window.localStorage.getItem(REDIRECT_MODE_KEY);
    if (val === 'loopback' || val === 'app_scheme' || val === 'play_services') {
      return val;
    }
    return 'play_services';
  } catch {
    return 'play_services';
  }
}

export function saveYouTubeRedirectMode(mode: YouTubeRedirectMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REDIRECT_MODE_KEY, mode);
  } catch {
    // ignore
  }
}

export function loadDefaultYouTubeVisibility(): YouTubeVisibility {
  if (typeof window === 'undefined') return 'private';
  try {
    const v = window.localStorage.getItem(DEFAULT_VISIBILITY_KEY);
    if (v === 'unlisted' || v === 'public' || v === 'scheduled' || v === 'private') {
      return v;
    }
    return 'private';
  } catch {
    return 'private';
  }
}

export function saveDefaultYouTubeVisibility(visibility: YouTubeVisibility): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DEFAULT_VISIBILITY_KEY, visibility);
  } catch {
    // ignore
  }
}

export function loadYouTubeUltraAutomation(): boolean {
  const storage =
    typeof window !== 'undefined'
      ? window.localStorage
      : typeof globalThis !== 'undefined' && 'localStorage' in globalThis
        ? (globalThis as { localStorage?: Storage }).localStorage
        : undefined;
  if (!storage) return false;
  try {
    return storage.getItem(ULTRA_AUTOMATION_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveYouTubeUltraAutomation(enabled: boolean): void {
  const storage =
    typeof window !== 'undefined'
      ? window.localStorage
      : typeof globalThis !== 'undefined' && 'localStorage' in globalThis
        ? (globalThis as { localStorage?: Storage }).localStorage
        : undefined;
  if (!storage) return;
  try {
    storage.setItem(ULTRA_AUTOMATION_KEY, enabled ? 'true' : 'false');
  } catch {
    // ignore
  }
}
