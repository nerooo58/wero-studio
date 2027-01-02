import { useEffect, useMemo, useRef } from 'react';
import type { PedroLiveStatus } from './geminiLive';

interface PedroCoreProps {
  status: PedroLiveStatus;
  sampleWaveform?: (out: Float32Array) => number;
  className?: string;
}

interface OrbitParticle {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  alpha: number;
  phase: number;
  band: 0 | 1;
}

type Rgb = [number, number, number];

// Cold bright blue palette (Listening / calm)
const BLUE_CORE: Rgb = [224, 242, 254]; // #E0F2FE
const BLUE_BRIGHT: Rgb = [56, 189, 248]; // #38BDF8
const BLUE_MID: Rgb = [14, 165, 233]; // #0EA5E9
const BLUE_DEEP: Rgb = [3, 105, 161]; // #0369A1

// Warm golden-amber palette (Speaking / energetic)
const AMBER_CORE: Rgb = [254, 243, 199]; // #FEF3C7
const AMBER_BRIGHT: Rgb = [251, 191, 36]; // #FBBF24
const AMBER_MID: Rgb = [245, 158, 11]; // #F59E0B
const AMBER_DEEP: Rgb = [180, 83, 9]; // #B45309

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
}

function rgba(c: Rgb, alpha: number): string {
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/**
 * Lightweight, 2 GB RAM-friendly ultra-animated Pedro Core with seamless
 * 450–600 ms eased transitions between cool cyan-blue (listening) and warm
 * golden-amber (speaking), dual orbital shimmer arcs, flowing particles,
 * 3D-projected counter-rotating gyro rings, breathing nucleus, and live waveform.
 */
export function PedroCore({ status, sampleWaveform, className = '' }: PedroCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusRef = useRef<PedroLiveStatus>(status);
  const sampleRef = useRef(sampleWaveform);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    sampleRef.current = sampleWaveform;
  }, [sampleWaveform]);

  const isSpeaking = status === 'speaking';
  const hudAccent = isSpeaking ? '#F59E0B' : '#38BDF8';
  const hudMajor = isSpeaking ? '#FEF3C7' : '#E0F2FE';

  // Static outer dial geometry precomputed once (zero per-frame SVG allocations)
  const hudTicks = useMemo(() => {
    const ticks: Array<{ x1: number; y1: number; x2: number; y2: number; major: boolean; alpha: number }> = [];
    const total = 96;
    for (let i = 0; i < total; i += 1) {
      const angle = (i / total) * Math.PI * 2 - Math.PI / 2;
      const major = i % 8 === 0;
      const mid = i % 4 === 0;
      const rInner = major ? 174 : mid ? 179 : 182;
      const rOuter = major ? 193 : mid ? 189 : 187;
      ticks.push({
        x1: 250 + Math.cos(angle) * rInner,
        y1: 250 + Math.sin(angle) * rInner,
        x2: 250 + Math.cos(angle) * rOuter,
        y2: 250 + Math.sin(angle) * rOuter,
        major,
        alpha: major ? 0.52 : mid ? 0.28 : 0.16,
      });
    }
    return ticks;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    // 36 lightweight orbital stream particles across 2 concentric bands
    const particles: OrbitParticle[] = Array.from({ length: 36 }, (_, i) => ({
      angle: (i / 36) * Math.PI * 2 + i * 0.29,
      radius: i % 2 === 0 ? 0.94 + ((i * 17) % 100) / 180 : 1.18 + ((i * 23) % 100) / 160,
      speed: (i % 2 === 0 ? 1 : -1) * (0.14 + (i % 5) * 0.045),
      size: 0.75 + (i % 3) * 0.55,
      alpha: 0.2 + (i % 4) * 0.12,
      phase: i * 0.97,
      band: (i % 2) as 0 | 1,
    }));

    const waveBuf = new Float32Array(96);
    const smoothWave = new Float32Array(96);

    // Continuous smooth transition state (0 = cool blue listening, 1 = warm amber speaking)
    let modeBlend = statusRef.current === 'speaking' ? 1 : 0;
    let smoothLevel = 0;
    let smoothSpeed = 1;
    let smoothBreath = 1;
    let ringPhase = 0;
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const targetW = Math.round(rect.width * dpr);
      const targetH = Math.round(rect.height * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);
    window.addEventListener('resize', resize);

    const drawRing3D = (
      cx: number,
      cy: number,
      radius: number,
      tiltX: number,
      tiltY: number,
      spin: number,
      thickness: number,
      metallicAlpha: number,
      highlightAngle: number,
      colCore: Rgb,
      colBright: Rgb,
      colMid: Rgb,
      colDeep: Rgb
    ) => {
      const segments = 84;
      const cosX = Math.cos(tiltX);
      const sinX = Math.sin(tiltX);
      const cosY = Math.cos(tiltY);
      const sinY = Math.sin(tiltY);

      ctx.save();
      ctx.beginPath();
      for (let i = 0; i <= segments; i += 1) {
        const theta = (i / segments) * Math.PI * 2 + spin;
        const x0 = Math.cos(theta) * radius;
        const y0 = Math.sin(theta) * radius;
        const y1 = y0 * cosX;
        const z1 = y0 * sinX;
        const x2 = x0 * cosY + z1 * sinY;
        const z2 = -x0 * sinY + z1 * cosY;

        const persp = 1 + z2 / (radius * 7.2);
        const px = cx + x2 * persp;
        const py = cy + y1 * persp;

        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }

      const grad = ctx.createLinearGradient(
        cx + Math.cos(highlightAngle) * radius,
        cy + Math.sin(highlightAngle) * radius,
        cx - Math.cos(highlightAngle) * radius,
        cy - Math.sin(highlightAngle) * radius
      );
      grad.addColorStop(0, rgba(colCore, Math.min(1, metallicAlpha * 1.15)));
      grad.addColorStop(0.28, rgba(colMid, metallicAlpha * 0.88));
      grad.addColorStop(0.55, rgba(colDeep, metallicAlpha * 0.52));
      grad.addColorStop(0.8, rgba(colBright, metallicAlpha * 0.92));
      grad.addColorStop(1, rgba(colCore, metallicAlpha));

      ctx.strokeStyle = grad;
      ctx.lineWidth = thickness;
      ctx.stroke();

      // Delicate outer specular highlight
      ctx.strokeStyle = rgba(colCore, metallicAlpha * 0.28);
      ctx.lineWidth = Math.max(0.75, thickness * 0.28);
      ctx.stroke();
      ctx.restore();
    };

    const drawFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      elapsed += dt;

      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) {
        rafId = requestAnimationFrame(drawFrame);
        return;
      }

      ctx.clearRect(0, 0, w, h);

      const cx = w * 0.5;
      const cy = h * 0.5;
      const coreScale = Math.min(w * 0.34, h * 0.44);
      const st = statusRef.current;

      // Smooth 450–600 ms eased color/energy blend (0 = blue listening, 1 = amber speaking)
      const targetBlend =
        st === 'speaking'
          ? 1
          : st === 'no_api_key' || st === 'error' || st === 'mic_permission_denied'
            ? 0.72
            : st === 'connecting' || st === 'reconnecting'
              ? 0.42
              : 0;
      const blendFactor = 1 - Math.exp(-dt * 5.8); // ~520ms smooth settle
      modeBlend += (targetBlend - modeBlend) * blendFactor;

      const colCore = lerpRgb(BLUE_CORE, AMBER_CORE, modeBlend);
      const colBright = lerpRgb(BLUE_BRIGHT, AMBER_BRIGHT, modeBlend);
      const colMid = lerpRgb(BLUE_MID, AMBER_MID, modeBlend);
      const colDeep = lerpRgb(BLUE_DEEP, AMBER_DEEP, modeBlend);

      // Sample real-time AnalyserNode waveform if active
      let rawLevel = 0;
      if (sampleRef.current && (st === 'listening' || st === 'speaking')) {
        rawLevel = sampleRef.current(waveBuf);
      } else {
        waveBuf.fill(0);
      }

      const targetBaseEnergy =
        st === 'speaking'
          ? 0.45
          : st === 'listening'
            ? 0.19
            : st === 'connecting' || st === 'reconnecting'
              ? 0.17
              : 0.07;

      const desiredLevel = Math.max(rawLevel, targetBaseEnergy);
      smoothLevel += (desiredLevel - smoothLevel) * (1 - Math.exp(-dt * 10));

      const targetSpeed =
        st === 'speaking'
          ? 1.85
          : st === 'listening'
            ? 1.1
            : st === 'connecting' || st === 'reconnecting'
              ? 1.55
              : 0.72;
      smoothSpeed += (targetSpeed - smoothSpeed) * (1 - Math.exp(-dt * 4.5));
      ringPhase += dt * smoothSpeed;

      const breathWave = Math.sin(elapsed * lerp(1.9, 3.6, modeBlend));
      const targetBreath = 1 + breathWave * lerp(0.032, 0.055, modeBlend) + smoothLevel * 0.19;
      smoothBreath += (targetBreath - smoothBreath) * (1 - Math.exp(-dt * 8));

      // 1. Deep cinematic atmospheric aura smoothly transitioning Blue ↔ Amber
      const auraR = coreScale * (1.92 + smoothLevel * 0.34);
      const aura = ctx.createRadialGradient(cx, cy, coreScale * 0.06, cx, cy, auraR);
      aura.addColorStop(0, rgba(colCore, 0.28 + smoothLevel * 0.22));
      aura.addColorStop(0.28, rgba(colBright, 0.2 + smoothLevel * 0.14));
      aura.addColorStop(0.58, rgba(colDeep, 0.07));
      aura.addColorStop(1, 'rgba(5, 5, 7, 0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, w, h);

      // 2. Flowing orbital particle stream (dual counter-rotating bands)
      for (const p of particles) {
        const ang = p.angle + elapsed * p.speed * (0.7 + smoothSpeed * 0.45);
        const wobble = Math.sin(elapsed * 1.4 + p.phase) * 0.045;
        const rad = coreScale * (p.radius + wobble + smoothLevel * (p.band === 0 ? 0.1 : 0.18));
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad * 0.9;
        const twinkle = 0.5 + 0.5 * Math.sin(elapsed * 2.4 + p.phase);
        const pCol = p.band === 0 ? colCore : colBright;
        ctx.fillStyle = rgba(pCol, p.alpha * twinkle * (0.68 + smoothLevel * 0.72));
        ctx.beginPath();
        ctx.arc(px, py, p.size * (0.9 + smoothLevel * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Outer precision bezel ring + dual orbital shimmer arcs
      ctx.save();
      ctx.translate(cx, cy);

      // Faint structural outer ring
      ctx.strokeStyle = rgba(colMid, 0.34);
      ctx.lineWidth = Math.max(1.15, coreScale * 0.015);
      ctx.beginPath();
      ctx.arc(0, 0, coreScale * 1.02, 0, Math.PI * 2);
      ctx.stroke();

      // Shimmer arc track 1 (clockwise)
      ctx.save();
      ctx.rotate(ringPhase * 0.22);
      ctx.strokeStyle = rgba(colBright, 0.72);
      ctx.lineWidth = Math.max(1.6, coreScale * 0.018);
      for (let i = 0; i < 2; i += 1) {
        const a0 = i * Math.PI + 0.18;
        ctx.beginPath();
        ctx.arc(0, 0, coreScale * 1.12, a0, a0 + 1.05);
        ctx.stroke();
      }
      // Subtle glow tip dots at the leading edge of each orbital shimmer
      ctx.fillStyle = rgba(colCore, 0.9);
      for (let i = 0; i < 2; i += 1) {
        const tipA = i * Math.PI + 1.23;
        ctx.beginPath();
        ctx.arc(
          Math.cos(tipA) * coreScale * 1.12,
          Math.sin(tipA) * coreScale * 1.12,
          Math.max(2.1, coreScale * 0.02),
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();

      // Shimmer arc track 2 (counter-clockwise inner halo)
      ctx.save();
      ctx.rotate(-ringPhase * 0.31);
      ctx.strokeStyle = rgba(colCore, 0.54);
      ctx.lineWidth = Math.max(1.3, coreScale * 0.016);
      for (let i = 0; i < 6; i += 1) {
        const a0 = i * (Math.PI / 3) + 0.16;
        ctx.beginPath();
        ctx.arc(0, 0, coreScale * 0.95, a0, a0 + 0.56);
        ctx.stroke();
      }
      ctx.restore();

      ctx.restore();

      // 4. Three counter-rotating 3D-projected gyroscopic orbital rings
      const rOuter = coreScale * 0.84 * (0.98 + smoothLevel * 0.04);
      const rMid = coreScale * 0.72 * (0.98 + smoothLevel * 0.05);
      const rInner = coreScale * 0.58 * (0.98 + smoothLevel * 0.06);
      const ringW = Math.max(2.5, coreScale * 0.042);

      drawRing3D(
        cx,
        cy,
        rOuter,
        0.9 + Math.sin(elapsed * 0.38) * 0.14,
        0.58 + ringPhase * 0.19,
        ringPhase * 0.28,
        ringW * 1.04,
        0.84,
        elapsed * 0.52,
        colCore,
        colBright,
        colMid,
        colDeep
      );
      drawRing3D(
        cx,
        cy,
        rMid,
        -0.86 + Math.cos(elapsed * 0.45) * 0.15,
        -0.5 - ringPhase * 0.23,
        -ringPhase * 0.38,
        ringW * 0.86,
        0.92,
        -elapsed * 0.68,
        colCore,
        colBright,
        colMid,
        colDeep
      );
      drawRing3D(
        cx,
        cy,
        rInner,
        0.4 + Math.sin(elapsed * 0.56) * 0.24,
        1.14 + ringPhase * 0.17,
        ringPhase * 0.46,
        ringW * 0.64,
        0.78,
        elapsed * 0.94,
        colCore,
        colBright,
        colMid,
        colDeep
      );

      // 5. Breathing luminous central nucleus smoothly shifting Blue ↔ Amber
      const nucR = coreScale * 0.43 * smoothBreath;
      const nucGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, nucR);
      nucGrad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
      nucGrad.addColorStop(0.24, rgba(colCore, 0.94));
      nucGrad.addColorStop(0.54, rgba(colMid, 0.56));
      nucGrad.addColorStop(0.84, rgba(colDeep, 0.15));
      nucGrad.addColorStop(1, 'rgba(5, 5, 7, 0)');
      ctx.fillStyle = nucGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, nucR, 0, Math.PI * 2);
      ctx.fill();

      // Inner delicate bright ring hugging the breathing nucleus
      ctx.strokeStyle = rgba(colCore, 0.48 + smoothLevel * 0.36);
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, coreScale * 0.32 * (0.98 + smoothLevel * 0.1 + breathWave * 0.02), 0, Math.PI * 2);
      ctx.stroke();

      // 6. Razor-sharp horizontal waveform slicing cleanly across the core
      const waveSpan = w * 0.94;
      const waveStartX = cx - waveSpan * 0.5;
      const maxAmp = coreScale * lerp(0.46, 0.62, modeBlend);

      const waveGrad = ctx.createLinearGradient(waveStartX, cy, waveStartX + waveSpan, cy);
      waveGrad.addColorStop(0, rgba(colMid, 0));
      waveGrad.addColorStop(0.14, rgba(colBright, 0.74));
      waveGrad.addColorStop(0.32, rgba(colCore, 0.95));
      waveGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
      waveGrad.addColorStop(0.68, rgba(colCore, 0.95));
      waveGrad.addColorStop(0.86, rgba(colBright, 0.74));
      waveGrad.addColorStop(1, rgba(colMid, 0));

      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(waveStartX, cy);
      ctx.lineTo(waveStartX + waveSpan, cy);
      ctx.stroke();

      const barCount = waveBuf.length;
      const barStep = waveSpan / (barCount - 1);

      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = Math.max(1.15, Math.min(1.85, w / 510));
      ctx.beginPath();

      const waveFreqA = lerp(34, 42, modeBlend);
      const waveSpeedA = lerp(4.6, 11.4, modeBlend);
      const waveSpeedB = lerp(6.6, 16.5, modeBlend);

      for (let i = 0; i < barCount; i += 1) {
        const u = i / (barCount - 1);
        const distFromCenter = Math.abs(u - 0.5) * 2;
        const edgeFade = Math.pow(Math.max(0, 1 - distFromCenter), 1.42);
        const flankBoost = Math.exp(-Math.pow((distFromCenter - 0.48) / 0.24, 2));
        const coreDip = 0.26 + 0.74 * Math.min(1, distFromCenter / 0.23);
        const env = edgeFade * (0.28 + flankBoost * 0.96) * coreDip;

        const synth =
          Math.sin(u * waveFreqA + elapsed * waveSpeedA) * 0.52 +
          Math.sin(u * 71 - elapsed * waveSpeedB) * 0.48;
        const sampleIdx = Math.min(barCount - 1, Math.round(distFromCenter * (barCount - 1)));
        const liveVal = Math.abs(waveBuf[sampleIdx]);
        const activeAmp =
          st === 'listening' || st === 'speaking'
            ? Math.max(liveVal * 1.48, smoothLevel * (0.52 + Math.abs(synth) * 0.58))
            : st === 'connecting' || st === 'reconnecting'
              ? 0.22 + Math.abs(synth) * 0.25
              : 0.06 + Math.abs(synth) * 0.09;

        const targetH = Math.max(0.9, activeAmp * env * maxAmp);
        smoothWave[i] += (targetH - smoothWave[i]) * (1 - Math.exp(-dt * 14));

        const x = waveStartX + i * barStep;
        const halfH = smoothWave[i];
        ctx.moveTo(x, cy - halfH);
        ctx.lineTo(x, cy + halfH);
      }
      ctx.stroke();

      // Secondary crisp harmonic contour
      ctx.strokeStyle = rgba(colCore, 0.58);
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      for (let i = 0; i < barCount; i += 1) {
        const x = waveStartX + i * barStep;
        const dir = i % 2 === 0 ? -1 : 1;
        const y = cy + dir * smoothWave[i] * 0.58;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      rafId = requestAnimationFrame(drawFrame);
    };

    rafId = requestAnimationFrame(drawFrame);

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, []);

  return (
    <div
      className={`relative w-full h-full flex items-center justify-center select-none pointer-events-none ${className}`}
      aria-hidden="true"
    >
      {/* Static outer precision HUD dial with gentle 520ms Blue ↔ Amber CSS tint transition */}
      <svg
        viewBox="0 0 500 500"
        className="absolute w-[min(92vw,74vh,640px)] h-[min(92vw,74vh,640px)] max-w-full max-h-full opacity-90"
        fill="none"
      >
        <defs>
          <radialGradient id="pedroHudGlow" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor={hudAccent}
              stopOpacity="0.14"
              style={{ transition: 'stop-color 520ms ease' }}
            />
            <stop
              offset="60%"
              stopColor={hudAccent}
              stopOpacity="0.04"
              style={{ transition: 'stop-color 520ms ease' }}
            />
            <stop offset="100%" stopColor="#050507" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="250" cy="250" r="240" fill="url(#pedroHudGlow)" />
        <circle
          cx="250"
          cy="250"
          r="226"
          stroke={hudAccent}
          strokeOpacity="0.13"
          strokeWidth="1"
          style={{ transition: 'stroke 520ms ease' }}
        />
        <circle
          cx="250"
          cy="250"
          r="204"
          stroke={hudAccent}
          strokeOpacity="0.18"
          strokeWidth="0.9"
          strokeDasharray="6 10"
          style={{ transition: 'stroke 520ms ease' }}
        />

        {/* Cardinal crosshair notches */}
        <line x1="250" y1="14" x2="250" y2="34" stroke={hudAccent} strokeOpacity="0.34" strokeWidth="1.2" style={{ transition: 'stroke 520ms ease' }} />
        <line x1="250" y1="466" x2="250" y2="486" stroke={hudAccent} strokeOpacity="0.34" strokeWidth="1.2" style={{ transition: 'stroke 520ms ease' }} />
        <line x1="14" y1="250" x2="34" y2="250" stroke={hudAccent} strokeOpacity="0.34" strokeWidth="1.2" style={{ transition: 'stroke 520ms ease' }} />
        <line x1="466" y1="250" x2="486" y2="250" stroke={hudAccent} strokeOpacity="0.34" strokeWidth="1.2" style={{ transition: 'stroke 520ms ease' }} />

        {/* Degree ticks */}
        {hudTicks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? hudMajor : hudAccent}
            strokeOpacity={t.alpha}
            strokeWidth={t.major ? 1.3 : 0.85}
            style={{ transition: 'stroke 520ms ease' }}
          />
        ))}

        {/* Outer compass node dots */}
        <circle cx="110" cy="110" r="3" stroke={hudAccent} strokeOpacity="0.32" strokeWidth="1" style={{ transition: 'stroke 520ms ease' }} />
        <circle cx="390" cy="110" r="3" stroke={hudAccent} strokeOpacity="0.32" strokeWidth="1" style={{ transition: 'stroke 520ms ease' }} />
        <circle cx="110" cy="390" r="3" stroke={hudAccent} strokeOpacity="0.32" strokeWidth="1" style={{ transition: 'stroke 520ms ease' }} />
        <circle cx="390" cy="390" r="3" stroke={hudAccent} strokeOpacity="0.32" strokeWidth="1" style={{ transition: 'stroke 520ms ease' }} />
      </svg>

      {/* Live Canvas: fluid Mavi ↔ Amber gyro core + particle stream + waveform */}
      <canvas
        ref={canvasRef}
        className="relative z-10 w-full h-full max-w-[1040px] max-h-[600px]"
      />
    </div>
  );
}
