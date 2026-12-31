import { OutputLanguage } from '../types';
import { SubtitleSegment } from '../subtitles/types';
import {
  alignPromptToTranscript,
  isPromptDirectiveClause,
} from './scriptAlignment';
import {
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  MediaContentCard,
  PromptRulebook,
  VirtualVideoClip,
} from './types';
import { sanitizeWithRulebookDeep } from './editorialGuards';
import {
  containsMediaFilenameLeak,
  isPromptCommandOrLeak,
  sanitizeMediaFilenameLeak,
  sanitizePromptLeak,
  stripPromptCommandSentences,
} from './promptLeakSanitizer';

export interface LocalCopyInsights {
  keywords: string[];
  stats: Array<{ value: number; suffix: string; label: string }>;
  actionPoints: string[];
  shortHeadline: string;
  subHeadline: string;
  ctaTitle: string;
  ctaSubtitle: string;
  ctaButton: string;
}

const TR_STOP_WORDS = new Set([
  've', 'ile', 'bir', 'bu', 'da', 'de', 'için', 'olan', 'gibi', 'çok', 'daha', 'en',
  'ama', 'fakat', 'ancak', 'veya', 'ya', 'ki', 'mi', 'mı', 'mu', 'mü', 'ne', 'nasıl',
  'neden', 'kadar', 'sonra', 'önce', 'bunu', 'şunu', 'ben', 'sen', 'biz', 'siz', 'onlar',
  'olan', 'olarak', 'olsun', 'yap', 'edelim', 'video', 'videoda', 'klip', 'sahne',
  'mp4', 'png', 'jpg', 'jpeg', 'webp', 'mov', 'wav', 'mp3',
]);

function normalizeWord(word: string): string {
  return word.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}%]+/gu, '');
}

function capitalizeTr(text: string): string {
  if (!text) return '';
  return text[0].toLocaleUpperCase('tr-TR') + text.slice(1);
}

const CLICHE_COPY_RE =
  /^(?:harika\s+anlar|muhteşem\s+video|inanılmaz\s+şeyler|süper\s+video|yeni\s+video\s+hazır|hoş\s+geldiniz|şok\s+gelişme|bunu\s+kesin\s+izle|herkes\s+bunu\s+bekliyor|inanılmaz\s+anlar)$/i;

export function isClicheTurkishCopy(text: string): boolean {
  const clean = text.replace(/[!?.…]+$/g, '').replace(/\s+/g, ' ').trim();
  return clean.length < 3 || CLICHE_COPY_RE.test(clean);
}

/**
 * Strips any forbidden prompt words from text cleanly without leaving awkward spacing.
 */
export function sanitizeForbiddenWords(text: string, rulebook?: PromptRulebook): string {
  return sanitizeWithRulebookDeep(text, rulebook);
}

/**
 * Clamps headline length cleanly so text never overflows 9:16 or 16:9 canvas templates.
 */
export function compactDisplayText(text: string, maxChars: number): string {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxChars) return cleaned;
  const sliced = cleaned.slice(0, maxChars);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace >= maxChars * 0.4 ? sliced.slice(0, lastSpace) : lastSpace > 0 ? sliced.slice(0, lastSpace) : sliced;
  return cut.replace(/[.,;:\-–—]+$/g, '').trim();
}

/**
 * Extracts crisp Turkish keywords from any text blob (prompt, subtitles, notes, tags).
 */
export function extractTopKeywords(texts: string[], maxCount = 8): string[] {
  const freq = new Map<string, { display: string; count: number }>();
  for (const blob of texts) {
    const tokens = blob
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3);
    for (const tok of tokens) {
      const norm = normalizeWord(tok);
      if (norm.length < 3 || TR_STOP_WORDS.has(norm) || /^\d+$/.test(norm)) continue;
      const existing = freq.get(norm);
      if (existing) {
        existing.count += 1;
      } else {
        freq.set(norm, { display: tok, count: 1 });
      }
    }
  }
  return Array.from(freq.values())
    .sort((a, b) => b.count - a.count)
    .slice(0, maxCount)
    .map((x) => x.display);
}

/**
 * Extracts concrete numeric stats (percentages, multipliers, FPS, durations, counts)
 * from prompt and existing subtitles for stat templates without fabricating data.
 */
export function extractNumericStats(
  texts: string[],
  rulebook?: PromptRulebook,
  outputLanguage: OutputLanguage = 'tr'
): Array<{ value: number; suffix: string; label: string }> {
  const isEn = outputLanguage === 'en';
  const found: Array<{ value: number; suffix: string; label: string }> = [];
  const joined = texts.join(' • ').slice(0, 6000);
  const regex = /(\d{1,4}(?:[.,]\d+)?)\s*(%|fps|sn|saniye|dk|dakika|kat|x|kez|seviye|saat|adet|kişi|puan)?\s*([\p{L}]{0,16})/giu;
  let match: RegExpExecArray | null;
  let statLoopGuard = 0;
  while ((match = regex.exec(joined)) !== null && statLoopGuard++ < 64) {
    if (match.index === regex.lastIndex) regex.lastIndex += 1;
    const val = Number(match[1].replace(',', '.'));
    if (!Number.isFinite(val) || val <= 0 || val > 9999) continue;
    const rawUnit = (match[2] || '').toLocaleLowerCase('tr-TR');
    const suffix =
      rawUnit === 'saniye' || rawUnit === 'sn'
        ? isEn
          ? 's'
          : ' sn'
        : rawUnit === 'dakika' || rawUnit === 'dk'
          ? isEn
            ? 'm'
            : ' dk'
          : rawUnit === '%'
            ? '%'
            : rawUnit === 'x' || rawUnit === 'kat'
              ? 'x'
              : rawUnit
                ? ` ${rawUnit.toUpperCase()}`
                : '';
    const rawLabel = sanitizeForbiddenWords(capitalizeTr(match[3] || ''), rulebook);
    const label = rawLabel.length >= 3 && !TR_STOP_WORDS.has(normalizeWord(rawLabel))
      ? rawLabel
      : rawUnit === '%'
        ? isEn
          ? 'Key Ratio'
          : 'Oran Vurgusu'
        : rawUnit === 'fps'
          ? isEn
            ? 'Smoothness'
            : 'Akıcılık'
          : rawUnit === 'sn' || rawUnit === 'saniye'
            ? isEn
              ? 'Critical Time'
              : 'Kritik Süre'
            : isEn
              ? 'Key Metric'
              : 'Öne Çıkan Değer';
    if (!found.some((f) => f.value === val && f.suffix === suffix)) {
      found.push({ value: val, suffix, label });
    }
    if (found.length >= 3) break;
  }
  return found;
}

/**
 * Generates compact, non-subtitle-dump punchy headlines & CTA copy offline (0 API)
 * from prompt, existing subtitles, video style, and media tags.
 */
export function buildLocalCopyInsights(params: {
  userPrompt: string;
  subtitles: SubtitleSegment[];
  contentCards: MediaContentCard[];
  virtualClips: VirtualVideoClip[];
  videoStyle: DirectorVideoStyle;
  rulebook: PromptRulebook;
  isShort: boolean;
  outputLanguage?: OutputLanguage;
  scriptAlignment?: ReturnType<typeof alignPromptToTranscript>;
}): LocalCopyInsights {
  const { userPrompt, subtitles, contentCards, virtualClips, videoStyle, rulebook, isShort } = params;
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';

  const subtitleLines = subtitles.map((s) => s.words.map((w) => w.text).join(' ').trim()).filter(Boolean);
  const tagTexts = contentCards.map((c) => `${c.contentTag} ${c.summary}`).filter(Boolean);
  const scriptAlignment =
    params.scriptAlignment !== undefined
      ? params.scriptAlignment
      : subtitles.length > 0
        ? alignPromptToTranscript({ userPrompt, subtitles })
        : null;

  // When a spoken transcript exists, align prompt clauses first and NEVER treat unmatched
  // prompt fragments or meta directives as spoken screen text.
  const alignedPromptTexts = scriptAlignment
    ? scriptAlignment.matchedClauses
        .map((m) => sanitizeForbiddenWords((m.matchedText || m.clause).trim(), rulebook))
        .filter((t) => t.length >= 4)
    : [];

  const transcriptFull = subtitleLines.join(' ').trim();
  const safePromptTopicText = stripPromptCommandSentences(userPrompt, userPrompt, {
    transcriptText: transcriptFull,
    allowedRequiredWords: rulebook.requiredWords,
  });

  const keywordSources =
    subtitles.length > 0
      ? [...subtitleLines.slice(0, 24), ...tagTexts, ...alignedPromptTexts]
      : [...tagTexts, ...(safePromptTopicText ? [safePromptTopicText] : [])];
  const statSources =
    subtitles.length > 0
      ? [...subtitleLines.slice(0, 24), ...alignedPromptTexts]
      : safePromptTopicText
        ? [safePromptTopicText]
        : [];

  const keywords = extractTopKeywords(keywordSources, 10);
  const stats = extractNumericStats(statSources, rulebook, outputLanguage);

  const actionPoints: string[] = [];
  if (scriptAlignment && scriptAlignment.hasTranscript) {
    for (const alignedText of alignedPromptTexts) {
      actionPoints.push(compactDisplayText(alignedText, isShort ? 58 : 74));
      if (actionPoints.length >= 4) break;
    }
    if (actionPoints.length < 3) {
      for (const seg of subtitles) {
        if (actionPoints.length >= 4) break;
        const snippet = summarizeSubtitleWindowForScene([seg], seg.startSec, seg.endSec, rulebook, isShort ? 54 : 70);
        if (
          snippet &&
          !actionPoints.some((a) => a.toLocaleLowerCase('tr-TR') === snippet.toLocaleLowerCase('tr-TR'))
        ) {
          actionPoints.push(snippet);
        }
      }
    }
  } else {
    // When no speech transcript exists, rely ONLY on semantic card summaries/tags — never raw filenames or prompt commands!
    for (const card of contentCards) {
      const rawCandidate = card.summary || card.contentTag || '';
      const candidate = rawCandidate
        ? sanitizeMediaFilenameLeak(rawCandidate, [card.displayName], { fallback: '' })
        : '';
      if (
        candidate &&
        !containsMediaFilenameLeak(candidate, [card.displayName]) &&
        !isPromptCommandOrLeak(candidate, userPrompt)
      ) {
        const clean = compactDisplayText(sanitizeForbiddenWords(candidate, rulebook), isShort ? 58 : 74);
        if (
          clean.length >= 4 &&
          !actionPoints.some((a) => a.toLocaleLowerCase('tr-TR') === clean.toLocaleLowerCase('tr-TR'))
        ) {
          actionPoints.push(clean);
        }
      }
      if (actionPoints.length >= 4) break;
    }
  }

  for (const vc of virtualClips) {
    if (actionPoints.length >= 5) break;
    if (vc.energyLevel === 'high' && vc.contentTag && !isPromptCommandOrLeak(vc.contentTag, userPrompt)) {
      const label = capitalizeTr(vc.contentTag);
      if (!actionPoints.some((a) => a.toLocaleLowerCase('tr-TR').includes(label.toLocaleLowerCase('tr-TR')))) {
        actionPoints.push(
          isEn ? `${label} — High Energy Moment` : `${label} — Yüksek Enerjili An`
        );
      }
    }
  }

  if (actionPoints.length < 2 && keywords.length > 0) {
    for (const kw of keywords) {
      if (actionPoints.length >= 4) break;
      if (isPromptCommandOrLeak(kw, userPrompt, { transcriptText: transcriptFull, allowedRequiredWords: rulebook.requiredWords })) {
        continue;
      }
      actionPoints.push(isEn ? `${capitalizeTr(kw)} Chapter` : `${capitalizeTr(kw)} Bölümü`);
    }
  }

  // Short, punchy opening headline (never cliché, never cut mid-word, never prompt leak)
  let shortHeadline = '';
  const nonClicheAction = actionPoints.find((ap) => !isClicheTurkishCopy(ap));
  if (nonClicheAction) {
    shortHeadline = compactDisplayText(nonClicheAction, isShort ? 48 : 66);
  } else if (keywords.length >= 2) {
    shortHeadline = compactDisplayText(
      isEn
        ? `${capitalizeTr(keywords[0])} and ${keywords[1].toLowerCase()}`
        : `${capitalizeTr(keywords[0])} ve ${keywords[1].toLocaleLowerCase('tr-TR')}`,
      isShort ? 44 : 60
    );
  } else if (keywords.length === 1) {
    shortHeadline = compactDisplayText(
      isEn ? `The ${capitalizeTr(keywords[0])} Story` : `${capitalizeTr(keywords[0])} Hikâyesi`,
      isShort ? 44 : 60
    );
  } else {
    shortHeadline = isEn
      ? videoStyle === 'shorts_fast'
        ? 'Catch the Key Moment'
        : videoStyle === 'tutorial'
          ? 'Clear Step-by-Step Guide'
          : videoStyle === 'documentary'
            ? 'Featured Case Study'
            : 'Detail Worth Noting'
      : videoStyle === 'shorts_fast'
        ? 'Kilit Anı Yakala'
        : videoStyle === 'tutorial'
          ? 'Adım Adım Net Anlatım'
          : videoStyle === 'documentary'
            ? 'Öne Çıkan Dosya'
            : 'Dikkat Çeken Ayrıntı';
  }
  shortHeadline = sanitizePromptLeak({
    candidate: sanitizeForbiddenWords(shortHeadline, rulebook),
    userPrompt,
    rulebook,
    transcriptText: transcriptFull,
    fallbacks: contentCards.map((c) => c.summary || c.contentTag),
    maxLen: isShort ? 52 : 68,
    defaultFallback: isEn
      ? isShort
        ? 'Catch the Key Moment'
        : 'Detail Worth Noting'
      : isShort
        ? 'Kilit Anı Yakala'
        : 'Dikkat Çeken Ayrıntı',
    kind: 'scene_title',
    outputLanguage,
  });

  // Crisp, natural sub-headline honoring required prompt words
  let subHeadline = '';
  if (rulebook.requiredWords.length > 0) {
    subHeadline = isEn
      ? `Featuring ${rulebook.requiredWords.slice(0, 3).join(', ')}`
      : `${rulebook.requiredWords.slice(0, 3).join(', ')} vurgusuyla`;
  } else if (stats.length > 0) {
    subHeadline = `${stats[0].value}${stats[0].suffix} ${compactDisplayText(stats[0].label, 36)}`;
  } else if (actionPoints.length > 1) {
    subHeadline = actionPoints[1];
  } else if (keywords.length >= 2) {
    subHeadline = isEn
      ? `Focused look at ${capitalizeTr(keywords[0])} and ${keywords[1].toLowerCase()}`
      : `${capitalizeTr(keywords[0])} ve ${keywords[1].toLocaleLowerCase('tr-TR')} odaklı akıcı kurgu`;
  } else {
    subHeadline = isEn
      ? isShort
        ? 'Fast and clear pacing'
        : 'Clear step-by-step breakdown'
      : isShort
        ? 'Hızlı ve net akış'
        : 'Adım adım akıcı anlatım';
  }
  const defaultSubFallback = isEn
    ? isShort
      ? 'Fast and clear pacing'
      : 'Clear step-by-step breakdown'
    : isShort
      ? 'Hızlı ve net akış'
      : 'Adım adım akıcı anlatım';
  subHeadline = sanitizePromptLeak({
    candidate: sanitizeForbiddenWords(compactDisplayText(subHeadline, 90), rulebook),
    userPrompt,
    rulebook,
    transcriptText: transcriptFull,
    fallbacks: [defaultSubFallback],
    maxLen: 90,
    defaultFallback: defaultSubFallback,
    kind: 'scene_subtitle',
    outputLanguage,
  });

  // Prompt-aware CTA (zero banned closing clichés in either TR or EN)
  const wantsSubscribe = /abone|subscribe/i.test(userPrompt);
  const wantsComment = /yorum|comment/i.test(userPrompt);
  const wantsFollow = /takip|follow/i.test(userPrompt);
  const wantsLike = /beğen|like/i.test(userPrompt);

  const ctaTitle = sanitizeForbiddenWords(
    isEn
      ? wantsComment
        ? 'Which Take Stands Out?'
        : wantsSubscribe
          ? 'Subscribe for Part Two'
          : wantsFollow
            ? 'Follow for More Stories'
            : 'Watch the Next Chapter'
      : wantsComment
        ? 'Sence En İyisi Hangisi?'
        : wantsSubscribe
          ? 'Devamı İçin Abone Ol'
          : wantsFollow
            ? 'Yeni İçerikler İçin Takip Et'
            : 'İzlediğin İçin Teşekkürler',
    rulebook
  );
  const ctaSubtitle = sanitizeForbiddenWords(
    isEn
      ? wantsComment
        ? 'Share your thoughts below to shape the next episode'
        : wantsLike && wantsSubscribe
          ? 'Like and subscribe so you do not miss the next story'
          : 'The next chapter is waiting right below'
      : wantsComment
        ? 'Düşünceni yorumlara yaz, sıradaki bölümü belirle'
        : wantsLike && wantsSubscribe
          ? 'Beğenmeyi ve yeni videolar için abone olmayı unutma'
          : 'Beğendiysen destek ol ve sıradaki bölümü kaçırma',
    rulebook
  );
  const ctaButton = isEn
    ? wantsSubscribe
      ? 'Subscribe'
      : wantsComment
        ? 'Comment'
        : wantsFollow
          ? 'Follow'
          : 'Like'
    : wantsSubscribe
      ? 'Abone Ol'
      : wantsComment
        ? 'Yorum Yaz'
        : wantsFollow
          ? 'Takip Et'
          : 'Beğen';

  return {
    keywords,
    stats,
    actionPoints,
    shortHeadline,
    subHeadline,
    ctaTitle,
    ctaSubtitle,
    ctaButton,
  };
}

/**
 * Extracts a short, punchy highlight caption (3–6 words max) from an existing subtitle window
 * without copying long raw sentences onto visual cards.
 */
export function summarizeSubtitleWindowForScene(
  subtitles: SubtitleSegment[],
  startSec: number,
  endSec: number,
  rulebook?: PromptRulebook,
  maxChars = 38
): string | null {
  const overlapping = subtitles.filter((s) => s.endSec > startSec && s.startSec < endSec);
  if (overlapping.length === 0) return null;

  const text = overlapping
    .map((s) => s.words.map((w) => w.text).join(' '))
    .join(' ');
  const cleaned = sanitizeForbiddenWords(text, rulebook);
  if (!cleaned) return null;

  const words = cleaned
    .split(/\s+/)
    .filter((w) => w.length >= 2)
    .filter((w) => !TR_STOP_WORDS.has(normalizeWord(w)));
  const pick = (words.length >= 2 ? words : cleaned.split(/\s+/)).slice(0, 5).join(' ');
  const compact = compactDisplayText(capitalizeTr(pick), maxChars);
  return compact.length >= 3 ? compact : null;
}

/**
 * Final pass over generated local scenes ensuring NO template text field is empty,
 * all titles stay readable, forbidden words are stripped, required words are present,
 * and creative hook/title/CTA spots are tagged `aiEnhanceCandidate: true` for Hybrid mode.
 */
export function enrichLocalSceneCopy(params: {
  scenes: DirectorPlanSceneRaw[];
  insights: LocalCopyInsights;
  rulebook: PromptRulebook;
  isShort: boolean;
  outputLanguage?: OutputLanguage;
}): DirectorPlanSceneRaw[] {
  const { scenes, insights, rulebook, isShort } = params;
  const isEn = params.outputLanguage === 'en';
  const maxTitle = isShort ? 56 : 74;
  const maxSub = isShort ? 110 : 140;

  const enriched = scenes.map((raw, idx) => {
    const sc: DirectorPlanSceneRaw = { ...raw };

    if (sc.title) {
      sc.title = sanitizeForbiddenWords(compactDisplayText(sc.title, maxTitle), rulebook);
    }
    if (sc.subtitle) {
      sc.subtitle = sanitizeForbiddenWords(compactDisplayText(sc.subtitle, maxSub), rulebook);
    }
    if (sc.kicker) {
      sc.kicker = sanitizeForbiddenWords(compactDisplayText(sc.kicker, 32), rulebook);
    }

    if (sc.type === 'title') {
      if (!sc.title) sc.title = insights.shortHeadline;
      if (!sc.subtitle) sc.subtitle = insights.subHeadline;
      if (!sc.kicker) {
        sc.kicker = isEn
          ? idx === 0
            ? 'STARTING NOW'
            : 'NEXT CHAPTER'
          : idx === 0
            ? 'BAŞLIYORUZ'
            : 'YENİ BÖLÜM';
      }
      sc.aiEnhanceCandidate = true;
    } else if (sc.type === 'cta') {
      if (!sc.title) sc.title = insights.ctaTitle;
      if (!sc.subtitle) sc.subtitle = insights.ctaSubtitle;
      if (!sc.buttonText) sc.buttonText = insights.ctaButton;
      if (!sc.channelName) sc.channelName = rulebook.channelHandle || 'Wero Studio';
      sc.aiEnhanceCandidate = true;
    } else if (sc.type === 'cards') {
      if (!sc.title) sc.title = isEn ? 'Key Takeaways' : 'Öne Çıkan Noktalar';
      if (!sc.subtitle) sc.subtitle = insights.subHeadline;
      if (!Array.isArray(sc.cards) || sc.cards.length === 0) {
        const pts = insights.actionPoints.length >= 2
          ? insights.actionPoints.slice(0, 3)
          : isEn
            ? ['Strong Hook', 'Core Highlights', 'Clear Takeaway']
            : ['Güçlü Açılış', 'Öne Çıkan Anlar', 'Net Sonuç'];
        sc.cards = pts.map((p, i) => ({
          label: `0${i + 1}`,
          title: compactDisplayText(p, 48),
          description: compactDisplayText(
            insights.keywords[i]
              ? isEn
                ? `${capitalizeTr(insights.keywords[i])} key highlight`
                : `${capitalizeTr(insights.keywords[i])} üzerine öne çıkan detay`
              : isEn
                ? 'Core story takeaway'
                : 'Anlatımın temel vurgusu',
            96
          ),
        }));
      }
      sc.aiEnhanceCandidate = true;
    } else if (sc.type === 'list') {
      if (!sc.title) sc.title = isEn ? 'Key Steps' : 'Öne Çıkan Adımlar';
      if (!sc.subtitle) sc.subtitle = insights.subHeadline;
      if (!Array.isArray(sc.items) || sc.items.length === 0) {
        const pts = insights.actionPoints.length >= 2
          ? insights.actionPoints.slice(0, 4)
          : isEn
            ? ['Fast hook & context', 'Key action moments', 'Clean wrap-up']
            : ['Hızlı giriş ve kanca', 'Kritik aksiyon sahneleri', 'Temiz kapanış'];
        sc.items = pts.map((p, i) => ({
          title: compactDisplayText(p, 64),
          value: `#${i + 1}`,
        }));
      }
    } else if (sc.type === 'stat') {
      if (!sc.title) sc.title = insights.stats[0]?.label || (isEn ? 'Key Metric' : 'Öne Çıkan Değer');
      if (!sc.subtitle) sc.subtitle = insights.subHeadline;
      if (typeof sc.value !== 'number' || !Number.isFinite(sc.value)) {
        sc.value = insights.stats[0]?.value ?? scenes.length;
      }
      if (!sc.unitLabel) sc.unitLabel = insights.stats[0]?.label || (isEn ? 'Scene' : 'Sahne');
      if (!sc.suffix && insights.stats[0]?.suffix) sc.suffix = insights.stats[0].suffix;
    } else if (sc.type === 'media') {
      if (!sc.title) sc.title = capitalizeTr(sc.topicTag || (isEn ? 'Featured Clip' : 'Öne Çıkan Kesit'));
      if (!sc.subtitle) sc.subtitle = compactDisplayText(sc.speechMatch || insights.subHeadline, maxSub);
      if (sc.matchConfidence === 'uncertain') {
        sc.aiEnhanceCandidate = true;
      }
    }

    return sc;
  });

  // Guarantee all requiredWords appear naturally in at least one visible field
  if (rulebook.requiredWords.length > 0 && enriched.length > 0) {
    const joined = enriched
      .map((s) => `${s.kicker ?? ''} ${s.title ?? ''} ${s.subtitle ?? ''}`)
      .join(' ')
      .toLocaleLowerCase('tr-TR');
    const missing = rulebook.requiredWords.filter(
      (rw) => !joined.includes(rw.toLocaleLowerCase('tr-TR'))
    );
    if (missing.length > 0) {
      const opener = enriched[0];
      opener.subtitle = compactDisplayText(
        [opener.subtitle, ...missing].filter(Boolean).join(' · '),
        maxSub + 30
      );
    }
  }

  return enriched;
}
