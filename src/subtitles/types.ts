export type SubtitlePreset = 'shorts_bold' | 'clean_bar' | 'box_highlight' | 'neon_pop';

export type SubtitlePositionY = 'bottom' | 'center' | 'top';

export interface SubtitleWord {
  text: string;
  startSec: number;
  endSec: number;
  /** Exact offset inside the parent SpeechClip source audio file (seconds), drift-proof anchor */
  relStartSec?: number;
  /** Exact end offset inside the parent SpeechClip source audio file (seconds) */
  relEndSec?: number;
}

export interface SubtitleSegment {
  id: string;
  startSec: number;
  endSec: number;
  words: SubtitleWord[];
  clipId?: string;
  /** Exact offset inside the parent SpeechClip source audio file (seconds) */
  relStartSec?: number;
  /** Exact end offset inside the parent SpeechClip source audio file (seconds) */
  relEndSec?: number;
}

export interface SpeechClip {
  id: string;
  mediaId: string;
  name: string;
  /** Video timeline start timestamp (seconds) where this speech clip plays */
  timelineStartSec: number;
  /** Trim offset inside the source audio file (seconds) */
  sourceStartSec: number;
  /** Duration of this speech clip (seconds) */
  durationSec: number;
  /** Full duration of the source audio file (seconds) */
  sourceDurationSec: number;
  volume: number;
  muted: boolean;
}

export interface SubtitleStyle {
  enabled: boolean;
  preset: SubtitlePreset;
  textColor: string;
  activeColor: string;
  boxColor: string;
  fontSize: number;
  positionY: SubtitlePositionY;
  wordsPerLine: number;
  offsetSec: number;
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  enabled: true,
  preset: 'shorts_bold',
  textColor: '#FFFFFF',
  activeColor: '#FACC15',
  boxColor: '#0F172A',
  fontSize: 54,
  positionY: 'bottom',
  wordsPerLine: 4,
  offsetSec: 0,
};

export interface SubtitlePresetOption {
  id: SubtitlePreset;
  name: string;
  hint: string;
}

export const SUBTITLE_PRESET_OPTIONS: SubtitlePresetOption[] = [
  { id: 'shorts_bold', name: 'Shorts Kalın', hint: 'Kalın kontur + canlı vurgu' },
  { id: 'clean_bar', name: 'Temiz Şerit', hint: 'Yumuşak koyu bant içinde net yazı' },
  { id: 'box_highlight', name: 'Kutu Vurgu', hint: 'Aktif kelime renkli kutu içine geçer' },
  { id: 'neon_pop', name: 'Neon Parıltı', hint: 'Parlak ışıltı + hafif büyüme' },
];
