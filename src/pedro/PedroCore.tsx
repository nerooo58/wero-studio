import { useEffect, useMemo, useRef } from 'react';
import type { PedroLiveStatus } from './geminiLive';

interface PedroCoreProps {
  status: PedroLiveStatus;
  sampleWaveform?: (out: Float32Array) => number;
  isProcessing?: boolean;
  className?: string;
}

interface DustParticle {
  baseAngle: number;
  baseDist: number;
  orbitSpeed: number;
  driftPhase: number;
  size: number;
  alpha: number;
}

type Rgb = [number, number, number];

// Deep Ice Blue palette (Idle / Listening)
const BLUE_CORE: Rgb = [224, 242, 254]; // #E0F2FE
const BLUE_CYAN: Rgb = [34, 211, 238]; // #22D3EE
const BLUE_ICE: Rgb = [14, 165, 233]; // #0EA5E9
const BLUE_DEEP: Rgb = [7, 89, 133]; // #075985

// Warm Golden-Amber palette (Pedro Speaking)
const AMBER_CORE: Rgb = [254, 243, 199]; // #FEF3C7
const AMBER_LIGHT: Rgb = [253, 230, 138]; // #FDE68A
const AMBER_MAIN: Rgb = [245, 158, 11]; // #F59E0B
const AMBER_DEEP: Rgb = [146, 64, 14]; // #92400E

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
 * Traces a smooth, subtly breathing organic closed contour using radial harmonics.
 * Keeps the sphere cohesive (VisionOS / Apple Intelligence glass orb aesthetic).
 */
function traceOrganicSpherePath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  time: number,
  rippleAmp: number
): void {
  const steps = 72;
  for (let i = 0; i <= steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    const harmonic =
      Math.sin(theta * 3 + time * 1.35) * 0.012 +
      Math.cos(theta * 5 - time * 1.85) * 0.008 +
      Math.sin(theta * 2 - time * 0.9) * 0.01;
    const audioWave =
      rippleAmp *
      (Math.sin(theta * 4 + time * 5.4) * 0.024 + Math.cos(theta * 6 - time * 4.2) * 0.014);
    const r = radius * (1 + harmonic + audioWave);
    const px = cx + Math.cos(theta) * r;
    const py = cy + Math.sin(theta) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

/**
 * Fluid Plasma Core — Lightweight Canvas 2D + crisp symmetric SVG HUD dial.
 * Zero tilted orbital ellipses; features nested organic plasma gradients,
 * VisionOS glass specular highlight, microscopic ambient dust, single comet arc
 * when thinking/processing, and smooth Ice Blue ↔ Golden Amber voice reactivity.
 */
export function PedroCore({
  status,
  sampleWaveform,
  isProcessing = false,
  className = '',
}: PedroCoreProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const statusRef = useRef<PedroLiveStatus>(status);
  const sampleRef = useRef(sampleWaveform);
  const processingRef = useRef(isProcessing);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);

  useEffect(() => {
    sampleRef.current = sampleWaveform;
  }, [sampleWaveform]);

  useEffect(() => {
    processingRef.current = isProcessing;
  }, [isProcessing]);

  const isSpeaking = status === 'speaking';
  const hudAccent = isSpeaking ? '#F59E0B' : '#0EA5E9';
  const hudHighlight = isSpeaking ? '#FDE68A' : '#22D3EE';

  // Symmetric, minimalist outer radial HUD ticks (computed once)
  const hudTicks = useMemo(() => {
    const ticks: Array<{
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      major: boolean;
      alpha: number;
    }> = [];
    const total = 72;
    for (let i = 0; i < total; i += 1) {
      const angle = (i / total) * Math.PI * 2 - Math.PI / 2;
      const major = i % 6 === 0;
      const rInner = major ? 186 : 191;
      const rOuter = major ? 198 : 195;
      ticks.push({
        x1: 250 + Math.cos(angle) * rInner,
        y1: 250 + Math.sin(angle) * rInner,
        x2: 250 + Math.cos(angle) * rOuter,
        y2: 250 + Math.sin(angle) * rOuter,
        major,
        alpha: major ? 0.36 : 0.14,
      });
    }
    return ticks;
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    // 26 microscopic ambient light dust particles floating inside the sphere
    const dust: DustParticle[] = Array.from({ length: 26 }, (_, i) => ({
      baseAngle: (i / 26) * Math.PI * 2 + i * 0.43,
      baseDist: 0.14 + ((i * 37) % 72) / 100,
      orbitSpeed: (i % 2 === 0 ? 1 : -1) * (0.12 + (i % 5) * 0.045),
      driftPhase: i * 1.13,
      size: 0.65 + (i % 3) * 0.38,
      alpha: 0.18 + (i % 4) * 0.08,
    }));

    const waveBuf = new Float32Array(84);
    const smoothWave = new Float32Array(84);

    let modeBlend = statusRef.current === 'speaking' ? 1 : 0;
    let processBlend =
      processingRef.current ||
      statusRef.current === 'connecting' ||
      statusRef.current === 'reconnecting'
        ? 1
        : 0;
    let smoothLevel = 0;
    let smoothMicPulse = 0;
    let smoothBreath = 1;
    let cometAngle = -Math.PI / 2;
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
      const unitScale = Math.min(w * 0.34, h * 0.44);
      const st = statusRef.current;

      // Smooth 500ms transition between Ice Blue (0) and Golden-Amber (1)
      const targetBlend =
        st === 'speaking'
          ? 1
          : st === 'no_api_key' || st === 'error' || st === 'mic_permission_denied'
            ? 0.72
            : 0;
      modeBlend += (targetBlend - modeBlend) * (1 - Math.exp(-dt * 5.6));

      const isBusy =
        processingRef.current || st === 'connecting' || st === 'reconnecting';
      processBlend += ((isBusy ? 1 : 0) - processBlend) * (1 - Math.exp(-dt * 6.0));

      const colCore = lerpRgb(BLUE_CORE, AMBER_CORE, modeBlend);
      const colBright = lerpRgb(BLUE_CYAN, AMBER_LIGHT, modeBlend);
      const colMid = lerpRgb(BLUE_ICE, AMBER_MAIN, modeBlend);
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
          ? 0.34
          : st === 'listening'
            ? 0.12
            : isBusy
              ? 0.16
              : 0.05;

      const desiredLevel = Math.max(rawLevel, targetBaseEnergy);
      smoothLevel += (desiredLevel - smoothLevel) * (1 - Math.exp(-dt * 11));

      // Dedicated user microphone pulse (expands interior + gentle ripple while listening)
      const micEnergy = st === 'listening' ? Math.max(0, rawLevel - 0.03) : 0;
      smoothMicPulse += (micEnergy - smoothMicPulse) * (1 - Math.exp(-dt * 13));

      // Calm organic breathing wave
      const breathWave = Math.sin(elapsed * lerp(1.55, 2.8, modeBlend));
      const targetBreath =
        1 +
        breathWave * lerp(0.022, 0.034, modeBlend) +
        smoothMicPulse * 0.13 +
        (st === 'speaking' ? smoothLevel * 0.09 : 0);
      smoothBreath += (targetBreath - smoothBreath) * (1 - Math.exp(-dt * 8.5));

      const orbRadius = unitScale * 0.56 * smoothBreath;
      const flowTime = elapsed * lerp(0.85, 1.35, modeBlend);

      // 1. Soft atmospheric depth halo behind the glass orb
      const haloR = orbRadius * (1.85 + smoothLevel * 0.25);
      const haloGrad = ctx.createRadialGradient(cx, cy, orbRadius * 0.2, cx, cy, haloR);
      haloGrad.addColorStop(0, rgba(colMid, 0.2 + smoothLevel * 0.14));
      haloGrad.addColorStop(0.45, rgba(colDeep, 0.08 + smoothLevel * 0.06));
      haloGrad.addColorStop(1, 'rgba(5, 5, 7, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
      ctx.fill();

      // 2. Subtle outer HUD resonance circle (responds crisply when Pedro speaks)
      if (modeBlend > 0.02 || smoothMicPulse > 0.04) {
        const hudPulseR =
          unitScale * (0.98 + smoothLevel * 0.045 * modeBlend + smoothMicPulse * 0.03);
        ctx.save();
        ctx.strokeStyle = rgba(
          colBright,
          0.12 + modeBlend * 0.18 + smoothLevel * 0.16 * modeBlend
        );
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.arc(cx, cy, hudPulseR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 3. Fluid Organic Orb (Clipped interior with nested plasma gradients & ambient dust)
      ctx.save();
      ctx.beginPath();
      traceOrganicSpherePath(
        ctx,
        cx,
        cy,
        orbRadius,
        flowTime,
        smoothMicPulse * 1.15 + smoothLevel * 0.35
      );
      ctx.clip();

      // Layer A: Deep translucent glass base fill
      const baseSphereGrad = ctx.createRadialGradient(
        cx - orbRadius * 0.2,
        cy - orbRadius * 0.22,
        orbRadius * 0.06,
        cx,
        cy,
        orbRadius * 1.08
      );
      baseSphereGrad.addColorStop(0, rgba(colBright, 0.32 + smoothLevel * 0.12));
      baseSphereGrad.addColorStop(0.46, rgba(colMid, 0.38 + smoothLevel * 0.1));
      baseSphereGrad.addColorStop(0.84, rgba(colDeep, 0.62));
      baseSphereGrad.addColorStop(1, 'rgba(6, 10, 18, 0.92)');
      ctx.fillStyle = baseSphereGrad;
      ctx.fillRect(cx - orbRadius * 1.2, cy - orbRadius * 1.2, orbRadius * 2.4, orbRadius * 2.4);

      // Layer B: 3 Fluid organic plasma lobes drifting smoothly inside (screen blend)
      ctx.save();
      ctx.globalCompositeOperation = 'screen';

      const lobe1X = cx + Math.cos(flowTime * 0.92) * orbRadius * 0.26;
      const lobe1Y = cy + Math.sin(flowTime * 1.18) * orbRadius * 0.22;
      const lobe1R = orbRadius * (0.78 + smoothMicPulse * 0.22 + smoothLevel * 0.1);
      const lobe1 = ctx.createRadialGradient(lobe1X, lobe1Y, 0, lobe1X, lobe1Y, lobe1R);
      lobe1.addColorStop(0, rgba(colBright, 0.56 + smoothLevel * 0.18));
      lobe1.addColorStop(0.5, rgba(colMid, 0.24));
      lobe1.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = lobe1;
      ctx.fillRect(cx - orbRadius * 1.2, cy - orbRadius * 1.2, orbRadius * 2.4, orbRadius * 2.4);

      const lobe2X = cx + Math.cos(-flowTime * 0.78 + 2.1) * orbRadius * 0.28;
      const lobe2Y = cy + Math.sin(flowTime * 0.95 + 1.1) * orbRadius * 0.26;
      const lobe2R = orbRadius * (0.72 + smoothLevel * 0.14);
      const lobe2 = ctx.createRadialGradient(lobe2X, lobe2Y, 0, lobe2X, lobe2Y, lobe2R);
      lobe2.addColorStop(0, rgba(colCore, 0.44 + smoothMicPulse * 0.24));
      lobe2.addColorStop(0.52, rgba(colBright, 0.18));
      lobe2.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = lobe2;
      ctx.fillRect(cx - orbRadius * 1.2, cy - orbRadius * 1.2, orbRadius * 2.4, orbRadius * 2.4);

      // Layer C: Central luminous fluid heart reacting to audio amplitude
      const heartR = orbRadius * (0.48 + smoothMicPulse * 0.26 + smoothLevel * 0.18);
      const heartGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, heartR);
      heartGrad.addColorStop(0, rgba(colCore, 0.68 + smoothLevel * 0.24));
      heartGrad.addColorStop(0.45, rgba(colBright, 0.34));
      heartGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = heartGrad;
      ctx.fillRect(cx - orbRadius * 1.2, cy - orbRadius * 1.2, orbRadius * 2.4, orbRadius * 2.4);

      // Layer D: Microscopic ambient light dust inside the orb
      for (const p of dust) {
        const ang = p.baseAngle + elapsed * p.orbitSpeed;
        const radialDrift =
          p.baseDist + Math.sin(elapsed * 1.1 + p.driftPhase) * 0.08 + smoothMicPulse * 0.08;
        const r = Math.min(0.92, radialDrift) * orbRadius;
        const px = cx + Math.cos(ang) * r;
        const py = cy + Math.sin(ang) * r;
        const twinkle = 0.45 + 0.55 * Math.sin(elapsed * 2.1 + p.driftPhase);
        ctx.fillStyle = rgba(colCore, p.alpha * twinkle * (0.7 + smoothLevel * 0.8));
        ctx.beginPath();
        ctx.arc(px, py, p.size * (0.9 + smoothLevel * 0.25), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Layer E: Subtle top-left VisionOS glass specular highlight + soft lower rim bounce
      ctx.save();
      ctx.translate(cx - orbRadius * 0.28, cy - orbRadius * 0.34);
      ctx.rotate(-0.55);
      const specGrad = ctx.createRadialGradient(0, 0, 0, 0, 0, orbRadius * 0.54);
      specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
      specGrad.addColorStop(0.55, 'rgba(255, 255, 255, 0.06)');
      specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.scale(1.35, 0.58);
      ctx.fillStyle = specGrad;
      ctx.beginPath();
      ctx.arc(0, 0, orbRadius * 0.54, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Delicate bottom-right internal caustic reflection
      const bounceGrad = ctx.createRadialGradient(
        cx + orbRadius * 0.34,
        cy + orbRadius * 0.38,
        0,
        cx + orbRadius * 0.34,
        cy + orbRadius * 0.38,
        orbRadius * 0.56
      );
      bounceGrad.addColorStop(0, rgba(colCore, 0.2));
      bounceGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = bounceGrad;
      ctx.beginPath();
      ctx.arc(cx + orbRadius * 0.34, cy + orbRadius * 0.38, orbRadius * 0.56, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore(); // End orb clip

      // 4. Ultra-clean glass rim outline around the organic contour
      ctx.save();
      ctx.beginPath();
      traceOrganicSpherePath(
        ctx,
        cx,
        cy,
        orbRadius,
        flowTime,
        smoothMicPulse * 1.15 + smoothLevel * 0.35
      );
      const rimGrad = ctx.createLinearGradient(
        cx - orbRadius,
        cy - orbRadius,
        cx + orbRadius,
        cy + orbRadius
      );
      rimGrad.addColorStop(0, 'rgba(255, 255, 255, 0.42)');
      rimGrad.addColorStop(0.45, rgba(colBright, 0.36 + smoothLevel * 0.22));
      rimGrad.addColorStop(1, rgba(colCore, 0.28));
      ctx.strokeStyle = rimGrad;
      ctx.lineWidth = 1.05;
      ctx.stroke();
      ctx.restore();

      // 5. Thinking / Processing state: Single ultra-thin, graceful comet arc along the orb edge
      if (processBlend > 0.02) {
        cometAngle += dt * 2.55;
        const arcR = orbRadius + Math.max(4, unitScale * 0.032);
        const arcLen = Math.PI * 0.58;
        const tailAngle = cometAngle - arcLen;

        ctx.save();
        const cometGrad = ctx.createLinearGradient(
          cx + Math.cos(tailAngle) * arcR,
          cy + Math.sin(tailAngle) * arcR,
          cx + Math.cos(cometAngle) * arcR,
          cy + Math.sin(cometAngle) * arcR
        );
        cometGrad.addColorStop(0, rgba(colBright, 0));
        cometGrad.addColorStop(0.55, rgba(colBright, 0.48 * processBlend));
        cometGrad.addColorStop(1, rgba(colCore, 0.95 * processBlend));

        ctx.strokeStyle = cometGrad;
        ctx.lineCap = 'round';
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.arc(cx, cy, arcR, tailAngle, cometAngle);
        ctx.stroke();

        // Pinpoint luminous head
        const tipX = cx + Math.cos(cometAngle) * arcR;
        const tipY = cy + Math.sin(cometAngle) * arcR;
        ctx.fillStyle = rgba(colCore, 0.95 * processBlend);
        ctx.beginPath();
        ctx.arc(tipX, tipY, 2.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 6. Crisp, symmetric, refined horizontal waveform across the center
      const waveSpan = Math.min(w * 0.88, unitScale * 2.65);
      const waveStartX = cx - waveSpan * 0.5;
      const maxAmp = unitScale * lerp(0.28, 0.44, modeBlend);

      const waveGrad = ctx.createLinearGradient(waveStartX, cy, waveStartX + waveSpan, cy);
      waveGrad.addColorStop(0, rgba(colMid, 0));
      waveGrad.addColorStop(0.16, rgba(colBright, 0.58));
      waveGrad.addColorStop(0.36, rgba(colCore, 0.88));
      waveGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.95)');
      waveGrad.addColorStop(0.64, rgba(colCore, 0.88));
      waveGrad.addColorStop(0.84, rgba(colBright, 0.58));
      waveGrad.addColorStop(1, rgba(colMid, 0));

      // Ultra-thin horizon hairline
      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(waveStartX, cy);
      ctx.lineTo(waveStartX + waveSpan, cy);
      ctx.stroke();

      const barCount = waveBuf.length;
      const barStep = waveSpan / (barCount - 1);
      const waveFreqA = lerp(26, 36, modeBlend);
      const waveSpeedA = lerp(3.6, 10.2, modeBlend);
      const waveSpeedB = lerp(5.4, 14.5, modeBlend);

      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = 1.15;
      ctx.beginPath();

      for (let i = 0; i < barCount; i += 1) {
        const u = i / (barCount - 1);
        const distFromCenter = Math.abs(u - 0.5) * 2;
        const edgeFade = Math.pow(Math.max(0, 1 - distFromCenter), 1.65);
        const centerBell = 0.4 + 0.6 * Math.exp(-Math.pow(distFromCenter / 0.55, 2));
        const env = edgeFade * centerBell;

        const synth =
          Math.sin(u * waveFreqA + elapsed * waveSpeedA) * 0.52 +
          Math.sin(u * 59 - elapsed * waveSpeedB) * 0.48;
        const sampleIdx = Math.min(barCount - 1, Math.round(distFromCenter * (barCount - 1)));
        const liveVal = Math.abs(waveBuf[sampleIdx]);

        const activeAmp =
          st === 'speaking'
            ? Math.max(liveVal * 1.42, smoothLevel * (0.45 + Math.abs(synth) * 0.62))
            : st === 'listening'
              ? Math.max(liveVal * 1.35, 0.05 + smoothMicPulse * (0.55 + Math.abs(synth) * 0.45))
              : isBusy
                ? 0.1 + Math.abs(synth) * 0.14
                : 0.025 + Math.abs(synth) * 0.03;

        const targetH = Math.max(0.6, activeAmp * env * maxAmp);
        smoothWave[i] += (targetH - smoothWave[i]) * (1 - Math.exp(-dt * 16));

        const x = waveStartX + i * barStep;
        const halfH = smoothWave[i];
        ctx.moveTo(x, cy - halfH);
        ctx.lineTo(x, cy + halfH);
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
      {/* Minimalist, symmetric outer radial HUD dial with smooth Ice Blue ↔ Amber transition */}
      <svg
        viewBox="0 0 500 500"
        className="absolute w-[min(90vw,72vh,600px)] h-[min(90vw,72vh,600px)] max-w-full max-h-full opacity-90"
        fill="none"
      >
        <defs>
          <radialGradient id="pedroHudGlow" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor={hudAccent}
              stopOpacity="0.1"
              style={{ transition: 'stop-color 520ms ease' }}
            />
            <stop
              offset="62%"
              stopColor={hudAccent}
              stopOpacity="0.025"
              style={{ transition: 'stop-color 520ms ease' }}
            />
            <stop offset="100%" stopColor="#050507" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="250" cy="250" r="236" fill="url(#pedroHudGlow)" />

        {/* Outer ultra-thin precision bezel circles */}
        <circle
          cx="250"
          cy="250"
          r="220"
          stroke={hudAccent}
          strokeOpacity="0.11"
          strokeWidth="0.75"
          style={{ transition: 'stroke 520ms ease' }}
        />
        <circle
          cx="250"
          cy="250"
          r="204"
          stroke={hudAccent}
          strokeOpacity="0.15"
          strokeWidth="0.65"
          strokeDasharray="3 9"
          style={{ transition: 'stroke 520ms ease' }}
        />

        {/* Delicate cardinal hairlines */}
        <line
          x1="250"
          y1="20"
          x2="250"
          y2="34"
          stroke={hudHighlight}
          strokeOpacity="0.28"
          strokeWidth="0.9"
          style={{ transition: 'stroke 520ms ease' }}
        />
        <line
          x1="250"
          y1="466"
          x2="250"
          y2="480"
          stroke={hudHighlight}
          strokeOpacity="0.28"
          strokeWidth="0.9"
          style={{ transition: 'stroke 520ms ease' }}
        />
        <line
          x1="20"
          y1="250"
          x2="34"
          y2="250"
          stroke={hudHighlight}
          strokeOpacity="0.28"
          strokeWidth="0.9"
          style={{ transition: 'stroke 520ms ease' }}
        />
        <line
          x1="466"
          y1="250"
          x2="480"
          y2="250"
          stroke={hudHighlight}
          strokeOpacity="0.28"
          strokeWidth="0.9"
          style={{ transition: 'stroke 520ms ease' }}
        />

        {/* Symmetric degree ticks */}
        {hudTicks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? hudHighlight : hudAccent}
            strokeOpacity={t.alpha}
            strokeWidth={t.major ? 0.95 : 0.65}
            style={{ transition: 'stroke 520ms ease' }}
          />
        ))}
      </svg>

      {/* Live Canvas: Fluid Plasma Core + glass specular + ambient dust + crisp waveform */}
      <canvas
        ref={canvasRef}
        className="relative z-10 w-full h-full max-w-[980px] max-h-[580px]"
      />
    </div>
  );
}
