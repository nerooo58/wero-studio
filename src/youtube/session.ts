import type { ExportRouteId } from '../engine/exportReliability';
import {
  YouTubePackageDraft,
  YouTubeUploadProgress,
  YouTubeUploadResult,
} from './types';

export type YouTubeSessionStatus =
  | 'idle'
  | 'exporting'
  | 'exported'
  | 'export_stale'
  | 'uploading'
  | 'done'
  | 'cancelled'
  | 'error';

export type YouTubeContentChangeKind = 'video' | 'thumbnail';

export interface YouTubeExportedInfo {
  previewUrl: string | null;
  fileName: string | null;
  mimeType: string;
  sizeBytes: number;
  nativeUri: string | null;
  integrityValid: boolean | null;
  integrityMessage: string | null;
  expectedDurationSec?: number;
  exportRoute?: ExportRouteId;
  exportRouteLabel?: string | null;
  downgradeNotice?: string | null;
}

export interface YouTubeIntegrityResult {
  valid: boolean;
  message: string;
}

export interface YouTubeSessionState {
  status: YouTubeSessionStatus;
  pkg: YouTubePackageDraft;
  exportedInfo: YouTubeExportedInfo;
  integrity: YouTubeIntegrityResult | null;
  uploadProgress: YouTubeUploadProgress;
  uploadResult: YouTubeUploadResult | null;
  uploadError: string | null;
  safetyBrakeReason: string | null;
  staleNotice: string | null;
  abortRequested: boolean;
}

export type YouTubeSessionEvent =
  | { type: 'RESET_SESSION'; pkg: YouTubePackageDraft }
  | { type: 'SET_PACKAGE'; pkg: YouTubePackageDraft }
  | { type: 'UPDATE_PACKAGE'; updater: (prev: YouTubePackageDraft) => YouTubePackageDraft }
  | { type: 'SET_PROGRESS'; progress: YouTubeUploadProgress }
  | { type: 'START_EXPORT'; message?: string }
  | { type: 'EXPORT_PROGRESS'; percent: number; message?: string }
  | { type: 'EXPORT_VERIFYING'; totalBytes: number; message?: string }
  | { type: 'EXPORT_SUCCEEDED'; exportedInfo: YouTubeExportedInfo; integrity: YouTubeIntegrityResult }
  | { type: 'START_UPLOAD'; message?: string; totalBytes?: number }
  | { type: 'UPLOAD_PROGRESS'; progress: YouTubeUploadProgress }
  | { type: 'UPLOAD_SUCCEEDED'; result: YouTubeUploadResult; totalBytes: number; message?: string }
  | {
      type: 'SAFETY_BRAKE';
      reason: string;
      message?: string;
      exportedInfo?: YouTubeExportedInfo;
      integrity?: YouTubeIntegrityResult;
    }
  | { type: 'FAIL'; error: string; message?: string }
  | { type: 'CANCEL'; message?: string }
  | { type: 'INVALIDATE_EXPORT'; kind: YouTubeContentChangeKind; notice?: string }
  | { type: 'CLEAR_FEEDBACK' };

export interface YouTubeSessionTransitionResult {
  state: YouTubeSessionState;
  changed: boolean;
  rejectedReason?: string;
}

export const STALE_VIDEO_NOTICE = 'Video değişti, yeniden hazırlanacak';

export const EMPTY_YOUTUBE_EXPORTED_INFO: YouTubeExportedInfo = {
  previewUrl: null,
  fileName: null,
  mimeType: 'video/mp4',
  sizeBytes: 0,
  nativeUri: null,
  integrityValid: null,
  integrityMessage: null,
  exportRoute: undefined,
  exportRouteLabel: null,
  downgradeNotice: null,
};

export const IDLE_YOUTUBE_UPLOAD_PROGRESS: YouTubeUploadProgress = {
  phase: 'idle',
  percent: 0,
  bytesSent: 0,
  totalBytes: 0,
  message: '',
};

export const ALLOWED_YOUTUBE_SESSION_TRANSITIONS: Record<
  YouTubeSessionStatus,
  readonly YouTubeSessionStatus[]
> = {
  idle: ['exporting', 'cancelled', 'error'],
  exporting: ['exported', 'cancelled', 'error'],
  exported: ['uploading', 'export_stale', 'exporting', 'cancelled', 'error'],
  export_stale: ['exporting', 'cancelled', 'error'],
  uploading: ['done', 'cancelled', 'error'],
  done: ['export_stale', 'exporting', 'idle'],
  cancelled: ['idle', 'exporting'],
  error: ['idle', 'exporting'],
};

export function createEmptyYouTubeExportedInfo(): YouTubeExportedInfo {
  return { ...EMPTY_YOUTUBE_EXPORTED_INFO };
}

export function createIdleYouTubeUploadProgress(): YouTubeUploadProgress {
  return { ...IDLE_YOUTUBE_UPLOAD_PROGRESS };
}

export function createInitialYouTubeSession(initialPkg: YouTubePackageDraft): YouTubeSessionState {
  return {
    status: 'idle',
    pkg: initialPkg,
    exportedInfo: createEmptyYouTubeExportedInfo(),
    integrity: null,
    uploadProgress: createIdleYouTubeUploadProgress(),
    uploadResult: null,
    uploadError: null,
    safetyBrakeReason: null,
    staleNotice: null,
    abortRequested: false,
  };
}

export function canTransitionYouTubeSession(
  from: YouTubeSessionStatus,
  to: YouTubeSessionStatus
): boolean {
  if (from === to) return true;
  return ALLOWED_YOUTUBE_SESSION_TRANSITIONS[from].includes(to);
}

function rejectTransition(
  state: YouTubeSessionState,
  target: YouTubeSessionStatus,
  reason?: string
): YouTubeSessionTransitionResult {
  return {
    state,
    changed: false,
    rejectedReason:
      reason || `Geçersiz YouTube oturum geçişi: ${state.status} → ${target}`,
  };
}

export function transitionYouTubeSession(
  state: YouTubeSessionState,
  event: YouTubeSessionEvent
): YouTubeSessionTransitionResult {
  switch (event.type) {
    case 'RESET_SESSION':
      return {
        state: createInitialYouTubeSession(event.pkg),
        changed: true,
      };

    case 'SET_PACKAGE':
      return {
        state: {
          ...state,
          pkg: event.pkg,
        },
        changed: true,
      };

    case 'UPDATE_PACKAGE':
      return {
        state: {
          ...state,
          pkg: event.updater(state.pkg),
        },
        changed: true,
      };

    case 'CLEAR_FEEDBACK':
      return {
        state: {
          ...state,
          uploadError: null,
          uploadResult: state.status === 'done' ? state.uploadResult : null,
          safetyBrakeReason: null,
        },
        changed: true,
      };

    case 'SET_PROGRESS':
      return {
        state: {
          ...state,
          uploadProgress: event.progress,
        },
        changed: true,
      };

    case 'START_EXPORT': {
      if (!canTransitionYouTubeSession(state.status, 'exporting')) {
        return rejectTransition(state, 'exporting');
      }
      return {
        state: {
          ...state,
          status: 'exporting',
          uploadError: null,
          uploadResult: null,
          safetyBrakeReason: null,
          staleNotice: null,
          abortRequested: false,
          exportedInfo: createEmptyYouTubeExportedInfo(),
          integrity: null,
          uploadProgress: {
            phase: 'exporting',
            percent: 5,
            bytesSent: 0,
            totalBytes: 0,
            message: event.message || 'MP4 video dışa aktarılıyor…',
          },
        },
        changed: true,
      };
    }

    case 'EXPORT_PROGRESS': {
      if (state.status !== 'exporting') {
        return rejectTransition(
          state,
          'exporting',
          `Export ilerlemesi yalnızca exporting durumunda güncellenebilir (mevcut: ${state.status}).`
        );
      }
      return {
        state: {
          ...state,
          uploadProgress: {
            phase: 'exporting',
            percent: Math.max(5, Math.min(96, Math.round(event.percent))),
            bytesSent: 0,
            totalBytes: 0,
            message: event.message || 'MP4 video dışa aktarılıyor…',
          },
        },
        changed: true,
      };
    }

    case 'EXPORT_VERIFYING': {
      if (state.status !== 'exporting') {
        return rejectTransition(
          state,
          'exporting',
          `Bütünlük doğrulaması yalnızca exporting durumunda başlayabilir (mevcut: ${state.status}).`
        );
      }
      return {
        state: {
          ...state,
          uploadProgress: {
            phase: 'verifying',
            percent: 98,
            bytesSent: 0,
            totalBytes: event.totalBytes,
            message: event.message || 'MP4 bütünlük doğrulaması yapılıyor…',
          },
        },
        changed: true,
      };
    }

    case 'EXPORT_SUCCEEDED': {
      if (!canTransitionYouTubeSession(state.status, 'exported')) {
        return rejectTransition(state, 'exported');
      }
      return {
        state: {
          ...state,
          status: 'exported',
          exportedInfo: { ...event.exportedInfo },
          integrity: { ...event.integrity },
          staleNotice: null,
          uploadError: null,
          safetyBrakeReason: null,
          abortRequested: false,
          uploadProgress: {
            phase: 'idle',
            percent: 0,
            bytesSent: 0,
            totalBytes: event.exportedInfo.sizeBytes,
            message: '',
          },
        },
        changed: true,
      };
    }

    case 'START_UPLOAD': {
      if (!canTransitionYouTubeSession(state.status, 'uploading') || state.status !== 'exported') {
        return rejectTransition(state, 'uploading');
      }
      if (
        !state.integrity?.valid ||
        state.exportedInfo.integrityValid !== true ||
        !state.exportedInfo.nativeUri
      ) {
        return rejectTransition(
          state,
          'uploading',
          'Yükleme yalnızca bütünlük doğrulamasını geçmiş exported durumunda başlatılabilir.'
        );
      }
      return {
        state: {
          ...state,
          status: 'uploading',
          uploadError: null,
          safetyBrakeReason: null,
          abortRequested: false,
          uploadProgress: {
            phase: 'initializing',
            percent: 2,
            bytesSent: 0,
            totalBytes: event.totalBytes ?? state.exportedInfo.sizeBytes,
            message: event.message || 'Oturum ve kanal yetkisi kontrol ediliyor...',
          },
        },
        changed: true,
      };
    }

    case 'UPLOAD_PROGRESS': {
      // Allow seamless transition from exported -> uploading when the uploader emits its first progress tick
      const nextStatus: YouTubeSessionStatus =
        state.status === 'exported' && canTransitionYouTubeSession(state.status, 'uploading')
          ? 'uploading'
          : state.status;
      if (nextStatus !== 'uploading') {
        return rejectTransition(
          state,
          'uploading',
          `Yükleme ilerlemesi yalnızca exported/uploading durumunda güncellenebilir (mevcut: ${state.status}).`
        );
      }
      return {
        state: {
          ...state,
          status: 'uploading',
          uploadProgress: event.progress,
        },
        changed: true,
      };
    }

    case 'UPLOAD_SUCCEEDED': {
      if (!canTransitionYouTubeSession(state.status, 'done')) {
        return rejectTransition(state, 'done');
      }
      return {
        state: {
          ...state,
          status: 'done',
          uploadResult: event.result,
          uploadError: null,
          safetyBrakeReason: null,
          abortRequested: false,
          uploadProgress: {
            phase: 'done',
            percent: 100,
            bytesSent: event.totalBytes,
            totalBytes: event.totalBytes,
            message: event.message || 'YouTube yüklemesi tamamlandı!',
          },
        },
        changed: true,
      };
    }

    case 'SAFETY_BRAKE': {
      if (!canTransitionYouTubeSession(state.status, 'error')) {
        return rejectTransition(state, 'error');
      }
      return {
        state: {
          ...state,
          status: 'error',
          safetyBrakeReason: event.reason,
          ...(event.exportedInfo ? { exportedInfo: { ...event.exportedInfo } } : {}),
          ...(event.integrity ? { integrity: { ...event.integrity } } : {}),
          uploadProgress: {
            phase: 'error',
            percent: 0,
            bytesSent: 0,
            totalBytes: 0,
            message: event.message || event.reason,
          },
        },
        changed: true,
      };
    }

    case 'FAIL': {
      if (!canTransitionYouTubeSession(state.status, 'error')) {
        return rejectTransition(state, 'error');
      }
      return {
        state: {
          ...state,
          status: 'error',
          uploadError: event.error,
          uploadProgress: {
            phase: 'error',
            percent: 0,
            bytesSent: 0,
            totalBytes: 0,
            message: event.message || event.error,
          },
        },
        changed: true,
      };
    }

    case 'CANCEL': {
      if (!canTransitionYouTubeSession(state.status, 'cancelled')) {
        return rejectTransition(state, 'cancelled');
      }
      return {
        state: {
          ...state,
          status: 'cancelled',
          abortRequested: true,
          uploadProgress: {
            phase: 'cancelled',
            percent: 0,
            bytesSent: 0,
            totalBytes: 0,
            message: event.message || 'İşlem iptal edildi.',
          },
        },
        changed: true,
      };
    }

    case 'INVALIDATE_EXPORT': {
      const next = invalidateYouTubeSessionExport(state, event.kind, event.notice);
      return {
        state: next,
        changed: next !== state,
      };
    }
  }
}

export function invalidateYouTubeSessionExport(
  state: YouTubeSessionState,
  kind: YouTubeContentChangeKind,
  notice: string = STALE_VIDEO_NOTICE
): YouTubeSessionState {
  // Thumbnail-only changes never invalidate a valid video export.
  if (kind === 'thumbnail') {
    return state;
  }

  // Only an already exported or completed session becomes stale when video content changes.
  if (state.status !== 'exported' && state.status !== 'done') {
    return state;
  }

  if (!canTransitionYouTubeSession(state.status, 'export_stale')) {
    return state;
  }

  return {
    ...state,
    status: 'export_stale',
    staleNotice: notice,
    integrity: null,
    exportedInfo: {
      ...createEmptyYouTubeExportedInfo(),
      integrityValid: null,
      integrityMessage: notice,
    },
  };
}

/**
 * Closing the review modal only hides UI visibility; it MUST keep active
 * export/upload sessions untouched and never request an abort.
 */
export function closeYouTubeReviewModalOnly(state: YouTubeSessionState): YouTubeSessionState {
  return state;
}

export function isYouTubeSessionBusy(state: YouTubeSessionState): boolean {
  return (
    state.status === 'exporting' ||
    state.status === 'uploading' ||
    state.uploadProgress.phase === 'copywriting' ||
    state.uploadProgress.phase === 'verifying' ||
    state.uploadProgress.phase === 'thumbnail' ||
    state.uploadProgress.phase === 'initializing' ||
    state.uploadProgress.phase === 'uploading_video' ||
    state.uploadProgress.phase === 'uploading_thumbnail'
  );
}

export function canReuseExportedVideo(state: YouTubeSessionState): boolean {
  return (
    state.status === 'exported' &&
    Boolean(state.exportedInfo.nativeUri) &&
    state.exportedInfo.integrityValid === true
  );
}

// =========================================================================
// v1.0.77: Persistent Pending YouTube Session (Editor Round-Trip Guard)
// =========================================================================

export const PENDING_YOUTUBE_SESSION_STORAGE_KEY = 'wero_pending_youtube_session_v1';

export interface PendingYouTubeSession {
  projectId: string;
  returnToYouTubeReview: boolean;
  visibility: YouTubePackageDraft['visibility'];
  scheduledLocalIso: string;
  categoryId: YouTubePackageDraft['categoryId'];
  containsSyntheticMedia: boolean;
  title: string;
  description: string;
  tags: string[];
  pinnedCommentDraft: string;
  planB?: YouTubePackageDraft['planB'];
  thumbnailMode: 'template' | 'library';
  selectedThumbnailMediaId: string | null;
  updatedAt: number;
}

export function createPendingYouTubeSession(params: {
  projectId: string;
  pkg: YouTubePackageDraft;
  returnToYouTubeReview: boolean;
  thumbnailMode?: 'template' | 'library';
  selectedThumbnailMediaId?: string | null;
}): PendingYouTubeSession {
  return {
    projectId: params.projectId,
    returnToYouTubeReview: Boolean(params.returnToYouTubeReview),
    visibility: params.pkg.visibility,
    scheduledLocalIso: params.pkg.scheduledLocalIso || '',
    categoryId: params.pkg.categoryId,
    containsSyntheticMedia: Boolean(params.pkg.containsSyntheticMedia),
    title: params.pkg.title || '',
    description: params.pkg.description || '',
    tags: Array.isArray(params.pkg.tags) ? [...params.pkg.tags] : [],
    pinnedCommentDraft: params.pkg.pinnedCommentDraft || '',
    planB: params.pkg.planB ? { ...params.pkg.planB } : undefined,
    thumbnailMode: params.thumbnailMode === 'library' ? 'library' : 'template',
    selectedThumbnailMediaId: params.selectedThumbnailMediaId ?? null,
    updatedAt: Date.now(),
  };
}

export function applyPendingYouTubeSessionToPackage(
  basePkg: YouTubePackageDraft,
  pending: PendingYouTubeSession
): YouTubePackageDraft {
  return {
    ...basePkg,
    visibility: pending.visibility || basePkg.visibility,
    scheduledLocalIso: pending.scheduledLocalIso || basePkg.scheduledLocalIso,
    categoryId: pending.categoryId || basePkg.categoryId,
    containsSyntheticMedia: Boolean(pending.containsSyntheticMedia),
    title: pending.title || basePkg.title,
    description: pending.description || basePkg.description,
    tags: pending.tags.length > 0 ? [...pending.tags] : basePkg.tags,
    pinnedCommentDraft: pending.pinnedCommentDraft || basePkg.pinnedCommentDraft,
    planB: pending.planB ?? basePkg.planB,
  };
}

export function shouldReturnToYouTubeReviewAfterEditorExit(params: {
  pending: PendingYouTubeSession | null | undefined;
  activeProjectId: string;
}): boolean {
  if (!params.pending) return false;
  if (!params.pending.returnToYouTubeReview) return false;
  if (!params.pending.projectId || !params.activeProjectId) return false;
  return params.pending.projectId === params.activeProjectId;
}

export function savePendingYouTubeSession(session: PendingYouTubeSession | null): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (!session) {
      localStorage.removeItem(PENDING_YOUTUBE_SESSION_STORAGE_KEY);
      return;
    }
    localStorage.setItem(PENDING_YOUTUBE_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota/availability errors.
  }
}

export function loadPendingYouTubeSession(): PendingYouTubeSession | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(PENDING_YOUTUBE_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingYouTubeSession>;
    if (!parsed || typeof parsed.projectId !== 'string' || !parsed.projectId.trim()) {
      return null;
    }
    return {
      projectId: parsed.projectId,
      returnToYouTubeReview: Boolean(parsed.returnToYouTubeReview),
      visibility: parsed.visibility || 'unlisted',
      scheduledLocalIso: typeof parsed.scheduledLocalIso === 'string' ? parsed.scheduledLocalIso : '',
      categoryId: parsed.categoryId,
      containsSyntheticMedia: Boolean(parsed.containsSyntheticMedia),
      title: typeof parsed.title === 'string' ? parsed.title : '',
      description: typeof parsed.description === 'string' ? parsed.description : '',
      tags: Array.isArray(parsed.tags) ? parsed.tags.filter((t): t is string => typeof t === 'string') : [],
      pinnedCommentDraft:
        typeof parsed.pinnedCommentDraft === 'string' ? parsed.pinnedCommentDraft : '',
      planB: parsed.planB && typeof parsed.planB === 'object' ? parsed.planB : undefined,
      thumbnailMode: parsed.thumbnailMode === 'library' ? 'library' : 'template',
      selectedThumbnailMediaId:
        typeof parsed.selectedThumbnailMediaId === 'string' ? parsed.selectedThumbnailMediaId : null,
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function clearPendingYouTubeSession(): void {
  savePendingYouTubeSession(null);
}

