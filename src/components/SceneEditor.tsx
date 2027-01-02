import { ReactNode, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  Film,
  Image as ImageIcon,
  LayoutGrid,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  BackgroundMotion,
  CardItem,
  ChartSceneData,
  ChartType,
  ListItem,
  ListStyle,
  MediaFit,
  MediaItem,
  MediaScene,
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
import {
  getCtaFieldValue,
  getCtaTemplateFields,
  isMultiFieldCtaTemplate,
  setCtaFieldValue,
} from '../scenes/ctaTemplateFields';
import {
  CHART_TYPE_LABELS,
  CHART_TYPE_LIST,
  createDefaultChartData,
  templateIdFromChartType,
} from '../scenes/chartUtils';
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
  onSelectTheme?: (palette: ThemePalette) => void;
  onOpenMediaTab: () => void;
  onOpenAddSceneModal: () => void;
  onOpenChangeTemplateModal: (scene: Scene) => void;
  onOpenQuickMediaMenu?: (scene: MediaScene, slotIndex?: number) => void;
  onApplyTransitionToAll?: (
    transition: TransitionType,
    transitionDuration: number,
    transitionDirection?: TransitionDirection
  ) => void;
}

const inputCls =
  'w-full min-h-[42px] rounded-xl bg-[#08090B] border border-[#252A34] px-3.5 py-2 text-sm text-[#F2F4F7] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4] focus:ring-2 focus:ring-[#06B6D4]/20 transition-all';
const labelCls = 'block text-xs font-semibold text-[#98A0AF] mb-2';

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
          checked ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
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
    <div className="rounded-xl border border-[#1E222B] bg-[#13161C] overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full min-h-[50px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#191D25] transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2 min-w-0 flex-1">
          <span className="text-sm font-semibold text-[#F2F4F7] whitespace-nowrap">
            {title}
          </span>
          {!isOpen && summary && (
            <span className="text-[11px] text-[#7C8596] truncate text-right">
              {summary}
            </span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#8A92A2] shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[#22D3EE]' : ''
          }`}
        />
      </button>

      <div
        className={`grid transition-[grid-template-rows] duration-200 ease-out ${
          isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-4 pb-4 pt-2 border-t border-[#1A1D24] space-y-4">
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
  onSelectTheme,
  onOpenMediaTab,
  onOpenAddSceneModal,
  onOpenChangeTemplateModal,
  onOpenQuickMediaMenu,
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
  const isProCtaSelected = Boolean(
    scene && scene.type === 'cta' && isMultiFieldCtaTemplate(scene.templateId || 1)
  );

  const isChartSelected = Boolean(scene && scene.type === 'chart');

  useEffect(() => {
    if (
      isProTitleSelected ||
      isProCardsSelected ||
      isProListSelected ||
      isProStatSelected ||
      isProCtaSelected ||
      isChartSelected
    ) {
      setOpenSections((prev) => (prev.content ? prev : { ...prev, content: true }));
    } else if (isProMediaSelected) {
      setOpenSections((prev) =>
        prev.content && prev.media ? prev : { ...prev, content: true, media: true }
      );
    }
  }, [
    sceneKey,
    isProTitleSelected,
    isProMediaSelected,
    isProCardsSelected,
    isProListSelected,
    isProStatSelected,
    isProCtaSelected,
    isChartSelected,
  ]);

  if (!scene) {
    return (
      <div className="p-6">
        <div className="rounded-2xl border border-dashed border-[#2A2F3B] bg-[#13161C] p-6 flex flex-col items-center justify-center text-center">
          <p className="text-sm font-semibold text-[#F2F4F7]">
            Henüz sahne eklenmedi
          </p>
          <p className="mt-1 text-xs text-[#8A92A2]">
            Düzenlemek için yeni bir sahne ekleyin.
          </p>
          <button
            type="button"
            onClick={onOpenAddSceneModal}
            className="mt-4 inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-semibold transition-colors cursor-pointer"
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
      <div className="rounded-2xl border border-[#1E222B] bg-[#13161C] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#F2F4F7] truncate">{meta.label}</h2>
          <span className="px-2 py-0.5 rounded-lg bg-[#08090B] text-[11px] font-mono tabular-nums text-[#CBD5E1] shrink-0">
            {scene.duration} sn
          </span>
        </div>

        <div className="flex items-center justify-between gap-2.5 pl-3 pr-2 py-2 rounded-xl bg-[#08090B] border border-[#1E222B]">
          <div className="flex items-center gap-2 min-w-0">
            <LayoutGrid className="w-4 h-4 text-[#22D3EE] shrink-0" />
            <span className="text-xs text-[#E2E8F0] truncate">
              <span className="font-mono text-[#22D3EE]">
                {String(tplMeta.id).padStart(2, '0')}
              </span>{' '}
              {tplMeta.name}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onOpenChangeTemplateModal(scene)}
            className="min-h-[38px] px-3.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#F2F4F7] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Değiştir
          </button>
        </div>

        {scene.type === 'media' && onOpenQuickMediaMenu && (
          <div className="flex items-center justify-between gap-2.5 pl-2.5 pr-2 py-2 rounded-xl bg-[#08090B] border border-[#1E222B]">
            <button
              type="button"
              onClick={() => onOpenQuickMediaMenu(scene, 0)}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
            >
              <div className="w-9 h-9 rounded-lg bg-[#13161C] border border-[#252A34] overflow-hidden flex items-center justify-center shrink-0">
                {singleAssignedMedia?.kind === 'image' ? (
                  <img
                    src={singleAssignedMedia.url}
                    alt={singleAssignedMedia.name}
                    className="w-full h-full object-cover"
                  />
                ) : singleAssignedMedia?.kind === 'video' ? (
                  <Film className="w-4 h-4 text-[#34D399]" />
                ) : (
                  <ImageIcon className="w-4 h-4 text-[#64748B]" />
                )}
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-[#98A0AF] group-hover:text-[#CBD5E1] transition-colors">
                  Sahne Medyası
                </div>
                <div className="text-xs text-[#F2F4F7] truncate">
                  {singleAssignedMedia ? singleAssignedMedia.name : 'Medya seçilmedi'}
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => onOpenQuickMediaMenu(scene, 0)}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 border border-[#06B6D4]/35 text-xs font-semibold text-[#67E8F9] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Medya Değiştir</span>
            </button>
          </div>
        )}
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
        const ctaFields =
          scene.type === 'cta' ? getCtaTemplateFields(scene.templateId || 1) : [];
        const useCustomTitleFields = scene.type === 'title' && titleFields.length > 0;
        const useCustomMediaFields = scene.type === 'media' && mediaFields.length > 0;
        const useCustomCardsFields = scene.type === 'cards' && cardsFields.length > 0;
        const useCustomListFields = scene.type === 'list' && listFields.length > 0;
        const useCustomStatFields = scene.type === 'stat' && statFields.length > 0;
        const useCustomCtaFields = scene.type === 'cta' && ctaFields.length > 0;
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
                  : useCustomCtaFields
                    ? ctaFields.length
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
            ) : useCustomCtaFields && scene.type === 'cta' ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {ctaFields.map((field) => {
                  const inputId = `scene-cta-tpl-${scene.templateId}-${field.key}`;
                  const value = getCtaFieldValue(scene, field.key);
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
                            onChange(setCtaFieldValue(scene, field.key, e.target.value))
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
                            onChange(setCtaFieldValue(scene, field.key, e.target.value))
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
          <div className="pt-3 border-t border-[#1A1D24] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#98A0AF]">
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
                  className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#67E8F9] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Ekle</span>
                </button>
              )}
            </div>

            {scene.cards.map((card, idx) => (
              <div
                key={card.id}
                className="rounded-xl bg-[#08090B] border border-[#1A1D24] p-3 space-y-2.5"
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
                    className="w-16 min-h-[36px] rounded-lg bg-[#13161C] border border-[#252A34] px-2.5 text-xs font-mono text-[#22D3EE] focus:outline-none focus:border-[#06B6D4]"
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
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#2D1B20] cursor-pointer"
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
          <div className="pt-3 border-t border-[#1A1D24] space-y-4">
            <div>
              <span className={labelCls}>Liste Görünümü</span>
              <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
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
                        ? 'bg-[#1B1F27] text-[#F2F4F7]'
                        : 'text-[#8A92A2] hover:text-[#F2F4F7]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#98A0AF]">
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
                    className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#67E8F9] cursor-pointer"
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
                    className="w-20 sm:w-24 min-h-[42px] shrink-0 rounded-xl bg-[#08090B] border border-[#252A34] px-2.5 text-xs font-mono text-[#22D3EE] placeholder-[#5F6777] focus:outline-none focus:border-[#06B6D4]"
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
                      className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#2D1B20] shrink-0 cursor-pointer"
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
          <div className="pt-3 border-t border-[#1A1D24] space-y-3.5">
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
                <label htmlFor="stat-bar" className="text-xs font-semibold text-[#98A0AF]">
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

        {scene.type === 'cta' && !isProCtaSelected && (
          <div className="pt-3 border-t border-[#1A1D24] space-y-3.5">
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

        {scene.type === 'cta' && settings.format === '16:9' && (
          <div className="pt-3 border-t border-[#1A1D24] space-y-3">
            <ToggleSwitch
              label="YouTube Bitiş Ekranı Safe-Zone (son 15–20 sn)"
              checked={Boolean(scene.endScreenSafeZone)}
              onChange={(next) => onChange({ ...scene, endScreenSafeZone: next })}
            />
            <div>
              <label htmlFor="cta-bridge" className={labelCls}>
                Sonraki Videoya Yönlendirme Köprüsü
              </label>
              <input
                id="cta-bridge"
                type="text"
                value={scene.endScreenBridgeText ?? ''}
                onChange={(e) =>
                  onChange({
                    ...scene,
                    endScreenBridgeText: e.target.value,
                    ...(scene.endScreenSafeZone ? { title: e.target.value || scene.title } : {}),
                  })
                }
                placeholder="Örn. Bir sonraki deneyde işler nasıl büyüdü, yandaki videoya göz at"
                className={inputCls}
              />
              <p className="mt-1.5 text-[11px] text-[#7C8596] leading-relaxed">
                Önerilen video kartları ve Abone Ol alanı metinden temiz tutulur. Kesikli kılavuz çerçevesi yalnızca editör önizlemesinde görünür, export&apos;a basılmaz.
              </p>
            </div>
          </div>
        )}
        {scene.type === 'chart' && (() => {
          const chartData: ChartSceneData = scene.chart ?? createDefaultChartData('line');
          const labels = chartData.labels ?? [];
          const values = chartData.values ?? [];
          const columns = chartData.columns ?? [];
          const rows = chartData.rows ?? [];
          const colGridClass =
            columns.length <= 1
              ? 'grid-cols-1'
              : columns.length === 2
                ? 'grid-cols-2'
                : columns.length === 3
                  ? 'grid-cols-3'
                  : columns.length === 4
                    ? 'grid-cols-4'
                    : 'grid-cols-5';
          const updateChart = (patch: Partial<ChartSceneData>) => {
            onChange({
              ...scene,
              chart: {
                ...chartData,
                ...patch,
              },
            });
          };
          const handleSwitchChartType = (nextType: ChartType) => {
            const defaults = createDefaultChartData(nextType);
            onChange({
              ...scene,
              templateId: templateIdFromChartType(nextType),
              chart: {
                ...chartData,
                type: nextType,
                unit:
                  nextType === 'pie' && !chartData.unit
                    ? '%'
                    : nextType === 'table' && chartData.unit === '%'
                      ? ''
                      : chartData.unit ?? defaults.unit,
                labels: labels.length > 0 ? labels : defaults.labels,
                values: values.length > 0 ? values : defaults.values,
                columns: columns.length > 0 ? columns : defaults.columns,
                rows: rows.length > 0 ? rows : defaults.rows,
              },
            });
          };

          return (
            <div className="pt-3 border-t border-[#1A1D24] space-y-4">
              <div>
                <span className={labelCls}>Grafik Türü</span>
                <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
                  {CHART_TYPE_LIST.map((ctype) => (
                    <button
                      key={ctype}
                      type="button"
                      onClick={() => handleSwitchChartType(ctype)}
                      className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                        chartData.type === ctype
                          ? 'bg-[#1B1F27] text-[#22D3EE] border border-[#22D3EE]/35'
                          : 'text-[#8A92A2] hover:text-[#F2F4F7]'
                      }`}
                    >
                      {CHART_TYPE_LABELS[ctype]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="chart-unit" className={labelCls}>
                    Birim
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="chart-unit"
                      type="text"
                      value={chartData.unit ?? ''}
                      onChange={(e) => updateChart({ unit: e.target.value })}
                      placeholder="M, K, $, %"
                      className={`${inputCls} font-mono text-xs flex-1 min-w-0`}
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      {(['', 'M', 'K', '%', '$'] as const).map((preset) => (
                        <button
                          key={preset || 'none'}
                          type="button"
                          onClick={() => updateChart({ unit: preset })}
                          className={`min-h-[38px] px-2 rounded-lg text-[11px] font-mono border cursor-pointer ${
                            (chartData.unit ?? '') === preset
                              ? 'bg-[#1B1F27] border-[#06B6D4] text-[#67E8F9]'
                              : 'bg-[#08090B] border-[#252A34] text-[#8A92A2] hover:text-[#F2F4F7]'
                          }`}
                        >
                          {preset || 'Yok'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="chart-accent" className={labelCls}>
                    Vurgu Rengi
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="chart-accent"
                      type="color"
                      value={/^#[0-9a-f]{6}$/i.test(chartData.accentColor ?? '') ? chartData.accentColor! : '#22D3EE'}
                      onChange={(e) => updateChart({ accentColor: e.target.value.toUpperCase() })}
                      aria-label="Grafik vurgu rengi seçici"
                      className="w-11 h-[42px] rounded-xl bg-[#08090B] border border-[#252A34] p-1 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={chartData.accentColor ?? '#22D3EE'}
                      onChange={(e) => updateChart({ accentColor: e.target.value })}
                      aria-label="Grafik vurgu rengi kodu"
                      placeholder="#22D3EE"
                      className={`${inputCls} font-mono text-xs flex-1 min-w-0`}
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="chart-source" className={labelCls}>
                  Kaynak Notu
                </label>
                <input
                  id="chart-source"
                  type="text"
                  value={chartData.source ?? ''}
                  onChange={(e) => updateChart({ source: e.target.value })}
                  placeholder="Ör. Kaynak: Appfigures / Wikipedia"
                  className={inputCls}
                />
              </div>

              {chartData.type !== 'table' ? (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#98A0AF]">
                      Veri Noktaları ({labels.length}/16)
                    </span>
                    {labels.length < 16 && (
                      <button
                        type="button"
                        onClick={() => {
                          const lastVal = values[values.length - 1] ?? 10;
                          updateChart({
                            labels: [...labels, `Veri ${labels.length + 1}`],
                            values: [...values, Math.max(1, Math.round(lastVal * 1.2 * 10) / 10)],
                          });
                        }}
                        className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#67E8F9] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Veri Ekle</span>
                      </button>
                    )}
                  </div>

                  {labels.map((lbl, idx) => (
                    <div key={`chart-pt-${idx}`} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={lbl}
                        onChange={(e) => {
                          const nextLabels = [...labels];
                          nextLabels[idx] = e.target.value;
                          updateChart({ labels: nextLabels });
                        }}
                        aria-label={`${idx + 1}. etiket`}
                        placeholder="Etiket (ör. Şub 2014)"
                        className={`${inputCls} flex-1 min-w-0`}
                      />
                      <input
                        type="number"
                        step="any"
                        value={values[idx] ?? 0}
                        onChange={(e) => {
                          const nextValues = [...values];
                          const parsed = Number(e.target.value);
                          nextValues[idx] = Number.isFinite(parsed) ? parsed : 0;
                          updateChart({ values: nextValues });
                        }}
                        aria-label={`${idx + 1}. sayısal değer`}
                        className="w-24 sm:w-28 min-h-[42px] shrink-0 rounded-xl bg-[#08090B] border border-[#252A34] px-2.5 text-xs font-mono tabular-nums text-[#22D3EE] focus:outline-none focus:border-[#06B6D4]"
                      />
                      {labels.length > 2 && (
                        <button
                          type="button"
                          onClick={() => {
                            updateChart({
                              labels: labels.filter((_, i) => i !== idx),
                              values: values.filter((_, i) => i !== idx),
                            });
                          }}
                          aria-label="Veri noktasını sil"
                          className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#2D1B20] shrink-0 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="space-y-3 pt-1">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#98A0AF]">
                        Sütun Başlıkları ({columns.length}/5)
                      </span>
                      <div className="flex items-center gap-1.5">
                        {columns.length > 2 && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextCols = columns.slice(0, -1);
                              const nextRows = rows.map((r) => r.slice(0, nextCols.length));
                              updateChart({ columns: nextCols, rows: nextRows });
                            }}
                            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#2D1B20] text-xs font-semibold text-[#FCA5A5] cursor-pointer"
                          >
                            <span>Sütun Sil</span>
                          </button>
                        )}
                        {columns.length < 5 && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextCols = [...columns, `Sütun ${columns.length + 1}`];
                              const nextRows = rows.map((r) => [...r, '']);
                              updateChart({ columns: nextCols, rows: nextRows });
                            }}
                            className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#67E8F9] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Sütun</span>
                          </button>
                        )}
                      </div>
                    </div>

                    <div className={`grid gap-1.5 ${colGridClass}`}>
                      {columns.map((col, cIdx) => (
                        <input
                          key={`chart-col-${cIdx}`}
                          type="text"
                          value={col}
                          onChange={(e) => {
                            const nextCols = [...columns];
                            nextCols[cIdx] = e.target.value;
                            updateChart({ columns: nextCols });
                          }}
                          aria-label={`${cIdx + 1}. sütun başlığı`}
                          placeholder={`Sütun ${cIdx + 1}`}
                          className={`${inputCls} text-xs`}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#98A0AF]">
                        Tablo Satırları ({rows.length}/10)
                      </span>
                      {rows.length < 10 && (
                        <button
                          type="button"
                          onClick={() => {
                            const emptyRow = columns.map((_, i) => (i === 0 ? `Satır ${rows.length + 1}` : '—'));
                            updateChart({ rows: [...rows, emptyRow] });
                          }}
                          className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#67E8F9] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Satır Ekle</span>
                        </button>
                      )}
                    </div>

                    {rows.map((row, rIdx) => (
                      <div key={`chart-row-${rIdx}`} className="flex items-center gap-1.5">
                        <div className={`grid gap-1.5 flex-1 min-w-0 ${colGridClass}`}>
                          {columns.map((_, cIdx) => (
                            <input
                              key={`chart-cell-${rIdx}-${cIdx}`}
                              type="text"
                              value={row[cIdx] ?? ''}
                              onChange={(e) => {
                                const nextRows = rows.map((r, ri) => {
                                  if (ri !== rIdx) return r;
                                  const copy = [...r];
                                  copy[cIdx] = e.target.value;
                                  return copy;
                                });
                                updateChart({ rows: nextRows });
                              }}
                              aria-label={`${rIdx + 1}. satır, ${cIdx + 1}. hücre`}
                              className={`${inputCls} text-xs px-2.5`}
                            />
                          ))}
                        </div>
                        {rows.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              updateChart({
                                rows: rows.filter((_, i) => i !== rIdx),
                              })
                            }
                            aria-label="Tablo satırını sil"
                            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#2D1B20] shrink-0 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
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
              <span className="text-xs font-semibold text-[#98A0AF]">
                {mediaSlotCount > 1
                  ? `Medya Alanları (${mediaSlotCount} slot)`
                  : 'Görsel veya Video'}
              </span>
              <button
                type="button"
                onClick={onOpenMediaTab}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] hover:bg-[#252B36] text-xs font-semibold text-[#67E8F9] cursor-pointer"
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
                      ? 'rounded-xl border border-[#1E222B] bg-[#08090B] p-3 space-y-2.5'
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
                        className="inline-flex items-center gap-1 min-h-[28px] px-2 rounded-lg bg-[#1B1F27] hover:bg-[#2B3345] text-[11px] font-semibold text-[#FCA5A5] transition-colors cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                        <span>Kaldır</span>
                      </button>
                    )}
                  </div>

                  {onOpenQuickMediaMenu && (
                    <button
                      type="button"
                      onClick={() => onOpenQuickMediaMenu(scene, idx)}
                      className="w-full rounded-xl border border-[#222732] hover:border-[#06B6D4]/60 bg-[#08090B] p-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer group"
                    >
                      <div className="w-14 h-10 rounded-lg bg-[#13161C] border border-[#252A34] overflow-hidden flex items-center justify-center shrink-0">
                        {slotMedia?.kind === 'image' ? (
                          <img
                            src={slotMedia.url}
                            alt={slotMedia.name}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                        ) : slotMedia?.kind === 'video' ? (
                          <Film className="w-4 h-4 text-[#34D399]" />
                        ) : (
                          <ImageIcon className="w-4 h-4 text-[#64748B]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-[#F2F4F7] truncate">
                          {slotMedia ? slotMedia.name : 'Medya ekle veya ara'}
                        </div>
                        <div className="text-[11px] text-[#67E8F9] mt-0.5">
                          Dokun: Farklı Ara · Galeri · Başlık Yap
                        </div>
                      </div>
                    </button>
                  )}

                  {visualMedia.length === 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenQuickMediaMenu ? onOpenQuickMediaMenu(scene, idx) : onOpenMediaTab()
                      }
                      className="w-full min-h-[44px] py-2.5 px-3 rounded-xl border border-dashed border-[#343B4A] bg-[#08090B] text-xs text-[#98A0AF] hover:text-[#F2F4F7] hover:border-[#06B6D4] transition-colors cursor-pointer"
                    >
                      Görsel/video yüklemek veya Wikimedia&apos;da aramak için dokunun.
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
                    <div className="space-y-2.5 pt-2.5 border-t border-[#1A1D24]">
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
                            className="text-xs font-semibold text-[#98A0AF]"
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

          <div className="pt-2 border-t border-[#1A1D24]">
            <span className={labelCls}>Çerçeveleme</span>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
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
                      ? 'bg-[#1B1F27] text-[#F2F4F7]'
                      : 'text-[#8A92A2] hover:text-[#F2F4F7]'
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
            <label htmlFor="scene-duration" className="text-xs font-semibold text-[#98A0AF]">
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
              className="w-16 min-h-[40px] rounded-xl bg-[#08090B] border border-[#252A34] px-2 text-xs font-mono tabular-nums text-center text-[#F2F4F7] focus:outline-none focus:border-[#06B6D4]"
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
                <label htmlFor="scene-trans-dur" className="text-xs font-semibold text-[#98A0AF]">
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
                <div className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
                  {(['left', 'right', 'up', 'down'] as TransitionDirection[]).map((dir) => {
                    const active = (scene.transitionDirection || 'left') === dir;
                    return (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => updateBase('transitionDirection', dir)}
                        className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#1B1F27] text-[#F2F4F7] ring-1 ring-[#06B6D4]/45'
                            : 'text-[#8A92A2] hover:text-[#F2F4F7]'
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
                : 'bg-[#13161C] border-[#252A34] hover:border-[#06B6D4]/50 hover:bg-[#1C2332] text-[#DCE2EE]'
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
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
            {(['smooth', 'bouncy', 'elastic', 'sharp'] as MotionStyle[]).map((ms) => (
              <button
                key={ms}
                type="button"
                onClick={() => updateBase('motionStyle', ms)}
                className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                  (scene.motionStyle || 'smooth') === ms
                    ? 'bg-[#1B1F27] text-[#F2F4F7]'
                    : 'text-[#8A92A2] hover:text-[#F2F4F7]'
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
        <div className="grid grid-cols-2 gap-2">
          {THEME_PALETTES.map((palette) => {
            const active = settings.palette.id === palette.id;
            const secColor = palette.secondaryAccent || palette.card;
            const subColor = palette.subtitleHighlight || palette.accent;
            return (
              <button
                key={palette.id}
                type="button"
                onClick={() => {
                  if (onSelectTheme) {
                    onSelectTheme(palette);
                  } else {
                    onSettingsChange({ ...settings, palette });
                  }
                }}
                aria-pressed={active}
                className={`min-h-[62px] p-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#112026] border-[#06B6D4] ring-1 ring-[#06B6D4]/35'
                    : 'bg-[#08090B] border-[#1E222B] hover:border-[#343B4A]'
                }`}
              >
                <div
                  className="h-5 w-full rounded-md overflow-hidden flex border border-white/10"
                  aria-hidden="true"
                >
                  <span
                    className="flex-1 h-full relative"
                    style={{ backgroundColor: palette.background }}
                  >
                    <span
                      className="absolute inset-x-1 bottom-0.5 h-1 rounded-full"
                      style={{ backgroundColor: subColor }}
                    />
                  </span>
                  <span className="w-4 h-full" style={{ backgroundColor: palette.accent }} />
                  <span className="w-3.5 h-full" style={{ backgroundColor: secColor }} />
                </div>
                <div className="mt-1.5 text-[11px] font-semibold text-[#F2F4F7] truncate">
                  {palette.name}
                </div>
              </button>
            );
          })}
        </div>

        <div className="space-y-2.5 pt-3 border-t border-[#1A1D24]">
          {(
            [
              { key: 'background', label: 'Arka Plan', fallback: '#0D1117' },
              { key: 'accent', label: 'Ana Vurgu', fallback: '#38BDF8' },
              { key: 'secondaryAccent', label: 'İkincil Vurgu', fallback: '#818CF8' },
              { key: 'card', label: 'Kart Yüzeyi', fallback: '#161C24' },
              { key: 'text', label: 'Ana Yazı', fallback: '#F3F6FA' },
            ] as { key: Exclude<keyof ThemePalette, 'isLight'>; label: string; fallback: string }[]
          ).map(({ key, label, fallback }) => {
            const hexValue = String(settings.palette[key] || fallback);
            return (
              <div key={key} className="flex items-center justify-between gap-2 min-h-[36px]">
                <span className="text-xs font-medium text-[#CBD5E1]">{label}</span>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-mono text-[#7C8596] uppercase">
                    {hexValue}
                  </span>
                  <input
                    type="color"
                    aria-label={label}
                    value={hexValue}
                    onChange={(e) => updatePalette(key, e.target.value)}
                    className="studio-color w-9 h-7 rounded-lg"
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-3 border-t border-[#1A1D24] space-y-3">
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
