import { SceneType, TransitionType, VideoFormat } from '../types';
import { DirectorVideoStyle, PromptRulebook } from './types';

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

export function stemTurkishWord(raw: string): string {
  let w = normalizeTrToken(raw);
  if (w.length <= 3) return w;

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
  return w;
}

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
  const normalizedClusters = Object.entries(SYNONYM_CLUSTERS).map(([cluster, words]) => ({
    cluster,
    stems: words.map(stemTurkishWord),
  }));

  for (const st of stems) {
    for (const entry of normalizedClusters) {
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
 * Verified role-based template pools matching exact IDs in TEMPLATE_CATALOG (src/scenes/templates/catalog.ts).
 */
export function pickRoleBasedTemplate(params: {
  role: NarrativeRole;
  sceneType: SceneType;
  videoStyle: DirectorVideoStyle;
  isShort: boolean;
  isPortraitMedia?: boolean;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  prevTemplateId?: number;
  prevSceneType?: SceneType;
  cursor: number;
}): number {
  const avoidId = params.prevSceneType === params.sceneType ? params.prevTemplateId : undefined;

  let pool: number[] = [1, 2, 6];
  if (params.sceneType === 'title') {
    if (params.role === 'hook') {
      pool = params.isShort
        ? [18, 11, 1, 10, 14]
        : params.videoStyle === 'documentary'
          ? [6, 9, 7, 4]
          : params.videoStyle === 'tutorial'
            ? [15, 6, 3, 2]
            : [1, 10, 18, 11, 6];
    } else if (params.role === 'comparison') {
      pool = [13, 19, 4];
    } else if (params.role === 'step_list') {
      pool = [15, 2, 8];
    } else {
      pool = [6, 12, 9, 7, 3];
    }
  } else if (params.sceneType === 'media') {
    if (params.role === 'hook') {
      pool = params.isShort ? [12, 1, 11] : [1, 11, 12, 7];
    } else if (params.isPortraitMedia && !params.isShort) {
      pool = [4, 2, 6, 12];
    } else if (params.visualKindHint === 'static_screen') {
      pool = [5, 2, 3, 8, 19, 10];
    } else if (params.visualKindHint === 'action') {
      pool = params.isShort ? [12, 1, 11, 7] : [1, 11, 7, 10, 13];
    } else {
      pool = params.isShort ? [12, 2, 1, 4, 11] : [2, 5, 3, 1, 6, 8, 10];
    }
  } else if (params.sceneType === 'cards') {
    if (params.role === 'comparison') {
      pool = [7, 12, 11, 19];
    } else if (params.role === 'step_list') {
      pool = [9, 5, 15, 1];
    } else {
      pool = [6, 13, 20, 4, 2, 17];
    }
  } else if (params.sceneType === 'list') {
    if (params.role === 'comparison') {
      pool = [10, 16, 14];
    } else if (params.role === 'step_list') {
      pool = [13, 1, 2, 8, 3];
    } else {
      pool = [1, 4, 7, 9, 5];
    }
  } else if (params.sceneType === 'stat') {
    if (params.role === 'comparison') {
      pool = [5, 4, 15, 19];
    } else {
      pool = [2, 1, 11, 14, 17, 6, 8];
    }
  } else if (params.sceneType === 'cta') {
    if (params.isShort || params.videoStyle === 'shorts_fast') {
      pool = [20, 35, 32, 21, 24, 10, 13, 1];
    } else if (params.videoStyle === 'tutorial') {
      pool = [38, 36, 22, 17, 29, 1, 5, 10];
    } else if (params.videoStyle === 'documentary') {
      pool = [31, 40, 27, 30, 3, 9, 16, 5];
    } else {
      pool = [21, 22, 23, 25, 26, 28, 33, 34, 37, 39, 13, 2, 10, 1, 19];
    }
  }

  for (let i = 0; i < pool.length; i++) {
    const candidate = pool[(params.cursor + i) % pool.length];
    if (candidate !== avoidId) return candidate;
  }
  return pool[0];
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
