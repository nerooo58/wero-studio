import { ChartScene, ChartType } from '../types';
import {
  drawRoundedRect,
  fitWrappedTextFontAndLines,
  getLuminance,
  hexToRgba,
} from '../engine/canvasHelpers';
import { clamp, easeOutCubic } from '../engine/easing';
import {
  FONT_BODY,
  FONT_DISPLAY,
  FONT_MONO,
  SceneRenderContext,
  drawStudioBackground,
  getPortraitSafeBounds,
} from './common';
import {
  chartTypeFromTemplateId,
  formatChartValue,
  normalizeChartData,
} from './chartUtils';

const PIE_PALETTE_EXTRA = [
  '#38BDF8',
  '#A78BFA',
  '#34D399',
  '#FBBF24',
  '#F472B6',
  '#FB7185',
  '#60A5FA',
];

function buildPieColors(accentColor: string, count: number): string[] {
  const result: string[] = [accentColor];
  const seen = new Set<string>([accentColor.toLowerCase()]);
  for (const c of PIE_PALETTE_EXTRA) {
    if (result.length >= count) break;
    if (!seen.has(c.toLowerCase())) {
      result.push(c);
      seen.add(c.toLowerCase());
    }
  }
  while (result.length < count) {
    result.push(PIE_PALETTE_EXTRA[result.length % PIE_PALETTE_EXTRA.length]);
  }
  return result;
}

function truncateTextToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  const raw = (text || '').trim();
  if (!raw || maxWidth <= 12) return '';
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  const ell = '…';
  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const cand = raw.slice(0, mid) + ell;
    if (ctx.measureText(cand).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? raw.slice(0, lo) + ell : ell;
}

function computeNiceScale(minRaw: number, maxRaw: number): { min: number; max: number; ticks: number[] } {
  const lo = Math.min(0, minRaw);
  const hi = Math.max(maxRaw, lo + 1);
  const span = Math.max(1e-6, hi - lo);
  const rawStep = span / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const norm = rawStep / mag;
  const niceMult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10;
  const step = niceMult * mag;
  const niceMax = Math.ceil(hi / step) * step;
  const niceMin = lo < 0 ? Math.floor(lo / step) * step : 0;
  const ticks: number[] = [];
  for (let i = 0; i <= 4; i++) {
    ticks.push(niceMin + ((niceMax - niceMin) * i) / 4);
  }
  return { min: niceMin, max: niceMax, ticks };
}

function isNumericLikeCell(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return /^[+-]?[$€£₺%]?\s*\d[\d.,]*\s*(?:%|M|K|B|Bin|Milyon|Milyar|TL|USD|EUR)?$/i.test(clean);
}

export function renderChartScene(scene: ChartScene, sctx: SceneRenderContext): void {
  const { ctx, palette, phase, isPortrait } = sctx;

  // 1. Background (respects active palette & backgroundMotion)
  drawStudioBackground(sctx, 'grid');

  const chart = normalizeChartData(scene.chart, scene.templateId);
  const activeType: ChartType = scene.chart?.type || chartTypeFromTemplateId(scene.templateId);
  const accent = chart.accentColor || palette.accent || '#22D3EE';
  const isLightTheme = palette.isLight ?? getLuminance(palette.background) > 0.56;

  // Progress drives smooth enter animation over first 56% of scene and holds readable afterward
  const rawP = clamp(phase.progress / 0.56);
  const anim = easeOutCubic(rawP);
  const shellAlpha = clamp(0.18 + phase.enterEased * 0.82);

  // Safe viewport bounds (protects waveform & portrait HUD overlays)
  const safe = getPortraitSafeBounds(sctx);
  const outerPadX = isPortrait ? 18 : 34;
  const outerPadY = isPortrait ? 14 : 18;
  const cardX = safe.left + outerPadX;
  const cardY = safe.top + outerPadY;
  const cardW = Math.max(260, safe.width - outerPadX * 2);
  const cardH = Math.max(300, safe.height - outerPadY * 2);
  const cardR = isPortrait ? 26 : 24;

  // Dark glass surface even on bright accents (documentary data card aesthetic)
  const cardBg = isLightTheme ? 'rgba(255, 255, 255, 0.90)' : 'rgba(11, 15, 24, 0.86)';
  const cardBorder = isLightTheme ? 'rgba(15, 23, 42, 0.12)' : 'rgba(255, 255, 255, 0.11)';
  const gridStroke = isLightTheme ? 'rgba(15, 23, 42, 0.09)' : 'rgba(255, 255, 255, 0.08)';
  const titleColor = isLightTheme ? '#0F172A' : '#F8FAFC';
  const subtitleColor = isLightTheme ? '#475569' : '#94A3B8';
  const axisLabelColor = isLightTheme ? '#475569' : '#94A3B8';
  const mutedBarColor = isLightTheme ? 'rgba(100, 116, 139, 0.34)' : 'rgba(148, 163, 184, 0.30)';

  ctx.save();
  ctx.globalAlpha = shellAlpha;

  // Glass card body
  ctx.fillStyle = cardBg;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
  ctx.fill();

  // Subtle top highlight / border
  ctx.strokeStyle = cardBorder;
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cardR);
  ctx.stroke();

  // Subtle top accent hairline inside card
  const barW = Math.min(cardW * 0.24, isPortrait ? 130 : 180);
  const innerPadX = isPortrait ? 34 : 52;
  const innerPadTop = isPortrait ? 34 : 36;
  ctx.fillStyle = accent;
  drawRoundedRect(ctx, cardX + innerPadX, cardY + 18, barW, 4, 2);
  ctx.fill();

  // 2. Card Header (Title + Subtitle)
  let headerCursorY = cardY + innerPadTop;
  const headerMaxW = cardW - innerPadX * 2;
  const cleanTitle = (scene.title || '').trim();
  const cleanSubtitle = (scene.subtitle || '').trim();

  if (cleanTitle) {
    const titleSize = isPortrait ? 38 : 42;
    const titleLh = isPortrait ? 44 : 48;
    ctx.font = `700 ${titleSize}px ${FONT_DISPLAY}`;
    const fittedTitle = fitWrappedTextFontAndLines(ctx, cleanTitle, headerMaxW, titleLh, 2);
    ctx.save();
    ctx.font = fittedTitle.font;
    ctx.fillStyle = titleColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    fittedTitle.lines.forEach((line, i) => {
      ctx.fillText(line, cardX + innerPadX, headerCursorY + i * fittedTitle.lineHeight);
    });
    ctx.restore();
    headerCursorY += fittedTitle.lines.length * fittedTitle.lineHeight + 8;
  }

  if (cleanSubtitle) {
    const subSize = isPortrait ? 21 : 22;
    const subLh = isPortrait ? 27 : 28;
    ctx.font = `400 ${subSize}px ${FONT_BODY}`;
    const fittedSub = fitWrappedTextFontAndLines(ctx, cleanSubtitle, headerMaxW, subLh, 2);
    ctx.save();
    ctx.font = fittedSub.font;
    ctx.fillStyle = subtitleColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    fittedSub.lines.forEach((line, i) => {
      ctx.fillText(line, cardX + innerPadX, headerCursorY + i * fittedSub.lineHeight);
    });
    ctx.restore();
    headerCursorY += fittedSub.lines.length * fittedSub.lineHeight + 12;
  } else if (cleanTitle) {
    headerCursorY += 10;
  }

  // Footer source reservation
  const cleanSource = (chart.source || '').trim();
  const footerH = cleanSource ? (isPortrait ? 40 : 38) : 22;
  const contentX = cardX + innerPadX;
  const contentY = headerCursorY + (isPortrait ? 12 : 10);
  const contentW = Math.max(180, cardW - innerPadX * 2);
  const contentH = Math.max(160, cardY + cardH - footerH - contentY - 12);

  // 3. Render Chart Content by Type
  if (activeType === 'line') {
    renderLineChart({
      ctx,
      x: contentX,
      y: contentY,
      w: contentW,
      h: contentH,
      labels: chart.labels ?? [],
      values: chart.values ?? [],
      unit: chart.unit,
      accent,
      progress: anim,
      isPortrait,
      gridStroke,
      axisLabelColor,
      valueColor: titleColor,
      nodeCoreColor: isLightTheme ? '#FFFFFF' : '#080B12',
    });
  } else if (activeType === 'bar') {
    renderBarChart({
      ctx,
      x: contentX,
      y: contentY,
      w: contentW,
      h: contentH,
      labels: chart.labels ?? [],
      values: chart.values ?? [],
      unit: chart.unit,
      accent,
      mutedBarColor,
      rawProgress: rawP,
      isPortrait,
      gridStroke,
      axisLabelColor,
      valueColor: titleColor,
    });
  } else if (activeType === 'pie') {
    renderPieChart({
      ctx,
      x: contentX,
      y: contentY,
      w: contentW,
      h: contentH,
      labels: chart.labels ?? [],
      values: chart.values ?? [],
      unit: chart.unit,
      accent,
      progress: anim,
      isPortrait,
      titleColor,
      mutedColor: axisLabelColor,
      holeColor: isLightTheme ? '#F8FAFC' : '#0B0F18',
      dividerColor: isLightTheme ? 'rgba(255,255,255,0.9)' : 'rgba(11,15,24,0.95)',
    });
  } else {
    renderTableChart({
      ctx,
      x: contentX,
      y: contentY,
      w: contentW,
      h: contentH,
      columns: chart.columns ?? [],
      rows: chart.rows ?? [],
      accent,
      rawProgress: rawP,
      isPortrait,
      titleColor,
      bodyColor: isLightTheme ? '#1E293B' : '#E2E8F0',
      mutedColor: axisLabelColor,
      rowStripeBg: isLightTheme ? 'rgba(15, 23, 42, 0.04)' : 'rgba(255, 255, 255, 0.035)',
      dividerColor: gridStroke,
    });
  }

  // 4. Subtle Bottom-Right Source Credit
  if (cleanSource) {
    ctx.save();
    const srcSize = isPortrait ? 16 : 15;
    ctx.font = `500 ${srcSize}px ${FONT_BODY}`;
    ctx.fillStyle = hexToRgba(subtitleColor, 0.78);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    const safeSrc = truncateTextToWidth(ctx, cleanSource, cardW - innerPadX * 2);
    ctx.fillText(safeSrc, cardX + cardW - innerPadX, cardY + cardH - 16);
    ctx.restore();
  }

  ctx.restore();
}

function renderLineChart(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  labels: string[];
  values: number[];
  unit?: string;
  accent: string;
  progress: number;
  isPortrait: boolean;
  gridStroke: string;
  axisLabelColor: string;
  valueColor: string;
  nodeCoreColor: string;
}): void {
  const {
    ctx,
    x,
    y,
    w,
    h,
    labels,
    values,
    unit,
    accent,
    progress,
    isPortrait,
    gridStroke,
    axisLabelColor,
    valueColor,
    nodeCoreColor,
  } = params;

  const count = Math.max(1, values.length);
  const safeValues = count > 0 ? values : [0];
  const minRaw = Math.min(...safeValues);
  const maxRaw = Math.max(...safeValues);
  const scale = computeNiceScale(minRaw, maxRaw);
  const range = Math.max(1e-6, scale.max - scale.min);

  const yAxisW = isPortrait ? 86 : 108;
  const topPad = isPortrait ? 44 : 46;
  const bottomPad = isPortrait ? 56 : 52;
  const rightPad = isPortrait ? 28 : 42;

  const plotX = x + yAxisW;
  const plotY = y + topPad;
  const plotW = Math.max(100, w - yAxisW - rightPad);
  const plotH = Math.max(90, h - topPad - bottomPad);

  // Horizontal grid lines + Y-axis labels
  const tickFontSize = isPortrait ? 18 : 19;
  ctx.save();
  ctx.font = `500 ${tickFontSize}px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < scale.ticks.length; i++) {
    const tickVal = scale.ticks[i];
    const ratio = (tickVal - scale.min) / range;
    const gy = plotY + plotH - ratio * plotH;

    ctx.strokeStyle = i === 0 ? hexToRgba(axisLabelColor, 0.35) : gridStroke;
    ctx.lineWidth = i === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();

    ctx.fillStyle = axisLabelColor;
    ctx.fillText(formatChartValue(tickVal, unit), plotX - 14, gy);
  }
  ctx.restore();

  // Compute point coordinates
  const sideMargin = count === 1 ? plotW * 0.5 : Math.min(34, plotW * 0.06);
  const spanW = Math.max(1, plotW - sideMargin * 2);
  const points = safeValues.map((val, idx) => {
    const px = count === 1 ? plotX + plotW * 0.5 : plotX + sideMargin + (spanW * idx) / (count - 1);
    const py = plotY + plotH - ((val - scale.min) / range) * plotH;
    return { x: px, y: py, val, label: labels[idx] ?? `#${idx + 1}` };
  });

  // Animated left-to-right clip reveal
  const sweepWidth = (plotW + 80) * clamp(progress, 0.001, 1);
  ctx.save();
  ctx.beginPath();
  ctx.rect(plotX - 24, plotY - topPad, sweepWidth, plotH + topPad + 28);
  ctx.clip();

  // Area gradient fill under line
  if (points.length >= 2) {
    const areaGrad = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
    areaGrad.addColorStop(0, hexToRgba(accent, 0.32));
    areaGrad.addColorStop(1, hexToRgba(accent, 0.0));

    ctx.beginPath();
    ctx.moveTo(points[0].x, plotY + plotH);
    ctx.lineTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.lineTo(points[points.length - 1].x, plotY + plotH);
    ctx.closePath();
    ctx.fillStyle = areaGrad;
    ctx.fill();

    // Crisp main line
    ctx.strokeStyle = accent;
    ctx.lineWidth = isPortrait ? 4.5 : 5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.stroke();
  }

  // Data nodes + crisp value badges
  const valFontSize = isPortrait ? 20 : 22;
  const maxPerLabelW = Math.max(64, (plotW / count) * 0.92);
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const threshold = count <= 1 ? 0.1 : i / Math.max(1, count - 1);
    const nodeScale = clamp((progress - threshold * 0.85) / 0.18, 0, 1);
    if (nodeScale <= 0.02) continue;

    const r = (isPortrait ? 8 : 9) * easeOutCubic(nodeScale);
    ctx.fillStyle = hexToRgba(accent, 0.24);
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r * 1.75, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = nodeCoreColor;
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, r * 0.45, 0, Math.PI * 2);
    ctx.fill();

    // Value label above node (always kept inside top card margin)
    ctx.save();
    ctx.globalAlpha *= nodeScale;
    ctx.font = `700 ${valFontSize}px ${FONT_MONO}`;
    ctx.fillStyle = i === points.length - 1 ? accent : valueColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    const labelY = Math.max(plotY - 6, pt.y - 14);
    const valStr = truncateTextToWidth(ctx, formatChartValue(pt.val, unit), maxPerLabelW + 24);
    ctx.fillText(valStr, pt.x, labelY);
    ctx.restore();
  }

  ctx.restore();

  // X-axis category labels
  const xLabelSize = isPortrait ? 18 : 20;
  ctx.save();
  ctx.font = `600 ${xLabelSize}px ${FONT_BODY}`;
  ctx.fillStyle = axisLabelColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const maxColW = Math.max(56, (plotW / count) * 0.92);
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    const lbl = truncateTextToWidth(ctx, pt.label, maxColW);
    ctx.fillText(lbl, pt.x, plotY + plotH + 14);
  }
  ctx.restore();
}

function renderBarChart(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  labels: string[];
  values: number[];
  unit?: string;
  accent: string;
  mutedBarColor: string;
  rawProgress: number;
  isPortrait: boolean;
  gridStroke: string;
  axisLabelColor: string;
  valueColor: string;
}): void {
  const {
    ctx,
    x,
    y,
    w,
    h,
    labels,
    values,
    unit,
    accent,
    mutedBarColor,
    rawProgress,
    isPortrait,
    gridStroke,
    axisLabelColor,
    valueColor,
  } = params;

  const safeValues = values.length > 0 ? values : [0];
  const count = safeValues.length;
  const scale = computeNiceScale(0, Math.max(...safeValues, 1));
  const range = Math.max(1e-6, scale.max - scale.min);

  // Highlight highest positive value bar
  let peakIdx = 0;
  for (let i = 1; i < safeValues.length; i++) {
    if (safeValues[i] > safeValues[peakIdx]) peakIdx = i;
  }

  const yAxisW = isPortrait ? 82 : 102;
  const topPad = isPortrait ? 46 : 48;
  const bottomPad = isPortrait ? 58 : 54;
  const rightPad = isPortrait ? 16 : 24;

  const plotX = x + yAxisW;
  const plotY = y + topPad;
  const plotW = Math.max(100, w - yAxisW - rightPad);
  const plotH = Math.max(90, h - topPad - bottomPad);

  // Horizontal grid + Y ticks
  const tickFontSize = isPortrait ? 18 : 19;
  ctx.save();
  ctx.font = `500 ${tickFontSize}px ${FONT_MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < scale.ticks.length; i++) {
    const tickVal = scale.ticks[i];
    const ratio = (tickVal - scale.min) / range;
    const gy = plotY + plotH - ratio * plotH;

    ctx.strokeStyle = i === 0 ? hexToRgba(axisLabelColor, 0.38) : gridStroke;
    ctx.lineWidth = i === 0 ? 1.5 : 1;
    ctx.beginPath();
    ctx.moveTo(plotX, gy);
    ctx.lineTo(plotX + plotW, gy);
    ctx.stroke();

    ctx.fillStyle = axisLabelColor;
    ctx.fillText(formatChartValue(tickVal, unit), plotX - 12, gy);
  }
  ctx.restore();

  const slotW = plotW / count;
  const barW = Math.min(isPortrait ? 88 : 112, Math.max(24, slotW * 0.56));
  const valFontSize = isPortrait ? (count > 5 ? 18 : 22) : (count > 6 ? 19 : 23);
  const lblFontSize = isPortrait ? (count > 5 ? 16 : 19) : (count > 6 ? 17 : 20);

  for (let i = 0; i < count; i++) {
    const val = Math.max(0, safeValues[i]);
    const staggerSpan = Math.min(0.42, (count - 1) * 0.07);
    const delay = count > 1 ? (i / (count - 1)) * staggerSpan : 0;
    const barP = easeOutCubic(clamp((rawProgress - delay) / Math.max(0.25, 1 - staggerSpan)));

    const targetBarH = ((val - scale.min) / range) * plotH;
    const curBarH = Math.max(targetBarH > 0 ? 4 : 0, targetBarH * barP);
    const bx = plotX + i * slotW + (slotW - barW) / 2;
    const by = plotY + plotH - curBarH;
    const isPeak = i === peakIdx;

    if (curBarH > 1) {
      if (isPeak) {
        const grad = ctx.createLinearGradient(bx, by, bx, plotY + plotH);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, hexToRgba(accent, 0.35));
        ctx.fillStyle = grad;
      } else {
        ctx.fillStyle = mutedBarColor;
      }
      const rad = Math.min(10, barW * 0.25, curBarH * 0.5);
      ctx.beginPath();
      ctx.moveTo(bx + rad, by);
      ctx.arcTo(bx + barW, by, bx + barW, by + curBarH, rad);
      ctx.lineTo(bx + barW, plotY + plotH);
      ctx.lineTo(bx, plotY + plotH);
      ctx.lineTo(bx, by + rad);
      ctx.arcTo(bx, by, bx + rad, by, rad);
      ctx.closePath();
      ctx.fill();

      // Top highlight edge
      ctx.fillStyle = isPeak ? '#FFFFFF' : hexToRgba(accent, 0.55);
      ctx.globalAlpha *= isPeak ? 0.55 : 0.7;
      ctx.fillRect(bx + rad * 0.4, by, Math.max(4, barW - rad * 0.8), 3);
      ctx.globalAlpha = 1;
    }

    // Crisp numeric value above rising bar
    if (barP > 0.15) {
      ctx.save();
      ctx.globalAlpha *= clamp((barP - 0.15) / 0.35, 0, 1);
      ctx.font = `700 ${valFontSize}px ${FONT_MONO}`;
      ctx.fillStyle = isPeak ? accent : valueColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      const valText = truncateTextToWidth(ctx, formatChartValue(val, unit), slotW * 0.96);
      ctx.fillText(valText, bx + barW / 2, Math.max(plotY - 4, by - 10));
      ctx.restore();
    }

    // Category label below bar
    ctx.save();
    ctx.font = `${isPeak ? '700' : '500'} ${lblFontSize}px ${FONT_BODY}`;
    ctx.fillStyle = isPeak ? valueColor : axisLabelColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const lblText = truncateTextToWidth(ctx, labels[i] ?? `#${i + 1}`, slotW * 0.92);
    ctx.fillText(lblText, bx + barW / 2, plotY + plotH + 14);
    ctx.restore();
  }
}

function renderPieChart(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  labels: string[];
  values: number[];
  unit?: string;
  accent: string;
  progress: number;
  isPortrait: boolean;
  titleColor: string;
  mutedColor: string;
  holeColor: string;
  dividerColor: string;
}): void {
  const {
    ctx,
    x,
    y,
    w,
    h,
    labels,
    values,
    unit,
    accent,
    progress,
    isPortrait,
    titleColor,
    mutedColor,
    holeColor,
    dividerColor,
  } = params;

  const cleanValues = (values.length > 0 ? values : [1]).map((v) => Math.max(0, v));
  const total = cleanValues.reduce((s, v) => s + v, 0);
  const safeTotal = total > 0 ? total : 1;
  const colors = buildPieColors(accent, cleanValues.length);

  // Adaptive center & legend box for 16:9 vs 9:16
  let cx: number;
  let cy: number;
  let outerR: number;
  let legendX: number;
  let legendY: number;
  let legendW: number;
  let legendH: number;

  if (isPortrait) {
    const donutZoneH = Math.min(h * 0.48, w * 0.72);
    outerR = Math.max(76, Math.min(donutZoneH * 0.44, w * 0.34));
    cx = x + w * 0.5;
    cy = y + donutZoneH * 0.5;
    legendX = x;
    legendY = y + donutZoneH + 16;
    legendW = w;
    legendH = Math.max(80, h - donutZoneH - 16);
  } else {
    const donutZoneW = Math.min(w * 0.44, h * 0.96);
    outerR = Math.max(92, Math.min(donutZoneW * 0.45, h * 0.45));
    cx = x + donutZoneW * 0.5;
    cy = y + h * 0.5;
    legendX = x + donutZoneW + 32;
    legendY = y + 12;
    legendW = Math.max(180, w - donutZoneW - 32);
    legendH = Math.max(120, h - 24);
  }

  const innerR = outerR * 0.56;
  const startAngle = -Math.PI / 2;
  const maxSweep = Math.PI * 2 * clamp(progress, 0.01, 1);

  // Background track ring
  ctx.save();
  ctx.fillStyle = hexToRgba(mutedColor, 0.14);
  ctx.beginPath();
  ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
  ctx.arc(cx, cy, innerR, 0, Math.PI * 2, true);
  ctx.fill();

  // Animated slices
  let curAngle = startAngle;
  for (let i = 0; i < cleanValues.length; i++) {
    const frac = cleanValues[i] / safeTotal;
    const sliceFullSweep = frac * Math.PI * 2;
    const remainingSweep = Math.max(0, startAngle + maxSweep - curAngle);
    const drawSweep = Math.min(sliceFullSweep, remainingSweep);

    if (drawSweep > 0.005) {
      const endAngle = curAngle + drawSweep;
      ctx.fillStyle = colors[i];
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, curAngle, endAngle);
      ctx.arc(cx, cy, innerR, endAngle, curAngle, true);
      ctx.closePath();
      ctx.fill();

      if (cleanValues.length > 1) {
        ctx.strokeStyle = dividerColor;
        ctx.lineWidth = 3;
        ctx.stroke();
      }
    }
    curAngle += sliceFullSweep;
  }

  // Donut inner circle + total center readout
  ctx.fillStyle = holeColor;
  ctx.beginPath();
  ctx.arc(cx, cy, innerR - 1, 0, Math.PI * 2);
  ctx.fill();

  const totalFontSize = Math.max(24, Math.round(innerR * 0.38));
  ctx.font = `800 ${totalFontSize}px ${FONT_MONO}`;
  ctx.fillStyle = titleColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const totalDisplay = formatChartValue(total * progress, unit);
  ctx.fillText(truncateTextToWidth(ctx, totalDisplay, innerR * 1.65), cx, cy - 8);

  const capSize = Math.max(12, Math.round(innerR * 0.16));
  ctx.font = `600 ${capSize}px ${FONT_BODY}`;
  ctx.fillStyle = mutedColor;
  ctx.fillText('TOPLAM', cx, cy + totalFontSize * 0.56);
  ctx.restore();

  // Legend rows
  const maxLegendItems = Math.min(cleanValues.length, 7);
  const rowH = Math.min(isPortrait ? 52 : 58, legendH / Math.max(1, maxLegendItems));
  const totalLegendBlockH = maxLegendItems * rowH;
  const startLegendY = isPortrait ? legendY : legendY + Math.max(0, (legendH - totalLegendBlockH) / 2);

  for (let i = 0; i < maxLegendItems; i++) {
    const rowDelay = i * 0.06;
    const rowP = easeOutCubic(clamp((progress - rowDelay) / 0.55));
    if (rowP <= 0.02) continue;

    const ry = startLegendY + i * rowH + (1 - rowP) * 10;
    const pct = Math.round((cleanValues[i] / safeTotal) * 1000) / 10;
    const valStr = formatChartValue(cleanValues[i], unit);
    const metaStr = unit?.trim() === '%' ? `%${pct}` : `${valStr} (${pct}%)`;

    ctx.save();
    ctx.globalAlpha *= rowP;

    // Color swatch
    const swatchSize = isPortrait ? 14 : 16;
    ctx.fillStyle = colors[i];
    drawRoundedRect(ctx, legendX, ry + (rowH - swatchSize) / 2 - 4, swatchSize, swatchSize, 4);
    ctx.fill();

    // Right-aligned value + percentage
    const metaFontSize = isPortrait ? 19 : 21;
    ctx.font = `700 ${metaFontSize}px ${FONT_MONO}`;
    ctx.fillStyle = i === 0 ? accent : titleColor;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const metaText = truncateTextToWidth(ctx, metaStr, legendW * 0.45);
    const metaW = ctx.measureText(metaText).width;
    ctx.fillText(metaText, legendX + legendW, ry + rowH * 0.44);

    // Left-aligned label
    const lblFontSize = isPortrait ? 20 : 22;
    ctx.font = `600 ${lblFontSize}px ${FONT_BODY}`;
    ctx.fillStyle = titleColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const labelAvailW = Math.max(60, legendW - swatchSize - 16 - metaW - 18);
    const lblText = truncateTextToWidth(ctx, labels[i] ?? `Öğe ${i + 1}`, labelAvailW);
    ctx.fillText(lblText, legendX + swatchSize + 14, ry + rowH * 0.44);

    ctx.restore();
  }
}

function renderTableChart(params: {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
  columns: string[];
  rows: string[][];
  accent: string;
  rawProgress: number;
  isPortrait: boolean;
  titleColor: string;
  bodyColor: string;
  mutedColor: string;
  rowStripeBg: string;
  dividerColor: string;
}): void {
  const {
    ctx,
    x,
    y,
    w,
    h,
    columns,
    rows,
    accent,
    rawProgress,
    isPortrait,
    titleColor,
    bodyColor,
    mutedColor,
    rowStripeBg,
    dividerColor,
  } = params;

  const safeCols = columns.length > 0 ? columns : ['Özellik', 'Değer'];
  const colCount = safeCols.length;
  const visibleRows = rows.slice(0, isPortrait ? 8 : 7);

  const headerH = isPortrait ? 54 : 58;
  const availRowsH = Math.max(60, h - headerH - 8);
  const rowH = Math.min(isPortrait ? 66 : 64, Math.max(42, availRowsH / Math.max(1, visibleRows.length)));
  const colW = w / colCount;
  const cellPadX = isPortrait ? 16 : 22;

  // Header row background + bottom accent border
  const headerP = easeOutCubic(clamp(rawProgress / 0.35));
  ctx.save();
  ctx.globalAlpha *= headerP;
  ctx.fillStyle = hexToRgba(accent, 0.16);
  drawRoundedRect(ctx, x, y, w, headerH, 12);
  ctx.fill();

  ctx.fillStyle = accent;
  ctx.fillRect(x + 6, y + headerH - 2, w - 12, 2);

  const headerFontSize = isPortrait ? (colCount >= 4 ? 17 : 20) : (colCount >= 4 ? 19 : 21);
  ctx.font = `700 ${headerFontSize}px ${FONT_DISPLAY}`;
  ctx.fillStyle = titleColor;
  ctx.textBaseline = 'middle';

  for (let c = 0; c < colCount; c++) {
    const sampleCell = visibleRows[0]?.[c] ?? '';
    const isNumCol = c > 0 && isNumericLikeCell(sampleCell);
    ctx.textAlign = isNumCol ? 'right' : 'left';
    const cx = isNumCol ? x + (c + 1) * colW - cellPadX : x + c * colW + cellPadX;
    const text = truncateTextToWidth(ctx, safeCols[c] ?? '', colW - cellPadX * 2);
    ctx.fillText(text, cx, y + headerH / 2);
  }
  ctx.restore();

  // Sequential animated data rows
  const cellFontSize = isPortrait ? (colCount >= 4 ? 17 : 20) : (colCount >= 4 ? 19 : 22);
  const staggerSpan = Math.min(0.5, Math.max(0, visibleRows.length - 1) * 0.08);
  for (let r = 0; r < visibleRows.length; r++) {
    const delay = visibleRows.length > 1 ? (r / (visibleRows.length - 1)) * staggerSpan : 0;
    const rowP = easeOutCubic(clamp((rawProgress - 0.08 - delay) / 0.45));
    if (rowP <= 0.02) continue;

    const slideY = (1 - rowP) * 16;
    const ry = y + headerH + 6 + r * rowH + slideY;
    const rowCells = visibleRows[r] ?? [];

    ctx.save();
    ctx.globalAlpha *= rowP;

    if (r % 2 === 1) {
      ctx.fillStyle = rowStripeBg;
      drawRoundedRect(ctx, x, ry + 2, w, rowH - 4, 8);
      ctx.fill();
    }

    ctx.strokeStyle = dividerColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + 8, ry + rowH);
    ctx.lineTo(x + w - 8, ry + rowH);
    ctx.stroke();

    for (let c = 0; c < colCount; c++) {
      const cellStr = String(rowCells[c] ?? '');
      const isNum = isNumericLikeCell(cellStr);
      const isLastCol = c === colCount - 1 && colCount >= 3;
      ctx.font = isNum
        ? `700 ${cellFontSize}px ${FONT_MONO}`
        : `${c === 0 ? '600' : '500'} ${cellFontSize}px ${FONT_BODY}`;
      ctx.fillStyle =
        isLastCol && r === visibleRows.length - 1
          ? accent
          : c === 0
            ? titleColor
            : isNum
              ? bodyColor
              : mutedColor;
      ctx.textAlign = isNum && c > 0 ? 'right' : 'left';
      ctx.textBaseline = 'middle';
      const cx = isNum && c > 0 ? x + (c + 1) * colW - cellPadX : x + c * colW + cellPadX;
      const safeCell = truncateTextToWidth(ctx, cellStr, colW - cellPadX * 2);
      ctx.fillText(safeCell, cx, ry + rowH / 2);
    }

    ctx.restore();
  }
}
