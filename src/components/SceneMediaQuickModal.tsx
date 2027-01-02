import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
  Type,
  X,
} from 'lucide-react';
import { MediaItem, MediaScene, VideoFormat } from '../types';
import {
  StockCandidate,
  StockMediaSource,
  isProperNounOrBrandQuery,
  searchInteractiveStockMedia,
} from '../zero/stockMediaFetcher';
import { loadStockMediaKeys } from '../aiDirector/settings';
import { getActiveKey } from '../pedro/apiVault';

export interface SceneMediaQuickModalProps {
  open: boolean;
  scene?: MediaScene;
  slotIndex: number;
  slotLabel?: string;
  currentMedia?: MediaItem;
  format: VideoFormat;
  onClose: () => void;
  onPickStockCandidate: (
    candidate: StockCandidate,
    sceneId: string,
    slotIndex: number
  ) => Promise<boolean>;
  onPickGalleryFiles: (
    files: FileList,
    sceneId: string,
    slotIndex: number
  ) => Promise<void>;
  onConvertToTitleScene: (scene: MediaScene) => void;
}

const VISUAL_ACCEPT_ATTR =
  '.png,.jpg,.jpeg,.webp,.mp4,.webm,image/png,image/jpeg,image/webp,video/mp4,video/webm';

function formatShortDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const rounded = Math.round(sec);
  const m = Math.floor(rounded / 60);
  const s = rounded % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function SceneMediaQuickModal({
  open,
  scene,
  slotIndex,
  slotLabel,
  currentMedia,
  format,
  onClose,
  onPickStockCandidate,
  onPickGalleryFiles,
  onConvertToTitleScene,
}: SceneMediaQuickModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const [searchOpen, setSearchOpen] = useState(false);
  const [source, setSource] = useState<StockMediaSource>('wikimedia');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<StockCandidate[]>([]);
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [missingPixabayKey, setMissingPixabayKey] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [uploadingGallery, setUploadingGallery] = useState(false);

  const pixabayKey = useMemo(() => {
    if (!open) return '';
    const stock = loadStockMediaKeys();
    return (stock.pixabayApiKey || getActiveKey('pixabay') || '').trim();
  }, [open]);

  const initialQuery = useMemo(() => {
    if (!scene) return '';
    const matched = currentMedia?.stockAttribution?.matchedQuery?.trim();
    const rawTitle = (scene.title || '').trim();
    const rawSub = (scene.subtitle || '').trim();
    const cleanTitle =
      rawTitle && !/^yeni\s+sahne$/i.test(rawTitle) ? rawTitle : '';
    return matched || cleanTitle || rawSub.slice(0, 48);
  }, [scene, currentMedia]);

  const runSearch = useCallback(
    async (targetQuery: string, targetSource: StockMediaSource) => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;

      const trimmed = targetQuery.trim();
      if (!trimmed) {
        setResults([]);
        setSearchNotice('Arama yapmak için sahne konusunu veya özel ismi yazın.');
        setMissingPixabayKey(false);
        return;
      }

      setSearching(true);
      setSearchNotice(null);
      setMissingPixabayKey(false);

      try {
        const res = await searchInteractiveStockMedia({
          query: trimmed,
          source: targetSource,
          targetFormat: format,
          pixabayApiKey: pixabayKey,
          signal: ctrl.signal,
        });
        if (ctrl.signal.aborted) return;
        setResults(res.candidates);
        setMissingPixabayKey(Boolean(res.missingKeyForSource));
        setSearchNotice(res.warning ?? null);
      } catch {
        if (!ctrl.signal.aborted) {
          setResults([]);
          setSearchNotice('Arama sırasında bağlantı hatası oluştu.');
        }
      } finally {
        if (!ctrl.signal.aborted) {
          setSearching(false);
        }
      }
    },
    [format, pixabayKey]
  );

  // Reset modal state cleanly whenever opened on a scene
  useEffect(() => {
    if (!open || !scene) {
      searchAbortRef.current?.abort();
      return;
    }
    const defaultSrc: StockMediaSource =
      isProperNounOrBrandQuery(initialQuery) || !pixabayKey ? 'wikimedia' : 'pixabay';
    setSearchOpen(false);
    setSource(defaultSrc);
    setQuery(initialQuery);
    setResults([]);
    setSearchNotice(null);
    setMissingPixabayKey(false);
    setApplyingId(null);
    setUploadingGallery(false);

    return () => {
      searchAbortRef.current?.abort();
    };
  }, [open, scene?.id, slotIndex, initialQuery, pixabayKey]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applyingId && !uploadingGallery) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, applyingId, uploadingGallery, onClose]);

  if (!open || !scene) return null;

  const busy = Boolean(applyingId) || uploadingGallery;

  const handleOpenSearch = () => {
    const nextOpen = true;
    setSearchOpen(nextOpen);
    const preferredSrc: StockMediaSource =
      isProperNounOrBrandQuery(query) || !pixabayKey ? 'wikimedia' : source;
    setSource(preferredSrc);
    if (query.trim()) {
      void runSearch(query, preferredSrc);
    }
  };

  const handleSwitchSource = (nextSrc: StockMediaSource) => {
    setSource(nextSrc);
    if (query.trim()) {
      void runSearch(query, nextSrc);
    } else {
      setResults([]);
      setSearchNotice(null);
    }
  };

  const handleApplyCandidate = async (cand: StockCandidate) => {
    if (busy) return;
    setApplyingId(`${cand.provider}:${cand.id}`);
    setSearchNotice(null);
    try {
      const ok = await onPickStockCandidate(cand, scene.id, slotIndex);
      if (ok) {
        onClose();
      } else {
        setSearchNotice('Seçilen medya indirilemedi; başka bir sonuç deneyin.');
      }
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scene-media-quick-title"
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={VISUAL_ACCEPT_ATTR}
        onChange={async (e) => {
          const files = e.target.files;
          if (!files || files.length === 0) return;
          setUploadingGallery(true);
          try {
            await onPickGalleryFiles(files, scene.id, slotIndex);
            onClose();
          } finally {
            setUploadingGallery(false);
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-[#252A34] bg-[#0D0F13] shadow-[0_24px_64px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        {/* Header */}
        <div className="shrink-0 px-4 py-3.5 border-b border-[#1E222B] bg-[#101318] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="scene-media-quick-title"
              className="text-sm font-bold text-[#F2F4F7] truncate"
            >
              Medya Değiştir{slotLabel ? ` · ${slotLabel}` : ''}
            </h2>
            <p className="text-[11px] text-[#8A92A2] truncate mt-0.5">
              {scene.title || 'Medya Sahnesi'}
              {currentMedia ? ` · Mevcut: ${currentMedia.name}` : ' · Henüz medya seçilmedi'}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-xl bg-[#161A22] hover:bg-[#1F2530] border border-[#252A34] inline-flex items-center justify-center text-[#98A0AF] hover:text-white disabled:opacity-40 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3.5">
          {/* 3 Quick Action Options */}
          <div className={searchOpen ? 'grid grid-cols-3 gap-2' : 'space-y-2.5'}>
            <button
              type="button"
              disabled={busy}
              onClick={handleOpenSearch}
              className={`rounded-xl border transition-all text-left cursor-pointer disabled:opacity-50 ${
                searchOpen
                  ? 'p-2.5 bg-[#06B6D4]/15 border-[#06B6D4]/60 text-[#E0F2FE] flex flex-col items-center text-center gap-1.5'
                  : 'w-full p-3.5 bg-[#13161C] hover:bg-[#181D26] border-[#222732] hover:border-[#06B6D4]/55 flex items-center gap-3'
              }`}
            >
              <div
                className={`rounded-xl flex items-center justify-center shrink-0 ${
                  searchOpen
                    ? 'w-8 h-8 bg-[#06B6D4]/20 text-[#22D3EE]'
                    : 'w-10 h-10 bg-[#06B6D4]/15 text-[#22D3EE]'
                }`}
              >
                <Search className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs sm:text-sm font-bold text-[#F2F4F7] leading-tight">
                  Farklı Ara
                </div>
                {!searchOpen && (
                  <p className="mt-0.5 text-[11px] text-[#8A92A2] leading-snug">
                    Wikimedia Commons (ücretsiz/anahtarsız) veya Pixabay sonuçlarından seçip tek tıkla uygula
                  </p>
                )}
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-xl border transition-all text-left cursor-pointer disabled:opacity-50 ${
                searchOpen
                  ? 'p-2.5 bg-[#13161C] hover:bg-[#181D26] border-[#222732] flex flex-col items-center text-center gap-1.5'
                  : 'w-full p-3.5 bg-[#13161C] hover:bg-[#181D26] border-[#222732] hover:border-[#10B981]/55 flex items-center gap-3'
              }`}
            >
              <div
                className={`rounded-xl flex items-center justify-center shrink-0 ${
                  searchOpen
                    ? 'w-8 h-8 bg-[#10B981]/15 text-[#34D399]'
                    : 'w-10 h-10 bg-[#10B981]/15 text-[#34D399]'
                }`}
              >
                {uploadingGallery ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FolderOpen className="w-4 h-4" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs sm:text-sm font-bold text-[#F2F4F7] leading-tight">
                  {uploadingGallery ? 'Yükleniyor…' : 'Galeriden Seç'}
                </div>
                {!searchOpen && (
                  <p className="mt-0.5 text-[11px] text-[#8A92A2] leading-snug">
                    Cihazınızdan kendi ekran görüntünüzü, fotoğrafınızı veya videonuzu seçip anında yerleştirin
                  </p>
                )}
              </div>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                onConvertToTitleScene(scene);
                onClose();
              }}
              className={`rounded-xl border transition-all text-left cursor-pointer disabled:opacity-50 ${
                searchOpen
                  ? 'p-2.5 bg-[#13161C] hover:bg-[#22191E] border-[#222732] hover:border-[#F59E0B]/45 flex flex-col items-center text-center gap-1.5'
                  : 'w-full p-3.5 bg-[#13161C] hover:bg-[#1C1A16] border-[#222732] hover:border-[#F59E0B]/55 flex items-center gap-3'
              }`}
            >
              <div
                className={`rounded-xl flex items-center justify-center shrink-0 ${
                  searchOpen
                    ? 'w-8 h-8 bg-[#F59E0B]/15 text-[#FBBF24]'
                    : 'w-10 h-10 bg-[#F59E0B]/15 text-[#FBBF24]'
                }`}
              >
                <Type className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-xs sm:text-sm font-bold text-[#F2F4F7] leading-tight">
                  Sadece Başlık Yap
                </div>
                {!searchOpen && (
                  <p className="mt-0.5 text-[11px] text-[#8A92A2] leading-snug">
                    Görseli kaldırıp sahneyi temiz bir Başlık / Metin sahnesine dönüştürün
                  </p>
                )}
              </div>
            </button>
          </div>

          {/* Search Browser Drawer ("Farklı Ara") */}
          {searchOpen && (
            <div className="space-y-3 pt-2 border-t border-[#1E222B]">
              {/* Source Switcher: Wikimedia (Keyless) / Pixabay */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#08090B] border border-[#1E222B]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSwitchSource('wikimedia')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    source === 'wikimedia'
                      ? 'bg-[#18222C] text-[#67E8F9] ring-1 ring-[#06B6D4]/45'
                      : 'text-[#8A92A2] hover:text-[#F2F4F7]'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>Wikimedia</span>
                  <span className="text-[10px] font-normal text-[#34D399]">Ücretsiz</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSwitchSource('pixabay')}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                    source === 'pixabay'
                      ? 'bg-[#18222C] text-[#67E8F9] ring-1 ring-[#06B6D4]/45'
                      : 'text-[#8A92A2] hover:text-[#F2F4F7]'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>Pixabay</span>
                </button>
              </div>

              {/* Search Input Bar */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runSearch(query, source);
                }}
                className="flex items-center gap-2"
              >
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Örn: Flappy Bird, Android, volkan..."
                    aria-label="Medya arama sorgusu"
                    className="w-full min-h-[40px] rounded-xl bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] outline-none pl-9 pr-3 text-xs text-[#F2F4F7] placeholder:text-[#5F6777]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={searching || busy}
                  className="min-h-[40px] px-4 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#051014] text-xs font-bold transition-colors shrink-0 cursor-pointer"
                >
                  {searching ? 'Aranıyor…' : 'Ara'}
                </button>
              </form>

              {/* Status / Feedback */}
              {searching && (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-[#98A0AF]">
                  <Loader2 className="w-5 h-5 animate-spin text-[#22D3EE]" />
                  <span>
                    {source === 'wikimedia' ? 'Wikimedia Commons' : 'Pixabay'} sonuçları aranıyor…
                  </span>
                </div>
              )}

              {!searching && searchNotice && results.length === 0 && (
                <div className="rounded-xl border border-[#252A34] bg-[#13161C] p-4 text-center space-y-2.5">
                  <p className="text-xs text-[#CBD5E1] leading-relaxed">{searchNotice}</p>
                  {missingPixabayKey && (
                    <button
                      type="button"
                      onClick={() => handleSwitchSource('wikimedia')}
                      className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg bg-[#06B6D4]/15 hover:bg-[#06B6D4]/25 border border-[#06B6D4]/40 text-xs font-semibold text-[#67E8F9] cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>Wikimedia ile Ücretsiz Ara</span>
                    </button>
                  )}
                </div>
              )}

              {/* Results Grid */}
              {!searching && results.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {results.map((cand) => {
                    const candKey = `${cand.provider}:${cand.id}`;
                    const isApplying = applyingId === candKey;
                    const dur = formatShortDuration(cand.durationSec);
                    return (
                      <button
                        key={candKey}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleApplyCandidate(cand)}
                        className="group relative rounded-xl border border-[#222732] hover:border-[#06B6D4] bg-[#08090B] overflow-hidden text-left transition-all cursor-pointer disabled:opacity-60"
                      >
                        <div className="relative aspect-video w-full bg-[#11141B] overflow-hidden">
                          {cand.thumbnailUrl ? (
                            <img
                              src={cand.thumbnailUrl}
                              alt={cand.description || cand.tags || 'Medya önizleme'}
                              loading="lazy"
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[#4B5363]">
                              {cand.kind === 'video' ? (
                                <Film className="w-6 h-6" />
                              ) : (
                                <ImageIcon className="w-6 h-6" />
                              )}
                            </div>
                          )}

                          {/* Provider + Kind badge */}
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-semibold text-[#E2E8F0] backdrop-blur-xs">
                            {cand.provider === 'wikimedia' ? 'Wikimedia' : 'Pixabay'}
                          </span>

                          {cand.kind === 'video' && dur && (
                            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono tabular-nums text-[#34D399]">
                              {dur}
                            </span>
                          )}

                          {/* Applying overlay */}
                          {isApplying ? (
                            <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center gap-1 text-[11px] font-semibold text-[#67E8F9]">
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Ekleniyor…</span>
                            </div>
                          ) : (
                            <div className="absolute inset-x-0 bottom-0 p-1.5 bg-gradient-to-t from-black/85 via-black/40 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-end">
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#06B6D4] text-[#051014] text-[10px] font-bold">
                                <Check className="w-3 h-3" />
                                Uygula
                              </span>
                            </div>
                          )}
                        </div>

                        <div className="p-2">
                          <div className="text-[11px] font-medium text-[#E2E8F0] truncate">
                            {cand.description || cand.tags || 'Medya'}
                          </div>
                          <div className="mt-0.5 text-[10px] font-mono tabular-nums text-[#677080] truncate">
                            {cand.width}×{cand.height} · {cand.author}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
