import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  STALE_VIDEO_NOTICE,
  canReuseExportedVideo,
  canTransitionYouTubeSession,
  closeYouTubeReviewModalOnly,
  createInitialYouTubeSession,
  invalidateYouTubeSessionExport,
  isYouTubeSessionBusy,
  transitionYouTubeSession,
} from '../src/youtube/session';
import { buildLocalYouTubePackageDraft } from '../src/youtube/packager';
import { YouTubeUploadResult } from '../src/youtube/types';

function makePkg(title = 'Test Başlık') {
  return buildLocalYouTubePackageDraft({
    scenes: [],
    projectName: title,
  });
}

function makeExportedInfo(nativeUri = 'file:///tmp/wero.mp4') {
  return {
    previewUrl: 'blob:test-preview',
    fileName: 'wero.mp4',
    mimeType: 'video/mp4',
    sizeBytes: 1024 * 1024,
    nativeUri,
    integrityValid: true,
    integrityMessage: 'OK',
  };
}

function makeUploadResult(): YouTubeUploadResult {
  return {
    videoId: 'yt-123',
    videoUrl: 'https://youtu.be/yt-123',
    studioUrl: 'https://studio.youtube.com/video/yt-123/edit',
    privacyStatus: 'private',
    thumbnailUploaded: true,
  };
}

describe('YouTube oturum durum makinesi', () => {
  it('geçerli durum geçişlerini uygular: idle → exporting → exported → uploading → done', () => {
    let state = createInitialYouTubeSession(makePkg());
    assert.equal(state.status, 'idle');
    assert.equal(isYouTubeSessionBusy(state), false);
    assert.equal(canReuseExportedVideo(state), false);

    const started = transitionYouTubeSession(state, { type: 'START_EXPORT' });
    assert.equal(started.changed, true);
    state = started.state;
    assert.equal(state.status, 'exporting');
    assert.equal(isYouTubeSessionBusy(state), true);

    const progressed = transitionYouTubeSession(state, { type: 'EXPORT_PROGRESS', percent: 48 });
    assert.equal(progressed.changed, true);
    assert.equal(progressed.state.uploadProgress.percent, 48);
    state = progressed.state;

    const verifying = transitionYouTubeSession(state, {
      type: 'EXPORT_VERIFYING',
      totalBytes: 1024 * 1024,
    });
    assert.equal(verifying.changed, true);
    assert.equal(verifying.state.uploadProgress.phase, 'verifying');
    state = verifying.state;

    const exported = transitionYouTubeSession(state, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo(),
      integrity: { valid: true, message: 'OK' },
    });
    assert.equal(exported.changed, true);
    state = exported.state;
    assert.equal(state.status, 'exported');
    assert.equal(canReuseExportedVideo(state), true);

    const uploading = transitionYouTubeSession(state, { type: 'START_UPLOAD' });
    assert.equal(uploading.changed, true);
    state = uploading.state;
    assert.equal(state.status, 'uploading');
    assert.equal(isYouTubeSessionBusy(state), true);

    const done = transitionYouTubeSession(state, {
      type: 'UPLOAD_SUCCEEDED',
      result: makeUploadResult(),
      totalBytes: 1024 * 1024,
    });
    assert.equal(done.changed, true);
    state = done.state;
    assert.equal(state.status, 'done');
    assert.equal(state.uploadResult?.videoId, 'yt-123');
    assert.equal(state.uploadProgress.percent, 100);
    assert.equal(isYouTubeSessionBusy(state), false);
  });

  it('geçerli iptal, stale yeniden export ve hata kurtarma geçişlerine izin verir', () => {
    const initial = createInitialYouTubeSession(makePkg());

    const exporting = transitionYouTubeSession(initial, { type: 'START_EXPORT' }).state;
    const cancelledFromExport = transitionYouTubeSession(exporting, { type: 'CANCEL' });
    assert.equal(cancelledFromExport.changed, true);
    assert.equal(cancelledFromExport.state.status, 'cancelled');
    assert.equal(cancelledFromExport.state.abortRequested, true);

    const restarted = transitionYouTubeSession(cancelledFromExport.state, { type: 'START_EXPORT' }).state;
    const exported = transitionYouTubeSession(restarted, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo(),
      integrity: { valid: true, message: 'OK' },
    }).state;

    const stale = invalidateYouTubeSessionExport(exported, 'video');
    assert.equal(stale.status, 'export_stale');
    assert.equal(stale.staleNotice, STALE_VIDEO_NOTICE);
    assert.equal(canReuseExportedVideo(stale), false);

    const reExporting = transitionYouTubeSession(stale, { type: 'START_EXPORT' });
    assert.equal(reExporting.changed, true);
    assert.equal(reExporting.state.status, 'exporting');
    assert.equal(reExporting.state.staleNotice, null);

    const failed = transitionYouTubeSession(reExporting.state, {
      type: 'FAIL',
      error: 'Ağ hatası',
    });
    assert.equal(failed.changed, true);
    assert.equal(failed.state.status, 'error');

    const retry = transitionYouTubeSession(failed.state, { type: 'START_EXPORT' });
    assert.equal(retry.changed, true);
    assert.equal(retry.state.status, 'exporting');

    const uploading = transitionYouTubeSession(
      transitionYouTubeSession(retry.state, {
        type: 'EXPORT_SUCCEEDED',
        exportedInfo: makeExportedInfo(),
        integrity: { valid: true, message: 'OK' },
      }).state,
      { type: 'START_UPLOAD' }
    ).state;

    const cancelledFromUpload = transitionYouTubeSession(uploading, { type: 'CANCEL' });
    assert.equal(cancelledFromUpload.changed, true);
    assert.equal(cancelledFromUpload.state.status, 'cancelled');
    assert.equal(cancelledFromUpload.state.abortRequested, true);
  });

  it('geçersiz durum geçişlerini reddeder ve mevcut durumu bozmaz', () => {
    const idle = createInitialYouTubeSession(makePkg());
    assert.equal(canTransitionYouTubeSession('idle', 'uploading'), false);
    assert.equal(canTransitionYouTubeSession('idle', 'done'), false);

    const badUpload = transitionYouTubeSession(idle, { type: 'START_UPLOAD' });
    assert.equal(badUpload.changed, false);
    assert.equal(badUpload.state, idle);
    assert.ok(badUpload.rejectedReason);

    const badDone = transitionYouTubeSession(idle, {
      type: 'UPLOAD_SUCCEEDED',
      result: makeUploadResult(),
      totalBytes: 100,
    });
    assert.equal(badDone.changed, false);
    assert.equal(badDone.state, idle);

    const exporting = transitionYouTubeSession(idle, { type: 'START_EXPORT' }).state;
    const exported = transitionYouTubeSession(exporting, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo(),
      integrity: { valid: true, message: 'OK' },
    }).state;
    const stale = invalidateYouTubeSessionExport(exported, 'video');

    const badUploadFromStale = transitionYouTubeSession(stale, { type: 'START_UPLOAD' });
    assert.equal(badUploadFromStale.changed, false);
    assert.equal(badUploadFromStale.state.status, 'export_stale');

    const cancelled = transitionYouTubeSession(exporting, { type: 'CANCEL' }).state;
    const badExported = transitionYouTubeSession(cancelled, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo(),
      integrity: { valid: true, message: 'OK' },
    });
    assert.equal(badExported.changed, false);
    assert.equal(badExported.state.status, 'cancelled');

    const badDoneFromCancelled = transitionYouTubeSession(cancelled, {
      type: 'UPLOAD_SUCCEEDED',
      result: makeUploadResult(),
      totalBytes: 100,
    });
    assert.equal(badDoneFromCancelled.changed, false);
    assert.equal(badDoneFromCancelled.state.status, 'cancelled');
  });

  it('modal kapatma işlemi aktif export/yüklemeyi durdurmaz; yalnızca açık iptal durdurur', () => {
    const initial = createInitialYouTubeSession(makePkg());
    const exporting = transitionYouTubeSession(initial, { type: 'START_EXPORT' }).state;

    const afterCloseDuringExport = closeYouTubeReviewModalOnly(exporting);
    assert.equal(afterCloseDuringExport, exporting);
    assert.equal(afterCloseDuringExport.status, 'exporting');
    assert.equal(afterCloseDuringExport.abortRequested, false);

    const exported = transitionYouTubeSession(exporting, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo(),
      integrity: { valid: true, message: 'OK' },
    }).state;
    const uploading = transitionYouTubeSession(exported, { type: 'START_UPLOAD' }).state;

    const afterCloseDuringUpload = closeYouTubeReviewModalOnly(uploading);
    assert.equal(afterCloseDuringUpload, uploading);
    assert.equal(afterCloseDuringUpload.status, 'uploading');
    assert.equal(afterCloseDuringUpload.abortRequested, false);

    const explicitlyCancelled = transitionYouTubeSession(afterCloseDuringUpload, {
      type: 'CANCEL',
    });
    assert.equal(explicitlyCancelled.changed, true);
    assert.equal(explicitlyCancelled.state.status, 'cancelled');
    assert.equal(explicitlyCancelled.state.abortRequested, true);
  });

  it('video değişikliği exportu stale yapar, yalnızca kapak değişikliği exportu korur', () => {
    const initial = createInitialYouTubeSession(makePkg());
    const exporting = transitionYouTubeSession(initial, { type: 'START_EXPORT' }).state;
    const exported = transitionYouTubeSession(exporting, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo('file:///tmp/valid.mp4'),
      integrity: { valid: true, message: 'Doğrulandı' },
    }).state;

    const afterThumbEdit = invalidateYouTubeSessionExport(exported, 'thumbnail');
    assert.equal(afterThumbEdit, exported);
    assert.equal(afterThumbEdit.status, 'exported');
    assert.equal(afterThumbEdit.exportedInfo.nativeUri, 'file:///tmp/valid.mp4');
    assert.equal(afterThumbEdit.exportedInfo.integrityValid, true);
    assert.equal(canReuseExportedVideo(afterThumbEdit), true);

    const afterVideoEdit = invalidateYouTubeSessionExport(afterThumbEdit, 'video');
    assert.equal(afterVideoEdit.status, 'export_stale');
    assert.equal(afterVideoEdit.staleNotice, 'Video değişti, yeniden hazırlanacak');
    assert.equal(afterVideoEdit.exportedInfo.integrityValid, null);
    assert.equal(afterVideoEdit.exportedInfo.nativeUri, null);
    assert.equal(canReuseExportedVideo(afterVideoEdit), false);

    // Done oturumu da video değişince stale olur
    const uploading = transitionYouTubeSession(exported, { type: 'START_UPLOAD' }).state;
    const done = transitionYouTubeSession(uploading, {
      type: 'UPLOAD_SUCCEEDED',
      result: makeUploadResult(),
      totalBytes: 1024 * 1024,
    }).state;
    const doneAfterThumb = invalidateYouTubeSessionExport(done, 'thumbnail');
    assert.equal(doneAfterThumb.status, 'done');
    const doneAfterVideo = invalidateYouTubeSessionExport(done, 'video');
    assert.equal(doneAfterVideo.status, 'export_stale');
    assert.equal(doneAfterVideo.staleNotice, 'Video değişti, yeniden hazırlanacak');
  });

  it('exported durumu olmadan (error, cancelled, exporting, uploading, done, export_stale, idle) uploading reddedilir ve uploading sırasında export yeniden başlamaz', () => {
    const initial = createInitialYouTubeSession(makePkg());
    const exporting = transitionYouTubeSession(initial, { type: 'START_EXPORT' }).state;
    const exported = transitionYouTubeSession(exporting, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: makeExportedInfo(),
      integrity: { valid: true, message: 'OK' },
    }).state;
    const stale = invalidateYouTubeSessionExport(exported, 'video');
    const cancelled = transitionYouTubeSession(exporting, { type: 'CANCEL' }).state;
    const errored = transitionYouTubeSession(exporting, { type: 'FAIL', error: 'Hata' }).state;
    const uploading = transitionYouTubeSession(exported, { type: 'START_UPLOAD' }).state;
    const done = transitionYouTubeSession(uploading, {
      type: 'UPLOAD_SUCCEEDED',
      result: makeUploadResult(),
      totalBytes: 1024 * 1024,
    }).state;

    for (const s of [initial, exporting, stale, cancelled, errored, uploading, done]) {
      assert.equal(canTransitionYouTubeSession(s.status, 'uploading'), s.status === 'uploading');
      const res = transitionYouTubeSession(s, { type: 'START_UPLOAD' });
      assert.equal(res.changed, false);
      assert.equal(res.state, s);
    }

    // exporting sırasında safety brake -> error durumundan uploading başlatılamaz
    const integrityBrake = transitionYouTubeSession(exporting, {
      type: 'SAFETY_BRAKE',
      reason: 'Bütünlük başarısız',
      exportedInfo: {
        ...makeExportedInfo(),
        integrityValid: false,
        integrityMessage: 'Bozuk',
      },
      integrity: { valid: false, message: 'Bozuk' },
    });
    assert.equal(integrityBrake.state.status, 'error');
    const uploadAfterBrake = transitionYouTubeSession(integrityBrake.state, {
      type: 'START_UPLOAD',
    });
    assert.equal(uploadAfterBrake.changed, false);

    // uploading durumunda export yeniden başlatılamaz
    const restartDuringUpload = transitionYouTubeSession(uploading, { type: 'START_EXPORT' });
    assert.equal(restartDuringUpload.changed, false);
    assert.equal(restartDuringUpload.state.status, 'uploading');
  });
});
