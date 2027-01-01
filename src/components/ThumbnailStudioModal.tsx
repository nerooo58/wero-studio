import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { saveExportedImageToGallery } from '../engine/nativeExport';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import { suggestThumbnailHeadlines } from '../thumbnail/aiSuggestions';
import {
  LoadedThumbnailMediaMap,
  captureVideoFrameBlobUrl,
  exportThumbnailBlob,
  loadImageElement,
  optimizeCustomImageForThumbnail,
  renderThumbnailToCanvas,
} from '../thumbnail/renderer';
import type { YouTubeThumbnailBundle } from '../youtube/types';
import {
  THUMBNAIL_ACCENT_SWATCHES,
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
  getContrastingTextColor,
  getThumbnailTemplateById,
  getThumbnailTemplatesByCategory,
  splitHeadlineForDualColor,
  validateThumbnailDraft,
} from '../thumbnail/templates';
import { evaluateMobileReadability } from '../youtube/packager';
import { MediaItem, Scene } from '../types';

interface ThumbnailStudioModalProps {
  open: boolean;
  onClose: () => void;
  mediaItems: MediaItem[];
  scenes?: Scene[];
  projectName?: string;
  initialThumbnail?: YouTubeThumbnailBundle | null;
  customSlotBlobs?: Record<string, Blob>;
  onSaveThumbnail?: (
    bundle: YouTubeThumbnailBundle,
    customSlotBlobs: Record<string, Blob>,
    options?: {
      explicitSave?: boolean;
      galleryLocation?: string | null;
      galleryUri?: string | null;
    }
  ) => Promise<void> | void;
  onContentChange?: (kind: 'video' | 'thumbnail') => void;
}

const FG_SLOT_KEY = '__fg';

function TemplateSchematic({ tpl, active }: { tpl: ThumbnailTemplateSpec; active: boolean }) {
  const accent = tpl.defaultAccentColor;
  const fgColor = active ? 'rgba(34,211,238,0.45)' : 'rgba(255,255,255,0.28)';
  return (
    <svg
      viewBox="0 0 160 90"
      className="w-full aspect-video rounded-md overflow-hidden bg-[#0F131A]"
      aria-hidden="true"
    >
      {/* Edge-to-edge full-bleed background media blocks */}
      {tpl.slots.map((slot, idx) => (
        <rect
          key={slot.id}
          x={slot.rect.x * 160}
          y={slot.rect.y * 90}
          width={Math.max(4, slot.rect.w * 160)}
          height={Math.max(4, slot.rect.h * 90)}
          fill={idx === 0 ? '#1F2633' : idx === 1 ? '#293345' : '#334155'}
        />
      ))}

      {/* Clean minimal divider cues for split/collage */}
      {tpl.id === 'top_yellow_banner_vs' && (
        <g>
          <rect x="0" y="0" width="160" height="17" fill={accent} />
          <rect x="28" y="6" width="104" height="5" rx="1.5" fill={getContrastingTextColor(accent)} />
          <line x1="80" y1="17" x2="80" y2="90" stroke="#08090B" strokeWidth="2" />
        </g>
      )}
      {tpl.id === 'split_diagonal_glow' && (
        <g>
          <polygon points="92,0 160,0 160,90 68,90" fill="#2A3446" />
          <line x1="92" y1="0" x2="68" y2="90" stroke={accent} strokeWidth="3" />
        </g>
      )}
      {tpl.id === 'split_vertical_vs' && (
        <line x1="80" y1="0" x2="80" y2="90" stroke="#08090B" strokeWidth="2.5" />
      )}
      {tpl.id === 'collage_triple_clean' && (
        <g>
          <line x1="0" y1="50" x2="106" y2="50" stroke="#08090B" strokeWidth="2" />
          <line x1="53" y1="50" x2="53" y2="90" stroke="#08090B" strokeWidth="2" />
          <line x1="106" y1="50" x2="106" y2="90" stroke="#08090B" strokeWidth="2" />
        </g>
      )}

      {/* Optional foreground silhouette hint on depth/character templates */}
      {tpl.id === 'behind_big_tilt_text' && (
        <g>
          <rect x="14" y="24" width="132" height="22" rx="3" fill={accent} transform="rotate(-6 80 35)" />
          <ellipse cx="80" cy="60" rx="22" ry="30" fill={fgColor} />
        </g>
      )}
      {tpl.id === 'left_char_right_screen' && (
        <ellipse cx="32" cy="68" rx="20" ry="26" fill={fgColor} />
      )}
      {tpl.id === 'center_focus_vignette' && (
        <rect
          x="0"
          y="0"
          width="160"
          height="90"
          fill="none"
          stroke="rgba(0,0,0,0.55)"
          strokeWidth="22"
        />
      )}

      {/* Ultra-clean bold headline bar cues */}
      {tpl.id === 'tl_two_line_yellow' && (
        <g>
          <rect x="8" y="9" width="64" height="10" rx="2" fill="#FFFFFF" />
          <rect x="8" y="22" width="48" height="10" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'tl_two_line_red_strip' && (
        <g>
          <rect x="8" y="9" width="76" height="9" rx="2" fill="#FFFFFF" />
          <rect x="8" y="21" width="66" height="13" rx="2.5" fill={accent} />
        </g>
      )}
      {tpl.id === 'tl_question_hero' && (
        <g>
          <rect x="8" y="10" width="52" height="11" rx="2" fill="#FFFFFF" />
          <rect x="8" y="24" width="42" height="11" rx="2" fill="#FFFFFF" />
        </g>
      )}
      {tpl.id === 'tc_single_line' && <rect x="26" y="9" width="108" height="11" rx="2" fill="#FFFFFF" />}
      {(tpl.id === 'tc_two_color' || tpl.id === 'split_vertical_vs' || tpl.id === 'center_focus_vignette' || tpl.id === 'cinematic_top_bottom') && (
        <g>
          <rect x="28" y="9" width="54" height="11" rx="2" fill="#FFFFFF" />
          <rect x="85" y="9" width="47" height="11" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'tr_sharp_white' && (
        <g>
          <rect x="92" y="9" width="60" height="10" rx="2" fill="#FFFFFF" />
          <rect x="104" y="22" width="48" height="10" rx="2" fill="#FFFFFF" />
        </g>
      )}
      {(tpl.id === 'tr_two_color' || tpl.id === 'collage_triple_clean') && (
        <g>
          <rect x="94" y="8" width="58" height="9" rx="2" fill="#FFFFFF" />
          <rect x="102" y="20" width="50" height="9" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'bc_two_color' && (
        <g>
          <rect x="26" y="70" width="56" height="11" rx="2" fill="#FFFFFF" />
          <rect x="85" y="70" width="49" height="11" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'bl_title_tilted_tag' && (
        <g>
          <rect x="8" y="9" width="32" height="10" rx="2" fill={accent} transform="rotate(-5 24 14)" />
          <rect x="8" y="60" width="56" height="10" rx="2" fill="#FFFFFF" />
          <rect x="8" y="72" width="44" height="10" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'split_diagonal_glow' && (
        <g>
          <rect x="8" y="9" width="48" height="9" rx="2" fill="#FFFFFF" />
          <rect x="8" y="21" width="36" height="9" rx="2" fill={accent} />
        </g>
      )}
      {tpl.id === 'bl_single_word_mystery' && <rect x="8" y="66" width="68" height="14" rx="2" fill="#FFFFFF" />}
      {tpl.id === 'tr_logo_tilt_number' && (
        <g>
          <rect x="76" y="10" width="50" height="9" rx="2" fill="#FFFFFF" transform="rotate(-3 101 14)" />
          <rect x="84" y="22" width="42" height="9" rx="2" fill={accent} transform="rotate(-3 105 26)" />
          <rect x="132" y="9" width="18" height="24" rx="3" fill={accent} />
        </g>
      )}
      {tpl.id === 'bl_two_choices' && (
        <g>
          <rect x="8" y="54" width="58" height="10" rx="2" fill="#FFFFFF" />
          <rect x="8" y="69" width="26" height="11" rx="2.5" fill={accent} />
          <rect x="38" y="69" width="28" height="11" rx="2.5" fill="#11151D" stroke="rgba(255,255,255,0.4)" strokeWidth="1" />
        </g>
      )}
      {tpl.id === 'left_char_right_screen' && (
        <g>
          <rect x="8" y="9" width="52" height="9" rx="2" fill="#FFFFFF" />
          <rect x="8" y="21" width="42" height="9" rx="2" fill={accent} />
        </g>
      )}
    </svg>
  );
}

export function ThumbnailStudioModal({
  open,
  onClose,
  mediaItems,
  scenes = [],
  projectName,
  initialThumbnail = null,
  customSlotBlobs,
  onSaveThumbnail,
  onContentChange,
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
  const [inspectorTab, setInspectorTab] = useState<'text' | 'media'>('text');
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
  const pendingUploadSlotRef = useRef<string>('bg');
  const tempObjectUrlsRef = useRef<Set<string>>(new Set());
  const customSlotBlobsRef = useRef<Record<string, Blob>>({});
  const wasOpenRef = useRef(false);
  const dirtyRef = useRef(false);
  const autoSaveTimerRef = useRef<number | null>(null);
  const activeTemplate = useMemo(() => getThumbnailTemplateById(draft.templateId), [draft.templateId]);
  const filteredTemplates = useMemo(() => getThumbnailTemplatesByCategory(category), [category]);
  const validation = useMemo(() => validateThumbnailDraft(draft), [draft]);

  const latestStateRef = useRef({ draft, loadedImages, activeTemplate });
  latestStateRef.current = { draft, loadedImages, activeTemplate };

  const persistCurrentDraftSnapshot = useCallback(
    async (explicitSave = false) => {
      if (!onSaveThumbnail) return;
      const snap = latestStateRef.current;
      const fmt = snap.draft.exportFormat;
      const exported = await exportThumbnailBlob(snap.draft, snap.loadedImages, fmt);
      const objectUrl = URL.createObjectURL(exported.blob);
      const mimeType: 'image/jpeg' | 'image/png' =
        exported.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
      const hasCustomSlot = Object.keys(customSlotBlobsRef.current).length > 0;
      const bundle: YouTubeThumbnailBundle = {
        blob: exported.blob,
        objectUrl,
        mimeType,
        extension: exported.extension,
        byteSize: exported.byteSize,
        templateId: snap.activeTemplate.id,
        templateName: snap.activeTemplate.name,
        draft: snap.draft,
        isCustom: true,
        source: hasCustomSlot ? 'upload' : 'template',
        updatedAt: Date.now(),
      };
      await onSaveThumbnail(bundle, { ...customSlotBlobsRef.current }, { explicitSave });
      dirtyRef.current = false;
    },
    [onSaveThumbnail]
  );

  const scheduleAutoPersist = useCallback(() => {
    dirtyRef.current = true;
    if (!onSaveThumbnail) return;
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(() => {
      autoSaveTimerRef.current = null;
      void persistCurrentDraftSnapshot(false).catch((err) => {
        const msg = err instanceof Error ? err.message : 'Kapak fotoğrafı otomatik kaydedilemedi.';
        pushDiagnosticLog('ERROR', 'THUMBNAIL', msg, err);
        setStatusNotice({ tone: 'error', message: msg });
      });
    }, 350);
  }, [onSaveThumbnail, persistCurrentDraftSnapshot]);

  const handleCloseWithFlush = useCallback(() => {
    if (autoSaveTimerRef.current !== null) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    if (dirtyRef.current && onSaveThumbnail) {
      void persistCurrentDraftSnapshot(false).catch((err) => {
        pushDiagnosticLog('ERROR', 'THUMBNAIL', 'Kapanışta kapak kaydedilemedi', err);
      });
    }
    onClose();
  }, [onClose, onSaveThumbnail, persistCurrentDraftSnapshot]);

  useEffect(() => {
    const urls = tempObjectUrlsRef.current;
    return () => {
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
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

  // Hydrate studio draft from project's single-source-of-truth saved thumbnail on each open
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!open) return;

    if (justOpened) {
      setStatusNotice(null);
      setAiNotice(null);
      dirtyRef.current = false;
      if (videoItems.length > 0 && !selectedVideoId) {
        setSelectedVideoId(videoItems[0].id);
      }

      if (initialThumbnail?.draft) {
        const restoredBlobs: Record<string, Blob> = customSlotBlobs ? { ...customSlotBlobs } : {};
        const restoredSlots: ThumbnailDraftState['slots'] = {};
        const srcDraft = initialThumbnail.draft;

        for (const [slotId, val] of Object.entries(srcDraft.slots || {})) {
          if (!val) continue;
          if (restoredBlobs[slotId]) {
            const url = URL.createObjectURL(restoredBlobs[slotId]);
            tempObjectUrlsRef.current.add(url);
            restoredSlots[slotId] = {
              ...val,
              sourceUrl: url,
              isTempObjectUrl: true,
            };
            continue;
          }
          if (val.mediaId) {
            const matched = imageItems.find((img) => img.id === val.mediaId);
            if (matched?.url) {
              restoredSlots[slotId] = {
                ...val,
                sourceUrl: matched.url,
                sourceName: val.sourceName || matched.name,
                isTempObjectUrl: false,
              };
              continue;
            }
          }
          if (val.sourceUrl && !val.sourceUrl.startsWith('blob:')) {
            restoredSlots[slotId] = { ...val };
          }
        }

        let restoredFg = srcDraft.foregroundMedia;
        if (restoredBlobs[FG_SLOT_KEY]) {
          const url = URL.createObjectURL(restoredBlobs[FG_SLOT_KEY]);
          tempObjectUrlsRef.current.add(url);
          restoredFg = {
            ...(restoredFg || { sourceName: 'Ön plan PNG' }),
            sourceUrl: url,
            isTempObjectUrl: true,
          };
        } else if (restoredFg?.mediaId) {
          const matchedFg = imageItems.find((img) => img.id === restoredFg?.mediaId);
          if (matchedFg?.url) {
            restoredFg = { ...restoredFg, sourceUrl: matchedFg.url, isTempObjectUrl: false };
          }
        }

        // If user uploaded a full-bleed custom photo directly from YouTubeReviewModal, restore it in bg slot
        if (
          initialThumbnail.source === 'upload' &&
          initialThumbnail.blob &&
          Object.keys(restoredSlots).length === 0
        ) {
          restoredBlobs.bg = initialThumbnail.blob;
          const url = URL.createObjectURL(initialThumbnail.blob);
          tempObjectUrlsRef.current.add(url);
          restoredSlots.bg = {
            sourceUrl: url,
            sourceName: 'Kayıtlı Kapak Fotoğrafı',
            isTempObjectUrl: true,
          };
        }

        customSlotBlobsRef.current = restoredBlobs;
        setDraft({
          ...srcDraft,
          slots: restoredSlots,
          foregroundMedia: restoredFg,
        });
        return;
      }

      customSlotBlobsRef.current = {};
      setDraft((prev) => {
        const hasAnyBg = Object.values(prev.slots).some((v) => Boolean(v?.sourceUrl));
        if (hasAnyBg || imageItems.length === 0) return prev;
        const tpl = getThumbnailTemplateById(prev.templateId);
        return {
          ...prev,
          title: prev.title || (projectName ? projectName.slice(0, 44) : ''),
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
    }
  }, [open, initialThumbnail, customSlotBlobs, imageItems, videoItems, projectName, selectedVideoId]);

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
      if (draft.foregroundMedia?.sourceUrl) {
        try {
          nextMap[FG_SLOT_KEY] = await loadImageElement(draft.foregroundMedia.sourceUrl);
        } catch {
          nextMap[FG_SLOT_KEY] = null;
        }
      } else {
        nextMap[FG_SLOT_KEY] = null;
      }
      if (!cancelled) {
        setLoadedImages(nextMap);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [open, activeTemplate, draft.slots, draft.foregroundMedia]);

  useEffect(() => {
    if (!open) return;
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const mini = miniPreviewCanvasRef.current;
    if (mini) {
      const mctx = mini.getContext('2d', { alpha: false });
      if (mctx) {
        renderThumbnailToCanvas(ctx, draft, loadedImages, { includeSafeArea: false });
        if (canvas.width > 0 && canvas.height > 0 && mini.width > 0 && mini.height > 0) {
          mctx.drawImage(canvas, 0, 0, mini.width, mini.height);
        }
      }
    }

    renderThumbnailToCanvas(ctx, draft, loadedImages, {
      includeSafeArea: draft.showSafeArea,
    });
  }, [open, draft, loadedImages]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) handleCloseWithFlush();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isExporting, handleCloseWithFlush]);

  const handleSelectTemplate = useCallback((tpl: ThumbnailTemplateSpec) => {
    setDraft((prev) => {
      const prevUrls = Object.values(prev.slots).filter((v) => Boolean(v?.sourceUrl));
      const nextSlots: ThumbnailDraftState['slots'] = {};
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
        accentColor: tpl.defaultAccentColor,
        slots: nextSlots,
      };
    });
    setStatusNotice(null);
    onContentChange?.('thumbnail');
    scheduleAutoPersist();
  }, [onContentChange, scheduleAutoPersist]);

  const assignSlotMedia = useCallback(
    (
      slotId: string,
      media: {
        mediaId?: string;
        sourceUrl: string;
        sourceName: string;
        isTempObjectUrl: boolean;
        persistBlob?: Blob;
      }
    ) => {
      if (media.persistBlob) {
        customSlotBlobsRef.current[slotId] = media.persistBlob;
      } else {
        delete customSlotBlobsRef.current[slotId];
      }

      setDraft((prev) => {
        if (slotId === FG_SLOT_KEY) {
          const old = prev.foregroundMedia;
          if (old?.isTempObjectUrl && old.sourceUrl && old.sourceUrl !== media.sourceUrl) {
            try {
              URL.revokeObjectURL(old.sourceUrl);
              tempObjectUrlsRef.current.delete(old.sourceUrl);
            } catch {
              // ignore
            }
          }
          if (media.isTempObjectUrl) tempObjectUrlsRef.current.add(media.sourceUrl);
          return {
            ...prev,
            foregroundMedia: {
              mediaId: media.mediaId,
              sourceUrl: media.sourceUrl,
              sourceName: media.sourceName,
              isTempObjectUrl: media.isTempObjectUrl,
            },
          };
        }

        const old = prev.slots[slotId];
        if (old?.isTempObjectUrl && old.sourceUrl && old.sourceUrl !== media.sourceUrl) {
          try {
            URL.revokeObjectURL(old.sourceUrl);
            tempObjectUrlsRef.current.delete(old.sourceUrl);
          } catch {
            // ignore
          }
        }
        if (media.isTempObjectUrl) tempObjectUrlsRef.current.add(media.sourceUrl);
        return {
          ...prev,
          slots: {
            ...prev.slots,
            [slotId]: {
              mediaId: media.mediaId,
              sourceUrl: media.sourceUrl,
              sourceName: media.sourceName,
              isTempObjectUrl: media.isTempObjectUrl,
            },
          },
        };
      });
      setStatusNotice(null);
      onContentChange?.('thumbnail');
      scheduleAutoPersist();
    },
    [onContentChange, scheduleAutoPersist]
  );

  const clearSlotMedia = useCallback(
    (slotId: string) => {
      delete customSlotBlobsRef.current[slotId];
      setDraft((prev) => {
        if (slotId === FG_SLOT_KEY) {
          const old = prev.foregroundMedia;
          if (old?.isTempObjectUrl && old.sourceUrl) {
            try {
              URL.revokeObjectURL(old.sourceUrl);
              tempObjectUrlsRef.current.delete(old.sourceUrl);
            } catch {
              // ignore
            }
          }
          return { ...prev, foregroundMedia: undefined };
        }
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
      onContentChange?.('thumbnail');
      scheduleAutoPersist();
    },
    [onContentChange, scheduleAutoPersist]
  );

  const handleUploadLocalImage = useCallback(
    async (file: File | null, slotId: string) => {
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setStatusNotice({
          tone: 'error',
          message: 'Lütfen geçerli bir görsel seçin (PNG, JPG, WebP).',
        });
        return;
      }
      setStatusNotice(null);
      try {
        // Foreground transparent PNG stays untouched to preserve alpha; background photos are scaled in one pass (1280x720, < 2 MB, zero filters).
        const isForegroundPng = slotId === FG_SLOT_KEY && file.type === 'image/png';
        const optimizedBlob = isForegroundPng
          ? file
          : (await optimizeCustomImageForThumbnail(file, { format: 'jpeg' })).blob;
        const objectUrl = URL.createObjectURL(optimizedBlob);
        assignSlotMedia(slotId, {
          sourceUrl: objectUrl,
          sourceName: file.name,
          isTempObjectUrl: true,
          persistBlob: optimizedBlob,
        });
        setStatusNotice({
          tone: 'ok',
          message: 'Kapak fotoğrafı güncellendi ve projeye kaydediliyor.',
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Fotoğraf yüklenemedi.';
        pushDiagnosticLog('ERROR', 'THUMBNAIL', `Fotoğraf yükleme hatası: ${file.name}`, err);
        setStatusNotice({ tone: 'error', message: msg });
      }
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
      const frameBlob = await fetch(captured.objectUrl).then((r) => r.blob());
      assignSlotMedia(videoPickerSlot, {
        sourceUrl: captured.objectUrl,
        sourceName: `${video.name} (${captureTimeSec.toFixed(1)}s)`,
        isTempObjectUrl: true,
        persistBlob: frameBlob,
      });
      setVideoPickerSlot(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Video karesi yakalanamadı.';
      pushDiagnosticLog('ERROR', 'THUMBNAIL', msg, err);
      setStatusNotice({ tone: 'error', message: msg });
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
        userContext: [draft.title, draft.accentText].filter(Boolean).join(' '),
        templateName: activeTemplate.name,
      });
      setAiSuggestions(res.suggestions);
      if (res.errorMessage) setAiNotice(res.errorMessage);
    } finally {
      setAiLoading(false);
    }
  }, [projectName, draft.title, draft.accentText, activeTemplate.name]);

  const handleApplySuggestion = useCallback((suggestion: string) => {
    const split = splitHeadlineForDualColor(suggestion);
    setDraft((prev) => ({
      ...prev,
      title: split.primary,
      accentText: split.accent,
    }));
    onContentChange?.('thumbnail');
    scheduleAutoPersist();
  }, [onContentChange, scheduleAutoPersist]);

  const handleExport = useCallback(
    async (formatOverride?: ThumbnailExportFormat) => {
      const fmt = formatOverride ?? draft.exportFormat;
      setIsExporting(true);
      setStatusNotice(null);
      if (autoSaveTimerRef.current !== null) {
        window.clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      try {
        const result = await exportThumbnailBlob(draft, loadedImages, fmt);
        const fileName = formatThumbnailFileName(
          [draft.title, draft.accentText].filter(Boolean).join(' '),
          fmt,
          draft.templateId
        );
        const nativeRes = await saveExportedImageToGallery(result.blob, fileName);

        // Single source of truth: persist saved thumbnail to project + IndexedDB + active YouTube upload ref
        if (onSaveThumbnail) {
          const persistedUrl = URL.createObjectURL(result.blob);
          const mimeType: 'image/jpeg' | 'image/png' =
            result.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
          const hasCustomSlot = Object.keys(customSlotBlobsRef.current).length > 0;
          const bundle: YouTubeThumbnailBundle = {
            blob: result.blob,
            objectUrl: persistedUrl,
            mimeType,
            extension: result.extension,
            byteSize: result.byteSize,
            templateId: activeTemplate.id,
            templateName: activeTemplate.name,
            draft,
            isCustom: true,
            source: hasCustomSlot ? 'upload' : 'template',
            updatedAt: Date.now(),
            savedGalleryLocation: nativeRes.savedLocation,
            savedGalleryUri: nativeRes.nativeUri,
          };
          await onSaveThumbnail(bundle, { ...customSlotBlobsRef.current }, {
            explicitSave: true,
            galleryLocation: nativeRes.savedLocation,
            galleryUri: nativeRes.nativeUri,
          });
          dirtyRef.current = false;
        }

        if (nativeRes.isNativeAndroid) {
          setStatusNotice({
            tone: result.underYouTubeLimit ? 'ok' : 'warn',
            message: result.underYouTubeLimit
              ? `Kapak fotoğrafı kaydedildi. (${nativeRes.savedLocation} · ${result.width}×${result.height} · ${formatBytesCompact(result.byteSize)})`
              : `Kapak fotoğrafı kaydedildi: ${nativeRes.savedLocation} (${formatBytesCompact(result.byteSize)}). YouTube 2 MB sınırı için JPG önerilir.`,
          });
        } else {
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
              ? `Kapak fotoğrafı kaydedildi. (${fileName} · ${result.width}×${result.height} · ${formatBytesCompact(result.byteSize)})`
              : `Kapak fotoğrafı kaydedildi: ${fileName} (${formatBytesCompact(result.byteSize)}). YouTube 2 MB sınırı için JPG önerilir.`,
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Kapak fotoğrafı kaydedilemedi.';
        pushDiagnosticLog('ERROR', 'THUMBNAIL', msg, err);
        setStatusNotice({ tone: 'error', message: msg });
      } finally {
        setIsExporting(false);
      }
    },
    [draft, loadedImages, activeTemplate.id, activeTemplate.name, onSaveThumbnail]
  );

  if (!open) return null;

  const selectedVideoObj = videoItems.find((v) => v.id === selectedVideoId);
  const selectedVideoDuration =
    selectedVideoObj?.duration && selectedVideoObj.duration > 0 ? selectedVideoObj.duration : 10;
  const fullPreviewTitle = [draft.title, draft.accentText].filter(Boolean).join(' ').trim();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kapak Fotosu Stüdyosu"
      className="fixed inset-0 z-[90] bg-[#08090B] text-[#F2F4F7] flex flex-col overflow-hidden"
    >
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
            onClick={handleCloseWithFlush}
            aria-label="Kapak Fotosu Stüdyosunu Kapat"
            className="w-9 h-9 rounded-lg inline-flex items-center justify-center text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
          <h2 className="font-display text-sm sm:text-base font-bold tracking-tight truncate">
            Kapak Fotosu
          </h2>
          <span className="hidden sm:inline-flex px-2 py-0.5 rounded bg-[#13161C] border border-[#252A34] text-[10px] font-mono font-semibold text-[#98A0AF] shrink-0">
            1280×720
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center p-0.5 rounded-lg bg-[#08090B] border border-[#1E222B]">
            {(['jpeg', 'png'] as const).map((fmt) => {
              const active = draft.exportFormat === fmt;
              return (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => {
                    setDraft((prev) => ({ ...prev, exportFormat: fmt }));
                    onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                  }}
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
        <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-5">
          {/* Preview + Compact Phone Feed Preview */}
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
                    {validation.filledSlotCount}/{validation.requiredSlotCount} arka plan
                    {draft.foregroundMedia?.sourceUrl ? ' + PNG' : ''}
                  </span>
                </div>

                <span className="text-[11px] text-[#7E8799]">
                  {activeTemplate.name} · YouTube &lt; 2 MB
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

            {/* Compact ~180px Phone Feed Preview + Readability Score */}
            <aside className="xl:w-[216px] shrink-0 rounded-xl border border-[#1E222B] bg-[#0D0F13] p-3 space-y-2">
              {(() => {
                const mobileReadability = evaluateMobileReadability({
                  coverText: fullPreviewTitle,
                  accentColor: draft.accentColor,
                  scenes,
                });
                const badgeCls =
                  mobileReadability.level === 'good'
                    ? 'border-[#10B981]/40 bg-[#10B981]/12 text-[#6EE7B7]'
                    : mobileReadability.level === 'fair'
                      ? 'border-[#F59E0B]/40 bg-[#F59E0B]/12 text-[#FDE68A]'
                      : 'border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FCA5A5]';
                return (
                  <>
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#C8CDD6]">
                        <Smartphone className="w-3.5 h-3.5 text-[#22D3EE]" />
                        <span>Mobil (180px)</span>
                      </div>
                      <span className={`px-1.5 py-0.5 rounded border text-[9px] font-mono font-bold ${badgeCls}`}>
                        {mobileReadability.score}/100
                      </span>
                    </div>
                    <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-2 space-y-1.5 w-[196px]">
                      <div className="relative rounded-md overflow-hidden aspect-video bg-[#13161C] w-[180px]">
                        <canvas
                          ref={miniPreviewCanvasRef}
                          width={320}
                          height={180}
                          className="w-full h-full block"
                        />
                        <span
                          aria-hidden="true"
                          className="absolute bottom-1 right-1 px-1 py-0.5 rounded bg-black/85 text-[9px] font-mono font-bold text-white leading-none"
                        >
                          12:45
                        </span>
                      </div>
                      <p className="text-[11px] font-semibold text-[#E5E7EB] leading-tight line-clamp-2">
                        {fullPreviewTitle || projectName || 'Kapak başlığı'}
                      </p>
                    </div>
                    <div className="text-[10px] text-[#98A0AF] leading-snug space-y-0.5">
                      <div className="font-semibold text-[#CBD5E1]">{mobileReadability.summary}</div>
                      <div>{mobileReadability.coverWordCount} kelime · kontrast {mobileReadability.contrastRatio}:1</div>
                      {mobileReadability.warnings[0] && (
                        <div className="text-[#FDE68A]">{mobileReadability.warnings[0]}</div>
                      )}
                    </div>
                  </>
                );
              })()}
            </aside>
          </div>

          {/* 20 Clean Edge-to-Edge Viral Templates */}
          <section className="space-y-3" aria-label="Kapak Şablonları">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E222B] pb-2.5">
              <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
                20 Tam Ekran Viral Kapak Şablonu
              </h3>
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                {(['all', 'minimal', 'viral', 'split', 'depth'] as const).map((cat) => {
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
                      <div className="text-[11px] font-bold text-[#F2F4F7] truncate">
                        {tpl.index}. {tpl.name}
                      </div>
                      <div className="text-[10px] font-mono text-[#7E8799]">
                        {tpl.slots.length} medya{tpl.textBehindForeground ? ' · 3D yazı' : ''}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Right Inspector: Yazı (2-part + 1-tap color) & Medya (+ Optional Foreground PNG) */}
        <aside className="lg:w-[364px] xl:w-[392px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#1E222B] bg-[#0D0F13] flex flex-col max-h-[44dvh] lg:max-h-none">
          <div className="shrink-0 grid grid-cols-2 border-b border-[#1E222B] bg-[#0A0B0E]">
            {(
              [
                { id: 'text', label: 'Yazı & Renk' },
                { id: 'media', label: `Medya (${activeTemplate.slots.length}+PNG)` },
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
            {inspectorTab === 'text' ? (
              <div className="space-y-4">
                {/* Part 1: Ana Yazı (Beyaz) + AI Suggestion */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="thumb-title" className="text-xs font-semibold text-[#E5E7EB]">
                      Ana Yazı (Beyaz)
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
                      <span>AI Öner</span>
                    </button>
                  </div>
                  <input
                    id="thumb-title"
                    type="text"
                    maxLength={48}
                    value={draft.title}
                    onChange={(e) => {
                      const nextTitle = e.target.value;
                      setDraft((prev) => ({ ...prev, title: nextTitle }));
                      onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                    }}
                    placeholder={activeTemplate.titlePlaceholder}
                    className="w-full min-h-[42px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-sm font-extrabold text-[#FFFFFF] placeholder:text-[#4E5666]"
                  />

                  {aiSuggestions.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {aiSuggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => handleApplySuggestion(s)}
                          className="px-2.5 py-1 rounded-lg border border-[#06B6D4]/40 bg-[#0F1B22] hover:bg-[#06B6D4]/20 text-[11px] font-bold text-[#E2E8F0] cursor-pointer"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}

                  {aiNotice && <p className="text-[11px] text-amber-300 leading-snug">{aiNotice}</p>}
                </div>

                {/* Part 2: Vurgu Yazısı (Renkli) */}
                <div className="space-y-1.5">
                  <label htmlFor="thumb-accent-text" className="text-xs font-semibold text-[#E5E7EB]">
                    Vurgu Yazısı (Renkli)
                  </label>
                  <input
                    id="thumb-accent-text"
                    type="text"
                    maxLength={36}
                    value={draft.accentText}
                    onChange={(e) => {
                      const nextAccent = e.target.value;
                      setDraft((prev) => ({ ...prev, accentText: nextAccent }));
                      onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                    }}
                    placeholder={activeTemplate.accentPlaceholder || 'Tek vurgu kelimesi'}
                    className="w-full min-h-[42px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-sm font-extrabold placeholder:text-[#4E5666]"
                    style={{ color: draft.accentColor }}
                  />
                </div>

                {/* One-tap Accent Color Swatches */}
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#C8CDD6]">Vurgu Rengi</div>
                  <div className="grid grid-cols-3 gap-2">
                    {THUMBNAIL_ACCENT_SWATCHES.map((swatch) => {
                      const active = draft.accentColor.toLowerCase() === swatch.hex.toLowerCase();
                      return (
                        <button
                          key={swatch.id}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({ ...prev, accentColor: swatch.hex }));
                            onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                          }}
                          className={`min-h-[36px] px-2 rounded-lg border flex items-center gap-2 text-[11px] font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'border-white bg-[#1B1F27] text-white'
                              : 'border-[#252A34] bg-[#13161C] text-[#98A0AF] hover:text-white'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full shrink-0 border border-black/30"
                            style={{ backgroundColor: swatch.hex }}
                          />
                          <span className="truncate">{swatch.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Viral Focus Overlays (Arrow, Giant ?, Before/After Split) — Zero Filter on User Media */}
                <div className="space-y-2.5 pt-2 border-t border-[#1E222B]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#C8CDD6]">Odak Öğeleri</span>
                    <span className="text-[9px] font-mono text-[#7E8799]">Filtresiz katman</span>
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({
                          ...prev,
                          focusOverlay: {
                            ...prev.focusOverlay,
                            showArrow: !prev.focusOverlay?.showArrow,
                            arrowPos: prev.focusOverlay?.arrowPos ?? { x: 0.56, y: 0.46, angleDeg: -28 },
                          },
                        }));
                        onContentChange?.('thumbnail');
                        scheduleAutoPersist();
                      }}
                      className={`min-h-[34px] px-1.5 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                        draft.focusOverlay?.showArrow
                          ? 'border-[#EF4444]/70 bg-[#EF4444]/15 text-[#FCA5A5]'
                          : 'border-[#252A34] bg-[#13161C] text-[#98A0AF] hover:text-white'
                      }`}
                    >
                      Kırmızı Ok
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({
                          ...prev,
                          focusOverlay: {
                            ...prev.focusOverlay,
                            showQuestionMark: !prev.focusOverlay?.showQuestionMark,
                            questionPos: prev.focusOverlay?.questionPos ?? { x: 0.78, y: 0.34 },
                          },
                        }));
                        onContentChange?.('thumbnail');
                        scheduleAutoPersist();
                      }}
                      className={`min-h-[34px] px-1.5 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                        draft.focusOverlay?.showQuestionMark
                          ? 'border-[#FACC15]/70 bg-[#FACC15]/15 text-[#FDE68A]'
                          : 'border-[#252A34] bg-[#13161C] text-[#98A0AF] hover:text-white'
                      }`}
                    >
                      Dev &quot;?&quot;
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({
                          ...prev,
                          focusOverlay: {
                            ...prev.focusOverlay,
                            showBeforeAfter: !prev.focusOverlay?.showBeforeAfter,
                            beforeLabel: prev.focusOverlay?.beforeLabel ?? 'ÖNCESİ',
                            afterLabel: prev.focusOverlay?.afterLabel ?? 'SONRASI',
                          },
                        }));
                        onContentChange?.('thumbnail');
                        scheduleAutoPersist();
                      }}
                      className={`min-h-[34px] px-1.5 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                        draft.focusOverlay?.showBeforeAfter
                          ? 'border-[#10B981]/70 bg-[#10B981]/15 text-[#6EE7B7]'
                          : 'border-[#252A34] bg-[#13161C] text-[#98A0AF] hover:text-white'
                      }`}
                    >
                      Önce/Sonra
                    </button>
                  </div>

                  {draft.focusOverlay?.showArrow && (
                    <div className="rounded-lg border border-[#252A34] bg-[#0B0D11] p-2.5 space-y-2 text-[10px] text-[#98A0AF]">
                      <div className="font-semibold text-[#FCA5A5]">Kırmızı Ok Konumu</div>
                      <label className="flex items-center justify-between gap-2">
                        <span>Yatay</span>
                        <input
                          type="range"
                          min={0.12}
                          max={0.88}
                          step={0.02}
                          value={draft.focusOverlay.arrowPos?.x ?? 0.56}
                          onChange={(e) => {
                            const x = Number(e.target.value);
                            setDraft((prev) => ({
                              ...prev,
                              focusOverlay: {
                                ...prev.focusOverlay,
                                arrowPos: {
                                  ...(prev.focusOverlay?.arrowPos ?? { x: 0.56, y: 0.46, angleDeg: -28 }),
                                  x,
                                },
                              },
                            }));
                            onContentChange?.('thumbnail');
                            scheduleAutoPersist();
                          }}
                          className="w-40 studio-slider"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2">
                        <span>Dikey</span>
                        <input
                          type="range"
                          min={0.12}
                          max={0.84}
                          step={0.02}
                          value={draft.focusOverlay.arrowPos?.y ?? 0.46}
                          onChange={(e) => {
                            const y = Number(e.target.value);
                            setDraft((prev) => ({
                              ...prev,
                              focusOverlay: {
                                ...prev.focusOverlay,
                                arrowPos: {
                                  ...(prev.focusOverlay?.arrowPos ?? { x: 0.56, y: 0.46, angleDeg: -28 }),
                                  y,
                                },
                              },
                            }));
                            onContentChange?.('thumbnail');
                            scheduleAutoPersist();
                          }}
                          className="w-40 studio-slider"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2">
                        <span>Açı</span>
                        <input
                          type="range"
                          min={-180}
                          max={180}
                          step={5}
                          value={draft.focusOverlay.arrowPos?.angleDeg ?? -28}
                          onChange={(e) => {
                            const angleDeg = Number(e.target.value);
                            setDraft((prev) => ({
                              ...prev,
                              focusOverlay: {
                                ...prev.focusOverlay,
                                arrowPos: {
                                  ...(prev.focusOverlay?.arrowPos ?? { x: 0.56, y: 0.46, angleDeg: -28 }),
                                  angleDeg,
                                },
                              },
                            }));
                            onContentChange?.('thumbnail');
                            scheduleAutoPersist();
                          }}
                          className="w-40 studio-slider"
                        />
                      </label>
                    </div>
                  )}

                  {draft.focusOverlay?.showQuestionMark && (
                    <div className="rounded-lg border border-[#252A34] bg-[#0B0D11] p-2.5 space-y-2 text-[10px] text-[#98A0AF]">
                      <div className="font-semibold text-[#FDE68A]">Soru İşareti (&quot;?&quot;) Konumu</div>
                      <label className="flex items-center justify-between gap-2">
                        <span>Yatay</span>
                        <input
                          type="range"
                          min={0.12}
                          max={0.88}
                          step={0.02}
                          value={draft.focusOverlay.questionPos?.x ?? 0.78}
                          onChange={(e) => {
                            const x = Number(e.target.value);
                            setDraft((prev) => ({
                              ...prev,
                              focusOverlay: {
                                ...prev.focusOverlay,
                                questionPos: {
                                  ...(prev.focusOverlay?.questionPos ?? { x: 0.78, y: 0.34 }),
                                  x,
                                },
                              },
                            }));
                            onContentChange?.('thumbnail');
                            scheduleAutoPersist();
                          }}
                          className="w-40 studio-slider"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-2">
                        <span>Dikey</span>
                        <input
                          type="range"
                          min={0.14}
                          max={0.82}
                          step={0.02}
                          value={draft.focusOverlay.questionPos?.y ?? 0.34}
                          onChange={(e) => {
                            const y = Number(e.target.value);
                            setDraft((prev) => ({
                              ...prev,
                              focusOverlay: {
                                ...prev.focusOverlay,
                                questionPos: {
                                  ...(prev.focusOverlay?.questionPos ?? { x: 0.78, y: 0.34 }),
                                  y,
                                },
                              },
                            }));
                            onContentChange?.('thumbnail');
                            scheduleAutoPersist();
                          }}
                          className="w-40 studio-slider"
                        />
                      </label>
                    </div>
                  )}

                  {draft.focusOverlay?.showBeforeAfter && (
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        maxLength={14}
                        value={draft.focusOverlay.beforeLabel ?? 'ÖNCESİ'}
                        onChange={(e) => {
                          const beforeLabel = e.target.value;
                          setDraft((prev) => ({
                            ...prev,
                            focusOverlay: { ...prev.focusOverlay, beforeLabel },
                          }));
                          onContentChange?.('thumbnail');
                          scheduleAutoPersist();
                        }}
                        placeholder="ÖNCESİ"
                        className="min-h-[34px] rounded-lg border border-[#252A34] bg-[#13161C] px-2.5 text-[11px] font-bold text-[#FCA5A5]"
                      />
                      <input
                        type="text"
                        maxLength={14}
                        value={draft.focusOverlay.afterLabel ?? 'SONRASI'}
                        onChange={(e) => {
                          const afterLabel = e.target.value;
                          setDraft((prev) => ({
                            ...prev,
                            focusOverlay: { ...prev.focusOverlay, afterLabel },
                          }));
                          onContentChange?.('thumbnail');
                          scheduleAutoPersist();
                        }}
                        placeholder="SONRASI"
                        className="min-h-[34px] rounded-lg border border-[#252A34] bg-[#13161C] px-2.5 text-[11px] font-bold text-[#6EE7B7]"
                      />
                    </div>
                  )}
                </div>

                {/* Context-only optional controls (never clutter unrelated templates) */}
                {activeTemplate.supportsTag && (
                  <div className="space-y-1.5 pt-1 border-t border-[#1E222B]">
                    <label htmlFor="thumb-tag" className="text-xs font-semibold text-[#C8CDD6]">
                      Eğik Etiket
                    </label>
                    <input
                      id="thumb-tag"
                      type="text"
                      maxLength={16}
                      value={draft.tag}
                      onChange={(e) => {
                        const nextTag = e.target.value;
                        setDraft((prev) => ({ ...prev, tag: nextTag }));
                        onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                      }}
                      placeholder={activeTemplate.tagPlaceholder || 'PART 2'}
                      className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-xs font-bold text-[#F2F4F7] placeholder:text-[#4E5666]"
                    />
                    <div className="flex flex-wrap gap-1">
                      {THUMBNAIL_QUICK_TAGS.map((t) => (
                        <button
                          key={t}
                          type="button"
                          onClick={() => {
                            setDraft((prev) => ({ ...prev, tag: t }));
                            onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                          }}
                          className="px-2 py-0.5 rounded bg-[#1B1F27] hover:bg-[#262C38] border border-[#2A303E] text-[10px] font-bold text-[#CBD5E1] cursor-pointer"
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeTemplate.supportsNumber && (
                  <div className="space-y-1 pt-1 border-t border-[#1E222B]">
                    <label htmlFor="thumb-number" className="text-xs font-semibold text-[#C8CDD6]">
                      Büyük Rakam / Etiket
                    </label>
                    <input
                      id="thumb-number"
                      type="text"
                      maxLength={6}
                      value={draft.bigNumber}
                      onChange={(e) => {
                        const nextNum = e.target.value;
                        setDraft((prev) => ({ ...prev, bigNumber: nextNum }));
                        onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                      }}
                      placeholder={activeTemplate.numberPlaceholder || '2'}
                      className="w-full min-h-[38px] rounded-lg border border-[#252A34] bg-[#13161C] px-3 text-sm font-mono font-extrabold text-[#FACC15] placeholder:text-[#4E5666]"
                    />
                  </div>
                )}

                {activeTemplate.supportsChoices && (
                  <div className="grid grid-cols-2 gap-2 pt-1 border-t border-[#1E222B]">
                    <div className="space-y-1">
                      <label htmlFor="thumb-choice-l" className="text-[11px] font-semibold text-[#C8CDD6]">
                        Sol Seçim
                      </label>
                      <input
                        id="thumb-choice-l"
                        type="text"
                        maxLength={14}
                        value={draft.choiceLeft}
                        onChange={(e) => {
                          const nextLeft = e.target.value;
                          setDraft((prev) => ({ ...prev, choiceLeft: nextLeft }));
                          onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                        }}
                        className="w-full min-h-[36px] rounded-lg border border-[#252A34] bg-[#13161C] px-2.5 text-xs font-bold text-[#F2F4F7]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="thumb-choice-r" className="text-[11px] font-semibold text-[#C8CDD6]">
                        Sağ Seçim
                      </label>
                      <input
                        id="thumb-choice-r"
                        type="text"
                        maxLength={14}
                        value={draft.choiceRight}
                        onChange={(e) => {
                          const nextRight = e.target.value;
                          setDraft((prev) => ({ ...prev, choiceRight: nextRight }));
                          onContentChange?.('thumbnail');
                      scheduleAutoPersist();
                        }}
                        className="w-full min-h-[36px] rounded-lg border border-[#252A34] bg-[#13161C] px-2.5 text-xs font-bold text-[#F2F4F7]"
                      />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3.5">
                {/* Background full-bleed slots */}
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
                          <div className="text-[10px] font-semibold text-[#7E8799]">Projeden Seç</div>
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

                {/* Optional transparent PNG Foreground Character / Logo slot */}
                <div className="rounded-xl border border-dashed border-[#06B6D4]/40 bg-[#0D1419] p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Layers className="w-4 h-4 text-[#22D3EE] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#F2F4F7]">
                          Ön Plan Karakter / Logo
                        </div>
                        <div className="text-[10px] text-[#7E8799] truncate">
                          {draft.foregroundMedia?.sourceName || `İsteğe bağlı şeffaf PNG · ${activeTemplate.foreground.hint}`}
                        </div>
                      </div>
                    </div>
                    {draft.foregroundMedia?.sourceUrl && (
                      <button
                        type="button"
                        onClick={() => clearSlotMedia(FG_SLOT_KEY)}
                        aria-label="Ön plan PNG temizle"
                        className="p-1.5 rounded-lg text-[#8A92A2] hover:text-red-300 hover:bg-red-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      pendingUploadSlotRef.current = FG_SLOT_KEY;
                      fileInputRef.current?.click();
                    }}
                    className="w-full inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#06B6D4]/40 bg-[#131C23] hover:bg-[#192630] text-[11px] font-semibold text-[#E2E8F0] cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#22D3EE]" />
                    <span>Şeffaf PNG Seç</span>
                  </button>

                  {imageItems.length > 0 && (
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                      {imageItems.map((img) => {
                        const selected = draft.foregroundMedia?.mediaId === img.id;
                        return (
                          <button
                            key={img.id}
                            type="button"
                            onClick={() =>
                              assignSlotMedia(FG_SLOT_KEY, {
                                mediaId: img.id,
                                sourceUrl: img.url,
                                sourceName: img.name,
                                isTempObjectUrl: false,
                              })
                            }
                            title={img.name}
                            className={`shrink-0 w-12 h-12 rounded-md overflow-hidden border transition-colors cursor-pointer bg-black/40 ${
                              selected
                                ? 'border-[#06B6D4] ring-1 ring-[#06B6D4]'
                                : 'border-white/15 hover:border-white/40'
                            }`}
                          >
                            <img
                              src={img.url}
                              alt={img.name}
                              className="w-full h-full object-contain"
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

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
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
