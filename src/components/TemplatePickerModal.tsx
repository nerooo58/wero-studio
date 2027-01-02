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

const CATEGORIES: SceneType[] = ['title', 'media', 'cards', 'list', 'stat', 'chart', 'cta'];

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
            <h3 className="font-display text-xs font-bold tracking-wide text-[#CBD5E1]">
              {title}
            </h3>
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums bg-white/[0.06] text-[#98A0AF]">
              {items.length}
            </span>
          </div>
          {subtitle && (
            <p className="mt-0.5 text-[11px] text-[#7D889E]">{subtitle}</p>
          )}
        </div>
        {isNewSection && (
          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide bg-[#06B6D4]/15 text-[#22D3EE] border border-[#06B6D4]/30 shrink-0">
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
              className={`group p-2.5 rounded-xl border text-left flex flex-col transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4] ${
                isSelected
                  ? 'bg-[#112026] border-[#06B6D4] ring-1 ring-[#06B6D4]/45'
                  : 'bg-[#13161C] border-[#1E222B] hover:border-[#06B6D4]/55 hover:bg-[#1B1F27]'
              }`}
            >
              <TemplateThumbnail type={currentType} id={tpl.id} active={isSelected} />
              <div className="mt-2.5 flex items-center justify-between gap-1 min-w-0">
                <span
                  className={`text-[11px] font-mono font-semibold tabular-nums shrink-0 ${
                    isSelected ? 'text-[#22D3EE]' : 'text-[#68738A]'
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
                    <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#06B6D4]/15 text-[#22D3EE]">
                      YENİ
                    </span>
                  )}
                  {isSelected && (
                    <span className="w-4 h-4 rounded-full bg-[#06B6D4] inline-flex items-center justify-center">
                      <Check className="w-2.5 h-2.5 text-white" />
                    </span>
                  )}
                </div>
              </div>
              <div
                className={`mt-1 text-xs font-semibold leading-snug truncate ${
                  isSelected ? 'text-[#F2F4F7]' : 'text-[#DCE2EE]'
                }`}
              >
                {tpl.name}
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[#8A92A2] line-clamp-2">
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
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="template-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#0D0F13] border border-[#1E222B] shadow-[0_32px_88px_rgba(0,0,0,0.8)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E222B] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="template-modal-title"
              className="font-display text-base sm:text-lg font-bold text-[#F2F4F7] truncate"
            >
              {isChangeMode ? categoryMeta.label : 'Sahne Ekle'}
            </h2>
            <p className="mt-0.5 text-xs text-[#8A92A2] truncate">
              {isChangeMode
                ? `Alt sekme seçerek ${allTemplates.length} şablon arasından hızlıca bulun`
                : `Kategori ve alt sekme seçerek ${allTemplates.length} şablondan birine dokunun`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-11 h-11 inline-flex items-center justify-center rounded-xl text-[#8A92A2] hover:text-white hover:bg-[#1B1F27] shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Main Category Pill Tabs (add mode) */}
        {!isChangeMode && (
          <div className="px-4 sm:px-5 py-3 border-b border-[#1E222B] bg-[#08090B] overflow-x-auto no-scrollbar shrink-0">
            <div className="flex items-center gap-2 min-w-max">
              {CATEGORIES.map((type) => {
                const active = activeType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleSelectType(type)}
                    className={`min-h-[40px] px-4 rounded-full text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 border ${
                      active
                        ? 'bg-[#06B6D4] text-[#051014] border-[#06B6D4]'
                        : 'bg-[#13161C] text-[#98A0AF] hover:text-[#F2F4F7] hover:bg-[#1B1F27] border-[#1E222B]'
                    }`}
                  >
                    <span>{SCENE_TYPE_META[type].shortLabel}</span>
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full ${
                        active ? 'bg-white/20 text-white' : 'bg-white/[0.06] text-[#8A92A2]'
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

        {/* Sub-category Pill Filter Tabs */}
        <div className="px-4 sm:px-5 py-2.5 border-b border-[#1E222B] bg-[#08090B] overflow-x-auto no-scrollbar shrink-0">
          <div className="flex items-center gap-1.5 min-w-max">
            {subCategories.map((sub) => {
              const active = safeSubId === sub.id;
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => handleSelectSub(sub.id)}
                  title={sub.description}
                  className={`min-h-[36px] px-3.5 rounded-full text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 border ${
                    active
                      ? 'bg-[#112026] text-[#67E8F9] border-[#06B6D4]'
                      : 'bg-[#13161C] text-[#98A0AF] border-[#1E222B] hover:text-[#E2E8F0] hover:bg-[#1B1F27] hover:border-[#343B4A]'
                  }`}
                >
                  <span>{sub.label}</span>
                  <span
                    className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-full ${
                      active ? 'bg-[#06B6D4]/30 text-[#CFFAFE]' : 'bg-white/[0.06] text-[#8A92A2]'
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
              {gamingTemplates.length > 0 &&
                renderSection(
                  'Oyun & İçerik Şablonları (11–20)',
                  gamingTemplates,
                  proTemplates.length === 0 && studioTemplates.length === 0
                )}
              {classicTemplates.length > 0 &&
                renderSection(
                  currentType === 'chart' ? 'Animasyonlu Veri Grafikleri (01–04)' : 'Klasik Şablonlar (01–10)',
                  classicTemplates,
                  false
                )}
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
