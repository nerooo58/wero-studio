import { useState } from 'react';
import {
  Check,
  ChevronRight,
  Film,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import weroLogo from '../assets/images/wero_studio_logo_1798405642834.jpg';
import { formatTime } from '../engine/easing';
import { getTotalDuration } from '../engine/timeline';
import { SavedProjectRecord } from '../storage/studioStorage';

interface HomeScreenProps {
  projects: SavedProjectRecord[];
  hasUpdateBadge: boolean;
  onCreateNewVideo: () => void;
  onOpenAIDirector: () => void;
  onOpenProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onCheckUpdates: () => void;
}

function formatSavedDate(ts: number): string {
  if (!ts) return '';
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

export function HomeScreen({
  projects,
  hasUpdateBadge,
  onCreateNewVideo,
  onOpenAIDirector,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onCheckUpdates,
}: HomeScreenProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const commitRename = (projectId: string) => {
    const trimmed = nameDraft.trim();
    if (trimmed) {
      onRenameProject(projectId, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div className="min-h-[100dvh] bg-[#090C11] text-[#F4F6FA] flex flex-col">
      {/* Compact Sticky App Bar (no heavy backdrop-blur for smooth tablet scrolling) */}
      <header className="sticky top-0 z-30 h-16 shrink-0 border-b border-white/[0.08] bg-[#0F131C] px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={weroLogo}
            alt="Wero Studio"
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover border border-white/[0.12] shrink-0"
          />
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F4F6FA] truncate leading-tight">
              Wero Studio
            </h1>
          </div>
        </div>

        <button
          type="button"
          onClick={onCheckUpdates}
          title="Güncellemeleri Denetle"
          aria-label="Güncellemeleri Denetle"
          className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
            hasUpdateBadge
              ? 'border-[#3B82F6]/60 bg-[#3B82F6]/15 text-[#93C5FD]'
              : 'border-white/[0.08] bg-[#151A26] hover:bg-[#1C2333] text-[#CBD5E1] hover:text-white'
          }`}
        >
          <RefreshCw className="w-4 h-4 shrink-0" />
          <span>{hasUpdateBadge ? 'Yeni Sürüm' : 'Güncelleme'}</span>
        </button>
      </header>

      {/* Main Responsive Studio Launch Canvas */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-8">
        {/* Top Action Cards: Preserves exact order (1. Yeni Video Oluştur, 2. AI ile Oluştur) */}
        <section aria-label="Başlangıç Seçenekleri" className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
          <button
            type="button"
            onClick={onCreateNewVideo}
            className="w-full min-h-[104px] sm:min-h-[120px] rounded-2xl bg-[#3B82F6] hover:bg-[#2563EB] active:scale-[0.99] text-white p-5 sm:p-6 flex items-center justify-between gap-4 text-left shadow-[0_8px_24px_rgba(59,130,246,0.22)] transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#93C5FD]"
          >
            <div className="flex items-center gap-4 min-w-0">
              <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
                <Plus className="w-6 h-6 sm:w-7 sm:h-7" />
              </span>
              <div className="min-w-0">
                <div className="font-display text-lg sm:text-xl font-extrabold tracking-tight leading-tight">
                  Yeni Video Oluştur
                </div>
                <p className="mt-1.5 text-xs sm:text-sm text-[#DBEAFE] leading-snug line-clamp-2">
                  Boş projeyle başlayıp sahneleri ve medyaları kendin kurgula
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 shrink-0 opacity-85" />
          </button>

          <button
            type="button"
            onClick={onOpenAIDirector}
            className="w-full min-h-[104px] sm:min-h-[120px] rounded-2xl bg-[#151A26] hover:bg-[#1B2232] active:scale-[0.99] border border-[#3B82F6]/35 hover:border-[#3B82F6]/65 text-[#F4F6FA] p-5 sm:p-6 flex items-center justify-between gap-4 text-left transition-transform duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <div className="flex items-center gap-4 min-w-0">
              <span className="w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-[#3B82F6]/15 border border-[#3B82F6]/35 flex items-center justify-center shrink-0 text-[#60A5FA]">
                <Sparkles className="w-6 h-6 sm:w-7 sm:h-7" />
              </span>
              <div className="min-w-0">
                <div className="font-display text-lg sm:text-xl font-bold tracking-tight leading-tight">
                  AI ile Oluştur
                </div>
                <p className="mt-1.5 text-xs sm:text-sm text-[#94A3B8] leading-snug line-clamp-2">
                  Ses, görsel ve prompt ver; otomatik kurgu ve altyazı hazırlansın
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 shrink-0 text-[#60A5FA]" />
          </button>
        </section>

        {/* Önceki Videolarım */}
        <section aria-label="Önceki Videolarım" className="space-y-3.5">
          <div className="flex items-center justify-between gap-3 px-0.5">
            <h2 className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F4F6FA]">
              Önceki Videolarım
            </h2>
            {projects.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-[#8792A8]">
                {projects.length} proje
              </span>
            )}
          </div>

          {projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#0F131C] px-6 py-10 sm:py-12 text-center space-y-2.5">
              <div className="w-12 h-12 rounded-2xl bg-[#151A26] border border-white/[0.08] flex items-center justify-center mx-auto text-[#60A5FA]">
                <Film className="w-5 h-5" />
              </div>
              <p className="text-sm sm:text-base font-semibold text-[#E2E8F0]">
                Henüz kayıtlı video yok
              </p>
              <p className="text-xs text-[#8792A8] max-w-sm mx-auto leading-relaxed">
                Yukarıdan yeni bir video başlattığında veya AI ile oluşturduğunda tüm çalışmaların burada otomatik saklanır.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {projects.map((p) => {
                const totalDur = getTotalDuration(p.scenes);
                const isEditing = editingId === p.id;
                const isConfirmingDelete = confirmDeleteId === p.id;

                return (
                  <div
                    key={p.id}
                    className="rounded-2xl border border-white/[0.08] bg-[#151A26] hover:border-white/[0.16] transition-colors overflow-hidden"
                  >
                    <div className="flex items-stretch min-h-[78px]">
                      {/* Primary 1-Tap Open Area */}
                      {isEditing ? (
                        <div className="flex-1 min-w-0 p-3.5 flex items-center gap-2">
                          <input
                            type="text"
                            value={nameDraft}
                            autoFocus
                            onChange={(e) => setNameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitRename(p.id);
                              if (e.key === 'Escape') setEditingId(null);
                            }}
                            aria-label="Proje adı"
                            className="flex-1 min-w-0 min-h-[44px] rounded-xl bg-[#0B0E15] border border-[#3B82F6] px-3 text-sm font-semibold text-[#F4F6FA] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(p.id)}
                            aria-label="Kaydet"
                            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Vazgeç"
                            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#0B0E15] border border-white/[0.08] text-[#94A3B8] hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteId(null);
                            onOpenProject(p.id);
                          }}
                          className="flex-1 min-w-0 px-4 py-3.5 text-left flex items-center gap-3 hover:bg-white/[0.025] transition-colors cursor-pointer"
                        >
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-1.5 py-0.5 rounded-md bg-[#0B0E15] border border-white/[0.08] text-[10px] font-mono font-semibold text-[#93C5FD] shrink-0">
                                {p.settings.format}
                              </span>
                              <span className="text-sm sm:text-[15px] font-bold text-[#F4F6FA] truncate">
                                {p.name}
                              </span>
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-[#8792A8] flex items-center gap-1.5 truncate">
                              <span className="shrink-0">{formatTime(totalDur)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="shrink-0">{p.scenes.length} sahne</span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{formatSavedDate(p.updatedAt)}</span>
                            </div>
                          </div>
                        </button>
                      )}

                      {/* Action Buttons (Rename & Delete) */}
                      {!isEditing && (
                        <div className="flex items-center gap-1.5 pr-3 pl-1 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(null);
                              setEditingId(p.id);
                              setNameDraft(p.name);
                            }}
                            title="Yeniden Adlandır"
                            aria-label={`${p.name} projesini yeniden adlandır`}
                            className="min-w-[44px] min-h-[44px] rounded-xl bg-[#0B0E15] hover:bg-[#1E2638] border border-white/[0.08] text-[#94A3B8] hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteId(null);
                                  onDeleteProject(p.id);
                                }}
                                className="min-h-[44px] px-3 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-bold inline-flex items-center justify-center cursor-pointer whitespace-nowrap"
                              >
                                Sil
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmDeleteId(null);
                                }}
                                aria-label="İptal"
                                className="min-w-[42px] min-h-[44px] rounded-xl bg-[#0B0E15] border border-white/[0.08] text-[#94A3B8] hover:text-white inline-flex items-center justify-center cursor-pointer"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteId(p.id);
                              }}
                              title="Sil"
                              aria-label={`${p.name} projesini sil`}
                              className="min-w-[44px] min-h-[44px] rounded-xl bg-[#0B0E15] hover:bg-[#2D1B20] border border-white/[0.08] hover:border-[#F87171]/35 text-[#8792A8] hover:text-[#FCA5A5] inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
