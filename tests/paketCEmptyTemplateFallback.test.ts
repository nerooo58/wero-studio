import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyExternalPlanJson,
  DEFAULT_FALLBACK_TEMPLATE_ID,
  resolveExternalPlanMedia,
  validateExternalPlanJson,
} from '../src/aiDirector/externalPlanJson';
import { THEME_PALETTES } from '../src/presets';
import { renderCardsScene } from '../src/scenes/cardsScene';
import { SceneRenderContext } from '../src/scenes/common';
import { renderListScene } from '../src/scenes/listScene';
import { renderMediaScene } from '../src/scenes/mediaScene';
import { getScenePhase } from '../src/engine/animations';
import {
  CardsScene,
  ListScene,
  MediaItem,
  MediaScene,
  ProjectSettings,
} from '../src/types';

const BASE_SETTINGS: ProjectSettings = {
  format: '16:9',
  outputLanguage: 'tr',
  palette: THEME_PALETTES[0],
  showWaveform: false,
  backgroundMotion: 'none',
  masterAudioVolume: 1,
  masterAudioMuted: false,
  voiceoverSource: 'none',
};

function createCanvasMock(): {
  ctx: CanvasRenderingContext2D;
  drawnTexts: string[];
  dashedCalls: number;
} {
  const drawnTexts: string[] = [];
  let dashedCalls = 0;

  const makeGrad = () => ({
    addColorStop: () => {},
  });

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
    setLineDash: (segments: number[]) => {
      if (Array.isArray(segments) && segments.length > 0) {
        dashedCalls += 1;
      }
    },
    createLinearGradient: makeGrad,
    createRadialGradient: makeGrad,
    measureText: (text: string) => ({ width: String(text || '').length * 10 }),
    fillText: (text: string) => {
      drawnTexts.push(String(text));
    },
  } as unknown as CanvasRenderingContext2D;

  return { ctx, drawnTexts, get dashedCalls() { return dashedCalls; } };
}

function makeSceneRenderCtx(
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

test('Paket C: empty or <2-item list:* templates automatically downgrade to title:1 with warnings', () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Boş Liste Düşürme',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 18,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'list-empty',
        start: 0,
        end: 6,
        templateId: 'list:1',
        transition: 'fade',
        text: {
          title: 'Boş Liste Başlığı',
          subtitle: 'Yalnızca başlık ve alt başlık var.',
          extraFields: { items: [] },
        },
      },
      {
        id: 'list-single',
        start: 6,
        end: 12,
        templateId: 'list:2',
        transition: 'fade',
        text: {
          title: 'Tek Maddeli Liste',
          subtitle: 'İkinci madde yok.',
          extraFields: { items: ['Yalnızca tek öğe'] },
        },
      },
      {
        id: 'list-pro-empty',
        start: 12,
        end: 18,
        templateId: 'list:21',
        transition: 'fade',
        text: {
          title: 'Boş Çoklu Liste',
          subtitle: 'Maddeler tamamen boş bırakılmış.',
          extraFields: { r1Tag: '#1', r1Name: '   ' },
        },
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.equal(validation.errors.length, 0);
  const downgradedWarnings = validation.warnings.filter(
    (w) => w.code === 'EMPTY_LIST_TEMPLATE_DOWNGRADED'
  );
  assert.equal(downgradedWarnings.length, 3);
  assert.ok(validation.plan?.scenes.every((s) => s.templateId === DEFAULT_FALLBACK_TEMPLATE_ID));

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
  });
  assert.equal(applied.ok, true);
  assert.equal(applied.scenes.length, 3);
  for (const scene of applied.scenes) {
    assert.equal(scene.type, 'title');
    assert.equal(scene.templateId, 1);
  }
  assert.equal(applied.scenes[0].title, 'Boş Liste Başlığı');
  assert.equal(applied.scenes[0].subtitle, 'Yalnızca başlık ve alt başlık var.');
});

test('Paket C: populated list:1 preserves list template and populates ListScene.items', () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Dolu Liste Koruma',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 6,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'list-full',
        start: 0,
        end: 6,
        templateId: 'list:1',
        transition: 'fade',
        text: {
          title: 'Üç Temel Adım',
          subtitle: 'Net liste',
          extraFields: {
            items: ['İlk geçerli madde', 'İkinci geçerli madde', '   '],
          },
        },
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.equal(validation.warnings.length, 0);

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
  });
  assert.equal(applied.ok, true);
  const scene = applied.scenes[0] as ListScene;
  assert.equal(scene.type, 'list');
  assert.equal(scene.templateId, 1);
  assert.equal(scene.items.length, 2);
  assert.equal(scene.items[0].title, 'İlk geçerli madde');
  assert.equal(scene.items[1].title, 'İkinci geçerli madde');
});

test('Paket C: empty cards:* and flow:* templates downgrade to title:1 with warnings', () => {
  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: 'Boş Kart ve Akış Düşürme',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 18,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'cards-empty',
        start: 0,
        end: 6,
        templateId: 'cards:3',
        transition: 'fade',
        text: {
          title: 'Boş Kart Başlığı',
          subtitle: 'Kart dizisi yok.',
          extraFields: { cards: [] },
        },
      },
      {
        id: 'cards-compare-empty',
        start: 6,
        end: 12,
        templateId: 'cards:22',
        transition: 'fade',
        text: {
          title: 'Boş Karşılaştırma',
          subtitle: 'Sol ve sağ boş.',
          extraFields: { midBadge: 'VS', leftTitle: ' ', rightTitle: '' },
        },
      },
      {
        id: 'flow-empty',
        start: 12,
        end: 18,
        templateId: 'flow:1',
        transition: 'fade',
        text: {
          title: 'Boş Akış Başlığı',
          subtitle: 'Adım içeriği verilmemiş.',
        },
      },
    ],
  };

  const validation = validateExternalPlanJson(plan);
  assert.equal(validation.valid, true);
  assert.ok(validation.warnings.some((w) => w.code === 'EMPTY_CARDS_TEMPLATE_DOWNGRADED'));
  assert.ok(validation.warnings.some((w) => w.code === 'EMPTY_FLOW_TEMPLATE_DOWNGRADED'));
  assert.ok(validation.plan?.scenes.every((s) => s.templateId === DEFAULT_FALLBACK_TEMPLATE_ID));

  const applied = applyExternalPlanJson(plan, {
    mediaItems: [],
    currentSettings: BASE_SETTINGS,
  });
  assert.equal(applied.ok, true);
  assert.ok(applied.scenes.every((s) => s.type === 'title' && s.templateId === 1));
});

test('Paket C: media:* falls back to unused local slice (not used in last 2 scenes) and then title:1', async () => {
  const clip1: MediaItem = {
    id: 'clip-1',
    name: 'server_bir.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:p/1',
    size: 100,
    duration: 14,
    width: 1920,
    height: 1080,
  };
  const clip2: MediaItem = {
    id: 'clip-2',
    name: 'kodlama_iki.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:p/2',
    size: 100,
    duration: 14,
    width: 1920,
    height: 1080,
  };
  const clip3: MediaItem = {
    id: 'clip-3',
    name: 'ag_uc.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:p/3',
    size: 100,
    duration: 14,
    width: 1920,
    height: 1080,
  };

  const plan = {
    schemaVersion: '1.0' as const,
    meta: {
      title: '2 Sahne Penceresi Medya Yedeği',
      aspectRatio: '16:9' as const,
      language: 'tr' as const,
      totalDurationSec: 20,
      bgMusicDb: -22,
      strictTiming: true,
      audioSource: 'none' as const,
    },
    scenes: [
      {
        id: 'm1',
        start: 0,
        end: 5,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Birinci' },
        media: { refName: 'server_bir.mp4' },
      },
      {
        id: 'm2',
        start: 5,
        end: 10,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'İkinci' },
        media: { refName: 'kodlama_iki.mp4' },
      },
      {
        id: 'm3-unused-fallback',
        start: 10,
        end: 15,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Üçüncü Stok Yok' },
        stockQuery: 'fiber cloud infrastructure',
      },
      {
        id: 'm4-exhausted',
        start: 15,
        end: 20,
        templateId: 'media:1',
        transition: 'fade',
        text: { title: 'Dördüncü Tamamen Boş' },
      },
    ],
  };

  // m1=clip1, m2=clip2 -> m3 skips clip1 & clip2 (last 2 scenes) and picks clip3.
  // Wait: m4 skips clip2 & clip3 (last 2 scenes) and MAY reuse clip1 (3 scenes ago)!
  const res3Clips = await resolveExternalPlanMedia(plan, {
    mediaItems: [clip1, clip2, clip3],
    autoFetchMissingStockMedia: true,
    pexelsApiKey: 'test-key',
    stockFetcherImpl: async () => ({
      items: [],
      attributions: [],
      queriesUsed: [],
      missingKeys: false,
      rejectedByBlacklistCount: 0,
      rejectedByPixelCount: 0,
      fallbackReuseCount: 0,
    }),
  });
  assert.equal(res3Clips.sceneResults[2].status, 'local_matched');
  assert.equal(res3Clips.sceneResults[2].resolvedMediaId, 'clip-3');
  assert.equal(res3Clips.sceneResults[3].status, 'local_matched');
  assert.equal(res3Clips.sceneResults[3].resolvedMediaId, 'clip-1');

  // With only 2 clips (clip1, clip2), m3 has ZERO clips outside the last 2 scenes -> title:1!
  const res2Clips = await resolveExternalPlanMedia(
    { ...plan, meta: { ...plan.meta, totalDurationSec: 15 }, scenes: plan.scenes.slice(0, 3) },
    {
      mediaItems: [clip1, clip2],
      autoFetchMissingStockMedia: false,
    }
  );
  assert.equal(res2Clips.sceneResults[2].status, 'fallback_neutral_card');
  assert.equal(res2Clips.sceneResults[2].effectiveTemplateId, DEFAULT_FALLBACK_TEMPLATE_ID);

  const applied = applyExternalPlanJson(
    { ...plan, meta: { ...plan.meta, totalDurationSec: 15 }, scenes: plan.scenes.slice(0, 3) },
    {
      mediaItems: [clip1, clip2],
      currentSettings: BASE_SETTINGS,
      mediaResolutionResult: res2Clips,
    }
  );
  assert.equal(applied.scenes[2].type, 'title');
  assert.equal(applied.scenes[2].templateId, 1);
  assert.equal(applied.scenes[2].title, 'Üçüncü Stok Yok');
});

test('Paket C render guard: empty list/cards and export missing media never draw placeholder boxes or texts', () => {
  // 1) Empty ListScene -> draws clean title+subtitle, zero "Örnek Liste Maddesi"
  const listMock = createCanvasMock();
  const emptyListScene: ListScene = {
    id: 'rl1',
    type: 'list',
    templateId: 1,
    title: 'Liste Temiz Başlık',
    subtitle: 'Boş liste düşüş metni',
    duration: 5,
    transition: 'fade',
    transitionDuration: 0.3,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    style: 'numbered',
    items: [],
  };
  renderListScene(emptyListScene, makeSceneRenderCtx(listMock.ctx));
  assert.ok(listMock.drawnTexts.some((t) => t.includes('Liste Temiz Başlık')));
  assert.equal(listMock.drawnTexts.some((t) => t.includes('Örnek Liste Maddesi')), false);

  // 2) Empty CardsScene (21) -> draws clean title+subtitle, zero "Kart İçeriği"
  const cardsMock = createCanvasMock();
  const emptyCardsScene: CardsScene = {
    id: 'rc1',
    type: 'cards',
    templateId: 21,
    title: 'Kart Temiz Başlık',
    subtitle: 'Boş kart düşüş metni',
    duration: 5,
    transition: 'fade',
    transitionDuration: 0.3,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    cards: [],
    extraFields: {},
  };
  renderCardsScene(emptyCardsScene, makeSceneRenderCtx(cardsMock.ctx));
  assert.ok(cardsMock.drawnTexts.some((t) => t.includes('Kart Temiz Başlık')));
  assert.equal(cardsMock.drawnTexts.some((t) => t.includes('Kart İçeriği')), false);

  // 3) Missing MediaScene during export (isExport: true) -> zero "Medya Seçilmedi", clean title card
  const exportMediaMock = createCanvasMock();
  const missingMediaScene: MediaScene = {
    id: 'rm1',
    type: 'media',
    templateId: 1,
    title: 'Karanlık Yedek Kart',
    subtitle: 'Medya eksik olsa da temiz çıkış.',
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
  renderMediaScene(missingMediaScene, makeSceneRenderCtx(exportMediaMock.ctx, { isExport: true }));
  assert.ok(exportMediaMock.drawnTexts.some((t) => t.includes('Karanlık Yedek Kart')));
  assert.equal(exportMediaMock.drawnTexts.some((t) => t.includes('Medya Seçilmedi')), false);
  assert.equal(
    exportMediaMock.drawnTexts.some((t) => t.includes('Panelden görsel / video ekleyin')),
    false
  );
  assert.equal(
    exportMediaMock.drawnTexts.some((t) => t.includes('Medya sekmesinden seçin')),
    false
  );
  assert.equal(exportMediaMock.dashedCalls, 0);

  // 4) Preview still keeps guidance placeholder text when NOT exporting
  const previewMediaMock = createCanvasMock();
  renderMediaScene(missingMediaScene, makeSceneRenderCtx(previewMediaMock.ctx, { isExport: false }));
  assert.ok(previewMediaMock.drawnTexts.some((t) => t.includes('Medya Seçilmedi')));

  // 5) Multi-slot media scene (media:21) with partial empty slot during export hides "Medya sekmesinden seçin"
  const multiSlotMock = createCanvasMock();
  const partialMediaScene: MediaScene = {
    ...missingMediaScene,
    id: 'rm-multi',
    templateId: 21,
    mediaSlots: [
      { mediaId: 'loaded-1', muteVideo: true, startOffset: 0 },
      { mediaId: undefined, muteVideo: true, startOffset: 0 },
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
  (multiSlotMock.ctx as unknown as Record<string, unknown>).drawImage = () => {};
  renderMediaScene(
    partialMediaScene,
    makeSceneRenderCtx(multiSlotMock.ctx, { isExport: true, mediaMap: partialMap })
  );
  assert.equal(
    multiSlotMock.drawnTexts.some((t) => t.includes('Medya sekmesinden seçin')),
    false
  );
  assert.equal(multiSlotMock.dashedCalls, 0);
});
