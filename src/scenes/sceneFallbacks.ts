import { CardItem, CardsScene, ListItem, ListScene, MediaScene, Scene } from '../types';
import { hexToRgba, isDrawableSource, wrapTextLines } from '../engine/canvasHelpers';
import { clamp, easeOutQuint } from '../engine/easing';
import {
  drawStudioBackground,
  FONT_BODY,
  FONT_DISPLAY,
  getWaveformSafeBottom,
  MediaAssetEntry,
  SceneRenderContext,
} from './common';
import { getResolvedMediaSlots } from './mediaSlots';

const LIST_CONTENT_GROUPS: Record<number, string[][]> = {
  21: [
    ['r1Name', 'r1Desc'],
    ['r2Name', 'r2Desc'],
    ['r3Name', 'r3Desc'],
    ['r4Name', 'r4Desc'],
    ['r5Name', 'r5Desc'],
  ],
  22: [['sText'], ['aText'], ['bText'], ['cText'], ['dText']],
  23: [
    ['s1Title', 's1Desc'],
    ['s2Title', 's2Desc'],
    ['s3Title', 's3Desc'],
    ['s4Title', 's4Desc'],
  ],
  24: [['pro1'], ['con1'], ['pro2'], ['con2'], ['pro3'], ['con3']],
  25: [
    ['c1Name', 'c1Note'],
    ['c2Name', 'c2Note'],
    ['c3Name', 'c3Note'],
    ['c4Name', 'c4Note'],
  ],
  26: [
    ['t1Title', 't1Note'],
    ['t2Title', 't2Note'],
    ['t3Title', 't3Note'],
    ['t4Title', 't4Note'],
    ['t5Title', 't5Note'],
  ],
  27: [
    ['q1', 'a1'],
    ['q2', 'a2'],
    ['q3', 'a3'],
  ],
  28: [
    ['g1Name', 'g1Note'],
    ['g2Name', 'g2Note'],
    ['g3Name', 'g3Note'],
    ['g4Name', 'g4Note'],
  ],
  29: [
    ['d1Term', 'd1Def', 'd1Ex'],
    ['d2Term', 'd2Def', 'd2Ex'],
    ['d3Term', 'd3Def', 'd3Ex'],
    ['d4Term', 'd4Def', 'd4Ex'],
  ],
  30: [
    ['u1Name', 'u1Old', 'u1New'],
    ['u2Name', 'u2Old', 'u2New'],
    ['u3Name', 'u3Old', 'u3New'],
    ['u4Name', 'u4Old', 'u4New'],
  ],
  31: [['d1Task'], ['d2Task'], ['d3Task'], ['d4Task'], ['d5Task']],
  32: [
    ['m1Name', 'm1Feat'],
    ['m2Name', 'm2Feat'],
    ['m3Name', 'm3Feat'],
  ],
  33: [
    ['e1Title', 'e1Left', 'e1Right'],
    ['e2Title', 'e2Left', 'e2Right'],
    ['e3Title', 'e3Left', 'e3Right'],
    ['e4Title', 'e4Left', 'e4Right'],
  ],
  34: [
    ['k1Title', 'k1Warn'],
    ['k2Title', 'k2Warn'],
    ['k3Title', 'k3Warn'],
    ['k4Title', 'k4Warn'],
    ['k5Title', 'k5Warn'],
  ],
  35: [
    ['p1Name', 'p1Desc', 'p1Val'],
    ['p2Name', 'p2Desc', 'p2Val'],
    ['p3Name', 'p3Desc', 'p3Val'],
    ['p4Name', 'p4Desc', 'p4Val'],
  ],
  36: [
    ['z1Cause', 'z1Effect'],
    ['z2Cause', 'z2Effect'],
    ['z3Cause', 'z3Effect'],
  ],
  37: [
    ['c1Name', 'c1Item1', 'c1Item2'],
    ['c2Name', 'c2Item1', 'c2Item2'],
    ['c3Name', 'c3Item1', 'c3Item2'],
  ],
  38: [
    ['v1Stage', 'v1Note'],
    ['v2Stage', 'v2Note'],
    ['v3Stage', 'v3Note'],
    ['v4Stage', 'v4Note'],
  ],
  39: [
    ['h1Topic', 'h1Do', 'h1Dont'],
    ['h2Topic', 'h2Do', 'h2Dont'],
    ['h3Topic', 'h3Do', 'h3Dont'],
  ],
  40: [['w1'], ['w2'], ['w3'], ['w4'], ['w5']],
};

const CARDS_CONTENT_GROUPS: Record<number, string[][]> = {
  21: [['devYear', 'sizePrice', 'scoreValue', 'scoreLabel']],
  22: [
    ['leftTitle', 'leftLine1', 'leftLine2'],
    ['rightTitle', 'rightLine1', 'rightLine2'],
  ],
  23: [
    ['s1Title', 's1Desc'],
    ['s2Title', 's2Desc'],
    ['s3Title', 's3Desc'],
  ],
  24: [
    ['wrongTitle', 'wrongDesc'],
    ['rightTitle', 'rightDesc'],
  ],
  25: [['perk1'], ['perk2'], ['perk3'], ['metricValue']],
  26: [
    ['m1Label', 'm1Val', 'm1Note'],
    ['m2Label', 'm2Val', 'm2Note'],
    ['m3Label', 'm3Val', 'm3Note'],
    ['m4Label', 'm4Val', 'm4Note'],
  ],
  27: [
    ['addTitle', 'addDesc'],
    ['fixTitle', 'fixDesc'],
    ['chgTitle', 'chgDesc'],
  ],
  28: [
    ['mythTitle', 'mythDesc'],
    ['factTitle', 'factDesc'],
  ],
  29: [
    ['c1Name', 'c1Val', 'c1Why'],
    ['c2Name', 'c2Val', 'c2Why'],
    ['c3Name', 'c3Val', 'c3Why'],
  ],
  30: [['quoteText'], ['note1Label', 'note1Text'], ['note2Label', 'note2Text']],
  31: [['userName', 'commentText'], ['replyNote']],
  32: [
    ['riskLevel', 'riskDesc'],
    ['rewardLevel', 'rewardDesc'],
  ],
  33: [
    ['t1Name', 't1Price', 't1F1', 't1F2'],
    ['t2Name', 't2Price', 't2F1', 't2F2'],
    ['t3Name', 't3Price', 't3F1', 't3F2'],
  ],
  34: [
    ['p1Title', 'p1Note'],
    ['p2Title', 'p2Note'],
    ['p3Title', 'p3Note'],
  ],
  35: [['descText'], ['exampleText']],
  36: [
    ['n1Title', 'n1Desc'],
    ['n2Title', 'n2Desc'],
  ],
  37: [
    ['f1Name', 'f1Desc'],
    ['f2Name', 'f2Desc'],
    ['f3Name', 'f3Desc'],
  ],
  38: [
    ['whoVal', 'whoNote'],
    ['whereVal', 'whereNote'],
    ['whenVal', 'whenNote'],
  ],
  39: [
    ['r1Name', 'r1Left', 'r1Right'],
    ['r2Name', 'r2Left', 'r2Right'],
    ['r3Name', 'r3Left', 'r3Right'],
  ],
  40: [['reasonText']],
};

function isNonBlankString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function sanitizeText(val: unknown, guardFn?: (text: string) => string): string {
  if (typeof val !== 'string') {
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
    return '';
  }
  const trimmed = val.trim();
  if (!trimmed) return '';
  return guardFn ? guardFn(trimmed) : trimmed;
}

/**
 * Extracts clean, non-empty ListItem entries from external Plan JSON fields
 * (`extraFields.items`, `text.items`, or `scene.items`).
 */
export function extractExternalListItems(
  rawSources: Array<unknown>,
  guardFn?: (text: string) => string
): ListItem[] {
  for (const src of rawSources) {
    if (src === undefined || src === null) continue;

    if (Array.isArray(src)) {
      const items: ListItem[] = [];
      src.forEach((entry, idx) => {
        if (typeof entry === 'string') {
          const clean = sanitizeText(entry, guardFn);
          if (clean) {
            items.push({ id: `ext-li-${idx + 1}`, title: clean, value: '' });
          }
          return;
        }
        if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>;
          const title = sanitizeText(
            rec.title ?? rec.text ?? rec.name ?? rec.label ?? rec.heading,
            guardFn
          );
          const value = sanitizeText(rec.value ?? rec.desc ?? rec.description ?? rec.score, guardFn);
          if (title || value) {
            items.push({
              id: isNonBlankString(rec.id) ? rec.id.trim() : `ext-li-${idx + 1}`,
              title: title || value,
              value: title ? value : '',
            });
          }
        }
      });
      if (items.length > 0) return items;
      if (src.length === 0) return [];
    }

    if (typeof src === 'string' && src.trim()) {
      const lines = src
        .split(/\r?\n/)
        .map((ln) => ln.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim())
        .map((ln) => sanitizeText(ln, guardFn))
        .filter((ln) => ln.length > 0);
      if (lines.length > 0) {
        return lines.map((line, idx) => ({
          id: `ext-li-${idx + 1}`,
          title: line,
          value: '',
        }));
      }
    }
  }

  return [];
}

/**
 * Extracts clean, non-empty CardItem entries from external Plan JSON fields
 * (`extraFields.cards`, comparison `left`/`right`, etc.).
 */
export function extractExternalCardItems(
  rawSources: Array<unknown>,
  extraFields?: Record<string, unknown>,
  guardFn?: (text: string) => string
): CardItem[] {
  for (const src of rawSources) {
    if (!Array.isArray(src)) continue;
    const cards: CardItem[] = [];
    src.forEach((entry, idx) => {
      if (typeof entry === 'string') {
        const clean = sanitizeText(entry, guardFn);
        if (clean) {
          cards.push({
            id: `ext-card-${idx + 1}`,
            label: String(idx + 1).padStart(2, '0'),
            title: clean,
            description: '',
          });
        }
        return;
      }
      if (entry && typeof entry === 'object') {
        const rec = entry as Record<string, unknown>;
        const title = sanitizeText(rec.title ?? rec.name ?? rec.heading, guardFn);
        const description = sanitizeText(
          rec.description ?? rec.desc ?? rec.subtitle ?? rec.text ?? rec.body,
          guardFn
        );
        const label = sanitizeText(rec.label ?? rec.tag ?? rec.badge, guardFn);
        if (title || description) {
          cards.push({
            id: isNonBlankString(rec.id) ? rec.id.trim() : `ext-card-${idx + 1}`,
            label: label || String(idx + 1).padStart(2, '0'),
            title: title || description,
            description: title ? description : '',
          });
        }
      }
    });
    if (cards.length > 0) return cards;
    if (src.length === 0) return [];
  }

  if (extraFields) {
    const leftTitle = sanitizeText(
      extraFields.leftTitle ?? extraFields.left ?? extraFields.wrongTitle,
      guardFn
    );
    const leftDesc = sanitizeText(
      extraFields.leftDesc ?? extraFields.leftLine1 ?? extraFields.wrongDesc,
      guardFn
    );
    const rightTitle = sanitizeText(
      extraFields.rightTitle ?? extraFields.right ?? extraFields.rightHeading,
      guardFn
    );
    const rightDesc = sanitizeText(
      extraFields.rightDesc ?? extraFields.rightLine1,
      guardFn
    );

    const paired: CardItem[] = [];
    if (leftTitle || leftDesc) {
      paired.push({
        id: 'ext-card-left',
        label: sanitizeText(extraFields.leftTag, guardFn) || 'A',
        title: leftTitle || leftDesc,
        description: leftTitle ? leftDesc : '',
      });
    }
    if (rightTitle || rightDesc) {
      paired.push({
        id: 'ext-card-right',
        label: sanitizeText(extraFields.rightTag, guardFn) || 'B',
        title: rightTitle || rightDesc,
        description: rightTitle ? rightDesc : '',
      });
    }
    if (paired.length > 0) return paired;
  }

  return [];
}

function countNonEmptyGroups(
  extraFields: Record<string, unknown> | undefined,
  groups: string[][]
): number {
  if (!extraFields) return 0;
  let count = 0;
  for (const keys of groups) {
    const hasContent = keys.some((k) => {
      const val = extraFields[k];
      return typeof val === 'string' ? val.trim().length > 0 : typeof val === 'number' && Number.isFinite(val);
    });
    if (hasContent) count += 1;
  }
  return count;
}

/**
 * Counts how many valid content items a `list` scene has across classic `items[]`
 * or multi-field `21..40` groups.
 */
export function countPopulatedListItems(
  templateId: number,
  extraFields?: Record<string, unknown>,
  items?: ListItem[],
  rawText?: Record<string, unknown>,
  rawScene?: Record<string, unknown>
): number {
  const validItemsCount = (items || []).filter(
    (item) => (item.title && item.title.trim().length > 0) || (item.value && item.value.trim().length > 0)
  ).length;

  const extractedCount = extractExternalListItems([
    extraFields?.items,
    rawText?.items,
    rawScene?.items,
  ]).length;

  const classicCount = Math.max(validItemsCount, extractedCount);
  const groups = LIST_CONTENT_GROUPS[templateId];
  if (groups) {
    return Math.max(classicCount, countNonEmptyGroups(extraFields, groups));
  }
  return classicCount;
}

/**
 * Counts how many valid content cards/slots a `cards` (or `flow`) scene has
 * across `cards[]`, comparison `left`/`right`, or multi-field `21..40` groups.
 */
export function countPopulatedCardItems(
  templateId: number,
  extraFields?: Record<string, unknown>,
  cards?: CardItem[],
  rawText?: Record<string, unknown>,
  rawScene?: Record<string, unknown>
): number {
  const validCardsCount = (cards || []).filter(
    (c) => (c.title && c.title.trim().length > 0) || (c.description && c.description.trim().length > 0)
  ).length;

  const mergedExtra = {
    ...(rawScene && typeof rawScene === 'object' ? rawScene : {}),
    ...(rawText && typeof rawText === 'object' ? rawText : {}),
    ...(extraFields || {}),
  };

  const extractedCount = extractExternalCardItems(
    [extraFields?.cards, rawText?.cards, rawScene?.cards],
    mergedExtra
  ).length;

  const classicCount = Math.max(validCardsCount, extractedCount);
  const groups = CARDS_CONTENT_GROUPS[templateId];
  if (groups) {
    return Math.max(classicCount, countNonEmptyGroups(extraFields, groups));
  }
  return classicCount;
}

/**
 * Render-time guard: returns true only when a ListScene has real content to draw.
 */
export function hasPopulatedListContent(scene: ListScene): boolean {
  return countPopulatedListItems(scene.templateId || 1, scene.extraFields, scene.items) >= 1;
}

/**
 * Render-time guard: returns true only when a CardsScene has real content to draw.
 */
export function hasPopulatedCardsContent(scene: CardsScene): boolean {
  return countPopulatedCardItems(scene.templateId || 1, scene.extraFields, scene.cards) >= 1;
}

/**
 * Render-time guard: returns true if at least one resolved media slot on a MediaScene
 * points to an actively loaded visual asset (`width > 0 && height > 0`).
 */
export function hasAnyLoadedMedia(
  scene: MediaScene,
  mediaMap: Map<string, MediaAssetEntry>,
  allowPunchOutVideo = false
): boolean {
  const slots = getResolvedMediaSlots(scene);
  return slots.some((slot) => {
    if (!slot.mediaId) return false;
    const entry = mediaMap.get(slot.mediaId);
    if (!entry || entry.width <= 0 || entry.height <= 0) return false;
    if (allowPunchOutVideo && entry.kind === 'video') return true;
    return isDrawableSource(entry.element);
  });
}

function fitFallbackText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  startSize: number,
  minSize: number,
  fontWeight: number,
  fontFamily: string,
  maxLines: number,
  lineHeightMult = 1.18
): { fontSize: number; lineHeight: number; lines: string[]; totalHeight: number } {
  const clean = (text || '').trim();
  if (!clean) {
    return { fontSize: minSize, lineHeight: minSize * lineHeightMult, lines: [], totalHeight: 0 };
  }
  let size = Math.max(minSize, startSize);
  while (size >= minSize) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    const lines = wrapTextLines(ctx, clean, maxWidth, maxLines);
    const lh = size * lineHeightMult;
    const widest = lines.reduce((m, ln) => Math.max(m, ctx.measureText(ln).width), 0);
    if (widest <= maxWidth + 2 && lines.length <= maxLines) {
      return { fontSize: size, lineHeight: lh, lines, totalHeight: lines.length * lh };
    }
    size -= Math.max(2, Math.round(size * 0.06));
  }
  ctx.font = `${fontWeight} ${minSize}px ${fontFamily}`;
  const lines = wrapTextLines(ctx, clean, maxWidth, maxLines);
  const lh = minSize * lineHeightMult;
  return { fontSize: minSize, lineHeight: lh, lines, totalHeight: lines.length * lh };
}

/**
 * Last-line-of-defense fallback renderer for empty list/card/media scenes:
 * renders a clean gradient background + `scene.title` / `scene.subtitle` with ZERO empty boxes
 * and ZERO placeholder strings ("Medya Seçilmedi", "Örnek Liste Maddesi", "Kart İçeriği").
 */
export function renderCleanTitleFallbackCard(
  scene: Scene,
  sctx: SceneRenderContext,
  options?: { darkGradientOnly?: boolean }
): void {
  const { ctx, width, height, palette, isPortrait, phase } = sctx;

  if (options?.darkGradientOnly) {
    ctx.save();
    ctx.filter = 'none';
    const grad = ctx.createLinearGradient(0, 0, width * 0.65, height);
    grad.addColorStop(0, '#070A10');
    grad.addColorStop(0.55, '#0F172A');
    grad.addColorStop(1, '#090C12');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    const glow = ctx.createRadialGradient(
      width * 0.5,
      height * 0.44,
      0,
      width * 0.5,
      height * 0.44,
      Math.max(width, height) * 0.52
    );
    glow.addColorStop(0, hexToRgba(palette.accent || '#38BDF8', 0.14));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  } else {
    drawStudioBackground(sctx, 'minimal');
  }

  const titleText = (scene.title || '').trim();
  const subText = (scene.subtitle || '').trim();
  if (!titleText && !subText) return;

  const safeBottom = getWaveformSafeBottom(sctx);
  const topPad = isPortrait ? 132 : 76;
  const maxW = width - (isPortrait ? 136 : 220);
  const usableH = Math.max(200, height - topPad - safeBottom);
  const centerY = topPad + usableH * 0.47;

  const titleColor = options?.darkGradientOnly ? '#F8FAFC' : palette.text;
  const subColor = options?.darkGradientOnly ? 'rgba(226, 232, 240, 0.78)' : palette.muted;
  const accentColor = palette.accent || '#38BDF8';

  const titleFit = fitFallbackText(
    ctx,
    titleText,
    maxW,
    isPortrait ? 62 : 72,
    isPortrait ? 32 : 34,
    800,
    FONT_DISPLAY,
    3,
    1.14
  );
  const subFit = fitFallbackText(
    ctx,
    subText,
    Math.min(maxW, isPortrait ? 820 : 1040),
    isPortrait ? 30 : 32,
    18,
    500,
    FONT_BODY,
    3,
    1.3
  );

  const ruleGap = titleFit.lines.length > 0 && subFit.lines.length > 0 ? 34 : 0;
  const totalBlockH = titleFit.totalHeight + ruleGap + subFit.totalHeight;
  let y = Math.max(topPad, centerY - totalBlockH / 2);

  const enterE = easeOutQuint(clamp(phase.enterEased));
  const visAlpha = clamp(enterE * 1.15) * (1 - clamp(phase.exitEased));
  if (visAlpha <= 0.01) return;

  ctx.save();
  ctx.globalAlpha *= visAlpha;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.translate(0, (1 - enterE) * 18);

  if (titleFit.lines.length > 0) {
    ctx.font = `800 ${titleFit.fontSize}px ${FONT_DISPLAY}`;
    ctx.fillStyle = titleColor;
    titleFit.lines.forEach((line, i) => {
      ctx.fillText(line, width / 2, y + i * titleFit.lineHeight);
    });
    y += titleFit.totalHeight;
  }

  if (ruleGap > 0) {
    const ruleW = Math.min(130, maxW * 0.16) * (0.4 + 0.6 * enterE);
    ctx.fillStyle = accentColor;
    ctx.fillRect(width / 2 - ruleW / 2, y + ruleGap * 0.45, ruleW, 3);
    y += ruleGap;
  }

  if (subFit.lines.length > 0) {
    ctx.font = `500 ${subFit.fontSize}px ${FONT_BODY}`;
    ctx.fillStyle = subColor;
    subFit.lines.forEach((line, i) => {
      ctx.fillText(line, width / 2, y + i * subFit.lineHeight);
    });
  }

  ctx.restore();
}
