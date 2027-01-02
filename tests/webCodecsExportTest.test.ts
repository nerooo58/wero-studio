import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  WEBCODECS_BENCHMARK_FRAME_COUNT,
  runFullWebCodecsExportTest,
  type WebCodecsTestDeps,
} from '../src/diagnostics/webCodecsExportTest.ts';

function makeMockDeps(options?: {
  hasWebCodecs?: boolean;
  hardwareEncodeFails?: boolean;
  tickStepMs?: number;
}): {
  deps: WebCodecsTestDeps;
  stats: {
    videoFramesCreated: number;
    videoFramesClosed: number;
    audioDataCreated: number;
    audioDataClosed: number;
    videoConfigs: VideoEncoderConfig[];
    audioConfigs: AudioEncoderConfig[];
    videoEncodersClosed: number;
    audioEncodersClosed: number;
  };
} {
  const hasWebCodecs = options?.hasWebCodecs ?? true;
  const tickStepMs = options?.tickStepMs ?? 2;
  let fakeClockMs = 1000;

  const stats = {
    videoFramesCreated: 0,
    videoFramesClosed: 0,
    audioDataCreated: 0,
    audioDataClosed: 0,
    videoConfigs: [] as VideoEncoderConfig[],
    audioConfigs: [] as AudioEncoderConfig[],
    videoEncodersClosed: 0,
    audioEncodersClosed: 0,
  };

  const deps: WebCodecsTestDeps = {
    appVersion: '1.0.99-test',
    userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile',
    platform: 'Linux armv8l',
    origin: 'https://localhost',
    isSecureContext: true,
    hardwareConcurrency: 8,
    deviceMemoryGb: 4,
    hasVideoEncoder: hasWebCodecs,
    hasVideoFrame: hasWebCodecs,
    hasAudioEncoder: hasWebCodecs,
    hasAudioData: hasWebCodecs,
    hasOffscreenCanvas: hasWebCodecs,
    now: () => {
      fakeClockMs += tickStepMs;
      return fakeClockMs;
    },
    yieldFrame: async () => {},
    createCanvasSurface: (width, height) => ({
      canvas: { width, height } as unknown as HTMLCanvasElement,
      drawFrame: () => {},
    }),
    createFrameFromCanvas: (_canvas, timestampUs) => {
      stats.videoFramesCreated += 1;
      return {
        timestamp: timestampUs,
        close() {
          stats.videoFramesClosed += 1;
        },
      } as unknown as VideoFrame;
    },
    createSilentAudioData: () => {
      stats.audioDataCreated += 1;
      return {
        close() {
          stats.audioDataClosed += 1;
        },
      } as unknown as AudioData;
    },
    isVideoConfigSupported: async (cfg) => ({
      supported:
        cfg.codec.startsWith('avc1.') &&
        (cfg.hardwareAcceleration === 'prefer-hardware' ||
          cfg.hardwareAcceleration === 'prefer-software' ||
          cfg.hardwareAcceleration === 'no-preference'),
      config: cfg,
    }),
    isAudioConfigSupported: async (cfg) => ({
      supported: cfg.codec === 'mp4a.40.2',
      config: cfg,
    }),
    createVideoEncoder: (init) => {
      let state: CodecState = 'unconfigured';
      let currentAccel: HardwareAcceleration = 'no-preference';
      const encodedTimestamps: number[] = [];

      return {
        get state() {
          return state;
        },
        get encodeQueueSize() {
          return 0;
        },
        configure(cfg: VideoEncoderConfig) {
          stats.videoConfigs.push(cfg);
          currentAccel = cfg.hardwareAcceleration ?? 'no-preference';
          state = 'configured';
        },
        encode(frame: VideoFrame, opts?: VideoEncoderEncodeOptions) {
          if (options?.hardwareEncodeFails && currentAccel === 'prefer-hardware') {
            state = 'closed';
            init.error(new DOMException('MediaCodec surface error', 'EncodingError'));
            return;
          }
          encodedTimestamps.push(frame.timestamp);
          init.output(
            {
              byteLength: opts?.keyFrame ? 4096 : 1024,
              type: opts?.keyFrame ? 'key' : 'delta',
              timestamp: frame.timestamp,
              duration: 33333,
              copyTo() {},
            } as unknown as EncodedVideoChunk,
            undefined
          );
        },
        async flush() {
          if (options?.hardwareEncodeFails && currentAccel === 'prefer-hardware') {
            throw new Error('Flush aborted');
          }
        },
        close() {
          if (state !== 'closed') {
            state = 'closed';
            stats.videoEncodersClosed += 1;
          }
        },
      } as unknown as VideoEncoder;
    },
    createAudioEncoder: (init) => {
      let state: CodecState = 'unconfigured';
      let count = 0;
      return {
        get state() {
          return state;
        },
        configure(cfg: AudioEncoderConfig) {
          stats.audioConfigs.push(cfg);
          state = 'configured';
        },
        encode() {
          count += 1;
          init.output(
            {
              byteLength: 320,
              type: 'key',
              timestamp: count * 21333,
              duration: 21333,
              copyTo() {},
            } as unknown as EncodedAudioChunk,
            undefined
          );
        },
        async flush() {},
        close() {
          if (state !== 'closed') {
            state = 'closed';
            stats.audioEncodersClosed += 1;
          }
        },
      } as unknown as AudioEncoder;
    },
  };

  return { deps, stats };
}

test('runFullWebCodecsExportTest tests H.264 720p30/1080p30, AudioEncoder AAC, and 150-frame canvas encode speed with copyable report', async () => {
  const { deps, stats } = makeMockDeps({ hasWebCodecs: true });
  const report = await runFullWebCodecsExportTest({ deps });

  assert.equal(report.cancelled, false);
  assert.equal(report.video720p30.supported, true);
  assert.equal(report.video720p30.hardwareSupported, true);
  assert.equal(report.video1080p30.supported, true);
  assert.equal(report.audioAac.supported, true);
  assert.equal(report.audioAac.liveEncodeOk, true);
  assert.equal(report.audioAac.liveChunksEmitted, 4);

  assert.equal(report.benchmarks.length, 2);
  for (const bench of report.benchmarks) {
    assert.equal(bench.ok, true);
    assert.equal(bench.targetFrames, WEBCODECS_BENCHMARK_FRAME_COUNT);
    assert.equal(bench.encodedFrames, 150);
    assert.equal(bench.chunksEmitted, 150);
    assert.ok(bench.fps > 0);
    assert.ok(bench.totalMs > 0);
  }

  // Every created VideoFrame and AudioData must be closed cleanly
  assert.equal(stats.videoFramesCreated, 300);
  assert.equal(stats.videoFramesClosed, 300);
  assert.equal(stats.audioDataCreated, 4);
  assert.equal(stats.audioDataClosed, 4);

  // Copyable plain-text report includes all required sections
  assert.match(report.reportText, /VIDEOENCODER H\.264 DESTEĞİ/);
  assert.match(report.reportText, /\[720p30\] DESTEKLENİYOR/);
  assert.match(report.reportText, /\[1080p30\] DESTEKLENİYOR/);
  assert.match(report.reportText, /AUDIOENCODER AAC \(mp4a\.40\.2\) DESTEĞİ/);
  assert.match(report.reportText, /CANVAS -> VIDEOENCODER BENCHMARK \(150 KARE\)/);
  assert.match(report.reportText, /150\/150 kare/);
  assert.match(report.reportText, /fps/);
});

test('runFullWebCodecsExportTest falls back to prefer-software when prefer-hardware fails during encode', async () => {
  const { deps } = makeMockDeps({ hasWebCodecs: true, hardwareEncodeFails: true });
  const report = await runFullWebCodecsExportTest({
    benchmarkTarget: '720p30',
    deps,
  });

  assert.equal(report.benchmarks.length, 1);
  const b = report.benchmarks[0];
  assert.equal(b.ok, true);
  assert.equal(b.fellBackToSoftware, true);
  assert.equal(b.hardwareAccelerationUsed, 'prefer-software');
  assert.match(b.hardwareFailureReason ?? '', /MediaCodec surface error/);
  assert.match(report.reportText, /yazılıma düşüldü/);
});

test('runFullWebCodecsExportTest reports gracefully when WebCodecs APIs are missing', async () => {
  const { deps } = makeMockDeps({ hasWebCodecs: false });
  const report = await runFullWebCodecsExportTest({ deps });

  assert.equal(report.video720p30.apiAvailable, false);
  assert.equal(report.video720p30.supported, false);
  assert.equal(report.video1080p30.supported, false);
  assert.equal(report.audioAac.apiAvailable, false);
  assert.equal(report.audioAac.supported, false);
  assert.equal(report.benchmarks.length, 2);
  assert.ok(report.benchmarks.every((b) => !b.ok && Boolean(b.skippedReason)));
  assert.match(report.reportText, /VideoEncoder=YOK/);
  assert.match(report.reportText, /AudioEncoder=YOK/);
});

test('Export Testi UI is wired into Ayarlar screens cleanly', () => {
  const modalSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/YouTubeSettingsModal.tsx'),
    'utf-8'
  );
  const panelSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ExportTestPanel.tsx'),
    'utf-8'
  );
  const homeSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/HomeScreen.tsx'),
    'utf-8'
  );
  const aiSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/aiDirector/AIDirectorModal.tsx'),
    'utf-8'
  );

  assert.match(modalSrc, /Export Testi/);
  assert.match(modalSrc, /ExportTestPanel/);
  assert.match(homeSrc, /Ayarlar/);
  assert.match(aiSrc, /Export Testi/);
  assert.match(panelSrc, /Sonucu Kopyala/);
  assert.match(panelSrc, /readOnly/);
});
