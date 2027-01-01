import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExternalPlanJson,
  backupBeforeExternalPlan,
  clearProjectBackup,
  DEFAULT_FALLBACK_TEMPLATE_ID,
  EXTERNAL_PLAN_SCHEMA_VERSION,
  hasProjectBackup,
  parseExternalTemplateId,
  resolveExternalPlanMedia,
  restoreProjectBackup,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import { dbToLinear } from '../src/audio/sfxEngine';
import { THEME_PALETTES } from '../src/presets';
import { DEFAULT_SUBTITLE_STYLE } from '../src/subtitles/types';
import { MediaItem, ProjectSettings, Scene } from '../src/types';

const BASE_SETTINGS: ProjectSettings = {
  format: '16:9',
  outputLanguage: 'tr',
  palette: THEME_PALETTES[0],
  showWaveform: false,
  backgroundMotion: 'none',
  masterAudioVolume: 1,
  masterAudioMuted: false,
  voiceoverSource: 'user',
};

const SAMPLE_MEDIA: MediaItem[] = [
  {
    id: 'media-1',
    name: 'sahne_acilis.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:test/media-1',
    size: 1024,
    duration: 12,
  },
];

function createValidPlan() {
  return {
    schemaVersion: EXTERNAL_PLAN_SCHEMA_VERSION,
    meta: {
      title: 'Belgesel Test Planı',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 15,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'user' as const,
    },
    subtitleStyle: {
      fontSize: 48,
      color: '#FFFFFF',
      backgroundColor: '#111827',
      position: 'bottom' as const,
      hideInEndScreen: true,
    },
    scenes: [
      {
        id: 's1',
        start: 0,
        end: 5.5,
        templateId: 'title:21',
        transition: 'fade',
        text: {
          title: 'İlk Kelimesi Kelimesine Başlık!',
          subtitle: 'Bu alt başlık asla yeniden yazılmamalı.',
          extraFields: {
            kicker: 'DOSYA 01',
            docDatePlace: '2026 • İSTANBUL',
            docSource: 'KAYNAK: KULLANICI',
          } as Record<string, unknown>,
        },
        audio: {
          sfx: 'whoosh',
          musicDrop: true,
        },
      },
      {
        id: 's2',
        start: 5.5,
        end: 15,
        templateId: 'media:1',
        transition: 'slideLeft',
        text: {
          title: 'İkinci Sahne Başlığı',
          subtitle: 'Medya eşleşmesi korunur.',
        },
        media: {
          refName: 'sahne_acilis.mp4',
          stockQuery: 'modern studio workspace',
          mediaType: 'video' as const,
          trimStart: 1.5,
          trimEnd: 11,
          shortMediaBehavior: 'loop' as const,
          fit: 'cover' as const,
        },
        audio: {
          sfx: 'impact',
          musicDrop: false,
        },
      },
    ],
    subtitles: [
      { start: 0, end: 2.5, text: 'Merhaba hoş geldiniz' },
      { start: 2.5, end: 5.5, text: 'Tam zamanlı altyazı satırı' },
    ],
    youtube: {
      title: 'Birebir YouTube Başlığı',
      thumbnailText: 'NET PLAN',
      description: 'Açıklama metni aynen korunur.',
      tags: ['belgesel', 'wero'],
    },
  };
}

test('validateExternalPlanJson accepts valid Exact Plan JSON v1 string', () => {
  const result = validateExternalPlanJson(JSON.stringify(createValidPlan()));
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
  assert.equal(result.warnings.length, 0);
  assert.equal(result.plan?.schemaVersion, '1.0');
  assert.equal(result.plan?.scenes.length, 2);
});

test('validateExternalPlanJson reports invalid JSON and missing required fields in Turkish', () => {
  const badJson = validateExternalPlanJson('{broken json');
  assert.equal(badJson.valid, false);
  assert.equal(badJson.errors[0].code, 'INVALID_JSON');

  const missing = validateExternalPlanJson({ schemaVersion: '2.0' });
  assert.equal(missing.valid, false);
  assert.ok(missing.errors.some((e) => e.code === 'INVALID_SCHEMA_VERSION'));
  assert.ok(missing.errors.some((e) => e.code === 'MISSING_META'));
  assert.ok(missing.errors.some((e) => e.code === 'MISSING_SCENES'));
});

test('validateExternalPlanJson strictly rejects audioSource "tts"', () => {
  const plan = createValidPlan();
  const withTts = {
    ...plan,
    meta: { ...plan.meta, audioSource: 'tts' },
  };
  const result = validateExternalPlanJson(withTts);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === 'TTS_REMOVED'));
});

test('validateExternalPlanJson catches negative/zero duration and scene overlap', () => {
  const plan = createValidPlan();
  plan.scenes[0].start = 5;
  plan.scenes[0].end = 4;
  const zeroRes = validateExternalPlanJson(plan);
  assert.equal(zeroRes.valid, false);
  assert.ok(zeroRes.errors.some((e) => e.code === 'INVALID_SCENE_DURATION'));

  const overlapPlan = createValidPlan();
  overlapPlan.scenes[0].start = 0;
  overlapPlan.scenes[0].end = 6;
  overlapPlan.scenes[1].start = 5.5;
  overlapPlan.scenes[1].end = 15;
  const overlapRes = validateExternalPlanJson(overlapPlan);
  assert.equal(overlapRes.valid, false);
  assert.ok(overlapRes.errors.some((e) => e.code === 'SCENE_TIME_OVERLAP'));
});

test('validateExternalPlanJson warns on invalid subtitle timing', () => {
  const plan = createValidPlan();
  plan.subtitles = [{ start: 4, end: 2, text: 'Ters zaman' }];
  const result = validateExternalPlanJson(plan);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((e) => e.code === 'INVALID_SUBTITLE_DURATION'));
});

test('unknown templateId warns and falls back cleanly to title:1 without inventing extraFields', () => {
  const plan = createValidPlan();
  plan.scenes[0].templateId = 'nonexistent:999';
  plan.scenes[0].text.extraFields = {
    unknownKey: 'Bilinmeyen alan',
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.ok(validation.warnings.some((w) => w.code === 'UNKNOWN_TEMPLATE_ID'));
  assert.ok(validation.warnings.some((w) => w.code === 'UNKNOWN_EXTRA_FIELD'));

  const parsed = parseExternalTemplateId('nonexistent:999');
  assert.equal(parsed.canonicalId, DEFAULT_FALLBACK_TEMPLATE_ID);
  assert.equal(parsed.usedFallback, true);

  const applied = applyExternalPlanJson(plan, {
    currentSettings: BASE_SETTINGS,
    mediaItems: SAMPLE_MEDIA,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.scenes[0].type, 'title');
  assert.equal(applied.scenes[0].templateId, 1);
  assert.equal((applied.scenes[0] as { extraFields?: Record<string, string> }).extraFields, undefined);
});

test('applyExternalPlanJson applies timing, wording, subtitleStyle, sfx, musicDrop and bgMusicDb verbatim', () => {
  const plan = createValidPlan();
  const applied = applyExternalPlanJson(plan, {
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
    mediaItems: SAMPLE_MEDIA,
  });

  assert.equal(applied.ok, true);
  assert.equal(applied.strictTiming, true);
  assert.equal(applied.scenes.length, 2);

  // Exact timings (no drift, no trim, no shift)
  assert.deepEqual(applied.sceneTimings, [
    { sceneId: 's1', start: 0, end: 5.5, duration: 5.5 },
    { sceneId: 's2', start: 5.5, end: 15, duration: 9.5 },
  ]);
  assert.equal(applied.scenes[0].duration, 5.5);
  assert.equal(applied.scenes[1].duration, 9.5);

  // Exact copy (no rewrite)
  assert.equal(applied.scenes[0].title, 'İlk Kelimesi Kelimesine Başlık!');
  assert.equal(applied.scenes[0].subtitle, 'Bu alt başlık asla yeniden yazılmamalı.');
  assert.equal(
    (applied.scenes[0] as { extraFields?: Record<string, string> }).extraFields?.docSource,
    'KAYNAK: KULLANICI'
  );

  // Exact local media resolution + shortMediaBehavior preserved
  assert.equal(applied.scenes[1].mediaId, 'media-1');
  const s2MediaMeta = applied.sceneMediaMeta.find((m) => m.sceneId === 's2');
  assert.ok(s2MediaMeta);
  assert.equal(s2MediaMeta.resolvedMediaId, 'media-1');
  assert.equal(s2MediaMeta.shortMediaBehavior, 'loop');
  assert.equal(s2MediaMeta.trimStart, 1.5);
  assert.equal(s2MediaMeta.trimEnd, 11);

  // Subtitles & subtitleStyle
  assert.equal(applied.subtitles.length, 2);
  assert.equal(applied.subtitles[0].startSec, 0);
  assert.equal(applied.subtitles[0].endSec, 2.5);
  assert.equal(
    applied.subtitles[1].words.map((w) => w.text).join(' '),
    'Tam zamanlı altyazı satırı'
  );
  assert.equal(applied.subtitleStyle.fontSize, 48);
  assert.equal(applied.subtitleStyle.textColor, '#FFFFFF');
  assert.equal(applied.subtitleStyle.boxColor, '#111827');
  assert.equal(applied.subtitleStyle.positionY, 'bottom');
  assert.equal(applied.hideSubtitlesInEndScreen, true);

  // SFX, music drop, bgMusicDb -> linear volume
  assert.equal(applied.sfxEvents.length, 2);
  assert.equal(applied.sfxEvents[0].type, 'whoosh');
  assert.equal(applied.sfxEvents[0].startSec, 0);
  assert.equal(applied.sfxEvents[1].type, 'impact');
  assert.equal(applied.sfxEvents[1].startSec, 5.5);
  assert.equal(applied.musicDrops.length, 1);
  assert.equal(applied.musicDrops[0].startSec, 0);
  assert.equal(applied.musicDrops[0].endSec, 5.5);
  assert.equal(applied.settings.bgMusicManualVolume, true);
  assert.ok(
    Math.abs((applied.settings.bgMusicVolume ?? 0) - dbToLinear(-22)) < 1e-5
  );
  assert.equal(applied.settings.voiceoverSource, 'user');
});

test('applyExternalPlanJson strips raw filename leaks via promptLeakSanitizer while keeping clean text intact', () => {
  const plan = createValidPlan();
  plan.scenes[0].text.title = 'Klip werostudioeditlemevideosu.mp4 burada';
  plan.scenes[1].text.title = 'Temiz ve birebir başlık';

  const applied = applyExternalPlanJson(plan, {
    currentSettings: BASE_SETTINGS,
    mediaItems: SAMPLE_MEDIA,
  });

  assert.equal(applied.ok, true);
  assert.ok(applied.filenameLeaksSanitized >= 1);
  assert.equal(applied.scenes[0].title.includes('.mp4'), false);
  assert.equal(applied.scenes[1].title, 'Temiz ve birebir başlık');
});

test('backupBeforeExternalPlan and restoreProjectBackup round-trip previous project state', () => {
  clearProjectBackup();
  assert.equal(hasProjectBackup(), false);

  const previousScenes: Scene[] = [
    {
      id: 'old-1',
      type: 'title',
      templateId: 1,
      kicker: 'ESKİ',
      title: 'Önceki Proje Başlığı',
      subtitle: 'Korunması gereken sahne',
      duration: 6,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
  ];

  const applied = applyExternalPlanJson(createValidPlan(), {
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
    currentSnapshot: {
      projectTitle: 'Eski Proje',
      scenes: previousScenes,
      settings: BASE_SETTINGS,
      subtitles: [],
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    },
  });

  assert.equal(applied.ok, true);
  assert.equal(applied.backupCreated, true);
  assert.equal(hasProjectBackup(), true);

  const restored = restoreProjectBackup();
  assert.ok(restored);
  assert.equal(restored.projectTitle, 'Eski Proje');
  assert.equal(restored.scenes.length, 1);
  assert.equal(restored.scenes[0].id, 'old-1');
  assert.equal(restored.scenes[0].title, 'Önceki Proje Başlığı');

  // Direct helper call overrides backup cleanly
  backupBeforeExternalPlan({
    projectTitle: 'Manuel Yedek',
    scenes: [],
    settings: BASE_SETTINGS,
    subtitles: [],
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
  });
  assert.equal(restoreProjectBackup()?.projectTitle, 'Manuel Yedek');

  clearProjectBackup();
  assert.equal(hasProjectBackup(), false);
  assert.equal(restoreProjectBackup(), null);
});

test('resolveExternalPlanMedia matches local media by id, exact name, and extensionless normalized name', async () => {
  const localItems: MediaItem[] = [
    {
      id: 'vid-id-1',
      name: 'Birinci_Klip.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:test/1',
      size: 1000,
      duration: 10,
      width: 1920,
      height: 1080,
    },
    {
      id: 'vid-id-2',
      name: 'Sehir_Gece_Manzara.MOV',
      kind: 'video',
      mimeType: 'video/quicktime',
      url: 'blob:test/2',
      size: 1000,
      duration: 8,
      width: 1920,
      height: 1080,
    },
    {
      id: 'vid-id-3',
      name: 'Ozel Anlar 2026.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:test/3',
      size: 1000,
      duration: 12,
      width: 1920,
      height: 1080,
    },
  ];

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Eşleme Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 12,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'm1',
        start: 0,
        end: 4,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Bir' },
        media: { refName: 'vid-id-1' },
      },
      {
        id: 'm2',
        start: 4,
        end: 8,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'İki' },
        media: { refName: 'Sehir_Gece_Manzara.MOV' },
      },
      {
        id: 'm3',
        start: 8,
        end: 12,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Üç' },
        media: { refName: 'ozel_anlar_2026' },
      },
    ],
  };

  const res = await resolveExternalPlanMedia(plan, { mediaItems: localItems });
  assert.equal(res.ok, true);
  assert.equal(res.localMatchedCount, 3);
  assert.equal(res.sceneResults[0].status, 'local_matched');
  assert.equal(res.sceneResults[0].localMatchType, 'id');
  assert.equal(res.sceneResults[1].localMatchType, 'exact_name');
  assert.equal(res.sceneResults[2].localMatchType, 'normalized_name');
  assert.equal(res.sceneResults[2].resolvedMediaId, 'vid-id-3');
  assert.ok(res.sceneResults.every((r) => r.filterPolicy === 'none'));
});

test('resolveExternalPlanMedia applies trim clamping, default trimEnd, and shortMediaBehavior (freeze/loop/slowMo)', async () => {
  const shortClip: MediaItem = {
    id: 'short-1',
    name: 'kisa_video.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:test/short',
    size: 500,
    duration: 4,
    width: 1920,
    height: 1080,
  };

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Trim & Short Media Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 24,
      bgMusicDb: -20,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 's-freeze',
        start: 0,
        end: 8,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Freeze' },
        media: { refName: 'kisa_video.mp4', trimStart: 1 }, // trimEnd omitted -> clamped to 4s
      },
      {
        id: 's-slow',
        start: 8,
        end: 16,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'SlowMo' },
        media: {
          refName: 'kisa_video.mp4',
          trimStart: 0,
          trimEnd: 6, // exceeds 4s -> clamped to 4s
          shortMediaBehavior: 'slowMo' as const,
        },
      },
      {
        id: 's-loop',
        start: 16,
        end: 24,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Loop' },
        media: {
          refName: 'kisa_video.mp4',
          shortMediaBehavior: 'loop' as const,
        },
      },
    ],
  };

  const res = await resolveExternalPlanMedia(plan, { mediaItems: [shortClip] });
  assert.equal(res.ok, true);
  assert.equal(res.localMatchedCount, 3);

  const [freezeRes, slowRes, loopRes] = res.sceneResults;
  assert.equal(freezeRes.shortMediaBehavior, 'freeze');
  assert.equal(freezeRes.trimStart, 1);
  assert.equal(freezeRes.trimEnd, 4);
  assert.equal(freezeRes.clampedTrim, true);
  assert.equal(freezeRes.isShortMedia, true);
  assert.equal(freezeRes.playbackRate, 1);

  assert.equal(slowRes.shortMediaBehavior, 'slowMo');
  assert.equal(slowRes.trimEnd, 4);
  assert.equal(slowRes.clampedTrim, true);
  assert.equal(slowRes.isShortMedia, true);
  assert.equal(slowRes.playbackRate, 0.5);

  assert.equal(loopRes.shortMediaBehavior, 'loop');
  assert.equal(loopRes.isShortMedia, true);
  assert.equal(loopRes.consecutiveDuplicateMedia, true);
  assert.ok(res.warnings.some((w) => w.code === 'MEDIA_TRIM_CLAMPED'));
  assert.ok(res.warnings.some((w) => w.code === 'CONSECUTIVE_MEDIA_REUSE'));
});

test('resolveExternalPlanMedia detects portrait clip in 16:9 horizontal scene and suggests framed template without silent rewrite', async () => {
  const verticalClip: MediaItem = {
    id: 'vert-1',
    name: 'dikey_klip.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:test/vert',
    size: 500,
    duration: 10,
    width: 1080,
    height: 1920,
  };

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Dikey Klip Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 10,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'p1',
        start: 0,
        end: 5,
        templateId: 'media:1', // fullscreen -> warns & suggests media:4
        transition: 'fade',
        text: { title: 'Tam Ekran' },
        media: { refName: 'dikey_klip.mp4' },
      },
      {
        id: 'p2',
        start: 5,
        end: 10,
        templateId: 'media:4', // Phone frame -> already portrait compatible
        transition: 'fade',
        text: { title: 'Telefon' },
        media: { refName: 'dikey_klip.mp4' },
      },
    ],
  };

  const res = await resolveExternalPlanMedia(plan, { mediaItems: [verticalClip] });
  assert.equal(res.ok, true);
  assert.equal(res.sceneResults[0].portraitInLandscape, true);
  assert.equal(res.sceneResults[0].portraitCompatible, false);
  assert.equal(res.sceneResults[0].recommendedFit, 'template');
  assert.equal(res.sceneResults[0].suggestedTemplateId, 'media:4');
  // Never silently rewrites original templateId or timing
  assert.equal(res.sceneResults[0].effectiveTemplateId, 'media:1');
  assert.equal(res.sceneResults[0].start, 0);
  assert.equal(res.sceneResults[0].end, 5);
  assert.ok(res.warnings.some((w) => w.code === 'PORTRAIT_CLIP_IN_LANDSCAPE'));

  assert.equal(res.sceneResults[1].portraitInLandscape, true);
  assert.equal(res.sceneResults[1].portraitCompatible, true);
  assert.equal(res.sceneResults[1].suggestedTemplateId, undefined);
});

test('resolveExternalPlanMedia respects Zero toggle for missing stock media and falls back cleanly without leaking stock text', async () => {
  let stockCalls = 0;
  let capturedStrictRelevance: boolean | undefined;
  let capturedAllowGenericFallback: boolean | undefined;

  const mockStockItem: MediaItem = {
    id: 'pexels-video-99',
    name: 'pexels_secret_filename_99.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'https://images.pexels.com/videos/99/clip.mp4',
    size: 1024,
    duration: 9,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
    stockAttribution: {
      provider: 'pexels',
      id: '99',
      author: 'Stock Author',
      sourceUrl: 'https://www.pexels.com/video/99/',
      kind: 'video',
      description: 'DO_NOT_LEAK_DESCRIPTION',
      tags: ['DO_NOT_LEAK_TAG'],
    },
  };

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Zero Toggle Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 12,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'st1',
        start: 0,
        end: 6,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Orijinal Başlık 1' },
        media: { refName: 'eksik_dosya.mp4', stockQuery: 'modern studio camera', mediaType: 'video' as const },
      },
      {
        id: 'st2',
        start: 6,
        end: 12,
        templateId: 'title:1',
        transition: 'fade',
        text: { title: 'Orijinal Başlık 2' },
        media: { refName: 'yok_dosya.mp4' },
      },
    ],
  };

  // Toggle OFF: zero stock calls, neutral card for media scene, missing_media for title scene
  const offRes = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: false,
    stockFetcherImpl: async () => {
      stockCalls += 1;
      return {
        items: [mockStockItem],
        attributions: [],
        queriesUsed: [],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });
  assert.equal(stockCalls, 0);
  assert.equal(offRes.fallbackNeutralCount, 1);
  assert.equal(offRes.missingMediaCount, 1);
  assert.equal(offRes.unresolvedScenes.length, 2);
  assert.equal(offRes.sceneResults[0].status, 'fallback_neutral_card');
  assert.equal(offRes.sceneResults[0].effectiveTemplateId, DEFAULT_FALLBACK_TEMPLATE_ID);
  assert.equal(offRes.sceneResults[1].status, 'missing_media');

  // Toggle ON: fetches strictly relevant stock for st1, leaves st2 unresolved
  const onRes = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async (opts) => {
      stockCalls += 1;
      capturedStrictRelevance = opts.strictRelevance;
      capturedAllowGenericFallback = opts.allowGenericMoodFallback;
      return {
        items: [mockStockItem],
        attributions: [mockStockItem.stockAttribution!],
        queriesUsed: [opts.prompt],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });
  assert.equal(stockCalls, 1);
  assert.equal(capturedStrictRelevance, true);
  assert.equal(capturedAllowGenericFallback, false);
  assert.equal(onRes.stockFetchedCount, 1);
  assert.equal(onRes.missingMediaCount, 1);
  assert.equal(onRes.fetchedStockItems.length, 1);
  assert.equal(onRes.sceneResults[0].status, 'stock_fetched');
  assert.equal(onRes.sceneResults[0].resolvedMediaId, 'pexels-video-99');
  assert.equal(onRes.sceneResults[0].start, 0);
  assert.equal(onRes.sceneResults[0].end, 6);
  assert.equal(onRes.sceneResults[0].filterPolicy, 'none');

  // Ensure stock name/alt/description/tags are never pushed into scene copy
  assert.equal(plan.scenes[0].text.title, 'Orijinal Başlık 1');
  assert.equal(onRes.sceneResults[0].message.includes('DO_NOT_LEAK'), false);
  assert.equal(onRes.sceneResults[0].message.includes('pexels_secret_filename'), false);

  // Toggle ON when stock returns nothing -> fallback_neutral_card (never unrelated media)
  const emptyStockRes = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async () => ({
      items: [],
      attributions: [],
      queriesUsed: ['modern studio camera'],
      missingKeys: false,
      rejectedByBlacklistCount: 2,
      rejectedByPixelCount: 1,
      fallbackReuseCount: 0,
    }),
  });
  assert.equal(emptyStockRes.stockFetchedCount, 0);
  assert.equal(emptyStockRes.fallbackNeutralCount, 1);
  assert.equal(emptyStockRes.sceneResults[0].status, 'fallback_neutral_card');
  assert.equal(emptyStockRes.unresolvedScenes[0].fallbackTemplateId, DEFAULT_FALLBACK_TEMPLATE_ID);
});

