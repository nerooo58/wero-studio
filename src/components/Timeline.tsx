import { useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  GripVertical,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { AIDiagnosticSummary } from '../aiDirector/types';
import { Scene, SceneTiming, SceneType } from '../types';
import { SCENE_TYPE_META } from '../presets';
import { formatTime } from '../engine/easing';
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
}

const CATEGORY_COLORS: Record<SceneType, string> = {
  title: 'bg-[#3B82F6]',
  media: 'bg-[#10B981]',
  cards: 'bg-[#F59E0B]',
  list: 'bg-[#8B5CF6]',
  stat: 'bg-[#06B6D4]',
  cta: 'bg-[#F43F5E]',
};

function formatSummaryClock(sec: number): string {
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
}: TimelineProps) {
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [summaryOpen, setSummaryOpen] = useState(false);

  return (
    <section
      aria-label="Sahne Zaman Çizelgesi"
      className="shrink-0 lg:border-t border-white/[0.08] bg-[#11141B] px-3 sm:px-5 py-3.5"
    >
      <div className="flex items-center justify-between gap-2.5 mb-3">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="text-sm font-bold text-[#F4F6FA] whitespace-nowrap">
            Zaman Çizelgesi
          </span>
          <span className="px-2 py-0.5 rounded-full bg-[#1B212E] text-[11px] font-mono tabular-nums text-[#9AA5BA] whitespace-nowrap">
            {timings.length} sahne
          </span>
          {aiDiagnosticSummary && (
            <button
              type="button"
              onClick={() => setSummaryOpen((v) => !v)}
              aria-expanded={summaryOpen}
              className="inline-flex items-center gap-1.5 min-h-[28px] px-2.5 py-1 rounded-lg border border-[#3B82F6]/30 bg-[#172133] hover:bg-[#1E2B42] text-[11px] font-semibold text-[#93C5FD] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3 h-3 text-[#60A5FA]" />
              <span>AI Kurgu Özeti</span>
              {summaryOpen ? (
                <ChevronUp className="w-3 h-3" />
              ) : (
                <ChevronDown className="w-3 h-3" />
              )}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenAddModal}
          className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-xs font-semibold text-white shadow-[0_2px_10px_rgba(59,130,246,0.28)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Sahne Ekle</span>
        </button>
      </div>

      {summaryOpen && aiDiagnosticSummary && (
        <div className="mb-3 rounded-xl border border-white/[0.1] bg-[#0B0E14] p-3 max-h-[220px] overflow-y-auto space-y-2.5">
          {aiDiagnosticSummary.mediaTags.length > 0 && (
            <div>
              <div className="text-[11px] font-semibold text-[#9AA5BA] mb-1.5">
                Medya &amp; Kesit Görsel Etiketleri ({aiDiagnosticSummary.mediaTags.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {aiDiagnosticSummary.mediaTags.map((m, i) => (
                  <div
                    key={`${m.mediaId}-${i}`}
                    title={m.summary}
                    className="px-2 py-1 rounded-lg bg-[#141923] border border-white/[0.07] text-[11px] text-[#E2E8F0] max-w-full"
                  >
                    <span className="font-semibold text-[#60A5FA]">{m.contentTag}</span>
                    <span className="text-[#64748B] mx-1">·</span>
                    <span className="text-[#CBD5E1]">{m.displayName}</span>
                    {m.summary && (
                      <span className="text-[#94A3B8]"> — {m.summary}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {aiDiagnosticSummary.scenes.length > 0 && (
            <div>
              <div className="text-[11px] font-semibold text-[#9AA5BA] mb-1.5">
                Sahne Konuşma &amp; Görsel Seçim Nedenleri ({aiDiagnosticSummary.scenes.length})
              </div>
              <div className="space-y-1">
                {aiDiagnosticSummary.scenes.map((sc) => {
                  const targetTiming = timings[sc.sceneIndex];
                  return (
                    <button
                      key={`diag-scene-${sc.sceneIndex}`}
                      type="button"
                      onClick={() => {
                        if (targetTiming) {
                          onSelectScene(targetTiming.scene, targetTiming.start);
                        }
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg bg-[#131822] hover:bg-[#1A2130] border border-white/[0.06] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2 text-[11px]">
                        <span className="font-mono text-[#60A5FA] shrink-0">
                          {formatSummaryClock(sc.startSec)}–{formatSummaryClock(sc.endSec)}
                        </span>
                        <span className="font-semibold text-[#F4F6FA] truncate">
                          Sahne {sc.sceneIndex + 1}: {sc.title}
                        </span>
                        {sc.isSilentGameplay && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold shrink-0">
                            Sessiz Aksiyon
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#9AA5BA] mt-0.5">
                        <span className="text-[#CBD5E1]">Konuşma:</span> {sc.speechSummary || 'Konuşmasız sahne'}
                        <span className="text-[#64748B] mx-1.5">|</span>
                        <span className="text-[#CBD5E1]">Seçim:</span> {sc.selectionReason}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {timings.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#0D1016] px-5 py-7 flex flex-col sm:flex-row items-center justify-center gap-3 text-center">
          <span className="text-sm text-[#9AA5BA]">
            Henüz sahne eklenmedi
          </span>
          <button
            type="button"
            onClick={onOpenAddModal}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl bg-[#1C2332] hover:bg-[#252E42] border border-white/[0.1] text-xs font-semibold text-[#F4F6FA] transition-colors whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#60A5FA]" />
            <span>Sahne Ekle</span>
          </button>
        </div>
      ) : (
        <div className="flex items-stretch gap-3 overflow-x-auto pb-1.5">
          {timings.map((item, idx) => {
            const isSelected = item.scene.id === selectedSceneId;
            const isCurrent = item.scene.id === activeSceneId;
            const isDragTarget = dragOverIndex === idx && dragIndex !== null && dragIndex !== idx;
            const meta = SCENE_TYPE_META[item.scene.type];
            const tplMeta = getTemplateMeta(item.scene.type, item.scene.templateId || 1);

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
                className={`group shrink-0 w-52 rounded-xl border transition-all flex flex-col justify-between overflow-hidden cursor-pointer ${
                  isSelected
                    ? 'bg-[#192234] border-[#3B82F6] ring-1 ring-[#3B82F6]/35'
                    : isCurrent
                    ? 'bg-[#171D29] border-white/[0.18]'
                    : 'bg-[#171B24] border-white/[0.08] hover:border-white/[0.18]'
                } ${isDragTarget ? 'ring-2 ring-[#3B82F6] scale-[1.02]' : ''} ${
                  dragIndex === idx ? 'opacity-50' : ''
                }`}
                onClick={() => onSelectScene(item.scene, item.start)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectScene(item.scene, item.start);
                  }
                }}
              >
                {/* Top category accent bar */}
                <div className={`h-1 w-full ${CATEGORY_COLORS[item.scene.type]}`} />

                <div className="p-3 pb-2 flex-1 flex flex-col justify-between gap-2.5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <GripVertical
                          className="w-3.5 h-3.5 text-[#586278] group-hover:text-[#9AA5BA] shrink-0 hidden sm:block"
                          aria-hidden="true"
                        />
                        <span className="text-[11px] font-mono font-semibold tabular-nums text-[#8792A8]">
                          {String(idx + 1).padStart(2, '0')}
                        </span>
                        <span className="text-[11px] font-medium text-[#B4BDD0] truncate">
                          {meta.shortLabel}
                        </span>
                      </div>
                      <span className="px-1.5 py-0.5 rounded-md bg-[#0B0D12]/80 text-[10px] font-mono tabular-nums text-[#CBD5E1] shrink-0">
                        {item.scene.duration} sn
                      </span>
                    </div>

                    <div className="mt-2 text-sm font-semibold text-[#F4F6FA] truncate">
                      {item.scene.title || meta.label}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#78839B] truncate">
                      {formatTime(item.start)}–{formatTime(item.end)} · {tplMeta.name}
                    </div>
                  </div>

                  {/* Controls row: Reorder on left, Copy + Delete separated on right */}
                  <div
                    className="pt-2 border-t border-white/[0.06] flex items-center justify-between gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => onMoveScene(item.scene.id, -1)}
                        title="Sola Taşı"
                        aria-label="Sola Taşı"
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg bg-[#0F131A] text-[#9AA5BA] hover:text-white hover:bg-[#222A3B] disabled:opacity-25 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === timings.length - 1}
                        onClick={() => onMoveScene(item.scene.id, 1)}
                        title="Sağa Taşı"
                        aria-label="Sağa Taşı"
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg bg-[#0F131A] text-[#9AA5BA] hover:text-white hover:bg-[#222A3B] disabled:opacity-25 disabled:cursor-not-allowed transition-colors cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onDuplicateScene(item.scene.id)}
                        title="Çoğalt"
                        aria-label="Sahneyi Çoğalt"
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#9AA5BA] hover:text-white hover:bg-[#222A3B] transition-colors cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteScene(item.scene.id)}
                        title="Sil"
                        aria-label="Sahneyi Sil"
                        className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#2D1B20] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
