import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExternalPlanJson,
  resolveExternalPlanMedia,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import { THEME_PALETTES } from '../src/presets';
import { DEFAULT_SUBTITLE_STYLE } from '../src/subtitles/types';
import { MediaItem, ProjectSettings } from '../src/types';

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

const STOCK_CLIP: MediaItem = {
  id: 'stock-root-1',
  name: 'pexels_root_query.mp4',
  kind: 'video',
  mimeType: 'video/mp4',
  url: 'https://images.pexels.com/videos/909/clean.mp4',
  size: 2048,
  duration: 8,
  width: 1920,
  height: 1080,
  isTemporaryStock: true,
};

test('accepts top-level scene.stockQuery shorthand when scene.media is omitted', async () => {
  const plan = {
    schemaVersion: '1.0',
    meta: {
      title: 'Kök stockQuery Testi',
      aspectRatio: '16:9',
      language: 'tr',
      totalDurationSec: 6,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none',
    },
    scenes: [
      {
        id: 'root-sq',
        start: 0,
        end: 6,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Stok Sahnesi' },
        stockQuery: 'minimal dark workspace laptop',
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.equal(validation.plan?.scenes[0].stockQuery, 'minimal dark workspace laptop');
  assert.equal(validation.plan?.scenes[0].media, undefined);

  // Zero toggle OFF -> recorded as unresolvedStockQueries
  const appliedOff = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
  });
  assert.equal(appliedOff.ok, true);
  assert.equal(appliedOff.unresolvedStockQueries.length, 1);
  assert.equal(appliedOff.unresolvedStockQueries[0].stockQuery, 'minimal dark workspace laptop');
  assert.equal(appliedOff.sceneMediaMeta[0].stockQuery, 'minimal dark workspace laptop');

  // Zero toggle ON -> resolves via stockFetcherImpl
  let capturedPrompt = '';
  const resolution = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async (opts) => {
      capturedPrompt = opts.prompt ?? '';
      return {
        items: [STOCK_CLIP],
        attributions: [],
        queriesUsed: [capturedPrompt],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });
  assert.equal(capturedPrompt, 'minimal dark workspace laptop');
  assert.equal(resolution.stockFetchedCount, 1);
  assert.equal(resolution.sceneResults[0].status, 'stock_fetched');
  assert.equal(resolution.sceneResults[0].resolvedMediaId, 'stock-root-1');
});

test('prefers scene.media.stockQuery over top-level scene.stockQuery and rejects non-string stockQuery', async () => {
  const bothPlan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Öncelik Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 5,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'both-sq',
        start: 0,
        end: 5,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Öncelikli Medya' },
        stockQuery: 'fallback root query',
        media: { stockQuery: 'preferred nested query' },
      },
    ],
  };

  let usedPrompt = '';
  const resolution = await resolveExternalPlanMedia(bothPlan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async (opts) => {
      usedPrompt = opts.prompt ?? '';
      return {
        items: [STOCK_CLIP],
        attributions: [],
        queriesUsed: [usedPrompt],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });
  assert.equal(resolution.ok, true);
  assert.equal(usedPrompt, 'preferred nested query');

  const invalidPlan = {
    ...bothPlan,
    scenes: [
      {
        id: 'bad-sq',
        start: 0,
        end: 5,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Hatalı Sorgu' },
        stockQuery: 12345,
      },
    ],
  };
  const invalidRes = validateExternalPlanJson(invalidPlan);
  assert.equal(invalidRes.valid, false);
  assert.ok(invalidRes.errors.some((e) => e.code === 'INVALID_STOCK_QUERY' && e.path === 'scenes[0].stockQuery'));
});

test('includeSubtitles false keeps subtitle validation active but omits subtitles from applied project', () => {
  const validPlanWithSubs = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Referans Altyazı Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 8,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'user' as const,
    },
    scenes: [
      {
        id: 's1',
        start: 0,
        end: 8,
        templateId: 'title:1',
        transition: 'fade',
        text: { title: 'Giriş' },
      },
    ],
    subtitles: [
      { start: 0, end: 3.5, text: 'İlk referans satır' },
      { start: 4, end: 7.5, text: 'İkinci referans satır' },
    ],
  };

  // Reference-only mode (toggle OFF)
  const appliedRefOnly = applyExternalPlanJson(validPlanWithSubs, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, enabled: true },
    includeSubtitles: false,
  });
  assert.equal(appliedRefOnly.ok, true);
  assert.equal(appliedRefOnly.subtitlesIncluded, false);
  assert.equal(appliedRefOnly.subtitles.length, 0);
  assert.equal(appliedRefOnly.subtitleStyle.enabled, false);

  // Default mode (toggle ON / omitted)
  const appliedDefault = applyExternalPlanJson(validPlanWithSubs, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
    currentSubtitleStyle: DEFAULT_SUBTITLE_STYLE,
  });
  assert.equal(appliedDefault.ok, true);
  assert.equal(appliedDefault.subtitlesIncluded, true);
  assert.equal(appliedDefault.subtitles.length, 2);

  // Validation still catches bad subtitle timing even when includeSubtitles is false
  const badSubPlan = {
    ...validPlanWithSubs,
    subtitles: [{ start: 5, end: 2, text: 'Ters zamanlı altyazı' }],
  };
  const badApplied = applyExternalPlanJson(badSubPlan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
    includeSubtitles: false,
  });
  assert.equal(badApplied.ok, false);
  assert.equal(badApplied.subtitlesIncluded, false);
  assert.ok(badApplied.errors.length > 0);
});
