import {
  DEFAULT_SUBTITLE_STYLE,
  SpeechClip,
  SubtitleSegment,
  SubtitleStyle,
} from '../subtitles/types';
import type { AIDiagnosticSummary } from '../aiDirector/types';
import { THEME_PALETTES } from '../presets';
import {
  ExportFps,
  ExportResolution,
  MediaKind,
  ProjectSettings,
  Scene,
  VideoFormat,
} from '../types';
import type { ThumbnailDraftState, ThumbnailLayoutId } from '../thumbnail/templates';
import type { YouTubeThumbnailSource } from '../youtube/types';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import { BG_MUSIC_AUTO_BASE_VOLUME } from '../audio/sfxEngine';

const DB_NAME = 'wero_studio_db';
const DB_VERSION = 3;

const STORE_PROJECTS = 'projects';
const STORE_MEDIA = 'media_files';
const STORE_EXPORTS = 'exported_videos';
const STORE_META = 'meta';
const STORE_THUMBNAILS = 'project_thumbnails';

const FALLBACK_ACTIVE_PROJECT_KEY = 'wero_active_project_id';
const REMEMBERED_DEFAULTS_KEY = 'wero_remembered_defaults_v1';

export interface ProjectEditorPrefs {
  activeTab?: 'scene' | 'media' | 'subtitles' | 'style';
  mobileTab?: 'timeline' | 'scene' | 'media' | 'subtitles' | 'style';
  groqLang?: 'tr' | 'auto';
  silenceSensitivity?: number;
  timelineZoomPxPerSec?: number;
}

export interface SavedThumbnailMeta {
  templateId: ThumbnailLayoutId;
  templateName: string;
  mimeType: 'image/jpeg' | 'image/png';
  extension: 'jpg' | 'png';
  byteSize: number;
  width: number;
  height: number;
  source: YouTubeThumbnailSource;
  isCustom: boolean;
  sourceMediaId?: string | null;
  savedGalleryLocation?: string | null;
  savedGalleryUri?: string | null;
  draft: ThumbnailDraftState;
  updatedAt: number;
}

export interface StoredProjectThumbnailRecord {
  projectId: string;
  blob: Blob;
  customSlotBlobs?: Record<string, Blob>;
  meta: SavedThumbnailMeta;
}

export interface SavedProjectRecord {
  id: string;
  name: string;
  scenes: Scene[];
  settings: ProjectSettings;
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  speechClips?: SpeechClip[];
  selectedSceneId: string;
  editorPrefs?: ProjectEditorPrefs;
  aiDiagnosticSummary?: AIDiagnosticSummary;
  youtubeCustomTitles?: string[];
  thumbnailMeta?: SavedThumbnailMeta | null;
  createdAt: number;
  updatedAt: number;
}

const BASE_PROJECT_SETTINGS: ProjectSettings = {
  format: '16:9',
  outputLanguage: 'tr',
  palette: THEME_PALETTES[0],
  showWaveform: true,
  backgroundMotion: 'floatingShapes',
  masterAudioId: undefined,
  masterAudioVolume: 1,
  masterAudioMuted: false,
  bgMusicMediaId: undefined,
  bgMusicVolume: BG_MUSIC_AUTO_BASE_VOLUME,
  bgMusicManualVolume: false,
  bgMusicMuted: false,
  bgMusicLoop: true,
  bgMusicAutoDuck: true,
  bgMusicFadeInOut: true,
  bgMusicBeatSnap: true,
  sfxEnabled: true,
  endScreenSafeZoneEnabled: true,
  voiceoverSource: 'none',
  exportResolution: '1080p',
  exportFps: 30,
};

const VALID_RESOLUTIONS: ExportResolution[] = ['720p', '1080p', '2k', '4k'];
const VALID_FPS: ExportFps[] = [24, 30, 60];

export function normalizeProjectSettings(
  raw?: Partial<ProjectSettings> | null,
  fallback: ProjectSettings = BASE_PROJECT_SETTINGS
): ProjectSettings {
  const safeFallback = fallback || BASE_PROJECT_SETTINGS;
  const matchedPreset = raw?.palette?.id
    ? THEME_PALETTES.find((p) => p.id === raw.palette?.id)
    : undefined;
  const basePalette = matchedPreset || safeFallback.palette || THEME_PALETTES[0];
  const merged: ProjectSettings = {
    ...safeFallback,
    ...(raw || {}),
    palette: raw?.palette
      ? {
          ...basePalette,
          ...raw.palette,
          isLight:
            raw.palette.isLight !== undefined
              ? Boolean(raw.palette.isLight)
              : Boolean(matchedPreset?.isLight),
        }
      : { ...basePalette },
  };
  merged.format = merged.format === '9:16' ? '9:16' : '16:9';
  merged.outputLanguage = merged.outputLanguage === 'en' ? 'en' : 'tr';
  merged.showWaveform = Boolean(merged.showWaveform);
  merged.masterAudioVolume =
    typeof merged.masterAudioVolume === 'number' && Number.isFinite(merged.masterAudioVolume)
      ? Math.max(0, Math.min(1, merged.masterAudioVolume))
      : 1;
  merged.masterAudioMuted = Boolean(merged.masterAudioMuted);
  merged.bgMusicVolume =
    typeof merged.bgMusicVolume === 'number' && Number.isFinite(merged.bgMusicVolume)
      ? Math.max(0, Math.min(1, merged.bgMusicVolume))
      : BG_MUSIC_AUTO_BASE_VOLUME;
  merged.bgMusicManualVolume = Boolean(merged.bgMusicManualVolume);
  merged.bgMusicMuted = Boolean(merged.bgMusicMuted);
  merged.bgMusicLoop = merged.bgMusicLoop !== undefined ? Boolean(merged.bgMusicLoop) : true;
  merged.bgMusicAutoDuck =
    merged.bgMusicAutoDuck !== undefined ? Boolean(merged.bgMusicAutoDuck) : true;
  merged.bgMusicFadeInOut =
    merged.bgMusicFadeInOut !== undefined ? Boolean(merged.bgMusicFadeInOut) : true;
  merged.bgMusicBeatSnap =
    merged.bgMusicBeatSnap !== undefined ? Boolean(merged.bgMusicBeatSnap) : true;
  merged.sfxEnabled = merged.sfxEnabled !== undefined ? Boolean(merged.sfxEnabled) : true;
  merged.endScreenSafeZoneEnabled =
    merged.endScreenSafeZoneEnabled !== undefined
      ? Boolean(merged.endScreenSafeZoneEnabled)
      : true;
  merged.customEndScreenBridgeText =
    typeof merged.customEndScreenBridgeText === 'string' && merged.customEndScreenBridgeText.trim()
      ? merged.customEndScreenBridgeText.trim().slice(0, 120)
      : undefined;
  merged.voiceoverSource = merged.voiceoverSource === 'user' ? 'user' : 'none';
  merged.bgMusicBpm =
    typeof merged.bgMusicBpm === 'number' && Number.isFinite(merged.bgMusicBpm) && merged.bgMusicBpm > 0
      ? Math.round(merged.bgMusicBpm)
      : undefined;
  merged.exportResolution = VALID_RESOLUTIONS.includes(merged.exportResolution as ExportResolution)
    ? (merged.exportResolution as ExportResolution)
    : '1080p';
  merged.exportFps = VALID_FPS.includes(merged.exportFps as ExportFps)
    ? (merged.exportFps as ExportFps)
    : 30;
  return merged;
}

export function normalizeSubtitleStyle(
  raw?: Partial<SubtitleStyle> | null,
  fallback: SubtitleStyle = DEFAULT_SUBTITLE_STYLE
): SubtitleStyle {
  const safeFallback = fallback || DEFAULT_SUBTITLE_STYLE;
  const merged: SubtitleStyle = {
    ...safeFallback,
    ...(raw || {}),
  };
  merged.enabled = Boolean(merged.enabled);
  merged.fontSize =
    typeof merged.fontSize === 'number' && Number.isFinite(merged.fontSize)
      ? Math.max(24, Math.min(110, merged.fontSize))
      : safeFallback.fontSize;
  merged.wordsPerLine =
    typeof merged.wordsPerLine === 'number' && Number.isFinite(merged.wordsPerLine)
      ? Math.max(2, Math.min(7, merged.wordsPerLine))
      : safeFallback.wordsPerLine;
  merged.offsetSec =
    typeof merged.offsetSec === 'number' && Number.isFinite(merged.offsetSec)
      ? Math.max(-5, Math.min(5, merged.offsetSec))
      : safeFallback.offsetSec;
  return merged;
}

export function normalizeEditorPrefs(
  raw?: Partial<ProjectEditorPrefs> | null,
  fallback?: ProjectEditorPrefs
): ProjectEditorPrefs {
  const base: ProjectEditorPrefs = {
    activeTab: 'scene',
    mobileTab: 'timeline',
    groqLang: 'tr',
    silenceSensitivity: 0.55,
    timelineZoomPxPerSec: 28,
    ...(fallback || {}),
    ...(raw || {}),
  };
  base.groqLang = base.groqLang === 'auto' ? 'auto' : 'tr';
  base.silenceSensitivity =
    typeof base.silenceSensitivity === 'number' && Number.isFinite(base.silenceSensitivity)
      ? Math.max(0.1, Math.min(0.95, base.silenceSensitivity))
      : 0.55;
  base.timelineZoomPxPerSec =
    typeof base.timelineZoomPxPerSec === 'number' && Number.isFinite(base.timelineZoomPxPerSec)
      ? Math.max(12, Math.min(90, base.timelineZoomPxPerSec))
      : 28;
  return base;
}

export interface RememberedDefaults {
  settings: ProjectSettings;
  subtitleStyle: SubtitleStyle;
  editorPrefs: ProjectEditorPrefs;
}

export function loadRememberedDefaults(): RememberedDefaults {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(REMEMBERED_DEFAULTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<RememberedDefaults>;
        const settings = normalizeProjectSettings(parsed.settings, BASE_PROJECT_SETTINGS);
        // Never leak a previous project's specific audio file into brand-new projects
        settings.masterAudioId = undefined;
        settings.bgMusicMediaId = undefined;
        return {
          settings,
          subtitleStyle: normalizeSubtitleStyle(parsed.subtitleStyle, DEFAULT_SUBTITLE_STYLE),
          editorPrefs: normalizeEditorPrefs(parsed.editorPrefs),
        };
      }
    }
  } catch {
    // Fall back to factory defaults
  }
  return {
    settings: normalizeProjectSettings(BASE_PROJECT_SETTINGS),
    subtitleStyle: normalizeSubtitleStyle(DEFAULT_SUBTITLE_STYLE),
    editorPrefs: normalizeEditorPrefs(),
  };
}

export function saveRememberedDefaults(
  settings: ProjectSettings,
  subtitleStyle: SubtitleStyle,
  editorPrefs?: ProjectEditorPrefs
): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const cleanSettings = normalizeProjectSettings(settings, BASE_PROJECT_SETTINGS);
      cleanSettings.masterAudioId = undefined;
      cleanSettings.bgMusicMediaId = undefined;
      const payload: RememberedDefaults = {
        settings: cleanSettings,
        subtitleStyle: normalizeSubtitleStyle(subtitleStyle, DEFAULT_SUBTITLE_STYLE),
        editorPrefs: normalizeEditorPrefs(editorPrefs),
      };
      window.localStorage.setItem(REMEMBERED_DEFAULTS_KEY, JSON.stringify(payload));
    }
  } catch {
    // Ignore private mode / quota errors
  }
}

export interface StoredMediaRecord {
  id: string;
  name: string;
  kind: MediaKind;
  mimeType: string;
  size: number;
  duration?: number;
  width?: number;
  height?: number;
  blob: Blob;
  createdAt: number;
}

export interface SavedExportedVideoRecord {
  id: string;
  projectId: string;
  title: string;
  fileName: string;
  mimeType: string;
  extension: string;
  format: VideoFormat;
  duration: number;
  size: number;
  nativeUri?: string | null;
  previewUri?: string | null;
  savedLocation?: string | null;
  createdAt: number;
  blob?: Blob | null;
}

export interface ExportedVideoMeta {
  id: string;
  projectId: string;
  title: string;
  fileName: string;
  mimeType: string;
  extension: string;
  format: VideoFormat;
  duration: number;
  size: number;
  nativeUri?: string | null;
  previewUri?: string | null;
  savedLocation?: string | null;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openStudioDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB kullanılamıyor'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_EXPORTS)) {
        db.createObjectStore(STORE_EXPORTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORE_THUMBNAILS)) {
        db.createObjectStore(STORE_THUMBNAILS, { keyPath: 'projectId' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Veritabanı açılamadı'));
    };
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Veritabanı isteği başarısız'));
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('İşlem tamamlanamadı'));
    tx.onabort = () => reject(tx.error || new Error('İşlem iptal edildi'));
  });
}

export async function requestPersistentDeviceStorage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Best effort only
  }
}

export async function getActiveProjectId(): Promise<string | null> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_META, 'readonly');
    const row = await idbRequest<{ key: string; value: string } | undefined>(
      tx.objectStore(STORE_META).get('activeProjectId')
    );
    if (row?.value) return row.value;
  } catch {
    // Fall back to localStorage
  }
  try {
    return window.localStorage.getItem(FALLBACK_ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export async function setActiveProjectId(projectId: string): Promise<void> {
  try {
    window.localStorage.setItem(FALLBACK_ACTIVE_PROJECT_KEY, projectId);
  } catch {
    // ignore
  }
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key: 'activeProjectId', value: projectId });
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

const FALLBACK_PROJECTS_LS_KEY = 'wero_fallback_projects_v1';

function readFallbackProjectsFromLocalStorage(): SavedProjectRecord[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(FALLBACK_PROJECTS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedProjectRecord[]) : [];
  } catch {
    return [];
  }
}

function writeFallbackProjectToLocalStorage(project: SavedProjectRecord): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const existing = readFallbackProjectsFromLocalStorage().filter((p) => p.id !== project.id);
    const next = [project, ...existing]
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 20);
    window.localStorage.setItem(FALLBACK_PROJECTS_LS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors on fallback mirror
  }
}

function removeFallbackProjectFromLocalStorage(projectId: string): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const existing = readFallbackProjectsFromLocalStorage();
    if (existing.length === 0) return;
    const next = existing.filter((p) => p.id !== projectId);
    if (next.length === 0) {
      window.localStorage.removeItem(FALLBACK_PROJECTS_LS_KEY);
    } else {
      window.localStorage.setItem(FALLBACK_PROJECTS_LS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore
  }
}

export function buildSavedProjectRecordFromExternalPlan(params: {
  id: string;
  planTitle?: string;
  existingName?: string;
  fallbackName?: string;
  scenes: Scene[];
  settings: ProjectSettings;
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  speechClips?: SpeechClip[];
  editorPrefs?: ProjectEditorPrefs;
  youtubeCustomTitles?: string[];
  thumbnailMeta?: SavedThumbnailMeta | null;
  createdAt?: number;
  updatedAt?: number;
}): SavedProjectRecord {
  const now = params.updatedAt ?? Date.now();
  const created = params.createdAt ?? now;
  const firstSceneTitle =
    params.scenes.find((s) => typeof s.title === 'string' && s.title.trim().length > 0)?.title.trim() ||
    '';
  const resolvedName =
    (params.planTitle && params.planTitle.trim()) ||
    (params.existingName && params.existingName.trim()) ||
    firstSceneTitle ||
    (params.fallbackName && params.fallbackName.trim()) ||
    'Plan Projesi';

  return {
    id: params.id,
    name: resolvedName,
    scenes: params.scenes,
    settings: normalizeProjectSettings(params.settings),
    subtitles: params.subtitles,
    subtitleStyle: normalizeSubtitleStyle(params.subtitleStyle),
    speechClips: params.speechClips ?? [],
    selectedSceneId: params.scenes[0]?.id ?? '',
    editorPrefs: normalizeEditorPrefs(params.editorPrefs),
    ...(Array.isArray(params.youtubeCustomTitles) && params.youtubeCustomTitles.length > 0
      ? { youtubeCustomTitles: params.youtubeCustomTitles }
      : {}),
    ...(params.thumbnailMeta !== undefined ? { thumbnailMeta: params.thumbnailMeta } : {}),
    createdAt: created,
    updatedAt: now,
  };
}

export async function loadAllProjects(): Promise<SavedProjectRecord[]> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const items = await idbRequest<SavedProjectRecord[]>(tx.objectStore(STORE_PROJECTS).getAll());
    const idbList = items || [];
    const fallbackList = readFallbackProjectsFromLocalStorage();
    if (fallbackList.length === 0) {
      return idbList.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    const mergedById = new Map<string, SavedProjectRecord>();
    for (const p of idbList) {
      if (p?.id) mergedById.set(p.id, p);
    }
    for (const fp of fallbackList) {
      if (!fp?.id) continue;
      const existing = mergedById.get(fp.id);
      if (!existing || (fp.updatedAt || 0) > (existing.updatedAt || 0)) {
        mergedById.set(fp.id, fp);
      }
    }
    return Array.from(mergedById.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch (err) {
    pushDiagnosticLog('WARN', 'STORAGE', 'IndexedDB projeleri okunamadı; yerel yedekten yükleniyor', err);
    return readFallbackProjectsFromLocalStorage().sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }
}

export async function saveProjectRecord(project: SavedProjectRecord): Promise<void> {
  const sanitized = JSON.parse(JSON.stringify(project)) as SavedProjectRecord;
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(sanitized);
    await waitTransaction(tx);
    removeFallbackProjectFromLocalStorage(sanitized.id);
  } catch (err) {
    pushDiagnosticLog('WARN', 'STORAGE', `Proje IndexedDB'ye yazılamadı (${sanitized.id}), yedekleniyor`, err);
    writeFallbackProjectToLocalStorage(sanitized);
  }
}

export async function deleteProjectRecord(projectId: string): Promise<void> {
  removeFallbackProjectFromLocalStorage(projectId);
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function loadAllMediaRecords(): Promise<StoredMediaRecord[]> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const items = await idbRequest<StoredMediaRecord[]>(tx.objectStore(STORE_MEDIA).getAll());
    return (items || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } catch {
    return [];
  }
}

export interface StorageEstimateSummary {
  availableBytes: number;
  quotaBytes: number;
  usageBytes: number;
}

export interface StorageSpaceCheckResult {
  ok: boolean;
  availableBytes?: number;
  quotaBytes?: number;
  usageBytes?: number;
  reason?: 'depolama dolu' | 'cihaz belleği sınırı';
}

export async function estimateAvailableStorage(): Promise<StorageEstimateSummary | null> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.estimate !== 'function'
    ) {
      return null;
    }
    const est = await navigator.storage.estimate();
    const quota = typeof est?.quota === 'number' && Number.isFinite(est.quota) ? est.quota : 0;
    const usage = typeof est?.usage === 'number' && Number.isFinite(est.usage) ? est.usage : 0;
    if (quota <= 0 || usage < 0) return null;
    return {
      availableBytes: Math.max(0, quota - usage),
      quotaBytes: quota,
      usageBytes: usage,
    };
  } catch {
    return null;
  }
}

export async function checkStorageSpaceForBlob(fileSizeBytes: number): Promise<StorageSpaceCheckResult> {
  const est = await estimateAvailableStorage();
  if (!est) return { ok: true };
  const safeSize = Math.max(0, Number.isFinite(fileSizeBytes) ? fileSizeBytes : 0);
  const safetyMarginBytes = Math.max(
    16 * 1024 * 1024,
    Math.min(64 * 1024 * 1024, Math.round(safeSize * 0.1))
  );
  if (est.availableBytes < 12 * 1024 * 1024 || est.availableBytes < safeSize + safetyMarginBytes) {
    return {
      ok: false,
      availableBytes: est.availableBytes,
      quotaBytes: est.quotaBytes,
      usageBytes: est.usageBytes,
      reason: 'depolama dolu',
    };
  }
  return {
    ok: true,
    availableBytes: est.availableBytes,
    quotaBytes: est.quotaBytes,
    usageBytes: est.usageBytes,
  };
}

export function getShortStorageFailureReason(err: unknown): string {
  const name =
    err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
  const rawMessage = err instanceof Error ? err.message : '';
  const lower = `${name} ${rawMessage}`.toLocaleLowerCase('tr-TR');

  if (
    lower.includes('quota') ||
    lower.includes('full') ||
    lower.includes('space') ||
    lower.includes('dolu') ||
    lower.includes('disk')
  ) {
    return 'depolama dolu';
  }
  if (
    lower.includes('rangeerror') ||
    lower.includes('datacloneerror') ||
    lower.includes('notreadableerror') ||
    lower.includes('unknownerror') ||
    lower.includes('memory') ||
    lower.includes('bellek') ||
    lower.includes('too large') ||
    lower.includes('allocation') ||
    lower.includes('limit') ||
    lower.includes('sınır')
  ) {
    return 'cihaz belleği sınırı';
  }
  if (lower.includes('abort') || lower.includes('kesildi')) {
    return 'yazma kesildi';
  }
  if (lower.includes('indexeddb kullanılamıyor') || lower.includes('veritabanı')) {
    return 'yerel veritabanı erişilemedi';
  }
  return 'bilinmeyen hata';
}

export function formatStorageErrorMessage(err: unknown, itemLabel?: string): string {
  const target = itemLabel ? `"${itemLabel}" ` : 'Medya ';
  const shortReason = getShortStorageFailureReason(err);
  const rawMessage = err instanceof Error ? err.message : '';

  if (shortReason === 'depolama dolu') {
    return `${target}cihaz depolama alanı dolu olduğu için kalıcı kaydedilemedi. Dosya bu oturumda geçici olarak çalışmaya devam eder; uygulama kapanırsa kaybolabilir.`;
  }
  if (shortReason === 'cihaz belleği sınırı') {
    return `${target}cihaz belleği veya tarayıcı boyut sınırı nedeniyle kalıcı kaydedilemedi. Dosya mevcut oturumda geçici olarak kullanılabilir; uygulama kapanırsa kaybolabilir.`;
  }
  if (shortReason === 'yazma kesildi') {
    return `${target}cihaz hafızasına yazma işlemi kesildiği için kalıcı kaydedilemedi. Dosya bu oturumda kullanılabilir; uygulama yeniden açılırsa kaybolabilir.`;
  }
  if (shortReason === 'yerel veritabanı erişilemedi') {
    return `${target}yerel veritabanı kullanılamadığı için kalıcı kaydedilemedi. Dosya mevcut oturumda kullanılabilir; uygulama yeniden açılırsa kaybolabilir.`;
  }
  return `${target}bilinmeyen bir hata nedeniyle kalıcı kaydedilemedi${rawMessage ? ` (${rawMessage})` : ''}. Dosya bu oturumda çalışmaya devam eder; uygulama kapanırsa kaybolabilir.`;
}

export async function loadMediaRecordById(id: string): Promise<StoredMediaRecord | null> {
  if (typeof indexedDB === 'undefined' || !id) return null;
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const result = await idbRequest<StoredMediaRecord | undefined>(
      tx.objectStore(STORE_MEDIA).get(id)
    );
    await waitTransaction(tx);
    return result ?? null;
  } catch {
    return null;
  }
}

export async function saveMediaRecord(record: StoredMediaRecord): Promise<void> {
  const spaceCheck = await checkStorageSpaceForBlob(record.size);
  if (!spaceCheck.ok) {
    const quotaErr = new Error(formatStorageErrorMessage({ name: 'QuotaExceededError' }, record.name));
    quotaErr.name = 'QuotaExceededError';
    console.warn('[WeroStorage] Kritik depolama alanı nedeniyle yazma atlandı:', record.name, spaceCheck);
    throw quotaErr;
  }

  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).put(record);
    await waitTransaction(tx);
  } catch (err) {
    console.error('[WeroStorage] Medya IndexedDB kaydı başarısız:', record.name, err);
    const wrapped = new Error(formatStorageErrorMessage(err, record.name));
    if (err && typeof err === 'object' && 'name' in err && typeof (err as { name?: unknown }).name === 'string') {
      wrapped.name = (err as { name: string }).name;
    }
    throw wrapped;
  }
}

export async function updateMediaRecordMetadata(
  mediaId: string,
  patch: Partial<Pick<StoredMediaRecord, 'duration' | 'width' | 'height'>>
): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    const store = tx.objectStore(STORE_MEDIA);
    const existing = await idbRequest<StoredMediaRecord | undefined>(store.get(mediaId));
    if (existing) {
      store.put({ ...existing, ...patch });
    }
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function deleteMediaRecord(mediaId: string): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).delete(mediaId);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function saveExportedVideoRecord(record: SavedExportedVideoRecord): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readwrite');
    tx.objectStore(STORE_EXPORTS).put(record);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function loadAllExportedVideoMetas(): Promise<ExportedVideoMeta[]> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readonly');
    const records = await idbRequest<SavedExportedVideoRecord[]>(
      tx.objectStore(STORE_EXPORTS).getAll()
    );
    return (records || [])
      .map((r) => ({
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        fileName: r.fileName,
        mimeType: r.mimeType,
        extension: r.extension,
        format: r.format,
        duration: r.duration,
        size: r.size,
        nativeUri: r.nativeUri,
        previewUri: r.previewUri ?? null,
        savedLocation: r.savedLocation,
        createdAt: r.createdAt,
      }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
}

export async function loadExportedVideoRecord(
  id: string
): Promise<SavedExportedVideoRecord | null> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readonly');
    const rec = await idbRequest<SavedExportedVideoRecord | undefined>(
      tx.objectStore(STORE_EXPORTS).get(id)
    );
    return rec ?? null;
  } catch {
    return null;
  }
}

export async function deleteExportedVideoRecord(id: string): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readwrite');
    tx.objectStore(STORE_EXPORTS).delete(id);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

// ============================================================================
// Encoder Crash Sentinel & Hardware Block Persistence (IndexedDB STORE_META)
// ============================================================================

const ENCODER_PROBE_STATE_META_KEY = 'wero_encoder_probe_state_v1';

export const HARDWARE_BLOCKED_ENCODER_NOTICE =
  'Bu cihazda donanım kodlayıcı önceki denemede kapandığı için yazılım kodlama kullanılıyor.' as const;

export interface AppEncoderSettings {
  encoderProbeInFlight: boolean;
  encoderProbeAppVersion: string | null;
  encoderHardwareBlocked: boolean;
  encoderBlockedAppVersion: string | null;
  encoderHardwareVerifiedVersion: string | null;
  updatedAt: number;
}

export const DEFAULT_APP_ENCODER_SETTINGS: AppEncoderSettings = {
  encoderProbeInFlight: false,
  encoderProbeAppVersion: null,
  encoderHardwareBlocked: false,
  encoderBlockedAppVersion: null,
  encoderHardwareVerifiedVersion: null,
  updatedAt: 0,
};

export interface EncoderSettingsStoreAdapter {
  read: () => Promise<Partial<AppEncoderSettings> | null>;
  write: (state: AppEncoderSettings) => Promise<void>;
}

export function getCurrentAppVersion(): string {
  return typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
    ? __APP_VERSION__
    : '1.0.92';
}

export function normalizeAppEncoderSettings(
  raw?: Partial<AppEncoderSettings> | null
): AppEncoderSettings {
  return {
    encoderProbeInFlight: Boolean(raw?.encoderProbeInFlight),
    encoderProbeAppVersion:
      typeof raw?.encoderProbeAppVersion === 'string' && raw.encoderProbeAppVersion.trim()
        ? raw.encoderProbeAppVersion.trim()
        : null,
    encoderHardwareBlocked: Boolean(raw?.encoderHardwareBlocked),
    encoderBlockedAppVersion:
      typeof raw?.encoderBlockedAppVersion === 'string' && raw.encoderBlockedAppVersion.trim()
        ? raw.encoderBlockedAppVersion.trim()
        : null,
    encoderHardwareVerifiedVersion:
      typeof raw?.encoderHardwareVerifiedVersion === 'string' &&
      raw.encoderHardwareVerifiedVersion.trim()
        ? raw.encoderHardwareVerifiedVersion.trim()
        : null,
    updatedAt:
      typeof raw?.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

export function isHardwareEncoderBlockedForVersion(
  state: AppEncoderSettings,
  currentAppVersion: string = getCurrentAppVersion()
): boolean {
  if (!state.encoderHardwareBlocked) return false;
  if (!state.encoderBlockedAppVersion) return true;
  return state.encoderBlockedAppVersion === currentAppVersion;
}

export function reconcileEncoderStateOnStartup(
  state: AppEncoderSettings,
  currentAppVersion: string = getCurrentAppVersion()
): { nextState: AppEncoderSettings; crashedPreviously: boolean; changed: boolean } {
  const normalized = normalizeAppEncoderSettings(state);

  // If encoderProbeInFlight remained true across restarts, native code aborted mid-probe.
  if (normalized.encoderProbeInFlight) {
    const blockedVersion = normalized.encoderProbeAppVersion || currentAppVersion;
    return {
      nextState: {
        encoderProbeInFlight: false,
        encoderProbeAppVersion: null,
        encoderHardwareBlocked: true,
        encoderBlockedAppVersion: blockedVersion,
        encoderHardwareVerifiedVersion: null,
        updatedAt: Date.now(),
      },
      crashedPreviously: true,
      changed: true,
    };
  }

  // Clear outdated version-scoped block when running on a newer app version.
  if (
    normalized.encoderHardwareBlocked &&
    normalized.encoderBlockedAppVersion !== null &&
    normalized.encoderBlockedAppVersion !== currentAppVersion
  ) {
    return {
      nextState: {
        ...normalized,
        encoderHardwareBlocked: false,
        encoderBlockedAppVersion: null,
        updatedAt: Date.now(),
      },
      crashedPreviously: false,
      changed: true,
    };
  }

  return {
    nextState: normalized,
    crashedPreviously: false,
    changed: false,
  };
}

export interface YouTubeEncoderModeResolution {
  preferSoftwareOnly: boolean;
  encoderBlockedNotice: string | null;
  reason: 'blocked' | 'unverified_youtube_safe' | 'verified_hardware';
}

/**
 * YouTube "hazırla" policy:
 * 1) If hardware was blocked due to prior crash on this device/version -> force software + show Turkish blocked notice.
 * 2) Even if encoderHardwareBlocked is false, before hardware has passed a successful smoke test on this version ->
 *    force software safely without showing the previous-crash notice.
 * 3) Only use hardware on YouTube once verified on this device/version.
 */
export function resolveYouTubeEncoderMode(
  state: AppEncoderSettings,
  currentAppVersion: string = getCurrentAppVersion()
): YouTubeEncoderModeResolution {
  if (isHardwareEncoderBlockedForVersion(state, currentAppVersion)) {
    return {
      preferSoftwareOnly: true,
      encoderBlockedNotice: HARDWARE_BLOCKED_ENCODER_NOTICE,
      reason: 'blocked',
    };
  }
  if (state.encoderHardwareVerifiedVersion !== currentAppVersion) {
    return {
      preferSoftwareOnly: true,
      encoderBlockedNotice: null,
      reason: 'unverified_youtube_safe',
    };
  }
  return {
    preferSoftwareOnly: false,
    encoderBlockedNotice: null,
    reason: 'verified_hardware',
  };
}

const indexedDbEncoderSettingsStore: EncoderSettingsStoreAdapter = {
  async read(): Promise<Partial<AppEncoderSettings> | null> {
    try {
      const db = await openStudioDb();
      const tx = db.transaction(STORE_META, 'readonly');
      const row = await idbRequest<{ key: string; value?: Partial<AppEncoderSettings> } | undefined>(
        tx.objectStore(STORE_META).get(ENCODER_PROBE_STATE_META_KEY)
      );
      return row?.value ?? null;
    } catch {
      return null;
    }
  },
  async write(state: AppEncoderSettings): Promise<void> {
    try {
      const db = await openStudioDb();
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put({
        key: ENCODER_PROBE_STATE_META_KEY,
        value: state,
      });
      await waitTransaction(tx);
    } catch {
      // ignore transient IndexedDB errors cleanly
    }
  },
};

export function createInMemoryEncoderSettingsStore(
  initial?: Partial<AppEncoderSettings> | null
): EncoderSettingsStoreAdapter & { snapshot: () => AppEncoderSettings | null } {
  let stored: AppEncoderSettings | null = initial ? normalizeAppEncoderSettings(initial) : null;
  return {
    async read() {
      return stored ? { ...stored } : null;
    },
    async write(state: AppEncoderSettings) {
      stored = normalizeAppEncoderSettings(state);
    },
    snapshot() {
      return stored ? { ...stored } : null;
    },
  };
}

export async function loadAppEncoderSettings(
  store: EncoderSettingsStoreAdapter = indexedDbEncoderSettingsStore
): Promise<AppEncoderSettings> {
  const raw = await store.read();
  return normalizeAppEncoderSettings(raw);
}

export async function saveAppEncoderSettings(
  state: AppEncoderSettings,
  store: EncoderSettingsStoreAdapter = indexedDbEncoderSettingsStore
): Promise<AppEncoderSettings> {
  const normalized = normalizeAppEncoderSettings(state);
  await store.write(normalized);
  return normalized;
}

export async function initAppEncoderSettingsOnStartup(
  currentAppVersion: string = getCurrentAppVersion(),
  store: EncoderSettingsStoreAdapter = indexedDbEncoderSettingsStore
): Promise<{ state: AppEncoderSettings; crashedPreviously: boolean }> {
  const current = await loadAppEncoderSettings(store);
  const { nextState, crashedPreviously, changed } = reconcileEncoderStateOnStartup(
    current,
    currentAppVersion
  );
  if (changed) {
    await saveAppEncoderSettings(nextState, store);
  }
  return { state: nextState, crashedPreviously };
}

export async function markHardwareEncoderProbeStarted(
  currentAppVersion: string = getCurrentAppVersion(),
  store: EncoderSettingsStoreAdapter = indexedDbEncoderSettingsStore
): Promise<AppEncoderSettings> {
  const current = await loadAppEncoderSettings(store);
  const next: AppEncoderSettings = {
    ...current,
    encoderProbeInFlight: true,
    encoderProbeAppVersion: currentAppVersion,
    updatedAt: Date.now(),
  };
  return saveAppEncoderSettings(next, store);
}

export async function markHardwareEncoderProbeFinished(
  passed: boolean,
  currentAppVersion: string = getCurrentAppVersion(),
  store: EncoderSettingsStoreAdapter = indexedDbEncoderSettingsStore
): Promise<AppEncoderSettings> {
  const current = await loadAppEncoderSettings(store);
  const next: AppEncoderSettings = {
    ...current,
    encoderProbeInFlight: false,
    encoderProbeAppVersion: null,
    ...(passed
      ? {
          encoderHardwareBlocked: false,
          encoderBlockedAppVersion: null,
          encoderHardwareVerifiedVersion: currentAppVersion,
        }
      : {}),
    updatedAt: Date.now(),
  };
  return saveAppEncoderSettings(next, store);
}

export async function resetHardwareEncoderBlock(
  store: EncoderSettingsStoreAdapter = indexedDbEncoderSettingsStore
): Promise<AppEncoderSettings> {
  const current = await loadAppEncoderSettings(store);
  const next: AppEncoderSettings = {
    ...current,
    encoderProbeInFlight: false,
    encoderProbeAppVersion: null,
    encoderHardwareBlocked: false,
    encoderBlockedAppVersion: null,
    updatedAt: Date.now(),
  };
  return saveAppEncoderSettings(next, store);
}

// ============================================================================
// Persistent Project Thumbnail Store (Single Source of Truth in IndexedDB)
// ============================================================================

export function sanitizeThumbnailDraftForStorage(draft: ThumbnailDraftState): ThumbnailDraftState {
  const cleanSlots: ThumbnailDraftState['slots'] = {};
  for (const [slotId, val] of Object.entries(draft.slots || {})) {
    if (!val) continue;
    cleanSlots[slotId] = {
      mediaId: val.mediaId,
      // Ephemeral blob: URLs become invalid after reload; persist only durable non-blob URLs
      sourceUrl: val.sourceUrl && !val.sourceUrl.startsWith('blob:') ? val.sourceUrl : undefined,
      sourceName: val.sourceName,
      isTempObjectUrl: Boolean(val.isTempObjectUrl),
    };
  }
  const cleanFg = draft.foregroundMedia
    ? {
        mediaId: draft.foregroundMedia.mediaId,
        sourceUrl:
          draft.foregroundMedia.sourceUrl && !draft.foregroundMedia.sourceUrl.startsWith('blob:')
            ? draft.foregroundMedia.sourceUrl
            : undefined,
        sourceName: draft.foregroundMedia.sourceName,
        isTempObjectUrl: Boolean(draft.foregroundMedia.isTempObjectUrl),
      }
    : undefined;
  return {
    ...draft,
    slots: cleanSlots,
    foregroundMedia: cleanFg,
  };
}

/**
 * Prevents automatic thumbnail generation from overwriting a user's saved custom thumbnail.
 * Explicit user actions ('regenerate' / 'upload' / 'library' / 'template') always proceed.
 */
export function shouldPreserveExistingThumbnail(
  existingMeta: SavedThumbnailMeta | null | undefined,
  trigger: 'auto' | 'regenerate' | 'upload' | 'library' | 'template'
): boolean {
  if (trigger !== 'auto') return false;
  return Boolean(existingMeta?.isCustom);
}

export interface ProjectThumbnailStoreAdapter {
  read: (projectId: string) => Promise<StoredProjectThumbnailRecord | null>;
  write: (record: StoredProjectThumbnailRecord) => Promise<void>;
  remove: (projectId: string) => Promise<void>;
}

const indexedDbThumbnailStore: ProjectThumbnailStoreAdapter = {
  async read(projectId: string): Promise<StoredProjectThumbnailRecord | null> {
    if (!projectId) return null;
    try {
      const db = await openStudioDb();
      const tx = db.transaction(STORE_THUMBNAILS, 'readonly');
      const rec = await idbRequest<StoredProjectThumbnailRecord | undefined>(
        tx.objectStore(STORE_THUMBNAILS).get(projectId)
      );
      return rec ?? null;
    } catch (err) {
      pushDiagnosticLog('WARN', 'THUMBNAIL', 'Kapak IndexedDB okuma hatası', err);
      return null;
    }
  },
  async write(record: StoredProjectThumbnailRecord): Promise<void> {
    const spaceCheck = await checkStorageSpaceForBlob(record.blob.size);
    if (!spaceCheck.ok) {
      const msg = formatStorageErrorMessage({ name: 'QuotaExceededError' }, 'Kapak fotoğrafı');
      const quotaErr = new Error(msg);
      quotaErr.name = 'QuotaExceededError';
      pushDiagnosticLog('ERROR', 'THUMBNAIL', msg);
      throw quotaErr;
    }
    try {
      const db = await openStudioDb();
      const tx = db.transaction(STORE_THUMBNAILS, 'readwrite');
      tx.objectStore(STORE_THUMBNAILS).put(record);
      await waitTransaction(tx);
    } catch (err) {
      const msg = formatStorageErrorMessage(err, 'Kapak fotoğrafı');
      pushDiagnosticLog('ERROR', 'THUMBNAIL', 'Kapak IndexedDB kaydı başarısız', err);
      const wrapped = new Error(msg);
      if (err && typeof err === 'object' && 'name' in err && typeof (err as { name?: unknown }).name === 'string') {
        wrapped.name = (err as { name: string }).name;
      }
      throw wrapped;
    }
  },
  async remove(projectId: string): Promise<void> {
    if (!projectId) return;
    try {
      const db = await openStudioDb();
      const tx = db.transaction(STORE_THUMBNAILS, 'readwrite');
      tx.objectStore(STORE_THUMBNAILS).delete(projectId);
      await waitTransaction(tx);
    } catch (err) {
      pushDiagnosticLog('WARN', 'THUMBNAIL', 'Kapak IndexedDB silme hatası', err);
    }
  },
};

export function createInMemoryProjectThumbnailStore(): ProjectThumbnailStoreAdapter & {
  snapshot: (projectId: string) => StoredProjectThumbnailRecord | null;
} {
  const map = new Map<string, StoredProjectThumbnailRecord>();
  return {
    async read(projectId: string) {
      return map.get(projectId) ?? null;
    },
    async write(record: StoredProjectThumbnailRecord) {
      map.set(record.projectId, {
        ...record,
        meta: {
          ...record.meta,
          draft: sanitizeThumbnailDraftForStorage(record.meta.draft),
        },
        customSlotBlobs: record.customSlotBlobs ? { ...record.customSlotBlobs } : undefined,
      });
    },
    async remove(projectId: string) {
      map.delete(projectId);
    },
    snapshot(projectId: string) {
      return map.get(projectId) ?? null;
    },
  };
}

export async function saveProjectThumbnailRecord(
  record: StoredProjectThumbnailRecord,
  store: ProjectThumbnailStoreAdapter = indexedDbThumbnailStore
): Promise<StoredProjectThumbnailRecord> {
  const normalized: StoredProjectThumbnailRecord = {
    projectId: record.projectId,
    blob: record.blob,
    customSlotBlobs: record.customSlotBlobs ? { ...record.customSlotBlobs } : undefined,
    meta: {
      ...record.meta,
      draft: sanitizeThumbnailDraftForStorage(record.meta.draft),
      updatedAt: record.meta.updatedAt || Date.now(),
    },
  };
  await store.write(normalized);
  return normalized;
}

export async function loadProjectThumbnailRecord(
  projectId: string,
  store: ProjectThumbnailStoreAdapter = indexedDbThumbnailStore
): Promise<StoredProjectThumbnailRecord | null> {
  return store.read(projectId);
}

export async function deleteProjectThumbnailRecord(
  projectId: string,
  store: ProjectThumbnailStoreAdapter = indexedDbThumbnailStore
): Promise<void> {
  return store.remove(projectId);
}

export async function duplicateProjectThumbnailRecord(
  sourceProjectId: string,
  targetProjectId: string,
  store: ProjectThumbnailStoreAdapter = indexedDbThumbnailStore
): Promise<StoredProjectThumbnailRecord | null> {
  const existing = await store.read(sourceProjectId);
  if (!existing) return null;
  const copied: StoredProjectThumbnailRecord = {
    projectId: targetProjectId,
    blob: existing.blob,
    customSlotBlobs: existing.customSlotBlobs ? { ...existing.customSlotBlobs } : undefined,
    meta: {
      ...existing.meta,
      updatedAt: Date.now(),
    },
  };
  await store.write(copied);
  return copied;
}

