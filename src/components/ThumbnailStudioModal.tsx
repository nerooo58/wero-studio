import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Loader2,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { saveExportedImageToGallery } from '../engine/nativeExport';
import { suggestThumbnailHeadlines } from '../thumbnail/aiSuggestions';
import {
  LoadedThumbnailMediaMap,
  captureVideoFrameBlobUrl,
  exportThumbnailBlob,
  loadImageElement,
  renderThumbnailToCanvas,
} from '../thumbnail/renderer';
import {
  THUMBNAIL_ACCENT_PRESETS,
  THUMBNAIL_CATEGORY_LABELS,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_QUICK_TAGS,
  THUMBNAIL_WIDTH,
  ThumbnailCategory,
  ThumbnailDraftState,
  ThumbnailExportFormat,
  ThumbnailTemplateSpec,
  createInitialThumbnailDraft,
  formatBytesCompact,
  formatThumbnailFileName,
  getThumbnailTemplateById,
  getThumbnailTemplatesByCategory,
  validateThumbnailDraft,
} from '../thumbnail/templates';
import { MediaItem } from '../types';

interface ThumbnailStudioModalProps {
  open: boolean;
  onClose: () => void;
  mediaItems: MediaItem[];
  projectName?: string;
}

function TemplateSchematic({ tpl, active }: { tpl: ThumbnailTemplateSpec; active: boolean }) {
  const accent = active ? '#22D3EE' : tpl.defaultAccent;
  return (
    <svg
      viewBox="0 0 160 90"
      className="w-full aspect-video rounded-md overflow-hidden bg-[#0A0C10] border border-white/10"
      aria-hidden="true"
    >
      <rect width="160" height="90" fill={tpl.defaultBg} />
      {tpl.slots.map((slot, idx) => (
        <g key={slot.id}>
          <rect
            x={slot.rect.x * 160 + 1}
            y={slot.rect.y * 90 + 1}
            width={Math.max(4, slot.rect.w * 160 - 2)}
            height={Math.max(4, slot.rect.h * 90 - 2)}
            rx={slot.id === 'inset' || slot.id === 'reaction' ? 4 : 2}
            fill={idx === 0 ? '#1F2937' : idx === 1 ? '#293548' : '#334155'}
            stroke={slot.id === 'inset' || slot.id === 'reaction' ? accent : 'rgba(255,255,255,0.16)'}
            strokeWidth={slot.id === 'inset' || slot.id === 'reaction' ? 2 : 1}
          />
          <circle
            cx={(slot.rect.x + slot.rect.w * 0.35) * 160}
            cy={(slot.rect.y + slot.rect.h * 0.38) * 90}
            r={Math.min(5, Math.min(slot.rect.w * 20, slot.rect.h * 16))}
            fill="rgba(255,255,255,0.22)"
          />
        </g>
      ))}
      {/* Distinct geometric cues per layout family */}
      {tpl.id === 'hero_left_text' && <polygon points="0,0 72,0 59,90 0,90" fill={tpl.defaultBg} />}
      {tpl.id === 'hero_right_text' && <polygon points="92,0 160,0 160,90 83,90" fill={tpl.defaultBg} />}
      {tpl.id === 'hero_bottom_bar' && <rect x="0" y="60" width="160" height="30" fill="rgba(8,9,11,0.88)" />}
      {tpl.id === 'hero_corner_badge' && <rect x="6" y="58" width="102" height="24" rx="3" fill="rgba(8,9,11,0.88)" />}
      {tpl.id === 'hero_diagonal_banner' && (
        <rect x="-10" y="56" width="180" height="18" fill="#090B10" transform="rotate(-4 80 65)" stroke={accent} strokeWidth="2" />
      )}
      {tpl.id === 'cmp_vs_duel' && (
        <g>
          <line x1="80" y1="0" x2="80" y2="90" stroke={accent} strokeWidth="2.5" />
          <circle cx="80" cy="46" r="11" fill="#0B0E14" stroke={accent} strokeWidth="2" />
        </g>
      )}
      {tpl.id === 'cmp_before_after' && (
        <g>
          <line x1="80" y1="0" x2="80" y2="90" stroke="#FFFFFF" strokeWidth="2" />
          <rect x="6" y="6" width="28" height="9" rx="2" fill="#334155" />
          <rect x="86" y="6" width="32" height="9" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'cmp_vertical_split' && (
        <rect x="18" y="66" width="124" height="18" rx="3" fill="#0A0C10" stroke={accent} strokeWidth="1.5" />
      )}
      {tpl.id === 'cmp_diagonal_split' && (
        <g>
          <line x1="92" y1="0" x2="68" y2="90" stroke={accent} strokeWidth="3" />
          <rect x="26" y="34" width="108" height="20" rx="3" fill="#0A0C10" stroke={accent} strokeWidth="1.5" transform="rotate(-6 80 44)" />
        </g>
      )}
      {tpl.id === 'col_triple_strip' && (
        <rect x="0" y="35" width="160" height="20" fill="rgba(8,9,11,0.9)" stroke={accent} strokeWidth="1" />
      )}
      {tpl.id === 'col_filmstrip_top' && (
        <rect x="0" y="31" width="160" height="16" fill="rgba(8,9,11,0.92)" stroke={accent} strokeWidth="1" />
      )}
      {tpl.id === 'game_arrow_focus' && (
        <g>
          <circle cx="116" cy="46" r="16" fill="none" stroke={accent} strokeWidth="2.5" />
          <path d="M56 62 Q78 65 98 52" fill="none" stroke={tpl.defaultSecondary} strokeWidth="3.5" strokeLinecap="round" />
        </g>
      )}
      {tpl.id === 'game_score_counter' && (
        <rect x="122" y="6" width="31" height="19" rx="3" fill="#0B0E14" stroke={accent} strokeWidth="2" />
      )}
      {tpl.id === 'game_promo_tag' && (
        <rect x="116" y="9" width="36" height="15" rx="3" fill={accent} transform="rotate(7 134 16)" />
      )}
      {tpl.id === 'game_dynamic_tilt' && (
        <rect x="8" y="25" width="66" height="38" rx="4" fill="#0B0E14" stroke={accent} strokeWidth="2" transform="rotate(-3 41 44)" />
      )}
      {/* Accent bar cue */}
      <rect x="8" y="76" width="24" height="3" rx="1.5" fill={accent} opacity="0.9" />
    </svg>
  );
}

export function ThumbnailStudioModal({
  open,
  onClose,
  mediaItems,
  projectName,
}: ThumbnailStudioModalProps) {
  const imageItems = useMemo(() => mediaItems.filter((m) => m.kind === 'image'), [mediaItems]);
  const videoItems = useMemo(() => mediaItems.filter((m) => m.kind === 'video'), [mediaItems]);

  const [draft, setDraft] = useState<ThumbnailDraftState>(() =>
    createInitialThumbnailDraft({
      projectTitle: projectName,
      firstImageMediaId: imageItems[0]?.id,
      firstImageUrl: imageItems[0]?.url,
      firstImageName: imageItems[0]?.name,
    })
  );
  const [category, setCategory] = useState<'all' | ThumbnailCategory>('all');
  const [inspectorTab, setInspectorTab] = useState<'media' | 'text'>('media');
  const [loadedImages, setLoadedImages] = useState<LoadedThumbnailMediaMap>({});
  const [videoPickerSlot, setVideoPickerSlot] = useState<string | null>(null);
  const [selectedVideoId, setSelectedVideoId] = useState<string>('');
  const [captureTimeSec, setCaptureTimeSec] = useState<number>(1);
  const [isCapturingFrame, setIsCapturingFrame] = useState(false);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestions, setAiSuggestions] = useState<string[]>([]);
  const [aiNotice, setAiNotice] = useState<string | null>(null);

  const [isExporting, setIsExporting] = useState(false);
  const [statusNotice, setStatusNotice] = useState<{ tone: 'ok' | 'warn' | 'error'; message: string } | null>(null);

  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const miniPreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingUploadSlotRef = useRef<string>('main');
  const tempObjectUrlsRef = useRef<Set<string>>(new Set());

  const activeTemplate = useMemo(() => getThumbnailTemplateById(draft.templateId), [draft.templateId]);
  const filteredTemplates = useMemo(() => getThumbnailTemplatesByCategory(category), [category]);
  const validation = useMemo(() => validateThumbnailDraft(draft), [draft]);

  // Revoke any temporary object URLs created for uploads or video frame captures on unmount
  useEffect(() => {
    const urls = tempObjectUrlsRef.current;
    return () => {
      urls.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      });
      urls.clear();
    };
  }, []);

  // Seed default project image once when opening if no slots are filled yet
  useEffect(() => {
    if (!open) return;
    setStatusNotice(null);
    setAiNotice(null);
    if (videoItems.length > 0 && !selectedVideoId) {
      setSelectedVideoId(videoItems[0].id);
    }
    setDraft((prev) => {
      const hasAnySlot = Object.values(prev.slots).some((v) => Boolean(v?.sourceUrl));
      if (hasAnySlot || imageItems.length === 0) return prev;
      const tpl = getThumbnailTemplateById(prev.templateId);
      return {
        ...prev,
        title: prev.title || (projectName ? projectName.slice(0, 56) : ''),
        slots: {
          ...prev.slots,
          [tpl.slots[0].id]: {
            mediaId: imageItems[0].id,
            sourceUrl: imageItems[0].url,
            sourceName: imageItems[0].name,
            isTempObjectUrl: false,
          },
        },
      };
    });
  }, [open, imageItems, videoItems, projectName, selectedVideoId]);

  // Load HTMLImageElement instances only for active template slots
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      const nextMap: LoadedThumbnailMediaMap = {};
      for (const slot of activeTemplate.slots) {
        const val = draft.slots[slot.id];
        if (!val?.sourceUrl) {
          nextMap[slot.id] = null;
          continue;
        }
        try {
          nextMap[slot.id] = await loadImageElement(val.sourceUrl);
        } catch {
          nextMap[slot.id] = null;
        }
      }
      if (!cancelled) {
        setLoadedImages(nextMap);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [open, activeTemplate, draft.slots]);

  // Render main 1280x720 preview + compact mobile preview whenever draft/media updates
  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    renderThumbnailToCanvas(ctx, draft, loadedImages, {
      includeSafeArea: draft.showSafeArea,
    });

    const mini = miniPreviewCanvasRef.current;
    if (mini) {
      const mctx = mini.getContext('2d', { alpha: false });
      if (mctx) {
        mctx.clearRect(0, 0, mini.width, mini.height);
        // Copy rendered canvas WITHOUT safe area guide for real mobile feed look
        renderThumbnailToCanvas(ctx, draft, loadedImages, { includeSafeArea: false });
        mctx.drawImage(canvas, 0, 0, mini.width, mini.height);
        if (draft.showSafeArea) {
          renderThumbnailToCanvas(ctx, draft, loadedImages, { includeSafeArea: true });
        }
      }
    }
  }, [open, draft, loadedImages]);

  // Handle ESC close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isExporting, onClose]);

  const handleSelectTemplate = useCallback((tpl: ThumbnailTemplateSpec) => {
    setDraft((prev) => {
      const prevUrls = Object.values(prev.slots).filter((v) => Boolean(v?.sourceUrl));
      const nextSlots: ThumbnailDraftState['slots'] = {};
      // Preserve assigned media across template switches by position!
      tpl.slots.forEach((slot, idx) => {
        if (prev.slots[slot.id]?.sourceUrl) {
          nextSlots[slot.id] = prev.slots[slot.id];
        } else if (prevUrls[idx]) {
          nextSlots[slot.id] = prevUrls[idx];
        }
      });
      return {
        ...prev,
        templateId: tpl.id,
        accentColor: tpl.defaultAccent,
        secondaryColor: tpl.defaultSecondary,
        bgColor: tpl.defaultBg,
        slots: nextSlots,
      };
    });
    setStatusNotice(null);
  }, []);

  const assignSlotMedia = useCallback(
    (slotId: string, media: { mediaId?: string; sourceUrl: string; sourceName: string; isTempObjectUrl: boolean }) => {
      setDraft((prev) => {
        const old = prev.slots[slotId];
        if (old?.isTempObjectUrl && old.sourceUrl && old.sourceUrl !== media.sourceUrl) {
          try {
            URL.revokeObjectURL(old.sourceUrl);
            tempObjectUrlsRef.current.delete(old.sourceUrl);
          } catch {
            // ignore
          }
        }
        if (media.isTempObjectUrl) {
          tempObjectUrlsRef.current.add(media.sourceUrl);
        }
        return {
          ...prev,
          slots: {
            ...prev.slots,
            [slotId]: media,
          },
        };
      });
      setStatusNotice(null);
    },
    []
  );

  const clearSlotMedia = useCallback((slotId: string) => {
    setDraft((prev) => {
      const old = prev.slots[slotId];
      if (old?.isTempObjectUrl && old.sourceUrl) {
        try {
          URL.revokeObjectURL(old.sourceUrl);
          tempObjectUrlsRef.current.delete(old.sourceUrl);
        } catch {
          // ignore
        }
      }
      const nextSlots = { ...prev.slots };
      delete nextSlots[slotId];
      return { ...prev, slots: nextSlots };
    });
  }, []);

  const handleUploadLocalImage = useCallback(
    (file: File | null, slotId: string) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setStatusNotice({ tone: 'error', message: 'Lütfen geçerli bir görsel dosyası seçin (JPG, PNG, WebP).' });
        return;
      }
      const objectUrl = URL.createObjectURL(file);
      assignSlotMedia(slotId, {
        sourceUrl: objectUrl,
        sourceName: file.name,
        isTempObjectUrl: true,
      });
    },
    [assignSlotMedia]
  );

  const handleCaptureVideoFrame = useCallback(async () => {
    if (!videoPickerSlot) return;
    const video = videoItems.find((v) => v.id === selectedVideoId);
    if (!video) return;

    setIsCapturingFrame(true);
    setStatusNotice(null);
    try {
      const captured = await captureVideoFrameBlobUrl(video.url, captureTimeSec);
      assignSlotMedia(videoPickerSlot, {
        sourceUrl: captured.objectUrl,
        sourceName: `${video.name} (${captureTimeSec.toFixed(1)}s)`,
        isTempObjectUrl: true,
      });
      setVideoPickerSlot(null);
    } catch (err) {
      setStatusNotice({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Video karesi yakalanamadı.',
      });
    } finally {
      setIsCapturingFrame(false);
    }
  }, [videoPickerSlot, videoItems, selectedVideoId, captureTimeSec, assignSlotMedia]);

  const handleSuggestHeadlines = useCallback(async () => {
    setAiLoading(true);
    setAiNotice(null);
    setAiSuggestions([]);
    try {
      const res = await suggestThumbnailHeadlines({
        projectName,
        userContext: draft.title || draft.subtitle,
        templateName: activeTemplate.name,
      });
      setAiSuggestions(res.suggestions);
      if (res.errorMessage) setAiNotice(res.errorMessage);
    } finally {
      setAiLoading(false);
    }
  }, [projectName, draft.title, draft.subtitle, activeTemplate.name]);

  const handleExport = useCallback(
    async (formatOverride?: ThumbnailExportFormat) => {
      const fmt = formatOverride ?? draft.exportFormat;
      setIsExporting(true);
      setStatusNotice(null);
      try {
        const result = await exportThumbnailBlob(draft, loadedImages, fmt);
        const fileName = formatThumbnailFileName(draft.title, fmt, draft.templateId);
        const nativeRes = await saveExportedImageToGallery(result.blob, fileName);

        if (nativeRes.isNativeAndroid) {
          setStatusNotice({
            tone: result.underYouTubeLimit ? 'ok' : 'warn',
            message: result.underYouTubeLimit
              ? `Kaydedildi: ${nativeRes.savedLocation} (${result.width}×${result.height}, ${formatBytesCompact(result.byteSize)})`
              : `Kaydedildi: ${nativeRes.savedLocation} (${formatBytesCompact(result.byteSize)}). YouTube 2 MB sınırı için JPG önerilir.`,
          });
        } else {
          // Clean web download
          const dlUrl = URL.createObjectURL(result.blob);
          const a = document.createElement('a');
          a.href = dlUrl;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          window.setTimeout(() => URL.revokeObjectURL(dlUrl), 1500);

          setStatusNotice({
            tone: result.underYouTubeLimit ? 'ok' : 'warn',
            message: result.underYouTubeLimit
              ? `İndirildi: ${fileName} (${result.width}×${result.height}, ${formatBytesCompact(result.byteSize)})`
              : `İndirildi: ${fileName} (${formatBytesCompact(result.byteSize)}). YouTube 2 MB sınırı için JPG önerilir.`,
          });
        }
      } catch (err) {
        setStatusNotice({
          tone: 'error',
          message: err instanceof Error ? err.message : 'Kapak dışa aktarılamadı.',
        });
      } finally {
        setIsExporting(false);
      }
    },
    [draft, loadedImages]
  );

  if (!open) return null;

  const selectedVideoObj = videoItems.find((v) => v.id === selectedVideoId);
  const selectedVideoDuration =
    selectedVideoObj?.duration && selectedVideoObj.duration > 0 ? selectedVideoObj.duration : 10;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kapak Fotosu Stüdyosu"
      className="fixed inset-0 z-[85] bg-[#08090B] text-[#F2F4F7] flex flex-col overflow-hidden"
    >
      {/* Hidden local image input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0] ?? null;
          handleUploadLocalImage(file, pendingUploadSlotRef.current);
          e.target.value = '';
        }}
      />

      {/* Matte Pro Header */}
      <header className="h-14 shrink-0 border-b border-[#1E222B] bg-[#0D0F13] px-3 sm:px-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapak Fotosu Stüdyosunu Kapat"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold tracking-tight truncate">
              Kapak Fotosu
            </h2>
          </div>
          <span className="hidden sm:inline-flex px-2 py-0.5 rounded bg-[#13161C] border border-[#252A34] text-[10px] font-mono font-semibold text-[#98A0AF] shrink-0">
            1280×720
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Format switch */}
          <div className="flex items-center p-0.5 rounded-lg bg-[#08090B] border border-[#1E222B]">
            {(['jpeg', 'png'] as const).map((fmt) => {
              const active = draft.exportFormat === fmt;
              return (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, exportFormat: fmt }))}
                  className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer ${
                    active ? 'bg-[#1D222C] text-[#22D3EE]' : 'text-[#8A92A2] hover:text-white'
                  }`}
                >
                  {fmt === 'jpeg' ? 'JPG' : 'PNG'}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={() => handleExport()}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 sm:px-4 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#051014] text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Download className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
            )}
            <span className="hidden sm:inline">
              Galeriye Kaydet ({draft.exportFormat === 'jpeg' ? 'JPG' : 'PNG'})
            </span>
            <span className="sm:hidden">Kaydet</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Left/Center Stage: 1280x720 Live Preview + Phone Feed Preview + 20 Templates */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-5">
          {/* Preview + Compact Phone Feed Comparison */}
          <div className="flex flex-col xl:flex-row gap-4 items-stretch xl:items-start">
            <div className="flex-1 min-w-0 space-y-2.5">
              <div className="rounded-xl overflow-hidden border border-[#252A34] bg-[#0D0F13] shadow-2xl">
                <canvas
                  ref={previewCanvasRef}
                  width={THUMBNAIL_WIDTH}
                  height={THUMBNAIL_HEIGHT}
                  className="w-full h-auto aspect-video block"
                />
              </div>

              {/* Compact Control Bar Below Canvas */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, showSafeArea: !prev.showSafeArea }))}
                    className={`inline-flex items-center gap-1.5 min-h-[32px] px-3 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                      draft.showSafeArea
                        ? 'border-[#06B6D4]/60 bg-[#06B6D4]/15 text-[#22D3EE]'
                        : 'border-[#252A34] bg-[#13161C] text-[#98A0AF] hover:text-white'
                    }`}
                  >
                    {draft.showSafeArea ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    <span>Güvenli Alan</span>
                  </button>

                  <span className="px-2.5 py-1 rounded-lg bg-[#13161C] border border-[#1E222B] text-[11px] font-mono text-[#98A0AF]">
                    {validation.filledSlotCount}/{validation.requiredSlotCount} medya
                  </span>
                </div>

                <span className="text-[11px] text-[#7E8799]">
                  {activeTemplate.name} · YouTube &lt; 2 MB uyumlu
                </span>
              </div>

              {statusNotice && (
                <div
                  role="status"
                  className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                    statusNotice.tone === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                      : statusNotice.tone === 'warn'
                        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                        : 'border-red-500/40 bg-red-500/10 text-red-200'
                  }`}
                >
                  {statusNotice.tone === 'ok' ? (
                    <Check className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  )}
                  <span className="leading-snug">{statusNotice.message}</span>
                </div>
              )}
            </div>

            {/* Compact Phone Feed Preview */}
            <aside className="xl:w-[216px] shrink-0 rounded-xl border border-[#1E222B] bg-[#0D0F13] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#C8CDD6]">
                <Smartphone className="w-3.5 h-3.5 text-[#22D3EE]" />
                <span>Telefon Önizlemesi</span>
              </div>
              <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-2 space-y-1.5 max-w-[200px]">
                <div className="relative rounded-md overflow-hidden aspect-video bg-[#13161C]">
                  <canvas
                    ref={miniPreviewCanvasRef}
                    width={320}
                    height={180}
                    className="w-full h-full block"
                  />
                  {/* Simulated YouTube mobile duration chip */}
                  <span
                    aria-hidden="true"
                    className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/85 text-[9px] font-mono font-bold text-white leading-none"
                  >
                    12:45
                  </span>
                </div>
                <p className="text-[11px] font-semibold text-[#E5E7EB] leading-tight line-clamp-2">
                  {draft.title.trim() || projectName || 'Kapak başlığı'}
                </p>
              </div>
            </aside>
          </div>

          {/* 20 Unique Media-Backed Template Selector */}
          <section className="space-y-3" aria-label="Kapak Şablonları">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E222B] pb-2.5">
              <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
                20 Medyalı Kapak Şablonu
              </h3>
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {(['all', 'hero', 'compare', 'collage', 'gaming'] as const).map((cat) => {
                  const active = category === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setCategory(cat)}
                      className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#06B6D4] text-[#051014]'
                          : 'bg-[#13161C] text-[#98A0AF] hover:text-white border border-[#1E222B]'
                      }`}
                    >
                      {THUMBNAIL_CATEGORY_LABELS[cat]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-2.5">
              {filteredTemplates.map((tpl) => {
                const active = tpl.id === draft.templateId;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => handleSelectTemplate(tpl)}
                    className={`group rounded-xl border p-2 text-left transition-colors cursor-pointer flex flex-col gap-1.5 ${
                      active
                        ? 'border-[#06B6D4] bg-[#0F1B22]'
                        : 'border-[#1E222B] bg-[#0D0F13] hover:border-[#343B4A] hover:bg-[#13161C]'
                    }`}
                  >
                    <TemplateSchematic tpl={tpl} active={active} />
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-[#F2F4F7] truncate">
                          {tpl.index}. {tpl.name}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-[#7E8799]">
                        {tpl.slots.length} medya · {tpl.categoryLabel}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Right Inspector Panel: Media Slots & Text/Badges */}
        <aside className="lg:w-[360px] xl:w-[388px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#1E222B] bg-[#0D0F13] flex flex-col max-h-[42dvh] lg:max-h-none">
          <div className="shrink-0 grid grid-cols-2 border-b border-[#1E222B] bg-[#0A0B0E]">
            {(
              [
                { id: 'media', label: `Medya (${activeTemplate.slots.length})` },
                { id: 'text', label: 'Yazı & Rozet' },
              ] as const
            ).map((tab) => {
              const active = inspectorTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`min-h-[42px] text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-[#06B6D4] text-[#22D3EE] bg-[#13161C]'
                      : 'border-transparent text-[#8A92A2] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3.5 sm:p-4 space-y-4">
            {inspectorTab === 'media' ? (
              <div className="space-y-3.5">
                {activeTemplate.slots.map((slot) => {
                  const val = draft.slots[slot.id];
                  return (
                    <div
                      key={slot.id}
                      className="rounded-xl border border-[#1E222B] bg-[#13161C] p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#F2F4F7]">{slot.label}</div>
                          <div className="text-[10px] text-[#7E8799] truncate">
                            {val?.sourceName || slot.hint}
                          </div>
                        </div>
                        {val?.sourceUrl && (
                          <button
                            type="button"
                            onClick={() => clearSlotMedia(slot.id)}
                            aria-label={`${slot.label} temizle`}
                            className="p-1.5 rounded-lg text-[#8A92A2] hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            pendingUploadSlotRef.current = slot.id;
                            fileInputRef.current?.click();
                          }}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-[#2A303E] bg-[#0D0F13] hover:border-[#06B6D4]/70 text-[11px] font-semibold text-[#E2E8F0] cursor-pointer"
                        >
                          <Upload className="w-3.5 h-3.5 text-[#22D3EE]" />
                          <span>Görsel Yükle</span>
                        </button>

                        <button
                          type="button"
                          disabled={videoItems.length === 0}
                          onClick={() => {
                            setVideoPickerSlot(slot.id);
                            if (videoItems[0] && !selectedVideoId) {
                              setSelectedVideoId(videoItems[0].id);
                            }
                            setCaptureTimeSec(1);
                          }}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-[#2A303E] bg-[#0D0F13] hover:border-[#06B6D4]/70 disabled:opacity-40 text-[11px] font-semibold text-[#E2E8F0] cursor-pointer"
                        >
                          <Film className="w-3.5 h-3.5 text-[#F59E0B]" />
                          <span>Videodan Kare</span>
                        </button>
                      </div>

                      {imageItems.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="text-[10px] font-semibold text-[#7E8799]">
                            Projeden Seç
                          </div>
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                            {imageItems.map((img) => {
                              const selected = val?.mediaId === img.id;
                              return (
                                <button
                                  key={img.id}
                                  type="button"
                                  onClick={() =>
                                    assignSlotMedia(slot.id, {
                                      mediaId: img.id,
                                      sourceUrl: img.url,
                                      sourceName: img.name,
                                      isTempObjectUrl: false,
                                    })
                                  }
                                  title={img.name}
                                  className={`shrink-0 w-16 aspect-video rounded-md overflow-hidden border transition-colors cursor-pointer ${
                                    selected
                                      ? 'border-[#06B6D4] ring-1 ring-[#06B6D4]'
                                      : 'border-white/15 hover:border-white/40'
                                  }`}
                                >
                                  <img
                                    src={img.url}
                                    alt={img.name}
                                    className="w-full h-full object-cover"
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Single-seek Video Frame Capture Inline Drawer */}
                {videoPickerSlot && videoItems.length > 0 && (
                  <div className="rounded-xl border border-[#06B6D4]/50 bg-[#0D171E] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#22D3EE]">
                        Videodan Tek Kare Yakala
                      </span>
                      <button
                        type="button"
                        onClick={() => setVideoPickerSlot(null)}
                        className="p-1 text-[#8A92A2] hover:text-white cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <select
                      value={selectedVideoId}
                      onChange={(e) => {
                        setSelectedVideoId(e.target.value);
                        setCaptureTimeSec(1);
                      }}
                      className="w-full min-h-[36px] rounded-lg border border-[#2A303E] bg-[#08090B] px-2.5 text-xs text-[#F2F4F7]"
                    >
                      {videoItems.map((vid) => (
                        <option key={vid.id} value={vid.id}>
                          {vid.name}
                        </option>
                      ))}
                    </select>

                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] font-mono text-[#98A0AF]">
                        <span>Zaman</span>
                        <span>{captureTimeSec.toFixed(1)} sn</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0.5, selectedVideoDuration)}
                        step={0.1}
                        value={Math.min(captureTimeSec, selectedVideoDuration)}
                        onChange={(e) => setCaptureTimeSec(Number(e.target.value))}
                        className="w-full studio-slider"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={isCapturingFrame}
                      onClick={handleCaptureVideoFrame}
                      className="w-full inline-flex items-center justify-center gap-1.5 min-h-[36px] rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#051014] text-xs font-bold cursor-pointer"
                    >
                      {isCapturingFrame ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ImageIcon className="w-3.5 h-3.5" />
                      )}
                      <span>Kareyi Yuvaya Al</span>
                    </button>
                  </div>
                )}

                {imageItems.length === 0 && videoItems.length === 0 && (
                  <p className="text-[11px] text-[#7E8799] leading-relaxed">
                    Projede henüz görsel veya video yok. Yukarıdan cihazındaki bir görseli doğrudan seçebilirsin.
                  </p>
                )}
              </div>
            ) : (
              <div className="space-y-3.5">
                {/* Headline + Optional AI Suggestion */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="thumb-title" className="text-xs font-semibold text-[#C8CDD6]">
                      Kapak Başlığı
                    </label>
                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={handleSuggestHeadlines}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#06B6D4]/40 bg-[#06B6D4]/10 hover:bg-[#06B6D4]/20 disabled:opacity-50 text-[10px] font-semibold text-[#22D3EE] cursor-pointer"
                    >
                      {aiLoading ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      <span>AI Kapak Yazısı Öner</span>
                    </button>
                  </div>
                  <input
                    id="thumb-title"
                    type="text"
                    maxLength={60}
                    value={draft.title}
                    onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
                    placeholder={activeTemplate.titlePlaceholder}
                    className="w-full min-h-[40px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-sm font-bold text-[#F2F4F7] placeholder:text-[#4E5666]"
                  />

                  {aiSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {aiSuggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, title: s }))}
                          className="px-2.5 py-1 rounded-lg border border-[#06B6D4]/40 bg-[#0F1B22] hover:bg-[#06B6D4]/20 text-[11px] font-semibold text-[#E2E8F0] cursor-pointer"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}

                  {aiNotice && <p className="text-[11px] text-amber-300 leading-snug">{aiNotice}</p>}
                </div>

                {activeTemplate.supportsSubtitle && (
                  <div className="space-y-1">
                    <label htmlFor="thumb-subtitle" className="text-xs font-semibold text-[#C8CDD6]">
                      Alt Başlık (isteğe bağlı)
                    </label>
                    <input
                      id="thumb-subtitle"
                      type="text"
                      maxLength={72}
                      value={draft.subtitle}
                      onChange={(e) => setDraft((prev) => ({ ...prev, subtitle: e.target.value }))}
                      placeholder="Kısa destekleyici not"
                      className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-xs text-[#F2F4F7] placeholder:text-[#4E5666]"
                    />
                  </div>
                )}

                {activeTemplate.supportsBadge && (
                  <div className="space-y-1">
                    <label htmlFor="thumb-badge" className="text-xs font-semibold text-[#C8CDD6]">
                      Köşe Rozeti
                    </label>
                    <input
                      id="thumb-badge"
                      type="text"
                      maxLength={20}
                      value={draft.badge}
                      onChange={(e) => setDraft((prev) => ({ ...prev, badge: e.target.value }))}
                      placeholder={activeTemplate.badgePlaceholder}
                      className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-xs font-semibold text-[#F2F4F7] placeholder:text-[#4E5666]"
                    />
                  </div>
                )}

                {activeTemplate.supportsTag && (
                  <div className="space-y-1.5">
                    <label htmlFor="thumb-tag" className="text-xs font-semibold text-[#C8CDD6]">
                      Vurgu Etiketi
                    </label>
                    <input
                      id="thumb-tag"
                      type="text"
                      maxLength={16}
                      value={draft.tag}
                      onChange={(e) => setDraft((prev) => ({ ...prev, tag: e.target.value }))}
                      placeholder={activeTemplate.tagPlaceholder}
                      className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-xs font-bold text-[#F2F4F7] placeholder:text-[#4E5666]"
                    />
                    <div className="flex flex-wrap gap-1">
                      {THUMBNAIL_QUICK_TAGS.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, tag }))}
                          className="px-2 py-0.5 rounded bg-[#1B1F27] hover:bg-[#262C38] border border-[#2A303E] text-[10px] font-bold text-[#CBD5E1] cursor-pointer"
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeTemplate.supportsScore && (
                  <div className="space-y-1">
                    <label htmlFor="thumb-score" className="text-xs font-semibold text-[#C8CDD6]">
                      Sayaç / Skor
                    </label>
                    <input
                      id="thumb-score"
                      type="text"
                      maxLength={12}
                      value={draft.score}
                      onChange={(e) => setDraft((prev) => ({ ...prev, score: e.target.value }))}
                      placeholder={activeTemplate.scorePlaceholder}
                      className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-xs font-mono font-bold text-[#F2F4F7] placeholder:text-[#4E5666]"
                    />
                  </div>
                )}

                {activeTemplate.supportsCompareLabels && (
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label htmlFor="thumb-left-lbl" className="text-[11px] font-semibold text-[#C8CDD6]">
                        Sol Etiket
                      </label>
                      <input
                        id="thumb-left-lbl"
                        type="text"
                        maxLength={16}
                        value={draft.leftLabel}
                        onChange={(e) => setDraft((prev) => ({ ...prev, leftLabel: e.target.value }))}
                        className="w-full min-h-[36px] rounded-lg border border-[#252A34] bg-[#13161C] px-2.5 text-xs text-[#F2F4F7]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="thumb-right-lbl" className="text-[11px] font-semibold text-[#C8CDD6]">
                        Sağ Etiket
                      </label>
                      <input
                        id="thumb-right-lbl"
                        type="text"
                        maxLength={16}
                        value={draft.rightLabel}
                        onChange={(e) => setDraft((prev) => ({ ...prev, rightLabel: e.target.value }))}
                        className="w-full min-h-[36px] rounded-lg border border-[#252A34] bg-[#13161C] px-2.5 text-xs text-[#F2F4F7]"
                      />
                    </div>
                  </div>
                )}

                {/* Accent Palette Presets */}
                <div className="space-y-1.5 pt-1">
                  <div className="text-xs font-semibold text-[#C8CDD6]">Vurgu Rengi</div>
                  <div className="grid grid-cols-6 gap-2">
                    {THUMBNAIL_ACCENT_PRESETS.map((preset) => {
                      const active = draft.accentColor.toLowerCase() === preset.accent.toLowerCase();
                      return (
                        <button
                          key={preset.name}
                          type="button"
                          title={preset.name}
                          aria-label={preset.name}
                          onClick={() =>
                            setDraft((prev) => ({
                              ...prev,
                              accentColor: preset.accent,
                              secondaryColor: preset.secondary,
                            }))
                          }
                          className={`h-8 rounded-lg border-2 transition-transform cursor-pointer ${
                            active ? 'border-white scale-105' : 'border-white/15 hover:scale-105'
                          }`}
                          style={{
                            background: `linear-gradient(135deg, ${preset.accent} 55%, ${preset.secondary} 100%)`,
                          }}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
