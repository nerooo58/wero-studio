import { useEffect, useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  Film,
  Image as ImageIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatTime } from '../engine/easing';
import { getTotalDuration } from '../engine/timeline';
import { SavedProjectRecord } from '../storage/studioStorage';
import { loadPedroApiKeys, saveWeroQuickApiKeys } from '../pedro/pedroStorage';

interface HomeScreenProps {
  projects: SavedProjectRecord[];
  hasUpdateBadge?: boolean;
  onOpenDrawer?: () => void;
  onCreateNewVideo: () => void;
  onOpenAIDirector: () => void;
  onOpenThumbnail?: () => void;
  onOpenYouTubeSettings?: () => void;
  onOpenProject: (projectId: string) => void;
  onRenameProject: (projectId: string, newName: string) => void;
  onDeleteProject: (projectId: string) => void;
  onCheckUpdates?: () => void;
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
  onOpenDrawer,
  onCreateNewVideo,
  onOpenAIDirector,
  onOpenThumbnail,
  onOpenProject,
  onRenameProject,
  onDeleteProject,
}: HomeScreenProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Quick API modal (strictly ONLY Groq API & Pixabay API)
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [groqKey, setGroqKey] = useState('');
  const [pixabayKey, setPixabayKey] = useState('');
  const [showGroq, setShowGroq] = useState(false);
  const [showPixabay, setShowPixabay] = useState(false);
  const [apiSaved, setApiSaved] = useState(false);

  useEffect(() => {
    if (!menuOpenId) return;
    const close = () => setMenuOpenId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuOpenId]);

  useEffect(() => {
    if (!apiModalOpen) return;
    const loaded = loadPedroApiKeys();
    setGroqKey(loaded.groqKey);
    setPixabayKey(loaded.pixabayKey);
    setApiSaved(false);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setApiModalOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [apiModalOpen]);

  const commitRename = (projectId: string) => {
    const trimmed = nameDraft.trim();
    if (trimmed) {
      onRenameProject(projectId, trimmed);
    }
    setEditingId(null);
  };

  const handleSaveQuickApis = () => {
    saveWeroQuickApiKeys({ groqKey: groqKey.trim(), pixabayKey: pixabayKey.trim() });
    setApiSaved(true);
    window.setTimeout(() => {
      setApiSaved(false);
      setApiModalOpen(false);
    }, 650);
  };

  const hasAnyQuickKey = (() => {
    if (typeof window === 'undefined') return false;
    const loaded = loadPedroApiKeys();
    return Boolean(loaded.groqKey || loaded.pixabayKey);
  })();

  return (
    <div className="relative min-h-[100dvh] bg-[#050507] text-[#F8FAFC] flex flex-col overflow-x-hidden">
      {/* Subtle ambient amber HUD rings behind cards matching reference */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center overflow-hidden"
      >
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_62%_56%_at_50%_40%,rgba(245,158,11,0.08)_0%,rgba(120,53,15,0.025)_48%,transparent_76%)]" />
        <svg
          viewBox="0 0 900 900"
          className="w-[min(125vw,840px)] h-[min(125vw,840px)] opacity-25"
          fill="none"
        >
          <circle cx="450" cy="450" r="395" stroke="#F59E0B" strokeOpacity="0.22" strokeWidth="1" />
          <circle
            cx="450"
            cy="450"
            r="320"
            stroke="#F59E0B"
            strokeOpacity="0.22"
            strokeWidth="1"
            strokeDasharray="4 9"
          />
          <circle cx="450" cy="450" r="225" stroke="#F59E0B" strokeOpacity="0.16" strokeWidth="0.9" />
          <circle cx="450" cy="450" r="140" stroke="#F59E0B" strokeOpacity="0.12" strokeWidth="0.8" />
        </svg>
      </div>

      {/* Top Chrome: Hamburger + WERO STUDIO | Amber-dot API pill */}
      <header className="relative z-30 h-[76px] sm:h-[84px] shrink-0 px-5 sm:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {onOpenDrawer && (
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Menüyü aç"
              className="w-11 h-11 rounded-full bg-[#0D0E12]/90 border border-white/[0.11] hover:border-[#F59E0B]/45 backdrop-blur-xl shadow-[0_6px_22px_rgba(0,0,0,0.55)] flex flex-col items-center justify-center gap-[5px] active:scale-[0.95] transition-all cursor-pointer shrink-0"
            >
              <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
              <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
            </button>
          )}

          <div className="min-w-0">
            <div className="text-[10px] font-medium tracking-[0.22em] text-[#94A3B8] uppercase truncate">
              PEDRO • PROJE MERKEZİ
            </div>
            <h1 className="mt-0.5 font-display text-lg sm:text-[22px] font-semibold tracking-[0.14em] text-[#F8FAFC] whitespace-nowrap truncate">
              WERO STUDIO
            </h1>
          </div>
        </div>

        {/* Right Compact Amber-Dot API Button */}
        <button
          type="button"
          onClick={() => setApiModalOpen(true)}
          title="Groq ve Pixabay API Ayarları"
          aria-label="API Ayarları"
          className="inline-flex items-center justify-center gap-2 h-9 px-4 rounded-full border border-white/[0.11] bg-[#0D0E12]/90 hover:bg-[#14161D] hover:border-[#F59E0B]/45 active:scale-[0.96] backdrop-blur-xl text-[#F8FAFC] text-xs font-medium tracking-[0.14em] transition-all duration-150 cursor-pointer shrink-0 shadow-[0_6px_20px_rgba(0,0,0,0.45)]"
        >
          <span
            className={`w-2 h-2 rounded-full ${
              hasAnyQuickKey
                ? 'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.95)]'
                : 'bg-[#F59E0B]/80 shadow-[0_0_6px_rgba(245,158,11,0.6)]'
            }`}
            aria-hidden="true"
          />
          <span>API</span>
        </button>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-2 pb-10 space-y-8 sm:space-y-9">
        {/* Three Balanced Launch Cards */}
        <section aria-label="Başlangıç Seçenekleri">
          <div
            className={`grid grid-cols-1 ${
              onOpenThumbnail ? 'md:grid-cols-3' : 'md:grid-cols-2'
            } gap-4 sm:gap-5`}
          >
            {/* Card 1: Yeni Video Oluştur (Amber top edge + bright glowing amber + box) */}
            <button
              type="button"
              onClick={onCreateNewVideo}
              className="group relative w-full min-h-[160px] sm:min-h-[176px] rounded-2xl bg-[#0D0E12]/92 hover:bg-[#14161D]/95 border border-white/[0.08] border-t-2 border-t-[#F59E0B] hover:border-[#F59E0B]/45 shadow-[0_14px_38px_rgba(0,0,0,0.45)] hover:shadow-[0_14px_42px_rgba(245,158,11,0.12)] active:scale-[0.985] p-5 sm:p-6 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer overflow-hidden backdrop-blur-xl"
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 left-0 right-0 h-24 bg-[radial-gradient(ellipse_70%_100%_at_20%_0%,rgba(245,158,11,0.2),transparent_72%)]"
              />
              <div className="relative">
                <span className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#FBBF24] to-[#D97706] shadow-[0_0_24px_rgba(245,158,11,0.4)] flex items-center justify-center shrink-0 text-[#050507]">
                  <Plus className="w-6 h-6 stroke-[2.2]" />
                </span>
              </div>

              <div className="relative mt-5 min-w-0">
                <div className="font-display text-[17px] sm:text-lg font-semibold tracking-wide text-[#F8FAFC]">
                  Yeni Video Oluştur
                </div>
                <p className="mt-1 text-xs text-[#94A3B8] leading-snug truncate">
                  Sıfırdan yeni bir video projesi başlatın
                </p>
              </div>
            </button>

            {/* Card 2: AI ile Oluştur */}
            <button
              type="button"
              onClick={onOpenAIDirector}
              className="group relative w-full min-h-[160px] sm:min-h-[176px] rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 shadow-[0_14px_38px_rgba(0,0,0,0.42)] active:scale-[0.985] p-5 sm:p-6 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer backdrop-blur-xl"
            >
              <div>
                <span className="w-11 h-11 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/28 flex items-center justify-center shrink-0 text-[#FBBF24] group-hover:bg-[#F59E0B]/16 transition-colors">
                  <Sparkles className="w-5 h-5 stroke-[1.8]" />
                </span>
              </div>

              <div className="mt-5 min-w-0">
                <div className="font-display text-[17px] sm:text-lg font-semibold tracking-wide text-[#F8FAFC]">
                  AI ile Oluştur
                </div>
                <p className="mt-1 text-xs text-[#94A3B8] leading-snug truncate">
                  Yapay zeka ile metinden video üretin
                </p>
              </div>
            </button>

            {/* Card 3: Kapak Fotosu */}
            {onOpenThumbnail && (
              <button
                type="button"
                onClick={onOpenThumbnail}
                className="group relative w-full min-h-[160px] sm:min-h-[176px] rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 shadow-[0_14px_38px_rgba(0,0,0,0.42)] active:scale-[0.985] p-5 sm:p-6 flex flex-col justify-between text-left transition-all duration-150 cursor-pointer backdrop-blur-xl"
              >
                <div>
                  <span className="w-11 h-11 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/28 flex items-center justify-center shrink-0 text-[#FBBF24] group-hover:bg-[#F59E0B]/16 transition-colors">
                    <ImageIcon className="w-5 h-5 stroke-[1.8]" />
                  </span>
                </div>

                <div className="mt-5 min-w-0">
                  <div className="font-display text-[17px] sm:text-lg font-semibold tracking-wide text-[#F8FAFC]">
                    Kapak Fotosu
                  </div>
                  <p className="mt-1 text-xs text-[#94A3B8] leading-snug truncate">
                    Video kapak ve görsel tasarımları
                  </p>
                </div>
              </button>
            )}
          </div>
        </section>

        {/* ÖNCEKİ VİDEOLARIM */}
        <section aria-label="Önceki Videolarım" className="space-y-4">
          <div className="flex items-center gap-3.5">
            <h2 className="font-display text-[13px] font-semibold tracking-[0.2em] text-[#CBD5E1] uppercase whitespace-nowrap">
              ÖNCEKİ VİDEOLARIM
            </h2>
            <span className="h-px w-12 sm:w-16 bg-white/[0.14]" aria-hidden="true" />
            <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
              ({projects.length})
            </span>
          </div>

          {projects.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#0D0E12]/70 backdrop-blur-xl px-6 py-10 flex flex-col sm:flex-row items-center justify-center text-center sm:text-left gap-4">
              <div className="w-11 h-11 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/25 flex items-center justify-center shrink-0 text-[#F59E0B]">
                <Film className="w-5 h-5" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <p className="font-display text-sm font-semibold text-[#F8FAFC]">
                  Henüz kayıtlı proje yok
                </p>
                <p className="text-xs text-[#94A3B8] leading-relaxed">
                  Başlattığınız veya AI ile ürettiğiniz videolar burada otomatik saklanır.
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
              {projects.map((p) => {
                const totalDur = getTotalDuration(p.scenes);
                const isEditing = editingId === p.id;
                const isMenuOpen = menuOpenId === p.id;
                const isConfirmingDelete = confirmDeleteId === p.id;
                const accent = p.settings.palette.accent || '#F59E0B';

                return (
                  <article
                    key={p.id}
                    className="group relative rounded-2xl border border-white/[0.08] hover:border-[#F59E0B]/35 bg-[#0D0E12]/90 hover:bg-[#14161D]/95 backdrop-blur-xl transition-all duration-150 flex flex-col overflow-visible shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
                  >
                    {/* Sleek Dark Poster */}
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        setConfirmDeleteId(null);
                        onOpenProject(p.id);
                      }}
                      className="relative w-full aspect-[16/9] rounded-t-2xl overflow-hidden text-left cursor-pointer active:scale-[0.99] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F59E0B] bg-[#08090C]"
                    >
                      <div
                        aria-hidden="true"
                        className="absolute inset-0 opacity-75"
                        style={{
                          background: `radial-gradient(circle at 28% 35%, ${accent}24 0%, rgba(13,14,18,0.4) 48%, #050507 100%)`,
                        }}
                      />
                      <div className="absolute inset-0 bg-[linear-gradient(125deg,rgba(245,158,11,0.08)_0%,transparent_44%,rgba(254,243,199,0.04)_100%)]" />
                      <div className="absolute inset-0 flex items-center justify-center">
                        <div className="w-12 h-12 rounded-xl border border-white/[0.08] bg-black/35 flex items-center justify-center text-white/55 group-hover:text-[#FBBF24] group-hover:border-[#F59E0B]/35 transition-colors">
                          <Film className="w-5 h-5" />
                        </div>
                      </div>

                      {/* Subtle dark bottom scrim */}
                      <div className="absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/85 to-transparent" />

                      {/* Duration badge */}
                      <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/75 border border-white/[0.1] text-[10.5px] font-mono tabular-nums text-[#F8FAFC]">
                        {formatTime(totalDur)}
                      </span>
                    </button>

                    {/* Footer info */}
                    <div className="p-4 flex-1 flex flex-col justify-between gap-2">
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
                            className="selectable-text flex-1 min-w-0 h-9 rounded-xl bg-[#050507] border border-[#F59E0B] px-2.5 text-xs font-medium text-[#F8FAFC] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(p.id)}
                            aria-label="Kaydet"
                            className="w-9 h-9 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] active:scale-[0.96] text-[#050507] inline-flex items-center justify-center shrink-0 cursor-pointer"
                          >
                            <Check className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            aria-label="Vazgeç"
                            className="w-9 h-9 rounded-xl bg-[#14161D] border border-white/[0.08] text-[#94A3B8] hover:text-white inline-flex items-center justify-center shrink-0 cursor-pointer"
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
                              className="h-8 px-3 rounded-xl bg-[#EF4444] hover:bg-[#DC2626] text-white text-xs font-semibold cursor-pointer"
                            >
                              Sil
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="h-8 px-2.5 rounded-xl bg-[#14161D] border border-white/[0.08] text-[#CBD5E1] hover:text-white text-xs font-medium cursor-pointer"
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
                            <h3 className="text-sm font-semibold text-[#F8FAFC] group-hover:text-[#FEF3C7] truncate transition-colors">
                              {p.name}
                            </h3>
                            <p className="mt-1 text-[11px] text-[#94A3B8] truncate">
                              {formatSavedDate(p.updatedAt)} · {p.scenes.length} sahne
                            </p>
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
                              className="w-8 h-8 rounded-lg text-[#94A3B8] hover:text-[#F8FAFC] hover:bg-white/[0.06] inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <MoreHorizontal className="w-4 h-4" />
                            </button>

                            {isMenuOpen && (
                              <div className="absolute right-0 bottom-full mb-1.5 w-44 rounded-xl bg-[#14161D] border border-white/[0.1] shadow-[0_12px_32px_rgba(0,0,0,0.7)] py-1 z-30">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    setEditingId(p.id);
                                    setNameDraft(p.name);
                                  }}
                                  className="w-full px-3 py-2.5 text-left text-xs font-medium text-[#E2E8F0] hover:bg-white/[0.06] flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Pencil className="w-3.5 h-3.5 text-[#94A3B8]" />
                                  <span>Yeniden Adlandır</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuOpenId(null);
                                    setConfirmDeleteId(p.id);
                                  }}
                                  className="w-full px-3 py-2.5 text-left text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 flex items-center gap-2.5 cursor-pointer"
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

      {/* Wero Studio Quick API Modal — STRICTLY ONLY Groq API and Pixabay API */}
      {apiModalOpen && (
        <div
          className="fixed inset-0 z-[130] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md"
          onClick={() => setApiModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Wero Studio API Ayarları"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#0D0E12] border border-white/[0.1] shadow-[0_24px_70px_rgba(0,0,0,0.8)] p-5 sm:p-6 space-y-5"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="w-2 h-2 rounded-full bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.9)]"
                  aria-hidden="true"
                />
                <h2 className="font-display text-base font-semibold tracking-wider text-[#F8FAFC] uppercase">
                  Wero API Ayarları
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setApiModalOpen(false)}
                aria-label="Kapat"
                className="w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.08] text-[#94A3B8] hover:text-[#F8FAFC] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              {/* Groq API */}
              <div className="space-y-1.5">
                <label
                  htmlFor="wero-quick-groq"
                  className="block text-xs font-medium text-[#CBD5E1]"
                >
                  Groq API
                </label>
                <div className="relative flex items-center">
                  <input
                    id="wero-quick-groq"
                    type={showGroq ? 'text' : 'password'}
                    value={groqKey}
                    onChange={(e) => setGroqKey(e.target.value)}
                    placeholder="gsk_..."
                    autoComplete="off"
                    className="selectable-text w-full h-11 rounded-xl bg-[#050507] border border-white/[0.1] focus:border-[#F59E0B]/60 pl-3.5 pr-10 text-sm text-[#F8FAFC] placeholder-[#475569] focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGroq((v) => !v)}
                    aria-label={showGroq ? 'Gizle' : 'Göster'}
                    className="absolute right-2.5 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    {showGroq ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Pixabay API */}
              <div className="space-y-1.5">
                <label
                  htmlFor="wero-quick-pixabay"
                  className="block text-xs font-medium text-[#CBD5E1]"
                >
                  Pixabay API
                </label>
                <div className="relative flex items-center">
                  <input
                    id="wero-quick-pixabay"
                    type={showPixabay ? 'text' : 'password'}
                    value={pixabayKey}
                    onChange={(e) => setPixabayKey(e.target.value)}
                    placeholder="Pixabay API anahtarı..."
                    autoComplete="off"
                    className="selectable-text w-full h-11 rounded-xl bg-[#050507] border border-white/[0.1] focus:border-[#F59E0B]/60 pl-3.5 pr-10 text-sm text-[#F8FAFC] placeholder-[#475569] focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPixabay((v) => !v)}
                    aria-label={showPixabay ? 'Gizle' : 'Göster'}
                    className="absolute right-2.5 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                  >
                    {showPixabay ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="text-xs text-[#FBBF24] flex items-center gap-1.5 min-h-[20px]">
                {apiSaved && (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Kaydedildi</span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setApiModalOpen(false)}
                  className="h-10 px-4 rounded-xl border border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.08] text-[#CBD5E1] text-xs font-medium cursor-pointer"
                >
                  Vazgeç
                </button>
                <button
                  type="button"
                  onClick={handleSaveQuickApis}
                  className="h-10 px-5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:from-[#FBBF24] hover:to-[#F59E0B] text-[#050507] text-xs font-semibold cursor-pointer shadow-[0_6px_18px_rgba(245,158,11,0.28)]"
                >
                  Kaydet
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
