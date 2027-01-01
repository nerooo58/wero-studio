import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_FALLBACK_TEMPLATE_ID,
  resolveExternalPlanMedia,
} from '../src/aiDirector/externalPlanJson';
import { getScenePhase } from '../src/engine/animations';
import { THEME_PALETTES } from '../src/presets';
import { SceneRenderContext } from '../src/scenes/common';
import { renderMediaScene } from '../src/scenes/mediaScene';
import { MediaItem, MediaScene } from '../src/types';

function createCanvasMock(): {
  ctx: CanvasRenderingContext2D;
  drawnTexts: string[];
  dashedCalls: number;
} {
  const drawnTexts: string[] = [];
  let dashedCalls = 0;
  const makeGrad = () => ({ addColorStop: () => {} });

  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
    filter: 'none',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    clip: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    arcTo: () => {},
    roundRect: () => {},
    arc: () => {},
    rect: () => {},
    fill: () => {},
    stroke: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    clearRect: () => {},
    drawImage: () => {},
    setLineDash: (segments: number[]) => {
      if (Array.isArray(segments) && segments.length > 0) dashedCalls += 1;
    },
    createLinearGradient: makeGrad,
    createRadialGradient: makeGrad,
    measureText: (text: string) => ({ width: String(text || '').length * 10 }),
    fillText: (text: string) => {
      drawnTexts.push(String(text));
    },
  } as unknown as CanvasRenderingContext2D;

  return {
    ctx,
    drawnTexts,
    get dashedCalls() {
      return dashedCalls;
    },
  };
}

function makeSceneCtx(
  ctx: CanvasRenderingContext2D,
  overrides?: Partial<SceneRenderContext>
): SceneRenderContext {
  return {
    ctx,
    width: 1920,
    height: 1080,
    format: '16:9',
    outputLanguage: 'tr',
    isPortrait: false,
    palette: THEME_PALETTES[0],
    localTime: 1.5,
    duration: 5,
    globalTime: 1.5,
    showWaveform: false,
    mediaMap: new Map(),
    phase: getScenePhase(1.5, 5, 'smooth'),
    motionStyle: 'smooth',
    textAnimation: 'normal',
    backgroundMotion: 'none',
    isExport: false,
    ...overrides,
  };
}

function makeStockCandidate(overrides: Partial<MediaItem>): MediaItem {
  return {
    id: 'stock_ok',
    name: 'server_rack.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    url: 'https://images.pexels.com/photos/1/rack.jpg',
    size: 4096,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
    ...overrides,
  };
}

test('resolveExternalPlanMedia rejects empty-URL and zero-dimension stock items before counting stockFetchedCount', async () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Stok Geçerlilik Testi',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 10,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'bad-url',
        start: 0,
        end: 5,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Telefon Yetmez mi?' },
        stockQuery: 'modern smartphone desk',
      },
      {
        id: 'bad-dims-then-valid',
        start: 5,
        end: 10,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Derleme Bulutta' },
        stockQuery: 'cloud server corridor',
      },
    ],
  };

  const res = await resolveExternalPlanMedia(plan, {
    mediaItems: [],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async (opts) => {
      if ((opts.prompt ?? '').includes('smartphone')) {
        return {
          items: [
            makeStockCandidate({ id: 'empty-url', url: '   ' }),
            makeStockCandidate({ id: 'zero-w', width: 0, height: 1080 }),
          ],
          attributions: [],
          queriesUsed: [opts.prompt ?? ''],
          missingKeys: false,
          rejectedByBlacklistCount: 0,
          rejectedByPixelCount: 0,
          fallbackReuseCount: 0,
        };
      }
      return {
        items: [
          makeStockCandidate({ id: 'zero-h', width: 1920, height: 0 }),
          makeStockCandidate({
            id: 'valid-cloud',
            url: 'blob:https://wero.local/valid-cloud',
            width: 1920,
            height: 1080,
          }),
        ],
        attributions: [],
        queriesUsed: [opts.prompt ?? ''],
        missingKeys: false,
        rejectedByBlacklistCount: 0,
        rejectedByPixelCount: 0,
        fallbackReuseCount: 0,
      };
    },
  });

  assert.equal(res.stockFetchedCount, 1);
  assert.equal(res.fallbackNeutralCount, 1);
  assert.equal(res.sceneResults[0].status, 'fallback_neutral_card');
  assert.equal(res.sceneResults[0].effectiveTemplateId, DEFAULT_FALLBACK_TEMPLATE_ID);
  assert.equal(res.sceneResults[1].status, 'stock_fetched');
  assert.equal(res.sceneResults[1].resolvedMediaId, 'valid-cloud');
});

test('preview renders clean title card instead of "Medya Seçilmedi" when mediaId is assigned but unloaded or failed', () => {
  const singleAssigned: MediaScene = {
    id: 'preview-stock-loading',
    type: 'media',
    templateId: 1,
    mediaId: 'stock_pexels_999',
    mediaSlots: [{ mediaId: 'stock_pexels_999', muteVideo: true, startOffset: 0 }],
    title: '5 Değişiklik Birden',
    subtitle: 'Bulut derleme akışı hazır.',
    duration: 5,
    transition: 'fade',
    transitionDuration: 0.3,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'contain',
    showCaption: true,
    muteVideo: true,
    mediaStartOffset: 0,
  };

  const singleMock = createCanvasMock();
  renderMediaScene(singleAssigned, makeSceneCtx(singleMock.ctx, { isExport: false }));
  assert.ok(singleMock.drawnTexts.some((t) => t.includes('5 Değişiklik Birden')));
  assert.equal(singleMock.drawnTexts.some((t) => t.includes('Medya Seçilmedi')), false);
  assert.equal(
    singleMock.drawnTexts.some((t) => t.includes('Panelden görsel / video ekleyin')),
    false
  );
  assert.equal(singleMock.dashedCalls, 0);

  // Multi-slot preview: slot 0 loaded, slot 1 assigned but still unloading/failed -> no placeholder text
  const multiAssigned: MediaScene = {
    ...singleAssigned,
    id: 'preview-multi-stock',
    templateId: 21,
    mediaSlots: [
      { mediaId: 'loaded-1', muteVideo: true, startOffset: 0 },
      { mediaId: 'stock_pexels_failed', muteVideo: true, startOffset: 0 },
    ],
  };
  const partialMap = new Map([
    [
      'loaded-1',
      {
        element: { width: 1280, height: 720 } as unknown as HTMLImageElement,
        kind: 'image' as const,
        width: 1280,
        height: 720,
      },
    ],
  ]);
  const multiMock = createCanvasMock();
  renderMediaScene(
    multiAssigned,
    makeSceneCtx(multiMock.ctx, { isExport: false, mediaMap: partialMap })
  );
  assert.equal(multiMock.drawnTexts.some((t) => t.includes('Medya Seçilmedi')), false);
  assert.equal(
    multiMock.drawnTexts.some((t) => t.includes('Panelden görsel / video ekleyin')),
    false
  );
  assert.equal(multiMock.dashedCalls, 0);
});
