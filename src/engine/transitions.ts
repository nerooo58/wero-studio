import { ThemePalette, TransitionDirection, TransitionType } from '../types';
import { hexToRgba } from './canvasHelpers';

export type TransitionCategoryId =
  | 'classic'
  | 'cinematic'
  | 'dynamic'
  | 'geometric'
  | 'accent';

export const TRANSITION_CATEGORY_LABELS: Record<TransitionCategoryId, string> = {
  classic: 'Klasik & Temel',
  cinematic: 'Sinematik',
  dynamic: 'Dinamik (YouTube / Shorts)',
  geometric: 'Geometrik & Maske',
  accent: 'Vurgu & Flaş',
};

export const TRANSITION_LABELS_FULL: Record<TransitionType, string> = {
  // Klasik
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
  none: 'Yok (Kesme)',
  // Sinematik
  lightLeak: 'Işık Sızması (Light Leak)',
  dipToBlack: 'Yumuşak Kararma',
  dipToWhite: 'Beyaza Açılma',
  letterboxShutter: 'Sinema Kapak Açılışı',
  focusShift: 'Yumuşak Odak Kayması',
  // Dinamik
  zoomPunch: 'Kamera Sıçraması (Punch)',
  spinWhip: 'Dönerek Geçiş (Spin Whip)',
  wedgeWipe: 'Çapraz Kama Kayması',
  staggeredStrips: 'Parçalı Şerit Akışı',
  clockSweep: 'Saat Yönü Süpürme',
  dualCrossSlide: 'İkili Çapraz Kayma',
  // Geometrik & Maske
  diamondReveal: 'Elmas Açılışı',
  hexMosaic: 'Altıgen Petek Maskesi',
  lineCurtain: 'Kalem Çizgi Perdesi',
  mosaicGrid: 'Kutu Izgara (Mosaic)',
  pageFlip: 'Sayfa Çevirme',
  waveWipe: 'Dalgalı Perde',
  // Vurgu & Flaş
  shutterFlash: 'Deklanşör Flaş Kesimi',
  colorScanline: 'Renkli Çizgi Taraması',
  neonSweep: 'Neon Çizgi Süpürmesi',
};

export const TRANSITION_CATEGORY_MAP: Record<TransitionType, TransitionCategoryId> = {
  fade: 'classic',
  slideLeft: 'classic',
  slideRight: 'classic',
  zoomIn: 'classic',
  zoomOut: 'classic',
  whipPan: 'classic',
  irisCircle: 'classic',
  diagonalWipe: 'classic',
  splitCurtain: 'classic',
  verticalFlip: 'classic',
  blinds: 'classic',
  flash: 'accent',
  none: 'classic',
  lightLeak: 'cinematic',
  dipToBlack: 'cinematic',
  dipToWhite: 'cinematic',
  letterboxShutter: 'cinematic',
  focusShift: 'cinematic',
  zoomPunch: 'dynamic',
  spinWhip: 'dynamic',
  wedgeWipe: 'dynamic',
  staggeredStrips: 'dynamic',
  clockSweep: 'dynamic',
  dualCrossSlide: 'dynamic',
  diamondReveal: 'geometric',
  hexMosaic: 'geometric',
  lineCurtain: 'geometric',
  mosaicGrid: 'geometric',
  pageFlip: 'geometric',
  waveWipe: 'geometric',
  shutterFlash: 'accent',
  colorScanline: 'accent',
  neonSweep: 'accent',
};

export const TRANSITION_DIRECTION_LABELS: Record<TransitionDirection, string> = {
  left: 'Sol',
  right: 'Sağ',
  up: 'Yukarı',
  down: 'Aşağı',
};

export const DIRECTIONAL_TRANSITIONS = new Set<TransitionType>([
  'whipPan',
  'diagonalWipe',
  'splitCurtain',
  'blinds',
  'wedgeWipe',
  'staggeredStrips',
  'dualCrossSlide',
  'lineCurtain',
  'waveWipe',
  'pageFlip',
  'colorScanline',
  'neonSweep',
  'lightLeak',
]);

export const ALL_TRANSITIONS: TransitionType[] = [
  // Sinematik
  'lightLeak',
  'dipToBlack',
  'dipToWhite',
  'letterboxShutter',
  'focusShift',
  // Dinamik
  'zoomPunch',
  'spinWhip',
  'wedgeWipe',
  'staggeredStrips',
  'clockSweep',
  'dualCrossSlide',
  // Geometrik & Maske
  'diamondReveal',
  'hexMosaic',
  'lineCurtain',
  'mosaicGrid',
  'pageFlip',
  'waveWipe',
  // Vurgu & Flaş
  'shutterFlash',
  'colorScanline',
  'neonSweep',
  'flash',
  // Klasik & Temel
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
  'none',
];

// ─────────────────────────────────────────────────────────────────────────────
// ULTRA-GRADE EASING & COLOR HELPERS (zero ctx.filter, 100% export-identical)
// ─────────────────────────────────────────────────────────────────────────────

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeInOutQuint(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 16 * Math.pow(x, 5) : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

/** Dramatic cinema curve: silky anticipation, crisp mid-sweep, long plush settle */
function easeCineInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5
    ? 0.5 * Math.pow(2 * x, 3.6)
    : 1 - 0.5 * Math.pow(2 * (1 - x), 4.2);
}

/** High-energy whip snap curve */
function easeWhipSnap(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  return x < 0.5
    ? Math.pow(2, 16 * x - 8) / 2
    : (2 - Math.pow(2, -16 * x + 8)) / 2;
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

function easeInQuart(t: number): number {
  const x = clamp01(t);
  return x * x * x * x;
}

function easeOutBack(t: number, overshoot = 1.45): number {
  const x = clamp01(t);
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#3B82F6').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const num = parseInt(full, 16);
  if (Number.isNaN(num)) return [59, 130, 246];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shiftHueWarm(hex: string, amount = 0.45): string {
  const [r, g, b] = parseHexRgb(hex);
  const nr = Math.round(lerp(r, 255, amount));
  const ng = Math.round(lerp(g, 198, amount));
  const nb = Math.round(lerp(b, 112, amount));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb
    .toString(16)
    .padStart(2, '0')}`;
}

function shiftHueCool(hex: string, amount = 0.5): string {
  const [r, g, b] = parseHexRgb(hex);
  const nr = Math.round(lerp(r, 56, amount));
  const ng = Math.round(lerp(g, 189, amount));
  const nb = Math.round(lerp(b, 248, amount));
  return `#${nr.toString(16).padStart(2, '0')}${ng.toString(16).padStart(2, '0')}${nb
    .toString(16)
    .padStart(2, '0')}`;
}

function drawSafeCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  width: number,
  height: number,
  scale = 1,
  offsetX = 0,
  offsetY = 0,
  rotation = 0,
  alpha = 1
): void {
  if (alpha <= 0.004) return;
  ctx.save();
  ctx.globalAlpha = clamp01(alpha);
  ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
  if (rotation !== 0) ctx.rotate(rotation);
  if (scale !== 1) ctx.scale(scale, scale);
  ctx.drawImage(img, -width / 2, -height / 2, width, height);
  ctx.restore();
}

/** Multi-pass directional motion-blur ghost trail (zero ctx.filter, silky fast) */
function drawMotionGhostTrail(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  width: number,
  height: number,
  baseX: number,
  baseY: number,
  trailX: number,
  trailY: number,
  samples: number,
  peakAlpha: number
): void {
  const mag = Math.hypot(trailX, trailY);
  if (mag < 2 || peakAlpha <= 0.01) return;
  ctx.save();
  for (let i = 1; i <= samples; i++) {
    const f = i / samples;
    ctx.globalAlpha = peakAlpha * (1 - f * 0.72) * 0.36;
    ctx.drawImage(
      img,
      baseX - trailX * f,
      baseY - trailY * f,
      width,
      height
    );
  }
  ctx.restore();
}

/** Multi-stop contact drop shadow cast along a linear edge seam */
function drawDirectionalShadow(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  axis: 'right' | 'left' | 'down' | 'up',
  alpha: number
): void {
  if (alpha <= 0.005 || w <= 0 || h <= 0) return;
  let grad: CanvasGradient;
  if (axis === 'right') grad = ctx.createLinearGradient(x, y, x + w, y);
  else if (axis === 'left') grad = ctx.createLinearGradient(x + w, y, x, y);
  else if (axis === 'down') grad = ctx.createLinearGradient(x, y, x, y + h);
  else grad = ctx.createLinearGradient(x, y + h, x, y);
  grad.addColorStop(0, `rgba(0,0,0,${alpha})`);
  grad.addColorStop(0.35, `rgba(0,0,0,${alpha * 0.48})`);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
}

/** Subtle radial optical vignette used solely at transition peaks */
function drawRadialVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  alpha: number,
  tintHex = '#000000'
): void {
  if (alpha <= 0.005) return;
  const cx = width / 2;
  const cy = height / 2;
  const inner = Math.min(width, height) * 0.24;
  const outer = Math.hypot(cx, cy) * 1.05;
  const grad = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(0.65, hexToRgba(tintHex, alpha * 0.35));
  grad.addColorStop(1, hexToRgba(tintHex, alpha));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

/** Specular multi-layer neon/glass edge stroke (glow halo + theme core + white razor) */
function strokeSpecularPath(
  ctx: CanvasRenderingContext2D,
  buildPath: () => void,
  accent: string,
  intensity: number,
  thickness = 1
): void {
  if (intensity <= 0.01) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Soft outer bloom halo
  ctx.globalCompositeOperation = 'screen';
  ctx.strokeStyle = hexToRgba(accent, intensity * 0.38);
  ctx.lineWidth = 26 * thickness;
  ctx.beginPath();
  buildPath();
  ctx.stroke();

  // Crisp saturated theme edge
  ctx.strokeStyle = hexToRgba(accent, intensity * 0.92);
  ctx.lineWidth = 9 * thickness;
  ctx.beginPath();
  buildPath();
  ctx.stroke();

  // Razor-sharp white specular core
  ctx.strokeStyle = hexToRgba('#FFFFFF', intensity * 0.95);
  ctx.lineWidth = 2.6 * thickness;
  ctx.beginPath();
  buildPath();
  ctx.stroke();

  ctx.restore();
}

/** Glowing linear beam across an axis edge */
function drawGlowBeam(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  vertical: boolean,
  accent: string,
  intensity: number
): void {
  if (intensity <= 0.01 || w <= 0 || h <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const grad = vertical
    ? ctx.createLinearGradient(x, y, x + w, y)
    : ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, hexToRgba(accent, 0));
  grad.addColorStop(0.32, hexToRgba(accent, intensity * 0.55));
  grad.addColorStop(0.48, hexToRgba('#FFFFFF', intensity * 0.92));
  grad.addColorStop(0.52, hexToRgba('#FFFFFF', intensity * 0.92));
  grad.addColorStop(0.68, hexToRgba(accent, intensity * 0.55));
  grad.addColorStop(1, hexToRgba(accent, 0));
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawAnamorphicFlare(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  height: number,
  color: string,
  intensity: number
): void {
  if (intensity <= 0.01) return;
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  // Wide thin horizontal anamorphic streak
  const streakW = width * 1.15;
  const streakH = Math.max(18, Math.min(width, height) * 0.065);
  const hGrad = ctx.createLinearGradient(cx - streakW / 2, cy, cx + streakW / 2, cy);
  hGrad.addColorStop(0, hexToRgba(color, 0));
  hGrad.addColorStop(0.38, hexToRgba(color, intensity * 0.45));
  hGrad.addColorStop(0.5, hexToRgba('#FFFFFF', intensity * 0.9));
  hGrad.addColorStop(0.62, hexToRgba(color, intensity * 0.45));
  hGrad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = hGrad;
  ctx.fillRect(cx - streakW / 2, cy - streakH * 0.18, streakW, streakH * 0.36);

  // Soft core halo bloom
  const bloomR = Math.min(width, height) * 0.32;
  const rGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, bloomR);
  rGrad.addColorStop(0, hexToRgba('#FFFFFF', intensity * 0.72));
  rGrad.addColorStop(0.28, hexToRgba(color, intensity * 0.4));
  rGrad.addColorStop(1, hexToRgba(color, 0));
  ctx.fillStyle = rGrad;
  ctx.fillRect(cx - bloomR, cy - bloomR, bloomR * 2, bloomR * 2);

  ctx.restore();
}

function drawHexagon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number
): void {
  if (radius <= 0.2) return;
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 3) * i - Math.PI / 6;
    const vx = cx + radius * Math.cos(angle);
    const vy = cy + radius * Math.sin(angle);
    if (i === 0) ctx.moveTo(vx, vy);
    else ctx.lineTo(vx, vy);
  }
  ctx.closePath();
}

/**
 * Renders any of the 33 ultra-polished broadcast transitions deterministically
 * between two offscreen canvases. Zero gaps/tearing in both 16:9 and 9:16.
 * Never uses ctx.filter; never alters media during normal scene playback.
 */
export function renderTransitionFrame(
  ctx: CanvasRenderingContext2D,
  prevCanvas: HTMLCanvasElement,
  currCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  transition: TransitionType,
  rawProgress: number,
  palette: ThemePalette,
  direction: TransitionDirection = 'left'
): void {
  const rp = clamp01(rawProgress);
  const tp = easeInOutCubic(rp);
  const q = easeCineInOut(rp);
  const dir: TransitionDirection = direction || 'left';
  const isHoriz = dir === 'left' || dir === 'right';
  const dirSign = dir === 'left' || dir === 'up' ? -1 : 1;
  const peak = Math.sin(rp * Math.PI);
  const minDim = Math.min(width, height);
  const warmAccent = shiftHueWarm(palette.accent, 0.58);
  const coolAccent = shiftHueCool(palette.accent, 0.55);

  if (transition === 'none' || rp >= 1) {
    ctx.drawImage(currCanvas, 0, 0);
    return;
  }
  if (rp <= 0) {
    ctx.drawImage(prevCanvas, 0, 0);
    return;
  }

  ctx.save();
  ctx.filter = 'none';
  ctx.fillStyle = palette.background;
  ctx.fillRect(0, 0, width, height);

  switch (transition) {
    // ── KLASİK & YÜKSELTİLMİŞ (ULTRA POLISHED) ────────────────────────────
    case 'fade': {
      // Velvet optical dissolve: outgoing breathes back subtly while incoming breathes forward into focus
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.036 * q, 0, 0, 0, 1 - Math.pow(q, 0.92));
      drawSafeCover(ctx, currCanvas, width, height, 1.045 - 0.045 * easeOutExpo(rp), 0, 0, 0, Math.min(1, Math.pow(q, 0.85) * 1.12));

      // Ultra-soft luminous warmth bridge at midpoint (prevents muddy gray dip)
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const glowR = Math.hypot(width, height) * 0.6;
      const g = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, glowR);
      g.addColorStop(0, hexToRgba(palette.accent, peak * 0.14));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      break;
    }

    case 'slideLeft':
    case 'slideRight': {
      const s = transition === 'slideLeft' ? -1 : 1;
      const pEase = easeCineInOut(rp);
      const shift = width * pEase;
      const vel = Math.sin(rp * Math.PI);

      // Outgoing slides slower with depth recession & soft darkening under incoming card
      const outScale = 1 - 0.045 * pEase;
      const outX = s * shift * 0.42;
      drawSafeCover(ctx, prevCanvas, width, height, outScale, outX, 0, 0, 1);
      ctx.fillStyle = `rgba(3,5,10,${0.46 * pEase})`;
      ctx.fillRect(0, 0, width, height);

      // Incoming glides with crisp velocity ghost trail + deep edge shadow + subtle specular edge
      const cx = s === -1 ? width - shift : -width + shift;
      drawMotionGhostTrail(ctx, currCanvas, width, height, cx, 0, -s * vel * 38, 0, 3, vel * 0.55);
      ctx.drawImage(currCanvas, cx, 0);

      const shadowW = Math.min(110, width * 0.09);
      if (s === -1) {
        drawDirectionalShadow(ctx, cx - shadowW, 0, shadowW, height, 'left', 0.55 * vel);
        drawGlowBeam(ctx, cx - 8, 0, 16, height, true, palette.accent, vel * 0.55);
      } else {
        drawDirectionalShadow(ctx, cx + width, 0, shadowW, height, 'right', 0.55 * vel);
        drawGlowBeam(ctx, cx + width - 8, 0, 16, height, true, palette.accent, vel * 0.55);
      }
      break;
    }

    case 'zoomIn': {
      // Exponential optical push-through with chromatic edge bloom
      const outS = 1 + 0.36 * Math.pow(q, 1.15);
      const inS = 0.72 + 0.28 * easeOutExpo(rp);
      drawSafeCover(ctx, prevCanvas, width, height, outS, 0, 0, 0, 1 - q * 1.1);

      // Ghost zoom depth ring
      if (peak > 0.1) {
        drawSafeCover(ctx, currCanvas, width, height, inS * (1 - peak * 0.06), 0, 0, 0, peak * 0.26);
      }
      drawSafeCover(ctx, currCanvas, width, height, inS, 0, 0, 0, Math.min(1, q * 1.25));
      drawRadialVignette(ctx, width, height, peak * 0.34, '#020408');

      // Subtle central lens flare bloom on punch midpoint
      drawAnamorphicFlare(ctx, width / 2, height / 2, width, height, coolAccent, peak * 0.28);
      break;
    }

    case 'zoomOut': {
      const outS = 1 - 0.3 * q;
      const inS = 1.34 - 0.34 * easeOutExpo(rp);
      drawSafeCover(ctx, currCanvas, width, height, inS, 0, 0, 0, Math.min(1, q * 1.2));
      drawRadialVignette(ctx, width, height, peak * 0.36, '#020408');

      // Outgoing scene recedes crisply with soft border frame
      if (q < 0.92) {
        ctx.save();
        ctx.globalAlpha = 1 - Math.pow(q, 0.95);
        ctx.translate(width / 2, height / 2);
        ctx.scale(outS, outS);
        ctx.drawImage(prevCanvas, -width / 2, -height / 2);
        ctx.strokeStyle = hexToRgba(palette.accent, peak * 0.55);
        ctx.lineWidth = 4;
        ctx.strokeRect(-width / 2, -height / 2, width, height);
        ctx.restore();
      }
      break;
    }

    case 'whipPan': {
      // Feature-film high-velocity whip pan with 5-pass directional motion trail & speed ribbons
      const wp = easeWhipSnap(rp);
      const vel = Math.pow(Math.sin(rp * Math.PI), 0.85);
      const span = isHoriz ? width : height;
      const shift = span * wp * dirSign;
      const trailMag = vel * minDim * 0.14;

      const prevX = isHoriz ? shift : 0;
      const prevY = isHoriz ? 0 : shift;
      const currX = isHoriz ? shift - span * dirSign : 0;
      const currY = isHoriz ? 0 : shift - span * dirSign;

      drawMotionGhostTrail(
        ctx,
        prevCanvas,
        width,
        height,
        prevX,
        prevY,
        isHoriz ? -trailMag * dirSign : 0,
        isHoriz ? 0 : -trailMag * dirSign,
        4,
        vel * 0.65
      );
      ctx.drawImage(prevCanvas, prevX, prevY);

      drawMotionGhostTrail(
        ctx,
        currCanvas,
        width,
        height,
        currX,
        currY,
        isHoriz ? -trailMag * dirSign : 0,
        isHoriz ? 0 : -trailMag * dirSign,
        4,
        vel * 0.72
      );
      ctx.drawImage(currCanvas, currX, currY);

      // Sleek additive velocity streaks at peak speed
      if (vel > 0.08) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (let i = 0; i < 8; i++) {
          const frac = (i + 0.5) / 8;
          const thick = (i % 3 === 0 ? 18 : 6) + vel * 14;
          const grad = isHoriz
            ? ctx.createLinearGradient(0, 0, width, 0)
            : ctx.createLinearGradient(0, 0, 0, height);
          const col = i % 3 === 0 ? '#FFFFFF' : i % 2 === 0 ? palette.accent : coolAccent;
          grad.addColorStop(0, hexToRgba(col, 0));
          grad.addColorStop(0.5, hexToRgba(col, vel * (i % 3 === 0 ? 0.34 : 0.2)));
          grad.addColorStop(1, hexToRgba(col, 0));
          ctx.fillStyle = grad;
          if (isHoriz) ctx.fillRect(0, frac * height - thick / 2, width, thick);
          else ctx.fillRect(frac * width - thick / 2, 0, thick, height);
        }
        ctx.restore();
      }
      break;
    }

    case 'irisCircle': {
      // Optical cinema iris opening with inner vignette falloff & triple specular aperture ring
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.05 * q, 0, 0, 0, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.32 * q})`;
      ctx.fillRect(0, 0, width, height);

      const maxR = Math.hypot(width, height) * 0.54;
      const r = Math.max(0.5, maxR * q);

      ctx.save();
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2);
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.06 - 0.06 * easeOutExpo(rp), 0, 0, 0, 1);
      ctx.restore();

      strokeSpecularPath(
        ctx,
        () => ctx.arc(width / 2, height / 2, r, 0, Math.PI * 2),
        palette.accent,
        peak * 0.92,
        1
      );
      if (peak > 0.1) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(coolAccent, peak * 0.45);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(width / 2, height / 2, r + 18 * peak, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      break;
    }

    case 'diagonalWipe': {
      const slant = minDim * 0.52;
      const span = isHoriz ? width + slant : height + slant;
      const edge = span * q;

      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.03 * q, 0, 0, 0, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.26 * peak})`;
      ctx.fillRect(0, 0, width, height);

      ctx.save();
      ctx.beginPath();
      if (dir === 'right') {
        ctx.moveTo(width, 0);
        ctx.lineTo(width - edge, 0);
        ctx.lineTo(width - edge + slant, height);
        ctx.lineTo(width, height);
      } else if (dir === 'up') {
        ctx.moveTo(0, height);
        ctx.lineTo(0, height - edge);
        ctx.lineTo(width, height - edge + slant);
        ctx.lineTo(width, height);
      } else if (dir === 'down') {
        ctx.moveTo(0, 0);
        ctx.lineTo(width, 0);
        ctx.lineTo(width, edge - slant);
        ctx.lineTo(0, edge);
      } else {
        ctx.moveTo(0, 0);
        ctx.lineTo(edge, 0);
        ctx.lineTo(edge - slant, height);
        ctx.lineTo(0, height);
      }
      ctx.closePath();
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.04 - 0.04 * q, 0, 0, 0, 1);
      ctx.restore();

      const drawSeam = () => {
        if (dir === 'right') {
          ctx.moveTo(width - edge, 0);
          ctx.lineTo(width - edge + slant, height);
        } else if (dir === 'up') {
          ctx.moveTo(0, height - edge);
          ctx.lineTo(width, height - edge + slant);
        } else if (dir === 'down') {
          ctx.moveTo(width, edge - slant);
          ctx.lineTo(0, edge);
        } else {
          ctx.moveTo(edge, 0);
          ctx.lineTo(edge - slant, height);
        }
      };

      // Dual parallel echo seam + glowing razor line
      strokeSpecularPath(ctx, drawSeam, palette.accent, peak * 0.95, 1.05);
      ctx.save();
      ctx.translate(isHoriz ? -dirSign * 22 : 0, isHoriz ? 0 : -dirSign * 22);
      ctx.strokeStyle = hexToRgba(coolAccent, peak * 0.35);
      ctx.lineWidth = 4;
      ctx.beginPath();
      drawSeam();
      ctx.stroke();
      ctx.restore();
      break;
    }

    case 'splitCurtain': {
      // Theatrical heavy stage curtains parting with recessed shadow & gleaming golden/accent edge
      drawSafeCover(ctx, currCanvas, width, height, 1.05 - 0.05 * q, 0, 0, 0, 1);

      if (isHoriz) {
        const half = width / 2;
        const open = half * q;
        // Soft inner curtain cavity shadow
        drawDirectionalShadow(ctx, half - open, 0, Math.min(80, open * 0.7), height, 'right', 0.5 * peak);
        drawDirectionalShadow(ctx, half + open - Math.min(80, open * 0.7), 0, Math.min(80, open * 0.7), height, 'left', 0.5 * peak);

        ctx.drawImage(prevCanvas, 0, 0, half, height, -open, 0, half, height);
        ctx.drawImage(prevCanvas, half, 0, half, height, half + open, 0, half, height);

        drawGlowBeam(ctx, half - open - 12, 0, 24, height, true, palette.accent, peak * 0.92);
        drawGlowBeam(ctx, half + open - 12, 0, 24, height, true, palette.accent, peak * 0.92);
      } else {
        const half = height / 2;
        const open = half * q;
        drawDirectionalShadow(ctx, 0, half - open, width, Math.min(80, open * 0.7), 'down', 0.5 * peak);
        drawDirectionalShadow(ctx, 0, half + open - Math.min(80, open * 0.7), width, Math.min(80, open * 0.7), 'up', 0.5 * peak);

        ctx.drawImage(prevCanvas, 0, 0, width, half, 0, -open, width, half);
        ctx.drawImage(prevCanvas, 0, half, width, half, 0, half + open, width, half);

        drawGlowBeam(ctx, 0, half - open - 12, width, 24, false, palette.accent, peak * 0.92);
        drawGlowBeam(ctx, 0, half + open - 12, width, 24, false, palette.accent, peak * 0.92);
      }
      break;
    }

    case 'verticalFlip': {
      // Crisp 3D card-flip stage with ambient drop shadow & glossy sweep highlight
      ctx.fillStyle = '#06080D';
      ctx.fillRect(0, 0, width, height);
      drawRadialVignette(ctx, width, height, 0.5, '#000000');

      const midGlow = Math.pow(peak, 2.2);
      ctx.save();
      ctx.translate(width / 2, height / 2);
      if (q < 0.5) {
        const f = q * 2;
        const sy = Math.max(0.018, Math.cos((f * Math.PI) / 2));
        const sx = 1 - f * 0.1;
        ctx.scale(sx, sy);
        ctx.drawImage(prevCanvas, -width / 2, -height / 2);
        ctx.fillStyle = `rgba(0,0,0,${f * 0.55})`;
        ctx.fillRect(-width / 2, -height / 2, width, height);
        ctx.strokeStyle = hexToRgba(palette.accent, f * 0.7);
        ctx.lineWidth = 6;
        ctx.strokeRect(-width / 2, -height / 2, width, height);
      } else {
        const f = (q - 0.5) * 2;
        const sy = Math.max(0.018, Math.sin((f * Math.PI) / 2));
        const sx = 0.9 + f * 0.1;
        ctx.scale(sx, sy);
        ctx.drawImage(currCanvas, -width / 2, -height / 2);
        ctx.fillStyle = `rgba(0,0,0,${(1 - f) * 0.55})`;
        ctx.fillRect(-width / 2, -height / 2, width, height);
        ctx.strokeStyle = hexToRgba(palette.accent, (1 - f) * 0.7);
        ctx.lineWidth = 6;
        ctx.strokeRect(-width / 2, -height / 2, width, height);
      }
      ctx.restore();

      // Luminous specular sheen flashing across center hinge axis
      drawGlowBeam(ctx, 0, height / 2 - 22, width, 44, false, '#FFFFFF', midGlow * 0.7);
      break;
    }

    case 'blinds': {
      // Sculpted architectural louvers with depth cast shadow & razor metallic lip
      ctx.drawImage(prevCanvas, 0, 0);
      const slats = isHoriz ? 10 : 8;
      for (let i = 0; i < slats; i++) {
        const idx = dirSign === -1 ? i : slats - 1 - i;
        const lp = easeCineInOut(clamp01((rp - idx * 0.036) / 0.66));
        if (lp <= 0.004) continue;
        const lipAlpha = Math.sin(lp * Math.PI);
        if (isHoriz) {
          const slatW = width / slats;
          const sx = i * slatW;
          const w = Math.max(0.5, slatW * lp);
          drawDirectionalShadow(ctx, sx + w, 0, Math.min(26, slatW * 0.35), height, 'right', 0.4 * lipAlpha);
          ctx.drawImage(currCanvas, sx, 0, w, height, sx, 0, w, height);
          if (lipAlpha > 0.04) {
            ctx.fillStyle = hexToRgba(palette.accent, 0.7 * lipAlpha);
            ctx.fillRect(sx + w - 3, 0, 3, height);
            ctx.fillStyle = hexToRgba('#FFFFFF', 0.6 * lipAlpha);
            ctx.fillRect(sx + w - 1.5, 0, 1.5, height);
          }
        } else {
          const slatH = height / slats;
          const sy = i * slatH;
          const h = Math.max(0.5, slatH * lp);
          drawDirectionalShadow(ctx, 0, sy + h, width, Math.min(26, slatH * 0.35), 'down', 0.4 * lipAlpha);
          ctx.drawImage(currCanvas, 0, sy, width, h, 0, sy, width, h);
          if (lipAlpha > 0.04) {
            ctx.fillStyle = hexToRgba(palette.accent, 0.7 * lipAlpha);
            ctx.fillRect(0, sy + h - 3, width, 3);
            ctx.fillStyle = hexToRgba('#FFFFFF', 0.6 * lipAlpha);
            ctx.fillRect(0, sy + h - 1.5, width, 1.5);
          }
        }
      }
      break;
    }

    case 'flash': {
      // Pro camera strobe: crisp optical bloom + fast warm-to-clean decay
      const isSecond = rp >= 0.44;
      const zoom = isSecond ? 1.04 - 0.04 * easeOutExpo((rp - 0.44) / 0.56) : 1 + 0.03 * (rp / 0.44);
      drawSafeCover(ctx, isSecond ? currCanvas : prevCanvas, width, height, zoom, 0, 0, 0, 1);

      const flashIntensity = isSecond
        ? Math.pow(1 - (rp - 0.44) / 0.56, 2.3)
        : Math.pow(rp / 0.44, 2.8);

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      const fGrad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        0,
        width / 2,
        height / 2,
        Math.hypot(width, height) * 0.62
      );
      fGrad.addColorStop(0, hexToRgba('#FFFFFF', clamp01(flashIntensity * 1.1)));
      fGrad.addColorStop(0.55, hexToRgba(warmAccent, clamp01(flashIntensity * 0.55)));
      fGrad.addColorStop(1, hexToRgba('#FFFFFF', clamp01(flashIntensity * 0.72)));
      ctx.fillStyle = fGrad;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      break;
    }

    // ── SİNEMATİK (ULTRA HOLLYWOOD QUALITY) ───────────────────────────────
    case 'lightLeak': {
      // Multi-layered analog 35mm film light burn + sweeping anamorphic flare
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.028 * q, 0, 0, 0, 1 - Math.pow(q, 0.92));
      drawSafeCover(ctx, currCanvas, width, height, 1.035 - 0.035 * q, 0, 0, 0, Math.min(1, q * 1.08));

      const p1 = Math.sin(rp * Math.PI);
      const travel = dir === 'right' ? 1 - rp : rp;

      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      // Primary golden-amber organic film burn
      const bx1 = isHoriz ? width * lerp(-0.22, 1.22, travel) : width * (0.28 + Math.sin(rp * 3) * 0.2);
      const by1 = isHoriz ? height * (0.36 + Math.sin(rp * Math.PI) * 0.16) : height * lerp(-0.22, 1.22, dir === 'up' ? 1 - rp : rp);
      const r1 = Math.hypot(width, height) * 0.68;
      const g1 = ctx.createRadialGradient(bx1, by1, 0, bx1, by1, r1);
      g1.addColorStop(0, hexToRgba('#FFF8E7', p1 * 0.95));
      g1.addColorStop(0.22, hexToRgba('#FDBA74', p1 * 0.72));
      g1.addColorStop(0.5, hexToRgba('#F97316', p1 * 0.42));
      g1.addColorStop(0.78, hexToRgba(palette.accent, p1 * 0.2));
      g1.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, width, height);

      // Secondary counter-drifting rose/accent bokeh leak
      const bx2 = width - bx1 * 0.75;
      const by2 = height * 0.68 - Math.cos(rp * Math.PI) * height * 0.2;
      const r2 = Math.hypot(width, height) * 0.48;
      const g2 = ctx.createRadialGradient(bx2, by2, 0, bx2, by2, r2);
      g2.addColorStop(0, hexToRgba('#FB7185', p1 * 0.46));
      g2.addColorStop(0.45, hexToRgba(warmAccent, p1 * 0.28));
      g2.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, width, height);

      ctx.restore();

      // Anamorphic cinema horizontal streak
      drawAnamorphicFlare(ctx, bx1, by1, width, height, '#FDE68A', p1 * 0.65);
      break;
    }

    case 'dipToBlack': {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      if (rp < 0.48) {
        const p = easeCineInOut(rp / 0.48);
        drawSafeCover(ctx, prevCanvas, width, height, 1 - 0.03 * p, 0, 0, 0, 1 - p);
        drawRadialVignette(ctx, width, height, p * 0.65, '#000000');
      } else if (rp > 0.52) {
        const p = easeCineInOut((rp - 0.52) / 0.48);
        drawSafeCover(ctx, currCanvas, width, height, 1.035 - 0.035 * p, 0, 0, 0, p);
        drawRadialVignette(ctx, width, height, (1 - p) * 0.65, '#000000');
      }
      break;
    }

    case 'dipToWhite': {
      ctx.fillStyle = '#FAFBFD';
      ctx.fillRect(0, 0, width, height);
      if (rp < 0.48) {
        const p = easeCineInOut(rp / 0.48);
        drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.035 * p, 0, 0, 0, 1 - p);
      } else if (rp > 0.52) {
        const p = easeCineInOut((rp - 0.52) / 0.48);
        drawSafeCover(ctx, currCanvas, width, height, 1.04 - 0.04 * p, 0, 0, 0, p);
      }
      const midGlow = Math.pow(peak, 2);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = hexToRgba(warmAccent, midGlow * 0.22);
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
      break;
    }

    case 'letterboxShutter': {
      // Plush cinema matte shutters snap closed with glowing seam flare then smoothly unveil new scene
      const isSecond = rp >= 0.5;
      const closeAmt = isSecond
        ? easeOutExpo((1 - rp) * 2)
        : easeCineInOut(rp * 2);
      drawSafeCover(
        ctx,
        isSecond ? currCanvas : prevCanvas,
        width,
        height,
        isSecond ? 1.04 - 0.04 * ((rp - 0.5) * 2) : 1 + 0.025 * (rp * 2),
        0,
        0,
        0,
        1
      );

      const barH = (height / 2 + 4) * closeAmt;
      ctx.fillStyle = '#04060A';
      ctx.fillRect(0, 0, width, barH);
      ctx.fillRect(0, height - barH, width, barH);

      if (closeAmt > 0.02) {
        drawGlowBeam(ctx, 0, barH - 10, width, 20, false, palette.accent, closeAmt * 0.85);
        drawGlowBeam(ctx, 0, height - barH - 10, width, 20, false, palette.accent, closeAmt * 0.85);
      }
      if (closeAmt > 0.88) {
        drawAnamorphicFlare(ctx, width / 2, height / 2, width, height, palette.accent, (closeAmt - 0.88) * 6.5);
      }
      break;
    }

    case 'focusShift': {
      // Silky cinema rack-focus pull: twin optical drift layers + soft bokeh halo rings
      const drift = Math.sin(rp * Math.PI) * minDim * 0.028;
      const outS = 1 + 0.11 * q;
      const inS = 1.11 - 0.11 * q;

      // Soft multi-pass optical defocus echo on outgoing frame
      drawSafeCover(ctx, prevCanvas, width, height, outS, -drift, 0, 0, (1 - q) * 0.6);
      drawSafeCover(ctx, prevCanvas, width, height, outS * 1.02, drift * 0.5, 0, 0, (1 - q) * 0.45);

      // Incoming frame pulls smoothly into tack-sharp focus
      drawSafeCover(ctx, currCanvas, width, height, inS * 1.015, drift * 0.6, 0, 0, q * 0.38);
      drawSafeCover(ctx, currCanvas, width, height, inS, 0, 0, 0, Math.min(1, q * 1.06));

      drawRadialVignette(ctx, width, height, peak * 0.38, '#020408');

      // Subtle floating bokeh lens circles
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      for (let i = 0; i < 3; i++) {
        const bx = width * (0.25 + i * 0.25) + Math.sin(rp * Math.PI + i) * 40;
        const by = height * (0.38 + (i % 2) * 0.22);
        const br = minDim * (0.14 + i * 0.04);
        const bg = ctx.createRadialGradient(bx, by, 0, bx, by, br);
        bg.addColorStop(0, hexToRgba(i === 1 ? '#FFFFFF' : palette.accent, peak * 0.12));
        bg.addColorStop(0.75, hexToRgba(i === 1 ? coolAccent : palette.accent, peak * 0.08));
        bg.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      break;
    }

    // ── DİNAMİK / YOUTUBE & SHORTS (HIGH-IMPACT) ──────────────────────────
    case 'zoomPunch': {
      // Snappy YouTube creator zoom-punch with impact echo & subtle twist
      if (rp < 0.4) {
        const p = easeInQuart(rp / 0.4);
        const s = 1 + p * 0.56;
        const rot = p * 0.036;
        drawSafeCover(ctx, prevCanvas, width, height, s * 1.04, 0, 0, rot, 0.35 * (1 - p * 0.3));
        drawSafeCover(ctx, prevCanvas, width, height, s, 0, 0, rot, 1 - p * 0.25);
      } else {
        const p = easeOutBack((rp - 0.4) / 0.6, 1.38);
        const s = 1.34 - 0.34 * p;
        const rot = (1 - p) * -0.032;
        if (rp < 0.68) {
          drawSafeCover(ctx, currCanvas, width, height, s * 1.05, 0, 0, rot, 0.28 * (1 - (rp - 0.4) / 0.28));
        }
        drawSafeCover(ctx, currCanvas, width, height, s, 0, 0, rot, 1);
      }

      const punch = Math.max(0, 1 - Math.abs(rp - 0.4) * 7.5);
      if (punch > 0.01) {
        drawAnamorphicFlare(ctx, width / 2, height / 2, width, height, palette.accent, punch * 0.72);
        ctx.fillStyle = hexToRgba('#FFFFFF', punch * 0.34);
        ctx.fillRect(0, 0, width, height);
      }
      break;
    }

    case 'spinWhip': {
      // Seamless over-scaled rotational whip with triple-echo rotational blur (ZERO black corners!)
      const coverScale = Math.hypot(width, height) / minDim + 0.14;
      const isSecond = rp >= 0.5;

      if (!isSecond) {
        const p = easeInQuart(rp * 2);
        const ang = p * (Math.PI * 0.62) * dirSign;
        const s = lerp(1, coverScale, p);
        drawSafeCover(ctx, prevCanvas, width, height, s * 1.03, 0, 0, ang - 0.1 * dirSign * p, 0.34);
        drawSafeCover(ctx, prevCanvas, width, height, s * 1.01, 0, 0, ang - 0.05 * dirSign * p, 0.5);
        drawSafeCover(ctx, prevCanvas, width, height, s, 0, 0, ang, 1 - p * 0.35);
      } else {
        const p = easeOutExpo((rp - 0.5) * 2);
        const ang = (1 - p) * -(Math.PI * 0.62) * dirSign;
        const s = lerp(coverScale, 1, p);
        if (p < 0.85) {
          drawSafeCover(ctx, currCanvas, width, height, s * 1.03, 0, 0, ang + 0.1 * dirSign * (1 - p), 0.32 * (1 - p));
        }
        drawSafeCover(ctx, currCanvas, width, height, s, 0, 0, ang, 1);
      }

      drawRadialVignette(ctx, width, height, peak * 0.42, '#020408');
      drawAnamorphicFlare(ctx, width / 2, height / 2, width, height, coolAccent, Math.pow(peak, 2.4) * 0.58);
      break;
    }

    case 'wedgeWipe': {
      // Dynamic V-blade wedge slicing cleanly through frame with glowing double edges
      const ext = Math.max(width, height) * 1.5 * q;
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.03 * q, 0, 0, 0, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.25 * peak})`;
      ctx.fillRect(0, 0, width, height);

      const wedgePath = () => {
        if (dir === 'right') {
          ctx.moveTo(width + 4, -4);
          ctx.lineTo(width - ext, height / 2);
          ctx.lineTo(width + 4, height + 4);
        } else if (dir === 'up') {
          ctx.moveTo(-4, height + 4);
          ctx.lineTo(width / 2, height - ext);
          ctx.lineTo(width + 4, height + 4);
        } else if (dir === 'down') {
          ctx.moveTo(-4, -4);
          ctx.lineTo(width / 2, ext);
          ctx.lineTo(width + 4, -4);
        } else {
          ctx.moveTo(-4, -4);
          ctx.lineTo(ext, height / 2);
          ctx.lineTo(-4, height + 4);
        }
        ctx.closePath();
      };

      ctx.save();
      ctx.beginPath();
      wedgePath();
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.05 - 0.05 * q, 0, 0, 0, 1);
      ctx.restore();

      strokeSpecularPath(ctx, wedgePath, palette.accent, peak * 0.96, 1.05);
      break;
    }

    case 'staggeredStrips': {
      // Kinetic opposing speed-strips with subtle velocity trail & glowing leading edge
      ctx.drawImage(prevCanvas, 0, 0);
      const count = 8;
      for (let i = 0; i < count; i++) {
        const delay = i * 0.042;
        const lp = easeOutExpo(clamp01((rp - delay) / (1 - delay)));
        const vel = Math.sin(lp * Math.PI);
        const alt = i % 2 === 0 ? 1 : -1;

        if (isHoriz) {
          const stripH = height / count;
          const sy = i * stripH;
          const off = (1 - lp) * width * alt * dirSign;
          if (vel > 0.1) {
            ctx.save();
            ctx.globalAlpha = vel * 0.25;
            ctx.drawImage(currCanvas, 0, sy, width, stripH, off - alt * dirSign * vel * 36, sy, width, stripH + 0.6);
            ctx.restore();
          }
          ctx.drawImage(currCanvas, 0, sy, width, stripH, off, sy, width, stripH + 0.6);
          if (lp > 0.01 && lp < 0.99) {
            const leadX = alt * dirSign > 0 ? off : off + width - 6;
            ctx.fillStyle = hexToRgba(palette.accent, 0.85 * vel);
            ctx.fillRect(leadX, sy, 6, stripH);
          }
        } else {
          const stripW = width / count;
          const sx = i * stripW;
          const off = (1 - lp) * height * alt * dirSign;
          if (vel > 0.1) {
            ctx.save();
            ctx.globalAlpha = vel * 0.25;
            ctx.drawImage(currCanvas, sx, 0, stripW, height, sx, off - alt * dirSign * vel * 36, stripW + 0.6, height);
            ctx.restore();
          }
          ctx.drawImage(currCanvas, sx, 0, stripW, height, sx, off, stripW + 0.6, height);
          if (lp > 0.01 && lp < 0.99) {
            const leadY = alt * dirSign > 0 ? off : off + height - 6;
            ctx.fillStyle = hexToRgba(palette.accent, 0.85 * vel);
            ctx.fillRect(sx, leadY, stripW, 6);
          }
        }
      }
      break;
    }

    case 'clockSweep': {
      // Precision chronometer sweep with glowing trailing phosphor wedge & specular lead hand
      ctx.drawImage(prevCanvas, 0, 0);
      const r = Math.hypot(width, height) * 0.62;
      const startAngle = -Math.PI / 2;
      const endAngle = startAngle + Math.PI * 2 * q;

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(width / 2, height / 2);
      ctx.arc(width / 2, height / 2, r, startAngle, endAngle, false);
      ctx.closePath();
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.03 - 0.03 * q, 0, 0, 0, 1);
      ctx.restore();

      // Trailing radar glow wedge behind the sweeping hand
      if (peak > 0.02) {
        const trailSpan = 0.28 * peak;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.beginPath();
        ctx.moveTo(width / 2, height / 2);
        ctx.arc(width / 2, height / 2, r, Math.max(startAngle, endAngle - trailSpan), endAngle, false);
        ctx.closePath();
        ctx.fillStyle = hexToRgba(palette.accent, peak * 0.26);
        ctx.fill();
        ctx.restore();

        strokeSpecularPath(
          ctx,
          () => {
            ctx.moveTo(width / 2, height / 2);
            ctx.lineTo(width / 2 + Math.cos(endAngle) * r, height / 2 + Math.sin(endAngle) * r);
          },
          palette.accent,
          peak * 0.95,
          0.9
        );
      }
      break;
    }

    case 'dualCrossSlide': {
      // Split opposing halves slicing seamlessly together with shadow & luminous laser seam
      drawSafeCover(ctx, prevCanvas, width, height, 1 - 0.03 * q, 0, 0, 0, 1);
      ctx.fillStyle = `rgba(0,0,0,${0.32 * peak})`;
      ctx.fillRect(0, 0, width, height);

      if (isHoriz) {
        const halfH = height / 2;
        const shift = (1 - q) * width * dirSign;
        ctx.drawImage(currCanvas, 0, 0, width, halfH, shift, 0, width, halfH);
        ctx.drawImage(currCanvas, 0, halfH, width, halfH, -shift, halfH, width, halfH);
        drawGlowBeam(ctx, 0, halfH - 12, width, 24, false, palette.accent, peak * 0.95);
      } else {
        const halfW = width / 2;
        const shift = (1 - q) * height * dirSign;
        ctx.drawImage(currCanvas, 0, 0, halfW, height, 0, shift, halfW, height);
        ctx.drawImage(currCanvas, halfW, 0, halfW, height, halfW, -shift, halfW, height);
        drawGlowBeam(ctx, halfW - 12, 0, 24, height, true, palette.accent, peak * 0.95);
      }
      break;
    }

    // ── MODERN GEOMETRİK & MASKE (ARCHITECTURAL POLISH) ───────────────────
    case 'diamondReveal': {
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.03 * q, 0, 0, 0, 1);
      const maxSpan = (width + height) * 0.68;
      const d = maxSpan * q;
      const cx = width / 2;
      const cy = height / 2;

      const buildDiamond = (size: number) => {
        ctx.moveTo(cx, cy - size);
        ctx.lineTo(cx + size, cy);
        ctx.lineTo(cx, cy + size);
        ctx.lineTo(cx - size, cy);
        ctx.closePath();
      };

      ctx.save();
      ctx.beginPath();
      buildDiamond(d);
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.06 - 0.06 * q, 0, 0, 0, 1);
      ctx.restore();

      strokeSpecularPath(ctx, () => buildDiamond(d), palette.accent, peak * 0.96, 1);
      if (peak > 0.1) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(coolAccent, peak * 0.42);
        ctx.lineWidth = 3;
        ctx.beginPath();
        buildDiamond(d + 28 * peak);
        ctx.stroke();
        ctx.restore();
      }
      break;
    }

    case 'hexMosaic': {
      // Sculpted honeycomb mosaic with glowing active wavefront rims
      ctx.drawImage(prevCanvas, 0, 0);
      const hexR = Math.max(82, minDim * 0.13);
      const dx = hexR * Math.sqrt(3);
      const dy = hexR * 1.5;
      const cols = Math.ceil(width / dx) + 2;
      const rows = Math.ceil(height / dy) + 2;
      const maxDist = Math.hypot(width / 2, height / 2);

      const frontierCells: Array<[number, number, number]> = [];
      ctx.save();
      ctx.beginPath();
      for (let row = -1; row < rows; row++) {
        const y = row * dy;
        const xOff = row % 2 === 0 ? 0 : dx / 2;
        for (let col = -1; col < cols; col++) {
          const x = col * dx + xOff;
          const distNorm = Math.hypot(x - width / 2, y - height / 2) / maxDist;
          const cellP = easeOutExpo(clamp01((rp * 1.5 - distNorm * 0.55) / 0.78));
          if (cellP > 0.02) {
            const rad = hexR * 1.06 * cellP;
            drawHexagon(ctx, x, y, rad);
            if (cellP > 0.08 && cellP < 0.96) {
              frontierCells.push([x, y, rad]);
            }
          }
        }
      }
      ctx.clip();
      ctx.drawImage(currCanvas, 0, 0);
      ctx.restore();

      if (frontierCells.length > 0) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.strokeStyle = hexToRgba(palette.accent, 0.78 * peak);
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (const [fx, fy, fr] of frontierCells) {
          drawHexagon(ctx, fx, fy, fr);
        }
        ctx.stroke();
        ctx.restore();
      }
      break;
    }

    case 'lineCurtain': {
      // Precision architectural pen-line curtain with radiant trailing wash
      const edge = (isHoriz ? width : height) * q;
      ctx.drawImage(prevCanvas, 0, 0);

      ctx.save();
      ctx.beginPath();
      if (dir === 'right') ctx.rect(width - edge, 0, edge, height);
      else if (dir === 'up') ctx.rect(0, height - edge, width, edge);
      else if (dir === 'down') ctx.rect(0, 0, width, edge);
      else ctx.rect(0, 0, edge, height);
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.03 - 0.03 * q, 0, 0, 0, 1);
      ctx.restore();

      if (isHoriz) {
        const x = dir === 'right' ? width - edge : edge;
        drawGlowBeam(ctx, x - 20, 0, 40, height, true, palette.accent, peak * 0.96);
      } else {
        const y = dir === 'up' ? height - edge : edge;
        drawGlowBeam(ctx, 0, y - 20, width, 40, false, palette.accent, peak * 0.96);
      }
      break;
    }

    case 'mosaicGrid': {
      // Staggered glass-tile wave with crisp luminous frontier borders
      ctx.drawImage(prevCanvas, 0, 0);
      const cols = width >= height ? 8 : 5;
      const rows = width >= height ? 5 : 8;
      const cw = width / cols;
      const ch = height / rows;
      const activeTiles: Array<[number, number, number, number]> = [];

      ctx.save();
      ctx.beginPath();
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const order = (r + c) / Math.max(1, rows + cols - 2);
          const cellP = easeOutExpo(clamp01((rp * 1.55 - order * 0.62) / 0.7));
          if (cellP > 0.02) {
            const w = cw * cellP + 1;
            const h = ch * cellP + 1;
            const x = c * cw + (cw - w) / 2;
            const y = r * ch + (ch - h) / 2;
            ctx.rect(x, y, w, h);
            if (cellP > 0.06 && cellP < 0.95) activeTiles.push([x, y, w, h]);
          }
        }
      }
      ctx.clip();
      ctx.drawImage(currCanvas, 0, 0);
      ctx.restore();

      if (activeTiles.length > 0) {
        ctx.save();
        ctx.strokeStyle = hexToRgba(palette.accent, 0.72 * peak);
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (const [x, y, w, h] of activeTiles) {
          ctx.rect(x, y, w, h);
        }
        ctx.stroke();
        ctx.restore();
      }
      break;
    }

    case 'pageFlip': {
      // Tactile glossy book-page turn with curved shadow spine & paper curl specular highlight
      ctx.drawImage(currCanvas, 0, 0);
      const p = q;
      const remain = isHoriz ? width * (1 - p) : height * (1 - p);

      ctx.save();
      if (dir === 'right') {
        const rx = width - remain;
        ctx.drawImage(prevCanvas, rx, 0, Math.max(0.5, remain), height, rx, 0, Math.max(0.5, remain), height);
        const foldW = Math.min(130, Math.max(20, remain * 0.38));
        drawDirectionalShadow(ctx, rx, 0, foldW, height, 'right', 0.56 * peak);
        drawDirectionalShadow(ctx, rx - foldW * 0.45, 0, foldW * 0.45, height, 'left', 0.34 * peak);
        drawGlowBeam(ctx, rx - 8, 0, 16, height, true, '#FFFFFF', 0.65 * peak);
      } else if (dir === 'up') {
        ctx.drawImage(prevCanvas, 0, 0, width, Math.max(0.5, remain), 0, 0, width, Math.max(0.5, remain));
        const foldH = Math.min(130, Math.max(20, remain * 0.38));
        drawDirectionalShadow(ctx, 0, remain - foldH, width, foldH, 'up', 0.56 * peak);
        drawDirectionalShadow(ctx, 0, remain, width, foldH * 0.45, 'down', 0.34 * peak);
        drawGlowBeam(ctx, 0, remain - 8, width, 16, false, '#FFFFFF', 0.65 * peak);
      } else if (dir === 'down') {
        const ry = height - remain;
        ctx.drawImage(prevCanvas, 0, ry, width, Math.max(0.5, remain), 0, ry, width, Math.max(0.5, remain));
        const foldH = Math.min(130, Math.max(20, remain * 0.38));
        drawDirectionalShadow(ctx, 0, ry, width, foldH, 'down', 0.56 * peak);
        drawDirectionalShadow(ctx, 0, ry - foldH * 0.45, width, foldH * 0.45, 'up', 0.34 * peak);
        drawGlowBeam(ctx, 0, ry - 8, width, 16, false, '#FFFFFF', 0.65 * peak);
      } else {
        ctx.drawImage(prevCanvas, 0, 0, Math.max(0.5, remain), height, 0, 0, Math.max(0.5, remain), height);
        const foldW = Math.min(130, Math.max(20, remain * 0.38));
        drawDirectionalShadow(ctx, remain - foldW, 0, foldW, height, 'left', 0.56 * peak);
        drawDirectionalShadow(ctx, remain, 0, foldW * 0.45, height, 'right', 0.34 * peak);
        drawGlowBeam(ctx, remain - 8, 0, 16, height, true, '#FFFFFF', 0.65 * peak);
      }
      ctx.restore();
      break;
    }

    case 'waveWipe': {
      // Silky fluid wave curtain with luminous crest ribbon
      const amp = minDim * 0.068;
      const steps = 44;
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.025 * q, 0, 0, 0, 1);

      const buildWaveCurve = (shiftBack = 0) => {
        if (isHoriz) {
          const base = (width + amp * 2.8) * q - amp * 1.4 - shiftBack;
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const y = t * height;
            const wv = Math.sin(t * Math.PI * 3 + rp * 8.5) * amp;
            const x = dir === 'right' ? width - base - wv : base + wv;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
        } else {
          const base = (height + amp * 2.8) * q - amp * 1.4 - shiftBack;
          for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const x = t * width;
            const wv = Math.sin(t * Math.PI * 3 + rp * 8.5) * amp;
            const y = dir === 'up' ? height - base - wv : base + wv;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
        }
      };

      ctx.save();
      ctx.beginPath();
      if (isHoriz) {
        if (dir === 'right') {
          ctx.moveTo(width + 4, 0);
          buildWaveCurve(0);
          ctx.lineTo(width + 4, height);
        } else {
          ctx.moveTo(-4, 0);
          buildWaveCurve(0);
          ctx.lineTo(-4, height);
        }
      } else {
        if (dir === 'up') {
          ctx.moveTo(0, height + 4);
          buildWaveCurve(0);
          ctx.lineTo(width, height + 4);
        } else {
          ctx.moveTo(0, -4);
          buildWaveCurve(0);
          ctx.lineTo(width, -4);
        }
      }
      ctx.closePath();
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.035 - 0.035 * q, 0, 0, 0, 1);
      ctx.restore();

      strokeSpecularPath(ctx, () => buildWaveCurve(0), palette.accent, peak * 0.9, 1);
      ctx.save();
      ctx.strokeStyle = hexToRgba(coolAccent, peak * 0.38);
      ctx.lineWidth = 6;
      ctx.beginPath();
      buildWaveCurve(22);
      ctx.stroke();
      ctx.restore();
      break;
    }

    // ── VURGU & FLAŞ (ULTRA IMPACT) ───────────────────────────────────────
    case 'shutterFlash': {
      // Authentic 8-blade mechanical camera aperture shutter snapping shut with strobe pop
      const isSecond = rp >= 0.46;
      const close = isSecond
        ? easeOutExpo(1 - (rp - 0.46) / 0.54)
        : easeCineInOut(rp / 0.46);

      drawSafeCover(
        ctx,
        isSecond ? currCanvas : prevCanvas,
        width,
        height,
        isSecond ? 1.06 - 0.06 * ((rp - 0.46) / 0.54) : 1 + 0.03 * (rp / 0.46),
        0,
        0,
        0,
        1
      );

      if (close > 0.01) {
        const cx = width / 2;
        const cy = height / 2;
        const maxR = Math.hypot(width, height) * 0.62;
        const openR = Math.max(0, maxR * (1 - close));
        const blades = 8;
        ctx.save();
        ctx.fillStyle = '#080B10';
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        // Inner polygonal aperture hole cut-out (evenodd)
        const rot = close * 0.42;
        for (let i = 0; i < blades; i++) {
          const a = rot + (Math.PI * 2 * i) / blades;
          const vx = cx + openR * Math.cos(a);
          const vy = cy + openR * Math.sin(a);
          if (i === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill('evenodd');

        // Razor specular rim tracing aperture opening
        ctx.strokeStyle = hexToRgba(palette.accent, close * 0.68);
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let i = 0; i < blades; i++) {
          const a = rot + (Math.PI * 2 * i) / blades;
          const vx = cx + openR * Math.cos(a);
          const vy = cy + openR * Math.sin(a);
          if (i === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }

      const strobe = Math.max(0, 1 - Math.abs(rp - 0.46) * 10);
      if (strobe > 0.01) {
        ctx.fillStyle = hexToRgba('#FFFFFF', strobe * 0.92);
        ctx.fillRect(0, 0, width, height);
      }
      break;
    }

    case 'colorScanline': {
      // High-energy multi-spectrum RGB/theme laser scanline wipe
      const edge = (isHoriz ? width : height) * q;
      ctx.drawImage(prevCanvas, 0, 0);

      ctx.save();
      ctx.beginPath();
      if (dir === 'right') ctx.rect(width - edge, 0, edge, height);
      else if (dir === 'up') ctx.rect(0, height - edge, width, edge);
      else if (dir === 'down') ctx.rect(0, 0, width, edge);
      else ctx.rect(0, 0, edge, height);
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.03 - 0.03 * q, 0, 0, 0, 1);
      ctx.restore();

      if (peak > 0.02) {
        const layers = [
          { col: warmAccent, off: -22, thick: 12, alpha: 0.72 },
          { col: palette.accent, off: -8, thick: 18, alpha: 0.92 },
          { col: coolAccent, off: 8, thick: 12, alpha: 0.78 },
          { col: '#FFFFFF', off: 0, thick: 5, alpha: 0.98 },
        ];
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (const l of layers) {
          ctx.fillStyle = hexToRgba(l.col, l.alpha * peak);
          if (dir === 'right') ctx.fillRect(width - edge + l.off, 0, l.thick, height);
          else if (dir === 'up') ctx.fillRect(0, height - edge + l.off, width, l.thick);
          else if (dir === 'down') ctx.fillRect(0, edge + l.off - l.thick, width, l.thick);
          else ctx.fillRect(edge + l.off - l.thick, 0, l.thick, height);
        }
        ctx.restore();
      }
      break;
    }

    case 'neonSweep': {
      // Glowing dual-pass neon energy curtain with intense bloom halo & sparkle core
      const beam = minDim * 0.16;
      const edge = ((isHoriz ? width : height) + beam * 1.8) * q - beam * 0.9;
      ctx.drawImage(prevCanvas, 0, 0);

      ctx.save();
      ctx.beginPath();
      if (dir === 'right') ctx.rect(width - edge, 0, Math.max(0, edge + beam), height);
      else if (dir === 'up') ctx.rect(0, height - edge, width, Math.max(0, edge + beam));
      else if (dir === 'down') ctx.rect(0, 0, width, Math.max(0, edge));
      else ctx.rect(0, 0, Math.max(0, edge), height);
      ctx.clip();
      drawSafeCover(ctx, currCanvas, width, height, 1.04 - 0.04 * q, 0, 0, 0, 1);
      ctx.restore();

      if (peak > 0.02) {
        if (isHoriz) {
          const x = dir === 'right' ? width - edge : edge;
          drawGlowBeam(ctx, x - beam, 0, beam * 2, height, true, palette.accent, peak * 1.0);
          drawGlowBeam(ctx, x - beam * 0.25, 0, beam * 0.5, height, true, coolAccent, peak * 0.88);
          drawAnamorphicFlare(ctx, x, height / 2, width * 0.6, height, palette.accent, peak * 0.6);
        } else {
          const y = dir === 'up' ? height - edge : edge;
          drawGlowBeam(ctx, 0, y - beam, width, beam * 2, false, palette.accent, peak * 1.0);
          drawGlowBeam(ctx, 0, y - beam * 0.25, width, beam * 0.5, false, coolAccent, peak * 0.88);
          drawAnamorphicFlare(ctx, width / 2, y, width, height * 0.6, palette.accent, peak * 0.6);
        }
      }
      break;
    }

    default: {
      drawSafeCover(ctx, prevCanvas, width, height, 1 + 0.02 * tp, 0, 0, 0, 1 - tp);
      drawSafeCover(ctx, currCanvas, width, height, 1.02 - 0.02 * tp, 0, 0, 0, tp);
      break;
    }
  }

  ctx.restore();
}
