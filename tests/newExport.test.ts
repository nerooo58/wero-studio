import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  AUDIO_CHUNK_FRAMES,
  AUDIO_PREROLL_SEC,
  DecodableVideoSampleLike,
  NEW_EXPORT_DEFAULT_QUALITY,
  NEW_EXPORT_FPS,
  NEW_EXPORT_QUALITY_ORDER,
  NEW_EXPORT_RESOLUTION,
  NewExportCancelledError,
  NewExportFailureError,
  buildNewExportErrorLog,
  buildNewExportFileName,
  buildNewExportProbeReportText,
  computeAudioChunkLayout,
  createChunkedAudioMixer,
  createEncoderBackpressureGate,
  createMediabunnyVideoPool,
  getNewExportQualityConfig,
  probeAllNewExportQualities,
  probeNewExportQualityPreset,
  resolveH264CodecCandidates,
  resolveProjectMusicDrops,
  resolveProjectSfxEvents,
  runNewExport,
} from '../src/engine/newExport.ts';
import {
  resolvePlayableVideoUrl,
  resolveYouTubeExportQuality,
} from '../src/engine/exportHelpers.ts';
import { computeNormalizedSpeechGain } from '../src/engine/audioLoudness.ts';
import { dbToLinear } from '../src/audio/sfxEngine.ts';
import { isDrawableSource } from '../src/scenes/mediaGuard.ts';
import { THEME_PALETTES } from '../src/presets.ts';
import { MediaItem, ProjectSettings, SceneTiming } from '../src/types.ts';
import { SpeechClip } from '../src/subtitles/types.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function makeDummySettings(format: '16:9' | '9:16' = '16:9'): ProjectSettings {
  return {
    format,
    palette: THEME_PALETTES[0],
    showWaveform: false,
    backgroundMotion: 'none',
    exportResolution: '1080p',
    exportFps: 30,
    masterAudioId: null,
    masterAudioVolume: 1,
    masterAudioMuted: false,
    bgMusicMediaId: null,
    bgMusicVolume: 0.3,
    bgMusicMuted: false,
    bgMusicLoop: true,
    bgMusicAutoDuck: true,
    bgMusicFadeInOut: true,
  };
}

test('buildNewExportFileName formats 720p 30fps MP4 file names cleanly', () => {
  const fixedDate = new Date('2027-01-02T03:04:05.000Z');
  assert.equal(
    buildNewExportFileName('16:9', fixedDate),
    'wero-16x9-720p-30fps-2027-01-02-03-04-05.mp4'
  );
  assert.equal(
    buildNewExportFileName('9:16', fixedDate),
    'wero-9x16-720p-30fps-2027-01-02-03-04-05.mp4'
  );
  assert.equal(NEW_EXPORT_FPS, 30);
  assert.equal(NEW_EXPORT_RESOLUTION, '720p');
});

test('buildNewExportErrorLog produces rich copyable diagnostic text', () => {
  const text = buildNewExportErrorLog({
    stage: 'Kare kare render ve H.264 kodlama',
    error: new Error('Encoder stalled on frame 42'),
    fileName: 'wero-beta-16x9-720p-30fps.mp4',
    width: 1280,
    height: 720,
    fps: 30,
    totalFrames: 300,
    encodedFrames: 42,
    bytesWritten: 524288,
    elapsedMs: 2450,
    codecCandidate: {
      codec: 'avc1.64001f',
      hardwareAcceleration: 'no-preference',
    },
    activeVideoEncoderConfig: {
      codec: 'avc1.64001f',
      width: 1280,
      height: 720,
      bitrate: 4_800_000,
      framerate: 30,
    },
    activeAudioEncoderConfig: null,
    traces: ['[+0.01s] Hedef: 1280x720 @ 30 FPS (300 kare)', '[+0.20s] Output.start()'],
  });

  assert.match(text, /WERO STUDIO EXPORT HATA KAYDI/);
  assert.match(text, /1280x720 @ 30 FPS/);
  assert.match(text, /42\/300/);
  assert.match(text, /524288/);
  assert.match(text, /Encoder stalled on frame 42/);
  assert.match(text, /avc1\.64001f/);
});

test('runNewExport immediately honors pre-aborted AbortSignal and releases sink & wake lock', async () => {
  const ac = new AbortController();
  ac.abort();

  let abortedSink = false;
  const keepStates: boolean[] = [];

  await assert.rejects(
    () =>
      runNewExport({
        timings: [] as SceneTiming[],
        settings: makeDummySettings('16:9'),
        totalDuration: 2,
        mediaMap: new Map(),
        masterAudioEl: null,
        hasAnyAudio: false,
        signal: ac.signal,
        onProgress: () => {},
        hooks: {
          isNativeAndroid: () => true,
          setKeepScreenOn: async (enabled) => {
            keepStates.push(enabled);
            return enabled;
          },
          openNativeGallerySink: () => ({
            async writeChunk() {},
            async finish() {
              return { uri: null, savedLocation: null, bytesWritten: 0, blob: null };
            },
            async abort() {
              abortedSink = true;
            },
          }),
        },
      }),
    (err) => err instanceof NewExportCancelledError
  );

  assert.equal(abortedSink, true);
  assert.deepEqual(keepStates, [true, false]);
});

test('runNewExport wraps environment failures into NewExportFailureError with copyable log', async () => {
  const ac = new AbortController();
  let abortedSink = false;
  const keepStates: boolean[] = [];

  await assert.rejects(
    () =>
      runNewExport({
        timings: [] as SceneTiming[],
        settings: makeDummySettings('9:16'),
        totalDuration: 1,
        mediaMap: new Map(),
        masterAudioEl: null,
        hasAnyAudio: false,
        signal: ac.signal,
        onProgress: () => {},
        hooks: {
          isNativeAndroid: () => true,
          setKeepScreenOn: async (enabled) => {
            keepStates.push(enabled);
            return enabled;
          },
          openNativeGallerySink: () => ({
            async writeChunk() {},
            async finish() {
              return { uri: null, savedLocation: null, bytesWritten: 0, blob: null };
            },
            async abort() {
              abortedSink = true;
            },
          }),
        },
      }),
    (err) => {
      assert.ok(err instanceof NewExportFailureError);
      assert.match(err.errorLog, /720x1280 @ 30 FPS/);
      assert.match(err.errorLog, /Stack Trace/);
      return true;
    }
  );

  assert.equal(abortedSink, true);
  assert.deepEqual(keepStates, [true, false]);
});

test('newExport engine architecture matches every streaming, shadow, and frame requirement', () => {
  const src = readProjectFile('src/engine/newExport.ts');

  // Mediabunny fragmented streaming pipeline (never holds full MP4 in RAM on Android)
  assert.match(src, /from 'mediabunny'/);
  assert.match(src, /new Mp4OutputFormat\(\{\s*fastStart:\s*'fragmented'/);
  assert.match(src, /new AppendOnlyStreamTarget\(/);
  assert.match(src, /new CanvasSource\(/);
  assert.match(src, /new AudioSampleSource\(/);

  // Per-frame renderFrame with time = kareNo / fps, shadows ON (isExport: false), guides OFF
  assert.match(src, /for \(let kareNo = 0; kareNo < totalFrames; kareNo\+\+\)/);
  assert.match(src, /const time = kareNo \/ fps;/);
  assert.match(src, /showEndScreenGuides:\s*false/);
  assert.match(src, /isExport:\s*false/);

  // No frame skipping, frame reuse, or static-scene shortcuts
  assert.doesNotMatch(src, /repeatFrames|staticHold|skipFrame/i);

  // MediaStore gallery streaming + keep screen awake
  assert.match(src, /MediaGalleryNative\.openVideoStream/);
  assert.match(src, /MediaGalleryNative\.writeVideoChunk/);
  assert.match(src, /MediaGalleryNative\.finishVideoStream/);
  assert.match(src, /setKeepScreenOn/);
  assert.match(src, /wakeLock\.request\('screen'\)/);
});

test('UI wiring exposes single Export button, progress, cancel, wake status, and copyable error log', () => {
  const headerSrc = readProjectFile('src/components/Header.tsx');
  const modalSrc = readProjectFile('src/components/NewExportModal.tsx');
  const appSrc = readProjectFile('src/App.tsx');
  const galleryPluginSrc = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/MediaGalleryPlugin.kt'
  );

  assert.match(headerSrc, />Export</);
  assert.doesNotMatch(headerSrc, /onBetaExport/);
  assert.doesNotMatch(headerSrc, /Yeni Export \(beta\)/);

  assert.match(modalSrc, /Export — Kalite Seçimi/);
  assert.match(modalSrc, /İptal Et/);
  assert.match(modalSrc, /Hatayı Kopyala/);
  assert.match(modalSrc, /Ekran açık tutuluyor/);

  assert.match(appSrc, /runNewExport/);
  assert.match(appSrc, /handleStartNewExportBeta/);
  assert.match(appSrc, /NewExportModal/);
  assert.doesNotMatch(appSrc, /\bExportModal\b/);

  assert.match(galleryPluginSrc, /fun setKeepScreenOn\(/);
  assert.match(galleryPluginSrc, /FLAG_KEEP_SCREEN_ON/);
});

test('newExport replaces HTMLVideoElement seeking with sequential mediabunny VideoSampleSink decoding', () => {
  const src = readProjectFile('src/engine/newExport.ts');

  assert.match(src, /new VideoSampleSink\(/);
  assert.match(src, /sink\.samples\(/);
  assert.match(src, /new Input\(/);
  assert.match(src, /new BlobSource\(/);
  assert.match(src, /new UrlSource\(/);
  assert.match(src, /ALL_FORMATS/);

  assert.doesNotMatch(src, /document\.createElement\(['"]video['"]\)/);
  assert.doesNotMatch(src, /seekVideoToTime/);
  assert.doesNotMatch(src, /video\.currentTime\s*=/);
});

test('isDrawableSource accepts open VideoFrame and rejects closed VideoFrame', () => {
  class FakeVideoFrame {
    codedWidth: number;
    codedHeight: number;
    displayWidth: number;
    displayHeight: number;
    constructor(w: number, h: number) {
      this.codedWidth = w;
      this.codedHeight = h;
      this.displayWidth = w;
      this.displayHeight = h;
    }
    close() {
      this.codedWidth = 0;
      this.codedHeight = 0;
      this.displayWidth = 0;
      this.displayHeight = 0;
    }
  }

  const prevVideoFrame = (globalThis as Record<string, unknown>).VideoFrame;
  (globalThis as Record<string, unknown>).VideoFrame = FakeVideoFrame;
  try {
    const openFrame = new FakeVideoFrame(1280, 720);
    assert.equal(isDrawableSource(openFrame), true);
    openFrame.close();
    assert.equal(isDrawableSource(openFrame), false);
  } finally {
    if (prevVideoFrame === undefined) {
      delete (globalThis as Record<string, unknown>).VideoFrame;
    } else {
      (globalThis as Record<string, unknown>).VideoFrame = prevVideoFrame;
    }
  }
});

test('createMediabunnyVideoPool honors startOffset, keeps two videos during transition, and closes finished frames/decoders immediately', async () => {
  class FakeVideoFrame {
    readonly id: string;
    codedWidth = 1280;
    codedHeight = 720;
    displayWidth = 1280;
    displayHeight = 720;
    closed = false;
    constructor(id: string) {
      this.id = id;
    }
    close() {
      this.closed = true;
      this.codedWidth = 0;
      this.codedHeight = 0;
    }
  }

  const prevVideoFrame = (globalThis as Record<string, unknown>).VideoFrame;
  (globalThis as Record<string, unknown>).VideoFrame = FakeVideoFrame;

  const createdFrames: FakeVideoFrame[] = [];
  const closedSamples: string[] = [];
  const openedCalls: Array<{ mediaId: string; startOffsetSec: number }> = [];
  const disposedDecoders: string[] = [];

  const makeSample = (label: string, timestamp: number): DecodableVideoSampleLike => ({
    timestamp,
    duration: 1 / 30,
    rotation: 0,
    flip: false,
    displayWidth: 1280,
    displayHeight: 720,
    toVideoFrame: () => {
      const vf = new FakeVideoFrame(label);
      createdFrames.push(vf);
      return vf as unknown as VideoFrame;
    },
    toCanvasImageSource: () => ({} as CanvasImageSource),
    draw: () => {},
    close: () => {
      closedSamples.push(label);
    },
  });

  try {
    const mediaItems: MediaItem[] = [
      { id: 'vid-a', name: 'A.mp4', kind: 'video', url: 'blob:a', mimeType: 'video/mp4', size: 1024, width: 1280, height: 720 },
      { id: 'vid-b', name: 'B.mp4', kind: 'video', url: 'blob:b', mimeType: 'video/mp4', size: 1024, width: 1280, height: 720 },
    ];

    const pool = createMediabunnyVideoPool({
      mediaItems,
      baseMediaMap: new Map(),
      openSequentialVideoStream: async (mediaId, startOffsetSec) => {
        openedCalls.push({ mediaId, startOffsetSec });
        const samples =
          mediaId === 'vid-a'
            ? [makeSample('a@5.00', 5.0), makeSample('a@5.03', 5.033), makeSample('a@5.06', 5.067)]
            : [makeSample('b@2.00', 2.0), makeSample('b@2.03', 2.033)];
        let idx = 0;
        let returned = false;
        return {
          width: 1280,
          height: 720,
          iterator: {
            async next() {
              if (returned || idx >= samples.length) {
                return { value: undefined, done: true };
              }
              return { value: samples[idx++], done: false };
            },
            async return() {
              returned = true;
              return { value: undefined, done: true };
            },
          },
          dispose: () => {
            disposedDecoders.push(mediaId);
          },
        };
      },
    });

    // Frame 1: Scene 1 plays vid-a starting from trim offset 5.0s
    const s1Target = [{ streamKey: 's1::vid-a::5.0000', mediaId: 'vid-a', startOffset: 5.0, targetVideoTime: 5.0 }];
    await pool.syncAndDecodeFrame(s1Target, []);
    assert.deepEqual(openedCalls, [{ mediaId: 'vid-a', startOffsetSec: 5.0 }]);
    let map = pool.getMediaMapView(new Map(), s1Target, []);
    assert.equal((map.get('vid-a')?.element as unknown as FakeVideoFrame).id, 'a@5.00');
    assert.equal(closedSamples.includes('a@5.00'), true);
    assert.equal(createdFrames[0].closed, false);

    // Frame 2: Scene 1 advances to 5.033s -> a@5.00 VideoFrame must be closed immediately
    const s1Target2 = [{ streamKey: 's1::vid-a::5.0000', mediaId: 'vid-a', startOffset: 5.0, targetVideoTime: 5.033 }];
    await pool.syncAndDecodeFrame(s1Target2, []);
    map = pool.getMediaMapView(new Map(), s1Target2, []);
    assert.equal((map.get('vid-a')?.element as unknown as FakeVideoFrame).id, 'a@5.03');
    assert.equal(createdFrames[0].closed, true);

    // Frame 3: Transition from Scene 1 (vid-a frozen at 5.067s) to Scene 2 (vid-b starting at trim offset 2.0s)
    // Both videos must be visible simultaneously, while vid-a's decoder is closed right away!
    const prevTargets = [{ streamKey: 's1::vid-a::5.0000', mediaId: 'vid-a', startOffset: 5.0, targetVideoTime: 5.067 }];
    const currTargets = [{ streamKey: 's2::vid-b::2.0000', mediaId: 'vid-b', startOffset: 2.0, targetVideoTime: 2.0 }];
    await pool.syncAndDecodeFrame(currTargets, prevTargets);

    assert.deepEqual(openedCalls[1], { mediaId: 'vid-b', startOffsetSec: 2.0 });
    assert.deepEqual(disposedDecoders, ['vid-a']);
    assert.deepEqual(pool.getDebugCounts(), {
      activeStreams: 1,
      openDecoders: 1,
      transitionHolds: 1,
    });

    map = pool.getMediaMapView(new Map(), currTargets, prevTargets);
    assert.equal((map.get('vid-a')?.element as unknown as FakeVideoFrame).id, 'a@5.06');
    assert.equal((map.get('vid-b')?.element as unknown as FakeVideoFrame).id, 'b@2.00');

    // Frame 4: Transition ends -> vid-a retained VideoFrame must be closed immediately!
    const retainedFrameA = createdFrames.find((f) => f.id === 'a@5.06')!;
    const currTargetsNext = [{ streamKey: 's2::vid-b::2.0000', mediaId: 'vid-b', startOffset: 2.0, targetVideoTime: 2.033 }];
    await pool.syncAndDecodeFrame(currTargetsNext, []);
    assert.equal(retainedFrameA.closed, true);
    assert.equal(pool.getDebugCounts().transitionHolds, 0);

    // End of export -> disposeAll closes remaining vid-b decoder & frame
    await pool.disposeAll();
    assert.equal(disposedDecoders.includes('vid-b'), true);
    assert.equal(createdFrames.every((f) => f.closed), true);
  } finally {
    if (prevVideoFrame === undefined) {
      delete (globalThis as Record<string, unknown>).VideoFrame;
    } else {
      (globalThis as Record<string, unknown>).VideoFrame = prevVideoFrame;
    }
  }
});

function makeMockAudioBuffer(sampleRate: number, durationSec: number, fillValue = 0.25): AudioBuffer {
  const length = Math.max(1, Math.round(sampleRate * durationSec));
  const ch0 = new Float32Array(length);
  const ch1 = new Float32Array(length);
  ch0.fill(fillValue);
  ch1.fill(fillValue);
  return {
    sampleRate,
    length,
    duration: length / sampleRate,
    numberOfChannels: 2,
    getChannelData(channel: number) {
      return channel === 0 ? ch0 : ch1;
    },
    copyFromChannel() {},
    copyToChannel() {},
  } as unknown as AudioBuffer;
}

test('computeAudioChunkLayout aligns intermediate chunks to 1024-sample AAC packets with zero sample drift', () => {
  const sampleRate = 48000;
  const durationSec = 25;
  const totalSamples = durationSec * sampleRate; // 1,200,000 samples
  const layout = computeAudioChunkLayout(totalSamples, sampleRate, 10, AUDIO_CHUNK_FRAMES, AUDIO_PREROLL_SEC);

  assert.equal(layout.length, 3);
  let sumSamples = 0;
  for (let i = 0; i < layout.length; i++) {
    const chunk = layout[i];
    assert.equal(chunk.index, i);
    assert.equal(chunk.endSample - chunk.startSample, chunk.chunkSamples);
    if (i > 0) {
      assert.equal(chunk.startSample, layout[i - 1].endSample);
      assert.equal(chunk.prerollSamples, Math.round(AUDIO_PREROLL_SEC * sampleRate));
      assert.equal(chunk.renderStartSample, chunk.startSample - chunk.prerollSamples);
    } else {
      assert.equal(chunk.prerollSamples, 0);
      assert.equal(chunk.renderStartSample, 0);
    }
    if (i < layout.length - 1) {
      assert.equal(chunk.chunkSamples % AUDIO_CHUNK_FRAMES, 0);
    }
    sumSamples += chunk.chunkSamples;
  }
  assert.equal(sumSamples, totalSamples);
});

test('resolveProjectSfxEvents & resolveProjectMusicDrops honor settings and match editor rules', () => {
  const timings: SceneTiming[] = [
    {
      index: 0,
      start: 0,
      end: 3,
      scene: {
        id: 's0',
        type: 'title',
        templateId: 0,
        duration: 3,
        title: 'Giriş',
        subtitle: '',
        kicker: '',
        transition: 'none',
        transitionDuration: 0,
        motionStyle: 'smooth',
        textAnimation: 'normal',
      },
    },
    {
      index: 1,
      start: 3,
      end: 6,
      scene: {
        id: 's1',
        type: 'cards',
        templateId: 0,
        duration: 3,
        title: 'Kartlar',
        subtitle: '',
        cards: [],
        transition: 'fade',
        transitionDuration: 0.4,
        motionStyle: 'smooth',
        textAnimation: 'normal',
      },
    },
  ];

  const baseSettings = makeDummySettings('16:9');
  const defaultSfx = resolveProjectSfxEvents({ timings, settings: baseSettings });
  assert.ok(defaultSfx.length >= 2);
  assert.equal(defaultSfx[0].type, 'impact');

  const disabledSfx = resolveProjectSfxEvents({
    timings,
    settings: { ...baseSettings, sfxEnabled: false },
  });
  assert.deepEqual(disabledSfx, []);

  const customSfx = [{ id: 'custom1', type: 'pop' as const, startSec: 1.5, gainDb: -18 }];
  assert.equal(
    resolveProjectSfxEvents({ timings, settings: baseSettings, explicitSfxEvents: customSfx }),
    customSfx
  );

  const customDrops = [{ startSec: 3.1, endSec: 4.3, reason: 'Dramatik' }];
  assert.equal(
    resolveProjectMusicDrops({
      timings,
      settings: { ...baseSettings, musicDrops: customDrops },
      durationSec: 6,
    }),
    customDrops
  );
});

test('createChunkedAudioMixer mixes speech, trimmed video audio, looped ducked bgMusic, and SFX chunk-by-chunk with lazy decode', async () => {
  interface RecordedSourceCall {
    buffer: AudioBuffer;
    gainValue: number;
    gainRamps: Array<{ value: number; time: number }>;
    routedToLimiter: boolean;
    loop: boolean;
    startWhen: number;
    startOffset: number;
    startDur: number | undefined;
  }
  interface RecordedContextRun {
    sampleRate: number;
    length: number;
    sources: RecordedSourceCall[];
    renderedCalled: boolean;
  }

  const contextRuns: RecordedContextRun[] = [];

  class FakeOfflineAudioContext {
    readonly sampleRate: number;
    readonly length: number;
    readonly numberOfChannels: number;
    readonly destination = { _kind: 'destination' } as unknown as AudioDestinationNode;
    private runRecord: RecordedContextRun;

    constructor(channels: number, length: number, sampleRate: number) {
      this.numberOfChannels = channels;
      this.length = length;
      this.sampleRate = sampleRate;
      this.runRecord = {
        sampleRate,
        length,
        sources: [],
        renderedCalled: false,
      };
      contextRuns.push(this.runRecord);
    }

    createDynamicsCompressor() {
      const node = {
        _kind: 'limiter',
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 0 },
        attack: { value: 0 },
        release: { value: 0 },
        connect() {
          return node;
        },
      };
      return node as unknown as DynamicsCompressorNode;
    }

    createGain() {
      const ramps: Array<{ value: number; time: number }> = [];
      let initialGain = 1;
      let targetDest: unknown = null;
      const gainParam = {
        get value() {
          return initialGain;
        },
        set value(v: number) {
          initialGain = v;
        },
        cancelScheduledValues() {},
        setValueAtTime(v: number, t: number) {
          ramps.push({ value: v, time: t });
        },
        linearRampToValueAtTime(v: number, t: number) {
          ramps.push({ value: v, time: t });
        },
      };
      const gainNode = {
        _kind: 'gain',
        _ramps: ramps,
        _getDest: () => targetDest,
        _getInitialGain: () => initialGain,
        gain: gainParam,
        connect(dest: unknown) {
          targetDest = dest;
          return dest;
        },
      };
      return gainNode as unknown as GainNode;
    }

    createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
      const chData = Array.from({ length: channels }, () => new Float32Array(length));
      return {
        sampleRate,
        length,
        duration: length / sampleRate,
        numberOfChannels: channels,
        getChannelData: (c: number) => chData[c],
        copyToChannel: (src: Float32Array, c: number) => {
          chData[c].set(src);
        },
        copyFromChannel: () => {},
      } as unknown as AudioBuffer;
    }

    createBufferSource() {
      let buf: AudioBuffer | null = null;
      let loop = false;
      let connectedGain: {
        _ramps: Array<{ value: number; time: number }>;
        _getDest: () => unknown;
        _getInitialGain: () => number;
      } | null = null;

      const srcNode = {
        get buffer() {
          return buf;
        },
        set buffer(b: AudioBuffer | null) {
          buf = b;
        },
        get loop() {
          return loop;
        },
        set loop(l: boolean) {
          loop = l;
        },
        loopStart: 0,
        loopEnd: 0,
        connect: (g: unknown) => {
          connectedGain = g as typeof connectedGain;
          return g;
        },
        start: (when = 0, offset = 0, dur?: number) => {
          if (!buf || !connectedGain) return;
          const destObj = connectedGain._getDest() as { _kind?: string } | null;
          this.runRecord.sources.push({
            buffer: buf,
            gainValue: connectedGain._getInitialGain(),
            gainRamps: [...connectedGain._ramps],
            routedToLimiter: destObj?._kind === 'limiter',
            loop,
            startWhen: when,
            startOffset: offset,
            startDur: dur,
          });
        },
      };
      return srcNode as unknown as AudioBufferSourceNode;
    }

    async startRendering(): Promise<AudioBuffer> {
      this.runRecord.renderedCalled = true;
      const out = this.createBuffer(this.numberOfChannels, this.length, this.sampleRate);
      // Write deterministic non-zero sample values so we verify preroll slicing indices cleanly
      out.getChannelData(0).fill(0.123);
      out.getChannelData(1).fill(0.123);
      return out;
    }
  }

  const sampleRate = 48000;
  const speechBuf = makeMockAudioBuffer(sampleRate, 15, 0.15);
  const video1Buf = makeMockAudioBuffer(sampleRate, 12, 0.2);
  const video2Buf = makeMockAudioBuffer(sampleRate, 12, 0.3);
  const bgMusicBuf = makeMockAudioBuffer(sampleRate, 4, 0.4);

  const buffersById: Record<string, AudioBuffer> = {
    'speech-1': speechBuf,
    'vid-1': video1Buf,
    'vid-2': video2Buf,
    'bgm-1': bgMusicBuf,
  };
  const decodedCalls: string[] = [];

  const mediaItems: MediaItem[] = [
    { id: 'speech-1', name: 'speech.wav', kind: 'audio', url: 'blob:speech', mimeType: 'audio/wav', size: 100 },
    { id: 'vid-1', name: 'v1.mp4', kind: 'video', url: 'blob:v1', mimeType: 'video/mp4', size: 100 },
    { id: 'vid-2', name: 'v2.mp4', kind: 'video', url: 'blob:v2', mimeType: 'video/mp4', size: 100 },
    { id: 'bgm-1', name: 'bgm.mp3', kind: 'audio', url: 'blob:bgm', mimeType: 'audio/mp3', size: 100 },
  ];

  const timings: SceneTiming[] = [
    {
      index: 0,
      start: 0,
      end: 6,
      scene: {
        id: 'sc-1',
        type: 'media',
        templateId: 0,
        duration: 6,
        title: '',
        subtitle: '',
        transition: 'none',
        transitionDuration: 0,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        layout: 'fullscreen',
        fit: 'cover',
        showCaption: false,
        mediaId: 'vid-1',
        mediaStartOffset: 3.5, // Trimmed start offset
        muteVideo: false,
      },
    },
    {
      index: 1,
      start: 6,
      end: 13,
      scene: {
        id: 'sc-2',
        type: 'media',
        templateId: 0,
        duration: 7,
        title: '',
        subtitle: '',
        transition: 'none',
        transitionDuration: 0,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        layout: 'fullscreen',
        fit: 'cover',
        showCaption: false,
        mediaId: 'vid-2',
        mediaStartOffset: 1.25,
        muteVideo: true, // Muted video must be excluded!
      },
    },
    {
      index: 2,
      start: 13,
      end: 22,
      scene: {
        id: 'sc-3',
        type: 'media',
        templateId: 0,
        duration: 9,
        title: '',
        subtitle: '',
        transition: 'none',
        transitionDuration: 0,
        motionStyle: 'smooth',
        textAnimation: 'normal',
        layout: 'fullscreen',
        fit: 'cover',
        showCaption: false,
        mediaId: 'vid-2',
        mediaStartOffset: 2.0,
        muteVideo: false,
      },
    },
  ];

  const speechClips: SpeechClip[] = [
    {
      id: 'clip-1',
      mediaId: 'speech-1',
      name: 'Konuşma',
      timelineStartSec: 1.0,
      durationSec: 11.0, // spans across Chunk 0 -> Chunk 1 seam (~9.984s)
      sourceStartSec: 0.5,
      sourceDurationSec: 15.0,
      volume: 1.1,
      muted: false,
    },
  ];

  const settings: ProjectSettings = {
    ...makeDummySettings('16:9'),
    masterAudioVolume: 0.85,
    masterAudioMuted: false,
    bgMusicMediaId: 'bgm-1',
    bgMusicVolume: 0.4,
    bgMusicMuted: false,
    bgMusicLoop: true,
    bgMusicAutoDuck: true,
    bgMusicFadeInOut: true,
    sfxEnabled: true,
    sfxEvents: [{ id: 'sfx-boundary', type: 'whoosh', startSec: 9.9, gainDb: -19 }],
  };

  const mixer = createChunkedAudioMixer({
    timings,
    settings,
    durationSec: 22,
    sampleRate,
    mediaItems,
    speechClips,
    offlineAudioContextClass: FakeOfflineAudioContext as unknown as typeof OfflineAudioContext,
    decodeAudioBuffer: async (mediaId) => {
      decodedCalls.push(mediaId);
      return buffersById[mediaId];
    },
  });

  assert.ok(mixer);
  assert.equal(mixer.chunkCount, 3); // [0..9.984), [9.984..19.968), [19.968..22.0)
  assert.equal(mixer.hasPotentialAudio, true);
  assert.equal(mixer.sfxCount, 1);

  // Lazy guarantee: NO audio decoded until Chunk 0 renders
  assert.deepEqual(decodedCalls, []);

  // Render Chunk 0 ([0 .. 9.984s)): needs speech-1, vid-1, bgm-1, and SFX at 9.9s (NOT vid-2!)
  const chunk0 = await mixer.getChunkForIndex(0);
  assert.equal(chunk0.startSample, 0);
  assert.equal(chunk0.ch0.length, chunk0.endSample - chunk0.startSample);
  assert.equal(decodedCalls.includes('vid-2'), false);
  assert.equal(decodedCalls.includes('vid-1'), true);
  assert.equal(decodedCalls.includes('speech-1'), true);
  assert.equal(decodedCalls.includes('bgm-1'), true);

  const run0 = contextRuns[0];
  assert.equal(run0.renderedCalled, true);

  const speechSrc0 = run0.sources.find((s) => s.buffer === speechBuf);
  assert.ok(speechSrc0);
  assert.equal(speechSrc0.routedToLimiter, true);
  assert.equal(speechSrc0.startWhen, 1.0);
  assert.equal(speechSrc0.startOffset, 0.5);
  const expectedSpeechGain = Math.min(3.0, 1.1 * computeNormalizedSpeechGain(speechBuf)) * 0.85;
  assert.ok(Math.abs(speechSrc0.gainValue - expectedSpeechGain) < 1e-6);

  const vidSrc0 = run0.sources.find((s) => s.buffer === video1Buf);
  assert.ok(vidSrc0);
  assert.equal(vidSrc0.routedToLimiter, true);
  assert.equal(vidSrc0.startWhen, 0);
  assert.equal(vidSrc0.startOffset, 3.5);
  assert.equal(vidSrc0.gainValue, 1);

  const bgmSrc0 = run0.sources.find((s) => s.buffer === bgMusicBuf);
  assert.ok(bgmSrc0);
  assert.equal(bgmSrc0.routedToLimiter, false); // bgMusic bypasses speechLimiter matching editor
  assert.equal(bgmSrc0.loop, true);
  assert.ok(bgmSrc0.gainRamps.length > 2); // fade-in + ducking ramps present

  const sfxSrc0 = run0.sources.find(
    (s) => s.buffer !== speechBuf && s.buffer !== video1Buf && s.buffer !== bgMusicBuf
  );
  assert.ok(sfxSrc0);
  assert.equal(sfxSrc0.routedToLimiter, false);
  assert.ok(Math.abs(sfxSrc0.startWhen - 9.9) < 1e-6);
  assert.ok(Math.abs(sfxSrc0.gainValue - dbToLinear(-19)) < 1e-6);

  // Render Chunk 1 ([9.984 .. 19.968s)): preroll = 0.25s => renderStartSec = 9.734s
  const chunk1 = await mixer.getChunkForIndex(1);
  assert.equal(chunk1.startSample, chunk0.endSample);
  assert.equal(decodedCalls.includes('vid-2'), true);

  const run1 = contextRuns[1];
  const expectedRenderStart1 = (chunk0.endSample - Math.round(AUDIO_PREROLL_SEC * sampleRate)) / sampleRate;

  // Speech clip spanning boundary picks up seamlessly at expectedRenderStart1
  const speechSrc1 = run1.sources.find((s) => s.buffer === speechBuf);
  assert.ok(speechSrc1);
  assert.equal(speechSrc1.startWhen, 0);
  assert.ok(Math.abs(speechSrc1.startOffset - (0.5 + (expectedRenderStart1 - 1.0))) < 1e-6);

  // Trimmed unmuted scene 2 video (starts at 13s, sourceOffset 2.0s) schedules at 13 - renderStartSec
  const vid2Src1 = run1.sources.find((s) => s.buffer === video2Buf);
  assert.ok(vid2Src1);
  assert.ok(Math.abs(vid2Src1.startWhen - (13.0 - expectedRenderStart1)) < 1e-6);
  assert.equal(vid2Src1.startOffset, 2.0);

  // Looping bgMusic offset in Chunk 1 matches timeline wrap modulo track duration (4s)
  const bgmSrc1 = run1.sources.find((s) => s.buffer === bgMusicBuf);
  assert.ok(bgmSrc1);
  assert.ok(Math.abs(bgmSrc1.startOffset - (expectedRenderStart1 % 4)) < 1e-6);

  // Tail of SFX at 9.90s (dur ~0.30s -> ends ~10.20s) overlaps Chunk 1 cleanly!
  const sfxSrc1 = run1.sources.find(
    (s) => s.buffer !== speechBuf && s.buffer !== video2Buf && s.buffer !== bgMusicBuf
  );
  assert.ok(sfxSrc1);
  assert.ok(Math.abs(sfxSrc1.startWhen - (9.9 - expectedRenderStart1)) < 1e-6);

  // Render Chunk 2 ([19.968 .. 22.0s)): verify total sample sum === exact target
  const chunk2 = await mixer.getChunkForIndex(2);
  assert.equal(chunk0.ch0.length + chunk1.ch0.length + chunk2.ch0.length, 22 * sampleRate);

  mixer.dispose();
});

test('getNewExportQualityConfig and resolveH264CodecCandidates match resolution, fps, bitrate, and AVC level for 16:9 and 9:16', () => {
  assert.equal(NEW_EXPORT_DEFAULT_QUALITY, '720p30');
  assert.deepEqual([...NEW_EXPORT_QUALITY_ORDER], ['720p30', '1080p30', '1080p60']);

  // 16:9 checks
  const q720h = getNewExportQualityConfig('16:9', '720p30');
  assert.equal(q720h.width, 1280);
  assert.equal(q720h.height, 720);
  assert.equal(q720h.fps, 30);
  assert.equal(q720h.minAvcLevelLabel, '3.1');
  assert.equal(q720h.minAvcLevelHex, '1f');
  assert.ok(q720h.bitrate >= 4_500_000 && q720h.bitrate < 7_000_000);

  const q1080p30h = getNewExportQualityConfig('16:9', '1080p30');
  assert.equal(q1080p30h.width, 1920);
  assert.equal(q1080p30h.height, 1080);
  assert.equal(q1080p30h.fps, 30);
  assert.equal(q1080p30h.minAvcLevelLabel, '4.0');
  assert.equal(q1080p30h.minAvcLevelHex, '28');
  assert.ok(q1080p30h.bitrate >= 8_000_000 && q1080p30h.bitrate < 11_000_000);

  const q1080p60h = getNewExportQualityConfig('16:9', '1080p60');
  assert.equal(q1080p60h.width, 1920);
  assert.equal(q1080p60h.height, 1080);
  assert.equal(q1080p60h.fps, 60);
  assert.equal(q1080p60h.minAvcLevelLabel, '4.2');
  assert.equal(q1080p60h.minAvcLevelHex, '2a');
  assert.ok(q1080p60h.bitrate >= 12_000_000);

  // 9:16 portrait checks
  const q720v = getNewExportQualityConfig('9:16', '720p30');
  assert.equal(q720v.width, 720);
  assert.equal(q720v.height, 1280);
  assert.equal(q720v.fps, 30);
  assert.equal(q720v.minAvcLevelLabel, '3.1');

  const q1080p30v = getNewExportQualityConfig('9:16', '1080p30');
  assert.equal(q1080p30v.width, 1080);
  assert.equal(q1080p30v.height, 1920);
  assert.equal(q1080p30v.fps, 30);
  assert.equal(q1080p30v.minAvcLevelLabel, '4.0');

  const q1080p60v = getNewExportQualityConfig('9:16', '1080p60');
  assert.equal(q1080p60v.width, 1080);
  assert.equal(q1080p60v.height, 1920);
  assert.equal(q1080p60v.fps, 60);
  assert.equal(q1080p60v.minAvcLevelLabel, '4.2');
  assert.ok(q1080p60v.bitrate > q1080p30v.bitrate);

  const level42 = resolveH264CodecCandidates(1920, 1080, 60, q1080p60h.bitrate);
  assert.equal(level42.macroblocks, 120 * 68);
  assert.equal(level42.mbPerSec, 120 * 68 * 60);
  assert.ok(level42.codecStrings[0].startsWith('avc1.64002a'));

  const fixedDate = new Date('2027-01-02T03:04:05.000Z');
  assert.equal(
    buildNewExportFileName('9:16', fixedDate, '1080p60'),
    'wero-9x16-1080p-60fps-2027-01-02-03-04-05.mp4'
  );
});

test('probeAllNewExportQualities checks VideoEncoder support, disables unsupported options with reasons, and blocks silent downgrades', async () => {
  const seenConfigs: VideoEncoderConfig[] = [];
  const probes = await probeAllNewExportQualities('9:16', {
    isConfigSupported: async (cfg) => {
      seenConfigs.push(cfg);
      if (cfg.framerate === 60) {
        return { supported: false, config: cfg };
      }
      if (cfg.width === 1080 && cfg.height === 1920 && cfg.framerate === 30) {
        // Simulate a buggy encoder that tries to silently downgrade to 720p!
        return {
          supported: true,
          config: { ...cfg, width: 720, height: 1280 },
        };
      }
      return {
        supported: cfg.codec === 'avc1.64001f',
        config: cfg,
      };
    },
  });

  assert.equal(probes['720p30'].supported, true);
  assert.equal(probes['720p30'].codecCandidate?.codec, 'avc1.64001f');
  assert.equal(probes['720p30'].width, 720);
  assert.equal(probes['720p30'].height, 1280);

  // Silent downgrade returned by encoder MUST be rejected
  assert.equal(probes['1080p30'].supported, false);
  assert.match(probes['1080p30'].reason || '', /sessiz kalite düşürme engellendi/i);

  // Unsupported 60fps returns explicit Turkish reason
  assert.equal(probes['1080p60'].supported, false);
  assert.match(probes['1080p60'].reason || '', /1080×1920 @ 60 FPS.*Seviye 4\.2/i);

  assert.ok(seenConfigs.some((c) => c.width === 1080 && c.height === 1920 && c.framerate === 60));

  const reportText = buildNewExportProbeReportText('9:16', probes);
  assert.match(reportText, /\[DESTEKLENİYOR\] 720p 30 FPS/);
  assert.match(reportText, /\[DESTEKLENMİYOR\] 1080p 30 FPS/);
  assert.match(reportText, /\[DESTEKLENMİYOR\] 1080p 60 FPS/);

  // Missing VideoEncoder environment gives clean unsupported reason instead of throwing
  const noWebCodecs = await probeNewExportQualityPreset('16:9', '720p30');
  assert.equal(noWebCodecs.supported, false);
  assert.match(noWebCodecs.reason || '', /WebCodecs VideoEncoder/);
});

test('createEncoderBackpressureGate limits in-flight frames, tracks queue stats, and respects AbortSignal', async () => {
  const gate = createEncoderBackpressureGate(3);
  const ac = new AbortController();

  await gate.waitForCapacity(ac.signal);
  gate.onFrameSubmitted();
  await gate.waitForCapacity(ac.signal);
  gate.onFrameSubmitted();
  await gate.waitForCapacity(ac.signal);
  gate.onFrameSubmitted();

  assert.equal(gate.getStats().inFlight, 3);
  assert.equal(gate.getStats().maxObservedQueueDepth, 3);

  let fourthResolved = false;
  const fourthPromise = gate.waitForCapacity(ac.signal).then(() => {
    fourthResolved = true;
  });

  await Promise.resolve();
  assert.equal(fourthResolved, false);
  assert.equal(gate.getStats().backpressureWaits, 1);

  gate.onPacketEmitted();
  await fourthPromise;
  assert.equal(fourthResolved, true);

  // Abort while queue is full must reject immediately with NewExportCancelledError
  gate.onFrameSubmitted();
  const abortController = new AbortController();
  const waitingOnAbort = gate.waitForCapacity(abortController.signal);
  abortController.abort();
  await assert.rejects(() => waitingOnAbort, (err) => err instanceof NewExportCancelledError);

  gate.releaseAll();
  assert.equal(gate.getStats().inFlight, 0);
});

test('runNewExport refuses unsupported quality without silent downgrade and produces copyable error log', async () => {
  const ac = new AbortController();
  let abortedSink = false;

  await assert.rejects(
    () =>
      runNewExport({
        timings: [] as SceneTiming[],
        settings: makeDummySettings('16:9'),
        totalDuration: 2,
        quality: '1080p60',
        mediaMap: new Map(),
        masterAudioEl: null,
        hasAnyAudio: false,
        signal: ac.signal,
        onProgress: () => {},
        hooks: {
          isNativeAndroid: () => true,
          setKeepScreenOn: async () => true,
          probeVideoConfig: async () => null,
          openNativeGallerySink: () => ({
            async writeChunk() {},
            async finish() {
              return { uri: null, savedLocation: null, bytesWritten: 0, blob: null };
            },
            async abort() {
              abortedSink = true;
            },
          }),
        },
      }),
    (err) => {
      assert.ok(err instanceof NewExportFailureError);
      assert.match(err.message, /1080p 60 FPS.*sessizce düşürülmedi/i);
      assert.match(err.errorLog, /Kalite: 1080p60 · 1920x1080 @ 60 FPS/);
      assert.match(err.errorLog, /Mbps/);
      assert.match(err.errorLog, /Maks Encoder Kuyruğu:/);
      return true;
    }
  );

  assert.equal(abortedSink, true);
});

test('NewExportModal and App.tsx wire quality selector, pre-flight probing, disabled unsupported reasons, and backpressure', () => {
  const modalSrc = readProjectFile('src/components/NewExportModal.tsx');
  const appSrc = readProjectFile('src/App.tsx');
  const engineSrc = readProjectFile('src/engine/newExport.ts');

  assert.match(modalSrc, /VideoEncoder\.isConfigSupported/);
  assert.match(modalSrc, /NEW_EXPORT_QUALITY_ORDER/);
  assert.match(modalSrc, /Varsayılan/);
  assert.match(modalSrc, /Pasif \(Desteklenmiyor\)/);
  assert.match(modalSrc, /Dışa Aktarmayı Başlat/);
  assert.match(modalSrc, /Kaydı Kopyala/);

  assert.match(appSrc, /probeAllNewExportQualities/);
  assert.match(appSrc, /handleExecuteNewExportBeta/);
  assert.match(appSrc, /onSelectQuality=/);
  assert.match(appSrc, /onStartExport=\{handleExecuteNewExportBeta\}/);

  assert.match(engineSrc, /createEncoderBackpressureGate/);
  assert.match(engineSrc, /onEncodedSample/);
  assert.match(engineSrc, /onEncodedPacket/);
  assert.match(engineSrc, /waitForCapacity/);
});

test('A1: getMediaMapViews keeps distinct frames when consecutive scenes share the same video mediaId', async () => {
  class FakeVideoFrame {
    readonly id: string;
    codedWidth = 1280;
    codedHeight = 720;
    displayWidth = 1280;
    displayHeight = 720;
    closed = false;
    constructor(id: string) {
      this.id = id;
    }
    close() {
      this.closed = true;
      this.codedWidth = 0;
      this.codedHeight = 0;
    }
  }

  const prevVideoFrame = (globalThis as Record<string, unknown>).VideoFrame;
  (globalThis as Record<string, unknown>).VideoFrame = FakeVideoFrame;
  try {
    const mediaItems: MediaItem[] = [
      { id: 'same-vid', name: 'shared.mp4', kind: 'video', url: 'blob:s', mimeType: 'video/mp4', size: 100, width: 1280, height: 720 },
    ];
    const pool = createMediabunnyVideoPool({
      mediaItems,
      baseMediaMap: new Map(),
      openSequentialVideoStream: async (_mediaId, startOffsetSec) => {
        const label = startOffsetSec < 5 ? 'old-scene-frame' : 'new-scene-frame';
        let yielded = false;
        return {
          width: 1280,
          height: 720,
          iterator: {
            async next() {
              if (yielded) return { value: undefined, done: true };
              yielded = true;
              return {
                value: {
                  timestamp: startOffsetSec,
                  duration: 1 / 30,
                  rotation: 0,
                  flip: false,
                  displayWidth: 1280,
                  displayHeight: 720,
                  toVideoFrame: () => new FakeVideoFrame(label) as unknown as VideoFrame,
                  toCanvasImageSource: () => ({} as CanvasImageSource),
                  draw: () => {},
                  close: () => {},
                },
                done: false,
              };
            },
            async return() {
              return { value: undefined, done: true };
            },
          },
          dispose: () => {},
        };
      },
    });

    const prevTarget = [{ streamKey: 's1::same-vid::1.0000', mediaId: 'same-vid', startOffset: 1.0, targetVideoTime: 1.0 }];
    await pool.syncAndDecodeFrame(prevTarget, []);

    const currTarget = [{ streamKey: 's2::same-vid::10.0000', mediaId: 'same-vid', startOffset: 10.0, targetVideoTime: 10.0 }];
    await pool.syncAndDecodeFrame(currTarget, prevTarget);

    const views = pool.getMediaMapViews(new Map(), currTarget, prevTarget);
    assert.equal((views.previousMap.get('same-vid')?.element as unknown as FakeVideoFrame).id, 'old-scene-frame');
    assert.equal((views.currentMap.get('same-vid')?.element as unknown as FakeVideoFrame).id, 'new-scene-frame');
    await pool.disposeAll();
  } finally {
    if (prevVideoFrame === undefined) {
      delete (globalThis as Record<string, unknown>).VideoFrame;
    } else {
      (globalThis as Record<string, unknown>).VideoFrame = prevVideoFrame;
    }
  }
});

test('A4: createMediabunnyVideoPool throws clear error containing filename when video cannot open', async () => {
  const mediaItems: MediaItem[] = [
    { id: 'bad-vid', name: 'bozuk-klip.mp4', kind: 'video', url: 'blob:bad', mimeType: 'video/mp4', size: 100 },
  ];
  const pool = createMediabunnyVideoPool({
    mediaItems,
    baseMediaMap: new Map(),
    openSequentialVideoStream: async () => {
      throw new Error('codec unsupported');
    },
  });

  await assert.rejects(
    () =>
      pool.syncAndDecodeFrame(
        [{ streamKey: 's1::bad-vid::0.0000', mediaId: 'bad-vid', startOffset: 0, targetVideoTime: 0 }],
        []
      ),
    /Video açılamadı: "bozuk-klip\.mp4"/
  );
  await pool.disposeAll();
});

test('C: MediaGalleryPlugin.kt remuxes fragmented MP4 via MediaExtractor + MediaMuxer with safe fallback', () => {
  const kt = readProjectFile('android/app/src/main/java/com/nerooo58/werostudio/MediaGalleryPlugin.kt');
  assert.match(kt, /import android\.media\.MediaExtractor/);
  assert.match(kt, /import android\.media\.MediaMuxer/);
  assert.match(kt, /private fun remuxFragmentedMp4\(/);
  assert.match(kt, /setOrientationHint\(/);
  assert.match(kt, /put\("remuxed", remuxed\)/);
  assert.match(kt, /put\("remuxStatus", remuxStatus\)/);
  assert.match(kt, /put\("remuxError", remuxError\)/);
  assert.match(kt, /orijinal dosya korunuyor/);
});

test('D: probeNewExportQualityPreset tries prefer-hardware before no-preference and prefer-software without downgrading', async () => {
  const seenAccelOrder: Array<HardwareAcceleration | undefined> = [];
  const res = await probeNewExportQualityPreset('16:9', '1080p30', {
    isConfigSupported: async (cfg) => {
      if (seenAccelOrder[seenAccelOrder.length - 1] !== cfg.hardwareAcceleration) {
        seenAccelOrder.push(cfg.hardwareAcceleration);
      }
      return {
        supported: cfg.hardwareAcceleration === 'prefer-software',
        config: cfg,
      };
    },
  });

  assert.deepEqual(seenAccelOrder, ['prefer-hardware', 'no-preference', 'prefer-software']);
  assert.equal(res.supported, true);
  assert.equal(res.width, 1920);
  assert.equal(res.height, 1080);
  assert.equal(res.fps, 30);

  const engineSrc = readProjectFile('src/engine/newExport.ts');
  assert.match(engineSrc, /Video Decode:/);
  assert.match(engineSrc, /Ses \(Decode\+Mix\+AAC\):/);
  assert.match(engineSrc, /renderFrame:/);
  assert.match(engineSrc, /Video Encode:/);
  assert.match(engineSrc, /Disk Yazma:/);
  assert.match(engineSrc, /Donanım Hızlandırma \(hardwareAcceleration\):/);
});

test('Condition 1: YouTube preparation calls runNewExport with openShareSheet: false while normal Export keeps share sheet enabled', () => {
  const appSrc = readProjectFile('src/App.tsx');
  const ytSectionStart = appSrc.indexOf('const exportProjectForYouTube =');
  assert.ok(ytSectionStart >= 0, 'exportProjectForYouTube should exist');
  const ytSlice = appSrc.slice(ytSectionStart, ytSectionStart + 8000);

  assert.match(ytSlice, /runNewExport\(/);
  assert.match(ytSlice, /openShareSheet:\s*false/);

  const manualSectionStart = appSrc.indexOf('const handleExecuteNewExportBeta =');
  assert.ok(manualSectionStart >= 0, 'handleExecuteNewExportBeta should exist');
  const manualSlice = appSrc.slice(manualSectionStart, manualSectionStart + 3500);
  assert.match(manualSlice, /openShareSheet:\s*true/);
});

test('Condition 2: resolveYouTubeExportQuality defaults to 1080p30 and unsupported 1080p30 fails without silent downgrade', async () => {
  assert.equal(resolveYouTubeExportQuality({}), '1080p30');
  assert.equal(resolveYouTubeExportQuality({ exportResolution: '1080p', exportFps: 30 }), '1080p30');
  assert.equal(resolveYouTubeExportQuality({ exportResolution: '1080p', exportFps: 60 }), '1080p60');
  assert.equal(resolveYouTubeExportQuality({ exportResolution: '720p', exportFps: 30 }), '720p30');

  const appSrc = readProjectFile('src/App.tsx');
  assert.match(appSrc, /resolveYouTubeExportQuality\(params\.exportSettings\)/);

  const probe1080 = await probeNewExportQualityPreset('16:9', '1080p30', {
    isConfigSupported: async (cfg) => ({
      supported: cfg.width === 1280 && cfg.height === 720,
      config: cfg,
    }),
  });
  assert.equal(probe1080.supported, false);
  assert.equal(probe1080.width, 1920);
  assert.equal(probe1080.height, 1080);
  assert.ok((probe1080.reason || '').length > 0);
});

test('Condition 3: Android blob:null works via native URI conversion without RAM reads and MediaGalleryPlugin persists post-remux size', () => {
  const convertedCalls: string[] = [];
  const fakeConvert = (uri: string) => {
    convertedCalls.push(uri);
    return `https://localhost/_capacitor_content_/${encodeURIComponent(uri)}`;
  };

  // content:// fallback when previewUrl is null (Android blob: null case)
  const fromContent = resolvePlayableVideoUrl({
    previewUrl: null,
    nativeUri: 'content://media/external/video/media/77',
    convertFileSrc: fakeConvert,
  });
  assert.equal(
    fromContent,
    `https://localhost/_capacitor_content_/${encodeURIComponent('content://media/external/video/media/77')}`
  );
  assert.deepEqual(convertedCalls, ['content://media/external/video/media/77']);

  // file:// previewUrl gets converted cleanly
  const fromFile = resolvePlayableVideoUrl({
    previewUrl: 'file:///storage/emulated/0/Movies/Wero%20Studio/test.mp4',
    nativeUri: null,
    convertFileSrc: fakeConvert,
  });
  assert.ok(fromFile?.startsWith('https://localhost/_capacitor_content_/'));

  // Web blob: URL stays untouched
  assert.equal(
    resolvePlayableVideoUrl({
      previewUrl: 'blob:https://example.com/abc',
      nativeUri: 'content://media/external/video/media/77',
      convertFileSrc: fakeConvert,
    }),
    'blob:https://example.com/abc'
  );

  // Null when neither exists
  assert.equal(resolvePlayableVideoUrl({ previewUrl: null, nativeUri: null }), null);

  // Ensure MyVideosModal, YouTubeReviewModal, and App.tsx wire URI-based playback and post-remux size
  const myVideosSrc = readProjectFile('src/components/MyVideosModal.tsx');
  const ytReviewSrc = readProjectFile('src/components/YouTubeReviewModal.tsx');
  const appSrc = readProjectFile('src/App.tsx');
  const ktSrc = readProjectFile(
    'android/app/src/main/java/com/nerooo58/werostudio/MediaGalleryPlugin.kt'
  );
  const newExportSrc = readProjectFile('src/engine/newExport.ts');

  assert.match(myVideosSrc, /resolvePlayableVideoUrl\(/);
  assert.match(ytReviewSrc, /resolvePlayableVideoUrl\(/);
  assert.match(appSrc, /previewUri:\s*result\.previewUrl/);
  assert.match(appSrc, /size:\s*result\.sizeBytes/);
  assert.match(appSrc, /size:\s*result\.bytesWritten/);
  assert.match(ktSrc, /put\(MediaStore\.Video\.Media\.SIZE,\s*finalBytesWritten\)/);
  assert.match(ktSrc, /put\("bytesWritten",\s*finalBytesWritten\)/);
  assert.match(newExportSrc, /bytesWritten\s*=\s*finishRes\.bytesWritten\s*\|\|\s*bytesWritten/);
  assert.match(newExportSrc, /shouldOpenShareSheet\s*=\s*options\.openShareSheet\s*!==\s*false/);
});

test('runNewExport respects openShareSheet: false and returns URI-based previewUrl when Android returns blob: null', async () => {
  const prevVideoEncoder = (globalThis as Record<string, unknown>).VideoEncoder;
  const prevVideoFrame = (globalThis as Record<string, unknown>).VideoFrame;
  const prevDocument = (globalThis as Record<string, unknown>).document;
  const prevHtmlCanvas = (globalThis as Record<string, unknown>).HTMLCanvasElement;
  const prevEncodedChunk = (globalThis as Record<string, unknown>).EncodedVideoChunk;

  class FakeEncodedVideoChunk {
    type: 'key' | 'delta';
    timestamp: number;
    duration: number;
    byteLength = 4;
    constructor(init: { type: 'key' | 'delta'; timestamp: number; duration: number }) {
      this.type = init.type;
      this.timestamp = init.timestamp;
      this.duration = init.duration;
    }
    copyTo(dest: ArrayBufferView | ArrayBuffer) {
      const view =
        dest instanceof ArrayBuffer
          ? new Uint8Array(dest)
          : new Uint8Array(dest.buffer, dest.byteOffset, dest.byteLength);
      view.set([0, 0, 0, 1]);
    }
  }

  class FakeHTMLCanvasElement {
    width = 1920;
    height = 1080;
    getContext() {
      return fakeCtx;
    }
  }

  class FakeVideoEncoder {
    encodeQueueSize = 0;
    private frameIdx = 0;
    private onChunk: (chunk: unknown, meta?: unknown) => void;
    constructor(init: { output: (chunk: unknown, meta?: unknown) => void }) {
      this.onChunk = init.output;
    }
    static async isConfigSupported(cfg: VideoEncoderConfig) {
      return { supported: true, config: cfg };
    }
    configure() {}
    encode() {
      const ts = this.frameIdx * 33333;
      const isKey = this.frameIdx === 0;
      this.frameIdx += 1;
      this.onChunk(
        new FakeEncodedVideoChunk({
          type: isKey ? 'key' : 'delta',
          timestamp: ts,
          duration: 33333,
        }),
        isKey
          ? {
              decoderConfig: {
                codec: 'avc1.640028',
                codedWidth: 1920,
                codedHeight: 1080,
                colorSpace: {
                  primaries: 'bt709',
                  transfer: 'bt709',
                  matrix: 'bt709',
                  fullRange: false,
                },
                description: new Uint8Array([1, 100, 0, 40, 255, 225, 0, 4, 103, 100, 0, 40, 1, 0, 4, 104, 238, 60, 128]),
              },
            }
          : undefined
      );
    }
    async flush() {}
    close() {}
  }

  class FakeVideoFrame {
    colorSpace = {
      primaries: 'bt709',
      transfer: 'bt709',
      matrix: 'bt709',
      fullRange: false,
    };
    codedWidth = 1920;
    codedHeight = 1080;
    displayWidth = 1920;
    displayHeight = 1080;
    timestamp = 0;
    duration = 33333;
    constructor(_source: unknown, init?: { timestamp?: number; duration?: number }) {
      if (init?.timestamp !== undefined) this.timestamp = init.timestamp;
      if (init?.duration !== undefined) this.duration = init.duration;
    }
    close() {}
  }

  const fakeCtxBase: Record<string, unknown> = {
    measureText: (t: string) => ({ width: t.length * 10 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    createPattern: () => null,
    getImageData: () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 }),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: 'none',
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
  };
  const fakeCtx = new Proxy(fakeCtxBase, {
    get(target, prop) {
      if (prop in target) return target[prop as string];
      return () => {};
    },
    set(target, prop, value) {
      target[prop as string] = value;
      return true;
    },
  });

  (globalThis as Record<string, unknown>).HTMLCanvasElement = FakeHTMLCanvasElement;
  (globalThis as Record<string, unknown>).EncodedVideoChunk = FakeEncodedVideoChunk;
  (globalThis as Record<string, unknown>).VideoEncoder = FakeVideoEncoder;
  (globalThis as Record<string, unknown>).VideoFrame = FakeVideoFrame;
  (globalThis as Record<string, unknown>).document = {
    visibilityState: 'visible',
    addEventListener() {},
    removeEventListener() {},
    createElement: (tag: string) => {
      if (tag === 'canvas') {
        return new FakeHTMLCanvasElement();
      }
      return { style: {}, click() {}, remove() {} };
    },
  };

  try {
    let shareCalled = 0;
    const controller = new AbortController();
    const res = await runNewExport({
      timings: [
        {
          scene: {
            id: 's1',
            type: 'title',
            templateId: 1,
            kicker: '',
            title: 'Test',
            subtitle: '',
            duration: 0.1,
            transition: 'none',
            transitionDuration: 0,
            motionStyle: 'smooth',
            textAnimation: 'normal',
          },
          index: 0,
          start: 0,
          end: 0.1,
          duration: 0.1,
        } as SceneTiming,
      ],
      settings: makeDummySettings('16:9'),
      totalDuration: 0.1,
      quality: '1080p30',
      openShareSheet: false,
      mediaMap: new Map(),
      masterAudioEl: null,
      hasAnyAudio: false,
      signal: controller.signal,
      onProgress: () => {},
      hooks: {
        isNativeAndroid: () => true,
        setKeepScreenOn: async () => true,
        openShareSheet: async () => {
          shareCalled += 1;
        },
        openNativeGallerySink: () => ({
          writeChunk: async () => {},
          finish: async () => ({
            uri: 'content://media/external/video/media/901',
            savedLocation: 'Movies/Wero Studio',
            bytesWritten: 456789,
            blob: null,
            remuxed: true,
            remuxStatus: 'ok',
            remuxError: undefined,
          }),
          abort: async () => {},
        }),
      },
    });

    assert.equal(shareCalled, 0, 'openShareSheet: false must NOT open share sheet');
    assert.equal(res.blob, null);
    assert.equal(res.nativeUri, 'content://media/external/video/media/901');
    assert.equal(res.previewUrl, 'content://media/external/video/media/901');
    assert.equal(res.bytesWritten, 456789);
    assert.equal(res.remuxed, true);
  } finally {
    if (prevVideoEncoder === undefined) delete (globalThis as Record<string, unknown>).VideoEncoder;
    else (globalThis as Record<string, unknown>).VideoEncoder = prevVideoEncoder;
    if (prevVideoFrame === undefined) delete (globalThis as Record<string, unknown>).VideoFrame;
    else (globalThis as Record<string, unknown>).VideoFrame = prevVideoFrame;
    if (prevEncodedChunk === undefined) delete (globalThis as Record<string, unknown>).EncodedVideoChunk;
    else (globalThis as Record<string, unknown>).EncodedVideoChunk = prevEncodedChunk;
    if (prevHtmlCanvas === undefined) delete (globalThis as Record<string, unknown>).HTMLCanvasElement;
    else (globalThis as Record<string, unknown>).HTMLCanvasElement = prevHtmlCanvas;
    if (prevDocument === undefined) delete (globalThis as Record<string, unknown>).document;
    else (globalThis as Record<string, unknown>).document = prevDocument;
  }
});
