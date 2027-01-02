import {
  clearSavedGeminiKey,
  loadSavedGeminiKey,
  saveGeminiKey,
} from '../subtitles/geminiTranscriber';
import {
  clearSavedGroqKey,
  loadSavedGroqKey,
  saveGroqKey,
} from '../subtitles/groqTranscriber';
import {
  loadStockMediaKeys,
  saveStockMediaKeys,
} from '../aiDirector/settings';
import { clearAllVideoPosters } from '../engine/videoPosterCache';

export type PedroVoiceName = 'Kore' | 'Aoede' | 'Fenrir';

export interface PedroVoiceOption {
  id: PedroVoiceName;
  label: string;
}

export const PEDRO_VOICE_OPTIONS: PedroVoiceOption[] = [
  { id: 'Kore', label: 'Kore (Önerilen — Net Kadın)' },
  { id: 'Aoede', label: 'Aoede (Yumuşak Kadın)' },
  { id: 'Fenrir', label: 'Fenrir (Tok Erkek)' },
];

const PEDRO_VOICE_STORAGE_KEY = 'pedro_voice_name_v1';
const PEDRO_WAKE_WORD_STORAGE_KEY = 'pedro_wake_word_enabled_v1';

export function loadPedroVoice(): PedroVoiceName {
  if (typeof window === 'undefined' || !window.localStorage) return 'Kore';
  try {
    const raw = window.localStorage.getItem(PEDRO_VOICE_STORAGE_KEY);
    if (raw === 'Kore' || raw === 'Aoede' || raw === 'Fenrir') return raw;
  } catch {
    // Ignore storage read errors
  }
  return 'Kore';
}

export function savePedroVoice(voice: PedroVoiceName): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PEDRO_VOICE_STORAGE_KEY, voice);
  } catch {
    // Ignore storage write errors
  }
}

export function loadWakeWordEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(PEDRO_WAKE_WORD_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveWakeWordEnabled(enabled: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PEDRO_WAKE_WORD_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage write errors
  }
}

export const DEFAULT_WAKE_PHRASES = 'hey pedro, pedro';
const PEDRO_WAKE_PHRASES_STORAGE_KEY = 'pedro_wake_word_phrases_v1';

export function loadWakePhrases(): string {
  if (typeof window === 'undefined' || !window.localStorage) return DEFAULT_WAKE_PHRASES;
  try {
    const raw = window.localStorage.getItem(PEDRO_WAKE_PHRASES_STORAGE_KEY);
    return raw && raw.trim() ? raw.trim() : DEFAULT_WAKE_PHRASES;
  } catch {
    return DEFAULT_WAKE_PHRASES;
  }
}

export function saveWakePhrases(raw: string): string {
  const cleaned = raw.trim() || DEFAULT_WAKE_PHRASES;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(PEDRO_WAKE_PHRASES_STORAGE_KEY, cleaned);
    } catch {
      // Ignore storage write errors
    }
  }
  return cleaned;
}

const PEDRO_OVERLAY_ENABLED_STORAGE_KEY = 'pedro_overlay_enabled_v1';

export function loadOverlayEnabled(): boolean {
  if (typeof window === 'undefined' || !window.localStorage) return false;
  try {
    return window.localStorage.getItem(PEDRO_OVERLAY_ENABLED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveOverlayEnabled(enabled: boolean): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PEDRO_OVERLAY_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage write errors
  }
}

export interface PedroApiKeys {
  geminiKey: string;
  groqKey: string;
  pixabayKey: string;
}

export interface PedroStorageSummary {
  localStorageBytes: number;
  localStorageKeyCount: number;
  estimatedUsageBytes: number | null;
  estimatedQuotaBytes: number | null;
}

export function loadPedroApiKeys(): PedroApiKeys {
  const stock = loadStockMediaKeys();
  return {
    geminiKey: loadSavedGeminiKey().trim(),
    groqKey: loadSavedGroqKey().trim(),
    pixabayKey: (stock.pixabayApiKey || '').trim(),
  };
}

export function savePedroApiKeys(keys: Partial<PedroApiKeys>): void {
  if (typeof keys.geminiKey === 'string') {
    if (keys.geminiKey.trim()) {
      saveGeminiKey(keys.geminiKey.trim());
    } else {
      clearSavedGeminiKey();
    }
  }
  if (typeof keys.groqKey === 'string') {
    if (keys.groqKey.trim()) {
      saveGroqKey(keys.groqKey.trim());
    } else {
      clearSavedGroqKey();
    }
  }
  if (typeof keys.pixabayKey === 'string') {
    saveStockMediaKeys({ pixabayApiKey: keys.pixabayKey.trim() });
  }
}

export function saveWeroQuickApiKeys(keys: {
  groqKey: string;
  pixabayKey: string;
}): void {
  savePedroApiKeys({
    groqKey: keys.groqKey,
    pixabayKey: keys.pixabayKey,
  });
}

export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function inspectPedroStorage(): Promise<PedroStorageSummary> {
  let localStorageBytes = 0;
  let localStorageKeyCount = 0;

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      localStorageKeyCount = window.localStorage.length;
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const key = window.localStorage.key(i);
        if (!key) continue;
        const val = window.localStorage.getItem(key) ?? '';
        localStorageBytes += (key.length + val.length) * 2;
      }
    } catch {
      // Ignore storage access errors
    }
  }

  let estimatedUsageBytes: number | null = null;
  let estimatedQuotaBytes: number | null = null;

  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') estimatedUsageBytes = est.usage;
      if (typeof est.quota === 'number') estimatedQuotaBytes = est.quota;
    } catch {
      // Ignore estimate errors on restricted WebViews
    }
  }

  return {
    localStorageBytes,
    localStorageKeyCount,
    estimatedUsageBytes,
    estimatedQuotaBytes,
  };
}

/**
 * Clears temporary analysis, poster, and HTTP caches without deleting saved projects or API keys.
 */
export async function clearTemporaryCaches(): Promise<{ clearedEntries: number }> {
  let clearedEntries = 0;

  try {
    clearAllVideoPosters();
    clearedEntries += 1;
  } catch {
    // Ignore
  }

  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (!k) continue;
        if (
          k.includes('cache') ||
          k.includes('temp_') ||
          k.includes('poster') ||
          k.includes('analysis_')
        ) {
          keysToRemove.push(k);
        }
      }
      for (const k of keysToRemove) {
        window.localStorage.removeItem(k);
        clearedEntries += 1;
      }
    } catch {
      // Ignore
    }
  }

  if (typeof window !== 'undefined' && 'caches' in window && window.caches) {
    try {
      const names = await window.caches.keys();
      for (const name of names) {
        const deleted = await window.caches.delete(name);
        if (deleted) clearedEntries += 1;
      }
    } catch {
      // Ignore
    }
  }

  return { clearedEntries };
}
