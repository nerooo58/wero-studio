import { ChangeEvent, ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Loader2,
  Mic,
  Play,
  Sparkles,
  Trash2,
  Type,
  Upload,
  Waves,
} from 'lucide-react';
import { MediaItem } from '../types';
import { StudioSelect } from '../components/StudioSelect';
import { buildAudioOptions } from '../components/studioSelectOptions';
import {
  clearSavedGeminiKey,
  loadSavedGeminiKey,
  saveGeminiKey,
  transcribeMediaWithGemini,
} from './geminiTranscriber';
import {
  formatSubtitleTimestamp,
  generateTimedSubtitlesFromText,
  parseSrtOrVtt,
  rebalanceSegmentWords,
} from './parsers';
import {
  SUBTITLE_PRESET_OPTIONS,
  SubtitlePositionY,
  SubtitlePreset,
  SubtitleSegment,
  SubtitleStyle,
} from './types';

interface SubtitlePanelProps {
  segments: SubtitleSegment[];
  style: SubtitleStyle;
  mediaItems: MediaItem[];
  masterAudioId?: string;
  totalDuration: number;
  onSegmentsChange: (next: SubtitleSegment[]) => void;
  onStyleChange: (next: SubtitleStyle) => void;
  onSeekTo: (timeSec: number) => void;
  onOpenMediaTab: () => void;
  speechClipCount?: number;
  onOpenLyricsEditor?: () => void;
}

type ImportMode = 'ai' | 'srt' | 'text';
type AccordionKey = 'style' | 'lines';

const inputCls =
  'w-full min-h-[40px] rounded-xl bg-[#0D1016] border border-white/[0.1] px-3 py-2 text-sm text-[#F4F6FA] placeholder-[#5F6A80] focus:outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20 transition-all';
const labelCls = 'block text-xs font-semibold text-[#9AA5BA] mb-2';

function ToggleSwitch({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="w-full min-h-[40px] flex items-center justify-between gap-3 text-left cursor-pointer group"
    >
      <span className="text-sm font-semibold text-[#F4F6FA] group-hover:text-white transition-colors">
        {label}
      </span>
      <span
        aria-hidden="true"
        className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
          checked ? 'bg-[#3B82F6]' : 'bg-[#252C3A]'
        }`}
      >
        <span
          className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
            checked ? 'translate-x-5' : 'translate-x-0'
          }`}
        />
      </span>
    </button>
  );
}

function AccordionSection({
  title,
  summary,
  isOpen,
  onToggle,
  children,
}: {
  title: string;
  summary?: string;
  isOpen: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-white/[0.08] bg-[#171B24] overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="w-full min-h-[48px] px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#1D222E] transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2 min-w-0 flex-1">
          <span className="text-sm font-semibold text-[#F4F6FA] whitespace-nowrap">
            {title}
          </span>
          {!isOpen && summary && (
            <span className="text-[11px] text-[#78839B] truncate text-right">{summary}</span>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[#8792A8] shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180 text-[#60A5FA]' : ''
          }`}
        />
      </button>
      <div
        className={`grid transition-[grid-template-rows] duration-200 ease-out ${
          isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
        }`}
      >
        <div className="overflow-hidden">
          <div className="px-4 pb-4 pt-3 space-y-4 border-t border-white/[0.06]">{children}</div>
        </div>
      </div>
    </div>
  );
}

export function SubtitlePanel({
  segments,
  style,
  mediaItems,
  masterAudioId,
  totalDuration,
  onSegmentsChange,
  onStyleChange,
  onSeekTo,
  onOpenMediaTab,
  speechClipCount = 0,
  onOpenLyricsEditor,
}: SubtitlePanelProps) {
  const [importMode, setImportMode] = useState<ImportMode>('text');
  const [openSection, setOpenSection] = useState<AccordionKey | null>(null);

  // Method A: Gemini Audio Extraction (user key kept strictly in localStorage)
  const [apiKey, setApiKey] = useState<string>(() => loadSavedGeminiKey());
  const [showKey, setShowKey] = useState(false);
  const [selectedMediaId, setSelectedMediaId] = useState<string>('');
  const [isTranscribing, setIsTranscribing] = useState(false);

  // Method B: SRT / VTT
  const [srtDraft, setSrtDraft] = useState('');
  const srtFileInputRef = useRef<HTMLInputElement | null>(null);

  // Method C: Plain Text Auto-Timing
  const [plainTextDraft, setPlainTextDraft] = useState('');

  // Status feedback
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const audioOrVideoItems = useMemo(
    () => mediaItems.filter((m) => m.kind === 'audio' || m.kind === 'video'),
    [mediaItems]
  );

  // Default selected audio/video for Gemini extraction to master audio or first item
  const resolvedMediaId = useMemo(() => {
    if (selectedMediaId && audioOrVideoItems.some((m) => m.id === selectedMediaId)) {
      return selectedMediaId;
    }
    if (masterAudioId && audioOrVideoItems.some((m) => m.id === masterAudioId)) {
      return masterAudioId;
    }
    return audioOrVideoItems[0]?.id ?? '';
  }, [selectedMediaId, audioOrVideoItems, masterAudioId]);

  const masterAudioDuration = useMemo(() => {
    const master = mediaItems.find((m) => m.id === masterAudioId && m.kind === 'audio');
    return master?.duration;
  }, [mediaItems, masterAudioId]);

  const targetAutoDuration = useMemo(() => {
    if (masterAudioDuration && masterAudioDuration > 0) return masterAudioDuration;
    return Math.max(2, totalDuration);
  }, [masterAudioDuration, totalDuration]);

  useEffect(() => {
    saveGeminiKey(apiKey);
  }, [apiKey]);

  const toggleSection = (key: AccordionKey) => {
    setOpenSection((prev) => (prev === key ? null : key));
  };

  const handleGeminiExtract = async () => {
    setFeedback(null);
    const media = audioOrVideoItems.find((m) => m.id === resolvedMediaId);
    if (!media) {
      setFeedback({ kind: 'error', text: 'Önce Medya sekmesinden bir ses veya video yükleyin.' });
      return;
    }
    if (!apiKey.trim()) {
      setFeedback({ kind: 'error', text: 'Lütfen kendi Gemini API anahtarınızı girin.' });
      return;
    }

    setIsTranscribing(true);
    try {
      const extracted = await transcribeMediaWithGemini({
        apiKey,
        mediaUrl: media.url,
        mimeType: media.mimeType,
        fileName: media.name,
        kind: media.kind === 'video' ? 'video' : 'audio',
      });
      onSegmentsChange(extracted);
      onStyleChange({ ...style, enabled: true });
      setOpenSection('lines');
      setFeedback({
        kind: 'success',
        text: `${extracted.length} altyazı satırı başarıyla çıkarıldı.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Ses çözümlenemedi.',
      });
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleSrtFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      setSrtDraft(text);
      const parsed = parseSrtOrVtt(text);
      if (parsed.length === 0) {
        setFeedback({
          kind: 'error',
          text: 'Dosyada geçerli .srt veya .vtt zaman damgası bulunamadı.',
        });
        return;
      }
      onSegmentsChange(parsed);
      onStyleChange({ ...style, enabled: true });
      setOpenSection('lines');
      setFeedback({
        kind: 'success',
        text: `${file.name}: ${parsed.length} altyazı satırı içe aktarıldı.`,
      });
    } catch {
      setFeedback({ kind: 'error', text: 'Altyazı dosyası okunamadı.' });
    }
  };

  const handleImportSrtDraft = () => {
    setFeedback(null);
    const parsed = parseSrtOrVtt(srtDraft);
    if (parsed.length === 0) {
      setFeedback({
        kind: 'error',
        text: 'Geçerli .srt veya .vtt satırı bulunamadı. Zaman biçimini kontrol edin.',
      });
      return;
    }
    onSegmentsChange(parsed);
    onStyleChange({ ...style, enabled: true });
    setOpenSection('lines');
    setFeedback({
      kind: 'success',
      text: `${parsed.length} altyazı satırı eklendi.`,
    });
  };

  const handleGenerateFromText = () => {
    setFeedback(null);
    const generated = generateTimedSubtitlesFromText(
      plainTextDraft,
      targetAutoDuration,
      Math.max(4, style.wordsPerLine + 2)
    );
    if (generated.length === 0) {
      setFeedback({ kind: 'error', text: 'Lütfen zamanlanacak bir konuşma metni yazın.' });
      return;
    }
    onSegmentsChange(generated);
    onStyleChange({ ...style, enabled: true });
    setOpenSection('lines');
    setFeedback({
      kind: 'success',
      text: `${generated.length} satır ${targetAutoDuration.toFixed(1)} sn içine orantılı dağıtıldı.`,
    });
  };

  const handleUpdateSegmentLine = (
    seg: SubtitleSegment,
    newText: string,
    nextStart: number,
    nextEnd: number
  ) => {
    const updated = rebalanceSegmentWords(seg, newText, nextStart, nextEnd);
    onSegmentsChange(segments.map((item) => (item.id === seg.id ? updated : item)));
  };

  const handleDeleteSegment = (id: string) => {
    onSegmentsChange(segments.filter((s) => s.id !== id));
  };

  const activePresetLabel =
    SUBTITLE_PRESET_OPTIONS.find((p) => p.id === style.preset)?.name || 'Shorts Kalın';
  const positionLabel =
    style.positionY === 'top' ? 'Üst' : style.positionY === 'center' ? 'Orta' : 'Alt';

  const totalWordsCount = useMemo(
    () => segments.reduce((sum, seg) => sum + seg.words.length, 0),
    [segments]
  );

  return (
    <div className="p-4 space-y-3">
      {/* Launch Full-Screen Lyrics & Subtitle Editor */}
      {onOpenLyricsEditor && (
        <button
          type="button"
          onClick={onOpenLyricsEditor}
          className="w-full rounded-2xl border border-[#3B82F6]/45 bg-[#162238] hover:bg-[#1C2C49] p-3.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-10 h-10 rounded-xl bg-[#3B82F6] flex items-center justify-center shrink-0 shadow-[0_2px_10px_rgba(59,130,246,0.35)]">
              <Waves className="w-5 h-5 text-white" />
            </span>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#F4F6FA] truncate">
                Söz & Altyazı Editörünü Aç
              </div>
              <div className="text-[11px] text-[#93C5FD] truncate">
                Dalga formu, Groq Whisper, Dokun-Senkron • {speechClipCount} parça, {totalWordsCount} kelime
              </div>
            </div>
          </div>
        </button>
      )}

      {/* Primary Toggle + Global Sync Offset */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171B24] p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex-1">
            <ToggleSwitch
              checked={style.enabled}
              onChange={(enabled) => onStyleChange({ ...style, enabled })}
              label="Karaoke Altyazılar"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-white/[0.06]">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-xs font-semibold text-[#9AA5BA]">Senkron Kaydırma</span>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold tabular-nums text-[#F4F6FA]">
                {style.offsetSec > 0 ? `+${style.offsetSec.toFixed(2)}` : style.offsetSec.toFixed(2)} sn
              </span>
              {Math.abs(style.offsetSec) > 0.01 && (
                <button
                  type="button"
                  onClick={() => onStyleChange({ ...style, offsetSec: 0 })}
                  className="text-[11px] font-semibold text-[#60A5FA] hover:text-white cursor-pointer"
                >
                  Sıfırla
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            min={-3}
            max={3}
            step={0.05}
            value={style.offsetSec}
            onChange={(e) =>
              onStyleChange({ ...style, offsetSec: parseFloat(e.target.value) })
            }
            className="studio-slider w-full"
          />
          <div className="flex justify-between text-[10px] text-[#78839B] mt-0.5">
            <span>-3.0s (Öne al)</span>
            <span>+3.0s (Geciktir)</span>
          </div>
        </div>
      </div>

      {/* 3 Subtitle Input Methods */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#171B24] p-4 space-y-3.5">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0D1016] border border-white/[0.08]">
          {(
            [
              { id: 'text', label: 'Metin Yaz', icon: Type },
              { id: 'srt', label: '.SRT/.VTT', icon: FileText },
              { id: 'ai', label: 'Sesten AI', icon: Sparkles },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = importMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setImportMode(tab.id);
                  setFeedback(null);
                }}
                className={`min-h-[38px] px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1F2636] text-[#F4F6FA] shadow-sm'
                    : 'text-[#8792A8] hover:text-[#E2E8F0]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Method C: Zero-API Paste Text */}
        {importMode === 'text' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-[#9AA5BA]">
                Konuşma Metnini Yapıştır
              </label>
              <span className="text-[11px] text-[#78839B] tabular-nums">
                Hedef: {targetAutoDuration.toFixed(1)} sn
              </span>
            </div>
            <textarea
              rows={4}
              value={plainTextDraft}
              onChange={(e) => setPlainTextDraft(e.target.value)}
              placeholder="Video boyunca okunan metni buraya yapıştırın. Cümle ve kelimeler süreye orantılı olarak otomatik zamanlanır..."
              className={`${inputCls} resize-y`}
            />
            <button
              type="button"
              onClick={handleGenerateFromText}
              className="w-full min-h-[42px] rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              Otomatik Zamanla (Ücretsiz)
            </button>
          </div>
        )}

        {/* Method B: .SRT / .VTT Import */}
        {importMode === 'srt' && (
          <div className="space-y-3">
            <input
              ref={srtFileInputRef}
              type="file"
              accept=".srt,.vtt,text/plain"
              onChange={handleSrtFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => srtFileInputRef.current?.click()}
              className="w-full min-h-[42px] rounded-xl border border-dashed border-[#3B82F6]/45 bg-[#121826] hover:bg-[#161F31] text-[#93C5FD] text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              .SRT veya .VTT Dosyası Yükle
            </button>
            <textarea
              rows={4}
              value={srtDraft}
              onChange={(e) => setSrtDraft(e.target.value)}
              placeholder={`1\n00:00:00,400 --> 00:00:02,800\nMerhaba, bugün yeni bir konuya başlıyoruz.`}
              className={`${inputCls} font-mono text-xs resize-y`}
            />
            <button
              type="button"
              onClick={handleImportSrtDraft}
              disabled={!srtDraft.trim()}
              className="w-full min-h-[42px] rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-40 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              Metinden .SRT / .VTT İçe Aktar
            </button>
          </div>
        )}

        {/* Method A: Optional Gemini Audio Extraction */}
        {importMode === 'ai' && (
          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-[#9AA5BA] flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[#60A5FA]" />
                  Gemini API Anahtarı (İsteğe Bağlı)
                </label>
                {apiKey && (
                  <button
                    type="button"
                    onClick={() => {
                      setApiKey('');
                      clearSavedGeminiKey();
                    }}
                    className="text-[11px] font-semibold text-[#F87171] hover:text-white cursor-pointer"
                  >
                    Anahtarı Sil
                  </button>
                )}
              </div>
              <div className="relative">
                <input
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="AIza..."
                  className={`${inputCls} pr-10 font-mono text-xs`}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((v) => !v)}
                  aria-label={showKey ? 'Anahtarı Gizle' : 'Anahtarı Göster'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-lg flex items-center justify-center text-[#8792A8] hover:text-white cursor-pointer"
                >
                  {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#78839B]">
                Anahtar yalnızca cihazınızdaki yerel depolamada (localStorage) tutulur; APK veya kaynak koda gömülmez.
              </p>
            </div>

            <div>
              <label className={labelCls}>Çözümlenecek Ses / Video</label>
              {audioOrVideoItems.length === 0 ? (
                <button
                  type="button"
                  onClick={onOpenMediaTab}
                  className="w-full min-h-[42px] rounded-xl border border-dashed border-white/[0.14] bg-[#0D1016] text-xs font-semibold text-[#9AA5BA] hover:text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Mic className="w-4 h-4 text-[#60A5FA]" />
                  Medya Sekmesinden Ses / Video Yükle
                </button>
              ) : (
                <StudioSelect
                  title="Çözümlenecek Ses / Video"
                  subtitle="Konuşma metni ve kelime zamanlaması çıkarılacak kayıt"
                  value={resolvedMediaId}
                  options={buildAudioOptions(audioOrVideoItems, false)}
                  onChange={setSelectedMediaId}
                  columns={1}
                />
              )}
            </div>

            <button
              type="button"
              onClick={handleGeminiExtract}
              disabled={isTranscribing || audioOrVideoItems.length === 0 || !apiKey.trim()}
              className="w-full min-h-[42px] rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Ses Çözümleniyor...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  Sesten Altyazı Çıkar
                </>
              )}
            </button>
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-xl px-3 py-2.5 text-xs font-medium border ${
              feedback.kind === 'success'
                ? 'bg-[#10B981]/10 border-[#10B981]/30 text-[#6EE7B7]'
                : 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#FCA5A5]'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Collapsed Accordion: Style & Position */}
      <AccordionSection
        title="Altyazı Stili & Konum"
        summary={`${activePresetLabel} • ${positionLabel} • ${style.wordsPerLine} kelime`}
        isOpen={openSection === 'style'}
        onToggle={() => toggleSection('style')}
      >
        <div>
          <label className={labelCls}>Görünüm Stili</label>
          <div className="grid grid-cols-2 gap-2">
            {SUBTITLE_PRESET_OPTIONS.map((preset) => {
              const active = style.preset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() =>
                    onStyleChange({ ...style, preset: preset.id as SubtitlePreset })
                  }
                  className={`rounded-xl p-2.5 text-left border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#1A2438] border-[#3B82F6] ring-1 ring-[#3B82F6]/35 text-[#F4F6FA]'
                      : 'bg-[#0D1016] border-white/[0.08] text-[#9AA5BA] hover:text-white hover:border-white/[0.16]'
                  }`}
                >
                  <div className="text-xs font-semibold">{preset.name}</div>
                  <div className="text-[10px] text-[#78839B] mt-0.5 leading-snug">
                    {preset.hint}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className={labelCls}>Dikey Konum</label>
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-[#0D1016] border border-white/[0.08]">
            {(
              [
                { id: 'top', label: 'Üst' },
                { id: 'center', label: 'Orta' },
                { id: 'bottom', label: 'Alt' },
              ] as const
            ).map((pos) => (
              <button
                key={pos.id}
                type="button"
                onClick={() =>
                  onStyleChange({ ...style, positionY: pos.id as SubtitlePositionY })
                }
                className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  style.positionY === pos.id
                    ? 'bg-[#222B3C] text-[#F4F6FA]'
                    : 'text-[#8792A8] hover:text-[#F4F6FA]'
                }`}
              >
                {pos.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-[#9AA5BA]">Kelime / Ekran</span>
              <span className="text-xs font-bold tabular-nums text-[#F4F6FA]">
                {style.wordsPerLine}
              </span>
            </div>
            <input
              type="range"
              min={2}
              max={7}
              step={1}
              value={style.wordsPerLine}
              onChange={(e) =>
                onStyleChange({ ...style, wordsPerLine: parseInt(e.target.value, 10) })
              }
              className="studio-slider w-full"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-[#9AA5BA]">Yazı Boyutu</span>
              <span className="text-xs font-bold tabular-nums text-[#F4F6FA]">
                {style.fontSize}px
              </span>
            </div>
            <input
              type="range"
              min={28}
              max={92}
              step={2}
              value={style.fontSize}
              onChange={(e) =>
                onStyleChange({ ...style, fontSize: parseInt(e.target.value, 10) })
              }
              className="studio-slider w-full"
            />
          </div>
        </div>

        <div className="space-y-2 pt-2 border-t border-white/[0.06]">
          {(
            [
              { key: 'textColor', label: 'Normal Yazı' },
              { key: 'activeColor', label: 'Aktif Kelime Vurgusu' },
              { key: 'boxColor', label: 'Bant / Zemin Rengi' },
            ] as const
          ).map((c) => (
            <div
              key={c.key}
              className="flex items-center justify-between gap-2 min-h-[36px]"
            >
              <span className="text-xs font-medium text-[#CBD5E1]">{c.label}</span>
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono text-[#78839B] uppercase">
                  {style[c.key]}
                </span>
                <input
                  type="color"
                  aria-label={c.label}
                  value={style[c.key]}
                  onChange={(e) =>
                    onStyleChange({ ...style, [c.key]: e.target.value })
                  }
                  className="studio-color w-9 h-7 rounded-lg"
                />
              </div>
            </div>
          ))}
        </div>
      </AccordionSection>

      {/* Collapsed Accordion: Editable Segments List */}
      <AccordionSection
        title={`Altyazı Satırları (${segments.length})`}
        summary={segments.length === 0 ? 'Henüz satır yok' : `${segments.length} satır hazır`}
        isOpen={openSection === 'lines'}
        onToggle={() => toggleSection('lines')}
      >
        {segments.length === 0 ? (
          <p className="text-xs text-[#78839B] leading-relaxed">
            Yukarıdaki 3 yöntemden biriyle (Metin Yapıştır, .SRT/.VTT veya Sesten AI) altyazı eklediğinizde satırları burada düzenleyebilirsiniz.
          </p>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8792A8]">
                Oynatıcıyı o ana götürmek için zaman damgasına dokunun.
              </span>
              <button
                type="button"
                onClick={() => onSegmentsChange([])}
                className="text-[11px] font-semibold text-[#F87171] hover:text-white cursor-pointer shrink-0"
              >
                Tümünü Sil
              </button>
            </div>

            <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
              {segments.map((seg, idx) => {
                const lineText = seg.words.map((w) => w.text).join(' ');
                return (
                  <div
                    key={seg.id}
                    className="rounded-xl border border-white/[0.08] bg-[#0D1016] p-2.5 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSeekTo(Math.max(0, seg.startSec + style.offsetSec + 0.05))}
                        className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-[#171C27] hover:bg-[#1F2737] text-[11px] font-semibold text-[#93C5FD] tabular-nums cursor-pointer"
                        title="Bu satıra git"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>
                          #{idx + 1} • {formatSubtitleTimestamp(seg.startSec)}
                        </span>
                      </button>

                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step={0.1}
                          min={0}
                          value={seg.startSec}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val)) {
                              handleUpdateSegmentLine(seg, lineText, val, seg.endSec);
                            }
                          }}
                          aria-label="Başlangıç saniyesi"
                          className="w-16 h-8 rounded-lg bg-[#171B24] border border-white/[0.08] px-1.5 text-[11px] font-mono text-[#E2E8F0] tabular-nums text-center focus:outline-none focus:border-[#3B82F6]"
                        />
                        <span className="text-[10px] text-[#64748B]">–</span>
                        <input
                          type="number"
                          step={0.1}
                          min={0.2}
                          value={seg.endSec}
                          onChange={(e) => {
                            const val = parseFloat(e.target.value);
                            if (Number.isFinite(val)) {
                              handleUpdateSegmentLine(seg, lineText, seg.startSec, val);
                            }
                          }}
                          aria-label="Bitiş saniyesi"
                          className="w-16 h-8 rounded-lg bg-[#171B24] border border-white/[0.08] px-1.5 text-[11px] font-mono text-[#E2E8F0] tabular-nums text-center focus:outline-none focus:border-[#3B82F6]"
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteSegment(seg.id)}
                          aria-label="Satırı Sil"
                          className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8792A8] hover:text-[#FCA5A5] hover:bg-[#2D1B20] transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={lineText}
                      onChange={(e) =>
                        handleUpdateSegmentLine(seg, e.target.value, seg.startSec, seg.endSec)
                      }
                      className="w-full h-9 rounded-lg bg-[#171B24] border border-white/[0.08] px-2.5 text-xs text-[#F4F6FA] focus:outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </AccordionSection>
    </div>
  );
}
