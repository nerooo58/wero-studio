import { useEffect, useMemo, useRef } from 'react';
import type { PedroLiveStatus } from './geminiLive';

interface PedroCoreProps {
  status: PedroLiveStatus;
  sampleWaveform?: (out: Float32Array) => number;
  className?: string;
}

interface DustParticle {
  angle: number;
  radius: number;
  speed: number;
  size: number;
  alpha: number;
  phase: number;
}

/**
 * Lightweight, 2 GB RAM-friendly animated golden-amber orbital core with
 * static SVG HUD ticks + single crisp Canvas layer for 3 rotating gyro rings,
 * luminous nucleus, subtle dust specks, and real-time center audio waveform.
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

  // Precompute faint static HUD tick geometry once (zero per-frame SVG allocations)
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

    const particles: DustParticle[] = Array.from({ length: 28 }, (_, i) => ({
      angle: (i / 28) * Math.PI * 2 + (i * 0.37),
      radius: 0.25 + ((i * 19) % 100) / 145,
      speed: (i % 2 === 0 ? 1 : -1) * (0.04 + (i % 5) * 0.015),
      size: 0.8 + (i % 3) * 0.55,
      alpha: 0.18 + (i % 4) * 0.11,
      phase: i * 1.13,
    }));

    const waveBuf = new Float32Array(96);
    const smoothWave = new Float32Array(96);
    let smoothLevel = 0;
    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      // Clamp DPR at 2 to protect 2 GB RAM devices while staying razor sharp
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
      highlightAngle: number
    ) => {
      const segments = 88;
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
        const z0 = 0;

        // Rotate around X
        const y1 = y0 * cosX - z0 * sinX;
        const z1 = y0 * sinX + z0 * cosX;

        // Rotate around Y
        const x2 = x0 * cosY + z1 * sinY;
        const z2 = -x0 * sinY + z1 * cosY;

        const persp = 1 + z2 / (radius * 7.5);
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
      grad.addColorStop(0, `rgba(254, 243, 199, ${Math.min(1, metallicAlpha * 1.15)})`);
      grad.addColorStop(0.28, `rgba(245, 158, 11, ${metallicAlpha * 0.85})`);
      grad.addColorStop(0.55, `rgba(120, 82, 32, ${metallicAlpha * 0.55})`);
      grad.addColorStop(0.8, `rgba(251, 191, 36, ${metallicAlpha * 0.9})`);
      grad.addColorStop(1, `rgba(254, 243, 199, ${metallicAlpha})`);

      ctx.strokeStyle = grad;
      ctx.lineWidth = thickness;
      ctx.stroke();

      // Thin outer specular edge
      ctx.strokeStyle = `rgba(254, 243, 199, ${metallicAlpha * 0.25})`;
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

      // Sample real-time AnalyserNode waveform if active
      let rawLevel = 0;
      if (sampleRef.current && (st === 'listening' || st === 'speaking')) {
        rawLevel = sampleRef.current(waveBuf);
      } else {
        waveBuf.fill(0);
      }

      const targetBaseEnergy =
        st === 'speaking'
          ? 0.42
          : st === 'listening'
            ? 0.16
            : st === 'connecting' || st === 'reconnecting'
              ? 0.14
              : 0.05;

      const desiredLevel = Math.max(rawLevel, targetBaseEnergy);
      smoothLevel += (desiredLevel - smoothLevel) * Math.min(1, dt * 11);

      const speedMult =
        st === 'speaking'
          ? 1.75
          : st === 'listening'
            ? 1.15
            : st === 'connecting' || st === 'reconnecting'
              ? 1.45
              : 0.65;

      // 1. Subtle deep warm radial aura behind core
      const auraR = coreScale * (1.85 + smoothLevel * 0.32);
      const aura = ctx.createRadialGradient(cx, cy, coreScale * 0.08, cx, cy, auraR);
      if (st === 'no_api_key' || st === 'error') {
        aura.addColorStop(0, 'rgba(245, 158, 11, 0.28)');
        aura.addColorStop(0.35, 'rgba(180, 83, 9, 0.10)');
        aura.addColorStop(1, 'rgba(5, 5, 7, 0)');
      } else {
        aura.addColorStop(0, `rgba(254, 243, 199, ${0.26 + smoothLevel * 0.2})`);
        aura.addColorStop(0.28, `rgba(245, 158, 11, ${0.18 + smoothLevel * 0.14})`);
        aura.addColorStop(0.6, 'rgba(146, 64, 14, 0.05)');
        aura.addColorStop(1, 'rgba(5, 5, 7, 0)');
      }
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, w, h);

      // 2. Ambient slow golden dust specks
      for (const p of particles) {
        const ang = p.angle + elapsed * p.speed;
        const rad = coreScale * (0.95 + p.radius * 0.9);
        const px = cx + Math.cos(ang) * rad;
        const py = cy + Math.sin(ang) * rad * 0.92;
        const twinkle = 0.55 + 0.45 * Math.sin(elapsed * 2.1 + p.phase);
        ctx.fillStyle = `rgba(252, 211, 77, ${p.alpha * twinkle * (0.65 + smoothLevel * 0.6)})`;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }

      // 3. Outer thin precision bezel ring + segmented arcs
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(-elapsed * 0.09 * speedMult);
      ctx.strokeStyle = 'rgba(217, 158, 56, 0.34)';
      ctx.lineWidth = Math.max(1.2, coreScale * 0.016);
      ctx.beginPath();
      ctx.arc(0, 0, coreScale * 1.02, 0, Math.PI * 2);
      ctx.stroke();

      // Segmented inner metallic ticks
      ctx.strokeStyle = 'rgba(254, 243, 199, 0.42)';
      ctx.lineWidth = Math.max(1.5, coreScale * 0.022);
      for (let i = 0; i < 6; i += 1) {
        const a0 = i * (Math.PI / 3) + 0.14;
        const a1 = a0 + 0.62;
        ctx.beginPath();
        ctx.arc(0, 0, coreScale * 0.95, a0, a1);
        ctx.stroke();
      }

      // Bright outer amber arc segments
      ctx.rotate(elapsed * 0.24 * speedMult);
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
      ctx.lineWidth = Math.max(1.4, coreScale * 0.014);
      for (let i = 0; i < 4; i += 1) {
        const a0 = i * (Math.PI / 2) + 0.25;
        ctx.beginPath();
        ctx.arc(0, 0, coreScale * 1.11, a0, a0 + 0.92);
        ctx.stroke();
      }
      ctx.restore();

      // 4. Three counter-rotating tilted gyroscopic metallic/gold orbital rings
      const rOuter = coreScale * 0.84;
      const rMid = coreScale * 0.72;
      const rInner = coreScale * 0.58;
      const ringW = Math.max(2.6, coreScale * 0.044);

      drawRing3D(
        cx,
        cy,
        rOuter,
        0.92 + Math.sin(elapsed * 0.35) * 0.12,
        0.58 + elapsed * 0.18 * speedMult,
        elapsed * 0.28 * speedMult,
        ringW * 1.05,
        0.82,
        elapsed * 0.5
      );
      drawRing3D(
        cx,
        cy,
        rMid,
        -0.88 + Math.cos(elapsed * 0.42) * 0.14,
        -0.52 - elapsed * 0.21 * speedMult,
        -elapsed * 0.38 * speedMult,
        ringW * 0.86,
        0.9,
        -elapsed * 0.65
      );
      drawRing3D(
        cx,
        cy,
        rInner,
        0.38 + Math.sin(elapsed * 0.52) * 0.22,
        1.14 + elapsed * 0.16 * speedMult,
        elapsed * 0.46 * speedMult,
        ringW * 0.65,
        0.74,
        elapsed * 0.9
      );

      // 5. Inner warm glowing nucleus (#FEF3C7 core -> #F59E0B amber corona)
      const pulse = 1 + Math.sin(elapsed * 3.1) * 0.04 + smoothLevel * 0.22;
      const nucR = coreScale * 0.42 * pulse;
      const nucGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, nucR);
      nucGrad.addColorStop(0, 'rgba(255, 252, 235, 0.98)');
      nucGrad.addColorStop(0.24, 'rgba(254, 243, 199, 0.92)');
      nucGrad.addColorStop(0.52, 'rgba(245, 158, 11, 0.52)');
      nucGrad.addColorStop(0.82, 'rgba(217, 119, 6, 0.14)');
      nucGrad.addColorStop(1, 'rgba(5, 5, 7, 0)');
      ctx.fillStyle = nucGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, nucR, 0, Math.PI * 2);
      ctx.fill();

      // Inner delicate bright ring hugging the nucleus
      ctx.strokeStyle = `rgba(254, 243, 199, ${0.42 + smoothLevel * 0.35})`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, coreScale * 0.32 * (1 + smoothLevel * 0.08), 0, Math.PI * 2);
      ctx.stroke();

      // 6. Razor-sharp horizontal golden-amber waveform slicing through exact center
      const waveSpan = w * 0.94;
      const waveStartX = cx - waveSpan * 0.5;
      const maxAmp = coreScale * (st === 'speaking' ? 0.58 : st === 'listening' ? 0.46 : 0.22);

      const waveGrad = ctx.createLinearGradient(waveStartX, cy, waveStartX + waveSpan, cy);
      waveGrad.addColorStop(0, 'rgba(245, 158, 11, 0)');
      waveGrad.addColorStop(0.14, 'rgba(245, 158, 11, 0.72)');
      waveGrad.addColorStop(0.32, 'rgba(254, 243, 199, 0.95)');
      waveGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.98)');
      waveGrad.addColorStop(0.68, 'rgba(254, 243, 199, 0.95)');
      waveGrad.addColorStop(0.86, 'rgba(245, 158, 11, 0.72)');
      waveGrad.addColorStop(1, 'rgba(245, 158, 11, 0)');

      // Baseline sharp horizontal laser line
      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(waveStartX, cy);
      ctx.lineTo(waveStartX + waveSpan, cy);
      ctx.stroke();

      // Vertical precision audio bars & harmonic envelope matching the reference screenshots
      const barCount = waveBuf.length;
      const barStep = waveSpan / (barCount - 1);

      ctx.strokeStyle = waveGrad;
      ctx.lineWidth = Math.max(1.1, Math.min(1.8, w / 520));
      ctx.beginPath();

      for (let i = 0; i < barCount; i += 1) {
        const u = i / (barCount - 1); // 0..1
        const distFromCenter = Math.abs(u - 0.5) * 2; // 0 center, 1 edge

        // Dual side-wing envelope just like the reference artwork (strong flanks + sleek core bridge)
        const edgeFade = Math.pow(Math.max(0, 1 - distFromCenter), 1.45);
        const flankBoost = Math.exp(-Math.pow((distFromCenter - 0.48) / 0.24, 2));
        const coreDip = 0.25 + 0.75 * Math.min(1, distFromCenter / 0.24);
        const env = edgeFade * (0.28 + flankBoost * 0.95) * coreDip;

        // Combine live AnalyserNode data with gentle harmonic carrier so it stays fluid
        const synth =
          Math.sin(u * 38 + elapsed * (st === 'speaking' ? 11 : 4.2)) * 0.52 +
          Math.sin(u * 71 - elapsed * (st === 'speaking' ? 16 : 6.1)) * 0.48;
        const sampleIdx = Math.min(barCount - 1, Math.round(Math.abs(u - 0.5) * 2 * (barCount - 1)));
        const liveVal = Math.abs(waveBuf[sampleIdx]);
        const activeAmp =
          st === 'listening' || st === 'speaking'
            ? Math.max(liveVal * 1.45, smoothLevel * (0.55 + Math.abs(synth) * 0.55))
            : st === 'connecting' || st === 'reconnecting'
              ? 0.22 + Math.abs(synth) * 0.25
              : 0.06 + Math.abs(synth) * 0.09;

        const targetH = Math.max(0.8, activeAmp * env * maxAmp);
        smoothWave[i] += (targetH - smoothWave[i]) * Math.min(1, dt * 15);

        const x = waveStartX + i * barStep;
        const halfH = smoothWave[i];
        ctx.moveTo(x, cy - halfH);
        ctx.lineTo(x, cy + halfH);
      }
      ctx.stroke();

      // Secondary luminous fine wave contour for crispness
      ctx.strokeStyle = 'rgba(254, 243, 199, 0.55)';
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
      {/* Static outer precision HUD dial (SVG — zero repaint per frame) */}
      <svg
        viewBox="0 0 500 500"
        className="absolute w-[min(92vw,74vh,640px)] h-[min(92vw,74vh,640px)] max-w-full max-h-full opacity-90"
        fill="none"
      >
        <defs>
          <radialGradient id="pedroHudGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.14" />
            <stop offset="60%" stopColor="#D97706" stopOpacity="0.04" />
            <stop offset="100%" stopColor="#050507" stopOpacity="0" />
          </radialGradient>
        </defs>

        <circle cx="250" cy="250" r="240" fill="url(#pedroHudGlow)" />
        <circle cx="250" cy="250" r="226" stroke="#F59E0B" strokeOpacity="0.11" strokeWidth="1" />
        <circle
          cx="250"
          cy="250"
          r="204"
          stroke="#F59E0B"
          strokeOpacity="0.16"
          strokeWidth="0.9"
          strokeDasharray="6 10"
        />

        {/* Cardinal crosshair notches */}
        <line x1="250" y1="14" x2="250" y2="34" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1.2" />
        <line x1="250" y1="466" x2="250" y2="486" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1.2" />
        <line x1="14" y1="250" x2="34" y2="250" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1.2" />
        <line x1="466" y1="250" x2="486" y2="250" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1.2" />

        {/* Degree ticks */}
        {hudTicks.map((t, idx) => (
          <line
            key={idx}
            x1={t.x1}
            y1={t.y1}
            x2={t.x2}
            y2={t.y2}
            stroke={t.major ? '#FEF3C7' : '#F59E0B'}
            strokeOpacity={t.alpha}
            strokeWidth={t.major ? 1.3 : 0.85}
          />
        ))}

        {/* Small outer compass node dots */}
        <circle cx="110" cy="110" r="3" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1" />
        <circle cx="390" cy="110" r="3" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1" />
        <circle cx="110" cy="390" r="3" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1" />
        <circle cx="390" cy="390" r="3" stroke="#F59E0B" strokeOpacity="0.32" strokeWidth="1" />
      </svg>

      {/* Live Canvas: 3 counter-rotating golden gyro rings + luminous core + waveform */}
      <canvas
        ref={canvasRef}
        className="relative z-10 w-full h-full max-w-[1040px] max-h-[600px]"
      />
    </div>
  );
}
