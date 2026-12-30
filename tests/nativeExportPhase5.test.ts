import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPORT_ROUTE_LABELS,
  detectQualityDowngrade,
  formatActualExportFileName,
  orchestrateReliableExport,
  validateExportOutputIntegrity,
} from '../src/engine/exportReliability';

describe('exportReliability — Aşama 5 Güvenli Yedek, Bütünlük ve Sıfır Sessiz Düşürme', () => {
  it('kalite düşürmeyi tespit eder, Türkçe uyarı üretir ve dosya adına _720p30 etiketi ekler', () => {
    const unchanged = detectQualityDowngrade({
      requestedResolution: '1080p',
      requestedFps: 30,
      actualResolution: '1080p',
      actualFps: 30,
    });
    assert.equal(unchanged.downgraded, false);
    assert.equal(unchanged.fileTag, '');
    assert.equal(unchanged.notice, null);
    assert.equal(
      formatActualExportFileName('wero-video-9x16-1080p-30fps-2026.mp4', unchanged),
      'wero-video-9x16-1080p-30fps-2026.mp4'
    );

    const downgraded = detectQualityDowngrade({
      requestedResolution: '1080p',
      requestedFps: 60,
      actualResolution: '720p',
      actualFps: 30,
    });
    assert.equal(downgraded.downgraded, true);
    assert.equal(downgraded.resolutionDowngraded, true);
    assert.equal(downgraded.fpsDowngraded, true);
    assert.equal(downgraded.fileTag, '_720p30');
    assert.ok(downgraded.notice && downgraded.notice.includes('1080p 60 FPS'));
    assert.ok(downgraded.notice && downgraded.notice.includes('720p 30 FPS'));

    const tagged = formatActualExportFileName('wero-video-9x16-720p-30fps-2026.mp4', downgraded);
    assert.equal(tagged, 'wero-video-9x16-720p-30fps-2026_720p30.mp4');
    // Idempotent — never duplicates the tag
    assert.equal(formatActualExportFileName(tagged, downgraded), tagged);
  });

  it('çıktı MP4 bütünlük doğrulaması bozuk/eksik/sırasız/tutarsız dosyaları reddeder', () => {
    const valid = validateExportOutputIntegrity({
      fileExists: true,
      fileSizeBytes: 1_500_000,
      expectedDurationMs: 15_000,
      actualDurationMs: 15_250,
      timestampsMonotonic: true,
      playable: true,
    });
    assert.equal(valid.valid, true);
    assert.equal(valid.reasonCode, 'ok');

    const emptyFile = validateExportOutputIntegrity({
      fileExists: true,
      fileSizeBytes: 0,
      expectedDurationMs: 10_000,
      actualDurationMs: 10_000,
    });
    assert.equal(emptyFile.valid, false);
    assert.equal(emptyFile.reasonCode, 'file_missing_or_empty');

    const unplayable = validateExportOutputIntegrity({
      fileExists: true,
      fileSizeBytes: 250_000,
      expectedDurationMs: 10_000,
      actualDurationMs: 10_000,
      playable: false,
    });
    assert.equal(unplayable.valid, false);
    assert.equal(unplayable.reasonCode, 'not_playable');

    const nonMonotonic = validateExportOutputIntegrity({
      fileExists: true,
      fileSizeBytes: 250_000,
      expectedDurationMs: 10_000,
      actualDurationMs: 10_000,
      timestampsMonotonic: false,
      playable: true,
    });
    assert.equal(nonMonotonic.valid, false);
    assert.equal(nonMonotonic.reasonCode, 'timestamps_non_monotonic');

    const badDuration = validateExportOutputIntegrity({
      fileExists: true,
      fileSizeBytes: 500_000,
      expectedDurationMs: 20_000,
      actualDurationMs: 4_000,
      timestampsMonotonic: true,
      playable: true,
    });
    assert.equal(badDuration.valid, false);
    assert.equal(badDuration.reasonCode, 'duration_mismatch');
  });

  it('native başarı durumunda doğru rozet döndürür; hata veya bütünlük hatasında sessizce çökmeden JS yedeğe geçer', async () => {
    const routesSeen: string[] = [];

    const transmuxSuccess = await orchestrateReliableExport({
      shouldTryNative: true,
      preferredNativeRoute: 'transmux',
      tryNative: async () => ({ size: 1_000_000, durationMs: 10_000, usedTransmux: true }),
      detectNativeRoute: (r) => (r.usedTransmux ? 'transmux' : 'media3_native'),
      validateNativeResult: (r) =>
        validateExportOutputIntegrity({
          fileSizeBytes: r.size,
          expectedDurationMs: 10_000,
          actualDurationMs: r.durationMs,
          playable: true,
          timestampsMonotonic: true,
        }),
      mapNativeResult: (r) => ({ tag: 'native', bytes: r.size }),
      runJsFallback: async () => ({ tag: 'js', bytes: 500_000 }),
      onRouteSelected: (route) => routesSeen.push(route),
    });
    assert.equal(transmuxSuccess.route, 'transmux');
    assert.equal(transmuxSuccess.routeLabel, EXPORT_ROUTE_LABELS.transmux);
    assert.equal(transmuxSuccess.fallbackUsed, false);
    assert.equal(transmuxSuccess.result.tag, 'native');

    const errorFallback = await orchestrateReliableExport({
      shouldTryNative: true,
      tryNative: async () => {
        throw new Error('codec_init_failed');
      },
      mapNativeResult: () => ({ tag: 'native' }),
      runJsFallback: async (reason) => ({ tag: 'js', reason }),
      onRouteSelected: (route) => routesSeen.push(route),
    });
    assert.equal(errorFallback.route, 'js_fallback');
    assert.equal(errorFallback.routeLabel, 'JS Yedek');
    assert.equal(errorFallback.fallbackUsed, true);
    assert.ok(errorFallback.fallbackReason?.includes('codec_init_failed'));
    assert.equal(errorFallback.result.tag, 'js');

    const corruptFallback = await orchestrateReliableExport({
      shouldTryNative: true,
      tryNative: async () => ({ size: 10_000, durationMs: 1000 }),
      validateNativeResult: (r) =>
        validateExportOutputIntegrity({
          fileSizeBytes: r.size,
          expectedDurationMs: 10_000,
          actualDurationMs: r.durationMs,
          playable: true,
          timestampsMonotonic: true,
        }),
      mapNativeResult: () => ({ tag: 'native' }),
      runJsFallback: async () => ({ tag: 'js_recovered' }),
    });
    assert.equal(corruptFallback.route, 'js_fallback');
    assert.equal(corruptFallback.fallbackUsed, true);
    assert.equal(corruptFallback.integrityReport?.valid, false);
    assert.equal(corruptFallback.result.tag, 'js_recovered');

    assert.deepEqual(routesSeen, ['transmux', 'js_fallback']);
  });
});
