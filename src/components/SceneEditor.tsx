import { ReactNode, useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, LayoutGrid, Plus, Trash2, Upload, X } from 'lucide-react';
import {
  BackgroundMotion,
  CardItem,
  ListItem,
  ListStyle,
  MediaFit,
  MediaItem,
  MotionStyle,
  ProjectSettings,
  Scene,
  TextAnimation,
  ThemePalette,
  TransitionDirection,
  TransitionType,
} from '../types';
import { createId, SCENE_TYPE_META, THEME_PALETTES, TRANSITION_LABELS } from '../presets';
import {
  DIRECTIONAL_TRANSITIONS,
  MOTION_STYLE_LABELS,
  TEXT_ANIMATION_LABELS,
  TRANSITION_DIRECTION_LABELS,
} from '../engine/animations';
import { getTemplateMeta } from '../scenes/templates/catalog';
import {
  getMediaSlotCount,
  getMediaSlotLabel,
  getResolvedMediaSlots,
  updateMediaSlot,
} from '../scenes/mediaSlots';
import {
  getTitleFieldValue,
  getTitleTemplateFields,
  isMultiFieldTitleTemplate,
  setTitleFieldValue,
} from '../scenes/titleTemplateFields';
import {
  getMediaFieldValue,
  getMediaTemplateFields,
  isMultiFieldMediaTemplate,
  setMediaFieldValue,
} from '../scenes/mediaTemplateFields';
import {
  getCardsFieldValue,
  getCardsTemplateFields,
  isMultiFieldCardsTemplate,
  setCardsFieldValue,
} from '../scenes/cardsTemplateFields';
import {
  getListFieldValue,
  getListTemplateFields,
  isMultiFieldListTemplate,
  setListFieldValue,
} from '../scenes/listTemplateFields';
import {
  getStatFieldValue,
  getStatTemplateFields,
  isMultiFieldStatTemplate,
  setStatFieldValue,
} from '../scenes/statTemplateFields';
import { StudioSelect } from './StudioSelect';
import {
  buildBackgroundMotionOptions,
  buildTextAnimationOptions,
  buildTransitionOptions,
  buildVisualMediaOptions,
} from './studioSelectOptions';

interface SceneEditorProps {
  scene?: Scene;
  mediaItems: MediaItem[];
  settings: ProjectSettings;
  onChange: (updated: Scene) => void;
  onSettingsChange: (updated: ProjectSettings) => void;
  onOpenMediaTab: () => void;
  onOpenAddSceneModal: () => void;
  onOpenChangeTemplateModal: (scene: Scene) => void;
  onApplyTransitionToAll?: (
    transition: TransitionType,
    transitionDuration: number,
    transitionDirection?: TransitionDirection
  ) => void;
}

const inputCls =
  'w-full min-h-[42px] rounded-xl bg-[#0B0E15] border border-white/[0.1] px-3.5 py-2 text-sm text-[#F4F6FA] placeholder-[#5F6A80] focus:outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20 transition-all';
const labelCls = 'block text-xs font-semibold text-[#9AA5BA] mb-2';

type AccordionKey = 'content' | 'media' | 'timing' | 'motion' | 'style';

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full min-h-[40px] flex items-center justify-between gap-3 py-1 text-left cursor-pointer group"
    >
      <span className="text-sm text-[#E2E8F0] group-hover:text-white transition-colors">
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
          checked ? 'bg-[#3B82F6]' : 'bg-[#252C3A]'
        }`}
      >
        <span
          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}

function AccordionSection({
  title,
  summary,
  isOpen,
  onToggle,
  children,
}: {
  title: string;
  summary?: string;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#151A26] overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full min-h-[50px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#1A2130] transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2 min-w-0 flex-1">
          <span className="text-sm font-semibold text-[#F4F6FA] whitespace-nowrap">
            {title}
          </span>
          {!isOpen && summary && (
            <span className="text-[11px] text-[#78839B] truncate text-right">
              {summary}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#8792A8] shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[#60A5FA]' : ''
          }`}
        />
      </button>

      <div
        className={`grid transition-[grid-template-rows] duration-200 ease-out ${
          isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] space-y-4">
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SceneEditor({
  scene,
  mediaItems,
  settings,
  onChange,
  onSettingsChange,
  onOpenMediaTab,
  onOpenAddSceneModal,
  onOpenChangeTemplateModal,
  onApplyTransitionToAll,
}: SceneEditorProps) {
  const [appliedAllFeedback, setAppliedAllFeedback] = useState(false);
  const [openSections, setOpenSections] = useState<Record<AccordionKey, boolean>>({
    content: false,
    media: false,
    timing: false,
    motion: false,
    style: false,
  });

  const toggleSection = (key: AccordionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const sceneKey = scene ? `${scene.id}-${scene.type}-${scene.templateId || 1}` : '';
  const isProTitleSelected = Boolean(
    scene && scene.type === 'title' && isMultiFieldTitleTemplate(scene.templateId || 1)
  );
  const isProMediaSelected = Boolean(
    scene && scene.type === 'media' && isMultiFieldMediaTemplate(scene.templateId || 1)
  );
  const isProCardsSelected = Boolean(
    scene && scene.type === 'cards' && isMultiFieldCardsTemplate(scene.templateId || 1)
  );
  const isProListSelected = Boolean(
    scene && scene.type === 'list' && isMultiFieldListTemplate(scene.templateId || 1)
  );
  const isProStatSelected = Boolean(
    scene && scene.type === 'stat' && isMultiFieldStatTemplate(scene.templateId || 1)
  );

  useEffect(() => {
    if (isProTitleSelected || isProCardsSelected || isProListSelected || isProStatSelected) {
      setOpenSections((prev) => (prev.content ? prev : { ...prev, content: true }));
    } else if (isProMediaSelected) {
      setOpenSections((prev) =>
        prev.content && prev.media ? prev : { ...prev, content: true, media: true }
      );
    }
  }, [sceneKey, isProTitleSelected, isProMediaSelected, isProCardsSelected, isProListSelected, isProStatSelected]);

  if (!scene) {
    return (
      <div className="p-6">
        <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#151A26] p-6 flex flex-col items-center justify-center text-center">
          <p className="text-sm font-semibold text-[#F4F6FA]">
            Henüz sahne eklenmedi
          </p>
          <p className="mt-1 text-xs text-[#8792A8]">
            Düzenlemek için yeni bir sahne ekleyin.
          </p>
          <button
            type="button"
            onClick={onOpenAddSceneModal}
            className="mt-4 inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Sahne Ekle</span>
          </button>
        </div>
      </div>
    );
  }

  const meta = SCENE_TYPE_META[scene.type];
  const tplMeta = getTemplateMeta(scene.type, scene.templateId || 1);
  const visualMedia = mediaItems.filter((m) => m.kind === 'image' || m.kind === 'video');
  const mediaSlotCount = scene.type === 'media' ? getMediaSlotCount(scene.templateId) : 0;
  const mediaSlots = scene.type === 'media' ? getResolvedMediaSlots(scene) : [];
  const filledMediaCount = mediaSlots.filter((sl) =>
    Boolean(sl.mediaId && mediaItems.some((m) => m.id === sl.mediaId))
  ).length;
  const singleAssignedMedia =
    scene.type === 'media' && mediaSlots[0]?.mediaId
      ? mediaItems.find((m) => m.id === mediaSlots[0].mediaId)
      : undefined;
  const mediaAccordionSummary =
    mediaSlotCount > 1
      ? `${filledMediaCount}/${mediaSlotCount} medya seçili`
      : singleAssignedMedia
        ? singleAssignedMedia.name
        : 'Seçilmedi';

  const updateBase = <K extends keyof Scene>(key: K, value: Scene[K]) => {
    onChange({ ...scene, [key]: value });
  };

  const updatePalette = <K extends keyof ThemePalette>(key: K, value: string) => {
    onSettingsChange({
      ...settings,
      palette: {
        ...settings.palette,
        id: 'ozel',
        name: 'Özel Palet',
        [key]: value,
      },
    });
  };

  return (
    <div className="p-4 space-y-3">
      {/* Scene Identity Card + Single-line Template Row */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#151A26] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#F4F6FA] truncate">{meta.label}</h2>
          <span className="px-2 py-0.5 rounded-lg bg-[#0B0E15] text-[11px] font-mono tabular-nums text-[#CBD5E1] shrink-0">
            {scene.duration} sn
          </span>
        </div>

        <div className="flex items-center justify-between gap-2.5 pl-3 pr-2 py-2 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
          <div className="flex items-center gap-2 min-w-0">
            <LayoutGrid className="w-4 h-4 text-[#60A5FA] shrink-0" />
            <span className="text-xs text-[#E2E8F0] truncate">
              <span className="font-mono text-[#60A5FA]">
                {String(tplMeta.id).padStart(2, '0')}
              </span>{' '}
              {tplMeta.name}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenChangeTemplateModal(scene)}
            className="min-h-[38px] px-3.5 rounded-lg bg-[#1D2536] hover:bg-[#273147] text-xs font-semibold text-[#F4F6FA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Değiştir
          </button>
        </div>
      </div>

      {/* Accordion 1: İçerik & Metin */}
      {(() => {
        const titleFields =
          scene.type === 'title' ? getTitleTemplateFields(scene.templateId || 1) : [];
        const mediaFields =
          scene.type === 'media' ? getMediaTemplateFields(scene.templateId || 1) : [];
        const cardsFields =
          scene.type === 'cards' ? getCardsTemplateFields(scene.templateId || 1) : [];
        const listFields =
          scene.type === 'list' ? getListTemplateFields(scene.templateId || 1) : [];
        const statFields =
          scene.type === 'stat' ? getStatTemplateFields(scene.templateId || 1) : [];
        const useCustomTitleFields = scene.type === 'title' && titleFields.length > 0;
        const useCustomMediaFields = scene.type === 'media' && mediaFields.length > 0;
        const useCustomCardsFields = scene.type === 'cards' && cardsFields.length > 0;
        const useCustomListFields = scene.type === 'list' && listFields.length > 0;
        const useCustomStatFields = scene.type === 'stat' && statFields.length > 0;
        const activeFieldCount = useCustomTitleFields
          ? titleFields.length
          : useCustomMediaFields
            ? mediaFields.length
            : useCustomCardsFields
              ? cardsFields.length
              : useCustomListFields
                ? listFields.length
                : useCustomStatFields
                  ? statFields.length
                  : 0;

        return (
          <AccordionSection
            title="İçerik & Metin"
            summary={
              activeFieldCount > 0
                ? `${tplMeta.name} • ${activeFieldCount} yazı alanı`
                : scene.title || 'Başlık ve alt metin'
            }
            isOpen={openSections.content}
            onToggle={() => toggleSection('content')}
          >
            {useCustomTitleFields && scene.type === 'title' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {titleFields.map((field) => {
                  const inputId = `scene-tpl-${scene.templateId}-${field.key}`;
                  const value = getTitleFieldValue(scene, field.key);
                  return (
                    <div
                      key={field.key}
                      className={field.halfWidth ? 'col-span-1' : 'col-span-1 sm:col-span-2'}
                    >
                      <label htmlFor={inputId} className={labelCls}>
                        {field.label}
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={inputId}
                          rows={2}
                          value={value}
                          onChange={(e) =>
                            onChange(setTitleFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} resize-none ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      ) : (
                        <input
                          id={inputId}
                          type="text"
                          value={value}
                          onChange={(e) =>
                            onChange(setTitleFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : useCustomMediaFields && scene.type === 'media' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {mediaFields.map((field) => {
                  const inputId = `scene-media-tpl-${scene.templateId}-${field.key}`;
                  const value = getMediaFieldValue(scene, field.key);
                  return (
                    <div
                      key={field.key}
                      className={field.halfWidth ? 'col-span-1' : 'col-span-1 sm:col-span-2'}
                    >
                      <label htmlFor={inputId} className={labelCls}>
                        {field.label}
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={inputId}
                          rows={2}
                          value={value}
                          onChange={(e) =>
                            onChange(setMediaFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} resize-none ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      ) : (
                        <input
                          id={inputId}
                          type="text"
                          value={value}
                          onChange={(e) =>
                            onChange(setMediaFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : useCustomCardsFields && scene.type === 'cards' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {cardsFields.map((field) => {
                  const inputId = `scene-cards-tpl-${scene.templateId}-${field.key}`;
                  const value = getCardsFieldValue(scene, field.key);
                  return (
                    <div
                      key={field.key}
                      className={field.halfWidth ? 'col-span-1' : 'col-span-1 sm:col-span-2'}
                    >
                      <label htmlFor={inputId} className={labelCls}>
                        {field.label}
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={inputId}
                          rows={2}
                          value={value}
                          onChange={(e) =>
                            onChange(setCardsFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} resize-none ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      ) : (
                        <input
                          id={inputId}
                          type="text"
                          value={value}
                          onChange={(e) =>
                            onChange(setCardsFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : useCustomListFields && scene.type === 'list' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {listFields.map((field) => {
                  const inputId = `scene-list-tpl-${scene.templateId}-${field.key}`;
                  const value = getListFieldValue(scene, field.key);
                  return (
                    <div
                      key={field.key}
                      className={field.halfWidth ? 'col-span-1' : 'col-span-1 sm:col-span-2'}
                    >
                      <label htmlFor={inputId} className={labelCls}>
                        {field.label}
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={inputId}
                          rows={2}
                          value={value}
                          onChange={(e) =>
                            onChange(setListFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} resize-none ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      ) : (
                        <input
                          id={inputId}
                          type="text"
                          value={value}
                          onChange={(e) =>
                            onChange(setListFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : useCustomStatFields && scene.type === 'stat' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {statFields.map((field) => {
                  const inputId = `scene-stat-tpl-${scene.templateId}-${field.key}`;
                  const value = getStatFieldValue(scene, field.key);
                  return (
                    <div
                      key={field.key}
                      className={field.halfWidth ? 'col-span-1' : 'col-span-1 sm:col-span-2'}
                    >
                      <label htmlFor={inputId} className={labelCls}>
                        {field.label}
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={inputId}
                          rows={2}
                          value={value}
                          onChange={(e) =>
                            onChange(setStatFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} resize-none ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      ) : (
                        <input
                          id={inputId}
                          type="text"
                          value={value}
                          onChange={(e) =>
                            onChange(setStatFieldValue(scene, field.key, e.target.value))
                          }
                          placeholder={field.placeholder}
                          className={`${inputCls} ${field.mono ? 'font-mono text-xs' : ''}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <>
                {scene.type === 'title' && (
                  <div>
                    <label htmlFor="scene-kicker" className={labelCls}>
                      Üst Etiket
                    </label>
                    <input
                      id="scene-kicker"
                      type="text"
                      value={scene.kicker}
                      onChange={(e) => onChange({ ...scene, kicker: e.target.value })}
                      placeholder="Ör. Yeni Bölüm"
                      className={inputCls}
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="scene-title" className={labelCls}>
                    Başlık
                  </label>
                  <input
                    id="scene-title"
                    type="text"
                    value={scene.title}
                    onChange={(e) => updateBase('title', e.target.value)}
                    placeholder="Sahne başlığını yazın"
                    className={inputCls}
                  />
                </div>

                <div>
                  <label htmlFor="scene-subtitle" className={labelCls}>
                    Alt Metin
                  </label>
                  <textarea
                    id="scene-subtitle"
                    rows={2}
                    value={scene.subtitle}
                    onChange={(e) => updateBase('subtitle', e.target.value)}
                    placeholder="Kısa açıklama ekleyin"
                    className={`${inputCls} resize-none`}
                  />
                </div>
              </>
            )}

        {scene.type === 'cards' && !useCustomCardsFields && (
          <div className="pt-3 border-t border-white/[0.06] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#9AA5BA]">
                Kartlar ({scene.cards.length}/4)
              </span>
              {scene.cards.length < 4 && (
                <button
                  type="button"
                  onClick={() => {
                    const nextNum = String(scene.cards.length + 1).padStart(2, '0');
                    const newCard: CardItem = {
                      id: createId('card'),
                      label: nextNum,
                      title: 'Yeni Kart',
                      description: 'Bu alana kısa bilgi ekleyin.',
                    };
                    onChange({ ...scene, cards: [...scene.cards, newCard] });
                  }}
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1D2536] hover:bg-[#273147] text-xs font-semibold text-[#93C5FD] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Ekle</span>
                </button>
              )}
            </div>

            {scene.cards.map((card, idx) => (
              <div
                key={card.id}
                className="rounded-xl bg-[#0B0E15] border border-white/[0.06] p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    value={card.label}
                    onChange={(e) => {
                      const next = scene.cards.map((c) =>
                        c.id === card.id ? { ...c, label: e.target.value } : c
                      );
                      onChange({ ...scene, cards: next });
                    }}
                    placeholder="01"
                    aria-label={`${idx + 1}. kart etiketi`}
                    className="w-16 min-h-[36px] rounded-lg bg-[#151A26] border border-white/[0.1] px-2.5 text-xs font-mono text-[#60A5FA] focus:outline-none focus:border-[#3B82F6]"
                  />
                  {scene.cards.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...scene,
                          cards: scene.cards.filter((c) => c.id !== card.id),
                        })
                      }
                      aria-label="Kartı sil"
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#2D1B20] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={card.title}
                  onChange={(e) => {
                    const next = scene.cards.map((c) =>
                      c.id === card.id ? { ...c, title: e.target.value } : c
                    );
                    onChange({ ...scene, cards: next });
                  }}
                  placeholder="Kart başlığı"
                  className={inputCls}
                />
                <textarea
                  rows={2}
                  value={card.description}
                  onChange={(e) => {
                    const next = scene.cards.map((c) =>
                      c.id === card.id ? { ...c, description: e.target.value } : c
                    );
                    onChange({ ...scene, cards: next });
                  }}
                  placeholder="Kart açıklaması"
                  className={`${inputCls} resize-none`}
                />
              </div>
            ))}
          </div>
        )}

        {scene.type === 'list' && !useCustomListFields && (
          <div className="pt-3 border-t border-white/[0.06] space-y-4">
            <div>
              <span className={labelCls}>Liste Görünümü</span>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
                {(
                  [
                    { id: 'numbered', label: 'Sıralı' },
                    { id: 'check', label: 'Onaylı' },
                    { id: 'comparison', label: 'Karşılaştır' },
                  ] as { id: ListStyle; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onChange({ ...scene, style: opt.id })}
                    className={`min-h-[36px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                      scene.style === opt.id
                        ? 'bg-[#1D2536] text-[#F4F6FA]'
                        : 'text-[#8792A8] hover:text-[#F4F6FA]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#9AA5BA]">
                  Maddeler ({scene.items.length}/5)
                </span>
                {scene.items.length < 5 && (
                  <button
                    type="button"
                    onClick={() => {
                      const item: ListItem = {
                        id: createId('item'),
                        title: 'Yeni madde',
                        value: 'Not',
                      };
                      onChange({ ...scene, items: [...scene.items, item] });
                    }}
                    className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1D2536] hover:bg-[#273147] text-xs font-semibold text-[#93C5FD] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Ekle</span>
                  </button>
                )}
              </div>

              {scene.items.map((item, idx) => (
                <div key={item.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) => {
                      const next = scene.items.map((it) =>
                        it.id === item.id ? { ...it, title: e.target.value } : it
                      );
                      onChange({ ...scene, items: next });
                    }}
                    aria-label={`${idx + 1}. madde metni`}
                    placeholder="Madde metni"
                    className={`${inputCls} flex-1 min-w-0`}
                  />
                  <input
                    type="text"
                    value={item.value}
                    onChange={(e) => {
                      const next = scene.items.map((it) =>
                        it.id === item.id ? { ...it, value: e.target.value } : it
                      );
                      onChange({ ...scene, items: next });
                    }}
                    aria-label={`${idx + 1}. madde değeri`}
                    placeholder="Değer"
                    className="w-20 sm:w-24 min-h-[42px] shrink-0 rounded-xl bg-[#0B0E15] border border-white/[0.1] px-2.5 text-xs font-mono text-[#60A5FA] placeholder-[#5F6A80] focus:outline-none focus:border-[#3B82F6]"
                  />
                  {scene.items.length > 2 && (
                    <button
                      type="button"
                      onClick={() =>
                        onChange({
                          ...scene,
                          items: scene.items.filter((it) => it.id !== item.id),
                        })
                      }
                      aria-label="Maddeyi sil"
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#2D1B20] shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {scene.type === 'stat' && !useCustomStatFields && (
          <div className="pt-3 border-t border-white/[0.06] space-y-3.5">
            <div>
              <label htmlFor="stat-unit" className={labelCls}>
                Üst Etiket
              </label>
              <input
                id="stat-unit"
                type="text"
                value={scene.unitLabel}
                onChange={(e) => onChange({ ...scene, unitLabel: e.target.value })}
                placeholder="Ör. Başarı Oranı"
                className={inputCls}
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label htmlFor="stat-prefix" className={labelCls}>
                  Ön Ek
                </label>
                <input
                  id="stat-prefix"
                  type="text"
                  value={scene.prefix}
                  onChange={(e) => onChange({ ...scene, prefix: e.target.value })}
                  placeholder="%"
                  className={`${inputCls} font-mono text-center`}
                />
              </div>
              <div>
                <label htmlFor="stat-value" className={labelCls}>
                  Sayı
                </label>
                <input
                  id="stat-value"
                  type="number"
                  step="any"
                  value={scene.value}
                  onChange={(e) =>
                    onChange({ ...scene, value: Number(e.target.value) || 0 })
                  }
                  className={`${inputCls} font-mono text-center tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="stat-suffix" className={labelCls}>
                  Son Ek
                </label>
                <input
                  id="stat-suffix"
                  type="text"
                  value={scene.suffix}
                  onChange={(e) => onChange({ ...scene, suffix: e.target.value })}
                  placeholder="+"
                  className={`${inputCls} font-mono text-center`}
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="stat-bar" className="text-xs font-semibold text-[#9AA5BA]">
                  İlerleme Göstergesi
                </label>
                <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                  %{scene.barProgress}
                </span>
              </div>
              <input
                id="stat-bar"
                type="range"
                min={0}
                max={100}
                value={scene.barProgress}
                onChange={(e) =>
                  onChange({ ...scene, barProgress: Number(e.target.value) })
                }
                className="studio-slider w-full"
              />
            </div>

            <ToggleSwitch
              label="Dairesel halka göster"
              checked={scene.showBar}
              onChange={(next) => onChange({ ...scene, showBar: next })}
            />
          </div>
        )}

        {scene.type === 'cta' && (
          <div className="pt-3 border-t border-white/[0.06] space-y-3.5">
            <div>
              <label htmlFor="cta-channel" className={labelCls}>
                Kanal / Marka Adı
              </label>
              <input
                id="cta-channel"
                type="text"
                value={scene.channelName}
                onChange={(e) => onChange({ ...scene, channelName: e.target.value })}
                className={inputCls}
              />
            </div>
            <div>
              <label htmlFor="cta-handle" className={labelCls}>
                Kullanıcı Adı / Bağlantı
              </label>
              <input
                id="cta-handle"
                type="text"
                value={scene.handle}
                onChange={(e) => onChange({ ...scene, handle: e.target.value })}
                className={`${inputCls} font-mono`}
              />
            </div>
            <div>
              <label htmlFor="cta-btn" className={labelCls}>
                Çağrı Düğmesi Metni
              </label>
              <input
                id="cta-btn"
                type="text"
                value={scene.buttonText}
                onChange={(e) => onChange({ ...scene, buttonText: e.target.value })}
                placeholder="Abone Ol"
                className={inputCls}
              />
            </div>
          </div>
        )}
          </AccordionSection>
        );
      })()}

      {/* Accordion 2: Medya */}
      {scene.type === 'media' && (
        <AccordionSection
          title="Medya"
          summary={mediaAccordionSummary}
          isOpen={openSections.media}
          onToggle={() => toggleSection('media')}
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#9AA5BA]">
                {mediaSlotCount > 1
                  ? `Medya Alanları (${mediaSlotCount} slot)`
                  : 'Görsel veya Video'}
              </span>
              <button
                type="button"
                onClick={onOpenMediaTab}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg bg-[#1D2536] hover:bg-[#273147] text-xs font-semibold text-[#93C5FD] cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Yükle</span>
              </button>
            </div>

            {mediaSlots.map((slot, idx) => {
              const slotMedia = slot.mediaId
                ? mediaItems.find((m) => m.id === slot.mediaId)
                : undefined;
              const slotLabel = getMediaSlotLabel(scene.templateId, idx);
              const selectId = `scene-media-slot-${idx}`;

              return (
                <div
                  key={idx}
                  className={
                    mediaSlotCount > 1
                      ? 'rounded-xl border border-white/[0.08] bg-[#0B0E15] p-3 space-y-2.5'
                      : 'space-y-2.5'
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={selectId}
                      className="text-xs font-semibold text-[#CBD5E1] truncate"
                    >
                      {slotLabel}
                    </label>
                    {slotMedia && (
                      <button
                        type="button"
                        onClick={() =>
                          onChange(updateMediaSlot(scene, idx, { mediaId: undefined }))
                        }
                        title={`${slotLabel} temizle`}
                        aria-label={`${slotLabel} kaldır`}
                        className="inline-flex items-center gap-1 min-h-[28px] px-2 rounded-lg bg-[#1E2431] hover:bg-[#2B3345] text-[11px] font-semibold text-[#FCA5A5] transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                        <span>Kaldır</span>
                      </button>
                    )}
                  </div>

                  {visualMedia.length === 0 ? (
                    <button
                      type="button"
                      onClick={onOpenMediaTab}
                      className="w-full min-h-[52px] py-3 px-3 rounded-xl border border-dashed border-white/[0.16] bg-[#0B0E15] text-xs text-[#9AA5BA] hover:text-[#F4F6FA] hover:border-[#3B82F6] transition-colors cursor-pointer"
                    >
                      Görsel veya video yüklemek için dokunun.
                    </button>
                  ) : (
                    <StudioSelect
                      id={selectId}
                      title={`${slotLabel} Seçin`}
                      subtitle="Yüklenen medya orijinal kalitede oynatılır"
                      value={slot.mediaId || ''}
                      options={buildVisualMediaOptions(mediaItems)}
                      onChange={(val) =>
                        onChange(updateMediaSlot(scene, idx, { mediaId: val || undefined }))
                      }
                      columns={1}
                    />
                  )}

                  {slotMedia?.kind === 'video' && (
                    <div className="space-y-2.5 pt-2.5 border-t border-white/[0.06]">
                      <ToggleSwitch
                        label="Video klibi sessiz oynat"
                        checked={slot.muteVideo}
                        onChange={(next) =>
                          onChange(updateMediaSlot(scene, idx, { muteVideo: next }))
                        }
                      />

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label
                            htmlFor={`media-offset-${idx}`}
                            className="text-xs font-semibold text-[#9AA5BA]"
                          >
                            Başlangıç Saniyesi
                          </label>
                          <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                            {slot.startOffset.toFixed(1)} sn
                          </span>
                        </div>
                        <input
                          id={`media-offset-${idx}`}
                          type="range"
                          min={0}
                          max={Math.max(0, (slotMedia.duration ?? 30) - 0.5)}
                          step={0.5}
                          value={slot.startOffset}
                          onChange={(e) =>
                            onChange(
                              updateMediaSlot(scene, idx, {
                                startOffset: Number(e.target.value),
                              })
                            )
                          }
                          className="studio-slider w-full"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-white/[0.06]">
            <span className={labelCls}>Çerçeveleme</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
              {(
                [
                  { id: 'contain', label: 'Sığdır' },
                  { id: 'cover', label: 'Doldur' },
                ] as { id: MediaFit; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...scene, fit: opt.id })}
                  className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    scene.fit === opt.id
                      ? 'bg-[#1D2536] text-[#F4F6FA]'
                      : 'text-[#8792A8] hover:text-[#F4F6FA]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <ToggleSwitch
            label="Üst / alt başlığı göster"
            checked={scene.showCaption}
            onChange={(next) => onChange({ ...scene, showCaption: next })}
          />
        </AccordionSection>
      )}

      {/* Accordion 3: Süre & Geçiş */}
      <AccordionSection
        title="Süre & Geçiş"
        summary={`${scene.duration} sn • ${TRANSITION_LABELS[scene.transition]}`}
        isOpen={openSections.timing}
        onToggle={() => toggleSection('timing')}
      >
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="scene-duration" className="text-xs font-semibold text-[#9AA5BA]">
              Sahne Süresi
            </label>
            <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
              {scene.duration} sn
            </span>
          </div>
          <div className="flex items-center gap-3">
            <input
              id="scene-duration"
              type="range"
              min={2}
              max={30}
              step={1}
              value={scene.duration}
              onChange={(e) =>
                updateBase('duration', Math.max(2, Math.min(30, Number(e.target.value) || 2)))
              }
              className="studio-slider flex-1"
            />
            <input
              type="number"
              min={2}
              max={30}
              value={scene.duration}
              aria-label="Sahne süresi saniye"
              onChange={(e) =>
                updateBase('duration', Math.max(2, Math.min(30, Number(e.target.value) || 2)))
              }
              className="w-16 min-h-[40px] rounded-xl bg-[#0B0E15] border border-white/[0.1] px-2 text-xs font-mono tabular-nums text-center text-[#F4F6FA] focus:outline-none focus:border-[#3B82F6]"
            />
          </div>
        </div>

        <div>
          <label htmlFor="scene-transition" className={labelCls}>
            Geçiş Efekti
          </label>
          <StudioSelect
            id="scene-transition"
            title="Geçiş Efekti Seçin"
            subtitle="Önceki sahneden bu sahneye giriş efekti"
            value={scene.transition}
            options={buildTransitionOptions()}
            onChange={(val) => updateBase('transition', val as TransitionType)}
            columns={2}
          />
        </div>

        {scene.transition !== 'none' && (
          <div className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="scene-trans-dur" className="text-xs font-semibold text-[#9AA5BA]">
                  Geçiş Süresi
                </label>
                <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                  {(scene.transitionDuration ?? 0.55).toFixed(2)} sn
                </span>
              </div>
              <input
                id="scene-trans-dur"
                type="range"
                min={0.2}
                max={1.8}
                step={0.05}
                value={scene.transitionDuration ?? 0.55}
                onChange={(e) =>
                  updateBase(
                    'transitionDuration',
                    Math.max(0.2, Math.min(1.8, Number(e.target.value)))
                  )
                }
                className="studio-slider w-full"
              />
            </div>

            {DIRECTIONAL_TRANSITIONS.has(scene.transition) && (
              <div>
                <span className={labelCls}>Geçiş Yönü</span>
                <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
                  {(['left', 'right', 'up', 'down'] as TransitionDirection[]).map((dir) => {
                    const active = (scene.transitionDirection || 'left') === dir;
                    return (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => updateBase('transitionDirection', dir)}
                        className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1D2536] text-[#F4F6FA] ring-1 ring-[#3B82F6]/45'
                            : 'text-[#8792A8] hover:text-[#F4F6FA]'
                        }`}
                      >
                        {TRANSITION_DIRECTION_LABELS[dir]}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {onApplyTransitionToAll && (
          <button
            type="button"
            onClick={() => {
              onApplyTransitionToAll(
                scene.transition,
                scene.transitionDuration ?? 0.55,
                scene.transitionDirection
              );
              setAppliedAllFeedback(true);
              window.setTimeout(() => setAppliedAllFeedback(false), 1800);
            }}
            className={`w-full min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
              appliedAllFeedback
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-[#151A26] border-white/[0.1] hover:border-[#3B82F6]/50 hover:bg-[#1C2332] text-[#DCE2EE]'
            }`}
          >
            {appliedAllFeedback ? (
              <>
                <Check className="w-3.5 h-3.5" />
                Tüm sahnelere uygulandı
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                Bu geçişi tüm sahnelere uygula
              </>
            )}
          </button>
        )}
      </AccordionSection>

      {/* Accordion 4: Animasyon & Hareket */}
      <AccordionSection
        title="Animasyon & Hareket"
        summary={`${MOTION_STYLE_LABELS[scene.motionStyle || 'smooth']} • ${
          TEXT_ANIMATION_LABELS[scene.textAnimation || 'normal']
        }`}
        isOpen={openSections.motion}
        onToggle={() => toggleSection('motion')}
      >
        <div>
          <span className={labelCls}>Hareket Tarzı</span>
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08]">
            {(['smooth', 'bouncy', 'elastic', 'sharp'] as MotionStyle[]).map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => updateBase('motionStyle', ms)}
                className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  (scene.motionStyle || 'smooth') === ms
                    ? 'bg-[#1D2536] text-[#F4F6FA]'
                    : 'text-[#8792A8] hover:text-[#F4F6FA]'
                }`}
              >
                {MOTION_STYLE_LABELS[ms]}
              </button>
            ))}
          </div>
        </div>

        <div>
          <label htmlFor="scene-text-anim" className={labelCls}>
            Metin Animasyonu
          </label>
          <StudioSelect
            id="scene-text-anim"
            title="Metin Animasyonu Seçin"
            subtitle="Başlık ve yazıların sahneye giriş şekli"
            value={scene.textAnimation || 'normal'}
            options={buildTextAnimationOptions()}
            onChange={(val) => updateBase('textAnimation', val as TextAnimation)}
            columns={2}
          />
        </div>
      </AccordionSection>

      {/* Accordion 5: Stil & Renk */}
      <AccordionSection
        title="Stil & Renk"
        summary={settings.palette.name}
        isOpen={openSections.style}
        onToggle={() => toggleSection('style')}
      >
        <div className="space-y-1.5">
          {THEME_PALETTES.map((palette) => {
            const active = settings.palette.id === palette.id;
            return (
              <button
                key={palette.id}
                type="button"
                onClick={() => onSettingsChange({ ...settings, palette })}
                className={`w-full min-h-[42px] flex items-center justify-between gap-2 px-3 rounded-xl border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#162338] border-[#3B82F6]'
                    : 'bg-[#0B0E15] border-white/[0.08] hover:border-white/[0.16]'
                }`}
              >
                <span className="text-xs font-semibold text-[#F4F6FA]">{palette.name}</span>
                <div className="flex items-center gap-1">
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.background }}
                  />
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.card }}
                  />
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.accent }}
                  />
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.text }}
                  />
                </div>
              </button>
            );
          })}
        </div>

        <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
          {(
            [
              { key: 'background', label: 'Arka Plan' },
              { key: 'accent', label: 'Vurgu Rengi' },
              { key: 'card', label: 'Kart Yüzeyi' },
              { key: 'text', label: 'Ana Yazı' },
            ] as { key: keyof ThemePalette; label: string }[]
          ).map(({ key, label }) => (
            <div key={key} className="flex items-center justify-between gap-2 min-h-[36px]">
              <span className="text-xs font-medium text-[#CBD5E1]">{label}</span>
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono text-[#78839B] uppercase">
                  {settings.palette[key]}
                </span>
                <input
                  type="color"
                  aria-label={label}
                  value={settings.palette[key]}
                  onChange={(e) => updatePalette(key, e.target.value)}
                  className="studio-color w-9 h-7 rounded-lg"
                />
              </div>
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-white/[0.06] space-y-3">
          <div>
            <label htmlFor="scene-bg-motion" className={labelCls}>
              Arka Plan Hareketi
            </label>
            <StudioSelect
              id="scene-bg-motion"
              title="Arka Plan Hareketi"
              subtitle="Tüm sahnelerin arkasındaki hafif hareket dokusu"
              value={settings.backgroundMotion || 'none'}
              options={buildBackgroundMotionOptions()}
              onChange={(val) =>
                onSettingsChange({
                  ...settings,
                  backgroundMotion: val as BackgroundMotion,
                })
              }
              columns={2}
            />
          </div>

          <ToggleSwitch
            label="Alt Canlı Ses Dalga Formu"
            checked={settings.showWaveform}
            onChange={(next) => onSettingsChange({ ...settings, showWaveform: next })}
          />
        </div>
      </AccordionSection>
    </div>
  );
}
