import { sanitizePromptLeak } from '../aiDirector/promptLeakSanitizer';
import { extractGroundedNumbersFromText } from '../aiDirector/sceneEvidenceGraph';
import { ResearchFact, SceneEvidenceNumber } from '../aiDirector/types';

export interface FactResearchOptions {
  prompt: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxFacts?: number;
}

const DEFAULT_TIMEOUT_MS = 6_000;
const DEFAULT_MAX_FACTS = 3;

const FACTUAL_TOPIC_KEYWORDS_RE =
  /(tarih|tarihi|tarihinde|yılında|bilim|bilimsel|uzay|gezegen|yıldız|kara\s*delik|galaksi|fizik|kimya|biyoloji|evrim|dna|atom|kuantum|yapay\s*zeka|teknoloji|icadı|icat|keşif|keşfi|kimdir|nedir|neden\s+olur|nasıl\s+çalışır|belgesel|coğrafya|ülke|şehir|imparatorluk|devlet|savaş|medeniyet|antik|osmanlı|roma|mısır|atatürk|einstein|tesla|newton|galileo|insan\s+vücudu|beyin|kalp|okyanus|deprem|iklim|ekonomi|kripto|bitcoin|istatistik|gerçekler|ilginç\s+bilgi|history|science|space|planet|black\s+hole|physics|chemistry|biology|documentary|who\s+is|what\s+is|how\s+does|facts)/i;

const NON_FACTUAL_ONLY_RE =
  /^\s*(vlog|oyun|gameplay|komik\s+anlar|montaj|gezi\s+vlog|günlük|alışveriş|kutu\s+açılışı|challenge|şaka|tepki|reaksiyon)\b/i;

const DIRECTIVE_NOISE_RE =
  /\b(\d+(?:[.,]\d+)?\s*(?:sn|saniye|dk|dakika|saniyelik|dakikalık)|9\s*:\s*16|16\s*:\s*9|shorts?|reels?|tiktok|youtube|video(?:su|sunu)?|hazırla|oluştur|yap|üret|kurgu(?:la)?|anlat(?:an)?|hakkında|kısa|uzun|hızlı|sakin|enerjik|dengeli|sinematik|belgesel|tarzında|formatında|için|lütfen|stilde|altyazılı|müzikli|viral|etkileyici|profesyonel|harika|güzel|olsun|ekle|kullan|göster|bölüm|sahne)\b/gi;

const TURKISH_FILLER_WORDS = new Set([
  've',
  'ile',
  'veya',
  'bir',
  'bu',
  'şu',
  'o',
  'de',
  'da',
  'mi',
  'mı',
  'mu',
  'mü',
  'için',
  'gibi',
  'kadar',
  'daha',
  'en',
  'çok',
  'az',
  'her',
  'tüm',
  'bütün',
  'ne',
  'nasıl',
  'neden',
  'niçin',
  'kim',
  'nerede',
  'zaman',
  'olarak',
  'üzerine',
  'dair',
  'ilginç',
  'bilgi',
  'bilgiler',
  'gerçek',
  'gerçekler',
  'hakkında',
  'özet',
  'hikaye',
  'hikayesi',
  'tarihi',
  'the',
  'and',
  'of',
  'in',
  'to',
  'for',
  'about',
  'short',
  'video',
  'make',
  'create',
]);

/**
 * Determines whether a Zero Mod prompt asks for factual, historical, or scientific knowledge
 * where free Wikipedia lookup adds verifiable grounding. Pure vlogs/skits return false.
 */
export function needsFactualResearch(prompt: string): boolean {
  const clean = (prompt || '').trim();
  if (clean.length < 4) return false;
  if (NON_FACTUAL_ONLY_RE.test(clean) && !FACTUAL_TOPIC_KEYWORDS_RE.test(clean)) {
    return false;
  }
  return FACTUAL_TOPIC_KEYWORDS_RE.test(clean);
}

/**
 * Strips editing directives (duration, format, verbs) from a Turkish/English prompt
 * to produce clean Wikipedia search queries.
 */
export function extractWikipediaSearchQueries(prompt: string): string[] {
  const cleaned = (prompt || '')
    .replace(/['’]?(?:lik|lık|luk|lük)\b/gi, ' ')
    .replace(DIRECTIVE_NOISE_RE, ' ')
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !TURKISH_FILLER_WORDS.has(t.toLocaleLowerCase('tr-TR')));

  const queries: string[] = [];
  const seen = new Set<string>();
  const push = (q: string) => {
    const trimmed = q.trim();
    const key = trimmed.toLocaleLowerCase('tr-TR');
    if (trimmed.length >= 2 && !seen.has(key)) {
      seen.add(key);
      queries.push(trimmed);
    }
  };

  if (tokens.length >= 1 && tokens.length <= 4) {
    push(tokens.join(' '));
  } else if (tokens.length > 4) {
    push(tokens.slice(0, 3).join(' '));
    push(tokens.slice(0, 2).join(' '));
  }

  if (tokens.length >= 2) {
    push(tokens.slice(0, 2).join(' '));
  }

  return queries.slice(0, 2);
}

/**
 * Extracts strictly grounded numbers AND explicit historical years (e.g., 1453, 1969, 2024)
 * from a verified Wikipedia extract. Never fabricates or extrapolates values.
 */
function extractGroundedFactsAndYears(text: string): SceneEvidenceNumber[] {
  const base = extractGroundedNumbersFromText(text);
  const out: SceneEvidenceNumber[] = [...base];
  const seen = new Set(out.map((x) => x.raw));

  const yearRe = /\b(1[0-9]{3}|20[0-9]{2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = yearRe.exec(text)) !== null) {
    const rawYear = m[1];
    const val = Number.parseInt(rawYear, 10);
    if (!Number.isFinite(val) || seen.has(rawYear)) continue;
    seen.add(rawYear);
    out.push({
      raw: rawYear,
      value: val,
      unit: 'yıl',
      sourceText: text.slice(0, 140),
    });
    if (out.length >= 6) break;
  }

  return out.slice(0, 6);
}

function isSafeHttpsWikipediaUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname.endsWith('.wikipedia.org') || parsed.hostname === 'wikipedia.org')
    );
  } catch {
    return false;
  }
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown | null> {
  if (!isSafeHttpsWikipediaUrl(url)) return null;
  if (signal?.aborted) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

interface WikiSearchResultItem {
  title?: string;
}

interface WikiSummaryPayload {
  type?: string;
  title?: string;
  extract?: string;
  content_urls?: {
    desktop?: { page?: string };
    mobile?: { page?: string };
  };
}

function trimConciseSummary(raw: string, maxLen = 340): string {
  const clean = (raw || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen).trim();
  const lastPeriod = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastPeriod >= Math.floor(maxLen * 0.45)) {
    return slice.slice(0, lastPeriod + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace >= Math.floor(maxLen * 0.6) ? slice.slice(0, lastSpace) : slice).trim()}…`;
}

async function lookupWikipediaLanguage(params: {
  lang: 'tr' | 'en';
  query: string;
  userPrompt: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
  limit: number;
}): Promise<ResearchFact[]> {
  const { lang, query, userPrompt, fetchImpl, timeoutMs, signal, limit } = params;
  const host = `https://${lang}.wikipedia.org`;
  const searchUrl = `${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&srlimit=${Math.max(1, limit)}&format=json&origin=*`;

  const searchJson = (await fetchJsonWithTimeout(searchUrl, fetchImpl, timeoutMs, signal)) as {
    query?: { search?: WikiSearchResultItem[] };
  } | null;

  const titles = (searchJson?.query?.search ?? [])
    .map((item) => (typeof item.title === 'string' ? item.title.trim() : ''))
    .filter((t) => t.length >= 2)
    .slice(0, limit);

  if (titles.length === 0) return [];

  const facts: ResearchFact[] = [];
  for (let i = 0; i < titles.length; i += 1) {
    if (signal?.aborted) break;
    const pageTitle = titles[i];
    const summaryUrl = `${host}/api/rest_v1/page/summary/${encodeURIComponent(
      pageTitle.replace(/ /g, '_')
    )}`;
    const payload = (await fetchJsonWithTimeout(
      summaryUrl,
      fetchImpl,
      timeoutMs,
      signal
    )) as WikiSummaryPayload | null;

    if (!payload || payload.type === 'disambiguation') continue;
    const rawExtract = typeof payload.extract === 'string' ? payload.extract.trim() : '';
    if (rawExtract.length < 35) continue;

    const cleanSummary = sanitizePromptLeak({
      candidate: trimConciseSummary(rawExtract, 340),
      userPrompt,
      defaultFallback: '',
      maxLen: 340,
      kind: 'youtube_desc',
    });
    if (!cleanSummary || cleanSummary.length < 25) continue;

    const candidateUrl =
      payload.content_urls?.desktop?.page ||
      payload.content_urls?.mobile?.page ||
      `${host}/wiki/${encodeURIComponent(pageTitle.replace(/ /g, '_'))}`;
    if (!isSafeHttpsWikipediaUrl(candidateUrl)) continue;

    const sourceTitle = (payload.title || pageTitle).trim();
    const numbers = extractGroundedFactsAndYears(cleanSummary);

    facts.push({
      id: `wiki_${lang}_${i + 1}`,
      title: sourceTitle,
      summary: cleanSummary,
      numbers,
      sourceTitle: `Wikipedia (${lang.toUpperCase()}): ${sourceTitle}`,
      sourceUrl: candidateUrl,
      lang,
    });
  }

  return facts;
}

/**
 * Free, keyless factual research using Turkish + English Wikipedia REST APIs.
 * - Runs ONLY when prompt asks for factual/historical/scientific topics.
 * - Returns concise verifiable summaries + real numbers/dates with source URLs.
 * - Fails gracefully (returns []) when offline, aborted, or no match found.
 */
export async function fetchZeroFactResearch(
  options: FactResearchOptions
): Promise<ResearchFact[]> {
  const { prompt, signal } = options;
  if (signal?.aborted) return [];
  if (!needsFactualResearch(prompt)) return [];

  const queries = extractWikipediaSearchQueries(prompt);
  if (queries.length === 0) return [];

  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) return [];

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxFacts = Math.max(1, Math.min(5, options.maxFacts ?? DEFAULT_MAX_FACTS));
  const primaryQuery = queries[0];

  const results: ResearchFact[] = [];
  const seenTitles = new Set<string>();

  const pushUnique = (list: ResearchFact[]) => {
    for (const fact of list) {
      const key = fact.title.toLocaleLowerCase('tr-TR');
      if (seenTitles.has(key)) continue;
      seenTitles.add(key);
      results.push(fact);
      if (results.length >= maxFacts) return;
    }
  };

  try {
    const trFacts = await lookupWikipediaLanguage({
      lang: 'tr',
      query: primaryQuery,
      userPrompt: prompt,
      fetchImpl,
      timeoutMs,
      signal,
      limit: maxFacts,
    });
    pushUnique(trFacts);

    if (results.length < maxFacts && !signal?.aborted) {
      const enFacts = await lookupWikipediaLanguage({
        lang: 'en',
        query: primaryQuery,
        userPrompt: prompt,
        fetchImpl,
        timeoutMs,
        signal,
        limit: maxFacts - results.length,
      });
      pushUnique(enFacts);
    }
  } catch {
    return results;
  }

  return results;
}

/**
 * Formats verified Wikipedia facts concisely for SceneEvidenceGraph and AI agents.
 */
export function formatResearchFactsForAgent(facts?: ResearchFact[]): string {
  if (!facts || facts.length === 0) return '';
  const lines = [
    `DOĞRULANMIŞ ARAŞTIRMA NOTLARI (${facts.length} kaynak — Wikipedia):`,
    'KURAL: Yalnızca buradaki özet ve gerçek sayı/tarihleri kullan; kaynak dışı veri veya rakam UYDURMA.',
  ];
  for (const f of facts.slice(0, 4)) {
    const numStr =
      f.numbers.length > 0 ? ` | veriler=[${f.numbers.map((n) => n.raw).join(', ')}]` : '';
    lines.push(`- [${f.id}] ${f.title} (${f.lang.toUpperCase()}): ${f.summary}${numStr}`);
  }
  return lines.join('\n');
}
