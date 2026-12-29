import { useRef, useState } from 'react';
import {
  Check,
  Film,
  Image as ImageIcon,
  Music,
  Trash2,
  Upload,
} from 'lucide-react';
import { MediaItem, MediaKind } from '../types';
import { formatFileSize, formatTime } from '../engine/easing';

interface MediaLibraryProps {
  items: MediaItem[];
  masterAudioId?: string;
  activeSceneMediaId?: string;
  isActiveSceneMediaType: boolean;
  onUploadFiles: (files: FileList | File[]) => void;
  onAssignMasterAudio: (mediaId: string | undefined) => void;
  onAssignToActiveScene: (mediaId: string) => void;
  onDeleteMedia: (mediaId: string) => void;
}

const ACCEPT_ATTR =
  '.mp3,.wav,.m4a,.ogg,.png,.jpg,.jpeg,.webp,.mp4,.webm,audio/mpeg,audio/wav,audio/mp4,audio/ogg,image/png,image/jpeg,image/webp,video/mp4,video/webm';

export function MediaLibrary({
  items,
  masterAudioId,
  activeSceneMediaId,
  isActiveSceneMediaType,
  onUploadFiles,
  onAssignMasterAudio,
  onAssignToActiveScene,
  onDeleteMedia,
}: MediaLibraryProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(e.dataTransfer.files);
    }
  };

  const audioItems = items.filter((m) => m.kind === 'audio');
  const visualItems = items.filter((m) => m.kind === 'image' || m.kind === 'video');

  const renderIcon = (kind: MediaKind) => {
    if (kind === 'audio') return <Music className="w-4 h-4 text-[#60A5FA]" />;
    if (kind === 'video') return <Film className="w-4 h-4 text-[#34D399]" />;
    return <ImageIcon className="w-4 h-4 text-[#FBBF24]" />;
  };

  return (
    <div className="p-4 space-y-4">
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_ATTR}
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onUploadFiles(e.target.files);
            e.target.value = '';
          }
        }}
        className="hidden"
      />

      {/* Upload Dropzone */}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`w-full rounded-2xl border border-dashed p-5 flex flex-col items-center text-center transition-colors cursor-pointer ${
          dragging
            ? 'border-[#3B82F6] bg-[#3B82F6]/10'
            : 'border-white/[0.14] bg-[#151A26] hover:border-[#3B82F6]/60 hover:bg-[#1A2131]'
        }`}
      >
        <div className="w-11 h-11 rounded-xl bg-[#3B82F6]/15 flex items-center justify-center mb-2.5">
          <Upload className="w-5 h-5 text-[#60A5FA]" />
        </div>
        <span className="text-sm font-semibold text-[#F4F6FA]">Dosya Ekle</span>
        <span className="mt-1 text-[11px] text-[#8792A8]">
          Ses (.mp3, .wav) · Görsel (.png, .jpg) · Video (.mp4, .webm)
        </span>
      </button>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-white/[0.08] bg-[#151A26] p-6 text-center">
          <p className="text-sm font-semibold text-[#DCE2EE]">Henüz medya yok</p>
          <p className="mt-1 text-xs text-[#78839B]">
            Dosyalarınız hiç değiştirilmeden yerel olarak oynatılır.
          </p>
        </div>
      ) : (
        <>
          {/* Audio Files */}
          {audioItems.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-[#10B981]">Ses</span>
                <span className="text-[11px] font-mono tabular-nums text-[#68738A]">
                  {audioItems.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {audioItems.map((item) => {
                  const isMaster = masterAudioId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-white/[0.08] bg-[#151A26] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-[#0B0E15] border border-white/[0.06] flex items-center justify-center shrink-0">
                          {renderIcon(item.kind)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#F4F6FA] truncate">
                            {item.name}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#78839B]">
                            {item.duration ? formatTime(item.duration) : '—'} ·{' '}
                            {formatFileSize(item.size)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-[1fr_auto] gap-2">
                        <button
                          type="button"
                          onClick={() => onAssignMasterAudio(isMaster ? undefined : item.id)}
                          className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            isMaster
                              ? 'bg-[#10B981]/18 text-[#6EE7B7] border border-[#10B981]/45'
                              : 'bg-[#0B0E15] text-[#CBD5E1] border border-white/[0.08] hover:bg-[#1D2536]'
                          }`}
                        >
                          {isMaster ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Seçili Ana Ses</span>
                            </>
                          ) : (
                            <span>Ana Ses Yap</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMedia(item.id)}
                          aria-label={`${item.name} dosyasını kaldır`}
                          className="min-h-[42px] px-3 rounded-xl bg-[#0B0E15] border border-white/[0.08] text-xs font-semibold text-[#9AA5BA] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 hover:border-[#F87171]/30 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Kaldır</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Visual Media (Images & Videos) */}
          {visualItems.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-[#60A5FA]">
                  Görsel &amp; Video
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#68738A]">
                  {visualItems.length}
                </span>
              </div>

              <div className="space-y-2.5">
                {visualItems.map((item) => {
                  const isAssigned = isActiveSceneMediaType && activeSceneMediaId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-white/[0.08] bg-[#151A26] p-3.5 space-y-2.5"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-14 h-10 rounded-lg overflow-hidden bg-black border border-white/[0.08] shrink-0 flex items-center justify-center">
                          {item.kind === 'image' ? (
                            <img
                              src={item.url}
                              alt={item.name}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            renderIcon(item.kind)
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[#F4F6FA] truncate">
                            {item.name}
                          </div>
                          <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#78839B]">
                            {item.width && item.height
                              ? `${item.width}×${item.height}`
                              : item.kind === 'video'
                              ? 'Video'
                              : 'Görsel'}
                            {item.duration ? ` · ${formatTime(item.duration)}` : ''}
                            {' · '}
                            {formatFileSize(item.size)}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-[1fr_auto] gap-2">
                        <button
                          type="button"
                          onClick={() => onAssignToActiveScene(item.id)}
                          className={`min-h-[42px] px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                            isAssigned
                              ? 'bg-[#3B82F6]/20 text-[#93C5FD] border border-[#3B82F6]/45'
                              : 'bg-[#0B0E15] text-[#CBD5E1] border border-white/[0.08] hover:bg-[#1D2536]'
                          }`}
                        >
                          {isAssigned ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>Sahnede</span>
                            </>
                          ) : (
                            <span>Sahneye Ata</span>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMedia(item.id)}
                          aria-label={`${item.name} dosyasını kaldır`}
                          className="min-h-[42px] px-3 rounded-xl bg-[#0B0E15] border border-white/[0.08] text-xs font-semibold text-[#9AA5BA] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 hover:border-[#F87171]/30 inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Kaldır</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
