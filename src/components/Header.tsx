import { Download, RefreshCw } from 'lucide-react';

export type InspectorTab = 'scene' | 'media' | 'style';

interface HeaderProps {
  activeTab: InspectorTab;
  onTabChange: (tab: InspectorTab) => void;
  onExport: () => void;
  isExporting: boolean;
  canExport: boolean;
  onCheckUpdates: () => void;
  hasUpdateBadge?: boolean;
}

const TABS: { id: InspectorTab; label: string }[] = [
  { id: 'scene', label: 'Sahne' },
  { id: 'media', label: 'Medya' },
  { id: 'style', label: 'Stil' },
];

export function Header({
  activeTab,
  onTabChange,
  onExport,
  isExporting,
  canExport,
  onCheckUpdates,
  hasUpdateBadge = false,
}: HeaderProps) {
  return (
    <header className="h-14 shrink-0 border-b border-[#252A34] bg-[#12151B] px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-6">
      {/* Zone 1: Brand wordmark */}
      <a
        href="#top"
        onClick={(e) => {
          e.preventDefault();
          onTabChange('scene');
        }}
        className="font-display text-base sm:text-lg font-bold tracking-tight text-[#F3F6FA] whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] rounded"
      >
        Wero Studio
      </a>

      {/* Zone 2: Clean single-line navigation tabs */}
      <nav aria-label="Stüdyo Panelleri" className="flex items-center gap-1 sm:gap-2">
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              className={`px-2.5 sm:px-4 h-9 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                isActive
                  ? 'bg-[#222732] text-[#F3F6FA]'
                  : 'text-[#94A0B4] hover:text-[#F3F6FA] hover:bg-[#1B2029]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Update button + Primary export action */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onCheckUpdates}
          title="Güncellemeleri Denetle"
          className="relative inline-flex items-center gap-1.5 px-2.5 sm:px-3 h-9 rounded-md border border-[#2B3240] bg-[#181C24] hover:bg-[#222834] text-[#CBD5E1] hover:text-white text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
        >
          <RefreshCw className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden md:inline">Güncelleme</span>
          {hasUpdateBadge && (
            <span
              aria-label="Yeni güncelleme var"
              className="w-2 h-2 rounded-full bg-[#3B82F6]"
            />
          )}
        </button>

        <button
          type="button"
          onClick={onExport}
          disabled={!canExport || isExporting}
          className="inline-flex items-center gap-2 px-3 sm:px-4 h-9 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#93C5FD]"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Videoyu Dışa Aktar</span>
          <span className="sm:hidden">Dışa Aktar</span>
        </button>
      </div>
    </header>
  );
}
