import { RefObject } from 'react';
import {
  Pause,
  Play,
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
  onFormatChange: (format: VideoFormat) => void;
}

export function PreviewPlayer({
  canvasRef,
  format,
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
  onFormatChange,
}: PreviewPlayerProps) {
  const { width, height } = getResolution(format);
  const isPortrait = format === '9:16';

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-[#0E1014]">
      {/* Compact studio toolbar above canvas */}
      <div className="flex items-center justify-between gap-3 px-4 lg:px-6 py-2.5 border-b border-[#1E232C] shrink-0">
        <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#161A21] border border-[#252A34]">
          <button
            type="button"
            onClick={() => onFormatChange('16:9')}
            className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              format === '16:9'
                ? 'bg-[#28303E] text-[#F3F6FA]'
                : 'text-[#8C98AB] hover:text-[#F3F6FA]'
            }`}
          >
            16:9 YouTube
          </button>
          <button
            type="button"
            onClick={() => onFormatChange('9:16')}
            className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              format === '9:16'
                ? 'bg-[#28303E] text-[#F3F6FA]'
                : 'text-[#8C98AB] hover:text-[#F3F6FA]'
            }`}
          >
            9:16 Shorts
          </button>
        </div>

        <div className="text-xs font-mono tabular-nums text-[#8C98AB] whitespace-nowrap shrink-0">
          {width}×{height} · 30 FPS
        </div>
      </div>

      {/* Centered responsive preview canvas stage */}
      <div className="flex-1 min-h-[260px] lg:min-h-0 flex items-center justify-center p-4 lg:p-6 overflow-hidden">
        <div
          className={`relative rounded-lg overflow-hidden bg-black border border-[#262C37] shadow-[0_24px_60px_rgba(0,0,0,0.55)] flex items-center justify-center ${
            isPortrait
              ? 'h-full max-h-[520px] lg:max-h-full aspect-[9/16]'
              : 'w-full max-w-full max-h-full aspect-[16/9]'
          }`}
        >
          <canvas
            ref={canvasRef}
            width={width}
            height={height}
            onClick={onTogglePlay}
            className="w-full h-full block cursor-pointer"
            aria-label="Video önizleme ekranı"
          />
        </div>
      </div>

      {/* Transport controls bar */}
      <div className="shrink-0 border-t border-[#222732] bg-[#12151B] px-4 lg:px-6 py-3 flex flex-col gap-2.5">
        {/* Time scrubber */}
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs tabular-nums text-[#CBD5E1] w-11 shrink-0">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0.1, totalDuration)}
            step={0.05}
            value={Math.min(currentTime, totalDuration)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Zaman kaydırıcı"
            className="studio-slider flex-1 min-w-0"
          />
          <span className="font-mono text-xs tabular-nums text-[#8C98AB] w-11 text-right shrink-0">
            {formatTime(totalDuration)}
          </span>
        </div>

        {/* Buttons */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onRestart}
              title="Başa Sar"
              aria-label="Başa Sar"
              className="w-10 h-10 sm:w-9 sm:h-9 inline-flex items-center justify-center rounded-md text-[#94A0B4] hover:text-[#F3F6FA] hover:bg-[#1E232D] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onPrevScene}
              title="Önceki Sahne"
              aria-label="Önceki Sahne"
              className="w-10 h-10 sm:w-9 sm:h-9 inline-flex items-center justify-center rounded-md text-[#94A0B4] hover:text-[#F3F6FA] hover:bg-[#1E232D] transition-colors cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              className="inline-flex items-center gap-2 h-10 sm:h-9 px-4 rounded-md bg-[#F3F6FA] hover:bg-white text-[#0E1014] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isPlaying ? (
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
              onClick={onNextScene}
              title="Sonraki Sahne"
              aria-label="Sonraki Sahne"
              className="w-10 h-10 sm:w-9 sm:h-9 inline-flex items-center justify-center rounded-md text-[#94A0B4] hover:text-[#F3F6FA] hover:bg-[#1E232D] transition-colors cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-2">
            {hasMasterAudio ? (
              <button
                type="button"
                onClick={onToggleMasterMute}
                title={masterAudioMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                aria-label={masterAudioMuted ? 'Sesi Aç' : 'Sesi Kapat'}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-md text-xs font-medium text-[#CBD5E1] hover:bg-[#1E232D] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {masterAudioMuted ? (
                  <>
                    <VolumeX className="w-4 h-4 text-[#F87171]" />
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
              <span className="text-xs text-[#6B7689] whitespace-nowrap">Ses dosyası eklenmedi</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
