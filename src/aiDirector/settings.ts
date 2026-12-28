import {
  clearSavedGroqKey,
  loadSavedGroqKey,
  saveGroqKey,
} from '../subtitles/groqTranscriber';
import {
  clearSavedGeminiKey,
  loadSavedGeminiKey,
  saveGeminiKey,
} from '../subtitles/geminiTranscriber';
import { DirectorMediaNote, DirectorProvider, DirectorVideoStyle } from './types';

const PROVIDER_STORAGE_KEY = 'wero_ai_director_provider_v1';
const FALLBACK_STORAGE_KEY = 'wero_ai_director_fallback_v1';
const MEDIA_NOTES_STORAGE_KEY = 'wero_ai_director_media_notes_v1';
const PREFS_STORAGE_KEY = 'wero_ai_director_prefs_v1';

export {
  loadSavedGroqKey,
  saveGroqKey,
  clearSavedGroqKey,
  loadSavedGeminiKey,
  saveGeminiKey,
  clearSavedGeminiKey,
};

export interface DirectorSavedPrefs {
  prompt: string;
  videoStyle: DirectorVideoStyle;
  primaryProvider: DirectorProvider;
  allowFallback: boolean;
}

export function loadDirectorProvider(): DirectorProvider {
  if (typeof window === 'undefined') return 'gemini';
  try {
    const val = window.localStorage.getItem(PROVIDER_STORAGE_KEY);
    return val === 'groq' ? 'groq' : 'gemini';
  } catch {
    return 'gemini';
  }
}

export function saveDirectorProvider(provider: DirectorProvider): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PROVIDER_STORAGE_KEY, provider);
  } catch {
    // Ignore storage errors
  }
}

export function loadDirectorFallbackEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const val = window.localStorage.getItem(FALLBACK_STORAGE_KEY);
    return val !== '0';
  } catch {
    return true;
  }
}

export function saveDirectorFallbackEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(FALLBACK_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors
  }
}

export function loadDirectorMediaNotes(): Record<string, DirectorMediaNote> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(MEDIA_NOTES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, DirectorMediaNote> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== 'object') continue;
      const obj = v as Record<string, unknown>;
      out[k] = {
        mediaId: k,
        displayName: typeof obj.displayName === 'string' ? obj.displayName.slice(0, 120) : undefined,
        note: typeof obj.note === 'string' ? obj.note.slice(0, 240) : undefined,
      };
    }
    return out;
  } catch {
    return {};
  }
}

export function saveDirectorMediaNotes(notes: Record<string, DirectorMediaNote>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MEDIA_NOTES_STORAGE_KEY, JSON.stringify(notes));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDirectorPrefs(): DirectorSavedPrefs {
  const defaultPrefs: DirectorSavedPrefs = {
    prompt: '',
    videoStyle: 'energetic_youtube',
    primaryProvider: loadDirectorProvider(),
    allowFallback: loadDirectorFallbackEnabled(),
  };
  if (typeof window === 'undefined') return defaultPrefs;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return defaultPrefs;
    const parsed = JSON.parse(raw) as Partial<DirectorSavedPrefs>;
    const validStyles: DirectorVideoStyle[] = [
      'energetic_youtube',
      'shorts_fast',
      'documentary',
      'tutorial',
    ];
    return {
      prompt: typeof parsed.prompt === 'string' ? parsed.prompt.slice(0, 4000) : '',
      videoStyle: validStyles.includes(parsed.videoStyle as DirectorVideoStyle)
        ? (parsed.videoStyle as DirectorVideoStyle)
        : 'energetic_youtube',
      primaryProvider: parsed.primaryProvider === 'groq' ? 'groq' : loadDirectorProvider(),
      allowFallback:
        typeof parsed.allowFallback === 'boolean'
          ? parsed.allowFallback
          : loadDirectorFallbackEnabled(),
    };
  } catch {
    return defaultPrefs;
  }
}

export function saveDirectorPrefs(prefs: DirectorSavedPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        prompt: prefs.prompt.slice(0, 4000),
        videoStyle: prefs.videoStyle,
        primaryProvider: prefs.primaryProvider,
        allowFallback: prefs.allowFallback,
      })
    );
    saveDirectorProvider(prefs.primaryProvider);
    saveDirectorFallbackEnabled(prefs.allowFallback);
  } catch {
    // Ignore
  }
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return 'Girilmedi';
  if (clean.length <= 10) return '••••••••';
  return `${clean.slice(0, 4)}••••${clean.slice(-4)}`;
}
