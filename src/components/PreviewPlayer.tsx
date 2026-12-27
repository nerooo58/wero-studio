import { RefObject } from 'react';
import {
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { VideoFormat, getResolution } from '../types';
import { formatTime } from '../engine/easing';

interface PreviewPlayerProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  format: VideoFormat;
  hasScenes: boolean;
  isPlaying: boolean;
  currentTime: number;
  totalDuration: number;
  hasMasterAudio: boolean;
  masterAudioMuted: boolean;
  onTogglePlay: () => void;
  onRestart: () => void;
  onPrevScene: () => void;
  onNextScene: () => void;
  onSeek: (time: number) => void;
  onToggleMasterMute: () => void;
  onOpenAddSceneModal: () => void;
}

export function PreviewPlayer({
  canvasRef,
  format,
  hasScenes,
  isPlaying,
  currentTime,
  totalDuration,
  hasMasterAudio,
  masterAudioMuted,
  onTogglePlay,
  onRestart,
  onPrevScene,
  onNextScene,
  onSeek,
  onToggleMasterMute,
  onOpenAddSceneModal,
}: PreviewPlayerProps) {
  const { width, height } = getResolution(format);
  const isPortrait = format === '9:16';

  return (
    <div className="flex flex-col w-full h-full min-h-0 bg-[#0B0D12]">
      {/* Centered strictly aspect-locked preview canvas stage */}
      <div className="flex-1 min-h-0 w-full px-3 py-3 sm:px-6 sm:py-5 lg:px-8 lg:py-6 overflow-hidden flex items-center justify-center">
        <div className="relative flex items-center justify-center w-full h-full overflow-hidden">
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            onClick={hasScenes ? onTogglePlay : undefined}
            className={`block w-auto h-auto max-w-full max-h-full rounded-2xl bg-[#06080B] border border-white/[0.1] shadow-[0_24px_64px_rgba(0,0,0,0.6)] ${
              isPortrait ? 'aspect-[9/16]' : 'aspect-video'
            } ${hasScenes ? 'cursor-pointer' : ''}`}
            aria-label="Video önizleme ekranı"
          />

          {!hasScenes && (
            <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
              <div className="pointer-events-auto rounded-2xl bg-[#11141B]/95 backdrop-blur-md border border-white/[0.1] px-6 py-5 max-w-xs text-center shadow-2xl">
                <p className="text-sm font-semibold text-[#F4F6FA]">
                  Henüz sahne eklenmedi
                </p>
                <p className="mt-1 text-xs text-[#8792A8]">
                  Başlamak için ilk sahnenizi seçin.
                </p>
                <button
                  type="button"
                  onClick={onOpenAddSceneModal}
                  className="mt-4 inline-flex items-center justify-center gap-2 min-h-[40px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Sahne Ekle</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Transport controls bar */}
      <div className="shrink-0 border-t border-white/[0.08] bg-[#11141B] px-3 sm:px-5 lg:px-6 py-2.5 sm:py-3 flex flex-col gap-2">
        {/* Time scrubber row */}
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs tabular-nums text-[#E2E8F0] whitespace-nowrap shrink-0">
            {formatTime(hasScenes ? currentTime : 0)}
            <span className="text-[#68738A] mx-1">/</span>
            <span className="text-[#8792A8]">{formatTime(totalDuration)}</span>
          </span>

          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalDuration)}
            step={0.05}
            disabled={!hasScenes}
            value={hasScenes ? Math.min(currentTime, totalDuration) : 0}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Zaman kaydırıcı"
            className="studio-slider flex-1 min-w-0 disabled:opacity-40"
          />

          <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-[#78839B] whitespace-nowrap shrink-0">
            {width}×{height}
          </span>
        </div>

        {/* Playback button row */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onRestart}
              title="Başa Sar"
              aria-label="Başa Sar"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#9AA5BA] hover:text-[#F4F6FA] hover:bg-[#1B212E] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onPrevScene}
              title="Önceki Sahne"
              aria-label="Önceki Sahne"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#9AA5BA] hover:text-[#F4F6FA] hover:bg-[#1B212E] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onTogglePlay}
              className="inline-flex items-center justify-center gap-2 min-h-[40px] px-4 sm:px-5 rounded-xl bg-[#F4F6FA] hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed text-[#0B0D12] text-xs sm:text-sm font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
            >
              {isPlaying && hasScenes ? (
                <>
                  <Pause className="w-4 h-4 fill-current" />
                  <span>Durdur</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4 fill-current" />
                  <span>Oynat</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onNextScene}
              title="Sonraki Sahne"
              aria-label="Sonraki Sahne"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#9AA5BA] hover:text-[#F4F6FA] hover:bg-[#1B212E] disabled:opacity-35 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5 min-w-0">
            {hasMasterAudio ? (
              <button
                type="button"
                onClick={onToggleMasterMute}
                title={masterAudioMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                aria-label={masterAudioMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                className={`inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  masterAudioMuted
                    ? 'bg-[#2A1B20] border-[#F87171]/30 text-[#FCA5A5]'
                    : 'bg-[#171B24] border-white/[0.08] text-[#CBD5E1] hover:bg-[#1F2532]'
                }`}
              >
                {masterAudioMuted ? (
                  <>
                    <VolumeX className="w-4 h-4" />
                    <span className="hidden sm:inline">Sessiz</span>
                  </>
                ) : (
                  <>
                    <Volume2 className="w-4 h-4 text-[#60A5FA]" />
                    <span className="hidden sm:inline">Ses Açık</span>
                  </>
                )}
              </button>
            ) : (
              <span className="text-[11px] font-mono tabular-nums text-[#68738A] sm:hidden whitespace-nowrap">
                {width}×{height}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
