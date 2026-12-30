import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALL_ENCODERS_FAILED_ERROR,
  SOFTWARE_FALLBACK_ENCODER_NOTICE,
  probeVideoEncoderConfig,
  requireVerifiedVideoEncoderConfig,
  runSyntheticEncoderSmokeTest,
  type VideoEncoderProbeHooks,
} from '../src/engine/exporter';
import {
  HARDWARE_BLOCKED_ENCODER_NOTICE,
  createInMemoryEncoderSettingsStore,
  initAppEncoderSettingsOnStartup,
  resetHardwareEncoderBlock,
  resolveYouTubeEncoderMode,
} from '../src/storage/studioStorage';

interface MockEncoderStats {
  configsSeen: VideoEncoderConfig[];
  createdCount: number;
  closedStatesCount: number;
  explicitCloseCalls: number;
  encodedFramesPerInstance: number[];
  flushedPerInstance: number[];
}

function createFakeFrameFactory(closedTimestamps: number[]) {
  return (
    _width: number,
    _height: number,
    timestampUs: number,
    _durationUs: number
  ): VideoFrame => {
    return {
      timestamp: timestampUs,
      close() {
        closedTimestamps.push(timestampUs);
      },
    } as unknown as VideoFrame;
  };
}

function createMockEncoderFactory(
  behaviorByAccel: Record<string, 'ok' | 'zero_chunks' | 'error_callback' | 'throw_flush'>,
  stats: MockEncoderStats
): NonNullable<VideoEncoderProbeHooks['createVideoEncoder']> {
  return (init: VideoEncoderInit) => {
    const idx = stats.encodedFramesPerInstance.length;
    stats.createdCount += 1;
    stats.encodedFramesPerInstance.push(0);
    stats.flushedPerInstance.push(0);

    let mode: 'ok' | 'zero_chunks' | 'error_callback' | 'throw_flush' = 'ok';
    let state: CodecState = 'unconfigured';
    let countedClosed = false;

    const markClosed = () => {
      state = 'closed';
      if (!countedClosed) {
        countedClosed = true;
        stats.closedStatesCount += 1;
      }
    };

    const instance = {
      get state() {
        return state;
      },
      configure(cfg: VideoEncoderConfig) {
        stats.configsSeen.push(cfg);
        const accel = cfg.hardwareAcceleration ?? 'no-preference';
        mode = behaviorByAccel[accel] ?? 'ok';
        state = 'configured';
      },
      encode() {
        stats.encodedFramesPerInstance[idx] += 1;
        if (mode === 'error_callback') {
          markClosed();
          init.error(new DOMException('Simulated native MediaCodec crash', 'EncodingError'));
        }
      },
      async flush() {
        stats.flushedPerInstance[idx] += 1;
        if (mode === 'throw_flush') {
          throw new Error('Flush aborted natively');
        }
        if (mode === 'ok') {
          init.output(
            {
              byteLength: 128,
              type: 'key',
              timestamp: 0,
              duration: 33333,
              copyTo() {},
            } as unknown as EncodedVideoChunk,
            undefined
          );
        }
      },
      close() {
        stats.explicitCloseCalls += 1;
        markClosed();
      },
    };

    return instance as unknown as VideoEncoder;
  };
}

test('runSyntheticEncoderSmokeTest encodes 3-5 frames, flushes, and closes test encoder', async () => {
  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];

  const result = await runSyntheticEncoderSmokeTest(
    {
      codec: 'avc1.64002a',
      width: 1280,
      height: 720,
      bitrate: 5_000_000,
      framerate: 30,
      hardwareAcceleration: 'prefer-hardware',
    },
    {
      createVideoEncoder: createMockEncoderFactory({ 'prefer-hardware': 'ok' }, stats),
      createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
      smokeTestFrameCount: 4,
    }
  );

  assert.equal(result.ok, true);
  assert.equal(result.chunksEmitted, 1);
  assert.equal(stats.encodedFramesPerInstance[0], 4);
  assert.equal(closedTimestamps.length, 4);
  assert.equal(stats.flushedPerInstance[0], 1);
  assert.equal(stats.explicitCloseCalls, 1);
  assert.equal(stats.closedStatesCount, stats.createdCount);
});

test('probeVideoEncoderConfig rejects prefer-hardware even when isConfigSupported=true if test encode fails, falling back to prefer-software with Turkish notice', async () => {
  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];

  const probed = await probeVideoEncoderConfig(
    1920,
    1080,
    30,
    8_000_000,
    false,
    false,
    {
      isConfigSupported: async (cfg) => ({ supported: true, config: cfg }),
      createVideoEncoder: createMockEncoderFactory(
        {
          'prefer-hardware': 'error_callback',
          'no-preference': 'zero_chunks',
          'prefer-software': 'ok',
        },
        stats
      ),
      createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
    }
  );

  assert.ok(probed, 'Expected software fallback encoder to be selected');
  assert.equal(probed.hardwareAcceleration, 'prefer-software');
  assert.equal(probed.config.hardwareAcceleration, 'prefer-software');
  assert.equal(probed.fellBackToSoftware, true);
  assert.equal(probed.notice, SOFTWARE_FALLBACK_ENCODER_NOTICE);
  assert.ok(
    stats.configsSeen.some((c) => c.hardwareAcceleration === 'prefer-hardware'),
    'Hardware mode should have been smoke-tested first before rejection'
  );
  assert.equal(stats.closedStatesCount, stats.createdCount);
});

test('probeVideoEncoderConfig keeps prefer-hardware without fallback notice when synthetic test encode succeeds', async () => {
  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];

  const probed = await probeVideoEncoderConfig(
    1920,
    1080,
    30,
    8_000_000,
    false,
    false,
    {
      isConfigSupported: async (cfg) => ({ supported: true, config: cfg }),
      createVideoEncoder: createMockEncoderFactory(
        {
          'prefer-hardware': 'ok',
          'prefer-software': 'ok',
        },
        stats
      ),
      createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
    }
  );

  assert.ok(probed);
  assert.equal(probed.hardwareAcceleration, 'prefer-hardware');
  assert.equal(probed.fellBackToSoftware, false);
  assert.equal(probed.notice, null);
  assert.equal(stats.configsSeen.length, 1);
  assert.equal(stats.explicitCloseCalls, 1);
  assert.equal(stats.closedStatesCount, stats.createdCount);
});

test('requireVerifiedVideoEncoderConfig throws clear Turkish error when all modes fail synthetic encode', async () => {
  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];

  const hooks: VideoEncoderProbeHooks = {
    isConfigSupported: async (cfg) => ({ supported: true, config: cfg }),
    createVideoEncoder: createMockEncoderFactory(
      {
        'prefer-hardware': 'throw_flush',
        'no-preference': 'error_callback',
        'prefer-software': 'zero_chunks',
      },
      stats
    ),
    createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
  };

  const rawProbed = await probeVideoEncoderConfig(
    1280,
    720,
    30,
    5_000_000,
    false,
    false,
    hooks
  );
  assert.equal(rawProbed, null);

  await assert.rejects(
    () => requireVerifiedVideoEncoderConfig(1280, 720, 30, 5_000_000, false, false, hooks),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.equal(err.message, ALL_ENCODERS_FAILED_ERROR);
      assert.match(err.message, /Video kodlayıcı \(donanım ve yazılım modları\) başlatılamadı/);
      return true;
    }
  );
  assert.equal(stats.closedStatesCount, stats.createdCount);
});

test('encoderProbeInFlight=true at startup permanently blocks hardware mode for that app version and switches to software with Turkish blocked notice', async () => {
  const store = createInMemoryEncoderSettingsStore({
    encoderProbeInFlight: true,
    encoderProbeAppVersion: '1.0.57',
    encoderHardwareBlocked: false,
    encoderBlockedAppVersion: null,
    encoderHardwareVerifiedVersion: null,
    updatedAt: 1000,
  });

  const boot = await initAppEncoderSettingsOnStartup('1.0.57', store);
  assert.equal(boot.crashedPreviously, true);
  assert.equal(boot.state.encoderProbeInFlight, false);
  assert.equal(boot.state.encoderHardwareBlocked, true);
  assert.equal(boot.state.encoderBlockedAppVersion, '1.0.57');
  assert.equal(boot.state.encoderHardwareVerifiedVersion, null);

  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];

  const probed = await probeVideoEncoderConfig(
    1920,
    1080,
    30,
    8_000_000,
    false,
    false,
    {
      appVersion: '1.0.57',
      encoderSettingsStore: store,
      isConfigSupported: async (cfg) => ({ supported: true, config: cfg }),
      createVideoEncoder: createMockEncoderFactory(
        {
          'prefer-hardware': 'ok',
          'prefer-software': 'ok',
        },
        stats
      ),
      createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
    }
  );

  assert.ok(probed);
  assert.equal(probed.hardwareAcceleration, 'prefer-software');
  assert.equal(probed.hardwareBlocked, true);
  assert.equal(probed.fellBackToSoftware, true);
  assert.equal(probed.notice, HARDWARE_BLOCKED_ENCODER_NOTICE);
  assert.equal(
    stats.configsSeen.some((c) => c.hardwareAcceleration === 'prefer-hardware'),
    false,
    'Blocked hardware mode must never be attempted'
  );

  const afterReset = await resetHardwareEncoderBlock(store);
  assert.equal(afterReset.encoderHardwareBlocked, false);
  assert.equal(afterReset.encoderBlockedAppVersion, null);
  assert.equal(afterReset.encoderProbeInFlight, false);
});

test('successful hardware smoke test writes sentinel before test, clears encoderProbeInFlight afterwards, and records verified version without blocking', async () => {
  const store = createInMemoryEncoderSettingsStore();
  let observedInFlightDuringSmokeTest = false;
  let observedVersionDuringSmokeTest: string | null = null;

  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];
  const baseFactory = createMockEncoderFactory({ 'prefer-hardware': 'ok' }, stats);

  const probed = await probeVideoEncoderConfig(
    1920,
    1080,
    30,
    8_000_000,
    false,
    false,
    {
      appVersion: '1.0.57',
      encoderSettingsStore: store,
      isConfigSupported: async (cfg) => ({ supported: true, config: cfg }),
      createVideoEncoder: (init) => {
        const snap = store.snapshot();
        observedInFlightDuringSmokeTest = Boolean(snap?.encoderProbeInFlight);
        observedVersionDuringSmokeTest = snap?.encoderProbeAppVersion ?? null;
        return baseFactory(init);
      },
      createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
    }
  );

  assert.equal(observedInFlightDuringSmokeTest, true);
  assert.equal(observedVersionDuringSmokeTest, '1.0.57');
  assert.ok(probed);
  assert.equal(probed.hardwareAcceleration, 'prefer-hardware');
  assert.equal(probed.notice, null);

  const saved = store.snapshot();
  assert.ok(saved);
  assert.equal(saved.encoderProbeInFlight, false);
  assert.equal(saved.encoderHardwareBlocked, false);
  assert.equal(saved.encoderHardwareVerifiedVersion, '1.0.57');

  const nextBoot = await initAppEncoderSettingsOnStartup('1.0.57', store);
  assert.equal(nextBoot.crashedPreviously, false);
  assert.equal(nextBoot.state.encoderHardwareBlocked, false);
});

test('YouTube path does not select hardware mode before first successful smoke test even when encoderHardwareBlocked=false, and shows blocked notice only when blocked', async () => {
  const unverifiedSettings = createInMemoryEncoderSettingsStore({
    encoderProbeInFlight: false,
    encoderHardwareBlocked: false,
    encoderBlockedAppVersion: null,
    encoderHardwareVerifiedVersion: null,
  });

  const boot = await initAppEncoderSettingsOnStartup('1.0.57', unverifiedSettings);
  const ytUnverified = resolveYouTubeEncoderMode(boot.state, '1.0.57');
  assert.equal(ytUnverified.preferSoftwareOnly, true);
  assert.equal(ytUnverified.encoderBlockedNotice, null);
  assert.equal(ytUnverified.reason, 'unverified_youtube_safe');

  const stats: MockEncoderStats = {
    configsSeen: [],
    createdCount: 0,
    closedStatesCount: 0,
    explicitCloseCalls: 0,
    encodedFramesPerInstance: [],
    flushedPerInstance: [],
  };
  const closedTimestamps: number[] = [];

  const ytProbed = await probeVideoEncoderConfig(
    1920,
    1080,
    30,
    8_000_000,
    ytUnverified.preferSoftwareOnly,
    false,
    {
      appVersion: '1.0.57',
      encoderSettingsStore: unverifiedSettings,
      isConfigSupported: async (cfg) => ({ supported: true, config: cfg }),
      createVideoEncoder: createMockEncoderFactory(
        {
          'prefer-hardware': 'ok',
          'prefer-software': 'ok',
        },
        stats
      ),
      createSyntheticFrame: createFakeFrameFactory(closedTimestamps),
    }
  );

  assert.ok(ytProbed);
  assert.equal(ytProbed.hardwareAcceleration, 'prefer-software');
  assert.equal(
    stats.configsSeen.some((c) => c.hardwareAcceleration !== 'prefer-software'),
    false,
    'YouTube path must skip hardware entirely until first successful smoke test'
  );

  const blockedResolution = resolveYouTubeEncoderMode(
    {
      encoderProbeInFlight: false,
      encoderProbeAppVersion: null,
      encoderHardwareBlocked: true,
      encoderBlockedAppVersion: '1.0.57',
      encoderHardwareVerifiedVersion: null,
      updatedAt: 2000,
    },
    '1.0.57'
  );
  assert.equal(blockedResolution.preferSoftwareOnly, true);
  assert.equal(blockedResolution.encoderBlockedNotice, HARDWARE_BLOCKED_ENCODER_NOTICE);
  assert.equal(blockedResolution.reason, 'blocked');

  const verifiedResolution = resolveYouTubeEncoderMode(
    {
      encoderProbeInFlight: false,
      encoderProbeAppVersion: null,
      encoderHardwareBlocked: false,
      encoderBlockedAppVersion: null,
      encoderHardwareVerifiedVersion: '1.0.57',
      updatedAt: 3000,
    },
    '1.0.57'
  );
  assert.equal(verifiedResolution.preferSoftwareOnly, false);
  assert.equal(verifiedResolution.encoderBlockedNotice, null);
  assert.equal(verifiedResolution.reason, 'verified_hardware');
});

