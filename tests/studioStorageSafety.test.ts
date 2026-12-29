import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkStorageSpaceForBlob,
  formatStorageErrorMessage,
  getShortStorageFailureReason,
  saveMediaRecord,
} from '../src/storage/studioStorage';

describe('studioStorage — Büyük Dosya Güvenliği ve Hata Mesajları', () => {
  it('QuotaExceededError, bellek sınırı ve bilinmeyen hataları Türkçe sebep ve oturum güvencesiyle formatlar', () => {
    const quotaMsg = formatStorageErrorMessage(
      Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' }),
      'buyuk_video.mp4'
    );
    assert.match(quotaMsg, /buyuk_video\.mp4/);
    assert.match(quotaMsg, /depolama alanı dolu/i);
    assert.match(quotaMsg, /oturum/i);

    const memErr = Object.assign(new Error('Blob size limit exceeded memory'), { name: 'RangeError' });
    assert.equal(getShortStorageFailureReason(memErr), 'cihaz belleği sınırı');
    const memMsg = formatStorageErrorMessage(memErr, '4k_kayit.mp4');
    assert.match(memMsg, /cihaz belleği/i);
    assert.match(memMsg, /oturum/i);

    assert.equal(getShortStorageFailureReason(new Error('Unexpected failure')), 'bilinmeyen hata');
  });

  it('kritik düşük boş alanda navigator.storage.estimate ile yazmadan önce güvenli şekilde engeller', async () => {
    const originalNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: {
        storage: {
          estimate: async () => ({
            quota: 500 * 1024 * 1024,
            usage: 450 * 1024 * 1024,
          }),
        },
      },
    });

    try {
      const largeCheck = await checkStorageSpaceForBlob(180 * 1024 * 1024);
      assert.equal(largeCheck.ok, false);
      assert.equal(largeCheck.reason, 'depolama dolu');

      await assert.rejects(
        () =>
          saveMediaRecord({
            id: 'vid_test_big',
            name: 'devlog_1080p60.mp4',
            kind: 'video',
            mimeType: 'video/mp4',
            size: 180 * 1024 * 1024,
            blob: new Blob(['test'], { type: 'video/mp4' }),
            createdAt: Date.now(),
          }),
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.equal(err.name, 'QuotaExceededError');
          assert.match(err.message, /depolama alanı dolu/i);
          assert.match(err.message, /oturum/i);
          return true;
        }
      );
    } finally {
      if (originalNav) {
        Object.defineProperty(globalThis, 'navigator', originalNav);
      } else {
        delete (globalThis as { navigator?: unknown }).navigator;
      }
    }
  });
});
