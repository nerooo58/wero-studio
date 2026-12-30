import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { planSmartRenderSegments } from '../src/engine/smartTransmuxPlanner';
import { runNativeSmartTransmuxTest } from '../src/engine/nativeExport';
import { MediaItem, MediaScene, ProjectSettings, Scene, TitleScene } from '../src/types';
import { SubtitleSegment, SubtitleStyle } from '../src/subtitles/types';

const CLEAN_SETTINGS: Pick<
  ProjectSettings,
  | 'showWaveform'
  | 'backgroundMotion'
  | 'masterAudioId'
  | 'masterAudioMuted'
  | 'bgMusicMediaId'
  | 'bgMusicMuted'
> = {
  showWaveform: false,
  backgroundMotion: 'none',
  masterAudioMuted: false,
  bgMusicMuted: false,
};

function makeMp4Video(
  id: string,
  overrides: Partial<MediaItem> = {}
): MediaItem {
  return {
    id,
    name: `${id}.mp4`,
    kind: 'video',
    mimeType: 'video/mp4',
    url: `blob:https://example.com/${id}`,
    size: 2 * 1024 * 1024,
    duration: 20,
    width: 1080,
    height: 1920,
    ...overrides,
  };
}

function makeCleanMediaScene(
  id: string,
  mediaId: string,
  overrides: Partial<MediaScene> = {}
): MediaScene {
  return {
    id,
    type: 'media',
    templateId: 1,
    title: '',
    subtitle: '',
    duration: 5,
    transition: 'none',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: false,
    muteVideo: false,
    mediaStartOffset: 0,
    mediaId,
    ...overrides,
  };
}

function makeTitleScene(id: string, duration = 4): TitleScene {
  return {
    id,
    type: 'title',
    templateId: 1,
    kicker: '',
    title: 'Başlık',
    subtitle: '',
    duration,
    transition: 'none',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
}

const ENABLED_SUB_STYLE: SubtitleStyle = {
  enabled: true,
  preset: 'clean_bar',
  textColor: '#FFFFFF',
  activeColor: '#FACC15',
  boxColor: '#0F172A',
  fontSize: 48,
  positionY: 'bottom',
  wordsPerLine: 4,
  offsetSec: 0,
};

describe('smartTransmuxPlanner — Aşama 4 Kayıpsız Transmux Planlayıcı', () => {
  it('efektsiz ve uyumlu çözünürlüklü MP4 kesitini transmux_copy olarak işaretler', () => {
    const media = [makeMp4Video('v1')];
    const scenes: Scene[] = [makeCleanMediaScene('s1', 'v1', { duration: 6, mediaStartOffset: 2 })];

    const plan = planSmartRenderSegments({
      scenes,
      settings: CLEAN_SETTINGS,
      mediaItems: media,
      outputWidth: 1080,
      outputHeight: 1920,
    });

    assert.equal(plan.transmuxCount, 1);
    assert.equal(plan.reencodeCount, 0);
    assert.equal(plan.allTransmuxCompatible, true);
    assert.equal(plan.timelineContiguous, true);
    assert.equal(plan.segments[0].mode, 'transmux_copy');
    assert.equal(plan.segments[0].reason, 'clean_passthrough');
    assert.equal(plan.segments[0].sourceStartMs, 2000);
    assert.equal(plan.segments[0].sourceEndMs, 8000);
    assert.ok(plan.estimatedSavingsPercent > 0 && plan.estimatedSavingsPercent <= 85);
  });

  it('tüm uyumsuz durumları güvenli olarak reencode olarak sınıflandırır', () => {
    const media = [
      makeMp4Video('v_ok'),
      makeMp4Video('v_webm', { name: 'clip.webm', mimeType: 'video/webm' }),
      makeMp4Video('v_720', { width: 720, height: 1280 }),
      makeMp4Video('v_img', { kind: 'image', mimeType: 'image/png', name: 'pic.png' }),
    ];

    const testCases: Array<{
      name: string;
      scenes: Scene[];
      settings?: typeof CLEAN_SETTINGS;
      subtitles?: SubtitleSegment[];
      subtitleStyle?: SubtitleStyle;
      expectedReason: string;
      targetIndex?: number;
    }> = [
      {
        name: 'non_media_scene',
        scenes: [makeTitleScene('t1')],
        expectedReason: 'non_media_scene',
      },
      {
        name: 'framed_or_caption_overlay',
        scenes: [makeCleanMediaScene('s_cap', 'v_ok', { showCaption: true })],
        expectedReason: 'framed_or_caption_overlay',
      },
      {
        name: 'multi_slot_media',
        scenes: [
          makeCleanMediaScene('s_multi', 'v_ok', {
            mediaSlots: [
              { mediaId: 'v_ok', muteVideo: false, startOffset: 0 },
              { mediaId: 'v_720', muteVideo: false, startOffset: 0 },
            ],
          }),
        ],
        expectedReason: 'multi_slot_media',
      },
      {
        name: 'missing_media_or_not_video',
        scenes: [makeCleanMediaScene('s_img', 'v_img')],
        expectedReason: 'missing_media_or_not_video',
      },
      {
        name: 'has_transition',
        scenes: [
          makeCleanMediaScene('s_first', 'v_ok', { duration: 4 }),
          makeCleanMediaScene('s_trans', 'v_ok', { duration: 4, transition: 'fade' }),
        ],
        targetIndex: 1,
        expectedReason: 'has_transition',
      },
      {
        name: 'has_waveform_or_bg_motion',
        scenes: [makeCleanMediaScene('s_wave', 'v_ok')],
        settings: { ...CLEAN_SETTINGS, showWaveform: true },
        expectedReason: 'has_waveform_or_bg_motion',
      },
      {
        name: 'has_subtitle_overlay',
        scenes: [makeCleanMediaScene('s_sub', 'v_ok', { duration: 5 })],
        subtitles: [
          {
            id: 'sub1',
            startSec: 1,
            endSec: 3,
            words: [{ text: 'Merhaba', startSec: 1, endSec: 2 }, { text: 'Türkçe', startSec: 2, endSec: 3 }],
          },
        ],
        subtitleStyle: ENABLED_SUB_STYLE,
        expectedReason: 'has_subtitle_overlay',
      },
      {
        name: 'audio_modified (muteVideo)',
        scenes: [makeCleanMediaScene('s_mute', 'v_ok', { muteVideo: true })],
        expectedReason: 'audio_modified',
      },
      {
        name: 'audio_modified (bgMusic)',
        scenes: [makeCleanMediaScene('s_bgm', 'v_ok')],
        settings: { ...CLEAN_SETTINGS, bgMusicMediaId: 'bgm1', bgMusicMuted: false },
        expectedReason: 'audio_modified',
      },
      {
        name: 'unsupported_container_or_mime',
        scenes: [makeCleanMediaScene('s_webm', 'v_webm')],
        expectedReason: 'unsupported_container_or_mime',
      },
      {
        name: 'resolution_mismatch',
        scenes: [makeCleanMediaScene('s_720', 'v_720')],
        expectedReason: 'resolution_mismatch',
      },
    ];

    for (const tc of testCases) {
      const plan = planSmartRenderSegments({
        scenes: tc.scenes,
        settings: tc.settings ?? CLEAN_SETTINGS,
        mediaItems: media,
        outputWidth: 1080,
        outputHeight: 1920,
        subtitles: tc.subtitles,
        subtitleStyle: tc.subtitleStyle,
      });
      const idx = tc.targetIndex ?? 0;
      assert.equal(plan.segments[idx].mode, 'reencode', `${tc.name}: mode reencode olmalı`);
      assert.equal(
        plan.segments[idx].reason,
        tc.expectedReason,
        `${tc.name}: reason ${tc.expectedReason} olmalı`
      );
    }
  });

  it('karışık zaman çizelgesinde sıralı aralık tutarlılığını ve muhafazakâr kazancı hesaplar', () => {
    const media = [makeMp4Video('v1'), makeMp4Video('v2')];
    const scenes: Scene[] = [
      makeCleanMediaScene('s1', 'v1', { duration: 6 }),
      makeTitleScene('t1', 4),
      makeCleanMediaScene('s2', 'v2', { duration: 10, transition: 'none' }),
    ];

    const plan = planSmartRenderSegments({
      scenes,
      settings: CLEAN_SETTINGS,
      mediaItems: media,
      outputWidth: 1080,
      outputHeight: 1920,
    });

    assert.equal(plan.transmuxCount, 2);
    assert.equal(plan.reencodeCount, 1);
    assert.equal(plan.allTransmuxCompatible, false);
    assert.equal(plan.timelineContiguous, true);
    assert.equal(plan.transmuxDurationMs, 16000);
    assert.equal(plan.reencodeDurationMs, 4000);
    assert.equal(plan.totalDurationMs, 20000);
    assert.equal(plan.estimatedSavingsPercent, Math.round((16000 / 20000) * 85));
    assert.equal(plan.segments[0].timelineStartMs, 0);
    assert.equal(plan.segments[1].timelineStartMs, plan.segments[0].timelineEndMs);
    assert.equal(plan.segments[2].timelineStartMs, plan.segments[1].timelineEndMs);
  });

  it('web ortamında runNativeSmartTransmuxTest çökmeden açıklayıcı hata döndürür', async () => {
    await assert.rejects(
      () =>
        runNativeSmartTransmuxTest({
          mediaUrl: 'blob:https://example.com/fake',
          fileName: 'clip.mp4',
          startMs: 0,
          endMs: 5000,
        }),
      /Yalnızca Android cihazda kullanılabilir/
    );
  });
});
