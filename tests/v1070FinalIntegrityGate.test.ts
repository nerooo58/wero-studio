import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  computeWordOverlapRatio,
  isDuplicateNormalizedText,
  normalizeTurkishTextForDedup,
  runFinalIntegrityGate,
} from '../src/aiDirector/finalIntegrityGate';
import {
  parseEditingIntentSpec,
  runIntentCompliancePatchLoop,
} from '../src/aiDirector/intentAudit';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { ResearchFact } from '../src/aiDirector/types';
import { getResolvedMediaSlots } from '../src/scenes/mediaSlots';
import { MediaItem, MediaScene, Scene } from '../src/types';

function makeStockImage(id: string): MediaItem {
  return {
    id,
    name: `${id}.jpg`,
    kind: 'image',
    mimeType: 'image/jpeg',
    url: `blob:${id}`,
    size: 120_000,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
  };
}

function makeMediaScene(partial: Partial<MediaScene> & { id: string; templateId: number }): MediaScene {
  return {
    type: 'media',
    title: partial.title ?? 'Başlık',
    subtitle: partial.subtitle ?? 'Alt metin',
    duration: partial.duration ?? 4,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: true,
    muteVideo: true,
    mediaStartOffset: 0,
    ...partial,
  };
}

const SAMPLE_FACTS: ResearchFact[] = [
  {
    id: 'fact_1',
    title: 'Asteroit Çarpması',
    sourceTitle: 'Asteroit Çarpması (Wikipedia)',
    lang: 'tr',
    sourceUrl: 'https://tr.wikipedia.org/wiki/Asteroit',
    summary:
      'Chicxulub krateri altmış altı milyon yıl önce oluştu. Çarpma sonrası gökyüzü yoğun toz bulutuyla kaplandı. Küresel sıcaklıklar hızla düştü ve bitkiler güneş ışığı alamadı.',
    numbers: [{ raw: '66 milyon yıl', value: 66_000_000, unit: 'yıl' }],
  },
  {
    id: 'fact_2',
    title: 'Volkanik Patlamalar',
    sourceTitle: 'Deccan Tuzakları (Wikipedia)',
    lang: 'tr',
    sourceUrl: 'https://tr.wikipedia.org/wiki/Deccan',
    summary:
      'Deccan lav akıntıları yüz binlerce yıl boyunca gaz salınımı yaptı. Okyanusların kimyası değişti ve besin zinciri büyük darbe aldı.',
    numbers: [{ raw: '600 bin yıl', value: 600_000, unit: 'yıl' }],
  },
];

describe('Wero Studio v1.0.70 — Sıfır Boş Slot, Tekrarsız Şablon/Medya/Yazı & Split-Scene Düzeltmesi', () => {
  it('getResolvedMediaSlots focusX, focusY ve kenBurns alanlarını korur', () => {
    const sc = makeMediaScene({
      id: 's1',
      templateId: 9, // 2-slot template
      mediaSlots: [
        { mediaId: 'm1', muteVideo: true, startOffset: 0, focusX: 0.32, focusY: 0.4, kenBurns: true },
        { mediaId: 'm2', muteVideo: true, startOffset: 0, focusX: 0.68, focusY: 0.55, kenBurns: true },
      ],
    });
    const resolved = getResolvedMediaSlots(sc);
    assert.equal(resolved.length, 2);
    assert.equal(resolved[0].focusX, 0.32);
    assert.equal(resolved[0].kenBurns, true);
    assert.equal(resolved[1].focusX, 0.68);
    assert.equal(resolved[1].kenBurns, true);
  });

  it('Final Slot Hydration Gate boş veya çoklu slotlu "Medya İçeriği" boşluklarını 0 yapar', () => {
    const visuals = [makeStockImage('m1'), makeStockImage('m2'), makeStockImage('m3'), makeStockImage('m4')];
    const scenes: Scene[] = [
      makeMediaScene({
        id: 'sc1',
        templateId: 14, // 3-slot template, left EMPTY!
        title: 'Asteroit Etkisi',
        subtitle: 'Gökyüzü toz bulutuyla kaplandı',
        mediaSlots: [{ mediaId: 'm1', muteVideo: true, startOffset: 0 }],
      }),
      makeMediaScene({
        id: 'sc2',
        templateId: 14, // duplicate multi-slot template + invalid mediaId
        title: 'Asteroit Etkisi', // duplicate title
        subtitle: 'Gökyüzü toz bulutuyla kaplandı',
        mediaSlots: [{ mediaId: 'MISSING_ID', muteVideo: true, startOffset: 0 }],
      }),
      makeMediaScene({
        id: 'sc3',
        templateId: 1,
        title: 'Karanlık Yıllar',
        subtitle: 'Sıcaklık hızla düştü',
        mediaSlots: [],
      }),
    ];

    const res = runFinalIntegrityGate({
      scenes,
      visualItems: visuals,
      researchFacts: SAMPLE_FACTS,
      userPrompt: 'Dinozorlar neden yok oldu?',
      targetTemplatesCount: 3,
      heroMediaId: 'm1',
    });

    assert.equal(res.audit.emptyMediaSlots, 0, 'Hiçbir boş medya slotu kalmamalı');
    assert.equal(res.audit.repeatedTemplatesCount, 0, 'Hiçbir şablon tekrarlanmamalı');
    assert.equal(res.audit.adjacentRepeatedMediaCount, 0, 'Ardışık medya tekrarı 0 olmalı');
    assert.equal(res.audit.repeatedTextCount, 0, 'Tekrarlanan yazı 0 olmalı');

    for (const sc of res.scenes) {
      if (sc.type === 'media') {
        assert.ok(sc.mediaSlots && sc.mediaSlots.length > 0);
        for (const sl of sc.mediaSlots) {
          assert.ok(sl.mediaId && visuals.some((v) => v.id === sl.mediaId));
        }
      }
    }
  });

  it('Ardışık aynı medya kullanan sahneleri yasaklar ve >= %65 metin örtüşmesini yakalar', () => {
    const normA = normalizeTurkishTextForDedup('Dinozorların Büyük Sonu!');
    const normB = normalizeTurkishTextForDedup('dinozorlarin buyuk sonu');
    assert.equal(normA, normB);

    const overlap = computeWordOverlapRatio(
      'Dinozorların yok oluşuna asteroit neden oldu',
      'Asteroit çarpması dinozorların yok oluşuna neden oldu'
    );
    assert.ok(overlap >= 0.65, `Beklenen >= 0.65 örtüşme, ölçülen: ${overlap}`);
    assert.equal(
      isDuplicateNormalizedText(
        'Asteroit çarpması dinozorların yok oluşuna neden oldu',
        new Set([normalizeTurkishTextForDedup('Dinozorların yok oluşuna asteroit neden oldu')])
      ),
      true
    );

    const visuals = [makeStockImage('a'), makeStockImage('b'), makeStockImage('c')];
    const scenes: Scene[] = [
      makeMediaScene({
        id: 's1',
        templateId: 1,
        title: 'Asteroit Etkisi Başlıyor',
        subtitle: 'İlk darbe yeryüzünü sarstı',
        mediaId: 'a',
        mediaSlots: [{ mediaId: 'a', muteVideo: true, startOffset: 0 }],
      }),
      makeMediaScene({
        id: 's2',
        templateId: 1,
        title: 'Asteroit etkisi başlıyor!', // >65% overlap
        subtitle: 'İlk darbe yeryüzünü sarstı',
        mediaId: 'a', // adjacent repeat!
        mediaSlots: [{ mediaId: 'a', muteVideo: true, startOffset: 0 }],
      }),
    ];

    const res = runFinalIntegrityGate({
      scenes,
      visualItems: visuals,
      researchFacts: SAMPLE_FACTS,
      userPrompt: 'Dinozor belgeseli',
    });

    assert.equal(res.audit.adjacentRepeatedMediaCount, 0);
    assert.equal(res.audit.repeatedTemplatesCount, 0);
    assert.equal(res.audit.repeatedTextCount, 0);
    assert.notEqual(
      (res.scenes[0] as MediaScene).mediaId,
      (res.scenes[1] as MediaScene).mediaId
    );
    assert.notEqual(res.scenes[0].title, res.scenes[1].title);
  });

  it('Split-scene minTemplates=12 bölmesi parent metnini, şablonunu ve medyasını ASLA kopyalamaz', () => {
    const prompt = 'Dinozorlar neden yok oldu? En az 12 farklı şablon kullan.';
    const rulebook = buildPromptRulebook({ prompt, format: '16:9', videoStyle: 'documentary' });
    const intentSpec = parseEditingIntentSpec({
      prompt,
      format: '16:9',
      videoStyle: 'documentary',
      rulebook,
    });
    const visuals = Array.from({ length: 8 }, (_, i) => makeStockImage(`stk_${i + 1}`));

    const loopRes = runIntentCompliancePatchLoop({
      draft: {
        summary: 'Dinozor belgeseli',
        scenes: [
          { type: 'title', templateId: 1, title: 'Büyük Yok Oluş', subtitle: 'Giriş', duration: 6 },
          {
            type: 'media',
            templateId: 1,
            title: 'Asteroit Çarpması',
            subtitle: 'Karanlık bulutlar dünyayı sardı',
            duration: 14,
            mediaSlots: [{ mediaId: 'stk_1', fileName: 'stk_1.jpg', startOffset: 0 }],
          },
          {
            type: 'media',
            templateId: 2,
            title: 'Volkanik Zincir',
            subtitle: 'Atmosfer tamamen değişti',
            duration: 14,
            mediaSlots: [{ mediaId: 'stk_2', fileName: 'stk_2.jpg', startOffset: 0 }],
          },
          { type: 'cta', templateId: 1, title: 'Teşekkürler', subtitle: 'Abone ol', duration: 4 },
        ],
      },
      intentSpec,
      rulebook,
      format: '16:9',
      speechClips: [],
      subtitles: [],
      visualItems: visuals,
      mediaNotes: {},
      contentCards: [],
      virtualClips: [],
      userPrompt: prompt,
      researchFacts: SAMPLE_FACTS,
      maxRounds: 2,
    });

    const draftScenes = loopRes.draft.scenes ?? [];
    assert.ok(draftScenes.length >= 12);

    const tplKeys = new Set(draftScenes.map((s) => `${s.type}:${s.templateId ?? 1}`));
    assert.equal(tplKeys.size, draftScenes.length, 'Tüm şablonlar benzersiz olmalı');

    const titleSet = new Set<string>();
    for (let i = 0; i < draftScenes.length; i += 1) {
      const sc = draftScenes[i];
      const tn = normalizeTurkishTextForDedup(sc.title || '');
      assert.equal(titleSet.has(tn), false, `Bölünen sahne başlığı kopyalanmamalı: ${sc.title}`);
      titleSet.add(tn);

      if (i > 0 && sc.type === 'media' && draftScenes[i - 1].type === 'media') {
        const prevId = draftScenes[i - 1].mediaSlots?.[0]?.mediaId;
        const curId = sc.mediaSlots?.[0]?.mediaId;
        assert.notEqual(curId, prevId, 'Bölünen alt sahne parent medyasını kopyalamamalı');
      }
    }
  });

  it('Sürüm dosyaları v1.0.75 / versionCode 76 ile tutarlıdır ve sha256 korunmuştur', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
    const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
    const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
    const storage = readFileSync(resolve('src/storage/studioStorage.ts'), 'utf8');
    const logger = readFileSync(resolve('src/diagnostics/crashLogger.ts'), 'utf8');

    assert.equal(pkg.version, '1.0.79');
    assert.equal(pkg.versionCode, 80);
    assert.equal(latest.version, '1.0.79');
    assert.equal(latest.versionCode, 80);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.79+80/wero-studio-1.0.79-80.apk'
    );
    assert.equal(
      latest.sha256,
      '731cb582b90001700bd4a67ace167bf51a29d6ecf44d6e96faeb0fbc2dfc6f9c'
    );
    assert.match(gradle, /version:\s*'1\.0\.79',\s*versionCode:\s*80/);
    assert.match(storage, /'1\.0\.79'/);
    assert.match(logger, /'1\.0\.79'/);
    assert.match(logger, /:\s*80;/);
  });
});
