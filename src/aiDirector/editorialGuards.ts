import { MediaItem, SceneType } from '../types';
import { DirectorMediaNote, MediaContentCard, PromptRulebook } from './types';

// ===== 1. Semantic Template Role Guard =====

export const REVIEW_SCORE_TEMPLATES: Partial<Record<SceneType, ReadonlySet<number>>> = {
  media: new Set([13, 27]),
  list: new Set([15, 25]),
  stat: new Set([14]),
  cta: new Set([18, 28]),
};

export const PROS_CONS_TEMPLATES: Partial<Record<SceneType, ReadonlySet<number>>> = {
  cards: new Set([12]),
  list: new Set([24]),
};

export const SETUP_GUIDE_TEMPLATES: Partial<Record<SceneType, ReadonlySet<number>>> = {
  title: new Set([15]),
  media: new Set([14]),
  cards: new Set([15]),
  list: new Set([13, 23]),
};

/**
 * Episode / series templates (epSeries, epNumber, epCurrent, epTotal, devlog no)
 * may ONLY be chosen when prompt or source text explicitly signals an episode or series.
 */
export const SERIES_EPISODE_TEMPLATES: Partial<Record<SceneType, ReadonlySet<number>>> = {
  title: new Set([12, 24, 36]),
  media: new Set([37]),
  cta: new Set([36]),
};

export const SAFE_NEUTRAL_TEMPLATE: Record<SceneType, number> = {
  title: 6,
  media: 1,
  cards: 6,
  list: 1,
  stat: 1,
  cta: 1,
  chart: 1,
};

const REVIEW_SCORE_INTENT_RE =
  /(?:\bpuan(?:[ıiuü]|la|lad[ıi]|lama|lar[ıi]|ım)?\b|\bskor(?:u|lar[ıi])?\b|\binceleme(?:si|de|ye)?\b|\bdeğerlendirme(?:si|de)?\b|\bkarne(?:si)?\b|\b\d+(?:[.,]\d+)?\s*\/\s*10\b|\b10\s*üzerinden\b|\byıldız(?:lı)?\b|\bkaç\s+alır|\bnot\s+ver)/i;

const PROS_CONS_INTENT_RE =
  /(?:\bartı(?:s[ıi]|lar[ıi])?\b|\beksi(?:si|ler[i])?\b|\bavantaj(?:[ıi]|lar[ıi])?\b|\bdezavantaj(?:[ıi]|lar[ıi])?\b|\biyi\s+yan(?:[ıi]|lar[ıi])?\b|\bkötü\s+yan(?:[ıi]|lar[ıi])?\b|\bzayıf\s+yan(?:[ıi]|lar[ıi])?\b|\bgüçlü\s+yan(?:[ıi]|lar[ıi])?\b|\bkarşılaştır(?:ma|d[ıi]k)?\b|\bkıyasla(?:ma)?\b|\bvs\.?\b|\bfarklar[ıi]?\b|\böne\s+çıkan.*eksi)/i;

const SETUP_GUIDE_INTENT_RE =
  /(?:\bkurulum(?:u|da|un|a)?\b|\bnasıl\s+kurulur\b|\badım\s+adım\b|\brehber(?:i|inde)?\b|\böğretici\b|\byükleme\s+(?:adımları|rehberi)\b|\bkurma(?:k|ya|nın)?\b|\bbaşlangıç\s+adımları\b|\bkurulumu\s+yap|\bayar(?:lama|ları\s+yap)\b|\byapılandırma\b)/i;

const SERIES_EPISODE_INTENT_RE =
  /(?:\b(?:bölüm|bolum|seri(?:si|nin)?|sezon|season|episode|ep\.?|part|devlog)(?:ün|un|de|da|ü|u|i|leri|lar)?\s*#?\s*\d+\b|\b\d+\s*\.?\s*(?:bölüm|bolum|seri(?:si|nin)?|sezon|season|episode|ep\.?|part)(?:ün|un|de|da|ü|u|i|ünde|unda|de|da|inde|ında)?\b)/i;

export function hasReviewScoreIntent(text: string): boolean {
  return REVIEW_SCORE_INTENT_RE.test(text.toLocaleLowerCase('tr-TR'));
}

export function hasProsConsIntent(text: string): boolean {
  return PROS_CONS_INTENT_RE.test(text.toLocaleLowerCase('tr-TR'));
}

export function hasSetupGuideIntent(text: string): boolean {
  return SETUP_GUIDE_INTENT_RE.test(text.toLocaleLowerCase('tr-TR'));
}

export function hasSeriesEpisodeIntent(text: string): boolean {
  return SERIES_EPISODE_INTENT_RE.test(text.toLocaleLowerCase('tr-TR'));
}

export type SemanticTemplateBlockReason =
  | 'review_score_mismatch'
  | 'pros_cons_mismatch'
  | 'setup_guide_mismatch'
  | 'series_episode_mismatch';

export interface SemanticTemplateCheckResult {
  allowed: boolean;
  reason?: SemanticTemplateBlockReason;
  fallbackTemplateId: number;
}

function resolveNeutralFallback(sceneType: SceneType, requiredMediaSlots?: number): number {
  if (sceneType === 'media' && typeof requiredMediaSlots === 'number') {
    if (requiredMediaSlots >= 4) return 20;
    if (requiredMediaSlots === 3) return 17;
    if (requiredMediaSlots === 2) return 9;
    return 1;
  }
  return SAFE_NEUTRAL_TEMPLATE[sceneType] ?? 1;
}

/**
 * Checks whether a specialized template (review/score, pros/cons, setup guide)
 * matches the actual spoken/narrative intent of the scene.
 */
export function isTemplateSemanticallyAllowed(
  sceneType: SceneType,
  templateId: number,
  contextText: string,
  requiredMediaSlots?: number
): SemanticTemplateCheckResult {
  const safeFallback = resolveNeutralFallback(sceneType, requiredMediaSlots);
  const text = contextText || '';

  if (REVIEW_SCORE_TEMPLATES[sceneType]?.has(templateId) && !hasReviewScoreIntent(text)) {
    return { allowed: false, reason: 'review_score_mismatch', fallbackTemplateId: safeFallback };
  }
  if (PROS_CONS_TEMPLATES[sceneType]?.has(templateId) && !hasProsConsIntent(text)) {
    return { allowed: false, reason: 'pros_cons_mismatch', fallbackTemplateId: safeFallback };
  }
  if (SETUP_GUIDE_TEMPLATES[sceneType]?.has(templateId) && !hasSetupGuideIntent(text)) {
    return { allowed: false, reason: 'setup_guide_mismatch', fallbackTemplateId: safeFallback };
  }
  if (SERIES_EPISODE_TEMPLATES[sceneType]?.has(templateId) && !hasSeriesEpisodeIntent(text)) {
    return { allowed: false, reason: 'series_episode_mismatch', fallbackTemplateId: safeFallback };
  }

  return { allowed: true, fallbackTemplateId: templateId };
}

export function resolveSemanticSafeTemplate(
  sceneType: SceneType,
  templateId: number,
  contextText: string,
  requiredMediaSlots?: number
): { templateId: number; replaced: boolean; reason?: SemanticTemplateBlockReason } {
  const check = isTemplateSemanticallyAllowed(sceneType, templateId, contextText, requiredMediaSlots);
  if (check.allowed) {
    return { templateId, replaced: false };
  }
  return {
    templateId: check.fallbackTemplateId,
    replaced: true,
    reason: check.reason,
  };
}

// ===== 2. Landscape Media vs Vertical Phone Mockup Guard =====

/**
 * Media templates that frame content inside a vertical smartphone chassis (9:17.5 aspect).
 * Source: src/scenes/templates/catalog.ts & mediaTemplates.ts / mediaStudioTemplates.ts
 */
export const PHONE_MOCKUP_MEDIA_TEMPLATES: ReadonlySet<number> = new Set([4, 31]);

export function isLandscapeMediaItem(item?: Pick<MediaItem, 'width' | 'height'>): boolean {
  if (!item) return false;
  return (
    typeof item.width === 'number' &&
    typeof item.height === 'number' &&
    item.width > 0 &&
    item.height > 0 &&
    item.width > item.height
  );
}

/**
 * Ensures landscape (width > height) videos or images are NEVER squeezed into
 * vertical phone mockup templates (#4 Telefon Çerçevesi, #31 Çift Telefon Kıyaslaması).
 */
export function resolveOrientationSafeMediaTemplate(
  templateId: number,
  assignedVisuals: Array<Pick<MediaItem, 'width' | 'height'> | undefined>
): { templateId: number; replaced: boolean; reason?: 'landscape_in_phone_mockup' } {
  if (!PHONE_MOCKUP_MEDIA_TEMPLATES.has(templateId)) {
    return { templateId, replaced: false };
  }
  const hasLandscape = assignedVisuals.some((v) => isLandscapeMediaItem(v));
  if (!hasLandscape) {
    return { templateId, replaced: false };
  }
  // #31 is 2-slot double phone -> swap to #9 Yan Yana İkili; #4 is 1-slot phone -> swap to #1 Tam Ekran
  const replacement = templateId === 31 ? 9 : 1;
  return {
    templateId: replacement,
    replaced: true,
    reason: 'landscape_in_phone_mockup',
  };
}

// ===== 3. Explicit Spoken-Mention Media Reservation =====

const SCREEN_KEY_PHRASES: ReadonlyArray<string> = [
  'ana menü',
  'bekleme odası',
  'lobi',
  'takas masası',
  'takas',
  'oyun sonu',
  'skor tablosu',
  'liderlik tablosu',
  'ayarlar ekranı',
  'ayarlar menüsü',
  'envanter',
  'mağaza',
  'market',
  'harita ekranı',
  'karakter ekranı',
  'karakter seçimi',
  'profil ekranı',
  'oda kurma',
  'oda listesi',
  'eşleşme ekranı',
];

const GENERIC_RESERVATION_STOPWORDS = new Set([
  've', 'ile', 'bir', 'bu', 'da', 'de', 'için', 'olan', 'gibi', 'çok', 'daha',
  'ekran', 'ekranı', 'ekranında', 'görsel', 'görseli', 'video', 'videosu',
  'sahne', 'sahnesi', 'oyun', 'oyunu', 'oyunda', 'yeni', 'eski', 'son', 'ilk',
  'png', 'jpg', 'jpeg', 'webp', 'mp4', 'mov', 'img', 'vid', 'screenshot',
]);

function normalizeTrForMatch(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[._-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const NORMALIZED_SCREEN_KEY_PHRASES: ReadonlyArray<string> = SCREEN_KEY_PHRASES.map((p) =>
  normalizeTrForMatch(p)
);

function buildStemToken(word: string): string {
  const clean = normalizeTrForMatch(word);
  if (clean.length <= 4) return clean;
  return clean.slice(0, Math.min(clean.length, 6));
}

function extractVisualDescriptorBlob(
  item: MediaItem,
  mediaNotes?: Record<string, DirectorMediaNote>,
  contentCards?: MediaContentCard[]
): { normalized: string; keyTokens: Set<string>; phrases: string[] } {
  const parts: string[] = [item.name || ''];
  const note = mediaNotes?.[item.id];
  if (note) {
    if (note.displayName) parts.push(note.displayName);
    if (note.note) parts.push(note.note);
  }
  const card = contentCards?.find((c) => c.mediaId === item.id);
  if (card) {
    if (card.displayName) parts.push(card.displayName);
    if (card.contentTag) parts.push(card.contentTag);
    if (card.summary) parts.push(card.summary);
    if (Array.isArray(card.keywords)) parts.push(...card.keywords);
  }

  const normalized = normalizeTrForMatch(parts.join(' '));
  const keyTokens = new Set<string>();
  for (const tok of normalized.split(' ')) {
    if (tok.length < 4 || GENERIC_RESERVATION_STOPWORDS.has(tok) || /^\d+$/.test(tok)) continue;
    keyTokens.add(buildStemToken(tok));
  }
  const phrases = NORMALIZED_SCREEN_KEY_PHRASES.filter((phrase) => normalized.includes(phrase));
  return { normalized, keyTokens, phrases };
}

/**
 * Reserves visual assets that are explicitly named in a scene's speech/text
 * so earlier unrelated scenes (e.g. intro/team) cannot prematurely consume them.
 * Returns a map: mediaId -> earliest sceneIndex that explicitly names it.
 */
export function buildSpokenMediaReservationMap(params: {
  sceneTexts: string[];
  visualItems: MediaItem[];
  mediaNotes?: Record<string, DirectorMediaNote>;
  contentCards?: MediaContentCard[];
}): Map<string, number> {
  const reservations = new Map<string, number>();
  if (params.sceneTexts.length === 0 || params.visualItems.length === 0) {
    return reservations;
  }

  const descriptors = params.visualItems.map((item) => ({
    item,
    desc: extractVisualDescriptorBlob(item, params.mediaNotes, params.contentCards),
  }));

  for (let sIdx = 0; sIdx < params.sceneTexts.length; sIdx++) {
    const normScene = normalizeTrForMatch(params.sceneTexts[sIdx] || '');
    if (!normScene) continue;

    const sceneStems = new Set(
      normScene
        .split(' ')
        .filter((t) => t.length >= 4 && !GENERIC_RESERVATION_STOPWORDS.has(t) && !/^\d+$/.test(t))
        .map(buildStemToken)
    );

    for (const { item, desc } of descriptors) {
      if (reservations.has(item.id)) continue;

      // Strong signal 1: explicit screen phrase appears in BOTH the media description and this scene text
      const matchedPhrase = desc.phrases.some((phrase) => normScene.includes(phrase));
      if (matchedPhrase) {
        reservations.set(item.id, sIdx);
        continue;
      }

      // Strong signal 2: >= 2 distinctive descriptor stems match this scene's text
      let sharedCount = 0;
      for (const stem of desc.keyTokens) {
        if (sceneStems.has(stem)) {
          sharedCount += 1;
          if (sharedCount >= 2) break;
        }
      }
      if (sharedCount >= 2) {
        reservations.set(item.id, sIdx);
      }
    }
  }

  return reservations;
}

export function isMediaReservedForLaterScene(
  mediaId: string,
  currentSceneIndex: number,
  reservations: ReadonlyMap<string, number>
): boolean {
  const reservedIdx = reservations.get(mediaId);
  return reservedIdx !== undefined && reservedIdx > currentSceneIndex;
}

// ===== 4. Deep Recursive Forbidden Word Sanitizer (Turkish Suffix-Aware) =====

const TECHNICAL_SKIP_KEYS = new Set([
  'id',
  'mediaId',
  'speechClipId',
  'speechClipIds',
  'url',
  'mimeType',
  'type',
  'transition',
  'transitionDirection',
  'motionStyle',
  'textAnimation',
  'layout',
  'fit',
  'fileName',
  'color',
  'background',
  'accent',
  'card',
  'format',
  'contentTag',
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchOriginalCase(original: string, replacement: string): string {
  if (!replacement || !original) return replacement;
  const first = original[0];
  const isUpper = first === first.toLocaleUpperCase('tr-TR') && first !== first.toLocaleLowerCase('tr-TR');
  const isAllUpper =
    original.length > 1 && original === original.toLocaleUpperCase('tr-TR');
  if (isAllUpper) return replacement.toLocaleUpperCase('tr-TR');
  if (isUpper) return replacement[0].toLocaleUpperCase('tr-TR') + replacement.slice(1);
  return replacement;
}

/**
 * Extracts explicit replacement hints from a prompt (e.g. "kuzen yerine arkadaşlar",
 * "kuzenler değil arkadaşlar", "kuzen deme arkadaşlar de").
 */
export function extractForbiddenReplacementsFromPrompt(
  prompt: string,
  forbiddenWords: string[] = []
): Record<string, string> {
  const map: Record<string, string> = {};
  if (!prompt.trim()) return map;

  const patterns = [
    /["“”']?([\p{L}\p{N}\s]{2,28}?)["“”']?\s+(?:yerine|değil)\s+["“”']?([\p{L}\p{N}]{2,24})["“”']?(?:\s+(?:kullan|yaz|de|olsun))?/giu,
  ];
  const boundedPrompt = prompt.slice(0, 4000);
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let regexGuard = 0;
    while ((m = re.exec(boundedPrompt)) !== null && regexGuard++ < 64) {
      if (m.index === re.lastIndex) re.lastIndex += 1;
      const bad = m[1].trim().toLocaleLowerCase('tr-TR');
      const good = m[2].trim();
      if (!bad || !good || bad === good.toLocaleLowerCase('tr-TR')) continue;
      if (
        forbiddenWords.length === 0 ||
        forbiddenWords.some((fw) => bad.includes(fw.trim().toLocaleLowerCase('tr-TR')))
      ) {
        map[bad] = good;
      }
    }
  }
  return map;
}

/**
 * Removes or safely replaces forbidden words INCLUDING Turkish inflected/suffixed forms
 * (e.g. forbidden "kuzen" -> removes/replaces "kuzen", "kuzenler", "kuzenlerinle", "kuzenlerinizle").
 */
export function sanitizeForbiddenTextDeep(
  val: string,
  forbiddenWords: string[],
  replacementMap?: Record<string, string>
): { text: string; strippedCount: number } {
  if (!val || forbiddenWords.length === 0) {
    return { text: val, strippedCount: 0 };
  }

  let out = val;
  let strippedCount = 0;

  for (const rawFw of forbiddenWords) {
    const clean = rawFw.trim();
    if (!clean) continue;
    const lowerFw = clean.toLocaleLowerCase('tr-TR');
    const escaped = escapeRegExp(clean);
    const hasSpaces = /\s/.test(clean);
    const allowSuffix = !hasSpaces && clean.length >= 3;

    const pattern = allowSuffix
      ? `(^|[^\\p{L}\\p{N}])(${escaped}[\\p{L}\\p{N}'’]*)(?=$|[^\\p{L}\\p{N}])`
      : `(^|[^\\p{L}\\p{N}])(${escaped})(?=$|[^\\p{L}\\p{N}])`;
    const re = new RegExp(pattern, 'giu');

    const replacement =
      replacementMap?.[lowerFw] ??
      Object.entries(replacementMap ?? {}).find(([k]) => k.includes(lowerFw))?.[1];

    out = out.replace(re, (_full, prefix: string, matched: string) => {
      strippedCount += 1;
      if (replacement) {
        return `${prefix}${matchOriginalCase(matched, replacement)}`;
      }
      return prefix;
    });
  }

  if (strippedCount > 0) {
    out = out
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+([,.!?:;·])/g, '$1')
      .replace(/^[·,;:\-\s]+|[·,;:\-\s]+$/g, '')
      .trim();
  }

  return { text: out, strippedCount };
}

/**
 * Recursively sanitizes forbidden words across EVERY nested string property and array
 * (title, kicker, subtitle, extraFields, cards, items, pros, cons, badges, labels, notes, CTA, etc.)
 * while skipping technical IDs and media metadata keys.
 */
export function sanitizeObjectForbiddenWordsRecursive<T>(
  input: T,
  forbiddenWords: string[],
  replacementMap?: Record<string, string>
): { value: T; strippedCount: number } {
  if (!input || forbiddenWords.length === 0) {
    return { value: input, strippedCount: 0 };
  }

  let totalStripped = 0;

  const visit = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const res = sanitizeForbiddenTextDeep(node, forbiddenWords, replacementMap);
      totalStripped += res.strippedCount;
      return res.text;
    }
    if (Array.isArray(node)) {
      return node.map((item) => visit(item));
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
        if (TECHNICAL_SKIP_KEYS.has(key)) {
          out[key] = val;
        } else {
          out[key] = visit(val);
        }
      }
      return out;
    }
    return node;
  };

  return {
    value: visit(input) as T,
    strippedCount: totalStripped,
  };
}

/**
 * Convenience helper to pull forbidden words + optional prompt replacement hints from a PromptRulebook.
 */
export function sanitizeWithRulebookDeep(
  text: string,
  rulebook?: PromptRulebook
): string {
  if (!text || !rulebook?.forbiddenWords || rulebook.forbiddenWords.length === 0) {
    return text;
  }
  return sanitizeForbiddenTextDeep(
    text,
    rulebook.forbiddenWords,
    rulebook.forbiddenReplacements
  ).text;
}
