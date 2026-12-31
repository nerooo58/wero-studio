import {
  sanitizeObjectForbiddenWordsRecursive,
  sanitizeWithRulebookDeep,
} from '../aiDirector/editorialGuards';
import {
  isPromptCommandOrLeak,
  sanitizePromptLeak,
  stripPromptCommandSentences,
} from '../aiDirector/promptLeakSanitizer';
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
import { MediaItem, Scene, StockMediaAttribution, VideoFormat } from '../types';
import {
  UltraAutomationGateInput,
  UltraAutomationGateResult,
  YOUTUBE_MAX_DESCRIPTION_LENGTH,
  YOUTUBE_MAX_TAGS_COUNT,
  YOUTUBE_MAX_TAGS_TOTAL_LENGTH,
  YOUTUBE_MAX_TAG_LENGTH,
  YOUTUBE_MAX_TITLE_LENGTH,
  YouTubeChapterEntry,
  YouTubePackageDraft,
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
  rulebook?: PromptRulebook
): YouTubeChapterEntry[] {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return [{ startSec: 0, timestamp: '0:00', label: 'Giriş' }];
  }

  const timings = buildSceneTimings(scenes);
  const entries: YouTubeChapterEntry[] = [];
  const minGapSec = timings.length > 3 ? 6 : 2;

  for (let i = 0; i < timings.length; i += 1) {
    const t = timings[i];
    const startSec = i === 0 ? 0 : Math.floor(t.start);
    const rawTitle = sanitizeWithRulebookDeep(
      t.scene.title || (t.scene.type === 'cta' ? 'Kapanış' : ''),
      rulebook
    );
    const defaultLabel =
      i === 0
        ? 'Giriş'
        : t.scene.type === 'cta'
          ? 'Kapanış'
          : `Bölüm ${entries.length + 1}`;
    const label = cleanChapterLabel(rawTitle, defaultLabel);

    if (entries.length === 0) {
      entries.push({ startSec: 0, timestamp: '0:00', label });
      continue;
    }

    const prev = entries[entries.length - 1];
    if (startSec - prev.startSec < minGapSec) continue;
    if (prev.label.toLocaleLowerCase('tr-TR') === label.toLocaleLowerCase('tr-TR')) continue;

    entries.push({
      startSec,
      timestamp: formatChapterTimestamp(startSec),
      label,
    });
  }

  return entries.length > 0
    ? entries
    : [{ startSec: 0, timestamp: '0:00', label: 'Giriş' }];
}

export function formatChaptersBlock(chapters: YouTubeChapterEntry[]): string {
  if (!chapters.length) return '';
  return chapters.map((c) => `${c.timestamp} ${c.label}`).join('\n');
}

/**
 * Formats a concise royalty-free stock credit block for YouTube descriptions (Zero Mod).
 */
export function formatStockAttributionBlock(
  attributions?: StockMediaAttribution[]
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
      const providerName = a.provider === 'pexels' ? 'Pexels' : 'Pixabay';
      const author = (a.author || providerName).replace(/\s+/g, ' ').trim();
      return `- ${author} (${providerName})`;
    });
  return lines.length > 0 ? `Görsel Kaynaklar:\n${lines.join('\n')}` : '';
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
  transcriptText?: string
): YouTubePackageDraft {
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
        defaultFallback: 'Öne Çıkan Video Özeti',
        kind: 'youtube_title',
      }),
      'Öne Çıkan Video Özeti'
    );

  const cleanSuggestions = Array.from(
    new Set(
      (sanitized.titleSuggestions || [])
        .map((t) => sanitizeYouTubeTitle(t, ''))
        .filter(
          (t) =>
            t.length >= 2 &&
            !isPromptCommandOrLeak(t, userPrompt, {
              transcriptText,
              allowedRequiredWords: rulebook?.requiredWords,
            })
        )
    )
  ).slice(0, 3);

  const primaryTitle = safeTitle(
    sanitized.title || cleanSuggestions[0] || chapterTitles[0] || 'Öne Çıkan Video Özeti'
  );

  if (!cleanSuggestions.some((t) => t.toLocaleLowerCase('tr-TR') === primaryTitle.toLocaleLowerCase('tr-TR'))) {
    cleanSuggestions.unshift(primaryTitle);
  }
  while (cleanSuggestions.length < 3) {
    const suffixVariant =
      cleanSuggestions.length === 1
        ? sanitizeYouTubeTitle(`${primaryTitle} — Öne Çıkan Anlar`)
        : sanitizeYouTubeTitle(`${primaryTitle} | Özet`);
    if (!cleanSuggestions.includes(suffixVariant)) {
      cleanSuggestions.push(suffixVariant);
    } else {
      break;
    }
  }

  // Strip prompt-command intro lines from description while keeping chapters intact
  const descSections = (sanitized.description || '').split('\n\n');
  const firstDesc = descSections[0] || '';
  const cleanedIntro = stripPromptCommandSentences(firstDesc, userPrompt, {
    transcriptText,
    allowedRequiredWords: rulebook?.requiredWords,
  });
  const finalIntro =
    cleanedIntro.length >= 8
      ? cleanedIntro
      : `${primaryTitle} — videodaki öne çıkan bölümleri ve kilit anları izleyebilirsiniz.`;
  const cleanDescription = sanitizeYouTubeDescription(
    [finalIntro, ...descSections.slice(1)].filter(Boolean).join('\n\n')
  );

  const safeTags = sanitizeYouTubeTags(
    (sanitized.tags || []).filter(
      (tag) =>
        !isPromptCommandOrLeak(tag, userPrompt, {
          transcriptText,
          allowedRequiredWords: rulebook?.requiredWords,
        })
    )
  );

  return {
    ...pkg,
    title: primaryTitle,
    titleSuggestions: cleanSuggestions.slice(0, 3),
    description: cleanDescription,
    tags: safeTags,
    chapters: sanitized.chapters,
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
  visibility?: YouTubeVisibility;
  scheduledLocalIso?: string;
  rulebook?: PromptRulebook;
  stockAttributions?: StockMediaAttribution[];
}): YouTubePackageDraft {
  const chapters = computeTimelineChapters(params.scenes, params.rulebook);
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
    !/^projem\s*\d*$/i.test(params.projectName.trim()) &&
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
    defaultFallback: 'Öne Çıkan Video',
    kind: 'youtube_title',
  });

  const shortTopic = baseTopic.replace(/\s+/g, ' ').trim().slice(0, 56);
  const isShorts = params.format === '9:16';

  // Strategy 1: Curiosity-driven (Merak uyandıran)
  const curiosityTitle = sanitizeYouTubeTitle(
    /\?$/.test(shortTopic)
      ? shortTopic
      : /(?:nasıl|neden|kim|ne\s+oldu|mı|mi|mu|mü)\b/i.test(shortTopic)
        ? `${shortTopic}?`
        : `${shortTopic} Nasıl Sonuçlandı?`
  );
  // Strategy 2: Clear outcome / value-focused (Net sonuç / fayda)
  const valueTitle = sanitizeYouTubeTitle(
    isShorts
      ? `${shortTopic} — Hızlı Özet #Shorts`
      : cleanSceneTitles.length >= 2
        ? `${shortTopic}: Adım Adım Net Sonuç`
        : `${shortTopic} — Kilit Detaylar ve Sonuç`
  );
  // Strategy 3: Story / event-focused (Hikâye / olay)
  const secondTopic = cleanSceneTitles.find(
    (t) => t.toLocaleLowerCase('tr-TR') !== shortTopic.toLocaleLowerCase('tr-TR')
  );
  const storyTitle = sanitizeYouTubeTitle(
    secondTopic
      ? `${shortTopic} ve ${secondTopic.slice(0, 32)}`
      : `${shortTopic}: Baştan Sona Süreç`
  );

  const suggestions = Array.from(new Set([curiosityTitle, valueTitle, storyTitle])).slice(0, 3);
  const titleStrategies: YouTubePackageDraft['titleStrategies'] = [
    { strategy: 'curiosity', label: 'Merak', title: suggestions[0] || curiosityTitle },
    { strategy: 'value', label: 'Sonuç/Fayda', title: suggestions[1] || valueTitle },
    { strategy: 'story', label: 'Hikâye', title: suggestions[2] || storyTitle },
  ];

  // CRITICAL: NEVER dump raw params.prompt into YouTube description! Use real transcript or scene summaries.
  const scenesSummaryText =
    cleanSceneTitles.length >= 2
      ? `${cleanSceneTitles.slice(0, 3).join(', ')} bölümlerini içeren akıcı kurgu.`
      : '';
  const rawIntro =
    transcriptSummary ||
    scenesSummaryText ||
    `${shortTopic} — videoda öne çıkan sahneleri ve kilit anları bir arada izleyebilirsiniz.`;
  const introLine = sanitizeWithRulebookDeep(rawIntro, params.rulebook).slice(0, 260);

  const chapterBlock = formatChaptersBlock(chapters);
  const attributionBlock = formatStockAttributionBlock(params.stockAttributions);
  const descParts = [introLine];
  if (chapterBlock) {
    descParts.push(`Bölümler:\n${chapterBlock}`);
  }
  if (attributionBlock) {
    const joined = descParts.join('\n\n');
    if (joined.length + attributionBlock.length + 2 <= YOUTUBE_MAX_DESCRIPTION_LENGTH) {
      descParts.push(attributionBlock);
    }
  }

  const rawKeywords = [
    ...extractTopicKeywords(`${shortTopic} ${transcriptSummary} ${cleanSceneTitles.join(' ')}`),
    ...(params.rulebook?.domainTerms || []).filter(
      (t) => !isPromptCommandOrLeak(t, params.prompt, { transcriptText: transcriptSummary })
    ),
    ...(isShorts ? ['shorts', 'kısa video'] : ['türkçe', 'yeni video']),
  ];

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
    },
    params.rulebook,
    params.prompt,
    transcriptSummary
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
}): string {
  const youtubeTitleLower = (params.titleHint || '').trim().toLocaleLowerCase('tr-TR');
  const fillerSet = new Set([
    ...Array.from(TURKISH_STOPWORDS),
    'tüm', 'detaylar', 'bilmen', 'gerekenler', 'baştan', 'sona', 'süreç',
    'adım', 'özet', 'sonuç', 'nasıl', 'sonuçlandı', 'shorts', '#shorts',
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
      .filter((w) => w.length >= 2 && !fillerSet.has(w.toLocaleLowerCase('tr-TR')));
    if (words.length === 0) continue;
    const twoOrThree = words.slice(0, 3).join(' ');
    if (
      twoOrThree.length >= 3 &&
      twoOrThree.toLocaleLowerCase('tr-TR') !== youtubeTitleLower
    ) {
      picked = twoOrThree;
      break;
    }
  }

  if (!picked && params.titleHint) {
    const words = params.titleHint
      .replace(/[^\p{L}\p{N}\s?!#]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !fillerSet.has(w.toLocaleLowerCase('tr-TR')));
    if (words.length >= 2) {
      picked = words.slice(0, 2).join(' ');
    } else if (words.length === 1) {
      picked = `${words[0]} ANLARI`;
    }
  }

  return sanitizeThumbnailText(picked || 'KİLİT AN', 26);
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
  const combinedText = `${params.titleHint || ''} ${params.prompt || ''} ${cleanSceneTitles.join(' ')}`.toLocaleLowerCase('tr-TR');

  let chosenId: ThumbnailLayoutId = 'tl_two_line_yellow';
  let templateReason = 'Temiz okunabilirlik ve sol üst güvenli başlık yerleşimi için Çift Satır Sarı Vurgu seçildi.';

  const hasVsIntent = /\bvs\b|karşı|kıyas|fark|hangisi|mı\s+yoksa/i.test(combinedText);
  const hasQuestionIntent = /\?|nasıl|neden|mi\b|mı\b|mu\b|mü\b/i.test(combinedText);
  const hasNumberIntent = /\b\d+\b|top\s+\d+|en\s+iyi/i.test(combinedText);
  const hasPartIntent = /part\s*\d+|bölüm\s*\d+|seri|yeni|güncelleme/i.test(combinedText);
  const hasMysteryIntent = /gizem|sır|şok|inanılmaz|beklemediğim|asla/i.test(combinedText);
  const hasTechIntent = /kod|devlog|arayüz|uygulama|sistem|yapay\s+zek|ai\b|rehber/i.test(combinedText);

  if (usableVisuals.length >= 3 && !hasVsIntent) {
    chosenId = 'collage_triple_clean';
    templateReason = 'Projede 3 farklı görsel/kesit bulunduğu için hikâyeyi özetleyen Üçlü Kolaj seçildi.';
  } else if (usableVisuals.length >= 2 && hasVsIntent) {
    chosenId = 'top_yellow_banner_vs';
    templateReason = 'Karşılaştırma/kıyas teması nedeniyle iki görseli ayıran Üst Sarı Bantlı VS seçildi.';
  } else if (usableVisuals.length >= 2) {
    chosenId = 'split_diagonal_glow';
    templateReason = 'Birden fazla güçlü sahneyi yüksek kontrastla yan yana koymak için Çapraz Bölünmüş seçildi.';
  } else if (hasQuestionIntent) {
    chosenId = 'tl_question_hero';
    templateReason = 'Başlıkta merak/soru vurgusu bulunduğu için Sol Üst Soru Kahramanı şablonu seçildi.';
  } else if (hasNumberIntent) {
    chosenId = 'tr_logo_tilt_number';
    templateReason = 'Sayısal veri/sıralama içerdiği için Sağ Üst Büyük Rakam vurgulu şablon seçildi.';
  } else if (hasPartIntent) {
    chosenId = 'bl_title_tilted_tag';
    templateReason = 'Bölüm/seri devamlılığı için Eğik Etiketli Sol Alt şablonu seçildi.';
  } else if (hasMysteryIntent) {
    chosenId = 'bl_single_word_mystery';
    templateReason = 'Tek güçlü gizem kelimesiyle merakı artırmak için Tek Kelime Gizem şablonu seçildi.';
  } else if (hasTechIntent) {
    chosenId = 'left_char_right_screen';
    templateReason = 'Arayüz/geliştirme vurgusu için Ekran & Odak düzeni seçildi.';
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
  });
  const split = splitHeadlineForDualColor(distinctHeadline);
  draft.title = split.primary || 'KİLİT';
  draft.accentText = split.accent || 'NOKTA';

  // High-contrast readable accent color tailored to video mood
  if (hasVsIntent || /aksiyon|bomba|hata|tehlike/.test(combinedText)) {
    draft.accentColor = '#EF4444';
  } else if (hasTechIntent) {
    draft.accentColor = '#22D3EE';
  } else if (/kazan|başarı|bitti|çözüm|sonuç/.test(combinedText)) {
    draft.accentColor = '#10B981';
  } else if (!draft.accentColor) {
    draft.accentColor = '#FACC15';
  }

  if (template.supportsTag) {
    const partMatch = combinedText.match(/part\s*\d+|bölüm\s*\d+/i);
    draft.tag = partMatch ? partMatch[0].toLocaleUpperCase('tr-TR').slice(0, 12) : 'ÖZEL';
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
  return [
    `Başlık:\n${pkg.title}`,
    `Açıklama:\n${pkg.description}`,
    tagsLine ? `Etiketler:\n${tagsLine}` : '',
    `Görünürlük: ${formatVisibilityLabelTr(pkg.visibility, pkg.scheduledLocalIso)}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}
