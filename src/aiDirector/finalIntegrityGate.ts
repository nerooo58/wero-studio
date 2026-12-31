import { MediaItem, MediaScene, MediaSlot, OutputLanguage, Scene, SceneType } from '../types';
import { SubtitleSegment } from '../subtitles/types';
import { getMediaSlotCount } from '../scenes/mediaSlots';
import { TEMPLATE_CATALOG, queryTopTemplatesForScene } from '../scenes/templates/catalog';
import { compactDisplayText } from './localCopywriter';
import {
  containsMediaFilenameLeak,
  sanitizeMediaFilenameLeak,
  sanitizePromptLeak,
  verifyVisibleSceneTextSources,
} from './promptLeakSanitizer';
import { PromptRulebook, ResearchFact } from './types';
import {
  collectStockMetadataStrings,
  hasGroundedNumericSeriesSignal,
  isStockProviderTextLeak,
} from './textPolicy';
import { SAFE_NEUTRAL_TEMPLATE, hasSeriesEpisodeIntent } from './editorialGuards';
import { recordFieldProvenance } from './fieldProvenance';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';

export interface FinalIntegrityAudit {
  requiredMediaSlots: number;
  emptyMediaSlots: number;
  uniqueTemplatesUsed: number;
  targetTemplatesCount?: number;
  repeatedTemplatesCount: number;
  adjacentRepeatedMediaCount: number;
  repeatedTextCount: number;
  hydratedSlotsCount: number;
  replacedTemplatesCount: number;
  replacedMediaCount: number;
  rewrittenTextsCount: number;
  controlledReuseCount?: number;
  filenameLeaksStripped?: number;
  stockMetadataLeaksStripped?: number;
  ungroundedSeriesLabelsStripped?: number;
}

export interface RunFinalIntegrityGateParams {
  scenes: Scene[];
  visualItems: MediaItem[];
  researchFacts?: ResearchFact[];
  subtitles?: SubtitleSegment[];
  userPrompt: string;
  rulebook?: PromptRulebook;
  targetTemplatesCount?: number;
  heroMediaId?: string;
  outputLanguage?: OutputLanguage;
  /** 'repair' (default) repairs last-resort violations; 'audit_only' is strictly read-only. */
  mode?: 'repair' | 'audit_only';
}

export interface RunFinalIntegrityGateResult {
  scenes: Scene[];
  audit: FinalIntegrityAudit;
}

const TR_STOP_WORDS = new Set([
  've',
  'ile',
  'bir',
  'bu',
  'su',
  'şu',
  'da',
  'de',
  'ki',
  'mi',
  'mu',
  'mü',
  'icin',
  'gibi',
  'ama',
  'fakat',
  'ancak',
  'olarak',
  'daha',
  'cok',
  'en',
  'her',
  'ya',
  'veya',
  'hem',
  'ise',
  'ne',
  'var',
  'yok',
]);

export const FOCAL_CROP_PRESETS: ReadonlyArray<{ x: number; y: number }> = [
  { x: 0.5, y: 0.45 },
  { x: 0.32, y: 0.4 },
  { x: 0.68, y: 0.55 },
  { x: 0.5, y: 0.3 },
  { x: 0.5, y: 0.68 },
  { x: 0.36, y: 0.62 },
  { x: 0.64, y: 0.35 },
];

const EDITORIAL_ANGLE_TITLES: readonly string[] = [
  'Kritik Dönüm Noktası',
  'Bilimsel Kanıtlar',
  'Zincirleme Etki',
  'Zamanın İzleri',
  'Büyük Kırılma Anı',
  'Gözden Kaçan Detay',
  'İklim ve Doğa Dengesi',
  'Hayatta Kalma Mücadelesi',
  'Sessiz Dönüşüm',
  'Tarihin Dönemeci',
  'Yeni Bir Çağ',
  'Derinlemesine Bakış',
  'Neden Önemli?',
  'Öne Çıkan Bulgu',
  'Gerçek Tablo',
  'Sonraki Aşama',
];

const EDITORIAL_ANGLE_TITLES_EN: readonly string[] = [
  'Critical Turning Point',
  'Key Evidence',
  'Chain Reaction',
  'Traces in Time',
  'Major Breakthrough',
  'Overlooked Detail',
  'Changing Balance',
  'Real-World Impact',
  'Silent Shift',
  'Historic Crossroads',
  'A New Chapter',
  'Closer Look',
  'Why It Matters',
  'Standout Finding',
  'The Bigger Picture',
  'What Comes Next',
];

const EDITORIAL_ANGLE_SUBTITLES: readonly string[] = [
  'Farklı kaynaklardan derlenen temel bulgular akışı netleştiriyor.',
  'Olayların sırası neden ve sonuç ilişkisini görünür kılıyor.',
  'Küresel ölçekteki değişim ekosistemin tamamını etkiledi.',
  'Doğadaki denge kısa sürede beklenmedik bir yöne evrildi.',
  'Araştırma verileri bu anın belirleyici olduğunu gösteriyor.',
  'Süreç yalnızca tek bir olayla sınırlı kalmadan yayıldı.',
  'Katmanlardaki izler geçmişe dair somut ipuçları taşıyor.',
  'Bu kırılma günümüzdeki yapının temelini hazırladı.',
  'Zaman içinde oluşan farklar net bir tablo ortaya koyuyor.',
  'İkinci bakışta asıl belirleyici etkenler öne çıkıyor.',
  'Değişimin hızı tüm canlılar için yeni şartlar yarattı.',
  'Adım adım ilerleyen süreç kalıcı bir iz bıraktı.',
  'Karşılaştırmalı veriler hikâyenin eksik parçasını tamamlıyor.',
  'Bu bölüm anlatımın en kritik ayrıntısını odak noktasına alıyor.',
  'Fosil ve kayıt verileri aynı noktada birleşiyor.',
  'Özet tablo tüm süreci sade ve anlaşılır kılıyor.',
];

const EDITORIAL_ANGLE_SUBTITLES_EN: readonly string[] = [
  'Key findings from multiple records bring the timeline into sharp focus.',
  'The sequence of events reveals how cause and effect connected.',
  'Rapid shifts across the system reshaped everything that followed.',
  'Hidden patterns quickly turned into an unexpected turning point.',
  'Recorded evidence points to this moment as the decisive catalyst.',
  'What started in one place soon rippled across the wider story.',
  'Physical traces left behind carry clear clues about the past.',
  'That structural break laid the groundwork for what exists today.',
  'Comparing each stage side by side highlights the real shift.',
  'On a second look, the main driving factor stands out clearly.',
  'The pace of change created entirely new conditions overnight.',
  'Step by step, the transformation left a lasting mark.',
  'Side-by-side data fills in the missing piece of the timeline.',
  'This section zooms in on the most overlooked turning point.',
  'Independent records point back to the very same conclusion.',
  'A clear overview ties every detail of the story together.',
];

/**
 * Normalizes Turkish text for reliable duplicate & overlap detection:
 * lowercase tr-TR, diacritic folding, punctuation strip, whitespace collapse.
 */
export function normalizeTurkishTextForDedup(text: string): string {
  return (text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getMeaningfulWords(normalizedText: string): string[] {
  return normalizedText
    .split(' ')
    .filter((w) => w.length >= 2 && !TR_STOP_WORDS.has(w));
}

/**
 * Computes word overlap ratio (0..1) using min-set containment so short cloned
 * titles/sentences are caught reliably even when one side has a few extra words.
 */
export function computeWordOverlapRatio(a: string, b: string): number {
  const normA = normalizeTurkishTextForDedup(a);
  const normB = normalizeTurkishTextForDedup(b);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  const wordsA = new Set(getMeaningfulWords(normA));
  const wordsB = new Set(getMeaningfulWords(normB));
  if (wordsA.size === 0 || wordsB.size === 0) return normA === normB ? 1 : 0;

  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared += 1;
  }
  const denom = Math.min(wordsA.size, wordsB.size);
  return denom > 0 ? shared / denom : 0;
}

/**
 * Pre-tokenized index for fast duplicate/overlap checking without O(n^2)
 * regex + Set allocations on long timelines (10:11+ videos).
 */
class NormalizedTextIndex {
  private readonly exact = new Set<string>();
  private readonly entries: Array<{ norm: string; words: Set<string>; size: number }> = [];
  private readonly maxScanned: number;

  constructor(maxScanned = 64) {
    this.maxScanned = maxScanned;
  }

  add(rawOrNorm: string): void {
    const norm = normalizeTurkishTextForDedup(rawOrNorm);
    if (!norm || this.exact.has(norm)) return;
    this.exact.add(norm);
    const words = new Set(getMeaningfulWords(norm));
    this.entries.push({ norm, words, size: words.size });
  }

  hasDuplicate(candidate: string, threshold = 0.65): boolean {
    const norm = normalizeTurkishTextForDedup(candidate);
    if (!norm) return false;
    if (this.exact.has(norm)) return true;

    const candWords = new Set(getMeaningfulWords(norm));
    const candSize = candWords.size;
    if (candSize === 0) return false;

    const startIdx = Math.max(0, this.entries.length - this.maxScanned);
    for (let i = this.entries.length - 1; i >= startIdx; i -= 1) {
      const entry = this.entries[i];
      if (entry.size === 0) continue;
      // Fast early exit when token counts cannot meet overlap threshold
      const minSize = Math.min(candSize, entry.size);
      if (minSize === 0) continue;
      let shared = 0;
      const iterSet = candSize <= entry.size ? candWords : entry.words;
      const checkSet = candSize <= entry.size ? entry.words : candWords;
      const needed = Math.ceil(minSize * threshold);
      let checked = 0;
      for (const w of iterSet) {
        if (checkSet.has(w)) {
          shared += 1;
          if (shared >= needed) return true;
        }
        checked += 1;
        // Early exit if remaining tokens cannot possibly reach `needed`
        if (shared + (minSize - checked) < needed) break;
      }
    }
    return false;
  }
}

/**
 * Returns true if candidate text matches an already-used normalized text exactly
 * OR has meaningful word overlap >= threshold (default 0.65).
 * Uses token-set caching and early exit to prevent O(n^2) main-thread stalls.
 */
export function isDuplicateNormalizedText(
  candidate: string,
  usedNormalizedTexts: Set<string>,
  threshold = 0.65
): boolean {
  const norm = normalizeTurkishTextForDedup(candidate);
  if (!norm) return false;
  if (usedNormalizedTexts.has(norm)) return true;

  const candWords = new Set(getMeaningfulWords(norm));
  const candSize = candWords.size;
  if (candSize === 0) return false;

  // Bounded scan cap protects 2 GB RAM devices from O(n^2) stalls on 100+ scene videos
  let scanned = 0;
  for (const existing of usedNormalizedTexts) {
    if (!existing) continue;
    scanned += 1;
    if (scanned > 80) break;
    const existWords = new Set(getMeaningfulWords(existing));
    const existSize = existWords.size;
    if (existSize === 0) continue;
    const minSize = Math.min(candSize, existSize);
    const needed = Math.ceil(minSize * threshold);
    let shared = 0;
    let checked = 0;
    const iterSet = candSize <= existSize ? candWords : existWords;
    const checkSet = candSize <= existSize ? existWords : candWords;
    for (const w of iterSet) {
      if (checkSet.has(w)) {
        shared += 1;
        if (shared >= needed) return true;
      }
      checked += 1;
      if (shared + (minSize - checked) < needed) break;
    }
  }
  return false;
}

/**
 * Extracts distinct, clean, short Turkish sentences from Wikipedia / research facts.
 */
export function extractDistinctFactSentences(
  researchFacts: ResearchFact[] | undefined
): string[] {
  if (!Array.isArray(researchFacts) || researchFacts.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();

  for (const fact of researchFacts) {
    const rawParts = [
      ...(fact.summary || '').split(/(?<=[.!?])\s+/),
      ...(fact.numbers || []).map((n) => (typeof n === 'string' ? n : n.sourceText || n.raw)),
    ];
    for (const part of rawParts) {
      const cleaned = part.replace(/\s+/g, ' ').trim();
      if (cleaned.length < 18 || cleaned.length > 140) continue;
      if (!isDuplicateNormalizedText(cleaned, seen, 0.7)) {
        seen.add(normalizeTurkishTextForDedup(cleaned));
        out.push(cleaned);
      }
    }
  }
  return out;
}

/**
 * Builds a distinct title and subtitle pair that does NOT collide with `usedNormalizedTexts`
 * and strictly passes `sanitizePromptLeak`.
 */
export function buildDistinctCopyPair(params: {
  seedIndex: number;
  usedNormalizedTexts: Set<string>;
  factSentences: string[];
  factCursor: { value: number };
  subtitles?: SubtitleSegment[];
  userPrompt: string;
  rulebook?: PromptRulebook;
  isCta?: boolean;
  outputLanguage?: OutputLanguage;
}): { title: string; subtitle: string } {
  const {
    seedIndex,
    usedNormalizedTexts,
    factSentences,
    factCursor,
    subtitles,
    userPrompt,
    rulebook,
    isCta,
  } = params;
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const titlePool = isEn ? EDITORIAL_ANGLE_TITLES_EN : EDITORIAL_ANGLE_TITLES;
  const subPool = isEn ? EDITORIAL_ANGLE_SUBTITLES_EN : EDITORIAL_ANGLE_SUBTITLES;

  const sanitize = (raw: string, fallback: string, kind: 'scene_title' | 'scene_subtitle') =>
    sanitizePromptLeak({
      candidate: raw,
      userPrompt,
      rulebook,
      defaultFallback: fallback,
      kind,
      outputLanguage,
    });

  if (isCta) {
    return isEn
      ? {
          title: 'Next Chapter Starts Below',
          subtitle: 'Share your thoughts in the comments and watch the next story.',
        }
      : {
          title: 'Bir Sonraki Bölümde Görüşelim',
          subtitle: 'Düşüncelerini yorumlarda paylaşabilirsin.',
        };
  }

  // 1. Prefer unused researchFact sentence
  let factLoopGuard = 0;
  const maxFactLoops = factSentences.length + 1;
  while (factCursor.value < factSentences.length && factLoopGuard++ < maxFactLoops) {
    const sentence = factSentences[factCursor.value];
    factCursor.value += 1;
    const words = sentence.split(/\s+/);
    const shortTitle = compactDisplayText(words.slice(0, Math.min(4, words.length)).join(' '), 44);
    const safeTitle = sanitize(shortTitle, titlePool[seedIndex % titlePool.length], 'scene_title');
    const safeSub = sanitize(compactDisplayText(sentence, 108), subPool[seedIndex % subPool.length], 'scene_subtitle');
    if (
      safeTitle &&
      !isDuplicateNormalizedText(safeTitle, usedNormalizedTexts, 0.65) &&
      !isDuplicateNormalizedText(safeSub, usedNormalizedTexts, 0.65)
    ) {
      return { title: safeTitle, subtitle: safeSub };
    }
  }

  // 2. Try unused subtitle segment copy
  if (Array.isArray(subtitles) && subtitles.length > 0) {
    for (let i = 0; i < subtitles.length; i += 1) {
      const idx = (seedIndex + i) % subtitles.length;
      const text = subtitles[idx].words.map((w) => w.text).join(' ').trim();
      if (text.length < 10) continue;
      const words = text.split(/\s+/);
      const t = sanitize(compactDisplayText(words.slice(0, 4).join(' '), 42), '', 'scene_title');
      const s = sanitize(compactDisplayText(text, 104), '', 'scene_subtitle');
      if (t && !isDuplicateNormalizedText(t, usedNormalizedTexts, 0.65)) {
        return { title: t, subtitle: s };
      }
    }
  }

  // 3. Cycle through clean editorial angles until guaranteed unique
  for (let offset = 0; offset < titlePool.length; offset += 1) {
    const i = (seedIndex + offset) % titlePool.length;
    const candidateTitle = titlePool[i];
    const candidateSub = subPool[i];
    if (!isDuplicateNormalizedText(candidateTitle, usedNormalizedTexts, 0.65)) {
      return {
        title: sanitize(candidateTitle, candidateTitle, 'scene_title'),
        subtitle: sanitize(candidateSub, candidateSub, 'scene_subtitle'),
      };
    }
  }

  return {
    title: isEn ? 'Fresh Perspective' : 'Yeni Bakış Açısı',
    subtitle: isEn
      ? 'A closer look at the next key detail in the story.'
      : 'Anlatımdaki öne çıkan bir sonraki detay.',
  };
}

/**
 * Returns the canonical uniqueness key for a scene template.
 */
export function getSceneTemplateKey(type: SceneType, templateId?: number): string {
  const tid =
    typeof templateId === 'number' && Number.isFinite(templateId) && templateId >= 1
      ? Math.round(templateId)
      : 1;
  return `${type}:${tid}`;
}

/**
 * Counts how many distinct media slots are required across the entire scene list,
 * accounting for multi-slot templates (2, 3, or 4 media boxes).
 */
export function computeRequiredMediaSlots(
  scenes: Array<{ type?: string; templateId?: number }>
): number {
  let total = 0;
  for (const sc of scenes) {
    if (sc.type === 'media') {
      total += Math.max(1, getMediaSlotCount(sc.templateId ?? 1));
    }
  }
  return total;
}

/**
 * Picks an unused template from the 240-template catalog (`TEMPLATE_CATALOG`):
 * - Strictly avoids `usedTemplateIds` across the whole video.
 * - For `media`, prefers 1-slot templates when `availableUniqueMedia <= 1` or multi-slot supply is low
 *   so NO empty placeholder slot is ever introduced.
 * - Never picks `stat` without real numeric values.
 * - If all candidates are exhausted, strictly avoids the last 5 scenes (`recentKeys`).
 */
export function pickHardUniqueTemplate(params: {
  preferredType: SceneType;
  allowedTypes?: SceneType[];
  usedTemplateIds: Set<string>;
  recentTemplateKeys: string[];
  hasVisuals: boolean;
  availableUniqueMediaCount: number;
  hasRealNumbers: boolean;
  preferSingleSlotMedia?: boolean;
  hasSeriesSignal?: boolean;
}): { type: SceneType; templateId: number } {
  const {
    preferredType,
    usedTemplateIds,
    recentTemplateKeys,
    hasVisuals,
    availableUniqueMediaCount,
    hasRealNumbers,
    preferSingleSlotMedia,
    hasSeriesSignal,
  } = params;

  const usedCounts = new Map<string, number>();
  usedTemplateIds.forEach((k) => usedCounts.set(k, 1));
  const candidateTypes: SceneType[] =
    params.allowedTypes ??
    (preferredType === 'cta'
      ? ['cta', 'title']
      : preferredType === 'media'
        ? hasVisuals && availableUniqueMediaCount > 0
          ? ['media', 'cards', 'list', 'title']
          : ['cards', 'list', 'title']
        : preferredType === 'stat' && hasRealNumbers
          ? ['stat', 'cards', 'list', 'title']
          : hasVisuals && availableUniqueMediaCount > 0
            ? [preferredType === 'stat' ? 'cards' : preferredType, 'media', 'cards', 'list', 'title']
            : [preferredType === 'stat' ? 'cards' : preferredType, 'cards', 'list', 'title']);

  // Score only top 5 semantically eligible pre-indexed candidates (slot count strictly bounded by availableUniqueMediaCount)
  const topCandidates = queryTopTemplatesForScene({
    category: preferredType,
    allowedCategories: candidateTypes,
    hasVisuals: hasVisuals && availableUniqueMediaCount > 0,
    availableVisualCount: availableUniqueMediaCount,
    hasRealNumbers,
    hasSeriesSignal,
    maxVisualNeed:
      preferSingleSlotMedia || availableUniqueMediaCount < 2
        ? 1
        : Math.min(4, Math.max(1, availableUniqueMediaCount)),
    preferredVisualNeed: 1,
    recentTemplateKeys,
    cooldownWindow: 3,
    usedTemplateCounts: usedCounts,
    limit: 5,
  });

  if (topCandidates.length > 0) {
    const unusedTop = topCandidates.find((c) => !usedTemplateIds.has(c.entry.key));
    const best = unusedTop ?? topCandidates[0];
    return { type: best.entry.category, templateId: best.entry.id };
  }

  // Safe ultimate fallback — strictly avoid repeating the immediately preceding scene's templateId
  const prevKey = recentTemplateKeys[recentTemplateKeys.length - 1] ?? '';
  const prevTplIdStr = prevKey.split(':')[1];
  const prevTplId = prevTplIdStr ? Number(prevTplIdStr) : -1;
  const fallbackType: SceneType = hasVisuals && preferredType === 'media' ? 'media' : 'cards';
  const fallbackIds = (TEMPLATE_CATALOG[fallbackType] ?? []).map((m) => m.id);
  const nonPrevId = fallbackIds.find((id) => id !== prevTplId) ?? (prevTplId === 1 ? 2 : 1);
  return { type: fallbackType, templateId: nonPrevId };
}

function chooseMediaForSlot(params: {
  sceneIndex: number;
  slotIndex: number;
  visualItems: MediaItem[];
  usedMediaIds: Set<string>;
  lastUsedSceneIndex: Map<string, number>;
  forbiddenInThisScene: Set<string>;
  prevSceneMediaIds: Set<string>;
  heroMediaId?: string;
  isFirstMediaScene: boolean;
}): { item: MediaItem; reused: boolean; focal: { x: number; y: number } } {
  const {
    sceneIndex,
    slotIndex,
    visualItems,
    usedMediaIds,
    lastUsedSceneIndex,
    forbiddenInThisScene,
    prevSceneMediaIds,
    heroMediaId,
    isFirstMediaScene,
  } = params;

  const focal = FOCAL_CROP_PRESETS[(sceneIndex * 2 + slotIndex) % FOCAL_CROP_PRESETS.length];

  // 0. First media slot of opening scene prefers highest-contrast hero media if not forbidden
  if (isFirstMediaScene && slotIndex === 0 && heroMediaId) {
    const hero = visualItems.find((v) => v.id === heroMediaId);
    if (hero && !forbiddenInThisScene.has(hero.id) && !prevSceneMediaIds.has(hero.id)) {
      return { item: hero, reused: usedMediaIds.has(hero.id), focal };
    }
  }

  // 1. Strictly unused media across entire timeline (and not in prev scene / this scene)
  const unused = visualItems.find(
    (v) =>
      !usedMediaIds.has(v.id) &&
      !forbiddenInThisScene.has(v.id) &&
      !prevSceneMediaIds.has(v.id)
  );
  if (unused) {
    return { item: unused, reused: false, focal };
  }

  // 2. Any unused media not in this scene (fallback if prevSceneMediaIds somehow held everything)
  const anyUnused = visualItems.find(
    (v) => !usedMediaIds.has(v.id) && !forbiddenInThisScene.has(v.id)
  );
  if (anyUnused) {
    return { item: anyUnused, reused: false, focal };
  }

  // 3. Pool exhausted: pick media used >= 3 scenes ago AND NOT in previous scene AND NOT in this scene
  const coolDownCandidates = visualItems
    .filter((v) => {
      if (forbiddenInThisScene.has(v.id) || prevSceneMediaIds.has(v.id)) return false;
      const lastIdx = lastUsedSceneIndex.get(v.id);
      return lastIdx === undefined || sceneIndex - lastIdx >= 3;
    })
    .sort((a, b) => (lastUsedSceneIndex.get(a.id) ?? -99) - (lastUsedSceneIndex.get(b.id) ?? -99));

  if (coolDownCandidates.length > 0) {
    return { item: coolDownCandidates[0], reused: true, focal };
  }

  // 4. Least recently used media NOT in previous scene AND NOT in this scene
  const nonAdjacent = visualItems
    .filter((v) => !forbiddenInThisScene.has(v.id) && !prevSceneMediaIds.has(v.id))
    .sort((a, b) => (lastUsedSceneIndex.get(a.id) ?? -99) - (lastUsedSceneIndex.get(b.id) ?? -99));

  if (nonAdjacent.length > 0) {
    return { item: nonAdjacent[0], reused: true, focal };
  }

  // 5. Extreme case (e.g. only 1-2 files in whole project): pick least recently used not in this scene
  const nonSame = visualItems
    .filter((v) => !forbiddenInThisScene.has(v.id))
    .sort((a, b) => (lastUsedSceneIndex.get(a.id) ?? -99) - (lastUsedSceneIndex.get(b.id) ?? -99));

  const picked = nonSame[0] ?? visualItems[sceneIndex % visualItems.length];
  return { item: picked, reused: true, focal };
}

/**
 * Mandatory Final Integrity & Slot Hydration Gate executed immediately before returning
 * the finished timeline (`DirectorPlanResult.scenes`).
 *
 * Enforces:
 * 1. Zero empty "Medya İçeriği" slots across ALL media scenes and multi-slot templates.
 * 2. Hard unique templates (`usedTemplateIds`, or >=5 scene separation if catalog exhausted).
 * 3. Hard non-adjacent media (`scene[i].mediaId !== scene[i-1].mediaId`) + global reuse minimization.
 * 4. Hard unique normalized text (`usedNormalizedTexts`, word overlap < 65%) with zero prompt leaks.
 */
export function runFinalIntegrityGate(
  params: RunFinalIntegrityGateParams
): RunFinalIntegrityGateResult {
  const {
    visualItems,
    researchFacts,
    subtitles,
    userPrompt,
    rulebook,
    targetTemplatesCount,
    heroMediaId,
  } = params;
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';

  const validVisualMap = new Map<string, MediaItem>();
  for (const v of visualItems) {
    if (v?.id) validVisualMap.set(v.id, v);
  }
  const hasVisuals = visualItems.length > 0;

  const mediaFilenames = visualItems.map((v) => v.name).filter((n): n is string => Boolean(n && n.trim()));

  const usedTemplateIds = new Set<string>();
  const recentTemplateKeys: string[] = [];
  const usedMediaIds = new Set<string>();
  const lastUsedMediaSceneIndex = new Map<string, number>();
  const usedNormalizedTexts = new Set<string>();
  const textIndex = new NormalizedTextIndex(72);
  const factSentences = extractDistinctFactSentences(researchFacts);
  const factCursor = { value: 0 };

  let hydratedSlotsCount = 0;
  let replacedTemplatesCount = 0;
  let replacedMediaCount = 0;
  let rewrittenTextsCount = 0;
  let controlledReuseCount = 0;
  let filenameLeaksStripped = 0;
  let stockMetadataLeaksStripped = 0;
  let ungroundedSeriesLabelsStripped = 0;
  let prevSceneMediaIds = new Set<string>();
  let prevTemplateId: number | null = null;
  let firstMediaSceneDone = false;

  const verifiedSeriesSourceText = [
    ...(Array.isArray(subtitles) ? subtitles.map((s) => s.words.map((w) => w.text).join(' ')) : []),
    ...(Array.isArray(researchFacts) ? researchFacts.map((f) => `${f.title || ''} ${f.summary || ''}`) : []),
    userPrompt || '',
  ]
    .filter(Boolean)
    .join(' ');

  const getStockTextsForScene = (sc: Scene): string[] => {
    if (sc.type !== 'media') return [];
    const referencedIds = new Set<string>();
    if (sc.mediaId) referencedIds.add(sc.mediaId);
    if (Array.isArray(sc.mediaSlots)) {
      for (const sl of sc.mediaSlots) {
        if (sl?.mediaId) referencedIds.add(sl.mediaId);
      }
    }
    const collected: string[] = [];
    for (const mid of referencedIds) {
      const item = validVisualMap.get(mid);
      if (item?.isTemporaryStock) {
        collected.push(...collectStockMetadataStrings(item));
      }
    }
    return collected;
  };

  // Read-only audit mode: return input scenes unmodified with exact metrics
  if (params.mode === 'audit_only') {
    const auditTemplates = new Set<string>();
    let repeatedTemplatesCount = 0;
    let emptyMediaSlots = 0;
    let adjacentRepeatedMediaCount = 0;
    let requiredMediaSlots = 0;
    const auditPrevMedia = new Set<string>();
    const auditTexts = new Set<string>();
    let repeatedTextCount = 0;
    const sourceCheck = verifyVisibleSceneTextSources({ scenes: params.scenes, mediaFilenames });

    for (const sc of params.scenes) {
      const tk = getSceneTemplateKey(sc.type, sc.templateId);
      if (auditTemplates.has(tk)) repeatedTemplatesCount += 1;
      auditTemplates.add(tk);

      const stockTexts = getStockTextsForScene(sc);
      if (stockTexts.length > 0) {
        if (sc.title && isStockProviderTextLeak(sc.title, stockTexts, 0.72)) stockMetadataLeaksStripped += 1;
        if (sc.subtitle && isStockProviderTextLeak(sc.subtitle, stockTexts, 0.72)) stockMetadataLeaksStripped += 1;
      }
      if (sc.type === 'title' && sc.kicker && !hasGroundedNumericSeriesSignal(sc.kicker, verifiedSeriesSourceText)) {
        ungroundedSeriesLabelsStripped += 1;
      }
      if (sc.title && !hasGroundedNumericSeriesSignal(sc.title, verifiedSeriesSourceText)) {
        ungroundedSeriesLabelsStripped += 1;
      }

      const curMediaSet = new Set<string>();
      if (sc.type === 'media') {
        const slotCount = Math.max(1, getMediaSlotCount(sc.templateId));
        requiredMediaSlots += slotCount;
        const slots = Array.isArray(sc.mediaSlots) ? sc.mediaSlots : [];
        for (let si = 0; si < slotCount; si += 1) {
          const mid = slots[si]?.mediaId ?? (si === 0 ? sc.mediaId : undefined);
          if (!mid || !validVisualMap.has(mid)) emptyMediaSlots += 1;
          else {
            curMediaSet.add(mid);
            if (auditPrevMedia.has(mid)) adjacentRepeatedMediaCount += 1;
          }
        }
      }
      auditPrevMedia.clear();
      curMediaSet.forEach((id) => auditPrevMedia.add(id));
      const tn = normalizeTurkishTextForDedup(sc.title || '');
      if (tn) {
        if (isDuplicateNormalizedText(tn, auditTexts, 0.65)) repeatedTextCount += 1;
        auditTexts.add(tn);
      }
    }

    return {
      scenes: params.scenes,
      audit: {
        requiredMediaSlots,
        emptyMediaSlots,
        uniqueTemplatesUsed: auditTemplates.size,
        ...(targetTemplatesCount !== undefined ? { targetTemplatesCount } : {}),
        repeatedTemplatesCount,
        adjacentRepeatedMediaCount,
        repeatedTextCount,
        hydratedSlotsCount: 0,
        replacedTemplatesCount: 0,
        replacedMediaCount: 0,
        rewrittenTextsCount: 0,
        controlledReuseCount: 0,
        filenameLeaksStripped: sourceCheck.strippedCount,
        stockMetadataLeaksStripped,
        ungroundedSeriesLabelsStripped,
      },
    };
  }

  // Pre-verify visible text sources once before repair pass
  const verifiedSourceRes = verifyVisibleSceneTextSources({
    scenes: params.scenes,
    mediaFilenames,
  });
  filenameLeaksStripped = verifiedSourceRes.strippedCount;

  const hasGlobalSeriesSignal = hasSeriesEpisodeIntent(verifiedSeriesSourceText);

  const outputScenes: Scene[] = verifiedSourceRes.scenes.map((origScene, sceneIdx) => {
    let sc: Scene = { ...origScene };

    // ---------- GATE A: Template Uniqueness + Multi-Slot Media Budget ----------
    const isMedia = sc.type === 'media';
    const currentSlotsNeeded = isMedia ? Math.max(1, getMediaSlotCount(sc.templateId)) : 0;
    const unusedVisualRemaining = visualItems.filter((v) => !usedMediaIds.has(v.id)).length;
    const shouldDowngradeMultiSlot =
      isMedia &&
      (!hasVisuals || (currentSlotsNeeded > 1 && unusedVisualRemaining < currentSlotsNeeded));

    const currentKey = getSceneTemplateKey(sc.type, sc.templateId);
    const hasAdjacentTemplateIdRepeat = prevTemplateId !== null && sc.templateId === prevTemplateId;
    const hasTemplateCollision = usedTemplateIds.has(currentKey) || hasAdjacentTemplateIdRepeat;
    const hasRealNumbers =
      sc.type === 'stat' && typeof sc.value === 'number' && Number.isFinite(sc.value);

    if (!hasVisuals && sc.type === 'media') {
      const pick = pickHardUniqueTemplate({
        preferredType: 'title',
        allowedTypes: ['title', 'cards', 'list'],
        usedTemplateIds,
        recentTemplateKeys,
        hasVisuals: false,
        availableUniqueMediaCount: 0,
        hasRealNumbers: false,
        hasSeriesSignal: hasGlobalSeriesSignal,
      });
      const copy = buildDistinctCopyPair({
        seedIndex: sceneIdx,
        usedNormalizedTexts,
        factSentences,
        factCursor,
        subtitles,
        userPrompt,
        rulebook,
        outputLanguage,
      });
      recordFieldProvenance({
        sceneIndex: sceneIdx,
        sceneId: sc.id,
        templateId: pick.templateId,
        fieldKey: 'templateId',
        value: `media:${sc.templateId}->${pick.type}:${pick.templateId}`,
        source: 'template_swap',
      });
      sc = {
        id: sc.id,
        type: pick.type,
        templateId: pick.templateId,
        title: copy.title,
        subtitle: copy.subtitle,
        duration: sc.duration,
        transition: sc.transition,
        transitionDuration: sc.transitionDuration,
        motionStyle: sc.motionStyle,
        textAnimation: sc.textAnimation,
        ...(pick.type === 'cards'
          ? { cards: [{ id: `card_${sceneIdx}_1`, label: '01', title: copy.title, description: copy.subtitle }] }
          : {}),
        ...(pick.type === 'list'
          ? { style: 'numbered' as const, items: [{ id: `item_${sceneIdx}_1`, title: copy.title, value: isEn ? 'Key' : 'Önemli' }] }
          : {}),
        ...(pick.type === 'title' ? { kicker: isEn ? 'FEATURED' : 'ÖNE ÇIKAN' } : {}),
      } as Scene;
      replacedTemplatesCount += 1;
    } else if (hasTemplateCollision || shouldDowngradeMultiSlot) {
      const pick = pickHardUniqueTemplate({
        preferredType: sc.type,
        allowedTypes:
          sc.type === 'media'
            ? ['media', 'cards', 'list', 'title']
            : sc.type === 'cta'
              ? ['cta', 'title']
              : undefined,
        usedTemplateIds,
        recentTemplateKeys,
        hasVisuals,
        availableUniqueMediaCount: Math.max(0, visualItems.length > 0 ? unusedVisualRemaining : 0),
        hasRealNumbers,
        preferSingleSlotMedia: shouldDowngradeMultiSlot || unusedVisualRemaining <= 2,
        hasSeriesSignal: hasGlobalSeriesSignal,
      });
      if (pick.type === sc.type) {
        sc = { ...sc, templateId: pick.templateId };
      } else if (pick.type === 'media' && hasVisuals) {
        sc = {
          id: sc.id,
          type: 'media',
          templateId: pick.templateId,
          title: sc.title,
          subtitle: sc.subtitle,
          duration: sc.duration,
          transition: sc.transition,
          transitionDuration: sc.transitionDuration,
          motionStyle: sc.motionStyle,
          textAnimation: sc.textAnimation,
          layout: 'fullscreen',
          fit: 'cover',
          showCaption: true,
          muteVideo: true,
          mediaStartOffset: 0,
          mediaSlots: [],
        } as MediaScene;
      } else {
        const safeSub = sc.subtitle || sc.title || (isEn ? 'Key highlight.' : 'Öne çıkan bilgi.');
        sc = {
          id: sc.id,
          type: pick.type,
          templateId: pick.templateId,
          title: sc.title,
          subtitle: safeSub,
          duration: sc.duration,
          transition: sc.transition,
          transitionDuration: sc.transitionDuration,
          motionStyle: sc.motionStyle,
          textAnimation: sc.textAnimation,
          ...(pick.type === 'cards'
            ? {
                cards: [
                  { id: `card_${sceneIdx}_1`, label: '01', title: compactDisplayText(sc.title || (isEn ? 'Detail' : 'Detay'), 40), description: safeSub },
                  { id: `card_${sceneIdx}_2`, label: '02', title: isEn ? 'Extra Note' : 'Ek Not', description: compactDisplayText(safeSub, 72) },
                ],
              }
            : {}),
          ...(pick.type === 'list'
            ? {
                style: 'numbered' as const,
                items: [
                  { id: `item_${sceneIdx}_1`, title: compactDisplayText(sc.title || (isEn ? 'Point' : 'Madde'), 42), value: isEn ? 'Key Point' : 'Ana Nokta' },
                  { id: `item_${sceneIdx}_2`, title: isEn ? 'Key Detail' : 'Önemli Detay', value: isEn ? 'Proof' : 'Kanıt' },
                ],
              }
            : {}),
          ...(pick.type === 'title' ? { kicker: isEn ? 'HIGHLIGHT' : 'ÖNE ÇIKAN' } : {}),
        } as Scene;
      }
      replacedTemplatesCount += 1;
    }

    // Hard guard: never let consecutive scenes share the exact same numeric templateId
    if (prevTemplateId !== null && sc.templateId === prevTemplateId) {
      const catIds = (TEMPLATE_CATALOG[sc.type] ?? []).map((m) => m.id);
      const altId = catIds.find((id) => id !== prevTemplateId && !usedTemplateIds.has(getSceneTemplateKey(sc.type, id)))
        ?? catIds.find((id) => id !== prevTemplateId)
        ?? (prevTemplateId === 1 ? 2 : 1);
      sc = { ...sc, templateId: altId };
      replacedTemplatesCount += 1;
    }

    const finalTplKey = getSceneTemplateKey(sc.type, sc.templateId);
    usedTemplateIds.add(finalTplKey);
    recentTemplateKeys.push(finalTplKey);
    prevTemplateId = sc.templateId;

    // ---------- GATE B: Hard Zero Empty Media Slots & Non-Adjacent Media ----------
    const thisSceneMediaIds = new Set<string>();
    if (sc.type === 'media' && hasVisuals) {
      const slotCount = Math.max(1, getMediaSlotCount(sc.templateId));
      const rawSlots = Array.isArray(sc.mediaSlots) ? sc.mediaSlots : [];
      const nextSlots: MediaSlot[] = [];
      let hasStockPhoto = false;

      for (let si = 0; si < slotCount; si += 1) {
        const rawSlot = rawSlots[si];
        const candidateId = rawSlot?.mediaId ?? (si === 0 ? sc.mediaId : undefined);
        const existingValid = candidateId ? validVisualMap.get(candidateId) : undefined;
        const violatesAdjacent = Boolean(existingValid && prevSceneMediaIds.has(existingValid.id));
        const violatesSameScene = Boolean(existingValid && thisSceneMediaIds.has(existingValid.id));
        const violatesGlobalWhenUnusedExists = Boolean(
          existingValid &&
            usedMediaIds.has(existingValid.id) &&
            visualItems.some(
              (v) =>
                !usedMediaIds.has(v.id) &&
                !prevSceneMediaIds.has(v.id) &&
                !thisSceneMediaIds.has(v.id)
            )
        );

        let chosenItem: MediaItem;
        let wasReused = false;
        let focal = FOCAL_CROP_PRESETS[(sceneIdx * 2 + si) % FOCAL_CROP_PRESETS.length];

        if (!existingValid || violatesAdjacent || violatesSameScene || violatesGlobalWhenUnusedExists) {
          const picked = chooseMediaForSlot({
            sceneIndex: sceneIdx,
            slotIndex: si,
            visualItems,
            usedMediaIds,
            lastUsedSceneIndex: lastUsedMediaSceneIndex,
            forbiddenInThisScene: thisSceneMediaIds,
            prevSceneMediaIds,
            heroMediaId,
            isFirstMediaScene: !firstMediaSceneDone,
          });
          chosenItem = picked.item;
          wasReused = picked.reused;
          focal = picked.focal;
          if (!existingValid) {
            hydratedSlotsCount += 1;
          } else {
            replacedMediaCount += 1;
          }
        } else {
          chosenItem = existingValid;
          wasReused = usedMediaIds.has(existingValid.id);
          if (typeof rawSlot?.focusX === 'number' && typeof rawSlot?.focusY === 'number') {
            focal = { x: rawSlot.focusX, y: rawSlot.focusY };
          }
        }

        if (wasReused) {
          controlledReuseCount += 1;
        }
        usedMediaIds.add(chosenItem.id);
        thisSceneMediaIds.add(chosenItem.id);
        lastUsedMediaSceneIndex.set(chosenItem.id, sceneIdx);

        const isStockPhoto = Boolean(chosenItem.isTemporaryStock && chosenItem.kind === 'image');
        if (isStockPhoto) hasStockPhoto = true;

        nextSlots.push({
          mediaId: chosenItem.id,
          muteVideo: rawSlot?.muteVideo ?? sc.muteVideo ?? true,
          startOffset: chosenItem.kind === 'video' ? (rawSlot?.startOffset ?? 0) : 0,
          focusX: wasReused ? focal.x : (rawSlot?.focusX ?? focal.x),
          focusY: wasReused ? focal.y : (rawSlot?.focusY ?? focal.y),
          ...(isStockPhoto || rawSlot?.kenBurns ? { kenBurns: true } : {}),
        });
      }

      firstMediaSceneDone = true;
      sc = {
        ...sc,
        mediaId: nextSlots[0]?.mediaId,
        mediaStartOffset: nextSlots[0]?.startOffset ?? 0,
        focusX: nextSlots[0]?.focusX,
        focusY: nextSlots[0]?.focusY,
        ...(hasStockPhoto || sc.kenBurns ? { kenBurns: true } : {}),
        mediaSlots: nextSlots,
      };
    }

    // Hard zero-placeholder guard: if a media scene still has any empty/invalid slot, downgrade
    // to a 1-slot media template (when >=1 valid visual remains) or a plain neutral title scene.
    if (sc.type === 'media') {
      const slotCountNeeded = Math.max(1, getMediaSlotCount(sc.templateId));
      const filledSlots = (Array.isArray(sc.mediaSlots) ? sc.mediaSlots : []).filter(
        (sl) => Boolean(sl?.mediaId && validVisualMap.has(sl.mediaId))
      );
      if (filledSlots.length === 0) {
        recordFieldProvenance({
          sceneIndex: sceneIdx,
          sceneId: sc.id,
          templateId: SAFE_NEUTRAL_TEMPLATE.title,
          fieldKey: 'templateId',
          value: `media:${sc.templateId}->title:${SAFE_NEUTRAL_TEMPLATE.title}(empty_slot)`,
          source: 'template_swap',
        });
        sc = {
          id: sc.id,
          type: 'title',
          templateId: SAFE_NEUTRAL_TEMPLATE.title,
          kicker: '',
          title: sc.title,
          subtitle: sc.subtitle,
          duration: sc.duration,
          transition: sc.transition,
          transitionDuration: sc.transitionDuration,
          motionStyle: sc.motionStyle,
          textAnimation: sc.textAnimation,
        } as Scene;
        replacedTemplatesCount += 1;
      } else if (filledSlots.length < slotCountNeeded) {
        const singleTpl =
          TEMPLATE_CATALOG.media.find(
            (m) => getMediaSlotCount(m.id) === 1 && !usedTemplateIds.has(getSceneTemplateKey('media', m.id))
          )?.id ?? SAFE_NEUTRAL_TEMPLATE.media;
        sc = {
          ...sc,
          templateId: singleTpl,
          mediaId: filledSlots[0].mediaId,
          mediaSlots: [filledSlots[0]],
        };
        replacedTemplatesCount += 1;
      }
    }
    prevSceneMediaIds = thisSceneMediaIds;

    // ---------- GATE C: Hard Text Uniqueness + Zero Filename/Stock/Series Leaks ----------
    const sceneStockTexts = getStockTextsForScene(sc);
    if (sceneStockTexts.length > 0) {
      if (sc.title && isStockProviderTextLeak(sc.title, sceneStockTexts, 0.72)) {
        sc = { ...sc, title: '' };
        stockMetadataLeaksStripped += 1;
      }
      if (sc.subtitle && isStockProviderTextLeak(sc.subtitle, sceneStockTexts, 0.72)) {
        sc = { ...sc, subtitle: '' };
        stockMetadataLeaksStripped += 1;
      }
    }

    if (sc.type === 'title' && sc.kicker && !hasGroundedNumericSeriesSignal(sc.kicker, verifiedSeriesSourceText)) {
      sc = { ...sc, kicker: '' };
      ungroundedSeriesLabelsStripped += 1;
    }
    if (sc.title && !hasGroundedNumericSeriesSignal(sc.title, verifiedSeriesSourceText)) {
      sc = { ...sc, title: '' };
      ungroundedSeriesLabelsStripped += 1;
    }
    if (sc.subtitle && !hasGroundedNumericSeriesSignal(sc.subtitle, verifiedSeriesSourceText)) {
      sc = { ...sc, subtitle: '' };
      ungroundedSeriesLabelsStripped += 1;
    }

    const cleanTitle = sc.title
      ? sanitizeMediaFilenameLeak(sc.title, mediaFilenames, { fallback: '' })
      : '';
    const cleanSub = sc.subtitle
      ? sanitizeMediaFilenameLeak(sc.subtitle, mediaFilenames, { fallback: '' })
      : '';
    const titleHadFileLeak = Boolean(sc.title && containsMediaFilenameLeak(sc.title, mediaFilenames));
    const subHadFileLeak = Boolean(sc.subtitle && containsMediaFilenameLeak(sc.subtitle, mediaFilenames));
    if (cleanTitle !== (sc.title || '').trim()) {
      sc = { ...sc, title: cleanTitle };
    }
    if (cleanSub !== (sc.subtitle || '').trim()) {
      sc = { ...sc, subtitle: cleanSub };
    }

    const rawTitle = (sc.title || '').trim();
    const rawSub = (sc.subtitle || '').trim();
    const titleDuplicate =
      Boolean(rawTitle) && textIndex.hasDuplicate(rawTitle, 0.65);
    const subDuplicate =
      Boolean(rawSub) &&
      (textIndex.hasDuplicate(rawSub, 0.65) ||
        (Boolean(rawTitle) && computeWordOverlapRatio(rawTitle, rawSub) >= 0.85));

    if (titleDuplicate || subDuplicate || titleHadFileLeak || subHadFileLeak || (!rawTitle && sc.type !== 'media')) {
      const replacement = buildDistinctCopyPair({
        seedIndex: sceneIdx,
        usedNormalizedTexts,
        factSentences,
        factCursor,
        subtitles,
        userPrompt,
        rulebook,
        isCta: sc.type === 'cta',
        outputLanguage,
      });
      if (titleDuplicate || titleHadFileLeak || !rawTitle) {
        sc = { ...sc, title: replacement.title };
      }
      if (subDuplicate || subHadFileLeak || !rawSub) {
        sc = { ...sc, subtitle: replacement.subtitle };
      }
      rewrittenTextsCount += 1;
    }

    // Sweep nested cards/items/kicker for filename leaks, stock leaks, and ungrounded series labels
    if (sc.type === 'title' && sc.kicker && containsMediaFilenameLeak(sc.kicker, mediaFilenames)) {
      sc = {
        ...sc,
        kicker: sanitizeMediaFilenameLeak(sc.kicker, mediaFilenames, {
          fallback: isEn ? 'FEATURED' : 'ÖNE ÇIKAN',
        }),
      };
    }
    if (sc.type === 'cards' && Array.isArray(sc.cards)) {
      sc = {
        ...sc,
        cards: sc.cards.map((c) => {
          let nextTitle = sanitizeMediaFilenameLeak(c.title, mediaFilenames, {
            fallback: isEn ? 'Key Highlight' : 'Öne Çıkan',
          });
          let nextDesc = c.description
            ? sanitizeMediaFilenameLeak(c.description, mediaFilenames, {
                fallback: isEn ? 'Key highlight' : 'Öne çıkan detay',
              })
            : c.description;
          let nextLabel = c.label;
          if (sceneStockTexts.length > 0) {
            if (nextTitle && isStockProviderTextLeak(nextTitle, sceneStockTexts, 0.72)) {
              nextTitle = '';
              stockMetadataLeaksStripped += 1;
            }
            if (nextDesc && isStockProviderTextLeak(nextDesc, sceneStockTexts, 0.72)) {
              nextDesc = '';
              stockMetadataLeaksStripped += 1;
            }
          }
          if (nextLabel && !hasGroundedNumericSeriesSignal(nextLabel, verifiedSeriesSourceText)) {
            nextLabel = '';
            ungroundedSeriesLabelsStripped += 1;
          }
          if (nextTitle && !hasGroundedNumericSeriesSignal(nextTitle, verifiedSeriesSourceText)) {
            nextTitle = '';
            ungroundedSeriesLabelsStripped += 1;
          }
          return {
            ...c,
            label: nextLabel,
            title: nextTitle,
            description: nextDesc,
          };
        }),
      };
    }
    if (sc.type === 'list' && Array.isArray(sc.items)) {
      sc = {
        ...sc,
        items: sc.items.map((it) => {
          let nextTitle = sanitizeMediaFilenameLeak(it.title, mediaFilenames, {
            fallback: isEn ? 'Key Point' : 'Ana Nokta',
          });
          let nextVal = it.value
            ? sanitizeMediaFilenameLeak(it.value, mediaFilenames, {
                fallback: isEn ? 'Key' : 'Önemli',
              })
            : it.value;
          if (sceneStockTexts.length > 0) {
            if (nextTitle && isStockProviderTextLeak(nextTitle, sceneStockTexts, 0.72)) {
              nextTitle = '';
              stockMetadataLeaksStripped += 1;
            }
            if (nextVal && isStockProviderTextLeak(nextVal, sceneStockTexts, 0.72)) {
              nextVal = '';
              stockMetadataLeaksStripped += 1;
            }
          }
          if (nextTitle && !hasGroundedNumericSeriesSignal(nextTitle, verifiedSeriesSourceText)) {
            nextTitle = '';
            ungroundedSeriesLabelsStripped += 1;
          }
          return {
            ...it,
            title: nextTitle,
            value: nextVal,
          };
        }),
      };
    }

    const finalTitleNorm = normalizeTurkishTextForDedup(sc.title || '');
    const finalSubNorm = normalizeTurkishTextForDedup(sc.subtitle || '');
    if (finalTitleNorm) {
      usedNormalizedTexts.add(finalTitleNorm);
      textIndex.add(finalTitleNorm);
    }
    if (finalSubNorm && finalSubNorm !== finalTitleNorm) {
      usedNormalizedTexts.add(finalSubNorm);
      textIndex.add(finalSubNorm);
    }

    return sc;
  });

  // ---------- FINAL VERIFICATION AUDIT PASS (Exact Metrics) ----------
  const auditTemplates = new Set<string>();
  let repeatedTemplatesCount = 0;
  let emptyMediaSlots = 0;
  let adjacentRepeatedMediaCount = 0;
  let requiredMediaSlots = 0;
  const auditPrevMedia = new Set<string>();
  const auditTexts = new Set<string>();
  let repeatedTextCount = 0;

  for (const sc of outputScenes) {
    const tk = getSceneTemplateKey(sc.type, sc.templateId);
    if (auditTemplates.has(tk)) repeatedTemplatesCount += 1;
    auditTemplates.add(tk);

    const curMediaSet = new Set<string>();
    if (sc.type === 'media') {
      const slotCount = Math.max(1, getMediaSlotCount(sc.templateId));
      requiredMediaSlots += slotCount;
      const slots = Array.isArray(sc.mediaSlots) ? sc.mediaSlots : [];
      for (let si = 0; si < slotCount; si += 1) {
        const mid = slots[si]?.mediaId ?? (si === 0 ? sc.mediaId : undefined);
        if (!mid || !validVisualMap.has(mid)) {
          emptyMediaSlots += 1;
        } else {
          curMediaSet.add(mid);
          if (auditPrevMedia.has(mid)) {
            adjacentRepeatedMediaCount += 1;
          }
        }
      }
    }
    auditPrevMedia.clear();
    curMediaSet.forEach((id) => auditPrevMedia.add(id));

    const tn = normalizeTurkishTextForDedup(sc.title || '');
    if (tn) {
      if (isDuplicateNormalizedText(tn, auditTexts, 0.65)) {
        repeatedTextCount += 1;
      }
      auditTexts.add(tn);
    }
  }

  pushDiagnosticLog(
    emptyMediaSlots > 0 ? 'WARN' : 'INFO',
    'AIDirector',
    `integrity_gate_slots required=${requiredMediaSlots} emptyMediaSlots=${emptyMediaSlots} replacedTemplates=${replacedTemplatesCount}`
  );

  return {
    scenes: outputScenes,
    audit: {
      requiredMediaSlots,
      emptyMediaSlots,
      uniqueTemplatesUsed: auditTemplates.size,
      ...(targetTemplatesCount !== undefined ? { targetTemplatesCount } : {}),
      repeatedTemplatesCount,
      adjacentRepeatedMediaCount,
      repeatedTextCount,
      hydratedSlotsCount,
      replacedTemplatesCount,
      replacedMediaCount,
      rewrittenTextsCount,
      controlledReuseCount,
      filenameLeaksStripped,
      stockMetadataLeaksStripped,
      ungroundedSeriesLabelsStripped,
    },
  };
}
