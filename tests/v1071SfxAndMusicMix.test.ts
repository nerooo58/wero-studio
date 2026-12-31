import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BG_MUSIC_AUTO_BASE_VOLUME,
  BG_MUSIC_SPEECH_MAX_DB,
  BG_MUSIC_SPEECH_MIN_DB,
  BG_MUSIC_SPEECH_TARGET_DB,
  MUSIC_DROP_MIN_INTERVAL_SEC,
  SFX_MIN_GAP_SEC,
  SFX_SPEECH_GAIN_MAX_DB,
  SFX_SPEECH_GAIN_MIN_DB,
  SFX_TYPES,
  dbToLinear,
  detectMusicDropWindows,
  generateTimelineSfxEvents,
  linearToDb,
  synthesizeSfxPcmSamples,
} from '../src/audio/sfxEngine';
import {
  computeBgMusicEnvelopePoints,
  evaluateBgMusicGainAtTime,
} from '../src/engine/bgMusicMix';
import { runCleanExport, CleanExportTestAdapters } from '../src/engine/cleanExportEngine';
import { buildSceneTimings } from '../src/engine/timeline';
import { Scene, SfxEvent } from '../src/types';
import { SpeechClip } from '../src/subtitles/types';
import { normalizeProjectSettings } from '../src/storage/studioStorage';

function makeScene(
  id: string,
  type: Scene['type'],
  duration: number,
  title: string,
  transition: Scene['transition'] = 'slideLeft'
): Scene {
  const base = {
    id,
    type,
    templateId: 1,
    title,
    subtitle: '',
    duration,
    transition,
    transitionDuration: 0.45,
    motionStyle: 'smooth' as const,
    textAnimation: 'normal' as const,
  };
  if (type === 'cards') {
    return {
      ...base,
      type: 'cards',
      cards: [{ id: `${id}_c1`, label: '1', title, description: 'Detay' }],
    };
  }
  if (type === 'stat') {
    return {
      ...base,
      type: 'stat',
      value: 42,
      prefix: '',
      suffix: '%',
      decimals: 0,
      barProgress: 0.42,
      showBar: true,
      unitLabel: 'Oran',
    };
  }
  if (type === 'list') {
    return {
      ...base,
      type: 'list',
      style: 'numbered',
      items: [{ id: `${id}_i1`, title, value: '1' }],
    };
  }
  if (type === 'cta') {
    return {
      ...base,
      type: 'cta',
      channelName: 'Wero Studio',
      handle: '@werostudio',
      buttonText: 'Abone Ol',
    };
  }
  return { ...base, type: 'title', kicker: 'GİRİŞ' };
}

function makeSpeechClip(id: string, startSec: number, durSec: number): SpeechClip {
  return {
    id,
    mediaId: 'aud_1',
    name: 'Ses',
    sourceStartSec: 0,
    sourceDurationSec: durSec,
    timelineStartSec: startSec,
    durationSec: durSec,
    volume: 1,
    muted: false,
  };
}

describe('Wero Studio v1.0.71 — Yerel Telifsiz SFX, -22 dB Müzik Kalibrasyonu & Music Drop', () => {
  it('4 temel çevrimdışı SFX dalga formu (whoosh, pop, click, impact) geçerli ve sınırlı PCM üretir', () => {
    for (const type of SFX_TYPES) {
      const samples = synthesizeSfxPcmSamples(type, 44100);
      assert.ok(samples.length > 500, `${type} PCM boş olamaz`);
      let maxAbs = 0;
      for (let i = 0; i < samples.length; i++) {
        assert.ok(Number.isFinite(samples[i]), `${type} sample NaN/Infinity olamaz`);
        maxAbs = Math.max(maxAbs, Math.abs(samples[i]));
      }
      assert.ok(maxAbs > 0.5 && maxAbs <= 1.0, `${type} tepe genliği dengeli olmalı (got ${maxAbs})`);
    }
  });

  it('SFX anti-spam kapısı: max 1 SFX/sn, min 1.2 sn boşluk ve konuşmada -18/-24 dB sınırı uygulanır', () => {
    const scenes = [
      makeScene('s1', 'title', 2.0, 'Açılış Kancası', 'none'),
      makeScene('s2', 'cards', 2.0, 'Kart Bilgisi', 'slideLeft'),
      makeScene('s3', 'stat', 2.0, 'Büyük Hata Anı', 'zoomIn'),
      makeScene('s4', 'list', 2.0, 'Adımlar', 'fade'),
      makeScene('s5', 'cta', 4.0, 'Kapanış', 'flash'),
    ];
    const timings = buildSceneTimings(scenes);
    const speech = [makeSpeechClip('sp1', 0, 12)];

    const disabled = generateTimelineSfxEvents({ timings, speechClips: speech, sfxEnabled: false });
    assert.equal(disabled.length, 0);

    const events = generateTimelineSfxEvents({ timings, speechClips: speech, sfxEnabled: true });
    assert.ok(events.length >= 3, 'En az birkaç SFX yerleşmeli');

    const secBuckets = new Set<number>();
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      assert.ok(SFX_TYPES.includes(ev.type));
      assert.ok(
        ev.gainDb >= SFX_SPEECH_GAIN_MIN_DB && ev.gainDb <= SFX_SPEECH_GAIN_MAX_DB,
        `Konuşma aktifken SFX ${ev.gainDb} dB aralığında olmalı [-24, -18]`
      );
      const bucket = Math.floor(ev.startSec);
      assert.ok(!secBuckets.has(bucket), `Aynı saniyede birden fazla SFX olamaz: ${bucket}`);
      secBuckets.add(bucket);
      if (i > 0) {
        assert.ok(
          ev.startSec - events[i - 1].startSec >= SFX_MIN_GAP_SEC - 1e-6,
          `Ardışık SFX arası min ${SFX_MIN_GAP_SEC}s olmalı`
        );
      }
    }
  });

  it('Arka plan müziği otomatik modda konuşma varken -20 / -25 dB (-22 dB hedef) aralığına iner, manuel sesi ezmez', () => {
    const speech = [makeSpeechClip('sp1', 3, 6)];

    const autoGainDuringSpeech = evaluateBgMusicGainAtTime(5.5, {
      durationSec: 12,
      baseVolume: 0.35,
      autoDuck: true,
      fadeInOut: true,
      speechClips: speech,
      manualVolume: false,
    });
    const autoDb = linearToDb(autoGainDuringSpeech);
    assert.ok(
      autoDb >= BG_MUSIC_SPEECH_MIN_DB && autoDb <= BG_MUSIC_SPEECH_MAX_DB,
      `Otomatik modda konuşma anındaki müzik ${autoDb.toFixed(2)} dB [-25, -20] aralığında olmalı`
    );
    assert.ok(Math.abs(autoDb - BG_MUSIC_SPEECH_TARGET_DB) < 0.3);

    // Non-speech intro swells above speech level smoothly
    const introGain = evaluateBgMusicGainAtTime(1.6, {
      durationSec: 12,
      baseVolume: BG_MUSIC_AUTO_BASE_VOLUME,
      autoDuck: true,
      fadeInOut: true,
      speechClips: speech,
      manualVolume: false,
    });
    assert.ok(introGain > autoGainDuringSpeech * 1.8);

    // Manual volume override is preserved proportionally
    const manualHigh = evaluateBgMusicGainAtTime(5.5, {
      durationSec: 12,
      baseVolume: 0.8,
      autoDuck: true,
      fadeInOut: false,
      speechClips: speech,
      manualVolume: true,
    });
    const manualLow = evaluateBgMusicGainAtTime(5.5, {
      durationSec: 12,
      baseVolume: 0.4,
      autoDuck: true,
      fadeInOut: false,
      speechClips: speech,
      manualVolume: true,
    });
    assert.ok(manualHigh > manualLow * 1.8, 'Manuel kullanıcı ses seviyesi ezilmemeli');
    assert.ok(manualHigh > dbToLinear(-18), 'Manuel yüksek ayar -22 dB tavanına sıkıştırılmamalı');
  });

  it('Otomatik dramatik Music Drop: kısa videoda 1 drop, uzun videoda >= 45 sn ara ve 1-2 sn sessizlik uygular', () => {
    const shortScenes = [
      makeScene('s1', 'title', 4, 'Giriş'),
      makeScene('s2', 'cards', 5, 'Büyük Hata ve Çöküş'),
      makeScene('s3', 'stat', 5, 'Şok Sürpriz Sonuç'),
      makeScene('s4', 'cta', 4, 'Kapanış'),
    ];
    const shortTimings = buildSceneTimings(shortScenes);
    const shortTotal = shortTimings[shortTimings.length - 1].end;
    const shortDrops = detectMusicDropWindows({
      timings: shortTimings,
      totalDurationSec: shortTotal,
    });
    assert.equal(shortDrops.length, 1, 'Kısa videoda en fazla 1 dramatik drop olmalı');
    const dropDur = shortDrops[0].endSec - shortDrops[0].startSec;
    assert.ok(dropDur >= 1.0 && dropDur <= 2.0, `Drop süresi 1-2 sn olmalı (${dropDur}s)`);

    // Verify envelope dips to near-silence inside the drop window
    const midDrop = (shortDrops[0].startSec + shortDrops[0].endSec) / 2;
    const points = computeBgMusicEnvelopePoints({
      durationSec: shortTotal,
      baseVolume: BG_MUSIC_AUTO_BASE_VOLUME,
      autoDuck: true,
      fadeInOut: true,
      speechClips: [],
      musicDrops: shortDrops,
    });
    assert.ok(points.length >= 6);
    const gainInsideDrop = evaluateBgMusicGainAtTime(midDrop, {
      durationSec: shortTotal,
      baseVolume: BG_MUSIC_AUTO_BASE_VOLUME,
      autoDuck: true,
      fadeInOut: true,
      speechClips: [],
      musicDrops: shortDrops,
    });
    assert.ok(gainInsideDrop < 0.01, 'Music Drop sırasında müzik sessizliğe yakın düşmeli');

    // Long video spacing check (>= 45s)
    const longScenes: Scene[] = [];
    for (let i = 0; i < 16; i++) {
      const title =
        i === 2 ? 'Büyük Hata' : i === 8 ? 'Kriz ve Dönüm Noktası' : i === 13 ? 'Şok Sürpriz' : `Sahne ${i}`;
      longScenes.push(makeScene(`ls${i}`, i === 15 ? 'cta' : 'cards', 10, title));
    }
    const longTimings = buildSceneTimings(longScenes);
    const longTotal = longTimings[longTimings.length - 1].end;
    const longDrops = detectMusicDropWindows({
      timings: longTimings,
      totalDurationSec: longTotal,
    });
    assert.ok(longDrops.length >= 2 && longDrops.length <= 3);
    for (let i = 1; i < longDrops.length; i++) {
      assert.ok(longDrops[i].startSec - longDrops[i - 1].startSec >= MUSIC_DROP_MIN_INTERVAL_SEC);
    }
  });

  it('CleanExportEngine native finishSession çağrısına sfxEvents dizisini aktarır (OfflineAudioContext olmadan)', async () => {
    let capturedSfx: SfxEvent[] | undefined;
    const adapters: CleanExportTestAdapters = {
      isNativeSupported: () => true,
      renderFrameToBase64: () => 'AA==',
      plugin: {
        startSession: async () => ({
          sessionId: 'sess_sfx',
          actualWidth: 1280,
          actualHeight: 720,
          actualFps: 30,
          inputMode: 'surface',
          videoEncoderName: 'c2.qti.avc.encoder',
          downgraded: false,
          downgradeTag: '',
          downgradeNotice: null,
        }),
        pushFrame: async (opts) => ({
          accepted: true,
          frameIndex: opts.frameIndex,
          repeatCount: opts.repeatCount,
          framesWritten: opts.frameIndex + opts.repeatCount,
          inputMode: 'surface',
        }),
        openAudioStage: async (o) => ({ audioId: o.audioId }),
        writeAudioChunk: async () => ({ bytesWritten: 0 }),
        finishAudioStage: async (o) => ({ audioId: o.audioId, path: '' }),
        finishSession: async (opts) => {
          capturedSfx = opts.sfxEvents;
          return {
            nativeUri: 'content://media/external/video/media/99',
            previewUri: null,
            savedLocation: 'Movies/Wero Studio',
            savedToGallery: true,
            fileName: 'test.mp4',
            fileSizeBytes: 50_000,
            durationSec: 4,
            outputWidth: 1280,
            outputHeight: 720,
            actualFps: 30,
            videoEncoderName: 'c2.qti.avc.encoder',
            inputMode: 'surface',
            audioIncluded: true,
            downgraded: false,
            downgradeTag: '',
            downgradeNotice: null,
            integrityValid: true,
            integritySkipped: false,
            integrityMessage: 'OK',
          };
        },
        cancelSession: async () => ({ cancelled: true }),
      },
    };

    const scenes = [
      makeScene('s1', 'title', 2, 'Açılış', 'none'),
      makeScene('s2', 'cards', 2, 'İkinci', 'slideLeft'),
    ];
    const timings = buildSceneTimings(scenes);
    const settings = normalizeProjectSettings({
      format: '16:9',
      exportResolution: '720p',
      exportFps: 30,
      sfxEnabled: true,
    });

    await runCleanExport({
      caller: 'manual_export',
      timings,
      totalDuration: 4,
      settings,
      mediaItems: [],
      mediaMap: new Map(),
      speechClips: [],
      subtitles: [],
      hasAnyAudio: false,
      adapters,
    });

    assert.ok(Array.isArray(capturedSfx), 'finishSession sfxEvents dizisi almalı');
    assert.ok((capturedSfx?.length ?? 0) >= 1, 'SFX açıkken en az 1 efekt native miksere gitmeli');
  });

  it('CleanExportPlugin.kt native PCM SFX mikserini içerir ve sürüm v1.0.71 / versionCode 72 ile tutarlıdır', () => {
    const kotlinSrc = readFileSync(
      'android/app/src/main/java/com/nerooo58/werostudio/CleanExportPlugin.kt',
      'utf-8'
    );
    assert.match(kotlinSrc, /parseSfxEventSpecs/);
    assert.match(kotlinSrc, /synthesizeSfxWaveform/);
    assert.match(kotlinSrc, /call\.getArray\("sfxEvents"\)/);

    const pkg = JSON.parse(readFileSync('package.json', 'utf-8'));
    const latest = JSON.parse(readFileSync('latest.json', 'utf-8'));
    const gradle = readFileSync('android/app/build.gradle', 'utf-8');
    const logger = readFileSync('src/diagnostics/crashLogger.ts', 'utf-8');

    assert.equal(pkg.version, '1.0.79');
    assert.equal(pkg.versionCode, 80);
    assert.equal(latest.version, '1.0.79');
    assert.equal(latest.versionCode, 80);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.79+80/wero-studio-1.0.79-80.apk'
    );
    assert.equal(
      latest.sha256,
      '731cb582b90001700bd4a67ace167bf51a29d6ecf44d6e96faeb0fbc2dfc6f9c'
    );
    assert.match(gradle, /version:\s*'1\.0\.79',\s*versionCode:\s*80/);
    assert.match(logger, /'1\.0\.79'/);
    assert.match(logger, /:\s*80;/);
  });
});
