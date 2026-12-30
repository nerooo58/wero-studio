import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  createInitialYouTubeSession,
  transitionYouTubeSession,
} from '../src/youtube/session.ts';
import {
  YOUTUBE_AUTH_TIMEOUT_MS,
  runWithTimeout,
  verifyExportedVideoForYouTube,
} from '../src/youtube/youtubeService.ts';
import {
  clearDiagnosticBufferForTest,
  getDiagnosticBufferLines,
} from '../src/diagnostics/crashLogger.ts';

describe('Wero Studio v1.0.60 YouTube yükleme öncesi kilit düzeltmesi', () => {
  it('EXPORT_SUCCEEDED eski bütünlük doğrulama metnini temizler ve START_UPLOAD Türkçe oturum etiketini yazar', () => {
    let state = createInitialYouTubeSession({
      title: 'Test Video',
      titleSuggestions: ['Test Video'],
      description: 'Test açıklama',
      tags: ['test'],
      visibility: 'private',
      scheduledLocalIso: '',
      chapters: [],
      source: 'local',
    });

    const started = transitionYouTubeSession(state, {
      type: 'START_EXPORT',
      message: 'MP4 hazırlanıyor...',
    });
    state = started.state;

    const verifying = transitionYouTubeSession(state, {
      type: 'EXPORT_VERIFYING',
      totalBytes: 88 * 1024 * 1024,
      message: 'Hızlı bütünlük doğrulaması (en fazla 10 sn)',
    });
    state = verifying.state;
    assert.match(state.uploadProgress.message, /Hızlı bütünlük doğrulaması/);

    const succeeded = transitionYouTubeSession(state, {
      type: 'EXPORT_SUCCEEDED',
      exportedInfo: {
        previewUrl: 'content://media/external/video/media/99',
        fileName: 'wero-test.mp4',
        mimeType: 'video/mp4',
        sizeBytes: 88 * 1024 * 1024,
        nativeUri: 'content://media/external/video/media/99',
        integrityValid: true,
        integrityMessage: 'Hazır',
        exportRoute: 'media3_native',
      },
      integrity: { valid: true, message: 'Hazır' },
    });
    state = succeeded.state;
    assert.equal(state.status, 'exported');
    assert.equal(state.uploadProgress.phase, 'idle');
    assert.equal(state.uploadProgress.message, '');

    const uploadStarted = transitionYouTubeSession(state, {
      type: 'START_UPLOAD',
      totalBytes: 88 * 1024 * 1024,
    });
    state = uploadStarted.state;
    assert.equal(state.status, 'uploading');
    assert.equal(state.uploadProgress.phase, 'initializing');
    assert.equal(state.uploadProgress.message, 'Oturum ve kanal yetkisi kontrol ediliyor...');
  });

  it('tamamlanmış media3_native çıktıda ağır bütünlük taramasını atlar (< 50 ms) ve [YouTubeUpload] loglar', async () => {
    clearDiagnosticBufferForTest();
    const startedAt = Date.now();
    const res = await verifyExportedVideoForYouTube({
      nativeUri: 'content://media/external/video/media/42',
      fileSizeBytes: 88 * 1024 * 1024,
      expectedDurationSec: 120,
      exportRoute: 'media3_native',
    });
    const elapsedMs = Date.now() - startedAt;

    assert.equal(res.valid, true);
    assert.equal(res.fastPathSkipped, true);
    assert.equal(res.fileSizeBytes, 88 * 1024 * 1024);
    assert.ok(elapsedMs < 50, `Hızlı kontrol 50 ms altında olmalı (gerçek: ${elapsedMs} ms)`);

    const lines = getDiagnosticBufferLines();
    assert.ok(
      lines.some((l) => l.includes('[YouTubeUpload]') && l.includes('yeniden taranmadı')),
      'Teşhis logunda [YouTubeUpload] hızlı kontrol kaydı olmalı'
    );
  });

  it('runWithTimeout asılı kalan oturum/token çağrısını kesin olarak zaman aşımına uğratır', async () => {
    assert.equal(YOUTUBE_AUTH_TIMEOUT_MS, 15_000);

    await assert.rejects(
      () =>
        runWithTimeout(
          new Promise<string>(() => {
            // never resolves
          }),
          60,
          'Zaman aşımı testi'
        ),
      /Zaman aşımı testi/
    );

    const ok = await runWithTimeout(Promise.resolve('bagli'), 500, 'Hata olmamalı');
    assert.equal(ok, 'bagli');
  });

  it('sürüm 1.0.60 / versionCode 61 güncellenmiştir ve latest.json sha256 korunmuştur', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf-8'));
    const latest = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'latest.json'), 'utf-8'));
    const gradle = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle'), 'utf-8');

    assert.equal(pkg.version, '1.0.60');
    assert.equal(pkg.versionCode, 61);
    assert.equal(latest.version, '1.0.60');
    assert.equal(latest.versionCode, 61);
    assert.equal(
      latest.sha256,
      'e74725692df4c1ee384d9b48a4ede94ad952dc878bf9d437afacde9d02ed0e94'
    );
    assert.match(gradle, /version:\s*'1\.0\.60',\s*versionCode:\s*61/);
  });
});
