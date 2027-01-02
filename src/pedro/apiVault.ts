import { loadPedroApiKeys, savePedroApiKeys } from './pedroStorage';

export type ApiVaultProviderType =
  | 'gemini'
  | 'youtube'
  | 'groq'
  | 'pixabay'
  | 'openai'
  | 'github'
  | 'slack'
  | 'custom';

export interface ApiProviderOption {
  type: ApiVaultProviderType;
  label: string;
  badge: string;
  defaultLabel: string;
  defaultBaseUrl: string;
}

export const API_PROVIDER_OPTIONS: ApiProviderOption[] = [
  {
    type: 'gemini',
    label: 'Gemini (Pedro Canlı Ses & Beyin)',
    badge: 'Gemini',
    defaultLabel: 'Gemini Live API',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
  },
  {
    type: 'youtube',
    label: 'YouTube Data API',
    badge: 'YouTube',
    defaultLabel: 'YouTube Data API',
    defaultBaseUrl: 'https://www.googleapis.com/youtube/v3',
  },
  {
    type: 'groq',
    label: 'Groq API',
    badge: 'Groq',
    defaultLabel: 'Groq API',
    defaultBaseUrl: 'https://api.groq.com/openai/v1',
  },
  {
    type: 'pixabay',
    label: 'Pixabay API',
    badge: 'Pixabay',
    defaultLabel: 'Pixabay API',
    defaultBaseUrl: 'https://pixabay.com/api',
  },
  {
    type: 'openai',
    label: 'OpenAI API',
    badge: 'OpenAI',
    defaultLabel: 'OpenAI API',
    defaultBaseUrl: 'https://api.openai.com/v1',
  },
  {
    type: 'github',
    label: 'GitHub API',
    badge: 'GitHub',
    defaultLabel: 'GitHub API',
    defaultBaseUrl: 'https://api.github.com',
  },
  {
    type: 'custom',
    label: 'Özel REST API',
    badge: 'Özel API',
    defaultLabel: 'Özel REST API',
    defaultBaseUrl: '',
  },
];

export const API_VAULT_UPDATED_EVENT = 'pedro-api-vault-updated';

export type ApiVaultErrorKind =
  | 'quota'
  | 'auth'
  | 'model'
  | 'bad_request'
  | 'network'
  | 'other';

export interface ApiVaultTestResult {
  ok: boolean;
  status?: number;
  message: string;
  errorKind?: ApiVaultErrorKind;
  meta?: Record<string, unknown>;
}

export type ApiVaultPoolStatus = 'active' | 'standby' | 'cooldown' | 'error' | 'disabled';

export interface ApiVaultEntry {
  id: string;
  label: string;
  type: ApiVaultProviderType;
  key: string;
  baseUrl?: string;
  enabled: boolean;
  cooldownUntil?: number;
  lastError?: string;
  lastErrorKind?: ApiVaultErrorKind;
  lastErrorCode?: number | string;
  createdAt: number;
  updatedAt: number;
}

export interface CallExternalApiOptions {
  onFailover?: (fromLabel: string, toLabel: string, reason: string) => void;
}

export interface DetectedApiInfo {
  type: ApiVaultProviderType;
  defaultLabel: string;
  badge: string;
  defaultBaseUrl: string;
}

export interface CallExternalApiArgs {
  apiName?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface CallExternalApiResult {
  ok: boolean;
  apiName?: string;
  status?: number;
  statusText?: string;
  data?: unknown;
  error?: string;
}

const VAULT_STORAGE_KEY = 'pedro_api_vault_v1';
const VAULT_MIGRATED_KEY = 'pedro_api_vault_migrated_v1';
const MAX_RESPONSE_CHARS = 12_000;
export const QUOTA_COOLDOWN_MS = 45 * 1000;
const QUOTA_BODY_REGEX =
  /\bresource_exhausted\b|quota.?exceeded|rate.?limit|too.?many.?requests|insufficient_quota/i;
const AUTH_BODY_REGEX =
  /\bapi.?key.?(?:invalid|not.?valid|expired)\b|\bpermission_denied\b|\bunauthenticated\b|invalid.?api.?key|unauthorized/i;
const MODEL_BODY_REGEX =
  /not.?found|not.?supported|bidigeneratecontent|unknown model/i;

const activeCursorByType: Partial<Record<ApiVaultProviderType, string>> = {};

export function resetApiVaultRotationForTests(): void {
  for (const key of Object.keys(activeCursorByType) as ApiVaultProviderType[]) {
    delete activeCursorByType[key];
  }
}

export function classifyHttpApiError(
  status: number | undefined,
  rawMessage = ''
): ApiVaultErrorKind {
  const msg = rawMessage || '';
  if (status === 429 || (status === undefined && QUOTA_BODY_REGEX.test(msg))) {
    return 'quota';
  }
  if (QUOTA_BODY_REGEX.test(msg) && status !== 400 && status !== 401 && status !== 403 && status !== 404) {
    return 'quota';
  }
  if (status === 401 || status === 403 || AUTH_BODY_REGEX.test(msg)) {
    return 'auth';
  }
  if (status === 404 || MODEL_BODY_REGEX.test(msg)) {
    return 'model';
  }
  if (status === 400) {
    return 'bad_request';
  }
  if (!status || status === 0) {
    return 'network';
  }
  return 'other';
}

export function isEntryInCooldown(entry: ApiVaultEntry, now = Date.now()): boolean {
  if (entry.lastErrorKind && entry.lastErrorKind !== 'quota') {
    return false;
  }
  return typeof entry.cooldownUntil === 'number' && entry.cooldownUntil > now;
}

export function isEntryInError(entry: ApiVaultEntry): boolean {
  return Boolean(
    entry.lastError && entry.lastErrorKind && entry.lastErrorKind !== 'quota'
  );
}

export function getRemainingCooldownSeconds(entry: ApiVaultEntry, now = Date.now()): number {
  if (!isEntryInCooldown(entry, now) || typeof entry.cooldownUntil !== 'number') return 0;
  return Math.max(1, Math.ceil((entry.cooldownUntil - now) / 1000));
}

export function getVaultPoolStatus(
  entry: ApiVaultEntry,
  allEntries: ApiVaultEntry[],
  now = Date.now()
): ApiVaultPoolStatus {
  if (!entry.enabled || !entry.key.trim()) return 'disabled';
  if (isEntryInCooldown(entry, now)) return 'cooldown';
  if (isEntryInError(entry)) return 'error';
  const healthyOfType = allEntries.filter(
    (e) =>
      e.enabled &&
      e.key.trim() &&
      e.type === entry.type &&
      !isEntryInCooldown(e, now) &&
      !isEntryInError(e)
  );
  const cursorId = activeCursorByType[entry.type];
  const cursorMatch = cursorId ? healthyOfType.find((e) => e.id === cursorId) : undefined;
  const activeEntry = cursorMatch || healthyOfType[0];
  return activeEntry && activeEntry.id === entry.id ? 'active' : 'standby';
}

function getCyclicPoolEntries(
  entries: ApiVaultEntry[],
  type: ApiVaultProviderType,
  startAfterId?: string | null
): ApiVaultEntry[] {
  const enabledOfType = entries.filter((e) => e.enabled && e.type === type && e.key.trim());
  const n = enabledOfType.length;
  if (n === 0) return [];

  let startIndex = 0;
  if (startAfterId) {
    const failedIdx = enabledOfType.findIndex(
      (e) => e.id === startAfterId || e.key.trim() === startAfterId
    );
    if (failedIdx >= 0) {
      startIndex = (failedIdx + 1) % n;
    }
  } else if (activeCursorByType[type]) {
    const cursorIdx = enabledOfType.findIndex((e) => e.id === activeCursorByType[type]);
    if (cursorIdx >= 0) {
      startIndex = cursorIdx;
    }
  }

  const ordered: ApiVaultEntry[] = [];
  for (let offset = 0; offset < n; offset += 1) {
    ordered.push(enabledOfType[(startIndex + offset) % n]);
  }
  return ordered;
}

function pickBestEntryForType(
  entries: ApiVaultEntry[],
  type: ApiVaultProviderType,
  now = Date.now(),
  excludeIds?: ReadonlySet<string>,
  startAfterId?: string | null,
  updateCursor = true
): { entry: ApiVaultEntry; index: number; total: number } | null {
  const enabledOfType = entries.filter((e) => e.enabled && e.type === type && e.key.trim());
  if (enabledOfType.length === 0) return null;

  const cyclic = getCyclicPoolEntries(entries, type, startAfterId);
  const nonExcluded = excludeIds
    ? cyclic.filter((e) => !excludeIds.has(e.id))
    : cyclic;
  const searchPool = nonExcluded.length > 0 ? nonExcluded : cyclic;

  const healthy = searchPool.find((e) => !isEntryInCooldown(e, now) && !isEntryInError(e));
  const chosen =
    healthy ||
    searchPool.find((e) => !isEntryInError(e) && !isEntryInCooldown(e, now)) ||
    [...searchPool].sort((a, b) => (a.cooldownUntil ?? 0) - (b.cooldownUntil ?? 0))[0] ||
    searchPool[0];

  if (!chosen) return null;
  if (updateCursor) {
    activeCursorByType[type] = chosen.id;
  }
  const index = enabledOfType.findIndex((e) => e.id === chosen.id);
  return { entry: chosen, index: Math.max(0, index), total: enabledOfType.length };
}

function pickBestKeyForType(
  entries: ApiVaultEntry[],
  type: ApiVaultProviderType,
  now = Date.now(),
  updateCursor = true
): string {
  return pickBestEntryForType(entries, type, now, undefined, undefined, updateCursor)?.entry.key.trim() || '';
}

export function getDefaultLabelForType(type: ApiVaultProviderType): string {
  const opt = API_PROVIDER_OPTIONS.find((item) => item.type === type);
  if (opt) return opt.defaultLabel;
  if (type === 'slack') return 'Slack API';
  return 'Özel REST API';
}

export function getDefaultBaseUrlForType(type: ApiVaultProviderType): string {
  const opt = API_PROVIDER_OPTIONS.find((item) => item.type === type);
  if (opt) return opt.defaultBaseUrl;
  if (type === 'slack') return 'https://slack.com/api';
  return '';
}

export function detectApiProvider(rawKey: string): DetectedApiInfo {
  const k = rawKey.trim();
  if (k.startsWith('AIza')) {
    return {
      type: 'gemini',
      defaultLabel: 'Gemini Live API',
      badge: 'Gemini',
      defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    };
  }
  if (k.startsWith('gsk_')) {
    return {
      type: 'groq',
      defaultLabel: 'Groq API',
      badge: 'Groq',
      defaultBaseUrl: 'https://api.groq.com/openai/v1',
    };
  }
  if (k.startsWith('sk-')) {
    return {
      type: 'openai',
      defaultLabel: 'OpenAI API',
      badge: 'OpenAI',
      defaultBaseUrl: 'https://api.openai.com/v1',
    };
  }
  if (k.startsWith('ghp_') || k.startsWith('github_pat_')) {
    return {
      type: 'github',
      defaultLabel: 'GitHub API',
      badge: 'GitHub',
      defaultBaseUrl: 'https://api.github.com',
    };
  }
  if (k.startsWith('xoxb-')) {
    return {
      type: 'slack',
      defaultLabel: 'Slack API',
      badge: 'Slack',
      defaultBaseUrl: 'https://slack.com/api',
    };
  }
  return {
    type: 'custom',
    defaultLabel: 'Özel REST API',
    badge: 'Özel API',
    defaultBaseUrl: '',
  };
}

export function getProviderBadge(type: ApiVaultProviderType): string {
  switch (type) {
    case 'gemini':
      return 'Gemini';
    case 'youtube':
      return 'YouTube';
    case 'groq':
      return 'Groq';
    case 'openai':
      return 'OpenAI';
    case 'github':
      return 'GitHub';
    case 'slack':
      return 'Slack';
    case 'pixabay':
      return 'Pixabay';
    default:
      return 'Özel API';
  }
}

export function maskApiKey(rawKey: string): string {
  const k = rawKey.trim();
  if (!k) return '••••';
  if (k.length <= 8) {
    return `${k.slice(0, 2)}••••${k.slice(-2)}`;
  }
  return `${k.slice(0, 4)}••••••${k.slice(-4)}`;
}

function readRawVault(): ApiVaultEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(VAULT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is ApiVaultEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as ApiVaultEntry).id === 'string' &&
        typeof (item as ApiVaultEntry).key === 'string'
    );
  } catch {
    return [];
  }
}

function writeRawVault(entries: ApiVaultEntry[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(VAULT_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Keeps Wero Studio's legacy Gemini / Groq / Pixabay key readers in sync
 * whenever the Universal API Vault changes.
 */
function syncLegacyKeysFromVault(entries: ApiVaultEntry[]): void {
  const now = Date.now();
  const activeGemini = pickBestKeyForType(entries, 'gemini', now, false);
  const activeGroq = pickBestKeyForType(entries, 'groq', now, false);
  const activePixabay = pickBestKeyForType(entries, 'pixabay', now, false);
  savePedroApiKeys({
    geminiKey: activeGemini,
    groqKey: activeGroq,
    pixabayKey: activePixabay,
  });
}

function migrateLegacyKeysIfNeeded(existing: ApiVaultEntry[]): ApiVaultEntry[] {
  if (typeof window === 'undefined' || !window.localStorage) return existing;
  const alreadyMigrated = window.localStorage.getItem(VAULT_MIGRATED_KEY) === 'true';
  const legacy = loadPedroApiKeys();
  let next = [...existing];
  let changed = false;
  const now = Date.now();

  const ensureEntry = (
    keyVal: string,
    type: ApiVaultProviderType,
    label: string,
    baseUrl: string
  ) => {
    const clean = keyVal.trim();
    if (!clean) return;
    if (next.some((e) => e.key.trim() === clean)) return;
    next = [
      ...next,
      {
        id: `api-${type}-${now}-${Math.random().toString(36).slice(2, 6)}`,
        label,
        type,
        key: clean,
        baseUrl,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      },
    ];
    changed = true;
  };

  if (!alreadyMigrated || next.length === 0) {
    ensureEntry(
      legacy.geminiKey,
      'gemini',
      'Gemini Live API',
      'https://generativelanguage.googleapis.com'
    );
    ensureEntry(legacy.groqKey, 'groq', 'Groq API', 'https://api.groq.com/openai/v1');
    ensureEntry(legacy.pixabayKey, 'pixabay', 'Pixabay API', 'https://pixabay.com/api');
    try {
      window.localStorage.setItem(VAULT_MIGRATED_KEY, 'true');
    } catch {
      // Ignore
    }
  }

  if (changed) {
    writeRawVault(next);
  }
  return next;
}

export function loadApiVault(): ApiVaultEntry[] {
  const raw = readRawVault();
  return migrateLegacyKeysIfNeeded(raw);
}

export function saveApiVault(entries: ApiVaultEntry[]): ApiVaultEntry[] {
  writeRawVault(entries);
  syncLegacyKeysFromVault(entries);
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(API_VAULT_UPDATED_EVENT));
    } catch {
      // Ignore event dispatch errors in restricted contexts
    }
  }
  return entries;
}

export function getActiveKey(type: ApiVaultProviderType, now = Date.now()): string {
  const key = pickBestKeyForType(loadApiVault(), type, now);
  if (key) return key;
  const legacy = loadPedroApiKeys();
  if (type === 'gemini') return legacy.geminiKey.trim();
  if (type === 'groq') return legacy.groqKey.trim();
  if (type === 'pixabay') return legacy.pixabayKey.trim();
  return '';
}

export function addApiVaultEntry(input: {
  key: string;
  label?: string;
  type?: ApiVaultProviderType;
  baseUrl?: string;
  enabled?: boolean;
}): ApiVaultEntry | null {
  const cleanKey = input.key.trim();
  if (!cleanKey) return null;
  const detected = detectApiProvider(cleanKey);
  const finalType = input.type || detected.type;
  const defaultLabel = input.type ? getDefaultLabelForType(finalType) : detected.defaultLabel;
  const defaultBaseUrl = input.type ? getDefaultBaseUrlForType(finalType) : detected.defaultBaseUrl;
  const finalLabel = (input.label || '').trim() || defaultLabel;
  const finalBaseUrl = (input.baseUrl?.trim() || defaultBaseUrl).trim();
  const now = Date.now();
  const entry: ApiVaultEntry = {
    id: `api-${finalType}-${now}-${Math.random().toString(36).slice(2, 6)}`,
    label: finalLabel,
    type: finalType,
    key: cleanKey,
    baseUrl: finalBaseUrl || undefined,
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
  };
  const updated = [entry, ...loadApiVault()];
  saveApiVault(updated);
  return entry;
}

export function updateApiVaultEntry(
  id: string,
  patch: Partial<
    Pick<
      ApiVaultEntry,
      | 'label'
      | 'type'
      | 'key'
      | 'baseUrl'
      | 'enabled'
      | 'cooldownUntil'
      | 'lastError'
      | 'lastErrorKind'
      | 'lastErrorCode'
    >
  >
): ApiVaultEntry[] {
  const now = Date.now();
  const updated = loadApiVault().map((item) => {
    if (item.id !== id) return item;
    const clearCooldownOnEdit =
      patch.key !== undefined || patch.enabled === true || patch.type !== undefined;
    const nextType = patch.type ?? item.type;
    const nextBaseUrl =
      patch.baseUrl !== undefined
        ? patch.baseUrl.trim() || undefined
        : patch.type !== undefined && patch.type !== item.type
          ? getDefaultBaseUrlForType(nextType) || undefined
          : item.baseUrl;
    return {
      ...item,
      ...patch,
      type: nextType,
      key: patch.key !== undefined ? patch.key.trim() : item.key,
      label: patch.label !== undefined ? patch.label.trim() || item.label : item.label,
      baseUrl: nextBaseUrl,
      cooldownUntil:
        'cooldownUntil' in patch
          ? patch.cooldownUntil
          : clearCooldownOnEdit
            ? undefined
            : item.cooldownUntil,
      lastError:
        'lastError' in patch
          ? patch.lastError
          : clearCooldownOnEdit
            ? undefined
            : item.lastError,
      lastErrorKind:
        'lastErrorKind' in patch
          ? patch.lastErrorKind
          : clearCooldownOnEdit
            ? undefined
            : item.lastErrorKind,
      lastErrorCode:
        'lastErrorCode' in patch
          ? patch.lastErrorCode
          : clearCooldownOnEdit
            ? undefined
            : item.lastErrorCode,
      updatedAt: now,
    };
  });
  return saveApiVault(updated);
}

export function recordVaultKeyError(
  id: string,
  reason: string,
  kind: ApiVaultErrorKind,
  code?: number | string,
  durationMs = QUOTA_COOLDOWN_MS
): ApiVaultEntry[] {
  const cleanReason = reason.trim().slice(0, 220) || 'Bilinmeyen hata';
  if (kind === 'quota') {
    const until = Date.now() + Math.max(5_000, durationMs);
    return updateApiVaultEntry(id, {
      cooldownUntil: until,
      lastError: cleanReason,
      lastErrorKind: 'quota',
      lastErrorCode: code ?? 429,
    });
  }
  return updateApiVaultEntry(id, {
    cooldownUntil: undefined,
    lastError: cleanReason,
    lastErrorKind: kind,
    lastErrorCode: code,
  });
}

export function markVaultKeyCooldown(
  id: string,
  reason: string,
  durationMs = QUOTA_COOLDOWN_MS
): ApiVaultEntry[] {
  return recordVaultKeyError(id, reason, 'quota', 429, durationMs);
}

export function clearVaultKeyCooldown(id: string): ApiVaultEntry[] {
  return updateApiVaultEntry(id, {
    cooldownUntil: undefined,
    lastError: undefined,
    lastErrorKind: undefined,
    lastErrorCode: undefined,
  });
}

export function resetAllVaultErrors(type?: ApiVaultProviderType): ApiVaultEntry[] {
  const now = Date.now();
  const updated = loadApiVault().map((item) => {
    if (type && item.type !== type) return item;
    return {
      ...item,
      cooldownUntil: undefined,
      lastError: undefined,
      lastErrorKind: undefined,
      lastErrorCode: undefined,
      updatedAt: now,
    };
  });
  return saveApiVault(updated);
}

export function getActivePoolForType(
  type: ApiVaultProviderType,
  now = Date.now()
): ApiVaultEntry[] {
  const matching = getCyclicPoolEntries(loadApiVault(), type);
  const healthy = matching.filter((e) => !isEntryInCooldown(e, now) && !isEntryInError(e));
  const errored = matching.filter((e) => !isEntryInCooldown(e, now) && isEntryInError(e));
  const cooled = matching
    .filter((e) => isEntryInCooldown(e, now))
    .sort((a, b) => (a.cooldownUntil ?? 0) - (b.cooldownUntil ?? 0));
  return [...healthy, ...errored, ...cooled];
}

export function advanceActiveKeyAfterFailure(
  type: ApiVaultProviderType,
  failedEntryIdOrKey: string,
  excludeIds?: ReadonlySet<string>,
  now = Date.now()
): {
  id: string;
  label: string;
  key: string;
  isBackup: boolean;
  index: number;
  total: number;
} | null {
  const entries = loadApiVault();
  const nextExclude = new Set(excludeIds ?? []);
  const failedMatch = entries.find(
    (e) => e.type === type && (e.id === failedEntryIdOrKey || e.key.trim() === failedEntryIdOrKey)
  );
  if (failedMatch) {
    nextExclude.add(failedMatch.id);
  }
  const picked = pickBestEntryForType(entries, type, now, nextExclude, failedEntryIdOrKey);
  if (!picked) return null;
  const firstEnabled = entries.find((e) => e.enabled && e.type === type && e.key.trim());
  return {
    id: picked.entry.id,
    label: picked.entry.label,
    key: picked.entry.key.trim(),
    isBackup: Boolean(firstEnabled && firstEnabled.id !== picked.entry.id),
    index: picked.index,
    total: picked.total,
  };
}

export function deleteApiVaultEntry(id: string): ApiVaultEntry[] {
  const updated = loadApiVault().filter((item) => item.id !== id);
  return saveApiVault(updated);
}

export function getPrimaryGeminiEntryFromVault(
  now = Date.now(),
  excludeIds?: ReadonlySet<string>
): {
  id: string;
  label: string;
  key: string;
  isBackup: boolean;
  index?: number;
  total?: number;
} | null {
  const entries = loadApiVault();
  const picked = pickBestEntryForType(entries, 'gemini', now, excludeIds);
  if (picked) {
    const firstEnabled = entries.find((e) => e.enabled && e.type === 'gemini' && e.key.trim());
    const isBackup = picked.total > 1 && firstEnabled?.id !== picked.entry.id;
    return {
      id: picked.entry.id,
      label: picked.entry.label,
      key: picked.entry.key.trim(),
      isBackup,
      index: picked.index,
      total: picked.total,
    };
  }
  const legacyKey = loadPedroApiKeys().geminiKey.trim();
  if (legacyKey) {
    return {
      id: 'legacy-gemini',
      label: 'Gemini Live API',
      key: legacyKey,
      isBackup: false,
      index: 0,
      total: 1,
    };
  }
  return null;
}

export function getPrimaryGeminiKeyFromVault(): string {
  return getPrimaryGeminiEntryFromVault()?.key || getActiveKey('gemini');
}

function extractShortErrorMessage(rawText: string, status: number): string {
  try {
    const parsed = JSON.parse(rawText) as {
      error?: { message?: string; status?: string } | string;
      message?: string;
    };
    const apiStatus =
      parsed?.error && typeof parsed.error === 'object' && parsed.error.status
        ? ` (${parsed.error.status})`
        : '';
    const msg =
      typeof parsed?.error === 'string'
        ? parsed.error
        : parsed?.error?.message || parsed?.message;
    if (msg && typeof msg === 'string') {
      return `HTTP ${status}${apiStatus}: ${msg.slice(0, 160)}`;
    }
  } catch {
    // Non-JSON response
  }
  const trimmed = rawText.trim();
  return trimmed ? `HTTP ${status}: ${trimmed.slice(0, 120)}` : `HTTP ${status}`;
}

/**
 * Performs a real lightweight validation request against the provider's API endpoint.
 * Never logs or returns raw API keys. Always preserves exact HTTP status and API message.
 */
export async function testApiVaultEntry(
  entry: Pick<ApiVaultEntry, 'id' | 'type' | 'key' | 'baseUrl'>
): Promise<ApiVaultTestResult> {
  const key = entry.key.trim();
  if (!key) {
    return { ok: false, message: 'Anahtar boş.' };
  }

  let url = '';
  let method: 'GET' | 'POST' = 'GET';
  const headers: Record<string, string> = {};

  switch (entry.type) {
    case 'gemini':
      url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`;
      break;
    case 'youtube':
      url = `https://www.googleapis.com/youtube/v3/videos?part=snippet&chart=mostPopular&maxResults=1&key=${encodeURIComponent(key)}`;
      break;
    case 'groq':
      url = 'https://api.groq.com/openai/v1/models';
      headers.Authorization = `Bearer ${key}`;
      break;
    case 'openai':
      url = 'https://api.openai.com/v1/models';
      headers.Authorization = `Bearer ${key}`;
      break;
    case 'github':
      url = 'https://api.github.com/user';
      headers.Authorization = `Bearer ${key}`;
      headers.Accept = 'application/vnd.github+json';
      break;
    case 'pixabay':
      url = `https://pixabay.com/api/?key=${encodeURIComponent(key)}&q=sky&per_page=3`;
      break;
    case 'slack':
      url = 'https://slack.com/api/auth.test';
      method = 'POST';
      headers.Authorization = `Bearer ${key}`;
      break;
    case 'custom': {
      const base = (entry.baseUrl || '').trim();
      if (!base || !/^https?:\/\//i.test(base)) {
        return { ok: false, message: 'Geçerli bir Base URL (https://...) gerekli.' };
      }
      url = base;
      headers.Authorization = `Bearer ${key}`;
      break;
    }
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      method,
      headers,
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      const errMsg = extractShortErrorMessage(text, res.status);
      const errKind = classifyHttpApiError(res.status, text);
      console.error('[ApiVault] Test failed:', entry.type, res.status, errMsg);
      return {
        ok: false,
        status: res.status,
        errorKind: errKind,
        message: errMsg,
      };
    }

    if (entry.type === 'gemini') {
      try {
        const parsed = JSON.parse(text) as {
          models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
        };
        const models = Array.isArray(parsed.models) ? parsed.models : [];
        const liveModels = models.filter(
          (m) =>
            Array.isArray(m.supportedGenerationMethods) &&
            m.supportedGenerationMethods.includes('bidiGenerateContent')
        );
        return {
          ok: true,
          status: res.status,
          message:
            liveModels.length > 0
              ? `HTTP ${res.status} OK · Bağlandı ✓ (${liveModels.length} Live / ${models.length} model)`
              : `HTTP ${res.status} OK · Bağlandı ✓ (${models.length} model)`,
          meta: {
            totalModels: models.length,
            liveModels: liveModels.map((m) => m.name || '').filter(Boolean),
          },
        };
      } catch {
        return { ok: true, status: res.status, message: `HTTP ${res.status} OK · Bağlandı ✓` };
      }
    }

    if (entry.type === 'github') {
      try {
        const parsed = JSON.parse(text) as { login?: string; public_repos?: number };
        const login = parsed.login || 'GitHub';
        const repos = typeof parsed.public_repos === 'number' ? parsed.public_repos : 0;
        return {
          ok: true,
          status: res.status,
          message: `HTTP ${res.status} OK · Bağlandı ✓ (${login} · ${repos} repo)`,
          meta: { login, publicRepos: repos },
        };
      } catch {
        return { ok: true, status: res.status, message: `HTTP ${res.status} OK · Bağlandı ✓` };
      }
    }

    if (entry.type === 'youtube') {
      try {
        const parsed = JSON.parse(text) as { items?: unknown[] };
        const count = Array.isArray(parsed.items) ? parsed.items.length : 0;
        return {
          ok: true,
          status: res.status,
          message:
            count > 0
              ? `HTTP ${res.status} OK · Bağlandı ✓ (YouTube aktif)`
              : `HTTP ${res.status} OK · Bağlandı ✓`,
          meta: { itemCount: count },
        };
      } catch {
        return { ok: true, status: res.status, message: `HTTP ${res.status} OK · Bağlandı ✓` };
      }
    }

    if (entry.type === 'slack') {
      try {
        const parsed = JSON.parse(text) as { ok?: boolean; error?: string; user?: string };
        if (!parsed.ok) {
          return {
            ok: false,
            status: res.status,
            errorKind: 'auth',
            message: parsed.error || `HTTP ${res.status}: Slack doğrulama hatası`,
          };
        }
        return {
          ok: true,
          status: res.status,
          message: `HTTP ${res.status} OK · Bağlandı ✓ (${parsed.user || 'Slack'})`,
        };
      } catch {
        return { ok: true, status: res.status, message: `HTTP ${res.status} OK · Bağlandı ✓` };
      }
    }

    return { ok: true, status: res.status, message: `HTTP ${res.status} OK · Bağlandı ✓` };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'AbortError'
        ? 'Zaman aşımı (10 sn)'
        : err instanceof Error
          ? err.message
          : 'Ağ hatası';
    console.error('[ApiVault] Test network error:', entry.type, msg);
    return { ok: false, errorKind: 'network', message: msg };
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Returns metadata ONLY (no raw secret values) for Pedro's Gemini Live system context.
 */
export function getActiveVaultSummaryForPrompt(): string {
  const active = loadApiVault().filter((e) => e.enabled && e.key.trim());
  if (active.length === 0) return '';
  const lines = active.map(
    (e) =>
      `- ${e.label} (tür: ${e.type}${e.baseUrl ? `, baseUrl: ${e.baseUrl}` : ''})`
  );
  return lines.join('\n');
}

export function listConfiguredApis(): {
  ok: true;
  apis: Array<{
    id: string;
    name: string;
    type: ApiVaultProviderType;
    badge: string;
    baseUrl?: string;
  }>;
} {
  const active = loadApiVault().filter((e) => e.enabled && e.key.trim());
  return {
    ok: true,
    apis: active.map((e) => ({
      id: e.id,
      name: e.label,
      type: e.type,
      badge: getProviderBadge(e.type),
      baseUrl: e.baseUrl,
    })),
  };
}

function findVaultCandidatePool(apiName: string, now = Date.now()): ApiVaultEntry[] {
  const active = loadApiVault().filter((e) => e.enabled && e.key.trim());
  if (active.length === 0) return [];
  const query = apiName.trim().toLowerCase();
  if (!query) return [];

  const primary =
    active.find((e) => e.id.toLowerCase() === query) ||
    active.find((e) => e.label.toLowerCase() === query) ||
    active.find((e) => e.type.toLowerCase() === query) ||
    active.find((e) => e.label.toLowerCase().includes(query)) ||
    active.find((e) => getProviderBadge(e.type).toLowerCase().includes(query)) ||
    null;

  if (!primary) return [];

  const sameType = active.filter((e) => e.type === primary.type);
  const healthy = sameType.filter((e) => !isEntryInCooldown(e, now) && !isEntryInError(e));
  const errored = sameType.filter((e) => !isEntryInCooldown(e, now) && isEntryInError(e));
  const cooled = sameType
    .filter((e) => isEntryInCooldown(e, now))
    .sort((a, b) => (a.cooldownUntil ?? 0) - (b.cooldownUntil ?? 0));

  const ordered = [...healthy, ...errored, ...cooled];
  if (!isEntryInCooldown(primary, now) && !isEntryInError(primary)) {
    return [primary, ...ordered.filter((e) => e.id !== primary.id)];
  }
  return ordered;
}

function resolveRequestUrl(rawUrl: string, entry: ApiVaultEntry): string {
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  if (entry.baseUrl) {
    const base = entry.baseUrl.replace(/\/+$/, '');
    const path = trimmed.replace(/^\/+/, '');
    return path ? `${base}/${path}` : base;
  }
  return trimmed;
}

function shouldTriggerFailover(status: number, rawBodyText: string): boolean {
  const kind = classifyHttpApiError(status, rawBodyText);
  return kind === 'quota' || kind === 'auth';
}

/**
 * Safely executes an external HTTP call using keys pulled from the local API Vault.
 * Automatically fails over to the next healthy key of the same type on 429/401/403/quota/network errors
 * without ever exposing raw secrets back in tool result payloads.
 */
export async function callExternalApi(
  args: CallExternalApiArgs,
  options?: CallExternalApiOptions
): Promise<CallExternalApiResult> {
  const requestedName = (args.apiName || '').trim();
  if (!requestedName) {
    return { ok: false, error: 'apiName parametresi gerekli.' };
  }

  const candidates = findVaultCandidatePool(requestedName);
  if (candidates.length === 0) {
    return {
      ok: false,
      apiName: requestedName,
      error: `"${requestedName}" için aktif API anahtarı kasada bulunamadı.`,
    };
  }

  const rawUrl = (args.url || '').trim();
  if (!rawUrl) {
    return { ok: false, apiName: candidates[0].label, error: 'url parametresi gerekli.' };
  }

  const method = (args.method || 'GET').trim().toUpperCase();
  let lastResult: CallExternalApiResult = {
    ok: false,
    apiName: candidates[0].label,
    error: 'API isteği başarısız oldu.',
  };

  for (let i = 0; i < candidates.length; i += 1) {
    const entry = candidates[i];
    const nextEntry = i + 1 < candidates.length ? candidates[i + 1] : null;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(resolveRequestUrl(rawUrl, entry));
    } catch {
      return { ok: false, apiName: entry.label, error: 'Geçersiz istek URL adresi.' };
    }

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return {
        ok: false,
        apiName: entry.label,
        error: 'Yalnızca HTTP ve HTTPS adresleri desteklenir.',
      };
    }

    const headers: Record<string, string> = {};
    if (args.headers && typeof args.headers === 'object') {
      for (const [k, v] of Object.entries(args.headers)) {
        if (typeof k === 'string' && typeof v === 'string') {
          headers[k] = v;
        }
      }
    }

    const hasAuthHeader = Object.keys(headers).some((k) => {
      const lower = k.toLowerCase();
      return lower === 'authorization' || lower === 'x-api-key' || lower === 'api-key';
    });

    if (entry.type === 'gemini' || entry.type === 'youtube' || entry.type === 'pixabay') {
      if (!parsedUrl.searchParams.has('key')) {
        parsedUrl.searchParams.set('key', entry.key);
      }
    } else if (!hasAuthHeader) {
      headers.Authorization = `Bearer ${entry.key}`;
    }

    if (entry.type === 'github' && !Object.keys(headers).some((k) => k.toLowerCase() === 'accept')) {
      headers.Accept = 'application/vnd.github+json';
    }

    let bodyPayload: string | undefined;
    if (args.body !== undefined && args.body !== null && method !== 'GET' && method !== 'HEAD') {
      if (typeof args.body === 'string') {
        bodyPayload = args.body;
      } else {
        bodyPayload = JSON.stringify(args.body);
        if (!Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
          headers['Content-Type'] = 'application/json';
        }
      }
    }

    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 15_000);
      const response = await fetch(parsedUrl.toString(), {
        method,
        headers,
        body: bodyPayload,
        signal: controller.signal,
      });
      window.clearTimeout(timer);

      const contentType = response.headers.get('content-type') || '';
      const text = await response.text();
      const trimmedText =
        text.length > MAX_RESPONSE_CHARS
          ? `${text.slice(0, MAX_RESPONSE_CHARS)}\n...(kısaltıldı)`
          : text;

      let data: unknown = trimmedText;
      if (contentType.includes('application/json')) {
        try {
          data = JSON.parse(trimmedText);
        } catch {
          data = trimmedText;
        }
      }

      const errMsg = !response.ok ? extractShortErrorMessage(text, response.status) : undefined;
      lastResult = {
        ok: response.ok,
        apiName: entry.label,
        status: response.status,
        statusText: response.statusText,
        data,
        ...(errMsg ? { error: errMsg } : {}),
      };

      if (!response.ok && shouldTriggerFailover(response.status, text)) {
        const kind = classifyHttpApiError(response.status, text);
        const reason = errMsg || `HTTP ${response.status}`;
        console.error('[ApiVault] callExternalApi failover:', entry.label, reason);
        recordVaultKeyError(entry.id, reason, kind, response.status);
        if (nextEntry) {
          options?.onFailover?.(entry.label, nextEntry.label, reason);
          continue;
        }
      }

      return lastResult;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Ağ hatası';
      lastResult = {
        ok: false,
        apiName: entry.label,
        error: errMsg,
      };
      console.error('[ApiVault] callExternalApi network error:', entry.label, errMsg);
      recordVaultKeyError(entry.id, errMsg, 'network');
      if (nextEntry) {
        options?.onFailover?.(entry.label, nextEntry.label, errMsg);
        continue;
      }
    }
  }

  return lastResult;
}
