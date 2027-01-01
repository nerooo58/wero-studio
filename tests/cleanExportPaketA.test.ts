import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CLEAN_EXPORT_SCENES_PER_CHUNK,
  DEFAULT_CLEAN_EXPORT_PROFILE,
  buildCleanExportConfig,
  ensureExportMediaReadinessGate,
  isStaticCacheableScene,
  partitionTimingsIntoChunks,
  resolveCleanExportProfile,
  runCleanExport,
} from '../src/engine/cleanExportEngine.ts';
import type { MediaItem, ProjectSettings, Scene, SceneTiming } from '../src/types.ts';
import type { MediaAssetEntry } from '../src/scenes/common.ts';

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

function makeTitleScene(id: string, duration = 4): Scene {
  return {
    id,
    type: 'title',
    templateId: 1,
    title: `Başlık ${id}`,
    subtitle: 'Alt metin',
    kicker: '',
    duration,
    transition: 'none',
    transitionDuration: 0.25,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
}

function makeListScene(id: string, duration = 4): Scene {
  return {
    id,
    type: 'list',
    templateId: 1,
    title: `Liste ${id}`,
    subtitle: '',
    duration,
    transition: 'none',
    transitionDuration: 0.25,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    style: 'numbered',
    items: [{ id: 'li_1', title: 'Madde 1', value: '' }],
  };
}

function makeCardsScene(id: string, duration = 4): Scene {
  return {
    id,
    type: 'cards',
    templateId: 1,
    title: `Kartlar ${id}`,
    subtitle: '',
    duration,
    transition: 'none',
    transitionDuration: 0.25,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    cards: [{ id: 'cd_1', label: '01', title: 'Kart', description: 'Açıklama' }],
  };
}

function makeMediaScene(id: string, mediaId: string, duration = 3): Scene {
  return {
    id,
    type: 'media',
    templateId: 1,
    title: '',
    subtitle: '',
    duration,
    transition: 'none',
    transitionDuration: 0.2,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: false,
    muteVideo: true,
    mediaStartOffset: 0,
    mediaId,
  };
}

describe('Paket A: Hızlı, Çökmesiz ve Segment Bazlı CleanExport Motoru', () => {
  it('varsayılan güvenli export profili 1280x720 @ 24 FPS olarak çözülür ve 720p30/1080p seçimlerini korur', () => {
    assert.deepEqual(DEFAULT_CLEAN_EXPORT_PROFILE, { resolution: '720p', fps: 24 });
    assert.ok(CLEAN_EXPORT_SCENES_PER_CHUNK >= 10 && CLEAN_EXPORT_SCENES_PER_CHUNK <= 15);

    const cfgDefault = buildCleanExportConfig({ caller: 'manual_export', settings: makeSettings() });
    assert.equal(cfgDefault.width, 1280);
    assert.equal(cfgDefault.height, 720);
    assert.equal(cfgDefault.requestedFps, 24);

    assert.deepEqual(resolveCleanExportProfile(makeSettings({ exportResolution: '720p', exportFps: 30 })), {
      resolution: '720p',
      fps: 30,
    });
    assert.deepEqual(resolveCleanExportProfile(makeSettings({ exportResolution: '1080p', exportFps: 30 })), {
      resolution: '1080p',
      fps: 30,
    });
  });

  it('86 sahneli projeyi 10-15 sahnelik kesintisiz ve çakışmasız chunk parçalarına böler', () => {
    const timings: SceneTiming[] = [];
    let t = 0;
    for (let i = 0; i < 86; i++) {
      const dur = 3;
      timings.push({ scene: makeTitleScene(`sc_${i}`, dur), index: i, start: t, end: t + dur });
      t += dur;
    }
    const fps = 24;
    const totalFrames = Math.round(t * fps);
    const chunks = partitionTimingsIntoChunks(timings, totalFrames, fps, CLEAN_EXPORT_SCENES_PER_CHUNK);

    assert.equal(chunks.length, Math.ceil(86 / CLEAN_EXPORT_SCENES_PER_CHUNK));
    assert.equal(chunks[0].startFrameIndex, 0);
    assert.equal(chunks[chunks.length - 1].endFrameIndex, totalFrames);

    let coveredFrames = 0;
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      assert.equal(c.chunkIndex, i);
      assert.ok(c.timings.length >= 1 && c.timings.length <= 15);
      if (i > 0) {
        assert.equal(c.startFrameIndex, chunks[i - 1].endFrameIndex);
      }
      coveredFrames += c.endFrameIndex - c.startFrameIndex;
    }
    assert.equal(coveredFrames, totalFrames);
  });

  it('lazyVideos=true iken Pre-Export Media Readiness Gate hiçbir video decoder açmaz ve eksik videoyu bildirir', async () => {
    const timings: SceneTiming[] = [
      { scene: makeMediaScene('s1', 'vid_1', 3), index: 0, start: 0, end: 3 },
      { scene: makeMediaScene('s2', 'vid_missing', 3), index: 1, start: 3, end: 6 },
      { scene: makeMediaScene('s3', 'img_1', 3), index: 2, start: 6, end: 9 },
    ];
    const mediaItems: MediaItem[] = [
      { id: 'vid_1', name: 'k1.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:v1', size: 1000 },
      { id: 'vid_missing', name: 'yok.mp4', kind: 'video', mimeType: 'video/mp4', url: '', size: 1000 },
      { id: 'img_1', name: 'foto.jpg', kind: 'image', mimeType: 'image/jpeg', url: 'blob:i1', size: 1000 },
    ];
    const decodedIds: string[] = [];

    const gate = await ensureExportMediaReadinessGate({
      timings,
      mediaMap: new Map(),
      mediaItems,
      lazyVideos: true,
      decodeMediaItem: async (item) => {
        decodedIds.push(item.id);
        return {
          element: { complete: true, naturalWidth: 1280, naturalHeight: 720 } as unknown as HTMLImageElement,
          kind: 'image',
          width: 1280,
          height: 720,
        };
      },
    });

    assert.deepEqual(decodedIds, ['img_1'], 'Video kaynakları export öncesinde decode edilmemeli');
    assert.deepEqual(gate.lazyVideoIds, ['vid_1']);
    assert.deepEqual(gate.failedIds, ['vid_missing']);
    assert.ok(gate.warningMessage?.includes('yok.mp4'));
  });

  it('static cache title, list, cards ve sabit fotoğraf sahnelerini 1 kez çizip native cache hit ile tekrar kullanır; tek video decoder sınırı korunur', async () => {
    const imgEntry: MediaAssetEntry = {
      element: { complete: true, naturalWidth: 1280, naturalHeight: 720 } as unknown as HTMLImageElement,
      kind: 'image',
      width: 1280,
      height: 720,
    };
    const mediaMap = new Map<string, MediaAssetEntry>([['img_static', imgEntry]]);
    const mediaItems: MediaItem[] = [
      { id: 'img_static', name: 'sabit.jpg', kind: 'image', mimeType: 'image/jpeg', url: 'blob:img', size: 1000 },
      { id: 'vid_a', name: 'a.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:va', size: 2000 },
      { id: 'vid_b', name: 'b.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:vb', size: 2000 },
    ];

    assert.equal(isStaticCacheableScene(makeTitleScene('t1'), mediaMap), true);
    assert.equal(isStaticCacheableScene(makeListScene('l1'), mediaMap), true);
    assert.equal(isStaticCacheableScene(makeCardsScene('c1'), mediaMap), true);
    assert.equal(isStaticCacheableScene(makeMediaScene('m_img', 'img_static'), mediaMap), true);
    assert.equal(
      isStaticCacheableScene(
        makeMediaScene('m_vid', 'vid_a'),
        mediaMap,
        new Map(mediaItems.map((m) => [m.id, m]))
      ),
      false
    );

    // 14 scenes -> forces 2 chunks (12 + 2) to verify chunk lifecycle & decoder teardown
    const timings: SceneTiming[] = [];
    let t = 0;
    for (let i = 0; i < 14; i++) {
      const scene =
        i === 0
          ? makeTitleScene(`s_${i}`, 5) // long hold span > MAX_FRAME_DEDUP_BATCH
          : i === 1
            ? makeListScene(`s_${i}`, 4)
            : i === 2
              ? makeCardsScene(`s_${i}`, 4)
              : i === 3
                ? makeMediaScene(`s_${i}`, 'vid_a', 1)
                : i === 4
                  ? makeMediaScene(`s_${i}`, 'vid_b', 1)
                  : makeMediaScene(`s_${i}`, 'img_static', 3);
      timings.push({ scene, index: i, start: t, end: t + scene.duration });
      t += scene.duration;
    }

    let openVideoDecoders = 0;
    let peakOpenVideoDecoders = 0;
    const chunkStarts: number[] = [];
    const chunkFinishes: number[] = [];
    let cacheHitsSent = 0;
    const holdRendersByScene = new Map<string, number>();

    const result = await runCleanExport({
      caller: 'manual_export',
      timings,
      settings: makeSettings(),
      totalDuration: t,
      mediaMap,
      mediaItems,
      adapters: {
        isNativeSupported: () => true,
        decodeMediaItem: async (item) => {
          if (item.kind === 'video') {
            openVideoDecoders++;
            peakOpenVideoDecoders = Math.max(peakOpenVideoDecoders, openVideoDecoders);
            const fakeVideo = {
              readyState: 2,
              videoWidth: 1280,
              videoHeight: 720,
              pause() {},
              removeAttribute() {
                openVideoDecoders = Math.max(0, openVideoDecoders - 1);
              },
              load() {},
            } as unknown as HTMLVideoElement;
            return { element: fakeVideo, kind: 'video', width: 1280, height: 720 };
          }
          return imgEntry;
        },
        renderFrameToBase64: ({ dedupKey }) => {
          if (dedupKey.startsWith('hold:')) {
            holdRendersByScene.set(dedupKey, (holdRendersByScene.get(dedupKey) ?? 0) + 1);
          }
          return 'ZmFrZQ==';
        },
        plugin: {
          startSession: async (opts) => {
            assert.equal(opts.segmentedMode, true);
            assert.equal(opts.width, 1280);
            assert.equal(opts.height, 720);
            assert.equal(opts.fps, 24);
            return {
              sessionId: 'sess_paketa',
              actualWidth: 1280,
              actualHeight: 720,
              actualFps: 24,
              inputMode: 'surface',
              videoEncoderName: 'c2.android.avc.encoder',
              downgraded: false,
              downgradeTag: '',
              downgradeNotice: null,
            };
          },
          startChunk: async ({ chunkIndex }) => {
            chunkStarts.push(chunkIndex);
            return { chunkIndex, videoEncoderName: 'c2.android.avc.encoder', inputMode: 'surface' };
          },
          finishChunk: async ({ chunkIndex }) => {
            chunkFinishes.push(chunkIndex);
            return { chunkIndex, fileSizeBytes: 64_000, framesWritten: 100, lastPtsUs: 1_000_000 };
          },
          pushFrame: async (opts) => {
            if (opts.useCachedFrame) {
              cacheHitsSent++;
              assert.equal(opts.dataBase64, '');
            }
            return {
              accepted: true,
              frameIndex: opts.frameIndex,
              repeatCount: opts.repeatCount,
              framesWritten: opts.frameIndex + opts.repeatCount,
              inputMode: 'surface',
              cacheHit: Boolean(opts.useCachedFrame),
            };
          },
          openAudioStage: async ({ audioId }) => ({ audioId }),
          writeAudioChunk: async () => ({ bytesWritten: 0 }),
          finishAudioStage: async ({ audioId }) => ({ audioId, path: '' }),
          finishSession: async () => ({
            nativeUri: 'content://media/external/video/media/888',
            previewUri: null,
            savedLocation: 'Movies/Wero Studio',
            savedToGallery: true,
            fileName: 'paketa.mp4',
            fileSizeBytes: 2 * 1024 * 1024,
            durationSec: t,
            outputWidth: 1280,
            outputHeight: 720,
            actualFps: 24,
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

    assert.deepEqual(chunkStarts, [0, 1]);
    assert.deepEqual(chunkFinishes, [0, 1]);
    assert.equal(peakOpenVideoDecoders, 1, 'Aynı anda en fazla 1 aktif video decoder açık olmalı');
    assert.equal(openVideoDecoders, 0, 'Export bitince açık video decoder kalmamalı');
    assert.ok(cacheHitsSent > 0, 'Statik kare önbelleği native useCachedFrame göndermeli');
    for (const [key, count] of holdRendersByScene.entries()) {
      assert.equal(count, 1, `Statik hold kare yalnızca 1 kez çizilmeli: ${key}`);
    }
    assert.equal(result.framesRendered + result.framesReused, result.totalFrames);
  });

  it('CleanExportPlugin.kt lazy-open audio, chunk remux, static bitmap cache, KEY_I_FRAME_INTERVAL=2 ve software fallback içerir', () => {
    const cleanKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/CleanExportPlugin.kt'),
      'utf-8'
    );
    assert.match(cleanKt, /SAFE_I_FRAME_INTERVAL_SEC\s*=\s*2/);
    assert.match(cleanKt, /DEFAULT_SAFE_WIDTH\s*=\s*1280/);
    assert.match(cleanKt, /DEFAULT_SAFE_HEIGHT\s*=\s*720/);
    assert.match(cleanKt, /DEFAULT_SAFE_FPS\s*=\s*24/);
    assert.match(cleanKt, /c2\.android\.avc\.encoder/);
    assert.match(cleanKt, /OMX\.google\.h264\.encoder/);
    assert.match(cleanKt, /no_memory/);
    assert.match(cleanKt, /0xffffec77/);
    assert.match(cleanKt, /fun startChunk\(/);
    assert.match(cleanKt, /fun finishChunk\(/);
    assert.match(cleanKt, /remuxChunksVideoOnly/);
    assert.match(cleanKt, /copyChunksVideoSamplesLossless/);
    assert.match(cleanKt, /LazyAudioTrackState/);
    assert.match(cleanKt, /cachedStaticBitmap/);
    assert.match(cleanKt, /completedChunks\.forEach\s*\{\s*deleteQuietly/);
  });
});
