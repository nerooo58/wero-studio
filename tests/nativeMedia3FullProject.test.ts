import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNativeProjectAudioPlan,
  resolveNativeTargetProfile,
} from '../src/engine/nativeProjectExport';
import {
  LOW_RAM_ANDROID_FALLBACK_NOTICE,
  isLowRamAndroidDevice,
  resolveJsFallbackPassPlan,
} from '../src/engine/exporter';
import { MediaItem, ProjectSettings } from '../src/types';
import { SpeechClip } from '../src/subtitles/types';
import {
  INTEGRITY_TIMEOUT_SKIPPED_MESSAGE,
  formatExportRouteBadge,
  resolveNextMedia3Fallback,
  runWithIntegrityTimeout,
  validateExportOutputIntegrity,
} from '../src/engine/exportReliability';

const BASE_SETTINGS: ProjectSettings = {
  format: '16:9',
  palette: {
    id: 'studio-dark',
    name: 'Studio',
    background: '#08090B',
    accent: '#06B6D4',
    card: '#13161C',
    text: '#F2F4F7',
    muted: '#94A3B8',
  },
  showWaveform: true,
  backgroundMotion: 'floatingShapes',
  masterAudioVolume: 0.9,
  masterAudioMuted: false,
  bgMusicMediaId: 'bg_music_1',
  bgMusicVolume: 0.4,
  bgMusicMuted: false,
  bgMusicLoop: true,
  bgMusicAutoDuck: true,
  bgMusicFadeInOut: true,
  exportResolution: '1080p',
  exportFps: 60,
};

describe('Native Media3 1080p60, Kademeli Fallback ve Hızlı Bütünlük Doğrulama', () => {
  it('Native Media3 2-3 GB RAM cihazlarda 1080p 60fps körü körüne düşürmez; yalnızca donanım yetersizse kademeli düşürür', () => {
    const lowRamUnknownHardware = resolveNativeTargetProfile({
      format: '16:9',
      requestedResolution: '1080p',
      requestedFps: 60,
      deviceCaps: { lowMemory: true, totalRamMb: 1980 },
      stamp: '2026-01-01-12-00-00',
    });

    assert.equal(lowRamUnknownHardware.lowRamCapped, false);
    assert.equal(lowRamUnknownHardware.actualResolution, '1080p');
    assert.equal(lowRamUnknownHardware.actualFps, 60);
    assert.equal(lowRamUnknownHardware.width, 1920);
    assert.equal(lowRamUnknownHardware.height, 1080);
    assert.equal(lowRamUnknownHardware.downgrade.downgraded, false);
    assert.equal(lowRamUnknownHardware.routeBadge, 'Yol: Media3 Native · 1080p 60fps');

    const no1080p60Hardware = resolveNativeTargetProfile({
      format: '16:9',
      requestedResolution: '1080p',
      requestedFps: 60,
      deviceCaps: {
        lowMemory: true,
        totalRamMb: 2048,
        hasHardwareH264: true,
        supports1080p60: false,
        supports1080p30: true,
      },
      stamp: '2026-01-01-12-00-00',
    });

    assert.equal(no1080p60Hardware.actualResolution, '1080p');
    assert.equal(no1080p60Hardware.actualFps, 30);
    assert.equal(no1080p60Hardware.downgrade.downgraded, true);
    assert.equal(no1080p60Hardware.downgrade.fileTag, '_1080p30');
    assert.ok(no1080p60Hardware.fileName.endsWith('_1080p30.mp4'));
    assert.ok(no1080p60Hardware.downgrade.notice?.includes('1080p 60 FPS desteklemiyor'));

    const no1080pHardware = resolveNativeTargetProfile({
      format: '9:16',
      requestedResolution: '1080p',
      requestedFps: 60,
      deviceCaps: {
        lowMemory: true,
        totalRamMb: 1980,
        hasHardwareH264: true,
        supports1080p60: false,
        supports1080p30: false,
      },
      stamp: '2026-01-01-12-00-00',
    });

    assert.equal(no1080pHardware.actualResolution, '720p');
    assert.equal(no1080pHardware.actualFps, 30);
    assert.equal(no1080pHardware.downgrade.downgraded, true);
    assert.equal(no1080pHardware.downgrade.fileTag, '_720p30');
    assert.ok(no1080pHardware.fileName.endsWith('_720p30.mp4'));
  });

  it('resolveNextMedia3Fallback zinciri ve aktif yol rozeti doğru çalışır', () => {
    assert.deepEqual(resolveNextMedia3Fallback('4k', 60), { resolution: '1080p', fps: 30 });
    assert.deepEqual(resolveNextMedia3Fallback('2k', 30), { resolution: '1080p', fps: 30 });
    assert.deepEqual(resolveNextMedia3Fallback('1080p', 60), { resolution: '1080p', fps: 30 });
    assert.deepEqual(resolveNextMedia3Fallback('1080p', 30), { resolution: '720p', fps: 30 });
    assert.equal(resolveNextMedia3Fallback('720p', 30), null);
    assert.equal(
      formatExportRouteBadge('Media3 Native', '1080p', 60),
      'Yol: Media3 Native · 1080p 60fps'
    );
  });

  it('10 sn bütünlük zaman aşımı videoyu silmez/kilitlemez ve Türkçe bildirim döndürür', async () => {
    const neverResolving = new Promise<string>(() => {});
    const outcome = await runWithIntegrityTimeout(neverResolving, { timeoutMs: 60 });
    assert.equal(outcome.status, 'timeout');
    if (outcome.status === 'timeout') {
      assert.equal(outcome.message, INTEGRITY_TIMEOUT_SKIPPED_MESSAGE);
    }

    const report = validateExportOutputIntegrity({
      fileExists: true,
      fileSizeBytes: 2048,
      expectedDurationMs: 12000,
      actualDurationMs: 0,
      skippedTimeout: true,
    });
    assert.equal(report.valid, true);
    assert.equal(report.skippedTimeout, true);
    assert.equal(report.reasonCode, 'timeout_skipped');
    assert.equal(report.message, INTEGRITY_TIMEOUT_SKIPPED_MESSAGE);
  });

  it('ses planını OfflineAudioContext olmadan saf metadata olarak hazırlar (konuşma + müzik ducking zarfı)', () => {
    const mediaItems: MediaItem[] = [
      {
        id: 'speech_1',
        name: 'seslendirme.m4a',
        kind: 'audio',
        mimeType: 'audio/mp4',
        url: 'content://media/external/audio/10',
        size: 512_000,
        duration: 8,
      },
      {
        id: 'bg_music_1',
        name: 'arka-fon.mp3',
        kind: 'audio',
        mimeType: 'audio/mpeg',
        url: 'content://media/external/audio/11',
        size: 1_500_000,
        duration: 24,
      },
    ];
    const speechClips: SpeechClip[] = [
      {
        id: 'clip_1',
        mediaId: 'speech_1',
        name: 'seslendirme.m4a',
        sourceStartSec: 0.5,
        timelineStartSec: 1,
        durationSec: 4,
        sourceDurationSec: 8,
        volume: 1.2,
        muted: false,
      },
    ];

    const plan = buildNativeProjectAudioPlan({
      settings: BASE_SETTINGS,
      speechClips,
      mediaItems,
      totalDurationSec: 12,
    });

    assert.equal(plan.usedOfflineAudioContext, false);
    assert.equal(plan.speechClips.length, 1);
    assert.equal(plan.speechClips[0].assetId, 'speech_1');
    assert.equal(plan.speechClips[0].sourceStartMs, 500);
    assert.equal(plan.speechClips[0].sourceEndMs, 4500);
    assert.equal(plan.speechClips[0].timelineStartMs, 1000);
    assert.ok(Math.abs(plan.speechClips[0].gain - 1.08) < 0.01);

    assert.ok(plan.bgMusic);
    assert.equal(plan.bgMusic?.assetId, 'bg_music_1');
    assert.equal(plan.bgMusic?.loop, true);
    assert.ok((plan.bgMusic?.envelopePoints.length ?? 0) >= 4);
    assert.deepEqual(plan.requiredAudioMediaIds.sort(), ['bg_music_1', 'speech_1']);

    // Muted bgMusic produces null bgMusic track and excludes music asset
    const mutedPlan = buildNativeProjectAudioPlan({
      settings: { ...BASE_SETTINGS, bgMusicMuted: true },
      speechClips,
      mediaItems,
      totalDurationSec: 12,
    });
    assert.equal(mutedPlan.bgMusic, null);
    assert.deepEqual(mutedPlan.requiredAudioMediaIds, ['speech_1']);
  });

  it('JS yedek motoru düşük RAM Android cihazda tek geçiş 720p/30fps + 44.1 kHz koruması uygular', () => {
    assert.equal(
      isLowRamAndroidDevice({
        userAgent: 'Mozilla/5.0 (Linux; Android 13; SM-T220)',
        deviceMemory: 2,
      }),
      true
    );
    assert.equal(
      isLowRamAndroidDevice({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)',
        deviceMemory: 8,
      }),
      false
    );
    assert.equal(
      isLowRamAndroidDevice({
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        deviceMemory: 2,
      }),
      false
    );

    const lowRamJsPlan = resolveJsFallbackPassPlan({
      requestedResolution: '1080p',
      requestedFps: 60,
      preferSoftwareOnly: false,
      lowRamAndroid: true,
    });
    assert.equal(lowRamJsPlan.singlePassOnly, true);
    assert.equal(lowRamJsPlan.effectiveResolution, '720p');
    assert.equal(lowRamJsPlan.effectiveFps, 30);
    assert.equal(lowRamJsPlan.maxAudioSampleRate, 44100);
    assert.equal(lowRamJsPlan.downgrade.downgraded, true);
    assert.equal(lowRamJsPlan.downgrade.fileTag, '_720p30');
    assert.ok(lowRamJsPlan.passNotice?.includes('2 GB RAM Android'));

    const sameResLowRam = resolveJsFallbackPassPlan({
      requestedResolution: '720p',
      requestedFps: 30,
      lowRamAndroid: true,
    });
    assert.equal(sameResLowRam.singlePassOnly, true);
    assert.equal(sameResLowRam.passNotice, LOW_RAM_ANDROID_FALLBACK_NOTICE);

    const desktopPlan = resolveJsFallbackPassPlan({
      requestedResolution: '1080p',
      requestedFps: 60,
      lowRamAndroid: false,
    });
    assert.equal(desktopPlan.singlePassOnly, false);
    assert.equal(desktopPlan.effectiveResolution, '1080p');
    assert.equal(desktopPlan.effectiveFps, 60);
    assert.equal(desktopPlan.maxAudioSampleRate, 48000);
  });
});
