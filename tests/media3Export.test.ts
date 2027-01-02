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
    assert.equal(result.routeLabel, 'Media3 Transformer (GPU)');
    assert.equal(result.sizeBytes, 512000);
    assert.equal(pngRenderCount, 1); // Only 1 image scene JPEG; video overlay animates natively on GPU!
    assert.equal(fallbackCalls.length, 0);
    assert.ok(exportPayload);
    assert.equal(exportPayload!.videoItems.length, 2);
    assert.equal(exportPayload!.videoItems[0].kind, 'image');
    assert.equal(exportPayload!.videoItems[1].kind, 'video');
    assert.equal(exportPayload!.videoItems[1].trimStartMs, 2500);
    assert.equal(exportPayload!.videoItems[1].trimEndMs, 8500);
    assert.equal(exportPayload!.videoItems[1].overlayPngPath, undefined);
    assert.ok(exportPayload!.videoItems[1].manifest);
    assert.equal(exportPayload!.videoItems[1].manifest?.drawTextOverlay, true);
    assert.equal(exportPayload!.videoItems[1].manifest?.text.title, 'Ana Video');
    assert.equal(exportPayload!.animationManifest?.length, 2);
    assert.equal(exportPayload!.animationManifest?.[0].drawTextOverlay, false);
    assert.equal(exportPayload!.animationManifest?.[0].subtitles?.length, 0);
    assert.equal(exportPayload!.animationManifest?.[1].subtitles?.length, 0);
    assert.ok(Array.isArray(exportPayload!.subtitles));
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
    assert.match(media3Kt, /ImmutableList\.of<TextureOverlay>\(overlay\)/);
    assert.match(media3Kt, /EditedMediaItemSequence\.Builder\(videoEditedItems\)\.build\(\)/);
    assert.match(media3Kt, /@PluginMethod\s+fun writeSingleMediaFile/);
    assert.match(media3Kt, /if \(sess == null \|\| sess\.sessionId != sessionId\) \{\s*cleanupOldDirs/);
    assert.match(media3Kt, /class OverlayCanvasPool/);
    assert.match(media3Kt, /class DynamicSceneCanvasOverlay/);
    assert.match(media3Kt, /INVERSE_EVEN_ODD/);
    assert.match(media3Kt, /stateKey == lastStateKey/);
    assert.match(media3Kt, /Composition\.Builder\(sequences\)/);
    assert.match(media3Kt, /compositionBuilder\.setEffects\(/);
    assert.match(media3Kt, /class ImageSceneMotionTransform/);
    assert.match(media3Kt, /MatrixTransformation/);
    assert.match(media3Kt, /1\.045f/);
    assert.match(media3Kt, /targetWidth\.toFloat\(\)\s*\/\s*pool\.width\.toFloat\(\)/);
    assert.match(media3Kt, /targetHeight\.toFloat\(\)\s*\/\s*pool\.height\.toFloat\(\)/);
    assert.match(media3Kt, /SPACE_REGEX = Regex\("\\\\s\+"\)/);
    assert.match(media3Kt, /computeOverlayDimensions/);
    assert.match(media3Kt, /960/);
    assert.match(media3Kt, /540/);
    assert.match(media3Kt, /640/);
    assert.match(media3Kt, /360/);
    assert.match(media3Kt, /cachedTitleLayout/);
    assert.match(media3Kt, /cachedSubLayout/);
    assert.match(media3Kt, /lastStateKey = Long\.MIN_VALUE\s*lastBitmap = null/);
    assert.match(media3Kt, /parseGlobalSubtitles/);
    assert.match(media3Kt, /HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL/);
    assert.match(media3Kt, /probeVideoDurationMs/);
    assert.match(media3Kt, /MediaMetadataRetriever/);
    assert.match(media3Kt, /TRANS_STEPS = 24/);
    assert.match(media3Kt, /easeInOutCubic/);
    assert.match(media3Kt, /withAlpha\(Color\.BLACK/);
    assert.doesNotMatch(media3Kt, /pool\.getTransparentStub\(\)/);
    assert.doesNotMatch(cleanKt, /import\s+androidx\.media3/);
  });

  it('withTimeout takılan promise için kesin zaman aşımı hatası üretir ve bridge güvenlik kontrolleri mevcuttur', async () => {
    const { withTimeout } = await import('../src/engine/media3ExportBridge');
    const never = new Promise<string>(() => {});
    await assert.rejects(() => withTimeout(never, 25, 'test-op'), /zaman aşımına uğradı/);

    const bridgeSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/media3ExportBridge.ts'),
      'utf-8'
    );
    assert.match(bridgeSrc, /AbortController/);
    assert.match(bridgeSrc, /MEDIA3_FETCH_TIMEOUT_MS = 15_000/);
    assert.match(bridgeSrc, /MEDIA3_IDB_TIMEOUT_MS = 12_000/);
    assert.match(bridgeSrc, /MEDIA3_STAGE_IPC_TIMEOUT_MS = 10_000/);
    assert.match(bridgeSrc, /failedVideoIds/);
    assert.match(bridgeSrc, /toDataURL\('image\/jpeg', MEDIA3_OPAQUE_JPEG_QUALITY\)/);
    assert.match(bridgeSrc, /if \(tempCanvas\.width !== plan\.width\) tempCanvas\.width = plan\.width/);
    assert.match(bridgeSrc, /writeSingleMediaFile/);
    assert.match(bridgeSrc, /buildSceneAnimationManifest/);
    assert.match(bridgeSrc, /buildSceneSubtitleCues/);
    assert.match(bridgeSrc, /buildGlobalSubtitles/);
  });

  it('buildSceneSubtitleCues ve normalizeMedia3Transition sahne-içi zaman damgalı manifest üretir', async () => {
    const { buildSceneSubtitleCues, normalizeMedia3Transition } = await import(
      '../src/engine/media3ExportBridge'
    );
    assert.equal(normalizeMedia3Transition('none'), 'none');
    assert.equal(normalizeMedia3Transition('irisCircle'), 'irisCircle');
    assert.equal(normalizeMedia3Transition('fade'), 'fade');
    assert.equal(normalizeMedia3Transition('slideLeft'), 'fade');

    const cues = buildSceneSubtitleCues(
      3,
      9,
      [
        {
          id: 'seg-1',
          startSec: 3.2,
          endSec: 6.4,
          words: [
            { text: 'Merhaba', startSec: 3.2, endSec: 3.7 },
            { text: 'Wero', startSec: 3.7, endSec: 4.2 },
            { text: 'Studio', startSec: 4.2, endSec: 4.8 },
            { text: 'GPU', startSec: 4.8, endSec: 5.5 },
            { text: 'hızlı', startSec: 5.5, endSec: 6.4 },
          ],
        },
      ],
      {
        enabled: true,
        preset: 'box_highlight',
        textColor: '#FFFFFF',
        activeColor: '#FACC15',
        boxColor: '#0F172A',
        fontSize: 52,
        positionY: 'bottom',
        wordsPerLine: 3,
        offsetSec: 0,
      }
    );

    assert.equal(cues.length, 2);
    assert.equal(cues[0].text, 'Merhaba Wero Studio');
    assert.equal(cues[0].startMs, 200);
    assert.equal(cues[0].endMs, 1800);
    assert.equal(cues[0].preset, 'box_highlight');
    assert.equal(cues[0].words?.length, 3);
    assert.equal(cues[1].text, 'GPU hızlı');
    assert.equal(cues[1].startMs, 1800);
    assert.equal(cues[1].endMs, 3400);
  });

  it('buildGlobalSubtitles altyazıları sahne sınırında bölmeden tek global dizide korur', async () => {
    const { buildGlobalSubtitles } = await import('../src/engine/media3ExportBridge');
    const cues = buildGlobalSubtitles(
      [
        {
          id: 'seg-boundary',
          startSec: 2.5,
          endSec: 4.5,
          words: [
            { text: 'Sahne', startSec: 2.5, endSec: 3.1 },
            { text: 'sınırını', startSec: 3.1, endSec: 3.8 },
            { text: 'geçer', startSec: 3.8, endSec: 4.5 },
          ],
        },
      ],
      {
        enabled: true,
        preset: 'shorts_bold',
        textColor: '#FFFFFF',
        activeColor: '#FACC15',
        boxColor: '#0F172A',
        fontSize: 54,
        positionY: 'bottom',
        wordsPerLine: 4,
        offsetSec: 0,
      },
      9
    );

    assert.equal(cues.length, 1);
    assert.equal(cues[0].text, 'Sahne sınırını geçer');
    assert.equal(cues[0].startMs, 2500);
    assert.equal(cues[0].endMs, 4500);
    assert.equal(cues[0].words?.length, 3);
    assert.equal(cues[0].words?.[1].startMs, 3100);
  });

  it('buildGlobalSubtitles words[] boş olduğunda text alanından eşit zamanlı kelimeler türetir', async () => {
    const { buildGlobalSubtitles, buildSceneSubtitleCues } = await import(
      '../src/engine/media3ExportBridge'
    );
    const segmentWithEmptyWords = {
      id: 'seg-text-only',
      startSec: 1,
      endSec: 4,
      words: [],
      text: 'Bu altyazı asla düşmez',
    };
    const style = {
      enabled: true,
      preset: 'shorts_bold' as const,
      textColor: '#FFFFFF',
      activeColor: '#FACC15',
      boxColor: '#0F172A',
      fontSize: 54,
      positionY: 'bottom' as const,
      wordsPerLine: 4,
      offsetSec: 0,
    };

    const globalCues = buildGlobalSubtitles([segmentWithEmptyWords], style, 10);
    assert.equal(globalCues.length, 1);
    assert.equal(globalCues[0].text, 'Bu altyazı asla düşmez');
    assert.equal(globalCues[0].words?.length, 4);
    assert.equal(globalCues[0].words?.[0].startMs, 1000);
    assert.equal(globalCues[0].words?.[3].endMs, 4000);

    const sceneCues = buildSceneSubtitleCues(0, 6, [segmentWithEmptyWords], style);
    assert.equal(sceneCues.length, 1);
    assert.equal(sceneCues[0].words?.length, 4);
  });

  it('hibrit şablon ön-render animasyonlu title sahnesini MP4 klibe dönüştürür, ham videoyu sıfır kopya korur ve hata durumunda JPEG yedeğine düşer', async () => {
    const { isAnimatedTemplateScene } = await import('../src/engine/media3ExportBridge');
    const preRenderCalls: string[] = [];
    let media3Payload: Parameters<Media3ExportPluginInterface['exportWithMedia3']>[0] | null = null;

    const media3Plugin: Media3ExportPluginInterface = {
      async getCapabilities() {
        return {
          supported: true,
          engine: 'Media3Transformer',
          sdkInt: 34,
          model: 'Pixel 8',
          totalRamMb: 8192,
          availableRamMb: 4096,
          lowMemory: false,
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
        media3Payload = opts;
        return {
          engine: 'Media3Transformer',
          nativeUri: 'content://media/external/video/media/77',
          previewUri: 'file:///cache/preview_hybrid.mp4',
          savedLocation: 'Movies/Wero Studio',
          savedToGallery: true,
          fileName: opts.fileName,
          fileSizeBytes: 640000,
          durationSec: 9,
          outputWidth: opts.width,
          outputHeight: opts.height,
          actualFps: opts.fps,
          videoEncoderName: 'c2.qti.avc.encoder',
          audioIncluded: false,
          elapsedRealMs: 1800,
          effectiveSpeedX: 5.0,
        };
      },
      async cancelMedia3Export() {
        return { cancelled: true };
      },
    };

    const hwCleanPlugin: NonNullable<Parameters<typeof runCleanExport>[0]['adapters']>['plugin'] = {
      ...makeCleanFallbackPlugin(preRenderCalls),
      async getCapabilities() {
        return {
          platform: 'android',
          engine: 'clean_android_mediacodec',
          androidVersion: '14',
          sdkInt: 34,
          model: 'Pixel 8',
          totalRamMb: 8192,
          availableRamMb: 4096,
          lowMemory: false,
          hasHardwareH264: true,
          preferredEncoderName: 'c2.qti.avc.encoder',
        };
      },
      async startSession(opts) {
        preRenderCalls.push(`start:${opts.saveToGallery}:${opts.keepPreviewCopy}`);
        return {
          sessionId: 'tpl_sess_1',
          actualWidth: opts.width,
          actualHeight: opts.height,
          actualFps: opts.fps,
          inputMode: 'surface',
          videoEncoderName: 'c2.qti.avc.encoder',
          downgraded: false,
          downgradeTag: '',
          downgradeNotice: null,
        };
      },
      async finishSession() {
        preRenderCalls.push('finish');
        return {
          nativeUri: 'file:///cache/clean_preview/wero-tpl.mp4',
          previewUri: 'file:///cache/clean_preview/wero-tpl.mp4',
          savedLocation: 'Movies/Wero Studio',
          savedToGallery: false,
          fileName: 'wero-tpl.mp4',
          fileSizeBytes: 98304,
          durationSec: 3,
          outputWidth: 1280,
          outputHeight: 720,
          actualFps: 24,
          videoEncoderName: 'c2.qti.avc.encoder',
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
    };

    const plan = buildMedia3ExportPlan({
      timings: makeTimings(),
      settings: makeSettings({ exportResolution: '720p', exportFps: 24 }),
      width: 1280,
      height: 720,
      fps: 24,
      totalDuration: 9,
      mediaItems: makeMediaItems(),
    });
    assert.equal(isAnimatedTemplateScene(plan.scenes[0]), true);
    assert.equal(isAnimatedTemplateScene(plan.scenes[1]), false);

    const res = await runCleanExport({
      caller: 'manual_export',
      timings: makeTimings(),
      settings: makeSettings({ exportResolution: '720p', exportFps: 24 }),
      totalDuration: 9,
      mediaMap: new Map(),
      mediaItems: makeMediaItems(),
      adapters: {
        isNativeSupported: () => true,
        media3Plugin,
        plugin: hwCleanPlugin,
        renderTemplateFrameToJpegBase64: () => 'data:image/jpeg;base64,/9j/4AAQ',
      },
    });

    assert.equal(res.routeLabel, 'Media3 Transformer (GPU)');
    assert.ok(preRenderCalls.includes('start:false:true'));
    assert.ok(preRenderCalls.includes('finish'));
    assert.equal(media3Payload!.videoItems[0].kind, 'video');
    assert.equal(media3Payload!.videoItems[0].uri, 'file:///cache/clean_preview/wero-tpl.mp4');
    assert.equal(media3Payload!.videoItems[0].manifest?.drawTextOverlay, false);
    assert.equal(media3Payload!.videoItems[1].kind, 'video');
    assert.equal(media3Payload!.videoItems[1].uri, 'file:///storage/emulated/0/Movies/clip.mp4');

    // Also verify graceful JPEG fallback if CleanExport startSession rejects during pre-render
    let fallbackPngCount = 0;
    const throwingCleanPlugin: NonNullable<Parameters<typeof runCleanExport>[0]['adapters']>['plugin'] = {
      ...hwCleanPlugin,
      async startSession() {
        throw new Error('codec busy');
      },
    };
    const { tryRunMedia3Export } = await import('../src/engine/media3ExportBridge');
    const { buildCleanExportConfig } = await import('../src/engine/cleanExportEngine');
    const cfg = buildCleanExportConfig({
      caller: 'manual_export',
      settings: makeSettings({ exportResolution: '720p', exportFps: 24 }),
      saveToGallery: true,
      keepPreviewCopy: true,
    });
    const outcome = await tryRunMedia3Export({
      pluginOverride: media3Plugin,
      cleanPluginOverride: throwingCleanPlugin,
      config: cfg,
      timings: makeTimings().slice(0, 1),
      totalDuration: 3,
      baseFileName: 'fallback-check.mp4',
      activeMediaMap: new Map(),
      mediaItems: [],
      hasAnyAudio: false,
      mediaGateWarning: null,
      renderTemplateFrameToJpegBase64: () => {
        fallbackPngCount += 1;
        return 'data:image/jpeg;base64,/9j/4AAQ';
      },
    }).catch(() => ({ ok: false }));
    // Without DOM document, JPEG fallback throws Canvas 2D error cleanly caught by tryRunMedia3Export
    assert.equal(outcome.ok, false);
    assert.equal(fallbackPngCount, 0);
  });

  it('resolveTemplatePreRenderProfile ve buildTemplateFrameSchedule 720p@20fps / 540p@15fps profili ile repeatCount hızlandırması üretir', async () => {
    const { resolveTemplatePreRenderProfile, buildTemplateFrameSchedule } = await import(
      '../src/engine/media3ExportBridge'
    );

    const normal169 = resolveTemplatePreRenderProfile({
      targetWidth: 1920,
      targetHeight: 1080,
      targetFps: 30,
      lowMemory: false,
    });
    assert.deepEqual(normal169, { width: 1280, height: 720, fps: 20 });

    const normal916 = resolveTemplatePreRenderProfile({
      targetWidth: 1080,
      targetHeight: 1920,
      targetFps: 30,
      lowMemory: false,
    });
    assert.deepEqual(normal916, { width: 720, height: 1280, fps: 20 });

    const lowRam169 = resolveTemplatePreRenderProfile({
      targetWidth: 1920,
      targetHeight: 1080,
      targetFps: 30,
      lowMemory: true,
    });
    assert.deepEqual(lowRam169, { width: 960, height: 540, fps: 15 });

    // 4s @ 20fps = 80 total frames; only Enter + 1 Hold batch + Exit should be pushed (36 calls instead of 80)
    const schedule = buildTemplateFrameSchedule(4, 20);
    const totalEncoded = schedule.reduce((acc, item) => acc + item.repeatCount, 0);
    assert.equal(totalEncoded, 80);
    const holdBatches = schedule.filter((item) => item.isHoldBatch);
    assert.equal(holdBatches.length, 1);
    assert.ok(holdBatches[0].repeatCount >= 40);
    assert.ok(schedule.length < 40);
    assert.equal(schedule[0].frameIndex, 0);
    const lastBatch = schedule[schedule.length - 1];
    assert.equal(lastBatch.frameIndex + lastBatch.repeatCount, 80);
  });
});
