import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractJsonObjectFromText,
  isRawCameraFileName,
  validateAndBuildDirectorPlan,
} from '../src/aiDirector/planValidator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import {
  TRANSITION_FAMILIES,
  enforceTransitionFamilyOnDraftScenes,
} from '../src/engine/transitionFamilies';
import type { MediaItem } from '../src/types';

function makeVisual(id: string, name: string, kind: 'image' | 'video' = 'image', duration?: number): MediaItem {
  return {
    id,
    name,
    kind,
    url: `blob:test/${id}`,
    mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
    size: 1000,
    width: 1080,
    height: 1920,
    duration,
  };
}

describe('planValidator — Temizlik, Şablon Doğrulama ve Geçiş Ailesi', () => {
  it('örnek oyun/uygulama varsayılanlarını ve yasaklı yer tutucuları temizler', () => {
    const rulebook = buildPromptRulebook({
      prompt: 'Ürün incelemesi yap, "saçma" kelimesi geçmesin.',
      format: '9:16',
      videoStyle: 'shorts_fast',
    });

    const plan = validateAndBuildDirectorPlan({
      raw: {
        scenes: [
          { type: 'title', templateId: 21, title: 'Yeni Bölüm', extraFields: {} },
          { type: 'media', templateId: 1, title: 'IMG_20261228_1234.jpg', duration: 4 },
          { type: 'cards', templateId: 21, title: 'Cyber Horizon', subtitle: 'Hız • Güven • Kalite', extraFields: {} },
          { type: 'cards', templateId: 4, title: 'Avantajlar', subtitle: 'Düşük maliyet, Yüksek performans, Kolay kurulum' },
          { type: 'list', templateId: 1, title: 'Adımlar', subtitle: 'Planla; Çek; Paylaş' },
          { type: 'stat', templateId: 28, title: 'saçma Büyüme', value: 85, extraFields: { leftBadge: 'ÖNCE' } },
          { type: 'cta', templateId: 1, channelName: 'Kanal Adınız', handle: '@kanaladiniz' },
        ],
      },
      format: '9:16',
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: [],
      transcripts: [],
      providerUsed: 'groq',
      modelUsed: 'mock-model',
      userPrompt: 'Ürün incelemesi yap, "saçma" kelimesi geçmesin.',
      rulebook,
    });

    const serialized = JSON.stringify(plan).toLocaleLowerCase('tr-TR');
    for (const forbidden of [
      'cyber horizon',
      'cyber frontier',
      'nova games',
      'wero cup',
      'valkyrie rifle',
      '@kanaladiniz',
      'kanal adınız',
      'sahneyi seçin',
      'medyanızı ekleyin',
      'videoyu indirin',
      'tarayıcıda çalışır',
      'cihaz içi üretim',
      'img_20261228',
    ]) {
      assert.ok(!serialized.includes(forbidden), `yasaklı yer tutucu sızdı: ${forbidden}`);
    }
    assert.ok(plan.scenes.every((s) => s.type !== 'media'), '0 görselde media sahnesi olmamalı');
    const cards4 = plan.scenes.find((s) => s.type === 'cards' && s.templateId === 4);
    const list1 = plan.scenes.find((s) => s.type === 'list' && s.templateId === 1);
    assert.ok(cards4 && cards4.type === 'cards');
    assert.ok(list1 && list1.type === 'list');
    assert.equal(cards4.cards.length, 3);
    assert.equal(list1.items.length, 3);
  });

  it('21-40 çoklu alanlı şablonu >=%55 dolulukta tutar, eksik alanlara boş string yazar ve skorları korur', () => {
    assert.equal(isRawCameraFileName('IMG_20261228_0001.jpg'), true);
    assert.equal(isRawCameraFileName('VID_0099.mp4'), true);
    assert.equal(isRawCameraFileName('9.4 / 10'), false);

    const plan = validateAndBuildDirectorPlan({
      raw: {
        scenes: [
          {
            type: 'cards',
            templateId: 21,
            title: 'Proje Özeti',
            subtitle: 'Kendi uygulamamızın kısa özeti',
            duration: 5,
            transition: 'zoomIn',
            extraFields: {
              categoryTag: 'PROJE KÜNYESİ',
              genreBadge: 'MOBİL UYGULAMA',
              devYear: 'Özel Stüdyo • 2026',
              scoreValue: '9.4 / 10',
            },
          },
        ],
      },
      format: '16:9',
      visualItems: [],
      mediaNotes: {},
      speechClips: [],
      subtitles: [],
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'mock-gemini',
    });

    const cards = plan.scenes[0];
    assert.equal(cards.type, 'cards');
    assert.equal(cards.templateId, 21);
    assert.equal(cards.extraFields?.sizePrice, '');
    assert.equal(cards.extraFields?.scoreLabel, '');
    assert.equal(cards.extraFields?.scoreValue, '9.4 / 10');
  });

  it('tüm yüklenen görsel/videoları eksiksiz yerleştirir ve sıfır boş yuva bırakır', () => {
    const visuals = [
      makeVisual('v1', 'IMG_20261228_0001.jpg', 'image'),
      makeVisual('v2', 'kapak_cizim.png', 'image'),
      makeVisual('v3', 'VID_0099.mp4', 'video', 6.5),
    ];

    const plan = validateAndBuildDirectorPlan({
      raw: {
        scenes: [
          { type: 'title', templateId: 1, title: 'Başlangıç', duration: 3, transition: 'fade' },
          {
            type: 'media',
            templateId: 24, // 4 slots requested but only 3 files exist
            title: 'IMG_20261228_0001.jpg',
            duration: 5,
            transition: 'slideLeft',
            mediaSlots: [{ mediaId: 'v1' }],
          },
          { type: 'cta', templateId: 1, title: 'Takip Et', duration: 3, transition: 'fade' },
        ],
      },
      format: '16:9',
      visualItems: visuals,
      mediaNotes: {
        v1: { mediaId: 'v1', displayName: 'IMG_20261228_0001.jpg', note: 'İlk ekran' },
      },
      speechClips: [],
      subtitles: [],
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'mock-gemini',
    });

    const placed = new Set<string>();
    for (const s of plan.scenes) {
      if (s.type === 'media') {
        for (const sl of s.mediaSlots || []) {
          assert.ok(sl.mediaId, 'boş medya yuvası olmamalı');
          placed.add(sl.mediaId!);
        }
      }
    }
    assert.equal(placed.size, 3);
    assert.equal(plan.scenes[plan.scenes.length - 1].type, 'cta');
  });

  it('geçiş ailesini tek ailede tutar ve arka arkaya tekrarı önler', () => {
    const family = TRANSITION_FAMILIES.shorts_punch;
    const raw = [
      { transition: 'fade' },
      { transition: 'whipPan' },
      { transition: 'whipPan' },
      { transition: 'none' },
      { transition: 'letterboxShutter' },
    ];
    const res = enforceTransitionFamilyOnDraftScenes(raw, family);
    const allowed = new Set([...family.transitions, 'none']);
    for (let i = 0; i < res.scenes.length; i++) {
      assert.ok(allowed.has(res.scenes[i].transition!), 'tüm geçişler seçili ailede olmalı');
      if (i > 0) {
        assert.notEqual(res.scenes[i].transition, res.scenes[i - 1].transition, 'ardışık geçiş tekrarı olmamalı');
      }
    }
  });

  it('JSON çıkarıcı markdown kod bloklarını ve <think> etiketlerini temizler', () => {
    const parsed = extractJsonObjectFromText(
      '<think>düşünce</think>\nİşte plan:\n```json\n{"summary":"Test","scenes":[{"type":"title","templateId":1,"title":"Merhaba"}]}\n```'
    );
    assert.equal(parsed.summary, 'Test');
    assert.equal(parsed.scenes?.length, 1);
  });
});
