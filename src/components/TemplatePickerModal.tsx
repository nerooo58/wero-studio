import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import { SceneType } from '../types';
import { SCENE_TYPE_META } from '../presets';
import { TEMPLATE_CATALOG, TemplateMeta } from '../scenes/templates/catalog';
import {
  filterTemplatesBySubCategory,
  getSubCategoriesForType,
} from '../scenes/templates/subCategories';
import { getMediaSlotCount } from '../scenes/mediaSlots';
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
  const [activeSub, setActiveSub] = useState<string>('all');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!state.open) return;
    if (state.mode === 'add') {
      setActiveType(state.initialType ?? 'title');
    } else {
      setActiveType(state.sceneType);
    }
    setActiveSub('all');
  }, [state]);

  useEffect(() => {
    if (!state.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [state.open, onClose]);

  const isChangeMode = state.open && state.mode === 'change';
  const currentType: SceneType = state.open
    ? state.mode === 'change'
      ? state.sceneType
      : activeType
    : 'title';

  const subCategories = useMemo(
    () => getSubCategoriesForType(currentType),
    [currentType]
  );

  const safeSubId = subCategories.some((s) => s.id === activeSub) ? activeSub : 'all';
  const activeSubMeta = subCategories.find((s) => s.id === safeSubId) ?? subCategories[0];

  const allTemplates = TEMPLATE_CATALOG[currentType];
  const filteredTemplates = useMemo(
    () => filterTemplatesBySubCategory(currentType, safeSubId),
    [currentType, safeSubId]
  );

  const hasStudioGroup = allTemplates.some((t) => t.group === 'studio');
  const hasProGroup = allTemplates.some((t) => t.group === 'pro');
  const isNewTemplate = (tpl: TemplateMeta) =>
    hasStudioGroup
      ? tpl.group === 'studio'
      : hasProGroup
        ? tpl.group === 'pro'
        : tpl.group === 'gaming';

  const handleSelectType = (type: SceneType) => {
    setActiveType(type);
    setActiveSub('all');
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  const handleSelectSub = (subId: string) => {
    setActiveSub(subId);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  };

  if (!state.open) return null;

  const classicTemplates = allTemplates.filter((t) => t.group === 'classic');
  const gamingTemplates = allTemplates.filter((t) => t.group === 'gaming');
  const proTemplates = allTemplates.filter((t) => t.group === 'pro');
  const studioTemplates = allTemplates.filter((t) => t.group === 'studio');
  const categoryMeta = SCENE_TYPE_META[currentType];

  const renderSection = (
    title: string,
    items: TemplateMeta[],
    isNewSection: boolean,
    subtitle?: string
  ) => (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#9AA5BA]">
              {title}
            </h3>
            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold tabular-nums bg-white/[0.06] text-[#B8C2D6]">
              {items.length}
            </span>
          </div>
          {subtitle && (
            <p className="mt-0.5 text-[11px] text-[#7D889E]">{subtitle}</p>
          )}
        </div>
        {isNewSection && (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide bg-[#3B82F6]/15 text-[#60A5FA] border border-[#3B82F6]/30 shrink-0">
            10 YENİ ŞABLON
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5 sm:gap-3">
        {items.map((tpl) => {
          const isSelected = isChangeMode && tpl.id === state.currentTemplateId;
          const slotCount = currentType === 'media' ? getMediaSlotCount(tpl.id) : 1;
          const showNewBadge = (isNewSection || (safeSubId !== 'all' && isNewTemplate(tpl))) && !isSelected && slotCount <= 1;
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
              className={`group p-2.5 rounded-xl border text-left flex flex-col transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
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
                <div className="flex items-center gap-1 shrink-0">
                  {slotCount > 1 && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#10B981]/15 text-[#6EE7B7]">
                      {slotCount} Medya
                    </span>
                  )}
                  {showNewBadge && (
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#3B82F6]/15 text-[#60A5FA]">
                      YENİ
                    </span>
                  )}
                  {isSelected && (
                    <span className="w-4 h-4 rounded-full bg-[#3B82F6] inline-flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 text-white" />
                    </span>
                  )}
                </div>
              </div>
              <div
                className={`mt-1 text-xs font-semibold leading-snug truncate ${
                  isSelected ? 'text-[#F4F6FA]' : 'text-[#DCE2EE]'
                }`}
              >
                {tpl.name}
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[#8792A8] line-clamp-2">
                {tpl.shortDesc}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#11141B] border border-white/[0.1] shadow-[0_32px_88px_rgba(0,0,0,0.75)] overflow-hidden"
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
                ? `Alt sekme seçerek ${allTemplates.length} şablon arasından hızlıca bulun`
                : `Kategori ve alt sekme seçerek ${allTemplates.length} şablondan birine dokunun`}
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

        {/* Main Category Tabs (add mode) */}
        {!isChangeMode && (
          <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] bg-[#0D1016] overflow-x-auto shrink-0">
            <div className="flex items-center gap-2 min-w-max">
              {CATEGORIES.map((type) => {
                const active = activeType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleSelectType(type)}
                    className={`min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
                      active
                        ? 'bg-[#3B82F6] text-white shadow-[0_2px_10px_rgba(59,130,246,0.3)]'
                        : 'bg-[#171B24] text-[#9AA5BA] hover:text-[#F4F6FA] hover:bg-[#1F2532] border border-white/[0.06]'
                    }`}
                  >
                    <span>{SCENE_TYPE_META[type].shortLabel}</span>
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-md ${
                        active ? 'bg-white/20 text-white' : 'bg-white/[0.06] text-[#7D889E]'
                      }`}
                    >
                      {TEMPLATE_CATALOG[type].length}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Sub-category Filter Tabs (always visible for quick filtering) */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-white/[0.07] bg-[#131720] overflow-x-auto shrink-0">
          <div className="flex items-center gap-1.5 min-w-max">
            {subCategories.map((sub) => {
              const active = safeSubId === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => handleSelectSub(sub.id)}
                  title={sub.description}
                  className={`min-h-[34px] px-3 rounded-lg text-[11px] sm:text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 border ${
                    active
                      ? 'bg-[#3B82F6]/18 text-[#93C5FD] border-[#3B82F6]/60 shadow-[inset_0_0_0_1px_rgba(59,130,246,0.18)]'
                      : 'bg-[#181D28] text-[#9AA5BA] border-white/[0.06] hover:text-[#E2E8F0] hover:bg-[#1F2635] hover:border-white/[0.14]'
                  }`}
                >
                  <span>{sub.label}</span>
                  <span
                    className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded ${
                      active ? 'bg-[#3B82F6]/30 text-[#DBEAFE]' : 'bg-white/[0.05] text-[#6F7B91]'
                    }`}
                  >
                    {sub.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Template Grid (grouped on 'Tümü', flat focused grid on specific sub-tab) */}
        <div ref={scrollRef} className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0 space-y-6">
          {safeSubId === 'all' ? (
            <>
              {studioTemplates.length > 0 &&
                renderSection(
                  currentType === 'media'
                    ? 'Stüdyo Özel Çoklu Medya Sahneleri (31–40)'
                    : currentType === 'cards'
                      ? 'Stüdyo Özel Çoklu Kartlar (31–40)'
                      : currentType === 'list'
                        ? 'Stüdyo Özel Çoklu Listeler (31–40)'
                        : currentType === 'stat'
                          ? 'Stüdyo Özel Çoklu İstatistik (31–40)'
                          : 'Stüdyo Özel Çoklu Alanlı Açılışlar (31–40)',
                  studioTemplates,
                  true
                )}
              {proTemplates.length > 0 &&
                renderSection(
                  currentType === 'media'
                    ? 'Çoklu Medya & Yazı Alanlı Pro Sahneler (21–30)'
                    : currentType === 'cards'
                      ? 'Çoklu Yazı Alanlı Pro Kartlar (21–30)'
                      : currentType === 'list'
                        ? 'Çoklu Yazı Alanlı Pro Listeler (21–30)'
                        : currentType === 'stat'
                          ? 'Çoklu Yazı Alanlı Pro İstatistik (21–30)'
                          : 'Çoklu Yazı Alanlı Pro Açılışlar (21–30)',
                  proTemplates,
                  studioTemplates.length === 0
                )}
              {renderSection(
                'Oyun & İçerik Şablonları (11–20)',
                gamingTemplates,
                proTemplates.length === 0 && studioTemplates.length === 0
              )}
              {renderSection('Klasik Şablonlar (01–10)', classicTemplates, false)}
            </>
          ) : (
            renderSection(
              activeSubMeta.label,
              filteredTemplates,
              false,
              activeSubMeta.description
            )
          )}
        </div>
      </div>
    </div>
  );
}
