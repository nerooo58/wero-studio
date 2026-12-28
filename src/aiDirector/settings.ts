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
import {
  AGENT_DEFINITIONS,
  AgentConfig,
  AgentConfigsMap,
  AgentId,
  DirectorMediaNote,
  DirectorProvider,
  DirectorVideoStyle,
} from './types';

const PROVIDER_STORAGE_KEY = 'wero_ai_director_provider_v1';
const FALLBACK_STORAGE_KEY = 'wero_ai_director_fallback_v1';
const MEDIA_NOTES_STORAGE_KEY = 'wero_ai_director_media_notes_v1';
const PREFS_STORAGE_KEY = 'wero_ai_director_prefs_v1';
const AGENT_CONFIGS_STORAGE_KEY = 'wero_ai_agents_v1';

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

export function isAgentEnabled(agentId: AgentId, configs: AgentConfigsMap): boolean {
  if (agentId === 'director') return true;
  return configs[agentId]?.enabled !== false;
}

export function buildDefaultAgentConfigs(): AgentConfigsMap {
  const legacyGroq = loadSavedGroqKey().trim();
  const legacyGemini = loadSavedGeminiKey().trim();
  const legacyDirectorProvider = loadDirectorProvider();

  return {
    transcriber: {
      provider: 'groq',
      apiKey: legacyGroq,
      enabled: true,
    },
    clipExtractor: {
      provider: 'gemini',
      apiKey: legacyGemini,
      enabled: true,
    },
    designer: {
      provider: 'gemini',
      apiKey: '',
      enabled: true,
    },
    qaInspector: {
      provider: 'gemini',
      apiKey: '',
      enabled: true,
    },
    copywriter: {
      provider: 'gemini',
      apiKey: '',
      enabled: true,
    },
    director: {
      provider: legacyDirectorProvider,
      apiKey: legacyDirectorProvider === 'groq' ? legacyGroq : legacyGemini,
      enabled: true,
    },
  };
}

export function loadAgentConfigs(): AgentConfigsMap {
  const defaults = buildDefaultAgentConfigs();
  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(AGENT_CONFIGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<AgentId, Partial<AgentConfig>>>;
    const out: AgentConfigsMap = { ...defaults };

    for (const def of AGENT_DEFINITIONS) {
      const entry = parsed[def.id];
      if (!entry || typeof entry !== 'object') continue;
      const requestedProvider: DirectorProvider =
        entry.provider === 'groq' || entry.provider === 'gemini'
          ? entry.provider
          : def.defaultProvider;
      const validProvider = def.supportedProviders.includes(requestedProvider)
        ? requestedProvider
        : def.defaultProvider;
      const apiKey = typeof entry.apiKey === 'string' ? entry.apiKey.trim() : '';
      const enabled = def.required ? true : entry.enabled !== false;
      out[def.id] = {
        provider: validProvider,
        apiKey,
        enabled,
      };
    }

    // Always lock Ana Kurgu Yönetmeni to enabled
    out.director.enabled = true;

    // Keep legacy keys visible if dedicated slot is empty and matches provider
    const legacyGroq = loadSavedGroqKey().trim();
    const legacyGemini = loadSavedGeminiKey().trim();
    if (!out.transcriber.apiKey && legacyGroq) {
      out.transcriber.apiKey = legacyGroq;
    }
    if (!out.director.apiKey) {
      if (out.director.provider === 'gemini' && legacyGemini) {
        out.director.apiKey = legacyGemini;
      } else if (out.director.provider === 'groq' && legacyGroq) {
        out.director.apiKey = legacyGroq;
      }
    }

    return out;
  } catch {
    return defaults;
  }
}

export function saveAllAgentConfigs(configs: AgentConfigsMap): void {
  if (typeof window === 'undefined') return;
  try {
    const cleaned: AgentConfigsMap = {} as AgentConfigsMap;
    for (const def of AGENT_DEFINITIONS) {
      const entry = configs[def.id];
      const provider = def.supportedProviders.includes(entry?.provider)
        ? entry.provider
        : def.defaultProvider;
      cleaned[def.id] = {
        provider,
        apiKey: (entry?.apiKey || '').trim(),
        enabled: def.required ? true : entry?.enabled !== false,
      };
    }

    cleaned.director.enabled = true;
    window.localStorage.setItem(AGENT_CONFIGS_STORAGE_KEY, JSON.stringify(cleaned));

    // Sync primary director provider preference
    saveDirectorProvider(cleaned.director.provider);

    // Keep legacy Subtitle Editor keys in sync without losing user-entered keys
    const preferredGroq =
      cleaned.transcriber.apiKey ||
      AGENT_DEFINITIONS.map((d) => cleaned[d.id]).find(
        (c) => c.provider === 'groq' && c.apiKey
      )?.apiKey ||
      '';
    if (preferredGroq) {
      saveGroqKey(preferredGroq);
    }

    const preferredGemini =
      (cleaned.director.provider === 'gemini' ? cleaned.director.apiKey : '') ||
      (cleaned.clipExtractor.provider === 'gemini' ? cleaned.clipExtractor.apiKey : '') ||
      AGENT_DEFINITIONS.map((d) => cleaned[d.id]).find(
        (c) => c.provider === 'gemini' && c.apiKey
      )?.apiKey ||
      '';
    if (preferredGemini) {
      saveGeminiKey(preferredGemini);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearAgentKey(agentId: AgentId, configs: AgentConfigsMap): AgentConfigsMap {
  const next: AgentConfigsMap = {
    ...configs,
    [agentId]: {
      ...configs[agentId],
      apiKey: '',
      enabled: agentId === 'director' ? true : configs[agentId].enabled !== false,
    },
  };
  saveAllAgentConfigs(next);

  const anyGroqLeft = AGENT_DEFINITIONS.some(
    (d) => next[d.id].provider === 'groq' && next[d.id].apiKey.trim().length > 0
  );
  if (!anyGroqLeft) clearSavedGroqKey();

  const anyGeminiLeft = AGENT_DEFINITIONS.some(
    (d) => next[d.id].provider === 'gemini' && next[d.id].apiKey.trim().length > 0
  );
  if (!anyGeminiLeft) clearSavedGeminiKey();

  return next;
}

export interface ResolvedAgentCredential {
  provider: DirectorProvider;
  apiKey: string;
  sourceAgentId: AgentId | 'legacy';
  isFallbackKey: boolean;
  isFallbackProvider: boolean;
}

const DEFAULT_BORROW_ORDER: AgentId[] = [
  'director',
  'designer',
  'clipExtractor',
  'qaInspector',
  'copywriter',
  'transcriber',
];

/**
 * Builds a deduplicated, prioritized credential pool for an agent so if its own key
 * hits quota, rate limit, or fails, it automatically borrows EVERY other working key:
 * 1) The agent's own configured API key for its chosen provider.
 * 2) All other distinct keys configured across agents (or legacy storage) on the SAME provider.
 * 3) If allowFallback is true (and NOT Groq Whisper transcriber), all distinct keys on the OTHER provider.
 */
export function buildAgentCredentialPool(
  agentId: AgentId,
  configs: AgentConfigsMap,
  allowFallback: boolean,
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string }
): ResolvedAgentCredential[] {
  const pool: ResolvedAgentCredential[] = [];
  const seen = new Set<string>();

  const pushUnique = (cred: ResolvedAgentCredential) => {
    const cleanKey = cred.apiKey.trim();
    if (!cleanKey) return;
    const dedupeKey = `${cred.provider}:${cleanKey}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    pool.push({ ...cred, apiKey: cleanKey });
  };

  const cfg = configs[agentId];
  const primaryProvider: DirectorProvider =
    agentId === 'transcriber' ? 'groq' : cfg?.provider ?? 'gemini';
  const ownKey = cfg?.apiKey?.trim() || '';

  // 1) Agent's own key
  if (ownKey) {
    pushUnique({
      provider: primaryProvider,
      apiKey: ownKey,
      sourceAgentId: agentId,
      isFallbackKey: false,
      isFallbackProvider: false,
    });
  }

  const legacyGroq = (legacyKeys?.groqApiKey ?? loadSavedGroqKey()).trim();
  const legacyGemini = (legacyKeys?.geminiApiKey ?? loadSavedGeminiKey()).trim();

  // 2) All distinct keys on SAME provider across other agents (even if disabled, saved keys remain usable as backup!)
  for (const otherId of DEFAULT_BORROW_ORDER) {
    if (otherId === agentId) continue;
    const otherCfg = configs[otherId];
    if (otherCfg && otherCfg.provider === primaryProvider && otherCfg.apiKey.trim()) {
      pushUnique({
        provider: primaryProvider,
        apiKey: otherCfg.apiKey,
        sourceAgentId: otherId,
        isFallbackKey: true,
        isFallbackProvider: false,
      });
    }
  }
  const sameLegacy = primaryProvider === 'groq' ? legacyGroq : legacyGemini;
  if (sameLegacy) {
    pushUnique({
      provider: primaryProvider,
      apiKey: sameLegacy,
      sourceAgentId: 'legacy',
      isFallbackKey: true,
      isFallbackProvider: false,
    });
  }

  // Transcriber (Groq Whisper) strictly accepts Groq keys — never try Gemini keys on Whisper!
  if (agentId === 'transcriber' || !allowFallback) {
    return pool;
  }

  // 3) All distinct keys on ALTERNATE provider across all agents + legacy
  const altProvider: DirectorProvider = primaryProvider === 'gemini' ? 'groq' : 'gemini';
  for (const otherId of [agentId, ...DEFAULT_BORROW_ORDER]) {
    const otherCfg = configs[otherId];
    if (otherCfg && otherCfg.provider === altProvider && otherCfg.apiKey.trim()) {
      pushUnique({
        provider: altProvider,
        apiKey: otherCfg.apiKey,
        sourceAgentId: otherId,
        isFallbackKey: true,
        isFallbackProvider: true,
      });
    }
  }
  const altLegacy = altProvider === 'groq' ? legacyGroq : legacyGemini;
  if (altLegacy) {
    pushUnique({
      provider: altProvider,
      apiKey: altLegacy,
      sourceAgentId: 'legacy',
      isFallbackKey: true,
      isFallbackProvider: true,
    });
  }

  return pool;
}

export function resolveAgentCredential(
  agentId: AgentId,
  configs: AgentConfigsMap,
  allowFallback: boolean,
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string }
): ResolvedAgentCredential | null {
  const pool = buildAgentCredentialPool(agentId, configs, allowFallback, legacyKeys);
  return pool[0] ?? null;
}

export function resolveAlternateProviderCredential(
  currentProvider: DirectorProvider,
  configs: AgentConfigsMap,
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string }
): ResolvedAgentCredential | null {
  const altProvider: DirectorProvider = currentProvider === 'gemini' ? 'groq' : 'gemini';
  const legacyGroq = (legacyKeys?.groqApiKey ?? loadSavedGroqKey()).trim();
  const legacyGemini = (legacyKeys?.geminiApiKey ?? loadSavedGeminiKey()).trim();

  for (const id of DEFAULT_BORROW_ORDER) {
    const cfg = configs[id];
    if (cfg && cfg.provider === altProvider && cfg.apiKey.trim()) {
      return {
        provider: altProvider,
        apiKey: cfg.apiKey.trim(),
        sourceAgentId: id,
        isFallbackKey: true,
        isFallbackProvider: true,
      };
    }
  }
  const altLegacy = altProvider === 'groq' ? legacyGroq : legacyGemini;
  if (altLegacy) {
    return {
      provider: altProvider,
      apiKey: altLegacy,
      sourceAgentId: 'legacy',
      isFallbackKey: true,
      isFallbackProvider: true,
    };
  }
  return null;
}

export function getAgentSourceShortName(sourceAgentId: AgentId | 'legacy'): string {
  if (sourceAgentId === 'legacy') return 'Kayıtlı Anahtar';
  return AGENT_DEFINITIONS.find((d) => d.id === sourceAgentId)?.shortName ?? sourceAgentId;
}

export function getAgentKeyBadgeInfo(
  agentId: AgentId,
  configs: AgentConfigsMap,
  allowFallback: boolean
): {
  status: 'own' | 'fallback' | 'disabled' | 'missing';
  label: string;
} {
  if (!isAgentEnabled(agentId, configs)) {
    return { status: 'disabled', label: 'Kapalı · Yönetmen devralır' };
  }
  const ownKey = configs[agentId]?.apiKey?.trim() || '';
  if (ownKey) {
    return { status: 'own', label: maskApiKey(ownKey) };
  }
  const resolved = resolveAgentCredential(agentId, configs, allowFallback);
  if (resolved) {
    const providerLabel = resolved.provider === 'gemini' ? 'Gemini' : 'Groq';
    const srcLabel = getAgentSourceShortName(resolved.sourceAgentId);
    return {
      status: 'fallback',
      label:
        resolved.sourceAgentId === 'legacy'
          ? `Yedek: Kayıtlı ${providerLabel}`
          : `Yedek: ${srcLabel} (${providerLabel})`,
    };
  }
  return { status: 'missing', label: 'Girilmedi' };
}

export function hasAnyConfiguredKey(configs: AgentConfigsMap): boolean {
  return (
    AGENT_DEFINITIONS.some((d) => configs[d.id]?.apiKey?.trim().length > 0) ||
    loadSavedGroqKey().trim().length > 0 ||
    loadSavedGeminiKey().trim().length > 0
  );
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
