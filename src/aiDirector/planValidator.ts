import {
  ALL_TRANSITIONS,
  DIRECTIONAL_TRANSITIONS,
  TRANSITION_CATEGORY_MAP,
} from '../engine/animations';
import { createId, createSceneByType, THEME_PALETTES } from '../presets';
import { getMediaSlotCount } from '../scenes/mediaSlots';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import { sanitizeSubtitleSegments } from '../subtitles/groqTranscriber';
import {
  SpeechClip,
  SubtitlePositionY,
  SubtitlePreset,
  SubtitleSegment,
  SubtitleStyle,
} from '../subtitles/types';
import {
  BackgroundMotion,
  CardItem,
  ListItem,
  ListStyle,
  MediaFit,
  MediaItem,
  MediaLayout,
  MediaScene,
  MediaSlot,
  MotionStyle,
  Scene,
  SceneType,
  TransitionDirection,
  TransitionType,
  VideoFormat,
} from '../types';
import { getTemplateMultiFieldSchema } from './catalogSummary';
import {
  AudioTranscriptEntry,
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanResult,
  DirectorPlanSceneRaw,
  DirectorProvider,
  QAAuditIssue,
  VirtualVideoClip,
} from './types';

const VALID_SCENE_TYPES: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta'];
const VALID_TRANSITIONS = new Set<string>(ALL_TRANSITIONS);
const VALID_DIRECTIONS: TransitionDirection[] = ['left', 'right', 'up', 'down'];
const VALID_MOTION_STYLES: MotionStyle[] = ['smooth', 'bouncy', 'elastic', 'sharp'];
const VALID_TEXT_ANIMS: Scene['textAnimation'][] = [
  'normal',
  'wordBounce',
  'typewriter',
  'maskSlide',
  'expandFade',
];
const VALID_BG_MOTIONS: BackgroundMotion[] = [
  'none',
  'floatingShapes',
  'movingDotGrid',
  'lightRings',
  'risingParticles',
  'diagonalLines',
];
const VALID_LIST_STYLES: ListStyle[] = ['numbered', 'check', 'comparison'];
const VALID_SUBTITLE_PRESETS: SubtitlePreset[] = [
  'shorts_bold',
  'clean_bar',
  'box_highlight',
  'neon_pop',
];

function resolveSmartTransitionDuration(
  rawDuration: unknown,
  transition: TransitionType,
  sceneDuration: number
): number {
  const maxAllowed = Math.max(0.25, Math.min(1.4, sceneDuration * 0.35));
  if (transition === 'none') return 0.25;
  const parsed =
    typeof rawDuration === 'number' ? rawDuration : Number.parseFloat(String(rawDuration ?? ''));
  if (Number.isFinite(parsed) && parsed >= 0.2 && parsed <= 1.5) {
    return Math.round(Math.min(maxAllowed, parsed) * 100) / 100;
  }
  const cat = TRANSITION_CATEGORY_MAP[transition] || 'classic';
  const base =
    cat === 'accent' || cat === 'dynamic'
      ? 0.38
      : cat === 'cinematic'
        ? 0.85
        : 0.55;
  return Math.round(Math.min(maxAllowed, base) * 100) / 100;
}

function isLikelyUiOrDocumentImage(item?: MediaItem, note?: string): boolean {
  const hay = `${item?.name || ''} ${note || ''}`.toLocaleLowerCase('tr-TR');
  return /(ekran|screenshot|arayüz|arayuz|menü|menu|kod|tablo|belge|chart|grafik|ui|hud)/.test(
    hay
  );
}

function resolveSmartMediaPresentation(params: {
  rawLayout: unknown;
  rawFit: unknown;
  rawShowCaption: unknown;
  templateId: number;
  visual?: MediaItem;
  note?: string;
  format: VideoFormat;
  hasSubtitles: boolean;
}): { layout: MediaLayout; fit: MediaFit; showCaption: boolean } {
  const hasKnownDims = Boolean(params.visual?.width && params.visual?.height);
  const imgRatio = hasKnownDims
    ? (params.visual!.width as number) / Math.max(1, params.visual!.height as number)
    : 1;
  const targetPortrait = params.format === '9:16';
  const mediaPortrait = hasKnownDims ? imgRatio < 0.9 : targetPortrait;
  const sameOrientation = !hasKnownDims || targetPortrait === mediaPortrait;
  const isUiDoc = isLikelyUiOrDocumentImage(params.visual, params.note);

  let layout: MediaLayout;
  if (params.rawLayout === 'fullscreen' || params.rawLayout === 'framed') {
    layout = params.rawLayout;
  } else {
    layout = params.templateId === 1 && sameOrientation && !isUiDoc ? 'fullscreen' : 'framed';
  }

  let fit: MediaFit;
  if (params.rawFit === 'cover' || params.rawFit === 'contain') {
    fit = params.rawFit;
  } else {
    fit = sameOrientation && !isUiDoc && layout === 'fullscreen' ? 'cover' : 'contain';
  }

  let showCaption: boolean;
  if (params.rawShowCaption !== undefined) {
    showCaption = Boolean(params.rawShowCaption);
  } else {
    showCaption = !(layout === 'fullscreen' && params.templateId === 1 && params.hasSubtitles);
  }

  return { layout, fit, showCaption };
}

function extractPromptHandle(userPrompt?: string): string | undefined {
  if (!userPrompt) return undefined;
  const m = /(@[a-zA-Z0-9._-]{2,30})/.exec(userPrompt);
  return m ? m[1] : undefined;
}

const GENERIC_CHANNEL_VALUES = new Set([
  'kanal adı',
  'kanal adınız',
  'kanalım',
  '@kanal',
  '@kanaladiniz',
  '@kanaladı',
]);

function safeStr(val: unknown, maxLen = 220): string | undefined {
  if (val === null || val === undefined) return undefined;
  const s = String(val).replace(/\s+/g, ' ').trim();
  if (!s) return undefined;
  return s.length > maxLen ? s.slice(0, maxLen).trim() : s;
}

function clampDuration(val: unknown, fallback = 4): number {
  const n = typeof val === 'number' ? val : Number.parseFloat(String(val ?? ''));
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(2, Math.min(30, n)) * 10) / 10;
}

const GENERIC_PLACEHOLDER_TITLES = new Set([
  'yeni bölüm',
  'kendi medyanız',
  'başlık',
  'sahne başlığı',
  'anlatım devam ediyor',
  'her fikir bir hikâyedir',
  'öne çıkan üç adım',
  'temel özellikler',
  'tamamen yerel i̇şleme',
  'tamamen yerel işleme',
  'izlediğiniz i̇çin teşekkürler',
  'izlediğiniz için teşekkürler',
  'cyber horizon',
  'cyber frontier',
  'wero cup',
  'valkyrie rifle',
  'atlas drift',
]);

const LEAKED_SAMPLE_SUBSTRINGS = [
  'cyber horizon',
  'cyber frontier',
  'nova games',
  'wero cup',
  'valkyrie rifle',
  'atlas drift',
  '@kanaladiniz',
  'kanal adınız',
  'sahneyi seçin',
  'medyanızı ekleyin',
  'videoyu indirin',
  'tarayıcıda çalışır',
  'cihaz i̇çi üretim',
  'cihaz içi üretim',
  'her fikir bir hikâyedir',
  '14 kasım 2024',
  'kayıp kayıtların sırrı',
  '₺1.199',
];

const CLASSIC_FALLBACK_TEMPLATE: Record<SceneType, number> = {
  title: 6,
  media: 2,
  cards: 4,
  list: 1,
  stat: 2,
  cta: 1,
};

function getClassicMediaTemplateForSlots(slotCount: number): number {
  if (slotCount >= 4) return 20;
  if (slotCount === 3) return 14;
  if (slotCount === 2) return 9;
  return 2;
}

export function isRawCameraFileName(rawName: string): boolean {
  const trimmed = rawName.trim();
  if (!trimmed) return false;
  const base = trimmed.replace(/\.(?:jpe?g|png|webp|gif|bmp|heic|mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|aac|ogg)$/i, '').trim();
  if (!base) return true;
  if (/^(img|vid|pxl|dsc|dji|mov|mp4|dcim|wa|whatsapp|screenshot|screen[_ -]?recording|ekran[_ -]?görüntüsü|ekran[_ -]?kaydı|photo|video|clip|image)[_-]?\d+/i.test(base)) {
    return true;
  }
  if (/^(whatsapp\s+(image|video|audio)|screen\s+recording|ekran\s+(görüntüsü|kaydı))/i.test(base)) {
    return true;
  }
  if (/^\d{5,}([_-]\d+)*$/.test(base)) return true;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(base)) return true;
  return false;
}

function isSuspiciousBoilerplateText(text?: string): boolean {
  if (!text) return false;
  const lower = text.trim().toLocaleLowerCase('tr-TR');
  if (!lower) return false;
  if (GENERIC_PLACEHOLDER_TITLES.has(lower)) return true;
  return LEAKED_SAMPLE_SUBSTRINGS.some((s) => lower.includes(s));
}

function resolveCleanVisualCaption(
  item?: MediaItem,
  noteEntry?: DirectorMediaNote,
  fallbackIndex = 1
): { title: string; subtitle: string } {
  const note = safeStr(noteEntry?.note, 160);
  const displayName = safeStr(noteEntry?.displayName, 90);
  const rawBase = item ? safeStr(stripExt(item.name), 90) : undefined;

  let cleanName: string | undefined;
  if (displayName && !isRawCameraFileName(displayName)) {
    cleanName = displayName;
  } else if (rawBase && !isRawCameraFileName(rawBase)) {
    cleanName = rawBase.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  if (note && cleanName) {
    return { title: cleanName, subtitle: note };
  }
  if (note) {
    return {
      title: note.length <= 44 ? note : `${note.slice(0, 40).trim()}...`,
      subtitle: note.length > 44 ? note : '',
    };
  }
  if (cleanName) {
    return { title: cleanName, subtitle: '' };
  }
  return {
    title:
      item?.kind === 'video'
        ? `Videodan Öne Çıkan An ${fallbackIndex}`
        : `Görsel Detay ${fallbackIndex}`,
    subtitle: '',
  };
}

function deriveCardsFromRawScene(
  rawScene: DirectorPlanSceneRaw,
  fallbackTitle: string,
  fallbackSubtitle: string
): CardItem[] {
  if (Array.isArray(rawScene.items) && rawScene.items.length > 0) {
    const fromItems = rawScene.items
      .slice(0, 4)
      .map((it, i) => {
        const t = safeStr(it?.title, 60);
        if (!t || isSuspiciousBoilerplateText(t)) return null;
        return {
          id: createId('card'),
          label: String(i + 1).padStart(2, '0'),
          title: t,
          description: safeStr(it?.value, 120) ?? '',
        };
      })
      .filter((x): x is CardItem => Boolean(x));
    if (fromItems.length > 0) return fromItems;
  }

  if (rawScene.extraFields && typeof rawScene.extraFields === 'object') {
    const extraStrings = Object.entries(rawScene.extraFields)
      .filter(([k]) => !['title', 'subtitle', 'kicker', 'vsBadge', 'midBadge'].includes(k))
      .map(([, v]) => sanitizeExtraValue(v, 72))
      .filter((s): s is string => Boolean(s && s.length >= 2));
    if (extraStrings.length >= 2) {
      return extraStrings.slice(0, 4).map((s, i) => ({
        id: createId('card'),
        label: String(i + 1).padStart(2, '0'),
        title: s,
        description: '',
      }));
    }
  }

  const clauses = fallbackSubtitle
    .split(/[•;|,]|\s+-\s+/)
    .map((s) => safeStr(s, 72))
    .filter((s): s is string => Boolean(s && s.length >= 3 && !isSuspiciousBoilerplateText(s)));
  if (clauses.length >= 2) {
    return clauses.slice(0, 4).map((c, i) => ({
      id: createId('card'),
      label: String(i + 1).padStart(2, '0'),
      title: c,
      description: '',
    }));
  }

  return [
    { id: createId('card'), label: '01', title: fallbackTitle || 'Ana Nokta', description: fallbackSubtitle },
    { id: createId('card'), label: '02', title: 'Kısa Değerlendirme', description: 'Akıştaki önemli vurgu' },
  ];
}

function deriveListItemsFromRawScene(
  rawScene: DirectorPlanSceneRaw,
  fallbackTitle: string,
  fallbackSubtitle: string
): ListItem[] {
  if (Array.isArray(rawScene.cards) && rawScene.cards.length > 0) {
    const fromCards = rawScene.cards
      .slice(0, 5)
      .map((c) => {
        const t = safeStr(c?.title, 90);
        if (!t || isSuspiciousBoilerplateText(t)) return null;
        return {
          id: createId('item'),
          title: t,
          value: safeStr(c?.label, 24) ?? '',
        };
      })
      .filter((x): x is ListItem => Boolean(x));
    if (fromCards.length > 0) return fromCards;
  }

  if (rawScene.extraFields && typeof rawScene.extraFields === 'object') {
    const extraStrings = Object.entries(rawScene.extraFields)
      .filter(([k]) => !['title', 'subtitle', 'kicker', 'vsBadge', 'midBadge'].includes(k))
      .map(([, v]) => sanitizeExtraValue(v, 84))
      .filter((s): s is string => Boolean(s && s.length >= 2));
    if (extraStrings.length >= 2) {
      return extraStrings.slice(0, 5).map((s, i) => ({
        id: createId('item'),
        title: s,
        value: `${i + 1}. Adım`,
      }));
    }
  }

  const clauses = fallbackSubtitle
    .split(/[•;|,]|\s+-\s+/)
    .map((s) => safeStr(s, 84))
    .filter((s): s is string => Boolean(s && s.length >= 3 && !isSuspiciousBoilerplateText(s)));
  if (clauses.length >= 2) {
    return clauses.slice(0, 5).map((c, i) => ({
      id: createId('item'),
      title: c,
      value: `${i + 1}. Adım`,
    }));
  }

  return [
    { id: createId('item'), title: fallbackTitle || 'Öne Çıkan Madde', value: '01' },
    { id: createId('item'), title: fallbackSubtitle || 'Akıştaki önemli ayrıntı', value: '02' },
  ];
}

/**
 * Extracts an explicit total target duration requested in Turkish user prompts
 * (e.g., "toplam 45 saniye", "1 dakikalık video", "60 sn olsun"), or null if unspecified.
 */
export function parsePromptTargetTotalSec(userPrompt?: string): number | null {
  if (!userPrompt) return null;
  const lower = userPrompt.toLocaleLowerCase('tr-TR');
  if (lower.includes('her sahne') || lower.includes('her biri')) {
    return null;
  }

  const minMatch =
    /(?:toplam(?:da)?\s*)?(\d+(?:[.,]\d+)?)\s*(?:dakika(?:lık)?|dk(?:'lık|'lik)?)(?:\s*(?:video|olsun|sürsün|kurgula))?/i.exec(
      lower
    );
  if (minMatch) {
    const mins = Number.parseFloat(minMatch[1].replace(',', '.'));
    if (Number.isFinite(mins) && mins > 0.15 && mins <= 5) {
      return Math.round(mins * 60);
    }
  }

  const secMatch =
    /(?:toplam(?:da)?\s*|yaklaşık\s*)(\d+(?:[.,]\d+)?)\s*(?:saniye(?:lik)?|sn(?:'lik|'lık)?)/i.exec(
      lower
    );
  if (secMatch) {
    const secs = Number.parseFloat(secMatch[1].replace(',', '.'));
    if (Number.isFinite(secs) && secs >= 8 && secs <= 300) {
      return Math.round(secs);
    }
  }

  return null;
}

function userRequestedUniformDurations(userPrompt?: string): boolean {
  if (!userPrompt) return false;
  const lower = userPrompt.toLocaleLowerCase('tr-TR');
  return (
    /her\s+sahne\s+\d+/.test(lower) ||
    /hepsi\s+\d+\s*(?:sn|saniye)/.test(lower) ||
    /eşit\s+süre/.test(lower)
  );
}

function computeSmartFallbackDuration(
  rawScene: DirectorPlanSceneRaw,
  type: SceneType,
  visualMatch?: MediaItem
): number {
  switch (type) {
    case 'title':
      return 3.2;
    case 'stat':
      return 3.6;
    case 'cta':
      return 3.5;
    case 'cards': {
      const count = Array.isArray(rawScene.cards) ? rawScene.cards.length : 3;
      return Math.round((3.0 + Math.max(2, Math.min(4, count)) * 0.9) * 10) / 10;
    }
    case 'list': {
      const count = Array.isArray(rawScene.items) ? rawScene.items.length : 4;
      return Math.round((2.8 + Math.max(2, Math.min(5, count)) * 0.8) * 10) / 10;
    }
    case 'media': {
      if (visualMatch?.kind === 'video' && visualMatch.duration && visualMatch.duration > 2) {
        return Math.round(Math.max(3.5, Math.min(18, visualMatch.duration)) * 10) / 10;
      }
      const slotCount = Array.isArray(rawScene.mediaSlots) ? rawScene.mediaSlots.length : 1;
      return Math.round((4.0 + Math.max(1, slotCount) * 0.8) * 10) / 10;
    }
  }
}

function normalizeLookupName(name: string): string {
  return name.trim().toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ');
}

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/**
 * Extracts a JSON object safely even if the LLM wraps it in markdown fences or commentary.
 */
export function extractJsonObjectFromText(rawText: string): DirectorPlanRaw {
  const cleaned = rawText
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .trim();
  if (!cleaned) {
    throw new Error('Yapay zekâ boş bir kurgu planı döndürdü.');
  }

  // Direct parse first
  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as DirectorPlanRaw;
    }
  } catch {
    // Try stripping code fences / finding outer braces
  }

  const fenceMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(cleaned);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Yapay zekâ yanıtı geçerli bir JSON kurgu planına dönüştürülemedi.');
  }

  const sliced = candidate.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(sliced) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON nesnesi bekleniyordu.');
    }
    return parsed as DirectorPlanRaw;
  } catch {
    throw new Error('Yapay zekâ JSON çıktısı okunamadı. Lütfen "Yeniden Oluştur" seçeneğini deneyin.');
  }
}

function buildVisualMediaMatcher(
  visualItems: MediaItem[],
  mediaNotes: Record<string, DirectorMediaNote>
): (rawId?: string, rawFileName?: string) => MediaItem | undefined {
  const byId = new Map<string, MediaItem>();
  const byName = new Map<string, MediaItem>();
  const byBaseName = new Map<string, MediaItem>();

  for (const item of visualItems) {
    byId.set(item.id, item);
    const origNorm = normalizeLookupName(item.name);
    byName.set(origNorm, item);
    byBaseName.set(normalizeLookupName(stripExt(item.name)), item);

    const displayName = mediaNotes[item.id]?.displayName?.trim();
    if (displayName) {
      const dispNorm = normalizeLookupName(displayName);
      byName.set(dispNorm, item);
      byBaseName.set(normalizeLookupName(stripExt(displayName)), item);
    }
  }

  return (rawId?: string, rawFileName?: string): MediaItem | undefined => {
    const candidates = [rawId, rawFileName].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
    for (const c of candidates) {
      const exact = byId.get(c.trim());
      if (exact) return exact;
      const norm = normalizeLookupName(c);
      const exactName = byName.get(norm);
      if (exactName) return exactName;
      const base = byBaseName.get(normalizeLookupName(stripExt(c)));
      if (base) return base;
    }
    // Partial contains fallback only for unique unambiguous match
    for (const c of candidates) {
      const needle = normalizeLookupName(stripExt(c));
      if (needle.length < 3) continue;
      const hits = visualItems.filter((item) => {
        const orig = normalizeLookupName(stripExt(item.name));
        const disp = normalizeLookupName(stripExt(mediaNotes[item.id]?.displayName || ''));
        return (orig && (orig.includes(needle) || needle.includes(orig))) ||
               (disp && (disp.includes(needle) || needle.includes(disp)));
      });
      if (hits.length === 1) return hits[0];
    }
    return undefined;
  };
}

function resolveValidTemplateId(type: SceneType, rawId: unknown, fixes: string[], sceneIdx: number): number {
  const validList = TEMPLATE_CATALOG[type];
  const parsed = typeof rawId === 'number' ? Math.round(rawId) : Number.parseInt(String(rawId ?? ''), 10);
  if (Number.isFinite(parsed) && validList.some((m) => m.id === parsed)) {
    return parsed;
  }
  const fallback = validList[0]?.id ?? 1;
  fixes.push(`Sahne ${sceneIdx + 1}: Geçersiz şablon kodu (${String(rawId ?? '?')}) → ${type} #${fallback} olarak düzeltildi.`);
  return fallback;
}

function resolveValidTransition(raw: unknown, fixes: string[], sceneIdx: number): TransitionType {
  const val = typeof raw === 'string' ? raw.trim() : '';
  if (val && VALID_TRANSITIONS.has(val)) {
    return val as TransitionType;
  }
  if (val) {
    fixes.push(`Sahne ${sceneIdx + 1}: Bilinmeyen geçiş "${val}" → fade olarak düzeltildi.`);
  }
  const defaults: TransitionType[] = ['fade', 'slideLeft', 'zoomIn', 'irisCircle', 'diagonalWipe', 'lightLeak'];
  return defaults[sceneIdx % defaults.length];
}

const NEUTRAL_EXTRA_KEY_VALUES: Record<string, string> = {
  vsBadge: 'VS',
  midBadge: 'YA DA',
  stepBadge: '01',
};

function sanitizeExtraValue(v: unknown, maxLen = 200): string | undefined {
  const s = safeStr(v, maxLen);
  if (!s) return undefined;
  if (isSuspiciousBoilerplateText(s) || isRawCameraFileName(s)) return undefined;
  return s;
}

/**
 * Evaluates multi-field `extraFields` (templates 21-40) with ZERO sample-default leakage.
 * If the AI provided fewer than 55% of non-base required keys, cleanly downgrades to a
 * classic 1-20 template so the renderer never shows empty placeholders or Cyber/Wero boilerplate.
 */
function resolveSceneMultiFields(params: {
  type: SceneType;
  requestedTemplateId: number;
  rawExtra: Record<string, unknown> | undefined;
  topTitle?: string;
  topSubtitle?: string;
  topKicker?: string;
  mediaCountHint?: number;
  sceneIdx: number;
  fixes: string[];
}): {
  templateId: number;
  extraFields: Record<string, string> | undefined;
  titleOverride?: string;
  subtitleOverride?: string;
  kickerOverride?: string;
} {
  const schema = getTemplateMultiFieldSchema(params.type, params.requestedTemplateId);
  if (!schema || schema.length === 0) {
    return {
      templateId: params.requestedTemplateId,
      extraFields: undefined,
    };
  }

  const rawMap =
    params.rawExtra && typeof params.rawExtra === 'object' ? params.rawExtra : {};
  const extraKeys = schema
    .map((f) => f.key)
    .filter((k) => k !== 'title' && k !== 'subtitle' && k !== 'kicker');

  const cleanedExtraValues: Record<string, string> = {};
  let providedCount = 0;
  for (const k of extraKeys) {
    const clean = sanitizeExtraValue(rawMap[k], 220);
    if (clean) {
      cleanedExtraValues[k] = clean;
      providedCount += 1;
    }
  }

  const titleOverride = sanitizeExtraValue(rawMap.title, 120) ?? params.topTitle;
  const subtitleOverride = sanitizeExtraValue(rawMap.subtitle, 220) ?? params.topSubtitle;
  const kickerOverride = sanitizeExtraValue(rawMap.kicker, 48) ?? params.topKicker;

  const coverageRatio = extraKeys.length > 0 ? providedCount / extraKeys.length : 1;
  if (extraKeys.length > 0 && coverageRatio < 0.55) {
    const fallbackTpl =
      params.type === 'media'
        ? getClassicMediaTemplateForSlots(
            Math.max(1, Math.min(getMediaSlotCount(params.requestedTemplateId), params.mediaCountHint ?? 1))
          )
        : CLASSIC_FALLBACK_TEMPLATE[params.type];
    params.fixes.push(
      `Sahne ${params.sceneIdx + 1}: Çoklu alanlı şablon (${params.type} #${params.requestedTemplateId}) eksik alan içerdiği için temiz klasik şablona (#${fallbackTpl}) geçirildi.`
    );
    return {
      templateId: fallbackTpl,
      extraFields: undefined,
      titleOverride,
      subtitleOverride,
      kickerOverride,
    };
  }

  // Keep the multi-field template, and explicitly populate EVERY schema key so
  // get*FieldValue() NEVER falls back to hardcoded Cyber/Gaming sample defaults.
  const completeExtra: Record<string, string> = {};
  for (const k of extraKeys) {
    completeExtra[k] = cleanedExtraValues[k] ?? NEUTRAL_EXTRA_KEY_VALUES[k] ?? '';
  }

  return {
    templateId: params.requestedTemplateId,
    extraFields: completeExtra,
    titleOverride: titleOverride ?? '',
    subtitleOverride: subtitleOverride ?? '',
    kickerOverride: kickerOverride ?? '',
  };
}

function reconcileScenesToAudioDuration(scenes: Scene[], targetTotalSec: number, fixes: string[]): Scene[] {
  if (scenes.length === 0 || targetTotalSec <= 0) return scenes;

  const currentTotal = scenes.reduce((sum, s) => sum + s.duration, 0);
  const diff = targetTotalSec - currentTotal;
  if (Math.abs(diff) <= 1.2) return scenes;

  // Try proportional gentle scaling within [2, 30]s per scene
  const factor = targetTotalSec / Math.max(1, currentTotal);
  const scaled = scenes.map((s) => ({
    ...s,
    duration: Math.round(Math.max(2, Math.min(30, s.duration * factor)) * 10) / 10,
  }));

  let scaledTotal = scaled.reduce((sum, s) => sum + s.duration, 0);
  let remaining = Math.round((targetTotalSec - scaledTotal) * 10) / 10;

  // Distribute tiny residual across scenes that have headroom
  if (Math.abs(remaining) > 0.2) {
    for (let i = scaled.length - 1; i >= 0 && Math.abs(remaining) > 0.2; i--) {
      const s = scaled[i];
      const next = Math.round(Math.max(2, Math.min(30, s.duration + remaining)) * 10) / 10;
      const applied = next - s.duration;
      scaled[i] = { ...s, duration: next };
      remaining = Math.round((remaining - applied) * 10) / 10;
    }
  }

  // If audio is still longer than max capacity (30s * N), append clean media/title continuation scenes
  scaledTotal = scaled.reduce((sum, s) => sum + s.duration, 0);
  let extraNeeded = Math.round((targetTotalSec - scaledTotal) * 10) / 10;
  let guard = 0;
  while (extraNeeded > 1.5 && guard < 12) {
    guard++;
    const chunkDur = Math.min(18, Math.max(3, Math.round(extraNeeded * 10) / 10));
    const filler = createSceneByType('title', 6);
    if (filler.type === 'title') {
      filler.kicker = `BÖLÜM ${scaled.length}`;
      filler.title = 'Öne Çıkan Detay';
      filler.subtitle = 'Ses akışındaki bir sonraki vurguya geçiş';
    }
    filler.duration = chunkDur;
    filler.transition = 'fade';
    scaled.splice(Math.max(0, scaled.length - 1), 0, filler);
    extraNeeded = Math.round((extraNeeded - chunkDur) * 10) / 10;
  }

  fixes.push(
    `Toplam sahne süresi ses uzunluğuna (${Math.round(targetTotalSec * 10) / 10} sn) otomatik eşitlendi.`
  );
  return scaled;
}

export interface ValidatePlanParams {
  raw: DirectorPlanRaw;
  format: VideoFormat;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  transcripts: AudioTranscriptEntry[];
  providerUsed: DirectorProvider;
  modelUsed: string;
  userPrompt?: string;
  bgMusicMediaId?: string;
  repairPassUsed?: boolean;
}

export interface AuditDraftParams {
  raw: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  totalAudioSec: number;
  userPrompt?: string;
}

/**
 * Inspects a raw AI-generated JSON draft for missing fields, invalid templates/transitions,
 * consecutive duplicate templates, unplaced visual assets, or duration mismatches.
 * Returns concrete Turkish repair instructions; empty array means draft passed clean.
 */
export function auditDirectorDraftPlan(params: AuditDraftParams): string[] {
  const issues: string[] = [];
  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];

  if (rawScenes.length === 0) {
    issues.push('Sahne dizisi boş. En az 4-8 sahneli tam bir akış üret.');
    return issues;
  }

  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  const placedVisualIds = new Set<string>();
  const plannedDurations: number[] = [];
  const transitionCounts = new Map<string, number>();
  const seenNormalizedTitles = new Map<string, number>();
  let totalPlannedDur = 0;

  rawScenes.forEach((sc, idx) => {
    if (!sc || typeof sc !== 'object') {
      issues.push(`Sahne ${idx + 1} geçerli bir nesne değil.`);
      return;
    }

    const rawType = sc.type as SceneType;
    if (!VALID_SCENE_TYPES.includes(rawType)) {
      issues.push(`Sahne ${idx + 1}: "${String(sc.type ?? '')}" geçersiz kategori; title|media|cards|list|stat|cta olmalı.`);
    } else {
      if (rawType === 'media' && params.visualItems.length === 0) {
        issues.push(
          `Sahne ${idx + 1}: Hiç görsel/video eklenmediği halde "media" sahnesi seçilmiş. Bunu title, list, cards veya stat sahnesine çevir.`
        );
      }

      const validIds = TEMPLATE_CATALOG[rawType];
      const tplId = typeof sc.templateId === 'number' ? Math.round(sc.templateId) : Number.parseInt(String(sc.templateId ?? ''), 10);
      if (!Number.isFinite(tplId) || !validIds.some((m) => m.id === tplId)) {
        issues.push(`Sahne ${idx + 1}: "${rawType}" için geçersiz templateId (${String(sc.templateId ?? '?')}). Katalogdan geçerli id seç.`);
      } else {
        const schema = getTemplateMultiFieldSchema(rawType, tplId);
        if (schema && schema.length > 0) {
          const extra = sc.extraFields && typeof sc.extraFields === 'object' ? sc.extraFields : {};
          const missingKeys = schema
            .map((f) => f.key)
            .filter((k) => {
              if (k === 'title' && safeStr(sc.title)) return false;
              if (k === 'subtitle' && safeStr(sc.subtitle)) return false;
              if (k === 'kicker' && safeStr(sc.kicker)) return false;
              return !sanitizeExtraValue((extra as Record<string, unknown>)[k]);
            });
          if (missingKeys.length > 0) {
            issues.push(
              `Sahne ${idx + 1} (${rawType} #${tplId}): Şu extraFields alanları boş veya kalıp metin içeriyor, konuya uygun kısa Türkçe değer yaz (ya da 1-20 klasik şablon kullan): ${missingKeys.join(', ')}.`
            );
          }
        } else if (rawType === 'cards' && (!Array.isArray(sc.cards) || sc.cards.length === 0)) {
          issues.push(`Sahne ${idx + 1} (cards #${tplId}): "cards" dizisi boş bırakılmış; 2-4 anlamlı kart ekle.`);
        } else if (rawType === 'list' && (!Array.isArray(sc.items) || sc.items.length === 0)) {
          issues.push(`Sahne ${idx + 1} (list #${tplId}): "items" dizisi boş bırakılmış; 2-5 anlamlı madde ekle.`);
        }

        if (rawType === 'media' && params.visualItems.length > 0) {
          const reqSlots = getMediaSlotCount(tplId);
          if (reqSlots > params.visualItems.length) {
            issues.push(
              `Sahne ${idx + 1} (media #${tplId}): ${reqSlots} medya yuvası istiyor ama sadece ${params.visualItems.length} görsel/video var. Daha az yuvalı şablon seç.`
            );
          }
          const slotsArr = Array.isArray(sc.mediaSlots) ? sc.mediaSlots : [];
          let filledInScene = 0;
          for (let si = 0; si < reqSlots; si++) {
            const sl = slotsArr[si];
            if (sl && matchVisual(sl.mediaId, sl.fileName)) filledInScene += 1;
          }
          if (filledInScene < reqSlots) {
            issues.push(
              `Sahne ${idx + 1} (media #${tplId}): ${reqSlots} yuvadan ${reqSlots - filledInScene} tanesi boş kalmış. Tüm yuvaları geçerli mediaId/fileName ile doldur.`
            );
          }
        }
      }

      if (idx > 0) {
        const prev = rawScenes[idx - 1];
        if (prev?.type === rawType && prev?.templateId === sc.templateId) {
          issues.push(
            `Sahne ${idx} ve ${idx + 1} aynı şablonu (${rawType} #${String(sc.templateId)}) art arda tekrarlıyor; farklı şablon seç.`
          );
        }
      }
    }

    const tr = typeof sc.transition === 'string' ? sc.transition.trim() : '';
    if (!tr || !VALID_TRANSITIONS.has(tr)) {
      issues.push(`Sahne ${idx + 1}: Geçersiz veya eksik geçiş ("${tr}"). Geçerli bir transition kodu kullan.`);
    } else {
      transitionCounts.set(tr, (transitionCounts.get(tr) ?? 0) + 1);
    }

    if (rawType === 'media' && Array.isArray(sc.mediaSlots)) {
      sc.mediaSlots.forEach((slot) => {
        const found = slot ? matchVisual(slot.mediaId, slot.fileName) : undefined;
        if (found) placedVisualIds.add(found.id);
      });
    }

    const cleanTitle = safeStr(sc.title, 120);
    if (cleanTitle) {
      const normTitle = cleanTitle.toLocaleLowerCase('tr-TR');
      if (isSuspiciousBoilerplateText(cleanTitle)) {
        issues.push(`Sahne ${idx + 1}: "${cleanTitle}" kalıp/örnek başlık; konuya özel doğal bir Türkçe başlık yaz.`);
      } else if (isRawCameraFileName(cleanTitle)) {
        issues.push(`Sahne ${idx + 1}: "${cleanTitle}" ham dosya/kamera adı; başlık olarak anlamlı bir Türkçe cümle yaz.`);
      } else {
        const prevIdx = seenNormalizedTitles.get(normTitle);
        if (prevIdx !== undefined) {
          issues.push(`Sahne ${prevIdx + 1} ve Sahne ${idx + 1} aynı başlığı ("${cleanTitle}") tekrarlıyor; her sahneye özgün ve akıcı yazı yaz.`);
        } else {
          seenNormalizedTitles.set(normTitle, idx);
        }
      }
    }

    const dur = clampDuration(sc.duration, computeSmartFallbackDuration(sc, rawType));
    plannedDurations.push(dur);
    totalPlannedDur += dur;
  });

  // Catch lazy uniform durations (e.g., all scenes hardcoded to 4s or 5s)
  if (plannedDurations.length >= 4 && !userRequestedUniformDurations(params.userPrompt)) {
    const minDur = Math.min(...plannedDurations);
    const maxDur = Math.max(...plannedDurations);
    if (maxDur - minDur <= 0.6) {
      issues.push(
        `Tüm sahnelere neredeyse aynı süre (~${round1(minDur)} sn) verilmiş. Kanca/istatistik sahnelerini kısa (2.4-3.5 sn), liste/kart/medya sahnelerini ise içeriğin gerektirdiği uzunlukta (5-14 sn) çeşitlendir.`
      );
    }
  }

  // Catch monotonous transition choice
  if (rawScenes.length >= 4) {
    for (const [tr, cnt] of transitionCounts.entries()) {
      if (cnt / rawScenes.length > 0.7) {
        issues.push(
          `Sahnelerin çoğunda aynı geçiş ("${tr}") kullanılmış. Sahnelerin ruhuna göre farklı profesyonel geçişler çeşitlendir.`
        );
        break;
      }
    }
  }

  if (params.visualItems.length > 0) {
    const promptLower = (params.userPrompt || '').toLocaleLowerCase('tr-TR');
    const explicitSkipAll = promptLower.includes('görsel kullanma') || promptLower.includes('medyasız');
    if (!explicitSkipAll) {
      const missingVisuals = params.visualItems
        .filter((v) => !placedVisualIds.has(v.id))
        .slice(0, 8);
      if (missingVisuals.length > 0) {
        const listStr = missingVisuals
          .map((v) => `${params.mediaNotes[v.id]?.displayName || v.name} (mediaId="${v.id}")`)
          .join(', ');
        issues.push(
          `Yüklenen şu görsel/videolar medya sahnelerine yerleştirilmemiş: ${listStr}. Uygun medya sahnelerindeki mediaSlots içine ekle.`
        );
      }
    }
  }

  if (params.totalAudioSec > 2) {
    const diff = Math.abs(totalPlannedDur - params.totalAudioSec);
    if (diff > Math.max(4, params.totalAudioSec * 0.2)) {
      issues.push(
        `Toplam sahne süresi (${round1(totalPlannedDur)} sn) konuşma seslerinin süresinden (${round1(params.totalAudioSec)} sn) uzak. Sahne sürelerini içeriğe göre orantılı biçimde toplam ${round1(params.totalAudioSec)} sn olacak şekilde dengele.`
      );
    }
  } else {
    const promptTargetSec = parsePromptTargetTotalSec(params.userPrompt);
    if (promptTargetSec !== null) {
      const diff = Math.abs(totalPlannedDur - promptTargetSec);
      if (diff > Math.max(4, promptTargetSec * 0.2)) {
        issues.push(
          `Kullanıcı yaklaşık ${promptTargetSec} sn toplam süre istedi (şu an ${round1(totalPlannedDur)} sn). Sahne sürelerini farklı rollerine göre çeşitlendirerek toplamda ${promptTargetSec} sn civarına getir.`
        );
      }
    }
  }

  return issues.slice(0, 8);
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Picks clean, non-overlapping subtitle placement and typography matching the generated scenes
 * and format (16:9 horizontal vs 9:16 vertical mobile legibility).
 */
export function recommendSubtitleStyleForPlan(params: {
  scenes: Scene[];
  format: VideoFormat;
  userPrompt?: string;
  aiRecommendedPosition?: 'bottom' | 'top' | 'center';
  aiRecommendedPreset?: SubtitlePreset;
  aiRecommendedWordsPerLine?: number;
  aiRecommendedFontSize?: number;
  recommendedPaletteId?: string;
  hasSubtitles: boolean;
}): Partial<SubtitleStyle> {
  const promptLower = (params.userPrompt || '').toLocaleLowerCase('tr-TR');

  let enabled = params.hasSubtitles;
  if (promptLower.includes('altyazı olmasın') || promptLower.includes('altyazısız')) {
    enabled = false;
  }

  let positionY: SubtitlePositionY = 'bottom';
  if (promptLower.includes('altyazı üstte') || promptLower.includes('altyazılar üstte')) {
    positionY = 'top';
  } else if (promptLower.includes('altyazı ortada') || promptLower.includes('altyazılar ortada')) {
    positionY = 'center';
  } else if (promptLower.includes('altyazı altta') || promptLower.includes('altyazılar altta')) {
    positionY = 'bottom';
  } else if (
    params.aiRecommendedPosition &&
    ['bottom', 'top', 'center'].includes(params.aiRecommendedPosition)
  ) {
    positionY = params.aiRecommendedPosition;
  } else {
    const total = Math.max(1, params.scenes.length);
    let bottomCrowdScore = 0;
    for (const s of params.scenes) {
      if (s.type === 'media' && s.showCaption) bottomCrowdScore += 1;
      if (s.type === 'title' && [15, 16, 17, 25, 29, 34].includes(s.templateId)) bottomCrowdScore += 1;
      if (s.type === 'cta') bottomCrowdScore += 0.5;
    }
    if (bottomCrowdScore / total >= 0.45) {
      positionY = 'top';
    }
  }

  const isPortrait = params.format === '9:16';
  const preset: SubtitlePreset =
    params.aiRecommendedPreset && VALID_SUBTITLE_PRESETS.includes(params.aiRecommendedPreset)
      ? params.aiRecommendedPreset
      : isPortrait
        ? 'shorts_bold'
        : 'clean_bar';

  const rawWords = params.aiRecommendedWordsPerLine;
  const wordsPerLine =
    typeof rawWords === 'number' && Number.isFinite(rawWords)
      ? Math.max(2, Math.min(6, Math.round(rawWords)))
      : isPortrait
        ? 3
        : 4;

  const rawFont = params.aiRecommendedFontSize;
  const fontSize =
    typeof rawFont === 'number' && Number.isFinite(rawFont)
      ? Math.max(36, Math.min(66, Math.round(rawFont)))
      : isPortrait
        ? 52
        : 44;

  const isLightTheme =
    params.recommendedPaletteId === 'kagit-murekkep' ||
    params.recommendedPaletteId === 'okyanus-acik';
  const paletteObj = params.recommendedPaletteId
    ? THEME_PALETTES.find((p) => p.id === params.recommendedPaletteId)
    : undefined;

  return {
    enabled,
    positionY,
    preset,
    fontSize,
    wordsPerLine,
    ...(isLightTheme && preset === 'shorts_bold'
      ? {
          textColor: '#FFFFFF',
          activeColor: paletteObj?.accent || '#FACC15',
          boxColor: '#0F172A',
        }
      : paletteObj
        ? {
            activeColor:
              preset === 'box_highlight' ? paletteObj.accent : isLightTheme ? '#FACC15' : paletteObj.accent,
          }
        : {}),
  };
}

export function validateAndBuildDirectorPlan(params: ValidatePlanParams): DirectorPlanResult {
  const fixes: string[] = [];
  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  const usedMediaIds = new Set<string>();
  let totalMediaSlotsFilled = 0;

  const builtScenes: Scene[] = [];

  rawScenes.forEach((rawScene: DirectorPlanSceneRaw, idx: number) => {
    if (!rawScene || typeof rawScene !== 'object') return;

    let type: SceneType = VALID_SCENE_TYPES.includes(rawScene.type as SceneType)
      ? (rawScene.type as SceneType)
      : 'title';

    if (!VALID_SCENE_TYPES.includes(rawScene.type as SceneType)) {
      if (Array.isArray(rawScene.mediaSlots) && rawScene.mediaSlots.length > 0 && params.visualItems.length > 0) {
        type = 'media';
      }
      fixes.push(`Sahne ${idx + 1}: Geçersiz kategori (${String(rawScene.type ?? '?')}) → ${type} olarak düzeltildi.`);
    }

    if (type === 'media' && params.visualItems.length === 0) {
      type = 'title';
      fixes.push(`Sahne ${idx + 1}: Yüklenen görsel/video olmadığı için boş medya sahnesi başlık sahnesine çevrildi.`);
    }

    const requestedTemplateId = resolveValidTemplateId(type, rawScene.templateId, fixes, idx);
    const transition = resolveValidTransition(rawScene.transition, fixes, idx);
    const transitionDirection =
      DIRECTIONAL_TRANSITIONS.has(transition) &&
      VALID_DIRECTIONS.includes(rawScene.transitionDirection as TransitionDirection)
        ? (rawScene.transitionDirection as TransitionDirection)
        : undefined;
    const motionStyle: MotionStyle = VALID_MOTION_STYLES.includes(rawScene.motionStyle as MotionStyle)
      ? (rawScene.motionStyle as MotionStyle)
      : 'smooth';
    const textAnimation: Scene['textAnimation'] = VALID_TEXT_ANIMS.includes(
      rawScene.textAnimation as Scene['textAnimation']
    )
      ? (rawScene.textAnimation as Scene['textAnimation'])
      : 'maskSlide';
    const firstRawSlot = Array.isArray(rawScene.mediaSlots) ? rawScene.mediaSlots[0] : undefined;
    const firstMatchedMedia =
      type === 'media' && firstRawSlot
        ? matchVisual(firstRawSlot.mediaId, firstRawSlot.fileName)
        : undefined;
    const duration = clampDuration(
      rawScene.duration,
      computeSmartFallbackDuration(rawScene, type, firstMatchedMedia)
    );

    const rawCleanTitle = safeStr(rawScene.title, 120);
    const rawCleanSubtitle = safeStr(rawScene.subtitle, 220);
    const rawCleanKicker = safeStr(rawScene.kicker, 48);
    const cleanTitle =
      rawCleanTitle && !isSuspiciousBoilerplateText(rawCleanTitle) && !isRawCameraFileName(rawCleanTitle)
        ? rawCleanTitle
        : undefined;
    const cleanSubtitle =
      rawCleanSubtitle && !isSuspiciousBoilerplateText(rawCleanSubtitle) && !isRawCameraFileName(rawCleanSubtitle)
        ? rawCleanSubtitle
        : undefined;
    const cleanKicker =
      rawCleanKicker && !isSuspiciousBoilerplateText(rawCleanKicker)
        ? rawCleanKicker
        : undefined;

    const multiResolved = resolveSceneMultiFields({
      type,
      requestedTemplateId,
      rawExtra: rawScene.extraFields,
      topTitle: cleanTitle,
      topSubtitle: cleanSubtitle,
      topKicker: cleanKicker,
      mediaCountHint: params.visualItems.length,
      sceneIdx: idx,
      fixes,
    });
    let templateId = multiResolved.templateId;

    if (type === 'media' && params.visualItems.length > 0 && getMediaSlotCount(templateId) > params.visualItems.length) {
      const adjustedTpl = getClassicMediaTemplateForSlots(params.visualItems.length);
      fixes.push(
        `Sahne ${idx + 1}: ${getMediaSlotCount(templateId)} yuvalı medya şablonu eldeki ${params.visualItems.length} dosyaya göre #${adjustedTpl} olarak uyarlandı.`
      );
      templateId = adjustedTpl;
    }

    let scene: Scene = createSceneByType(type, templateId);
    scene.duration = duration;
    scene.transition = transition;
    scene.transitionDuration = resolveSmartTransitionDuration(
      rawScene.transitionDuration,
      transition,
      duration
    );
    scene.transitionDirection = transitionDirection;
    scene.motionStyle = motionStyle;
    scene.textAnimation = textAnimation;

    const resolvedSubtitle =
      multiResolved.subtitleOverride ?? cleanSubtitle ?? '';

    if (type === 'title' && scene.type === 'title') {
      const fallbackTitle =
        multiResolved.titleOverride ||
        cleanTitle ||
        (resolvedSubtitle ? resolvedSubtitle.slice(0, 48).trim() : '') ||
        (idx === 0 ? 'Ana Başlık' : `Bölüm ${idx + 1}`);
      scene = {
        ...scene,
        kicker: multiResolved.kickerOverride ?? cleanKicker ?? '',
        title: fallbackTitle,
        subtitle: resolvedSubtitle,
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'media' && scene.type === 'media') {
      const requiredSlots = getMediaSlotCount(templateId);
      const rawSlots = Array.isArray(rawScene.mediaSlots) ? rawScene.mediaSlots : [];
      const resolvedSlots: MediaSlot[] = [];
      const usedInThisScene = new Set<string>();

      for (let sIdx = 0; sIdx < requiredSlots; sIdx++) {
        const rs = rawSlots[sIdx];
        let matched = rs ? matchVisual(rs.mediaId, rs.fileName) : undefined;
        if (rs && !matched && (rs.mediaId || rs.fileName)) {
          fixes.push(
            `Sahne ${idx + 1} Medya ${sIdx + 1}: "${rs.fileName || rs.mediaId}" bulunamadı, uygun yüklenen medya ile eşleştirildi.`
          );
        }
        // Guarantee ZERO empty slots inside any media scene
        if (!matched && params.visualItems.length > 0) {
          matched =
            params.visualItems.find((v) => !usedMediaIds.has(v.id) && !usedInThisScene.has(v.id)) ??
            params.visualItems.find((v) => !usedInThisScene.has(v.id)) ??
            params.visualItems[(idx + sIdx) % params.visualItems.length];
        }
        if (matched) {
          usedMediaIds.add(matched.id);
          usedInThisScene.add(matched.id);
          totalMediaSlotsFilled += 1;
        }
        const startOffset =
          rs && typeof rs.startOffset === 'number' && Number.isFinite(rs.startOffset)
            ? Math.max(0, Math.min(matched?.duration ? Math.max(0, matched.duration - 0.5) : 3600, rs.startOffset))
            : 0;
        resolvedSlots.push({
          mediaId: matched?.id,
          muteVideo: rs?.muteVideo !== undefined ? Boolean(rs.muteVideo) : true,
          startOffset,
        });
      }

      const primaryVisual = firstMatchedMedia ?? params.visualItems.find((v) => v.id === resolvedSlots[0]?.mediaId);
      const primaryNoteEntry = primaryVisual ? params.mediaNotes[primaryVisual.id] : undefined;
      const smartCaption = resolveCleanVisualCaption(primaryVisual, primaryNoteEntry, idx + 1);
      const { layout, fit, showCaption } = resolveSmartMediaPresentation({
        rawLayout: rawScene.layout,
        rawFit: rawScene.fit,
        rawShowCaption: rawScene.showCaption,
        templateId,
        visual: primaryVisual,
        note: primaryNoteEntry?.note,
        format: params.format,
        hasSubtitles: params.subtitles.length > 0,
      });

      const finalMediaTitle =
        multiResolved.titleOverride || cleanTitle || smartCaption.title;
      const finalMediaSubtitle =
        multiResolved.subtitleOverride ?? cleanSubtitle ?? smartCaption.subtitle;

      scene = {
        ...scene,
        title: finalMediaTitle,
        subtitle: finalMediaSubtitle,
        layout,
        fit,
        showCaption,
        mediaId: resolvedSlots[0]?.mediaId,
        muteVideo: resolvedSlots[0]?.muteVideo ?? true,
        mediaStartOffset: resolvedSlots[0]?.startOffset ?? 0,
        mediaSlots: resolvedSlots,
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'cards' && scene.type === 'cards') {
      const safeCardsTitle =
        multiResolved.titleOverride || cleanTitle || `Öne Çıkan Başlıklar`;
      let cards: CardItem[] = [];
      if (Array.isArray(rawScene.cards) && rawScene.cards.length > 0) {
        cards = rawScene.cards
          .slice(0, 4)
          .map((c, ci) => {
            const cTitle = safeStr(c?.title, 60);
            if (!cTitle || isSuspiciousBoilerplateText(cTitle) || isRawCameraFileName(cTitle)) {
              return null;
            }
            const cDesc = safeStr(c?.description, 160) ?? '';
            return {
              id: createId('card'),
              label: safeStr(c?.label, 24) ?? String(ci + 1).padStart(2, '0'),
              title: cTitle,
              description: isSuspiciousBoilerplateText(cDesc) ? '' : cDesc,
            };
          })
          .filter((x): x is CardItem => Boolean(x));
      }
      if (cards.length === 0) {
        cards = deriveCardsFromRawScene(rawScene, safeCardsTitle, resolvedSubtitle);
      }

      scene = {
        ...scene,
        title: safeCardsTitle,
        subtitle: resolvedSubtitle,
        cards,
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'list' && scene.type === 'list') {
      const safeListTitle =
        multiResolved.titleOverride || cleanTitle || 'Temel Noktalar';
      let items: ListItem[] = [];
      if (Array.isArray(rawScene.items) && rawScene.items.length > 0) {
        items = rawScene.items
          .slice(0, 5)
          .map((it) => {
            const iTitle = safeStr(it?.title, 90);
            if (!iTitle || isSuspiciousBoilerplateText(iTitle) || isRawCameraFileName(iTitle)) {
              return null;
            }
            const iVal = safeStr(it?.value, 36) ?? '';
            return {
              id: createId('item'),
              title: iTitle,
              value: isSuspiciousBoilerplateText(iVal) ? '' : iVal,
            };
          })
          .filter((x): x is ListItem => Boolean(x));
      }
      if (items.length === 0) {
        items = deriveListItemsFromRawScene(rawScene, safeListTitle, resolvedSubtitle);
      }

      const listStyle: ListStyle = VALID_LIST_STYLES.includes(rawScene.style as ListStyle)
        ? (rawScene.style as ListStyle)
        : scene.style;

      scene = {
        ...scene,
        title: safeListTitle,
        subtitle: resolvedSubtitle,
        style: listStyle,
        items,
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'stat' && scene.type === 'stat') {
      const safeStatTitle =
        multiResolved.titleOverride || cleanTitle || 'Öne Çıkan Veri';
      const value =
        typeof rawScene.value === 'number' && Number.isFinite(rawScene.value)
          ? rawScene.value
          : scene.value;
      const decimals =
        typeof rawScene.decimals === 'number' && Number.isFinite(rawScene.decimals)
          ? Math.max(0, Math.min(2, Math.round(rawScene.decimals)))
          : scene.decimals;
      const barProgress =
        typeof rawScene.barProgress === 'number' && Number.isFinite(rawScene.barProgress)
          ? Math.max(0, Math.min(100, rawScene.barProgress))
          : scene.barProgress;
      const rawUnit = safeStr(rawScene.unitLabel, 40);

      scene = {
        ...scene,
        title: safeStatTitle,
        subtitle: resolvedSubtitle,
        value,
        prefix: safeStr(rawScene.prefix, 8) ?? '',
        suffix: safeStr(rawScene.suffix, 16) ?? '',
        decimals,
        barProgress,
        showBar: rawScene.showBar !== undefined ? Boolean(rawScene.showBar) : scene.showBar,
        unitLabel: rawUnit && !isSuspiciousBoilerplateText(rawUnit) ? rawUnit : '',
        extraFields: multiResolved.extraFields,
      };
    } else if (type === 'cta' && scene.type === 'cta') {
      const promptHandle = extractPromptHandle(params.userPrompt);
      const rawChannel = safeStr(rawScene.channelName, 40);
      const rawHandle = safeStr(rawScene.handle, 36);
      const cleanChannel =
        rawChannel && !GENERIC_CHANNEL_VALUES.has(rawChannel.toLocaleLowerCase('tr-TR'))
          ? rawChannel
          : promptHandle
            ? promptHandle.replace(/^@/, '')
            : 'Wero Studio';
      const cleanHandle =
        rawHandle && !GENERIC_CHANNEL_VALUES.has(rawHandle.toLocaleLowerCase('tr-TR'))
          ? rawHandle
          : promptHandle || '';

      scene = {
        ...scene,
        title: cleanTitle || 'İzlediğiniz İçin Teşekkürler',
        subtitle: resolvedSubtitle,
        channelName: cleanChannel,
        handle: cleanHandle,
        buttonText: safeStr(rawScene.buttonText, 28) ?? scene.buttonText,
      };
    }

    builtScenes.push(scene);
  });

  if (builtScenes.length === 0) {
    const fallback = createSceneByType('title', 6);
    if (fallback.type === 'title') {
      fallback.kicker = '';
      fallback.title = 'Video Açılışı';
      fallback.subtitle = '';
    }
    builtScenes.push(fallback);
    fixes.push('Yapay zekâ boş sahne dizisi döndürdüğü için temiz açılış sahnesi eklendi.');
  }

  // Guarantee 100% of uploaded visuals (images & videos) are placed unless explicitly skipped
  const promptLower = (params.userPrompt || '').toLocaleLowerCase('tr-TR');
  const explicitSkipAll = promptLower.includes('görsel kullanma') || promptLower.includes('medyasız');
  if (!explicitSkipAll && params.visualItems.length > 0) {
    const unusedVisuals = params.visualItems.filter((v) => !usedMediaIds.has(v.id));
    if (unusedVisuals.length > 0) {
      const extraMediaScenes: Scene[] = [];
      const cycleTransitions: TransitionType[] = ['fade', 'slideLeft', 'zoomIn', 'diagonalWipe', 'lightLeak'];
      let cursor = 0;

      while (cursor < unusedVisuals.length) {
        const first = unusedVisuals[cursor];
        const second = unusedVisuals[cursor + 1];
        const pairTwoImages =
          first.kind === 'image' && second !== undefined && second.kind === 'image';
        const batch = pairTwoImages ? [first, second] : [first];
        cursor += batch.length;

        const tplId = pairTwoImages ? 9 : 2;
        const mScene = createSceneByType('media', tplId) as MediaScene;
        const firstNote = params.mediaNotes[first.id];
        const caption = resolveCleanVisualCaption(first, firstNote, extraMediaScenes.length + 1);
        const pres = resolveSmartMediaPresentation({
          rawLayout: undefined,
          rawFit: undefined,
          rawShowCaption: undefined,
          templateId: tplId,
          visual: first,
          note: firstNote?.note,
          format: params.format,
          hasSubtitles: params.subtitles.length > 0,
        });

        const dur =
          first.kind === 'video' && first.duration && first.duration > 2
            ? Math.round(Math.max(3.5, Math.min(16, first.duration)) * 10) / 10
            : pairTwoImages
              ? 5.4
              : 4.2;

        const slots: MediaSlot[] = batch.map((v) => {
          usedMediaIds.add(v.id);
          totalMediaSlotsFilled += 1;
          return {
            mediaId: v.id,
            muteVideo: params.speechClips.length > 0,
            startOffset: 0,
          };
        });

        const tr = cycleTransitions[(builtScenes.length + extraMediaScenes.length) % cycleTransitions.length];
        extraMediaScenes.push({
          ...mScene,
          templateId: tplId,
          title: caption.title,
          subtitle: caption.subtitle,
          duration: dur,
          transition: tr,
          transitionDuration: resolveSmartTransitionDuration(undefined, tr, dur),
          layout: pres.layout,
          fit: pres.fit,
          showCaption: pres.showCaption,
          mediaId: slots[0]?.mediaId,
          muteVideo: slots[0]?.muteVideo ?? true,
          mediaStartOffset: 0,
          mediaSlots: slots,
        });
      }

      const lastScene = builtScenes[builtScenes.length - 1];
      const insertAt = lastScene?.type === 'cta' ? Math.max(0, builtScenes.length - 1) : builtScenes.length;
      builtScenes.splice(insertAt, 0, ...extraMediaScenes);
      fixes.push(
        `AI tarafından atlanan ${unusedVisuals.length} görsel/video eksiksiz biçimde ${extraMediaScenes.length} medya sahnesine yerleştirildi.`
      );
    }
  }

  // Ensure total duration cleanly covers sequential speech clips OR explicit prompt duration
  const totalAudioSec =
    params.speechClips.length > 0
      ? Math.max(...params.speechClips.map((c) => c.timelineStartSec + c.durationSec))
      : 0;
  const promptTargetSec = totalAudioSec === 0 ? parsePromptTargetTotalSec(params.userPrompt) : null;

  let finalScenes = builtScenes;
  if (totalAudioSec > 0) {
    finalScenes = reconcileScenesToAudioDuration(builtScenes, totalAudioSec, fixes);
  } else if (promptTargetSec !== null) {
    const curTotal = builtScenes.reduce((sum, s) => sum + s.duration, 0);
    if (Math.abs(curTotal - promptTargetSec) > Math.max(3, promptTargetSec * 0.18)) {
      finalScenes = reconcileScenesToAudioDuration(builtScenes, promptTargetSec, fixes);
    }
  }

  const cleanSubtitles = sanitizeSubtitleSegments(params.subtitles);
  const subtitleWordCount = cleanSubtitles.reduce((sum, s) => sum + s.words.length, 0);
  const subtitleDurationSec =
    cleanSubtitles.length > 0
      ? Math.round(cleanSubtitles[cleanSubtitles.length - 1].endSec * 10) / 10
      : 0;
  const totalDurationSec = Math.round(finalScenes.reduce((sum, s) => sum + s.duration, 0) * 10) / 10;

  const recommendedPaletteId = THEME_PALETTES.some(
    (p) => p.id === params.raw?.recommendedPaletteId
  )
    ? params.raw?.recommendedPaletteId
    : undefined;
  const recommendedBgMotion = VALID_BG_MOTIONS.includes(
    params.raw?.recommendedBgMotion as BackgroundMotion
  )
    ? (params.raw?.recommendedBgMotion as BackgroundMotion)
    : undefined;

  const recommendedShowWaveform =
    typeof params.raw?.recommendedShowWaveform === 'boolean'
      ? params.raw.recommendedShowWaveform
      : params.speechClips.length > 0 || Boolean(params.bgMusicMediaId)
        ? true
        : undefined;

  const rawBgVol = params.raw?.recommendedBgMusicVolume;
  const recommendedBgMusicVolume =
    typeof rawBgVol === 'number' && Number.isFinite(rawBgVol)
      ? Math.round(Math.max(0.1, Math.min(0.8, rawBgVol)) * 100) / 100
      : params.bgMusicMediaId
        ? params.speechClips.length > 0
          ? 0.24
          : 0.48
        : undefined;

  const recommendedBgMusicAutoDuck =
    typeof params.raw?.recommendedBgMusicAutoDuck === 'boolean'
      ? params.raw.recommendedBgMusicAutoDuck
      : params.bgMusicMediaId
        ? params.speechClips.length > 0
        : undefined;

  const defaultSummary = `${finalScenes.length} sahne • ${params.speechClips.length} ses • ${totalMediaSlotsFilled} medya yerleştirildi • ${subtitleDurationSec} sn altyazı hazır`;

  const recommendedSubtitleStyle = recommendSubtitleStyleForPlan({
    scenes: finalScenes,
    format: params.format,
    userPrompt: params.userPrompt,
    aiRecommendedPosition: params.raw?.recommendedSubtitlePosition,
    aiRecommendedPreset: params.raw?.recommendedSubtitlePreset,
    aiRecommendedWordsPerLine: params.raw?.recommendedSubtitleWordsPerLine,
    aiRecommendedFontSize: params.raw?.recommendedSubtitleFontSize,
    recommendedPaletteId,
    hasSubtitles: cleanSubtitles.length > 0,
  });

  return {
    summary: safeStr(params.raw?.summary, 280) || defaultSummary,
    format: params.format,
    recommendedPaletteId,
    recommendedBgMotion,
    recommendedShowWaveform,
    recommendedBgMusicVolume,
    recommendedBgMusicAutoDuck,
    recommendedSubtitleStyle,
    bgMusicMediaId: params.bgMusicMediaId,
    scenes: finalScenes,
    speechClips: params.speechClips,
    subtitles: cleanSubtitles,
    transcripts: params.transcripts,
    stats: {
      sceneCount: finalScenes.length,
      audioCount: params.speechClips.length,
      mediaSlotCount: totalMediaSlotsFilled,
      uniqueMediaUsed: usedMediaIds.size,
      totalDurationSec,
      subtitleSegmentCount: cleanSubtitles.length,
      subtitleWordCount,
      subtitleDurationSec,
      fixesApplied: fixes.length,
    },
    providerUsed: params.providerUsed,
    modelUsed: params.modelUsed,
    fixes,
    repairPassUsed: params.repairPassUsed,
  };
}

export interface AssembledQAAuditParams {
  raw: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  totalAudioSec: number;
  subtitleEndSec: number;
  virtualClips: VirtualVideoClip[];
  userPrompt?: string;
}

/**
 * Deterministic end-to-end QA inspection for Kalite Kontrol & Senkron Ajanı:
 * checks empty fields, out-of-range video cuts, duration/subtitle drift,
 * raw camera names, boilerplate leakage, unplaced media, and transition variety.
 */
export function auditAssembledProjectPlan(params: AssembledQAAuditParams): QAAuditIssue[] {
  const issues: QAAuditIssue[] = [];
  const legacyIssues = auditDirectorDraftPlan({
    raw: params.raw,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    totalAudioSec: params.totalAudioSec,
    userPrompt: params.userPrompt,
  });

  for (const msg of legacyIssues) {
    const lower = msg.toLocaleLowerCase('tr-TR');
    const sceneMatch = /sahne\s+(\d+)/i.exec(msg);
    const sceneIndex = sceneMatch ? Number.parseInt(sceneMatch[1], 10) - 1 : undefined;
    let category: QAAuditIssue['category'] = 'copy_quality';
    let severity: QAAuditIssue['severity'] = 'medium';
    if (lower.includes('boş') || lower.includes('extrafields') || lower.includes('cards') || lower.includes('items')) {
      category = 'empty_field';
      severity = 'high';
    } else if (lower.includes('media') || lower.includes('yuva') || lower.includes('yerleştirilmemiş')) {
      category = 'media_mismatch';
      severity = 'high';
    } else if (lower.includes('süre') || lower.includes('dengele')) {
      category = 'duration_sync';
      severity = 'high';
    } else if (lower.includes('geçiş')) {
      category = 'transition';
      severity = 'low';
    }
    issues.push({ category, severity, sceneIndex, message: msg });
  }

  const rawScenes = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  const matchVisual = buildVisualMediaMatcher(params.visualItems, params.mediaNotes);
  let totalPlannedDur = 0;

  rawScenes.forEach((sc, idx) => {
    if (!sc || typeof sc !== 'object') return;
    const rawType = sc.type as SceneType;
    const dur = clampDuration(sc.duration, computeSmartFallbackDuration(sc, rawType));
    totalPlannedDur += dur;

    // Check video cut boundaries against actual video duration (up to 1-hour videos)
    if (rawType === 'media' && Array.isArray(sc.mediaSlots)) {
      sc.mediaSlots.forEach((slot, si) => {
        if (!slot) return;
        const visual = matchVisual(slot.mediaId, slot.fileName);
        if (!visual || visual.kind !== 'video') return;
        const offset =
          typeof slot.startOffset === 'number' && Number.isFinite(slot.startOffset)
            ? slot.startOffset
            : 0;
        if (offset < 0) {
          issues.push({
            category: 'media_mismatch',
            severity: 'high',
            sceneIndex: idx,
            message: `Sahne ${idx + 1} Medya ${si + 1}: "${visual.name}" için negatif startOffset (${offset.toFixed(1)}s) verilmiş; 0 veya geçerli pozitif saniye yap.`,
          });
        } else if (visual.duration && visual.duration > 0.5) {
          if (offset >= visual.duration - 0.3) {
            issues.push({
              category: 'duration_sync',
              severity: 'high',
              sceneIndex: idx,
              message: `Sahne ${idx + 1} Medya ${si + 1}: "${visual.name}" (${visual.duration.toFixed(1)}s) için startOffset (${offset.toFixed(1)}s) video süresini aşıyor. Geçerli bir kesit aralığına çek.`,
            });
          } else if (offset + dur > visual.duration + 1.5 && visual.duration >= 3) {
            issues.push({
              category: 'duration_sync',
              severity: 'medium',
              sceneIndex: idx,
              message: `Sahne ${idx + 1}: "${visual.name}" videosunda ${offset.toFixed(1)}s noktasından başlayan ${dur.toFixed(1)}s kesit video bitimini (${visual.duration.toFixed(1)}s) aşıyor. startOffset veya sahne süresini ayarla.`,
            });
          }
        }
      });
    }

    // Check empty title/subtitle on non-multi-field scenes
    if (rawType !== 'media' && !safeStr(sc.title, 120)) {
      issues.push({
        category: 'empty_field',
        severity: 'high',
        sceneIndex: idx,
        message: `Sahne ${idx + 1} (${rawType}): Başlık alanı boş kalmış. Dikkat çekici kısa bir Türkçe başlık yaz.`,
      });
    }
  });

  // Subtitle drift beyond total video timeline
  if (params.subtitleEndSec > 0 && totalPlannedDur > 0 && params.subtitleEndSec > totalPlannedDur + 1.5) {
    issues.push({
      category: 'subtitle_sync',
      severity: 'high',
      message: `Altyazılar ${params.subtitleEndSec.toFixed(1)} sn sürüyor ancak toplam sahne süresi ${totalPlannedDur.toFixed(1)} sn. Altyazıların kesilmemesi için sahne sürelerini toplam ~${params.subtitleEndSec.toFixed(1)} sn seviyesine çıkar.`,
    });
  }

  return issues.slice(0, 14);
}

