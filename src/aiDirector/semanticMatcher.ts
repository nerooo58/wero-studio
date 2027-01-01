import { getMediaSlotCount } from '../scenes/mediaSlots';
import { getTemplateMeta, TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import { MediaFit, MediaLayout, SceneType, TransitionType, VideoFormat } from '../types';
import {
  DirectorVideoStyle,
  PromptRulebook,
  SceneEvidenceAspectType,
  SceneEvidenceMotionLevel,
  SceneEvidenceNumber,
  SceneEvidenceVisualRole,
} from './types';

export type NarrativeRole =
  | 'hook'
  | 'media_showcase'
  | 'comparison'
  | 'step_list'
  | 'stat_highlight'
  | 'emphasis_card'
  | 'closing_cta';

export interface FourSignalMatchResult {
  totalScore: number;
  signals: {
    visionTagScore: number;
    stemSynonymScore: number;
    mediaNatureScore: number;
    orientationQualityScore: number;
  };
  chronologyDelta: number;
  matchedClusters: string[];
  reasonText: string;
}

const TR_STOP_WORDS = new Set([
  've', 'ile', 'bir', 'bu', 'da', 'de', 'ki', 'için', 'icin', 'olan', 'olarak', 'gibi', 'çok', 'cok',
  'daha', 'en', 'ama', 'fakat', 'ancak', 'lakin', 'veya', 'ya', 'hem', 'ben', 'sen', 'biz', 'siz',
  'onlar', 'şu', 'su', 'o', 'var', 'yok', 'mi', 'mı', 'mu', 'mü', 'ne', 'nasıl', 'neden', 'kadar',
  'sonra', 'önce', 'şimdi', 'burada', 'şurada', 'işte', 'evet', 'hayır', 'şey', 'sey',
  'mp4', 'mov', 'png', 'jpg', 'jpeg', 'webp', 'wav', 'mp3',
]);

/**
 * Semantic Turkish synonym clusters across video production domains so inflected or
 * related terms ("oyun/oynanış/oynarken", "ekran/arayüz/menü", "kod/yapay zeka/AI")
 * match cleanly in both Local and Hybrid/Audit pipelines.
 */
const SYNONYM_CLUSTERS: Record<string, string[]> = {
  gameplay: [
    'oyun', 'oyna', 'oynan', 'oynanış', 'gameplay', 'maç', 'tur', 'hamle', 'aksiyon',
    'arena', 'harita', 'silah', 'karakter', 'level', 'bölüm', 'seviye', 'parkur',
  ],
  ui_screen: [
    'ekran', 'arayüz', 'arayuz', 'menü', 'menu', 'lobi', 'lobby', 'ayar', 'panel',
    'sekme', 'buton', 'düğme', 'pencere', 'dashboard', 'görüntü', 'kurulum', 'arayüzü',
  ],
  ai_code_dev: [
    'yapay', 'zeka', 'zekâ', 'ai', 'kod', 'geliştir', 'yazılım', 'sistem', 'model',
    'ajan', 'algoritma', 'editör', 'editor', 'stüdyo', 'studio', 'otomasyon', 'uygulama', 'proje',
  ],
  humor_reaction: [
    'komik', 'gül', 'kahkaha', 'tepki', 'eğlen', 'espri', 'şaşır', 'şok', 'troll',
    'fail', 'saçma', 'absürt', 'komedi', 'yüz',
  ],
  climax_action: [
    'bomba', 'patla', 'vur', 'kritik', 'efsane', 'doruk', 'boss', 'kazan', 'zafer',
    'skor', 'rekor', 'final', 'ölüm', 'kurtar', 'heyecan', 'hype', 'hızlı',
  ],
  comparison_diff: [
    'fark', 'karşılaş', 'kıyas', 'önce', 'sonra', 'artı', 'eksi', 'avantaj', 'dezavantaj',
    'yerine', 'eski', 'yeni', 'hangisi', 'karar',
  ],
  steps_guide: [
    'adım', 'rehber', 'nasıl', 'kurulum', 'sıra', 'ipucu', 'taktik', 'yöntem',
    'kontrol', 'kural', 'örnek', 'çözüm',
  ],
  outro_cta: [
    'kapanış', 'abone', 'beğen', 'yorum', 'takip', 'sonuç', 'özet', 'görüşürüz', 'destek',
  ],
};

const TR_SUFFIXES = [
  'larından', 'lerinden', 'larında', 'lerinde', 'larımız', 'lerimiz', 'sınız', 'siniz', 'sunuz', 'sünüz',
  'yorum', 'yoruz', 'miyor', 'mıyor', 'muydu', 'müydü', 'irken', 'arken', 'dığında', 'diğinde',
  'larına', 'lerine', 'ları', 'leri', 'ndan', 'nden', 'tığı', 'tiği', 'dığı', 'diği', 'acak', 'ecek',
  'ınca', 'ince', 'arak', 'erek', 'ması', 'mesi', 'lığı', 'liği', 'luğa', 'lüğe', 'cısı', 'cisi',
  'dan', 'den', 'tan', 'ten', 'lar', 'ler', 'lık', 'lik', 'luk', 'lük', 'mış', 'miş', 'muş', 'müş',
  'ıyor', 'iyor', 'uyor', 'üyor', 'mak', 'mek', 'ken', 'yla', 'yle', 'yla', 'sız', 'siz', 'suz', 'süz',
  'da', 'de', 'ta', 'te', 'ya', 'ye', 'na', 'ne', 'yı', 'yi', 'yu', 'yü', 'ın', 'in', 'un', 'ün',
  'ı', 'i', 'u', 'ü', 'a', 'e',
];

/**
 * Normalizes Turkish diacritics lightly for resilient cross-matching and stems
 * common agglutinative suffixes down to at least a 3-character root.
 */
export function normalizeTrToken(raw: string): string {
  return raw
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}]/gu, '')
    .replace(/â/g, 'a')
    .replace(/î/g, 'i')
    .replace(/û/g, 'u');
}

const STEM_CACHE = new Map<string, string>();

export function stemTurkishWord(raw: string): string {
  const cached = STEM_CACHE.get(raw);
  if (cached !== undefined) return cached;
  let w = normalizeTrToken(raw);
  if (w.length > 3) {
    for (let pass = 0; pass < 2; pass++) {
      let stripped = false;
      for (const suf of TR_SUFFIXES) {
        if (w.endsWith(suf) && w.length - suf.length >= 3) {
          w = w.slice(0, w.length - suf.length);
          stripped = true;
          break;
        }
      }
      if (!stripped) break;
    }
  }
  if (STEM_CACHE.size < 4096) {
    STEM_CACHE.set(raw, w);
  }
  return w;
}

const NORMALIZED_SYNONYM_CLUSTERS: ReadonlyArray<{ cluster: string; stems: string[] }> =
  Object.entries(SYNONYM_CLUSTERS).map(([cluster, words]) => ({
    cluster,
    stems: words.map(stemTurkishWord),
  }));

export function tokenizeAndStemTurkish(text: string): {
  tokens: string[];
  stems: string[];
  clusters: Set<string>;
} {
  if (!text) return { tokens: [], stems: [], clusters: new Set() };
  const rawWords = text
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .map((w) => normalizeTrToken(w))
    .filter((w) => w.length >= 2 && !TR_STOP_WORDS.has(w));

  const tokens = Array.from(new Set(rawWords));
  const stems = Array.from(new Set(tokens.map(stemTurkishWord).filter((s) => s.length >= 2)));

  const clusters = new Set<string>();
  for (const st of stems) {
    for (let ci = 0; ci < NORMALIZED_SYNONYM_CLUSTERS.length; ci++) {
      const entry = NORMALIZED_SYNONYM_CLUSTERS[ci];
      if (
        entry.stems.some(
          (cs) => cs === st || (cs.length >= 4 && st.length >= 4 && (cs.startsWith(st) || st.startsWith(cs)))
        )
      ) {
        clusters.add(entry.cluster);
      }
    }
  }

  return { tokens, stems, clusters };
}

/**
 * Infers logical story chronology stage (0..4):
 * 0: intro/menu/lobby -> 1: explanation/setup/dev -> 2: mid gameplay/action -> 3: peak/win/climax -> 4: outro/cta
 */
export function inferNarrativeChronologyStage(
  text: string,
  relativeSourcePos?: number
): number {
  const { clusters } = tokenizeAndStemTurkish(text);
  const lower = text.toLocaleLowerCase('tr-TR');

  if (clusters.has('outro_cta') || /kapanış|sonuç|final\s+söz/.test(lower)) return 4;
  if (clusters.has('climax_action') || clusters.has('humor_reaction') || /kazan|rekor|şok|efsane|doruk/.test(lower)) {
    return 3;
  }
  if (clusters.has('ui_screen') && /menü|lobi|başla|giriş|açılış/.test(lower)) return 0;
  if (clusters.has('intro_hook')) return 0;
  if (clusters.has('ai_code_dev') || clusters.has('steps_guide') || clusters.has('ui_screen')) return 1;
  if (clusters.has('gameplay')) return 2;

  if (typeof relativeSourcePos === 'number' && Number.isFinite(relativeSourcePos)) {
    if (relativeSourcePos < 0.2) return 0;
    if (relativeSourcePos < 0.48) return 1;
    if (relativeSourcePos < 0.78) return 2;
    return 3;
  }
  return 1.5;
}

/**
 * Strict 4-Signal Topic–Media + Chronology Scorer used across Local Planner,
 * Hybrid Verification, and Single-Pass Coherence Self-Audit.
 */
export function scoreVisualFourSignals(params: {
  topicText: string;
  subtopics?: string[];
  format: VideoFormat;
  sceneNarrativeProgress: number; // 0 (start) .. 1 (end of story)
  rulebook?: PromptRulebook;
  candidate: {
    kind: 'image' | 'video';
    displayName?: string;
    contentTag?: string;
    keywords?: string[];
    summary?: string;
    visualKindHint?: 'action' | 'static_screen' | 'balanced';
    energyLevel?: 'low' | 'medium' | 'high';
    confidenceLevel?: 'high' | 'uncertain';
    confidenceScore?: number;
    width?: number;
    height?: number;
    startSec?: number;
    sourceDurationSec?: number;
  };
  lastUsedSourceTimeRatio?: number;
}): FourSignalMatchResult {
  const { topicText, subtopics, format, sceneNarrativeProgress, rulebook, candidate } = params;
  const fullTopic = `${topicText} ${(subtopics ?? []).slice(0, 2).join(' ')}`.trim();
  const topicVec = tokenizeAndStemTurkish(fullTopic);
  const tagText = `${candidate.contentTag ?? ''} ${(candidate.keywords ?? []).join(' ')}`;
  const tagVec = tokenizeAndStemTurkish(tagText);
  const bodyVec = tokenizeAndStemTurkish(
    `${candidate.contentTag ?? ''} ${candidate.summary ?? ''} ${candidate.displayName ?? ''} ${(candidate.keywords ?? []).join(' ')}`
  );

  const lowerTopic = fullTopic.toLocaleLowerCase('tr-TR');
  const tagLower = (candidate.contentTag ?? '').toLocaleLowerCase('tr-TR');

  // --- SIGNAL 1: Verified Visual Tag / Vision alignment (0 .. 0.42) ---
  let visionTagScore = 0;
  let tagOverlapCount = 0;
  for (const ts of tagVec.stems) {
    if (
      topicVec.stems.some(
        (ps) => ps === ts || (ps.length >= 4 && ts.length >= 4 && (ps.startsWith(ts) || ts.startsWith(ps)))
      )
    ) {
      tagOverlapCount += 1;
    }
  }
  const tagClusterHits: string[] = [];
  for (const cl of tagVec.clusters) {
    if (topicVec.clusters.has(cl)) tagClusterHits.push(cl);
  }
  const visionBoost = candidate.confidenceLevel === 'high' ? 1.15 : 0.78;
  visionTagScore = Math.min(
    0.42,
    (tagOverlapCount * 0.14 + tagClusterHits.length * 0.12) * visionBoost
  );

  // --- SIGNAL 2: Turkish Stem & Synonym Cluster Overlap across full metadata (0 .. 0.36) ---
  let stemHits = 0;
  for (const bs of bodyVec.stems) {
    if (
      topicVec.stems.some(
        (ps) => ps === bs || (ps.length >= 4 && bs.length >= 4 && (ps.startsWith(bs) || bs.startsWith(ps)))
      )
    ) {
      stemHits += 1;
    }
  }
  const sharedClusters: string[] = [];
  for (const cl of bodyVec.clusters) {
    if (topicVec.clusters.has(cl)) sharedClusters.push(cl);
  }
  const denom = Math.max(2, Math.min(5, bodyVec.stems.length));
  const stemRatio = Math.min(1, stemHits / denom);
  const clusterRatio = Math.min(1, sharedClusters.length / 2);
  const stemSynonymScore = Math.min(0.36, stemRatio * 0.22 + clusterRatio * 0.16);

  // --- SIGNAL 3: Media Nature Alignment & Rulebook Tag Preferences (-0.42 .. +0.26) ---
  const isExplanatoryTopic =
    topicVec.clusters.has('ai_code_dev') ||
    topicVec.clusters.has('ui_screen') ||
    topicVec.clusters.has('steps_guide') ||
    /(?:nasıl|neden|örnek|çünkü|anlat|özellik|tasarım|sistem|ayar|menü)/.test(lowerTopic);
  const isActionOrHumorTopic =
    topicVec.clusters.has('climax_action') ||
    topicVec.clusters.has('humor_reaction') ||
    topicVec.clusters.has('gameplay');

  let mediaNatureScore = 0;
  if (isExplanatoryTopic && !isActionOrHumorTopic) {
    if (candidate.visualKindHint === 'static_screen' || candidate.kind === 'image') {
      mediaNatureScore += 0.2;
    } else if (candidate.visualKindHint === 'action' && visionTagScore === 0 && stemSynonymScore < 0.14) {
      // Strictly suppress random action gameplay when speaker is explaining UI/code/concepts!
      mediaNatureScore -= 0.42;
    }
  } else if (isActionOrHumorTopic) {
    if (candidate.visualKindHint === 'action' || candidate.energyLevel === 'high') {
      mediaNatureScore += 0.22;
    } else if (candidate.kind === 'image' && visionTagScore === 0 && stemSynonymScore < 0.14) {
      mediaNatureScore -= 0.16;
    }
  } else if (candidate.kind === 'image' || candidate.visualKindHint === 'balanced') {
    mediaNatureScore += 0.05;
  }

  // Respect explicit prompt visual exclusions / preferences
  if (rulebook?.excludeVisualTags?.length) {
    const excluded = rulebook.excludeVisualTags.some(
      (ex) => tagLower.includes(ex.toLocaleLowerCase('tr-TR')) || bodyVec.clusters.has(ex)
    );
    if (excluded) mediaNatureScore -= 0.5;
  }
  if (rulebook?.preferVisualTags?.length) {
    const preferred = rulebook.preferVisualTags.some(
      (pr) => tagLower.includes(pr.toLocaleLowerCase('tr-TR'))
    );
    if (preferred) mediaNatureScore += 0.16;
  }

  // --- SIGNAL 4: Orientation Fit, Visual Quality & Chronology Alignment (-0.18 .. +0.20) ---
  let orientationQualityScore = 0;
  if (candidate.width && candidate.height && candidate.height > 0) {
    const ratio = candidate.width / candidate.height;
    const isMediaPortrait = ratio < 0.88;
    const isMediaLandscape = ratio > 1.15;
    if (format === '9:16') {
      orientationQualityScore += isMediaPortrait ? 0.08 : isMediaLandscape ? -0.05 : 0.03;
    } else {
      orientationQualityScore += isMediaLandscape ? 0.08 : isMediaPortrait ? -0.05 : 0.03;
    }
  }
  if (candidate.confidenceLevel === 'high') {
    orientationQualityScore += 0.06;
  } else if (candidate.confidenceLevel === 'uncertain') {
    orientationQualityScore -= 0.04;
  }

  // Logical Story Chronology check
  const relSourcePos =
    typeof candidate.startSec === 'number' &&
    typeof candidate.sourceDurationSec === 'number' &&
    candidate.sourceDurationSec > 1
      ? Math.max(0, Math.min(1, candidate.startSec / candidate.sourceDurationSec))
      : undefined;

  const mediaStage = inferNarrativeChronologyStage(
    `${candidate.contentTag ?? ''} ${candidate.summary ?? ''}`,
    relSourcePos
  );
  const expectedStage = sceneNarrativeProgress * 3.2; // 0..3.2 range across act 1..3
  const stageDiff = Math.abs(mediaStage - expectedStage);
  let chronologyDelta = stageDiff <= 0.85 ? 0.08 : stageDiff >= 2.0 ? -0.1 : 0;

  // Within the same source video, gently reward forward chronological progression
  if (
    relSourcePos !== undefined &&
    params.lastUsedSourceTimeRatio !== undefined &&
    relSourcePos < params.lastUsedSourceTimeRatio - 0.15
  ) {
    chronologyDelta -= 0.07;
  }

  const totalScore =
    Math.round(
      Math.max(
        -0.5,
        Math.min(1.15, visionTagScore + stemSynonymScore + mediaNatureScore + orientationQualityScore + chronologyDelta)
      ) * 1000
    ) / 1000;

  const reasonParts: string[] = [];
  if (visionTagScore >= 0.14) reasonParts.push(`etiket uyumu ("${candidate.contentTag}")`);
  if (sharedClusters.length > 0) reasonParts.push(`kavram eşleşmesi (${sharedClusters.slice(0, 2).join(', ')})`);
  if (mediaNatureScore > 0.1) reasonParts.push('medya türü anlatımla uyumlu');
  if (chronologyDelta > 0) reasonParts.push('kronolojik akışa uygun');

  return {
    totalScore,
    signals: {
      visionTagScore,
      stemSynonymScore,
      mediaNatureScore,
      orientationQualityScore,
    },
    chronologyDelta,
    matchedClusters: sharedClusters,
    reasonText: reasonParts.length > 0 ? reasonParts.join(' · ') : 'Genel bağlam kontrolü',
  };
}

/**
 * Classifies spoken/prompt context into a clear editorial template role
 * instead of blindly cycling template indices.
 */
export function detectEditorialRoleFromText(text: string): {
  role: NarrativeRole;
  sceneTypeHint: SceneType;
  listStyleHint?: 'numbered' | 'check' | 'comparison';
} {
  const { clusters } = tokenizeAndStemTurkish(text);
  const lower = text.toLocaleLowerCase('tr-TR');

  const hasNumbers = /(?:%\s*\d+|\d+\s*%|₺\d+|\$\d+|\b\d+(?:\.\d+)?\s*(?:kat|fps|sn|dk|saat|puan|kişi|bin|milyon)\b)/i.test(
    lower
  );
  if (hasNumbers && !clusters.has('steps_guide')) {
    return { role: 'stat_highlight', sceneTypeHint: 'stat' };
  }
  if (clusters.has('comparison_diff') || /\bvs\b|karşılaştırma|artısı|eksisi|önce.*sonra|farkı/.test(lower)) {
    return { role: 'comparison', sceneTypeHint: 'cards', listStyleHint: 'comparison' };
  }
  if (clusters.has('steps_guide') || /(?:1\.|2\.|3\.|birinci|ikinci|adım|nasıl|sırayla|kontrol|kural)/.test(lower)) {
    return { role: 'step_list', sceneTypeHint: 'list', listStyleHint: 'numbered' };
  }
  return { role: 'emphasis_card', sceneTypeHint: 'cards' };
}

/**
 * Returns the maximum number of times any single template (type + templateId) may appear
 * across a video: max 1 in short 3-10 scene videos, and ceil(sceneCount * 0.10) in longer videos.
 */
export function getMaxTemplateUsageForSceneCount(totalScenes: number): number {
  const safeCount = Math.max(1, Math.round(totalScenes));
  return Math.max(1, Math.ceil(safeCount * 0.1));
}

/**
 * Lists all classic (1-20) templates in a category, strictly matching media slot count for media scenes.
 */
export function getClassicTemplatesForCategory(
  sceneType: SceneType,
  requiredMediaSlots?: number
): number[] {
  const items = TEMPLATE_CATALOG[sceneType] ?? [];
  if (sceneType !== 'media') {
    return items.filter((m) => m.id <= 20).map((m) => m.id);
  }
  const targetSlots =
    typeof requiredMediaSlots === 'number' && requiredMediaSlots >= 1
      ? Math.min(4, Math.round(requiredMediaSlots))
      : 1;
  const classicMatched = items
    .filter((m) => m.id <= 20 && getMediaSlotCount(m.id) === targetSlots)
    .map((m) => m.id);
  if (classicMatched.length > 0) return classicMatched;
  return items.filter((m) => getMediaSlotCount(m.id) === targetSlots).map((m) => m.id);
}

/**
 * Computes the curated role pool PLUS remaining compatible classic templates in the same category
 * so shuffle-bag selection prioritizes role-fit templates first and spills into the full category
 * before repeating any template.
 */
export function getRoleTemplatePool(params: {
  role: NarrativeRole;
  sceneType: SceneType;
  videoStyle: DirectorVideoStyle;
  isShort: boolean;
  isPortraitMedia?: boolean;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  requiredMediaSlots?: number;
}): { rolePool: number[]; categoryPool: number[] } {
  const categoryPool = getClassicTemplatesForCategory(params.sceneType, params.requiredMediaSlots);
  let rolePool: number[] = [1, 2, 6];

  if (params.sceneType === 'title') {
    if (params.role === 'hook') {
      rolePool = params.isShort
        ? [18, 11, 1, 10, 14]
        : params.videoStyle === 'documentary'
          ? [6, 9, 7, 4]
          : params.videoStyle === 'tutorial'
            ? [15, 6, 3, 2]
            : [1, 10, 18, 11, 6];
    } else if (params.role === 'comparison') {
      rolePool = [13, 19, 4];
    } else if (params.role === 'step_list') {
      rolePool = [15, 2, 8];
    } else {
      rolePool = [6, 12, 9, 7, 3];
    }
  } else if (params.sceneType === 'media') {
    const reqSlots =
      typeof params.requiredMediaSlots === 'number' && params.requiredMediaSlots >= 1
        ? Math.min(4, Math.round(params.requiredMediaSlots))
        : 1;
    if (reqSlots >= 2) {
      rolePool = [...categoryPool];
    } else if (params.role === 'hook') {
      rolePool = params.isShort ? [12, 1, 11] : [1, 11, 12, 7];
    } else if (params.isPortraitMedia && !params.isShort) {
      rolePool = [4, 2, 6, 12];
    } else if (params.visualKindHint === 'static_screen') {
      rolePool = [5, 2, 3, 8, 19, 10];
    } else if (params.visualKindHint === 'action') {
      rolePool = params.isShort ? [12, 1, 11, 7] : [1, 11, 7, 10, 2];
    } else {
      rolePool = params.isShort
        ? params.isPortraitMedia
          ? [12, 2, 1, 4, 11]
          : [12, 2, 1, 11, 10]
        : [2, 5, 3, 1, 6, 8, 10];
    }
  } else if (params.sceneType === 'cards') {
    if (params.role === 'comparison') {
      rolePool = [7, 11, 19];
    } else if (params.role === 'step_list') {
      rolePool = [9, 5, 1, 6];
    } else {
      rolePool = [6, 13, 20, 4, 2, 17];
    }
  } else if (params.sceneType === 'list') {
    if (params.role === 'comparison') {
      rolePool = [10, 16, 14];
    } else if (params.role === 'step_list') {
      rolePool = [1, 2, 8, 3];
    } else {
      rolePool = [1, 4, 7, 9, 5];
    }
  } else if (params.sceneType === 'stat') {
    if (params.role === 'comparison') {
      rolePool = [5, 4, 15, 19];
    } else {
      rolePool = [2, 1, 11, 17, 6, 8];
    }
  } else if (params.sceneType === 'cta') {
    if (params.isShort || params.videoStyle === 'shorts_fast') {
      rolePool = [20, 35, 32, 21, 24, 10, 13, 1];
    } else if (params.videoStyle === 'tutorial') {
      rolePool = [38, 36, 22, 17, 29, 1, 5, 10];
    } else if (params.videoStyle === 'documentary') {
      rolePool = [31, 40, 27, 30, 3, 9, 16, 5];
    } else {
      rolePool = [21, 22, 23, 25, 26, 28, 33, 34, 37, 39, 13, 2, 10, 1, 19];
    }
  }

  if (params.sceneType === 'media' && params.isPortraitMedia === false) {
    const filteredRole = rolePool.filter((id) => id !== 4 && id !== 31);
    const filteredCat = categoryPool.filter((id) => id !== 4 && id !== 31);
    return {
      rolePool: filteredRole.length > 0 ? filteredRole : filteredCat,
      categoryPool: filteredCat,
    };
  }

  return { rolePool, categoryPool };
}

function hashSeedString(seed: number, key: string): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 0x85ebca6b);
    h = (h >>> 13) ^ h;
  }
  return h >>> 0;
}

function shuffleWithDeterministicSeed(items: number[], seed: number): number[] {
  const arr = [...items];
  let s = (seed >>> 0) || 1337;
  for (let i = arr.length - 1; i > 0; i--) {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Video-wide template usage counter + shuffle-bag distributor.
 * Ensures each role/category pool is shuffled and drawn without repeating until exhausted,
 * always favoring the least-used compatible template across the entire video.
 */
export class TemplateVarietyTracker {
  private readonly usageCounts = new Map<string, number>();
  private readonly bags = new Map<string, number[]>();
  private readonly refillCounts = new Map<string, number>();
  private readonly baseSeed: number;

  constructor(seed = 2026) {
    this.baseSeed = (Math.round(seed) >>> 0) || 2026;
  }

  private key(sceneType: SceneType, templateId: number): string {
    return `${sceneType}:${templateId}`;
  }

  getUsageCount(sceneType: SceneType, templateId: number): number {
    return this.usageCounts.get(this.key(sceneType, templateId)) ?? 0;
  }

  getAllUsageCounts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of this.usageCounts.entries()) {
      out[k] = v;
    }
    return out;
  }

  recordUsage(sceneType: SceneType, templateId: number, delta = 1): number {
    const k = this.key(sceneType, templateId);
    const next = Math.max(0, (this.usageCounts.get(k) ?? 0) + delta);
    this.usageCounts.set(k, next);
    return next;
  }

  seedFromScenes(scenes: Array<{ type?: string; templateId?: number }>): void {
    this.usageCounts.clear();
    for (const sc of scenes) {
      const t = sc.type as SceneType | undefined;
      if (!t || !TEMPLATE_CATALOG[t]) continue;
      const tid = Number(sc.templateId);
      if (Number.isFinite(tid) && tid > 0) {
        this.recordUsage(t, Math.round(tid), 1);
      }
    }
  }

  private ensureBag(bagKey: string, pool: number[]): number[] {
    let bag = this.bags.get(bagKey);
    if (!bag || bag.length === 0) {
      const refills = this.refillCounts.get(bagKey) ?? 0;
      this.refillCounts.set(bagKey, refills + 1);
      const unique = Array.from(new Set(pool));
      bag = shuffleWithDeterministicSeed(
        unique,
        hashSeedString(this.baseSeed + refills * 7919, bagKey)
      );
      this.bags.set(bagKey, bag);
    }
    return bag;
  }

  /**
   * Draws from the role/category shuffle-bag favoring templates not yet used in the bag AND
   * having the lowest video-wide usage count, respecting `maxUsagePerTemplate` and `avoidIds`.
   */
  pickNext(params: {
    sceneType: SceneType;
    rolePool: number[];
    categoryPool?: number[];
    avoidIds?: number[];
    maxUsagePerTemplate?: number;
    bagKey?: string;
    record?: boolean;
  }): number {
    const avoid = new Set((params.avoidIds ?? []).filter((n) => Number.isFinite(n)));
    const cap =
      typeof params.maxUsagePerTemplate === 'number' && params.maxUsagePerTemplate >= 1
        ? params.maxUsagePerTemplate
        : Infinity;

    const primaryUnique = Array.from(new Set(params.rolePool));
    const categoryUnique = Array.from(
      new Set([...(params.categoryPool ?? []), ...primaryUnique])
    );
    const fallbackItems = categoryUnique.filter((id) => !primaryUnique.includes(id));
    const primarySet = new Set(primaryUnique);
    const fallbackSet = new Set(fallbackItems);

    const roleBagKey = params.bagKey ?? `${params.sceneType}:role:${primaryUnique.join(',')}`;
    const catBagKey = `${params.sceneType}:cat:${roleBagKey}:${fallbackItems.join(',')}`;

    if (!this.bags.has(roleBagKey)) {
      this.ensureBag(roleBagKey, primaryUnique);
    }
    if (fallbackItems.length > 0 && !this.bags.has(catBagKey)) {
      this.ensureBag(catBagKey, fallbackItems);
    }

    const pickBestFromList = (
      list: number[],
      enforceCap: boolean,
      enforceAvoid: boolean,
      allowedSet?: Set<number>
    ): number | undefined => {
      let bestId: number | undefined;
      let bestCount = Infinity;
      for (const id of list) {
        if (allowedSet && !allowedSet.has(id)) continue;
        if (enforceAvoid && avoid.has(id)) continue;
        const cnt = this.getUsageCount(params.sceneType, id);
        if (enforceCap && cnt >= cap) continue;
        if (cnt < bestCount) {
          bestCount = cnt;
          bestId = id;
          if (cnt === 0) break;
        }
      }
      return bestId;
    };

    let roleBag = this.bags.get(roleBagKey) ?? [];
    let catBag = this.bags.get(catBagKey) ?? [];

    // 1. Prefer an unseen/eligible candidate from current roleBag (strictly within primarySet)
    const roleCand = pickBestFromList(roleBag, true, true, primarySet);
    const roleCandCnt =
      roleCand !== undefined ? this.getUsageCount(params.sceneType, roleCand) : Infinity;
    if (roleCand !== undefined && roleCandCnt === 0) {
      const idx = roleBag.indexOf(roleCand);
      if (idx >= 0) roleBag.splice(idx, 1);
      if (params.record !== false) this.recordUsage(params.sceneType, roleCand);
      return roleCand;
    }

    // 2. Spill over to remaining full-category templates (strictly within fallbackSet)
    const catCand =
      fallbackItems.length > 0 ? pickBestFromList(catBag, true, true, fallbackSet) : undefined;
    const catCandCnt =
      catCand !== undefined ? this.getUsageCount(params.sceneType, catCand) : Infinity;
    if (catCand !== undefined && (roleCand === undefined || catCandCnt <= roleCandCnt)) {
      const idx = catBag.indexOf(catCand);
      if (idx >= 0) catBag.splice(idx, 1);
      if (params.record !== false) this.recordUsage(params.sceneType, catCand);
      return catCand;
    }

    if (roleCand !== undefined) {
      const idx = roleBag.indexOf(roleCand);
      if (idx >= 0) roleBag.splice(idx, 1);
      if (params.record !== false) this.recordUsage(params.sceneType, roleCand);
      return roleCand;
    }

    // 3. Both bags exhausted -> refill bags for the next cycle while honoring cap & lowest usage
    roleBag = this.ensureBag(roleBagKey, primaryUnique);
    if (fallbackItems.length > 0) {
      catBag = this.ensureBag(catBagKey, fallbackItems);
    }

    const refilledRole = pickBestFromList(roleBag, true, true, primarySet);
    if (refilledRole !== undefined) {
      const idx = roleBag.indexOf(refilledRole);
      if (idx >= 0) roleBag.splice(idx, 1);
      if (params.record !== false) this.recordUsage(params.sceneType, refilledRole);
      return refilledRole;
    }

    // 4. Ultimate fallback across full shuffled category (lowest usage, avoiding back-to-back)
    const allShuffled = shuffleWithDeterministicSeed(
      categoryUnique,
      hashSeedString(this.baseSeed, `${roleBagKey}:all`)
    );
    const chosen =
      pickBestFromList(allShuffled, true, true) ??
      pickBestFromList(allShuffled, true, false) ??
      pickBestFromList(allShuffled, false, true) ??
      categoryUnique[0] ??
      1;

    const rIdx = roleBag.indexOf(chosen);
    if (rIdx >= 0) roleBag.splice(rIdx, 1);
    const cIdx = catBag.indexOf(chosen);
    if (cIdx >= 0) catBag.splice(cIdx, 1);
    if (params.record !== false) this.recordUsage(params.sceneType, chosen);
    return chosen;
  }
}

export function createTemplateVarietyTracker(seed = 2026): TemplateVarietyTracker {
  return new TemplateVarietyTracker(seed);
}

/**
 * Verified role-based template selector matching exact IDs in TEMPLATE_CATALOG (src/scenes/templates/catalog.ts).
 * When a TemplateVarietyTracker is supplied, draws via shuffle-bag and video-wide least-used counts.
 */
export function pickRoleBasedTemplate(params: {
  role: NarrativeRole;
  sceneType: SceneType;
  videoStyle: DirectorVideoStyle;
  isShort: boolean;
  isPortraitMedia?: boolean;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  requiredMediaSlots?: number;
  prevTemplateId?: number;
  prevSceneType?: SceneType;
  cursor: number;
  tracker?: TemplateVarietyTracker;
  maxUsagePerTemplate?: number;
}): number {
  const avoidId = params.prevSceneType === params.sceneType ? params.prevTemplateId : undefined;
  const { rolePool, categoryPool } = getRoleTemplatePool({
    role: params.role,
    sceneType: params.sceneType,
    videoStyle: params.videoStyle,
    isShort: params.isShort,
    isPortraitMedia: params.isPortraitMedia,
    visualKindHint: params.visualKindHint,
    requiredMediaSlots: params.requiredMediaSlots,
  });

  if (params.tracker) {
    return params.tracker.pickNext({
      sceneType: params.sceneType,
      rolePool,
      categoryPool,
      avoidIds: avoidId !== undefined ? [avoidId] : undefined,
      maxUsagePerTemplate: params.maxUsagePerTemplate,
      bagKey: `${params.sceneType}:${params.role}:${params.visualKindHint ?? 'std'}:${params.requiredMediaSlots ?? 1}`,
    });
  }

  const combined = Array.from(new Set([...rolePool, ...categoryPool]));
  for (let i = 0; i < combined.length; i++) {
    const candidate = combined[(params.cursor + i) % combined.length];
    if (candidate !== avoidId) return candidate;
  }
  return combined[0] ?? 1;
}

const SHARP_PUNCH_TRANSITIONS: TransitionType[] = [
  'whipPan',
  'zoomPunch',
  'shutterFlash',
  'spinWhip',
  'colorScanline',
  'flash',
];

const DYNAMIC_FLOW_TRANSITIONS: TransitionType[] = [
  'slideLeft',
  'slideRight',
  'diagonalWipe',
  'zoomIn',
  'splitCurtain',
  'neonSweep',
];

const CINEMATIC_CHAPTER_TRANSITIONS: TransitionType[] = [
  'fade',
  'focusShift',
  'dipToBlack',
  'lightLeak',
  'letterboxShutter',
];

/**
 * Picks transitions aligned to scene energy, format, and chapter boundaries
 * while preventing back-to-back repetition.
 */
export function pickEnergyAlignedTransition(params: {
  energy: 'high' | 'medium' | 'low';
  isChapterShift?: boolean;
  isShort: boolean;
  videoStyle: DirectorVideoStyle;
  prevTransition?: string;
  cursor: number;
  familyPool?: TransitionType[];
}): { transition: TransitionType; durationSec: number } {
  let pool: TransitionType[];
  let durationSec: number;

  if (params.isChapterShift || params.videoStyle === 'documentary' || params.energy === 'low') {
    pool = CINEMATIC_CHAPTER_TRANSITIONS;
    durationSec = params.isShort ? 0.42 : 0.65;
  } else if (params.energy === 'high' || params.isShort || params.videoStyle === 'shorts_fast') {
    pool = params.isShort
      ? [...SHARP_PUNCH_TRANSITIONS, 'slideLeft', 'zoomIn']
      : [...SHARP_PUNCH_TRANSITIONS, ...DYNAMIC_FLOW_TRANSITIONS.slice(0, 3)];
    durationSec = params.isShort ? 0.3 : 0.38;
  } else {
    pool = DYNAMIC_FLOW_TRANSITIONS;
    durationSec = 0.46;
  }

  if (Array.isArray(params.familyPool) && params.familyPool.length > 0) {
    pool = params.familyPool;
  }

  let chosen = pool[params.cursor % pool.length];
  for (let i = 0; i < pool.length; i++) {
    const cand = pool[(params.cursor + i) % pool.length];
    if (cand !== params.prevTransition) {
      chosen = cand;
      break;
    }
  }
  return { transition: chosen, durationSec };
}

export const MINIMAL_OVERLAY_MEDIA_TEMPLATES = new Set<number>([1, 2, 10, 11, 12, 8]);
export const HEAVY_BOX_MEDIA_TEMPLATES = new Set<number>([13, 26, 29, 30, 34, 37]);
const PHONE_MOCKUP_SET = new Set<number>([4, 31]);
const QUOTE_EMPHASIS_TITLE_IDS = new Set<number>([29, 18, 1, 34, 40, 6]);
const QUOTE_EMPHASIS_CARDS_IDS = new Set<number>([30, 6, 20, 35, 40]);
const COMPARISON_TIMELINE_CARDS_IDS = new Set<number>([7, 9, 11, 12, 22, 23, 24, 28, 32, 34, 39]);
const COMPARISON_TIMELINE_LIST_IDS = new Set<number>([10, 16, 17, 24, 26, 30, 33, 38, 39]);

export interface SemanticTemplateSelectionResult {
  templateId: number;
  score: number;
  templateReason: string;
  recommendedFit?: MediaFit;
  recommendedLayout?: MediaLayout;
  recommendedFocusX?: number;
  recommendedFocusY?: number;
}

/**
 * Ground-truth check: `stat` scenes are ONLY allowed when verified real numbers exist
 * in SceneEvidenceNode.extractedNumbers. Zero fabricated scores or fake numbers!
 */
export function isStatAllowedByEvidence(extractedNumbers?: SceneEvidenceNumber[]): boolean {
  return Array.isArray(extractedNumbers) && extractedNumbers.length > 0;
}

/**
 * Scores and selects the strongest semantically-matched template across the 240-template catalog
 * with an explicit Turkish `templateReason` for AI Kurgu Özeti.
 */
export function pickSemanticTemplateWithReason(params: {
  sceneType: SceneType;
  role: NarrativeRole;
  videoStyle: DirectorVideoStyle;
  format: VideoFormat;
  visualRole?: SceneEvidenceVisualRole;
  motionLevel?: SceneEvidenceMotionLevel;
  aspectType?: SceneEvidenceAspectType;
  extractedNumbers?: SceneEvidenceNumber[];
  speechText?: string;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  requiredMediaSlots?: number;
  manualTemplateLocked?: boolean;
  currentTemplateId?: number;
  prevTemplateId?: number;
  prevSceneType?: SceneType;
  cursor: number;
  tracker?: TemplateVarietyTracker;
  maxUsagePerTemplate?: number;
  allowProTemplates?: boolean;
}): SemanticTemplateSelectionResult {
  const isShort = params.format === '9:16' || params.videoStyle === 'shorts_fast';
  const curTid =
    typeof params.currentTemplateId === 'number' && params.currentTemplateId > 0
      ? Math.round(params.currentTemplateId)
      : 1;

  if (params.manualTemplateLocked && curTid > 0) {
    const meta = getTemplateMeta(params.sceneType, curTid);
    return {
      templateId: curTid,
      score: 100,
      templateReason: `Kullanıcı tarafından kilitlenen #${curTid} (${meta.name}) şablonu korundu.`,
    };
  }

  const avoidId = params.prevSceneType === params.sceneType ? params.prevTemplateId : undefined;
  const maxCap =
    typeof params.maxUsagePerTemplate === 'number' && params.maxUsagePerTemplate >= 1
      ? params.maxUsagePerTemplate
      : Infinity;

  const isHorizontalMediaInVertical =
    params.sceneType === 'media' && isShort && params.aspectType === 'horizontal';
  const isHighMotion =
    params.motionLevel === 'high' || params.visualKindHint === 'action';
  const isStaticUi = params.visualKindHint === 'static_screen';
  const hasRealNumbers = isStatAllowedByEvidence(params.extractedNumbers);
  const speechLower = (params.speechText ?? '').toLocaleLowerCase('tr-TR');
  const isQuoteOrTurningPoint =
    params.visualRole === 'climax' ||
    params.visualRole === 'reaction' ||
    /(aslında|meğer|işin sırrı|kritik|dönüm noktası|dikkat|önemli|söz|dedi ki|ancak)/.test(
      speechLower
    );
  const isComparisonOrTimeline =
    params.role === 'comparison' ||
    /(karşılaştır|önce|sonra|fark|zamanla|eski|yeni|vs\b|artı|eksi|adım)/.test(speechLower);

  const reqSlots =
    params.sceneType === 'media'
      ? Math.max(1, Math.min(4, Math.round(params.requiredMediaSlots ?? 1)))
      : undefined;

  const { rolePool, categoryPool } = getRoleTemplatePool({
    role: params.role,
    sceneType: params.sceneType,
    videoStyle: params.videoStyle,
    isShort,
    isPortraitMedia: params.aspectType === 'vertical',
    visualKindHint: params.visualKindHint,
    requiredMediaSlots: reqSlots,
  });

  // Allow curated Pro/Studio IDs when semantic signal is strong or explicitly enabled
  const catalogIds = TEMPLATE_CATALOG[params.sceneType]
    .filter((m) => {
      if (params.sceneType === 'media' && reqSlots && getMediaSlotCount(m.id) !== reqSlots) {
        return false;
      }
      if (!params.allowProTemplates && m.id > 20) {
        // Still allow standout semantic specialists (#21..#40) when direct semantic match applies
        const isSemanticSpecialist =
          (params.sceneType === 'title' && (m.id === 22 || m.id === 29 || m.id === 30)) ||
          (params.sceneType === 'cards' && (m.id === 22 || m.id === 23 || m.id === 24 || m.id === 30)) ||
          (params.sceneType === 'list' && (m.id === 24 || m.id === 26 || m.id === 30 || m.id === 33)) ||
          (params.sceneType === 'stat' && (m.id === 21 || m.id === 25 || m.id === 30));
        return isSemanticSpecialist;
      }
      return true;
    })
    .map((m) => m.id);

  const candidateIds = Array.from(new Set([...rolePool, ...categoryPool, ...catalogIds])).filter(
    (id) => {
      if (params.sceneType === 'media' && params.aspectType === 'horizontal' && PHONE_MOCKUP_SET.has(id)) {
        return false;
      }
      return true;
    }
  );

  const scoreCandidate = (id: number): number => {
    let score = 40;
    const roleIdx = rolePool.indexOf(id);
    if (roleIdx >= 0) score += Math.max(8, 24 - roleIdx * 3);
    else if (categoryPool.includes(id)) score += 6;

    // Penalize back-to-back repeat or video-wide >10% cap violation
    if (avoidId !== undefined && id === avoidId) score -= 90;
    const usage = params.tracker ? params.tracker.getUsageCount(params.sceneType, id) : 0;
    if (usage >= maxCap) score -= 85;
    else score -= usage * 14;

    if (params.sceneType === 'media') {
      if (isHighMotion) {
        if (MINIMAL_OVERLAY_MEDIA_TEMPLATES.has(id)) score += 28;
        if (HEAVY_BOX_MEDIA_TEMPLATES.has(id)) score -= 45;
      }
      if (isHorizontalMediaInVertical) {
        if (id === 1 || id === 12 || id === 2 || id === 11 || id === 10) score += 26;
        if (PHONE_MOCKUP_SET.has(id)) score -= 120;
      }
      if (isStaticUi && (id === 2 || id === 5 || id === 3 || id === 10 || id === 19)) {
        score += 18;
      }
    } else if (params.sceneType === 'stat') {
      if (!hasRealNumbers) score -= 80;
      else if (id === 2 || id === 5 || id === 4 || id === 21 || id === 30) score += 20;
    } else if (params.sceneType === 'title') {
      if (isQuoteOrTurningPoint && QUOTE_EMPHASIS_TITLE_IDS.has(id)) score += 26;
      if (params.role === 'hook' && (isShort ? [18, 11, 1, 10, 14] : [1, 10, 6, 18]).includes(id)) {
        score += 22;
      }
      if (isComparisonOrTimeline && (id === 13 || id === 19 || id === 22 || id === 30)) {
        score += 24;
      }
    } else if (params.sceneType === 'cards') {
      if (isComparisonOrTimeline && COMPARISON_TIMELINE_CARDS_IDS.has(id)) score += 26;
      if (isQuoteOrTurningPoint && QUOTE_EMPHASIS_CARDS_IDS.has(id)) score += 22;
    } else if (params.sceneType === 'list') {
      if (isComparisonOrTimeline && COMPARISON_TIMELINE_LIST_IDS.has(id)) score += 25;
      if (params.role === 'step_list' && (id === 1 || id === 2 || id === 8 || id === 13)) {
        score += 20;
      }
    }

    // Small deterministic tie-breaker based on cursor so adjacent picks stay lively
    score += ((id * 7 + params.cursor * 13) % 5) * 0.25;
    return score;
  };

  let bestId = candidateIds[0] ?? 1;
  let bestScore = -Infinity;
  for (const id of candidateIds) {
    const s = scoreCandidate(id);
    if (s > bestScore) {
      bestScore = s;
      bestId = id;
    }
  }

  if (params.tracker) {
    params.tracker.recordUsage(params.sceneType, bestId, 1);
  }

  const meta = getTemplateMeta(params.sceneType, bestId);
  let templateReason = '';
  if (params.sceneType === 'media') {
    if (isHorizontalMediaInVertical && isHighMotion) {
      templateReason = `Yatay 16:9 aksiyon karesini bozmadan akıllı kadrajla (focal crop) göstermek için #${bestId} (${meta.name}) seçildi.`;
    } else if (isHorizontalMediaInVertical) {
      templateReason = `Yatay 16:9 medya 9:16 dikey formatta telefon çerçevesine sıkışmasın diye temiz kadrajlı #${bestId} (${meta.name}) seçildi.`;
    } else if (isHighMotion && MINIMAL_OVERLAY_MEDIA_TEMPLATES.has(bestId)) {
      templateReason = `Yüksek hareketli görüntüyü dev kutularla kapatmamak için minimal katmanlı #${bestId} (${meta.name}) seçildi.`;
    } else if (isStaticUi) {
      templateReason = `Ekran/arayüz detaylarını net okutmak için çerçeveli #${bestId} (${meta.name}) şablonu seçildi.`;
    } else {
      templateReason = `Sahne rolüne (${params.visualRole ?? params.role}) uygun #${bestId} (${meta.name}) medya düzeni seçildi.`;
    }
  } else if (params.sceneType === 'stat' && hasRealNumbers) {
    const nums = (params.extractedNumbers ?? [])
      .slice(0, 2)
      .map((n) => n.raw)
      .join(', ');
    templateReason = `Konuşmada/kanitta geçen gerçek sayısal veri (${nums}) için #${bestId} (${meta.name}) istatistik şablonu seçildi.`;
  } else if (isQuoteOrTurningPoint) {
    templateReason = `Güçlü vurgu / dönüm noktası cümlesini öne çıkarmak için #${bestId} (${meta.name}) seçildi.`;
  } else if (isComparisonOrTimeline) {
    templateReason = `Karşılaştırma / zaman akışı anlatımı için #${bestId} (${meta.name}) seçildi.`;
  } else if (params.role === 'hook') {
    templateReason = `İlk saniyede dikkat yakalayan açılış kancası için #${bestId} (${meta.name}) seçildi.`;
  } else if (params.role === 'closing_cta') {
    templateReason = `Temiz kapanış ve izleyici aksiyonu için #${bestId} (${meta.name}) seçildi.`;
  } else {
    templateReason = `${meta.name}: Anlatım ritmi ve %10 şablon çeşitliliği dengesine göre seçildi.`;
  }

  let recommendedFit: MediaFit | undefined;
  let recommendedLayout: MediaLayout | undefined;
  let recommendedFocusX: number | undefined;
  let recommendedFocusY: number | undefined;
  if (isHorizontalMediaInVertical && !isStaticUi) {
    recommendedFocusX = 0.5;
    recommendedFocusY = 0.45;
    if (bestId === 1) {
      recommendedLayout = 'fullscreen';
      recommendedFit = 'cover';
    } else if (bestId === 12 || bestId === 11) {
      recommendedLayout = 'framed';
      recommendedFit = 'cover';
    }
  }

  return {
    templateId: bestId,
    score: Math.round(bestScore),
    templateReason,
    recommendedFit,
    recommendedLayout,
    recommendedFocusX,
    recommendedFocusY,
  };
}

