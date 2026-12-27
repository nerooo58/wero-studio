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
    <div className="flex flex-col divide-y divide-[#222732]">
      {/* Upload Dropzone */}
      <div className="p-4 lg:p-5">
        <h2 className="text-base font-bold text-[#F3F6FA]">Medya Kütüphanesi</h2>
        <p className="mt-1 text-xs text-[#8C98AB] leading-relaxed">
          Ses, görsel ve video dosyalarınız cihazınızda yerel olarak tutulur ve hiç
          değiştirilmeden kullanılır.
        </p>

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

        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          className={`mt-4 w-full rounded-lg border border-dashed p-5 flex flex-col items-center text-center transition-colors cursor-pointer ${
            dragging
              ? 'border-[#3B82F6] bg-[#3B82F6]/10'
              : 'border-[#323A4A] bg-[#0F1218] hover:border-[#4B566B]'
          }`}
        >
          <Upload className="w-5 h-5 text-[#60A5FA] mb-2" />
          <span className="text-sm font-semibold text-[#F3F6FA]">Dosya Seç veya Sürükle</span>
          <span className="mt-1 text-xs text-[#8C98AB]">
            Ses (.mp3, .wav, .m4a, .ogg) · Görsel (.png, .jpg, .webp) · Video (.mp4, .webm)
          </span>
        </button>
      </div>

      {/* Audio Files */}
      <div className="p-4 lg:p-5 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[#E2E8F0]">Ses / Seslendirme</span>
          <span className="font-mono tabular-nums text-[#8C98AB]">{audioItems.length}</span>
        </div>

        {audioItems.length === 0 ? (
          <p className="text-xs text-[#6B7689]">Henüz ses dosyası eklenmedi.</p>
        ) : (
          <div className="divide-y divide-[#1E232D]">
            {audioItems.map((item) => {
              const isMaster = masterAudioId === item.id;
              return (
                <div key={item.id} className="py-2.5 flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded bg-[#1A2130] flex items-center justify-center shrink-0">
                        {renderIcon(item.kind)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#F3F6FA] truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#8C98AB]">
                          {item.duration ? formatTime(item.duration) : '—'} · {formatFileSize(item.size)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteMedia(item.id)}
                      aria-label={`${item.name} dosyasını sil`}
                      className="text-[#8C98AB] hover:text-[#F87171] p-1.5 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onAssignMasterAudio(isMaster ? undefined : item.id)}
                    className={`w-full h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      isMaster
                        ? 'bg-[#1D3252] text-[#93C5FD]'
                        : 'bg-[#1A202B] text-[#CBD5E1] hover:bg-[#232A38]'
                    }`}
                  >
                    {isMaster ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Ana Ses Olarak Kullanılıyor</span>
                      </>
                    ) : (
                      <span>Ana Ses Yap</span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Visual Media (Images & Videos) */}
      <div className="p-4 lg:p-5 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-[#E2E8F0]">Görsel & Video Klipler</span>
          <span className="font-mono tabular-nums text-[#8C98AB]">{visualItems.length}</span>
        </div>

        {visualItems.length === 0 ? (
          <p className="text-xs text-[#6B7689]">
            Henüz görsel veya video eklenmedi. Eklediğiniz dosyalar sahnelerde filtresiz
            gösterilir.
          </p>
        ) : (
          <div className="divide-y divide-[#1E232D]">
            {visualItems.map((item) => {
              const isAssigned = isActiveSceneMediaType && activeSceneMediaId === item.id;
              return (
                <div key={item.id} className="py-2.5 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-12 h-9 rounded overflow-hidden bg-black border border-[#262C37] shrink-0 flex items-center justify-center">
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
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-[#F3F6FA] truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#8C98AB]">
                          {item.width && item.height ? `${item.width}×${item.height}` : item.kind === 'video' ? 'Video' : 'Görsel'}
                          {item.duration ? ` · ${formatTime(item.duration)}` : ''}
                          {' · '}
                          {formatFileSize(item.size)}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteMedia(item.id)}
                      aria-label={`${item.name} dosyasını sil`}
                      className="text-[#8C98AB] hover:text-[#F87171] p-1.5 shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => onAssignToActiveScene(item.id)}
                    className={`w-full h-8 rounded-md text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      isAssigned
                        ? 'bg-[#1D3252] text-[#93C5FD]'
                        : 'bg-[#1A202B] text-[#CBD5E1] hover:bg-[#232A38]'
                    }`}
                  >
                    {isAssigned ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Seçili Sahnede</span>
                      </>
                    ) : (
                      <span>
                        {isActiveSceneMediaType
                          ? 'Seçili Sahneye Ata'
                          : 'Yeni Medya Sahnesi Oluştur'}
                      </span>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
