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
  showEndScreenGuideToggle?: boolean;
  endScreenGuidesVisible?: boolean;
  onToggleEndScreenGuides?: () => void;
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
  showEndScreenGuideToggle,
  endScreenGuidesVisible,
  onToggleEndScreenGuides,
}: PreviewPlayerProps) {
  const { width, height } = getResolution(format);
  const isPortrait = format === '9:16';

  return (
    <div className="flex flex-col w-full h-full min-h-0 bg-[#050608]">
      {/* Framed Matte-Black Reference Monitor Stage */}
      <div className="flex-1 min-h-0 w-full px-3 py-2.5 sm:px-6 sm:py-4 lg:px-8 lg:py-5 overflow-hidden flex items-center justify-center">
        <div className="relative flex items-center justify-center w-full h-full overflow-hidden">
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            onClick={hasScenes ? onTogglePlay : undefined}
            className={`block w-auto h-auto max-w-full max-h-full rounded-md bg-black border border-[#222732] shadow-[0_20px_56px_rgba(0,0,0,0.8)] ${
              isPortrait ? 'aspect-[9/16]' : 'aspect-video'
            } ${hasScenes ? 'cursor-pointer' : ''}`}
            aria-label="Video önizleme ekranı"
          />

          {!hasScenes && (
            <div className="absolute inset-0 flex items-center justify-center p-4 pointer-events-none">
              <div className="pointer-events-auto rounded-xl bg-[#0D0F13] border border-[#252A34] px-6 py-5 max-w-xs text-center shadow-2xl">
                <p className="font-display text-sm font-bold text-[#F2F4F7]">
                  Monitör boş
                </p>
                <p className="mt-1 text-xs text-[#8A92A2]">
                  Kurguya başlamak için ilk sahneyi ekle
                </p>
                <button
                  type="button"
                  onClick={onOpenAddSceneModal}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 rounded-lg bg-[#06B6D4] hover:bg-[#22D3EE] text-[#051014] text-xs font-bold transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  <span>Sahne Ekle</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sleek Single-Bar NLE Transport Strip */}
      <div className="shrink-0 border-t border-[#1A1D24] bg-[#0D0F13] px-3 sm:px-5 py-2 flex flex-col gap-1">
        {/* Hairline Scrub Progress */}
        <input
          type="range"
          min={0}
          max={Math.max(0.1, totalDuration)}
          step={0.05}
          disabled={!hasScenes}
          value={hasScenes ? Math.min(currentTime, totalDuration) : 0}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Zaman kaydırıcı"
          className="studio-slider w-full h-5 disabled:opacity-35"
        />

        <div className="flex items-center justify-between gap-2 pb-0.5">
          {/* Left: Sharp Tabular Timecode */}
          <div className="font-mono text-xs tabular-nums whitespace-nowrap shrink-0 min-w-[96px]">
            <span className="font-semibold text-[#22D3EE]">
              {formatTime(hasScenes ? currentTime : 0)}
            </span>
            <span className="text-[#4B5363] mx-1.5">/</span>
            <span className="text-[#8A92A2]">{formatTime(totalDuration)}</span>
          </div>

          {/* Center: Classic NLE Transport Buttons */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onRestart}
              title="Başa Sar"
              aria-label="Başa Sar"
              className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onPrevScene}
              title="Önceki Sahne"
              aria-label="Önceki Sahne"
              className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onTogglePlay}
              aria-label={isPlaying && hasScenes ? 'Durdur' : 'Oynat'}
              className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[#F2F4F7] hover:bg-white disabled:opacity-35 disabled:cursor-not-allowed text-[#08090B] transition-transform active:scale-95 shrink-0 cursor-pointer mx-1"
            >
              {isPlaying && hasScenes ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              disabled={!hasScenes}
              onClick={onNextScene}
              title="Sonraki Sahne"
              aria-label="Sonraki Sahne"
              className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-[#98A0AF] hover:text-white hover:bg-[#1B1F27] disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          {/* Right: End Screen Guide Toggle, Audio Mute & Monitor Spec */}
          <div className="flex items-center justify-end gap-2 min-w-[76px] sm:min-w-[96px]">
            {showEndScreenGuideToggle && onToggleEndScreenGuides ? (
              <button
                type="button"
                onClick={onToggleEndScreenGuides}
                title="Yalnızca önizleme rehberi (export'a basılmaz)"
                aria-pressed={Boolean(endScreenGuidesVisible)}
                className={`px-2 py-1 rounded-md border text-[10px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  endScreenGuidesVisible
                    ? 'bg-[#06B6D4]/15 border-[#06B6D4]/45 text-[#67E8F9]'
                    : 'bg-[#13161C] border-[#252A34] text-[#98A0AF] hover:text-white'
                }`}
              >
                Bitiş Rehberi
              </button>
            ) : null}
            {hasMasterAudio ? (
              <button
                type="button"
                onClick={onToggleMasterMute}
                title={masterAudioMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                aria-label={masterAudioMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                className={`w-9 h-9 inline-flex items-center justify-center rounded-lg transition-colors shrink-0 cursor-pointer ${
                  masterAudioMuted
                    ? 'bg-[#2A171B] text-[#FCA5A5]'
                    : 'text-[#10B981] hover:bg-[#1B1F27]'
                }`}
              >
                {masterAudioMuted ? (
                  <VolumeX className="w-4 h-4" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
            ) : null}
            <span className="hidden md:inline font-mono text-[10px] tabular-nums text-[#677080] whitespace-nowrap">
              {width}×{height}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
