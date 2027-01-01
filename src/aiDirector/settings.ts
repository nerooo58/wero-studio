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
  ApiPoolKeyEntry,
  DirectorMediaNote,
  DirectorProvider,
  DirectorRunMode,
  DirectorVideoStyle,
} from './types';

const PROVIDER_STORAGE_KEY = 'wero_ai_director_provider_v1';
const FALLBACK_STORAGE_KEY = 'wero_ai_director_fallback_v1';
const MEDIA_NOTES_STORAGE_KEY = 'wero_ai_director_media_notes_v1';
const PREFS_STORAGE_KEY = 'wero_ai_director_prefs_v1';
const AGENT_CONFIGS_STORAGE_KEY = 'wero_ai_agents_v1';
const API_POOL_STORAGE_KEY = 'wero_ai_api_pool_v1';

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
  runMode?: DirectorRunMode;
  primaryProvider: DirectorProvider;
  allowFallback: boolean;
  skipVision?: boolean;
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

    // Keep legacy Subtitle Editor keys in sync without clobbering the centralized API Pool
    const hasPool = Boolean(window.localStorage.getItem(API_POOL_STORAGE_KEY));
    if (!hasPool) {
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

export function detectApiKeyProvider(key: string): DirectorProvider | null {
  const clean = key.trim();
  if (!clean) return null;
  if (clean.startsWith('gsk_')) return 'groq';
  if (clean.startsWith('AIza')) return 'gemini';
  return null;
}

function createPoolKeyId(): string {
  return `pk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function buildDefaultPoolLabel(
  existing: ApiPoolKeyEntry[],
  provider: DirectorProvider,
  hint?: string
): string {
  if (hint && hint.trim()) return hint.trim().slice(0, 32);
  const count = existing.filter((e) => e.provider === provider).length + 1;
  return provider === 'gemini' ? `Gemini Hesap ${count}` : `Groq Hesap ${count}`;
}

function syncLegacyKeysFromPool(pool: ApiPoolKeyEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    const enabledGroq = pool.find((e) => e.enabled && e.provider === 'groq' && e.apiKey.trim());
    const anyGroq = pool.find((e) => e.provider === 'groq' && e.apiKey.trim());
    const groqVal = enabledGroq?.apiKey.trim() || anyGroq?.apiKey.trim() || '';
    if (groqVal) {
      saveGroqKey(groqVal);
    } else {
      clearSavedGroqKey();
    }

    const enabledGemini = pool.find((e) => e.enabled && e.provider === 'gemini' && e.apiKey.trim());
    const anyGemini = pool.find((e) => e.provider === 'gemini' && e.apiKey.trim());
    const geminiVal = enabledGemini?.apiKey.trim() || anyGemini?.apiKey.trim() || '';
    if (geminiVal) {
      saveGeminiKey(geminiVal);
    } else {
      clearSavedGeminiKey();
    }
  } catch {
    // Ignore storage errors
  }
}

export function saveApiPool(pool: ApiPoolKeyEntry[]): ApiPoolKeyEntry[] {
  const deduped: ApiPoolKeyEntry[] = [];
  const seen = new Set<string>();
  const validAgentIds = new Set<AgentId>(AGENT_DEFINITIONS.map((d) => d.id));

  for (const raw of pool) {
    const cleanKey = (raw.apiKey || '').trim();
    if (!cleanKey) continue;
    const provider: DirectorProvider = raw.provider === 'groq' ? 'groq' : 'gemini';
    const dedupeId = `${provider}:${cleanKey}`;
    if (seen.has(dedupeId)) continue;
    seen.add(dedupeId);
    const label =
      typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim().slice(0, 32)
        : buildDefaultPoolLabel(deduped, provider);
    const pinnedAgentId =
      raw.pinnedAgentId &&
      validAgentIds.has(raw.pinnedAgentId) &&
      !(raw.pinnedAgentId === 'transcriber' && provider !== 'groq')
        ? raw.pinnedAgentId
        : undefined;

    deduped.push({
      id: raw.id || createPoolKeyId(),
      label,
      provider,
      apiKey: cleanKey,
      enabled: raw.enabled !== false,
      pinnedAgentId,
      lastTestStatus:
        raw.lastTestStatus === 'ready' ||
        raw.lastTestStatus === 'invalid' ||
        raw.lastTestStatus === 'limited'
          ? raw.lastTestStatus
          : undefined,
      lastTestMessage:
        typeof raw.lastTestMessage === 'string' ? raw.lastTestMessage.slice(0, 120) : undefined,
      lastTestedAt:
        typeof raw.lastTestedAt === 'number' && Number.isFinite(raw.lastTestedAt)
          ? raw.lastTestedAt
          : undefined,
      createdAt:
        typeof raw.createdAt === 'number' && Number.isFinite(raw.createdAt)
          ? raw.createdAt
          : Date.now(),
    });
  }

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(API_POOL_STORAGE_KEY, JSON.stringify(deduped));
    } catch {
      // Ignore storage quota errors
    }
    syncLegacyKeysFromPool(deduped);
  }

  return deduped;
}

/**
 * Loads the centralized API Pool and losslessly migrates any previously saved
 * per-agent keys (wero_ai_agents_v1) or legacy Subtitle Editor keys without duplication.
 */
export function loadApiPool(): ApiPoolKeyEntry[] {
  if (typeof window === 'undefined') return [];

  let savedPool: ApiPoolKeyEntry[] = [];
  let hadSavedPool = false;

  try {
    const raw = window.localStorage.getItem(API_POOL_STORAGE_KEY);
    if (raw) {
      hadSavedPool = true;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        savedPool = parsed.filter(
          (item): item is ApiPoolKeyEntry =>
            Boolean(item) &&
            typeof item === 'object' &&
            typeof (item as ApiPoolKeyEntry).apiKey === 'string' &&
            (item as ApiPoolKeyEntry).apiKey.trim().length > 0
        );
      }
    }
  } catch {
    savedPool = [];
  }

  // Build deduplicated base from saved pool
  const merged: ApiPoolKeyEntry[] = [];
  const seen = new Set<string>();
  const addIfMissing = (
    provider: DirectorProvider,
    apiKey: string,
    hint?: string,
    existingEntry?: Partial<ApiPoolKeyEntry>
  ): boolean => {
    const clean = apiKey.trim();
    if (!clean) return false;
    const detected = detectApiKeyProvider(clean);
    const effectiveProvider: DirectorProvider = detected ?? provider;
    const dedupeId = `${effectiveProvider}:${clean}`;
    if (seen.has(dedupeId)) return false;
    seen.add(dedupeId);
    merged.push({
      id: existingEntry?.id || createPoolKeyId(),
      label:
        existingEntry?.label?.trim() ||
        buildDefaultPoolLabel(merged, effectiveProvider, hint),
      provider: effectiveProvider,
      apiKey: clean,
      enabled: existingEntry?.enabled !== false,
      pinnedAgentId: existingEntry?.pinnedAgentId,
      lastTestStatus: existingEntry?.lastTestStatus,
      lastTestMessage: existingEntry?.lastTestMessage,
      lastTestedAt: existingEntry?.lastTestedAt,
      createdAt: existingEntry?.createdAt ?? Date.now(),
    });
    return true;
  };

  for (const entry of savedPool) {
    addIfMissing(entry.provider === 'groq' ? 'groq' : 'gemini', entry.apiKey, entry.label, entry);
  }

  // Non-destructive migration: import any existing per-agent or legacy keys NOT yet in the pool
  // Only auto-migrate when no pool has been saved yet, so explicit user deletions stay deleted!
  let didMigrate = false;
  if (!hadSavedPool) {
    try {
      const agentsRaw = window.localStorage.getItem(AGENT_CONFIGS_STORAGE_KEY);
      if (agentsRaw) {
        const parsedAgents = JSON.parse(agentsRaw) as Partial<Record<AgentId, Partial<AgentConfig>>>;
        for (const def of AGENT_DEFINITIONS) {
          const ag = parsedAgents[def.id];
          if (!ag?.apiKey || !ag.apiKey.trim()) continue;
          const prov: DirectorProvider =
            def.id === 'transcriber'
              ? 'groq'
              : ag.provider === 'groq'
                ? 'groq'
                : 'gemini';
          if (addIfMissing(prov, ag.apiKey, `${def.shortName} (${prov === 'gemini' ? 'Gemini' : 'Groq'})`)) {
            didMigrate = true;
          }
        }
      }
    } catch {
      // Ignore malformed legacy storage
    }

    const legacyGemini = loadSavedGeminiKey().trim();
    if (legacyGemini && addIfMissing('gemini', legacyGemini, 'Kayıtlı Gemini')) {
      didMigrate = true;
    }

    const legacyGroq = loadSavedGroqKey().trim();
    if (legacyGroq && addIfMissing('groq', legacyGroq, 'Kayıtlı Groq')) {
      didMigrate = true;
    }
  }

  if (!hadSavedPool || didMigrate) {
    return saveApiPool(merged);
  }

  return merged;
}

export function addOrUpdatePoolKey(
  pool: ApiPoolKeyEntry[],
  input: {
    label?: string;
    provider?: DirectorProvider | 'auto';
    apiKey: string;
    pinnedAgentId?: AgentId;
  }
): { pool: ApiPoolKeyEntry[]; addedEntry?: ApiPoolKeyEntry; error?: string } {
  const cleanKey = input.apiKey.trim();
  if (!cleanKey) {
    return { pool, error: 'Lütfen geçerli bir API anahtarı yapıştırın.' };
  }
  const detected = detectApiKeyProvider(cleanKey);
  const resolvedProvider: DirectorProvider =
    input.provider && input.provider !== 'auto'
      ? input.provider
      : detected ?? 'gemini';

  const duplicate = pool.find(
    (e) => e.provider === resolvedProvider && e.apiKey.trim() === cleanKey
  );
  if (duplicate) {
    return {
      pool,
      error: `Bu anahtar havuzda zaten kayıtlı ("${duplicate.label}").`,
    };
  }

  const label =
    input.label && input.label.trim()
      ? input.label.trim().slice(0, 32)
      : buildDefaultPoolLabel(pool, resolvedProvider);

  const entry: ApiPoolKeyEntry = {
    id: createPoolKeyId(),
    label,
    provider: resolvedProvider,
    apiKey: cleanKey,
    enabled: true,
    pinnedAgentId:
      input.pinnedAgentId === 'transcriber' && resolvedProvider !== 'groq'
        ? undefined
        : input.pinnedAgentId,
    createdAt: Date.now(),
  };

  const next = saveApiPool([...pool, entry]);
  return { pool: next, addedEntry: entry };
}

export function removePoolKey(pool: ApiPoolKeyEntry[], keyId: string): ApiPoolKeyEntry[] {
  return saveApiPool(pool.filter((e) => e.id !== keyId));
}

export function togglePoolKeyEnabled(pool: ApiPoolKeyEntry[], keyId: string): ApiPoolKeyEntry[] {
  return saveApiPool(
    pool.map((e) => (e.id === keyId ? { ...e, enabled: !e.enabled } : e))
  );
}

export function setPoolKeyPin(
  pool: ApiPoolKeyEntry[],
  keyId: string,
  pinnedAgentId?: AgentId
): ApiPoolKeyEntry[] {
  return saveApiPool(
    pool.map((e) =>
      e.id === keyId
        ? {
            ...e,
            pinnedAgentId:
              pinnedAgentId === 'transcriber' && e.provider !== 'groq'
                ? undefined
                : pinnedAgentId,
          }
        : e
    )
  );
}

export function updatePoolKeyTestResult(
  pool: ApiPoolKeyEntry[],
  keyId: string,
  result: { status: 'ready' | 'invalid' | 'limited'; message: string }
): ApiPoolKeyEntry[] {
  return saveApiPool(
    pool.map((e) =>
      e.id === keyId
        ? {
            ...e,
            lastTestStatus: result.status,
            lastTestMessage: result.message.slice(0, 120),
            lastTestedAt: Date.now(),
          }
        : e
    )
  );
}

export interface ResolvedAgentCredential {
  provider: DirectorProvider;
  apiKey: string;
  sourceAgentId: AgentId | 'legacy' | 'pool';
  keyId?: string;
  label?: string;
  isPinned?: boolean;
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
 * Builds a deduplicated, stage-compatible credential swarm pool for an active agent:
 * 1) Keys explicitly pinned to this agent (if enabled and compatible).
 * 2) ALL other enabled keys in the Central API Pool on the agent's preferred provider.
 * 3) Legacy / per-agent saved keys on the same provider (for backward compatibility).
 * 4) If allowFallback is true (and NOT Groq Whisper transcriber), ALL enabled keys on the alternate provider.
 */
export function buildAgentCredentialPool(
  agentId: AgentId,
  configs: AgentConfigsMap,
  allowFallback: boolean,
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string },
  explicitApiPool?: ApiPoolKeyEntry[]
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

  const apiPool = explicitApiPool ?? loadApiPool();
  const statusRank = (s?: ApiPoolKeyEntry['lastTestStatus']): number =>
    s === 'invalid' ? 2 : s === 'limited' ? 1 : 0;
  const enabledPool = apiPool
    .filter((e) => e.enabled && e.apiKey.trim().length > 0)
    .sort((a, b) => statusRank(a.lastTestStatus) - statusRank(b.lastTestStatus));
  const cfg = configs[agentId];
  const primaryProvider: DirectorProvider =
    agentId === 'transcriber' ? 'groq' : cfg?.provider ?? 'gemini';
  const altProvider: DirectorProvider = primaryProvider === 'gemini' ? 'groq' : 'gemini';

  // 1) Keys explicitly pinned to this agent on its primary provider
  for (const entry of enabledPool) {
    if (entry.pinnedAgentId === agentId && entry.provider === primaryProvider) {
      pushUnique({
        provider: entry.provider,
        apiKey: entry.apiKey,
        sourceAgentId: 'pool',
        keyId: entry.id,
        label: entry.label,
        isPinned: true,
        isFallbackKey: false,
        isFallbackProvider: false,
      });
    }
  }

  // 2) All enabled keys in Central Pool on primary provider (swarm sharing!)
  for (const entry of enabledPool) {
    if (entry.provider === primaryProvider) {
      pushUnique({
        provider: entry.provider,
        apiKey: entry.apiKey,
        sourceAgentId: 'pool',
        keyId: entry.id,
        label: entry.label,
        isPinned: entry.pinnedAgentId === agentId,
        isFallbackKey: false,
        isFallbackProvider: false,
      });
    }
  }

  // Only include legacy/per-agent keys when caller didn't supply a managed pool or when keys aren't already in pool
  const useLegacyFallback = !explicitApiPool && apiPool.length === 0;
  if (useLegacyFallback) {
    const ownKey = cfg?.apiKey?.trim() || '';
    if (ownKey) {
      pushUnique({
        provider: primaryProvider,
        apiKey: ownKey,
        sourceAgentId: agentId,
        label: getAgentSourceShortName(agentId),
        isFallbackKey: false,
        isFallbackProvider: false,
      });
    }
    for (const otherId of DEFAULT_BORROW_ORDER) {
      if (otherId === agentId) continue;
      const otherCfg = configs[otherId];
      if (otherCfg && otherCfg.provider === primaryProvider && otherCfg.apiKey.trim()) {
        pushUnique({
          provider: primaryProvider,
          apiKey: otherCfg.apiKey,
          sourceAgentId: otherId,
          label: getAgentSourceShortName(otherId),
          isFallbackKey: true,
          isFallbackProvider: false,
        });
      }
    }
  }

  // Explicit runtime-passed legacy keys (e.g. unit call or Subtitle Editor bridge)
  const runtimeSameLegacy =
    primaryProvider === 'groq' ? legacyKeys?.groqApiKey?.trim() : legacyKeys?.geminiApiKey?.trim();
  if (runtimeSameLegacy && (apiPool.length === 0 || !apiPool.some((e) => e.apiKey.trim() === runtimeSameLegacy))) {
    pushUnique({
      provider: primaryProvider,
      apiKey: runtimeSameLegacy,
      sourceAgentId: 'legacy',
      label: `Kayıtlı ${primaryProvider === 'groq' ? 'Groq' : 'Gemini'}`,
      isFallbackKey: true,
      isFallbackProvider: false,
    });
  }

  // Transcriber (Groq Whisper) strictly accepts Groq keys — never try Gemini keys on Whisper!
  if (agentId === 'transcriber' || !allowFallback) {
    return pool;
  }

  // 3) Pinned alternate-provider keys first, then all enabled alternate-provider keys from Central Pool
  for (const entry of enabledPool) {
    if (entry.pinnedAgentId === agentId && entry.provider === altProvider) {
      pushUnique({
        provider: entry.provider,
        apiKey: entry.apiKey,
        sourceAgentId: 'pool',
        keyId: entry.id,
        label: entry.label,
        isPinned: true,
        isFallbackKey: true,
        isFallbackProvider: true,
      });
    }
  }
  for (const entry of enabledPool) {
    if (entry.provider === altProvider) {
      pushUnique({
        provider: entry.provider,
        apiKey: entry.apiKey,
        sourceAgentId: 'pool',
        keyId: entry.id,
        label: entry.label,
        isPinned: entry.pinnedAgentId === agentId,
        isFallbackKey: true,
        isFallbackProvider: true,
      });
    }
  }

  const runtimeAltLegacy =
    altProvider === 'groq' ? legacyKeys?.groqApiKey?.trim() : legacyKeys?.geminiApiKey?.trim();
  if (runtimeAltLegacy && (apiPool.length === 0 || !apiPool.some((e) => e.apiKey.trim() === runtimeAltLegacy))) {
    pushUnique({
      provider: altProvider,
      apiKey: runtimeAltLegacy,
      sourceAgentId: 'legacy',
      label: `Kayıtlı ${altProvider === 'groq' ? 'Groq' : 'Gemini'}`,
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
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string },
  explicitApiPool?: ApiPoolKeyEntry[]
): ResolvedAgentCredential | null {
  const pool = buildAgentCredentialPool(agentId, configs, allowFallback, legacyKeys, explicitApiPool);
  return pool[0] ?? null;
}

export function resolveAlternateProviderCredential(
  currentProvider: DirectorProvider,
  configs: AgentConfigsMap,
  legacyKeys?: { groqApiKey?: string; geminiApiKey?: string },
  explicitApiPool?: ApiPoolKeyEntry[]
): ResolvedAgentCredential | null {
  const altProvider: DirectorProvider = currentProvider === 'gemini' ? 'groq' : 'gemini';
  const apiPool = explicitApiPool ?? loadApiPool();
  const match = apiPool.find(
    (e) => e.enabled && e.provider === altProvider && e.apiKey.trim().length > 0
  );
  if (match) {
    return {
      provider: altProvider,
      apiKey: match.apiKey.trim(),
      sourceAgentId: 'pool',
      keyId: match.id,
      label: match.label,
      isFallbackKey: true,
      isFallbackProvider: true,
    };
  }
  const legacyGroq = (legacyKeys?.groqApiKey ?? loadSavedGroqKey()).trim();
  const legacyGemini = (legacyKeys?.geminiApiKey ?? loadSavedGeminiKey()).trim();

  for (const id of DEFAULT_BORROW_ORDER) {
    const cfg = configs[id];
    if (cfg && cfg.provider === altProvider && cfg.apiKey.trim()) {
      return {
        provider: altProvider,
        apiKey: cfg.apiKey.trim(),
        sourceAgentId: id,
        label: getAgentSourceShortName(id),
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
      label: `Kayıtlı ${altProvider === 'groq' ? 'Groq' : 'Gemini'}`,
      isFallbackKey: true,
      isFallbackProvider: true,
    };
  }
  return null;
}

export function getAgentSourceShortName(sourceAgentId: AgentId | 'legacy' | 'pool'): string {
  if (sourceAgentId === 'pool') return 'API Havuzu';
  if (sourceAgentId === 'legacy') return 'Kayıtlı Anahtar';
  return AGENT_DEFINITIONS.find((d) => d.id === sourceAgentId)?.shortName ?? sourceAgentId;
}

export function getAgentKeyBadgeInfo(
  agentId: AgentId,
  configs: AgentConfigsMap,
  allowFallback: boolean,
  explicitApiPool?: ApiPoolKeyEntry[]
): {
  status: 'own' | 'fallback' | 'disabled' | 'missing';
  label: string;
} {
  if (!isAgentEnabled(agentId, configs)) {
    return { status: 'disabled', label: 'Kapalı · Yönetmen devralır' };
  }
  const apiPool = explicitApiPool ?? loadApiPool();
  const enabledPool = apiPool.filter((e) => e.enabled && e.apiKey.trim().length > 0);
  const pinned = enabledPool.find(
    (e) =>
      e.pinnedAgentId === agentId &&
      (agentId !== 'transcriber' || e.provider === 'groq')
  );
  if (pinned) {
    return { status: 'own', label: `Sabit: ${pinned.label}` };
  }

  const compatiblePool = buildAgentCredentialPool(agentId, configs, allowFallback, undefined, apiPool);
  if (compatiblePool.length > 0) {
    const primaryProvider: DirectorProvider =
      agentId === 'transcriber' ? 'groq' : configs[agentId]?.provider ?? 'gemini';
    const sameCount = compatiblePool.filter((c) => c.provider === primaryProvider).length;
    if (sameCount > 0) {
      return {
        status: 'own',
        label: `Havuz · ${sameCount} ${primaryProvider === 'gemini' ? 'Gemini' : 'Groq'}`,
      };
    }
    return {
      status: 'fallback',
      label: `Yedek Havuz · ${compatiblePool.length} anahtar`,
    };
  }
  return { status: 'missing', label: 'Havuzda anahtar yok' };
}

export function hasAnyConfiguredKey(
  configs: AgentConfigsMap,
  explicitApiPool?: ApiPoolKeyEntry[]
): boolean {
  const pool = explicitApiPool ?? loadApiPool();
  if (pool.some((e) => e.enabled && e.apiKey.trim().length > 0)) {
    return true;
  }
  if (explicitApiPool) {
    return false;
  }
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
    runMode: 'hybrid',
    primaryProvider: loadDirectorProvider(),
    allowFallback: loadDirectorFallbackEnabled(),
    skipVision: false,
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
      runMode:
        parsed.runMode === 'full_ai' || (parsed.runMode as string) === 'ai'
          ? 'full_ai'
          : 'hybrid',
      primaryProvider: parsed.primaryProvider === 'groq' ? 'groq' : loadDirectorProvider(),
      allowFallback:
        typeof parsed.allowFallback === 'boolean'
          ? parsed.allowFallback
          : loadDirectorFallbackEnabled(),
      skipVision: typeof parsed.skipVision === 'boolean' ? parsed.skipVision : false,
    };
  } catch {
    return defaultPrefs;
  }
}

export function saveDirectorPrefs(prefs: DirectorSavedPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    const safeMode: DirectorRunMode =
      prefs.runMode === 'full_ai' || (prefs.runMode as string) === 'ai' ? 'full_ai' : 'hybrid';
    window.localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({
        prompt: prefs.prompt.slice(0, 4000),
        videoStyle: prefs.videoStyle,
        runMode: safeMode,
        primaryProvider: prefs.primaryProvider,
        allowFallback: prefs.allowFallback,
        skipVision: Boolean(prefs.skipVision),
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

// ===== Zero Mod: Local-Only Stock Media API Keys & Prefs (NO hardcoded keys) =====
const STOCK_MEDIA_KEYS_STORAGE_KEY = 'wero_stock_media_keys_v1';
const ZERO_MODE_PREFS_STORAGE_KEY = 'wero_zero_mode_prefs_v1';

export interface StockMediaKeys {
  pexelsApiKey: string;
  pixabayApiKey: string;
}

export interface ZeroModePrefs {
  autoFetchMissingStockMedia: boolean;
  autoCleanupTempStock: boolean;
  includeStockAttribution: boolean;
}

export function loadStockMediaKeys(): StockMediaKeys {
  const fallback: StockMediaKeys = { pexelsApiKey: '', pixabayApiKey: '' };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(STOCK_MEDIA_KEYS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StockMediaKeys>;
    return {
      pexelsApiKey: typeof parsed.pexelsApiKey === 'string' ? parsed.pexelsApiKey.trim() : '',
      pixabayApiKey: typeof parsed.pixabayApiKey === 'string' ? parsed.pixabayApiKey.trim() : '',
    };
  } catch {
    return fallback;
  }
}

export function saveStockMediaKeys(keys: Partial<StockMediaKeys>): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadStockMediaKeys();
    const next: StockMediaKeys = {
      pexelsApiKey:
        typeof keys.pexelsApiKey === 'string' ? keys.pexelsApiKey.trim() : prev.pexelsApiKey,
      pixabayApiKey:
        typeof keys.pixabayApiKey === 'string' ? keys.pixabayApiKey.trim() : prev.pixabayApiKey,
    };
    window.localStorage.setItem(STOCK_MEDIA_KEYS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStockMediaKeys(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STOCK_MEDIA_KEYS_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function hasAnyStockMediaKey(keys?: Partial<StockMediaKeys>): boolean {
  const effective = keys ?? loadStockMediaKeys();
  return Boolean(effective.pexelsApiKey?.trim() || effective.pixabayApiKey?.trim());
}

export function loadZeroModePrefs(): ZeroModePrefs {
  const defaults: ZeroModePrefs = {
    autoFetchMissingStockMedia: false,
    autoCleanupTempStock: false,
    includeStockAttribution: true,
  };
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(ZERO_MODE_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<ZeroModePrefs>;
    return {
      autoFetchMissingStockMedia:
        typeof parsed.autoFetchMissingStockMedia === 'boolean'
          ? parsed.autoFetchMissingStockMedia
          : defaults.autoFetchMissingStockMedia,
      autoCleanupTempStock:
        typeof parsed.autoCleanupTempStock === 'boolean'
          ? parsed.autoCleanupTempStock
          : defaults.autoCleanupTempStock,
      includeStockAttribution:
        typeof parsed.includeStockAttribution === 'boolean'
          ? parsed.includeStockAttribution
          : defaults.includeStockAttribution,
    };
  } catch {
    return defaults;
  }
}

export function saveZeroModePrefs(prefs: Partial<ZeroModePrefs>): void {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadZeroModePrefs();
    window.localStorage.setItem(
      ZERO_MODE_PREFS_STORAGE_KEY,
      JSON.stringify({
        autoFetchMissingStockMedia:
          typeof prefs.autoFetchMissingStockMedia === 'boolean'
            ? prefs.autoFetchMissingStockMedia
            : prev.autoFetchMissingStockMedia,
        autoCleanupTempStock:
          typeof prefs.autoCleanupTempStock === 'boolean'
            ? prefs.autoCleanupTempStock
            : prev.autoCleanupTempStock,
        includeStockAttribution:
          typeof prefs.includeStockAttribution === 'boolean'
            ? prefs.includeStockAttribution
            : prev.includeStockAttribution,
      })
    );
  } catch {
    // Ignore
  }
}
