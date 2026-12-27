import {
  BackgroundMotion,
  MotionStyle,
  TextAnimation,
  ThemePalette,
  TransitionType,
} from '../types';
import { getLuminance, hexToRgba, wrapTextLines } from './canvasHelpers';

export const MOTION_STYLE_LABELS: Record<MotionStyle, string> = {
  smooth: 'Yumuşak',
  bouncy: 'Zıplamalı',
  elastic: 'Elastik',
  sharp: 'Keskin',
};

export const TEXT_ANIMATION_LABELS: Record<TextAnimation, string> = {
  normal: 'Normal',
  wordBounce: 'Kelime Kelime Zıpla',
  typewriter: 'Harf Harf Daktilo',
  maskSlide: 'Maske Yukarı Kay',
  expandFade: 'Genişleyerek Belir',
};

export const BACKGROUND_MOTION_LABELS: Record<BackgroundMotion, string> = {
  none: 'Kapalı',
  floatingShapes: 'Yüzen Geometrik Şekiller',
  movingDotGrid: 'Hareketli Nokta Izgarası',
  lightRings: 'Yumuşak Işık Halkaları',
  risingParticles: 'Yükselen Parçacıklar',
  diagonalLines: 'Çapraz İnce Çizgi Akışı',
};

export const TRANSITION_LABELS_FULL: Record<TransitionType, string> = {
  fade: 'Solma (Fade)',
  slideLeft: 'Sola Kayma',
  slideRight: 'Sağa Kayma',
  zoomIn: 'Yakınlaşma (Zoom In)',
  zoomOut: 'Uzaklaşma (Zoom Out)',
  whipPan: 'Hızlı Savurma (Whip Pan)',
  irisCircle: 'Daire Açılış (Iris)',
  diagonalWipe: 'Çapraz Silme',
  splitCurtain: 'Perde Açılış',
  verticalFlip: 'Dikey Çevirme',
  blinds: 'Panjur (Blinds)',
  flash: 'Flaş (Flash)',
  none: 'Yok',
};

export const ALL_TRANSITIONS: TransitionType[] = [
  'fade',
  'slideLeft',
  'slideRight',
  'zoomIn',
  'zoomOut',
  'whipPan',
  'irisCircle',
  'diagonalWipe',
  'splitCurtain',
  'verticalFlip',
  'blinds',
  'flash',
  'none',
];

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

export function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutBack(t: number): number {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export function easeOutElastic(t: number): number {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
}

export function springDamped(t: number): number {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  return 1 - Math.exp(-6.5 * x) * Math.cos(11 * x);
}

export function bounceOut(t: number): number {
  let x = clamp01(t);
  const n1 = 7.5625;
  const d1 = 2.75;
  if (x < 1 / d1) {
    return n1 * x * x;
  } else if (x < 2 / d1) {
    return n1 * (x -= 1.5 / d1) * x + 0.75;
  } else if (x < 2.5 / d1) {
    return n1 * (x -= 2.25 / d1) * x + 0.9375;
  }
  return n1 * (x -= 2.625 / d1) * x + 0.984375;
}

export function applyMotionEasing(t: number, style: MotionStyle): number {
  const x = clamp01(t);
  switch (style) {
    case 'bouncy':
      return bounceOut(x);
    case 'elastic':
      return easeOutElastic(x);
    case 'sharp':
      return easeOutExpo(x);
    case 'smooth':
    default:
      return springDamped(x);
  }
}

export function getExitEasing(t: number, style: MotionStyle): number {
  const x = clamp01(t);
  switch (style) {
    case 'sharp':
      return x * x * x;
    case 'bouncy':
    case 'elastic':
      return easeInOutCubic(x);
    case 'smooth':
    default:
      return easeInOutCubic(x);
  }
}

/**
 * Deterministic 3-phase animation envelope driven strictly by normalized scene progress (0..1):
 * - Enter: 0.00 -> 0.25
 * - Hold (live continuous micro-motion): 0.25 -> 0.85
 * - Exit: 0.85 -> 1.00
 */
export interface ScenePhaseInfo {
  progress: number;
  phaseName: 'enter' | 'hold' | 'exit';
  enterRaw: number;
  enterEased: number;
  holdRaw: number;
  exitRaw: number;
  exitEased: number;
  opacity: number;
  breatheScale: number;
  floatY: number;
  driftX: number;
  shimmerPos: number;
  pulse: number;
}

export function getScenePhase(
  localTime: number,
  duration: number,
  style: MotionStyle = 'smooth'
): ScenePhaseInfo {
  const safeDur = Math.max(0.5, duration || 4);
  const p = clamp01(localTime / safeDur);

  const enterRaw = clamp01(p / 0.25);
  const holdRaw = clamp01((p - 0.25) / 0.6);
  const exitRaw = clamp01((p - 0.85) / 0.15);

  const enterEased = applyMotionEasing(enterRaw, style);
  const exitEased = getExitEasing(exitRaw, style);

  const phaseName: 'enter' | 'hold' | 'exit' =
    p < 0.25 ? 'enter' : p <= 0.85 ? 'hold' : 'exit';

  // Continuous deterministic micro-motion across hold (never frozen!)
  const breatheWave = Math.sin(p * Math.PI * 4);
  const floatWave = Math.sin(p * Math.PI * 2.5);
  const driftWave = Math.cos(p * Math.PI * 2);
  const holdStrength = Math.sin(Math.min(1, p / 0.25) * (Math.PI / 2)) * (1 - exitEased * 0.5);

  return {
    progress: p,
    phaseName,
    enterRaw,
    enterEased,
    holdRaw,
    exitRaw,
    exitEased,
    opacity: clamp01(Math.min(1, enterRaw * 1.4) * (1 - exitEased * 0.92)),
    breatheScale: 1 + breatheWave * 0.014 * holdStrength,
    floatY: floatWave * 8 * holdStrength,
    driftX: driftWave * 6 * holdStrength,
    shimmerPos: (p * 1.45) % 1.35 - 0.175,
    pulse: 0.5 + 0.5 * Math.sin(p * Math.PI * 6),
  };
}

/**
 * Deterministic text choreography helper supporting all 5 user-selectable text animations.
 */
export function drawAnimatedTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  options: {
    align?: CanvasTextAlign;
    baseline?: CanvasTextBaseline;
    maxLines?: number;
    phase: ScenePhaseInfo;
    textAnimation: TextAnimation;
    motionStyle: MotionStyle;
    accentColor?: string;
    delayFrac?: number;
  }
): number {
  const lines = wrapTextLines(ctx, text, maxWidth, options.maxLines ?? 4);
  if (lines.length === 0) return 0;

  const align = options.align ?? 'left';
  const baseline = options.baseline ?? 'top';
  const anim = options.textAnimation;
  const delayFrac = options.delayFrac ?? 0;
  const localP = clamp01((options.phase.enterRaw - delayFrac) / Math.max(0.2, 1 - delayFrac));

  ctx.save();
  ctx.textAlign = align;
  ctx.textBaseline = baseline;

  if (anim === 'normal') {
    lines.forEach((line, idx) => {
      ctx.fillText(line, x, y + idx * lineHeight);
    });
    ctx.restore();
    return lines.length * lineHeight;
  }

  if (anim === 'typewriter') {
    const full = lines.join('\n');
    const shownCount = Math.floor(full.length * clamp01(localP * 1.15));
    let remaining = shownCount;
    lines.forEach((line, idx) => {
      const part = remaining > 0 ? line.slice(0, remaining) : '';
      remaining -= line.length + 1;
      if (part) {
        ctx.fillText(part, x, y + idx * lineHeight);
      }
      const showCursor =
        remaining < 0 &&
        remaining >= -(line.length + 1) &&
        Math.floor(options.phase.progress * 18) % 2 === 0;
      if (showCursor && options.accentColor) {
        const w = ctx.measureText(part).width;
        const cx =
          align === 'center' ? x + w / 2 + 4 : align === 'right' ? x + 4 : x + w + 4;
        ctx.fillStyle = options.accentColor;
        ctx.fillRect(cx, y + idx * lineHeight + 2, 5, lineHeight * 0.78);
      }
    });
    ctx.restore();
    return lines.length * lineHeight;
  }

  if (anim === 'maskSlide') {
    const prevAlpha = ctx.globalAlpha;
    lines.forEach((line, idx) => {
      const lp = applyMotionEasing(clamp01((localP - idx * 0.14) / 0.78), options.motionStyle);
      const ly = y + idx * lineHeight;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, ly - lineHeight * 0.2, ctx.canvas.width, lineHeight * 1.25);
      ctx.clip();
      ctx.globalAlpha = prevAlpha * clamp01(lp * 1.2);
      ctx.fillText(line, x, ly + (1 - lp) * (lineHeight * 0.85));
      ctx.restore();
    });
    ctx.restore();
    return lines.length * lineHeight;
  }

  if (anim === 'expandFade') {
    const prevAlpha = ctx.globalAlpha;
    const ep = easeOutExpo(localP);
    const scale = 0.86 + 0.14 * ep;
    const blockH = lines.length * lineHeight;
    ctx.save();
    ctx.globalAlpha = prevAlpha * ep;
    ctx.translate(x, y + blockH / 2);
    ctx.scale(scale, 0.94 + 0.06 * ep);
    ctx.translate(-x, -(y + blockH / 2));
    lines.forEach((line, idx) => {
      ctx.fillText(line, x, y + idx * lineHeight);
    });
    ctx.restore();
    ctx.restore();
    return blockH;
  }

  // wordBounce
  const prevAlpha = ctx.globalAlpha;
  let globalWordIdx = 0;
  lines.forEach((line, idx) => {
    const words = line.split(' ').filter(Boolean);
    const fullW = ctx.measureText(line).width;
    let cursorX =
      align === 'center' ? x - fullW / 2 : align === 'right' ? x - fullW : x;
    ctx.textAlign = 'left';
    const spaceW = ctx.measureText(' ').width;
    words.forEach((word) => {
      const wp = applyMotionEasing(
        clamp01((localP - globalWordIdx * 0.08) / 0.65),
        options.motionStyle === 'smooth' ? 'bouncy' : options.motionStyle
      );
      const wordW = ctx.measureText(word).width;
      const ly = y + idx * lineHeight;
      ctx.save();
      ctx.globalAlpha = prevAlpha * clamp01(wp * 1.3);
      ctx.translate(cursorX + wordW / 2, ly + (1 - wp) * 34);
      ctx.scale(0.85 + 0.15 * wp, 0.85 + 0.15 * wp);
      ctx.fillText(word, -wordW / 2, 0);
      ctx.restore();
      cursorX += wordW + spaceW;
      globalWordIdx += 1;
    });
  });

  ctx.restore();
  return lines.length * lineHeight;
}

/**
 * Optional deterministic live background motion layers drawn strictly behind scene content.
 * Never drawn on top of user-uploaded images or videos.
 */
export function drawBackgroundMotionLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: ThemePalette,
  mode: BackgroundMotion,
  globalTime: number
): void {
  if (mode === 'none') return;
  const isLight = getLuminance(palette.background) > 0.56;

  ctx.save();
  if (mode === 'floatingShapes') {
    const count = 9;
    for (let i = 0; i < count; i++) {
      const seed = (i + 1) * 1.73;
      const baseX = ((i * 257 + 120) % width);
      const baseY = ((i * 193 + 90) % height);
      const x = baseX + Math.sin(globalTime * 0.45 + seed) * 38;
      const y = baseY + Math.cos(globalTime * 0.35 + seed * 1.3) * 32;
      const size = 28 + (i % 4) * 20;
      const rot = globalTime * (i % 2 === 0 ? 0.18 : -0.14) + seed;

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.strokeStyle = hexToRgba(i % 2 === 0 ? palette.accent : palette.text, isLight ? 0.11 : 0.09);
      ctx.lineWidth = 2;
      if (i % 3 === 0) {
        ctx.strokeRect(-size / 2, -size / 2, size, size);
      } else if (i % 3 === 1) {
        ctx.beginPath();
        ctx.arc(0, 0, size / 2, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -size / 2);
        ctx.lineTo(size / 2, size / 2);
        ctx.lineTo(-size / 2, size / 2);
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();
    }
  } else if (mode === 'movingDotGrid') {
    const step = 76;
    const ox = (globalTime * 24) % step;
    const oy = (globalTime * 16) % step;
    ctx.fillStyle = hexToRgba(palette.accent, isLight ? 0.18 : 0.16);
    for (let x = -step + ox; x < width + step; x += step) {
      for (let y = -step + oy; y < height + step; y += step) {
        const pulse = 2.1 + Math.sin(globalTime * 1.6 + (x + y) * 0.008) * 1.2;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(1.2, pulse), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (mode === 'lightRings') {
    const cx = width * 0.5 + Math.sin(globalTime * 0.25) * (width * 0.08);
    const cy = height * 0.5 + Math.cos(globalTime * 0.2) * (height * 0.06);
    for (let i = 0; i < 4; i++) {
      const cycle = (globalTime * 0.18 + i * 0.25) % 1;
      const r = Math.max(width, height) * (0.08 + cycle * 0.58);
      ctx.strokeStyle = hexToRgba(palette.accent, (1 - cycle) * (isLight ? 0.14 : 0.16));
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (mode === 'risingParticles') {
    const count = 28;
    for (let i = 0; i < count; i++) {
      const x = ((i * 179 + 40) % width) + Math.sin(globalTime * 0.9 + i) * 18;
      const speed = 42 + (i % 5) * 18;
      const y = height - (((globalTime * speed + i * 137) % (height + 80)) - 40);
      const r = 2.5 + (i % 4) * 1.6;
      const alpha = 0.08 + (i % 3) * 0.06;
      ctx.fillStyle = hexToRgba(i % 3 === 0 ? palette.accent : palette.text, alpha);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (mode === 'diagonalLines') {
    const step = 110;
    const shift = (globalTime * 48) % step;
    ctx.strokeStyle = hexToRgba(palette.accent, isLight ? 0.085 : 0.08);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = -height + shift; x < width + height; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + height * 0.65, height);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Renders any of the 12 scene transitions deterministically between two offscreen canvases.
 */
export function renderTransitionFrame(
  ctx: CanvasRenderingContext2D,
  prevCanvas: HTMLCanvasElement,
  currCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  transition: TransitionType,
  rawProgress: number,
  palette: ThemePalette
): void {
  const tp = easeInOutCubic(rawProgress);

  if (transition === 'none') {
    ctx.drawImage(currCanvas, 0, 0);
    return;
  }

  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  switch (transition) {
    case 'fade': {
      ctx.save();
      ctx.globalAlpha = 1 - tp;
      ctx.drawImage(prevCanvas, 0, 0);
      ctx.globalAlpha = tp;
      ctx.drawImage(currCanvas, 0, 0);
      ctx.restore();
      break;
    }
    case 'slideLeft': {
      const shift = width * tp;
      ctx.drawImage(prevCanvas, -shift, 0);
      ctx.drawImage(currCanvas, width - shift, 0);
      break;
    }
    case 'slideRight': {
      const shift = width * tp;
      ctx.drawImage(prevCanvas, shift, 0);
      ctx.drawImage(currCanvas, -width + shift, 0);
      break;
    }
    case 'zoomIn': {
      ctx.save();
      ctx.globalAlpha = 1 - tp;
      ctx.translate(width / 2, height / 2);
      const ps = 1 + 0.18 * tp;
      ctx.scale(ps, ps);
      ctx.drawImage(prevCanvas, -width / 2, -height / 2);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = tp;
      ctx.translate(width / 2, height / 2);
      const cs = 0.84 + 0.16 * tp;
      ctx.scale(cs, cs);
      ctx.drawImage(currCanvas, -width / 2, -height / 2);
      ctx.restore();
      break;
    }
    case 'zoomOut': {
      ctx.save();
      ctx.globalAlpha = 1 - tp;
      ctx.translate(width / 2, height / 2);
      const ps = 1 - 0.18 * tp;
      ctx.scale(ps, ps);
      ctx.drawImage(prevCanvas, -width / 2, -height / 2);
      ctx.restore();

      ctx.save();
      ctx.globalAlpha = tp;
      ctx.translate(width / 2, height / 2);
      const cs = 1.18 - 0.18 * tp;
      ctx.scale(cs, cs);
      ctx.drawImage(currCanvas, -width / 2, -height / 2);
      ctx.restore();
      break;
    }
    case 'whipPan': {
      const wp = easeOutExpo(rawProgress);
      const shift = width * wp;
      ctx.save();
      ctx.drawImage(prevCanvas, -shift, 0);
      ctx.drawImage(currCanvas, width - shift, 0);
      // Subtle horizontal motion streak bar at peak velocity
      const vel = Math.sin(rawProgress * Math.PI);
      if (vel > 0.25) {
        ctx.fillStyle = hexToRgba(palette.accent, vel * 0.22);
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
      break;
    }
    case 'irisCircle': {
      ctx.drawImage(prevCanvas, 0, 0);
      const maxR = Math.hypot(width, height) * 0.52;
      ctx.save();
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, maxR * tp, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(currCanvas, 0, 0);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = hexToRgba(palette.accent, (1 - tp) * 0.7);
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, maxR * tp, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      break;
    }
    case 'diagonalWipe': {
      ctx.drawImage(prevCanvas, 0, 0);
      const edge = (width + height * 0.5) * tp;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(edge, 0);
      ctx.lineTo(edge - height * 0.45, height);
      ctx.lineTo(0, height);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(currCanvas, 0, 0);
      ctx.restore();

      ctx.strokeStyle = palette.accent;
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(edge, 0);
      ctx.lineTo(edge - height * 0.45, height);
      ctx.stroke();
      break;
    }
    case 'splitCurtain': {
      ctx.drawImage(currCanvas, 0, 0);
      const half = width / 2;
      const open = half * tp;
      ctx.save();
      ctx.drawImage(prevCanvas, 0, 0, half, height, -open, 0, half, height);
      ctx.drawImage(prevCanvas, half, 0, half, height, half + open, 0, half, height);
      ctx.fillStyle = palette.accent;
      ctx.fillRect(half - open - 4, 0, 4, height);
      ctx.fillRect(half + open, 0, 4, height);
      ctx.restore();
      break;
    }
    case 'verticalFlip': {
      ctx.save();
      ctx.translate(width / 2, height / 2);
      if (tp < 0.5) {
        const sy = Math.max(0.02, 1 - tp * 2);
        ctx.scale(1, sy);
        ctx.drawImage(prevCanvas, -width / 2, -height / 2);
      } else {
        const sy = Math.max(0.02, (tp - 0.5) * 2);
        ctx.scale(1, sy);
        ctx.drawImage(currCanvas, -width / 2, -height / 2);
      }
      ctx.restore();
      break;
    }
    case 'blinds': {
      ctx.drawImage(prevCanvas, 0, 0);
      const slats = 8;
      const slatH = height / slats;
      ctx.save();
      for (let i = 0; i < slats; i++) {
        const lp = easeInOutCubic(clamp01((rawProgress - i * 0.04) / 0.72));
        const h = slatH * lp;
        const sy = i * slatH;
        ctx.drawImage(currCanvas, 0, sy, width, Math.max(0.5, h), 0, sy, width, Math.max(0.5, h));
      }
      ctx.restore();
      break;
    }
    case 'flash': {
      if (tp < 0.5) {
        ctx.drawImage(prevCanvas, 0, 0);
      } else {
        ctx.drawImage(currCanvas, 0, 0);
      }
      const flashAlpha = Math.sin(rawProgress * Math.PI);
      ctx.fillStyle = hexToRgba('#FFFFFF', flashAlpha * 0.92);
      ctx.fillRect(0, 0, width, height);
      break;
    }
  }
}
