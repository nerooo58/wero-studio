import { useEffect, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  Film,
  Globe,
  Image as ImageIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Tv,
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
  onOpenZeroMode?: () => void;
  onOpenThumbnail?: () => void;
  onOpenYouTubeSettings?: () => void;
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
  onOpenZeroMode,
  onOpenThumbnail,
  onOpenYouTubeSettings,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
  onCheckUpdates,
}: HomeScreenProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!menuOpenId) return;
    const close = () => setMenuOpenId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuOpenId]);

  const commitRename = (projectId: string) => {
    const trimmed = nameDraft.trim();
    if (trimmed) {
      onRenameProject(projectId, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div className="min-h-[100dvh] bg-[#08090B] text-[#F2F4F7] flex flex-col">
      {/* Thin Crisp Pro Top Chrome */}
      <header className="sticky top-0 z-30 h-14 shrink-0 border-b border-[#1E222B] bg-[#0D0F13] px-4 sm:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={weroLogo}
            alt="Wero Studio"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover border border-white/[0.12] shrink-0"
          />
          <h1 className="font-display text-base font-bold tracking-tight text-[#F2F4F7] whitespace-nowrap shrink-0">
            Wero Studio
          </h1>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenYouTubeSettings && (
            <button
              type="button"
              onClick={onOpenYouTubeSettings}
              title="YouTube Hesabı ve Ayarları"
              aria-label="YouTube Ayarları"
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#252A34] bg-[#13161C] hover:border-[#EF4444]/60 hover:bg-[#1B1F27] text-[#C8CDD6] hover:text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              <Tv className="w-3.5 h-3.5 shrink-0 text-[#F87171]" />
              <span className="hidden sm:inline">YouTube</span>
            </button>
          )}

          <button
            type="button"
            onClick={onCheckUpdates}
            title="Güncellemeleri Denetle"
            aria-label="Güncellemeleri Denetle"
            className={`relative inline-flex items-center justify-center gap-2 min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold transition-colors cursor-pointer shrink-0 whitespace-nowrap ${
              hasUpdateBadge
                ? 'border-[#06B6D4]/70 bg-[#06B6D4]/12 text-[#22D3EE]'
                : 'border-[#252A34] bg-[#13161C] hover:bg-[#1B1F27] text-[#C8CDD6] hover:text-white'
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5 shrink-0" />
            <span>{hasUpdateBadge ? 'Yeni Sürüm' : 'Güncelleme'}</span>
          </button>
        </div>
      </header>

      {/* Full-Width Widescreen Studio Project Hub */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-10 space-y-10">
        {/* Hero Title & Two Bold Launch Cards */}
        <section aria-label="Başlangıç Seçenekleri" className="space-y-5">
          <div className="flex items-end justify-between gap-4">
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#F2F4F7] text-balance">
              Proje Merkezi
            </h2>
          </div>

          <div className={`grid grid-cols-1 ${onOpenThumbnail && onOpenZeroMode ? 'sm:grid-cols-2 lg:grid-cols-4' : onOpenThumbnail || onOpenZeroMode ? 'md:grid-cols-3' : 'md:grid-cols-2'} gap-4 sm:gap-5`}>
            {/* Primary Card: Yeni Video Oluştur */}
            <button
              type="button"
              onClick={onCreateNewVideo}
              className="group relative w-full min-h-[144px] sm:min-h-[168px] rounded-xl bg-[#06B6D4] hover:bg-[#22D3EE] active:scale-[0.995] text-[#051014] p-6 sm:p-7 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer"
            >
              <div className="flex items-start justify-between gap-4">
                <span className="w-12 h-12 rounded-lg bg-[#051014]/15 border border-[#051014]/15 flex items-center justify-center shrink-0">
                  <Plus className="w-6 h-6 stroke-[2.5]" />
                </span>
                <ArrowUpRight className="w-5 h-5 opacity-70 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-transform shrink-0" />
              </div>

              <div className="mt-5">
                <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
                  Yeni Video Oluştur
                </div>
                <p className="mt-1.5 text-xs sm:text-sm font-medium text-[#082026]/85 leading-snug">
                  Boş zaman çizelgesiyle kendi sahnelerini kurgula
                </p>
              </div>
            </button>

            {/* Secondary Card: AI ile Oluştur */}
            <button
              type="button"
              onClick={onOpenAIDirector}
              className="group relative w-full min-h-[144px] sm:min-h-[168px] rounded-xl bg-[#13161C] hover:bg-[#191D25] active:scale-[0.995] border border-[#262B36] hover:border-[#06B6D4]/70 text-[#F2F4F7] p-6 sm:p-7 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer"
            >
              <div className="flex items-start justify-between gap-4">
                <span className="w-12 h-12 rounded-lg bg-[#06B6D4]/12 border border-[#06B6D4]/30 flex items-center justify-center shrink-0 text-[#22D3EE]">
                  <Sparkles className="w-6 h-6" />
                </span>
                <ArrowUpRight className="w-5 h-5 text-[#8A92A2] group-hover:text-[#22D3EE] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
              </div>

              <div className="mt-5">
                <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
                  AI ile Oluştur
                </div>
                <p className="mt-1.5 text-xs sm:text-sm text-[#98A0AF] leading-snug">
                  Prompt ve medyayla otomatik kurgu, sahne ve altyazı üret
                </p>
              </div>
            </button>

            {/* Zero Mod Launch Card */}
            {onOpenZeroMode && (
              <button
                type="button"
                onClick={onOpenZeroMode}
                className="group relative w-full min-h-[144px] sm:min-h-[168px] rounded-xl bg-[#13161C] hover:bg-[#191D25] active:scale-[0.995] border border-[#262B36] hover:border-[#10B981]/70 text-[#F2F4F7] p-6 sm:p-7 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-4">
                  <span className="w-12 h-12 rounded-lg bg-[#10B981]/12 border border-[#10B981]/30 flex items-center justify-center shrink-0 text-[#34D399]">
                    <Globe className="w-6 h-6" />
                  </span>
                  <ArrowUpRight className="w-5 h-5 text-[#8A92A2] group-hover:text-[#34D399] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
                </div>

                <div className="mt-5">
                  <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
                    Zero Mod (Sıfır İş)
                  </div>
                  <p className="mt-1.5 text-xs sm:text-sm text-[#98A0AF] leading-snug">
                    Sadece prompt yaz: araştırma + telifsiz stok medya + hibrit kurgu
                  </p>
                </div>
              </button>
            )}

            {/* Third Card: Kapak Fotosu (Thumbnail) */}
            {onOpenThumbnail && (
              <button
                type="button"
                onClick={onOpenThumbnail}
                className="group relative w-full min-h-[144px] sm:min-h-[168px] rounded-xl bg-[#13161C] hover:bg-[#191D25] active:scale-[0.995] border border-[#262B36] hover:border-[#F59E0B]/70 text-[#F2F4F7] p-6 sm:p-7 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer"
              >
                <div className="flex items-start justify-between gap-4">
                  <span className="w-12 h-12 rounded-lg bg-[#F59E0B]/12 border border-[#F59E0B]/30 flex items-center justify-center shrink-0 text-[#FBBF24]">
                    <ImageIcon className="w-6 h-6" />
                  </span>
                  <ArrowUpRight className="w-5 h-5 text-[#8A92A2] group-hover:text-[#FBBF24] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-all shrink-0" />
                </div>

                <div className="mt-5">
                  <div className="font-display text-xl sm:text-2xl font-extrabold tracking-tight leading-tight">
                    Kapak Fotosu
                  </div>
                  <p className="mt-1.5 text-xs sm:text-sm text-[#98A0AF] leading-snug">
                    1280×720 medyalı 20 şablonla YouTube kapağı tasarla
                  </p>
                </div>
              </button>
            )}
          </div>
        </section>

        {/* Visual Project Card Grid */}
        <section aria-label="Önceki Videolarım" className="space-y-4">
          <div className="flex items-baseline justify-between gap-3 border-b border-[#1E222B] pb-3">
            <h3 className="font-display text-lg font-bold tracking-tight text-[#F2F4F7]">
              Önceki Videolarım
            </h3>
            {projects.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-[#8A92A2]">
                {projects.length} proje
              </span>
            )}
          </div>

          {projects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#2A2F3B] bg-[#0D0F13] px-6 py-14 text-center space-y-3">
              <div className="w-12 h-12 rounded-lg bg-[#13161C] border border-[#252A34] flex items-center justify-center mx-auto text-[#22D3EE]">
                <Film className="w-5 h-5" />
              </div>
              <p className="font-display text-base font-bold text-[#F2F4F7]">
                Henüz kayıtlı proje yok
              </p>
              <p className="text-xs sm:text-sm text-[#8A92A2] max-w-md mx-auto leading-relaxed">
                Yeni bir video başlattığında veya AI ile oluşturduğunda projelerin burada kartlar halinde otomatik saklanır.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {projects.map((p) => {
                const totalDur = getTotalDuration(p.scenes);
                const isEditing = editingId === p.id;
                const isMenuOpen = menuOpenId === p.id;
                const isConfirmingDelete = confirmDeleteId === p.id;
                const bg = p.settings.palette.background || '#111827';
                const accent = p.settings.palette.accent || '#06B6D4';
                const isPortrait = p.settings.format === '9:16';
                const blockCount = Math.max(1, Math.min(8, p.scenes.length));

                return (
                  <article
                    key={p.id}
                    className="group relative rounded-xl border border-[#1E222B] hover:border-[#343B4A] bg-[#0D0F13] transition-colors flex flex-col"
                  >
                    {/* Visual Project Poster Thumbnail (1-tap open) */}
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        setConfirmDeleteId(null);
                        onOpenProject(p.id);
                      }}
                      className="relative w-full aspect-video rounded-t-xl overflow-hidden text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#06B6D4]"
                      style={{
                        background: `linear-gradient(135deg, ${bg} 0%, #090A0D 100%)`,
                      }}
                    >
                      {/* Subtle geometric storyboard strip reflecting real project scenes & palette */}
                      <div className="absolute inset-0 flex items-center justify-center p-4">
                        <div
                          className={`rounded-md border border-white/15 flex items-center justify-center shadow-lg ${
                            isPortrait ? 'h-full aspect-[9/16]' : 'w-full max-w-[82%] aspect-video'
                          }`}
                          style={{
                            background: `linear-gradient(160deg, ${accent}28 0%, #08090B 90%)`,
                          }}
                        >
                          <Film className="w-5 h-5 text-white/65 group-hover:text-white transition-colors" />
                        </div>
                      </div>

                      {/* Dark bottom scrim for crisp timecode readability */}
                      <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

                      {/* Format label (top-left) */}
                      <span className="absolute top-2.5 left-2.5 px-2 py-0.5 rounded bg-black/75 border border-white/15 text-[10px] font-mono font-semibold text-[#F2F4F7]">
                        {p.settings.format}
                      </span>

                      {/* Duration (bottom-right) */}
                      <span className="absolute bottom-2.5 right-2.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono font-semibold tabular-nums text-[#F2F4F7]">
                        {formatTime(totalDur)}
                      </span>

                      {/* Mini filmstrip blocks (bottom-left) */}
                      <div className="absolute bottom-3 left-2.5 flex items-center gap-0.5" aria-hidden="true">
                        {Array.from({ length: blockCount }).map((_, idx) => (
                          <span
                            key={idx}
                            className="h-1 w-3 rounded-sm"
                            style={{
                              backgroundColor: idx % 2 === 0 ? accent : 'rgba(255,255,255,0.38)',
                            }}
                          />
                        ))}
                      </div>
                    </button>

                    {/* Card Footer Info & Clean Menu */}
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-2">
                      {isEditing ? (
                        <div className="flex items-center gap-1.5">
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
                            className="flex-1 min-w-0 min-h-[38px] rounded-lg bg-[#08090B] border border-[#06B6D4] px-2.5 text-xs font-semibold text-[#F2F4F7] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(p.id)}
                            aria-label="Kaydet"
                            className="w-9 h-9 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Vazgeç"
                            className="w-9 h-9 rounded-lg bg-[#13161C] border border-[#252A34] text-[#98A0AF] hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      ) : isConfirmingDelete ? (
                        <div className="flex items-center justify-between gap-2 pt-0.5">
                          <span className="text-xs font-medium text-[#FCA5A5] truncate">
                            Proje silinsin mi?
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                onDeleteProject(p.id);
                              }}
                              className="min-h-[34px] px-3 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-semibold cursor-pointer"
                            >
                              Sil
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[34px] px-2.5 rounded-lg bg-[#1B1F27] text-[#C8CDD6] hover:text-white text-xs font-semibold cursor-pointer"
                            >
                              İptal
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenProject(p.id)}
                            className="min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <h4 className="text-sm font-bold text-[#F2F4F7] group-hover:text-white truncate leading-snug">
                              {p.name}
                            </h4>
                            <div className="mt-1 text-[11px] font-mono tabular-nums text-[#8A92A2] flex items-center gap-1.5 truncate">
                              <span className="shrink-0">{p.scenes.length} sahne</span>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{formatSavedDate(p.updatedAt)}</span>
                            </div>
                          </button>

                          <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuOpenId((prev) => (prev === p.id ? null : p.id));
                              }}
                              aria-label={`${p.name} menü`}
                              aria-expanded={isMenuOpen}
                              className="w-9 h-9 rounded-lg text-[#8A92A2] hover:text-white hover:bg-[#1B1F27] inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>

                            {isMenuOpen && (
                              <div className="absolute right-0 bottom-full mb-1.5 w-44 rounded-lg bg-[#161920] border border-[#2B313E] shadow-[0_12px_32px_rgba(0,0,0,0.65)] py-1 z-20">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    setEditingId(p.id);
                                    setNameDraft(p.name);
                                  }}
                                  className="w-full px-3 py-2.5 text-left text-xs font-medium text-[#E5E7EB] hover:bg-[#222733] flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-[#98A0AF]" />
                                  <span>Yeniden Adlandır</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    setConfirmDeleteId(p.id);
                                  }}
                                  className="w-full px-3 py-2.5 text-left text-xs font-medium text-[#FCA5A5] hover:bg-[#2D1A1E] flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Sil</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
