import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDeterministicCriticalRepairs,
  auditAssembledProjectPlan,
  auditDirectorDraftPlan,
  hasVisibleSceneText,
  resolveOrderedFallbackText,
} from '../src/aiDirector/planValidator';
import { buildFallbackVirtualClipsForVideo } from '../src/aiDirector/multiAgentOrchestrator';
import { fitTextLayout } from '../src/scenes/templates/ctaTemplates';
import type { MediaItem } from '../src/types';
import type { SubtitleSegment } from '../src/subtitles/types';

function makeVideo(id: string, name: string, duration = 10): MediaItem {
  return {
    id,
    name,
    kind: 'video',
    url: `blob:test/${id}`,
    mimeType: 'video/mp4',
    size: 4096,
    width: 1280,
    height: 720,
    duration,
  };
}

function makeSubtitle(id: string, startSec: number, endSec: number, text: string): SubtitleSegment {
  const words = text.split(/\s+/).filter(Boolean);
  const step = Math.max(0.1, (endSec - startSec) / Math.max(1, words.length));
  return {
    id,
    startSec,
    endSec,
    words: words.map((w, i) => ({
      text: w,
      startSec: startSec + i * step,
      endSec: startSec + (i + 1) * step,
    })),
  };
}

describe('Boş metin koruması (v1.0.51)', () => {
  it('boş metinli sahneleri doğrulayıcıda kritik empty_field olarak yakalar', () => {
    const emptyPlan = {
      scenes: [
        { type: 'title', templateId: 1, title: '', subtitle: '', duration: 3, transition: 'fade' },
        { type: 'media', templateId: 1, title: 'VID_20261230_0001.mp4', duration: 4, transition: 'slideLeft' },
        { type: 'cta', templateId: 1, title: '   ', duration: 3, transition: 'fade' },
        { type: 'stat', templateId: 1, title: '', subtitle: '', value: 42, duration: 3, transition: 'fade' },
      ],
    };

    assert.equal(hasVisibleSceneText(emptyPlan.scenes[0]), false);
    assert.equal(hasVisibleSceneText(emptyPlan.scenes[1]), false);
    assert.equal(hasVisibleSceneText(emptyPlan.scenes[2]), false);
    assert.equal(hasVisibleSceneText(emptyPlan.scenes[3]), false);

    const draftIssues = auditDirectorDraftPlan({
      raw: emptyPlan,
      visualItems: [],
      mediaNotes: {},
      totalAudioSec: 0,
    });
    const emptyDraftMatches = draftIssues.filter((m) => m.toLocaleLowerCase('tr-TR').includes('görünür metin yok'));
    assert.equal(emptyDraftMatches.length, 4);

    const qaIssues = auditAssembledProjectPlan({
      raw: emptyPlan,
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: [],
      totalAudioSec: 0,
      subtitleEndSec: 0,
      virtualClips: [],
    });
    const emptyFieldIssues = qaIssues.filter(
      (it) => it.category === 'empty_field' && it.isCritical && it.message.toLocaleLowerCase('tr-TR').includes('görünür metin yok')
    );
    assert.equal(emptyFieldIssues.length, 4);
  });

  it('onarım aşaması sırayla transkript -> istem -> sahne başlığı kullanır ve kaynak alanını fallback işaretler', () => {
    const subs = [makeSubtitle('s1', 0, 4, 'Pil ömrü iki gün rahat dayanıyor.')];

    const fromTranscript = resolveOrderedFallbackText({
      subtitles: subs,
      windowStartSec: 0,
      windowEndSec: 4,
      userPrompt: 'Kulaklık karşılaştırması hazırla',
      sceneTitle: 'Kısa Başlık',
    });
    assert.deepEqual(fromTranscript, {
      text: 'Pil ömrü iki gün rahat dayanıyor',
      origin: 'transcript',
    });

    const fromPrompt = resolveOrderedFallbackText({
      userPrompt: '"pahalı" kelimesi geçmesin. Kablosuz kulaklık ses testi hazırla',
      sceneTitle: 'Kısa Başlık',
    });
    assert.deepEqual(fromPrompt, {
      text: 'Kablosuz kulaklık ses testi',
      origin: 'prompt',
    });

    const fromTitle = resolveOrderedFallbackText({
      sceneTitle: 'Kutu Açılışı Detayı',
    });
    assert.deepEqual(fromTitle, {
      text: 'Kutu Açılışı Detayı',
      origin: 'title',
    });

    const none = resolveOrderedFallbackText({
      sceneTitle: 'VID_20261230_1200.mp4',
    });
    assert.equal(none, null);

    // Full repair -> verify flow with transcript
    const draftWithTranscript = {
      scenes: [
        { type: 'title', templateId: 1, title: '', subtitle: '', duration: 4, transition: 'fade' },
      ],
    };
    const repairedWithSub = applyDeterministicCriticalRepairs({
      raw: draftWithTranscript,
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: subs,
      virtualClips: [],
      userPrompt: 'Kulaklık testi',
    });
    assert.equal(repairedWithSub.draft.scenes.length, 1);
    assert.equal(repairedWithSub.draft.scenes[0].title, 'Pil ömrü iki gün rahat dayanıyor');
    assert.equal(repairedWithSub.draft.scenes[0].source, 'fallback');
    assert.ok((repairedWithSub.draft.scenes[0].warnings?.length ?? 0) > 0);

    const postIssues = auditAssembledProjectPlan({
      raw: repairedWithSub.draft,
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: subs,
      totalAudioSec: 4,
      subtitleEndSec: 4,
      virtualClips: [],
    });
    const remainingEmpty = postIssues.filter(
      (it) => it.category === 'empty_field' && it.message.toLocaleLowerCase('tr-TR').includes('görünür metin yok')
    );
    assert.equal(remainingEmpty.length, 0);
  });

  it('transkript, istem ve sahne başlığı tamamen yoksa boş sahneyi kısaltıp atlar', () => {
    const raw = {
      scenes: [
        { type: 'title', templateId: 1, title: 'Açılış Mesajı', duration: 3, transition: 'fade' },
        { type: 'stat', templateId: 1, title: '', subtitle: '', value: 12, duration: 4, transition: 'slideLeft' },
      ],
    };

    const repaired = applyDeterministicCriticalRepairs({
      raw,
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: [],
      virtualClips: [],
      userPrompt: '',
    });

    assert.equal(repaired.draft.scenes.length, 1);
    assert.equal(repaired.draft.scenes[0].title, 'Açılış Mesajı');

    const postIssues = auditAssembledProjectPlan({
      raw: repaired.draft,
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: [],
      totalAudioSec: 0,
      subtitleEndSec: 0,
      virtualClips: [],
    });
    const remainingEmpty = postIssues.filter((it) => it.category === 'empty_field');
    assert.equal(remainingEmpty.length, 0);
  });

  it('buildFallbackVirtualClipsForVideo sırayı korur, fallback işaretler ve tüm kaynaklar boşsa boş dizi döner', () => {
    const rawFileVideo = makeVideo('v1', 'VID_20261230_0001.mp4', 10);

    const skipped = buildFallbackVirtualClipsForVideo(rawFileVideo, 'VID_20261230_0001.mp4', 10, {});
    assert.deepEqual(skipped, []);

    const fromPrompt = buildFallbackVirtualClipsForVideo(rawFileVideo, 'VID_20261230_0001.mp4', 10, {
      userPrompt: 'Şarj adaptörü hız testi hazırla',
    });
    assert.equal(fromPrompt.length, 1);
    assert.equal(fromPrompt[0].source, 'fallback');
    assert.ok(fromPrompt[0].description.includes('Şarj adaptörü hız testi'));

    const fromTranscript = buildFallbackVirtualClipsForVideo(rawFileVideo, 'Kamera Kaydı', 10, {
      transcriptText: 'İlk beş dakikada tam hız şarj başladı.',
      userPrompt: 'Şarj adaptörü hız testi hazırla',
    });
    assert.equal(fromTranscript.length, 1);
    assert.equal(fromTranscript[0].source, 'fallback');
    assert.ok(fromTranscript[0].description.includes('İlk beş dakikada tam hız şarj başladı'));
  });

  it('CTA fitTextLayout boş metinde sessizce çıkmak yerine [WeroPlan] uyarısı loglar', () => {
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };
    try {
      const dummyCtx = {
        font: '',
        measureText: (s: string) => ({ width: s.length * 10 }),
      } as unknown as CanvasRenderingContext2D;

      const res = fitTextLayout(dummyCtx, '   ', 300, 48, 16, {
        warningContext: 'unit-test-empty-cta',
      });
      assert.deepEqual(res.lines, []);
      assert.equal(warnings.length, 1);
      assert.ok(warnings[0].includes('[WeroPlan]'));

      // Duplicate key should not spam every frame
      fitTextLayout(dummyCtx, '', 300, 48, 16, {
        warningContext: 'unit-test-empty-cta',
      });
      assert.equal(warnings.length, 1);
    } finally {
      console.warn = origWarn;
    }
  });
});
