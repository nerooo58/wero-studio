import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { isDrawableSource, getDrawableElement } from '../src/scenes/mediaGuard';
import {
  buildMedia3ExportPlan,
  computeMedia3Bitrate,
  type Media3ExportPluginInterface,
} from '../src/engine/media3ExportBridge';
import { runCleanExport, type CleanExportPluginInterface } from '../src/engine/cleanExportEngine';
import { type MediaItem, type ProjectSettings, type SceneTiming } from '../src/types';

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

function makeTimings(): SceneTiming[] {
  return [
    {
      index: 0,
      start: 0,
      end: 3,
      scene: {
        id: 'sc-title',
        type: 'title',
        kicker: '',
        title: 'Giriş',
        subtitle: 'Test',
        duration: 3,
        transition: 'none',
        transitionDuration: 0,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        templateId: 1,
      },
    },
    {
      index: 1,
      start: 3,
      end: 9,
      scene: {
        id: 'sc-video',
        type: 'media',
        title: 'Ana Video',
        subtitle: '',
        duration: 6,
        transition: 'none',
        transitionDuration: 0,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        templateId: 1,
        mediaId: 'vid-1',
        mediaStartOffset: 2.5,
        layout: 'fullscreen',
        showCaption: false,
        muteVideo: true,
        fit: 'cover',
      },
    },
  ];
}

function makeMediaItems(): MediaItem[] {
  return [
    {
      id: 'vid-1',
      name: 'clip.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'file:///storage/emulated/0/Movies/clip.mp4',
      duration: 20,
      size: 1024 * 1024,
    },
  ];
}

function makeCleanFallbackPlugin(calls: string[]): Pick<
  CleanExportPluginInterface,
  | 'startSession'
  | 'pushFrame'
  | 'openAudioStage'
  | 'writeAudioChunk'
  | 'finishAudioStage'
  | 'finishSession'
  | 'cancelSession'
> {
  return {
    async startSession(opts) {
      calls.push('clean:startSession');
      return {
        sessionId: 'fallback_1',
        actualWidth: opts.width,
        actualHeight: opts.height,
        actualFps: opts.fps,
        inputMode: 'surface',
        videoEncoderName: 'c2.test.avc',
        downgraded: false,
        downgradeTag: '',
        downgradeNotice: null,
      };
    },
    async pushFrame(opts) {
      calls.push(`clean:pushFrame:${opts.frameIndex}`);
      return {
        accepted: true,
        frameIndex: opts.frameIndex,
        repeatCount: opts.repeatCount,
        framesWritten: opts.repeatCount,
        inputMode: 'surface',
      };
    },
    async openAudioStage(opts) {
      return { audioId: opts.audioId };
    },
    async writeAudioChunk() {
      return { bytesWritten: 0 };
    },
    async finishAudioStage(opts) {
      return { audioId: opts.audioId, path: '/tmp/aud.bin' };
    },
    async finishSession() {
      calls.push('clean:finishSession');
      return {
        nativeUri: 'content://media/external/video/media/99',
        previewUri: 'file:///tmp/fallback.mp4',
        savedLocation: 'Movies/Wero Studio',
        savedToGallery: true,
        fileName: 'fallback.mp4',
        fileSizeBytes: 65536,
        durationSec: 9,
        outputWidth: 1280,
        outputHeight: 720,
        actualFps: 24,
        videoEncoderName: 'c2.test.avc',
        inputMode: 'surface',
        audioIncluded: false,
        downgraded: false,
        downgradeTag: '',
        downgradeNotice: null,
        integrityValid: true,
        integritySkipped: false,
        integrityMessage: 'OK',
      };
    },
    async cancelSession() {
      calls.push('clean:cancelSession');
      return { cancelled: true };
    },
  };
}

describe('mediaGuard.ts + AndroidX Media3 Transformer Zero-Copy GPU Export', () => {
  it('isDrawableSource ve getDrawableElement ham nesneleri ({ id, url }), null ve ilkel değerleri reddeder', () => {
    assert.equal(isDrawableSource(null), false);
    assert.equal(isDrawableSource(undefined), false);
    assert.equal(isDrawableSource('https://example.com/a.jpg'), false);
    assert.equal(isDrawableSource(42), false);
    assert.equal(isDrawableSource({ id: 'img-1', url: 'https://example.com/a.jpg' }), false);

    const map = new Map<string, { element?: unknown }>();
    map.set('raw', { id: 'raw', url: 'blob:xyz' } as unknown as { element?: unknown });
    map.set('bad-el', { element: { notDom: true } });
    assert.equal(getDrawableElement(map, 'raw'), null);
    assert.equal(getDrawableElement(map, 'bad-el'), null);
    assert.equal(getDrawableElement(map, 'missing'), null);
  });

  it('buildMedia3ExportPlan video trim, statik sahne süresi ve bitrate değerlerini doğru üretir', () => {
    const plan = buildMedia3ExportPlan({
      timings: makeTimings(),
      settings: makeSettings({ exportResolution: '720p', exportFps: 24 }),
      width: 1280,
      height: 720,
      fps: 24,
      totalDuration: 9,
      mediaItems: makeMediaItems(),
    });

    assert.equal(plan.width, 1280);
    assert.equal(plan.height, 720);
    assert.equal(plan.bitrate, computeMedia3Bitrate(1280, 720, 24));
    assert.equal(plan.scenes.length, 2);
    assert.equal(plan.scenes[0].kind, 'image');
    assert.equal(plan.scenes[0].durationMs, 3000);
    assert.equal(plan.scenes[1].kind, 'video');
    assert.equal(plan.scenes[1].trimStartMs, 2500);
    assert.equal(plan.scenes[1].trimEndMs, 8500);
    assert.equal(plan.scenes[1].needsOverlay, true);
  });

  it('runCleanExport önce Media3Transformer yolunu kullanır ve sahne başına tek PNG üretir', async () => {
    let pngRenderCount = 0;
    let exportPayload: Parameters<Media3ExportPluginInterface['exportWithMedia3']>[0] | null = null;
    const fallbackCalls: string[] = [];

    const media3Plugin: Media3ExportPluginInterface = {
      async getCapabilities() {
        return {
          supported: true,
          engine: 'Media3Transformer',
          sdkInt: 33,
          model: 'SM-T510',
          totalRamMb: 2048,
          availableRamMb: 900,
          lowMemory: true,
        };
      },
      async openMediaStage(opts) {
        return { mediaId: opts.mediaId, path: `/cache/media3/${opts.mediaId}.${opts.extension}` };
      },
      async writeMediaChunk(opts) {
        return { bytesWritten: opts.data.length };
      },
      async finishMediaStage(opts) {
        return {
          mediaId: opts.mediaId,
          path: `/cache/media3/${opts.mediaId}.png`,
          uri: `file:///cache/media3/${opts.mediaId}.png`,
          sizeBytes: 2048,
        };
      },
      async exportWithMedia3(opts) {
        exportPayload = opts;
        return {
          engine: 'Media3Transformer',
          nativeUri: 'content://media/external/video/media/42',
          previewUri: 'file:///cache/preview.mp4',
          savedLocation: 'Movies/Wero Studio',
          savedToGallery: true,
          fileName: opts.fileName,
          fileSizeBytes: 512000,
          durationSec: 9,
          outputWidth: opts.width,
          outputHeight: opts.height,
          actualFps: opts.fps,
          videoEncoderName: 'OMX.Exynos.avc.enc',
          audioIncluded: false,
          elapsedRealMs: 2100,
          effectiveSpeedX: 4.29,
        };
      },
      async cancelMedia3Export() {
        return { cancelled: true };
      },
    };

    const result = await runCleanExport({
      caller: 'manual_export',
      timings: makeTimings(),
      settings: makeSettings({ exportResolution: '720p', exportFps: 24 }),
      totalDuration: 9,
      mediaMap: new Map(),
      mediaItems: makeMediaItems(),
      adapters: {
        isNativeSupported: () => true,
        media3Plugin,
        plugin: makeCleanFallbackPlugin(fallbackCalls),
        renderFrameToBase64: () => 'AAAA',
        renderStaticScenePng: () => {
          pngRenderCount += 1;
          return 'data:image/png;base64,iVBORw0KGgo=';
        },
      },
    });

    assert.equal(result.inputMode, 'media3_transformer');
    assert.equal(result.route, 'clean_native');
    assert.equal(result.sizeBytes, 512000);
    assert.equal(pngRenderCount, 2); // 1 for title PNG + 1 for video overlay PNG (NOT per frame!)
    assert.equal(fallbackCalls.length, 0);
    assert.ok(exportPayload);
    assert.equal(exportPayload!.videoItems.length, 2);
    assert.equal(exportPayload!.videoItems[0].kind, 'image');
    assert.equal(exportPayload!.videoItems[1].kind, 'video');
    assert.equal(exportPayload!.videoItems[1].trimStartMs, 2500);
    assert.equal(exportPayload!.videoItems[1].trimEndMs, 8500);
    assert.ok(exportPayload!.videoItems[1].overlayPngPath);
  });

  it('Media3 hata verdiğinde kullanıcıya hata fırlatmadan otomatik olarak CleanExport fallback yapar', async () => {
    const fallbackCalls: string[] = [];
    const failingMedia3: Media3ExportPluginInterface = {
      async getCapabilities() {
        return {
          supported: true,
          engine: 'Media3Transformer',
          sdkInt: 29,
          model: 'SM-T510',
          totalRamMb: 2048,
          availableRamMb: 600,
          lowMemory: true,
        };
      },
      async openMediaStage(opts) {
        return { mediaId: opts.mediaId, path: `/cache/${opts.mediaId}.${opts.extension}` };
      },
      async writeMediaChunk(opts) {
        return { bytesWritten: opts.data.length };
      },
      async finishMediaStage(opts) {
        return {
          mediaId: opts.mediaId,
          path: `/cache/${opts.mediaId}.png`,
          uri: `file:///cache/${opts.mediaId}.png`,
          sizeBytes: 1024,
        };
      },
      async exportWithMedia3() {
        throw new Error('ERROR_CODE_ENCODING_FAILED');
      },
      async cancelMedia3Export() {
        return { cancelled: true };
      },
    };

    const result = await runCleanExport({
      caller: 'manual_export',
      timings: makeTimings().slice(0, 1),
      settings: makeSettings({ exportResolution: '720p', exportFps: 24 }),
      totalDuration: 3,
      mediaMap: new Map(),
      adapters: {
        isNativeSupported: () => true,
        media3Plugin: failingMedia3,
        plugin: makeCleanFallbackPlugin(fallbackCalls),
        renderFrameToBase64: () => 'AAAA',
        renderStaticScenePng: () => 'data:image/png;base64,iVBORw0KGgo=',
      },
    });

    assert.equal(result.route, 'clean_native');
    assert.equal(result.inputMode, 'surface');
    assert.ok(fallbackCalls.includes('clean:startSession'));
    assert.ok(fallbackCalls.includes('clean:finishSession'));
  });

  it('Android Gradle, MainActivity ve Media3ExportPlugin.kt dosyaları eksiksiz yapılandırılmıştır ve CleanExportPlugin.kt korunmuştur', () => {
    const varsGradle = fs.readFileSync(path.resolve(process.cwd(), 'android/variables.gradle'), 'utf-8');
    const appGradle = fs.readFileSync(path.resolve(process.cwd(), 'android/app/build.gradle'), 'utf-8');
    const mainActivity = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/MainActivity.java'),
      'utf-8'
    );
    const media3Kt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/Media3ExportPlugin.kt'),
      'utf-8'
    );
    const cleanKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/CleanExportPlugin.kt'),
      'utf-8'
    );

    assert.match(varsGradle, /androidxMedia3Version\s*=\s*'1\.6\.1'/);
    assert.match(appGradle, /androidx\.media3:media3-transformer:\$androidxMedia3Version/);
    assert.match(appGradle, /androidx\.media3:media3-effect:\$androidxMedia3Version/);
    assert.match(appGradle, /androidx\.media3:media3-common:\$androidxMedia3Version/);
    assert.match(appGradle, /androidx\.media3:media3-exoplayer:\$androidxMedia3Version/);
    assert.match(mainActivity, /registerPlugin\(Media3ExportPlugin\.class\)/);
    assert.match(mainActivity, /registerPlugin\(CleanExportPlugin\.class\)/);
    assert.match(media3Kt, /@PluginMethod\s+fun exportWithMedia3/);
    assert.match(media3Kt, /EditedMediaItemSequence/);
    assert.match(media3Kt, /setImageDurationMs/);
    assert.match(media3Kt, /BitmapOverlay/);
    assert.match(media3Kt, /OverlayEffect/);
    assert.match(media3Kt, /StaticOverlaySettings/);
    assert.match(media3Kt, /Presentation\.createForWidthAndHeight/);
    assert.match(media3Kt, /transformer\.getProgress\(holder\)/);
    assert.match(media3Kt, /PROGRESS_POLL_INTERVAL_MS = 500L/);
    assert.match(media3Kt, /recycle\(\)/);
    assert.doesNotMatch(cleanKt, /import\s+androidx\.media3/);
  });
});
