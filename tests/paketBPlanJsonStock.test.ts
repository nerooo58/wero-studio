import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExternalPlanJson,
  DEFAULT_FALLBACK_TEMPLATE_ID,
  resolveExternalPlanMedia,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import {
  buildSimplifiedStockQueries,
  isIrrelevantStockCandidate,
} from '../src/zero/stockMediaFetcher';
import { THEME_PALETTES } from '../src/presets';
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

function makeStockItem(overrides: Partial<MediaItem>): MediaItem {
  return {
    id: 'stock-id',
    name: 'clean_stock.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'https://images.pexels.com/videos/100/clean.mp4',
    size: 4096,
    duration: 10,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
    ...overrides,
  };
}

test('buildSimplifiedStockQueries reduces long queries down to 1-2 core keywords', () => {
  const simplified = buildSimplifiedStockQueries(
    'cinematic moody dark server room with glowing blue cables at night'
  );
  assert.ok(simplified.length >= 2);
  assert.equal(
    simplified[0],
    'cinematic moody dark server room with glowing blue cables at night'
  );
  // Simplified candidates have 1 or 2 tokens
  const shorter = simplified.slice(1);
  assert.ok(shorter.some((q) => q.split(/\s+/).length === 2));
  assert.ok(shorter.some((q) => q.split(/\s+/).length === 1));
  // Deduplicated and empty-safe
  assert.equal(new Set(simplified.map((q) => q.toLowerCase())).size, simplified.length);
  assert.deepEqual(buildSimplifiedStockQueries('   '), []);
});

test('isIrrelevantStockCandidate blocks off-topic blacklist without false positives', () => {
  const bannedSamples = [
    'luxury cosmetics flatlay studio',
    'beauty skincare routine clip',
    'makeup brush closeup',
    'smiling portrait woman office',
    'fluffy cat sleeping sofa',
    'feline eyes macro shot',
    'happy pet playing park',
  ];
  for (const sample of bannedSamples) {
    assert.equal(
      isIrrelevantStockCandidate(sample, 'technology data center'),
      true,
      `Expected blacklist hit for: ${sample}`
    );
  }

  // Word-boundary safety: "education" contains "cat", "carpet" contains "pet"
  assert.equal(
    isIrrelevantStockCandidate('modern education classroom carpet', 'school lecture'),
    false
  );

  // Allowed when explicitly requested by user/plan query
  assert.equal(isIrrelevantStockCandidate('cute cat on bed', 'cute cat'), false);
  assert.equal(isIrrelevantStockCandidate('natural makeup studio', 'makeup tutorial'), false);
});

test('resolveExternalPlanMedia simplifies query after 0 results and rejects off-topic stock', async () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Kademeli Stok Arama Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 6,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'prog-1',
        start: 0,
        end: 6,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Veri Merkezi' },
        stockQuery: 'futuristic glowing quantum server corridor ultra wide',
      },
    ],
  };

  const attempted: string[] = [];
  const res = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async (opts) => {
      const q = opts.prompt ?? '';
      attempted.push(q);
      if (attempted.length === 1) {
        // First (long) query returns only an off-topic candidate (blocked via tags/description)
        return {
          items: [
            makeStockItem({
              id: 'bad-cosmetics',
              name: 'studio_clip.mp4',
              stockAttribution: {
                provider: 'pexels',
                id: 'bad-1',
                author: 'Studio',
                sourceUrl: 'https://www.pexels.com/video/1',
                kind: 'video',
                tags: ['cosmetics', 'beauty'],
                description: 'Portrait woman applying makeup',
              },
            }),
          ],
          attributions: [],
          queriesUsed: [q],
          missingKeys: false,
          rejectedByBlacklistCount: 0,
          rejectedByPixelCount: 0,
          fallbackReuseCount: 0,
        };
      }
      return {
        items: [
          makeStockItem({
            id: 'good-server',
            name: 'server_rack_lights.mp4',
            stockAttribution: {
              provider: 'pexels',
              id: 'good-1',
              author: 'Tech Clips',
              sourceUrl: 'https://www.pexels.com/video/2',
              kind: 'video',
              tags: ['server', 'technology'],
            },
          }),
        ],
        attributions: [],
        queriesUsed: [q],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });

  assert.ok(attempted.length >= 2);
  assert.equal(res.stockFetchedCount, 1);
  assert.equal(res.sceneResults[0].status, 'stock_fetched');
  assert.equal(res.sceneResults[0].resolvedMediaId, 'good-server');
  assert.ok(res.warnings.some((w) => w.code === 'STOCK_QUERY_SIMPLIFIED'));
});

test('resolveExternalPlanMedia falls back to relevant local media slice or title:1 when stock fails', async () => {
  const localServerClip: MediaItem = {
    id: 'local-srv-1',
    name: 'server_overview_broll.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:local-server',
    size: 2048,
    duration: 12,
    width: 1920,
    height: 1080,
  };

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Stok Yedekleme Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 12,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'fallback-local',
        start: 0,
        end: 6,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Server Altyapısı' },
        stockQuery: 'quantum server hallway night',
      },
      {
        id: 'fallback-card',
        start: 6,
        end: 12,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Okyanus Ekosistemi' },
        stockQuery: 'deep ocean coral reef',
      },
    ],
  };

  const emptyStock = async () => ({
    items: [],
    attributions: [],
    queriesUsed: [],
    missingKeys: false,
    rejectedByBlacklistCount: 0,
    rejectedByPixelCount: 0,
    fallbackReuseCount: 0,
  });

  // 1) Matching local clip exists -> local slice used for scene 0, title:1 for scene 1
  const resWithLocal = await resolveExternalPlanMedia(plan, {
    mediaItems: [localServerClip],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: emptyStock,
  });

  assert.equal(resWithLocal.sceneResults[0].status, 'local_matched');
  assert.equal(resWithLocal.sceneResults[0].resolvedMediaId, 'local-srv-1');
  assert.ok(resWithLocal.warnings.some((w) => w.code === 'MEDIA_FALLBACK_LOCAL_SLICE'));

  assert.equal(resWithLocal.sceneResults[1].status, 'fallback_neutral_card');
  assert.equal(resWithLocal.sceneResults[1].effectiveTemplateId, DEFAULT_FALLBACK_TEMPLATE_ID);
});

test('missing transition produces warning and defaults to fade without blocking apply', () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Eksik Geçiş Koruması',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 5,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'no-trans',
        start: 0,
        end: 5,
        templateId: 'title:1',
        text: { title: 'Geçişsiz Sahne' },
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.equal(validation.errors.length, 0);
  assert.ok(
    validation.warnings.some(
      (w) => w.code === 'MISSING_TRANSITION' && w.severity === 'warning'
    )
  );
  assert.equal(validation.plan?.scenes[0].transition, 'fade');

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.scenes[0].transition, 'fade');
});

test('whitespace-only scene.media.stockQuery falls back cleanly to scene.stockQuery', async () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Boşluk stockQuery Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 5,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'ws-sq',
        start: 0,
        end: 5,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Teknoloji' },
        stockQuery: 'fiber optic network',
        media: { stockQuery: '   ' },
      },
    ],
  };

  let capturedPrompt = '';
  const res = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async (opts) => {
      capturedPrompt = opts.prompt ?? '';
      return {
        items: [makeStockItem({ id: 'fiber-1', name: 'fiber_optic.mp4' })],
        attributions: [],
        queriesUsed: [capturedPrompt],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });

  assert.equal(capturedPrompt, 'fiber optic network');
  assert.equal(res.stockFetchedCount, 1);
  assert.equal(res.sceneResults[0].status, 'stock_fetched');
});
