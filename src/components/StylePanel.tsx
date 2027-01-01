import { useState } from 'react';
import { RefreshCw, Volume2 } from 'lucide-react';
import {
  BackgroundMotion,
  EXPORT_FPS_OPTIONS,
  EXPORT_RESOLUTION_OPTIONS,
  MediaItem,
  ProjectSettings,
  ThemePalette,
  VideoFormat,
  getExportOutputResolution,
} from '../types';
import { THEME_PALETTES } from '../presets';
import { HARDWARE_BLOCKED_ENCODER_NOTICE } from '../storage/studioStorage';
import { StudioSelect } from './StudioSelect';
import {
  buildAudioOptions,
  buildBackgroundMotionOptions,
} from './studioSelectOptions';

interface StylePanelProps {
  settings: ProjectSettings;
  audioItems: MediaItem[];
  onChange: (updated: ProjectSettings) => void;
  onSelectTheme?: (palette: ThemePalette) => void;
  encoderHardwareBlocked?: boolean;
  onRetryHardwareEncoder?: () => Promise<void> | void;
}

export function StylePanel({
  settings,
  audioItems,
  onChange,
  onSelectTheme,
  encoderHardwareBlocked = false,
  onRetryHardwareEncoder,
}: StylePanelProps) {
  const [encoderResetDone, setEncoderResetDone] = useState(false);
  const currentResolution = settings.exportResolution ?? '1080p';
  const currentFps = settings.exportFps ?? 30;
  const outputRes = getExportOutputResolution(settings.format, currentResolution);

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
      {/* Format, Resolution & FPS Card */}
      <div className="rounded-2xl border border-[#1E222B] bg-[#13161C] p-4 space-y-4">
        <div className="space-y-2.5">
          <span className="block text-xs font-semibold text-[#98A0AF]">Video Boyutu</span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: '16:9', title: '16:9 Yatay', sub: 'YouTube' },
                { id: '9:16', title: '9:16 Dikey', sub: 'Shorts / Reels' },
              ] as { id: VideoFormat; title: string; sub: string }[]
            ).map((opt) => {
              const active = settings.format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, format: opt.id })}
                  className={`min-h-[54px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                      : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] text-[#7C8596]">{opt.sub}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-3 border-t border-[#1A1D24]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#98A0AF]">Çıktı Dili</span>
            <span className="text-[11px] font-mono text-[#22D3EE]">
              {(settings.outputLanguage ?? 'tr') === 'en' ? 'EN' : 'TR'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Çıktı Dili">
            {(
              [
                { id: 'tr', title: 'Türkçe', sub: 'Varsayılan kanal dili' },
                { id: 'en', title: 'English', sub: 'İngilizce video ve SEO' },
              ] as const
            ).map((opt) => {
              const active = (settings.outputLanguage ?? 'tr') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, outputLanguage: opt.id })}
                  className={`min-h-[52px] p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                      : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="mt-0.5 text-[10px] text-[#7C8596]">{opt.sub}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-3 border-t border-[#1A1D24]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#98A0AF]">Çözünürlük</span>
            <span className="text-[11px] font-mono tabular-nums text-[#22D3EE]">
              {outputRes.width}×{outputRes.height}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {EXPORT_RESOLUTION_OPTIONS.map((res) => {
              const active = currentResolution === res.id;
              const dims = getExportOutputResolution(settings.format, res.id);
              return (
                <button
                  key={res.id}
                  type="button"
                  onClick={() => onChange({ ...settings, exportResolution: res.id })}
                  className={`min-h-[52px] px-3 py-2 rounded-xl border text-left transition-all cursor-pointer ${
                    active
                      ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                      : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
                  }`}
                >
                  <div className="text-xs font-semibold">{res.label}</div>
                  <div className="mt-0.5 text-[10px] font-mono tabular-nums text-[#7C8596]">
                    {dims.width}×{dims.height}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2 pt-3 border-t border-[#1A1D24]">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#98A0AF]">Kare Hızı (FPS)</span>
            <span className="text-[11px] font-mono tabular-nums text-[#22D3EE]">
              {currentFps} FPS
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {EXPORT_FPS_OPTIONS.map((fpsOpt) => {
              const active = currentFps === fpsOpt.value;
              return (
                <button
                  key={fpsOpt.value}
                  type="button"
                  onClick={() => onChange({ ...settings, exportFps: fpsOpt.value })}
                  className={`min-h-[50px] px-2 py-2 rounded-xl border text-center transition-all cursor-pointer ${
                    active
                      ? 'bg-[#112026] border-[#06B6D4] text-[#F2F4F7]'
                      : 'bg-[#08090B] border-[#1E222B] text-[#CBD5E1] hover:border-[#343B4A]'
                  }`}
                >
                  <div className="text-xs font-bold tabular-nums">{fpsOpt.label}</div>
                  <div className="mt-0.5 text-[10px] text-[#7C8596]">{fpsOpt.hint}</div>
                </button>
              );
            })}
          </div>
        </div>

        {onRetryHardwareEncoder && (
          <div className="pt-3 border-t border-[#1A1D24] space-y-2">
            {encoderHardwareBlocked && (
              <p className="text-[11px] text-[#FDE68A] leading-snug">
                {HARDWARE_BLOCKED_ENCODER_NOTICE}
              </p>
            )}
            <button
              type="button"
              onClick={async () => {
                await onRetryHardwareEncoder();
                setEncoderResetDone(true);
              }}
              className="w-full min-h-[38px] px-3 rounded-xl border border-[#252A34] bg-[#08090B] hover:border-[#06B6D4]/50 hover:text-[#22D3EE] text-xs font-medium text-[#CBD5E1] flex items-center justify-between gap-2 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-[#22D3EE]" />
                <span>Donanım kodlayıcıyı yeniden dene</span>
              </span>
              <span className="text-[10px] font-mono text-[#64748B]">
                {encoderHardwareBlocked ? 'Yazılım Kilitli' : 'Otomatik'}
              </span>
            </button>
            {encoderResetDone && (
              <p className="text-[11px] text-[#6EE7B7] leading-snug">
                Donanım kodlayıcı engeli sıfırlandı.
              </p>
            )}
          </div>
        )}
      </div>

      {/* Preset Themes Card */}
      <div className="rounded-2xl border border-[#1E222B] bg-[#13161C] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#98A0AF]">Hazır Temalar</span>
          <span className="text-[11px] font-mono tabular-nums text-[#22D3EE]">
            {THEME_PALETTES.length} tema
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {THEME_PALETTES.map((palette) => {
            const active = settings.palette.id === palette.id;
            const secColor = palette.secondaryAccent || palette.card;
            const subColor = palette.subtitleHighlight || palette.accent;
            return (
              <button
                key={palette.id}
                type="button"
                onClick={() => {
                  if (onSelectTheme) {
                    onSelectTheme(palette);
                  } else {
                    onChange({ ...settings, palette });
                  }
                }}
                aria-pressed={active}
                className={`group min-h-[66px] p-2 rounded-xl border text-left transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#06B6D4] ${
                  active
                    ? 'bg-[#112026] border-[#06B6D4] ring-1 ring-[#06B6D4]/35'
                    : 'bg-[#08090B] border-[#1E222B] hover:border-[#343B4A] hover:bg-[#0E1117]'
                }`}
              >
                {/* Mini 3-part color preview: background + primary accent + secondary accent */}
                <div
                  className="h-6 w-full rounded-lg overflow-hidden flex border border-white/10"
                  aria-hidden="true"
                >
                  <span
                    className="flex-1 h-full relative"
                    style={{ backgroundColor: palette.background }}
                    title="Arka Plan"
                  >
                    <span
                      className="absolute inset-x-1.5 bottom-1 h-1 rounded-full"
                      style={{ backgroundColor: subColor }}
                    />
                  </span>
                  <span
                    className="w-5 h-full"
                    style={{ backgroundColor: palette.accent }}
                    title="Ana Vurgu"
                  />
                  <span
                    className="w-4 h-full"
                    style={{ backgroundColor: secColor }}
                    title="İkincil Vurgu"
                  />
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-1 min-w-0">
                  <span
                    className={`text-[11px] font-semibold leading-tight truncate ${
                      active ? 'text-[#F2F4F7]' : 'text-[#CBD5E1]'
                    }`}
                  >
                    {palette.name}
                  </span>
                  <span
                    className="w-2 h-2 rounded-full shrink-0 border border-white/15"
                    style={{ backgroundColor: palette.accent }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom Colors Card */}
      <div className="rounded-2xl border border-[#1E222B] bg-[#13161C] p-4 space-y-3">
        <span className="block text-xs font-semibold text-[#98A0AF]">Özel Renkler</span>
        <div className="space-y-2.5">
          {(
            [
              { key: 'background', label: 'Arka Plan', fallback: '#0D1117' },
              { key: 'card', label: 'Kart Yüzeyi', fallback: '#161C24' },
              { key: 'accent', label: 'Ana Vurgu', fallback: '#38BDF8' },
              { key: 'secondaryAccent', label: 'İkincil Vurgu', fallback: '#818CF8' },
              { key: 'text', label: 'Ana Yazı', fallback: '#F3F6FA' },
              { key: 'muted', label: 'İkincil Yazı', fallback: '#94A3B8' },
              { key: 'border', label: 'Kart Kenarlığı', fallback: '#243040' },
              { key: 'subtitleHighlight', label: 'Altyazı Vurgusu', fallback: '#38BDF8' },
            ] as { key: Exclude<keyof ThemePalette, 'isLight'>; label: string; fallback: string }[]
          ).map(({ key, label, fallback }) => {
            const hexValue = String(settings.palette[key] || fallback);
            return (
              <div key={key} className="flex items-center justify-between gap-3 min-h-[36px]">
                <span className="text-xs font-medium text-[#CBD5E1]">{label}</span>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-mono text-[#7C8596] uppercase">
                    {hexValue}
                  </span>
                  <input
                    type="color"
                    aria-label={label}
                    value={hexValue}
                    onChange={(e) => updatePalette(key, e.target.value)}
                    className="studio-color w-9 h-7 rounded-lg"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Background & Audio Card */}
      <div className="rounded-2xl border border-[#1E222B] bg-[#13161C] p-4 space-y-4">
        <div>
          <label htmlFor="bg-motion-select" className="block text-xs font-semibold text-[#98A0AF] mb-2">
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
          className="w-full min-h-[42px] pt-3 border-t border-[#1A1D24] flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div>
            <div className="text-xs font-semibold text-[#F2F4F7]">Alt Canlı Ses Dalga Formu</div>
            <div className="text-[11px] text-[#7C8596]">AnalyserNode frekans çubuğu</div>
          </div>
          <span
            aria-hidden="true"
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
              settings.showWaveform ? 'bg-[#06B6D4]' : 'bg-[#252A34]'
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
          <div className="space-y-3 pt-3 border-t border-[#1A1D24]">
            <div>
              <label
                htmlFor="master-audio-select"
                className="block text-xs font-semibold text-[#98A0AF] mb-2"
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
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#98A0AF]">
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
