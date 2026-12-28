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

export type AgentId =
  | 'transcriber'
  | 'clipExtractor'
  | 'copywriter'
  | 'qaInspector'
  | 'director';

export type AgentRunStatus = 'waiting' | 'active' | 'done' | 'skipped' | 'delegated' | 'error';

export interface AgentDefinition {
  id: AgentId;
  order: number;
  name: string;
  shortName: string;
  roleDesc: string;
  defaultProvider: DirectorProvider;
  supportedProviders: DirectorProvider[];
  keyPlaceholderByProvider: Record<DirectorProvider, string>;
  required?: boolean;
}

export const AGENT_DEFINITIONS: AgentDefinition[] = [
  {
    id: 'transcriber',
    order: 1,
    name: 'Ses Çözümleyici Ajan',
    shortName: 'Ses Çözümleyici',
    roleDesc:
      'Ses ve konuşmaları Groq Whisper ile kelime kelime tam başlangıç–bitiş saniyesiyle altyazıya döker.',
    defaultProvider: 'groq',
    supportedProviders: ['groq'],
    keyPlaceholderByProvider: {
      groq: 'gsk_... (Groq Whisper)',
      gemini: 'AIza...',
    },
  },
  {
    id: 'clipExtractor',
    order: 2,
    name: 'Kesit Çıkarıcı Ajan',
    shortName: 'Kesit Çıkarıcı',
    roleDesc:
      '1+ videoyu (maks. 1 saat/video) sırayla görsel kare + sesli olarak inceleyip en iyi sanal kesitleri çıkarır.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
  },
  {
    id: 'copywriter',
    order: 3,
    name: 'Metin & Kanca Yazarı Ajan',
    shortName: 'Metin & Kanca',
    roleDesc:
      'Tüm şablonlardaki kanca, başlık, alt başlık, kart, madde, sayı ve kapanış yazılarını vurucu Türkçeyle yazar.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
  },
  {
    id: 'qaInspector',
    order: 4,
    name: 'Kalite Kontrol & Senkron Ajanı',
    shortName: 'Kalite Kontrol',
    roleDesc:
      'Boş alanları, yanlış kesitleri, süre taşmalarını, kayan altyazıları ve atlanan istekleri baştan sona denetler.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
  },
  {
    id: 'director',
    order: 5,
    name: 'Ana Kurgu Yönetmeni Ajan (Merkez)',
    shortName: 'Ana Yönetmen',
    roleDesc:
      'Tüm ekipten gelen altyazı, kesit, yazı ve denetim raporlarını birleştirip eksiksiz final projesini kurar.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
    required: true,
  },
];

export interface AgentConfig {
  provider: DirectorProvider;
  apiKey: string;
  enabled: boolean;
}

export type AgentConfigsMap = Record<AgentId, AgentConfig>;

export interface VirtualVideoClip {
  id: string;
  mediaId: string;
  fileName: string;
  displayName: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  description: string;
  reason: string;
  hasSpeech?: boolean;
}

export type QAIssueSeverity = 'high' | 'medium' | 'low';

export type QAIssueCategory =
  | 'empty_field'
  | 'media_mismatch'
  | 'duration_sync'
  | 'subtitle_sync'
  | 'transition'
  | 'prompt_missing'
  | 'copy_quality';

export interface QAAuditIssue {
  category: QAIssueCategory;
  severity: QAIssueSeverity;
  sceneIndex?: number;
  message: string;
}

export interface QAAuditReport {
  passed: boolean;
  statusLabel: 'Geçti' | 'Düzeltme Gerekli';
  round: number;
  summary: string;
  issues: QAAuditIssue[];
}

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
  virtualClips?: VirtualVideoClip[];
  qaReport?: QAAuditReport;
  qaRoundsUsed?: number;
  agentsSummary?: Partial<Record<AgentId, string>>;
  handoffNotes?: string[];
}

export interface DirectorGenerateOptions {
  prompt: string;
  videoStyle: DirectorVideoStyle;
  format: VideoFormat;
  primaryProvider: DirectorProvider;
  allowFallback: boolean;
  groqApiKey: string;
  geminiApiKey: string;
  agentConfigs?: AgentConfigsMap;
  selectedAudioIds: string[];
  selectedVisualIds: string[];
  bgMusicMediaId?: string;
  mediaNotes: Record<string, DirectorMediaNote>;
  existingSubtitles?: SubtitleSegment[];
  audioBuffersReadyCallback?: () => void;
  cachedTranscripts?: Map<string, AudioTranscriptEntry>;
  signal?: AbortSignal;
  onProgress?: (progress: DirectorProgressUpdate) => void;
}

export type DirectorPhase =
  | 'idle'
  | 'transcribing'
  | 'clip_extracting'
  | 'planning'
  | 'copywriting'
  | 'qa_checking'
  | 'repairing'
  | 'validating'
  | 'ready'
  | 'error';

export interface DirectorProgressUpdate {
  phase: Exclude<DirectorPhase, 'idle' | 'error'>;
  message: string;
  detail?: string;
  currentIndex?: number;
  totalCount?: number;
  percent: number;
  activeAgent?: AgentId;
  agentStatuses?: Partial<Record<AgentId, AgentRunStatus>>;
  agentNotes?: Partial<Record<AgentId, string>>;
  handoffNotes?: string[];
  qaRound?: number;
  maxQaRounds?: number;
}

export type ValidatedSceneMeta = {
  type: SceneType;
  templateId: number;
  transition: TransitionType;
  transitionDirection?: TransitionDirection;
  motionStyle: MotionStyle;
  textAnimation: TextAnimation;
};
