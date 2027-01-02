import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FolderGit2,
  Globe,
  HardDrive,
  Network,
  Plug,
  Presentation,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  PedroStorageSummary,
  clearTemporaryCaches,
  formatStorageBytes,
  inspectPedroStorage,
  loadPedroApiKeys,
  savePedroApiKeys,
} from './pedroStorage';

export type PedroSettingsSection = 'root' | 'apis' | 'connectors' | 'storage' | 'version';

interface PedroSettingsScreenProps {
  onOpenDrawer: () => void;
  initialSection?: PedroSettingsSection;
  projectCount: number;
  hasUpdateBadge: boolean;
  onCheckUpdates: () => void;
}

const CONNECTORS = [
  {
    id: 'github',
    name: 'GitHub',
    desc: 'Depolar, release paketleri ve otomatik senkronizasyon',
    phase: 'Faz 2',
    icon: FolderGit2,
  },
  {
    id: 'drive',
    name: 'Google Drive',
    desc: 'Bulut yedekleme, medya kütüphanesi ve belge erişimi',
    phase: 'Faz 2',
    icon: HardDrive,
  },
  {
    id: 'gamma',
    name: 'Gamma',
    desc: 'Sunum ve görsel içerik üretimi bağlantısı',
    phase: 'Faz 4',
    icon: Presentation,
  },
  {
    id: 'rest',
    name: 'Özel REST API',
    desc: 'Kullanıcı tanımlı webhook ve harici servis uç noktaları',
    phase: 'Faz 4',
    icon: Globe,
  },
];

export function PedroSettingsScreen({
  onOpenDrawer,
  initialSection = 'root',
  projectCount,
  hasUpdateBadge,
  onCheckUpdates,
}: PedroSettingsScreenProps) {
  const [section, setSection] = useState<PedroSettingsSection>(initialSection);

  // API keys state
  const [geminiKey, setGeminiKey] = useState('');
  const [groqKey, setGroqKey] = useState('');
  const [pixabayKey, setPixabayKey] = useState('');
  const [showGemini, setShowGemini] = useState(false);
  const [showGroq, setShowGroq] = useState(false);
  const [showPixabay, setShowPixabay] = useState(false);
  const [apiSavedBanner, setApiSavedBanner] = useState(false);

  // Storage state
  const [storage, setStorage] = useState<PedroStorageSummary | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheNotice, setCacheNotice] = useState('');

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (section === 'apis') {
      const loaded = loadPedroApiKeys();
      setGeminiKey(loaded.geminiKey);
      setGroqKey(loaded.groqKey);
      setPixabayKey(loaded.pixabayKey);
      setApiSavedBanner(false);
    } else if (section === 'storage') {
      void inspectPedroStorage().then(setStorage);
      setCacheNotice('');
    }
  }, [section]);

  const handleSaveApis = () => {
    savePedroApiKeys({
      geminiKey: geminiKey.trim(),
      groqKey: groqKey.trim(),
      pixabayKey: pixabayKey.trim(),
    });
    setApiSavedBanner(true);
    window.setTimeout(() => setApiSavedBanner(false), 2600);
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const { clearedEntries } = await clearTemporaryCaches();
      const updated = await inspectPedroStorage();
      setStorage(updated);
      setCacheNotice(
        clearedEntries > 0
          ? `Önbellek temizlendi (${clearedEntries} kayıt). Projeler ve API anahtarları korundu.`
          : 'Temizlenecek geçici önbellek bulunamadı.'
      );
    } finally {
      setClearingCache(false);
    }
  };

  const appVersion =
    typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
      ? __APP_VERSION__
      : '2.0.1';

  const sectionSubtitle =
    section === 'apis'
      ? 'API ANAHTARLARI'
      : section === 'connectors'
        ? 'KONEKTÖRLER'
        : section === 'storage'
          ? 'DEPOLAMA YÖNETİMİ'
          : section === 'version'
            ? 'UYGULAMA SÜRÜMÜ'
            : 'AYARLAR';

  return (
    <div className="relative min-h-[100dvh] w-full bg-[#050507] text-[#F8FAFC] flex flex-col overflow-x-hidden">
      {/* Subtle ambient amber HUD rings behind settings cards */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center overflow-hidden"
      >
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(245,158,11,0.08)_0%,rgba(120,53,15,0.025)_42%,transparent_72%)]" />
        <svg
          viewBox="0 0 800 800"
          className="w-[min(115vw,760px)] h-[min(115vw,760px)] opacity-30"
          fill="none"
        >
          <circle cx="400" cy="400" r="350" stroke="#F59E0B" strokeOpacity="0.24" strokeWidth="1" />
          <circle
            cx="400"
            cy="400"
            r="275"
            stroke="#F59E0B"
            strokeOpacity="0.22"
            strokeWidth="1"
            strokeDasharray="4 10"
          />
          <circle cx="400" cy="400" r="190" stroke="#F59E0B" strokeOpacity="0.16" strokeWidth="0.9" />
          <line x1="0" y1="400" x2="80" y2="400" stroke="#F59E0B" strokeOpacity="0.3" strokeWidth="1" />
          <line x1="720" y1="400" x2="800" y2="400" stroke="#F59E0B" strokeOpacity="0.3" strokeWidth="1" />
        </svg>
      </div>

      {/* Top Bar */}
      <header className="relative z-20 shrink-0 h-[76px] sm:h-[84px] border-b border-white/[0.06] bg-[#050507]/75 backdrop-blur-md px-5 sm:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {section === 'root' ? (
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Menüyü aç"
              className="w-11 h-11 rounded-full bg-[#0D0E12]/90 border border-white/[0.11] hover:border-[#F59E0B]/45 backdrop-blur-xl shadow-[0_6px_22px_rgba(0,0,0,0.55)] flex flex-col items-center justify-center gap-[5px] active:scale-[0.95] transition-all cursor-pointer shrink-0"
            >
              <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
              <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSection('root')}
              aria-label="Ayarlara geri dön"
              className="w-11 h-11 rounded-full bg-[#0D0E12]/90 border border-white/[0.11] hover:border-[#F59E0B]/45 backdrop-blur-xl flex items-center justify-center text-[#F8FAFC] active:scale-[0.95] transition-all cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
          )}

          <div className="min-w-0">
            <div className="text-[10px] font-medium tracking-[0.22em] text-[#94A3B8] uppercase truncate">
              PEDRO • SİSTEM AYARLARI
            </div>
            <h1 className="mt-0.5 font-display text-lg sm:text-[21px] font-semibold tracking-[0.16em] text-[#F8FAFC] truncate">
              {sectionSubtitle}
            </h1>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full max-w-2xl mx-auto px-5 sm:px-6 py-8 sm:py-10 flex flex-col justify-center">
        {section === 'root' && (
          <div className="space-y-3.5">
            {/* 1) API'ler */}
            <button
              type="button"
              onClick={() => setSection('apis')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <Network className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    API&apos;ler
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Anahtarlar, uç noktalar ve erişim izinleri
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>

            {/* 2) Konektörler */}
            <button
              type="button"
              onClick={() => setSection('connectors')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <Plug className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    Konektörler
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Harici servisler, veri akışları ve entegrasyonlar
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>

            {/* 3) Depolama Yönetimi */}
            <button
              type="button"
              onClick={() => setSection('storage')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <HardDrive className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    Depolama Yönetimi
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Önbellek, yerel veriler ve bulut senkronizasyonu
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>

            {/* 4) Uygulama Sürümü */}
            <button
              type="button"
              onClick={() => setSection('version')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <Cpu className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    Uygulama Sürümü
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Sistem güncellemeleri ve lisans bilgileri
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="px-2.5 py-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#FBBF24] text-[11px] font-medium whitespace-nowrap">
                  {hasUpdateBadge ? 'Güncelleme Var' : `v${appVersion} Güncel`}
                </span>
                <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
              </div>
            </button>
          </div>
        )}

        {/* Sub-page: API'ler */}
        {section === 'apis' && (
          <div className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] backdrop-blur-xl p-5 sm:p-6 space-y-5 shadow-[0_16px_44px_rgba(0,0,0,0.5)]">
            <div className="space-y-1">
              <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                API Anahtarları
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Tüm anahtarlar yalnızca bu cihazda yerel olarak saklanır.
              </p>
            </div>

            {/* Gemini Live API Key */}
            <div className="space-y-1.5">
              <label
                htmlFor="pedro-gemini-key"
                className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]"
              >
                <span>Gemini Live API Key</span>
                <span className="text-[11px] text-[#F59E0B]">Pedro Sesli Asistan</span>
              </label>
              <div className="relative flex items-center">
                <input
                  id="pedro-gemini-key"
                  type={showGemini ? 'text' : 'password'}
                  value={geminiKey}
                  onChange={(e) => setGeminiKey(e.target.value)}
                  placeholder="AIza..."
                  autoComplete="off"
                  className="selectable-text w-full h-11 rounded-xl bg-[#050507] border border-white/[0.1] focus:border-[#F59E0B]/60 pl-3.5 pr-10 text-sm text-[#F8FAFC] placeholder-[#475569] focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowGemini((v) => !v)}
                  aria-label={showGemini ? 'Gizle' : 'Göster'}
                  className="absolute right-2.5 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                >
                  {showGemini ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Groq API Key */}
            <div className="space-y-1.5">
              <label
                htmlFor="pedro-groq-key"
                className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]"
              >
                <span>Groq API Key</span>
                <span className="text-[11px] text-[#94A3B8]">Wero Studio</span>
              </label>
              <div className="relative flex items-center">
                <input
                  id="pedro-groq-key"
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

            {/* Pixabay API Key */}
            <div className="space-y-1.5">
              <label
                htmlFor="pedro-pixabay-key"
                className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]"
              >
                <span>Pixabay API Key</span>
                <span className="text-[11px] text-[#94A3B8]">Stok Medya</span>
              </label>
              <div className="relative flex items-center">
                <input
                  id="pedro-pixabay-key"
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

            <div className="pt-2 flex items-center justify-between gap-3">
              <div className="text-xs text-[#FBBF24] flex items-center gap-1.5 min-h-[20px]">
                {apiSavedBanner && (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Anahtarlar kaydedildi</span>
                  </>
                )}
              </div>

              <button
                type="button"
                onClick={handleSaveApis}
                className="h-10 px-6 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:from-[#FBBF24] hover:to-[#F59E0B] text-[#050507] text-sm font-semibold tracking-wide transition-all active:scale-[0.97] cursor-pointer shadow-[0_6px_20px_rgba(245,158,11,0.28)]"
              >
                Kaydet
              </button>
            </div>
          </div>
        )}

        {/* Sub-page: Konektörler */}
        {section === 'connectors' && (
          <div className="space-y-3">
            {CONNECTORS.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.id}
                  className="rounded-2xl bg-[#0D0E12]/90 border border-white/[0.08] px-5 py-4 flex items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/20 flex items-center justify-center text-[#F59E0B] shrink-0">
                      <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#F8FAFC]">{item.name}</div>
                      <p className="text-xs text-[#94A3B8] truncate">{item.desc}</p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-white/[0.05] border border-white/[0.1] text-[10.5px] font-medium text-[#94A3B8] shrink-0">
                    {item.phase}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Sub-page: Depolama Yönetimi */}
        {section === 'storage' && (
          <div className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] backdrop-blur-xl p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#050507] border border-white/[0.07] p-4">
                <div className="text-[11px] text-[#94A3B8]">Yerel Ayarlar</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#F8FAFC]">
                  {storage ? formatStorageBytes(storage.localStorageBytes) : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#050507] border border-white/[0.07] p-4">
                <div className="text-[11px] text-[#94A3B8]">Toplam Tahmini</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#F8FAFC]">
                  {storage?.estimatedUsageBytes !== null && storage?.estimatedUsageBytes !== undefined
                    ? formatStorageBytes(storage.estimatedUsageBytes)
                    : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#050507] border border-white/[0.07] p-4">
                <div className="text-[11px] text-[#94A3B8]">Kayıtlı Proje</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#F59E0B]">
                  {projectCount}
                </div>
              </div>
            </div>

            {cacheNotice && (
              <div className="rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2.5 text-xs text-[#FEF3C7]">
                {cacheNotice}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-[#94A3B8]">
                Yalnızca geçici önbellek ve önizleme kareleri temizlenir; projeleriniz silinmez.
              </p>
              <button
                type="button"
                disabled={clearingCache}
                onClick={handleClearCache}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20 text-[#FEF3C7] text-xs font-semibold transition-all active:scale-[0.97] disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Trash2 className="w-4 h-4 text-[#F59E0B]" />
                <span>{clearingCache ? 'Temizleniyor...' : 'Önbelleği Temizle'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Sub-page: Uygulama Sürümü */}
        {section === 'version' && (
          <div className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] backdrop-blur-xl p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold tracking-wide text-[#F8FAFC]">
                  Pedro &amp; Wero Studio
                </h2>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Çekirdek motor sürümü: <span className="font-mono text-[#CBD5E1]">v{appVersion}</span>
                </p>
              </div>
              <span className="px-3 py-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#FBBF24] text-xs font-medium shrink-0">
                {`v${appVersion} Güncel`}
              </span>
            </div>

            <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-3">
              <span className="text-xs text-[#94A3B8]">
                {hasUpdateBadge ? 'Yeni bir sürüm indirilebilir.' : 'Tüm bileşenler güncel.'}
              </span>
              <button
                type="button"
                onClick={onCheckUpdates}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:from-[#FBBF24] hover:to-[#F59E0B] text-[#050507] text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Güncellemeyi Kontrol Et</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Nominal Footer matching Reference Image 4 */}
      <footer className="relative z-10 shrink-0 pb-5 px-6 flex items-center justify-center">
        <div className="flex items-center gap-3 text-[10px] font-medium tracking-[0.26em] text-[#64748B] uppercase">
          <span className="hidden sm:inline-block h-px w-12 bg-gradient-to-r from-transparent to-[#F59E0B]/40" />
          <span>PEDRO AI • TÜM SİSTEMLER NOMİNAL</span>
          <span className="hidden sm:inline-block h-px w-12 bg-gradient-to-l from-transparent to-[#F59E0B]/40" />
        </div>
      </footer>
    </div>
  );
}
