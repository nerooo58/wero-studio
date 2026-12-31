import { OutputLanguage } from '../types';
import { containsMediaFilenameLeak } from '../aiDirector/promptLeakSanitizer';

export const TITLE_THUMBNAIL_WEIGHTS = {
  accuracy: 0.35,
  specificity: 0.25,
  curiosity: 0.2,
  readability: 0.2,
} as const;

export interface WeightedCandidateBreakdown {
  accuracy: number;     // 0–100 (weight 35%)
  specificity: number;  // 0–100 (weight 25%)
  curiosity: number;    // 0–100 (weight 20%)
  readability: number;  // 0–100 (weight 20%)
}

export interface ScoredTitleOrThumbnailCandidate {
  text: string;
  kind: 'title' | 'thumbnail';
  supported: boolean;
  rejectionReason?: string;
  breakdown: WeightedCandidateBreakdown;
  totalScore: number; // 0–100 weighted sum
  wordCount: number;
  overlapWithTitle?: number; // 0–1 (thumbnail complementary check)
}

export interface ScoreCandidatesParams {
  candidates: string[];
  sourceText: string;
  kind: 'title' | 'thumbnail';
  outputLanguage?: OutputLanguage;
  /** Required for thumbnail complementary rule (avoid verbatim repeating YouTube title). */
  youtubeTitle?: string;
  mediaFilenames?: string[];
}

const TR_EN_STOPWORDS = new Set([
  've', 'ile', 'bir', 'bu', 'şu', 'su', 'da', 'de', 'ki', 'mi', 'mı', 'mu', 'mü',
  'için', 'icin', 'gibi', 'ama', 'fakat', 'ancak', 'olarak', 'daha', 'çok', 'cok',
  'en', 'her', 'ya', 'veya', 'ise', 'ne', 'var', 'yok', 'the', 'and', 'for', 'with',
  'from', 'that', 'this', 'are', 'was', 'were', 'not', 'but', 'into', 'about', 'your',
  'our', 'you', 'how', 'why', 'what', 'when', 'where', 'video', 'yeni', 'shorts',
]);

const UNSUPPORTED_PROMISE_PATTERNS: RegExp[] = [
  /%\s*100\b|100\s*%/i,
  /\b(?:garanti|kesinlikle\s+çalışan|mucize|sihirli|zengin\s+ol|hemen\s+para|sır|sırrı|şok\s+eden|inanılmaz\s+sonuç|hayatınızı\s+değiştir|asla\s+bilmediğiniz|yasaklanan|gizli\s+formül)\b/i,
  /\b(?:guaranteed|miracle|magic\s+trick|get\s+rich|instant\s+money|shocking\s+truth|life[- ]changing|banned|secret\s+formula)\b/i,
];

function tokenizeContent(text: string, locale: string): string[] {
  return (text || '')
    .toLocaleLowerCase(locale)
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !TR_EN_STOPWORDS.has(w));
}

function extractNumericTokens(text: string): string[] {
  return (text || '').match(/\d+(?:[.,]\d+)?/g) ?? [];
}

function computeTokenOverlap(aText: string, bText: string, locale: string): number {
  const aTokens = tokenizeContent(aText, locale);
  const bTokens = new Set(tokenizeContent(bText, locale));
  if (aTokens.length === 0 || bTokens.size === 0) return 0;
  let shared = 0;
  for (const tok of aTokens) {
    if (bTokens.has(tok)) shared += 1;
  }
  return shared / aTokens.length;
}

/**
 * Checks whether a title or thumbnail candidate makes claims, promises, or numbers
 * unsupported by the real source text (transcript / verified summaries / chapters).
 */
export function checkCandidateSupport(params: {
  candidate: string;
  sourceText: string;
  outputLanguage?: OutputLanguage;
  mediaFilenames?: string[];
}): { supported: boolean; reason?: string } {
  const candidate = (params.candidate || '').trim();
  const sourceText = (params.sourceText || '').trim();
  const locale = params.outputLanguage === 'en' ? 'en-US' : 'tr-TR';

  if (!candidate || candidate.length < 2) {
    return { supported: false, reason: 'empty' };
  }

  if (params.mediaFilenames && containsMediaFilenameLeak(candidate, params.mediaFilenames)) {
    return { supported: false, reason: 'raw_filename' };
  }

  const candLower = candidate.toLocaleLowerCase(locale);
  const srcLower = sourceText.toLocaleLowerCase(locale);

  // Reject ungrounded hyperbolic promises/claims not present in source content
  for (const rx of UNSUPPORTED_PROMISE_PATTERNS) {
    const match = candLower.match(rx);
    if (match && !srcLower.includes(match[0].toLocaleLowerCase(locale))) {
      return { supported: false, reason: `unsupported_promise:${match[0]}` };
    }
  }

  // Reject fabricated numbers/statistics not grounded in source text
  const candNums = extractNumericTokens(candidate);
  if (candNums.length > 0 && sourceText.length > 0) {
    const srcNumSet = new Set(extractNumericTokens(sourceText));
    for (const num of candNums) {
      if (!srcNumSet.has(num)) {
        return { supported: false, reason: `unsupported_number:${num}` };
      }
    }
  }

  return { supported: true };
}

/**
 * Filters out unsupported claims BEFORE scoring, then scores surviving candidates using:
 * - doğruluk (accuracy): 35%
 * - özgüllük (specificity): 25%
 * - merak (curiosity): 20%
 * - okunabilirlik (readability): 20%
 *
 * For thumbnails, enforces 2–4 word target and complementary rule against the YouTube title.
 */
export function scoreTitleOrThumbnailCandidates(
  params: ScoreCandidatesParams
): {
  accepted: ScoredTitleOrThumbnailCandidate[];
  rejected: ScoredTitleOrThumbnailCandidate[];
  best: ScoredTitleOrThumbnailCandidate | null;
} {
  const isEn = params.outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const srcTokens = new Set(tokenizeContent(params.sourceText, locale));
  const seenNorm = new Set<string>();

  const accepted: ScoredTitleOrThumbnailCandidate[] = [];
  const rejected: ScoredTitleOrThumbnailCandidate[] = [];

  for (const raw of params.candidates) {
    const text = (raw || '').replace(/\s+/g, ' ').trim();
    const norm = text.toLocaleLowerCase(locale);
    if (!text || seenNorm.has(norm)) continue;
    seenNorm.add(norm);

    const words = text.split(/\s+/).filter(Boolean);
    const wordCount = words.length;
    const support = checkCandidateSupport({
      candidate: text,
      sourceText: params.sourceText,
      outputLanguage: params.outputLanguage,
      mediaFilenames: params.mediaFilenames,
    });

    if (!support.supported) {
      rejected.push({
        text,
        kind: params.kind,
        supported: false,
        rejectionReason: support.reason,
        breakdown: { accuracy: 0, specificity: 0, curiosity: 0, readability: 0 },
        totalScore: 0,
        wordCount,
      });
      continue;
    }

    // 1. Accuracy (35%): grounded token overlap with real content
    const candTokens = tokenizeContent(text, locale);
    const matchedTokens = candTokens.filter((t) => srcTokens.has(t)).length;
    const groundedRatio = candTokens.length > 0 ? matchedTokens / candTokens.length : 0;
    const accuracy = Math.min(100, Math.round(40 + groundedRatio * 60));

    // 2. Specificity (25%): concrete multi-char terms, numbers/names present in source, low filler ratio
    const specificTerms = candTokens.filter((t) => t.length >= 5).length;
    const hasGroundedNumber = extractNumericTokens(text).length > 0;
    const specificity = Math.min(
      100,
      Math.round(35 + Math.min(3, specificTerms) * 18 + (hasGroundedNumber ? 15 : 0))
    );

    // 3. Curiosity (20%): question hook, contrast, or clear value/outcome tension (without clickbait)
    let curiosity = 48;
    if (/\?/.test(text)) curiosity += 28;
    if (/\b(?:nasıl|neden|hangi|fark|sonuç|önce|sonra|karşı|vs|how|why|which|versus|result|before|after)\b/i.test(text)) {
      curiosity += 18;
    }
    if (/:|—|\|/.test(text)) curiosity += 8;
    curiosity = Math.min(100, curiosity);

    // 4. Readability (20%) + Thumbnail 2–4 word & complementary rule
    let readability = 50;
    let overlapWithTitle: number | undefined;
    if (params.kind === 'thumbnail') {
      if (wordCount >= 2 && wordCount <= 4) readability = 96;
      else if (wordCount === 1) readability = 62;
      else readability = Math.max(20, 88 - (wordCount - 4) * 20);

      if (text.length <= 28) readability = Math.min(100, readability + 4);
      else readability = Math.max(20, readability - 18);

      if (params.youtubeTitle && params.youtubeTitle.trim()) {
        overlapWithTitle = computeTokenOverlap(text, params.youtubeTitle, locale);
        // Penalize verbatim repetition of the YouTube title (complementary rule)
        if (norm === params.youtubeTitle.trim().toLocaleLowerCase(locale)) {
          readability = Math.max(10, readability - 55);
        } else if (overlapWithTitle >= 0.85) {
          readability = Math.max(20, readability - 28);
        } else if (overlapWithTitle <= 0.65) {
          readability = Math.min(100, readability + 4);
        }
      }
    } else {
      const len = text.length;
      if (len >= 34 && len <= 65) readability = 96;
      else if (len >= 22 && len <= 78) readability = 82;
      else if (len < 22) readability = 60;
      else readability = Math.max(30, 82 - Math.round((len - 78) * 1.4));
    }

    const totalScore = Math.round(
      accuracy * TITLE_THUMBNAIL_WEIGHTS.accuracy +
        specificity * TITLE_THUMBNAIL_WEIGHTS.specificity +
        curiosity * TITLE_THUMBNAIL_WEIGHTS.curiosity +
        readability * TITLE_THUMBNAIL_WEIGHTS.readability
    );

    accepted.push({
      text,
      kind: params.kind,
      supported: true,
      breakdown: { accuracy, specificity, curiosity, readability },
      totalScore,
      wordCount,
      ...(overlapWithTitle !== undefined ? { overlapWithTitle: Math.round(overlapWithTitle * 100) / 100 } : {}),
    });
  }

  accepted.sort((a, b) => b.totalScore - a.totalScore);
  return {
    accepted,
    rejected,
    best: accepted[0] ?? null,
  };
}

/**
 * Generates up to 3 complementary 2–4 word thumbnail headline candidates from real content
 * and selects the best candidate using weighted scoring (35/25/20/20).
 */
export function buildAndScoreThumbnailCandidates(params: {
  sourceText: string;
  youtubeTitle?: string;
  sceneTitles: string[];
  subtopics?: string[];
  outputLanguage?: OutputLanguage;
  mediaFilenames?: string[];
}): {
  candidates: ScoredTitleOrThumbnailCandidate[];
  bestText: string;
  rejected: ScoredTitleOrThumbnailCandidate[];
} {
  const isEn = params.outputLanguage === 'en';
  const locale = isEn ? 'en-US' : 'tr-TR';
  const titleTokenSet = new Set(tokenizeContent(params.youtubeTitle || '', locale));

  const toShortPhrase = (raw: string, preferDistinct: boolean): string => {
    const tokens = tokenizeContent(raw, locale);
    const filtered = preferDistinct
      ? tokens.filter((t) => !titleTokenSet.has(t))
      : tokens;
    const pool = filtered.length >= 2 ? filtered : tokens;
    return pool.slice(0, 3).join(' ').toLocaleUpperCase(locale);
  };

  const rawPool: string[] = [];
  for (const st of params.subtopics ?? []) {
    const p = toShortPhrase(st, true);
    if (p) rawPool.push(p);
  }
  for (const scTitle of params.sceneTitles) {
    const p = toShortPhrase(scTitle, true);
    if (p) rawPool.push(p);
  }
  const summaryPhrase = toShortPhrase(params.sourceText, true);
  if (summaryPhrase) rawPool.push(summaryPhrase);

  // Deduplicate and take 3 real-content candidates (plus fallback if pool empty)
  const uniqueRaw = Array.from(new Set(rawPool.map((x) => x.trim()).filter(Boolean))).slice(0, 3);
  if (uniqueRaw.length === 0) {
    uniqueRaw.push(isEn ? 'KEY MOMENT' : 'KİLİT AN');
  }

  const scored = scoreTitleOrThumbnailCandidates({
    candidates: uniqueRaw,
    sourceText: params.sourceText || params.sceneTitles.join(' '),
    kind: 'thumbnail',
    outputLanguage: params.outputLanguage,
    youtubeTitle: params.youtubeTitle,
    mediaFilenames: params.mediaFilenames,
  });

  const bestText = scored.best?.text ?? uniqueRaw[0];
  return {
    candidates: scored.accepted,
    bestText,
    rejected: scored.rejected,
  };
}
