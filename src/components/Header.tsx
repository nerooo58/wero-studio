import { ArrowLeft, Download, Film, RefreshCw, Sparkles } from 'lucide-react';
import { VideoFormat } from '../types';
import weroLogo from '../assets/images/wero_studio_logo_1798405642834.jpg';

export type InspectorTab = 'scene' | 'media' | 'subtitles' | 'style';

interface HeaderProps {
  format: VideoFormat;
  onFormatChange: (format: VideoFormat) => void;
  onExport: () => void;
  isExporting: boolean;
  canExport: boolean;
  onCheckUpdates: () => void;
  hasUpdateBadge?: boolean;
  onOpenMyVideos: () => void;
  onOpenAIDirector?: () => void;
  savedVideoCount?: number;
  onBrandClick?: () => void;
  onGoHome?: () => void;
  projectName?: string;
}

export function Header({
  format,
  onFormatChange,
  onExport,
  isExporting,
  canExport,
  onCheckUpdates,
  hasUpdateBadge = false,
  onOpenMyVideos,
  onOpenAIDirector,
  savedVideoCount = 0,
  onBrandClick,
  onGoHome,
  projectName,
}: HeaderProps) {
  return (
    <header className="h-16 shrink-0 border-b border-white/[0.08] bg-[#0F131C] px-3 sm:px-5 flex items-center justify-between gap-2 sm:gap-4">
      {/* Left: Home Back + Brand */}
      <div className="flex items-center gap-2 min-w-0 shrink-0">
        {onGoHome && (
          <button
            type="button"
            onClick={onGoHome}
            title="Ana Ekrana Dön"
            aria-label="Ana Ekrana Dön"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-2.5 sm:px-3 rounded-xl border border-white/[0.08] bg-[#151A26] hover:bg-[#1D2536] hover:border-white/[0.16] text-[#CBD5E1] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" />
            <span className="hidden md:inline">Ana Ekran</span>
          </button>
        )}

        <button
          type="button"
          onClick={onBrandClick}
          className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded-lg"
        >
          <img
            src={weroLogo}
            alt="Wero Studio"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-xl object-cover border border-white/[0.12] shrink-0"
          />
          <span className="font-display text-base font-bold tracking-tight text-[#F4F6FA] hidden sm:inline">
            Wero Studio
          </span>
        </button>

        {projectName && (
          <div className="hidden xl:flex items-center gap-2 min-w-0 pl-2 border-l border-white/[0.1]">
            <span className="text-xs font-medium text-[#9AA5BA] truncate max-w-[180px]">
              {projectName}
            </span>
          </div>
        )}
      </div>

      {/* Center: Compact 16:9 / 9:16 format switch */}
      <div
        role="group"
        aria-label="Video Formatı"
        className="flex items-center p-1 rounded-xl bg-[#0B0E15] border border-white/[0.08] shrink-0"
      >
        <button
          type="button"
          onClick={() => onFormatChange('16:9')}
          className={`min-h-[34px] px-2.5 sm:px-3.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            format === '16:9'
              ? 'bg-[#1D2536] text-[#F4F6FA]'
              : 'text-[#8792A8] hover:text-[#E2E8F0]'
          }`}
        >
          16:9
        </button>
        <button
          type="button"
          onClick={() => onFormatChange('9:16')}
          className={`min-h-[34px] px-2.5 sm:px-3.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            format === '9:16'
              ? 'bg-[#1D2536] text-[#F4F6FA]'
              : 'text-[#8792A8] hover:text-[#E2E8F0]'
          }`}
        >
          9:16
        </button>
      </div>

      {/* Right: AI Director + My Videos + Update + Primary Export */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {onOpenAIDirector && (
          <button
            type="button"
            onClick={onOpenAIDirector}
            title="AI Otomatik Kurgu Yönetmeni"
            aria-label="AI Otomatik Kurgu Yönetmeni"
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] w-10 md:w-auto md:px-3.5 rounded-xl border border-[#3B82F6]/35 bg-[#3B82F6]/12 hover:bg-[#3B82F6]/20 text-[#93C5FD] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
          >
            <Sparkles className="w-4 h-4 shrink-0 text-[#60A5FA]" />
            <span className="hidden md:inline">AI Yönetmen</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenMyVideos}
          title="Videolarım"
          aria-label="Videolarım"
          className="relative inline-flex items-center justify-center gap-2 min-h-[40px] w-10 md:w-auto md:px-3.5 rounded-xl border border-white/[0.08] bg-[#151A26] hover:bg-[#1D2536] hover:border-white/[0.16] text-[#CBD5E1] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
        >
          <Film className="w-4 h-4 shrink-0 text-[#60A5FA]" />
          <span className="hidden md:inline">Videolarım</span>
          {savedVideoCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-[#3B82F6]/25 text-[#93C5FD] text-[10px] font-mono tabular-nums absolute -top-1 -right-1 md:static">
              {savedVideoCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onCheckUpdates}
          title="Güncellemeleri Denetle"
          aria-label="Güncellemeleri Denetle"
          className="relative inline-flex items-center justify-center gap-2 min-h-[40px] w-10 lg:w-auto lg:px-3.5 rounded-xl border border-white/[0.08] bg-[#151A26] hover:bg-[#1D2536] hover:border-white/[0.16] text-[#CBD5E1] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
        >
          <RefreshCw className="w-4 h-4 shrink-0" />
          <span className="hidden lg:inline">Güncelleme</span>
          {hasUpdateBadge && (
            <span
              aria-label="Yeni güncelleme var"
              className="w-2 h-2 rounded-full bg-[#3B82F6] ring-2 ring-[#0F131C] absolute top-1.5 right-1.5 lg:static lg:ring-0"
            />
          )}
        </button>

        <button
          type="button"
          onClick={onExport}
          disabled={!canExport || isExporting}
          className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 sm:px-4.5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#93C5FD]"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>Dışa Aktar</span>
        </button>
      </div>
    </header>
  );
}
