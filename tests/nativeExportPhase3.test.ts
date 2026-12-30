import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PHASE3_NATIVE_TEMPLATE_ALLOWLIST,
  buildPhase3SampleMigratedScenes,
  checkSceneNativeCompatibility,
  evaluateProjectNativeExportRoute,
  getNativeSupportedTemplateCount,
  getNativeSupportedTemplatesByCategory,
  getTotalTemplateCount,
  isTemplateNativeSupported,
} from '../src/engine/nativeTemplateCompat';
import { runNativePhase3TemplateTest } from '../src/engine/nativeExport';
import { TEMPLATE_CATALOG } from '../src/scenes/templates/catalog';
import { MediaItem, ProjectSettings, Scene, SceneType } from '../src/types';

const BASE_SETTINGS: ProjectSettings = {
  format: '9:16',
  palette: {
    id: 'studio-dark',
    name: 'Studio',
    background: '#08090B',
    accent: '#06B6D4',
    card: '#13161C',
    text: '#F2F4F7',
    muted: '#94A3B8',
  },
  showWaveform: false,
  backgroundMotion: 'none',
  masterAudioVolume: 1,
  masterAudioMuted: false,
};

function makeMediaVideo(id: string): MediaItem {
  return {
    id,
    name: 'clip.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:https://example.com/clip',
    size: 1024 * 1024,
    duration: 12,
  };
}

describe('nativeTemplateCompat — 240/240 Şablon Native Media3 Desteği & Yönlendirme', () => {
  it('merkezi uyumluluk listesi katalogdaki 240 şablonun tamamını kapsar', () => {
    const categories = Object.keys(PHASE3_NATIVE_TEMPLATE_ALLOWLIST) as SceneType[];
    for (const cat of categories) {
      const catalogIds = new Set(TEMPLATE_CATALOG[cat].map((t) => t.id));
      for (const id of PHASE3_NATIVE_TEMPLATE_ALLOWLIST[cat]) {
        assert.ok(catalogIds.has(id), `${cat} #${id} katalogda bulunamadı`);
        assert.equal(isTemplateNativeSupported(cat, id), true);
      }
      assert.equal(
        PHASE3_NATIVE_TEMPLATE_ALLOWLIST[cat].length,
        TEMPLATE_CATALOG[cat].length
      );
    }
    const counts = getNativeSupportedTemplatesByCategory();
    assert.equal(counts.stat, TEMPLATE_CATALOG.stat.length);
    assert.equal(getNativeSupportedTemplateCount(), 240);
    assert.equal(getTotalTemplateCount(), 240);
  });

  it('stat, textAnimation, complex transition ve çerçeveli video dahil tüm sahneleri Media3 destekli görür', () => {
    const samples = buildPhase3SampleMigratedScenes('9:16', 12000);
    assert.equal(samples.length, 3);
    for (const sc of samples) {
      const r = checkSceneNativeCompatibility(sc, 0);
      assert.equal(r.supported, true, `Örnek sahne destekli olmalı: ${sc.type}#${sc.templateId}`);
    }

    const statScene: Scene = {
      id: 'st1',
      type: 'stat',
      templateId: 1,
      title: 'İstatistik',
      subtitle: '',
      duration: 4,
      transition: 'none',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      value: 100,
      prefix: '',
      suffix: '%',
      decimals: 0,
      barProgress: 1,
      showBar: true,
      unitLabel: '',
    };
    assert.equal(checkSceneNativeCompatibility(statScene, 1).supported, true);

    const animatedTitle: Scene = {
      ...samples[0],
      id: 'anim1',
      textAnimation: 'typewriter',
    };
    assert.equal(checkSceneNativeCompatibility(animatedTitle, 0).supported, true);

    const complexTransTitle: Scene = {
      ...samples[0],
      id: 'tr1',
      transition: 'hexMosaic',
    };
    assert.equal(checkSceneNativeCompatibility(complexTransTitle, 0).supported, true);

    const framedVideoMedia: Scene = {
      id: 'm_framed',
      type: 'media',
      templateId: 4,
      title: 'Telefon',
      subtitle: '',
      duration: 4,
      transition: 'none',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      layout: 'framed',
      fit: 'cover',
      showCaption: true,
      muteVideo: false,
      mediaStartOffset: 0,
      mediaId: 'vid_1',
    };
    assert.equal(
      checkSceneNativeCompatibility(framedVideoMedia, 0, [makeMediaVideo('vid_1')]).supported,
      true
    );
  });

  it('Android üzerinde dalga formu veya arka plan hareketi olsa bile tüm projelerde native_media3 seçer; web ortamında js_fallback döner', () => {
    const compatibleScenes = buildPhase3SampleMigratedScenes('16:9', 15000);

    const nativeRoute = evaluateProjectNativeExportRoute({
      scenes: compatibleScenes,
      settings: BASE_SETTINGS,
      isNativeAndroid: true,
    });
    assert.equal(nativeRoute.route, 'native_media3');
    assert.equal(nativeRoute.supportedScenes, 3);
    assert.equal(nativeRoute.totalScenes, 3);

    const waveNative = evaluateProjectNativeExportRoute({
      scenes: compatibleScenes,
      settings: { ...BASE_SETTINGS, showWaveform: true },
      isNativeAndroid: true,
    });
    assert.equal(waveNative.route, 'native_media3');

    const bgNative = evaluateProjectNativeExportRoute({
      scenes: compatibleScenes,
      settings: { ...BASE_SETTINGS, backgroundMotion: 'floatingShapes' },
      isNativeAndroid: true,
    });
    assert.equal(bgNative.route, 'native_media3');

    const webFallback = evaluateProjectNativeExportRoute({
      scenes: compatibleScenes,
      settings: BASE_SETTINGS,
      isNativeAndroid: false,
    });
    assert.equal(webFallback.route, 'js_fallback');
    assert.equal(webFallback.primaryReasonCode, 'web_platform');

    const emptyFallback = evaluateProjectNativeExportRoute({
      scenes: [],
      settings: BASE_SETTINGS,
      isNativeAndroid: true,
    });
    assert.equal(emptyFallback.route, 'js_fallback');
    assert.equal(emptyFallback.primaryReasonCode, 'no_scenes');
  });

  it('web/test ortamında (native Android değil) runNativePhase3TemplateTest güvenli js_fallback döner', async () => {
    const compatibleScenes = buildPhase3SampleMigratedScenes('9:16', 12000);
    const statIncludedScenes: Scene[] = [
      compatibleScenes[0],
      {
        id: 'st_mix',
        type: 'stat',
        templateId: 12,
        title: 'Büyüme',
        subtitle: '',
        duration: 4,
        transition: 'hexMosaic',
        transitionDuration: 0.4,
        motionStyle: 'smooth',
        textAnimation: 'typewriter',
        value: 240,
        prefix: '',
        suffix: '+',
        decimals: 0,
        barProgress: 0.8,
        showBar: true,
        unitLabel: 'Şablon',
      },
    ];

    const report = evaluateProjectNativeExportRoute({
      scenes: statIncludedScenes,
      settings: BASE_SETTINGS,
      isNativeAndroid: true,
    });
    assert.equal(report.route, 'native_media3');
    assert.equal(report.supportedScenes, 2);
    assert.equal(report.totalScenes, 2);

    const outcome = await runNativePhase3TemplateTest({
      mediaUrl: 'blob:https://example.com/fake',
      fileName: 'clip.mp4',
      startMs: 0,
      endMs: 8000,
      scenes: statIncludedScenes,
      settings: BASE_SETTINGS,
    });
    assert.equal(outcome.usedRoute, 'js_fallback');
    assert.equal(outcome.result, null);
  });
});
