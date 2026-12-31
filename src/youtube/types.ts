import { ThumbnailDraftState, ThumbnailLayoutId } from '../thumbnail/templates';

export type YouTubeVisibility = 'private' | 'unlisted' | 'public' | 'scheduled';

export type YouTubeRedirectMode = 'play_services' | 'loopback' | 'app_scheme';

export interface YouTubeVisibilitySelection {
  visibility: YouTubeVisibility;
  /** Local datetime-local string (YYYY-MM-DDTHH:mm) used when visibility === 'scheduled' */
  scheduledLocalIso: string;
}

export interface YouTubeVisibilityApiPayload {
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishAt?: string;
}

export interface YouTubeAuthStatus {
  isNativeAndroid: boolean;
  hasClientId: boolean;
  clientId?: string;
  redirectMode: YouTubeRedirectMode;
  connected: boolean;
  reauthRequired: boolean;
  tokenExpiresAt?: number;
  scopes?: string[];
  errorMessage?: string;
}

export interface YouTubeRecentVideo {
  videoId: string;
  title: string;
  publishedAt: string;
  thumbnailUrl?: string;
  url: string;
}

export interface YouTubeChannelSummary {
  channelId: string;
  title: string;
  handle?: string;
  avatarUrl?: string;
  subscriberCount: string;
  viewCount: string;
  videoCount: string;
  hiddenSubscriberCount?: boolean;
  recentVideos: YouTubeRecentVideo[];
  fetchedAt: number;
}

export interface YouTubeChapterEntry {
  startSec: number;
  timestamp: string;
  label: string;
}

export type YouTubeThumbnailSource = 'template' | 'library' | 'upload' | 'auto';

export interface YouTubeThumbnailBundle {
  blob: Blob;
  objectUrl: string;
  mimeType: 'image/jpeg' | 'image/png';
  extension: 'jpg' | 'png';
  byteSize: number;
  templateId: ThumbnailLayoutId;
  templateName: string;
  templateReason?: string;
  heroScore?: number;
  draft: ThumbnailDraftState;
  isCustom?: boolean;
  source?: YouTubeThumbnailSource;
  sourceMediaId?: string | null;
  updatedAt?: number;
  savedGalleryLocation?: string | null;
  savedGalleryUri?: string | null;
}

export type YouTubeCategoryId = '20' | '24' | '27' | '28';

export interface YouTubeTitleStrategyEntry {
  strategy: 'curiosity' | 'value' | 'story';
  label: string;
  title: string;
  score?: number;
  lengthStatus?: 'short' | 'ideal' | 'long';
}

export interface YouTubePlanB {
  backupTitle: string;
  backupStrategy: 'curiosity' | 'value' | 'story';
  backupStrategyLabel: string;
  backupCoverText: string;
  backupTemplateId: ThumbnailLayoutId;
  backupTemplateName: string;
  reason: string;
}

export interface YouTubeTitleScoreResult {
  score: number; // 0..100
  length: number;
  status: 'short' | 'ideal' | 'long';
  message: string;
}

export interface YouTubeCoverTitleOverlapResult {
  hasOverlap: boolean;
  overlapRatio: number; // 0..1
  sharedWords: string[];
  warning?: string;
}

export interface YouTubeChapterValidationResult {
  valid: boolean;
  startsAtZero: boolean;
  strictlyAscending: boolean;
  issues: string[];
}

export interface YouTubeOriginalityCheckResult {
  allClear: boolean;
  audioOk: boolean;
  audioLabel: string;
  stockAttributionOk: boolean;
  stockAttributionLabel: string;
  promptLeakCount: number;
  promptLeakLabel: string;
}

export interface YouTubeMobileReadabilityResult {
  score: number; // 0..100
  level: 'good' | 'fair' | 'poor';
  coverWordCount: number;
  contrastRatio: number;
  minSceneFontPx?: number;
  summary: string;
  warnings: string[];
}

export interface YouTubePackageDraft {
  title: string;
  titleSuggestions: string[];
  titleStrategies?: YouTubeTitleStrategyEntry[];
  customTitles?: string[];
  description: string;
  tags: string[];
  chapters: YouTubeChapterEntry[];
  visibility: YouTubeVisibility;
  scheduledLocalIso: string;
  source: 'ai' | 'local';
  aiNote?: string;
  categoryId?: YouTubeCategoryId;
  containsSyntheticMedia?: boolean;
  pinnedCommentDraft?: string;
  planB?: YouTubePlanB;
  seoNotes?: string[];
  titleScore?: number;
}

export interface YouTubeUploadProgress {
  phase:
    | 'idle'
    | 'exporting'
    | 'verifying'
    | 'thumbnail'
    | 'copywriting'
    | 'initializing'
    | 'uploading_video'
    | 'uploading_thumbnail'
    | 'done'
    | 'cancelled'
    | 'error';
  percent: number;
  bytesSent: number;
  totalBytes: number;
  message: string;
}

export interface YouTubeUploadResult {
  videoId: string;
  videoUrl: string;
  studioUrl: string;
  thumbnailUploaded: boolean;
  thumbnailError?: string;
  privacyStatus: 'private' | 'unlisted' | 'public';
  publishAt?: string;
}

export interface YouTubePrepOptions {
  enabled: boolean;
  ultraAutomation: boolean;
  visibility: YouTubeVisibility;
  scheduledLocalIso: string;
}

export interface UltraAutomationGateInput {
  ultraEnabled: boolean;
  exportSucceeded: boolean;
  integrityValid: boolean;
  integrityReason?: string;
  isNativeAndroid: boolean;
  isAuthenticated: boolean;
  tokenExpired: boolean;
  reauthRequired: boolean;
  visibility: YouTubeVisibility;
  scheduledLocalIso: string;
  nowMs?: number;
  criticalError?: string;
}

export interface UltraAutomationGateResult {
  allowUpload: boolean;
  blockCode?:
    | 'ultra_disabled'
    | 'export_failed'
    | 'integrity_failed'
    | 'web_not_supported'
    | 'not_connected'
    | 'auth_expired'
    | 'invalid_schedule'
    | 'critical_error';
  blockReason?: string;
}

export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
] as const;

export const YOUTUBE_APP_PACKAGE = 'com.nerooo58.werostudio';
export const YOUTUBE_APP_REDIRECT_URI = 'com.nerooo58.werostudio:/oauth2redirect';

export const YOUTUBE_MAX_TITLE_LENGTH = 100;
export const YOUTUBE_IDEAL_TITLE_MIN = 50;
export const YOUTUBE_IDEAL_TITLE_MAX = 60;
export const YOUTUBE_TITLE_HARD_SOFT_CAP = 65;
export const YOUTUBE_MAX_DESCRIPTION_LENGTH = 5000;
export const YOUTUBE_MAX_TAGS_TOTAL_LENGTH = 500;
export const YOUTUBE_MAX_TAG_LENGTH = 30;
export const YOUTUBE_MIN_TAGS_COUNT = 5;
export const YOUTUBE_MAX_TAGS_COUNT = 8;

export const YOUTUBE_CATEGORY_OPTIONS: ReadonlyArray<{
  id: YouTubeCategoryId;
  label: string;
  hint: string;
}> = [
  { id: '20', label: 'Oyun', hint: 'Oynanış, inceleme, esports ve oyun videoları' },
  { id: '28', label: 'Bilim ve Teknoloji', hint: 'Yazılım, yapay zekâ, devlog, donanım ve rehberler' },
  { id: '24', label: 'Eğlence', hint: 'Vlog, meydan okuma, hikâye ve eğlence içerikleri' },
  { id: '27', label: 'Eğitim', hint: 'Anlatım, adım adım ders ve öğretici içerikler' },
];

export const YOUTUBE_SYNTHETIC_MEDIA_NOTICE =
  'Videoda gerçekçi yapay zekâ üretimi/değiştirilmiş ses, görüntü veya sahne varsa YouTube şeffaflık kuralları gereği bu seçeneği açık tutun.';

export const YOUTUBE_VISIBILITY_OPTIONS: ReadonlyArray<{
  id: YouTubeVisibility;
  label: string;
  shortDesc: string;
}> = [
  {
    id: 'private',
    label: 'Gizli',
    shortDesc: 'Yalnızca sen görebilirsin (varsayılan, güvenli)',
  },
  {
    id: 'unlisted',
    label: 'Liste Dışı',
    shortDesc: 'Yalnızca bağlantıya sahip olanlar izleyebilir',
  },
  {
    id: 'public',
    label: 'Herkese Açık',
    shortDesc: 'Yüklendiği anda tüm YouTube’da yayınlanır',
  },
  {
    id: 'scheduled',
    label: 'Planlanmış',
    shortDesc: 'Belirlediğin tarih ve saatte otomatik yayınlanır',
  },
];

export const YOUTUBE_UNVERIFIED_APP_NOTICE =
  'Google doğrulaması olmayan test projelerinde API ile yüklenen videolar YouTube tarafından Gizli olarak tutulabilir ve YouTube Studio’dan tek tıkla açılabilir.';
