import { SceneType } from '../../types';
import { getMediaSlotCount } from '../mediaSlots';
import { SERIES_EPISODE_TEMPLATES } from '../../aiDirector/editorialGuards';
import type { TemplateGroup, TemplateMeta } from './catalog';

export type TemplateTextCapacity = 'low' | 'medium' | 'high';
export type TemplateMotionType = 'calm' | 'balanced' | 'dynamic';
export type TemplateVisualNeed = 0 | 1 | 2 | 3 | 4;

export interface IndexedTemplateEntry {
  key: string; // `${category}:${id}`
  category: SceneType;
  id: number;
  group: TemplateGroup;
  name: string;
  textCapacity: TemplateTextCapacity;
  visualNeed: TemplateVisualNeed;
  motionType: TemplateMotionType;
  requiresSeriesSignal: boolean;
}

export interface TemplateCandidateScore {
  entry: IndexedTemplateEntry;
  score: number;
  reused: boolean;
  controlledReuse: boolean;
}

export interface QueryTopTemplatesParams {
  category: SceneType;
  allowedCategories?: SceneType[];
  textCapacity?: TemplateTextCapacity;
  maxVisualNeed?: number;
  preferredVisualNeed?: number;
  preferredMotion?: TemplateMotionType;
  /** Recent template keys (`${type}:${id}`) in chronological order; last 2–3 are hard-blocked. */
  recentTemplateKeys?: string[];
  /** Number of immediately preceding scenes where template reuse is forbidden (2–3). Default: 3. */
  cooldownWindow?: number;
  /** Older used template keys for score penalty instead of hard global ban. */
  usedTemplateCounts?: Map<string, number>;
  /** How many top candidates to return (clamped to 3–5). Default: 5. */
  limit?: number;
  hasVisuals?: boolean;
  /** Number of usable visuals currently available; media templates requiring more slots are excluded. */
  availableVisualCount?: number;
  hasRealNumbers?: boolean;
  /** Explicit episode/series signal in prompt or source text; gates series templates. */
  hasSeriesSignal?: boolean;
}

function inferTextCapacity(category: SceneType, name: string, shortDesc: string): TemplateTextCapacity {
  const txt = `${name} ${shortDesc}`.toLocaleLowerCase('tr-TR');
  if (
    category === 'list' ||
    /dosya|matris|tablo|künye|madde|3’lü|4’lü|paragraf|sözlük|sss|takvim|jenerik|detaylı|karne|yama|kural|özet|rehber/.test(txt)
  ) {
    return 'high';
  }
  if (category === 'media' && /tam ekran|kolaj|albüm|polaroid|şeridi|izgara|2×2|4’lü/.test(txt)) {
    return 'low';
  }
  if (/minimal|monogram|tek kelime|dev sayı|dönen sayaç|yüzde halkası|geri sayım|kararma|loop|patlama/.test(txt)) {
    return 'low';
  }
  return 'medium';
}

function inferMotionType(group: TemplateGroup, name: string, shortDesc: string): TemplateMotionType {
  const txt = `${name} ${shortDesc}`.toLocaleLowerCase('tr-TR');
  if (
    /patlama|hızlı|aksiyon|flaş|vuruş|geri sayım|yarış|dönen|çarp|kayan|loop|damga|acil|canlı|kinetik|vs|meydan okuma/.test(txt)
  ) {
    return 'dynamic';
  }
  if (/minimal|sade|belgesel|arşiv|dergi|kararma|halka|monogram|editorial|köşe çerçeve|alıntı|söz|zaman çizelgesi|takvim/.test(txt)) {
    return 'calm';
  }
  if (group === 'gaming') return 'dynamic';
  if (group === 'classic') return 'balanced';
  return 'balanced';
}

function inferVisualNeed(category: SceneType, id: number): TemplateVisualNeed {
  if (category !== 'media') return 0;
  const count = Math.max(1, Math.min(4, getMediaSlotCount(id)));
  return count as TemplateVisualNeed;
}

const SCENE_TYPES: readonly SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta', 'chart'];

export const TEMPLATE_INDEX: IndexedTemplateEntry[] = [];

export const TEMPLATE_INDEX_BY_CATEGORY: Record<SceneType, IndexedTemplateEntry[]> = {
  title: [],
  media: [],
  cards: [],
  list: [],
  stat: [],
  cta: [],
  chart: [],
};

export const TEMPLATE_INDEX_BY_VISUAL_NEED: Record<TemplateVisualNeed, IndexedTemplateEntry[]> = {
  0: [],
  1: [],
  2: [],
  3: [],
  4: [],
};

export const TEMPLATE_INDEX_BY_TEXT_CAPACITY: Record<TemplateTextCapacity, IndexedTemplateEntry[]> = {
  low: [],
  medium: [],
  high: [],
};

export const TEMPLATE_INDEX_BY_MOTION: Record<TemplateMotionType, IndexedTemplateEntry[]> = {
  calm: [],
  balanced: [],
  dynamic: [],
};

let isIndexInitialized = false;

export function initializeTemplateIndex(catalog: Record<SceneType, TemplateMeta[]>): void {
  if (isIndexInitialized) return;
  isIndexInitialized = true;
  for (const category of SCENE_TYPES) {
    for (const meta of catalog[category] ?? []) {
      const entry: IndexedTemplateEntry = {
        key: `${category}:${meta.id}`,
        category,
        id: meta.id,
        group: meta.group,
        name: meta.name,
        textCapacity: inferTextCapacity(category, meta.name, meta.shortDesc),
        visualNeed: inferVisualNeed(category, meta.id),
        motionType: inferMotionType(meta.group, meta.name, meta.shortDesc),
        requiresSeriesSignal: Boolean(SERIES_EPISODE_TEMPLATES[category]?.has(meta.id)),
      };
      TEMPLATE_INDEX.push(entry);
      TEMPLATE_INDEX_BY_CATEGORY[entry.category].push(entry);
      TEMPLATE_INDEX_BY_VISUAL_NEED[entry.visualNeed].push(entry);
      TEMPLATE_INDEX_BY_TEXT_CAPACITY[entry.textCapacity].push(entry);
      TEMPLATE_INDEX_BY_MOTION[entry.motionType].push(entry);
    }
  }
}

/**
 * Returns the top 3–5 pre-indexed templates for a scene candidate instead of scanning
 * all 240 templates linearly during scoring.
 *
 * Repeat policy:
 * - Blocks repeats in the previous 2–3 scenes (`cooldownWindow`, default 3).
 * - Applies a score penalty to older repeats (controlled reuse) instead of banning them globally.
 */
export function queryTopTemplatesForScene(params: QueryTopTemplatesParams): TemplateCandidateScore[] {
  const limit = Math.max(3, Math.min(5, Math.round(params.limit ?? 5)));
  const cooldown = Math.max(2, Math.min(3, Math.round(params.cooldownWindow ?? 3)));
  const recent = params.recentTemplateKeys ?? [];
  const blockedRecentSet = new Set(recent.slice(-cooldown));
  const usedCounts = params.usedTemplateCounts ?? new Map<string, number>();
  const hasVisuals = params.hasVisuals ?? true;
  const hasRealNumbers = params.hasRealNumbers ?? true;
  const hasSeriesSignal = Boolean(params.hasSeriesSignal);
  const maxSlotsAllowed =
    typeof params.availableVisualCount === 'number'
      ? Math.min(params.maxVisualNeed ?? 4, Math.max(0, Math.floor(params.availableVisualCount)))
      : params.maxVisualNeed;
  const allowedCats = (params.allowedCategories?.length ? params.allowedCategories : [params.category]).filter(
    (cat) => {
      if (cat === 'media' && (!hasVisuals || (maxSlotsAllowed !== undefined && maxSlotsAllowed < 1))) {
        return false;
      }
      if (cat === 'stat' && !hasRealNumbers) return false;
      return true;
    }
  );
  const categoriesToCheck: SceneType[] = allowedCats.length > 0 ? allowedCats : ['title'];

  // Gather semantically eligible candidate bucket FIRST (before diversity/cooldown tie-breakers)
  const isSemanticallyEligible = (entry: IndexedTemplateEntry): boolean => {
    if (entry.requiresSeriesSignal && !hasSeriesSignal) return false;
    if (entry.category === 'media' && maxSlotsAllowed !== undefined && entry.visualNeed > maxSlotsAllowed) {
      return false;
    }
    return true;
  };

  const pool: IndexedTemplateEntry[] = [];
  for (const cat of categoriesToCheck) {
    const bucket = TEMPLATE_INDEX_BY_CATEGORY[cat] ?? [];
    for (const entry of bucket) {
      if (!isSemanticallyEligible(entry)) continue;
      if (blockedRecentSet.has(entry.key)) continue;
      pool.push(entry);
    }
  }

  // Fallback if every semantically eligible entry fell inside cooldown window (only block immediately preceding scene)
  let effectivePool = pool;
  if (effectivePool.length === 0) {
    const immediatePrev = recent[recent.length - 1];
    effectivePool = categoriesToCheck.flatMap((cat) =>
      (TEMPLATE_INDEX_BY_CATEGORY[cat] ?? []).filter(
        (entry) => entry.key !== immediatePrev && isSemanticallyEligible(entry)
      )
    );
  }
  // If still empty after semantic gating, fall back strictly to neutral safe title template (#6)
  if (effectivePool.length === 0) {
    const safeTitle = TEMPLATE_INDEX_BY_CATEGORY.title.find((e) => e.id === 6) ?? TEMPLATE_INDEX_BY_CATEGORY.title[0];
    effectivePool = safeTitle ? [safeTitle] : [];
  }

  const scored: TemplateCandidateScore[] = effectivePool.map((entry) => {
    let semanticScore = 0;

    // 1. Category match (primary semantic signal)
    const catRank = categoriesToCheck.indexOf(entry.category);
    semanticScore += catRank === 0 ? 45 : Math.max(10, 35 - catRank * 10);

    // 2. Visual slot match
    if (entry.category === 'media') {
      const targetVisual = params.preferredVisualNeed ?? 1;
      if (entry.visualNeed === targetVisual) semanticScore += 25;
      else if (entry.visualNeed === 1) semanticScore += 16;
      else if (entry.visualNeed < (maxSlotsAllowed ?? 4)) semanticScore += 8;
    } else if (params.preferredVisualNeed === 0 || !params.preferredVisualNeed) {
      semanticScore += 12;
    }

    // 3. Text capacity alignment
    if (params.textCapacity) {
      if (entry.textCapacity === params.textCapacity) semanticScore += 20;
      else if (entry.textCapacity === 'medium' || params.textCapacity === 'medium') {
        semanticScore += 10;
      }
    }

    // 4. Motion alignment
    if (params.preferredMotion) {
      if (entry.motionType === params.preferredMotion) semanticScore += 15;
      else if (entry.motionType === 'balanced' || params.preferredMotion === 'balanced') {
        semanticScore += 8;
      }
    }

    // 5. Repeat penalty acts ONLY as secondary tie-breaker among semantically eligible candidates
    const priorUses = usedCounts.get(entry.key) ?? 0;
    const reused = priorUses > 0;
    const diversityBonus = reused ? -Math.min(18, priorUses * 6) : 0;

    return {
      entry,
      score: semanticScore + diversityBonus,
      reused,
      controlledReuse: reused,
    };
  });

  scored.sort((a, b) => b.score - a.score || a.entry.id - b.entry.id);
  return scored.slice(0, limit);
}
