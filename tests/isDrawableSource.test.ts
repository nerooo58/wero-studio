import test from 'node:test';
import assert from 'node:assert/strict';
import {
  drawUnmodifiedMedia,
  isDrawableSource,
} from '../src/engine/canvasHelpers';
import { getScenePhase } from '../src/engine/animations';
import { THEME_PALETTES } from '../src/presets';
import { CapturedVideoSlotBox, MediaAssetEntry, SceneRenderContext } from '../src/scenes/common';
import { renderMediaScene } from '../src/scenes/mediaScene';
import { isDrawableSource as reexportedIsDrawableSource } from '../src/scenes/templates/mediaTemplates';
import { MediaScene } from '../src/types';

function createMockCtx(): { ctx: CanvasRenderingContext2D; drawImageCalls: number; drawnTexts: string[] } {
  let drawImageCalls = 0;
  const drawnTexts: string[] = [];
  const makeGrad = () => ({ addColorStop: () => {} });
  const ctx = {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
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
    setLineDash: () => {},
    createLinearGradient: makeGrad,
    createRadialGradient: makeGrad,
    measureText: (t: string) => ({ width: String(t || '').length * 10 }),
    fillText: (t: string) => {
      drawnTexts.push(String(t));
    },
    drawImage: () => {
      drawImageCalls += 1;
    },
  } as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    get drawImageCalls() {
      return drawImageCalls;
    },
    drawnTexts,
  };
}

test('isDrawableSource is re-exported from mediaTemplates and validates CanvasImageSource safely', () => {
  assert.equal(reexportedIsDrawableSource, isDrawableSource);
  assert.equal(isDrawableSource(null), false);
  assert.equal(isDrawableSource(undefined), false);
  assert.equal(isDrawableSource({ width: 1280, height: 720 }), false);
  assert.equal(isDrawableSource('https://example.com/a.jpg'), false);

  const mock = createMockCtx();
  drawUnmodifiedMedia(
    mock.ctx,
    null as unknown as HTMLImageElement,
    1280,
    720,
    { x: 0, y: 0, w: 640, h: 360 },
    'cover'
  );
  assert.equal(mock.drawImageCalls, 0);

  // Stub DOM classes temporarily to verify all instanceof branches
  const g = globalThis as Record<string, unknown>;
  const prevImg = g.HTMLImageElement;
  const prevVid = g.HTMLVideoElement;
  const prevCanvas = g.HTMLCanvasElement;
  class FakeImg {
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
  }
  class FakeVid {
    readyState = 0;
    videoWidth = 0;
    videoHeight = 0;
  }
  class FakeCanvas {
    width = 0;
    height = 0;
  }
  g.HTMLImageElement = FakeImg;
  g.HTMLVideoElement = FakeVid;
  g.HTMLCanvasElement = FakeCanvas;
  try {
    const img = new FakeImg();
    assert.equal(isDrawableSource(img), false);
    img.complete = true;
    img.naturalWidth = 800;
    img.naturalHeight = 600;
    assert.equal(isDrawableSource(img), true);

    const vid = new FakeVid();
    vid.readyState = 1;
    vid.videoWidth = 1280;
    vid.videoHeight = 720;
    assert.equal(isDrawableSource(vid), false);
    vid.readyState = 2;
    assert.equal(isDrawableSource(vid), true);

    const cv = new FakeCanvas();
    assert.equal(isDrawableSource(cv), false);
    cv.width = 1920;
    cv.height = 1080;
    assert.equal(isDrawableSource(cv), true);
  } finally {
    g.HTMLImageElement = prevImg;
    g.HTMLVideoElement = prevVid;
    g.HTMLCanvasElement = prevCanvas;
  }
});

test('renderMediaScene handles CleanExport null-element video entries without calling drawImage while preserving suppressVideoSlotDraw hole-punch', () => {
  const scene: MediaScene = {
    id: 'vid-null-el',
    type: 'media',
    templateId: 1,
    mediaId: 'vid-1',
    mediaSlots: [{ mediaId: 'vid-1', muteVideo: true, startOffset: 0 }],
    title: 'Güvenli Video Sahnesi',
    subtitle: 'Boş element drawImage hatası üretmez.',
    duration: 5,
    transition: 'fade',
    transitionDuration: 0.3,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: true,
    muteVideo: true,
    mediaStartOffset: 0,
  };

  const mediaMap = new Map<string, MediaAssetEntry>([
    [
      'vid-1',
      {
        element: null as unknown as HTMLVideoElement,
        kind: 'video',
        width: 1280,
        height: 720,
      },
    ],
  ]);

  const baseCtx: Omit<SceneRenderContext, 'ctx'> = {
    width: 1920,
    height: 1080,
    format: '16:9',
    outputLanguage: 'tr',
    isPortrait: false,
    palette: THEME_PALETTES[0],
    localTime: 1,
    duration: 5,
    globalTime: 1,
    showWaveform: false,
    mediaMap,
    phase: getScenePhase(1, 5, 'smooth'),
    motionStyle: 'smooth',
    textAnimation: 'normal',
    backgroundMotion: 'none',
    isExport: true,
  };

  // 1) Normal render / export without suppressVideoSlotDraw -> never calls drawImage, draws clean fallback card
  const normalMock = createMockCtx();
  renderMediaScene(scene, { ...baseCtx, ctx: normalMock.ctx, suppressVideoSlotDraw: false });
  assert.equal(normalMock.drawImageCalls, 0);
  assert.ok(normalMock.drawnTexts.some((t) => t.includes('Güvenli Video Sahnesi')));

  // 2) CleanExport with suppressVideoSlotDraw -> preserves transparent hole-punch capture!
  const captured: CapturedVideoSlotBox[] = [];
  const punchMock = createMockCtx();
  renderMediaScene(scene, {
    ...baseCtx,
    ctx: punchMock.ctx,
    suppressVideoSlotDraw: true,
    onCaptureVideoSlotBox: (box) => captured.push(box),
  });
  assert.equal(punchMock.drawImageCalls, 0);
  assert.equal(captured.length, 1);
  assert.equal(captured[0].mediaId, 'vid-1');
});
