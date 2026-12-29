export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
}

export function clamp(value: number, min = 0, max = 1): number {
  const safe = Number.isFinite(value) ? value : min;
  return Math.min(max, Math.max(min, safe));
}

export function lerp(start: number, end: number, t: number): number {
  return start + (end - start) * t;
}

export function progress(time: number, start: number, duration: number): number {
  if (duration <= 0) return time >= start ? 1 : 0;
  return clamp01((time - start) / duration);
}

export function easeInCubic(t: number): number {
  const x = clamp01(t);
  return x * x * x;
}

export function easeInQuart(t: number): number {
  const x = clamp01(t);
  return x * x * x * x;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutQuart(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 4);
}

export function easeOutQuint(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 5);
}

export function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x === 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeInOutQuart(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 8 * Math.pow(x, 4) : 1 - Math.pow(-2 * x + 2, 4) / 2;
}

export function easeInOutQuint(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 16 * Math.pow(x, 5) : 1 - Math.pow(-2 * x + 2, 5) / 2;
}

export function easeOutBack(t: number, overshoot = 1.70158): number {
  const x = clamp01(t);
  const c1 = overshoot;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export function easeOutBackSoft(t: number, overshoot = 1.25): number {
  return easeOutBack(t, overshoot);
}

/** Deterministic sub-stage progress for normalized [0..1] scene timelines. */
export function stageProgress(p: number, start: number, span: number): number {
  return clamp((p - start) / Math.max(0.001, span), 0, 1);
}

/** Scales entrance stagger delays smoothly relative to scene duration in seconds. */
export function stageTimeProgress(
  localTime: number,
  duration: number,
  startSec: number,
  spanSec: number
): number {
  const scale = Math.min(1, Math.max(0.45, duration / 3.4));
  return progress(localTime, startSec * scale, Math.max(0.16, spanSec * scale));
}

/** Canonical power curve in [0..1] for symmetric optical fades, zooms, and glows. */
export function easePower(t: number, power = 2): number {
  const x = clamp01(t);
  return power <= 0 ? (x > 0 ? 1 : 0) : Math.pow(x, power);
}

/** Canonical power decay curve (1 - t)^power in [0..1]. */
export function easeDecayPower(t: number, power = 2): number {
  const x = clamp01(t);
  return Math.pow(1 - x, Math.max(0.01, power));
}

/** Canonical bell pulse curve sin(t * PI)^power peaking cleanly at midpoint t = 0.5. */
export function easePulse(t: number, power = 1): number {
  const s = Math.sin(clamp01(t) * Math.PI);
  return power === 1 ? s : Math.pow(s, power);
}

export function easeOutElastic(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
}

export function springDamped(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  return 1 - Math.exp(-6.5 * x) * Math.cos(10.5 * x);
}

export function easeOutElasticSoft(t: number): number {
  return springDamped(t);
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

/** Canonical cinema curve: silky anticipation, crisp mid-sweep, long plush settle. */
export function easeCineInOut(t: number): number {
  const x = clamp01(t);
  return x < 0.5
    ? 0.5 * Math.pow(2 * x, 3.6)
    : 1 - 0.5 * Math.pow(2 * (1 - x), 4.2);
}

/** Canonical high-energy snap curve shared by dynamic transitions and punch entrances. */
export function easeWhipSnap(t: number): number {
  const x = clamp01(t);
  if (x === 0 || x === 1) return x;
  return x < 0.5
    ? Math.pow(2, 16 * x - 8) / 2
    : (2 - Math.pow(2, -16 * x + 8)) / 2;
}

export const MOTION_CURVES = {
  smooth: springDamped,
  cinematic: easeCineInOut,
  sharp: easeOutExpo,
  whip: easeWhipSnap,
  bouncy: bounceOut,
  elastic: easeOutElastic,
  settle: easeOutCubic,
  back: easeOutBack,
  softBack: easeOutBackSoft,
} as const;

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalSec = Math.floor(safe);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTurkishNumber(value: number, decimals = 0): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString('tr-TR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAspectRatio(width?: number, height?: number): string {
  if (!width || !height || width <= 0 || height <= 0) return '';
  const ratio = width / height;
  if (Math.abs(ratio - 16 / 9) < 0.06) return '16:9';
  if (Math.abs(ratio - 9 / 16) < 0.06) return '9:16';
  if (Math.abs(ratio - 1) < 0.05) return '1:1';
  if (Math.abs(ratio - 4 / 3) < 0.06) return '4:3';
  if (Math.abs(ratio - 3 / 4) < 0.06) return '3:4';
  if (Math.abs(ratio - 4 / 5) < 0.05) return '4:5';
  if (Math.abs(ratio - 21 / 9) < 0.1) return '21:9';
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const w = Math.round(width);
  const h = Math.round(height);
  const d = gcd(w, h) || 1;
  const rw = Math.round(w / d);
  const rh = Math.round(h / d);
  if (rw <= 32 && rh <= 32) return `${rw}:${rh}`;
  return `${ratio.toFixed(2)}:1`;
}

