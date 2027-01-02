import { ALL_TRANSITIONS } from '../engine/animations';
import { dbToLinear, SFX_TYPES } from '../audio/sfxEngine';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import {
  DEFAULT_SUBTITLE_STYLE,
  SpeechClip,
  SubtitlePositionY,
  SubtitleSegment,
  SubtitleStyle,
  SubtitleWord,
} from '../subtitles/types';
import {
  BackgroundMotion,
  CardItem,
  CardsScene,
  ChartScene,
  ChartSceneData,
  ChartType,
  CtaScene,
  ExportFps,
  ExportResolution,
  ListItem,
  ListScene,
  ListStyle,
  MediaFit,
  MediaItem,
  MediaLayout,
  MediaScene,
  MediaSlot,
  MidRollMarker,
  MotionStyle,
  MusicDropWindow,
  OutputLanguage,
  ProjectSettings,
  Scene,
  SceneType,
  SfxEvent,
  SfxType,
  StatScene,
  TextAnimation,
  ThemePalette,
  TitleScene,
  TransitionDirection,
  TransitionType,
  VideoFormat,
} from '../types';
import {
  CHART_TEMPLATE_ID_BY_TYPE,
  chartTypeFromTemplateId,
  normalizeChartData,
  templateIdFromChartType,
} from '../scenes/chartUtils';
import {
  buildTemplateSchemasMap,
  getTemplateExpectedFields,
  getTemplateFieldDefs,
  getTemplateMultiFieldSchema,
  TemplateFieldFullDef,
} from './catalogSummary';
import {
  containsMediaFilenameLeak,
  MEDIA_EXT_PATTERN_SOURCE,
  sanitizeMediaFilenameLeak,
} from './promptLeakSanitizer';
import {
  buildSimplifiedStockQueries,
  fetchStockMediaForZeroMode,
  FetchStockMediaOptions,
  FetchStockMediaResult,
  isIrrelevantStockCandidate,
} from '../zero/stockMediaFetcher';
import {
  countPopulatedCardItems,
  countPopulatedListItems,
  extractExternalCardItems,
  extractExternalListItems,
} from '../scenes/sceneFallbacks';

export const EXTERNAL_PLAN_SCHEMA_VERSION = '1.0' as const;
export const EXTERNAL_PLAN_BACKUP_STORAGE_KEY = 'wero_external_plan_backup_v1';
export const DEFAULT_FALLBACK_TEMPLATE_TYPE: SceneType = 'title';
export const DEFAULT_FALLBACK_TEMPLATE_NUM = 1;
export const DEFAULT_FALLBACK_TEMPLATE_ID = 'title:1';

const SCENE_TYPES: readonly SceneType[] = [
  'title',
  'media',
  'cards',
  'list',
  'stat',
  'cta',
  'chart',
] as const;

const SCENE_TYPE_SET = new Set<string>(SCENE_TYPES);
const TRANSITION_SET = new Set<string>(ALL_TRANSITIONS);
const SFX_TYPE_SET = new Set<string>(SFX_TYPES);
const SUBTITLE_POSITIONS = new Set<string>(['bottom', 'center', 'top']);
const SHORT_MEDIA_BEHAVIORS = new Set<string>(['freeze', 'loop', 'slowMo']);
const MEDIA_FIT_MODES = new Set<string>(['cover', 'contain', 'template']);
const MEDIA_TYPES = new Set<string>(['video', 'image']);
const ASPECT_RATIOS = new Set<string>(['16:9', '9:16']);
const LANGUAGES = new Set<string>(['tr', 'en']);

export type ExternalPlanShortMediaBehavior = 'freeze' | 'loop' | 'slowMo';
export type ExternalPlanMediaFit = 'cover' | 'contain' | 'template';
export type ExternalPlanAudioSource = 'user' | 'none';
export type ExternalPlanExtraFieldValue =
  | string
  | number
  | boolean
  | unknown[]
  | Record<string, unknown>
  | null
  | undefined;

export interface ExternalPlanMeta {
  title: string;
  aspectRatio: VideoFormat;
  language: OutputLanguage;
  totalDurationSec: number;
  bgMusicDb: number;
  strictTiming: boolean;
  audioSource: ExternalPlanAudioSource;
}

export interface ExternalPlanSubtitleStyle {
  enabled?: boolean;
  preset?: SubtitleStyle['preset'];
  textColor?: string;
  activeColor?: string;
  boxColor?: string;
  fontSize?: number;
  positionY?: SubtitlePositionY;
  wordsPerLine?: number;
  offsetSec?: number;
  /** Legacy v1 aliases preserved for backward compatibility */
  color?: string;
  backgroundColor?: string;
  position?: SubtitlePositionY;
  hideInEndScreen?: boolean;
}

export interface ExternalPlanTemplateFieldEntry {
  key: string;
  label: string;
  maxLength: number;
  value: string;
  multiline?: boolean;
  mono?: boolean;
}

export interface ExternalPlanSceneText {
  title: string;
  subtitle?: string;
  extraFields?: Record<string, ExternalPlanExtraFieldValue>;
  /** Full template field inventory from *TemplateFields files (empty strings kept as "", with label & maxLength). */
  fields?: ExternalPlanTemplateFieldEntry[];
}

export interface ExternalPlanMediaSlot {
  mediaId?: string;
  refName?: string;
  muteVideo: boolean;
  startOffset: number;
  focusX?: number;
  focusY?: number;
  kenBurns?: boolean;
}

export interface ExternalPlanSceneMedia {
  mediaId?: string;
  refName?: string;
  stockQuery?: string;
  mediaType?: 'video' | 'image';
  trimStart?: number;
  trimEnd?: number;
  shortMediaBehavior?: ExternalPlanShortMediaBehavior;
  fit?: ExternalPlanMediaFit;
  layout?: MediaLayout;
  showCaption?: boolean;
  muteVideo?: boolean;
  mediaStartOffset?: number;
  focusX?: number;
  focusY?: number;
  kenBurns?: boolean;
  mediaSlots?: ExternalPlanMediaSlot[];
}

export interface ExternalPlanSceneAudio {
  sfx?: string;
  musicDrop?: boolean;
}

export interface ExternalPlanScene {
  id: string;
  start: number;
  end: number;
  templateId: string;
  transition: string;
  transitionDuration?: number;
  transitionDirection?: TransitionDirection;
  motionStyle?: MotionStyle;
  textAnimation?: TextAnimation;
  speechClipId?: string;
  source?: 'ai' | 'local' | 'fallback';
  warnings?: string[];
  text: ExternalPlanSceneText;
  media?: ExternalPlanSceneMedia;
  /** Optional shorthand accepted when external AI places stockQuery directly on the scene instead of `scene.media.stockQuery`. */
  stockQuery?: string;
  audio?: ExternalPlanSceneAudio;
  /** Exact typed scene fields from src/types.ts for lossless round-trip across all 6 families */
  kicker?: string;
  cards?: CardItem[];
  style?: ListStyle;
  items?: ListItem[];
  value?: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  barProgress?: number;
  showBar?: boolean;
  unitLabel?: string;
  channelName?: string;
  handle?: string;
  buttonText?: string;
  endScreenSafeZone?: boolean;
  endScreenBridgeText?: string;
  chart?: ChartSceneData;
}

export interface ExternalPlanSubtitle {
  id?: string;
  start: number;
  end: number;
  text: string;
  words?: SubtitleWord[];
  clipId?: string;
  relStartSec?: number;
  relEndSec?: number;
}

export interface ExternalPlanProjectSettings {
  format?: VideoFormat;
  outputLanguage?: OutputLanguage;
  palette?: ThemePalette;
  showWaveform?: boolean;
  backgroundMotion?: BackgroundMotion;
  masterAudioId?: string;
  masterAudioRefName?: string;
  masterAudioVolume?: number;
  masterAudioMuted?: boolean;
  bgMusicMediaId?: string;
  bgMusicRefName?: string;
  bgMusicVolume?: number;
  bgMusicManualVolume?: boolean;
  bgMusicMuted?: boolean;
  bgMusicLoop?: boolean;
  bgMusicAutoDuck?: boolean;
  bgMusicFadeInOut?: boolean;
  bgMusicBeatSnap?: boolean;
  bgMusicBpm?: number;
  sfxEnabled?: boolean;
  sfxEvents?: SfxEvent[];
  musicDrops?: MusicDropWindow[];
  midRollMarkers?: MidRollMarker[];
  endScreenSafeZoneEnabled?: boolean;
  customEndScreenBridgeText?: string;
  voiceoverSource?: 'none' | 'user';
  exportResolution?: ExportResolution;
  exportFps?: ExportFps;
}

export interface ExternalPlanYouTube {
  title?: string;
  thumbnailText?: string;
  description?: string;
  tags?: string[];
}

export interface ExternalPlanSchemaV1 {
  schemaVersion: typeof EXTERNAL_PLAN_SCHEMA_VERSION;
  meta: ExternalPlanMeta;
  projectSettings?: ExternalPlanProjectSettings;
  subtitleStyle?: ExternalPlanSubtitleStyle;
  scenes: ExternalPlanScene[];
  subtitles?: ExternalPlanSubtitle[];
  youtube?: ExternalPlanYouTube;
}

export type ExternalPlanIssueSeverity = 'error' | 'warning';

export interface ExternalPlanIssue {
  severity: ExternalPlanIssueSeverity;
  code: string;
  path: string;
  message: string;
  sceneIndex?: number;
  sceneId?: string;
  field?: string;
}

export interface ExternalPlanValidationResult {
  valid: boolean;
  plan: ExternalPlanSchemaV1 | null;
  errors: ExternalPlanIssue[];
  warnings: ExternalPlanIssue[];
  issues: ExternalPlanIssue[];
}

export interface ParsedExternalTemplateId {
  found: boolean;
  type: SceneType;
  numericId: number;
  canonicalId: string;
  usedFallback: boolean;
  ambiguous?: boolean;
}

export interface ExternalPlanSceneMediaMeta {
  sceneId: string;
  refName?: string;
  resolvedMediaId?: string;
  stockQuery?: string;
  mediaType?: 'video' | 'image';
  trimStart?: number;
  trimEnd?: number;
  shortMediaBehavior: ExternalPlanShortMediaBehavior;
  fit: ExternalPlanMediaFit;
}

export interface ExternalPlanUnresolvedStockRequest {
  sceneId: string;
  stockQuery: string;
  mediaType?: 'video' | 'image';
  durationSec: number;
}

export interface ExternalPlanAppliedTiming {
  sceneId: string;
  start: number;
  end: number;
  duration: number;
}

export interface ExternalPlanProjectSnapshot {
  savedAt: string;
  projectTitle?: string;
  scenes: Scene[];
  settings: ProjectSettings;
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  speechClips?: SpeechClip[];
  youtubeDraft?: ExternalPlanYouTube;
}

export interface ExternalPlanApplyOptions {
  mediaItems?: MediaItem[];
  currentSettings: ProjectSettings;
  currentSubtitleStyle?: SubtitleStyle;
  currentSnapshot?: Omit<ExternalPlanProjectSnapshot, 'savedAt'>;
  /** Optional precomputed result from `resolveExternalPlanMedia` (preserves stock fetches, trim clamping & neutral card fallbacks). */
  mediaResolutionResult?: ExternalPlanMediaResolutionResult;
  /** When false, `plan.subtitles[]` are still validated/read as timing reference but NOT written into the project subtitle layer. Default: true. */
  includeSubtitles?: boolean;
  /** Optional explicit override; defaults to plan.meta.strictTiming (true). */
  strictTiming?: boolean;
}

export interface ExternalPlanApplyResult {
  ok: boolean;
  strictTiming: boolean;
  subtitlesIncluded: boolean;
  projectTitle?: string;
  plan: ExternalPlanSchemaV1 | null;
  scenes: Scene[];
  sceneTimings: ExternalPlanAppliedTiming[];
  sceneMediaMeta: ExternalPlanSceneMediaMeta[];
  unresolvedStockQueries: ExternalPlanUnresolvedStockRequest[];
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  hideSubtitlesInEndScreen: boolean;
  settings: ProjectSettings;
  sfxEvents: SfxEvent[];
  musicDrops: MusicDropWindow[];
  youtubeDraft?: ExternalPlanYouTube;
  backupCreated: boolean;
  filenameLeaksSanitized: number;
  errors: ExternalPlanIssue[];
  warnings: ExternalPlanIssue[];
  issues: ExternalPlanIssue[];
}

// =========================================================================
// Backup & Undo Storage (in-memory + safe localStorage persistence)
// =========================================================================

let inMemoryProjectBackup: ExternalPlanProjectSnapshot | null = null;

function safeCloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const storage = globalThis.localStorage;
      if (storage && typeof storage.getItem === 'function') {
        return storage;
      }
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

/**
 * Saves a lightweight JSON-serializable snapshot of the current project state
 * so an imported Exact Plan JSON can be undone in one step.
 */
export function backupBeforeExternalPlan(
  snapshot: Omit<ExternalPlanProjectSnapshot, 'savedAt'> & { savedAt?: string }
): ExternalPlanProjectSnapshot {
  const fullSnapshot: ExternalPlanProjectSnapshot = {
    savedAt: snapshot.savedAt || new Date().toISOString(),
    projectTitle: snapshot.projectTitle,
    scenes: safeCloneJson(snapshot.scenes || []),
    settings: safeCloneJson(snapshot.settings),
    subtitles: safeCloneJson(snapshot.subtitles || []),
    subtitleStyle: safeCloneJson(snapshot.subtitleStyle || DEFAULT_SUBTITLE_STYLE),
    speechClips: snapshot.speechClips ? safeCloneJson(snapshot.speechClips) : undefined,
    youtubeDraft: snapshot.youtubeDraft ? safeCloneJson(snapshot.youtubeDraft) : undefined,
  };

  inMemoryProjectBackup = safeCloneJson(fullSnapshot);

  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.setItem(EXTERNAL_PLAN_BACKUP_STORAGE_KEY, JSON.stringify(fullSnapshot));
    } catch {
      // Keep in-memory backup even if quota is exceeded
    }
  }

  return safeCloneJson(fullSnapshot);
}

/**
 * Restores the last project snapshot captured before applying an Exact Plan JSON.
 * Returns null if no backup exists or stored backup cannot be parsed.
 */
export function restoreProjectBackup(): ExternalPlanProjectSnapshot | null {
  if (inMemoryProjectBackup) {
    return safeCloneJson(inMemoryProjectBackup);
  }

  const storage = getSafeLocalStorage();
  if (!storage) return null;

  try {
    const raw = storage.getItem(EXTERNAL_PLAN_BACKUP_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ExternalPlanProjectSnapshot;
    if (!parsed || !Array.isArray(parsed.scenes) || !parsed.settings) {
      return null;
    }
    inMemoryProjectBackup = safeCloneJson(parsed);
    return safeCloneJson(parsed);
  } catch {
    return null;
  }
}

export function hasProjectBackup(): boolean {
  if (inMemoryProjectBackup) return true;
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    return Boolean(storage.getItem(EXTERNAL_PLAN_BACKUP_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function clearProjectBackup(): void {
  inMemoryProjectBackup = null;
  const storage = getSafeLocalStorage();
  if (storage) {
    try {
      storage.removeItem(EXTERNAL_PLAN_BACKUP_STORAGE_KEY);
    } catch {
      // Ignore storage cleanup errors
    }
  }
}

// =========================================================================
// Template Catalog Lookup (240 real templates across 6 categories)
// =========================================================================

const CATALOG_ID_SET_BY_TYPE: Record<SceneType, Set<number>> = {
  title: new Set(TEMPLATE_CATALOG.title.map((t) => t.id)),
  media: new Set(TEMPLATE_CATALOG.media.map((t) => t.id)),
  cards: new Set(TEMPLATE_CATALOG.cards.map((t) => t.id)),
  list: new Set(TEMPLATE_CATALOG.list.map((t) => t.id)),
  stat: new Set(TEMPLATE_CATALOG.stat.map((t) => t.id)),
  cta: new Set(TEMPLATE_CATALOG.cta.map((t) => t.id)),
  chart: new Set(TEMPLATE_CATALOG.chart.map((t) => t.id)),
};

export function templateExistsInCatalog(type: SceneType, numericId: number): boolean {
  return CATALOG_ID_SET_BY_TYPE[type]?.has(numericId) ?? false;
}

/**
 * Resolves a string templateId (e.g. "title:21", "chart:line", "media_5", "cards-12", "stat#3", or bare "1")
 * against the real catalog. Falls back to `title:1` when invalid or missing.
 */
export function parseExternalTemplateId(
  rawTemplateId: string | undefined | null,
  hasMedia?: boolean
): ParsedExternalTemplateId {
  const trimmed = typeof rawTemplateId === 'string' ? rawTemplateId.trim() : '';
  if (!trimmed) {
    return {
      found: false,
      type: DEFAULT_FALLBACK_TEMPLATE_TYPE,
      numericId: DEFAULT_FALLBACK_TEMPLATE_NUM,
      canonicalId: DEFAULT_FALLBACK_TEMPLATE_ID,
      usedFallback: true,
    };
  }

  // Named chart form: "chart:line", "chart:bar", "chart:pie", "chart:table"
  const namedChartMatch = trimmed.match(/^chart\s*[:_\-/#]\s*(line|bar|pie|table)$/i);
  if (namedChartMatch) {
    const chartType = namedChartMatch[1].toLowerCase() as ChartType;
    const numericId = CHART_TEMPLATE_ID_BY_TYPE[chartType];
    if (templateExistsInCatalog('chart', numericId)) {
      return {
        found: true,
        type: 'chart',
        numericId,
        canonicalId: `chart:${chartType}`,
        usedFallback: false,
      };
    }
  }

  // Canonical form: "<sceneType>[:_-/#]<number>" (e.g. "title:21", "media_4", "cta-1")
  const typedMatch = trimmed.match(/^([a-z]+)\s*[:_\-/#]\s*(\d+)$/i);
  if (typedMatch) {
    const rawType = typedMatch[1].toLowerCase();
    const numericId = Number.parseInt(typedMatch[2], 10);
    if (SCENE_TYPE_SET.has(rawType) && Number.isInteger(numericId)) {
      const type = rawType as SceneType;
      if (templateExistsInCatalog(type, numericId)) {
        return {
          found: true,
          type,
          numericId,
          canonicalId:
            type === 'chart'
              ? `chart:${chartTypeFromTemplateId(numericId)}`
              : `${type}:${numericId}`,
          usedFallback: false,
        };
      }
    }
  }

  // Bare numeric form: "1".."40" (ambiguous across categories; infer media if media object present, else title)
  if (/^\d+$/.test(trimmed)) {
    const numericId = Number.parseInt(trimmed, 10);
    const inferredType: SceneType = hasMedia ? 'media' : 'title';
    if (templateExistsInCatalog(inferredType, numericId)) {
      return {
        found: true,
        type: inferredType,
        numericId,
        canonicalId: `${inferredType}:${numericId}`,
        usedFallback: false,
        ambiguous: true,
      };
    }
  }

  return {
    found: false,
    type: DEFAULT_FALLBACK_TEMPLATE_TYPE,
    numericId: DEFAULT_FALLBACK_TEMPLATE_NUM,
    canonicalId: DEFAULT_FALLBACK_TEMPLATE_ID,
    usedFallback: true,
  };
}

// =========================================================================
// Helpers
// =========================================================================

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function exactDiff(start: number, end: number): number {
  const diff = end - start;
  if (!Number.isFinite(diff) || diff <= 0) return 0;
  return Number(diff.toFixed(6));
}

function pushIssue(
  list: ExternalPlanIssue[],
  issue: ExternalPlanIssue
): void {
  list.push(issue);
}

function finalizeValidationResult(
  plan: ExternalPlanSchemaV1 | null,
  issues: ExternalPlanIssue[]
): ExternalPlanValidationResult {
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return {
    valid: errors.length === 0 && plan !== null,
    plan: errors.length === 0 ? plan : null,
    errors,
    warnings,
    issues,
  };
}

// =========================================================================
// Strict Validation (`validateExternalPlanJson`)
// =========================================================================

export function validateExternalPlanJson(
  input: string | unknown
): ExternalPlanValidationResult {
  const issues: ExternalPlanIssue[] = [];
  let root: unknown = input;

  if (typeof input === 'string') {
    if (!input.trim()) {
      pushIssue(issues, {
        severity: 'error',
        code: 'EMPTY_JSON',
        path: '$',
        message: 'Plan JSON metni boş.',
      });
      return finalizeValidationResult(null, issues);
    }
    try {
      root = JSON.parse(input);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Geçersiz söz dizimi';
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_JSON',
        path: '$',
        message: `Geçersiz JSON formatı: ${detail}`,
      });
      return finalizeValidationResult(null, issues);
    }
  }

  if (!isPlainObject(root)) {
    pushIssue(issues, {
      severity: 'error',
      code: 'ROOT_NOT_OBJECT',
      path: '$',
      message: 'Plan kökü bir JSON nesnesi (object) olmalıdır.',
    });
    return finalizeValidationResult(null, issues);
  }

  // 1. schemaVersion
  if (root.schemaVersion !== EXTERNAL_PLAN_SCHEMA_VERSION) {
    pushIssue(issues, {
      severity: 'error',
      code: 'INVALID_SCHEMA_VERSION',
      path: 'schemaVersion',
      field: 'schemaVersion',
      message: `Desteklenmeyen veya eksik schemaVersion. Beklenen değer: "${EXTERNAL_PLAN_SCHEMA_VERSION}".`,
    });
  }

  // 2. meta
  let normalizedMeta: ExternalPlanMeta | null = null;
  if (!isPlainObject(root.meta)) {
    pushIssue(issues, {
      severity: 'error',
      code: 'MISSING_META',
      path: 'meta',
      field: 'meta',
      message: 'Zorunlu "meta" alanı eksik veya nesne değil.',
    });
  } else {
    const m = root.meta;

    if (!isNonEmptyString(m.title)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'MISSING_META_TITLE',
        path: 'meta.title',
        field: 'title',
        message: '"meta.title" zorunlu ve boş olmayan bir metin olmalıdır.',
      });
    }

    if (typeof m.aspectRatio !== 'string' || !ASPECT_RATIOS.has(m.aspectRatio)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_ASPECT_RATIO',
        path: 'meta.aspectRatio',
        field: 'aspectRatio',
        message: '"meta.aspectRatio" yalnızca "16:9" veya "9:16" olabilir.',
      });
    }

    if (typeof m.language !== 'string' || !LANGUAGES.has(m.language)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_LANGUAGE',
        path: 'meta.language',
        field: 'language',
        message: '"meta.language" yalnızca "tr" veya "en" olabilir.',
      });
    }

    if (!isFiniteNumber(m.totalDurationSec) || m.totalDurationSec <= 0) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_TOTAL_DURATION',
        path: 'meta.totalDurationSec',
        field: 'totalDurationSec',
        message: '"meta.totalDurationSec" sıfırdan büyük bir sayı olmalıdır.',
      });
    }

    if (!isFiniteNumber(m.bgMusicDb) || m.bgMusicDb < -100 || m.bgMusicDb > 12) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_BG_MUSIC_DB',
        path: 'meta.bgMusicDb',
        field: 'bgMusicDb',
        message: '"meta.bgMusicDb" -100 ile +12 dB arasında bir sayı olmalıdır (ör. -22).',
      });
    }

    if (m.strictTiming !== undefined && typeof m.strictTiming !== 'boolean') {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_STRICT_TIMING',
        path: 'meta.strictTiming',
        field: 'strictTiming',
        message: '"meta.strictTiming" boolean (true/false) olmalıdır.',
      });
    }

    if (m.audioSource === 'tts') {
      pushIssue(issues, {
        severity: 'error',
        code: 'TTS_REMOVED',
        path: 'meta.audioSource',
        field: 'audioSource',
        message: '"tts" ses kaynağı kaldırıldı. "meta.audioSource" yalnızca "user" veya "none" olabilir.',
      });
    } else if (m.audioSource !== 'user' && m.audioSource !== 'none') {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_AUDIO_SOURCE',
        path: 'meta.audioSource',
        field: 'audioSource',
        message: '"meta.audioSource" yalnızca "user" veya "none" olabilir.',
      });
    }

    if (
      isNonEmptyString(m.title) &&
      typeof m.aspectRatio === 'string' &&
      ASPECT_RATIOS.has(m.aspectRatio) &&
      typeof m.language === 'string' &&
      LANGUAGES.has(m.language) &&
      isFiniteNumber(m.totalDurationSec) &&
      m.totalDurationSec > 0 &&
      isFiniteNumber(m.bgMusicDb) &&
      m.bgMusicDb >= -100 &&
      m.bgMusicDb <= 12 &&
      (m.strictTiming === undefined || typeof m.strictTiming === 'boolean') &&
      (m.audioSource === 'user' || m.audioSource === 'none')
    ) {
      normalizedMeta = {
        title: m.title,
        aspectRatio: m.aspectRatio as VideoFormat,
        language: m.language as OutputLanguage,
        totalDurationSec: m.totalDurationSec,
        bgMusicDb: m.bgMusicDb,
        strictTiming: (m.strictTiming as boolean | undefined) ?? true,
        audioSource: m.audioSource,
      };
    }
  }

  // 3. subtitleStyle (optional)
  let normalizedSubtitleStyle: ExternalPlanSubtitleStyle | undefined;
  if (root.subtitleStyle !== undefined) {
    if (!isPlainObject(root.subtitleStyle)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_SUBTITLE_STYLE',
        path: 'subtitleStyle',
        field: 'subtitleStyle',
        message: '"subtitleStyle" bir nesne olmalıdır.',
      });
    } else {
      const ss = root.subtitleStyle;
      const out: ExternalPlanSubtitleStyle = {};
      if (ss.fontSize !== undefined) {
        if (!isFiniteNumber(ss.fontSize) || ss.fontSize <= 0) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_FONT_SIZE',
            path: 'subtitleStyle.fontSize',
            field: 'fontSize',
            message: '"subtitleStyle.fontSize" sıfırdan büyük bir sayı olmalıdır.',
          });
        } else {
          out.fontSize = ss.fontSize;
        }
      }
      if (ss.color !== undefined) {
        if (typeof ss.color !== 'string' || !ss.color.trim()) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_COLOR',
            path: 'subtitleStyle.color',
            field: 'color',
            message: '"subtitleStyle.color" geçerli bir renk metni olmalıdır.',
          });
        } else {
          out.color = ss.color;
        }
      }
      if (ss.backgroundColor !== undefined) {
        if (typeof ss.backgroundColor !== 'string' || !ss.backgroundColor.trim()) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_BG_COLOR',
            path: 'subtitleStyle.backgroundColor',
            field: 'backgroundColor',
            message: '"subtitleStyle.backgroundColor" geçerli bir renk metni olmalıdır.',
          });
        } else {
          out.backgroundColor = ss.backgroundColor;
        }
      }
      if (ss.position !== undefined) {
        if (typeof ss.position !== 'string' || !SUBTITLE_POSITIONS.has(ss.position)) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_POSITION',
            path: 'subtitleStyle.position',
            field: 'position',
            message: '"subtitleStyle.position" yalnızca "bottom", "center" veya "top" olabilir.',
          });
        } else {
          out.position = ss.position as SubtitlePositionY;
        }
      }
      if (ss.hideInEndScreen !== undefined) {
        if (typeof ss.hideInEndScreen !== 'boolean') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_HIDE_IN_END_SCREEN',
            path: 'subtitleStyle.hideInEndScreen',
            field: 'hideInEndScreen',
            message: '"subtitleStyle.hideInEndScreen" boolean (true/false) olmalıdır.',
          });
        } else {
          out.hideInEndScreen = ss.hideInEndScreen;
        }
      }
      if (typeof ss.enabled === 'boolean') out.enabled = ss.enabled;
      if (
        ss.preset === 'shorts_bold' ||
        ss.preset === 'clean_bar' ||
        ss.preset === 'box_highlight' ||
        ss.preset === 'neon_pop'
      ) {
        out.preset = ss.preset;
      }
      if (typeof ss.textColor === 'string' && ss.textColor.trim()) out.textColor = ss.textColor;
      if (typeof ss.activeColor === 'string' && ss.activeColor.trim()) out.activeColor = ss.activeColor;
      if (typeof ss.boxColor === 'string' && ss.boxColor.trim()) out.boxColor = ss.boxColor;
      if (typeof ss.positionY === 'string' && SUBTITLE_POSITIONS.has(ss.positionY)) {
        out.positionY = ss.positionY as SubtitlePositionY;
      }
      if (isFiniteNumber(ss.wordsPerLine) && ss.wordsPerLine > 0) out.wordsPerLine = ss.wordsPerLine;
      if (isFiniteNumber(ss.offsetSec)) out.offsetSec = ss.offsetSec;
      normalizedSubtitleStyle = out;
    }
  }

  // 4. scenes[]
  const normalizedScenes: ExternalPlanScene[] = [];
  const seenSceneIds = new Set<string>();
  const timedScenesForOverlap: Array<{ index: number; id: string; start: number; end: number }> = [];

  if (!Array.isArray(root.scenes) || root.scenes.length === 0) {
    pushIssue(issues, {
      severity: 'error',
      code: 'MISSING_SCENES',
      path: 'scenes',
      field: 'scenes',
      message: '"scenes" alanı en az 1 sahne içeren bir dizi olmalıdır.',
    });
  } else {
    root.scenes.forEach((rawScene, index) => {
      const basePath = `scenes[${index}]`;
      if (!isPlainObject(rawScene)) {
        pushIssue(issues, {
          severity: 'error',
          code: 'SCENE_NOT_OBJECT',
          path: basePath,
          sceneIndex: index,
          message: `${index + 1}. sahne bir JSON nesnesi olmalıdır.`,
        });
        return;
      }

      const sceneId = isNonEmptyString(rawScene.id) ? rawScene.id.trim() : '';
      if (!sceneId) {
        pushIssue(issues, {
          severity: 'error',
          code: 'MISSING_SCENE_ID',
          path: `${basePath}.id`,
          sceneIndex: index,
          field: 'id',
          message: `${index + 1}. sahnede "id" alanı zorunludur.`,
        });
      } else if (seenSceneIds.has(sceneId)) {
        pushIssue(issues, {
          severity: 'error',
          code: 'DUPLICATE_SCENE_ID',
          path: `${basePath}.id`,
          sceneIndex: index,
          sceneId,
          field: 'id',
          message: `Tekrarlanan sahne kimliği: "${sceneId}". Her sahnenin benzersiz bir id değeri olmalıdır.`,
        });
      } else {
        seenSceneIds.add(sceneId);
      }

      const hasValidStart = isFiniteNumber(rawScene.start) && rawScene.start >= 0;
      const hasValidEnd = isFiniteNumber(rawScene.end) && rawScene.end >= 0;

      if (!hasValidStart) {
        pushIssue(issues, {
          severity: 'error',
          code: 'INVALID_SCENE_START',
          path: `${basePath}.start`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'start',
          message: `${index + 1}. sahnede "start" 0 veya daha büyük bir sayı olmalıdır.`,
        });
      }

      if (!hasValidEnd) {
        pushIssue(issues, {
          severity: 'error',
          code: 'INVALID_SCENE_END',
          path: `${basePath}.end`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'end',
          message: `${index + 1}. sahnede "end" geçerli bir sayı olmalıdır.`,
        });
      }

      if (hasValidStart && hasValidEnd) {
        const startVal = rawScene.start as number;
        const endVal = rawScene.end as number;
        if (endVal <= startVal) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SCENE_DURATION',
            path: `${basePath}.end`,
            sceneIndex: index,
            sceneId: sceneId || undefined,
            field: 'end',
            message: `${index + 1}. sahnede süre sıfır veya negatif olamaz (start: ${startVal}, end: ${endVal}).`,
          });
        } else {
          timedScenesForOverlap.push({
            index,
            id: sceneId || `#${index + 1}`,
            start: startVal,
            end: endVal,
          });
        }
      }

      // templateId (checked against real 240-template catalog; warning + fallback to title:1)
      if (!isNonEmptyString(rawScene.templateId)) {
        pushIssue(issues, {
          severity: 'error',
          code: 'MISSING_TEMPLATE_ID',
          path: `${basePath}.templateId`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'templateId',
          message: `${index + 1}. sahnede "templateId" zorunlu bir metin olmalıdır.`,
        });
      }

      const rawTemplateStr =
        typeof rawScene.templateId === 'string' ? rawScene.templateId.trim() : '';
      const isFlowTemplate = /^flow(?:\s*[:_\-/#]\s*\d*)?$/i.test(rawTemplateStr);

      const parsedTemplate = parseExternalTemplateId(
        typeof rawScene.templateId === 'string' ? rawScene.templateId : '',
        isPlainObject(rawScene.media)
      );

      if (isNonEmptyString(rawScene.templateId) && !parsedTemplate.found && !isFlowTemplate) {
        pushIssue(issues, {
          severity: 'warning',
          code: 'UNKNOWN_TEMPLATE_ID',
          path: `${basePath}.templateId`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'templateId',
          message: `"${rawScene.templateId}" şablonu 240 şablon kataloğunda bulunamadı. Uygulama sırasında sade "${DEFAULT_FALLBACK_TEMPLATE_ID}" şablonuna düşülecek.`,
        });
      } else if (parsedTemplate.ambiguous) {
        pushIssue(issues, {
          severity: 'warning',
          code: 'AMBIGUOUS_TEMPLATE_ID',
          path: `${basePath}.templateId`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'templateId',
          message: `"${rawScene.templateId}" kategori belirtmediği için "${parsedTemplate.canonicalId}" olarak eşleştirildi. Net eşleşme için "kategori:no" formatını kullanın.`,
        });
      }

      // transition (missing -> warning + automatic "fade" fallback, never block apply)
      const normalizedTransition = isNonEmptyString(rawScene.transition)
        ? rawScene.transition.trim()
        : 'fade';
      if (!isNonEmptyString(rawScene.transition)) {
        pushIssue(issues, {
          severity: 'warning',
          code: 'MISSING_TRANSITION',
          path: `${basePath}.transition`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'transition',
          message: `${index + 1}. sahnede "transition" belirtilmedi; otomatik olarak "fade" kullanılacak.`,
        });
      } else if (!TRANSITION_SET.has(normalizedTransition)) {
        pushIssue(issues, {
          severity: 'warning',
          code: 'UNKNOWN_TRANSITION',
          path: `${basePath}.transition`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'transition',
          message: `"${rawScene.transition}" bilinmeyen geçiş efekti; teknik güvenlik için "fade" kullanılacak.`,
        });
      }

      // text
      let normalizedText: ExternalPlanSceneText | null = null;
      if (!isPlainObject(rawScene.text)) {
        pushIssue(issues, {
          severity: 'error',
          code: 'MISSING_SCENE_TEXT',
          path: `${basePath}.text`,
          sceneIndex: index,
          sceneId: sceneId || undefined,
          field: 'text',
          message: `${index + 1}. sahnede "text" nesnesi zorunludur.`,
        });
      } else {
        const t = rawScene.text;
        if (typeof t.title !== 'string') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SCENE_TITLE',
            path: `${basePath}.text.title`,
            sceneIndex: index,
            sceneId: sceneId || undefined,
            field: 'title',
            message: `${index + 1}. sahnede "text.title" metin (string) olmalıdır.`,
          });
        }
        if (t.subtitle !== undefined && typeof t.subtitle !== 'string') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SCENE_SUBTITLE',
            path: `${basePath}.text.subtitle`,
            sceneIndex: index,
            sceneId: sceneId || undefined,
            field: 'subtitle',
            message: `${index + 1}. sahnede "text.subtitle" metin (string) olmalıdır.`,
          });
        }

        let normalizedExtraFields:
          | Record<string, ExternalPlanExtraFieldValue>
          | undefined;
        if (t.extraFields !== undefined) {
          if (!isPlainObject(t.extraFields)) {
            pushIssue(issues, {
              severity: 'error',
              code: 'INVALID_EXTRA_FIELDS',
              path: `${basePath}.text.extraFields`,
              sceneIndex: index,
              sceneId: sceneId || undefined,
              field: 'extraFields',
              message: `${index + 1}. sahnede "text.extraFields" bir nesne olmalıdır.`,
            });
          } else {
            normalizedExtraFields = {};
            const schema = getTemplateMultiFieldSchema(
              parsedTemplate.type,
              parsedTemplate.numericId
            );
            const allowedKeys = schema
              ? new Set(schema.map((entry) => entry.key))
              : new Set<string>(
                  getTemplateExpectedFields(
                    parsedTemplate.type,
                    parsedTemplate.numericId
                  ).filter((k) => k !== 'title' && k !== 'subtitle' && k !== 'media')
                );
            if (parsedTemplate.type === 'list' && parsedTemplate.numericId <= 20) {
              allowedKeys.add('items');
              allowedKeys.add('style');
            }
            if (
              ((parsedTemplate.type === 'cards' && parsedTemplate.numericId <= 20) ||
                isFlowTemplate)
            ) {
              [
                'cards',
                'left',
                'right',
                'leftTitle',
                'rightTitle',
                'leftDesc',
                'rightDesc',
                'leftTag',
                'rightTag',
              ].forEach((k) => allowedKeys.add(k));
            }

            for (const [key, val] of Object.entries(t.extraFields)) {
              if (!allowedKeys.has(key)) {
                pushIssue(issues, {
                  severity: 'warning',
                  code: 'UNKNOWN_EXTRA_FIELD',
                  path: `${basePath}.text.extraFields.${key}`,
                  sceneIndex: index,
                  sceneId: sceneId || undefined,
                  field: key,
                  message: `"${parsedTemplate.canonicalId}" şablonu "${key}" alanını desteklemiyor. Varsayılan metin uydurulmayacak ve alan boş bırakılacak.`,
                });
              }
              normalizedExtraFields[key] = val as ExternalPlanExtraFieldValue;
            }
          }
        }

        // Preserve items/cards when supplied directly on text or scene root
        if (parsedTemplate.type === 'list') {
          const directItems = t.items ?? rawScene.items;
          if (directItems !== undefined && normalizedExtraFields?.items === undefined) {
            normalizedExtraFields = {
              ...(normalizedExtraFields || {}),
              items: directItems as ExternalPlanExtraFieldValue,
            };
          }
        }
        if (parsedTemplate.type === 'cards' || isFlowTemplate) {
          const directCards = t.cards ?? rawScene.cards;
          if (directCards !== undefined && normalizedExtraFields?.cards === undefined) {
            normalizedExtraFields = {
              ...(normalizedExtraFields || {}),
              cards: directCards as ExternalPlanExtraFieldValue,
            };
          }
        }

        let normalizedFields: ExternalPlanTemplateFieldEntry[] | undefined;
        if (Array.isArray(t.fields)) {
          const validEntries: ExternalPlanTemplateFieldEntry[] = [];
          for (const rawEntry of t.fields) {
            if (!isPlainObject(rawEntry) || typeof rawEntry.key !== 'string') continue;
            validEntries.push({
              key: rawEntry.key,
              label: typeof rawEntry.label === 'string' ? rawEntry.label : rawEntry.key,
              maxLength:
                isFiniteNumber(rawEntry.maxLength) && rawEntry.maxLength > 0
                  ? Math.round(rawEntry.maxLength)
                  : 90,
              value: typeof rawEntry.value === 'string' ? rawEntry.value : rawEntry.value === undefined || rawEntry.value === null ? '' : String(rawEntry.value),
              ...(rawEntry.multiline === true ? { multiline: true } : {}),
              ...(rawEntry.mono === true ? { mono: true } : {}),
            });
          }
          if (validEntries.length > 0) normalizedFields = validEntries;
        }

        if (
          typeof t.title === 'string' &&
          (t.subtitle === undefined || typeof t.subtitle === 'string') &&
          (t.extraFields === undefined || isPlainObject(t.extraFields))
        ) {
          normalizedText = {
            title: t.title,
            ...(t.subtitle !== undefined ? { subtitle: t.subtitle as string } : {}),
            ...(normalizedExtraFields !== undefined
              ? { extraFields: normalizedExtraFields }
              : {}),
            ...(normalizedFields !== undefined ? { fields: normalizedFields } : {}),
          };
        }
      }

      // Paket C: Downgrade empty list:*, cards:*, or flow:* scenes automatically to title:1
      let validatedTemplateId = rawTemplateStr;
      if (normalizedText) {
        const rawTextObj = isPlainObject(rawScene.text) ? rawScene.text : undefined;
        if (parsedTemplate.type === 'list' && !parsedTemplate.usedFallback) {
          const populatedItems = countPopulatedListItems(
            parsedTemplate.numericId,
            normalizedText.extraFields as Record<string, unknown> | undefined,
            undefined,
            rawTextObj,
            rawScene
          );
          if (populatedItems < 2) {
            validatedTemplateId = DEFAULT_FALLBACK_TEMPLATE_ID;
            pushIssue(issues, {
              severity: 'warning',
              code: 'EMPTY_LIST_TEMPLATE_DOWNGRADED',
              path: `${basePath}.templateId`,
              sceneIndex: index,
              sceneId: sceneId || undefined,
              field: 'templateId',
              message: `"${parsedTemplate.canonicalId}" liste şablonunda en az 2 geçerli madde bulunmadığı için otomatik olarak "${DEFAULT_FALLBACK_TEMPLATE_ID}" (başlık + alt başlık) şablonuna düşürüldü.`,
            });
          }
        } else if (
          (parsedTemplate.type === 'cards' && !parsedTemplate.usedFallback) ||
          isFlowTemplate
        ) {
          const populatedCards = countPopulatedCardItems(
            parsedTemplate.type === 'cards' ? parsedTemplate.numericId : 1,
            normalizedText.extraFields as Record<string, unknown> | undefined,
            undefined,
            rawTextObj,
            rawScene
          );
          if (populatedCards < 1) {
            validatedTemplateId = DEFAULT_FALLBACK_TEMPLATE_ID;
            pushIssue(issues, {
              severity: 'warning',
              code: isFlowTemplate
                ? 'EMPTY_FLOW_TEMPLATE_DOWNGRADED'
                : 'EMPTY_CARDS_TEMPLATE_DOWNGRADED',
              path: `${basePath}.templateId`,
              sceneIndex: index,
              sceneId: sceneId || undefined,
              field: 'templateId',
              message: isFlowTemplate
                ? `"${rawTemplateStr}" akış/karşılaştırma şablonunun içeriği boş olduğu için otomatik olarak "${DEFAULT_FALLBACK_TEMPLATE_ID}" şablonuna düşürüldü.`
                : `"${parsedTemplate.canonicalId}" kart şablonunun içeriği boş olduğu için otomatik olarak "${DEFAULT_FALLBACK_TEMPLATE_ID}" şablonuna düşürüldü.`,
            });
          } else if (isFlowTemplate) {
            validatedTemplateId = 'cards:1';
            pushIssue(issues, {
              severity: 'warning',
              code: 'UNKNOWN_TEMPLATE_ID',
              path: `${basePath}.templateId`,
              sceneIndex: index,
              sceneId: sceneId || undefined,
              field: 'templateId',
              message: `"${rawTemplateStr}" akış şablonu standart "cards:1" şablonuna eşlendi.`,
            });
          }
        }
      }

      // media (optional)
      let normalizedMedia: ExternalPlanSceneMedia | undefined;
      if (rawScene.media !== undefined) {
        if (!isPlainObject(rawScene.media)) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SCENE_MEDIA',
            path: `${basePath}.media`,
            sceneIndex: index,
            sceneId: sceneId || undefined,
            field: 'media',
            message: `${index + 1}. sahnede "media" bir nesne olmalıdır.`,
          });
        } else {
          const media = rawScene.media;
          const out: ExternalPlanSceneMedia = {};
          if (media.refName !== undefined) {
            if (typeof media.refName !== 'string') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_MEDIA_REF_NAME',
                path: `${basePath}.media.refName`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'refName',
                message: `"media.refName" metin (string) olmalıdır.`,
              });
            } else {
              out.refName = media.refName;
            }
          }
          if (media.stockQuery !== undefined) {
            if (typeof media.stockQuery !== 'string') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_STOCK_QUERY',
                path: `${basePath}.media.stockQuery`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'stockQuery',
                message: `"media.stockQuery" metin (string) olmalıdır.`,
              });
            } else {
              out.stockQuery = media.stockQuery;
            }
          }
          if (media.mediaType !== undefined) {
            if (typeof media.mediaType !== 'string' || !MEDIA_TYPES.has(media.mediaType)) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_MEDIA_TYPE',
                path: `${basePath}.media.mediaType`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'mediaType',
                message: `"media.mediaType" yalnızca "video" veya "image" olabilir.`,
              });
            } else {
              out.mediaType = media.mediaType as 'video' | 'image';
            }
          }
          if (media.trimStart !== undefined) {
            if (!isFiniteNumber(media.trimStart) || media.trimStart < 0) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_MEDIA_TRIM_START',
                path: `${basePath}.media.trimStart`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'trimStart',
                message: `"media.trimStart" 0 veya daha büyük bir sayı olmalıdır.`,
              });
            } else {
              out.trimStart = media.trimStart;
            }
          }
          if (media.trimEnd !== undefined) {
            if (!isFiniteNumber(media.trimEnd) || media.trimEnd < 0) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_MEDIA_TRIM_END',
                path: `${basePath}.media.trimEnd`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'trimEnd',
                message: `"media.trimEnd" 0 veya daha büyük bir sayı olmalıdır.`,
              });
            } else {
              out.trimEnd = media.trimEnd;
            }
          }
          if (
            isFiniteNumber(media.trimStart) &&
            isFiniteNumber(media.trimEnd) &&
            media.trimEnd <= media.trimStart
          ) {
            pushIssue(issues, {
              severity: 'error',
              code: 'INVALID_MEDIA_TRIM_RANGE',
              path: `${basePath}.media.trimEnd`,
              sceneIndex: index,
              sceneId: sceneId || undefined,
              field: 'trimEnd',
              message: `"media.trimEnd" değeri "media.trimStart" değerinden büyük olmalıdır.`,
            });
          }
          if (media.shortMediaBehavior !== undefined) {
            if (
              typeof media.shortMediaBehavior !== 'string' ||
              !SHORT_MEDIA_BEHAVIORS.has(media.shortMediaBehavior)
            ) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_SHORT_MEDIA_BEHAVIOR',
                path: `${basePath}.media.shortMediaBehavior`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'shortMediaBehavior',
                message: `"media.shortMediaBehavior" yalnızca "freeze", "loop" veya "slowMo" olabilir.`,
              });
            } else {
              out.shortMediaBehavior = media.shortMediaBehavior as ExternalPlanShortMediaBehavior;
            }
          }
          if (media.fit !== undefined) {
            if (typeof media.fit !== 'string' || !MEDIA_FIT_MODES.has(media.fit)) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_MEDIA_FIT',
                path: `${basePath}.media.fit`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'fit',
                message: `"media.fit" yalnızca "cover", "contain" veya "template" olabilir.`,
              });
            } else {
              out.fit = media.fit as ExternalPlanMediaFit;
            }
          }
          if (typeof media.mediaId === 'string' && media.mediaId.trim()) out.mediaId = media.mediaId;
          if (media.layout === 'framed' || media.layout === 'fullscreen') out.layout = media.layout;
          if (typeof media.showCaption === 'boolean') out.showCaption = media.showCaption;
          if (typeof media.muteVideo === 'boolean') out.muteVideo = media.muteVideo;
          if (isFiniteNumber(media.mediaStartOffset) && media.mediaStartOffset >= 0) {
            out.mediaStartOffset = media.mediaStartOffset;
          }
          if (isFiniteNumber(media.focusX)) out.focusX = media.focusX;
          if (isFiniteNumber(media.focusY)) out.focusY = media.focusY;
          if (typeof media.kenBurns === 'boolean') out.kenBurns = media.kenBurns;
          if (Array.isArray(media.mediaSlots)) {
            out.mediaSlots = media.mediaSlots
              .filter(isPlainObject)
              .map((slot) => ({
                ...(typeof slot.mediaId === 'string' ? { mediaId: slot.mediaId } : {}),
                ...(typeof slot.refName === 'string' ? { refName: slot.refName } : {}),
                muteVideo: typeof slot.muteVideo === 'boolean' ? slot.muteVideo : true,
                startOffset: isFiniteNumber(slot.startOffset) && slot.startOffset >= 0 ? slot.startOffset : 0,
                ...(isFiniteNumber(slot.focusX) ? { focusX: slot.focusX } : {}),
                ...(isFiniteNumber(slot.focusY) ? { focusY: slot.focusY } : {}),
                ...(typeof slot.kenBurns === 'boolean' ? { kenBurns: slot.kenBurns } : {}),
              }));
          }
          normalizedMedia = out;
        }
      }

      // audio (optional)
      let normalizedAudio: ExternalPlanSceneAudio | undefined;
      if (rawScene.audio !== undefined) {
        if (!isPlainObject(rawScene.audio)) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SCENE_AUDIO',
            path: `${basePath}.audio`,
            sceneIndex: index,
            sceneId: sceneId || undefined,
            field: 'audio',
            message: `${index + 1}. sahnede "audio" bir nesne olmalıdır.`,
          });
        } else {
          const aud = rawScene.audio;
          const out: ExternalPlanSceneAudio = {};
          if (aud.sfx !== undefined) {
            if (typeof aud.sfx !== 'string') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_SCENE_SFX',
                path: `${basePath}.audio.sfx`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'sfx',
                message: `"audio.sfx" metin (string) olmalıdır.`,
              });
            } else {
              out.sfx = aud.sfx;
              if (aud.sfx.trim() && !SFX_TYPE_SET.has(aud.sfx.trim())) {
                pushIssue(issues, {
                  severity: 'warning',
                  code: 'UNKNOWN_SFX_TYPE',
                  path: `${basePath}.audio.sfx`,
                  sceneIndex: index,
                  sceneId: sceneId || undefined,
                  field: 'sfx',
                  message: `"${aud.sfx}" desteklenen bir SFX değil (${SFX_TYPES.join(', ')}). Bu efekt atlanacak.`,
                });
              }
            }
          }
          if (aud.musicDrop !== undefined) {
            if (typeof aud.musicDrop !== 'boolean') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_MUSIC_DROP',
                path: `${basePath}.audio.musicDrop`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'musicDrop',
                message: `"audio.musicDrop" boolean (true/false) olmalıdır.`,
              });
            } else {
              out.musicDrop = aud.musicDrop;
            }
          }
          normalizedAudio = out;
        }
      }

      // Flexible top-level scene.stockQuery shorthand (fallback when omitted from scene.media.stockQuery)
      let normalizedRootStockQuery: string | undefined;
      if (rawScene.stockQuery !== undefined) {
        if (typeof rawScene.stockQuery !== 'string') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_STOCK_QUERY',
            path: `${basePath}.stockQuery`,
            sceneIndex: index,
            sceneId: sceneId || undefined,
            field: 'stockQuery',
            message: `"stockQuery" metin (string) olmalıdır.`,
          });
        } else if (rawScene.stockQuery.trim()) {
          normalizedRootStockQuery = rawScene.stockQuery;
        }
      }

      if (
        sceneId &&
        hasValidStart &&
        hasValidEnd &&
        (rawScene.end as number) > (rawScene.start as number) &&
        isNonEmptyString(rawScene.templateId) &&
        normalizedText
      ) {
        const extraSceneProps: Partial<ExternalPlanScene> = {};
        if (isFiniteNumber(rawScene.transitionDuration) && rawScene.transitionDuration >= 0) {
          extraSceneProps.transitionDuration = rawScene.transitionDuration;
        }
        if (
          rawScene.transitionDirection === 'left' ||
          rawScene.transitionDirection === 'right' ||
          rawScene.transitionDirection === 'up' ||
          rawScene.transitionDirection === 'down'
        ) {
          extraSceneProps.transitionDirection = rawScene.transitionDirection;
        }
        if (
          rawScene.motionStyle === 'smooth' ||
          rawScene.motionStyle === 'bouncy' ||
          rawScene.motionStyle === 'elastic' ||
          rawScene.motionStyle === 'sharp'
        ) {
          extraSceneProps.motionStyle = rawScene.motionStyle;
        }
        if (
          rawScene.textAnimation === 'normal' ||
          rawScene.textAnimation === 'wordBounce' ||
          rawScene.textAnimation === 'typewriter' ||
          rawScene.textAnimation === 'maskSlide' ||
          rawScene.textAnimation === 'expandFade'
        ) {
          extraSceneProps.textAnimation = rawScene.textAnimation;
        }
        if (typeof rawScene.speechClipId === 'string') extraSceneProps.speechClipId = rawScene.speechClipId;
        if (rawScene.source === 'ai' || rawScene.source === 'local' || rawScene.source === 'fallback') {
          extraSceneProps.source = rawScene.source;
        }
        if (Array.isArray(rawScene.warnings) && rawScene.warnings.every((w) => typeof w === 'string')) {
          extraSceneProps.warnings = [...rawScene.warnings];
        }
        if (typeof rawScene.kicker === 'string') extraSceneProps.kicker = rawScene.kicker;
        if (Array.isArray(rawScene.cards)) {
          extraSceneProps.cards = rawScene.cards
            .filter(isPlainObject)
            .map((c, ci) => ({
              id: typeof c.id === 'string' && c.id ? c.id : `card-${sceneId}-${ci + 1}`,
              label: typeof c.label === 'string' ? c.label : '',
              title: typeof c.title === 'string' ? c.title : '',
              description: typeof c.description === 'string' ? c.description : '',
            }));
        }
        if (rawScene.style === 'numbered' || rawScene.style === 'check' || rawScene.style === 'comparison') {
          extraSceneProps.style = rawScene.style;
        }
        if (Array.isArray(rawScene.items)) {
          extraSceneProps.items = rawScene.items
            .filter(isPlainObject)
            .map((it, ii) => ({
              id: typeof it.id === 'string' && it.id ? it.id : `item-${sceneId}-${ii + 1}`,
              title: typeof it.title === 'string' ? it.title : '',
              value: typeof it.value === 'string' ? it.value : '',
            }));
        }
        if (isFiniteNumber(rawScene.value)) extraSceneProps.value = rawScene.value;
        if (typeof rawScene.prefix === 'string') extraSceneProps.prefix = rawScene.prefix;
        if (typeof rawScene.suffix === 'string') extraSceneProps.suffix = rawScene.suffix;
        if (isFiniteNumber(rawScene.decimals)) extraSceneProps.decimals = rawScene.decimals;
        if (isFiniteNumber(rawScene.barProgress)) extraSceneProps.barProgress = rawScene.barProgress;
        if (typeof rawScene.showBar === 'boolean') extraSceneProps.showBar = rawScene.showBar;
        if (typeof rawScene.unitLabel === 'string') extraSceneProps.unitLabel = rawScene.unitLabel;
        if (typeof rawScene.channelName === 'string') extraSceneProps.channelName = rawScene.channelName;
        if (typeof rawScene.handle === 'string') extraSceneProps.handle = rawScene.handle;
        if (typeof rawScene.buttonText === 'string') extraSceneProps.buttonText = rawScene.buttonText;
        if (typeof rawScene.endScreenSafeZone === 'boolean') extraSceneProps.endScreenSafeZone = rawScene.endScreenSafeZone;
        if (typeof rawScene.endScreenBridgeText === 'string') extraSceneProps.endScreenBridgeText = rawScene.endScreenBridgeText;

        // Optional chart data (backwards compatible when omitted)
        if (rawScene.chart !== undefined) {
          if (!isPlainObject(rawScene.chart)) {
            pushIssue(issues, {
              severity: 'error',
              code: 'INVALID_SCENE_CHART',
              path: `${basePath}.chart`,
              sceneIndex: index,
              sceneId: sceneId || undefined,
              field: 'chart',
              message: `${index + 1}. sahnede "chart" bir nesne olmalıdır.`,
            });
          } else {
            const rawChart = rawScene.chart;
            const validChartTypes = new Set(['line', 'bar', 'pie', 'table']);
            const rawChartType =
              typeof rawChart.type === 'string' ? rawChart.type.trim().toLowerCase() : '';
            if (rawChart.type !== undefined && !validChartTypes.has(rawChartType)) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_TYPE',
                path: `${basePath}.chart.type`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'type',
                message: `${index + 1}. sahnede "chart.type" line, bar, pie veya table olmalıdır.`,
              });
            }
            if (rawChart.unit !== undefined && typeof rawChart.unit !== 'string') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_UNIT',
                path: `${basePath}.chart.unit`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'unit',
                message: `${index + 1}. sahnede "chart.unit" metin (string) olmalıdır.`,
              });
            }
            if (rawChart.accentColor !== undefined && typeof rawChart.accentColor !== 'string') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_ACCENT_COLOR',
                path: `${basePath}.chart.accentColor`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'accentColor',
                message: `${index + 1}. sahnede "chart.accentColor" renk metni olmalıdır.`,
              });
            }
            if (rawChart.source !== undefined && typeof rawChart.source !== 'string') {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_SOURCE',
                path: `${basePath}.chart.source`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'source',
                message: `${index + 1}. sahnede "chart.source" metin (string) olmalıdır.`,
              });
            }
            if (
              rawChart.labels !== undefined &&
              (!Array.isArray(rawChart.labels) || rawChart.labels.some((item) => typeof item !== 'string'))
            ) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_LABELS',
                path: `${basePath}.chart.labels`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'labels',
                message: `${index + 1}. sahnede "chart.labels" metinlerden oluşan bir dizi olmalıdır.`,
              });
            }
            if (
              rawChart.values !== undefined &&
              (!Array.isArray(rawChart.values) || rawChart.values.some((v) => !isFiniteNumber(v)))
            ) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_VALUES',
                path: `${basePath}.chart.values`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'values',
                message: `${index + 1}. sahnede "chart.values" sayılardan oluşan bir dizi olmalıdır.`,
              });
            }
            if (
              rawChart.columns !== undefined &&
              (!Array.isArray(rawChart.columns) || rawChart.columns.some((c) => typeof c !== 'string'))
            ) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_COLUMNS',
                path: `${basePath}.chart.columns`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'columns',
                message: `${index + 1}. sahnede "chart.columns" metinlerden oluşan bir dizi olmalıdır.`,
              });
            }
            if (
              rawChart.rows !== undefined &&
              (!Array.isArray(rawChart.rows) ||
                rawChart.rows.some(
                  (r) =>
                    !Array.isArray(r) ||
                    r.some((cell) => typeof cell !== 'string' && !isFiniteNumber(cell))
                ))
            ) {
              pushIssue(issues, {
                severity: 'error',
                code: 'INVALID_CHART_ROWS',
                path: `${basePath}.chart.rows`,
                sceneIndex: index,
                sceneId: sceneId || undefined,
                field: 'rows',
                message: `${index + 1}. sahnede "chart.rows" hücre dizilerinden (string[][]) oluşmalıdır.`,
              });
            }

            const inferredType: ChartType = validChartTypes.has(rawChartType)
              ? (rawChartType as ChartType)
              : chartTypeFromTemplateId(parsedTemplate.type === 'chart' ? parsedTemplate.numericId : 1);

            extraSceneProps.chart = normalizeChartData(
              {
                type: inferredType,
                ...(typeof rawChart.unit === 'string' ? { unit: rawChart.unit } : {}),
                ...(typeof rawChart.accentColor === 'string' ? { accentColor: rawChart.accentColor } : {}),
                ...(typeof rawChart.source === 'string' ? { source: rawChart.source } : {}),
                ...(Array.isArray(rawChart.labels) ? { labels: rawChart.labels.map(String) } : {}),
                ...(Array.isArray(rawChart.values) ? { values: rawChart.values.filter(isFiniteNumber) } : {}),
                ...(Array.isArray(rawChart.columns) ? { columns: rawChart.columns.map(String) } : {}),
                ...(Array.isArray(rawChart.rows)
                  ? {
                      rows: rawChart.rows
                        .filter(Array.isArray)
                        .map((r) => r.map((cell) => String(cell))),
                    }
                  : {}),
              },
              parsedTemplate.type === 'chart' ? parsedTemplate.numericId : 1
            );
          }
        }

        normalizedScenes.push({
          id: sceneId,
          start: rawScene.start as number,
          end: rawScene.end as number,
          templateId: validatedTemplateId || rawScene.templateId.trim(),
          transition: normalizedTransition,
          ...extraSceneProps,
          text: normalizedText,
          ...(normalizedMedia ? { media: normalizedMedia } : {}),
          ...(normalizedRootStockQuery !== undefined
            ? { stockQuery: normalizedRootStockQuery }
            : {}),
          ...(normalizedAudio ? { audio: normalizedAudio } : {}),
        });
      }
    });

    // Check scene time overlaps (epsilon prevents binary float false positives like 1.2 + 0.1)
    const sorted = [...timedScenesForOverlap].sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < sorted.length; i++) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (curr.start < prev.end - 1e-6) {
        pushIssue(issues, {
          severity: 'error',
          code: 'SCENE_TIME_OVERLAP',
          path: `scenes[${curr.index}].start`,
          sceneIndex: curr.index,
          sceneId: curr.id,
          field: 'start',
          message: `Sahne zaman çakışması: "${prev.id}" (${prev.start}–${prev.end} sn) ile "${curr.id}" (${curr.start}–${curr.end} sn) üst üste biniyor.`,
        });
      }
    }
  }

  // 5. subtitles[] (optional)
  let normalizedSubtitles: ExternalPlanSubtitle[] | undefined;
  if (root.subtitles !== undefined) {
    if (!Array.isArray(root.subtitles)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_SUBTITLES',
        path: 'subtitles',
        field: 'subtitles',
        message: '"subtitles" bir dizi (array) olmalıdır.',
      });
    } else {
      normalizedSubtitles = [];
      root.subtitles.forEach((rawSub, idx) => {
        const subPath = `subtitles[${idx}]`;
        if (!isPlainObject(rawSub)) {
          pushIssue(issues, {
            severity: 'error',
            code: 'SUBTITLE_NOT_OBJECT',
            path: subPath,
            message: `${idx + 1}. altyazı satırı bir nesne olmalıdır.`,
          });
          return;
        }
        const okStart = isFiniteNumber(rawSub.start) && rawSub.start >= 0;
        const okEnd = isFiniteNumber(rawSub.end) && rawSub.end >= 0;
        const okText = isNonEmptyString(rawSub.text);

        if (!okStart) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_START',
            path: `${subPath}.start`,
            field: 'start',
            message: `${idx + 1}. altyazıda "start" 0 veya daha büyük bir sayı olmalıdır.`,
          });
        }
        if (!okEnd) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_END',
            path: `${subPath}.end`,
            field: 'end',
            message: `${idx + 1}. altyazıda "end" geçerli bir sayı olmalıdır.`,
          });
        }
        if (okStart && okEnd && (rawSub.end as number) <= (rawSub.start as number)) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_DURATION',
            path: `${subPath}.end`,
            field: 'end',
            message: `${idx + 1}. altyazıda "end" değeri "start" değerinden büyük olmalıdır.`,
          });
        }
        if (!okText) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_SUBTITLE_TEXT',
            path: `${subPath}.text`,
            field: 'text',
            message: `${idx + 1}. altyazıda "text" boş olmayan bir metin olmalıdır.`,
          });
        }

        if (okStart && okEnd && (rawSub.end as number) > (rawSub.start as number) && okText) {
          const words = Array.isArray(rawSub.words)
            ? rawSub.words
                .filter(isPlainObject)
                .filter((w) => typeof w.text === 'string' && isFiniteNumber(w.startSec) && isFiniteNumber(w.endSec))
                .map((w) => ({
                  text: w.text as string,
                  startSec: w.startSec as number,
                  endSec: w.endSec as number,
                  ...(isFiniteNumber(w.relStartSec) ? { relStartSec: w.relStartSec } : {}),
                  ...(isFiniteNumber(w.relEndSec) ? { relEndSec: w.relEndSec } : {}),
                }))
            : undefined;
          normalizedSubtitles!.push({
            ...(typeof rawSub.id === 'string' && rawSub.id ? { id: rawSub.id } : {}),
            start: rawSub.start as number,
            end: rawSub.end as number,
            text: rawSub.text as string,
            ...(words && words.length > 0 ? { words } : {}),
            ...(typeof rawSub.clipId === 'string' ? { clipId: rawSub.clipId } : {}),
            ...(isFiniteNumber(rawSub.relStartSec) ? { relStartSec: rawSub.relStartSec } : {}),
            ...(isFiniteNumber(rawSub.relEndSec) ? { relEndSec: rawSub.relEndSec } : {}),
          });
        }
      });
    }
  }

  // 6. youtube (optional)
  let normalizedYouTube: ExternalPlanYouTube | undefined;
  if (root.youtube !== undefined) {
    if (!isPlainObject(root.youtube)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_YOUTUBE',
        path: 'youtube',
        field: 'youtube',
        message: '"youtube" alanı bir nesne olmalıdır.',
      });
    } else {
      const yt = root.youtube;
      const out: ExternalPlanYouTube = {};
      if (yt.title !== undefined) {
        if (typeof yt.title !== 'string') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_YOUTUBE_TITLE',
            path: 'youtube.title',
            field: 'title',
            message: '"youtube.title" metin olmalıdır.',
          });
        } else {
          out.title = yt.title;
        }
      }
      if (yt.thumbnailText !== undefined) {
        if (typeof yt.thumbnailText !== 'string') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_YOUTUBE_THUMBNAIL_TEXT',
            path: 'youtube.thumbnailText',
            field: 'thumbnailText',
            message: '"youtube.thumbnailText" metin olmalıdır.',
          });
        } else {
          out.thumbnailText = yt.thumbnailText;
        }
      }
      if (yt.description !== undefined) {
        if (typeof yt.description !== 'string') {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_YOUTUBE_DESCRIPTION',
            path: 'youtube.description',
            field: 'description',
            message: '"youtube.description" metin olmalıdır.',
          });
        } else {
          out.description = yt.description;
        }
      }
      if (yt.tags !== undefined) {
        if (!Array.isArray(yt.tags) || yt.tags.some((tag) => typeof tag !== 'string')) {
          pushIssue(issues, {
            severity: 'error',
            code: 'INVALID_YOUTUBE_TAGS',
            path: 'youtube.tags',
            field: 'tags',
            message: '"youtube.tags" metinlerden oluşan bir dizi olmalıdır.',
          });
        } else {
          out.tags = [...yt.tags];
        }
      }
      normalizedYouTube = out;
    }
  }

  // Soft duration mismatch warning
  if (normalizedMeta && normalizedScenes.length > 0) {
    const maxSceneEnd = Math.max(...normalizedScenes.map((s) => s.end));
    if (Math.abs(maxSceneEnd - normalizedMeta.totalDurationSec) > 0.05) {
      pushIssue(issues, {
        severity: 'warning',
        code: 'TOTAL_DURATION_MISMATCH',
        path: 'meta.totalDurationSec',
        field: 'totalDurationSec',
        message: `Son sahne bitişi (${maxSceneEnd} sn) ile "meta.totalDurationSec" (${normalizedMeta.totalDurationSec} sn) birebir eşleşmiyor. Sahne süreleri değiştirilmeden uygulanacak.`,
      });
    }
  }

  // 7. projectSettings (optional full ProjectSettings from src/types.ts)
  let normalizedProjectSettings: ExternalPlanProjectSettings | undefined;
  if (root.projectSettings !== undefined) {
    if (!isPlainObject(root.projectSettings)) {
      pushIssue(issues, {
        severity: 'error',
        code: 'INVALID_PROJECT_SETTINGS',
        path: 'projectSettings',
        field: 'projectSettings',
        message: '"projectSettings" bir nesne olmalıdır.',
      });
    } else {
      normalizedProjectSettings = safeCloneJson(root.projectSettings) as ExternalPlanProjectSettings;
    }
  }

  const hasErrors = issues.some((i) => i.severity === 'error');
  if (hasErrors || !normalizedMeta) {
    return finalizeValidationResult(null, issues);
  }

  const plan: ExternalPlanSchemaV1 = {
    schemaVersion: EXTERNAL_PLAN_SCHEMA_VERSION,
    meta: normalizedMeta,
    ...(normalizedProjectSettings ? { projectSettings: normalizedProjectSettings } : {}),
    ...(normalizedSubtitleStyle ? { subtitleStyle: normalizedSubtitleStyle } : {}),
    scenes: normalizedScenes,
    ...(normalizedSubtitles ? { subtitles: normalizedSubtitles } : {}),
    ...(normalizedYouTube ? { youtube: normalizedYouTube } : {}),
  };

  return finalizeValidationResult(plan, issues);
}

// =========================================================================
// Exact Apply (`applyExternalPlanJson`)
// ZERO rewrite / ZERO time shift / ZERO planValidator / ZERO intentAudit
// =========================================================================

function guardFilenameLeakOnly(
  rawText: string,
  mediaFilenames: string[],
  onLeakStripped: () => void
): string {
  if (!rawText) return '';
  if (!containsMediaFilenameLeak(rawText, mediaFilenames)) {
    return rawText;
  }
  onLeakStripped();
  return sanitizeMediaFilenameLeak(rawText, mediaFilenames, { fallback: '' });
}

const STRIP_MEDIA_EXT_RE = new RegExp(`\\.${MEDIA_EXT_PATTERN_SOURCE}$`, 'i');

/**
 * Media templates designed for framed/split/vertical-safe presentation in 16:9 scenes.
 */
const PORTRAIT_FRIENDLY_MEDIA_TEMPLATE_IDS = new Set<number>([
  2, // Yuvarlak Kart
  3, // Yatay Bölünmüş
  4, // Telefon Çerçevesi
  6, // Polaroid Masası
  9, // Yan Yana İkili
  15, // Önce / Sonra Medya
  16, // Yorum & Tepki İkilisi
  21, // Belgesel Kanıt Dosyası
  22, // İki Oyunlu Canlı Kıyaslama
  27, // Mobil İnceleme Masası
  28, // Önce -> Süreç -> Sonuç
  31, // Çift Telefon Kıyaslaması
  32, // Dergi / Makale Sayfası
  34, // Soru - Cevap & Kanıt
  35, // Bölüm Özeti & Sonraki Hedef
  39, // 3'lü Hareketli Albüm Masası
]);

function normalizeMediaMatchName(raw: string): string {
  return raw
    .trim()
    .replace(STRIP_MEDIA_EXT_RE, '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[\s_.-]+/g, ' ')
    .trim();
}

function resolveLocalMediaItem(
  refName: string | undefined,
  mediaItems: MediaItem[]
): { item: MediaItem; matchType: 'id' | 'exact_name' | 'normalized_name' } | undefined {
  if (!refName || !refName.trim() || mediaItems.length === 0) return undefined;
  const target = refName.trim();

  // 1) Exact id match
  const exactId = mediaItems.find((m) => m.id === target);
  if (exactId) return { item: exactId, matchType: 'id' };

  // 2) Exact name match
  const exactName = mediaItems.find((m) => m.name === target);
  if (exactName) return { item: exactName, matchType: 'exact_name' };

  // 3) Extension-stripped & case-insensitive normalized filename match
  const normalizedTarget = normalizeMediaMatchName(target);
  if (!normalizedTarget) return undefined;

  const lowerTarget = target.toLocaleLowerCase('tr-TR');
  const normalizedMatch = mediaItems.find((m) => {
    if (m.id.toLocaleLowerCase('tr-TR') === lowerTarget) return true;
    if (m.name.toLocaleLowerCase('tr-TR') === lowerTarget) return true;
    return normalizeMediaMatchName(m.name) === normalizedTarget;
  });

  return normalizedMatch
    ? { item: normalizedMatch, matchType: 'normalized_name' }
    : undefined;
}

function buildExactExtraFields(
  type: SceneType,
  numericId: number,
  rawExtraFields: Record<string, ExternalPlanExtraFieldValue> | undefined,
  mediaFilenames: string[],
  onLeakStripped: () => void
): Record<string, string> | undefined {
  if (!rawExtraFields) return undefined;
  const schema = getTemplateMultiFieldSchema(type, numericId);
  if (!schema || schema.length === 0) return undefined;

  const allowedKeys = new Set(schema.map((entry) => entry.key));
  const out: Record<string, string> = {};
  let hasAny = false;

  for (const [key, val] of Object.entries(rawExtraFields)) {
    if (!allowedKeys.has(key)) continue;
    if (val === null || val === undefined) continue;
    if (Array.isArray(val) || isPlainObject(val)) continue;
    const rawStr = typeof val === 'string' ? val : String(val);
    out[key] = guardFilenameLeakOnly(rawStr, mediaFilenames, onLeakStripped);
    hasAny = true;
  }

  return hasAny ? out : undefined;
}

function buildExactSubtitleSegment(
  sub: ExternalPlanSubtitle,
  index: number,
  mediaFilenames: string[],
  onLeakStripped: () => void
): SubtitleSegment {
  if (sub.words && sub.words.length > 0) {
    const words: SubtitleWord[] = sub.words.map((w) => ({
      text: guardFilenameLeakOnly(w.text, mediaFilenames, onLeakStripped),
      startSec: w.startSec,
      endSec: w.endSec,
      ...(w.relStartSec !== undefined ? { relStartSec: w.relStartSec } : {}),
      ...(w.relEndSec !== undefined ? { relEndSec: w.relEndSec } : {}),
    }));
    return {
      id: sub.id || `ext-sub-${index + 1}`,
      startSec: sub.start,
      endSec: sub.end,
      words,
      ...(sub.clipId !== undefined ? { clipId: sub.clipId } : {}),
      ...(sub.relStartSec !== undefined ? { relStartSec: sub.relStartSec } : {}),
      ...(sub.relEndSec !== undefined ? { relEndSec: sub.relEndSec } : {}),
    };
  }

  const safeText = guardFilenameLeakOnly(sub.text, mediaFilenames, onLeakStripped);
  const tokens = safeText.split(/\s+/).filter(Boolean);
  const dur = exactDiff(sub.start, sub.end);
  const words: SubtitleWord[] = [];

  if (tokens.length > 0) {
    const step = dur / tokens.length;
    tokens.forEach((word, wIdx) => {
      const wStart = wIdx === 0 ? sub.start : sub.start + step * wIdx;
      const wEnd = wIdx === tokens.length - 1 ? sub.end : sub.start + step * (wIdx + 1);
      words.push({
        text: word,
        startSec: Number(wStart.toFixed(6)),
        endSec: Number(wEnd.toFixed(6)),
      });
    });
  }

  return {
    id: sub.id || `ext-sub-${index + 1}`,
    startSec: sub.start,
    endSec: sub.end,
    words,
    ...(sub.clipId !== undefined ? { clipId: sub.clipId } : {}),
    ...(sub.relStartSec !== undefined ? { relStartSec: sub.relStartSec } : {}),
    ...(sub.relEndSec !== undefined ? { relEndSec: sub.relEndSec } : {}),
  };
}

function buildExactSceneObject(
  sceneSpec: ExternalPlanScene,
  parsedTemplate: ParsedExternalTemplateId,
  transition: TransitionType,
  duration: number,
  title: string,
  subtitle: string,
  extraFields: Record<string, string> | undefined,
  resolvedMedia: MediaItem | undefined,
  mediaFilenames: string[] = [],
  onLeakStripped: () => void = () => {},
  allMediaItems: MediaItem[] = []
): Scene {
  const base = {
    id: sceneSpec.id,
    templateId: parsedTemplate.numericId,
    title,
    subtitle,
    duration,
    transition,
    transitionDuration:
      typeof sceneSpec.transitionDuration === 'number' && Number.isFinite(sceneSpec.transitionDuration)
        ? sceneSpec.transitionDuration
        : Math.min(0.45, Math.max(0.2, duration * 0.25)),
    ...(sceneSpec.transitionDirection ? { transitionDirection: sceneSpec.transitionDirection } : {}),
    motionStyle: sceneSpec.motionStyle ?? ('smooth' as const),
    textAnimation: sceneSpec.textAnimation ?? ('normal' as const),
    source: sceneSpec.source ?? ('ai' as const),
    ...(sceneSpec.speechClipId !== undefined ? { speechClipId: sceneSpec.speechClipId } : {}),
    ...(sceneSpec.warnings !== undefined ? { warnings: [...sceneSpec.warnings] } : {}),
    ...(resolvedMedia ? { mediaId: resolvedMedia.id } : sceneSpec.media?.mediaId ? { mediaId: sceneSpec.media.mediaId } : {}),
  };

  const rawExtra = sceneSpec.text.extraFields as Record<string, unknown> | undefined;
  const fieldEntryMap = new Map<string, string>();
  if (sceneSpec.text.fields) {
    for (const f of sceneSpec.text.fields) {
      fieldEntryMap.set(f.key, f.value);
    }
  }
  const readExtraString = (key: string): string => {
    if (extraFields && typeof extraFields[key] === 'string') {
      return extraFields[key];
    }
    const rawVal = rawExtra?.[key];
    if (typeof rawVal === 'string') {
      return guardFilenameLeakOnly(rawVal, mediaFilenames, onLeakStripped);
    }
    if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      return String(rawVal);
    }
    const fromFields = fieldEntryMap.get(key);
    if (fromFields !== undefined) {
      return guardFilenameLeakOnly(fromFields, mediaFilenames, onLeakStripped);
    }
    return '';
  };
  const readExtraNumber = (key: string, fallback: number): number => {
    const rawVal = rawExtra?.[key];
    if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
      return rawVal;
    }
    if (typeof rawVal === 'string' && rawVal.trim()) {
      const parsed = Number(rawVal.trim().replace(',', '.'));
      if (Number.isFinite(parsed)) return parsed;
    }
    return fallback;
  };
  const readExtraBoolean = (key: string, fallback: boolean): boolean => {
    const rawVal = rawExtra?.[key];
    if (typeof rawVal === 'boolean') return rawVal;
    if (typeof rawVal === 'string') {
      const lower = rawVal.trim().toLowerCase();
      if (lower === 'true' || lower === '1') return true;
      if (lower === 'false' || lower === '0') return false;
    }
    return fallback;
  };

  switch (parsedTemplate.type) {
    case 'title': {
      const kicker =
        sceneSpec.kicker !== undefined
          ? guardFilenameLeakOnly(sceneSpec.kicker, mediaFilenames, onLeakStripped)
          : readExtraString('kicker');
      const scene: TitleScene = {
        ...base,
        type: 'title',
        kicker,
        ...(extraFields ? { extraFields } : {}),
      };
      return scene;
    }
    case 'media': {
      const mappedFit: MediaFit =
        sceneSpec.media?.fit === 'cover' ? 'cover' : 'contain';
      const trimStart = Math.max(
        0,
        sceneSpec.media?.mediaStartOffset ?? sceneSpec.media?.trimStart ?? 0
      );
      const muteVideo =
        typeof sceneSpec.media?.muteVideo === 'boolean' ? sceneSpec.media.muteVideo : true;
      const resolvedSlots: MediaSlot[] | undefined =
        sceneSpec.media?.mediaSlots && sceneSpec.media.mediaSlots.length > 0
          ? sceneSpec.media.mediaSlots.map((slot) => {
              const matchedSlotMedia = slot.mediaId
                ? resolveLocalMediaItem(slot.mediaId, allMediaItems)?.item
                : slot.refName
                  ? resolveLocalMediaItem(slot.refName, allMediaItems)?.item
                  : undefined;
              const finalSlotMediaId = matchedSlotMedia?.id ?? slot.mediaId;
              return {
                ...(finalSlotMediaId ? { mediaId: finalSlotMediaId } : {}),
                muteVideo: slot.muteVideo,
                startOffset: slot.startOffset,
                ...(slot.focusX !== undefined ? { focusX: slot.focusX } : {}),
                ...(slot.focusY !== undefined ? { focusY: slot.focusY } : {}),
                ...(slot.kenBurns !== undefined ? { kenBurns: slot.kenBurns } : {}),
              };
            })
          : resolvedMedia
            ? [
                {
                  mediaId: resolvedMedia.id,
                  muteVideo,
                  startOffset: trimStart,
                },
              ]
            : undefined;
      const scene: MediaScene = {
        ...base,
        type: 'media',
        layout: sceneSpec.media?.layout ?? 'fullscreen',
        fit: mappedFit,
        showCaption:
          typeof sceneSpec.media?.showCaption === 'boolean'
            ? sceneSpec.media.showCaption
            : Boolean(title || subtitle),
        muteVideo,
        mediaStartOffset: trimStart,
        ...(resolvedSlots ? { mediaSlots: resolvedSlots } : {}),
        ...(sceneSpec.media?.focusX !== undefined ? { focusX: sceneSpec.media.focusX } : {}),
        ...(sceneSpec.media?.focusY !== undefined ? { focusY: sceneSpec.media.focusY } : {}),
        ...(sceneSpec.media?.kenBurns !== undefined ? { kenBurns: sceneSpec.media.kenBurns } : {}),
        ...(extraFields ? { extraFields } : {}),
      };
      return scene;
    }
    case 'cards': {
      const cards =
        sceneSpec.cards && sceneSpec.cards.length > 0
          ? sceneSpec.cards.map((c) => ({
              id: c.id,
              label: guardFilenameLeakOnly(c.label, mediaFilenames, onLeakStripped),
              title: guardFilenameLeakOnly(c.title, mediaFilenames, onLeakStripped),
              description: guardFilenameLeakOnly(c.description, mediaFilenames, onLeakStripped),
            }))
          : extractExternalCardItems(
              [rawExtra?.cards],
              rawExtra,
              (s) => guardFilenameLeakOnly(s, mediaFilenames, onLeakStripped)
            );
      const scene: CardsScene = {
        ...base,
        type: 'cards',
        cards,
        ...(extraFields ? { extraFields } : {}),
      };
      return scene;
    }
    case 'list': {
      const items =
        sceneSpec.items && sceneSpec.items.length > 0
          ? sceneSpec.items.map((it) => ({
              id: it.id,
              title: guardFilenameLeakOnly(it.title, mediaFilenames, onLeakStripped),
              value: guardFilenameLeakOnly(it.value, mediaFilenames, onLeakStripped),
            }))
          : extractExternalListItems(
              [rawExtra?.items],
              (s) => guardFilenameLeakOnly(s, mediaFilenames, onLeakStripped)
            );
      const rawStyle = typeof rawExtra?.style === 'string' ? rawExtra.style.trim() : '';
      const style: ListStyle =
        sceneSpec.style ??
        (rawStyle === 'check' || rawStyle === 'comparison' ? rawStyle : 'numbered');
      const scene: ListScene = {
        ...base,
        type: 'list',
        style,
        items,
        ...(extraFields ? { extraFields } : {}),
      };
      return scene;
    }
    case 'stat': {
      const scene: StatScene = {
        ...base,
        type: 'stat',
        value: sceneSpec.value ?? readExtraNumber('value', 0),
        prefix:
          sceneSpec.prefix !== undefined
            ? guardFilenameLeakOnly(sceneSpec.prefix, mediaFilenames, onLeakStripped)
            : readExtraString('prefix'),
        suffix:
          sceneSpec.suffix !== undefined
            ? guardFilenameLeakOnly(sceneSpec.suffix, mediaFilenames, onLeakStripped)
            : readExtraString('suffix'),
        decimals:
          sceneSpec.decimals !== undefined
            ? Math.max(0, Math.min(4, Math.round(sceneSpec.decimals)))
            : Math.max(0, Math.min(4, Math.round(readExtraNumber('decimals', 0)))),
        barProgress:
          sceneSpec.barProgress !== undefined
            ? Math.max(0, Math.min(100, sceneSpec.barProgress))
            : Math.max(0, Math.min(100, readExtraNumber('barProgress', 0))),
        showBar:
          sceneSpec.showBar !== undefined ? sceneSpec.showBar : readExtraBoolean('showBar', false),
        unitLabel:
          sceneSpec.unitLabel !== undefined
            ? guardFilenameLeakOnly(sceneSpec.unitLabel, mediaFilenames, onLeakStripped)
            : readExtraString('unitLabel'),
        ...(extraFields ? { extraFields } : {}),
      };
      return scene;
    }
    case 'cta': {
      const scene: CtaScene = {
        ...base,
        type: 'cta',
        channelName:
          sceneSpec.channelName !== undefined
            ? guardFilenameLeakOnly(sceneSpec.channelName, mediaFilenames, onLeakStripped)
            : readExtraString('channelName'),
        handle:
          sceneSpec.handle !== undefined
            ? guardFilenameLeakOnly(sceneSpec.handle, mediaFilenames, onLeakStripped)
            : readExtraString('handle'),
        buttonText:
          sceneSpec.buttonText !== undefined
            ? guardFilenameLeakOnly(sceneSpec.buttonText, mediaFilenames, onLeakStripped)
            : readExtraString('buttonText'),
        ...(sceneSpec.endScreenSafeZone !== undefined
          ? { endScreenSafeZone: sceneSpec.endScreenSafeZone }
          : {}),
        ...(sceneSpec.endScreenBridgeText !== undefined
          ? {
              endScreenBridgeText: guardFilenameLeakOnly(
                sceneSpec.endScreenBridgeText,
                mediaFilenames,
                onLeakStripped
              ),
            }
          : {}),
        ...(extraFields ? { extraFields } : {}),
      };
      return scene;
    }
    case 'chart': {
      const normalized = normalizeChartData(sceneSpec.chart, parsedTemplate.numericId);
      const syncedTemplateId = templateIdFromChartType(normalized.type);
      const sanitizedChart: ChartSceneData = {
        ...normalized,
        ...(normalized.source !== undefined
          ? { source: guardFilenameLeakOnly(normalized.source, mediaFilenames, onLeakStripped) }
          : {}),
        ...(normalized.labels
          ? { labels: normalized.labels.map((l) => guardFilenameLeakOnly(l, mediaFilenames, onLeakStripped)) }
          : {}),
        ...(normalized.columns
          ? { columns: normalized.columns.map((c) => guardFilenameLeakOnly(c, mediaFilenames, onLeakStripped)) }
          : {}),
        ...(normalized.rows
          ? {
              rows: normalized.rows.map((row) =>
                row.map((cell) => guardFilenameLeakOnly(cell, mediaFilenames, onLeakStripped))
              ),
            }
          : {}),
      };
      const scene: ChartScene = {
        ...base,
        templateId: syncedTemplateId,
        type: 'chart',
        chart: sanitizedChart,
      };
      return scene;
    }
  }
}

/**
 * Applies a validated Exact Plan JSON v1 verbatim onto project data.
 *
 * Strict timing contract (`strictTiming: true`, default):
 * - Bypasses `planValidator`, `intentAudit`, `localCopywriter`, `textPolicy`, and any AI rewrite.
 * - Preserves exact scene start/end/duration, exact wording, exact subtitle timings & style,
 *   exact `sfx` & `musicDrop` events, and exact `bgMusicDb` (converted via `dbToLinear`).
 * - Applies ONLY technical crash guards and `promptLeakSanitizer` raw filename leak stripping.
 */
export function applyExternalPlanJson(
  planInput: string | unknown,
  options: ExternalPlanApplyOptions
): ExternalPlanApplyResult {
  const validation = validateExternalPlanJson(planInput);
  const baseSubtitleStyle: SubtitleStyle = safeCloneJson(
    options.currentSubtitleStyle || DEFAULT_SUBTITLE_STYLE
  );
  const baseSettings: ProjectSettings = safeCloneJson(options.currentSettings);

  const includeSubtitles = options.includeSubtitles ?? true;

  if (!validation.valid || !validation.plan) {
    return {
      ok: false,
      strictTiming: true,
      subtitlesIncluded: includeSubtitles,
      plan: null,
      scenes: [],
      sceneTimings: [],
      sceneMediaMeta: [],
      unresolvedStockQueries: [],
      subtitles: [],
      subtitleStyle: baseSubtitleStyle,
      hideSubtitlesInEndScreen: false,
      settings: baseSettings,
      sfxEvents: [],
      musicDrops: [],
      backupCreated: false,
      filenameLeaksSanitized: 0,
      errors: validation.errors,
      warnings: validation.warnings,
      issues: validation.issues,
    };
  }

  const plan = validation.plan;
  const strictTiming = options.strictTiming ?? plan.meta.strictTiming ?? true;
  const mediaItems = options.mediaItems || [];
  const mediaFilenames = mediaItems
    .map((m) => m.name)
    .filter((name): name is string => typeof name === 'string' && name.trim().length > 0);

  let backupCreated = false;
  if (options.currentSnapshot) {
    backupBeforeExternalPlan(options.currentSnapshot);
    backupCreated = true;
  }

  let filenameLeaksSanitized = 0;
  const bumpLeak = () => {
    filenameLeaksSanitized += 1;
  };

  const runtimeWarnings: ExternalPlanIssue[] = [];
  const scenes: Scene[] = [];
  const sceneTimings: ExternalPlanAppliedTiming[] = [];
  const sceneMediaMeta: ExternalPlanSceneMediaMeta[] = [];
  const unresolvedStockQueries: ExternalPlanUnresolvedStockRequest[] = [];
  const sfxEvents: SfxEvent[] = [];
  const musicDrops: MusicDropWindow[] = [];

  const orderedScenes = [...plan.scenes].sort((a, b) => a.start - b.start);

  const resolutionBySceneId = new Map<string, ExternalPlanResolvedSceneMedia>();
  if (options.mediaResolutionResult?.ok) {
    for (const r of options.mediaResolutionResult.sceneResults) {
      resolutionBySceneId.set(r.sceneId, r);
    }
  }

  const recentAppliedMediaIds: string[] = [];
  const pushAppliedMediaWindow = (mediaId: string | undefined) => {
    recentAppliedMediaIds.push(mediaId ?? '');
    if (recentAppliedMediaIds.length > 2) recentAppliedMediaIds.shift();
  };

  orderedScenes.forEach((sceneSpec, index) => {
    const preResolved = resolutionBySceneId.get(sceneSpec.id);
    const shouldUseNeutralFallback =
      preResolved?.status === 'fallback_neutral_card' &&
      Boolean(preResolved.effectiveTemplateId);
    const initialParsedTemplate = parseExternalTemplateId(
      shouldUseNeutralFallback ? preResolved!.effectiveTemplateId : sceneSpec.templateId,
      Boolean(sceneSpec.media) && !shouldUseNeutralFallback
    );
    const transition: TransitionType = TRANSITION_SET.has(sceneSpec.transition)
      ? (sceneSpec.transition as TransitionType)
      : 'fade';
    const duration = exactDiff(sceneSpec.start, sceneSpec.end);

    const exactTitle = guardFilenameLeakOnly(
      sceneSpec.text.title,
      mediaFilenames,
      bumpLeak
    );
    const exactSubtitle = guardFilenameLeakOnly(
      sceneSpec.text.subtitle ?? '',
      mediaFilenames,
      bumpLeak
    );

    const localMatch = preResolved?.mediaItem
      ? undefined
      : resolveLocalMediaItem(sceneSpec.media?.refName ?? sceneSpec.media?.mediaId, mediaItems);
    let resolvedMedia = preResolved?.mediaItem ?? localMatch?.item;
    if (sceneSpec.media?.refName && !resolvedMedia && !preResolved) {
      pushIssue(runtimeWarnings, {
        severity: 'warning',
        code: 'MEDIA_REF_NOT_FOUND',
        path: `scenes[${index}].media.refName`,
        sceneIndex: index,
        sceneId: sceneSpec.id,
        field: 'refName',
        message: `"${sceneSpec.media.refName}" medya dosyası yerel projede bulunamadı; sahte medya atanmadı.`,
      });
    }

    const resolvedStockQuery =
      sceneSpec.media?.stockQuery?.trim() || sceneSpec.stockQuery?.trim() || undefined;

    // Record requested media metadata & unresolved stock before neutral-card downgrade
    let effectiveTrimStart =
      preResolved?.trimStart !== undefined ? preResolved.trimStart : sceneSpec.media?.trimStart;
    const effectiveTrimEnd =
      preResolved?.trimEnd !== undefined ? preResolved.trimEnd : sceneSpec.media?.trimEnd;

    // Paket C: When applying directly without pre-resolved media, assign unused local slice
    // (not used in last 2 scenes) before falling back to title:1.
    if (initialParsedTemplate.type === 'media' && !resolvedMedia && !preResolved && mediaItems.length > 0) {
      const sliceCandidate = pickUnusedLocalFallbackSlice({
        mediaItems,
        recentMediaIds: recentAppliedMediaIds,
        stockQuery: resolvedStockQuery,
        sceneTitle: sceneSpec.text.title,
        sceneIndex: index,
        durationSec: duration,
      });
      if (sliceCandidate) {
        resolvedMedia = sliceCandidate.item;
        if (effectiveTrimStart === undefined && sliceCandidate.suggestedTrimStart > 0) {
          effectiveTrimStart = sliceCandidate.suggestedTrimStart;
        }
        pushIssue(runtimeWarnings, {
          severity: 'warning',
          code: 'MEDIA_FALLBACK_LOCAL_SLICE',
          path: `scenes[${index}].media`,
          sceneIndex: index,
          sceneId: sceneSpec.id,
          field: 'stockQuery',
          message: `Medya çözümlenemediği için son 2 sahnede kullanılmayan yerel medyadan kesit atandı: "${sliceCandidate.item.name}".`,
        });
      }
    }

    if (sceneSpec.media || resolvedStockQuery) {
      const behavior: ExternalPlanShortMediaBehavior =
        sceneSpec.media?.shortMediaBehavior ?? 'freeze';
      const fit: ExternalPlanMediaFit = sceneSpec.media?.fit ?? 'template';

      sceneMediaMeta.push({
        sceneId: sceneSpec.id,
        refName: sceneSpec.media?.refName,
        resolvedMediaId: resolvedMedia?.id,
        stockQuery: resolvedStockQuery,
        mediaType: sceneSpec.media?.mediaType,
        trimStart: effectiveTrimStart,
        trimEnd: effectiveTrimEnd,
        shortMediaBehavior: behavior,
        fit,
      });

      if (!resolvedMedia && resolvedStockQuery) {
        unresolvedStockQueries.push({
          sceneId: sceneSpec.id,
          stockQuery: resolvedStockQuery,
          mediaType: sceneSpec.media?.mediaType,
          durationSec: duration,
        });
      }
    }

    // Final safety downgrade if a media:* scene still has zero resolved media
    let finalTemplate = initialParsedTemplate;
    if (finalTemplate.type === 'media' && !resolvedMedia) {
      finalTemplate = parseExternalTemplateId(DEFAULT_FALLBACK_TEMPLATE_ID, false);
      if (!preResolved) {
        pushIssue(runtimeWarnings, {
          severity: 'warning',
          code: 'MEDIA_FALLBACK_NEUTRAL_CARD',
          path: `scenes[${index}].templateId`,
          sceneIndex: index,
          sceneId: sceneSpec.id,
          field: 'templateId',
          message: `"${sceneSpec.id}" medya sahnesi için medya bulunamadı; otomatik olarak "${DEFAULT_FALLBACK_TEMPLATE_ID}" şablonuna düşürüldü.`,
        });
      }
    }

    pushAppliedMediaWindow(resolvedMedia?.id);

    const mergedExtraInput: Record<string, ExternalPlanExtraFieldValue> | undefined =
      sceneSpec.text.extraFields || sceneSpec.text.fields
        ? {
            ...(sceneSpec.text.fields
              ? Object.fromEntries(sceneSpec.text.fields.map((f) => [f.key, f.value]))
              : {}),
            ...(sceneSpec.text.extraFields || {}),
          }
        : undefined;

    const extraFields = buildExactExtraFields(
      finalTemplate.type,
      finalTemplate.numericId,
      mergedExtraInput,
      mediaFilenames,
      bumpLeak
    );

    const effectiveSceneSpec: ExternalPlanScene =
      effectiveTrimStart !== undefined
        ? {
            ...sceneSpec,
            media: {
              ...(sceneSpec.media || {}),
              trimStart: effectiveTrimStart,
              ...(effectiveTrimEnd !== undefined ? { trimEnd: effectiveTrimEnd } : {}),
            },
          }
        : sceneSpec;

    const sceneObj = buildExactSceneObject(
      effectiveSceneSpec,
      finalTemplate,
      transition,
      duration,
      exactTitle,
      exactSubtitle,
      extraFields,
      resolvedMedia,
      mediaFilenames,
      bumpLeak,
      mediaItems
    );

    scenes.push(sceneObj);
    sceneTimings.push({
      sceneId: sceneSpec.id,
      start: sceneSpec.start,
      end: sceneSpec.end,
      duration,
    });

    if (sceneSpec.audio?.sfx && SFX_TYPE_SET.has(sceneSpec.audio.sfx.trim())) {
      sfxEvents.push({
        id: `ext-sfx-${sceneSpec.id}`,
        type: sceneSpec.audio.sfx.trim() as SfxType,
        startSec: sceneSpec.start,
        gainDb: 0,
      });
    }

    if (sceneSpec.audio?.musicDrop === true) {
      musicDrops.push({
        startSec: sceneSpec.start,
        endSec: sceneSpec.end,
        reason: 'external_plan',
      });
    }
  });

  // Subtitles applied verbatim only when includeSubtitles is enabled (otherwise read solely as validation/timing reference)
  const subtitles: SubtitleSegment[] = includeSubtitles
    ? (plan.subtitles || []).map((sub, idx) =>
        buildExactSubtitleSegment(sub, idx, mediaFilenames, bumpLeak)
      )
    : [];

  // Subtitle style merged verbatim (supports both full SubtitleStyle fields and legacy v1 aliases)
  const nextSubtitleStyle: SubtitleStyle = {
    ...baseSubtitleStyle,
    ...(plan.subtitleStyle?.preset !== undefined ? { preset: plan.subtitleStyle.preset } : {}),
    ...(plan.subtitleStyle?.fontSize !== undefined
      ? { fontSize: plan.subtitleStyle.fontSize }
      : {}),
    ...(plan.subtitleStyle?.textColor !== undefined
      ? { textColor: plan.subtitleStyle.textColor }
      : plan.subtitleStyle?.color !== undefined
        ? { textColor: plan.subtitleStyle.color }
        : {}),
    ...(plan.subtitleStyle?.activeColor !== undefined
      ? { activeColor: plan.subtitleStyle.activeColor }
      : {}),
    ...(plan.subtitleStyle?.boxColor !== undefined
      ? { boxColor: plan.subtitleStyle.boxColor }
      : plan.subtitleStyle?.backgroundColor !== undefined
        ? { boxColor: plan.subtitleStyle.backgroundColor }
        : {}),
    ...(plan.subtitleStyle?.positionY !== undefined
      ? { positionY: plan.subtitleStyle.positionY }
      : plan.subtitleStyle?.position !== undefined
        ? { positionY: plan.subtitleStyle.position }
        : {}),
    ...(plan.subtitleStyle?.wordsPerLine !== undefined
      ? { wordsPerLine: plan.subtitleStyle.wordsPerLine }
      : {}),
    ...(plan.subtitleStyle?.offsetSec !== undefined
      ? { offsetSec: plan.subtitleStyle.offsetSec }
      : {}),
    ...(includeSubtitles
      ? plan.subtitleStyle?.enabled !== undefined
        ? { enabled: plan.subtitleStyle.enabled }
        : {}
      : { enabled: false }),
  };

  const hideSubtitlesInEndScreen = plan.subtitleStyle?.hideInEndScreen ?? false;

  // Settings updated verbatim (full projectSettings when present, else legacy meta conversion)
  const ps = plan.projectSettings;
  const finalSfxEvents = ps?.sfxEvents !== undefined ? safeCloneJson(ps.sfxEvents) : sfxEvents;
  const finalMusicDrops = ps?.musicDrops !== undefined ? safeCloneJson(ps.musicDrops) : musicDrops;
  const linearBgVolume =
    ps?.bgMusicVolume !== undefined && Number.isFinite(ps.bgMusicVolume)
      ? Math.max(0, Math.min(1, ps.bgMusicVolume))
      : Number(Math.max(0, Math.min(1, dbToLinear(plan.meta.bgMusicDb))).toFixed(6));

  const resolveOptionalMediaId = (id?: string, refName?: string): string | undefined => {
    if (id && mediaItems.some((m) => m.id === id)) return id;
    if (refName) {
      const m = resolveLocalMediaItem(refName, mediaItems)?.item;
      if (m) return m.id;
    }
    return id;
  };

  const nextSettings: ProjectSettings = {
    ...baseSettings,
    format: ps?.format ?? plan.meta.aspectRatio,
    outputLanguage: ps?.outputLanguage ?? plan.meta.language,
    voiceoverSource: ps?.voiceoverSource ?? plan.meta.audioSource,
    ...(ps?.palette ? { palette: safeCloneJson(ps.palette) } : {}),
    ...(ps?.showWaveform !== undefined ? { showWaveform: ps.showWaveform } : {}),
    ...(ps?.backgroundMotion !== undefined ? { backgroundMotion: ps.backgroundMotion } : {}),
    ...(ps?.masterAudioId !== undefined || ps?.masterAudioRefName !== undefined
      ? { masterAudioId: resolveOptionalMediaId(ps.masterAudioId, ps.masterAudioRefName) }
      : {}),
    ...(ps?.masterAudioVolume !== undefined ? { masterAudioVolume: ps.masterAudioVolume } : {}),
    ...(ps?.masterAudioMuted !== undefined ? { masterAudioMuted: ps.masterAudioMuted } : {}),
    ...(ps?.bgMusicMediaId !== undefined || ps?.bgMusicRefName !== undefined
      ? { bgMusicMediaId: resolveOptionalMediaId(ps.bgMusicMediaId, ps.bgMusicRefName) }
      : {}),
    bgMusicVolume: linearBgVolume,
    bgMusicManualVolume: ps?.bgMusicManualVolume ?? true,
    ...(ps?.bgMusicMuted !== undefined ? { bgMusicMuted: ps.bgMusicMuted } : {}),
    ...(ps?.bgMusicLoop !== undefined ? { bgMusicLoop: ps.bgMusicLoop } : {}),
    ...(ps?.bgMusicAutoDuck !== undefined ? { bgMusicAutoDuck: ps.bgMusicAutoDuck } : {}),
    ...(ps?.bgMusicFadeInOut !== undefined ? { bgMusicFadeInOut: ps.bgMusicFadeInOut } : {}),
    ...(ps?.bgMusicBeatSnap !== undefined ? { bgMusicBeatSnap: ps.bgMusicBeatSnap } : {}),
    ...(ps?.bgMusicBpm !== undefined ? { bgMusicBpm: ps.bgMusicBpm } : {}),
    sfxEnabled:
      ps?.sfxEnabled !== undefined
        ? ps.sfxEnabled
        : finalSfxEvents.length > 0
          ? true
          : baseSettings.sfxEnabled,
    sfxEvents: finalSfxEvents,
    musicDrops: finalMusicDrops,
    ...(ps?.midRollMarkers !== undefined ? { midRollMarkers: safeCloneJson(ps.midRollMarkers) } : {}),
    ...(ps?.endScreenSafeZoneEnabled !== undefined
      ? { endScreenSafeZoneEnabled: ps.endScreenSafeZoneEnabled }
      : {}),
    ...(ps?.customEndScreenBridgeText !== undefined
      ? { customEndScreenBridgeText: ps.customEndScreenBridgeText }
      : {}),
    ...(ps?.exportResolution !== undefined ? { exportResolution: ps.exportResolution } : {}),
    ...(ps?.exportFps !== undefined ? { exportFps: ps.exportFps } : {}),
  };

  // YouTube draft passthrough with filename leak guard only
  const youtubeDraft: ExternalPlanYouTube | undefined = plan.youtube
    ? {
        ...(plan.youtube.title !== undefined
          ? {
              title: guardFilenameLeakOnly(plan.youtube.title, mediaFilenames, bumpLeak),
            }
          : {}),
        ...(plan.youtube.thumbnailText !== undefined
          ? {
              thumbnailText: guardFilenameLeakOnly(
                plan.youtube.thumbnailText,
                mediaFilenames,
                bumpLeak
              ),
            }
          : {}),
        ...(plan.youtube.description !== undefined
          ? {
              description: guardFilenameLeakOnly(
                plan.youtube.description,
                mediaFilenames,
                bumpLeak
              ),
            }
          : {}),
        ...(plan.youtube.tags !== undefined
          ? {
              tags: plan.youtube.tags.map((tag) =>
                guardFilenameLeakOnly(tag, mediaFilenames, bumpLeak)
              ),
            }
          : {}),
      }
    : undefined;

  const allWarnings = [...validation.warnings, ...runtimeWarnings];
  const allIssues = [...validation.errors, ...allWarnings];

  const sanitizedPlanTitle = plan.meta.title
    ? guardFilenameLeakOnly(plan.meta.title, mediaFilenames, bumpLeak).trim()
    : '';

  return {
    ok: true,
    strictTiming,
    subtitlesIncluded: includeSubtitles,
    ...(sanitizedPlanTitle ? { projectTitle: sanitizedPlanTitle } : {}),
    plan,
    scenes,
    sceneTimings,
    sceneMediaMeta,
    unresolvedStockQueries,
    subtitles,
    subtitleStyle: nextSubtitleStyle,
    hideSubtitlesInEndScreen,
    settings: nextSettings,
    sfxEvents,
    musicDrops,
    youtubeDraft,
    backupCreated,
    filenameLeaksSanitized,
    errors: [],
    warnings: allWarnings,
    issues: allIssues,
  };
}

// =========================================================================
// Smart Media Resolution (`resolveExternalPlanMedia`) — Adım 3/4
// 1. Local match (id -> exact name -> extensionless case-insensitive name)
// 2. Trim & short media rule (freeze | loop | slowMo) + zero filter policy
// 3. Portrait clip in 16:9 horizontal scene detection & template suggestion
// 4. Missing media Zero toggle stock lookup (strict relevance, no text leak)
// =========================================================================

export type ExternalPlanMediaResolutionStatus =
  | 'local_matched'
  | 'stock_fetched'
  | 'fallback_neutral_card'
  | 'missing_media';

export interface ExternalPlanMediaResolutionOptions {
  mediaItems: MediaItem[];
  /** Zero mod tek görevli toggle: "Eksik medyayı stoktan bul" (default: false). */
  autoFetchMissingStockMedia?: boolean;
  pexelsApiKey?: string;
  pixabayApiKey?: string;
  geminiApiKey?: string;
  fetchImpl?: typeof fetch;
  pixelCheckImpl?: FetchStockMediaOptions['pixelCheckImpl'];
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Optional custom/mock stock fetcher; defaults to `fetchStockMediaForZeroMode`. */
  stockFetcherImpl?: (options: FetchStockMediaOptions) => Promise<FetchStockMediaResult>;
}

export interface ExternalPlanResolvedSceneMedia {
  sceneId: string;
  sceneIndex: number;
  status: ExternalPlanMediaResolutionStatus;
  source: 'local' | 'stock' | 'none';
  localMatchType?: 'id' | 'exact_name' | 'normalized_name';
  message: string;
  refName?: string;
  stockQuery?: string;
  resolvedMediaId?: string;
  mediaItem?: MediaItem;
  start: number;
  end: number;
  durationSec: number;
  trimStart?: number;
  trimEnd?: number;
  clampedTrim: boolean;
  shortMediaBehavior: ExternalPlanShortMediaBehavior;
  isShortMedia: boolean;
  playbackRate: number;
  /** Always strictly 'none' — zero filter rule (`ctx.filter = 'none'`). */
  filterPolicy: 'none';
  portraitInLandscape: boolean;
  portraitCompatible?: boolean;
  recommendedFit?: ExternalPlanMediaFit;
  suggestedTemplateId?: string;
  originalTemplateId: string;
  effectiveTemplateId: string;
  consecutiveDuplicateMedia: boolean;
}

export interface ExternalPlanUnresolvedSceneReport {
  sceneId: string;
  sceneIndex: number;
  status: 'fallback_neutral_card' | 'missing_media';
  reason: string;
  refName?: string;
  stockQuery?: string;
  fallbackTemplateId?: string;
}

export interface ExternalPlanMediaResolutionResult {
  ok: boolean;
  sceneResults: ExternalPlanResolvedSceneMedia[];
  unresolvedScenes: ExternalPlanUnresolvedSceneReport[];
  fetchedStockItems: MediaItem[];
  localMatchedCount: number;
  stockFetchedCount: number;
  fallbackNeutralCount: number;
  missingMediaCount: number;
  errors: ExternalPlanIssue[];
  warnings: ExternalPlanIssue[];
  issues: ExternalPlanIssue[];
}

function evaluateMediaPlaybackAndAspect(params: {
  sceneSpec: ExternalPlanScene;
  sceneIndex: number;
  parsedTemplate: ParsedExternalTemplateId;
  aspectRatio: VideoFormat;
  mediaItem: MediaItem;
  durationSec: number;
  warnings: ExternalPlanIssue[];
}): {
  trimStart?: number;
  trimEnd?: number;
  clampedTrim: boolean;
  shortMediaBehavior: ExternalPlanShortMediaBehavior;
  isShortMedia: boolean;
  playbackRate: number;
  portraitInLandscape: boolean;
  portraitCompatible?: boolean;
  recommendedFit?: ExternalPlanMediaFit;
  suggestedTemplateId?: string;
} {
  const { sceneSpec, sceneIndex, parsedTemplate, aspectRatio, mediaItem, durationSec, warnings } =
    params;
  const mediaSpec = sceneSpec.media;
  const shortMediaBehavior: ExternalPlanShortMediaBehavior =
    mediaSpec?.shortMediaBehavior ?? 'freeze';

  let trimStart: number | undefined;
  let trimEnd: number | undefined;
  let clampedTrim = false;
  let isShortMedia = false;
  let playbackRate = 1;

  if (mediaItem.kind === 'video') {
    const rawDuration =
      typeof mediaItem.duration === 'number' && Number.isFinite(mediaItem.duration) && mediaItem.duration > 0
        ? mediaItem.duration
        : undefined;
    const rawStart = Math.max(0, mediaSpec?.trimStart ?? 0);
    const rawEnd =
      mediaSpec?.trimEnd !== undefined ? mediaSpec.trimEnd : rawStart + durationSec;

    if (rawDuration !== undefined) {
      let safeStart = rawStart;
      let safeEnd = rawEnd;

      if (safeStart >= rawDuration) {
        safeStart = Math.max(0, rawDuration - 0.1);
        clampedTrim = true;
      }
      if (safeEnd > rawDuration) {
        safeEnd = rawDuration;
        clampedTrim = true;
      }
      if (safeEnd < safeStart) {
        safeEnd = safeStart;
        clampedTrim = true;
      }

      if (clampedTrim) {
        pushIssue(warnings, {
          severity: 'warning',
          code: 'MEDIA_TRIM_CLAMPED',
          path: `scenes[${sceneIndex}].media`,
          sceneIndex,
          sceneId: sceneSpec.id,
          field: 'trimEnd',
          message: `"${sceneSpec.id}" sahnesinde trim aralığı (${rawStart}–${rawEnd} sn) medya süresini (${rawDuration} sn) aştığı için ${Number(safeStart.toFixed(3))}–${Number(safeEnd.toFixed(3))} sn olarak güvenli kırpıldı.`,
        });
      }

      trimStart = Number(safeStart.toFixed(6));
      trimEnd = Number(safeEnd.toFixed(6));

      const usableSec = Math.max(0, trimEnd - trimStart);
      if (usableSec < durationSec - 1e-3) {
        isShortMedia = true;
        if (shortMediaBehavior === 'slowMo' && usableSec > 0) {
          playbackRate = Math.max(0.25, Number((usableSec / durationSec).toFixed(4)));
        }
      }
    } else {
      trimStart = Number(rawStart.toFixed(6));
      trimEnd = Number(Math.max(rawStart, rawEnd).toFixed(6));
    }
  } else {
    // Images do not require video trim ranges
    trimStart = undefined;
    trimEnd = undefined;
  }

  // Step 3: Portrait clip inside a horizontal 16:9 scene
  let portraitInLandscape = false;
  let portraitCompatible: boolean | undefined;
  let recommendedFit: ExternalPlanMediaFit | undefined;
  let suggestedTemplateId: string | undefined;

  const hasDims =
    typeof mediaItem.width === 'number' &&
    typeof mediaItem.height === 'number' &&
    mediaItem.width > 0 &&
    mediaItem.height > 0;

  if (aspectRatio === '16:9' && hasDims && mediaItem.height! > mediaItem.width!) {
    portraitInLandscape = true;
    const isPortraitSafeTemplate =
      parsedTemplate.type === 'media' &&
      PORTRAIT_FRIENDLY_MEDIA_TEMPLATE_IDS.has(parsedTemplate.numericId);

    const explicitCoverOrContain =
      mediaSpec?.fit === 'cover' || mediaSpec?.fit === 'contain';

    if (isPortraitSafeTemplate) {
      portraitCompatible = true;
    } else if (!explicitCoverOrContain) {
      portraitCompatible = false;
      recommendedFit = 'template';
      suggestedTemplateId = 'media:4';
      pushIssue(warnings, {
        severity: 'warning',
        code: 'PORTRAIT_CLIP_IN_LANDSCAPE',
        path: `scenes[${sceneIndex}].templateId`,
        sceneIndex,
        sceneId: sceneSpec.id,
        field: 'templateId',
        message: `"${sceneSpec.id}" sahnesinde 16:9 yatay projeye dikey medya (${mediaItem.width}x${mediaItem.height}) atandı. Siyah bar oluşmaması için "${suggestedTemplateId}" (çerçeveli/bölünmüş medya) şablonu veya fit:"template" önerilir; zamanlama ve içerik değiştirilmedi.`,
      });
    } else {
      portraitCompatible = true;
      recommendedFit = mediaSpec?.fit;
    }
  }

  return {
    trimStart,
    trimEnd,
    clampedTrim,
    shortMediaBehavior,
    isShortMedia,
    playbackRate,
    portraitInLandscape,
    portraitCompatible,
    recommendedFit,
    suggestedTemplateId,
  };
}

/**
 * Resolves every scene's `media` block in an Exact Plan JSON v1 following the 4-step pipeline:
 * 1) Local match (`id` -> exact `name` -> extensionless case-insensitive normalized name)
 * 2) Exact trim clamping & short-media behavior (`freeze` | `loop` | `slowMo`), zero-filter policy
 * 3) Portrait clip in 16:9 horizontal scene detection & template recommendation (never silent rewrite)
 * 4) Zero-toggle missing-media stock fetching via `src/zero/stockMediaFetcher.ts` (watermark-free, <=1080p,
 *    green-screen filtered, strict relevance; NEVER injects stock name/alt/description/tags into scene copy)
 */
function pickUnusedLocalFallbackSlice(params: {
  mediaItems: MediaItem[];
  recentMediaIds: string[];
  stockQuery?: string;
  sceneTitle?: string;
  sceneIndex: number;
  durationSec: number;
}): { item: MediaItem; suggestedTrimStart: number } | undefined {
  const { mediaItems, recentMediaIds, stockQuery, sceneTitle, sceneIndex, durationSec } = params;
  const recentSet = new Set(recentMediaIds.filter(Boolean));
  const eligible = mediaItems.filter((item) => {
    if (item.kind !== 'video' && item.kind !== 'image') return false;
    if (recentSet.has(item.id)) return false;
    const localName = String(item.name || '').toLowerCase();
    if (isIrrelevantStockCandidate(localName, stockQuery)) return false;
    return true;
  });
  if (eligible.length === 0) return undefined;

  const hintTokens = buildSimplifiedStockQueries(`${stockQuery || ''} ${sceneTitle || ''}`)
    .flatMap((q) => q.toLowerCase().split(/\s+/))
    .filter((t) => t.length >= 3);

  const keywordMatched =
    hintTokens.length > 0
      ? eligible.find((item) => {
          const localName = String(item.name || '').toLowerCase();
          return hintTokens.some((tok) => localName.includes(tok));
        })
      : undefined;

  const chosen = keywordMatched ?? eligible[sceneIndex % eligible.length];
  let suggestedTrimStart = 0;
  if (
    chosen.kind === 'video' &&
    typeof chosen.duration === 'number' &&
    Number.isFinite(chosen.duration) &&
    chosen.duration > durationSec + 1.5
  ) {
    const slack = Math.max(0, chosen.duration - durationSec);
    suggestedTrimStart = Number(((sceneIndex * 2.5) % slack).toFixed(2));
  }
  return { item: chosen, suggestedTrimStart };
}

export async function resolveExternalPlanMedia(
  planInput: ExternalPlanSchemaV1 | string | unknown,
  options: ExternalPlanMediaResolutionOptions
): Promise<ExternalPlanMediaResolutionResult> {
  const validation = validateExternalPlanJson(planInput);
  if (!validation.valid || !validation.plan) {
    return {
      ok: false,
      sceneResults: [],
      unresolvedScenes: [],
      fetchedStockItems: [],
      localMatchedCount: 0,
      stockFetchedCount: 0,
      fallbackNeutralCount: 0,
      missingMediaCount: 0,
      errors: validation.errors,
      warnings: validation.warnings,
      issues: validation.issues,
    };
  }

  const plan = validation.plan;
  const mediaItems = options.mediaItems || [];
  const autoFetchStock = Boolean(options.autoFetchMissingStockMedia);
  const stockFetcher = options.stockFetcherImpl ?? fetchStockMediaForZeroMode;
  const warnings: ExternalPlanIssue[] = [...validation.warnings];
  const sceneResults: ExternalPlanResolvedSceneMedia[] = [];
  const unresolvedScenes: ExternalPlanUnresolvedSceneReport[] = [];
  const fetchedStockItems: MediaItem[] = [];
  const usedStockUrls = new Set<string>(
    mediaItems.map((m) => m.url).filter((u): u is string => Boolean(u))
  );

  let localMatchedCount = 0;
  let stockFetchedCount = 0;
  let fallbackNeutralCount = 0;
  let missingMediaCount = 0;
  let prevResolvedMediaKey: string | undefined;
  const recentResolvedMediaIds: string[] = [];
  const pushRecentMediaId = (id: string | undefined) => {
    recentResolvedMediaIds.push(id ?? '');
    if (recentResolvedMediaIds.length > 2) recentResolvedMediaIds.shift();
  };

  const orderedScenes = [...plan.scenes].sort((a, b) => a.start - b.start);

  for (let sceneIndex = 0; sceneIndex < orderedScenes.length; sceneIndex++) {
    const sceneSpec = orderedScenes[sceneIndex];
    const effectiveStockQuery =
      sceneSpec.media?.stockQuery?.trim() || sceneSpec.stockQuery?.trim() || undefined;
    const parsedTemplate = parseExternalTemplateId(
      sceneSpec.templateId,
      Boolean(sceneSpec.media)
    );
    if (parsedTemplate.type !== 'media' && !sceneSpec.media && !effectiveStockQuery) {
      prevResolvedMediaKey = undefined;
      pushRecentMediaId(undefined);
      continue;
    }

    const durationSec = exactDiff(sceneSpec.start, sceneSpec.end);
    const refName = sceneSpec.media?.refName?.trim() || undefined;
    const stockQuery = effectiveStockQuery;
    const shortBehavior: ExternalPlanShortMediaBehavior =
      sceneSpec.media?.shortMediaBehavior ?? 'freeze';

    // Step 1: Local match (id -> exact name -> extensionless case-insensitive normalized name)
    const localMatch = resolveLocalMediaItem(refName, mediaItems);
    if (localMatch) {
      const playback = evaluateMediaPlaybackAndAspect({
        sceneSpec,
        sceneIndex,
        parsedTemplate,
        aspectRatio: plan.meta.aspectRatio,
        mediaItem: localMatch.item,
        durationSec,
        warnings,
      });

      const currentKey = `local:${localMatch.item.id}`;
      const isConsecutiveDup = prevResolvedMediaKey === currentKey;
      if (isConsecutiveDup) {
        pushIssue(warnings, {
          severity: 'warning',
          code: 'CONSECUTIVE_MEDIA_REUSE',
          path: `scenes[${sceneIndex}].media.refName`,
          sceneIndex,
          sceneId: sceneSpec.id,
          field: 'refName',
          message: `"${localMatch.item.name}" medyası ardışık iki sahnede tekrar kullanıldı. strictTiming gereği JSON kararı değiştirilmedi.`,
        });
      }
      prevResolvedMediaKey = currentKey;
      pushRecentMediaId(localMatch.item.id);
      localMatchedCount += 1;

      const matchLabel =
        localMatch.matchType === 'id'
          ? 'id'
          : localMatch.matchType === 'exact_name'
            ? 'tam dosya adı'
            : 'normalize edilmiş dosya adı';

      sceneResults.push({
        sceneId: sceneSpec.id,
        sceneIndex,
        status: 'local_matched',
        source: 'local',
        localMatchType: localMatch.matchType,
        message: `Yerel medya (${matchLabel}) eşleşti.`,
        refName,
        stockQuery,
        resolvedMediaId: localMatch.item.id,
        mediaItem: localMatch.item,
        start: sceneSpec.start,
        end: sceneSpec.end,
        durationSec,
        ...playback,
        filterPolicy: 'none',
        originalTemplateId: parsedTemplate.canonicalId,
        effectiveTemplateId: parsedTemplate.canonicalId,
        consecutiveDuplicateMedia: isConsecutiveDup,
      });
      continue;
    }

    // Step 4: Missing local media -> Progressive simplified stock lookup + off-topic blacklist filter
    let fetchedItem: MediaItem | undefined;
    let stockFailureReason: string | undefined;
    let stockQueryUsed = stockQuery;
    let rejectedOffTopicCount = 0;
    let rejectedInvalidMediaCount = 0;

    const isValidStockCandidateItem = (item: MediaItem | undefined | null): item is MediaItem => {
      if (!item || typeof item !== 'object') return false;
      if (typeof item.id !== 'string' || !item.id.trim()) return false;
      if (item.kind !== 'image' && item.kind !== 'video') return false;
      if (typeof item.url !== 'string' || !item.url.trim()) return false;
      if (item.width !== undefined && (!Number.isFinite(item.width) || item.width <= 0)) return false;
      if (item.height !== undefined && (!Number.isFinite(item.height) || item.height <= 0)) return false;
      return true;
    };

    if (autoFetchStock && stockQuery) {
      const progressiveQueries = buildSimplifiedStockQueries(stockQuery);
      const desiredKind = sceneSpec.media?.mediaType;
      try {
        for (const attemptQuery of progressiveQueries) {
          if (options.signal?.aborted) {
            stockFailureReason = 'Stok medya araması iptal edildi.';
            break;
          }
          const stockRes = await stockFetcher({
            prompt: attemptQuery,
            targetFormat: plan.meta.aspectRatio,
            targetCount: 1,
            pexelsApiKey: options.pexelsApiKey,
            pixabayApiKey: options.pixabayApiKey,
            geminiApiKey: options.geminiApiKey,
            existingMediaUrls: usedStockUrls,
            signal: options.signal,
            fetchImpl: options.fetchImpl,
            timeoutMs: options.timeoutMs,
            pixelCheckImpl: options.pixelCheckImpl,
            strictRelevance: true,
            allowGenericMoodFallback: false,
            allowWikimedia: true,
          });

          if (stockRes.missingKeys) {
            stockFailureReason =
              stockRes.warning || 'Stok medya aramak için Pexels veya Pixabay API anahtarı gerekli.';
            break;
          }
          if (stockRes.aborted) {
            stockFailureReason = 'Stok medya araması iptal edildi.';
            break;
          }

          // Reject off-topic stock candidates and candidates lacking a valid URL or positive dimensions
          const relevantItems = stockRes.items.filter((item) => {
            if (!isValidStockCandidateItem(item)) {
              rejectedInvalidMediaCount += 1;
              return false;
            }
            const haystack = [
              item.name || '',
              item.url || '',
              item.stockAttribution?.author || '',
              item.stockAttribution?.sourceUrl || '',
              item.stockAttribution?.description || '',
              ...(item.stockAttribution?.tags || []),
            ].join(' ');
            const bad = isIrrelevantStockCandidate(haystack, stockQuery);
            if (bad) rejectedOffTopicCount += 1;
            return !bad;
          });

          const candidate = desiredKind
            ? relevantItems.find((item) => item.kind === desiredKind) ?? relevantItems[0]
            : relevantItems[0];

          if (candidate && isValidStockCandidateItem(candidate)) {
            fetchedItem = candidate;
            stockQueryUsed = attemptQuery;
            usedStockUrls.add(candidate.url);
            fetchedStockItems.push(candidate);
            if (attemptQuery !== stockQuery) {
              pushIssue(warnings, {
                severity: 'warning',
                code: 'STOCK_QUERY_SIMPLIFIED',
                path: `scenes[${sceneIndex}].stockQuery`,
                sceneIndex,
                sceneId: sceneSpec.id,
                field: 'stockQuery',
                message: `"${stockQuery}" 0 sonuç döndüğü için sorgu "${attemptQuery}" olarak sadeleştirilip bulundu.`,
              });
            }
            break;
          }

          stockFailureReason =
            stockRes.warning || `"${stockQuery}" sorgusu için güvenilir, filigransız stok medya bulunamadı.`;
        }

        if (!fetchedItem && rejectedInvalidMediaCount > 0 && rejectedOffTopicCount === 0) {
          stockFailureReason = `"${stockQuery}" için dönen ${rejectedInvalidMediaCount} aday geçersiz URL veya boyut nedeniyle reddedildi.`;
        } else if (!fetchedItem && rejectedOffTopicCount > 0) {
          stockFailureReason = `"${stockQuery}" için dönen ${rejectedOffTopicCount} aday konu dışı kara liste nedeniyle elendi.`;
        }
      } catch (err) {
        stockFailureReason =
          err instanceof Error
            ? `Stok medya araması başarısız: ${err.message}`
            : 'Stok medya araması sırasında bilinmeyen hata oluştu.';
      }
    } else if (!autoFetchStock) {
      stockFailureReason = '"Eksik medyayı stoktan bul" anahtarı kapalı olduğu için stok araması yapılmadı.';
    } else {
      stockFailureReason = 'Eksik medya için stockQuery tanımlanmadığından stok araması yapılamadı.';
    }

    if (fetchedItem && isValidStockCandidateItem(fetchedItem)) {
      const playback = evaluateMediaPlaybackAndAspect({
        sceneSpec,
        sceneIndex,
        parsedTemplate,
        aspectRatio: plan.meta.aspectRatio,
        mediaItem: fetchedItem,
        durationSec,
        warnings,
      });

      const currentKey = `stock:${fetchedItem.url || fetchedItem.id}`;
      const isConsecutiveDup = prevResolvedMediaKey === currentKey;
      if (isConsecutiveDup) {
        pushIssue(warnings, {
          severity: 'warning',
          code: 'CONSECUTIVE_MEDIA_REUSE',
          path: `scenes[${sceneIndex}].media.stockQuery`,
          sceneIndex,
          sceneId: sceneSpec.id,
          field: 'stockQuery',
          message: `Aynı stok medya ardışık iki sahnede kullanıldı. strictTiming gereği JSON kararı değiştirilmedi.`,
        });
      }
      prevResolvedMediaKey = currentKey;
      pushRecentMediaId(fetchedItem.id);
      stockFetchedCount += 1;

      sceneResults.push({
        sceneId: sceneSpec.id,
        sceneIndex,
        status: 'stock_fetched',
        source: 'stock',
        message:
          stockQueryUsed && stockQueryUsed !== stockQuery
            ? `Eksik medya sadeleştirilmiş sorguyla ("${stockQueryUsed}") stoktan bulundu (tam sahne süresi: ${sceneSpec.start}–${sceneSpec.end} sn).`
            : `Eksik medya stoktan bulundu (tam sahne süresi: ${sceneSpec.start}–${sceneSpec.end} sn).`,
        refName,
        stockQuery: stockQueryUsed,
        resolvedMediaId: fetchedItem.id,
        mediaItem: fetchedItem,
        start: sceneSpec.start,
        end: sceneSpec.end,
        durationSec,
        ...playback,
        filterPolicy: 'none',
        originalTemplateId: parsedTemplate.canonicalId,
        effectiveTemplateId: parsedTemplate.canonicalId,
        consecutiveDuplicateMedia: isConsecutiveDup,
      });
      continue;
    }

    // Fallback when stock returned 0 or was unavailable: assign an eligible local visual slice
    // strictly NOT used in the last 2 scenes, before downgrading to title:1.
    if (mediaItems.length > 0 && parsedTemplate.type === 'media') {
      const slicePick = pickUnusedLocalFallbackSlice({
        mediaItems,
        recentMediaIds: recentResolvedMediaIds,
        stockQuery,
        sceneTitle: sceneSpec.text.title,
        sceneIndex,
        durationSec,
      });
      if (slicePick) {
        const slicedSceneSpec: ExternalPlanScene =
          slicePick.suggestedTrimStart > 0 && sceneSpec.media?.trimStart === undefined
            ? {
                ...sceneSpec,
                media: {
                  ...(sceneSpec.media || {}),
                  trimStart: slicePick.suggestedTrimStart,
                },
              }
            : sceneSpec;
        const playback = evaluateMediaPlaybackAndAspect({
          sceneSpec: slicedSceneSpec,
          sceneIndex,
          parsedTemplate,
          aspectRatio: plan.meta.aspectRatio,
          mediaItem: slicePick.item,
          durationSec,
          warnings,
        });
        prevResolvedMediaKey = `local:${slicePick.item.id}`;
        pushRecentMediaId(slicePick.item.id);
        localMatchedCount += 1;
        pushIssue(warnings, {
          severity: 'warning',
          code: 'MEDIA_FALLBACK_LOCAL_SLICE',
          path: `scenes[${sceneIndex}].media`,
          sceneIndex,
          sceneId: sceneSpec.id,
          field: 'stockQuery',
          message: `Stok medya bulunamadı; son 2 sahnede kullanılmayan yerel medyadan kesit kullanıldı: "${slicePick.item.name}".`,
        });
        sceneResults.push({
          sceneId: sceneSpec.id,
          sceneIndex,
          status: 'local_matched',
          source: 'local',
          message: `Stok bulunamadığı için yerel medyadan kesit kullanıldı: ${slicePick.item.name}.`,
          refName: slicePick.item.name,
          stockQuery,
          resolvedMediaId: slicePick.item.id,
          mediaItem: slicePick.item,
          start: sceneSpec.start,
          end: sceneSpec.end,
          durationSec,
          ...playback,
          filterPolicy: 'none',
          originalTemplateId: parsedTemplate.canonicalId,
          effectiveTemplateId: parsedTemplate.canonicalId,
          consecutiveDuplicateMedia: false,
        });
        continue;
      }
    }

    // No local match, no confident stock, and no unused local clip -> title:1 fallback (NEVER empty media slot)
    prevResolvedMediaKey = undefined;
    pushRecentMediaId(undefined);
    const isMediaTemplate = parsedTemplate.type === 'media';
    const finalStatus: 'fallback_neutral_card' | 'missing_media' = isMediaTemplate
      ? 'fallback_neutral_card'
      : 'missing_media';
    const fallbackTemplateId = isMediaTemplate ? DEFAULT_FALLBACK_TEMPLATE_ID : undefined;
    const reasonPrefix = refName
      ? `"${refName}" yerelde bulunamadı.`
      : 'Medya referansı belirtilmedi.';
    const reason = `${reasonPrefix} ${stockFailureReason || ''}`.trim();

    if (finalStatus === 'fallback_neutral_card') {
      fallbackNeutralCount += 1;
    } else {
      missingMediaCount += 1;
    }

    unresolvedScenes.push({
      sceneId: sceneSpec.id,
      sceneIndex,
      status: finalStatus,
      reason,
      refName,
      stockQuery,
      fallbackTemplateId,
    });

    pushIssue(warnings, {
      severity: 'warning',
      code:
        finalStatus === 'fallback_neutral_card'
          ? 'MEDIA_FALLBACK_NEUTRAL_CARD'
          : 'MEDIA_MISSING',
      path: `scenes[${sceneIndex}].media`,
      sceneIndex,
      sceneId: sceneSpec.id,
      field: refName ? 'refName' : 'stockQuery',
      message:
        finalStatus === 'fallback_neutral_card'
          ? `${reason} Alakasız medya atanmadı; sahne nötr metin şablonuna (${DEFAULT_FALLBACK_TEMPLATE_ID}) düşürüldü.`
          : `${reason} Alakasız medya atanmadı.`,
    });

    sceneResults.push({
      sceneId: sceneSpec.id,
      sceneIndex,
      status: finalStatus,
      source: 'none',
      message:
        finalStatus === 'fallback_neutral_card'
          ? `${reason} Nötr metin kartı (${DEFAULT_FALLBACK_TEMPLATE_ID}) önerildi.`
          : reason,
      refName,
      stockQuery,
      start: sceneSpec.start,
      end: sceneSpec.end,
      durationSec,
      clampedTrim: false,
      shortMediaBehavior: shortBehavior,
      isShortMedia: false,
      playbackRate: 1,
      filterPolicy: 'none',
      portraitInLandscape: false,
      originalTemplateId: parsedTemplate.canonicalId,
      effectiveTemplateId: fallbackTemplateId ?? parsedTemplate.canonicalId,
      consecutiveDuplicateMedia: false,
    });
  }

  return {
    ok: true,
    sceneResults,
    unresolvedScenes,
    fetchedStockItems,
    localMatchedCount,
    stockFetchedCount,
    fallbackNeutralCount,
    missingMediaCount,
    errors: [],
    warnings,
    issues: [...validation.errors, ...warnings],
  };
}

// =========================================================================
// Adım 4/4: AI Schema Prompt Generator & Current Project Export Helpers
// =========================================================================

export interface ExternalPlanMediaInventoryEntry {
  id: string;
  name: string;
  kind: MediaItem['kind'];
  duration?: number;
  width?: number;
  height?: number;
}

export interface GenerateExternalPlanPromptOptions {
  aspectRatio?: VideoFormat;
  language?: OutputLanguage;
  projectTitle?: string;
  mediaItems?: MediaItem[];
  scenes?: Scene[];
  subtitles?: SubtitleSegment[];
}

export interface ExportCurrentProjectPlanOptions {
  projectTitle?: string;
  settings: ProjectSettings;
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  subtitleStyle?: SubtitleStyle;
  mediaItems?: MediaItem[];
}

export interface ExportCurrentProjectPlanResult {
  plan: ExternalPlanSchemaV1;
  mediaInventory: ExternalPlanMediaInventoryEntry[];
  availableTemplates: Record<SceneType, string[]>;
  availableTemplateCount: number;
  templateSchemas: Record<string, string[]>;
  templateFieldDefs: Record<string, TemplateFieldFullDef[]>;
  formattedJson: string;
}

function buildAvailableTemplatesSummary(): {
  availableTemplates: Record<SceneType, string[]>;
  availableTemplateCount: number;
  templateSchemas: Record<string, string[]>;
  templateFieldDefs: Record<string, TemplateFieldFullDef[]>;
} {
  const availableTemplates: Record<SceneType, string[]> = {
    title: [],
    media: [],
    cards: [],
    list: [],
    stat: [],
    cta: [],
    chart: [],
  };
  const templateFieldDefs: Record<string, TemplateFieldFullDef[]> = {};
  let count = 0;
  for (const type of SCENE_TYPES) {
    const entries = TEMPLATE_CATALOG[type].map((meta) => {
      const key =
        type === 'chart'
          ? `chart:${chartTypeFromTemplateId(meta.id)}`
          : `${type}:${meta.id}`;
      templateFieldDefs[key] = getTemplateFieldDefs(type, meta.id);
      if (type === 'chart') {
        templateFieldDefs[`chart:${meta.id}`] = templateFieldDefs[key];
      }
      return key;
    });
    availableTemplates[type] = entries;
    count += entries.length;
  }
  const templateSchemas = buildTemplateSchemasMap();
  return {
    availableTemplates,
    availableTemplateCount: count,
    templateSchemas,
    templateFieldDefs,
  };
}

/**
 * Generates a clean, ready-to-paste Turkish instruction prompt for Claude, ChatGPT, or Gemini
 * so external AIs produce strictly valid `Exact Plan JSON v1` output matching Wero Studio's real catalog.
 */
export function generateExternalPlanPromptForAI(
  options: GenerateExternalPlanPromptOptions = {}
): string {
  const aspectRatio: VideoFormat = options.aspectRatio ?? '16:9';
  const language: OutputLanguage = options.language ?? 'tr';
  const title = options.projectTitle?.trim() || 'Wero Studio Projesi';
  const mediaItems = options.mediaItems || [];
  const totalSecFromScenes = (options.scenes || []).reduce(
    (sum, s) => sum + (Number.isFinite(s.duration) && s.duration > 0 ? s.duration : 0),
    0
  );
  const totalDurationHint =
    totalSecFromScenes > 0 ? Number(totalSecFromScenes.toFixed(2)) : 30;

  const mediaLines =
    mediaItems.length > 0
      ? mediaItems.map((m) => {
          const metaParts: string[] = [m.kind];
          if (typeof m.duration === 'number' && Number.isFinite(m.duration)) {
            metaParts.push(`${m.duration.toFixed(1)}sn`);
          }
          if (m.width && m.height) {
            metaParts.push(`${m.width}x${m.height}`);
          }
          return `- id: "${m.id}" | name: "${m.name}" (${metaParts.join(', ')})`;
        })
      : ['- (Henüz yüklü yerel medya yok; eksik sahneler için stockQuery kullanabilirsin.)'];

  const compactTransitions = ALL_TRANSITIONS.slice(0, 18).join(', ');
  const multiFieldHints = [
    'title:21 [kicker, docDatePlace, title, subtitle, docSource]',
    'media:1..40 (16:9 içinde dikey klip için media:2, media:3, media:4, media:6 tercih et)',
    'cards:1..20 (sade) | 21..40 (çoklu alanlı)',
    'list:1..20 (sade) | 21..40 (çoklu alanlı)',
    'stat:1..20 (sade) | 21..40 (çoklu alanlı)',
    'cta:1..20 (sade) | 21..40 (çoklu alanlı)',
    'chart:line | chart:bar | chart:pie | chart:table (animasyonlu grafik/tablo, opsiyonel scene.chart nesnesi)',
  ].join('\n');

  return [
    'Sen Wero Studio için KESİN ZAMANLAMALI kurgu planı üreten bir video yönetmenisin.',
    'Aşağıdaki "Exact Plan JSON v1" şemasına %100 uyan, YALNIZCA geçerli bir JSON nesnesi döndür (açıklama veya markdown ekleme).',
    '',
    'KESİN KURALLAR:',
    '1. schemaVersion mutlaka "1.0" olmalı.',
    '2. meta.strictTiming: true olmalı. Wero Studio verdiğin start/end ve yazıları ASLA değiştirmez veya yeniden yazmaz.',
    '3. meta.audioSource yalnızca "user" veya "none" olabilir. "tts" KESİNLİKLE YASAKTIR (desteklenmiyor).',
    '4. Sahnelerde end > start olmalı ve ardışık sahneler birbiriyle ÇAKIŞMAMALIDIR.',
    '5. Görünür ekran yazılarında (title, subtitle, extraFields, text.fields, subtitles) ASLA ham dosya adı (.mp4, .jpg, alt çizgili slug vb.) yazma.',
    '6. templateId için "kategori:no" formatını kullan (title:1..40, media:1..40, cards:1..40, list:1..40, stat:1..40, cta:1..40 ve grafikler için chart:line, chart:bar, chart:pie, chart:table).',
    '7. ŞABLON YAZI ALANLARINI BOŞ BIRAKMA (ZORUNLU): Seçtiğin şablonun TÜM yazı alanlarını (_weroExportContext.templateFieldDefs içindeki key, label ve maxLength sınırlarına göre) anlamlı ve karakter sınırına uygun metinlerle eksiksiz doldur; hiçbir alanı "" bırakma!',
    '8. Tüm sahne özelliklerini eksiksiz doldur: transitionDuration, transitionDirection (yönlü geçişlerde), motionStyle (smooth|bouncy|elastic|sharp), textAnimation (normal|wordBounce|typewriter|maskSlide|expandFade).',
    '9. Medya sahnelerinde layout (framed|fullscreen), fit (cover|contain|template), showCaption, muteVideo, mediaStartOffset, focusX, focusY, kenBurns ve mediaSlots[] alanlarını koru. Yerelde yoksa stockQuery ile filigransız İngilizce stok sorgusu ver.',
    '10. Kısa video kuralı: media.shortMediaBehavior ("freeze" | "loop" | "slowMo", varsayılan "freeze").',
    '11. Filtre / renk efekti isteme — tüm kullanıcı medyaları sıfır filtre (orijinal) gösterilir.',
    '12. projectSettings (palette, showWaveform, backgroundMotion, masterAudio*, bgMusic*, sfxEnabled, sfxEvents, musicDrops, endScreenSafeZoneEnabled, customEndScreenBridgeText, exportResolution, exportFps) ve subtitleStyle (enabled, preset, textColor, activeColor, boxColor, fontSize, positionY, wordsPerLine, offsetSec) alanlarını koru.',
    `13. Geçerli transition örnekleri: ${compactTransitions}.`,
    `14. Geçerli audio.sfx değerleri: ${SFX_TYPES.join(', ')}.`,
    '',
    'PROJE BİLGİLERİ:',
    `- Başlık: "${title}"`,
    `- aspectRatio: "${aspectRatio}"`,
    `- language: "${language}"`,
    `- Tahmini toplam süre: ${totalDurationHint} sn`,
    '',
    'YÜKLÜ MEDYA LİSTESİ (refName için bunları kullan):',
    ...mediaLines,
    '',
    'ŞABLON ÖZETİ:',
    multiFieldHints,
    '',
    'JSON ŞEMASI (örnek yapı):',
    JSON.stringify(
      {
        schemaVersion: EXTERNAL_PLAN_SCHEMA_VERSION,
        meta: {
          title,
          aspectRatio,
          language,
          totalDurationSec: totalDurationHint,
          bgMusicDb: -22,
          strictTiming: true,
          audioSource: 'user',
        },
        projectSettings: {
          format: aspectRatio,
          outputLanguage: language,
          showWaveform: false,
          backgroundMotion: 'floatingShapes',
          bgMusicVolume: 0.08,
          bgMusicAutoDuck: true,
          bgMusicLoop: true,
          bgMusicFadeInOut: true,
          sfxEnabled: true,
          exportResolution: '1080p',
          exportFps: 30,
        },
        subtitleStyle: {
          enabled: true,
          preset: 'shorts_bold',
          textColor: '#FFFFFF',
          activeColor: '#FACC15',
          boxColor: '#0F172A',
          fontSize: 48,
          positionY: 'bottom',
          wordsPerLine: 4,
          offsetSec: 0,
          color: '#FFFFFF',
          backgroundColor: '#0F172A',
          position: 'bottom',
          hideInEndScreen: true,
        },
        scenes: [
          {
            id: 'scene-1',
            start: 0,
            end: 5,
            templateId: 'title:1',
            transition: 'fade',
            transitionDuration: 0.4,
            motionStyle: 'smooth',
            textAnimation: 'normal',
            kicker: 'ÖNE ÇIKAN',
            text: {
              title: 'Çarpıcı Açılış Başlığı',
              subtitle: 'Kısa ve net alt başlık',
              fields: [
                { key: 'title', label: 'Ana Başlık', maxLength: 64, value: 'Çarpıcı Açılış Başlığı' },
                { key: 'subtitle', label: 'Alt Başlık', maxLength: 140, value: 'Kısa ve net alt başlık' },
                { key: 'kicker', label: 'Üst Etiket', maxLength: 32, value: 'ÖNE ÇIKAN' },
              ],
            },
            audio: {
              sfx: 'whoosh',
              musicDrop: false,
            },
          },
          {
            id: 'scene-2',
            start: 5,
            end: 12,
            templateId: 'media:1',
            transition: 'slideLeft',
            transitionDuration: 0.45,
            transitionDirection: 'left',
            motionStyle: 'smooth',
            textAnimation: 'normal',
            text: {
              title: 'Ana Sahne',
              subtitle: 'Doğrudan ekranda görünecek metin',
            },
            media: {
              refName: mediaItems[0]?.name ?? undefined,
              stockQuery: mediaItems[0] ? undefined : 'modern studio workspace cinematic',
              mediaType: 'video',
              layout: 'fullscreen',
              showCaption: true,
              muteVideo: true,
              mediaStartOffset: 0,
              trimStart: 0,
              trimEnd: 7,
              shortMediaBehavior: 'freeze',
              fit: 'cover',
              kenBurns: true,
            },
            audio: {
              sfx: 'impact',
              musicDrop: true,
            },
          },
        ],
        subtitles: [
          { id: 'sub-1', start: 0, end: 2.5, text: 'İlk altyazı satırı' },
          { id: 'sub-2', start: 2.5, end: 5, text: 'İkinci altyazı satırı' },
        ],
        youtube: {
          title: 'Video Başlığı',
          thumbnailText: '2-3 KELİME',
          description: 'Kısa video açıklaması',
          tags: ['etiket1', 'etiket2'],
        },
      },
      null,
      2
    ),
  ].join('\n');
}

function readSceneTemplateFieldValue(scene: Scene, key: string): string {
  const extra = (scene as { extraFields?: Record<string, string> }).extraFields;
  if (key === 'title') return scene.title ?? extra?.title ?? '';
  if (key === 'subtitle') return scene.subtitle ?? extra?.subtitle ?? '';
  if (scene.type === 'title' && key === 'kicker') return scene.kicker ?? extra?.kicker ?? '';
  if (scene.type === 'cta') {
    if (key === 'channelName') return scene.channelName ?? extra?.channelName ?? '';
    if (key === 'handle') return scene.handle ?? extra?.handle ?? '';
    if (key === 'buttonText') return scene.buttonText ?? extra?.buttonText ?? '';
  }
  if (scene.type === 'stat') {
    if (key === 'value') return String(scene.value ?? '');
    if (key === 'prefix') return scene.prefix ?? '';
    if (key === 'suffix') return scene.suffix ?? '';
    if (key === 'decimals') return String(scene.decimals ?? 0);
    if (key === 'barProgress') return String(scene.barProgress ?? 0);
    if (key === 'showBar') return String(Boolean(scene.showBar));
    if (key === 'unitLabel') return scene.unitLabel ?? '';
  }
  if (scene.type === 'cards' && key === 'cards') {
    return JSON.stringify(scene.cards || []);
  }
  if (scene.type === 'list' && key === 'items') {
    return JSON.stringify(scene.items || []);
  }
  if (scene.type === 'list' && key === 'style') {
    return scene.style ?? 'numbered';
  }
  if (scene.type === 'chart' && key === 'chart') {
    return JSON.stringify(scene.chart || {});
  }
  return typeof extra?.[key] === 'string' ? extra[key] : '';
}

/**
 * Exports the current project state (EVERY field from src/types.ts, src/subtitles/types.ts,
 * and ALL template text fields from *TemplateFields files with empty "" values, label, and maxLength)
 * as a valid `Exact Plan JSON v1` bundle.
 */
export function exportCurrentProjectPlanJson(
  options: ExportCurrentProjectPlanOptions
): ExportCurrentProjectPlanResult {
  const mediaItems = options.mediaItems || [];
  const mediaById = new Map<string, MediaItem>(mediaItems.map((m) => [m.id, m]));
  const mediaInventory: ExternalPlanMediaInventoryEntry[] = mediaItems.map((m) => ({
    id: m.id,
    name: m.name,
    kind: m.kind,
    ...(typeof m.duration === 'number' && Number.isFinite(m.duration)
      ? { duration: Number(m.duration.toFixed(3)) }
      : {}),
    ...(m.width ? { width: m.width } : {}),
    ...(m.height ? { height: m.height } : {}),
  }));

  let cursor = 0;
  const sfxByStart = options.settings.sfxEvents || [];
  const drops = options.settings.musicDrops || [];

  const scenes: ExternalPlanScene[] = (options.scenes || []).map((scene, idx) => {
    const start = Number(cursor.toFixed(4));
    const safeDur = Number.isFinite(scene.duration) && scene.duration > 0 ? scene.duration : 1;
    const end = Number((start + safeDur).toFixed(4));
    cursor = end;

    const matchedSfx = sfxByStart.find(
      (ev) => Math.abs(ev.startSec - start) <= 0.15
    );
    const hasDrop = drops.some(
      (d) => d.startSec < end && d.endSec > start
    );

    const mediaObj = scene.mediaId ? mediaById.get(scene.mediaId) : undefined;
    const fieldDefs = getTemplateFieldDefs(scene.type, scene.templateId);
    const multiSchema = getTemplateMultiFieldSchema(scene.type, scene.templateId);
    const rawExtra = (scene as { extraFields?: Record<string, string> }).extraFields;

    // Every template field listed with label, maxLength, and value ("" when empty)
    const fields: ExternalPlanTemplateFieldEntry[] = fieldDefs.map((def) => ({
      key: def.key,
      label: def.label,
      maxLength: def.maxLength,
      value: readSceneTemplateFieldValue(scene, def.key),
      ...(def.multiline ? { multiline: true } : {}),
      ...(def.mono ? { mono: true } : {}),
    }));

    // Build extraFields: for multi-field templates (21..40), include ALL schema keys (empty as "")
    // plus any existing keys; for classic templates (1..20), only include extraFields if already defined on scene.
    let exportedExtraFields: Record<string, ExternalPlanExtraFieldValue> | undefined;
    if (multiSchema && multiSchema.length > 0) {
      exportedExtraFields = {};
      for (const entry of multiSchema) {
        exportedExtraFields[entry.key] = rawExtra?.[entry.key] ?? readSceneTemplateFieldValue(scene, entry.key);
      }
      if (rawExtra) {
        for (const [k, v] of Object.entries(rawExtra)) {
          if (!(k in exportedExtraFields)) {
            exportedExtraFields[k] = v;
          }
        }
      }
    } else if (rawExtra && Object.keys(rawExtra).length > 0) {
      exportedExtraFields = { ...rawExtra };
    }

    const trimStart =
      scene.type === 'media' && typeof scene.mediaStartOffset === 'number' && scene.mediaStartOffset > 0
        ? scene.mediaStartOffset
        : undefined;

    const exportedMedia: ExternalPlanSceneMedia | undefined =
      scene.type === 'media' || mediaObj || scene.mediaId
        ? {
            ...(scene.mediaId ? { mediaId: scene.mediaId } : {}),
            ...(mediaObj ? { refName: mediaObj.name } : {}),
            ...(mediaObj && (mediaObj.kind === 'video' || mediaObj.kind === 'image')
              ? { mediaType: mediaObj.kind }
              : {}),
            ...(trimStart !== undefined ? { trimStart } : {}),
            shortMediaBehavior: 'freeze' as const,
            fit: scene.type === 'media' ? scene.fit : ('template' as const),
            ...(scene.type === 'media'
              ? {
                  layout: scene.layout,
                  showCaption: scene.showCaption,
                  muteVideo: scene.muteVideo,
                  mediaStartOffset: scene.mediaStartOffset,
                  ...(scene.focusX !== undefined ? { focusX: scene.focusX } : {}),
                  ...(scene.focusY !== undefined ? { focusY: scene.focusY } : {}),
                  ...(scene.kenBurns !== undefined ? { kenBurns: scene.kenBurns } : {}),
                  ...(scene.mediaSlots && scene.mediaSlots.length > 0
                    ? {
                        mediaSlots: scene.mediaSlots.map((slot) => {
                          const slotMedia = slot.mediaId ? mediaById.get(slot.mediaId) : undefined;
                          return {
                            ...(slot.mediaId ? { mediaId: slot.mediaId } : {}),
                            ...(slotMedia ? { refName: slotMedia.name } : {}),
                            muteVideo: slot.muteVideo,
                            startOffset: slot.startOffset,
                            ...(slot.focusX !== undefined ? { focusX: slot.focusX } : {}),
                            ...(slot.focusY !== undefined ? { focusY: slot.focusY } : {}),
                            ...(slot.kenBurns !== undefined ? { kenBurns: slot.kenBurns } : {}),
                          };
                        }),
                      }
                    : {}),
                }
              : {}),
          }
        : undefined;

    const typedProps: Partial<ExternalPlanScene> = {};
    if (scene.type === 'title') {
      typedProps.kicker = scene.kicker;
    } else if (scene.type === 'cards') {
      typedProps.cards = safeCloneJson(scene.cards || []);
    } else if (scene.type === 'list') {
      typedProps.style = scene.style;
      typedProps.items = safeCloneJson(scene.items || []);
    } else if (scene.type === 'stat') {
      typedProps.value = scene.value;
      typedProps.prefix = scene.prefix;
      typedProps.suffix = scene.suffix;
      typedProps.decimals = scene.decimals;
      typedProps.barProgress = scene.barProgress;
      typedProps.showBar = scene.showBar;
      typedProps.unitLabel = scene.unitLabel;
    } else if (scene.type === 'cta') {
      typedProps.channelName = scene.channelName;
      typedProps.handle = scene.handle;
      typedProps.buttonText = scene.buttonText;
      if (scene.endScreenSafeZone !== undefined) typedProps.endScreenSafeZone = scene.endScreenSafeZone;
      if (scene.endScreenBridgeText !== undefined) typedProps.endScreenBridgeText = scene.endScreenBridgeText;
    } else if (scene.type === 'chart') {
      typedProps.chart = safeCloneJson(scene.chart);
    }

    return {
      id: scene.id || `scene-${idx + 1}`,
      start,
      end,
      templateId:
        scene.type === 'chart'
          ? `chart:${scene.chart?.type || chartTypeFromTemplateId(scene.templateId)}`
          : `${scene.type}:${scene.templateId}`,
      transition: scene.transition || 'fade',
      transitionDuration: scene.transitionDuration,
      ...(scene.transitionDirection !== undefined
        ? { transitionDirection: scene.transitionDirection }
        : {}),
      motionStyle: scene.motionStyle,
      textAnimation: scene.textAnimation,
      ...(scene.speechClipId !== undefined ? { speechClipId: scene.speechClipId } : {}),
      ...(scene.source !== undefined ? { source: scene.source } : {}),
      ...(scene.warnings !== undefined ? { warnings: [...scene.warnings] } : {}),
      ...typedProps,
      text: {
        title: scene.title || '',
        subtitle: scene.subtitle || '',
        ...(exportedExtraFields !== undefined ? { extraFields: exportedExtraFields } : {}),
        fields,
      },
      ...(exportedMedia ? { media: exportedMedia } : {}),
      ...(matchedSfx || hasDrop
        ? {
            audio: {
              ...(matchedSfx ? { sfx: matchedSfx.type } : {}),
              ...(hasDrop ? { musicDrop: true } : {}),
            },
          }
        : {}),
    };
  });

  const subtitles: ExternalPlanSubtitle[] = (options.subtitles || [])
    .map((seg) => ({
      id: seg.id,
      start: Number(seg.startSec.toFixed(4)),
      end: Number(seg.endSec.toFixed(4)),
      text: (seg.words || []).map((w) => w.text).join(' ').trim(),
      words: (seg.words || []).map((w) => ({
        text: w.text,
        startSec: w.startSec,
        endSec: w.endSec,
        ...(w.relStartSec !== undefined ? { relStartSec: w.relStartSec } : {}),
        ...(w.relEndSec !== undefined ? { relEndSec: w.relEndSec } : {}),
      })),
      ...(seg.clipId !== undefined ? { clipId: seg.clipId } : {}),
      ...(seg.relStartSec !== undefined ? { relStartSec: seg.relStartSec } : {}),
      ...(seg.relEndSec !== undefined ? { relEndSec: seg.relEndSec } : {}),
    }))
    .filter((s) => s.end > s.start && s.text.length > 0);

  const s = options.settings;
  const bgVol = s.bgMusicVolume ?? 0.08;
  const bgMusicDb =
    Number.isFinite(bgVol) && bgVol > 0.0001
      ? Math.max(-60, Math.min(6, Math.round(20 * Math.log10(bgVol))))
      : -22;

  const masterAudioObj = s.masterAudioId ? mediaById.get(s.masterAudioId) : undefined;
  const bgMusicObj = s.bgMusicMediaId ? mediaById.get(s.bgMusicMediaId) : undefined;

  const projectSettings: ExternalPlanProjectSettings = {
    format: s.format,
    ...(s.outputLanguage !== undefined ? { outputLanguage: s.outputLanguage } : {}),
    palette: safeCloneJson(s.palette),
    showWaveform: s.showWaveform,
    backgroundMotion: s.backgroundMotion,
    ...(s.masterAudioId !== undefined ? { masterAudioId: s.masterAudioId } : {}),
    ...(masterAudioObj ? { masterAudioRefName: masterAudioObj.name } : {}),
    masterAudioVolume: s.masterAudioVolume,
    masterAudioMuted: s.masterAudioMuted,
    ...(s.bgMusicMediaId !== undefined ? { bgMusicMediaId: s.bgMusicMediaId } : {}),
    ...(bgMusicObj ? { bgMusicRefName: bgMusicObj.name } : {}),
    ...(s.bgMusicVolume !== undefined ? { bgMusicVolume: s.bgMusicVolume } : {}),
    ...(s.bgMusicManualVolume !== undefined ? { bgMusicManualVolume: s.bgMusicManualVolume } : {}),
    ...(s.bgMusicMuted !== undefined ? { bgMusicMuted: s.bgMusicMuted } : {}),
    ...(s.bgMusicLoop !== undefined ? { bgMusicLoop: s.bgMusicLoop } : {}),
    ...(s.bgMusicAutoDuck !== undefined ? { bgMusicAutoDuck: s.bgMusicAutoDuck } : {}),
    ...(s.bgMusicFadeInOut !== undefined ? { bgMusicFadeInOut: s.bgMusicFadeInOut } : {}),
    ...(s.bgMusicBeatSnap !== undefined ? { bgMusicBeatSnap: s.bgMusicBeatSnap } : {}),
    ...(s.bgMusicBpm !== undefined ? { bgMusicBpm: s.bgMusicBpm } : {}),
    ...(s.sfxEnabled !== undefined ? { sfxEnabled: s.sfxEnabled } : {}),
    ...(s.sfxEvents !== undefined ? { sfxEvents: safeCloneJson(s.sfxEvents) } : {}),
    ...(s.musicDrops !== undefined ? { musicDrops: safeCloneJson(s.musicDrops) } : {}),
    ...(s.midRollMarkers !== undefined ? { midRollMarkers: safeCloneJson(s.midRollMarkers) } : {}),
    ...(s.endScreenSafeZoneEnabled !== undefined
      ? { endScreenSafeZoneEnabled: s.endScreenSafeZoneEnabled }
      : {}),
    ...(s.customEndScreenBridgeText !== undefined
      ? { customEndScreenBridgeText: s.customEndScreenBridgeText }
      : {}),
    ...(s.voiceoverSource !== undefined ? { voiceoverSource: s.voiceoverSource } : {}),
    ...(s.exportResolution !== undefined ? { exportResolution: s.exportResolution } : {}),
    ...(s.exportFps !== undefined ? { exportFps: s.exportFps } : {}),
  };

  const plan: ExternalPlanSchemaV1 = {
    schemaVersion: EXTERNAL_PLAN_SCHEMA_VERSION,
    meta: {
      title: options.projectTitle?.trim() || 'Wero Studio Projesi',
      aspectRatio: s.format,
      language: s.outputLanguage ?? 'tr',
      totalDurationSec: Number(Math.max(cursor, 0.1).toFixed(4)),
      bgMusicDb,
      strictTiming: true,
      audioSource: s.voiceoverSource === 'user' ? 'user' : 'none',
    },
    projectSettings,
    ...(options.subtitleStyle
      ? {
          subtitleStyle: {
            enabled: options.subtitleStyle.enabled,
            preset: options.subtitleStyle.preset,
            textColor: options.subtitleStyle.textColor,
            activeColor: options.subtitleStyle.activeColor,
            boxColor: options.subtitleStyle.boxColor,
            fontSize: options.subtitleStyle.fontSize,
            positionY: options.subtitleStyle.positionY,
            wordsPerLine: options.subtitleStyle.wordsPerLine,
            offsetSec: options.subtitleStyle.offsetSec,
            // Legacy v1 aliases
            color: options.subtitleStyle.textColor,
            backgroundColor: options.subtitleStyle.boxColor,
            position: options.subtitleStyle.positionY,
            hideInEndScreen: true,
          },
        }
      : {}),
    scenes,
    ...(subtitles.length > 0 ? { subtitles } : {}),
  };

  const { availableTemplates, availableTemplateCount, templateSchemas, templateFieldDefs } =
    buildAvailableTemplatesSummary();
  const payload = {
    ...plan,
    _weroExportContext: {
      mediaInventory,
      availableTemplateCount,
      availableTemplates,
      templateSchemas,
      templateFieldDefs,
    },
  };

  return {
    plan,
    mediaInventory,
    availableTemplates,
    availableTemplateCount,
    templateSchemas,
    templateFieldDefs,
    formattedJson: JSON.stringify(payload, null, 2),
  };
}
