import {
  BackgroundMotion,
  MotionStyle,
  Scene,
  SceneType,
  TextAnimation,
  TransitionDirection,
  TransitionType,
  VideoFormat,
} from '../types';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';

export type DirectorVideoStyle =
  | 'energetic_youtube'
  | 'shorts_fast'
  | 'documentary'
  | 'tutorial';

export type DirectorProvider = 'gemini' | 'groq';

export interface DirectorVideoStyleOption {
  id: DirectorVideoStyle;
  label: string;
  shortDesc: string;
  promptHint: string;
}

export const DIRECTOR_VIDEO_STYLES: DirectorVideoStyleOption[] = [
  {
    id: 'energetic_youtube',
    label: 'Enerjik YouTube',
    shortDesc: 'Hızlı kanca, canlı geçişler ve dinamik ritim',
    promptHint: 'İlk 3 saniyede güçlü bir merak kancası kullan, dinamik geçişler ve tempolu sahne süreleri seç.',
  },
  {
    id: 'shorts_fast',
    label: 'Shorts Hızlı',
    shortDesc: 'Kısa sahneler, büyük vurgu ve anında etki',
    promptHint: 'Her sahne 2-4 saniye sürsün, kısa vurucu başlıklar, hızlı geçişler ve yüksek enerji kullan.',
  },
  {
    id: 'documentary',
    label: 'Belgesel / Sakin',
    shortDesc: 'Sinematik tempo, arşiv/dosya düzeni ve net anlatım',
    promptHint: 'Sinematik ve sakin geçişler kullan, belgesel dosya/kanıt/zaman çizelgesi şablonlarını tercih et.',
  },
  {
    id: 'tutorial',
    label: 'Eğitim / Rehber',
    shortDesc: 'Adım adım net kartlar, listeler ve kontrol akışı',
    promptHint: 'Adım adım anlatım kur, rehber/liste/uyarı şablonları ve temiz geçişler kullan.',
  },
];

export interface DirectorMediaNote {
  mediaId: string;
  displayName?: string;
  note?: string;
}

export interface AudioTranscriptEntry {
  mediaId: string;
  fileName: string;
  displayName: string;
  note?: string;
  clipId: string;
  timelineStartSec: number;
  durationSec: number;
  segments: SubtitleSegment[];
  fullText: string;
  wordCount: number;
}

export interface DirectorPlanSceneRaw {
  type?: string;
  templateId?: number;
  title?: string;
  subtitle?: string;
  kicker?: string;
  duration?: number;
  transition?: string;
  transitionDuration?: number;
  transitionDirection?: string;
  motionStyle?: string;
  textAnimation?: string;
  extraFields?: Record<string, unknown>;
  mediaSlots?: Array<{
    mediaId?: string;
    fileName?: string;
    muteVideo?: boolean;
    startOffset?: number;
  }>;
  layout?: string;
  fit?: string;
  showCaption?: boolean;
  cards?: Array<{
    label?: string;
    title?: string;
    description?: string;
  }>;
  style?: string;
  items?: Array<{
    title?: string;
    value?: string;
  }>;
  value?: number;
  prefix?: string;
  suffix?: string;
  decimals?: number;
  barProgress?: number;
  showBar?: boolean;
  unitLabel?: string;
  channelName?: string;
  handle?: string;
  buttonText?: string;
}

export interface DirectorPlanRaw {
  summary?: string;
  recommendedPaletteId?: string;
  recommendedBgMotion?: string;
  recommendedShowWaveform?: boolean;
  recommendedBgMusicVolume?: number;
  recommendedBgMusicAutoDuck?: boolean;
  recommendedSubtitlePosition?: 'bottom' | 'top' | 'center';
  recommendedSubtitlePreset?: 'shorts_bold' | 'clean_bar' | 'box_highlight' | 'neon_pop';
  recommendedSubtitleWordsPerLine?: number;
  recommendedSubtitleFontSize?: number;
  scenes?: DirectorPlanSceneRaw[];
}

export interface DirectorPlanStats {
  sceneCount: number;
  audioCount: number;
  mediaSlotCount: number;
  uniqueMediaUsed: number;
  totalDurationSec: number;
  subtitleSegmentCount: number;
  subtitleWordCount: number;
  subtitleDurationSec: number;
  fixesApplied: number;
}

export interface DirectorPlanResult {
  summary: string;
  format: VideoFormat;
  recommendedPaletteId?: string;
  recommendedBgMotion?: BackgroundMotion;
  recommendedShowWaveform?: boolean;
  recommendedBgMusicVolume?: number;
  recommendedBgMusicAutoDuck?: boolean;
  recommendedSubtitleStyle?: Partial<SubtitleStyle>;
  bgMusicMediaId?: string;
  scenes: Scene[];
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  transcripts: AudioTranscriptEntry[];
  stats: DirectorPlanStats;
  providerUsed: DirectorProvider;
  modelUsed: string;
  fixes: string[];
  repairPassUsed?: boolean;
}

export interface DirectorGenerateOptions {
  prompt: string;
  videoStyle: DirectorVideoStyle;
  format: VideoFormat;
  primaryProvider: DirectorProvider;
  allowFallback: boolean;
  groqApiKey: string;
  geminiApiKey: string;
  selectedAudioIds: string[];
  selectedVisualIds: string[];
  bgMusicMediaId?: string;
  mediaNotes: Record<string, DirectorMediaNote>;
  audioBuffersReadyCallback?: () => void;
  cachedTranscripts?: Map<string, AudioTranscriptEntry>;
  signal?: AbortSignal;
  onProgress?: (progress: DirectorProgressUpdate) => void;
}

export type DirectorPhase =
  | 'idle'
  | 'transcribing'
  | 'planning'
  | 'repairing'
  | 'validating'
  | 'ready'
  | 'error';

export interface DirectorProgressUpdate {
  phase: 'transcribing' | 'planning' | 'repairing' | 'validating' | 'ready';
  message: string;
  detail?: string;
  currentIndex?: number;
  totalCount?: number;
  percent: number;
}

export type ValidatedSceneMeta = {
  type: SceneType;
  templateId: number;
  transition: TransitionType;
  transitionDirection?: TransitionDirection;
  motionStyle: MotionStyle;
  textAnimation: TextAnimation;
};
