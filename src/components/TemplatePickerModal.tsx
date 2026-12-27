import { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { SceneType } from '../types';
import { SCENE_TYPE_META } from '../presets';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import { TemplateThumbnail } from './TemplatePicker';

const CATEGORIES: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'cta'];

export type TemplatePickerModalMode =
  | { open: false }
  | { open: true; mode: 'add'; initialType?: SceneType }
  | { open: true; mode: 'change'; sceneType: SceneType; currentTemplateId: number };

interface TemplatePickerModalProps {
  state: TemplatePickerModalMode;
  onClose: () => void;
  onAddScene: (type: SceneType, templateId: number) => void;
  onChangeTemplate: (templateId: number) => void;
}

export function TemplatePickerModal({
  state,
  onClose,
  onAddScene,
  onChangeTemplate,
}: TemplatePickerModalProps) {
  const [activeType, setActiveType] = useState<SceneType>('title');

  useEffect(() => {
    if (!state.open) return;
    if (state.mode === 'add') {
      setActiveType(state.initialType ?? 'title');
    } else {
      setActiveType(state.sceneType);
    }
  }, [state]);

  useEffect(() => {
    if (!state.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.open, onClose]);

  if (!state.open) return null;

  const isChangeMode = state.mode === 'change';
  const currentType = isChangeMode ? state.sceneType : activeType;
  const templates = TEMPLATE_CATALOG[currentType];
  const categoryMeta = SCENE_TYPE_META[currentType];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#11141B] border border-white/[0.1] shadow-[0_32px_88px_rgba(0,0,0,0.75)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="template-modal-title"
              className="text-base sm:text-lg font-bold text-[#F4F6FA] truncate"
            >
              {isChangeMode ? categoryMeta.label : 'Sahne Ekle'}
            </h2>
            <p className="mt-0.5 text-xs text-[#8792A8] truncate">
              {isChangeMode
                ? 'Bu sahne için 10 şablondan birini seçin'
                : 'Kategori seçip şablona dokunarak sahneyi ekleyin'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#8792A8] hover:text-white hover:bg-[#1E2431] shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Category Tabs (add mode) */}
        {!isChangeMode && (
          <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] bg-[#0D1016] overflow-x-auto shrink-0">
            <div className="flex items-center gap-2 min-w-max">
              {CATEGORIES.map((type) => {
                const active = activeType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setActiveType(type)}
                    className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-[#3B82F6] text-white shadow-[0_2px_10px_rgba(59,130,246,0.3)]'
                        : 'bg-[#171B24] text-[#9AA5BA] hover:text-[#F4F6FA] hover:bg-[#1F2532] border border-white/[0.06]'
                    }`}
                  >
                    {SCENE_TYPE_META[type].shortLabel}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 10 Template Grid */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0">
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
            {templates.map((tpl) => {
              const isSelected = isChangeMode && tpl.id === state.currentTemplateId;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    if (isChangeMode) {
                      onChangeTemplate(tpl.id);
                    } else {
                      onAddScene(currentType, tpl.id);
                    }
                    onClose();
                  }}
                  title={tpl.shortDesc}
                  className={`group p-2.5 rounded-xl border text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                    isSelected
                      ? 'bg-[#1A2438] border-[#3B82F6] ring-1 ring-[#3B82F6]/35'
                      : 'bg-[#171B24] border-white/[0.08] hover:border-[#3B82F6]/60 hover:bg-[#1C2230]'
                  }`}
                >
                  <TemplateThumbnail type={currentType} id={tpl.id} active={isSelected} />
                  <div className="mt-2.5 flex items-center justify-between gap-1 min-w-0">
                    <span
                      className={`text-[11px] font-mono font-semibold tabular-nums shrink-0 ${
                        isSelected ? 'text-[#60A5FA]' : 'text-[#68738A]'
                      }`}
                    >
                      {String(tpl.id).padStart(2, '0')}
                    </span>
                    {isSelected && (
                      <span className="w-4 h-4 rounded-full bg-[#3B82F6] inline-flex items-center justify-center shrink-0">
                        <Check className="w-2.5 h-2.5 text-white" />
                      </span>
                    )}
                  </div>
                  <div
                    className={`mt-1 text-xs font-semibold leading-snug truncate ${
                      isSelected ? 'text-[#F4F6FA]' : 'text-[#DCE2EE]'
                    }`}
                  >
                    {tpl.name}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
