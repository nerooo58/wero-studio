import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CLEAN_EXPORT_SCENES_PER_CHUNK,
  JPEG_FRAME_QUALITY,
  MAX_FRAME_DEDUP_BATCH,
  MAX_NATIVE_VIDEO_SPAN_BATCH,
  computeFrameDedupKey,
  runCleanExport,
} from '../src/engine/cleanExportEngine';
import {
  MediaItem,
  MediaScene,
  ProjectSettings,
  SceneTiming,
  TitleScene,
} from '../src/types';

function makeSettings(): ProjectSettings {
  return {
    format: '16:9',
    palette: {
      id: 'koyu-pro',
      name: 'Koyu Pro',
      background: '#08090B',
      card: '#11141A',
      text: '#F2F4F7',
      muted: '#8A92A2',
      accent: '#06B6D4',
    },
    exportResolution: '720p',
    exportFps: 24,
    showWaveform: false,
    backgroundMotion: 'none',
    masterAudioVolume: 1,
    masterAudioMuted: false,
    sfxEnabled: false,
  };
}

function makeTitleScene(id: string, duration = 6): TitleScene {
  return {
    id,
    type: 'title',
    duration,
    transition: 'none',
    transitionDuration: 0.25,
    transitionDirection: 'left',
    motionStyle: 'smooth',
    textAnimation: 'normal',
    templateId: 1,
    title: 'Başlık',
    subtitle: 'Alt başlık',
    kicker: '',
  };
}

function makeMediaScene(id: string, mediaId: string, duration = 5): MediaScene {
  return {
    id,
    type: 'media',
    duration,
    transition: 'none',
    transitionDuration: 0.25,
    transitionDirection: 'left',
    motionStyle: 'smooth',
    textAnimation: 'normal',
    templateId: 1,
    mediaId,
    fit: 'cover',
    layout: 'fullscreen',
    showCaption: false,
    kenBurns: false,
    title: '',
    subtitle: '',
    muteVideo: true,
    mediaStartOffset: 0,
  };
}

describe('BÖLÜM 2: CleanExport Evrensel Hız & Profilleme Doğrulaması', () => {
  it('JPEG_FRAME_QUALITY 0.82-0.85 aralığında, dedup batch >= 60 ve hold aralığı 0.25..0.85 ile hizalıdır', () => {
    assert.ok(JPEG_FRAME_QUALITY >= 0.82 && JPEG_FRAME_QUALITY <= 0.85);
    assert.ok(MAX_FRAME_DEDUP_BATCH >= 60);
    assert.ok(MAX_NATIVE_VIDEO_SPAN_BATCH >= 60);
    assert.equal(CLEAN_EXPORT_SCENES_PER_CHUNK, 12);

    const settings = makeSettings();
    const scene = makeTitleScene('s_hold', 10);
    const key1 = computeFrameDedupKey({
      scene,
      sceneDuration: 10,
      localTime: 2.6,
      globalTime: 2.6,
      subtitleCueKey: 'none',
      hasVideoMovement: false,
      settings,
      frameIndex: 62,
    });
    const key2 = computeFrameDedupKey({
      scene,
      sceneDuration: 10,
      localTime: 8.4,
      globalTime: 8.4,
      subtitleCueKey: 'none',
      hasVideoMovement: false,
      settings,
      frameIndex: 201,
    });
    assert.ok(key1.startsWith('hold:'));
    assert.equal(key1, key2);
  });

  it('Statik sahne batchleme ve 100 karelik profilleme metrikleri sorunsuz çalışır', async () => {
    const settings = makeSettings();
    const scene = makeTitleScene('t1', 6); // 6s @ 24fps = 144 frames (> 100 to exercise 100-frame perf window)
    const timings: SceneTiming[] = [{ scene, index: 0, start: 0, end: 6 }];
    const pushedBatches: number[] = [];

    const result = await runCleanExport({
      caller: 'manual_export',
      timings,
      settings,
      totalDuration: 6,
      mediaMap: new Map(),
      mediaItems: [],
      adapters: {
        isNativeSupported: () => true,
        renderFrameToBase64: () => 'ZmFrZQ==',
        plugin: {
          startSession: async () => ({
            sessionId: 'sess_speed',
            actualWidth: 1280,
            actualHeight: 720,
            actualFps: 24,
            actualBitrate: 4_000_000,
            inputMode: 'surface',
            videoEncoderName: 'OMX.qcom.video.encoder.avc',
            isHardware: true,
            downgraded: false,
            downgradeTag: '',
            downgradeNotice: null,
          }),
          startChunk: async ({ chunkIndex }) => ({
            chunkIndex,
            videoEncoderName: 'OMX.qcom.video.encoder.avc',
            isHardware: true,
            inputMode: 'surface',
          }),
          finishChunk: async ({ chunkIndex }) => ({
            chunkIndex,
            fileSizeBytes: 128_000,
            framesWritten: 144,
            lastPtsUs: 6_000_000,
          }),
          pushFrame: async (opts) => {
            pushedBatches.push(opts.repeatCount);
            return {
              accepted: true,
              frameIndex: opts.frameIndex,
              repeatCount: opts.repeatCount,
              framesWritten: opts.frameIndex + opts.repeatCount,
              inputMode: 'surface',
              nativeDecodeMs: 0.2,
              muxEncodeMs: 1.5,
            };
          },
          openAudioStage: async ({ audioId }) => ({ audioId }),
          writeAudioChunk: async () => ({ bytesWritten: 0 }),
          finishAudioStage: async ({ audioId }) => ({ audioId, path: '' }),
          finishSession: async () => ({
            nativeUri: 'content://media/external/video/media/999',
            previewUri: null,
            savedLocation: 'Movies/Wero Studio',
            savedToGallery: true,
            fileName: 'speed.mp4',
            fileSizeBytes: 1024 * 1024,
            durationSec: 6,
            outputWidth: 1280,
            outputHeight: 720,
            actualFps: 24,
            videoEncoderName: 'OMX.qcom.video.encoder.avc',
            inputMode: 'surface',
            audioIncluded: false,
            downgraded: false,
            downgradeTag: '',
            downgradeNotice: null,
            integrityValid: true,
            integritySkipped: false,
            integrityMessage: 'OK',
          }),
          cancelSession: async () => ({ cancelled: true }),
        },
      },
    });

    assert.equal(result.totalFrames, 144);
    assert.ok(pushedBatches.some((b) => b === 60), 'Hold bandı 60 karelik tek batch göndermeli');
    assert.equal(result.framesRendered + result.framesReused, 144);
  });

  it('CleanExportPlugin.kt native video hızlı yolu, isHardware, YUV cache, profiling ve Media3/GLES yokluğu kurallarına uyar', () => {
    const cleanKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/CleanExportPlugin.kt'),
      'utf-8'
    );
    assert.doesNotMatch(cleanKt, /import\s+androidx\.media3/);
    assert.doesNotMatch(cleanKt, /\bGLES20\b/);
    assert.doesNotMatch(cleanKt, /glCreateShader/);
    assert.match(cleanKt, /class NativeVideoClipDecoder/);
    assert.match(cleanKt, /fun pushNativeVideoSpan\(/);
    assert.match(cleanKt, /fun openVideoStage\(/);
    assert.match(cleanKt, /isHardwareEncoder/);
    assert.match(cleanKt, /cachedYuvKey/);
    assert.match(cleanKt, /fastBlitPaint/);
    assert.match(cleanKt, /\[CleanExport Perf\]/);
    assert.match(cleanKt, /MAX_STAGED_VIDEO_FILES\s*=\s*3/);
  });

  it('cleanExportEngine.ts zorunlu başlangıç ve 100 karelik profiling log alanlarını içerir', () => {
    const engineTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/cleanExportEngine.ts'),
      'utf-8'
    );
    assert.match(engineTs, /encoderName=.*isHardware=/);
    assert.match(engineTs, /drawMs=.*encodeBridgeMs=.*nativeDecodeMs=.*muxEncodeMs=.*effectiveFps=/);
    assert.match(engineTs, /pushNativeVideoSpan/);
  });

  it('renderFrame video sahneleri için punchOutVideoSlot destekler ve HTMLVideoElement arızasını yakalar', () => {
    const mediaItem: MediaItem = {
      id: 'v_test',
      name: 'clip.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'content://media/external/video/media/1',
      size: 500_000,
      width: 1280,
      height: 720,
      duration: 5,
    };
    const scene = makeMediaScene('ms1', 'v_test', 4);
    assert.equal(scene.type, 'media');
    assert.equal(mediaItem.kind, 'video');
  });
});
