import { EditingIntentSpec, ResearchFact } from '../aiDirector/types';
import { GEMINI_MODEL } from '../subtitles/geminiTranscriber';
import { MediaItem, StockMediaAttribution, VideoFormat } from '../types';

export const MISSING_STOCK_KEY_MESSAGE =
  "Zero Mod otomatik medya için Ayarlar'dan ücretsiz Pexels veya Pixabay API anahtarı ekleyin";

const PEXELS_API_BASE = 'https://api.pexels.com';
const PIXABAY_API_BASE = 'https://pixabay.com/api';
const MAX_VIDEO_DIMENSION = 1080; // 2 GB RAM protection: strictly cap at 1080p, NEVER 4K
const MIN_DIMENSION_PX = 480;
const MIN_VIDEO_DURATION_SEC = 2;
const MAX_VIDEO_DURATION_SEC = 35;

export interface StockCandidate {
  provider: 'pexels' | 'pixabay';
  id: string;
  kind: 'video' | 'image';
  width: number;
  height: number;
  durationSec?: number;
  downloadUrl: string;
  sourceUrl: string;
  author: string;
  authorUrl?: string;
  mimeType: string;
  tags: string;
  isWatermarked?: boolean;
}

export interface BuildStockQueriesOptions {
  prompt: string;
  intentSpec?: EditingIntentSpec;
  researchFacts?: ResearchFact[];
  targetCount: number;
  geminiApiKey?: string;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface FetchStockMediaOptions {
  prompt: string;
  intentSpec?: EditingIntentSpec;
  researchFacts?: ResearchFact[];
  targetFormat: VideoFormat;
  targetCount: number;
  pexelsApiKey?: string;
  pixabayApiKey?: string;
  geminiApiKey?: string;
  existingMediaUrls?: Set<string>;
  signal?: AbortSignal;
  onProgress?: (info: { current: number; total: number; message: string; detail?: string }) => void;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export interface FetchStockMediaResult {
  items: MediaItem[];
  attributions: StockMediaAttribution[];
  queriesUsed: string[];
  missingKeys: boolean;
  warning?: string;
  aborted?: boolean;
}

const TR_TO_EN_DICT: Array<[RegExp, string]> = [
  [/\b(uzay|evren|galaksi|cosmos)\b/gi, 'space galaxy stars'],
  [/\b(kara\s*delik)\b/gi, 'black hole space'],
  [/\b(gezegen|mars|dünya|ay)\b/gi, 'planet earth space'],
  [/\b(bilim|bilimsel|laboratuvar|deney)\b/gi, 'science laboratory experiment'],
  [/\b(yapay\s*zeka|robot|otomasyon)\b/gi, 'artificial intelligence technology'],
  [/\b(teknoloji|bilgisayar|yazılım|kod)\b/gi, 'technology computer coding'],
  [/\b(tarih|tarihi|antik|müze|osmanlı|roma)\b/gi, 'ancient history architecture'],
  [/\b(doğa|orman|ağaç|dağ|nehir|şelale)\b/gi, 'nature forest mountains'],
  [/\b(deniz|okyanus|sahil|dalga|su)\b/gi, 'ocean waves sea'],
  [/\b(şehir|istanbul|sokak|gece|bina)\b/gi, 'city skyline street'],
  [/\b(yemek|mutfak|kahve|tarif|aşçı)\b/gi, 'food cooking kitchen'],
  [/\b(spor|fitness|koşu|antrenman|gym)\b/gi, 'fitness workout training'],
  [/\b(para|finans|ekonomi|borsa|yatırım|kripto)\b/gi, 'finance business chart'],
  [/\b(kitap|eğitim|ders|okul|öğren)\b/gi, 'education books study'],
  [/\b(müzik|konser|stüdyo|gitar|piyano)\b/gi, 'music studio concert'],
  [/\b(araba|otomobil|trafik|yol|seyahat|gezi)\b/gi, 'travel road car'],
  [/\b(oyun|gamer|e-spor)\b/gi, 'gaming neon setup'],
  [/\b(sağlık|tıp|doktor|hastane|beyin|kalp)\b/gi, 'medical science health'],
  [/\b(iklim|küresel|ısınma|enerji|güneş)\b/gi, 'solar energy climate'],
  [/\b(güneş|gün\s*batımı|gün\s*doğumu|gökyüzü|bulut)\b/gi, 'sunset sky clouds'],
  [/\b(hayvan|kedi|köpek|kuş|vahşi)\b/gi, 'wildlife animals nature'],
  [/\b(insan|ekip|çalışma|ofis|toplantı)\b/gi, 'office teamwork workspace'],
];

const WATERMARK_HINT_RE = /\b(watermark|shutterstock|gettyimages|istockphoto|adobe\s*stock|alamy|depositphotos|dreamstime|123rf)\b/i;

function isSafeHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

function isAllowedStockHost(url: string, provider: 'pexels' | 'pixabay'): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    if (provider === 'pexels') {
      return (
        parsed.hostname === 'api.pexels.com' ||
        parsed.hostname === 'images.pexels.com' ||
        parsed.hostname.endsWith('.pexels.com') ||
        parsed.hostname.endsWith('.pexels.net')
      );
    }
    return (
      parsed.hostname === 'pixabay.com' ||
      parsed.hostname.endsWith('.pixabay.com')
    );
  } catch {
    return false;
  }
}

/**
 * Deterministic local Turkish-to-English query builder used when Gemini key is absent or fails.
 */
export function buildDeterministicStockQueries(
  prompt: string,
  researchFacts: ResearchFact[] | undefined,
  targetCount: number
): string[] {
  const queries: string[] = [];
  const seen = new Set<string>();
  const add = (q: string) => {
    const clean = q
      .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    if (clean.length < 3 || seen.has(clean)) return;
    seen.add(clean);
    queries.push(clean.slice(0, 48));
  };

  const combined = `${prompt} ${(researchFacts ?? []).map((f) => f.title).join(' ')}`;
  for (const [pattern, enQuery] of TR_TO_EN_DICT) {
    if (pattern.test(combined)) {
      add(enQuery);
    }
  }

  // Also grab ASCII English words from prompt or English Wikipedia titles
  const enFactTitles = (researchFacts ?? [])
    .filter((f) => f.lang === 'en')
    .map((f) => f.title);
  for (const t of enFactTitles) {
    add(t);
  }

  const asciiWords = prompt
    .replace(/[^a-zA-Z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !/^(shorts|reels|tiktok|video|youtube|wero|studio|format|dakika|saniye)$/i.test(w));
  if (asciiWords.length > 0) {
    add(asciiWords.slice(0, 3).join(' '));
  }

  if (queries.length === 0) {
    add('cinematic abstract light background');
    add('modern city timelapse');
  }

  return queries.slice(0, Math.max(2, Math.min(6, targetCount)));
}

/**
 * Generates concrete per-scene English stock search queries using ONLY `gemini-3.5-flash-lite`
 * when a Gemini API key is available, falling back deterministically if absent/offline.
 */
export async function buildStockSearchQueries(
  options: BuildStockQueriesOptions
): Promise<string[]> {
  const { prompt, researchFacts, targetCount, geminiApiKey, signal } = options;
  const maxQueries = Math.max(2, Math.min(6, targetCount));
  const fallback = buildDeterministicStockQueries(prompt, researchFacts, maxQueries);

  const key = (geminiApiKey ?? '').trim();
  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!key || !fetchImpl || signal?.aborted) {
    return fallback;
  }

  const factsText =
    researchFacts && researchFacts.length > 0
      ? researchFacts
          .slice(0, 3)
          .map((f) => `- ${f.title}: ${f.summary.slice(0, 140)}`)
          .join('\n')
      : 'Yok';

  const instruction = [
    'Sen bir stok medya arama uzmanısın. Aşağıdaki Türkçe video fikri ve varsa araştırma özetine göre Pexels/Pixabay araması için somut, görseli net, telifsiz sahneye uygun İNGİLİZCE arama terimleri üret.',
    `Tam olarak ${maxQueries} kısa İngilizce arama ifadesi döndür (her biri 2-4 kelime, yalnızca JSON dizisi: ["query 1","query 2"]). Açıklama yazma.`,
    `Video fikri: ${prompt.slice(0, 400)}`,
    `Araştırma özeti:\n${factsText}`,
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: instruction }] }],
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 200,
          responseMimeType: 'application/json',
        },
      }),
      signal: controller.signal,
    });
    if (!res.ok) return fallback;
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const jsonMatch = rawText.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return fallback;
    const parsed = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(parsed)) return fallback;

    const cleanQueries: string[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const q = item
        .replace(/[^a-zA-Z0-9\s-]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 48);
      const lower = q.toLowerCase();
      if (q.length >= 3 && !seen.has(lower)) {
        seen.add(lower);
        cleanQueries.push(q);
      }
      if (cleanQueries.length >= maxQueries) break;
    }
    return cleanQueries.length > 0 ? cleanQueries : fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Picks the highest-quality MP4 video variant strictly capped at <= 1080p (NEVER 4K)
 * for 2 GB RAM safety.
 */
export function selectBestCappedPexelsVideoFile(
  files: Array<{
    file_type?: string;
    quality?: string;
    width?: number;
    height?: number;
    link?: string;
  }>,
  targetFormat: VideoFormat
): { link: string; width: number; height: number; mimeType: string } | null {
  const valid = files
    .filter((f) => {
      if (!f.link || !isAllowedStockHost(f.link, 'pexels')) return false;
      const ft = (f.file_type || '').toLowerCase();
      if (ft && !ft.includes('mp4')) return false;
      const w = Number(f.width || 0);
      const h = Number(f.height || 0);
      if (w < MIN_DIMENSION_PX || h < MIN_DIMENSION_PX) return false;
      // 2 GB RAM cap: strictly reject > 1080p short side (4K / 1440p)
      const shortSide = Math.min(w, h);
      const longSide = Math.max(w, h);
      if (shortSide > MAX_VIDEO_DIMENSION || longSide > 1920) return false;
      return true;
    })
    .map((f) => {
      const w = Number(f.width || 0);
      const h = Number(f.height || 0);
      const isPortrait = h > w;
      const orientBonus =
        targetFormat === '9:16'
          ? isPortrait
            ? 1000
            : 0
          : !isPortrait
            ? 1000
            : 0;
      const shortSide = Math.min(w, h);
      // Prefer crisp 720p-1080p without exceeding cap
      const resScore = shortSide >= 720 ? shortSide : shortSide * 0.7;
      return {
        link: f.link!,
        width: w,
        height: h,
        mimeType: f.file_type || 'video/mp4',
        score: orientBonus + resScore,
      };
    })
    .sort((a, b) => b.score - a.score);

  if (valid.length === 0) return null;
  const best = valid[0];
  return {
    link: best.link,
    width: best.width,
    height: best.height,
    mimeType: best.mimeType,
  };
}

/**
 * Picks the best Pixabay video variant strictly capped at <= 1080p (never 4K).
 */
export function selectBestCappedPixabayVideoFile(
  videos?: Record<string, { url?: string; width?: number; height?: number }>
): { link: string; width: number; height: number } | null {
  if (!videos || typeof videos !== 'object') return null;
  // Intentionally check `medium` and `small` before `large` so we never accidentally pull 4K
  const order = ['medium', 'large', 'small'];
  const candidates: Array<{ link: string; width: number; height: number; score: number }> = [];

  for (const key of order) {
    const v = videos[key];
    if (!v?.url || !isAllowedStockHost(v.url, 'pixabay')) continue;
    const w = Number(v.width || 0);
    const h = Number(v.height || 0);
    if (w < MIN_DIMENSION_PX || h < MIN_DIMENSION_PX) continue;
    const shortSide = Math.min(w, h);
    const longSide = Math.max(w, h);
    if (shortSide > MAX_VIDEO_DIMENSION || longSide > 1920) continue;
    candidates.push({
      link: v.url,
      width: w,
      height: h,
      score: shortSide,
    });
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length === 0) return null;
  return {
    link: candidates[0].link,
    width: candidates[0].width,
    height: candidates[0].height,
  };
}

/**
 * Metadata-first scoring & filtering:
 * - Filters out watermarked, low-res, overly short/long assets
 * - Strictly rejects > 1080p downloads (2 GB RAM protection)
 * - Strongly prefers matching orientation (`9:16` vertical, `16:9` horizontal)
 * - Deduplicates by `provider:id` and `downloadUrl`
 */
export function scoreAndFilterStockCandidates(
  candidates: StockCandidate[],
  targetFormat: VideoFormat,
  usedIds: Set<string>,
  usedUrls: Set<string>
): StockCandidate[] {
  const scored: Array<{ c: StockCandidate; score: number }> = [];
  const seenLocal = new Set<string>();

  for (const c of candidates) {
    if (c.isWatermarked || WATERMARK_HINT_RE.test(`${c.tags} ${c.author} ${c.sourceUrl}`)) {
      continue;
    }
    if (!isSafeHttpsUrl(c.downloadUrl)) continue;
    const uniqueKey = `${c.provider}:${c.id}`;
    if (usedIds.has(uniqueKey) || usedUrls.has(c.downloadUrl) || seenLocal.has(uniqueKey)) {
      continue;
    }
    if (c.width < MIN_DIMENSION_PX || c.height < MIN_DIMENSION_PX) continue;

    const shortSide = Math.min(c.width, c.height);
    const longSide = Math.max(c.width, c.height);
    if (shortSide > MAX_VIDEO_DIMENSION || longSide > 1920) continue;

    if (c.kind === 'video') {
      const dur = c.durationSec ?? 0;
      if (dur < MIN_VIDEO_DURATION_SEC || dur > MAX_VIDEO_DURATION_SEC) continue;
    }

    const ratio = c.width / c.height;
    const isPortrait = ratio <= 0.88;
    const isLandscape = ratio >= 1.12;
    let score = 0;

    if (targetFormat === '9:16') {
      score += isPortrait ? 60 : isLandscape ? 12 : 32;
    } else {
      score += isLandscape ? 60 : isPortrait ? 12 : 32;
    }

    // Prefer short videos slightly for lively pacing, mix photos nicely
    score += c.kind === 'video' ? 18 : 10;
    if (shortSide >= 720 && shortSide <= MAX_VIDEO_DIMENSION) score += 15;
    if (c.provider === 'pexels') score += 5;

    if (c.kind === 'video' && c.durationSec) {
      if (c.durationSec >= 4 && c.durationSec <= 15) score += 12;
      else if (c.durationSec > 20) score -= 5;
    }

    seenLocal.add(uniqueKey);
    scored.push({ c, score });
  }

  return scored.sort((a, b) => b.score - a.score).map((x) => x.c);
}

async function fetchJsonSafely(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<unknown | null> {
  if (!isSafeHttpsUrl(url) || signal?.aborted) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers,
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

async function searchPexelsCandidates(params: {
  query: string;
  targetFormat: VideoFormat;
  apiKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<StockCandidate[]> {
  const { query, targetFormat, apiKey, fetchImpl, timeoutMs, signal } = params;
  const orient = targetFormat === '9:16' ? 'portrait' : 'landscape';
  const headers = { Authorization: apiKey };
  const out: StockCandidate[] = [];

  const videoUrl = `${PEXELS_API_BASE}/videos/search?query=${encodeURIComponent(
    query
  )}&orientation=${orient}&size=medium&per_page=5`;
  const vJson = (await fetchJsonSafely(videoUrl, headers, fetchImpl, timeoutMs, signal)) as {
    videos?: Array<{
      id: number;
      width?: number;
      height?: number;
      duration?: number;
      url?: string;
      user?: { name?: string; url?: string };
      video_files?: Array<{
        file_type?: string;
        quality?: string;
        width?: number;
        height?: number;
        link?: string;
      }>;
    }>;
  } | null;

  for (const v of vJson?.videos ?? []) {
    const chosen = selectBestCappedPexelsVideoFile(v.video_files ?? [], targetFormat);
    if (!chosen || !v.url) continue;
    out.push({
      provider: 'pexels',
      id: String(v.id),
      kind: 'video',
      width: chosen.width,
      height: chosen.height,
      durationSec: Number(v.duration ?? 0),
      downloadUrl: chosen.link,
      sourceUrl: v.url,
      author: v.user?.name || 'Pexels Creator',
      authorUrl: v.user?.url,
      mimeType: chosen.mimeType,
      tags: query,
    });
  }

  const photoUrl = `${PEXELS_API_BASE}/v1/search?query=${encodeURIComponent(
    query
  )}&orientation=${orient}&per_page=4`;
  const pJson = (await fetchJsonSafely(photoUrl, headers, fetchImpl, timeoutMs, signal)) as {
    photos?: Array<{
      id: number;
      width?: number;
      height?: number;
      url?: string;
      photographer?: string;
      photographer_url?: string;
      alt?: string;
      src?: { large2x?: string; large?: string };
    }>;
  } | null;

  for (const p of pJson?.photos ?? []) {
    const link = p.src?.large || p.src?.large2x;
    if (!link || !isAllowedStockHost(link, 'pexels') || !p.url) continue;
    const rawW = Number(p.width || 1280);
    const rawH = Number(p.height || 720);
    const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(1, Math.min(rawW, rawH)));
    out.push({
      provider: 'pexels',
      id: `p_${p.id}`,
      kind: 'image',
      width: Math.round(rawW * scale),
      height: Math.round(rawH * scale),
      downloadUrl: link,
      sourceUrl: p.url,
      author: p.photographer || 'Pexels Photographer',
      authorUrl: p.photographer_url,
      mimeType: 'image/jpeg',
      tags: p.alt || query,
    });
  }

  return out;
}

async function searchPixabayCandidates(params: {
  query: string;
  targetFormat: VideoFormat;
  apiKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<StockCandidate[]> {
  const { query, targetFormat, apiKey, fetchImpl, timeoutMs, signal } = params;
  const out: StockCandidate[] = [];

  const videoUrl = `${PIXABAY_API_BASE}/videos/?key=${encodeURIComponent(
    apiKey
  )}&q=${encodeURIComponent(query)}&per_page=5&safesearch=true`;
  const vJson = (await fetchJsonSafely(videoUrl, {}, fetchImpl, timeoutMs, signal)) as {
    hits?: Array<{
      id: number;
      duration?: number;
      pageURL?: string;
      tags?: string;
      user?: string;
      videos?: Record<string, { url?: string; width?: number; height?: number }>;
    }>;
  } | null;

  for (const h of vJson?.hits ?? []) {
    const chosen = selectBestCappedPixabayVideoFile(h.videos);
    if (!chosen || !h.pageURL) continue;
    out.push({
      provider: 'pixabay',
      id: String(h.id),
      kind: 'video',
      width: chosen.width,
      height: chosen.height,
      durationSec: Number(h.duration ?? 0),
      downloadUrl: chosen.link,
      sourceUrl: h.pageURL,
      author: h.user || 'Pixabay Creator',
      mimeType: 'video/mp4',
      tags: h.tags || query,
    });
  }

  const orient = targetFormat === '9:16' ? 'vertical' : 'horizontal';
  const photoUrl = `${PIXABAY_API_BASE}/?key=${encodeURIComponent(
    apiKey
  )}&q=${encodeURIComponent(query)}&image_type=photo&orientation=${orient}&per_page=4&safesearch=true`;
  const pJson = (await fetchJsonSafely(photoUrl, {}, fetchImpl, timeoutMs, signal)) as {
    hits?: Array<{
      id: number;
      webformatURL?: string;
      largeImageURL?: string;
      imageWidth?: number;
      imageHeight?: number;
      pageURL?: string;
      tags?: string;
      user?: string;
    }>;
  } | null;

  for (const p of pJson?.hits ?? []) {
    const link = p.largeImageURL || p.webformatURL;
    if (!link || !isAllowedStockHost(link, 'pixabay') || !p.pageURL) continue;
    const rawW = Number(p.imageWidth || 1280);
    const rawH = Number(p.imageHeight || 720);
    const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(1, Math.min(rawW, rawH)));
    out.push({
      provider: 'pixabay',
      id: `p_${p.id}`,
      kind: 'image',
      width: Math.round(rawW * scale),
      height: Math.round(rawH * scale),
      downloadUrl: link,
      sourceUrl: p.pageURL,
      author: p.user || 'Pixabay Contributor',
      mimeType: 'image/jpeg',
      tags: p.tags || query,
    });
  }

  return out;
}

/**
 * Safely revokes blob object URLs for temporary stock media items (used on Abort or post-export cleanup).
 */
export function cleanupTemporaryStockMedia(items: MediaItem[]): number {
  let cleaned = 0;
  for (const item of items) {
    if (!item.isTemporaryStock) continue;
    if (typeof item.url === 'string' && item.url.startsWith('blob:')) {
      try {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(item.url);
        }
        cleaned += 1;
      } catch {
        // Ignore revoke errors
      }
    }
  }
  return cleaned;
}

/**
 * End-to-end Zero Mod royalty-free stock fetcher:
 * - Requires user-provided Pexels or Pixabay key (returns clear Turkish warning if missing).
 * - Uses `gemini-3.5-flash-lite` ONLY (with deterministic local fallback) for English scene queries.
 * - Metadata scoring first -> downloads <= 1080p clips/photos sequentially one-by-one.
 * - Aborts cleanly and frees partial object URLs on AbortSignal.
 */
export async function fetchStockMediaForZeroMode(
  options: FetchStockMediaOptions
): Promise<FetchStockMediaResult> {
  const pexelsKey = (options.pexelsApiKey ?? '').trim();
  const pixabayKey = (options.pixabayApiKey ?? '').trim();

  if (!pexelsKey && !pixabayKey) {
    return {
      items: [],
      attributions: [],
      queriesUsed: [],
      missingKeys: true,
      warning: MISSING_STOCK_KEY_MESSAGE,
    };
  }

  const fetchImpl = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return {
      items: [],
      attributions: [],
      queriesUsed: [],
      missingKeys: false,
      warning: 'Ağ bağlantısı kullanılamıyor.',
    };
  }

  const targetCount = Math.max(1, Math.min(8, Math.round(options.targetCount || 4)));
  const timeoutMs = options.timeoutMs ?? 12_000;
  const { signal } = options;

  const queries = await buildStockSearchQueries({
    prompt: options.prompt,
    intentSpec: options.intentSpec,
    researchFacts: options.researchFacts,
    targetCount,
    geminiApiKey: options.geminiApiKey,
    signal,
    fetchImpl,
  });

  if (signal?.aborted) {
    return { items: [], attributions: [], queriesUsed: queries, missingKeys: false, aborted: true };
  }

  const usedIds = new Set<string>();
  const usedUrls = new Set<string>(options.existingMediaUrls ?? []);
  const selectedCandidates: StockCandidate[] = [];

  // Phase 1: Metadata-only search & scoring (2 GB RAM safe — zero video bytes loaded yet)
  for (const query of queries) {
    if (signal?.aborted || selectedCandidates.length >= targetCount) break;
    const pool: StockCandidate[] = [];

    if (pexelsKey) {
      const px = await searchPexelsCandidates({
        query,
        targetFormat: options.targetFormat,
        apiKey: pexelsKey,
        fetchImpl,
        timeoutMs,
        signal,
      });
      pool.push(...px);
    }

    if (pixabayKey && (pool.length < 2 || !pexelsKey)) {
      const pb = await searchPixabayCandidates({
        query,
        targetFormat: options.targetFormat,
        apiKey: pixabayKey,
        fetchImpl,
        timeoutMs,
        signal,
      });
      pool.push(...pb);
    }

    const ranked = scoreAndFilterStockCandidates(pool, options.targetFormat, usedIds, usedUrls);
    if (ranked.length > 0) {
      const chosen = ranked[0];
      usedIds.add(`${chosen.provider}:${chosen.id}`);
      usedUrls.add(chosen.downloadUrl);
      selectedCandidates.push(chosen);
    }
  }

  if (signal?.aborted) {
    return { items: [], attributions: [], queriesUsed: queries, missingKeys: false, aborted: true };
  }

  if (selectedCandidates.length === 0) {
    return {
      items: [],
      attributions: [],
      queriesUsed: queries,
      missingKeys: false,
      warning: 'Konuyla eşleşen telifsiz stok medya bulunamadı.',
    };
  }

  // Phase 2: Sequential one-by-one download (2 GB RAM protection)
  const items: MediaItem[] = [];
  const attributions: StockMediaAttribution[] = [];

  for (let i = 0; i < selectedCandidates.length; i += 1) {
    if (signal?.aborted) {
      cleanupTemporaryStockMedia(items);
      return {
        items: [],
        attributions: [],
        queriesUsed: queries,
        missingKeys: false,
        aborted: true,
      };
    }

    const cand = selectedCandidates[i];
    options.onProgress?.({
      current: i + 1,
      total: selectedCandidates.length,
      message: `Stok medya indiriliyor: ${i + 1}/${selectedCandidates.length}`,
      detail: `${cand.provider === 'pexels' ? 'Pexels' : 'Pixabay'} · ${cand.kind === 'video' ? 'Video' : 'Fotoğraf'} (${cand.width}×${cand.height})`,
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const res = await fetchImpl(cand.downloadUrl, {
        method: 'GET',
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const blob = await res.blob();
      if (!blob || blob.size === 0) continue;

      const objectUrl =
        typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
          ? URL.createObjectURL(blob)
          : cand.downloadUrl;

      const attribution: StockMediaAttribution = {
        provider: cand.provider,
        id: cand.id,
        author: cand.author,
        authorUrl: cand.authorUrl,
        sourceUrl: cand.sourceUrl,
        kind: cand.kind,
      };

      const ext = cand.kind === 'video' ? 'mp4' : 'jpg';
      const item: MediaItem = {
        id: `stock_${cand.provider}_${cand.id}_${Date.now()}_${i}`,
        name: `${cand.provider}_${cand.tags.slice(0, 24).replace(/[^a-zA-Z0-9]+/g, '_')}.${ext}`,
        kind: cand.kind,
        mimeType: cand.mimeType || blob.type || (cand.kind === 'video' ? 'video/mp4' : 'image/jpeg'),
        url: objectUrl,
        size: blob.size,
        duration: cand.kind === 'video' ? cand.durationSec : undefined,
        width: cand.width,
        height: cand.height,
        lastModified: Date.now(),
        isTemporaryStock: true,
        stockAttribution: attribution,
      };

      items.push(item);
      attributions.push(attribution);
    } catch {
      if (signal?.aborted) {
        cleanupTemporaryStockMedia(items);
        return {
          items: [],
          attributions: [],
          queriesUsed: queries,
          missingKeys: false,
          aborted: true,
        };
      }
      // Skip single failed download without crashing the whole run
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  return {
    items,
    attributions,
    queriesUsed: queries,
    missingKeys: false,
    warning: items.length === 0 ? 'Stok medyalar indirilemedi; ağ bağlantısını kontrol edin.' : undefined,
  };
}
