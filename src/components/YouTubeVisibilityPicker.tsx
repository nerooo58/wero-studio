import { AlertTriangle, Calendar, Globe, Info, Link2, Lock } from 'lucide-react';
import {
  buildDefaultScheduledLocalIso,
  parseAndValidateScheduleUtc,
} from '../youtube/packager';
import {
  YOUTUBE_UNVERIFIED_APP_NOTICE,
  YOUTUBE_VISIBILITY_OPTIONS,
  YouTubeVisibility,
} from '../youtube/types';

interface YouTubeVisibilityPickerProps {
  visibility: YouTubeVisibility;
  scheduledLocalIso: string;
  onVisibilityChange: (visibility: YouTubeVisibility) => void;
  onScheduledChange: (scheduledLocalIso: string) => void;
  compact?: boolean;
  disabled?: boolean;
}

const ICONS = {
  private: Lock,
  unlisted: Link2,
  public: Globe,
  scheduled: Calendar,
};

export function YouTubeVisibilityPicker({
  visibility,
  scheduledLocalIso,
  onVisibilityChange,
  onScheduledChange,
  compact = false,
  disabled = false,
}: YouTubeVisibilityPickerProps) {
  const scheduleCheck =
    visibility === 'scheduled' ? parseAndValidateScheduleUtc(scheduledLocalIso) : null;
  const minLocalIso = buildDefaultScheduledLocalIso(Date.now() - 115 * 60 * 1000);

  return (
    <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#98A0AF] uppercase tracking-wider">
          Görünürlük ve Planlama
        </span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {YOUTUBE_VISIBILITY_OPTIONS.map((opt) => {
          const Icon = ICONS[opt.id];
          const active = visibility === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              onClick={() => {
                onVisibilityChange(opt.id);
                if (opt.id === 'scheduled' && !scheduledLocalIso.trim()) {
                  onScheduledChange(buildDefaultScheduledLocalIso());
                }
              }}
              className={`min-h-[42px] px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-2 ${
                active
                  ? opt.id === 'public'
                    ? 'border-[#F59E0B] bg-[#F59E0B]/12 text-[#FDE68A]'
                    : 'border-[#06B6D4] bg-[#06B6D4]/14 text-[#E0F2FE]'
                  : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A] hover:text-[#E5E7EB]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="text-xs font-semibold truncate">{opt.label}</span>
            </button>
          );
        })}
      </div>

      {visibility === 'public' && (
        <div className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
          <p className="text-[11px] text-[#FDE68A] leading-snug">
            <strong>Herkese Açık Onayı:</strong> Video yüklendiği anda tüm YouTube kullanıcıları tarafından izlenebilir olacak.
          </p>
        </div>
      )}

      {visibility === 'scheduled' && (
        <div className="rounded-lg border border-[#1E222B] bg-[#08090B] p-3 space-y-2">
          <label className="block text-[11px] font-semibold text-[#C8CDD6]">
            Yayın Tarihi ve Saati (Yerel Saat)
          </label>
          <input
            type="datetime-local"
            disabled={disabled}
            min={minLocalIso}
            value={scheduledLocalIso}
            onChange={(e) => onScheduledChange(e.target.value)}
            className="w-full min-h-[40px] rounded-lg bg-[#0D0F13] border border-[#252A34] focus:border-[#06B6D4] px-3 text-xs font-mono text-[#F2F4F7] focus:outline-none disabled:opacity-50"
          />
          {scheduleCheck && !scheduleCheck.valid ? (
            <p className="text-[11px] text-[#FCA5A5] font-medium flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{scheduleCheck.error}</span>
            </p>
          ) : (
            scheduleCheck?.utcIso && (
              <p className="text-[10px] font-mono text-[#7E8799]">
                YouTube API’ye gizli + UTC zaman damgası olarak gönderilir: {scheduleCheck.utcIso}
              </p>
            )
          )}
        </div>
      )}

      <div className="rounded-lg border border-[#1E222B] bg-[#08090B] px-3 py-2 flex items-start gap-2">
        <Info className="w-3.5 h-3.5 text-[#22D3EE] shrink-0 mt-0.5" />
        <p className="text-[11px] text-[#98A0AF] leading-snug">{YOUTUBE_UNVERIFIED_APP_NOTICE}</p>
      </div>
    </div>
  );
}
