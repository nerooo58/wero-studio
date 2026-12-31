import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  collectReferencedSceneMediaIds,
  ensureExportMediaReadinessGate,
} from '../src/engine/cleanExportEngine';
import { buildSceneTimings } from '../src/engine/timeline';
import {
  applyPendingYouTubeSessionToPackage,
  createPendingYouTubeSession,
  shouldReturnToYouTubeReviewAfterEditorExit,
} from '../src/youtube/session';
import { MediaItem, Scene } from '../src/types';
import { MediaAssetEntry } from '../src/scenes/common';
import { YouTubePackageDraft } from '../src/youtube/types';

function makeZeroModScenes(): Scene[] {
  return [
    {
      id: 'z1',
      type: 'media',
      templateId: 1,
      title: 'Zero Mod Sahne 1',
      subtitle: 'Stok görsel',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      layout: 'fullscreen',
      fit: 'cover',
      showCaption: false,
      muteVideo: true,
      mediaStartOffset: 0,
      mediaId: 'stock_img_1',
      mediaSlots: [
        { mediaId: 'stock_img_1', muteVideo: true, startOffset: 0 },
        { mediaId: 'stock_vid_2', muteVideo: true, startOffset: 0 },
      ],
    },
    {
      id: 'z2',
      type: 'media',
      templateId: 15,
      title: 'Zero Mod Sahne 2',
      subtitle: 'İkinci stok medya',
      duration: 4,
      transition: 'slideLeft',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      layout: 'framed',
      fit: 'contain',
      showCaption: false,
      muteVideo: true,
      mediaStartOffset: 0,
      mediaId: 'stock_img_3',
    },
  ];
}

function makeDummyPackage(): YouTubePackageDraft {
  return {
    title: 'Deneme Video Başlığı',
    titleSuggestions: ['Deneme Video Başlığı', 'Alternatif Başlık'],
    customTitles: [],
    description: 'Detaylı açıklama metni.',
    tags: ['deneme', 'youtube', 'wero'],
    chapters: [{ startSec: 0, timestamp: '0:00', label: 'Giriş' }],
    visibility: 'scheduled',
    scheduledLocalIso: '2027-01-10T18:00',
    source: 'ai',
    categoryId: '28',
    containsSyntheticMedia: true,
    pinnedCommentDraft: 'Siz ne düşünüyorsunuz?',
    planB: {
      backupTitle: 'B Planı Başlığı',
      backupStrategy: 'curiosity',
      backupStrategyLabel: 'Merak',
      backupCoverText: 'B PLANI',
      backupTemplateId: 'tl_two_line_yellow',
      backupTemplateName: 'Two Line Yellow',
      reason: 'Alternatif test başlığı',
    },
  };
}

test('v1.0.77: collectReferencedSceneMediaIds extracts unique IDs across scenes and mediaSlots[]', () => {
  const timings = buildSceneTimings(makeZeroModScenes());
  const ids = collectReferencedSceneMediaIds(timings);
  assert.deepEqual(ids, ['stock_img_1', 'stock_vid_2', 'stock_img_3']);
});

test('v1.0.77: Pre-Export Media Readiness Gate hydrates missing Zero Mod stock media before export frame 0', async () => {
  const timings = buildSceneTimings(makeZeroModScenes());
  const mediaItems: MediaItem[] = [
    {
      id: 'stock_img_1',
      name: 'uzay-1.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      url: 'blob:stock-1',
      size: 2048,
      width: 1920,
      height: 1080,
    },
    {
      id: 'stock_vid_2',
      name: 'galaksi-2.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:stock-2',
      size: 4096,
      width: 1920,
      height: 1080,
    },
    {
      id: 'stock_img_3',
      name: 'gezegen-3.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      url: 'blob:stock-3',
      size: 1024,
      width: 1920,
      height: 1080,
    },
  ];

  // Simulate stale/empty mediaMapRef right after Zero Mod completes (the exact tablet bug!)
  const staleEmptyMap = new Map<string, MediaAssetEntry>();
  const decodedCalls: string[] = [];

  const result = await ensureExportMediaReadinessGate({
    timings,
    mediaMap: staleEmptyMap,
    mediaItems,
    decodeMediaItem: async (item) => {
      decodedCalls.push(item.id);
      return {
        element: {
          complete: true,
          naturalWidth: 1920,
          naturalHeight: 1080,
          readyState: 2,
          videoWidth: 1920,
          videoHeight: 1080,
        } as unknown as HTMLImageElement,
        kind: item.kind === 'video' ? 'video' : 'image',
        width: 1920,
        height: 1080,
      };
    },
  });

  assert.deepEqual(decodedCalls, ['stock_img_1', 'stock_vid_2', 'stock_img_3']);
  assert.equal(result.hydratedIds.length, 3);
  assert.equal(result.failedIds.length, 0);
  assert.equal(result.warningMessage, null);
  assert.ok(result.mediaMap.has('stock_img_1'));
  assert.ok(result.mediaMap.has('stock_vid_2'));
  assert.ok(result.mediaMap.has('stock_img_3'));
});

test('v1.0.77: Gate skips already-decoded media, falls back to storage blob, and warns clearly on missing media', async () => {
  const timings = buildSceneTimings(makeZeroModScenes());
  const preloadedMap = new Map<string, MediaAssetEntry>([
    [
      'stock_img_1',
      {
        element: { complete: true, naturalWidth: 1280, naturalHeight: 720 } as unknown as HTMLImageElement,
        kind: 'image',
        width: 1280,
        height: 720,
      },
    ],
  ]);

  const mediaItems: MediaItem[] = [
    {
      id: 'stock_img_1',
      name: 'already-ready.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      url: 'blob:ready',
      size: 1024,
    },
    {
      id: 'stock_vid_2',
      name: 'restored-from-idb.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: '', // simulate missing/revoked objectURL
      size: 4096,
    },
    {
      id: 'stock_img_3',
      name: 'broken-file.jpg',
      kind: 'image',
      mimeType: 'image/jpeg',
      url: 'blob:broken',
      size: 1024,
    },
  ];

  const storageLookups: string[] = [];
  const res = await ensureExportMediaReadinessGate({
    timings,
    mediaMap: preloadedMap,
    mediaItems,
    loadMediaBlobById: async (id) => {
      storageLookups.push(id);
      if (id === 'stock_vid_2') {
        return {
          blob: new Blob([new Uint8Array(64)], { type: 'video/mp4' }),
          mimeType: 'video/mp4',
          kind: 'video',
        };
      }
      return null;
    },
    decodeMediaItem: async (item) => {
      if (item.id === 'stock_img_3') return null;
      return {
        element: { readyState: 2, videoWidth: 1280, videoHeight: 720 } as unknown as HTMLVideoElement,
        kind: 'video',
        width: 1280,
        height: 720,
      };
    },
  });

  assert.deepEqual(res.alreadyReadyIds, ['stock_img_1']);
  assert.deepEqual(res.hydratedIds, ['stock_vid_2']);
  assert.deepEqual(res.failedIds, ['stock_img_3']);
  assert.ok(storageLookups.includes('stock_vid_2'));
  assert.ok(res.warningMessage && res.warningMessage.includes('broken-file.jpg'));
  for (const u of res.tempObjectUrls) {
    URL.revokeObjectURL(u);
  }
});

test('v1.0.77: pendingYouTubeSession preserves metadata across Editor round-trip and reopens review modal', () => {
  const pkg = makeDummyPackage();
  const pending = createPendingYouTubeSession({
    projectId: 'proj-zero-77',
    pkg,
    returnToYouTubeReview: true,
    thumbnailMode: 'library',
    selectedThumbnailMediaId: 'thumb_99',
  });

  assert.equal(pending.projectId, 'proj-zero-77');
  assert.equal(pending.returnToYouTubeReview, true);
  assert.equal(pending.visibility, 'scheduled');
  assert.equal(pending.categoryId, '28');
  assert.equal(pending.containsSyntheticMedia, true);
  assert.equal(pending.thumbnailMode, 'library');
  assert.equal(pending.selectedThumbnailMediaId, 'thumb_99');

  // Exiting Editor for same project MUST return to YouTube review
  assert.equal(
    shouldReturnToYouTubeReviewAfterEditorExit({ pending, activeProjectId: 'proj-zero-77' }),
    true
  );
  // Different project or cleared session MUST NOT hijack navigation
  assert.equal(
    shouldReturnToYouTubeReviewAfterEditorExit({ pending, activeProjectId: 'other-proj' }),
    false
  );
  assert.equal(
    shouldReturnToYouTubeReviewAfterEditorExit({ pending: null, activeProjectId: 'proj-zero-77' }),
    false
  );

  const refreshedDraft: YouTubePackageDraft = {
    ...pkg,
    title: 'Yeni Yenilenmiş Başlık',
    description: 'Yeni açıklama',
    tags: ['yeni'],
    chapters: [
      { startSec: 0, timestamp: '0:00', label: 'Giriş' },
      { startSec: 12, timestamp: '0:12', label: 'Güncel Sahne' },
    ],
    visibility: 'private',
    categoryId: '24',
    containsSyntheticMedia: false,
    pinnedCommentDraft: '',
    planB: undefined,
  };

  const merged = applyPendingYouTubeSessionToPackage(refreshedDraft, pending);
  assert.equal(merged.title, 'Deneme Video Başlığı');
  assert.equal(merged.visibility, 'scheduled');
  assert.equal(merged.categoryId, '28');
  assert.equal(merged.containsSyntheticMedia, true);
  assert.equal(merged.pinnedCommentDraft, 'Siz ne düşünüyorsunuz?');
  assert.equal(merged.planB?.backupTitle, 'B Planı Başlığı');
  assert.equal(merged.chapters.length, 2, 'Updated project chapters must be kept fresh');
});

test('v1.0.77: version files match 1.0.77 / versionCode 78 and preserve latest.json sha256', () => {
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
  const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
  const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
  const storage = readFileSync(resolve('src/storage/studioStorage.ts'), 'utf8');
  const logger = readFileSync(resolve('src/diagnostics/crashLogger.ts'), 'utf8');

  assert.equal(pkg.version, '1.0.82');
  assert.equal(pkg.versionCode, 83);
  assert.equal(latest.version, '1.0.82');
  assert.equal(latest.versionCode, 83);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.0.82+83/wero-studio-1.0.82-83.apk'
  );
  assert.equal(
    latest.sha256,
    '6b7a122600140ae70d8963adb75b943c60e6a992316642e5a05de9c2c6e0a4ec'
  );
  assert.match(gradle, /version:\s*'1\.0\.82',\s*versionCode:\s*83/);
  assert.match(storage, /'1\.0\.82'/);
  assert.match(logger, /'1\.0\.82'/);
  assert.match(logger, /:\s*83;/);
});
