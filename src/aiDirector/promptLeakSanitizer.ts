import { OutputLanguage } from '../types';
import { SubtitleSegment } from '../subtitles/types';
import {
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  MediaContentCard,
  PromptRulebook,
} from './types';

export type PromptLeakTextKind =
  | 'scene_title'
  | 'scene_subtitle'
  | 'scene_card'
  | 'youtube_title'
  | 'youtube_desc'
  | 'youtube_tag'
  | 'thumbnail';

const DEFAULT_FALLBACK_BY_KIND: Record<PromptLeakTextKind, string> = {
  scene_title: 'Öne Çıkan Anlar',
  scene_subtitle: 'Videodan öne çıkan kesitler',
  scene_card: 'Öne çıkan detay',
  youtube_title: 'Öne Çıkan Video Özeti',
  youtube_desc: 'Bu videoda öne çıkan sahneleri ve kilit anları bir arada izleyebilirsiniz.',
  youtube_tag: 'video',
  thumbnail: 'ÖNE ÇIKANLAR',
};

const DEFAULT_FALLBACK_BY_KIND_EN: Record<PromptLeakTextKind, string> = {
  scene_title: 'Featured Moments',
  scene_subtitle: 'Highlighted clips from the video',
  scene_card: 'Featured detail',
  youtube_title: 'Featured Video Highlights',
  youtube_desc: 'Watch the key moments and highlights featured in this video.',
  youtube_tag: 'video',
  thumbnail: 'HIGHLIGHTS',
};

const TR_STOP_WORDS = new Set([
  've',
  'ile',
  'de',
  'da',
  'bu',
  'şu',
  'o',
  'bir',
  'iki',
  'için',
  'ama',
  'fakat',
  'ancak',
  'gibi',
  'kadar',
  'en',
  'çok',
  'az',
  'daha',
  'mi',
  'mı',
  'mu',
  'mü',
  'ki',
  'ya',
  'veya',
  'hem',
  'her',
  'tüm',
  'bütün',
  'olan',
  'olarak',
  'üzere',
  'sonra',
  'önce',
  'şimdi',
  'burada',
  'oraya',
  'içinde',
  'üstünde',
  'altında',
]);

// Imperative/directive editing verbs & production meta terms (Turkish + English)
const DIRECTIVE_VERB_RE =
  /(?:^|\s)(?:olsun|olmasın|yap|yapsın|yapma|yapalım|hazırla|oluştur|kurgula|kurgu\s+yap|ekle|ekleme|koy|koyma|yaz|yazsın|yazma|kullan|kullanma|geçmesin|kesme|bölme|bırakma|sürsün|başlasın|bitsin|göster|göstersin|aç|kapat|döndür|hizala|uygula|seç|kıs|yükselt|düşür|değiştir|çıkar|atla|deneme(?:dir|si|yi)?|testtir|testidir)(?=$|[\s.,!?;:])/i;

const EDITING_DOMAIN_RE =
  /(?:arka\s*plan|geçiş(?:ler|i)?|efekt(?:ler|i)?|kurgu(?:su|yu)?|sahne(?:ler|de|yi)?|altyaz[ıi](?:lar)?|şablon|template|kanca|müzi[kğ]i?|ses\s*seviyesi|dikey\s+video|yatay\s+video|shorts\s+videosu|reels|tiktok|9:16|16:9|1080p|saniye|dk\b|dakika|kelime(?:si)?\s*(?:geçmesin|olmasın|yasak)|yasak\s*kelime|prompt|yönerge|komut|renk(?:li|te)?\s*(?:olsun|ekle|kullan|yap)|tempolu|hızlı\s*kesim)/i;

const TEST_META_PHRASE_RE =
  /(?:^\s*bu\s+bir\s+(?:deneme|test)|(?:^|\s)(?:denemedir|testtir|deneme\s+amaçlı|test\s+amaçlı|deneme\s+videosu|test\s+videosu|örnek\s+amaçlı)(?=$|[\s.,!?;:])|bana\s+.*\s+(?:hazırla|yap|oluştur|kurgula))/i;

function normalizeTr(input: string): string {
  return input
    .toLocaleLowerCase('tr-TR')
    .replace(/['"“”‘’`*_~#•|]/g, ' ')
    .replace(/[.,!?;:()\[\]{}\-–—/\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeContentWords(input: string): string[] {
  return normalizeTr(input)
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !TR_STOP_WORDS.has(w));
}

function splitPromptClauses(prompt: string): string[] {
  return prompt
    .split(/[\n.!?;:,]+/)
    .map((c) => normalizeTr(c))
    .filter((c) => c.length >= 4);
}

function trimToWordBoundary(text: string, maxLen: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen).trim();
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.55)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced;
}

export function isPromptCommandText(candidate: string): boolean {
  const trimmed = candidate.trim();
  if (!trimmed) return false;
  if (TEST_META_PHRASE_RE.test(trimmed)) return true;
  if (DIRECTIVE_VERB_RE.test(trimmed)) return true;
  // Pure technical/format instructions without story content (e.g., "Kırmızı arka plan", "Hızlı geçişler", "9:16")
  const tokens = tokenizeContentWords(trimmed);
  if (EDITING_DOMAIN_RE.test(trimmed) && tokens.length <= 4) {
    return true;
  }
  return false;
}

/**
 * Returns true if `candidate` leaks raw user editing prompt instructions,
 * directive commands, or copied prompt clauses that do not come from real
 * spoken transcript / verified media content.
 */
export function isPromptCommandOrLeak(
  candidate: string,
  userPrompt?: string,
  opts?: {
    transcriptText?: string;
    allowedRequiredWords?: string[];
  }
): boolean {
  const raw = candidate.trim();
  if (!raw) return false;

  const candNorm = normalizeTr(raw);
  if (!candNorm) return false;

  // Check explicit required words whitelist only when non-command phrase
  const reqNorms = (opts?.allowedRequiredWords ?? [])
    .map((w) => normalizeTr(w))
    .filter((w) => w.length >= 2);
  const matchesAllowedRequired = reqNorms.some((rw) => candNorm === rw);

  // 1. Editing commands/directives or test/meta declarations are ALWAYS banned
  if (isPromptCommandText(raw)) {
    return true;
  }

  // If the exact phrase appears independently in the real spoken transcript, it is real video copy
  const transcriptNorm = opts?.transcriptText ? normalizeTr(opts.transcriptText) : '';
  if (
    transcriptNorm &&
    candNorm.length >= 6 &&
    transcriptNorm.includes(candNorm) &&
    !DIRECTIVE_VERB_RE.test(raw)
  ) {
    return false;
  }

  if (matchesAllowedRequired && !DIRECTIVE_VERB_RE.test(raw)) {
    return false;
  }

  const promptRaw = (userPrompt || '').trim();
  if (!promptRaw) return false;

  const promptNorm = normalizeTr(promptRaw);
  if (!promptNorm) return false;

  // 2. Exact full prompt or exact clause echo
  if (candNorm === promptNorm) return true;
  const clauses = splitPromptClauses(promptRaw);
  for (const clause of clauses) {
    if (clause.length >= 6 && (candNorm === clause || candNorm.includes(clause))) {
      return true;
    }
    if (candNorm.length >= 8 && clause.includes(candNorm)) {
      return true;
    }
  }

  if (candNorm.length >= 10 && promptNorm.includes(candNorm)) {
    return true;
  }

  // 3. Token overlap with any prompt clause or overall prompt
  const candWords = tokenizeContentWords(raw);
  if (candWords.length === 0) return false;

  for (const clause of clauses) {
    const clauseWords = tokenizeContentWords(clause);
    if (clauseWords.length === 0) continue;
    const clauseSet = new Set(clauseWords);
    let hits = 0;
    for (const w of candWords) {
      if (clauseSet.has(w)) hits += 1;
    }
    if (candWords.length === 1 && clauseWords.length <= 3 && hits === 1 && EDITING_DOMAIN_RE.test(clause)) {
      return true;
    }
    if (candWords.length >= 2) {
      const ratio = hits / candWords.length;
      if (hits >= 2 && ratio >= 0.5) return true;
      if (hits >= 3 && ratio >= 0.4) return true;
    }
  }

  const promptWords = new Set(tokenizeContentWords(promptRaw));
  if (candWords.length >= 2 && promptWords.size > 0) {
    let totalHits = 0;
    for (const w of candWords) {
      if (promptWords.has(w)) totalHits += 1;
    }
    if (totalHits >= 3 && totalHits / candWords.length >= 0.65) {
      return true;
    }
    // Two-word phrase whose words both come solely from a short prompt (< 10 words) and not transcript
    if (candWords.length === 2 && totalHits === 2 && promptWords.size <= 10 && !transcriptNorm.includes(candNorm)) {
      return true;
    }
  }

  return false;
}

export function stripPromptCommandSentences(
  text: string,
  userPrompt?: string,
  opts?: {
    transcriptText?: string;
    allowedRequiredWords?: string[];
  }
): string {
  const trimmed = (text || '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  const sentences = trimmed.split(/(?<=[.!?])\s+|\n+/);
  const kept: string[] = [];
  for (const sentence of sentences) {
    const s = sentence.trim();
    if (!s) continue;
    if (isPromptCommandOrLeak(s, userPrompt, opts)) continue;
    kept.push(s);
  }
  return kept.join(' ').trim();
}

/**
 * Picks a clean viewer-facing string that NEVER leaks user editing instructions.
 */
export function sanitizePromptLeak(params: {
  candidate?: string | null;
  userPrompt?: string;
  rulebook?: PromptRulebook;
  transcriptText?: string;
  fallbacks?: Array<string | undefined | null>;
  maxLen?: number;
  defaultFallback?: string;
  kind?: PromptLeakTextKind;
  outputLanguage?: OutputLanguage;
}): string {
  const maxLen = params.maxLen ?? 80;
  const checkOpts = {
    transcriptText: params.transcriptText,
    allowedRequiredWords: params.rulebook?.requiredWords,
  };

  const candidates: Array<string | undefined | null> = [
    params.candidate,
    ...(params.fallbacks ?? []),
  ];

  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    if (cleaned.length < 2) continue;
    if (isPromptCommandOrLeak(cleaned, params.userPrompt, checkOpts)) {
      continue;
    }
    return trimToWordBoundary(cleaned, maxLen);
  }

  const fallbackTable =
    params.outputLanguage === 'en' ? DEFAULT_FALLBACK_BY_KIND_EN : DEFAULT_FALLBACK_BY_KIND;
  const kindFallback =
    params.defaultFallback ?? fallbackTable[params.kind ?? 'scene_title'];
  return trimToWordBoundary(kindFallback, maxLen);
}

function getCleanMediaName(rawName?: string): string {
  if (!rawName) return '';
  const base = rawName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_-]+/g, ' ').trim();
  if (
    !base ||
    /^(?:vid|img|pxl|dji|mvimg|screenshot|screen|record|audio|rec|clip|untitled|media)[\s_0-9]*$/i.test(
      base
    ) ||
    /^\d{4,}$/.test(base)
  ) {
    return '';
  }
  return base;
}

function defaultLabelForScene(
  scene: DirectorPlanSceneRaw,
  index: number,
  total: number,
  outputLanguage: OutputLanguage = 'tr'
): {
  title: string;
  subtitle: string;
} {
  const t = (scene.type || 'media').toLowerCase();
  if (outputLanguage === 'en') {
    if (index === 0 || t === 'title') {
      return { title: 'Featured Moments', subtitle: 'The story begins' };
    }
    if (t === 'cta' || index === total - 1) {
      return { title: 'Watch the Next Chapter', subtitle: 'The next part is waiting right below' };
    }
    if (t === 'stat') {
      return { title: 'Key Metric', subtitle: 'Notable highlight' };
    }
    if (t === 'list') {
      return { title: 'Key Highlights', subtitle: 'Section overview' };
    }
    if (t === 'cards') {
      return { title: 'Key Takeaways', subtitle: 'Summary cards' };
    }
    return { title: 'Featured Clip', subtitle: 'Visual highlights' };
  }
  if (index === 0 || t === 'title') {
    return { title: 'Öne Çıkan Anlar', subtitle: 'Akış başlıyor' };
  }
  if (t === 'cta' || index === total - 1) {
    return { title: 'İzlediğin İçin Teşekkürler', subtitle: 'Yeni videolarda görüşmek üzere' };
  }
  if (t === 'stat') {
    return { title: 'Öne Çıkan Veri', subtitle: 'Dikkat çeken ayrıntı' };
  }
  if (t === 'list') {
    return { title: 'Öne Çıkan Başlıklar', subtitle: 'Bölüm özeti' };
  }
  if (t === 'cards') {
    return { title: 'Kilit Noktalar', subtitle: 'Özet kartları' };
  }
  return { title: 'Öne Çıkan Kesit', subtitle: 'Karelerden detaylar' };
}

/**
 * Sweeps an entire DirectorPlanRaw before validation so NO prompt sentences,
 * directives, or test phrases survive inside screen copy fields.
 */
export function sweepPlanPromptLeaks(params: {
  raw: DirectorPlanRaw;
  userPrompt?: string;
  rulebook?: PromptRulebook;
  subtitles?: SubtitleSegment[];
  contentCards?: MediaContentCard[];
  mediaNotes?: Record<string, DirectorMediaNote>;
  fallbackTitle?: string;
  outputLanguage?: OutputLanguage;
}): DirectorPlanRaw {
  const { raw, userPrompt, rulebook, subtitles = [], contentCards = [], mediaNotes = {} } = params;
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const promptText = (userPrompt || '').trim();
  if (!raw || !Array.isArray(raw.scenes)) return raw;

  const fullTranscriptText = subtitles
    .map((s) => s.words.map((w) => w.text).join(' ').trim())
    .filter(Boolean)
    .join(' ');

  // Build non-leaking pool from transcript & content cards
  const cleanCardLabels = contentCards
    .map((c) => {
      const summary = c.summary && !isPromptCommandOrLeak(c.summary, promptText) ? c.summary : '';
      const tag = c.contentTag && !isPromptCommandOrLeak(c.contentTag, promptText) ? c.contentTag : '';
      const name = getCleanMediaName(c.displayName);
      return [summary, tag, name].filter(Boolean);
    })
    .flat();

  let tCursor = 0;
  const nextScenes: DirectorPlanSceneRaw[] = raw.scenes.map((scene, idx) => {
    const dur =
      typeof scene.duration === 'number' && Number.isFinite(scene.duration)
        ? Math.max(0.5, scene.duration)
        : 4;
    const winStart = tCursor;
    const winEnd = tCursor + dur;
    tCursor = winEnd;

    // Gather window transcript snippet
    const winSubText = subtitles
      .filter((s) => s.endSec >= winStart - 0.3 && s.startSec <= winEnd + 0.3)
      .map((s) => s.words.map((w) => w.text).join(' ').trim())
      .filter(Boolean)
      .join(' ')
      .trim();

    // Gather clean media fallbacks linked to this scene
    const slotFallbacks: string[] = [];
    for (const slot of scene.mediaSlots ?? []) {
      const mid = slot.mediaId;
      if (mid) {
        const note = mediaNotes[mid];
        const card = contentCards.find((c) => c.mediaId === mid);
        if (note?.displayName) slotFallbacks.push(getCleanMediaName(note.displayName));
        if (note?.note && !isPromptCommandOrLeak(note.note, promptText)) slotFallbacks.push(note.note);
        if (card?.summary) slotFallbacks.push(card.summary);
        if (card?.contentTag) slotFallbacks.push(card.contentTag);
      }
      if (slot.fileName) slotFallbacks.push(getCleanMediaName(slot.fileName));
    }

    const defaults = defaultLabelForScene(scene, idx, raw.scenes!.length, outputLanguage);
    const fallbacks = [
      winSubText,
      ...slotFallbacks,
      params.fallbackTitle,
      ...cleanCardLabels,
    ].filter((s): s is string => typeof s === 'string' && s.trim().length > 0);

    const next: DirectorPlanSceneRaw = { ...scene };

    if (typeof next.title === 'string') {
      next.title = sanitizePromptLeak({
        candidate: next.title,
        userPrompt: promptText,
        rulebook,
        transcriptText: fullTranscriptText,
        fallbacks,
        maxLen: 72,
        defaultFallback: defaults.title,
        kind: 'scene_title',
        outputLanguage,
      });
    }

    if (typeof next.subtitle === 'string' && next.subtitle.trim().length > 0) {
      const cleanSub = sanitizePromptLeak({
        candidate: next.subtitle,
        userPrompt: promptText,
        rulebook,
        transcriptText: fullTranscriptText,
        fallbacks: [winSubText, ...slotFallbacks, defaults.subtitle],
        maxLen: 95,
        defaultFallback: defaults.subtitle,
        kind: 'scene_subtitle',
        outputLanguage,
      });
      // Avoid exact duplicate with title
      next.subtitle =
        cleanSub.toLocaleLowerCase('tr-TR') === (next.title || '').toLocaleLowerCase('tr-TR')
          ? defaults.subtitle
          : cleanSub;
    }

    if (typeof next.kicker === 'string' && next.kicker.trim().length > 0) {
      if (isPromptCommandOrLeak(next.kicker, promptText, { transcriptText: fullTranscriptText, allowedRequiredWords: rulebook?.requiredWords })) {
        next.kicker = sanitizePromptLeak({
          candidate: slotFallbacks[0] || next.topicTag,
          userPrompt: promptText,
          rulebook,
          transcriptText: fullTranscriptText,
          maxLen: 28,
          defaultFallback:
            outputLanguage === 'en'
              ? idx === 0
                ? 'OPENING'
                : 'FEATURED'
              : idx === 0
                ? 'BAŞLANGIÇ'
                : 'ÖNE ÇIKAN',
          kind: 'thumbnail',
          outputLanguage,
        });
      }
    }

    if (typeof next.unitLabel === 'string' && next.unitLabel.trim().length > 0) {
      if (isPromptCommandOrLeak(next.unitLabel, promptText, { transcriptText: fullTranscriptText })) {
        next.unitLabel = outputLanguage === 'en' ? 'Metric' : 'Ölçüm';
      }
    }

    if (Array.isArray(next.cards)) {
      next.cards = next.cards.map((card, cIdx) => {
        const cleanCardTitle = sanitizePromptLeak({
          candidate: card.title,
          userPrompt: promptText,
          rulebook,
          transcriptText: fullTranscriptText,
          fallbacks: [slotFallbacks[cIdx], cleanCardLabels[cIdx]],
          maxLen: 42,
          defaultFallback: outputLanguage === 'en' ? `Step ${cIdx + 1}` : `Adım ${cIdx + 1}`,
          kind: 'scene_card',
          outputLanguage,
        });
        const cleanCardDesc =
          typeof card.description === 'string' && card.description.trim().length > 0
            ? sanitizePromptLeak({
                candidate: card.description,
                userPrompt: promptText,
                rulebook,
                transcriptText: fullTranscriptText,
                fallbacks: [winSubText],
                maxLen: 72,
                defaultFallback: outputLanguage === 'en' ? 'Key highlight' : 'Öne çıkan detay',
                kind: 'scene_card',
                outputLanguage,
              })
            : card.description;
        return {
          ...card,
          ...(typeof card.label === 'string' && isPromptCommandOrLeak(card.label, promptText)
            ? { label: `${cIdx + 1}` }
            : {}),
          title: cleanCardTitle,
          description: cleanCardDesc,
        };
      });
    }

    if (Array.isArray(next.items)) {
      next.items = next.items.map((item, iIdx) => ({
        ...item,
        title: sanitizePromptLeak({
          candidate: item.title,
          userPrompt: promptText,
          rulebook,
          transcriptText: fullTranscriptText,
          fallbacks: [slotFallbacks[iIdx], cleanCardLabels[iIdx]],
          maxLen: 48,
          defaultFallback: outputLanguage === 'en' ? `Point ${iIdx + 1}` : `Madde ${iIdx + 1}`,
          kind: 'scene_card',
          outputLanguage,
        }),
        ...(typeof item.value === 'string' && isPromptCommandOrLeak(item.value, promptText)
          ? { value: outputLanguage === 'en' ? 'Key' : 'Önemli' }
          : {}),
      }));
    }

    if (next.extraFields && typeof next.extraFields === 'object') {
      const cleanedExtra: Record<string, unknown> = { ...next.extraFields };
      for (const [key, val] of Object.entries(cleanedExtra)) {
        if (typeof val === 'string' && val.trim().length > 0) {
          if (
            isPromptCommandOrLeak(val, promptText, {
              transcriptText: fullTranscriptText,
              allowedRequiredWords: rulebook?.requiredWords,
            })
          ) {
            cleanedExtra[key] = sanitizePromptLeak({
              candidate: slotFallbacks[0] || next.title,
              userPrompt: promptText,
              rulebook,
              transcriptText: fullTranscriptText,
              maxLen: 56,
              defaultFallback: defaults.subtitle,
              kind: 'scene_card',
              outputLanguage,
            });
          }
        }
      }
      next.extraFields = cleanedExtra;
    }

    return next;
  });

  const cleanSummary =
    typeof raw.summary === 'string' &&
    isPromptCommandOrLeak(raw.summary, promptText, { transcriptText: fullTranscriptText })
      ? outputLanguage === 'en'
        ? 'Curated video timeline built from speech and media highlights.'
        : 'Konuşma ve medya içeriklerinden kurgulanan video akışı.'
      : raw.summary;

  return {
    ...raw,
    summary: cleanSummary,
    scenes: nextScenes,
  };
}
