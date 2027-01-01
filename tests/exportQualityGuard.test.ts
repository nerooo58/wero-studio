import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ExportQualityMeasurements,
  createUnavailableQualityReport,
  evaluateExportQuality,
} from '../src/engine/exportQualityGuard';

function makeHealthyMeasurements(
  overrides?: Partial<ExportQualityMeasurements>
): ExportQualityMeasurements {
  return {
    targetDurationSec: 30,
    hasExpectedAudio: true,
    video: {
      actualDurationSec: 30.2,
      sampleIntervalSec: 1,
      sampledFrameCount: 30,
      blackFrameCount: 1, // %3.3 <= %20
      maxFrozenDurationSec: 1, // <= 3 sn
    },
    audio: {
      durationSec: 30.2,
      sampleRate: 48000,
      totalSamples: 1_449_600,
      totalWindows: 302,
      silentWindows: 20, // %6.6 <= %30
      clippedSamples: 100, // %0.007 <= %0.1
      approxRmsDbfs: -15.5, // |-15.5 - (-16)| = 0.5 <= 6 dB
    },
    ...overrides,
  };
}

function getCheck(report: ReturnType<typeof evaluateExportQuality>, id: string) {
  const found = report.checks.find((c) => c.id === id);
  assert.ok(found, `Check "${id}" bulunamadı`);
  return found;
}

describe('exportQualityGuard — saf değerlendirme fonksiyonu', () => {
  it('sağlıklı ölçümlerde level ok döner ve tüm kontroller geçer', () => {
    const report = evaluateExportQuality(makeHealthyMeasurements());
    assert.equal(report.status, 'checked');
    assert.equal(report.level, 'ok');
    assert.equal(report.checks.length, 6);
    for (const check of report.checks) {
      assert.equal(check.level, 'ok', `${check.id} ok olmalıydı: ${check.message}`);
    }
    const loudness = getCheck(report, 'audio_loudness');
    assert.match(loudness.message, /yaklaşık/i);
  });

  it('süre sapması %5 veya 0.5 sn toleransını aştığında warn döner', () => {
    // Uzun video: %5 = 2.0 sn tolerans -> 2.4 sn sapma warn
    const longWarn = evaluateExportQuality(
      makeHealthyMeasurements({
        targetDurationSec: 40,
        video: {
          actualDurationSec: 42.4,
          sampleIntervalSec: 1,
          sampledFrameCount: 40,
          blackFrameCount: 0,
          maxFrozenDurationSec: 0,
        },
      })
    );
    assert.equal(longWarn.level, 'warn');
    assert.equal(getCheck(longWarn, 'duration').level, 'warn');

    // Kısa video: %5 = 0.25 sn ama minimum tolerans 0.5 sn -> 0.4 sn sapma ok
    const shortOk = evaluateExportQuality(
      makeHealthyMeasurements({
        targetDurationSec: 5,
        video: {
          actualDurationSec: 5.4,
          sampleIntervalSec: 1,
          sampledFrameCount: 5,
          blackFrameCount: 0,
          maxFrozenDurationSec: 0,
        },
      })
    );
    assert.equal(getCheck(shortOk, 'duration').level, 'ok');

    // Kısa video: 0.7 sn sapma > 0.5 sn -> warn
    const shortWarn = evaluateExportQuality(
      makeHealthyMeasurements({
        targetDurationSec: 5,
        video: {
          actualDurationSec: 5.7,
          sampleIntervalSec: 1,
          sampledFrameCount: 5,
          blackFrameCount: 0,
          maxFrozenDurationSec: 0,
        },
      })
    );
    assert.equal(getCheck(shortWarn, 'duration').level, 'warn');
  });

  it('siyah kare oranı %20 eşiğini geçtiğinde warn döner', () => {
    const okAtBoundary = evaluateExportQuality(
      makeHealthyMeasurements({
        video: {
          actualDurationSec: 30,
          sampleIntervalSec: 1,
          sampledFrameCount: 20,
          blackFrameCount: 4, // tam %20
          maxFrozenDurationSec: 0,
        },
      })
    );
    assert.equal(getCheck(okAtBoundary, 'black_frames').level, 'ok');

    const warnAbove = evaluateExportQuality(
      makeHealthyMeasurements({
        video: {
          actualDurationSec: 30,
          sampleIntervalSec: 1,
          sampledFrameCount: 20,
          blackFrameCount: 5, // %25 > %20
          maxFrozenDurationSec: 0,
        },
      })
    );
    assert.equal(warnAbove.level, 'warn');
    assert.equal(getCheck(warnAbove, 'black_frames').level, 'warn');
  });

  it('donmuş görüntü bölgesi 3 saniyeyi geçtiğinde warn döner', () => {
    const okAtThree = evaluateExportQuality(
      makeHealthyMeasurements({
        video: {
          actualDurationSec: 30,
          sampleIntervalSec: 1,
          sampledFrameCount: 30,
          blackFrameCount: 0,
          maxFrozenDurationSec: 3,
        },
      })
    );
    assert.equal(getCheck(okAtThree, 'frozen_frames').level, 'ok');

    const warnOverThree = evaluateExportQuality(
      makeHealthyMeasurements({
        video: {
          actualDurationSec: 30,
          sampleIntervalSec: 1,
          sampledFrameCount: 30,
          blackFrameCount: 0,
          maxFrozenDurationSec: 4,
        },
      })
    );
    assert.equal(warnOverThree.level, 'warn');
    assert.equal(getCheck(warnOverThree, 'frozen_frames').level, 'warn');
  });

  it('ses sessizliği %30 eşiğini geçtiğinde warn döner', () => {
    const okSilence = evaluateExportQuality(
      makeHealthyMeasurements({
        audio: {
          durationSec: 30,
          sampleRate: 48000,
          totalSamples: 1_440_000,
          totalWindows: 100,
          silentWindows: 30, // tam %30
          clippedSamples: 0,
          approxRmsDbfs: -16,
        },
      })
    );
    assert.equal(getCheck(okSilence, 'audio_silence').level, 'ok');

    const warnSilence = evaluateExportQuality(
      makeHealthyMeasurements({
        audio: {
          durationSec: 30,
          sampleRate: 48000,
          totalSamples: 1_440_000,
          totalWindows: 100,
          silentWindows: 35, // %35 > %30
          clippedSamples: 0,
          approxRmsDbfs: -16,
        },
      })
    );
    assert.equal(warnSilence.level, 'warn');
    assert.equal(getCheck(warnSilence, 'audio_silence').level, 'warn');
  });

  it('clipping oranı %0.1 eşiğini geçtiğinde warn döner', () => {
    const warnClip = evaluateExportQuality(
      makeHealthyMeasurements({
        audio: {
          durationSec: 30,
          sampleRate: 48000,
          totalSamples: 100_000,
          totalWindows: 300,
          silentWindows: 0,
          clippedSamples: 250, // %0.25 > %0.1
          approxRmsDbfs: -14,
        },
      })
    );
    assert.equal(warnClip.level, 'warn');
    assert.equal(getCheck(warnClip, 'audio_clipping').level, 'warn');
  });

  it('yaklaşık RMS dBFS seviyesi hedeften 6 dB fazla saptığında warn döner ve yaklaşık etiketini içerir', () => {
    const quietWarn = evaluateExportQuality(
      makeHealthyMeasurements({
        audio: {
          durationSec: 30,
          sampleRate: 48000,
          totalSamples: 1_440_000,
          totalWindows: 300,
          silentWindows: 10,
          clippedSamples: 0,
          approxRmsDbfs: -25.4, // | -25.4 - (-16) | = 9.4 dB > 6 dB
        },
      })
    );
    const check = getCheck(quietWarn, 'audio_loudness');
    assert.equal(quietWarn.level, 'warn');
    assert.equal(check.level, 'warn');
    assert.match(check.message, /yaklaşık/i);
  });

  it('ses verisi yoksa hata fırlatmaz ve kontrol yapılamadı raporu üretilebilir', () => {
    const noAudio = evaluateExportQuality(
      makeHealthyMeasurements({
        hasExpectedAudio: false,
        audio: null,
      })
    );
    assert.equal(noAudio.status, 'checked');
    assert.equal(noAudio.level, 'ok');
    assert.match(getCheck(noAudio, 'audio_silence').message, /ses/i);

    const unavailable = createUnavailableQualityReport('Tarayıcı desteklemiyor');
    assert.equal(unavailable.status, 'unavailable');
    assert.match(unavailable.summary, /yapılamadı/i);
  });
});
