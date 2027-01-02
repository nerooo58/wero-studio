import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Database,
  Film,
  GripVertical,
  ImagePlus,
  Mic,
  Music,
  Plus,
  Sparkles,
  Subtitles,
  Trash2,
} from 'lucide-react';
import type { AIDiagnosticSummary } from '../aiDirector/types';
import {
  formatAudioDurationShort,
  formatTokenCount,
  loadDailyUsage,
} from '../aiDirector/usageTracker';
import { MediaScene, Scene, SceneTiming, SceneType } from '../types';
import { SCENE_TYPE_META } from '../presets';
import { formatTime } from '../engine/easing';
import { formatMidRollMarkersCopyText } from '../engine/horizontalYouTubeProfile';
import { getTemplateMeta } from '../scenes/templates/catalog';

interface TimelineProps {
  timings: SceneTiming[];
  selectedSceneId: string;
  activeSceneId: string | null;
  aiDiagnosticSummary?: AIDiagnosticSummary;
  onSelectScene: (scene: Scene, startTime: number) => void;
  onOpenAddModal: () => void;
  onDuplicateScene: (sceneId: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onMoveScene: (sceneId: string, direction: -1 | 1) => void;
  onReorderScene: (fromIndex: number, toIndex: number) => void;
  onOpenQuickMediaMenu?: (scene: MediaScene, slotIndex?: number) => void;
  onSeek?: (timeSec: number) => void;
  currentTime?: number;
  totalDuration?: number;
  speechClipCount?: number;
  hasBgMusic?: boolean;
  subtitleCount?: number;
}

const SCENE_TRACK_COLOR: Record<SceneType, string> = {
  title: '#3B82F6',
  media: '#10B981',
  cards: '#F59E0B',
  list: '#A855F7',
  stat: '#06B6D4',
  cta: '#F43F5E',
  chart: '#22D3EE',
};

function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function Timeline({
  timings,
  selectedSceneId,
  activeSceneId,
  aiDiagnosticSummary,
  onSelectScene,
  onOpenAddModal,
  onDuplicateScene,
  onDeleteScene,
  onMoveScene,
  onReorderScene,
  onOpenQuickMediaMenu,
  onSeek,
  currentTime = 0,
  totalDuration = 0,
  speechClipCount = 0,
  hasBgMusic = false,
  subtitleCount = 0,
}: TimelineProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [midRollCopied, setMidRollCopied] = useState(false);

  const safeTotal = Math.max(
    totalDuration || 0,
    timings.length > 0 ? timings[timings.length - 1].end : 0
  );
  const playheadPct =
    safeTotal > 0 ? Math.max(0, Math.min(100, (currentTime / safeTotal) * 100)) : 0;

  const rulerTicks = useMemo(() => {
    const dur = Math.max(10, Math.ceil(safeTotal));
    const step = dur <= 30 ? 5 : dur <= 90 ? 10 : dur <= 240 ? 30 : 60;
    const ticks: number[] = [];
    for (let t = 0; t <= dur; t += step) {
      ticks.push(t);
    }
    return ticks;
  }, [safeTotal]);

  const handleRulerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!onSeek || safeTotal <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * safeTotal);
  };

  return (
    <section
      aria-label="Çoklu Zaman Çizelgesi"
      className="shrink-0 w-full bg-[#0B0D10] lg:border-t border-[#1E222B] flex flex-col select-none"
    >
      {/* Compact Timeline Toolbar + Elegant AI Summary Strip */}
      <div className="h-11 shrink-0 px-3 sm:px-4 border-b border-[#1A1D24] bg-[#0D0F13] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="font-display text-xs font-bold tracking-tight text-[#E5E7EB] whitespace-nowrap">
            Zaman Çizelgesi
          </span>
          <span className="text-[11px] font-mono tabular-nums text-[#7C8596] whitespace-nowrap">
            {timings.length} sahne
          </span>

          {aiDiagnosticSummary && (
            <button
              type="button"
              onClick={() => setSummaryOpen((v) => !v)}
              aria-expanded={summaryOpen}
              className="inline-flex items-center gap-1.5 min-h-[28px] px-2.5 rounded-md bg-[#06B6D4]/12 hover:bg-[#06B6D4]/20 border border-[#06B6D4]/30 text-[11px] font-semibold text-[#22D3EE] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3 h-3 shrink-0" />
              <span>AI Kurgu Özeti</span>
              {summaryOpen ? (
                <ChevronUp className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 shrink-0" />
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {safeTotal > 0 && (
            <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-[#8A92A2] whitespace-nowrap">
              {formatTime(currentTime)} / {formatTime(safeTotal)}
            </span>
          )}
          <button
            type="button"
            onClick={onOpenAddModal}
            className="inline-flex items-center justify-center gap-1.5 min-h-[30px] px-3 rounded-md bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Sahne Ekle</span>
          </button>
        </div>
      </div>

      {/* Collapsible Compact AI Kurgu Özeti Drawer */}
      {summaryOpen && aiDiagnosticSummary && (
        <div className="border-b border-[#1E222B] bg-[#08090B] px-3 sm:px-4 py-3 max-h-[240px] overflow-y-auto space-y-2.5">
          {(aiDiagnosticSummary.uniqueTemplatesUsed !== undefined ||
            aiDiagnosticSummary.emptyMediaSlots !== undefined) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold tabular-nums">
              {aiDiagnosticSummary.emptyMediaSlots !== undefined && (
                <div
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                    aiDiagnosticSummary.emptyMediaSlots === 0
                      ? 'bg-[#10B981]/12 border-[#10B981]/30 text-[#A7F3D0]'
                      : 'bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#FDE68A]'
                  }`}
                >
                  <span>Boş medya slotu: {aiDiagnosticSummary.emptyMediaSlots}</span>
                </div>
              )}
              {aiDiagnosticSummary.uniqueTemplatesUsed !== undefined && (
                <div
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                    (aiDiagnosticSummary.targetTemplatesCount !== undefined &&
                      aiDiagnosticSummary.uniqueTemplatesUsed <
                        aiDiagnosticSummary.targetTemplatesCount) ||
                    (aiDiagnosticSummary.repeatedTemplatesCount ?? 0) > 0
                      ? 'bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#FDE68A]'
                      : 'bg-[#10B981]/12 border-[#10B981]/30 text-[#A7F3D0]'
                  }`}
                >
                  <span>
                    Kullanılan farklı şablon: {aiDiagnosticSummary.uniqueTemplatesUsed}
                    {aiDiagnosticSummary.targetTemplatesCount !== undefined
                      ? ` / Hedef: ${aiDiagnosticSummary.targetTemplatesCount}`
                      : ''}
                    {` (Tekrar: ${aiDiagnosticSummary.repeatedTemplatesCount ?? 0})`}
                  </span>
                </div>
              )}
              {aiDiagnosticSummary.adjacentRepeatedMediaCount !== undefined && (
                <div
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                    aiDiagnosticSummary.adjacentRepeatedMediaCount === 0
                      ? 'bg-[#10B981]/12 border-[#10B981]/30 text-[#A7F3D0]'
                      : 'bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#FDE68A]'
                  }`}
                >
                  <span>
                    Ardışık tekrarlanan medya: {aiDiagnosticSummary.adjacentRepeatedMediaCount}
                  </span>
                </div>
              )}
              {aiDiagnosticSummary.repeatedTextCount !== undefined && (
                <div
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                    aiDiagnosticSummary.repeatedTextCount === 0
                      ? 'bg-[#10B981]/12 border-[#10B981]/30 text-[#A7F3D0]'
                      : 'bg-[#F59E0B]/12 border-[#F59E0B]/35 text-[#FDE68A]'
                  }`}
                >
                  <span>Tekrarlanan yazı: {aiDiagnosticSummary.repeatedTextCount}</span>
                </div>
              )}
            </div>
          )}

          {/* Horizontal YouTube Profile Badges & Copyable Mid-Roll Markers */}
          {aiDiagnosticSummary.horizontalProfile?.applied && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border bg-[#10B981]/15 border-[#10B981]/40 text-[#A7F3D0]">
                  <span>
                    Yatay YouTube Standart: Hazır (Dil:{' '}
                    {aiDiagnosticSummary.horizontalProfile.outputLanguage === 'en' ? 'EN' : 'TR'})
                  </span>
                </div>
                {aiDiagnosticSummary.horizontalProfile.rules.map((r) => (
                  <div
                    key={r.id}
                    title={r.detail}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border ${
                      r.status === 'ok'
                        ? 'bg-[#10B981]/12 border-[#10B981]/30 text-[#A7F3D0]'
                        : r.status === 'patched'
                          ? 'bg-[#06B6D4]/12 border-[#06B6D4]/35 text-[#A5F3FC]'
                          : 'bg-[#13161C] border-[#252A34] text-[#CBD5E1]'
                    }`}
                  >
                    <span>
                      {r.label}: {r.detail}
                    </span>
                  </div>
                ))}
              </div>
              {(aiDiagnosticSummary.midRollMarkers ?? aiDiagnosticSummary.horizontalProfile.midRollMarkers)
                .length > 0 && (
                <div className="rounded-lg bg-[#0D0F13] border border-[#1E222B] p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] text-[#E2E8F0] font-mono">
                    {(aiDiagnosticSummary.midRollMarkers ?? aiDiagnosticSummary.horizontalProfile.midRollMarkers)
                      .map((m) => `${m.timestamp} (${m.reason})`)
                      .join(' · ')}
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const list =
                        aiDiagnosticSummary.midRollMarkers ??
                        aiDiagnosticSummary.horizontalProfile?.midRollMarkers ??
                        [];
                      try {
                        await navigator.clipboard.writeText(formatMidRollMarkersCopyText(list));
                        setMidRollCopied(true);
                        setTimeout(() => setMidRollCopied(false), 1800);
                      } catch {
                        // ignore clipboard failures in restricted webviews
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#13161C] hover:bg-[#1E222B] border border-[#252A34] text-[10px] font-semibold text-[#67E8F9] cursor-pointer shrink-0"
                  >
                    {midRollCopied ? (
                      <>
                        <Check className="w-3 h-3 text-[#34D399]" />
                        <span>Kopyalandı</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Mid-Roll Kopyala</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Transparent Cache Hit & Usage Row */}
          {(aiDiagnosticSummary.cacheSummary || aiDiagnosticSummary.runUsage) && (() => {
            const cs = aiDiagnosticSummary.cacheSummary;
            const ru = aiDiagnosticSummary.runUsage;
            const daily = loadDailyUsage();
            const cacheParts: string[] = [];
            if (cs?.transcriptHits) cacheParts.push(`${cs.transcriptHits} transkript`);
            if (cs?.videoAnalysisHits) cacheParts.push(`${cs.videoAnalysisHits} video analizi`);
            if (cs?.imageAnalysisHits) cacheParts.push(`${cs.imageAnalysisHits} görsel analizi`);
            if (cs?.visionTagHits) cacheParts.push(`${cs.visionTagHits} Vision`);
            const runTotalTok = ru ? ru.totalInputTokens + ru.totalOutputTokens : 0;
            const dailyTotalTok = daily.inputTokens + daily.outputTokens;
            return (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {cacheParts.length > 0 && (
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#06B6D4]/10 border border-[#06B6D4]/25 text-[#A5F3FC]">
                    <Database className="w-3 h-3 text-[#22D3EE] shrink-0" />
                    <span>Önbellekten: {cacheParts.join(' · ')}</span>
                  </div>
                )}
                {ru && (ru.totalRequests > 0 || ru.groqAudioSec > 0) && (
                  <div className="inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#13161C] border border-[#222732] text-[#CBD5E1] font-mono tabular-nums text-[10px]">
                    <span>
                      Bu kurgu: {ru.hasEstimatedTokens ? '~' : ''}
                      {formatTokenCount(runTotalTok)} token ({ru.totalRequests} istek)
                    </span>
                    {ru.groqAudioSec > 0 && (
                      <span>· Groq ses {formatAudioDurationShort(ru.groqAudioSec)}</span>
                    )}
                    {dailyTotalTok > 0 && (
                      <span className="text-[#8A92A2]">
                        · Bugün: {formatTokenCount(dailyTotalTok)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Transparent Stage Fallback / Partial Result Notices */}
          {aiDiagnosticSummary.fallbackNotices && aiDiagnosticSummary.fallbackNotices.length > 0 && (
            <div className="rounded-lg bg-[#F59E0B]/[0.08] border border-[#F59E0B]/30 px-3 py-2 space-y-1">
              <div className="text-[11px] font-bold text-[#FBBF24] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>Yerel Yedek / Kısmi Sonuç Bildirimleri</span>
              </div>
              {aiDiagnosticSummary.fallbackNotices.map((fn, idx) => (
                <div key={`fb-note-${idx}`} className="text-[11px] text-[#FDE68A] leading-snug">
                  · <strong className="text-[#FEF3C7]">{fn.stageLabel}:</strong> {fn.reason}
                </div>
              ))}
            </div>
          )}

          {/* Disabled / Exhausted API Pool Keys Summary */}
          {aiDiagnosticSummary.disabledPoolKeys &&
            aiDiagnosticSummary.disabledPoolKeys.length > 0 && (
              <div className="rounded-lg bg-[#EF4444]/[0.08] border border-[#EF4444]/30 px-3 py-2 space-y-1">
                <div className="text-[11px] font-bold text-[#FCA5A5] flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>Devre Dışı / Tükenen API Anahtarları</span>
                </div>
                {aiDiagnosticSummary.disabledPoolKeys.map((dk) => (
                  <div
                    key={`sum-dk-${dk.keyId}`}
                    className="text-[11px] font-mono text-[#FECACA] leading-snug"
                  >
                    · <strong className="text-[#FEE2E2]">{dk.label}</strong> ({dk.maskedKey}) —{' '}
                    {dk.reason}
                  </div>
                ))}
              </div>
            )}

          {aiDiagnosticSummary.editorialNotes && aiDiagnosticSummary.editorialNotes.length > 0 && (
            <div className="rounded-lg bg-[#111317] border border-[#1E222B] px-3 py-2 space-y-1">
              <div className="text-[11px] font-bold text-[#22D3EE]">
                Kurgu Mantığı &amp; Tutarlılık Notları
              </div>
              {aiDiagnosticSummary.editorialNotes.map((note, idx) => (
                <div key={`ed-note-${idx}`} className="text-xs text-[#C8CDD6] leading-relaxed">
                  · {note}
                </div>
              ))}
            </div>
          )}

          {aiDiagnosticSummary.mediaTags.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {aiDiagnosticSummary.mediaTags.map((m, i) => (
                <div
                  key={`${m.mediaId}-${i}`}
                  title={m.summary}
                  className="px-2 py-1 rounded bg-[#13161C] border border-[#222732] text-[11px] text-[#E5E7EB] max-w-full"
                >
                  <span className="font-semibold text-[#22D3EE]">{m.contentTag}</span>
                  {m.fromCache && (
                    <span className="ml-1 text-[10px] font-semibold text-[#6EE7B7]">
                      [Önbellek]
                    </span>
                  )}
                  <span className="text-[#5C6473] mx-1">·</span>
                  <span>{m.displayName}</span>
                  {m.summary && <span className="text-[#8A92A2]"> — {m.summary}</span>}
                </div>
              ))}
            </div>
          )}

          {aiDiagnosticSummary.scenes.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
              {aiDiagnosticSummary.scenes.map((sc) => {
                const targetTiming = timings[sc.sceneIndex];
                return (
                  <button
                    key={`diag-scene-${sc.sceneIndex}`}
                    type="button"
                    onClick={() => {
                      if (targetTiming) onSelectScene(targetTiming.scene, targetTiming.start);
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-lg bg-[#111317] hover:bg-[#191D25] border border-[#1E222B] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className="font-mono text-[#22D3EE] shrink-0">
                        {formatClock(sc.startSec)}–{formatClock(sc.endSec)}
                      </span>
                      <span className="font-semibold text-[#F2F4F7] truncate">
                        {sc.sceneIndex + 1}. {sc.title}
                      </span>
                      {sc.isSilentGameplay && (
                        <span className="text-[10px] font-semibold text-[#34D399] shrink-0">
                          Sessiz
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-[#8A92A2] mt-0.5 truncate">
                      {sc.speechSummary || 'Konuşmasız'} · {sc.selectionReason}
                    </div>
                    {sc.templateReason && (
                      <div className="text-[10px] text-[#67E8F9]/90 mt-0.5 truncate">
                        Şablon: {sc.templateReason}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Multi-Track NLE Grid (Left Track Headers + Right Ruler & Lanes) */}
      <div className="flex min-h-0">
        {/* Track Header Column */}
        <div className="hidden sm:flex flex-col w-[96px] lg:w-[116px] shrink-0 border-r border-[#1E222B] bg-[#0D0F13]">
          {/* Ruler Spacer */}
          <div className="h-6 border-b border-[#1A1D24] px-2.5 flex items-center text-[10px] font-mono text-[#5F6777]">
            SÜRE
          </div>
          {/* V1 Video Track Header */}
          <div className="h-[88px] border-b border-[#1A1D24] px-2.5 flex items-center gap-2 text-[11px] font-semibold text-[#93C5FD]">
            <Film className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
            <span className="truncate">Sahneler</span>
          </div>
          {/* A1 Speech Track Header */}
          <div className="h-7 border-b border-[#1A1D24] px-2.5 flex items-center gap-2 text-[10px] font-semibold text-[#6EE7B7]">
            <Mic className="w-3 h-3 text-[#10B981] shrink-0" />
            <span className="truncate">Konuşma</span>
          </div>
          {/* A2 Music Track Header */}
          <div className="h-7 border-b border-[#1A1D24] px-2.5 flex items-center gap-2 text-[10px] font-semibold text-[#FCD34D]">
            <Music className="w-3 h-3 text-[#F59E0B] shrink-0" />
            <span className="truncate">Müzik</span>
          </div>
          {/* T1 Subtitle Track Header */}
          <div className="h-7 px-2.5 flex items-center gap-2 text-[10px] font-semibold text-[#D8B4FE]">
            <Subtitles className="w-3 h-3 text-[#A855F7] shrink-0" />
            <span className="truncate">Altyazı</span>
          </div>
        </div>

        {/* Right Scrollable Track Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Time Ruler with Interactive Scrub & Cyan Playhead Cap */}
          <div
            onClick={handleRulerClick}
            className="relative h-6 border-b border-[#1A1D24] bg-[#08090B] px-2 flex items-end cursor-pointer"
            title="Konuma gitmek için tıkla"
          >
            <div className="relative w-full h-full">
              {rulerTicks.map((t, i) => {
                const leftPct = safeTotal > 0 ? Math.min(99, (t / Math.max(1, safeTotal)) * 100) : (i / Math.max(1, rulerTicks.length - 1)) * 100;
                return (
                  <div
                    key={t}
                    className="absolute bottom-0 flex flex-col items-start pointer-events-none"
                    style={{ left: `${leftPct}%` }}
                  >
                    <span className="text-[9px] font-mono tabular-nums text-[#6B7280] leading-none mb-0.5 pl-0.5">
                      {formatClock(t)}
                    </span>
                    <span className="w-px h-1.5 bg-[#323846]" />
                  </div>
                );
              })}

              {/* Cyan Playhead Marker Cap */}
              {safeTotal > 0 && (
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[#06B6D4] pointer-events-none z-10"
                  style={{ left: `${playheadPct}%` }}
                >
                  <span className="absolute -top-0.5 -left-[4px] w-2.5 h-2.5 rotate-45 bg-[#06B6D4] rounded-[1px]" />
                </div>
              )}
            </div>
          </div>

          {/* V1: Video / Scene Clips Lane */}
          <div className="relative h-[88px] border-b border-[#1A1D24] bg-[#0B0D10] overflow-x-auto no-scrollbar px-2 py-1.5 flex items-stretch gap-1.5">
            {timings.length === 0 ? (
              <button
                type="button"
                onClick={onOpenAddModal}
                className="w-full h-full rounded-lg border border-dashed border-[#272D38] hover:border-[#06B6D4]/60 bg-[#0F1116] flex items-center justify-center gap-2 text-xs font-medium text-[#8A92A2] hover:text-white transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4 text-[#22D3EE]" />
                <span>İlk sahneyi ekle</span>
              </button>
            ) : (
              timings.map((item, idx) => {
                const isSelected = item.scene.id === selectedSceneId;
                const isCurrent = item.scene.id === activeSceneId;
                const isDragTarget =
                  dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
                const meta = SCENE_TYPE_META[item.scene.type];
                const tplMeta = getTemplateMeta(item.scene.type, item.scene.templateId || 1);
                const trackColor = SCENE_TRACK_COLOR[item.scene.type];

                return (
                  <div
                    key={item.scene.id}
                    draggable
                    onDragStart={() => setDragIndex(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverIndex !== idx) setDragOverIndex(idx);
                    }}
                    onDragLeave={() => {
                      if (dragOverIndex === idx) setDragOverIndex(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (dragIndex !== null && dragIndex !== idx) {
                        onReorderScene(dragIndex, idx);
                      }
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onDragEnd={() => {
                      setDragIndex(null);
                      setDragOverIndex(null);
                    }}
                    onClick={() => onSelectScene(item.scene, item.start)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectScene(item.scene, item.start);
                      }
                    }}
                    className={`group relative shrink-0 w-44 sm:w-48 rounded-lg flex flex-col justify-between overflow-hidden cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-[#16222B] ring-2 ring-[#06B6D4] z-10'
                        : isCurrent
                          ? 'bg-[#151820] border border-[#3E4656]'
                          : 'bg-[#13161C] border border-[#222732] hover:border-[#3A4252]'
                    } ${isDragTarget ? 'ring-2 ring-[#22D3EE]' : ''} ${
                      dragIndex === idx ? 'opacity-50' : ''
                    }`}
                  >
                    {/* Soft CapCut-style Left/Right Trim Handle Bars on Selected Clip */}
                    {isSelected && (
                      <>
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-0 left-0 w-1.5 bg-[#06B6D4] flex items-center justify-center"
                        >
                          <span className="w-0.5 h-5 rounded-full bg-[#051014]/70" />
                        </span>
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-0 right-0 w-1.5 bg-[#06B6D4] flex items-center justify-center"
                        >
                          <span className="w-0.5 h-5 rounded-full bg-[#051014]/70" />
                        </span>
                      </>
                    )}

                    {/* Top Scene Color Stripe */}
                    <div
                      className="h-1 w-full shrink-0"
                      style={{ backgroundColor: trackColor }}
                    />

                    {/* Clip Info */}
                    <div className={`px-2.5 pt-1 min-w-0 flex-1 ${isSelected ? 'px-3.5' : ''}`}>
                      <div className="flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1 min-w-0">
                          <GripVertical
                            className="w-3 h-3 text-[#525A6A] shrink-0 hidden sm:block"
                            aria-hidden="true"
                          />
                          <span className="text-[10px] font-mono font-semibold tabular-nums text-[#8A92A2]">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="text-[10px] font-medium text-[#C8CDD6] truncate">
                            {meta.shortLabel}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono tabular-nums text-[#8A92A2] shrink-0">
                          {item.scene.duration}s
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-[#F2F4F7] truncate">
                        {item.scene.title || meta.label}
                      </div>
                    </div>

                    {/* Quick Clip Actions */}
                    <div
                      className={`px-1.5 pb-1 flex items-center justify-between gap-0.5 ${
                        isSelected ? 'px-2.5' : ''
                      }`}
                      onClick={(e) => e.stopPropagation()}
                      title={tplMeta.name}
                    >
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => onMoveScene(item.scene.id, -1)}
                          aria-label="Sola Taşı"
                          className="w-6 h-6 rounded inline-flex items-center justify-center text-[#8A92A2] hover:text-white hover:bg-white/10 disabled:opacity-25 cursor-pointer"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === timings.length - 1}
                          onClick={() => onMoveScene(item.scene.id, 1)}
                          aria-label="Sağa Taşı"
                          className="w-6 h-6 rounded inline-flex items-center justify-center text-[#8A92A2] hover:text-white hover:bg-white/10 disabled:opacity-25 cursor-pointer"
                        >
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex items-center gap-0.5">
                        {item.scene.type === 'media' && onOpenQuickMediaMenu && (
                          <button
                            type="button"
                            onClick={() => onOpenQuickMediaMenu(item.scene as MediaScene, 0)}
                            aria-label="Medya Değiştir"
                            title="Medya Değiştir"
                            className="w-6 h-6 rounded inline-flex items-center justify-center text-[#22D3EE] hover:text-white hover:bg-[#06B6D4]/20 cursor-pointer"
                          >
                            <ImagePlus className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onDuplicateScene(item.scene.id)}
                          aria-label="Sahneyi Çoğalt"
                          className="w-6 h-6 rounded inline-flex items-center justify-center text-[#8A92A2] hover:text-white hover:bg-white/10 cursor-pointer"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteScene(item.scene.id)}
                          aria-label="Sahneyi Sil"
                          className="w-6 h-6 rounded inline-flex items-center justify-center text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#EF4444]/15 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* A1: Speech Audio Lane */}
          <div className="relative h-7 border-b border-[#1A1D24] bg-[#090B0E] px-2 flex items-center">
            {speechClipCount > 0 ? (
              <div className="w-full h-5 rounded bg-[#10B981]/20 border border-[#10B981]/45 px-2 flex items-center justify-between text-[10px] font-medium text-[#6EE7B7]">
                <span className="truncate">Konuşma Sesi · {speechClipCount} parça</span>
                <span className="font-mono tabular-nums shrink-0">{formatTime(safeTotal)}</span>
              </div>
            ) : (
              <span className="text-[10px] text-[#4E5666] px-1">Konuşma kanalı boş</span>
            )}
          </div>

          {/* A2: Background Music Lane */}
          <div className="relative h-7 border-b border-[#1A1D24] bg-[#090B0E] px-2 flex items-center">
            {hasBgMusic ? (
              <div className="w-full h-5 rounded bg-[#F59E0B]/18 border border-[#F59E0B]/45 px-2 flex items-center justify-between text-[10px] font-medium text-[#FCD34D]">
                <span className="truncate">Arka Plan Müziği · Otomatik Kısma</span>
                <span className="font-mono tabular-nums shrink-0">Açık</span>
              </div>
            ) : (
              <span className="text-[10px] text-[#4E5666] px-1">Müzik kanalı boş</span>
            )}
          </div>

          {/* T1: Subtitle Lane */}
          <div className="relative h-7 bg-[#090B0E] px-2 flex items-center">
            {subtitleCount > 0 ? (
              <div className="w-full h-5 rounded bg-[#A855F7]/18 border border-[#A855F7]/45 px-2 flex items-center justify-between text-[10px] font-medium text-[#E9D5FF]">
                <span className="truncate">Altyazı · {subtitleCount} blok</span>
                <span className="font-mono tabular-nums shrink-0">Senkron</span>
              </div>
            ) : (
              <span className="text-[10px] text-[#4E5666] px-1">Altyazı kanalı boş</span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
