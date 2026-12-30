import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildAnimatedSubtitleOverlaySpecs,
  buildGraphicSceneAnimationStages,
  evaluateOverlayAnimationFrame,
  evaluateOverlayEasing,
  mapSceneTransitionToNative,
  resolveNativeOverlayAnimation,
} from '../src/engine/nativeOverlayAnimation.ts';
import { DEFAULT_SUBTITLE_STYLE, type SubtitleSegment } from '../src/subtitles/types.ts';

describe('Wero Studio v1.0.61 GPU Media3 Overlay Animasyonları ve Geçişler', () => {
  it('evaluateOverlayEasing ve evaluateOverlayAnimationFrame giriş, bekleme, nefes ve çıkış aşamalarını doğru hesaplar', () => {
    assert.equal(evaluateOverlayEasing(0, 'easeOutCubic'), 0);
    assert.equal(evaluateOverlayEasing(1, 'easeOutCubic'), 1);
    assert.ok(evaluateOverlayEasing(0.5, 'easeOutCubic') > 0.8);
    assert.ok(evaluateOverlayEasing(0.5, 'easeInOutCubic') >= 0.49 && evaluateOverlayEasing(0.5, 'easeInOutCubic') <= 0.51);
    assert.ok(evaluateOverlayEasing(0.75, 'spring') > 0.95);

    const anim = resolveNativeOverlayAnimation({
      kind: 'text',
      durationMs: 3000,
      motionStyle: 'bouncy',
      textAnimation: 'wordBounce',
    });
    assert.equal(anim.entranceType, 'scale_pop');
    assert.equal(anim.exitType, 'scale_out');
    assert.equal(anim.easing, 'spring');
    assert.equal(anim.subtleMotion, 'float');

    // Out of range -> hidden
    const before = evaluateOverlayAnimationFrame(anim, -1000, 0, 3_000_000);
    assert.equal(before.alpha, 0);

    // Entrance start -> reduced alpha & scale
    const startFrame = evaluateOverlayAnimationFrame(anim, 10_000, 0, 3_000_000);
    assert.ok(startFrame.alpha < 0.35);
    assert.ok(startFrame.scaleMul < 0.9);

    // Mid hold -> full alpha
    const midFrame = evaluateOverlayAnimationFrame(anim, 1_500_000, 0, 3_000_000);
    assert.equal(midFrame.alpha, 1);

    // Exit near end -> fading out & shrinking
    const exitFrame = evaluateOverlayAnimationFrame(anim, 2_950_000, 0, 3_000_000);
    assert.ok(exitFrame.alpha < 0.5);
    assert.ok(exitFrame.scaleMul < 1);
  });

  it('kelime vurgulu altyazıları yalnızca kelime değişim anlarında küçük dilimlere ayırır (clean_bar tek sayfa kalır)', () => {
    const segs: SubtitleSegment[] = [
      {
        id: 'seg_1',
        startSec: 0,
        endSec: 2.0,
        words: [
          { text: 'Bu', startSec: 0.0, endSec: 0.45 },
          { text: 'video', startSec: 0.45, endSec: 1.0 },
          { text: 'çok', startSec: 1.0, endSec: 1.45 },
          { text: 'hızlı', startSec: 1.45, endSec: 2.0 },
        ],
      },
    ];

    const highlighted = buildAnimatedSubtitleOverlaySpecs({
      subtitles: segs,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, preset: 'shorts_bold', wordsPerLine: 4 },
      clipStartMs: 0,
      clipEndMs: 3000,
    });
    assert.equal(highlighted.length, 4);
    assert.equal(highlighted[0].highlightWordIndex, 0);
    assert.equal(highlighted[3].highlightWordIndex, 3);
    assert.notEqual(highlighted[0].animation.entranceType, 'none');
    assert.equal(highlighted[1].animation.entranceType, 'none');
    assert.equal(highlighted[0].animation.exitType, 'none');
    assert.equal(highlighted[3].animation.exitType, 'fade');
    assert.equal(highlighted[0].words[2], 'ÇOK');

    const boxHl = buildAnimatedSubtitleOverlaySpecs({
      subtitles: segs,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, preset: 'box_highlight', wordsPerLine: 4 },
      clipStartMs: 0,
      clipEndMs: 3000,
    });
    assert.equal(boxHl.length, 4);
    assert.equal(boxHl[1].animation.entranceType, 'scale_pop');

    const cleanBar = buildAnimatedSubtitleOverlaySpecs({
      subtitles: segs,
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, preset: 'clean_bar', wordsPerLine: 4 },
      clipStartMs: 0,
      clipEndMs: 3000,
    });
    assert.equal(cleanBar.length, 1);
    assert.equal(cleanBar[0].highlightWordIndex, -1);
  });

  it('sahne geçişlerini ve grafik sahne aşamalarını güvenli süre sınırları içinde eşler', () => {
    const slide = mapSceneTransitionToNative('whipPan', 0.6, 4000, false);
    assert.equal(slide.transitionIn, 'slide_left');
    assert.equal(slide.transitionInMs, 600);
    assert.equal(slide.subtleMotion, 'none');

    // Clamp overly long transition to <= 30% of short scene
    const clamped = mapSceneTransitionToNative('zoomPunch', 1.2, 1000, true);
    assert.equal(clamped.transitionIn, 'zoom_in');
    assert.equal(clamped.transitionInMs, 300);
    assert.equal(clamped.subtleMotion, 'breathe');

    const longGraphic = mapSceneTransitionToNative('fade', 0.5, 5000, true);
    assert.equal(longGraphic.transitionIn, 'fade');
    assert.equal(longGraphic.subtleMotion, 'zoom');

    const noTrans = mapSceneTransitionToNative('none', 0.5, 3000, false);
    assert.equal(noTrans.transitionIn, 'none');
    assert.equal(noTrans.transitionInMs, 0);

    assert.deepEqual(buildGraphicSceneAnimationStages(6000, false), [0.22, 0.52, 0.84]);
    assert.deepEqual(buildGraphicSceneAnimationStages(3000, false), [0.28, 0.74]);
    assert.deepEqual(buildGraphicSceneAnimationStages(1200, false), [0.55]);
    assert.deepEqual(buildGraphicSceneAnimationStages(6000, true), [0.55]);
  });

  it('NativeExportPlugin.kt dinamik OverlaySettings, MatrixTransformation, FadeOverlay ve güvenli static fallback içerir', () => {
    const kt = fs.readFileSync(
      path.resolve(
        process.cwd(),
        'android/app/src/main/java/com/nerooo58/werostudio/NativeExportPlugin.kt'
      ),
      'utf-8'
    );
    const projectExport = fs.readFileSync(
      path.resolve(process.cwd(), 'src/engine/nativeProjectExport.ts'),
      'utf-8'
    );

    assert.match(kt, /private class SceneMotionMatrixTransformation/);
    assert.match(kt, /private class FadeOverlayBitmapOverlay/);
    assert.match(kt, /evaluateOverlayAnimation\(spec,\s*relUs\)/);
    assert.match(kt, /usedStaticOverlayFallback/);
    assert.match(kt, /disableDynamicAnimations/);
    assert.match(kt, /isLikelyOverlayOrEffectError/);
    assert.match(projectExport, /Animasyon katmanları ve kareler hazırlanıyor/);
    assert.equal(projectExport.includes('new OfflineAudioContext'), false);
    assert.equal(kt.includes('OfflineAudioContext'), false);
  });
});
