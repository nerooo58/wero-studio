import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  applyExternalPlanJson,
  clearProjectBackup,
  DEFAULT_FALLBACK_TEMPLATE_ID,
  exportCurrentProjectPlanJson,
  EXTERNAL_PLAN_SCHEMA_VERSION,
  generateExternalPlanPromptForAI,
  hasProjectBackup,
  resolveExternalPlanMedia,
  restoreProjectBackup,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import { getCurrentAppVersion } from '../src/storage/studioStorage';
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

const LOCAL_VIDEO_WIDE: MediaItem = {
  id: 'vid-wide-1',
  name: 'ana_sahne.mp4',
  kind: 'video',
  mimeType: 'video/mp4',
  url: 'blob:v1086/wide-1',
  size: 2048,
  duration: 10,
  width: 1920,
  height: 1080,
};

const LOCAL_VIDEO_PORTRAIT: MediaItem = {
  id: 'vid-port-1',
  name: 'telefon_klip.mp4',
  kind: 'video',
  mimeType: 'video/mp4',
  url: 'blob:v1086/port-1',
  size: 1024,
  duration: 8,
  width: 1080,
  height: 1920,
};

test('v1.0.86 Exact Plan JSON preserves timing, copy, subtitles, and trimStart/trimEnd verbatim', async () => {
  const plan = {
    schemaVersion: EXTERNAL_PLAN_SCHEMA_VERSION,
    meta: {
      title: 'Final Doğrulama Planı',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 12.5,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'user' as const,
    },
    subtitleStyle: {
      fontSize: 44,
      color: '#FFFFFF',
      backgroundColor: '#0F172A',
      position: 'bottom' as const,
      hideInEndScreen: true,
    },
    scenes: [
      {
        id: 'sc-1',
        start: 0,
        end: 5.25,
        templateId: 'title:1',
        transition: 'fade',
        text: {
          title: 'Birebir Başlık Değişmez',
          subtitle: 'Birebir alt başlık korunur.',
        },
        audio: { sfx: 'whoosh', musicDrop: false },
      },
      {
        id: 'sc-2',
        start: 5.25,
        end: 12.5,
        templateId: 'media:1',
        transition: 'slideLeft',
        text: {
          title: 'Kesitli Video Sahnesi',
          subtitle: 'Trim aralığı aynen uygulanır.',
        },
        media: {
          refName: 'ana_sahne', // extensionless normalized match
          trimStart: 2.0,
          trimEnd: 12.0, // clamped to 10.0s video duration
          shortMediaBehavior: 'freeze' as const,
          fit: 'cover' as const,
        },
        audio: { sfx: 'impact', musicDrop: true },
      },
    ],
    subtitles: [
      { start: 0, end: 2.5, text: 'İlk cümle tam zamanında' },
      { start: 5.25, end: 8.0, text: 'İkinci cümle de kilitli' },
    ],
  };

  const resolution = await resolveExternalPlanMedia(plan, {
    mediaItems: [LOCAL_VIDEO_WIDE],
    autoFetchMissingStockMedia: false,
  });
  assert.equal(resolution.ok, true);
  assert.equal(resolution.localMatchedCount, 1);
  assert.equal(resolution.sceneResults[0].trimStart, 2);
  assert.equal(resolution.sceneResults[0].trimEnd, 10);
  assert.equal(resolution.sceneResults[0].clampedTrim, true);

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [LOCAL_VIDEO_WIDE],
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
    mediaResolutionResult: resolution,
  });

  assert.equal(applied.ok, true);
  assert.deepEqual(applied.sceneTimings, [
    { sceneId: 'sc-1', start: 0, end: 5.25, duration: 5.25 },
    { sceneId: 'sc-2', start: 5.25, end: 12.5, duration: 7.25 },
  ]);
  assert.equal(applied.scenes[0].title, 'Birebir Başlık Değişmez');
  assert.equal(applied.scenes[0].subtitle, 'Birebir alt başlık korunur.');
  assert.equal(applied.scenes[1].mediaId, 'vid-wide-1');
  assert.equal(applied.sceneMediaMeta[0].trimStart, 2);
  assert.equal(applied.sceneMediaMeta[0].trimEnd, 10);
  assert.equal(applied.subtitles.length, 2);
  assert.equal(applied.subtitles[0].startSec, 0);
  assert.equal(applied.subtitles[1].startSec, 5.25);
  assert.equal(applied.hideSubtitlesInEndScreen, true);
});

test('v1.0.86 handles missing media with Zero toggle ON/OFF and warns on portrait clip in 16:9', async () => {
  const stockClip: MediaItem = {
    id: 'stock-101',
    name: 'pexels_clean_101.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'https://images.pexels.com/videos/101/clean.mp4',
    size: 1024,
    duration: 9,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
  };

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Stok ve Dikey Klip Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 12,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'port-scene',
        start: 0,
        end: 6,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Dikey Klip' },
        media: { refName: 'telefon_klip.mp4' },
      },
      {
        id: 'miss-scene',
        start: 6,
        end: 12,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Eksik Sahne' },
        media: { refName: 'olmayan.mp4', stockQuery: 'dark studio desk', mediaType: 'video' as const },
      },
    ],
  };

  // Toggle OFF -> neutral card fallback
  const offRes = await resolveExternalPlanMedia(plan, {
    mediaItems: [LOCAL_VIDEO_PORTRAIT],
    autoFetchMissingStockMedia: false,
  });
  assert.equal(offRes.sceneResults[0].portraitInLandscape, true);
  assert.equal(offRes.sceneResults[0].suggestedTemplateId, 'media:4');
  assert.ok(offRes.warnings.some((w) => w.code === 'PORTRAIT_CLIP_IN_LANDSCAPE'));
  assert.equal(offRes.sceneResults[1].status, 'fallback_neutral_card');
  assert.equal(offRes.sceneResults[1].effectiveTemplateId, DEFAULT_FALLBACK_TEMPLATE_ID);

  // Apply with preResolved -> neutral fallback keeps exact timing & copy
  const appliedOff = applyExternalPlanJson(plan, {
    mediaItems: [LOCAL_VIDEO_PORTRAIT],
    currentSettings: BASE_SETTINGS,
    mediaResolutionResult: offRes,
  });
  assert.equal(appliedOff.scenes[1].type, 'title');
  assert.equal(appliedOff.scenes[1].templateId, 1);
  assert.equal(appliedOff.scenes[1].title, 'Eksik Sahne');
  assert.equal(appliedOff.scenes[1].duration, 6);

  // Toggle ON -> fetches stock and attaches cleanly
  const onRes = await resolveExternalPlanMedia(plan, {
    mediaItems: [LOCAL_VIDEO_PORTRAIT],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async () => ({
      items: [stockClip],
      attributions: [],
      queriesUsed: ['dark studio desk'],
      missingKeys: false,
      rejectedByBlacklistCount: 0,
      rejectedByPixelCount: 0,
      fallbackReuseCount: 0,
    }),
  });
  assert.equal(onRes.stockFetchedCount, 1);
  assert.equal(onRes.sceneResults[1].status, 'stock_fetched');
  assert.equal(onRes.sceneResults[1].resolvedMediaId, 'stock-101');
});

test('v1.0.86 rejects TTS audioSource and supports backup/restore plus AI prompt & project export', () => {
  const ttsPlan = {
    schemaVersion: '1.0',
    meta: {
      title: 'TTS Red Testi',
      aspectRatio: '16:9',
      language: 'tr',
      totalDurationSec: 5,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'tts',
    },
    scenes: [
      {
        id: 't1',
        start: 0,
        end: 5,
        templateId: 'title:1',
        transition: 'fade',
        text: { title: 'Başlık' },
      },
    ],
  };
  const ttsRes = validateExternalPlanJson(ttsPlan);
  assert.equal(ttsRes.valid, false);
  assert.ok(ttsRes.errors.some((e) => e.code === 'TTS_REMOVED'));

  // Prompt & Export helpers
  const sampleScenes: Scene[] = [
    {
      id: 'ex-1',
      type: 'title',
      templateId: 1,
      kicker: '',
      title: 'Örnek Başlık',
      subtitle: 'Alt başlık',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.3,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
  ];
  const promptText = generateExternalPlanPromptForAI({
    aspectRatio: '16:9',
    language: 'tr',
    projectTitle: 'Deneme',
    mediaItems: [LOCAL_VIDEO_WIDE],
    scenes: sampleScenes,
  });
  assert.ok(promptText.includes('"schemaVersion": "1.0"'));
  assert.ok(promptText.includes('ana_sahne.mp4'));
  assert.ok(promptText.includes('"tts" KESİNLİKLE YASAKTIR'));

  const exported = exportCurrentProjectPlanJson({
    projectTitle: 'Deneme',
    settings: BASE_SETTINGS,
    scenes: sampleScenes,
    subtitles: [],
    subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    mediaItems: [LOCAL_VIDEO_WIDE],
  });
  assert.equal(exported.plan.schemaVersion, '1.0');
  assert.equal(exported.mediaInventory.length, 1);
  assert.equal(exported.availableTemplateCount, 240);
  assert.equal(validateExternalPlanJson(exported.formattedJson).valid, true);

  // Backup & restore undo round-trip
  clearProjectBackup();
  const applied = applyExternalPlanJson(exported.plan, {
    mediaItems: [LOCAL_VIDEO_WIDE],
    currentSettings: BASE_SETTINGS,
    currentSnapshot: {
      projectTitle: 'Eski Yedek',
      scenes: sampleScenes,
      settings: BASE_SETTINGS,
      subtitles: [],
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
    },
  });
  assert.equal(applied.backupCreated, true);
  assert.equal(hasProjectBackup(), true);
  assert.equal(restoreProjectBackup()?.projectTitle, 'Eski Yedek');
  clearProjectBackup();
});

test('v1.0.86 aligns all version files to 1.0.86 / versionCode 87 and preserves latest.json sha256', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  const latest = JSON.parse(readFileSync('latest.json', 'utf8'));
  const gradle = readFileSync('android/app/build.gradle', 'utf8');

  assert.equal(pkg.version, '1.0.88');
  assert.equal(pkg.versionCode, 89);
  assert.equal(latest.version, '1.0.88');
  assert.equal(latest.versionCode, 89);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.0.88+89/wero-studio-1.0.88-89.apk'
  );
  assert.equal(
    latest.sha256,
    '2d3a0e648f0d9c084f68a14367688573294c7eafe8555b50f72ff76e2459aa6e'
  );
  assert.match(gradle, /version:\s*'1\.0\.88',\s*versionCode:\s*89/);
  assert.equal(getCurrentAppVersion(), '1.0.88');
});
