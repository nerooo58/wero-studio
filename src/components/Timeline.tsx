import { useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Plus,
  Trash2,
} from 'lucide-react';
import { Scene, SceneTiming, SceneType } from '../types';
import { SCENE_TYPE_META } from '../presets';
import { formatTime } from '../engine/easing';
import { getTemplateMeta } from '../scenes/templates/catalog';

interface TimelineProps {
  timings: SceneTiming[];
  selectedSceneId: string;
  activeSceneId: string | null;
  onSelectScene: (scene: Scene, startTime: number) => void;
  onAddScene: (type: SceneType) => void;
  onDuplicateScene: (sceneId: string) => void;
  onDeleteScene: (sceneId: string) => void;
  onMoveScene: (sceneId: string, direction: -1 | 1) => void;
}

const SCENE_TYPES: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta'];

export function Timeline({
  timings,
  selectedSceneId,
  activeSceneId,
  onSelectScene,
  onAddScene,
  onDuplicateScene,
  onDeleteScene,
  onMoveScene,
}: TimelineProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <section
      aria-label="Sahne Zaman Çizelgesi"
      className="shrink-0 border-t border-[#252A34] bg-[#14171E] px-4 lg:px-5 py-3"
    >
      <div className="flex items-center justify-between gap-3 mb-2.5">
        <div className="flex items-center gap-2 text-xs text-[#94A0B4]">
          <span className="font-semibold text-[#E2E8F0]">Zaman Çizelgesi</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{timings.length} sahne</span>
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#222834] hover:bg-[#2C3444] text-xs font-semibold text-[#F3F6FA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Sahne Ekle</span>
          </button>

          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute right-0 bottom-10 z-40 w-64 rounded-lg bg-[#1A1F28] border border-[#2D3442] shadow-[0_18px_48px_rgba(0,0,0,0.6)] p-1.5">
                {SCENE_TYPES.map((type) => {
                  const meta = SCENE_TYPE_META[type];
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        onAddScene(type);
                        setMenuOpen(false);
                      }}
                      className="w-full text-left px-3 py-2 rounded-md hover:bg-[#262D3B] transition-colors cursor-pointer"
                    >
                      <div className="text-sm font-medium text-[#F3F6FA]">{meta.label}</div>
                      <div className="text-xs text-[#8C98AB] leading-snug">{meta.description}</div>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Horizontal scrollable scene cards */}
      <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1">
        {timings.map((item, idx) => {
          const isSelected = item.scene.id === selectedSceneId;
          const isCurrent = item.scene.id === activeSceneId;
          const meta = SCENE_TYPE_META[item.scene.type];

          return (
            <div
              key={item.scene.id}
              className={`group shrink-0 w-44 rounded-lg border transition-colors flex flex-col justify-between p-2.5 cursor-pointer ${
                isSelected
                  ? 'bg-[#1D2432] border-[#3B82F6]'
                  : isCurrent
                  ? 'bg-[#1A202B] border-[#3B4659]'
                  : 'bg-[#181C24] border-[#252B36] hover:border-[#394252]'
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
              <div>
                <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums text-[#8C98AB]">
                  <span>
                    {String(idx + 1).padStart(2, '0')} · {meta.shortLabel}
                  </span>
                  <span>{item.scene.duration} sn</span>
                </div>
                <div className="mt-1 text-xs font-semibold text-[#F1F3F7] truncate">
                  {item.scene.title || meta.label}
                </div>
                <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#6B7689] truncate">
                  {formatTime(item.start)}–{formatTime(item.end)} · #{item.scene.templateId || 1}{' '}
                  {getTemplateMeta(item.scene.type, item.scene.templateId || 1).name}
                </div>
              </div>

              <div
                className="mt-2 pt-2 border-t border-[#262C38] flex items-center justify-between gap-1"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => onMoveScene(item.scene.id, -1)}
                    title="Sola Taşı"
                    aria-label="Sola Taşı"
                    className="w-7 h-7 inline-flex items-center justify-center rounded text-[#8C98AB] hover:text-white hover:bg-[#262E3D] disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === timings.length - 1}
                    onClick={() => onMoveScene(item.scene.id, 1)}
                    title="Sağa Taşı"
                    aria-label="Sağa Taşı"
                    className="w-7 h-7 inline-flex items-center justify-center rounded text-[#8C98AB] hover:text-white hover:bg-[#262E3D] disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => onDuplicateScene(item.scene.id)}
                    title="Çoğalt"
                    aria-label="Sahneyi Çoğalt"
                    className="w-7 h-7 inline-flex items-center justify-center rounded text-[#8C98AB] hover:text-white hover:bg-[#262E3D] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={timings.length <= 1}
                    onClick={() => onDeleteScene(item.scene.id)}
                    title="Sil"
                    aria-label="Sahneyi Sil"
                    className="w-7 h-7 inline-flex items-center justify-center rounded text-[#8C98AB] hover:text-[#F87171] hover:bg-[#2C1F24] disabled:opacity-25 disabled:cursor-not-allowed cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
