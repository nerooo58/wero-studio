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

describe('Native Media3 Tam Proje Dışa Aktarma & 2 GB RAM Koruması', () => {
  it('2 GB RAM cihazlarda çözünürlüğü 720p/30fps ile sınırlar, dosya adına _720p30 ekler ve açık bildirim üretir', () => {
    const lowRamProfile = resolveNativeTargetProfile({
      format: '16:9',
      requestedResolution: '1080p',
      requestedFps: 60,
      deviceCaps: { lowMemory: true, totalRamMb: 1980 },
      stamp: '2026-01-01-12-00-00',
    });

    assert.equal(lowRamProfile.lowRamCapped, true);
    assert.equal(lowRamProfile.actualResolution, '720p');
    assert.equal(lowRamProfile.actualFps, 30);
    assert.equal(lowRamProfile.width, 1280);
    assert.equal(lowRamProfile.height, 720);
    assert.equal(lowRamProfile.downgrade.downgraded, true);
    assert.equal(lowRamProfile.downgrade.fileTag, '_720p30');
    assert.ok(lowRamProfile.fileName.endsWith('_720p30.mp4'));
    assert.ok(lowRamProfile.downgrade.notice?.includes('2 GB RAM'));

    const highRamProfile = resolveNativeTargetProfile({
      format: '9:16',
      requestedResolution: '1080p',
      requestedFps: 60,
      deviceCaps: { lowMemory: false, totalRamMb: 8192 },
      stamp: '2026-01-01-12-00-00',
    });

    assert.equal(highRamProfile.lowRamCapped, false);
    assert.equal(highRamProfile.actualResolution, '1080p');
    assert.equal(highRamProfile.actualFps, 60);
    assert.equal(highRamProfile.width, 1080);
    assert.equal(highRamProfile.height, 1920);
    assert.equal(highRamProfile.downgrade.downgraded, false);
    assert.equal(highRamProfile.downgrade.notice, null);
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
