import { Volume2 } from 'lucide-react';
import {
  BackgroundMotion,
  MediaItem,
  ProjectSettings,
  ThemePalette,
  VideoFormat,
} from '../types';
import { THEME_PALETTES } from '../presets';
import { StudioSelect } from './StudioSelect';
import {
  buildAudioOptions,
  buildBackgroundMotionOptions,
} from './studioSelectOptions';

interface StylePanelProps {
  settings: ProjectSettings;
  audioItems: MediaItem[];
  onChange: (updated: ProjectSettings) => void;
}

export function StylePanel({ settings, audioItems, onChange }: StylePanelProps) {
  const updatePalette = <K extends keyof ThemePalette>(key: K, value: string) => {
    onChange({
      ...settings,
      palette: {
        ...settings.palette,
        id: 'ozel',
        name: 'Özel Palet',
        [key]: value,
      },
    });
  };

  return (
    <div className="p-4 space-y-3">
      {/* Format Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171B24] p-4 space-y-3">
        <span className="block text-xs font-semibold text-[#9AA5BA]">Video Boyutu</span>
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              { id: '16:9', title: '16:9 Yatay', sub: '1920×1080' },
              { id: '9:16', title: '9:16 Dikey', sub: '1080×1920' },
            ] as { id: VideoFormat; title: string; sub: string }[]
          ).map((opt) => {
            const active = settings.format === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChange({ ...settings, format: opt.id })}
                className={`min-h-[56px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1A2438] border-[#3B82F6] text-[#F4F6FA]'
                    : 'bg-[#0D1016] border-white/[0.08] text-[#CBD5E1] hover:border-white/[0.16]'
                }`}
              >
                <div className="text-xs font-semibold">{opt.title}</div>
                <div className="mt-0.5 text-[11px] font-mono text-[#78839B]">{opt.sub}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Preset Themes Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171B24] p-4 space-y-3">
        <span className="block text-xs font-semibold text-[#9AA5BA]">Hazır Temalar</span>
        <div className="space-y-1.5">
          {THEME_PALETTES.map((palette) => {
            const active = settings.palette.id === palette.id;
            return (
              <button
                key={palette.id}
                type="button"
                onClick={() => onChange({ ...settings, palette })}
                className={`w-full min-h-[42px] flex items-center justify-between gap-3 px-3 rounded-xl border transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1A2438] border-[#3B82F6]'
                    : 'bg-[#0D1016] border-white/[0.08] hover:border-white/[0.16]'
                }`}
              >
                <span className="text-xs font-semibold text-[#F4F6FA]">{palette.name}</span>
                <div className="flex items-center gap-1">
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.background }}
                    title="Arka Plan"
                  />
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.card }}
                    title="Kart"
                  />
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.accent }}
                    title="Vurgu"
                  />
                  <span
                    className="w-4 h-4 rounded-md border border-white/15"
                    style={{ backgroundColor: palette.text }}
                    title="Yazı"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Colors Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171B24] p-4 space-y-3">
        <span className="block text-xs font-semibold text-[#9AA5BA]">Özel Renkler</span>
        <div className="space-y-2.5">
          {(
            [
              { key: 'background', label: 'Arka Plan' },
              { key: 'accent', label: 'Vurgu Rengi' },
              { key: 'card', label: 'Kart Yüzeyi' },
              { key: 'text', label: 'Ana Yazı' },
              { key: 'muted', label: 'İkincil Yazı' },
            ] as { key: keyof ThemePalette; label: string }[]
          ).map(({ key, label }) => (
            <div key={key} className="flex items-center justify-between gap-3 min-h-[36px]">
              <span className="text-xs font-medium text-[#CBD5E1]">{label}</span>
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono text-[#78839B] uppercase">
                  {settings.palette[key]}
                </span>
                <input
                  type="color"
                  aria-label={label}
                  value={settings.palette[key]}
                  onChange={(e) => updatePalette(key, e.target.value)}
                  className="studio-color w-9 h-7 rounded-lg"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Background & Audio Card */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171B24] p-4 space-y-4">
        <div>
          <label htmlFor="bg-motion-select" className="block text-xs font-semibold text-[#9AA5BA] mb-2">
            Arka Plan Hareketi
          </label>
          <StudioSelect
            id="bg-motion-select"
            title="Arka Plan Hareketi"
            subtitle="Tüm sahnelerin arkasındaki hafif hareket dokusu"
            value={settings.backgroundMotion || 'none'}
            options={buildBackgroundMotionOptions()}
            onChange={(val) =>
              onChange({
                ...settings,
                backgroundMotion: val as BackgroundMotion,
              })
            }
            columns={2}
          />
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={settings.showWaveform}
          onClick={() => onChange({ ...settings, showWaveform: !settings.showWaveform })}
          className="w-full min-h-[42px] pt-3 border-t border-white/[0.06] flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div>
            <div className="text-xs font-semibold text-[#F4F6FA]">Alt Canlı Ses Dalga Formu</div>
            <div className="text-[11px] text-[#78839B]">AnalyserNode frekans çubuğu</div>
          </div>
          <span
            aria-hidden="true"
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
              settings.showWaveform ? 'bg-[#3B82F6]' : 'bg-[#252C3A]'
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                settings.showWaveform ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </span>
        </button>

        {audioItems.length > 0 && (
          <div className="space-y-3 pt-3 border-t border-white/[0.06]">
            <div>
              <label
                htmlFor="master-audio-select"
                className="block text-xs font-semibold text-[#9AA5BA] mb-2"
              >
                Ana Ses / Seslendirme
              </label>
              <StudioSelect
                id="master-audio-select"
                title="Ana Ses / Seslendirme"
                subtitle="Video boyunca çalacak ses dosyası"
                value={settings.masterAudioId || ''}
                options={buildAudioOptions(audioItems, true)}
                onChange={(val) =>
                  onChange({
                    ...settings,
                    masterAudioId: val || undefined,
                  })
                }
                columns={1}
              />
            </div>

            {settings.masterAudioId && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#9AA5BA]">
                    <Volume2 className="w-3.5 h-3.5" />
                    Ses Düzeyi
                  </span>
                  <span className="text-xs font-mono tabular-nums text-[#E2E8F0]">
                    %{Math.round(settings.masterAudioVolume * 100)}
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={settings.masterAudioVolume}
                  onChange={(e) =>
                    onChange({
                      ...settings,
                      masterAudioVolume: Number(e.target.value),
                      masterAudioMuted: Number(e.target.value) === 0,
                    })
                  }
                  className="studio-slider w-full"
                />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
