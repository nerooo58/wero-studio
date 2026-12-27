import { Volume2 } from 'lucide-react';
import {
  BackgroundMotion,
  MediaItem,
  ProjectSettings,
  ThemePalette,
  VideoFormat,
} from '../types';
import { THEME_PALETTES } from '../presets';
import { BACKGROUND_MOTION_LABELS } from '../engine/animations';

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
    <div className="flex flex-col divide-y divide-[#222732]">
      {/* Format */}
      <div className="p-4 lg:p-5 space-y-3">
        <h2 className="text-base font-bold text-[#F3F6FA]">Format & Stil</h2>
        <div>
          <span className="block text-xs font-medium text-[#94A0B4] mb-1.5">
            Video Boyutu
          </span>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: '16:9', title: '16:9 Yatay', sub: 'YouTube · 1920×1080' },
                { id: '9:16', title: '9:16 Dikey', sub: 'Shorts · 1080×1920' },
              ] as { id: VideoFormat; title: string; sub: string }[]
            ).map((opt) => {
              const active = settings.format === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChange({ ...settings, format: opt.id })}
                  className={`p-3 rounded-lg border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1D2432] border-[#3B82F6] text-[#F3F6FA]'
                      : 'bg-[#0F1218] border-[#252B36] text-[#CBD5E1] hover:border-[#394252]'
                  }`}
                >
                  <div className="text-sm font-semibold">{opt.title}</div>
                  <div className="mt-0.5 text-[11px] font-mono text-[#8C98AB]">
                    {opt.sub}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Preset themes */}
      <div className="p-4 lg:p-5 space-y-3">
        <span className="block text-xs font-medium text-[#94A0B4]">Hazır Renk Temaları</span>
        <div className="space-y-1.5">
          {THEME_PALETTES.map((palette) => {
            const active = settings.palette.id === palette.id;
            return (
              <button
                key={palette.id}
                type="button"
                onClick={() => onChange({ ...settings, palette })}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1D2432] border-[#3B82F6]'
                    : 'bg-[#0F1218] border-[#252B36] hover:border-[#394252]'
                }`}
              >
                <span className="text-sm font-medium text-[#F3F6FA]">{palette.name}</span>
                <div className="flex items-center gap-1">
                  <span
                    className="w-4 h-4 rounded-sm border border-white/15"
                    style={{ backgroundColor: palette.background }}
                    title="Arka Plan"
                  />
                  <span
                    className="w-4 h-4 rounded-sm border border-white/15"
                    style={{ backgroundColor: palette.card }}
                    title="Kart"
                  />
                  <span
                    className="w-4 h-4 rounded-sm border border-white/15"
                    style={{ backgroundColor: palette.accent }}
                    title="Vurgu"
                  />
                  <span
                    className="w-4 h-4 rounded-sm border border-white/15"
                    style={{ backgroundColor: palette.text }}
                    title="Yazı"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Custom color pickers */}
      <div className="p-4 lg:p-5 space-y-3">
        <span className="block text-xs font-medium text-[#94A0B4]">Özel Renk Paleti</span>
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
            <div key={key} className="flex items-center justify-between gap-3">
              <span className="text-sm text-[#CBD5E1]">{label}</span>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-[#8C98AB] uppercase">
                  {settings.palette[key]}
                </span>
                <input
                  type="color"
                  aria-label={label}
                  value={settings.palette[key]}
                  onChange={(e) => updatePalette(key, e.target.value)}
                  className="studio-color w-8 h-7 rounded"
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Live Background Motion Layer */}
      <div className="p-4 lg:p-5 space-y-2.5">
        <label htmlFor="bg-motion-select" className="block text-xs font-medium text-[#94A0B4]">
          Canlı Arka Plan Hareket Katmanı
        </label>
        <select
          id="bg-motion-select"
          value={settings.backgroundMotion || 'none'}
          onChange={(e) =>
            onChange({
              ...settings,
              backgroundMotion: e.target.value as BackgroundMotion,
            })
          }
          className="w-full rounded-md bg-[#0F1218] border border-[#2A303D] px-3 py-2 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#3B82F6]"
        >
          {(Object.keys(BACKGROUND_MOTION_LABELS) as BackgroundMotion[]).map((bm) => (
            <option key={bm} value={bm}>
              {BACKGROUND_MOTION_LABELS[bm]}
            </option>
          ))}
        </select>
        <p className="text-[11px] text-[#6B7689] leading-relaxed">
          Yalnızca sahne arka planında oynar; yüklediğiniz görsel veya videoların üstüne gelmez.
        </p>
      </div>

      {/* Audio & Waveform settings */}
      <div className="p-4 lg:p-5 space-y-4">
        <label className="flex items-start justify-between gap-3 cursor-pointer">
          <div>
            <div className="text-sm font-medium text-[#F3F6FA]">Alt Canlı Ses Dalga Formu</div>
            <div className="mt-0.5 text-xs text-[#8C98AB] leading-relaxed">
              Yüklenen ses dosyasının gerçek frekans verisiyle (AnalyserNode) hareket eder.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.showWaveform}
            onChange={(e) => onChange({ ...settings, showWaveform: e.target.checked })}
            className="w-4 h-4 mt-1 accent-[#3B82F6] shrink-0 cursor-pointer"
          />
        </label>

        {audioItems.length > 0 && (
          <div className="space-y-3 pt-3 border-t border-[#222732]">
            <div>
              <label
                htmlFor="master-audio-select"
                className="block text-xs font-medium text-[#94A0B4] mb-1.5"
              >
                Arka Plan Sesi / Seslendirme
              </label>
              <select
                id="master-audio-select"
                value={settings.masterAudioId || ''}
                onChange={(e) =>
                  onChange({
                    ...settings,
                    masterAudioId: e.target.value || undefined,
                  })
                }
                className="w-full rounded-md bg-[#0F1218] border border-[#2A303D] px-3 py-2 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#3B82F6]"
              >
                <option value="">Ana ses kullanma</option>
                {audioItems.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>

            {settings.masterAudioId && (
              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A0B4]">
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
