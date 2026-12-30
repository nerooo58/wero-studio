import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES,
  MAX_CONCURRENT_VIDEO_DECODERS,
  MAX_TEXTURE_ATLAS_BUDGET_BYTES,
  MIN_TEXTURE_ATLAS_BUDGET_BYTES,
  TextureAtlasBudgetTracker,
  buildTimelineContractFromProject,
  choosePreferredPixelFormat,
  clampAtlasBudgetBytes,
  clampTextureSizeToOutput,
  evaluateContractEasing,
  evaluateDeclarativeTransform,
  frameIndexToPresentationTimeUs,
  layoutTextWordBoxes,
  resolveTemplateEngineRoute,
} from '../src/engine/timelineContract.ts';
import {
  DEFAULT_EXPORT_QUALITY_PROFILE,
  resolveUnifiedExportJobConfig,
  runUnifiedExportJob,
  runYouTubePrepareSequence,
} from '../src/engine/exportJobApi.ts';
import {
  clearDiagnosticBufferForTest,
  getDiagnosticBufferLines,
} from '../src/diagnostics/crashLogger.ts';
import { normalizeProjectSettings } from '../src/storage/studioStorage.ts';
import { DEFAULT_SUBTITLE_STYLE, SubtitleSegment } from '../src/subtitles/types.ts';
import { ProjectSettings, Scene, SceneTiming } from '../src/types.ts';

function makeBaseSettings(overrides?: Partial<ProjectSettings>): ProjectSettings {
  const base = normalizeProjectSettings();
  return {
    ...base,
    exportResolution: undefined,
    exportFps: undefined,
    ...overrides,
  };
}

function makeTiming(scene: Scene, start: number, end: number, index = 0): SceneTiming {
  return { scene, start, end, index };
}

describe('Wero Studio v1.0.62 — Tek-Motor Export Mimarisi (Faz 1)', () => {
  it('Dışa Aktar ve YouTube İçin Hazırla birebir aynı varsayılan profil (1080p 30 FPS) ve ayarları üretir', () => {
    assert.deepEqual(DEFAULT_EXPORT_QUALITY_PROFILE, { resolution: '1080p', fps: 30 });

    const timings = [
      makeTiming(
        {
          id: 's1',
          type: 'title',
          templateId: 1,
          title: 'Merhaba Dünya',
          subtitle: 'Wero Studio Test',
          kicker: '',
          duration: 4,
          transition: 'fade',
          transitionDuration: 0.4,
          motionStyle: 'smooth',
          textAnimation: 'normal',
        },
        0,
        4
      ),
    ];
    const settings = makeBaseSettings();

    const manualCfg = resolveUnifiedExportJobConfig({
      caller: 'manual_export',
      timings,
      settings,
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    });
    const ytCfg = resolveUnifiedExportJobConfig({
      caller: 'youtube_prepare',
      timings,
      settings,
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    });

    assert.deepEqual(manualCfg.requestedProfile, { resolution: '1080p', fps: 30 });
    assert.deepEqual(ytCfg.requestedProfile, manualCfg.requestedProfile);
    assert.deepEqual(ytCfg.effectiveSettings, manualCfg.effectiveSettings);
    assert.equal(manualCfg.maxConcurrentDecoders, 2);
    assert.equal(ytCfg.maxConcurrentDecoders, MAX_CONCURRENT_VIDEO_DECODERS);
    assert.equal(manualCfg.textureAtlasBudgetBytes, DEFAULT_TEXTURE_ATLAS_BUDGET_BYTES);
    assert.equal(ytCfg.textureAtlasBudgetBytes, manualCfg.textureAtlasBudgetBytes);
    assert.equal(manualCfg.glShaderEngineEnabled, true);
    assert.deepEqual(ytCfg.timelineContract, manualCfg.timelineContract);
  });

  it('runUnifiedExportJob tek giriş noktası olarak çalışır, [ExportEngine] loglar ve düşümde dosya eki uygular', async () => {
    clearDiagnosticBufferForTest();
    const timings = [
      makeTiming(
        {
          id: 's1',
          type: 'title',
          templateId: 1,
          title: 'Test Başlık',
          subtitle: '',
          kicker: '',
          duration: 5,
          transition: 'zoomIn',
          transitionDuration: 0.4,
          motionStyle: 'smooth',
          textAnimation: 'normal',
        },
        0,
        5
      ),
    ];
    const ac = new AbortController();

    const res = await runUnifiedExportJob({
      caller: 'youtube_prepare',
      timings,
      settings: makeBaseSettings({ exportResolution: '1080p', exportFps: 60 }),
      totalDuration: 5,
      mediaMap: new Map(),
      masterAudioEl: null,
      hasAnyAudio: false,
      mediaItems: [],
      signal: ac.signal,
      adapters: {
        shouldTryNative: true,
        runNative: async () => ({
          output: {
            fileName: 'wero-project.mp4',
            mimeType: 'video/mp4',
            extension: 'mp4',
            sizeBytes: 12_500_000,
            blob: null,
            previewUrl: 'file:///cache/p.mp4',
            nativeUri: 'content://media/external/video/media/99',
            previewUri: 'file:///cache/p.mp4',
            savedLocation: 'Movies/Wero Studio',
            requestedResolution: '1080p',
            requestedFps: 60,
            actualResolution: '1080p',
            actualFps: 30,
            downgradeNotice: null,
            engineRouteUsed: 'gl_shader',
          },
          durationMs: 5000,
          timestampsMonotonic: true,
          playable: true,
        }),
        runJsFallback: async () => {
          throw new Error('JS yedek çağrılmamalı');
        },
      },
    });

    assert.equal(res.route, 'media3_native');
    assert.equal(res.engineRouteUsed, 'gl_shader');
    assert.equal(res.downgrade.downgraded, true);
    assert.equal(res.output.fileName, 'wero-project_1080p30.mp4');
    assert.ok(res.output.downgradeNotice && res.output.downgradeNotice.includes('1080p 30 FPS'));

    const logs = getDiagnosticBufferLines();
    assert.ok(logs.some((l) => l.includes('[ExportEngine]') && l.includes('decoderLimit=2')));
  });

  it('runYouTubePrepareSequence kapak + AI başlık/açıklama hazırlığını yalnızca export bittikten sonra başlatır', async () => {
    const events: string[] = [];
    await runYouTubePrepareSequence({
      runExport: async () => {
        events.push('export_start');
        await new Promise((r) => setTimeout(r, 15));
        events.push('export_done');
        return { sizeBytes: 5000 };
      },
      onPrepareAfterExport: async () => {
        events.push('prepare_start');
        events.push('prepare_done');
        return true;
      },
    });
    assert.deepEqual(events, ['export_start', 'export_done', 'prepare_start', 'prepare_done']);

    const failEvents: string[] = [];
    await assert.rejects(() =>
      runYouTubePrepareSequence({
        runExport: async () => {
          failEvents.push('export_fail');
          throw new Error('Export başarısız');
        },
        onPrepareAfterExport: async () => {
          failEvents.push('should_not_run');
        },
      })
    );
    assert.deepEqual(failEvents, ['export_fail']);
  });

  it('Tek saat kaynağı (frameIndex/fps -> us) ve paylaşılan easing/keyframe matematiği deterministiktir', () => {
    assert.equal(frameIndexToPresentationTimeUs(0, 30), 0);
    assert.equal(frameIndexToPresentationTimeUs(30, 30), 1_000_000);
    assert.equal(frameIndexToPresentationTimeUs(15, 30), 500_000);
    assert.equal(frameIndexToPresentationTimeUs(60, 60), 1_000_000);

    assert.equal(evaluateContractEasing(0, 'easeOutCubic'), 0);
    assert.equal(evaluateContractEasing(1, 'easeOutCubic'), 1);
    assert.ok(evaluateContractEasing(0.5, 'easeOutCubic') > 0.8);
    assert.ok(evaluateContractEasing(0.5, 'easeInCubic') < 0.2);

    const tfMid = evaluateDeclarativeTransform(
      [
        {
          timeUs: 0,
          easing: 'linear',
          transform: { x: 0, y: -0.2, scale: 0.8, rotationDeg: 0, alpha: 0 },
        },
        {
          timeUs: 1_000_000,
          easing: 'linear',
          transform: { x: 0.2, y: 0, scale: 1.0, rotationDeg: 0, alpha: 1 },
        },
      ],
      500_000
    );
    assert.equal(tfMid.alpha, 0.5);
    assert.ok(Math.abs(tfMid.x - 0.1) < 1e-6);
    assert.ok(Math.abs(tfMid.scale - 0.9) < 1e-6);
  });

  it('Tek JS metin layout geçişi deterministik kelime kutuları ve satır sarma üretir', () => {
    const boxes = layoutTextWordBoxes({
      words: [
        { text: 'Merhaba', startUs: 0, endUs: 400_000 },
        { text: 'Wero', startUs: 400_000, endUs: 800_000 },
        { text: 'Studio', startUs: 800_000, endUs: 1_200_000 },
        { text: 'dünyası!', startUs: 1_200_000, endUs: 1_700_000 },
      ],
      outputWidth: 1080,
      outputHeight: 1920,
      fontSizePx: 54,
      maxWidthRatio: 0.42,
      centerXRatio: 0.5,
      centerYRatio: 0.84,
      maxLines: 3,
      normalColor: '#FFFFFF',
      highlightColor: '#FACC15',
      highlightMode: 'color_sweep',
      defaultStartUs: 0,
      defaultEndUs: 1_700_000,
    });

    assert.equal(boxes.length, 4);
    assert.ok(boxes.some((b) => b.lineIndex === 1), 'Dar genişlikte kelimeler 2. satıra sarılmalı');
    for (const b of boxes) {
      assert.ok(b.width > 0 && b.height > 0);
      assert.ok(b.endUs > b.startUs);
      assert.equal(b.normalColor, '#FFFFFF');
      assert.equal(b.highlightColor, '#FACC15');
    }
  });

  it('TextureAtlasBudgetTracker 64–96 MB LRU bütçesini, RGB565 tercihini ve 1080p tavanını korur', () => {
    assert.equal(clampAtlasBudgetBytes(10 * 1024 * 1024), MIN_TEXTURE_ATLAS_BUDGET_BYTES);
    assert.equal(clampAtlasBudgetBytes(500 * 1024 * 1024), MAX_TEXTURE_ATLAS_BUDGET_BYTES);
    assert.equal(choosePreferredPixelFormat(false), 'RGB565');
    assert.equal(choosePreferredPixelFormat(true), 'ARGB_8888');

    // Never allow 4K texture inside 1080p output
    const clamped = clampTextureSizeToOutput(3840, 2160, 1920, 1080);
    assert.equal(clamped.wasClamped, true);
    assert.ok(clamped.width <= 1920 && clamped.height <= 1080);

    // LRU eviction under fixed 64 MB budget
    const tracker = new TextureAtlasBudgetTracker(64 * 1024 * 1024);
    // 1920x1080 ARGB_8888 = 8,294,400 B (~7.91 MiB); 10 textures (~79.1 MiB) exceed 64 MiB -> >=2 evicted
    for (let i = 0; i < 10; i++) {
      tracker.put({
        key: `tex_${i}`,
        width: 1920,
        height: 1080,
        needsAlpha: true,
        outputWidth: 1920,
        outputHeight: 1080,
      });
      if (i === 1) tracker.touch('tex_0'); // Keep tex_0 hotter than tex_1
    }
    assert.ok(tracker.currentUsedBytes <= tracker.budgetBytes);
    assert.ok(tracker.totalEvicted >= 2);
    assert.equal(tracker.has('tex_1'), false, 'En eski kullanılan tex_1 LRU ile tahliye edilmeli');
    tracker.releaseAll();
    assert.equal(tracker.currentUsedBytes, 0);
  });

  it('Çekirdek şablonları gl_shader yoluna, diğerlerini güvenli legacy_bitmap_fallback yoluna ayırır', () => {
    const coreScenes: Scene[] = [
      { id: 'c1', type: 'title', templateId: 1, title: 'Başlık', subtitle: '', kicker: '', duration: 3, transition: 'fade', transitionDuration: 0.3, motionStyle: 'smooth', textAnimation: 'normal' },
      { id: 'c2', type: 'stat', templateId: 1, title: 'Başarı', subtitle: 'Oranı', value: 99, prefix: '', suffix: '%', decimals: 0, barProgress: 0.99, showBar: true, unitLabel: 'Oran', duration: 3, transition: 'zoomIn', transitionDuration: 0.3, motionStyle: 'smooth', textAnimation: 'normal' },
      { id: 'c3', type: 'media', templateId: 2, title: 'Alt Bant', subtitle: 'Açıklama', layout: 'framed', fit: 'cover', showCaption: true, muteVideo: true, mediaStartOffset: 0, duration: 3, transition: 'slideLeft', transitionDuration: 0.3, motionStyle: 'smooth', textAnimation: 'normal' },
      { id: 'c4', type: 'cta', templateId: 1, title: 'Abone Ol', subtitle: '', channelName: 'Wero Studio', handle: '@wero', buttonText: 'Abone Ol', duration: 3, transition: 'fade', transitionDuration: 0.3, motionStyle: 'smooth', textAnimation: 'normal' },
    ];
    for (const sc of coreScenes) {
      assert.equal(resolveTemplateEngineRoute(sc, true).route, 'gl_shader');
      assert.equal(resolveTemplateEngineRoute(sc, false).route, 'legacy_bitmap_fallback');
    }

    const legacyScene: Scene = {
      id: 'l1',
      type: 'list',
      templateId: 1,
      title: 'A vs B',
      subtitle: '',
      style: 'comparison',
      items: [{ id: 'i1', title: 'Madde 1', value: '10' }],
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.3,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    assert.equal(resolveTemplateEngineRoute(legacyScene, true).route, 'legacy_bitmap_fallback');

    const subs: SubtitleSegment[] = [
      {
        id: 'sub1',
        startSec: 0,
        endSec: 2,
        words: [
          { text: 'Merhaba', startSec: 0, endSec: 1 },
          { text: 'dünya', startSec: 1, endSec: 2 },
        ],
      },
    ];
    const contract = buildTimelineContractFromProject({
      timings: [
        ...coreScenes.map((s, idx) => makeTiming(s, idx * 3, (idx + 1) * 3, idx)),
        makeTiming(legacyScene, 12, 16, coreScenes.length),
      ],
      settings: makeBaseSettings(),
      subtitles: subs,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, enabled: true },
    });
    assert.equal(contract.parity.glShaderScenes, 4);
    assert.equal(contract.parity.legacyFallbackScenes, 1);
    assert.equal(contract.parity.hasUnmigratedTemplates, true);
    assert.equal(contract.subtitles.length, 1);
    assert.equal(contract.subtitles[0].words.length, 2);
  });

  it('Android GL shader/atlas Kotlin dosyaları ve NativeExportPlugin sözleşmesi tam ve tek companion object yapısındadır', () => {
    const glDir = path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/export/gl');
    for (const file of [
      'WeroTimelineContract.kt',
      'WeroTextureAtlasManager.kt',
      'WeroShaderProgram.kt',
      'WeroTimelineGlEffect.kt',
    ]) {
      assert.ok(fs.existsSync(path.join(glDir, file)), `Eksik Kotlin GL dosyası: ${file}`);
    }

    const shaderKt = fs.readFileSync(path.join(glDir, 'WeroShaderProgram.kt'), 'utf-8');
    const atlasKt = fs.readFileSync(path.join(glDir, 'WeroTextureAtlasManager.kt'), 'utf-8');
    const pluginKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/NativeExportPlugin.kt'),
      'utf-8'
    );
    const nativeProjTs = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/nativeProjectExport.ts'),
      'utf-8'
    );

    assert.match(shaderKt, /class WeroShaderProgram[\s\S]*BaseGlShaderProgram/);
    assert.match(shaderKt, /uHighlightProgress/);
    assert.match(shaderKt, /1\.0 - vTexCoords\.y/);
    assert.match(atlasKt, /RGB_565/);
    assert.match(atlasKt, /ARGB_8888/);
    assert.match(atlasKt, /LinkedHashMap[\s\S]*true/);
    assert.match(pluginKt, /WeroTimelineGlEffect/);
    assert.match(pluginKt, /\[ExportEngine\]/);
    assert.equal((pluginKt.match(/companion object/g) || []).length, 1);
    assert.equal(nativeProjTs.includes('new OfflineAudioContext'), false);
    assert.match(nativeProjTs, /usedOfflineAudioContext:\s*false/);
  });
});
