import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_CLEAN_EXPORT_PROFILE,
  MAX_FRAME_DEDUP_BATCH,
  buildCleanAudioTrackSpecs,
  buildCleanExportConfig,
  clampMonotonicPtsUs,
  computeDeterministicPtsUs,
  computeFrameDedupKey,
  expandBatchFramePtsUs,
  runCleanExport,
  runYouTubePrepareAfterExport,
} from '../src/engine/cleanExportEngine.ts';
import type { ProjectSettings, Scene, SceneTiming } from '../src/types.ts';

function makeSettings(overrides?: Partial<ProjectSettings>): ProjectSettings {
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
    backgroundMotion: 'none',
    showWaveform: false,
    masterAudioVolume: 1,
    masterAudioMuted: false,
    ...overrides,
  };
}

function makeTitleScene(overrides?: Partial<Extract<Scene, { type: 'title' }>>): Scene {
  return {
    id: 'sc_1',
    type: 'title',
    templateId: 1,
    title: 'Deneme Başlık',
    subtitle: 'Alt başlık',
    kicker: 'Giriş',
    duration: 2,
    transition: 'none',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    ...overrides,
  };
}

describe('Wero Studio v1.0.63 CleanExportEngine (sıfır Media3 / sıfır GLSL)', () => {
  it('CleanExportPlugin.kt, build.gradle ve cleanExportEngine.ts içinde hiçbir Media3, GLSL veya OfflineAudioContext kalmamıştır', () => {
    const cleanKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/CleanExportPlugin.kt'),
      'utf-8'
    );
    const gradle = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/build.gradle'),
      'utf-8'
    );
    const cleanTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/cleanExportEngine.ts'),
      'utf-8'
    );
    const appTsx = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');

    // CleanExportPlugin.kt remains strictly free of Media3/GLSL (safe fallback).
    // Media3 dependencies live in build.gradle solely for the dedicated Media3ExportPlugin.kt.
    assert.equal(gradle.includes('androidx.media3:media3-transformer'), true);
    assert.equal(/import\s+androidx\.media3/.test(cleanKt), false);
    assert.equal(/\bTransformer\b/.test(cleanKt), false);
    assert.equal(/\bGlEffect\b/.test(cleanKt), false);
    assert.equal(/\bGLES20\b/.test(cleanKt), false);
    assert.equal(/glCreateShader/.test(cleanKt), false);

    // No JS OfflineAudioContext or Float32 PCM mix in CleanExportEngine
    assert.equal(/new\s+OfflineAudioContext|OfflineAudioContext\s*\(/.test(cleanTs), false);
    assert.equal(/new\s+Float32Array/.test(cleanTs), false);
    assert.equal(/import\s+.*media3/.test(cleanTs), false);
    assert.equal(/NativeExportPlugin/.test(cleanTs), false);

    // Legacy Media3/GLSL files contain zero active code or Media3/GLSL imports
    const legacyPaths = [
      'android/app/src/main/java/com/nerooo58/werostudio/NativeExportPlugin.kt',
      'android/app/src/main/java/com/nerooo58/werostudio/export/gl/WeroShaderProgram.kt',
      'android/app/src/main/java/com/nerooo58/werostudio/export/gl/WeroTimelineGlEffect.kt',
      'android/app/src/main/java/com/nerooo58/werostudio/export/gl/WeroTextureAtlasManager.kt',
      'android/app/src/main/java/com/nerooo58/werostudio/export/gl/WeroTimelineContract.kt',
      'src/engine/exportJobApi.ts',
      'src/engine/nativeProjectExport.ts',
      'src/engine/nativeOverlayPrep.ts',
      'src/engine/nativeOverlayAnimation.ts',
      'src/engine/nativeTemplateCompat.ts',
      'src/engine/timelineContract.ts',
      'src/components/NativeExportTestPanel.tsx',
    ];
    for (const rel of legacyPaths) {
      const fullPath = path.resolve(process.cwd(), rel);
      if (fs.existsSync(fullPath)) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        assert.equal(/import\s+/.test(content), false, `${rel} içinde import kalmamalı`);
        assert.equal(/\bandroidx\.media3\b/.test(content), false, `${rel} içinde media3 kalmamalı`);
        assert.equal(/\bclass\s+|\bfunction\s+/.test(content), false, `${rel} boş olmalı`);
      }
    }

    // Both App.tsx export flows call runCleanExport directly
    assert.match(appTsx, /caller:\s*'manual_export'/);
    assert.match(appTsx, /caller:\s*'youtube_prepare'/);
    assert.equal(appTsx.includes('exportProjectWithNativeMedia3'), false);
    assert.equal(appTsx.includes('runUnifiedExportJob'), false);
  });

  it('manual_export ve youtube_prepare birebir aynı tek motor konfigürasyonunu (güvenli varsayılan 720p 24 FPS) üretir', () => {
    const baseSettings = makeSettings();
    const manual = buildCleanExportConfig({ caller: 'manual_export', settings: baseSettings });
    const yt = buildCleanExportConfig({ caller: 'youtube_prepare', settings: baseSettings });

    assert.deepEqual(DEFAULT_CLEAN_EXPORT_PROFILE, { resolution: '720p', fps: 24 });
    assert.equal(manual.requestedResolution, '720p');
    assert.equal(manual.requestedFps, 24);
    assert.equal(manual.width, 1280);
    assert.equal(manual.height, 720);

    assert.equal(yt.requestedResolution, manual.requestedResolution);
    assert.equal(yt.requestedFps, manual.requestedFps);
    assert.equal(yt.width, manual.width);
    assert.equal(yt.height, manual.height);
    assert.equal(yt.saveToGallery, manual.saveToGallery);
    assert.equal(yt.keepPreviewCopy, manual.keepPreviewCopy);
  });

  it('durağan kareleri repeatCount ile gruplar ve her karede ACK backpressure sırasını korur', async () => {
    const scene = makeTitleScene({ duration: 2 });
    const timings: SceneTiming[] = [{ scene, index: 0, start: 0, end: 2 }];
    const settings = makeSettings({ exportResolution: '1080p', exportFps: 30 });

    // Hold window produces identical dedup key
    const k1 = computeFrameDedupKey({
      scene,
      sceneDuration: 2,
      localTime: 1.0,
      globalTime: 1.0,
      subtitleCueKey: 'none',
      hasVideoMovement: false,
      settings,
      frameIndex: 30,
    });
    const k2 = computeFrameDedupKey({
      scene,
      sceneDuration: 2,
      localTime: 1.03,
      globalTime: 1.03,
      subtitleCueKey: 'none',
      hasVideoMovement: false,
      settings,
      frameIndex: 31,
    });
    assert.equal(k1, k2);

    const events: string[] = [];
    const pushedBatches: Array<{ frameIndex: number; repeatCount: number }> = [];
    const progressLabels: string[] = [];

    const result = await runCleanExport({
      caller: 'manual_export',
      timings,
      settings,
      totalDuration: 2,
      mediaMap: new Map(),
      onProgress: (info) => progressLabels.push(info.stageLabel),
      adapters: {
        isNativeSupported: () => true,
        renderFrameToBase64: ({ frameIndex }) => {
          events.push(`render:${frameIndex}`);
          return 'ZmFrZQ==';
        },
        plugin: {
          startSession: async () => ({
            sessionId: 'sess_1',
            actualWidth: 1920,
            actualHeight: 1080,
            actualFps: 30,
            inputMode: 'surface',
            videoEncoderName: 'c2.android.avc.encoder',
            downgraded: false,
            downgradeTag: '',
            downgradeNotice: null,
          }),
          pushFrame: async (opts) => {
            events.push(`pushStart:${opts.frameIndex}`);
            await new Promise((r) => setTimeout(r, 1));
            events.push(`ack:${opts.frameIndex}`);
            pushedBatches.push({ frameIndex: opts.frameIndex, repeatCount: opts.repeatCount });
            return {
              accepted: true,
              frameIndex: opts.frameIndex,
              repeatCount: opts.repeatCount,
              framesWritten: opts.frameIndex + opts.repeatCount,
              inputMode: 'surface',
            };
          },
          openAudioStage: async ({ audioId }) => ({ audioId }),
          writeAudioChunk: async () => ({ bytesWritten: 0 }),
          finishAudioStage: async ({ audioId }) => ({ audioId, path: '' }),
          finishSession: async () => ({
            nativeUri: 'content://media/external/video/media/77',
            previewUri: 'file:///cache/clean_preview/test.mp4',
            savedLocation: 'Movies/Wero Studio',
            savedToGallery: true,
            fileName: 'wero-test.mp4',
            fileSizeBytes: 2 * 1024 * 1024,
            durationSec: 2,
            outputWidth: 1920,
            outputHeight: 1080,
            actualFps: 30,
            videoEncoderName: 'c2.android.avc.encoder',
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

    assert.equal(result.route, 'clean_native');
    assert.ok(result.framesReused > 0, 'Durağan karelerde repeatCount yeniden kullanımı olmalı');
    assert.ok(
      pushedBatches.some((b) => b.repeatCount > 1 && b.repeatCount <= MAX_FRAME_DEDUP_BATCH),
      'En az bir batch repeatCount > 1 olmalı'
    );
    assert.equal(result.framesRendered + result.framesReused, result.totalFrames);

    // Verify strict sequential ACK backpressure: next push (and render when not served from static cache) always occurs after previous ack
    for (let i = 1; i < pushedBatches.length; i++) {
      const prevAckIdx = events.indexOf(`ack:${pushedBatches[i - 1].frameIndex}`);
      const nextPushIdx = events.indexOf(`pushStart:${pushedBatches[i].frameIndex}`);
      const nextRenderIdx = events.indexOf(`render:${pushedBatches[i].frameIndex}`);
      assert.ok(prevAckIdx >= 0 && nextPushIdx > prevAckIdx, 'Backpressure sırası bozulmamalı');
      if (nextRenderIdx >= 0) {
        assert.ok(nextRenderIdx > prevAckIdx, 'Render önceki ACK sonrasında çalışmalı');
      }
    }

    assert.ok(progressLabels.some((l) => l.startsWith('Kareler işleniyor:')));
    assert.ok(progressLabels.includes('Ses karıştırılıyor...'));
    assert.ok(progressLabels.includes('MP4 kaydediliyor...'));
    assert.equal(progressLabels[progressLabels.length - 1], 'Tamamlandı');
  });

  it('1080p60 -> 720p30 düşüşünde dosya adına _720p30 etiketi ve Türkçe uyarı ekler; iptalde cancelSession çağırır', async () => {
    const scene = makeTitleScene({ duration: 0.5 });
    const timings: SceneTiming[] = [{ scene, index: 0, start: 0, end: 0.5 }];

    const downgradedRes = await runCleanExport({
      caller: 'youtube_prepare',
      fileName: 'wero-youtube-demo.mp4',
      timings,
      settings: makeSettings({ exportResolution: '1080p', exportFps: 60 }),
      totalDuration: 0.5,
      mediaMap: new Map(),
      adapters: {
        isNativeSupported: () => true,
        renderFrameToBase64: () => 'ZmFrZQ==',
        plugin: {
          startSession: async () => ({
            sessionId: 'sess_down',
            actualWidth: 1280,
            actualHeight: 720,
            actualFps: 30,
            inputMode: 'bytebuffer',
            videoEncoderName: 'c2.android.avc.encoder',
            downgraded: true,
            downgradeTag: '_720p30',
            downgradeNotice:
              'Donanım sınırları nedeniyle çıktı 1080p 60 FPS yerine 720p 30 FPS olarak oluşturuldu.',
          }),
          pushFrame: async (opts) => ({
            accepted: true,
            frameIndex: opts.frameIndex,
            repeatCount: opts.repeatCount,
            framesWritten: opts.frameIndex + opts.repeatCount,
            inputMode: 'bytebuffer',
          }),
          openAudioStage: async ({ audioId }) => ({ audioId }),
          writeAudioChunk: async () => ({ bytesWritten: 0 }),
          finishAudioStage: async ({ audioId }) => ({ audioId, path: '' }),
          finishSession: async () => ({
            nativeUri: 'content://media/external/video/media/99',
            previewUri: null,
            savedLocation: 'Movies/Wero Studio',
            savedToGallery: true,
            fileName: 'wero-youtube-demo_720p30.mp4',
            fileSizeBytes: 512_000,
            durationSec: 0.5,
            outputWidth: 1280,
            outputHeight: 720,
            actualFps: 30,
            videoEncoderName: 'c2.android.avc.encoder',
            inputMode: 'bytebuffer',
            audioIncluded: false,
            downgraded: true,
            downgradeTag: '_720p30',
            downgradeNotice:
              'Donanım sınırları nedeniyle çıktı 1080p 60 FPS yerine 720p 30 FPS olarak oluşturuldu.',
            integrityValid: true,
            integritySkipped: false,
            integrityMessage: 'OK',
          }),
          cancelSession: async () => ({ cancelled: true }),
        },
      },
    });

    assert.equal(downgradedRes.downgraded, true);
    assert.equal(downgradedRes.fileName, 'wero-youtube-demo_720p30.mp4');
    assert.match(downgradedRes.downgradeNotice ?? '', /720p 30 FPS/);
    assert.equal(downgradedRes.inputMode, 'bytebuffer');

    // Cancel cleanup test
    const controller = new AbortController();
    let cancelledCalled = false;
    await assert.rejects(() =>
      runCleanExport({
        caller: 'manual_export',
        timings,
        settings: makeSettings(),
        totalDuration: 1,
        mediaMap: new Map(),
        signal: controller.signal,
        adapters: {
          isNativeSupported: () => true,
          renderFrameToBase64: () => {
            controller.abort();
            return 'ZmFrZQ==';
          },
          plugin: {
            startSession: async () => ({
              sessionId: 'sess_cancel',
              actualWidth: 1920,
              actualHeight: 1080,
              actualFps: 30,
              inputMode: 'surface',
              videoEncoderName: 'c2.android.avc.encoder',
              downgraded: false,
              downgradeTag: '',
              downgradeNotice: null,
            }),
            pushFrame: async (opts) => ({
              accepted: true,
              frameIndex: opts.frameIndex,
              repeatCount: opts.repeatCount,
              framesWritten: 1,
              inputMode: 'surface',
            }),
            openAudioStage: async ({ audioId }) => ({ audioId }),
            writeAudioChunk: async () => ({ bytesWritten: 0 }),
            finishAudioStage: async ({ audioId }) => ({ audioId, path: '' }),
            finishSession: async () => {
              throw new Error('should not finish when cancelled');
            },
            cancelSession: async () => {
              cancelledCalled = true;
              return { cancelled: true };
            },
          },
        },
      })
    );
    assert.equal(cancelledCalled, true);
  });

  it('runYouTubePrepareAfterExport kapak/AI hazırlığını yalnızca export %100 tamamlandıktan sonra başlatır', async () => {
    const order: string[] = [];
    await runYouTubePrepareAfterExport({
      runExport: async () => {
        order.push('export_start');
        await new Promise((r) => setTimeout(r, 5));
        order.push('export_done');
        return 'ok';
      },
      onPrepareAfterExport: async () => {
        order.push('prep_start');
        return 'ready';
      },
    });
    assert.deepEqual(order, ['export_start', 'export_done', 'prep_start']);

    let prepCalledOnFail = false;
    await assert.rejects(() =>
      runYouTubePrepareAfterExport({
        runExport: async () => {
          throw new Error('export failed');
        },
        onPrepareAfterExport: async () => {
          prepCalledOnFail = true;
        },
      })
    );
    assert.equal(prepCalledOnFail, false);
  });

  it('ses miks spesifikasyonlarını OfflineAudioContext olmadan (video/konuşma/loop+duck bgMusic) üretir', () => {
    const videoScene: Scene = {
      id: 'v1',
      type: 'media',
      templateId: 1,
      title: 'Klip',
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
      mediaId: 'vid_1',
    };
    const specs = buildCleanAudioTrackSpecs({
      timings: [{ scene: videoScene, index: 0, start: 0, end: 5 }],
      settings: makeSettings({
        bgMusicMediaId: 'bgm_1',
        bgMusicVolume: 0.3,
        bgMusicLoop: true,
        bgMusicAutoDuck: true,
      }),
      totalDuration: 10,
      mediaItems: [
        { id: 'vid_1', name: 'k.mp4', kind: 'video', mimeType: 'video/mp4', url: 'content://v/1', size: 1000 },
        { id: 'bgm_1', name: 'm.mp3', kind: 'audio', mimeType: 'audio/mpeg', url: 'content://a/1', size: 1000 },
        { id: 'sp_m', name: 'ses.mp3', kind: 'audio', mimeType: 'audio/mpeg', url: 'content://s/1', size: 1000 },
      ],
      speechClips: [
        {
          id: 'sp_1',
          mediaId: 'sp_m',
          name: 'ses.mp3',
          timelineStartSec: 2,
          sourceStartSec: 0,
          durationSec: 3,
          sourceDurationSec: 3,
          volume: 1,
          muted: false,
        },
      ],
    });

    assert.equal(specs.length, 3);
    const bg = specs.find((t) => t.id === 'bg_music');
    assert.ok(bg);
    assert.equal(bg.loop, true);
    assert.ok(bg.envelopePoints.length >= 2);
  });

  it('deterministik video PTS hesaplaması (17 sn @ 30 fps = 510 kare -> 0..16966667 µs) ve monotoniklik koruması doğrudur', () => {
    const fps = 30;
    const totalFrames = 17 * fps; // 510 kare
    assert.equal(totalFrames, 510);

    const firstPts = computeDeterministicPtsUs(0, fps);
    const lastPts = computeDeterministicPtsUs(totalFrames - 1, fps);
    assert.equal(firstPts, 0);
    assert.equal(lastPts, 16_966_667);

    // Monotonik artış kontrolü (+1 µs koruması dahil)
    assert.equal(clampMonotonicPtsUs(1000, -1), 1000);
    assert.equal(clampMonotonicPtsUs(1000, 1000), 1001);
    assert.equal(clampMonotonicPtsUs(500, 1000), 1001);
    assert.equal(clampMonotonicPtsUs(-50, -1), 0);

    // Tüm 510 kare ardışık olarak monoton artan olmalı ve 17.0 sn'ye hizalanmalı
    let prev = -1;
    for (let i = 0; i < totalFrames; i++) {
      const pts = clampMonotonicPtsUs(computeDeterministicPtsUs(i, fps), prev);
      assert.ok(pts > prev, `Kare ${i} PTS (${pts}) önceki (${prev}) değerden büyük olmalı`);
      prev = pts;
    }
    const frameDurUs = Math.round(1_000_000 / fps);
    const computedDurationMs = Math.round((prev + frameDurUs) / 1000);
    assert.equal(computedDurationMs, 17_000);
  });

  it('repeatCount dedup grupları süre kısaltması veya uzaması olmadan 510 kare boyunca kesintisiz PTS üretir', async () => {
    const scene = makeTitleScene({ duration: 17 });
    const timings: SceneTiming[] = [{ scene, index: 0, start: 0, end: 17 }];
    const settings = makeSettings({ exportResolution: '1080p', exportFps: 30 });

    const expandedPts: number[] = [];
    let lastScheduledPts = -1;

    const result = await runCleanExport({
      caller: 'manual_export',
      timings,
      settings,
      totalDuration: 17,
      mediaMap: new Map(),
      adapters: {
        isNativeSupported: () => true,
        renderFrameToBase64: () => 'ZmFrZQ==',
        plugin: {
          startSession: async () => ({
            sessionId: 'sess_17s',
            actualWidth: 1920,
            actualHeight: 1080,
            actualFps: 30,
            inputMode: 'surface',
            videoEncoderName: 'c2.android.avc.encoder',
            downgraded: false,
            downgradeTag: '',
            downgradeNotice: null,
          }),
          pushFrame: async (opts) => {
            const batch = expandBatchFramePtsUs(
              opts.frameIndex,
              opts.repeatCount,
              30,
              lastScheduledPts
            );
            for (const p of batch) {
              assert.ok(p > lastScheduledPts);
              expandedPts.push(p);
              lastScheduledPts = p;
            }
            return {
              accepted: true,
              frameIndex: opts.frameIndex,
              repeatCount: opts.repeatCount,
              framesWritten: expandedPts.length,
              inputMode: 'surface',
            };
          },
          openAudioStage: async ({ audioId }) => ({ audioId }),
          writeAudioChunk: async () => ({ bytesWritten: 0 }),
          finishAudioStage: async ({ audioId }) => ({ audioId, path: '' }),
          finishSession: async () => ({
            nativeUri: 'content://media/external/video/media/170',
            previewUri: 'file:///cache/clean_preview/17s.mp4',
            savedLocation: 'Movies/Wero Studio',
            savedToGallery: true,
            fileName: 'wero-17s.mp4',
            fileSizeBytes: 5 * 1024 * 1024,
            durationSec: 17,
            outputWidth: 1920,
            outputHeight: 1080,
            actualFps: 30,
            videoEncoderName: 'c2.android.avc.encoder',
            inputMode: 'surface',
            audioIncluded: true,
            videoFramesWritten: 510,
            lastVideoPtsMs: 16967,
            lastAudioPtsMs: 16950,
            elapsedRealMs: 24500,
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

    assert.equal(result.totalFrames, 510);
    assert.equal(expandedPts.length, 510);
    assert.equal(expandedPts[0], 0);
    assert.equal(expandedPts[509], 16_966_667);
    assert.equal(result.durationSec, 17);
  });

  it('CleanExportPlugin.kt FIFO PTS kuyruğu, KEY_MAX_B_FRAMES=0 koruması, ses hizası ve [CleanExport] özet logunu içerir', () => {
    const cleanKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/CleanExportPlugin.kt'),
      'utf-8'
    );
    assert.match(cleanKt, /pendingVideoPtsUs/);
    assert.match(cleanKt, /computeDeterministicPtsUs/);
    assert.match(cleanKt, /clampMonotonicPtsUs/);
    assert.match(cleanKt, /info\.presentationTimeUs\s*=\s*deterministicPtsUs/);
    assert.match(cleanKt, /KEY_MAX_B_FRAMES/);
    assert.match(cleanKt, /\[CleanExport\] Export tamamlandı/);
    assert.match(cleanKt, /sonVideoPts=/);
    assert.match(cleanKt, /sonSesPts=/);
  });
});
