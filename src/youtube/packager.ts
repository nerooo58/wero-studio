import {
  sanitizeObjectForbiddenWordsRecursive,
  sanitizeWithRulebookDeep,
} from '../aiDirector/editorialGuards';
import {
  containsMediaFilenameLeak,
  isPromptCommandOrLeak,
  sanitizeMediaFilenameLeak,
  sanitizePromptLeak,
  stripPromptCommandSentences,
} from '../aiDirector/promptLeakSanitizer';
import {
  buildAndScoreThumbnailCandidates,
  scoreTitleOrThumbnailCandidates,
} from './titleThumbnailScoring';
export {
  buildAndScoreThumbnailCandidates,
  checkCandidateSupport,
  scoreTitleOrThumbnailCandidates,
  TITLE_THUMBNAIL_WEIGHTS,
  type ScoreCandidatesParams,
  type ScoredTitleOrThumbnailCandidate,
  type WeightedCandidateBreakdown,
} from './titleThumbnailScoring';
import { PromptRulebook } from '../aiDirector/types';
import { buildSceneTimings } from '../engine/timeline';
import {
  THUMBNAIL_TEMPLATES,
  ThumbnailDraftState,
  ThumbnailLayoutId,
  ThumbnailTemplateSpec,
  createInitialThumbnailDraft,
  getThumbnailTemplateById,
  sanitizeThumbnailText,
  splitHeadlineForDualColor,
} from '../thumbnail/templates';
import { SubtitleSegment } from '../subtitles/types';
import { MediaItem, OutputLanguage, Scene, StockMediaAttribution, VideoFormat } from '../types';
import {
  UltraAutomationGateInput,
  UltraAutomationGateResult,
  YOUTUBE_CATEGORY_OPTIONS,
  YOUTUBE_IDEAL_TITLE_MAX,
  YOUTUBE_IDEAL_TITLE_MIN,
  YOUTUBE_MAX_DESCRIPTION_LENGTH,
  YOUTUBE_MAX_TAGS_COUNT,
  YOUTUBE_MAX_TAGS_TOTAL_LENGTH,
  YOUTUBE_MAX_TAG_LENGTH,
  YOUTUBE_MAX_TITLE_LENGTH,
  YOUTUBE_TITLE_HARD_SOFT_CAP,
  YouTubeCategoryId,
  YouTubeChapterEntry,
  YouTubeChapterValidationResult,
  YouTubeCoverTitleOverlapResult,
  YouTubeMobileReadabilityResult,
  YouTubeOriginalityCheckResult,
  YouTubePackageDraft,
  YouTubePlanB,
  YouTubeTitleScoreResult,
  YouTubeTitleStrategyEntry,
  YouTubeVisibility,
  YouTubeVisibilityApiPayload,
} from './types';

export function formatChapterTimestamp(totalSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function cleanChapterLabel(raw: string, fallback: string): string {
  const cleaned = (raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^[·•\-–—:;,.\s]+|[·•\-–—:;,.\s]+$/g, '')
    .trim();
  if (!cleaned || cleaned.length < 2) return fallback;
  return cleaned.length > 48 ? `${cleaned.slice(0, 46).trim()}…` : cleaned;
}

/**
 * Computes YouTube-compliant chapter timestamps directly from the real project timeline.
 * Always begins with `0:00`, deduplicates repeated titles, and respects the minimum gap.
 */
export function computeTimelineChapters(
  scenes: Scene[],
  rulebook?: PromptRulebook,
  outputLanguage?: OutputLanguage
): YouTubeChapterEntry[] {
  const isEn = outputLanguage === 'en';
  const introLabel = isEn ? 'Intro' : 'Giriş';
  const endingLabel = isEn ? 'Ending' : 'Kapanış';
  const locale = isEn ? 'en-US' : 'tr-TR';

  if (!Array.isArray(scenes) || scenes.length === 0) {
    return [{ startSec: 0, timestamp: '0:00', label: introLabel }];
  }

  const timings = buildSceneTimings(scenes);
  const entries: YouTubeChapterEntry[] = [];
  const minGapSec = timings.length > 3 ? 6 : 2;

  for (let i = 0; i < timings.length; i += 1) {
    const t = timings[i];
    const startSec = i === 0 ? 0 : Math.floor(t.start);
    const rawTitle = sanitizeWithRulebookDeep(
      t.scene.title || (t.scene.type === 'cta' ? endingLabel : ''),
      rulebook
    );
    const defaultLabel =
      i === 0
        ? introLabel
        : t.scene.type === 'cta'
          ? endingLabel
          : isEn
            ? `Chapter ${entries.length + 1}`
            : `Bölüm ${entries.length + 1}`;
    const label = cleanChapterLabel(rawTitle, defaultLabel);

    if (entries.length === 0) {
      entries.push({ startSec: 0, timestamp: '0:00', label });
      continue;
    }

    const prev = entries[entries.length - 1];
    if (startSec - prev.startSec < minGapSec) continue;
    if (prev.label.toLocaleLowerCase(locale) === label.toLocaleLowerCase(locale)) continue;

    entries.push({
      startSec,
      timestamp: formatChapterTimestamp(startSec),
      label,
    });
  }

  return entries.length > 0
    ? entries
    : [{ startSec: 0, timestamp: '0:00', label: introLabel }];
}

export function formatChaptersBlock(chapters: YouTubeChapterEntry[]): string {
  if (!chapters.length) return '';
  return chapters.map((c) => `${c.timestamp} ${c.label}`).join('\n');
}

function parseChapterTimestampToSeconds(ts: string): number {
  const clean = (ts || '').trim();
  const match = clean.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return -1;
  if (match[3] !== undefined) {
    return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

/**
 * Validates that YouTube chapters begin at 0:00 / 00:00 and strictly ascend.
 */
export function validateChaptersAscending(
  chapters: YouTubeChapterEntry[]
): YouTubeChapterValidationResult {
  if (!Array.isArray(chapters) || chapters.length === 0) {
    return {
      valid: false,
      startsAtZero: false,
      strictlyAscending: false,
      issues: ['Bölüm saatleri boş.'],
    };
  }
  const issues: string[] = [];
  const firstTs = (chapters[0].timestamp || '').trim();
  const startsAtZero =
    (firstTs === '0:00' || firstTs === '00:00') && chapters[0].startSec === 0;
  if (!startsAtZero) {
    issues.push('İlk bölüm 0:00 (00:00) ile başlamalıdır.');
  }
  let strictlyAscending = true;
  let prevSec = -1;
  for (let i = 0; i < chapters.length; i++) {
    const parsed = parseChapterTimestampToSeconds(chapters[i].timestamp);
    const sec = parsed >= 0 ? parsed : chapters[i].startSec;
    if (!Number.isFinite(sec) || sec < 0 || sec <= prevSec) {
      strictlyAscending = false;
      issues.push(`Bölüm ${i + 1} (${chapters[i].timestamp}) artan sırada değil.`);
      break;
    }
    prevSec = sec;
  }
  return {
    valid: startsAtZero && strictlyAscending,
    startsAtZero,
    strictlyAscending,
    issues,
  };
}

/**
 * Formats a concise royalty-free stock credit block for YouTube descriptions (Zero Mod).
 */
export function formatStockAttributionBlock(
  attributions?: StockMediaAttribution[],
  outputLanguage?: OutputLanguage
): string {
  if (!Array.isArray(attributions) || attributions.length === 0) return '';
  const unique = new Map<string, StockMediaAttribution>();
  for (const attr of attributions) {
    if (!attr || !attr.provider || !attr.id) continue;
    const key = `${attr.provider}:${attr.id}`;
    if (!unique.has(key)) unique.set(key, attr);
  }
  const lines = Array.from(unique.values())
    .slice(0, 8)
    .map((a) => {
      const providerName =
        a.provider === 'pexels'
          ? 'Pexels'
          : a.provider === 'wikimedia'
            ? 'Wikimedia Commons'
            : 'Pixabay';
      const author = (a.author || providerName).replace(/\s+/g, ' ').trim();
      return `- ${author} (${providerName})`;
    });
  const header = outputLanguage === 'en' ? 'Image Sources:' : 'Görsel Kaynaklar:';
  return lines.length > 0 ? `${header}\n${lines.join('\n')}` : '';
}

/**
 * Returns a sensible future local `datetime-local` default string (2 hours ahead, rounded to 15 min).
 */
export function buildDefaultScheduledLocalIso(nowMs = Date.now()): string {
  const twoHoursAhead = nowMs + 2 * 60 * 60 * 1000;
  const rounded = new Date(Math.ceil(twoHoursAhead / (15 * 60 * 1000)) * (15 * 60 * 1000));
  const y = rounded.getFullYear();
  const m = String(rounded.getMonth() + 1).padStart(2, '0');
  const d = String(rounded.getDate()).padStart(2, '0');
  const hh = String(rounded.getHours()).padStart(2, '0');
  const mm = String(rounded.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d}T${hh}:${mm}`;
}

/**
 * Converts a local datetime string (`YYYY-MM-DDTHH:mm` or ISO) to UTC ISO 8601
 * and rejects past or invalid timestamps.
 */
export function parseAndValidateScheduleUtc(
  scheduledLocalIso: string,
  nowMs = Date.now()
): { valid: boolean; utcIso?: string; scheduledMs?: number; error?: string } {
  const clean = (scheduledLocalIso || '').trim();
  if (!clean) {
    return { valid: false, error: 'Planlanmış yayın için tarih ve saat seçin.' };
  }

  const parsedDate = new Date(clean);
  const ms = parsedDate.getTime();
  if (!Number.isFinite(ms)) {
    return { valid: false, error: 'Geçersiz tarih veya saat biçimi.' };
  }

  // Enforce at least 1 minute in the future to match YouTube API requirements
  if (ms <= nowMs + 60_000) {
    return {
      valid: false,
      error: 'Geçmiş veya çok yakın bir tarih seçilemez. En az 2 dakika sonrası için planlayın.',
    };
  }

  return {
    valid: true,
    utcIso: parsedDate.toISOString(),
    scheduledMs: ms,
  };
}

/**
 * Builds the YouTube Data API v3 `status` payload.
 * Per YouTube API rules, scheduled uploads MUST send `privacyStatus: "private"` plus UTC `publishAt`.
 */
export function buildYouTubeVisibilityPayload(
  visibility: YouTubeVisibility,
  scheduledLocalIso: string,
  nowMs = Date.now()
): { ok: true; payload: YouTubeVisibilityApiPayload } | { ok: false; error: string } {
  if (visibility === 'scheduled') {
    const check = parseAndValidateScheduleUtc(scheduledLocalIso, nowMs);
    if (!check.valid || !check.utcIso) {
      return {
        ok: false,
        error: check.error || 'Geçerli bir gelecek tarih ve saat seçilmelidir.',
      };
    }
    return {
      ok: true,
      payload: {
        privacyStatus: 'private',
        publishAt: check.utcIso,
      },
    };
  }

  if (visibility === 'public' || visibility === 'unlisted' || visibility === 'private') {
    return {
      ok: true,
      payload: { privacyStatus: visibility },
    };
  }

  return {
    ok: true,
    payload: { privacyStatus: 'private' },
  };
}

/**
 * Sanitizes tags to remove duplicates, forbidden chars, and stay strictly inside
 * YouTube's 500-character combined budget.
 */
export function sanitizeYouTubeTags(rawTags: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let totalLen = 0;

  for (const raw of rawTags) {
    const clean = (raw || '')
      .replace(/[#<>]/g, '')
      .replace(/[\r\n\t,]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, YOUTUBE_MAX_TAG_LENGTH);
    if (!clean || clean.length < 2) continue;
    const key = clean.toLocaleLowerCase('tr-TR');
    if (seen.has(key)) continue;
    const addedLen = out.length === 0 ? clean.length : clean.length + 1;
    if (out.length >= YOUTUBE_MAX_TAGS_COUNT || totalLen + addedLen > YOUTUBE_MAX_TAGS_TOTAL_LENGTH) {
      break;
    }
    seen.add(key);
    out.push(clean);
    totalLen += addedLen;
  }

  return out;
}

export function sanitizeYouTubeTitle(raw: string, fallback = 'Yeni Video'): string {
  const clean = (raw || '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return fallback.slice(0, YOUTUBE_MAX_TITLE_LENGTH);
  return clean.slice(0, YOUTUBE_MAX_TITLE_LENGTH).trim();
}

/**
 * Tightens overly long YouTube titles (> 65 chars) cleanly at word boundaries
 * without breaking words or losing trailing punctuation intent.
 */
export function tightenYouTubeTitle(raw: string, maxLen = YOUTUBE_IDEAL_TITLE_MAX): string {
  const rawNormalized = (raw || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  const hadQuestion = /\?$/.test(rawNormalized);
  const clean = sanitizeYouTubeTitle(rawNormalized, '');
  if (!clean) return '';
  const targetMax = Math.max(24, Math.min(YOUTUBE_MAX_TITLE_LENGTH, maxLen));
  if (clean.length <= targetMax) return clean;

  const withoutTrailing = clean.replace(/[—–\-:|,.;!\s]+$/g, '').replace(/\?$/, '').trim();
  const limit = hadQuestion ? targetMax - 1 : targetMax;

  // Prefer cutting at a natural clause separator if it keeps a meaningful title
  const clauseCut = withoutTrailing.split(/\s+[—–\-|:]\s+/);
  if (clauseCut.length > 1) {
    let acc = '';
    for (const part of clauseCut) {
      const candidate = acc ? `${acc}: ${part}` : part;
      if (candidate.length <= limit) {
        acc = candidate;
      } else {
        break;
      }
    }
    if (acc.length >= Math.min(34, Math.floor(limit * 0.6))) {
      return hadQuestion ? `${acc}?` : acc;
    }
  }

  const words = withoutTrailing.split(/\s+/);
  const kept: string[] = [];
  let len = 0;
  for (const w of words) {
    const nextLen = kept.length === 0 ? w.length : len + 1 + w.length;
    if (nextLen > limit) break;
    kept.push(w);
    len = nextLen;
  }
  const result = kept.join(' ').replace(/[—–\-:|,.;\s]+$/g, '').trim();
  if (!result) return clean.slice(0, limit).trim() + (hadQuestion ? '?' : '');
  return hadQuestion && !result.endsWith('?') ? `${result}?` : result;
}

/**
 * Scores a YouTube title against the ideal 50-60 character CTR readability window.
 */
export function scoreYouTubeTitleLength(title: string): YouTubeTitleScoreResult {
  const clean = (title || '').replace(/\s+/g, ' ').trim();
  const len = clean.length;
  if (len === 0) {
    return { score: 0, length: 0, status: 'short', message: 'Başlık boş' };
  }
  if (len >= YOUTUBE_IDEAL_TITLE_MIN && len <= YOUTUBE_IDEAL_TITLE_MAX) {
    return {
      score: 100,
      length: len,
      status: 'ideal',
      message: `İdeal uzunluk (${len} kr · 50–60)`,
    };
  }
  if (len < YOUTUBE_IDEAL_TITLE_MIN) {
    const diff = YOUTUBE_IDEAL_TITLE_MIN - len;
    const score = Math.max(45, Math.round(92 - diff * 1.3));
    return {
      score,
      length: len,
      status: 'short',
      message: `Biraz kısa (${len} kr · ideal 50–60)`,
    };
  }
  if (len <= YOUTUBE_TITLE_HARD_SOFT_CAP) {
    const diff = len - YOUTUBE_IDEAL_TITLE_MAX;
    const score = Math.max(76, 96 - diff * 4);
    return {
      score,
      length: len,
      status: 'long',
      message: `Sınırda (${len} kr · 60 altına sıkılaştırılabilir)`,
    };
  }
  const excess = len - YOUTUBE_TITLE_HARD_SOFT_CAP;
  const score = Math.max(30, Math.round(74 - excess * 2.1));
  return {
    score,
    length: len,
    status: 'long',
    message: `Çok uzun (${len} kr · mobilde kesilir, >65)`,
  };
}

function tokenizeComparableWords(text: string): string[] {
  return (text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !TURKISH_STOPWORDS.has(w));
}

/**
 * Checks whether the thumbnail cover text (2-4 words) repeats the YouTube video title verbatim.
 */
export function checkCoverTitleOverlap(
  coverText: string,
  videoTitle: string
): YouTubeCoverTitleOverlapResult {
  const cleanCover = (coverText || '').replace(/\s+/g, ' ').trim();
  const cleanTitle = (videoTitle || '').replace(/\s+/g, ' ').trim();
  if (!cleanCover || !cleanTitle) {
    return { hasOverlap: false, overlapRatio: 0, sharedWords: [] };
  }

  const coverLower = cleanCover.toLocaleLowerCase('tr-TR');
  const titleLower = cleanTitle.toLocaleLowerCase('tr-TR');
  const coverWords = tokenizeComparableWords(cleanCover);
  const titleWordSet = new Set(tokenizeComparableWords(cleanTitle));

  if (coverWords.length === 0) {
    const exactMatch = coverLower === titleLower;
    return {
      hasOverlap: exactMatch,
      overlapRatio: exactMatch ? 1 : 0,
      sharedWords: exactMatch ? [cleanCover] : [],
      warning: exactMatch
        ? 'Kapak yazısı başlıkla aynı cümleyi tekrarlıyor; kapakta farklı bir kanca kullanın.'
        : undefined,
    };
  }

  const uniqueCover = Array.from(new Set(coverWords));
  const sharedWords = uniqueCover.filter((w) => titleWordSet.has(w));
  const overlapRatio = sharedWords.length / uniqueCover.length;
  const exactSubstring =
    coverLower.length >= 10 && titleLower.includes(coverLower);
  const hasOverlap =
    exactSubstring ||
    (uniqueCover.length >= 2 && overlapRatio >= 0.75) ||
    (uniqueCover.length === 1 && sharedWords.length === 1 && coverLower === titleLower);

  return {
    hasOverlap,
    overlapRatio: Math.round(overlapRatio * 100) / 100,
    sharedWords,
    warning: hasOverlap
      ? `Kapak yazısı başlıkla yüksek oranda örtüşüyor (${sharedWords.join(', ')}). Tıklama oranını artırmak için kapakta tamamlayıcı 2–3 kelime kullanın.`
      : undefined,
  };
}

/**
 * Smartly suggests the best YouTube category ID from video topic/content.
 * Allowed options: 20 (Oyun), 24 (Eğlence), 27 (Eğitim), 28 (Bilim ve Teknoloji).
 */
export function suggestYouTubeCategoryId(params: {
  title?: string;
  description?: string;
  scenes?: Scene[];
  prompt?: string;
  videoType?: string;
}): YouTubeCategoryId {
  const combined = [
    params.videoType || '',
    params.title || '',
    params.description || '',
    params.prompt || '',
    ...(params.scenes || []).map((s) => s.title || ''),
  ]
    .join(' ')
    .toLocaleLowerCase('tr-TR');

  const hasGame =
    /(oyun|game|gameplay|minecraft|valorant|cs2|gta|roblox|steam|konsol|ps5|esports|oynanış|bölüm\s+\d+\s+oyun)/.test(
      combined
    );
  const hasTech =
    /(yazılım|kod|programlama|yapay\s+zek|ai\b|devlog|uygulama|teknoloji|bilim|donanım|android|ios|python|typescript|react|algoritma|bot|sistem|otonom|güncelleme|inceleme|telefon|bilgisayar)/.test(
      combined
    );
  const hasEdu =
    /(ders|eğitim|öğren|rehber|nasıl\s+yapılır|tutorial|adım\s+adım|kurs|sınav|ipucu|ipuçları|anlatım|tarih|matematik|fizik|İngilizce|ingilizce)/.test(
      combined
    );

  if (hasGame && !hasTech) return '20';
  if (hasGame && /(gameplay|oynanış|valorant|minecraft|gta|roblox|cs2)/.test(combined)) return '20';
  if (hasTech) return '28';
  if (hasEdu) return '27';
  if (hasGame) return '20';
  return '24';
}

export function getYouTubeCategoryLabel(categoryId?: YouTubeCategoryId): string {
  const match = YOUTUBE_CATEGORY_OPTIONS.find((c) => c.id === categoryId);
  return match?.label ?? 'Eğlence';
}

/**
 * Generates one natural, leak-free Turkish pinned comment asking viewers for their opinion.
 */
export function buildPinnedCommentDraft(params: {
  title: string;
  topic?: string;
  transcriptSummary?: string;
  rulebook?: PromptRulebook;
  userPrompt?: string;
  categoryId?: YouTubeCategoryId;
  outputLanguage?: OutputLanguage;
}): string {
  const isEn = params.outputLanguage === 'en';
  const safeTopic = sanitizePromptLeak({
    candidate: params.topic || params.title || (isEn ? 'this topic' : 'bu konu'),
    userPrompt: params.userPrompt,
    rulebook: params.rulebook,
    transcriptText: params.transcriptSummary,
    maxLen: 56,
    defaultFallback: isEn ? 'this video' : 'bu video',
    kind: 'youtube_title',
  })
    .replace(/\?+$/, '')
    .trim();

  const lower = safeTopic.toLocaleLowerCase(isEn ? 'en-US' : 'tr-TR');
  let raw = '';
  if (isEn) {
    if (params.categoryId === '20') {
      raw = `What was your favorite moment in ${safeTopic}? Let me know what challenge we should try next in the comments!`;
    } else if (params.categoryId === '28') {
      raw = `Which approach stands out most to you in ${safeTopic}? Drop your thoughts or questions below so we can discuss.`;
    } else if (params.categoryId === '27') {
      raw = `Which takeaway from ${safeTopic} helped you most? Share your score out of 10 and any follow-up question in the comments.`;
    } else if (lower.includes('vs') || lower.includes('versus')) {
      raw = `Which side wins for you: ${safeTopic}? Share your pick and rate this matchup out of 10 below!`;
    } else {
      raw = `What do you think about ${safeTopic}? Tell us your favorite moment and rate it out of 10 in the comments!`;
    }
  } else {
    if (params.categoryId === '20') {
      raw = `${safeTopic} bölümünde en beğendiğin an hangisiydi? Sence bir sonraki adımda neyi deneyelim, yorumlarda yaz!`;
    } else if (params.categoryId === '28') {
      raw = `${safeTopic} konusunda senin favori yaklaşımın hangisi? Deneyimini veya merak ettiğin detayı yorumlara bırak, birlikte değerlendirelim.`;
    } else if (params.categoryId === '27') {
      raw = `${safeTopic} anlatımında en işine yarayan nokta hangisi oldu? 1–10 arası puanını ve aklına takılan soruyu yorumlara yazabilirsin.`;
    } else if (lower.includes('vs') || lower.includes('karşı')) {
      raw = `Sence kazanan hangisi: ${safeTopic}? Sebebini ve 10 üzerinden puanını yorumlarda paylaş!`;
    } else {
      raw = `${safeTopic} hakkında sen ne düşünüyorsun? Videodaki en dikkat çeken anı ve 10 üzerinden puanını yorumlarda yaz!`;
    }
  }

  return sanitizePromptLeak({
    candidate: raw,
    userPrompt: params.userPrompt,
    rulebook: params.rulebook,
    transcriptText: params.transcriptSummary,
    maxLen: 220,
    defaultFallback: isEn
      ? 'Which moment stood out most to you? Share your thoughts and rate this video out of 10 in the comments!'
      : 'Videoda en çok dikkatini çeken an hangisiydi? Düşünceni ve 10 üzerinden puanını yorumlarda paylaş!',
    kind: 'youtube_desc',
  });
}

/**
 * Ensures the primary SEO description opens with 2 crisp keyword-grounded sentences
 * (free of prompt leaks) followed by chapters and optional stock attributions.
 */
export function buildSeoDescriptionFirstLines(params: {
  topic: string;
  transcriptSummary?: string;
  sceneTitles: string[];
  keywords?: string[];
  rulebook?: PromptRulebook;
  userPrompt?: string;
  outputLanguage?: OutputLanguage;
}): string {
  const isEn = params.outputLanguage === 'en';
  const safeTopic = sanitizePromptLeak({
    candidate: params.topic,
    userPrompt: params.userPrompt,
    rulebook: params.rulebook,
    transcriptText: params.transcriptSummary,
    maxLen: 64,
    defaultFallback: isEn ? 'Featured Video' : 'Öne Çıkan Video',
    kind: 'youtube_title',
  });
  const extraKeywords = (params.keywords || [])
    .map((k) => k.trim())
    .filter((k) => k.length >= 3 && !isPromptCommandOrLeak(k, params.userPrompt))
    .slice(0, 3);
  const keywordPhrase = extraKeywords.length > 0 ? extraKeywords.join(', ') : safeTopic;

  const line1 =
    params.transcriptSummary && params.transcriptSummary.length >= 24
      ? params.transcriptSummary.split(/(?<=[.!?])\s+/)[0].slice(0, 150).trim()
      : isEn
        ? `${safeTopic} — a clear, fast-paced breakdown covering ${keywordPhrase}.`
        : `${safeTopic} — bu videoda ${keywordPhrase} başlığını net ve akıcı bir kurguyla ele alıyoruz.`;

  const line2 =
    params.sceneTitles.length >= 2
      ? isEn
        ? `Key chapters: ${params.sceneTitles.slice(0, 3).join(', ')}.`
        : `Öne çıkan bölümler: ${params.sceneTitles.slice(0, 3).join(', ')}.`
      : isEn
        ? 'Discover the essential moments, practical details, and final outcome in one video.'
        : 'Kilit noktaları, pratik detayları ve gerçek sonucu tek videoda keşfedin.';

  const combined = `${line1}\n${line2}`;
  return sanitizeWithRulebookDeep(
    stripPromptCommandSentences(combined, params.userPrompt, {
      transcriptText: params.transcriptSummary,
      allowedRequiredWords: params.rulebook?.requiredWords,
    }),
    params.rulebook
  )
    .slice(0, 290)
    .trim();
}

/**
 * Builds the 24-hour Plan B package (backup title in a DIFFERENT strategy + backup cover).
 */
export function buildYouTubePlanB(params: {
  primaryTitle: string;
  titleStrategies?: YouTubeTitleStrategyEntry[];
  primaryTemplateId?: ThumbnailLayoutId;
  coverText?: string;
  topic?: string;
  outputLanguage?: OutputLanguage;
}): YouTubePlanB {
  const isEn = params.outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const strategies = params.titleStrategies || [];
  const primaryLower = (params.primaryTitle || '').trim().toLocaleLowerCase(locale);
  const primaryEntry = strategies.find(
    (s) => s.title.trim().toLocaleLowerCase(locale) === primaryLower
  );
  const primaryStrategy = primaryEntry?.strategy ?? 'curiosity';

  const alternateEntry =
    strategies.find(
      (s) =>
        s.strategy !== primaryStrategy &&
        s.title.trim().toLocaleLowerCase(locale) !== primaryLower
    ) || strategies.find((s) => s.title.trim().toLocaleLowerCase(locale) !== primaryLower);

  const backupStrategy: YouTubePlanB['backupStrategy'] =
    alternateEntry?.strategy ?? (primaryStrategy === 'curiosity' ? 'value' : 'curiosity');
  const backupStrategyLabel = isEn
    ? backupStrategy === 'curiosity'
      ? 'Curiosity'
      : backupStrategy === 'value'
        ? 'Outcome/Value'
        : 'Story'
    : backupStrategy === 'curiosity'
      ? 'Merak'
      : backupStrategy === 'value'
        ? 'Sonuç/Fayda'
        : 'Hikâye';

  const safeTopic = (params.topic || params.primaryTitle || (isEn ? 'Featured Video' : 'Öne Çıkan Video'))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 38);
  const rawBackupTitle =
    alternateEntry?.title ||
    (isEn
      ? backupStrategy === 'value'
        ? `${safeTopic}: Clear Results & Key Takeaways`
        : backupStrategy === 'story'
          ? `${safeTopic} — Full Story From Start to End`
          : `Why Did ${safeTopic} Turn Out Like This?`
      : backupStrategy === 'value'
        ? `${safeTopic}: Net Sonuç ve Detaylar`
        : backupStrategy === 'story'
          ? `${safeTopic} — Baştan Sona Yaşananlar`
          : `${safeTopic} Neden Bu Kadar Konuşuldu?`);

  const backupTitle =
    rawBackupTitle.length > YOUTUBE_TITLE_HARD_SOFT_CAP
      ? tightenYouTubeTitle(rawBackupTitle, YOUTUBE_IDEAL_TITLE_MAX)
      : sanitizeYouTubeTitle(rawBackupTitle);

  const backupTemplateId: ThumbnailLayoutId =
    params.primaryTemplateId === 'tl_two_line_red_strip'
      ? 'split_diagonal_glow'
      : params.primaryTemplateId === 'top_yellow_banner_vs'
        ? 'tl_question_hero'
        : 'tl_two_line_red_strip';
  const backupTemplate = getThumbnailTemplateById(backupTemplateId) || THUMBNAIL_TEMPLATES[0];

  const cleanCoverWords = tokenizeComparableWords(params.coverText || '').slice(0, 2);
  const topicWords = tokenizeComparableWords(safeTopic).slice(0, 2);
  const baseCover = isEn
    ? backupStrategy === 'curiosity'
      ? 'WHY THIS?'
      : backupStrategy === 'value'
        ? 'REAL RESULT'
        : cleanCoverWords.length >= 2 && cleanCoverWords[0] !== topicWords[0]
          ? cleanCoverWords.join(' ').toLocaleUpperCase('en-US')
          : 'BIG SHIFT'
    : backupStrategy === 'curiosity'
      ? 'NEDEN BÖYLE?'
      : backupStrategy === 'value'
        ? 'GERÇEK SONUÇ'
        : cleanCoverWords.length >= 2 && cleanCoverWords[0] !== topicWords[0]
          ? cleanCoverWords.join(' ').toLocaleUpperCase('tr-TR')
          : 'BÜYÜK FARK';

  return {
    backupTitle,
    backupStrategy,
    backupStrategyLabel,
    backupCoverText: sanitizeThumbnailText(baseCover, 22),
    backupTemplateId: backupTemplate.id,
    backupTemplateName: backupTemplate.name,
    reason: isEn
      ? `If CTR stays low in the first 24 hours, swap to the ${backupStrategyLabel} backup title and high-contrast alternate thumbnail.`
      : `İlk 24 saatte CTR düşük kalırsa ${backupStrategyLabel} odaklı yedek başlık ve yüksek kontrastlı "${backupTemplate.name}" kapağını deneyin.`,
  };
}

/**
 * Evaluates copyright/originality readiness immediately before YouTube upload.
 */
export function evaluateCopyrightOriginalityPreCheck(params: {
  sfxEnabled?: boolean;
  hasBgMusic?: boolean;
  isZeroMode?: boolean;
  stockAttributions?: StockMediaAttribution[];
  pkg: YouTubePackageDraft;
  userPrompt?: string;
  transcriptText?: string;
}): YouTubeOriginalityCheckResult {
  const audioOk = true;
  const audioLabel = params.hasBgMusic
    ? params.sfxEnabled !== false
      ? 'Yerel/telifsiz müzik + sentez SFX aktif'
      : 'Yerel/telifsiz arka plan müzik'
    : params.sfxEnabled !== false
      ? 'Sentez yerel SFX (0₺, %100 telifsiz)'
      : 'Yalnızca kendi sesiniz / sessiz akış';

  const hasAttrInDesc = /görsel kaynaklar:/i.test(params.pkg.description || '');
  const hasStockList = Array.isArray(params.stockAttributions) && params.stockAttributions.length > 0;
  const needsAttr = Boolean(params.isZeroMode || hasStockList);
  const stockAttributionOk = !needsAttr || hasAttrInDesc;
  const stockAttributionLabel = needsAttr
    ? hasAttrInDesc
      ? 'Stok kaynak atfı açıklamaya eklendi'
      : 'Stok atfı eksik (Zero Mod)'
    : 'Kendi medyanız (ek atıf gerekmez)';

  const checkTargets = [
    params.pkg.title,
    params.pkg.description.split('\n\n')[0] || '',
    params.pkg.pinnedCommentDraft || '',
    ...params.pkg.tags,
  ];
  let promptLeakCount = 0;
  for (const field of checkTargets) {
    if (
      field &&
      isPromptCommandOrLeak(field, params.userPrompt, { transcriptText: params.transcriptText })
    ) {
      promptLeakCount += 1;
    }
  }
  const promptLeakLabel =
    promptLeakCount === 0 ? 'Prompt sızıntısı: 0' : `Prompt sızıntısı tespit edildi (${promptLeakCount})`;

  return {
    allClear: audioOk && stockAttributionOk && promptLeakCount === 0,
    audioOk,
    audioLabel,
    stockAttributionOk,
    stockAttributionLabel,
    promptLeakCount,
    promptLeakLabel,
  };
}

function relativeLuminanceHex(hex: string): number {
  const clean = (hex || '#FFFFFF').replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, 'F').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatioHex(fg: string, bg: string): number {
  const l1 = relativeLuminanceHex(fg);
  const l2 = relativeLuminanceHex(bg);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return Math.round(((light + 0.05) / (dark + 0.05)) * 10) / 10;
}

/**
 * Computes mobile (~180px feed) readability score for thumbnail cover text & optional scene text sizes.
 */
export function evaluateMobileReadability(params: {
  coverText: string;
  accentColor?: string;
  scenes?: Scene[];
}): YouTubeMobileReadabilityResult {
  const clean = (params.coverText || '').replace(/\s+/g, ' ').trim();
  const words = clean ? clean.split(/\s+/).filter(Boolean) : [];
  const wordCount = words.length;
  const warnings: string[] = [];
  let score = 100;

  if (wordCount === 0) {
    score -= 35;
    warnings.push('Kapak yazısı boş; mobilde mesajı güçlendirmek için 2–4 kelime ekleyin.');
  } else if (wordCount > 5) {
    score -= 22;
    warnings.push(`Kapakta ${wordCount} kelime var; telefonda okunabilirlik için 2–4 kelime önerilir.`);
  } else if (wordCount > 4) {
    score -= 8;
    warnings.push('Kapak 5 kelime; 2–4 kelime daha hızlı okunur.');
  }

  if (clean.length > 26) {
    score -= 14;
    warnings.push(`Kapak metni uzun (${clean.length} kr); 24 karakter altı mobilde daha keskindir.`);
  }

  const accent = params.accentColor || '#FACC15';
  const contrastRatio = contrastRatioHex(accent, '#0D0F13');
  if (contrastRatio < 4.5) {
    score -= 18;
    warnings.push('Vurgu rengi koyu zeminde düşük kontrastlı; Sarı, Beyaz veya Camgöbeği seçin.');
  } else if (contrastRatio < 7) {
    score -= 5;
  }

  let minSceneFontPx: number | undefined;
  if (Array.isArray(params.scenes) && params.scenes.length > 0) {
    let estimatedMinPx = 36;
    for (const sc of params.scenes) {
      const titleLen = (sc.title || '').trim().length;
      const subLen = (sc.subtitle || '').trim().length;
      const est = titleLen > 52 || subLen > 95 ? 20 : titleLen > 38 || subLen > 70 ? 26 : 36;
      if (est < estimatedMinPx) estimatedMinPx = est;
    }
    minSceneFontPx = estimatedMinPx;
    if (minSceneFontPx < 24) {
      score -= 12;
      warnings.push(
        `Bazı sahne yazıları uzun (tahmini ~${minSceneFontPx}px); mobilde okunabilirlik için kısaltın.`
      );
    }
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const level: YouTubeMobileReadabilityResult['level'] =
    clamped >= 80 ? 'good' : clamped >= 55 ? 'fair' : 'poor';
  const summary =
    level === 'good'
      ? `Telefonda Net (${clamped}/100)`
      : level === 'fair'
        ? `Orta Okunabilirlik (${clamped}/100)`
        : `Zayıf Okunabilirlik (${clamped}/100)`;

  return {
    score: clamped,
    level,
    coverWordCount: wordCount,
    contrastRatio,
    minSceneFontPx,
    summary,
    warnings,
  };
}

export interface YouTubeTitleValidationResult {
  valid: boolean;
  value: string;
  error?: string;
}

/**
 * Validates a user-entered YouTube title without silently truncating.
 * Rejects empty strings, titles shorter than 2 characters, or longer than 100 characters.
 */
export function validateYouTubeTitle(raw: string): YouTubeTitleValidationResult {
  const cleaned = (raw || '')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) {
    return { valid: false, value: '', error: 'Başlık boş bırakılamaz.' };
  }
  if (cleaned.length < 2) {
    return { valid: false, value: cleaned, error: 'Başlık en az 2 karakter olmalıdır.' };
  }
  if (cleaned.length > YOUTUBE_MAX_TITLE_LENGTH) {
    return {
      valid: false,
      value: cleaned,
      error: `Başlık en fazla ${YOUTUBE_MAX_TITLE_LENGTH} karakter olabilir (${cleaned.length}/${YOUTUBE_MAX_TITLE_LENGTH}).`,
    };
  }
  return { valid: true, value: cleaned };
}

export interface YouTubeTitleOption {
  title: string;
  origin: 'ai' | 'custom';
}

/**
 * Combines AI-suggested titles and user-entered custom titles into a single deduplicated list.
 */
export function mergeYouTubeTitleOptions(
  aiSuggestions: string[],
  customTitles: string[],
  currentTitle?: string
): YouTubeTitleOption[] {
  const out: YouTubeTitleOption[] = [];
  const seen = new Set<string>();

  const pushUnique = (raw: string, origin: 'ai' | 'custom') => {
    const check = validateYouTubeTitle(raw);
    if (!check.valid) return;
    const key = check.value.toLocaleLowerCase('tr-TR');
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ title: check.value, origin });
  };

  for (const s of aiSuggestions || []) {
    pushUnique(s, 'ai');
  }
  for (const c of customTitles || []) {
    pushUnique(c, 'custom');
  }
  if (currentTitle) {
    pushUnique(currentTitle, 'custom');
  }
  return out;
}

/**
 * Non-mutating sort that places images whose file name contains "thumbnail"
 * (case-insensitive) at the top while keeping original relative order.
 * Never renames or modifies media files.
 */
export function sortLibraryImagesForThumbnail<T extends { name: string }>(items: T[]): T[] {
  const prioritized: T[] = [];
  const rest: T[] = [];
  for (const item of items || []) {
    if ((item?.name || '').toLowerCase().includes('thumbnail')) {
      prioritized.push(item);
    } else {
      rest.push(item);
    }
  }
  return [...prioritized, ...rest];
}

/**
 * Returns true when known image dimensions have a short edge below 720 px.
 * Used purely for non-blocking warnings in the review modal.
 */
export function isLowResolutionThumbnailImage(width?: number, height?: number): boolean {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return false;
  }
  return Math.min(width, height) < 720;
}

export function sanitizeYouTubeDescription(raw: string): string {
  const clean = (raw || '')
    .replace(/[<>]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  return clean.slice(0, YOUTUBE_MAX_DESCRIPTION_LENGTH).trim();
}

/**
 * Recursively strips forbidden words (Turkish inflected forms included via editorialGuards)
 * across title, suggestions, description, chapters, and tags, then applies YouTube API limits.
 */
export function sanitizeYouTubePackage(
  pkg: YouTubePackageDraft,
  rulebook?: PromptRulebook,
  userPrompt?: string,
  transcriptText?: string,
  outputLanguage?: OutputLanguage,
  mediaFilenames?: string[]
): YouTubePackageDraft {
  const isEn = outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const fallbackTitle = isEn ? 'Featured Video Summary' : 'Öne Çıkan Video Özeti';
  const sanitized =
    rulebook?.forbiddenWords && rulebook.forbiddenWords.length > 0
      ? sanitizeObjectForbiddenWordsRecursive(
          {
            title: pkg.title,
            titleSuggestions: pkg.titleSuggestions,
            description: pkg.description,
            tags: pkg.tags,
            chapters: pkg.chapters,
          },
          rulebook.forbiddenWords,
          rulebook.forbiddenReplacements
        ).value
      : {
          title: pkg.title,
          titleSuggestions: pkg.titleSuggestions,
          description: pkg.description,
          tags: pkg.tags,
          chapters: pkg.chapters,
        };

  const chapterTitles = (sanitized.chapters || [])
    .map((c) => c.label)
    .filter((l) => l && !isPromptCommandOrLeak(l, userPrompt, { transcriptText }));

  const safeTitle = (raw: string): string =>
    sanitizeYouTubeTitle(
      sanitizePromptLeak({
        candidate: raw,
        userPrompt,
        rulebook,
        transcriptText,
        fallbacks: chapterTitles,
        maxLen: YOUTUBE_MAX_TITLE_LENGTH,
        defaultFallback: fallbackTitle,
        kind: 'youtube_title',
        mediaFilenames,
      }),
      fallbackTitle
    );

  const cleanSuggestions = Array.from(
    new Set(
      (sanitized.titleSuggestions || [])
        .map((t) => sanitizeYouTubeTitle(sanitizeMediaFilenameLeak(t, mediaFilenames, { fallback: '' }), ''))
        .filter(
          (t) =>
            t.length >= 2 &&
            !containsMediaFilenameLeak(t, mediaFilenames) &&
            !isPromptCommandOrLeak(t, userPrompt, {
              transcriptText,
              allowedRequiredWords: rulebook?.requiredWords,
            })
        )
    )
  ).slice(0, 3);

  const rawPrimaryTitle = safeTitle(
    sanitized.title || cleanSuggestions[0] || chapterTitles[0] || fallbackTitle
  );
  const primaryTitle =
    rawPrimaryTitle.length > YOUTUBE_TITLE_HARD_SOFT_CAP
      ? tightenYouTubeTitle(rawPrimaryTitle, YOUTUBE_IDEAL_TITLE_MAX)
      : rawPrimaryTitle;

  const tightenedSuggestions = cleanSuggestions.map((t) =>
    t.length > YOUTUBE_TITLE_HARD_SOFT_CAP ? tightenYouTubeTitle(t, YOUTUBE_IDEAL_TITLE_MAX) : t
  );

  if (!tightenedSuggestions.some((t) => t.toLocaleLowerCase(locale) === primaryTitle.toLocaleLowerCase(locale))) {
    tightenedSuggestions.unshift(primaryTitle);
  }
  while (tightenedSuggestions.length < 3) {
    const suffixVariant = isEn
      ? tightenedSuggestions.length === 1
        ? tightenYouTubeTitle(`${primaryTitle} — Key Moments`, YOUTUBE_IDEAL_TITLE_MAX)
        : tightenYouTubeTitle(`${primaryTitle} | Summary`, YOUTUBE_IDEAL_TITLE_MAX)
      : tightenedSuggestions.length === 1
        ? tightenYouTubeTitle(`${primaryTitle} — Öne Çıkan Anlar`, YOUTUBE_IDEAL_TITLE_MAX)
        : tightenYouTubeTitle(`${primaryTitle} | Özet`, YOUTUBE_IDEAL_TITLE_MAX);
    if (!tightenedSuggestions.includes(suffixVariant)) {
      tightenedSuggestions.push(suffixVariant);
    } else {
      break;
    }
  }

  const finalSuggestions = tightenedSuggestions.slice(0, 3);
  const scoredStrategies: YouTubeTitleStrategyEntry[] = (pkg.titleStrategies || []).map((st, idx) => {
    const candidateTitle = finalSuggestions[idx] || (st.title.length > YOUTUBE_TITLE_HARD_SOFT_CAP ? tightenYouTubeTitle(st.title, YOUTUBE_IDEAL_TITLE_MAX) : st.title);
    const sc = scoreYouTubeTitleLength(candidateTitle);
    return {
      ...st,
      title: candidateTitle,
      score: sc.score,
      lengthStatus: sc.status,
    };
  });

  // Strip prompt-command & media-filename leaks from description while keeping chapters intact
  const descSections = (sanitized.description || '').split('\n\n');
  const firstDesc = sanitizeMediaFilenameLeak(descSections[0] || '', mediaFilenames, {
    fallback: '',
  });
  const cleanedIntro = stripPromptCommandSentences(firstDesc, userPrompt, {
    transcriptText,
    allowedRequiredWords: rulebook?.requiredWords,
  });
  const finalIntro =
    cleanedIntro.length >= 8
      ? cleanedIntro
      : isEn
        ? `${primaryTitle} — watch the key highlights and step-by-step breakdown in this video.`
        : `${primaryTitle} — videodaki öne çıkan bölümleri ve kilit anları izleyebilirsiniz.`;
  const cleanDescription = sanitizeYouTubeDescription(
    [
      finalIntro,
      ...descSections
        .slice(1)
        .map((sec) => sanitizeMediaFilenameLeak(sec, mediaFilenames, { fallback: sec })),
    ]
      .filter(Boolean)
      .join('\n\n')
  );

  const safeTags = sanitizeYouTubeTags(
    (sanitized.tags || [])
      .map((tag) => sanitizeMediaFilenameLeak(tag, mediaFilenames, { fallback: '' }))
      .filter(
        (tag) =>
          tag.length >= 2 &&
          !containsMediaFilenameLeak(tag, mediaFilenames) &&
          !isPromptCommandOrLeak(tag, userPrompt, {
            transcriptText,
            allowedRequiredWords: rulebook?.requiredWords,
          })
      )
  );

  const categoryId: YouTubeCategoryId =
    pkg.categoryId ||
    suggestYouTubeCategoryId({
      title: primaryTitle,
      description: cleanDescription,
      prompt: userPrompt,
    });

  const pinnedCommentDraft = pkg.pinnedCommentDraft
    ? sanitizePromptLeak({
        candidate: pkg.pinnedCommentDraft,
        userPrompt,
        rulebook,
        transcriptText,
        maxLen: 220,
        defaultFallback: isEn
          ? 'Which moment stood out most to you? Share your thoughts and rate this video out of 10 in the comments!'
          : 'Videoda en çok dikkatini çeken an hangisiydi? Düşünceni ve 10 üzerinden puanını yorumlarda paylaş!',
        kind: 'youtube_desc',
        mediaFilenames,
      })
    : buildPinnedCommentDraft({
        title: primaryTitle,
        transcriptSummary: transcriptText,
        rulebook,
        userPrompt,
        categoryId,
        outputLanguage,
      });

  const rawPlanB =
    pkg.planB ||
    buildYouTubePlanB({
      primaryTitle,
      titleStrategies: scoredStrategies,
      topic: chapterTitles[0] || primaryTitle,
      outputLanguage,
    });
  const planB: YouTubePlanB = {
    ...rawPlanB,
    backupTitle: sanitizeMediaFilenameLeak(rawPlanB.backupTitle, mediaFilenames, {
      fallback: primaryTitle,
      maxLen: YOUTUBE_MAX_TITLE_LENGTH,
    }),
    backupCoverText: sanitizeMediaFilenameLeak(rawPlanB.backupCoverText, mediaFilenames, {
      fallback: isEn ? 'KEY MOMENT' : 'ÖNE ÇIKAN',
      maxLen: 36,
    }),
  };

  return {
    ...pkg,
    title: primaryTitle,
    titleScore: scoreYouTubeTitleLength(primaryTitle).score,
    titleSuggestions: finalSuggestions,
    titleStrategies: scoredStrategies.length > 0 ? scoredStrategies : pkg.titleStrategies,
    description: cleanDescription,
    tags: safeTags,
    chapters: sanitized.chapters,
    categoryId,
    containsSyntheticMedia: Boolean(pkg.containsSyntheticMedia),
    pinnedCommentDraft,
    planB,
  };
}

const TURKISH_STOPWORDS = new Set([
  've', 'ile', 'bir', 'bu', 'şu', 'o', 'da', 'de', 'ki', 'mi', 'mı', 'mu', 'mü',
  'için', 'gibi', 'çok', 'daha', 'en', 'olan', 'olarak', 'ama', 'fakat', 'ya',
  'veya', 'her', 'tüm', 'ben', 'sen', 'biz', 'siz', 'onlar', 'kadar', 'sonra',
  'önce', 'bunu', 'şunu', 'böyle', 'nasıl', 'neden', 'ne', 'var', 'yok', 'video',
  'yap', 'hazırla', 'oluştur', 'kurgu', 'olsun', 'ekle', 'koy',
]);

function extractTopicKeywords(text: string): string[] {
  const words = (text || '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);

  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of words) {
    const lower = w.toLocaleLowerCase('tr-TR');
    if (TURKISH_STOPWORDS.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    out.push(w);
    if (out.length >= 10) break;
  }
  return out;
}

/**
 * Extracts a concise clean transcript summary from subtitle segments or raw text
 * so YouTube metadata can be built strictly from scene plan + transcript without exporting video.
 */
export function extractTranscriptSummaryForYouTube(
  subtitles?: SubtitleSegment[],
  transcriptText?: string,
  maxLen = 320
): string {
  const fromSubs =
    Array.isArray(subtitles) && subtitles.length > 0
      ? subtitles
          .map((seg) =>
            Array.isArray(seg.words) ? seg.words.map((w) => w.text).join(' ').trim() : ''
          )
          .filter(Boolean)
          .join(' ')
      : '';
  const combined = (fromSubs || transcriptText || '').replace(/\s+/g, ' ').trim();
  if (!combined) return '';
  if (combined.length <= maxLen) return combined;
  const slice = combined.slice(0, maxLen).trim();
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace >= Math.floor(maxLen * 0.6) ? slice.slice(0, lastSpace) : slice)
    .replace(/[,:;\-]+$/, '')
    .trim();
}

/**
 * Pure offline/local clean YouTube package generator (zero network calls, no video export required).
 * Builds title, description, tags, and chapters strictly from scene plan and transcript/prompt.
 */
export function buildLocalYouTubePackageDraft(params: {
  scenes: Scene[];
  subtitles?: SubtitleSegment[];
  transcriptText?: string;
  prompt?: string;
  projectName?: string;
  format?: VideoFormat;
  outputLanguage?: OutputLanguage;
  visibility?: YouTubeVisibility;
  scheduledLocalIso?: string;
  rulebook?: PromptRulebook;
  stockAttributions?: StockMediaAttribution[];
}): YouTubePackageDraft {
  const isEn = params.outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const chapters = computeTimelineChapters(params.scenes, params.rulebook, params.outputLanguage);
  const transcriptSummary = extractTranscriptSummaryForYouTube(
    params.subtitles,
    params.transcriptText,
    260
  );
  const cleanSceneTitles = params.scenes
    .map((s) => (s.title || '').trim())
    .filter((t) => t.length >= 2 && !isPromptCommandOrLeak(t, params.prompt, { transcriptText: transcriptSummary }));
  const firstSceneTitle = cleanSceneTitles[0] || '';
  const cleanProjectName =
    params.projectName &&
    !/^(?:projem|my project)\s*\d*$/i.test(params.projectName.trim()) &&
    !isPromptCommandOrLeak(params.projectName, params.prompt, { transcriptText: transcriptSummary })
      ? params.projectName.trim()
      : '';

  const baseTopic = sanitizePromptLeak({
    candidate: sanitizeWithRulebookDeep(
      firstSceneTitle || cleanProjectName || params.rulebook?.mainTopic || '',
      params.rulebook
    ),
    userPrompt: params.prompt,
    rulebook: params.rulebook,
    transcriptText: transcriptSummary,
    fallbacks: [firstSceneTitle, cleanProjectName, ...cleanSceneTitles],
    maxLen: 62,
    defaultFallback: isEn ? 'Featured Video' : 'Öne Çıkan Video',
    kind: 'youtube_title',
  });

  const shortTopic = baseTopic.replace(/\s+/g, ' ').trim().slice(0, 56);
  const isShorts = params.format === '9:16';

  // Strategy 1: Curiosity-driven
  const curiosityTitle = tightenYouTubeTitle(
    isEn
      ? /\?$/.test(shortTopic)
        ? shortTopic
        : /(?:how|why|who|what|did|can|will)\b/i.test(shortTopic)
          ? `${shortTopic}?`
          : `How Did ${shortTopic} Actually Turn Out?`
      : /\?$/.test(shortTopic)
        ? shortTopic
        : /(?:nasıl|neden|kim|ne\s+oldu|mı|mi|mu|mü)\b/i.test(shortTopic)
          ? `${shortTopic}?`
          : `${shortTopic} Nasıl Sonuçlandı?`,
    YOUTUBE_IDEAL_TITLE_MAX
  );
  // Strategy 2: Clear outcome / value-focused
  const valueTitle = tightenYouTubeTitle(
    isEn
      ? isShorts
        ? `${shortTopic} — Quick Breakdown #Shorts`
        : cleanSceneTitles.length >= 2
          ? `${shortTopic}: Step-by-Step Clear Result`
          : `${shortTopic} — Key Details and Outcome`
      : isShorts
        ? `${shortTopic} — Hızlı Özet #Shorts`
        : cleanSceneTitles.length >= 2
          ? `${shortTopic}: Adım Adım Net Sonuç`
          : `${shortTopic} — Kilit Detaylar ve Sonuç`,
    YOUTUBE_IDEAL_TITLE_MAX
  );
  // Strategy 3: Story / event-focused
  const secondTopic = cleanSceneTitles.find(
    (t) => t.toLocaleLowerCase(locale) !== shortTopic.toLocaleLowerCase(locale)
  );
  const storyTitle = tightenYouTubeTitle(
    isEn
      ? secondTopic
        ? `${shortTopic} and ${secondTopic.slice(0, 32)}`
        : `${shortTopic}: The Complete Story`
      : secondTopic
        ? `${shortTopic} ve ${secondTopic.slice(0, 32)}`
        : `${shortTopic}: Baştan Sona Süreç`,
    YOUTUBE_IDEAL_TITLE_MAX
  );

  const rawSuggestions = Array.from(new Set([curiosityTitle, valueTitle, storyTitle])).slice(0, 3);
  const titleSourceText = `${shortTopic} ${transcriptSummary} ${cleanSceneTitles.join(' ')}`.trim();
  const scoredTitles = scoreTitleOrThumbnailCandidates({
    candidates: rawSuggestions,
    sourceText: titleSourceText,
    kind: 'title',
    outputLanguage: params.outputLanguage,
  });
  const rankedSuggestions =
    scoredTitles.accepted.length > 0
      ? scoredTitles.accepted.map((c) => c.text)
      : rawSuggestions;
  const scoreMap = new Map(scoredTitles.accepted.map((c) => [c.text, c.totalScore]));
  const suggestions = rankedSuggestions.slice(0, 3);
  const titleStrategies: YouTubeTitleStrategyEntry[] = [
    {
      strategy: 'curiosity',
      label: isEn ? 'Curiosity' : 'Merak',
      title: suggestions[0] || curiosityTitle,
      score: scoreMap.get(suggestions[0] || curiosityTitle) ?? scoreYouTubeTitleLength(suggestions[0] || curiosityTitle).score,
      lengthStatus: scoreYouTubeTitleLength(suggestions[0] || curiosityTitle).status,
    },
    {
      strategy: 'value',
      label: isEn ? 'Outcome/Value' : 'Sonuç/Fayda',
      title: suggestions[1] || valueTitle,
      score: scoreMap.get(suggestions[1] || valueTitle) ?? scoreYouTubeTitleLength(suggestions[1] || valueTitle).score,
      lengthStatus: scoreYouTubeTitleLength(suggestions[1] || valueTitle).status,
    },
    {
      strategy: 'story',
      label: isEn ? 'Story' : 'Hikâye',
      title: suggestions[2] || storyTitle,
      score: scoreMap.get(suggestions[2] || storyTitle) ?? scoreYouTubeTitleLength(suggestions[2] || storyTitle).score,
      lengthStatus: scoreYouTubeTitleLength(suggestions[2] || storyTitle).status,
    },
  ];

  // CRITICAL: NEVER dump raw params.prompt into YouTube description! Use real transcript or scene summaries.
  const topicKeywords = extractTopicKeywords(
    `${shortTopic} ${transcriptSummary} ${cleanSceneTitles.join(' ')}`
  );
  const introLine = buildSeoDescriptionFirstLines({
    topic: shortTopic,
    transcriptSummary,
    sceneTitles: cleanSceneTitles,
    keywords: topicKeywords,
    rulebook: params.rulebook,
    userPrompt: params.prompt,
    outputLanguage: params.outputLanguage,
  });

  const chapterBlock = formatChaptersBlock(chapters);
  const attributionBlock = formatStockAttributionBlock(
    params.stockAttributions,
    params.outputLanguage
  );
  const descParts = [introLine];
  if (chapterBlock) {
    descParts.push(`${isEn ? 'Chapters' : 'Bölümler'}:\n${chapterBlock}`);
  }
  if (attributionBlock) {
    const joined = descParts.join('\n\n');
    if (joined.length + attributionBlock.length + 2 <= YOUTUBE_MAX_DESCRIPTION_LENGTH) {
      descParts.push(attributionBlock);
    }
  }

  const rawKeywords = [
    ...topicKeywords,
    ...(params.rulebook?.domainTerms || []).filter(
      (t) => !isPromptCommandOrLeak(t, params.prompt, { transcriptText: transcriptSummary })
    ),
    ...(isEn
      ? isShorts
        ? ['shorts', 'quick video']
        : ['english', 'new video']
      : isShorts
        ? ['shorts', 'kısa video']
        : ['türkçe', 'yeni video']),
  ];

  const categoryId = suggestYouTubeCategoryId({
    title: suggestions[0],
    description: introLine,
    scenes: params.scenes,
    prompt: params.prompt,
  });
  const pinnedCommentDraft = buildPinnedCommentDraft({
    title: suggestions[0],
    topic: shortTopic,
    transcriptSummary,
    rulebook: params.rulebook,
    userPrompt: params.prompt,
    categoryId,
    outputLanguage: params.outputLanguage,
  });
  const planB = buildYouTubePlanB({
    primaryTitle: suggestions[0],
    titleStrategies,
    topic: shortTopic,
    outputLanguage: params.outputLanguage,
  });

  return sanitizeYouTubePackage(
    {
      title: suggestions[0],
      titleSuggestions: suggestions,
      titleStrategies,
      description: descParts.join('\n\n'),
      tags: rawKeywords,
      chapters,
      visibility: params.visibility ?? 'private',
      scheduledLocalIso: params.scheduledLocalIso || buildDefaultScheduledLocalIso(),
      source: 'local',
      categoryId,
      containsSyntheticMedia: false,
      pinnedCommentDraft,
      planB,
      titleScore: scoreYouTubeTitleLength(suggestions[0]).score,
    },
    params.rulebook,
    params.prompt,
    transcriptSummary,
    params.outputLanguage
  );
}

export interface YouTubeApprovedFlowDeps<
  TExport,
  TIntegrity extends { valid: boolean; message: string },
  TUpload,
> {
  approved: boolean;
  preExported?: TExport;
  onExport?: () => Promise<TExport>;
  onVerify: (exported: TExport) => Promise<TIntegrity>;
  onUpload: (exported: TExport, integrity: TIntegrity) => Promise<TUpload>;
}

export type YouTubeApprovedFlowResult<TExport, TIntegrity, TUpload> =
  | { status: 'cancelled' }
  | { status: 'integrity_failed'; exported: TExport; integrity: TIntegrity }
  | { status: 'uploaded'; exported: TExport; integrity: TIntegrity; upload: TUpload };

/**
 * Enforces explicit user approval before any YouTube upload starts:
 * - Without `approved === true`, neither pre-export reuse, export, verification, nor upload runs.
 * - Supports pre-exported assets (exported during review prep) by always running fresh integrity
 *   verification (`onVerify`) right before `onUpload`.
 * - Preserves full `onExport -> onVerify -> onUpload` sequence when `preExported` is omitted.
 */
export async function runApprovedYouTubeFlow<
  TExport,
  TIntegrity extends { valid: boolean; message: string },
  TUpload,
>(
  deps: YouTubeApprovedFlowDeps<TExport, TIntegrity, TUpload>
): Promise<YouTubeApprovedFlowResult<TExport, TIntegrity, TUpload>> {
  if (!deps.approved) {
    return { status: 'cancelled' };
  }
  const exported =
    deps.preExported !== undefined
      ? deps.preExported
      : deps.onExport
        ? await deps.onExport()
        : undefined;
  if (exported === undefined) {
    return { status: 'cancelled' };
  }
  const integrity = await deps.onVerify(exported);
  if (!integrity.valid) {
    return { status: 'integrity_failed', exported, integrity };
  }
  const upload = await deps.onUpload(exported, integrity);
  return { status: 'uploaded', exported, integrity, upload };
}

/**
 * Builds a punchy 2-3 word cover headline that does NOT verbatim-copy the YouTube video title.
 */
function buildDistinctThumbnailHeadline(params: {
  titleHint?: string;
  cleanSceneTitles: string[];
  projectName?: string;
  prompt?: string;
  rulebook?: PromptRulebook;
  outputLanguage?: OutputLanguage;
}): string {
  const isEn = params.outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const youtubeTitleLower = (params.titleHint || '').trim().toLocaleLowerCase(locale);
  const fillerSet = new Set([
    ...Array.from(TURKISH_STOPWORDS),
    'tüm', 'detaylar', 'bilmen', 'gerekenler', 'baştan', 'sona', 'süreç',
    'adım', 'özet', 'sonuç', 'nasıl', 'sonuçlandı', 'shorts', '#shorts',
    'the', 'and', 'for', 'with', 'from', 'that', 'this', 'how', 'why', 'what',
    'guide', 'review', 'complete', 'story', 'step', 'clear', 'result', 'outcome',
  ]);

  // Prefer crisp scene keywords / subtopics / distinct words from titleHint rather than repeating full title
  const candidates = [
    ...(params.rulebook?.requiredWords || []),
    ...(params.rulebook?.subtopics || []),
    ...params.cleanSceneTitles,
    params.projectName || '',
    params.titleHint || '',
  ];

  let picked = '';
  for (const raw of candidates) {
    if (!raw) continue;
    const cleaned = sanitizePromptLeak({
      candidate: sanitizeWithRulebookDeep(raw, params.rulebook),
      userPrompt: params.prompt,
      rulebook: params.rulebook,
      defaultFallback: '',
      maxLen: 44,
      kind: 'thumbnail',
    });
    if (!cleaned || cleaned.length < 2) continue;
    const words = cleaned
      .replace(/[^\p{L}\p{N}\s?!#]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !fillerSet.has(w.toLocaleLowerCase(locale)));
    if (words.length === 0) continue;
    const twoOrThree = words.slice(0, 3).join(' ');
    if (
      twoOrThree.length >= 3 &&
      twoOrThree.toLocaleLowerCase(locale) !== youtubeTitleLower
    ) {
      picked = twoOrThree;
      break;
    }
  }

  if (!picked && params.titleHint) {
    const words = params.titleHint
      .replace(/[^\p{L}\p{N}\s?!#]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !fillerSet.has(w.toLocaleLowerCase(locale)));
    if (words.length >= 2) {
      picked = words.slice(0, 2).join(' ');
    } else if (words.length === 1) {
      picked = isEn ? `${words[0]} MOMENTS` : `${words[0]} ANLARI`;
    }
  }

  // Prefer 3 scored complementary 2-4 word candidates built from verified content before fallback
  const scoredThumb = buildAndScoreThumbnailCandidates({
    sourceText: `${params.cleanSceneTitles.join(' ')} ${(params.rulebook?.subtopics || []).join(' ')}`,
    youtubeTitle: params.titleHint,
    sceneTitles: params.cleanSceneTitles,
    subtopics: params.rulebook?.subtopics,
    outputLanguage: params.outputLanguage,
  });
  if (scoredThumb.candidates.length > 0 && scoredThumb.bestText.length >= 3) {
    return sanitizeThumbnailText(scoredThumb.bestText, 28);
  }

  return sanitizeThumbnailText(picked || (isEn ? 'KEY MOMENT' : 'KİLİT AN'), 28);
}

/**
 * Selects the best template from the 20 clean viral full-screen thumbnail templates
 * based on available visual count and narrative context. Never applies filters to media.
 */
export function pickBestThumbnailTemplateForVideo(params: {
  scenes: Scene[];
  mediaItems: MediaItem[];
  prompt?: string;
  projectName?: string;
  titleHint?: string;
  rulebook?: PromptRulebook;
  outputLanguage?: OutputLanguage;
}): {
  template: ThumbnailTemplateSpec;
  templateReason: string;
  draft: ThumbnailDraftState;
  videoFramesNeeded: Array<{
    slotId: string;
    media: MediaItem;
    seekTimeSec: number;
    candidateSeekTimesSec: number[];
  }>;
} {
  const isEn = params.outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const usableVisuals = params.mediaItems.filter(
    (m) => (m.kind === 'image' || m.kind === 'video') && Boolean(m.url)
  );
  // Prefer crisp HD images first so thumbnails never pick low-res thumbnails when better photos exist
  const imageItems = usableVisuals
    .filter((m) => m.kind === 'image')
    .sort((a, b) => ((b.width ?? 1280) * (b.height ?? 720)) - ((a.width ?? 1280) * (a.height ?? 720)));
  const videoItems = usableVisuals.filter((m) => m.kind === 'video');
  const cleanSceneTitles = params.scenes
    .map((s) => (s.title || '').trim())
    .filter((t) => t.length >= 2 && !isPromptCommandOrLeak(t, params.prompt));
  const combinedText = `${params.titleHint || ''} ${params.prompt || ''} ${cleanSceneTitles.join(' ')}`.toLocaleLowerCase(locale);

  let chosenId: ThumbnailLayoutId = 'tl_two_line_yellow';
  let templateReason = isEn
    ? 'Selected Two-Line Yellow Accent for clean readability and top-left safe headline placement.'
    : 'Temiz okunabilirlik ve sol üst güvenli başlık yerleşimi için Çift Satır Sarı Vurgu seçildi.';

  const hasVsIntent = /\bvs\b|karşı|kıyas|fark|hangisi|mı\s+yoksa|versus|compare/i.test(combinedText);
  const hasQuestionIntent = /\?|nasıl|neden|mi\b|mı\b|mu\b|mü\b|\bhow\b|\bwhy\b/i.test(combinedText);
  const hasNumberIntent = /\b\d+\b|top\s+\d+|en\s+iyi|\bbest\b/i.test(combinedText);
  const hasPartIntent = /part\s*\d+|bölüm\s*\d+|seri|yeni|güncelleme|episode|update/i.test(combinedText);
  const hasMysteryIntent = /gizem|sır|şok|inanılmaz|beklemediğim|asla|secret|mystery|unexpected/i.test(combinedText);
  const hasTechIntent = /kod|devlog|arayüz|uygulama|sistem|yapay\s+zek|ai\b|rehber|code|app|tutorial|guide/i.test(combinedText);

  if (usableVisuals.length >= 3 && !hasVsIntent) {
    chosenId = 'collage_triple_clean';
    templateReason = isEn
      ? 'Selected Triple Collage to summarize the story across 3 visual moments.'
      : 'Projede 3 farklı görsel/kesit bulunduğu için hikâyeyi özetleyen Üçlü Kolaj seçildi.';
  } else if (usableVisuals.length >= 2 && hasVsIntent) {
    chosenId = 'top_yellow_banner_vs';
    templateReason = isEn
      ? 'Selected Top Banner VS to contrast two visuals side by side.'
      : 'Karşılaştırma/kıyas teması nedeniyle iki görseli ayıran Üst Sarı Bantlı VS seçildi.';
  } else if (usableVisuals.length >= 2) {
    chosenId = 'split_diagonal_glow';
    templateReason = isEn
      ? 'Selected Diagonal Split to pair two strong frames with sharp contrast.'
      : 'Birden fazla güçlü sahneyi yüksek kontrastla yan yana koymak için Çapraz Bölünmüş seçildi.';
  } else if (hasQuestionIntent) {
    chosenId = 'tl_question_hero';
    templateReason = isEn
      ? 'Selected Top-Left Question Hero to match the curiosity hook.'
      : 'Başlıkta merak/soru vurgusu bulunduğu için Sol Üst Soru Kahramanı şablonu seçildi.';
  } else if (hasNumberIntent) {
    chosenId = 'tr_logo_tilt_number';
    templateReason = isEn
      ? 'Selected Big Number Accent to highlight numeric rankings or stats.'
      : 'Sayısal veri/sıralama içerdiği için Sağ Üst Büyük Rakam vurgulu şablon seçildi.';
  } else if (hasPartIntent) {
    chosenId = 'bl_title_tilted_tag';
    templateReason = isEn
      ? 'Selected Tilted Tag Bottom-Left for episode/series continuity.'
      : 'Bölüm/seri devamlılığı için Eğik Etiketli Sol Alt şablonu seçildi.';
  } else if (hasMysteryIntent) {
    chosenId = 'bl_single_word_mystery';
    templateReason = isEn
      ? 'Selected Single Word Mystery to amplify curiosity.'
      : 'Tek güçlü gizem kelimesiyle merakı artırmak için Tek Kelime Gizem şablonu seçildi.';
  } else if (hasTechIntent) {
    chosenId = 'left_char_right_screen';
    templateReason = isEn
      ? 'Selected Screen & Focus layout to highlight UI/devlog content.'
      : 'Arayüz/geliştirme vurgusu için Ekran & Odak düzeni seçildi.';
  }

  const template = getThumbnailTemplateById(chosenId) || THUMBNAIL_TEMPLATES[0];
  const draft = createInitialThumbnailDraft({ templateId: template.id });

  // Build crisp 2–3 word viral headline distinct from full YouTube title & leak-free
  const distinctHeadline = buildDistinctThumbnailHeadline({
    titleHint: params.titleHint,
    cleanSceneTitles,
    projectName: params.projectName,
    prompt: params.prompt,
    rulebook: params.rulebook,
    outputLanguage: params.outputLanguage,
  });
  const split = splitHeadlineForDualColor(distinctHeadline);
  draft.title = split.primary || (isEn ? 'KEY' : 'KİLİT');
  draft.accentText = split.accent || (isEn ? 'POINT' : 'NOKTA');

  // High-contrast readable accent color tailored to video mood
  if (hasVsIntent || /aksiyon|bomba|hata|tehlike|error|danger/.test(combinedText)) {
    draft.accentColor = '#EF4444';
  } else if (hasTechIntent) {
    draft.accentColor = '#22D3EE';
  } else if (/kazan|başarı|bitti|çözüm|sonuç|win|fix|solved/.test(combinedText)) {
    draft.accentColor = '#10B981';
  } else if (!draft.accentColor) {
    draft.accentColor = '#FACC15';
  }

  if (template.supportsTag) {
    const partMatch = combinedText.match(/part\s*\d+|bölüm\s*\d+/i);
    draft.tag = partMatch
      ? partMatch[0].toLocaleUpperCase(locale).slice(0, 12)
      : isEn
        ? 'SPECIAL'
        : 'ÖZEL';
  }
  if (template.supportsNumber) {
    const numMatch = combinedText.match(/\b(\d{1,2})\b/);
    draft.bigNumber = numMatch ? numMatch[1] : '#1';
  }

  // Assign real user media: prefer crisp images directly, record video slots for hero frame scoring
  const orderedPool: MediaItem[] = [...imageItems, ...videoItems];
  const videoFramesNeeded: Array<{
    slotId: string;
    media: MediaItem;
    seekTimeSec: number;
    candidateSeekTimesSec: number[];
  }> = [];

  template.slots.forEach((slot, idx) => {
    const chosenMedia = orderedPool[idx % Math.max(1, orderedPool.length)];
    if (!chosenMedia) return;
    if (chosenMedia.kind === 'image') {
      draft.slots[slot.id] = {
        mediaId: chosenMedia.id,
        sourceUrl: chosenMedia.url,
        sourceName: chosenMedia.name,
      };
    } else {
      const dur = Number.isFinite(chosenMedia.duration) && (chosenMedia.duration ?? 0) > 1
        ? (chosenMedia.duration as number)
        : 2;
      const clampSeek = (t: number) =>
        Math.round(Math.min(Math.max(0.35, t), Math.max(0.4, dur - 0.3)) * 100) / 100;

      // Collect scene offsets referencing this video first (important moments!), then balanced percentiles
      const sceneTimes: number[] = [];
      for (const sc of params.scenes) {
        if (sc.type === 'media' && Array.isArray(sc.mediaSlots)) {
          for (const ms of sc.mediaSlots) {
            if (ms.mediaId === chosenMedia.id && typeof ms.startOffset === 'number') {
              sceneTimes.push(clampSeek(ms.startOffset + Math.min(1.0, sc.duration * 0.35)));
            }
          }
        }
      }
      const rawCandidates = [
        ...sceneTimes,
        clampSeek(dur * 0.22),
        clampSeek(dur * 0.48),
        clampSeek(dur * 0.72),
      ];
      const candidateSeekTimesSec = Array.from(new Set(rawCandidates)).slice(0, 4);
      const seekTimeSec = candidateSeekTimesSec[0] ?? clampSeek(dur * 0.25);
      videoFramesNeeded.push({
        slotId: slot.id,
        media: chosenMedia,
        seekTimeSec,
        candidateSeekTimesSec,
      });
    }
  });

  return { template, templateReason, draft, videoFramesNeeded };
}

/**
 * Strict safety brake for optional Ultra Automation mode.
 * If ANY check fails, upload MUST stop and redirect to the Review & Confirm screen.
 */
export function evaluateUltraAutomationGate(
  input: UltraAutomationGateInput
): UltraAutomationGateResult {
  if (!input.ultraEnabled) {
    return {
      allowUpload: false,
      blockCode: 'ultra_disabled',
      blockReason: 'Ultra Otomasyon kapalı olduğu için inceleme ekranı açıldı.',
    };
  }

  if (input.criticalError && input.criticalError.trim()) {
    return {
      allowUpload: false,
      blockCode: 'critical_error',
      blockReason: `Güvenlik freni: ${input.criticalError.trim()}`,
    };
  }

  if (!input.exportSucceeded) {
    return {
      allowUpload: false,
      blockCode: 'export_failed',
      blockReason: 'Video dışa aktarma tamamlanamadığı için otomatik yükleme durduruldu.',
    };
  }

  if (!input.integrityValid) {
    const detail = input.integrityReason ? ` (${input.integrityReason})` : '';
    return {
      allowUpload: false,
      blockCode: 'integrity_failed',
      blockReason: `Güvenlik freni: Video bütünlük kontrolünden geçemedi${detail}. Bozuk veya yarım video yüklenmedi.`,
    };
  }

  if (!input.isNativeAndroid) {
    return {
      allowUpload: false,
      blockCode: 'web_not_supported',
      blockReason:
        'Doğrudan YouTube yüklemesi Android uygulamasında çalışır. Paketiniz hazır; tek tıkla kopyalayıp inceleyebilirsiniz.',
    };
  }

  if (!input.isAuthenticated) {
    return {
      allowUpload: false,
      blockCode: 'not_connected',
      blockReason: 'YouTube hesabı bağlı olmadığı için otomatik yükleme durduruldu.',
    };
  }

  if (input.tokenExpired || input.reauthRequired) {
    return {
      allowUpload: false,
      blockCode: 'auth_expired',
      blockReason: 'YouTube oturum süresi doldu. Yüklemek için lütfen tekrar giriş yapın.',
    };
  }

  const visCheck = buildYouTubeVisibilityPayload(
    input.visibility,
    input.scheduledLocalIso,
    input.nowMs
  );
  if (visCheck.ok === false) {
    return {
      allowUpload: false,
      blockCode: 'invalid_schedule',
      blockReason: `Yayın zamanlaması geçersiz: ${visCheck.error}`,
    };
  }

  return { allowUpload: true };
}

/**
 * Formats YouTube API / network / OAuth errors into clear, user-friendly Turkish messages.
 */
export function formatYouTubeErrorMessage(raw: unknown): string {
  const msg = (raw instanceof Error ? raw.message : String(raw || '')).trim();
  const lower = msg.toLocaleLowerCase('tr-TR');
  const asciiLower = msg.toLowerCase();

  if (asciiLower.includes('cancel') || lower.includes('iptal') || asciiLower.includes('aborted')) {
    return 'YouTube yüklemesi iptal edildi.';
  }
  if (
    asciiLower.includes('quotaexceeded') ||
    asciiLower.includes('daily limit') ||
    asciiLower.includes('exceeded your quota') ||
    lower.includes('kota')
  ) {
    return 'YouTube API günlük kotası doldu. Daha sonra tekrar deneyin veya paketi kopyalayıp manuel yükleyin.';
  }
  if (
    asciiLower.includes('401') ||
    asciiLower.includes('invalid_grant') ||
    asciiLower.includes('auth_expired') ||
    asciiLower.includes('unauthenticated') ||
    asciiLower.includes('reauth') ||
    lower.includes('oturum')
  ) {
    return 'YouTube oturum süresi doldu. Ayarlar > YouTube bölümünden “Tekrar Giriş Yap” deyin.';
  }
  if (
    asciiLower.includes('network') ||
    asciiLower.includes('failed to fetch') ||
    asciiLower.includes('unknownhost') ||
    asciiLower.includes('timeout') ||
    asciiLower.includes('socket') ||
    asciiLower.includes('offline')
  ) {
    return 'Bağlantı koptu veya sunucuya ulaşılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.';
  }
  if (asciiLower.includes('uploadlimitexceeded')) {
    return 'Kanalınızın günlük YouTube video yükleme sınırına ulaşıldı.';
  }
  if (asciiLower.includes('forbidden') || asciiLower.includes('insufficient')) {
    return 'YouTube hesabı gerekli yükleme veya kanal okuma iznine sahip değil. Lütfen tekrar bağlayın.';
  }
  if (asciiLower.includes('custom uri scheme')) {
    return 'Bu Android Client ID için Google Cloud Console’da “Custom URI scheme” kapalı. Giriş modunu “Android Native (Önerilen)” seçip tekrar bağlanın (özel URI ayarı gerekmez).';
  }
  if (asciiLower.includes('invalidpublishat') || asciiLower.includes('publishat')) {
    return 'Planlanmış yayın tarihi YouTube tarafından kabul edilmedi. Gelecek bir tarih seçin.';
  }

  return msg || 'YouTube işlemi sırasında beklenmeyen bir hata oluştu.';
}

export function formatVisibilityLabelTr(
  visibility: YouTubeVisibility,
  scheduledLocalIso?: string
): string {
  if (visibility === 'public') return 'Herkese Açık';
  if (visibility === 'unlisted') return 'Liste Dışı';
  if (visibility === 'scheduled') {
    if (scheduledLocalIso) {
      try {
        const d = new Date(scheduledLocalIso);
        if (Number.isFinite(d.getTime())) {
          return `Planlanmış (${new Intl.DateTimeFormat('tr-TR', {
            day: '2-digit',
            month: 'short',
            hour: '2-digit',
            minute: '2-digit',
          }).format(d)})`;
        }
      } catch {
        // ignore
      }
    }
    return 'Planlanmış';
  }
  return 'Gizli';
}

export function formatFullPackageCopyText(pkg: YouTubePackageDraft): string {
  const tagsLine = pkg.tags.join(', ');
  const catLabel = getYouTubeCategoryLabel(pkg.categoryId);
  return [
    `Başlık:\n${pkg.title}`,
    `Açıklama:\n${pkg.description}`,
    tagsLine ? `Etiketler:\n${tagsLine}` : '',
    `Kategori: ${catLabel} (${pkg.categoryId || '24'})`,
    pkg.containsSyntheticMedia ? 'Sentetik/AI İçerik: Evet (containsSyntheticMedia: true)' : '',
    pkg.pinnedCommentDraft ? `Sabitlenecek İlk Yorum:\n${pkg.pinnedCommentDraft}` : '',
    pkg.planB
      ? `B Planı (CTR Düşükse):\n- Yedek Başlık (${pkg.planB.backupStrategyLabel}): ${pkg.planB.backupTitle}\n- Yedek Kapak (${pkg.planB.backupTemplateName}): ${pkg.planB.backupCoverText}`
      : '',
    `Görünürlük: ${formatVisibilityLabelTr(pkg.visibility, pkg.scheduledLocalIso)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
