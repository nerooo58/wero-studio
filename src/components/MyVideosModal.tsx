import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Film,
  FolderOpen,
  Layers,
  Pencil,
  Play,
  Plus,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { formatFileSize, formatTime } from '../engine/easing';
import { getTotalDuration } from '../engine/timeline';
import { resolvePlayableVideoUrl } from '../engine/exportHelpers';
import { ExportedVideoMeta, SavedProjectRecord, loadExportedVideoRecord } from '../storage/studioStorage';

interface MyVideosModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: 'auto' | ModalTab;
  projects: SavedProjectRecord[];
  activeProjectId: string;
  exportedVideos: ExportedVideoMeta[];
  onSelectProject: (projectId: string) => void;
  onCreateProject: () => void;
  onDuplicateProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onShareOrDownloadExport: (meta: ExportedVideoMeta) => Promise<void>;
  onDeleteExportedVideo: (id: string) => void;
}

type ModalTab = 'exports' | 'projects';

function formatSavedDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('tr-TR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function MyVideosModal({
  open,
  onClose,
  initialTab = 'auto',
  projects,
  activeProjectId,
  exportedVideos,
  onSelectProject,
  onCreateProject,
  onDuplicateProject,
  onRenameProject,
  onDeleteProject,
  onShareOrDownloadExport,
  onDeleteExportedVideo,
}: MyVideosModalProps) {
  const [tab, setTab] = useState<ModalTab>('exports');
  const [playingVideo, setPlayingVideo] = useState<{
    meta: ExportedVideoMeta;
    url: string;
  } | null>(null);
  const [busyVideoId, setBusyVideoId] = useState<string | null>(null);
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');

  const isNativeAndroid =
    Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  useEffect(() => {
    if (!open) {
      setEditingProjectId(null);
      setPlayingVideo((prev) => {
        if (prev?.url.startsWith('blob:')) URL.revokeObjectURL(prev.url);
        return null;
      });
      return;
    }
    if (initialTab === 'projects' || initialTab === 'exports') {
      setTab(initialTab);
    } else {
      setTab(exportedVideos.length > 0 ? 'exports' : 'projects');
    }
  }, [open, initialTab, exportedVideos.length]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (playingVideo) {
          if (playingVideo.url.startsWith('blob:')) {
            URL.revokeObjectURL(playingVideo.url);
          }
          setPlayingVideo(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, playingVideo, onClose]);

  if (!open) return null;

  const handleWatchVideo = async (meta: ExportedVideoMeta) => {
    setBusyVideoId(meta.id);
    try {
      const diskUri = meta.nativeUri || meta.previewUri || null;
      let playUrl: string | null = resolvePlayableVideoUrl({
        previewUrl: meta.previewUri,
        nativeUri: meta.nativeUri,
      });

      // Only query IndexedDB when no native URI / preview URI is already stored (e.g., web blobs)
      if (!playUrl || !diskUri) {
        const rec = await loadExportedVideoRecord(meta.id);
        playUrl = resolvePlayableVideoUrl({
          previewUrl: rec?.previewUri,
          nativeUri: rec?.nativeUri || meta.nativeUri,
        });
        if (!playUrl && rec?.blob) {
          playUrl = URL.createObjectURL(rec.blob);
        }
      }
      if (!playUrl) return;

      const resolvedUrl = playUrl;
      setPlayingVideo((prev) => {
        if (prev?.url.startsWith('blob:')) URL.revokeObjectURL(prev.url);
        return { meta, url: resolvedUrl };
      });
    } finally {
      setBusyVideoId(null);
    }
  };

  const handleShareClick = async (meta: ExportedVideoMeta) => {
    setBusyVideoId(meta.id);
    try {
      await onShareOrDownloadExport(meta);
    } finally {
      setBusyVideoId(null);
    }
  };

  const closePlayer = () => {
    if (playingVideo) {
      if (playingVideo.url.startsWith('blob:')) {
        URL.revokeObjectURL(playingVideo.url);
      }
      setPlayingVideo(null);
    }
  };

  const commitRename = (projectId: string) => {
    const trimmed = nameDraft.trim();
    if (trimmed) {
      onRenameProject(projectId, trimmed);
    }
    setEditingProjectId(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="my-videos-title"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl max-h-[88dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#0D0F13] border border-[#252A34] shadow-[0_24px_64px_rgba(0,0,0,0.7)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#1E222B] flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <h2
              id="my-videos-title"
              className="font-display text-base sm:text-lg font-bold text-[#F2F4F7] truncate"
            >
              Videolarım
            </h2>
            <p className="mt-0.5 text-xs text-[#8A92A2] truncate">
              Projeleriniz, medyalarınız ve dışa aktarılan videolar cihazınıza otomatik kaydedilir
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

        {/* Segmented Sub-tabs */}
        <div className="px-4 sm:px-5 py-3 border-b border-[#1E222B] bg-[#08090B] shrink-0">
          <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#13161C] border border-[#1E222B]">
            <button
              type="button"
              onClick={() => setTab('exports')}
              className={`min-h-[42px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'exports'
                  ? 'bg-[#1B1F27] text-[#F2F4F7]'
                  : 'text-[#8A92A2] hover:text-[#F2F4F7]'
              }`}
            >
              <Film className="w-4 h-4 text-[#22D3EE] shrink-0" />
              <span>Videolar ({exportedVideos.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('projects')}
              className={`min-h-[42px] px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap ${
                tab === 'projects'
                  ? 'bg-[#1B1F27] text-[#F2F4F7]'
                  : 'text-[#8A92A2] hover:text-[#F2F4F7]'
              }`}
            >
              <Layers className="w-4 h-4 text-[#34D399] shrink-0" />
              <span>Taslak Projeler ({projects.length})</span>
            </button>
          </div>
        </div>

        {/* Embedded Video Player when watching a saved export */}
        {playingVideo && (
          <div className="p-4 border-b border-[#1E222B] bg-[#050608] shrink-0 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F2F4F7] truncate">
                  {playingVideo.meta.title}
                </div>
                <div className="text-[11px] font-mono text-[#8A92A2] truncate">
                  {playingVideo.meta.format} · {formatTime(playingVideo.meta.duration)} ·{' '}
                  {formatFileSize(playingVideo.meta.size)}
                </div>
              </div>
              <button
                type="button"
                onClick={closePlayer}
                className="min-h-[38px] px-3.5 rounded-xl bg-[#13161C] hover:bg-[#1B1F27] border border-[#1E222B] text-xs font-semibold text-[#CBD5E1] cursor-pointer shrink-0"
              >
                Oynatıcıyı Kapat
              </button>
            </div>
            <div className="w-full flex items-center justify-center bg-black rounded-xl overflow-hidden border border-[#1E222B]">
              <video
                src={playingVideo.url}
                controls
                autoPlay
                playsInline
                className="max-h-[38dvh] w-auto max-w-full"
              />
            </div>
          </div>
        )}

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0 space-y-3">
          {tab === 'exports' && (
            <>
              {exportedVideos.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#2A2F3B] bg-[#13161C] p-7 text-center">
                  <div className="w-11 h-11 rounded-xl bg-[#06B6D4]/15 flex items-center justify-center mx-auto mb-3">
                    <Film className="w-5 h-5 text-[#22D3EE]" />
                  </div>
                  <p className="text-sm font-semibold text-[#F2F4F7]">
                    Henüz dışa aktarılmış video yok
                  </p>
                  <p className="mt-1 text-xs text-[#8A92A2] max-w-xs mx-auto">
                    Dışa Aktar ile ürettiğiniz videolar burada saklanır ve istediğiniz zaman tekrar izleyip paylaşabilirsiniz.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {exportedVideos.map((v) => {
                    const isBusy = busyVideoId === v.id;
                    return (
                      <div
                        key={v.id}
                        className="rounded-2xl border border-[#1E222B] bg-[#13161C] p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-1.5 py-0.5 rounded-md bg-[#08090B] border border-[#1E222B] text-[10px] font-mono font-semibold text-[#67E8F9] shrink-0">
                                {v.format}
                              </span>
                              <span className="text-sm font-semibold text-[#F2F4F7] truncate">
                                {v.title}
                              </span>
                            </div>
                            <div className="mt-1.5 text-[11px] font-mono tabular-nums text-[#8A92A2] flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span>{formatTime(v.duration)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatFileSize(v.size)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{v.extension.toUpperCase()}</span>
                              <span aria-hidden="true">·</span>
                              <span>{formatSavedDate(v.createdAt)}</span>
                            </div>
                            {v.savedLocation && (
                              <div className="mt-1 text-[11px] text-[#6EE7B7]/85 truncate">
                                Konum: {v.savedLocation}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleWatchVideo(v)}
                            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-50 text-[#051014] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>İzle</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleShareClick(v)}
                            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#08090B] hover:bg-[#1B1F27] border border-[#1E222B] disabled:opacity-50 text-[#E2E8F0] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            {isNativeAndroid ? (
                              <>
                                <Share2 className="w-3.5 h-3.5 text-[#22D3EE]" />
                                <span>Paylaş / Kaydet</span>
                              </>
                            ) : (
                              <>
                                <Download className="w-3.5 h-3.5 text-[#22D3EE]" />
                                <span>İndir</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (playingVideo?.meta.id === v.id) closePlayer();
                              onDeleteExportedVideo(v.id);
                            }}
                            aria-label={`${v.title} videosunu sil`}
                            className="w-11 h-11 rounded-xl bg-[#08090B] border border-[#1E222B] text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#2D1B20] hover:border-[#F87171]/30 inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {tab === 'projects' && (
            <>
              <button
                type="button"
                onClick={() => {
                  onCreateProject();
                  onClose();
                }}
                className="w-full min-h-[44px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-none"
              >
                <Plus className="w-4 h-4" />
                <span>Yeni Video Projesi Başlat</span>
              </button>

              <div className="space-y-2.5">
                {projects.map((p) => {
                  const isActive = p.id === activeProjectId;
                  const totalDur = getTotalDuration(p.scenes);
                  const isEditing = editingProjectId === p.id;

                  return (
                    <div
                      key={p.id}
                      className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                        isActive
                          ? 'bg-[#112026] border-[#06B6D4] ring-1 ring-[#06B6D4]/30'
                          : 'bg-[#13161C] border-[#1E222B]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          {isEditing ? (
                            <div className="flex items-center gap-2">
                              <input
                                type="text"
                                value={nameDraft}
                                autoFocus
                                onChange={(e) => setNameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') commitRename(p.id);
                                  if (e.key === 'Escape') setEditingProjectId(null);
                                }}
                                className="flex-1 min-w-0 min-h-[42px] rounded-xl bg-[#08090B] border border-[#06B6D4] px-3 text-sm text-[#F2F4F7] focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => commitRename(p.id)}
                                className="w-11 h-11 rounded-xl bg-[#06B6D4] text-[#051014] inline-flex items-center justify-center shrink-0 cursor-pointer"
                                aria-label="Adı Kaydet"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-1.5 py-0.5 rounded-md bg-[#08090B] border border-[#1E222B] text-[10px] font-mono font-semibold text-[#67E8F9] shrink-0">
                                {p.settings.format}
                              </span>
                              <span className="text-sm font-semibold text-[#F2F4F7] truncate">
                                {p.name}
                              </span>
                              {isActive && (
                                <span className="px-2 py-0.5 rounded-full bg-[#06B6D4]/20 text-[#67E8F9] text-[10px] font-semibold shrink-0">
                                  Açık
                                </span>
                              )}
                            </div>
                          )}

                          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#8A92A2] flex-wrap">
                            <span>{p.scenes.length} sahne</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatTime(totalDur)}</span>
                            {p.subtitles.length > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{p.subtitles.length} altyazı</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{formatSavedDate(p.updatedAt)}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0 pt-0.5">
                          <span
                            className="w-3.5 h-3.5 rounded border border-white/15"
                            style={{ backgroundColor: p.settings.palette.background }}
                          />
                          <span
                            className="w-3.5 h-3.5 rounded border border-white/15"
                            style={{ backgroundColor: p.settings.palette.accent }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        {!isActive ? (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectProject(p.id);
                              onClose();
                            }}
                            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#08090B] hover:bg-[#1B1F27] border border-[#1E222B] text-[#F2F4F7] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5 text-[#22D3EE]" />
                            <span>Projeyi Aç</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={onClose}
                            className="flex-1 min-h-[42px] px-3 rounded-xl bg-[#06B6D4]/20 hover:bg-[#06B6D4]/30 border border-[#06B6D4]/40 text-[#67E8F9] text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                            <span>Projeye Dön / Aç</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setEditingProjectId(p.id);
                            setNameDraft(p.name);
                          }}
                          title="Yeniden Adlandır"
                          aria-label="Projeyi Yeniden Adlandır"
                          className="w-11 h-11 rounded-xl bg-[#08090B] border border-[#1E222B] text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onDuplicateProject(p.id)}
                          title="Çoğalt"
                          aria-label="Projeyi Çoğalt"
                          className="w-11 h-11 rounded-xl bg-[#08090B] border border-[#1E222B] text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                        >
                          <Copy className="w-4 h-4" />
                        </button>

                        <button
                          type="button"
                          onClick={() => onDeleteProject(p.id)}
                          title="Sil"
                          aria-label="Projeyi Sil"
                          className="w-11 h-11 rounded-xl bg-[#08090B] border border-[#1E222B] text-[#8A92A2] hover:text-[#FCA5A5] hover:bg-[#2D1B20] hover:border-[#F87171]/30 inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
