import { Tv, X } from 'lucide-react';
import { YouTubeAuthStatus } from '../youtube/types';
import { YouTubeSettingsSection } from './YouTubeSettingsSection';

interface YouTubeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onStatusChange?: (status: YouTubeAuthStatus) => void;
  encoderHardwareBlocked?: boolean;
  onRetryHardwareEncoder?: () => Promise<void> | void;
}

export function YouTubeSettingsModal({
  open,
  onClose,
  onStatusChange,
  encoderHardwareBlocked = false,
  onRetryHardwareEncoder,
}: YouTubeSettingsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[90] bg-black/85 flex items-center justify-center p-2 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="YouTube Hesabı ve Ayarları"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[92dvh] rounded-2xl bg-[#08090B] border border-[#262B36] shadow-[0_32px_96px_rgba(0,0,0,0.85)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="shrink-0 h-14 px-4 sm:px-5 border-b border-[#1E222B] bg-[#0D0F13] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/35 text-[#F87171] inline-flex items-center justify-center shrink-0">
              <Tv className="w-4 h-4" />
            </span>
            <h2 className="font-display text-sm sm:text-base font-bold text-[#F2F4F7]">
              YouTube Ayarları
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5">
          <YouTubeSettingsSection
            onStatusChange={onStatusChange}
            encoderHardwareBlocked={encoderHardwareBlocked}
            onRetryHardwareEncoder={onRetryHardwareEncoder}
          />
        </div>
      </div>
    </div>
  );
}
