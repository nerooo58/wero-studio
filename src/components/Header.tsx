import { ArrowLeft, Download, Film, Image as ImageIcon, RefreshCw, Sparkles } from 'lucide-react';
import { VideoFormat } from '../types';
import weroLogo from '../assets/images/wero_studio_logo_1798405642834.jpg';

export type InspectorTab = 'scene' | 'media' | 'subtitles' | 'style';

interface HeaderProps {
  format: VideoFormat;
  onFormatChange: (format: VideoFormat) => void;
  onExport: () => void;
  onBetaExport?: () => void;
  isExporting: boolean;
  isBetaExporting?: boolean;
  canExport: boolean;
  onCheckUpdates: () => void;
  hasUpdateBadge?: boolean;
  onOpenMyVideos: () => void;
  onOpenAIDirector?: () => void;
  onOpenThumbnail?: () => void;
  savedVideoCount?: number;
  onBrandClick?: () => void;
  onGoHome?: () => void;
  projectName?: string;
}

export function Header({
  format,
  onFormatChange,
  onExport,
  onBetaExport,
  isExporting,
  isBetaExporting = false,
  canExport,
  onCheckUpdates,
  hasUpdateBadge = false,
  onOpenMyVideos,
  onOpenAIDirector,
  onOpenThumbnail,
  savedVideoCount = 0,
  onBrandClick,
  onGoHome,
  projectName,
}: HeaderProps) {
  const anyExportBusy = isExporting || isBetaExporting;
  return (
    <header className="min-h-14 sm:h-14 py-1.5 sm:py-0 shrink-0 border-b border-[#1E222B] bg-[#0D0F13] px-2.5 sm:px-4 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-4">
      {/* Left: Back + Brand + Active Project Name */}
      <div className="flex items-center gap-2 min-w-0">
        {onGoHome && (
          <button
            type="button"
            onClick={onGoHome}
            title="Proje Merkezine Dön"
            aria-label="Proje Merkezine Dön"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] transition-colors shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onBrandClick}
          className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 cursor-pointer rounded-md"
        >
          <img
            src={weroLogo}
            alt="Wero Studio"
            referrerPolicy="no-referrer"
            className="w-7 h-7 rounded-md object-cover border border-white/[0.12] shrink-0"
          />
          <span className="font-display text-sm font-bold tracking-tight text-[#F2F4F7] hidden md:inline">
            Wero
          </span>
        </button>

        {projectName && (
          <div className="hidden sm:flex items-center gap-2 min-w-0 pl-2 border-l border-[#252A34]">
            <span className="text-xs font-medium text-[#C8CDD6] truncate max-w-[140px] lg:max-w-[240px]">
              {projectName}
            </span>
          </div>
        )}
      </div>

      {/* Center: Compact Matte Format Switch */}
      <div
        role="group"
        aria-label="Video Formatı"
        className="flex items-center p-0.5 rounded-lg bg-[#08090B] border border-[#1E222B] shrink-0"
      >
        {(['16:9', '9:16'] as const).map((fmt) => {
          const active = format === fmt;
          return (
            <button
              key={fmt}
              type="button"
              onClick={() => onFormatChange(fmt)}
              className={`min-h-[30px] px-2.5 sm:px-3 text-[11px] font-mono font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                active
                  ? 'bg-[#1D222C] text-[#22D3EE]'
                  : 'text-[#8A92A2] hover:text-[#E5E7EB]'
              }`}
            >
              {fmt}
            </button>
          );
        })}
      </div>

      {/* Right: AI Director + Projects + Updates + Primary Cyan Export */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        {onOpenAIDirector && (
          <button
            type="button"
            onClick={onOpenAIDirector}
            title="AI Yönetmen"
            aria-label="AI Yönetmen"
            className="hidden sm:inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-[#06B6D4]/35 bg-[#06B6D4]/10 hover:bg-[#06B6D4]/20 text-[#22D3EE] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">AI Yönetmen</span>
          </button>
        )}

        {onOpenThumbnail && (
          <button
            type="button"
            onClick={onOpenThumbnail}
            title="Kapak Fotosu"
            aria-label="Kapak Fotosu"
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] w-9 md:w-auto md:px-3 rounded-lg border border-[#252A34] bg-[#13161C] hover:border-[#06B6D4]/60 hover:bg-[#1B1F27] text-[#C8CDD6] hover:text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ImageIcon className="w-3.5 h-3.5 shrink-0 text-[#22D3EE]" />
            <span className="hidden md:inline">Kapak</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenMyVideos}
          title="Videolarım"
          aria-label="Videolarım"
          className="relative inline-flex items-center justify-center gap-1.5 min-h-[36px] w-9 md:w-auto md:px-3 rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Film className="w-4 h-4 shrink-0" />
          <span className="hidden lg:inline">Videolarım</span>
          {savedVideoCount > 0 && (
            <span className="text-[10px] font-mono tabular-nums text-[#22D3EE] md:static absolute top-0.5 right-0.5">
              {savedVideoCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onCheckUpdates}
          title="Güncellemeleri Denetle"
          aria-label="Güncellemeleri Denetle"
          className="relative inline-flex items-center justify-center gap-1.5 min-h-[36px] w-9 lg:w-auto lg:px-2.5 rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
          {hasUpdateBadge && (
            <span
              aria-label="Yeni güncelleme var"
              className="w-2 h-2 rounded-full bg-[#06B6D4] absolute top-1.5 right-1.5"
            />
          )}
        </button>

        {onBetaExport && (
          <button
            type="button"
            onClick={onBetaExport}
            disabled={!canExport || anyExportBusy}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 rounded-lg border border-[#10B981]/45 bg-[#10B981]/15 hover:bg-[#10B981]/25 disabled:opacity-40 disabled:cursor-not-allowed text-[#6EE7B7] hover:text-white text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
            <span>Yeni Export (beta)</span>
          </button>
        )}

        <button
          type="button"
          onClick={onExport}
          disabled={!canExport || anyExportBusy}
          className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 sm:px-4 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] disabled:opacity-40 disabled:cursor-not-allowed text-[#051014] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 shrink-0 stroke-[2.5]" />
          <span>Dışa Aktar</span>
        </button>
      </div>
    </header>
  );
}
