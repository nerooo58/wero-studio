import { useState } from 'react';
import { Gauge, Settings, Tv, X } from 'lucide-react';
import { YouTubeAuthStatus } from '../youtube/types';
import { ExportTestPanel } from './ExportTestPanel';
import { YouTubeSettingsSection } from './YouTubeSettingsSection';

export type AppSettingsModalTab = 'general' | 'export_test';

interface YouTubeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (status: YouTubeAuthStatus) => void;
  encoderHardwareBlocked?: boolean;
  onRetryHardwareEncoder?: () => Promise<void> | void;
  initialTab?: AppSettingsModalTab;
}

export function YouTubeSettingsModal({
  open,
  onClose,
  onStatusChange,
  encoderHardwareBlocked = false,
  onRetryHardwareEncoder,
  initialTab = 'general',
}: YouTubeSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<AppSettingsModalTab>(initialTab);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/85 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Ayarlar"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92dvh] rounded-2xl bg-[#08090B] border border-[#262B36] shadow-[0_32px_96px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 h-14 px-4 sm:px-5 border-b border-[#1E222B] bg-[#0D0F13] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[#06B6D4]/15 border border-[#06B6D4]/35 text-[#22D3EE] inline-flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4" />
            </span>
            <h2 className="font-display text-sm sm:text-base font-bold text-[#F2F4F7]">
              Ayarlar
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-10 h-10 rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="shrink-0 px-4 sm:px-5 pt-3 pb-1 bg-[#08090B]">
          <div
            role="tablist"
            aria-label="Ayar Sekmeleri"
            className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#0D0F13] border border-[#1E222B]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'general'}
              onClick={() => setActiveTab('general')}
              className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'general'
                  ? 'bg-[#1D222C] text-[#F2F4F7]'
                  : 'text-[#8A92A2] hover:text-[#E5E7EB]'
              }`}
            >
              <Tv className="w-3.5 h-3.5 text-[#F87171] shrink-0" />
              <span>YouTube &amp; Genel</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'export_test'}
              onClick={() => setActiveTab('export_test')}
              className={`inline-flex items-center justify-center gap-2 min-h-[42px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'export_test'
                  ? 'bg-[#1D222C] text-[#F2F4F7]'
                  : 'text-[#8A92A2] hover:text-[#E5E7EB]'
              }`}
            >
              <Gauge className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
              <span>Export Testi</span>
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
          {activeTab === 'export_test' ? (
            <ExportTestPanel />
          ) : (
            <YouTubeSettingsSection
              onStatusChange={onStatusChange}
              encoderHardwareBlocked={encoderHardwareBlocked}
              onRetryHardwareEncoder={onRetryHardwareEncoder}
            />
          )}
        </div>
      </div>
    </div>
  );
}
