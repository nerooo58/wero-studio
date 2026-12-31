import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  hasSeriesEpisodeIntent,
  isTemplateSemanticallyAllowed,
} from '../src/aiDirector/editorialGuards';
import {
  clearFieldProvenanceLog,
  formatFieldProvenanceSummary,
  getFieldProvenanceLog,
  recordFieldProvenance,
  remapExtraFieldsOnTemplateSwap,
} from '../src/aiDirector/fieldProvenance';
import {
  pickHardUniqueTemplate,
  runFinalIntegrityGate,
} from '../src/aiDirector/finalIntegrityGate';
import { enforceVideoWideTemplateDiversity } from '../src/aiDirector/planValidator';
import { getMediaSlotCount } from '../src/scenes/mediaSlots';
import { queryTopTemplatesForScene } from '../src/scenes/templates/catalog';
import { getCurrentAppVersion } from '../src/storage/studioStorage';
import { MediaItem, MediaScene } from '../src/types';

function makeImg(id: string): MediaItem {
  return {
    id,
    name: `${id}.jpg`,
    kind: 'image',
    mimeType: 'image/jpeg',
    url: `blob:${id}`,
    size: 120_000,
    width: 1920,
    height: 1080,
  };
}

describe('Kalite İyileştirme Adım 3 — Semantik Kapı, Slot Uyumu, Alan Kaynağı Tanılama & v1.0.84', () => {
  it('blocks episode/series templates without explicit signal and allows them when signaled', () => {
    assert.equal(hasSeriesEpisodeIntent('Yıldızların doğuşu hakkında belgesel.'), false);
    assert.equal(hasSeriesEpisodeIntent('Bu serinin 4. bölümünde galaksilere bakıyoruz.'), true);
    assert.equal(hasSeriesEpisodeIntent('Devlog #12 yeni performans artışı'), true);

    assert.equal(
      isTemplateSemanticallyAllowed('title', 24, 'Yıldızların doğuşu hakkında belgesel.').allowed,
      false
    );
    assert.equal(
      isTemplateSemanticallyAllowed('title', 24, 'Yıldızların doğuşu hakkında belgesel.').reason,
      'series_episode_mismatch'
    );
    assert.equal(
      isTemplateSemanticallyAllowed('cta', 36, 'Yıldızların doğuşu hakkında belgesel.').allowed,
      false
    );
    assert.equal(
      isTemplateSemanticallyAllowed('title', 24, 'Bu serinin 4. bölümünde galaksilere bakıyoruz.').allowed,
      true
    );

    const noSeriesTop = queryTopTemplatesForScene({
      category: 'title',
      hasSeriesSignal: false,
      limit: 5,
    });
    assert.ok(noSeriesTop.every((c) => !c.entry.requiresSeriesSignal));
  });

  it('excludes multi-slot media templates exceeding available visuals and prevents empty placeholder slots', () => {
    const singleCandidates = queryTopTemplatesForScene({
      category: 'media',
      hasVisuals: true,
      availableVisualCount: 1,
      maxVisualNeed: 4,
      limit: 5,
    });
    assert.ok(singleCandidates.length > 0);
    assert.ok(singleCandidates.every((c) => c.entry.visualNeed <= 1));

    const pickedZeroVisual = pickHardUniqueTemplate({
      preferredType: 'media',
      usedTemplateIds: new Set(),
      recentTemplateKeys: [],
      hasVisuals: true,
      availableUniqueMediaCount: 0,
      hasRealNumbers: false,
      hasSeriesSignal: false,
    });
    assert.notEqual(pickedZeroVisual.type, 'media');

    const oneImg = makeImg('img_only_one');
    const twoSlotScene: MediaScene = {
      id: 'ms_two',
      type: 'media',
      templateId: 9, // 2-slot side-by-side
      mediaId: oneImg.id,
      mediaSlots: [{ mediaId: oneImg.id, muteVideo: true, startOffset: 0 }],
      title: 'Tek Görselli Sahne',
      subtitle: 'İkinci yuva boş olmamalı.',
      duration: 5,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      layout: 'fullscreen',
      fit: 'cover',
      showCaption: true,
      muteVideo: true,
      mediaStartOffset: 0,
    };
    const repairedOne = runFinalIntegrityGate({
      scenes: [twoSlotScene],
      visualItems: [oneImg],
      userPrompt: 'Uzay belgeseli',
      mode: 'repair',
    });
    assert.equal(repairedOne.audit.emptyMediaSlots, 0);
    if (repairedOne.scenes[0].type === 'media') {
      assert.equal(getMediaSlotCount(repairedOne.scenes[0].templateId), 1);
    }

    const noVisualRes = runFinalIntegrityGate({
      scenes: [twoSlotScene],
      visualItems: [],
      userPrompt: 'Uzay belgeseli',
      mode: 'repair',
    });
    assert.equal(noVisualRes.audit.emptyMediaSlots, 0);
    assert.notEqual(noVisualRes.scenes[0].type, 'media');
  });

  it('remaps only destination-schema fields on template swap and logs field provenance', () => {
    clearFieldProvenanceLog();
    const swapped = remapExtraFieldsOnTemplateSwap({
      sceneType: 'title',
      fromTemplateId: 24,
      toTemplateId: 6,
      extraFields: {
        title: 'Ana Başlık',
        epSeries: 'SERİ X',
        epNumber: 'BÖLÜM 34',
      },
      sceneIndex: 0,
      sceneId: 's0',
    });
    assert.ok(swapped.droppedKeys.includes('epSeries'));
    assert.ok(swapped.droppedKeys.includes('epNumber'));

    recordFieldProvenance({
      sceneIndex: 0,
      sceneId: 's0',
      templateId: 24,
      fieldKey: 'epNumber',
      value: 'Bölüm 34',
      source: 'local',
    });
    const records = getFieldProvenanceLog();
    assert.ok(records.some((r) => r.value === 'Bölüm 34' && r.source === 'local'));
    const summary = formatFieldProvenanceSummary(records);
    assert.match(summary, /s0\[t24\]\.epNumber="Bölüm 34" \(local\)/);

    const divRes = enforceVideoWideTemplateDiversity({
      scenes: [
        {
          type: 'title',
          templateId: 24,
          title: 'Tekil Video',
          subtitle: 'Kısa özet',
          duration: 4,
          extraFields: { epSeries: 'SERİ X', epNumber: 'BÖLÜM 34' },
        },
        {
          type: 'title',
          templateId: 6,
          title: 'İkinci Sahne',
          subtitle: 'Başka detay',
          duration: 4,
        },
      ],
      format: '16:9',
      availableVisualCount: 0,
      globalContextText: 'Yıldızların oluşumu hakkında sade video.',
    });
    assert.notEqual(divRes.scenes[0].templateId, 24);
    assert.equal(divRes.scenes[0].extraFields?.epSeries, undefined);
    assert.equal(divRes.scenes[0].extraFields?.epNumber, undefined);
  });

  it('aligns all version files to 1.0.84 / versionCode 85 and preserves latest.json sha256', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
    const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
    const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');

    assert.equal(pkg.version, '1.0.84');
    assert.equal(pkg.versionCode, 85);
    assert.equal(latest.version, '1.0.84');
    assert.equal(latest.versionCode, 85);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.84+85/wero-studio-1.0.84-85.apk'
    );
    assert.equal(
      latest.sha256,
      '5610b0603bf595334f1518a5865613243221e11438bebc258bfed1a39956601d'
    );
    assert.match(gradle, /version:\s*'1\.0\.84',\s*versionCode:\s*85/);
    assert.equal(getCurrentAppVersion(), '1.0.84');
  });
});
