import {
  BackgroundMotion,
  ChartSceneData,
  HorizontalYouTubeReport,
  MediaItem,
  MidRollMarker,
  MotionStyle,
  MusicDropWindow,
  OutputLanguage,
  Scene,
  SceneType,
  SfxEvent,
  StockMediaAttribution,
  TextAnimation,
  TransitionDirection,
  TransitionType,
  VideoFormat,
} from '../types';
import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { YouTubePrepOptions } from '../youtube/types';

export interface AIWizardConfig {
  format: VideoFormat;
  outputLanguage?: OutputLanguage;
  targetDurationSec: number | null;
  videoStyle: DirectorVideoStyle;
  runMode: DirectorRunMode;
  prompt: string;
  bgMusicMediaId?: string;
  bgMusicAutoDuck: boolean;
  sfxEnabled?: boolean;
  subtitlesEnabled: boolean;
  keepCurrentTheme: boolean;
  activeAgents: Record<AgentId, boolean>;
  youtubePrep?: YouTubePrepOptions;
  /** Optional AI TTS narration slot (v1.0.76 — gemini-3.8-flash-lite-tts). */
  voiceoverSource?: 'none' | 'user' | 'tts';
  ttsEnabled?: boolean;
  ttsVoice?: 'Charon' | 'Kore' | 'Puck' | 'Aoede' | 'Fenrir';
  ttsTone?: 'calm' | 'energetic' | 'curious';
  includeStockAttribution?: boolean;
  autoCleanupTempStock?: boolean;
  endScreenSafeZoneEnabled?: boolean;
  customEndScreenBridgeText?: string;
  /** Optional quick escape: skip Vision network calls in Stage 02 and use fast local labels (default false). */
  skipVision?: boolean;
}

export type DirectorVideoStyle =
  | 'energetic_youtube'
  | 'shorts_fast'
  | 'documentary'
  | 'tutorial';

export type DirectorProvider = 'gemini' | 'groq';

export type DirectorRunMode = 'hybrid' | 'full_ai' | 'local_only' | 'zero';

export interface DirectorRunModeOption {
  id: DirectorRunMode;
  label: string;
  badge: string;
  shortDesc: string;
}

export const DIRECTOR_RUN_MODES: DirectorRunModeOption[] = [
  {
    id: 'hybrid',
    label: 'Hibrit (Kod + AI)',
    badge: 'Önerilen',
    shortDesc:
      'Yerel ajanlar temel kurguyu kurar; AI yalnızca belirsiz ve yaratıcılık gerektiren noktalarda havuzdan çağrılır.',
  },
  {
    id: 'full_ai',
    label: 'Tam AI',
    badge: 'Havuz Gücü',
    shortDesc:
      'Tüm aktif analiz, etiketleme, planlama, metin ve denetim aşamaları API havuzuyla tam kapasite çalışır.',
  },
  {
    id: 'local_only',
    label: 'Sadece Yerel',
    badge: 'API’siz',
    shortDesc:
      'Sıfır API ve sıfır kota ile internetsiz çalışır; tüm süreci cihaz içi yerel ajanlar yürütür.',
  },
  {
    id: 'zero',
    label: 'Zero Mod (Sıfır İş)',
    badge: '0₺ Otomatik',
    shortDesc:
      'Sadece prompt yaz: Wikipedia araştırması + telifsiz Pexels/Pixabay stok medya + 6 ajanlı hibrit kurgu otomatik hazırlanır.',
  },
];

export type AgentId =
  | 'transcriber'
  | 'clipExtractor'
  | 'designer'
  | 'qaInspector'
  | 'copywriter'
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
    name: 'Kesit & Görsel Etiketleyici Ajan',
    shortName: 'Kesit & Etiket',
    roleDesc:
      'Videoları (maks. 1 saat) ve görselleri bir kez analiz edip içerik etiketi ve sanal kesit kartlarını çıkarır.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
  },
  {
    id: 'designer',
    order: 3,
    name: 'Kurgu Tasarımcısı (Designer)',
    shortName: 'Tasarımcı',
    roleDesc:
      'İçerik kartlarını okuyup seslerin gerçek saniyesini, sessiz oynanış boşluklarını ve birebir konu-görüntü eşleşmesini planlar.',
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
      'Ses-görüntü uyumsuzluğunu, 0:00’dan yapışık sesleri, boşluk hatalarını ve altyazı kaymasını plan üzerinde denetler.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
  },
  {
    id: 'copywriter',
    order: 5,
    name: 'Metin & Kanca Yazarı Ajan',
    shortName: 'Metin & Kanca',
    roleDesc:
      'Onaylanan planın sırasını ve süresini bozmadan kanca, başlık, alt başlık, kart ve kapanış yazılarını güçlendirir.',
    defaultProvider: 'gemini',
    supportedProviders: ['gemini', 'groq'],
    keyPlaceholderByProvider: {
      gemini: 'AIza... (Gemini)',
      groq: 'gsk_... (Groq)',
    },
  },
  {
    id: 'director',
    order: 6,
    name: 'Ana Kurgu Yönetmeni Ajan (Merkez)',
    shortName: 'Ana Yönetmen',
    roleDesc:
      'Onaylanan zaman çizelgesi planını birebir uygular; ses, altyazı, kesit ve yazıları eksiksiz projeye dönüştürür.',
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
  pinnedPoolKeyId?: string;
}

export type AgentConfigsMap = Record<AgentId, AgentConfig>;

export type ApiPoolKeyHealth = 'ready' | 'working' | 'cooldown' | 'daily_limit' | 'invalid';

export interface ApiPoolKeyEntry {
  id: string;
  label: string;
  provider: DirectorProvider;
  apiKey: string;
  enabled: boolean;
  /** Optional pin to a specific agent; undefined means Automatic Pool sharing. */
  pinnedAgentId?: AgentId;
  lastTestStatus?: 'ready' | 'invalid' | 'limited';
  lastTestMessage?: string;
  lastTestedAt?: number;
  createdAt: number;
}

export interface AgentSessionDisabledKeyNote {
  keyId: string;
  label: string;
  maskedKey: string;
  provider: DirectorProvider;
  status: 'cooldown' | 'daily_limit' | 'invalid';
  reason: string;
  untilMs?: number;
}

export interface PromptRulebook {
  targetFormat: VideoFormat;
  detectedFormatHint?: VideoFormat;
  targetDurationSec: number | null;
  targetDurationMinSec?: number | null;
  targetDurationMaxSec?: number | null;
  tempo: 'fast' | 'medium' | 'calm';
  energyCurve?: 'hook_climb_climax' | 'steady_tutorial' | 'calm_arc' | 'fast_punch';
  mainTopic?: string;
  subtopics?: string[];
  targetAudience?: string;
  toneHints: string[];
  forbiddenWords: string[];
  forbiddenReplacements?: Record<string, string>;
  requiredWords: string[];
  sectionOrderHints: string[];
  sectionWeights?: Array<{ label: string; weightPct: number }>;
  mediaRules: string[];
  excludeVisualTags?: string[];
  preferVisualTags?: string[];
  noSilentBreaks?: boolean;
  keepUnbrokenSpeech?: boolean;
  skipAllVisuals: boolean;
  preferOriginalVideoAudio: boolean;
  channelHandle?: string;
  domainTerms: string[];
}

export interface SpeechPauseMarker {
  startSec: number;
  endSec: number;
  durationSec: number;
  kind: 'breath' | 'pause' | 'topic_break';
  contextBefore: string;
  contextAfter: string;
}

export interface MediaContentCard {
  id: string;
  mediaId: string;
  kind: 'image' | 'video' | 'audio';
  displayName: string;
  /** Short clear semantic tag (e.g. "menü/lobi", "AI/geliştirme", "oynanış", "komik tepki", "bomba anı", "kapanış") */
  contentTag: string;
  summary: string;
  keywords: string[];
  durationSec?: number;
  startSec?: number;
  endSec?: number;
  hasSpeech?: boolean;
  energyLevel?: 'low' | 'medium' | 'high';
  emotion?: string;
  keepOriginalAudio?: boolean;
  confidenceLevel?: 'high' | 'uncertain';
  confidenceScore?: number;
  motionScore?: number;
  energyScore?: number;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
}

export interface PlannedAudioPlacement {
  clipId?: string;
  mediaId?: string;
  displayName?: string;
  timelineStartSec: number;
  reason?: string;
}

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
  contentTag?: string;
  keywords?: string[];
  energyLevel?: 'low' | 'medium' | 'high';
  emotion?: string;
  keepOriginalAudio?: boolean;
  confidenceLevel?: 'high' | 'uncertain';
  confidenceScore?: number;
  motionScore?: number;
  energyScore?: number;
  peakTimeSec?: number;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  sceneBoundaryAligned?: boolean;
  source?: 'ai' | 'local' | 'fallback';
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
  /** True only for blocking/critical errors that must trigger a repair pass; minor/subjective polish issues never trigger a rewrite loop. */
  isCritical?: boolean;
  sceneIndex?: number;
  timeRangeLabel?: string;
  fixInstruction?: string;
  message: string;
}

export interface QAAuditReport {
  passed: boolean;
  statusLabel: 'Geçti' | 'Düzeltme Gerekli';
  round: number;
  summary: string;
  issues: QAAuditIssue[];
  criticalCount?: number;
  minorCount?: number;
  qualityScore?: number;
  minorNotes?: string[];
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
  pauses?: SpeechPauseMarker[];
}

export interface DirectorPlanSceneRaw {
  type?: string;
  templateId?: number;
  /** True when templateId was manually selected/locked by the user and must never be swapped automatically. */
  manualTemplateLocked?: boolean;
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
    contentTag?: string;
    focusX?: number;
    focusY?: number;
    kenBurns?: boolean;
  }>;
  topicTag?: string;
  speechMatch?: string;
  speechClipId?: string;
  speechClipIds?: string[];
  /** Exact aligned speech segment or clip ID that anchors AI-polished screen copy (no invented timestamps). */
  speechSegmentId?: string;
  visualSelectionReason?: string;
  isSilentGameplay?: boolean;
  source?: 'ai' | 'local' | 'fallback';
  warnings?: string[];
  layout?: string;
  fit?: string;
  showCaption?: boolean;
  kenBurns?: boolean;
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
  matchConfidence?: 'high' | 'uncertain';
  matchConfidenceScore?: number;
  aiEnhanceCandidate?: boolean;
  /** Canonical SceneEvidenceGraph node ID (e.g. "ev_01") anchoring this scene. */
  evidenceId?: string;
  /** Concise Turkish explanation of why this templateId fits the scene semantically. */
  templateReason?: string;
  chart?: ChartSceneData;
}

export interface DirectorPlanScenePatchRaw extends DirectorPlanSceneRaw {
  sceneIndex: number;
}

export interface DirectorDesignerPatchRaw extends DirectorPlanRaw {
  scenePatches?: DirectorPlanScenePatchRaw[];
}

export interface DirectorPlanRaw {
  summary?: string;
  targetTotalDurationSec?: number;
  audioPlacements?: PlannedAudioPlacement[];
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

export type EditingVideoType =
  | 'devlog'
  | 'shorts'
  | 'tutorial'
  | 'showcase'
  | 'story'
  | 'vlog'
  | 'comparison'
  | 'documentary'
  | 'general';

export type EditingIntentPacing = 'hizli' | 'dengeli' | 'sakin';

export type EditingIntentTone = 'enerjik' | 'samimi' | 'ciddi' | 'mizahi';

export interface EditingIntentSpec {
  videoType: EditingVideoType;
  aspectRatio: VideoFormat;
  targetDurationSec: number | null;
  targetMinDurationSec: number | null;
  targetMaxDurationSec: number | null;
  openingHookMaxSec: number | null;
  pacing: EditingIntentPacing;
  tone: EditingIntentTone;
  mustInclude: string[];
  mustExclude: string[];
  preserveRules: string[];
  hookStyle: string;
  ctaStyle: string;
  musicMood: string;
  subtitleDensity: 'yogun' | 'dengeli' | 'az';
  minTemplates?: number | null;
  targetTemplates?: number | null;
  maxTemplates?: number | null;
}

export interface IntentComplianceItem {
  id: string;
  category:
    | 'mustInclude'
    | 'mustExclude'
    | 'preserveRules'
    | 'aspectRatio'
    | 'targetDuration'
    | 'templateDiversity';
  rule: string;
  passed: boolean;
  detail: string;
  offendingSceneIndices: number[];
}

export interface IntentComplianceAuditResult {
  scorePct: number;
  passed: boolean;
  roundsUsed: number;
  items: IntentComplianceItem[];
  patchedSceneIndices: number[];
  summaryText: string;
  uniqueTemplatesUsed?: number;
  targetTemplatesCount?: number;
}

export interface TimedSceneIntent {
  id: string;
  /** Original spoken/source audio interval (immutable across timeline trims/tightening) */
  sourceStart: number;
  sourceEnd: number;
  /** Editable timeline interval updated after clip offsets, trims, and silence tightening */
  timelineStart: number;
  timelineEnd: number;
  /** Synchronized timeline convenience aliases for scene windowing */
  start: number;
  end: number;
  spokenText: string;
  subject: string;
  action: string;
  context: string;
  evidence: string;
  timingPrecision: 'word' | 'approx';
  speechClipId?: string;
}

export interface DirectorPlanResult {
  summary: string;
  format: VideoFormat;
  recommendedPaletteId?: string;
  recommendedBgMotion?: BackgroundMotion;
  recommendedShowWaveform?: boolean;
  recommendedBgMusicVolume?: number;
  recommendedBgMusicAutoDuck?: boolean;
  recommendedSfxEnabled?: boolean;
  sfxEvents?: SfxEvent[];
  musicDrops?: MusicDropWindow[];
  midRollMarkers?: MidRollMarker[];
  horizontalProfile?: HorizontalYouTubeReport;
  recommendedEndScreenSafeZoneEnabled?: boolean;
  recommendedEndScreenBridgeText?: string;
  recommendedSubtitleStyle?: Partial<SubtitleStyle>;
  recommendedSubtitlesEnabled?: boolean;
  bgMusicMediaId?: string;
  wizardConfig?: AIWizardConfig;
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
  contentCards?: MediaContentCard[];
  designerPlanSummary?: string;
  promptRulebook?: PromptRulebook;
  intentSpec?: EditingIntentSpec;
  intentCompliance?: IntentComplianceAuditResult;
  evidenceGraph?: SceneEvidenceGraph;
  researchFacts?: ResearchFact[];
  timedIntents?: TimedSceneIntent[];
  addedMediaItems?: MediaItem[];
  stockAttributions?: StockMediaAttribution[];
  /** Optional AI TTS narration slot (v1.0.76 — gemini-3.8-flash-lite-tts). */
  voiceoverSource?: 'none' | 'user' | 'tts';
  ttsEnabled?: boolean;
  ttsVoice?: 'Charon' | 'Kore' | 'Puck' | 'Aoede' | 'Fenrir';
  ttsTone?: 'calm' | 'energetic' | 'curious';
  ttsWarning?: string | null;
  ttsAudioBlob?: Blob | null;
  ttsDurationSec?: number;
  ttsCacheKey?: string | null;
  ttsCacheHit?: boolean;
  qaReport?: QAAuditReport;
  qaRoundsUsed?: number;
  agentsSummary?: Partial<Record<AgentId, string>>;
  handoffNotes?: string[];
  confidenceSummary?: {
    highMediaCount: number;
    uncertainMediaCount: number;
    highSceneCount: number;
    uncertainSceneCount: number;
    aiEnhanceSceneIndices: number[];
  };
  diagnosticSummary?: AIDiagnosticSummary;
}

export type SceneEvidenceAspectType = 'horizontal' | 'vertical' | 'square';
export type SceneEvidenceMotionLevel = 'low' | 'medium' | 'high';
export type SceneEvidenceVisualRole =
  | 'hook'
  | 'setup'
  | 'proof'
  | 'reaction'
  | 'broll'
  | 'climax'
  | 'cta';

export interface SceneEvidenceNumber {
  raw: string;
  value: number;
  unit?: string;
  sourceText?: string;
}

export interface SceneEvidenceMediaRef {
  mediaId?: string;
  fileName?: string;
  kind: 'video' | 'image' | 'audio' | 'text';
  startOffset?: number;
  width?: number;
  height?: number;
}

export interface SceneEvidenceNode {
  sceneId: string;
  startSec: number;
  endSec: number;
  mediaRef: SceneEvidenceMediaRef;
  aspectType: SceneEvidenceAspectType;
  transcriptText: string;
  speechEnergy: number;
  hasLaughterOrEmotion: boolean;
  silenceGapMs: number;
  visionTags: string[];
  motionLevel: SceneEvidenceMotionLevel;
  visualRole: SceneEvidenceVisualRole;
  extractedNumbers: SceneEvidenceNumber[];
  contentSummary?: string;
}

export interface ResearchFact {
  id: string;
  title: string;
  summary: string;
  numbers: SceneEvidenceNumber[];
  sourceTitle: string;
  sourceUrl: string;
  lang: 'tr' | 'en';
}

export interface SceneEvidenceGraph {
  version: number;
  targetFormat: VideoFormat;
  createdAt: number;
  nodes: SceneEvidenceNode[];
  beatTimesSec: number[];
  groundedNumbersCount: number;
  researchFacts?: ResearchFact[];
  summary: string;
}

export interface AIDiagnosticMediaEntry {
  mediaId: string;
  displayName: string;
  kind: 'image' | 'video';
  contentTag: string;
  summary: string;
  visionVerified?: boolean;
  fromCache?: boolean;
  startSec?: number;
  endSec?: number;
}

export interface StageFallbackNotice {
  agentId: AgentId;
  stageLabel: string;
  kind: 'local_fallback' | 'partial_result' | 'skipped';
  reason: string;
}

export interface VideoFallbackDetail {
  mediaId: string;
  displayName: string;
  reason: string;
}

export interface AgentTokenUsage {
  inputTokens: number;
  outputTokens: number;
  requests: number;
  estimatedCount: number;
}

export interface RunUsageSummary {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalRequests: number;
  groqAudioSec: number;
  groqCachedAudioSec: number;
  cacheHits: number;
  hasEstimatedTokens: boolean;
  byAgent: Partial<Record<AgentId, AgentTokenUsage>>;
}

export interface CacheHitSummary {
  transcriptHits: number;
  videoAnalysisHits: number;
  imageAnalysisHits: number;
  visionTagHits: number;
  cachedLabels: string[];
}

export interface AIDiagnosticSceneEntry {
  sceneIndex: number;
  type: SceneType;
  startSec: number;
  endSec: number;
  title: string;
  topicTag?: string;
  speechSummary?: string;
  isSilentGameplay?: boolean;
  visualLabel?: string;
  selectionReason: string;
  evidenceId?: string;
  templateReason?: string;
}

export interface AIDiagnosticSummary {
  runMode: DirectorRunMode;
  visionInspectedCount: number;
  totalVisualAssetsCount: number;
  mediaTags: AIDiagnosticMediaEntry[];
  scenes: AIDiagnosticSceneEntry[];
  editorialNotes?: string[];
  cacheSummary?: CacheHitSummary;
  fallbackNotices?: StageFallbackNotice[];
  disabledPoolKeys?: AgentSessionDisabledKeyNote[];
  runUsage?: RunUsageSummary;
  uniqueTemplatesUsed?: number;
  targetTemplatesCount?: number;
  emptyMediaSlots?: number;
  repeatedTemplatesCount?: number;
  adjacentRepeatedMediaCount?: number;
  repeatedTextCount?: number;
  horizontalProfile?: HorizontalYouTubeReport;
  midRollMarkers?: MidRollMarker[];
}

export interface DirectorGenerateOptions {
  prompt: string;
  videoStyle: DirectorVideoStyle;
  runMode?: DirectorRunMode;
  format: VideoFormat;
  outputLanguage?: OutputLanguage;
  targetDurationSec?: number | null;
  bgMusicAutoDuck?: boolean;
  sfxEnabled?: boolean;
  subtitlesEnabled?: boolean;
  endScreenSafeZoneEnabled?: boolean;
  customEndScreenBridgeText?: string;
  ttsEnabled?: boolean;
  ttsVoice?: 'Charon' | 'Kore' | 'Puck' | 'Aoede' | 'Fenrir';
  ttsTone?: 'calm' | 'energetic' | 'curious';
  skipVision?: boolean;
  projectId?: string;
  wizardConfig?: AIWizardConfig;
  primaryProvider: DirectorProvider;
  allowFallback: boolean;
  groqApiKey: string;
  geminiApiKey: string;
  pexelsApiKey?: string;
  pixabayApiKey?: string;
  agentConfigs?: AgentConfigsMap;
  apiPool?: ApiPoolKeyEntry[];
  selectedAudioIds: string[];
  selectedVisualIds: string[];
  bgMusicMediaId?: string;
  mediaNotes: Record<string, DirectorMediaNote>;
  existingSubtitles?: SubtitleSegment[];
  audioBuffersReadyCallback?: () => void;
  cachedTranscripts?: Map<string, AudioTranscriptEntry>;
  signal?: AbortSignal;
  onRegisterFinishEarly?: (trigger: () => void) => void;
  onProgress?: (progress: DirectorProgressUpdate) => void;
}

export type DirectorPhase =
  | 'idle'
  | 'researching'
  | 'fetching_stock'
  | 'transcribing'
  | 'clip_extracting'
  | 'designing'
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
  criticalIssueCount?: number;
  minorIssueCount?: number;
  bestPlanScore?: number;
  elapsedSec?: number;
  canFinishEarly?: boolean;
  activePoolHealthyCount?: number;
  activePoolTotalCount?: number;
  activePoolProviderLabel?: string;
  disabledPoolKeys?: AgentSessionDisabledKeyNote[];
  runMode?: DirectorRunMode;
  runModeLabel?: string;
  localWorkNote?: string;
  aiSupportNote?: string;
  cacheNote?: string;
  fallbackNotices?: StageFallbackNotice[];
  runUsage?: RunUsageSummary;
}

export type ValidatedSceneMeta = {
  type: SceneType;
  templateId: number;
  transition: TransitionType;
  transitionDirection?: TransitionDirection;
  motionStyle: MotionStyle;
  textAnimation: TextAnimation;
};
