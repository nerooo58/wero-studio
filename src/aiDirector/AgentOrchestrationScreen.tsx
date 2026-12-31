import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Database,
  Folder,
  Info,
  Loader2,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { buildAgentCredentialPool, isAgentEnabled } from './settings';
import { formatAudioDurationShort, formatTokenCount } from './usageTracker';
import {
  AgentConfigsMap,
  AgentId,
  AgentRunStatus,
  ApiPoolKeyEntry,
  DIRECTOR_RUN_MODES,
  DirectorPhase,
  DirectorProgressUpdate,
  DirectorRunMode,
} from './types';

interface AgentOrchestrationScreenProps {
  phase: Exclude<DirectorPhase, 'idle' | 'error'>;
  progress: DirectorProgressUpdate | null;
  displayPercent: number;
  elapsedSec: number;
  runMode: DirectorRunMode;
  agentConfigs: AgentConfigsMap;
  apiPool: ApiPoolKeyEntry[];
  allowFallback: boolean;
  selectedAudioCount: number;
  selectedVisualCount: number;
}

interface HandoffCableState {
  id: number;
  from: AgentId;
  to: AgentId;
  pathD: string;
  viewBoxWidth: number;
  viewBoxHeight: number;
}

const LEFT_AGENTS: AgentId[] = ['transcriber', 'clipExtractor', 'designer'];
const RIGHT_AGENTS: AgentId[] = ['qaInspector', 'copywriter', 'director'];

const AGENT_META: Record<
  AgentId,
  {
    orderLabel: string;
    title: string;
    stageWindow: [number, number];
    hybridLocalStep: string;
    hybridAiStep: string;
    localOnlyStep: string;
    fullAiStep: string;
    waitingNote: string;
    doneFallbackNote: string;
  }
> = {
  transcriber: {
    orderLabel: '01',
    title: 'Ses Çözümleyici',
    stageWindow: [2, 24],
    hybridLocalStep: 'Yerel: Sessizlik & süre',
    hybridAiStep: 'AI: Groq Whisper',
    localOnlyStep: 'Yerel: Sessizlik algılama & süre',
    fullAiStep: 'AI: Groq Whisper kelime dökümü',
    waitingNote: 'Ses kayıtları sıra bekliyor',
    doneFallbackNote: 'Ses zamanlaması ve altyazı hazır',
  },
  clipExtractor: {
    orderLabel: '02',
    title: 'Kesit & Etiketleyici',
    stageWindow: [24, 44],
    hybridLocalStep: 'Yerel: Kesit & tekrar eleme',
    hybridAiStep: 'AI: Seçili kare etiketi',
    localOnlyStep: 'Yerel: Sıralı tarama & enerji tepesi',
    fullAiStep: 'AI: Video kesitleri & görsel analizi',
    waitingNote: 'Medya taraması sıra bekliyor',
    doneFallbackNote: 'En iyi kesitler ve kartlar seçildi',
  },
  designer: {
    orderLabel: '03',
    title: 'Kurgu Tasarımcısı',
    stageWindow: [44, 58],
    hybridLocalStep: 'Yerel: Tempo, nefes & şablon',
    hybridAiStep: 'AI: Konu senkronu',
    localOnlyStep: 'Yerel: Hikâye ritmi & şablon seçimi',
    fullAiStep: 'AI: Master zaman çizelgesi planı',
    waitingNote: 'Zaman çizelgesi planı bekliyor',
    doneFallbackNote: 'Sahne akışı ve şablonlar kuruldu',
  },
  qaInspector: {
    orderLabel: '04',
    title: 'Kalite Kontrol & Senkron',
    stageWindow: [58, 82],
    hybridLocalStep: 'Yerel: Teknik & kural QA',
    hybridAiStep: 'AI: İzleyici gözü',
    localOnlyStep: 'Yerel: Kural, boşluk & altyazı denetimi',
    fullAiStep: 'AI: Konu uyumu & senkron denetimi',
    waitingNote: 'Plan denetimi bekliyor',
    doneFallbackNote: 'Tüm kritik kontroller temiz geçti',
  },
  copywriter: {
    orderLabel: '05',
    title: 'Metin & Kanca Yazarı',
    stageWindow: [82, 92],
    hybridLocalStep: 'Yerel: Şablon & sınır dolumu',
    hybridAiStep: 'AI: Kanca & CTA parlatma',
    localOnlyStep: 'Yerel: Başlık, kanca & CTA yazımı',
    fullAiStep: 'AI: Başlık, kanca & kapanış metinleri',
    waitingNote: 'Metin parlatma bekliyor',
    doneFallbackNote: 'Başlık ve kapanış alanları hazır',
  },
  director: {
    orderLabel: '06',
    title: 'Ana Kurgu Yönetmeni',
    stageWindow: [92, 100],
    hybridLocalStep: 'Yerel: Proje & altyazı kilidi (0 API)',
    hybridAiStep: 'Merkez onay & zaman kilidi',
    localOnlyStep: 'Yerel: Zaman çizelgesi & medya kilidi',
    fullAiStep: 'Merkez uygulama & milisaniye kilit',
    waitingNote: 'Final birleştirmeyi bekliyor',
    doneFallbackNote: 'Düzenlenebilir proje stüdyoda hazır',
  },
};

export function AgentOrchestrationScreen({
  phase,
  progress,
  displayPercent,
  elapsedSec,
  runMode,
  agentConfigs,
  apiPool,
  allowFallback,
  selectedAudioCount,
  selectedVisualCount,
}: AgentOrchestrationScreenProps) {
  const boardRef = useRef<HTMLDivElement | null>(null);
  const chipRefs = useRef<Partial<Record<AgentId, HTMLDivElement | null>>>({});
  const maxAgentPercentRef = useRef<Record<AgentId, number>>({
    transcriber: 0,
    clipExtractor: 0,
    designer: 0,
    qaInspector: 0,
    copywriter: 0,
    director: 0,
  });

  const prevActiveAgentRef = useRef<AgentId | undefined>(undefined);
  const prevStatusesRef = useRef<Partial<Record<AgentId, AgentRunStatus>>>({});
  const handoffSeqRef = useRef<number>(0);

  const [cable, setCable] = useState<HandoffCableState | null>(null);
  const [flashAgent, setFlashAgent] = useState<AgentId | null>(null);

  const activeRunMode: DirectorRunMode = progress?.runMode ?? runMode;
  const runModeLabel =
    progress?.runModeLabel ??
    DIRECTOR_RUN_MODES.find((m) => m.id === activeRunMode)?.label ??
    'Hibrit (Kod + AI)';
  const isLocalOnly = activeRunMode === 'local_only';
  const isHybrid = activeRunMode === 'hybrid';
  const isReady = phase === 'ready';

  // Detect agent handoff transitions and trigger lightweight GPU/SVG cable + folder packet animation
  useEffect(() => {
    const currActive = progress?.activeAgent;
    const currStatuses = progress?.agentStatuses ?? {};
    const prevActive = prevActiveAgentRef.current;

    if (phase === 'ready') {
      prevActiveAgentRef.current = currActive;
      prevStatusesRef.current = { ...currStatuses };
      return;
    }

    let sourceAgent: AgentId | undefined;
    let targetAgent: AgentId | undefined;

    if (prevActive && currActive && prevActive !== currActive) {
      sourceAgent = prevActive;
      targetAgent = currActive;
    } else if (currActive) {
      const newlyDone = (Object.keys(currStatuses) as AgentId[]).find(
        (id) =>
          id !== currActive &&
          currStatuses[id] === 'done' &&
          prevStatusesRef.current[id] !== 'done'
      );
      if (newlyDone) {
        sourceAgent = newlyDone;
        targetAgent = currActive;
      }
    }

    prevActiveAgentRef.current = currActive;
    prevStatusesRef.current = { ...currStatuses };

    if (!sourceAgent || !targetAgent || sourceAgent === targetAgent) return;

    const boardEl = boardRef.current;
    const fromEl = chipRefs.current[sourceAgent];
    const toEl = chipRefs.current[targetAgent];
    if (!boardEl || !fromEl || !toEl) return;

    const bRect = boardEl.getBoundingClientRect();
    const fRect = fromEl.getBoundingClientRect();
    const tRect = toEl.getBoundingClientRect();
    if (bRect.width < 10 || bRect.height < 10) return;

    // Anchor from right/left inner edge when horizontally separated (tablet wide), or center-to-center smoothly
    const fromCx = fRect.left - bRect.left + fRect.width / 2;
    const fromCy = fRect.top - bRect.top + fRect.height / 2;
    const toCx = tRect.left - bRect.left + tRect.width / 2;
    const toCy = tRect.top - bRect.top + tRect.height / 2;

    const horizDist = toCx - fromCx;
    let x1 = fromCx;
    let y1 = fromCy;
    let x2 = toCx;
    let y2 = toCy;

    if (Math.abs(horizDist) > 120) {
      x1 = horizDist > 0 ? fRect.right - bRect.left - 4 : fRect.left - bRect.left + 4;
      x2 = horizDist > 0 ? tRect.left - bRect.left + 4 : tRect.right - bRect.left - 4;
    } else {
      const vertDist = toCy - fromCy;
      if (Math.abs(vertDist) > 40) {
        y1 = vertDist > 0 ? fRect.bottom - bRect.top - 4 : fRect.top - bRect.top + 4;
        y2 = vertDist > 0 ? tRect.top - bRect.top + 4 : tRect.bottom - bRect.top - 4;
      }
    }

    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const archOffset = Math.abs(horizDist) > 120 ? -36 : 28;
    const c1x = (x1 + midX) / 2;
    const c1y = y1 + (midY - y1) * 0.35 + archOffset * 0.5;
    const c2x = (x2 + midX) / 2;
    const c2y = y2 + (midY - y2) * 0.35 + archOffset * 0.5;

    const pathD = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(
      1
    )}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;

    const seq = ++handoffSeqRef.current;
    setCable({
      id: seq,
      from: sourceAgent,
      to: targetAgent,
      pathD,
      viewBoxWidth: Math.round(bRect.width),
      viewBoxHeight: Math.round(bRect.height),
    });

    const arrivalTimer = window.setTimeout(() => {
      if (handoffSeqRef.current === seq) {
        setFlashAgent(targetAgent!);
      }
    }, 880);

    const clearFlashTimer = window.setTimeout(() => {
      setFlashAgent((curr) => (curr === targetAgent ? null : curr));
    }, 1520);

    const clearCableTimer = window.setTimeout(() => {
      setCable((curr) => (curr && curr.id === seq ? null : curr));
    }, 1420);

    return () => {
      window.clearTimeout(arrivalTimer);
      window.clearTimeout(clearFlashTimer);
      window.clearTimeout(clearCableTimer);
    };
  }, [progress?.activeAgent, progress?.agentStatuses, phase]);

  // Compute each agent's own monotonic percentage (0 -> 100)
  const agentPercents = useMemo(() => {
    const out = { ...maxAgentPercentRef.current };
    const overall = Math.max(0, Math.min(100, displayPercent));
    const statuses = progress?.agentStatuses ?? {};

    (Object.keys(AGENT_META) as AgentId[]).forEach((id) => {
      const enabled = isLocalOnly || isAgentEnabled(id, agentConfigs);
      const st: AgentRunStatus = statuses[id] ?? 'waiting';

      if (isReady && st !== 'skipped' && st !== 'delegated' && st !== 'error' && enabled) {
        out[id] = 100;
        maxAgentPercentRef.current[id] = 100;
        return;
      }

      if (!enabled || st === 'skipped' || st === 'delegated') {
        if (st === 'skipped' && (id === 'transcriber' && selectedAudioCount > 0)) {
          // Local audio energy fallback ran even when Groq skipped
          out[id] = Math.max(out[id], 100);
        } else {
          out[id] = 0;
        }
        return;
      }

      if (st === 'done') {
        out[id] = 100;
        maxAgentPercentRef.current[id] = 100;
        return;
      }

      const isActive = st === 'active' || progress?.activeAgent === id;
      if (isActive) {
        const [minPct, maxPct] = AGENT_META[id].stageWindow;
        let computed = 12;
        if (
          progress?.activeAgent === id &&
          progress.currentIndex !== undefined &&
          progress.totalCount &&
          progress.totalCount > 0
        ) {
          computed = Math.round((progress.currentIndex / progress.totalCount) * 96);
        } else if (id === 'qaInspector' && progress?.qaRound !== undefined) {
          const maxR = Math.max(1, progress.maxQaRounds ?? 2);
          const roundRatio = Math.min(1, progress.qaRound / (maxR + 0.35));
          computed = Math.round(18 + roundRatio * 74);
        } else {
          const span = Math.max(1, maxPct - minPct);
          const rel = Math.max(0, Math.min(1, (overall - minPct) / span));
          computed = Math.round(14 + rel * 81);
        }
        const monotonic = Math.max(maxAgentPercentRef.current[id], Math.min(97, Math.max(8, computed)));
        out[id] = monotonic;
        maxAgentPercentRef.current[id] = monotonic;
      } else if (st === 'waiting') {
        out[id] = maxAgentPercentRef.current[id];
      }
    });

    return out;
  }, [
    displayPercent,
    progress?.agentStatuses,
    progress?.activeAgent,
    progress?.currentIndex,
    progress?.totalCount,
    progress?.qaRound,
    progress?.maxQaRounds,
    agentConfigs,
    isLocalOnly,
    isReady,
    selectedAudioCount,
  ]);

  const disabledKeyList = progress?.disabledPoolKeys ?? [];

  const renderProcessorChip = (id: AgentId) => {
    const meta = AGENT_META[id];
    const enabledInSettings = isLocalOnly || isAgentEnabled(id, agentConfigs);
    const st: AgentRunStatus = progress?.agentStatuses?.[id] ?? 'waiting';
    const isActive = !isReady && (st === 'active' || progress?.activeAgent === id);
    const isSkipped =
      !enabledInSettings ||
      st === 'skipped' ||
      (id === 'transcriber' && selectedAudioCount === 0) ||
      (id === 'clipExtractor' && selectedVisualCount === 0);
    const isDelegated = enabledInSettings && st === 'delegated';
    const isDone =
      !isSkipped &&
      !isDelegated &&
      (st === 'done' || (isReady && st !== 'error'));
    const isError = st === 'error';
    const isWaiting = !isActive && !isDone && !isSkipped && !isDelegated && !isError;

    const pct = agentPercents[id];
    const flashing = flashAgent === id;

    // Pool key stats for this specific agent
    const agentCredPool = isLocalOnly
      ? []
      : buildAgentCredentialPool(
          id,
          agentConfigs,
          id === 'transcriber' ? false : allowFallback,
          undefined,
          apiPool
        );
    const agentProvider =
      id === 'transcriber' ? 'groq' : agentConfigs[id]?.provider ?? 'gemini';
    const agentDisabledKeys = disabledKeyList.filter(
      (k) => k.provider === agentProvider || (isActive && progress?.activeAgent === id)
    );

    const poolInfoLine = isLocalOnly
      ? '0 API — Çevrimdışı'
      : id === 'director' && !isActive && isHybrid
        ? '0 API — Cihaz içi kilit'
        : isActive && progress?.activePoolTotalCount !== undefined
          ? `${progress.activePoolHealthyCount ?? 0}/${progress.activePoolTotalCount} ${
              progress.activePoolProviderLabel || 'anahtar'
            } sağlıklı`
          : agentCredPool.length > 0
            ? `${agentCredPool.length} sağlıklı ${agentProvider === 'groq' ? 'Groq' : 'Gemini'} anahtar`
            : id === 'transcriber'
              ? 'Groq anahtarı yok · yerel yedek'
              : 'Havuz anahtarı bekleniyor';

    const modeStepLine = isLocalOnly
      ? meta.localOnlyStep
      : isHybrid
        ? `${meta.hybridLocalStep} · ${meta.hybridAiStep}`
        : meta.fullAiStep;

    const agentNote = progress?.agentNotes?.[id];
    const actionLine = isActive
      ? progress?.detail || progress?.message || meta.waitingNote
      : agentNote
        ? agentNote
        : isDone
          ? meta.doneFallbackNote
          : isSkipped
            ? !enabledInSettings
              ? 'Kapalı — Ana Yönetmene devredildi'
              : id === 'transcriber' && selectedAudioCount === 0
                ? 'Ses dosyası eklenmedi'
                : id === 'clipExtractor' && selectedVisualCount === 0
                  ? 'Görsel/video eklenmedi'
                  : 'Atlandı'
            : isDelegated
              ? 'Ana Kurgu Yönetmenine devredildi'
              : meta.waitingNote;

    const statusBadgeText = isDone
      ? 'Tamam'
      : isActive
        ? 'Çalışıyor'
        : isSkipped
          ? 'Atlandı'
          : isDelegated
            ? 'Devredildi'
            : isError
              ? 'Hata'
              : 'Bekliyor';

    return (
      <div
        key={id}
        ref={(el) => {
          chipRefs.current[id] = el;
        }}
        className={`relative rounded-xl border p-3 sm:p-3.5 transition-colors ${
          flashing ? 'wero-chip-receive-flash' : ''
        } ${
          isActive
            ? 'bg-[#131C2E] border-[#3B82F6]/80 shadow-[0_0_24px_rgba(59,130,246,0.2)] text-[#F8FAFC]'
            : isDone
              ? 'bg-[#0F1B17] border-[#10B981]/35 text-[#ECFDF5]'
              : isSkipped || isDelegated
                ? 'bg-[#0E1219] border-[#1A1D24] opacity-55 text-[#94A3B8]'
                : isError
                  ? 'bg-[#1B1014] border-[#EF4444]/40 text-[#FECACA]'
                  : 'bg-[#0E121A] border-white/[0.07] opacity-65 text-[#94A3B8]'
        }`}
      >
        {/* Subtle Processor Chip Pins Motif (top & bottom micro-pins) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-1 left-5 right-5 flex justify-between px-2"
        >
          {[0, 1, 2, 3].map((p) => (
            <span
              key={p}
              className={`w-2 h-1 rounded-t-sm ${
                isActive
                  ? 'bg-[#60A5FA]/80'
                  : isDone
                    ? 'bg-[#34D399]/50'
                    : 'bg-white/10'
              }`}
            />
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-1 left-5 right-5 flex justify-between px-2"
        >
          {[0, 1, 2, 3].map((p) => (
            <span
              key={p}
              className={`w-2 h-1 rounded-b-sm ${
                isActive
                  ? 'bg-[#60A5FA]/80'
                  : isDone
                    ? 'bg-[#34D399]/50'
                    : 'bg-white/10'
              }`}
            />
          ))}
        </div>

        {/* Chip Header */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${
                isActive
                  ? 'bg-[#3B82F6]/20 border-[#60A5FA]/50 text-[#60A5FA]'
                  : isDone
                    ? 'bg-[#10B981]/18 border-[#10B981]/40 text-[#34D399]'
                    : isDelegated
                      ? 'bg-[#F59E0B]/15 border-[#F59E0B]/35 text-[#FBBF24]'
                      : 'bg-white/[0.04] border-[#1E222B] text-[#64748B]'
              }`}
            >
              {isActive ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isDone ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : isDelegated ? (
                <Info className="w-3.5 h-3.5" />
              ) : isError ? (
                <AlertCircle className="w-3.5 h-3.5 text-[#FCA5A5]" />
              ) : (
                <Cpu className="w-3.5 h-3.5" />
              )}
            </span>
            <div className="min-w-0">
              <div className="text-xs sm:text-[13px] font-bold leading-tight truncate">
                {meta.orderLabel}. {meta.title}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 text-[11px] font-mono tabular-nums">
            <span
              className={
                isActive
                  ? 'text-[#93C5FD] font-semibold'
                  : isDone
                    ? 'text-[#6EE7B7] font-semibold'
                    : 'text-[#64748B]'
              }
            >
              {statusBadgeText}
            </span>
            <span className="text-white/20">·</span>
            <span
              className={`font-bold ${
                isActive
                  ? 'text-white'
                  : isDone
                    ? 'text-[#34D399]'
                    : 'text-[#64748B]'
              }`}
            >
              %{pct}
            </span>
          </div>
        </div>

        {/* Agent's Own Slim Progress Bar */}
        <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#090B10] overflow-hidden border border-white/[0.05]">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              isDone
                ? 'bg-[#10B981]'
                : isActive
                  ? 'bg-[#3B82F6]'
                  : isError
                    ? 'bg-[#EF4444]'
                    : 'bg-white/15'
            }`}
            style={{ width: `${Math.max(isWaiting ? 0 : 3, Math.min(100, pct))}%` }}
          />
        </div>

        {/* Short Clear Turkish Sub-details */}
        <div className="mt-2 space-y-1 text-[11px] leading-snug">
          <p
            className={`line-clamp-2 ${
              isActive
                ? 'text-[#E2E8F0]'
                : isDone
                  ? 'text-[#A7F3D0]/85'
                  : 'text-[#8792A8]'
            }`}
          >
            {actionLine}
          </p>

          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-[#7C879D]">
            <span>{poolInfoLine}</span>
            <span aria-hidden="true">·</span>
            <span>{modeStepLine}</span>
          </div>

          {agentDisabledKeys.length > 0 && (
            <div className="space-y-0.5 text-[10px] font-mono text-[#FCA5A5]">
              {agentDisabledKeys.slice(0, 2).map((dk) => (
                <p key={`${id}-dk-${dk.keyId}`} className="truncate">
                  Kenara alınan: {dk.label} ({dk.maskedKey}) — {dk.reason}
                </p>
              ))}
              {agentDisabledKeys.length > 2 && (
                <p className="text-[#F87171]">
                  +{agentDisabledKeys.length - 2} anahtar daha devre dışı
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  const formattedElapsed = `${Math.floor(elapsedSec / 60)}:${String(elapsedSec % 60).padStart(2, '0')}`;

  return (
    <div className="w-full h-full flex flex-col justify-between px-3 py-4 sm:px-6 sm:py-5 bg-[radial-gradient(circle_at_50%_35%,rgba(59,130,246,0.08),transparent_62%)] overflow-y-auto">
      <div
        ref={boardRef}
        className="relative w-full max-w-6xl mx-auto my-auto grid grid-cols-1 md:grid-cols-12 gap-3.5 sm:gap-4 lg:gap-5 items-center"
      >
        {/* Lightweight SVG Cable + Sliding Folder Handoff Overlay */}
        {cable && (
          <svg
            key={cable.id}
            viewBox={`0 0 ${cable.viewBoxWidth} ${cable.viewBoxHeight}`}
            className="pointer-events-none absolute inset-0 w-full h-full z-20 overflow-visible"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={`wero-cable-grad-${cable.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#34D399" />
                <stop offset="50%" stopColor="#60A5FA" />
                <stop offset="100%" stopColor="#93C5FD" />
              </linearGradient>
            </defs>

            {/* Thin modern animated patch cable */}
            <path
              d={cable.pathD}
              fill="none"
              stroke={`url(#wero-cable-grad-${cable.id})`}
              strokeWidth="2.25"
              strokeLinecap="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset={1}
              className="wero-cable-animate"
            />

            {/* Small crisp folder icon gliding along the cable */}
            <g className="wero-folder-animate">
              <animateMotion
                path={cable.pathD}
                begin="0.4s"
                dur="0.52s"
                fill="freeze"
                calcMode="spline"
                keyTimes="0;1"
                keySplines="0.22 1 0.36 1"
              />
              <circle r="13" fill="#0B1120" stroke="#60A5FA" strokeWidth="1.5" />
              <g transform="translate(-7,-7)">
                <Folder width={14} height={14} stroke="#93C5FD" strokeWidth={2} fill="#1E3A8A" />
              </g>
            </g>
          </svg>
        )}

        {/* LEFT COLUMN (Agents 1, 2, 3) */}
        <div className="md:col-span-4 order-2 md:order-1 grid grid-cols-1 gap-3">
          {LEFT_AGENTS.map(renderProcessorChip)}
        </div>

        {/* CENTER CORE ORCHESTRATOR HUB */}
        <div className="md:col-span-4 order-1 md:order-2 flex flex-col items-center justify-center text-center px-3 py-5 sm:py-6 rounded-2xl border border-[#1E222B] bg-[#0D1119]/90 space-y-4">
          <div
            className={`w-14 h-14 rounded-2xl border flex items-center justify-center transition-colors ${
              isReady
                ? 'bg-[#10B981]/18 border-[#10B981]/50 text-[#34D399]'
                : isLocalOnly
                  ? 'bg-[#10B981]/12 border-[#10B981]/35 text-[#6EE7B7]'
                  : 'bg-[#3B82F6]/15 border-[#3B82F6]/40 text-[#60A5FA]'
            }`}
          >
            {isReady ? (
              <CheckCircle2 className="w-7 h-7" />
            ) : isLocalOnly ? (
              <WifiOff className="w-6 h-6" />
            ) : (
              <Sparkles className="w-6 h-6" />
            )}
          </div>

          <div className="space-y-1.5 w-full">
            <div className="text-5xl sm:text-6xl font-extrabold font-mono tabular-nums tracking-tight text-[#F8FAFC]">
              %{Math.max(0, Math.min(100, Math.round(displayPercent)))}
            </div>

            {/* Clean unboxed typographic metadata row */}
            <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs text-[#94A3B8] font-mono tabular-nums">
              <span
                className={
                  isLocalOnly || activeRunMode === 'zero'
                    ? 'text-[#6EE7B7] font-semibold'
                    : activeRunMode === 'full_ai'
                      ? 'text-[#DDD6FE] font-semibold'
                      : 'text-[#93C5FD] font-semibold'
                }
              >
                {runModeLabel}
              </span>
              <span aria-hidden="true">·</span>
              <span>Geçen: {formattedElapsed}</span>
              <span aria-hidden="true">·</span>
              <span>
                {isLocalOnly
                  ? '0 API — Çevrimdışı'
                  : progress?.activePoolTotalCount !== undefined && progress.activePoolTotalCount > 0
                    ? `Havuz: ${progress.activePoolHealthyCount ?? 0}/${progress.activePoolTotalCount} sağlıklı`
                    : 'Havuz hazır'}
              </span>
            </div>
          </div>

          {/* Center Overall Progress Track */}
          <div className="w-full space-y-2">
            <div className="h-2.5 w-full rounded-full bg-[#171E2E] overflow-hidden border border-[#1A1D24]">
              <div
                className={`h-full rounded-full transition-[width] duration-300 ${
                  isReady ? 'bg-[#10B981]' : isLocalOnly ? 'bg-[#10B981]' : 'bg-[#3B82F6]'
                }`}
                style={{ width: `${Math.max(4, Math.min(100, displayPercent))}%` }}
              />
            </div>

            <h3 className="text-sm sm:text-base font-bold text-[#F4F6FA] leading-snug text-balance">
              {progress?.message || 'Kurgu hazırlanıyor...'}
            </h3>
            {progress?.detail && (
              <p className="text-xs text-[#94A3B8] leading-relaxed">{progress.detail}</p>
            )}
          </div>

          {/* Live Disabled Keys & Fallback Video Warning Strip */}
          {(disabledKeyList.length > 0 ||
            (progress?.fallbackNotices && progress.fallbackNotices.length > 0)) && (
            <div className="w-full rounded-xl border border-[#F59E0B]/35 bg-[#F59E0B]/[0.08] px-3 py-2 text-left space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#FBBF24]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Canlı Uyarı: Yedek Mod / Anahtar Durumu</span>
              </div>
              {disabledKeyList.slice(0, 3).map((dk) => (
                <p
                  key={`hub-dk-${dk.keyId}`}
                  className="text-[10px] font-mono text-[#FCA5A5] leading-snug"
                >
                  · {dk.label} ({dk.maskedKey}) — {dk.reason}
                </p>
              ))}
              {disabledKeyList.length > 3 && (
                <p className="text-[10px] font-mono text-[#F87171]">
                  · +{disabledKeyList.length - 3} anahtar daha geçici/kalıcı devre dışı
                </p>
              )}
              {progress?.fallbackNotices?.slice(-3).map((fn, idx) => (
                <p
                  key={`hub-fb-${idx}`}
                  className="text-[10px] text-[#FDE68A] leading-snug"
                >
                  · <strong className="text-[#FEF3C7]">{fn.stageLabel}:</strong> {fn.reason}
                </p>
              ))}
              {(progress?.fallbackNotices?.length ?? 0) > 3 && (
                <p className="text-[10px] text-[#FCD34D]">
                  · +{(progress?.fallbackNotices?.length ?? 0) - 3} ek yedek bildirim özette listelenir
                </p>
              )}
            </div>
          )}

          {/* QA Live Summary Line if in QA/Repair */}
          {(progress?.qaRound !== undefined || progress?.bestPlanScore !== undefined) && !isReady && (
            <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 text-[11px] font-mono tabular-nums text-[#94A3B8]">
              {progress.qaRound !== undefined && (
                <span>
                  Denetim Tur {Math.min(progress.qaRound, progress.maxQaRounds ?? 2)}/
                  {progress.maxQaRounds ?? 2}
                </span>
              )}
              {progress.criticalIssueCount !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      progress.criticalIssueCount === 0 ? 'text-[#6EE7B7]' : 'text-[#FDE68A]'
                    }
                  >
                    Kritik: {progress.criticalIssueCount}
                  </span>
                </>
              )}
              {progress.bestPlanScore !== undefined && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Plan Skoru: {progress.bestPlanScore}/100</span>
                </>
              )}
            </div>
          )}

          {/* Dual Local vs AI Support Notes */}
          {(progress?.localWorkNote || progress?.aiSupportNote) && (
            <div className="w-full space-y-1.5 text-left pt-1">
              {progress.localWorkNote && (
                <div className="px-3 py-2 rounded-lg bg-[#10B981]/[0.08] border border-[#10B981]/25 text-[11px] text-[#A7F3D0] leading-snug flex items-start gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#34D399] shrink-0 mt-0.5" />
                  <span>{progress.localWorkNote}</span>
                </div>
              )}
              {progress.aiSupportNote && (
                <div className="px-3 py-2 rounded-lg bg-[#3B82F6]/[0.08] border border-[#3B82F6]/25 text-[11px] text-[#BFDBFE] leading-snug flex items-start gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-[#60A5FA] shrink-0 mt-0.5" />
                  <span>{progress.aiSupportNote}</span>
                </div>
              )}
              {progress.cacheNote && (
                <div className="px-3 py-2 rounded-lg bg-[#06B6D4]/[0.08] border border-[#06B6D4]/25 text-[11px] text-[#A5F3FC] leading-snug flex items-start gap-2">
                  <Database className="w-3.5 h-3.5 text-[#22D3EE] shrink-0 mt-0.5" />
                  <span>{progress.cacheNote}</span>
                </div>
              )}
            </div>
          )}

          {/* Live Token & Groq Audio Counter */}
          {progress?.runUsage &&
            (progress.runUsage.totalRequests > 0 ||
              progress.runUsage.groqAudioSec > 0 ||
              progress.runUsage.groqCachedAudioSec > 0) && (
              <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[10px] font-mono tabular-nums text-[#94A3B8]">
                {progress.runUsage.totalRequests > 0 && (
                  <span>
                    {progress.runUsage.hasEstimatedTokens ? '~' : ''}
                    {formatTokenCount(
                      progress.runUsage.totalInputTokens + progress.runUsage.totalOutputTokens
                    )}{' '}
                    token · {progress.runUsage.totalRequests} istek
                  </span>
                )}
                {progress.runUsage.groqAudioSec > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>Groq ses: {formatAudioDurationShort(progress.runUsage.groqAudioSec)}</span>
                  </>
                )}
                {progress.runUsage.groqCachedAudioSec > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#67E8F9]">
                      Önbellek ses: {formatAudioDurationShort(progress.runUsage.groqCachedAudioSec)}
                    </span>
                  </>
                )}
              </div>
            )}

          {/* Transparent Stage Fallback / Partial Result Notices */}
          {progress?.fallbackNotices && progress.fallbackNotices.length > 0 && (
            <div className="w-full space-y-1.5 text-left pt-1">
              {progress.fallbackNotices.map((fn, idx) => (
                <div
                  key={`${fn.agentId}-${idx}`}
                  className="px-3 py-2 rounded-lg bg-[#F59E0B]/[0.1] border border-[#F59E0B]/35 text-[11px] text-[#FDE68A] leading-snug flex items-start gap-2"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-[#FBBF24] shrink-0 mt-0.5" />
                  <span>
                    <strong className="font-semibold text-[#FEF3C7]">{fn.stageLabel}:</strong>{' '}
                    {fn.reason}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Disabled / Masked Pool Keys or Latest Handoff Summary */}
          {(disabledKeyList.length > 0 ||
            (progress?.handoffNotes && progress.handoffNotes.length > 0)) && (
            <div className="w-full space-y-1.5 text-left pt-1 border-t border-[#1A1D24]">
              {disabledKeyList.slice(0, 2).map((dk, i) => (
                <p key={dk.keyId + i} className="text-[10px] font-mono text-[#FCA5A5] leading-snug">
                  • {dk.label} ({dk.maskedKey}) — {dk.reason}
                </p>
              ))}
              {progress?.handoffNotes &&
                progress.handoffNotes.slice(-2).map((note, idx) => (
                  <p key={idx} className="text-[11px] text-[#CBD5E1]/85 leading-snug">
                    • {note}
                  </p>
                ))}
            </div>
          )}
        </div>

        {/* RIGHT COLUMN (Agents 4, 5, 6) */}
        <div className="md:col-span-4 order-3 md:order-3 grid grid-cols-1 gap-3">
          {RIGHT_AGENTS.map(renderProcessorChip)}
        </div>
      </div>
    </div>
  );
}
