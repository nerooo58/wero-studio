import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSpokenMediaReservationMap,
  extractForbiddenReplacementsFromPrompt,
  isMediaReservedForLaterScene,
  isTemplateSemanticallyAllowed,
  resolveOrientationSafeMediaTemplate,
  resolveSemanticSafeTemplate,
  sanitizeForbiddenTextDeep,
  sanitizeObjectForbiddenWordsRecursive,
} from '../src/aiDirector/editorialGuards';
import { enforceRulebookOnDraft, enforceVideoWideTemplateDiversity } from '../src/aiDirector/planValidator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { getRoleTemplatePool } from '../src/aiDirector/semanticMatcher';
import { MediaItem } from '../src/types';

function makeVisual(
  id: string,
  name: string,
  width: number,
  height: number,
  kind: 'video' | 'image' = 'image'
): MediaItem {
  return {
    id,
    name,
    kind,
    mimeType: kind === 'video' ? 'video/mp4' : 'image/png',
    url: `blob:${id}`,
    width,
    height,
    size: 1024,
  };
}

describe('Editorial Guards (4 Hibrit video kuralı)', () => {
  it('1) Puan/inceleme, artı/eksi ve kurulum şablonlarını bağlam yoksa engeller, bağlam varsa izin verir', () => {
    // Bağlam yok -> engellenmeli ve nötr şablona düşmeli
    assert.equal(isTemplateSemanticallyAllowed('media', 13, 'Takımla yeni oyunumuzu denedik').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('list', 15, 'Ekibimiz haritayı tasarladı').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('list', 25, 'Oyunun renkleri çok canlı').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('stat', 14, 'İlk hafta 1200 oyuncu girdi').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('cta', 18, 'Kanala abone olmayı unutma').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('cta', 28, 'Yorumlarda buluşalım').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('media', 27, 'Yeni karakteri deniyoruz').allowed, false);

    assert.equal(isTemplateSemanticallyAllowed('cards', 12, 'Oyun akıcı ve çok eğlenceli').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('list', 24, 'Yapay zeka sistemi maçları hızlandırıyor').allowed, false);

    assert.equal(isTemplateSemanticallyAllowed('title', 15, 'Wero Studio ile yeni bir bölüm').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('media', 14, 'Ana menüde hızlı geçişler var').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('cards', 15, 'Takas masası çok keyifli').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('list', 13, 'İlk turda puanları topluyoruz').allowed, false);
    assert.equal(isTemplateSemanticallyAllowed('list', 23, 'Arkadaşlarla eğlenceli anlar').allowed, false);

    // Bağlam var -> izin verilmeli
    assert.equal(isTemplateSemanticallyAllowed('media', 13, 'Bu oyuna 9.4/10 inceleme puanı verdim').allowed, true);
    assert.equal(isTemplateSemanticallyAllowed('stat', 14, 'Genel değerlendirme skoru 9.1/10').allowed, true);
    assert.equal(isTemplateSemanticallyAllowed('cards', 12, 'Oyunun artıları ve eksileri neler?').allowed, true);
    assert.equal(isTemplateSemanticallyAllowed('list', 24, 'Avantaj ve dezavantaj karşılaştırması').allowed, true);
    assert.equal(isTemplateSemanticallyAllowed('list', 13, 'Adım adım kurulum rehberi burada').allowed, true);
    assert.equal(isTemplateSemanticallyAllowed('media', 14, 'Nasıl kurulur? Başlangıç adımları').allowed, true);

    // Nötr fallback doğrulaması
    const rev = resolveSemanticSafeTemplate('stat', 14, 'Yeni güncelleme yayında');
    assert.equal(rev.replaced, true);
    assert.equal(rev.templateId, 1);

    const pros = resolveSemanticSafeTemplate('cards', 12, 'AI desteği çok hızlı çalışıyor');
    assert.equal(pros.replaced, true);
    assert.equal(pros.templateId, 6);

    // Diversity pass de bağlamsız özel şablonu düzeltmeli
    const div = enforceVideoWideTemplateDiversity({
      scenes: [
        { type: 'media', templateId: 13, title: 'Yeni Oyunumuz', duration: 4 },
        { type: 'cards', templateId: 12, title: 'Harika AI Özelliği', duration: 4 },
        { type: 'list', templateId: 23, title: 'Eğlenceli Anlar', duration: 4 },
      ],
      format: '16:9',
    });
    assert.notEqual(div.scenes[0].templateId, 13);
    assert.notEqual(div.scenes[1].templateId, 12);
    assert.notEqual(div.scenes[2].templateId, 23);
  });

  it('2) Yatay (width > height) medyayı telefon mockup şablonlarına (#4, #31) koymaz', () => {
    const landscape = makeVisual('v1', 'gameplay.mp4', 1920, 1080, 'video');
    const portrait = makeVisual('v2', 'mobile.mp4', 1080, 1920, 'video');

    const single = resolveOrientationSafeMediaTemplate(4, [landscape]);
    assert.equal(single.replaced, true);
    assert.equal(single.templateId, 1);

    const dual = resolveOrientationSafeMediaTemplate(31, [landscape, portrait]);
    assert.equal(dual.replaced, true);
    assert.equal(dual.templateId, 9);

    assert.equal(resolveOrientationSafeMediaTemplate(4, [portrait]).replaced, false);
    assert.equal(resolveOrientationSafeMediaTemplate(31, [portrait, portrait]).replaced, false);

    // Semantic pool da yatay medyada #4'ü dışlamalı
    const landscapePool = getRoleTemplatePool({
      role: 'media_showcase',
      sceneType: 'media',
      videoStyle: 'energetic_youtube',
      isShort: false,
      requiredMediaSlots: 1,
      isPortraitMedia: false,
    });
    assert.equal(landscapePool.rolePool.includes(4), false);
    assert.equal(landscapePool.categoryPool.includes(4), false);

    // Diversity pass de yatay medya atalı #4 / #31 sahnesini güvenli şablona almalı
    const div = enforceVideoWideTemplateDiversity({
      scenes: [
        { type: 'media', templateId: 4, title: 'Giriş', duration: 4, mediaSlots: [{ mediaId: 'v1' }] },
        {
          type: 'media',
          templateId: 31,
          title: 'Kıyas',
          duration: 4,
          mediaSlots: [{ mediaId: 'v1' }, { mediaId: 'v2' }],
        },
      ],
      format: '16:9',
      visualItems: [landscape, portrait],
    });
    assert.notEqual(div.scenes[0].templateId, 4);
    assert.notEqual(div.scenes[1].templateId, 31);
  });

  it('3) Konuşmada açıkça adı geçen medyayı ilgili sahneye rezerve eder', () => {
    const visuals = [
      makeVisual('m_menu', 'ana_menu_v2.png', 1920, 1080),
      makeVisual('m_lobby', 'bekleme_odasi_ekrani.png', 1920, 1080),
      makeVisual('m_trade', 'takas_masasi_sahne.png', 1920, 1080),
      makeVisual('m_team', 'ekip_tanitim.png', 1920, 1080),
    ];

    const reservations = buildSpokenMediaReservationMap({
      sceneTexts: [
        'Merhaba arkadaşlar bugün ekibimizle buradayız',
        'Şimdi oyunun ana menü ekranına göz atalım',
        'Burası arkadaşlarla toplandığımız bekleme odası',
        'En heyecanlı kısım olan takas masası başladı',
      ],
      visualItems: visuals,
      mediaNotes: {
        m_lobby: { mediaId: 'm_lobby', note: 'Lobi ve bekleme odası görünümü' },
      },
    });

    assert.equal(reservations.get('m_menu'), 1);
    assert.equal(reservations.get('m_lobby'), 2);
    assert.equal(reservations.get('m_trade'), 3);

    assert.equal(isMediaReservedForLaterScene('m_menu', 0, reservations), true);
    assert.equal(isMediaReservedForLaterScene('m_menu', 1, reservations), false);
    assert.equal(isMediaReservedForLaterScene('m_lobby', 1, reservations), true);
    assert.equal(isMediaReservedForLaterScene('m_trade', 2, reservations), true);
    assert.equal(isMediaReservedForLaterScene('m_trade', 3, reservations), false);
  });

  it('4) Yasaklı kelimeleri Türkçe ekli halleriyle ve tüm iç içe alanlarda temizler / güvenli değiştirir', () => {
    const prompt = 'kuzen kelimesini kullanma, kuzen yerine arkadaşlar yaz';
    const replacements = extractForbiddenReplacementsFromPrompt(prompt, ['kuzen']);
    assert.equal(replacements.kuzen, 'arkadaşlar');

    const replaced = sanitizeForbiddenTextDeep(
      'Kuzenlerinizle ve kuzenlerinle hemen oyna, kuzen!',
      ['kuzen'],
      replacements
    );
    assert.equal(replaced.text.toLocaleLowerCase('tr-TR').includes('kuzen'), false);
    assert.equal(replaced.text.includes('Arkadaşlar'), true);
    assert.equal(replaced.text.includes('arkadaşlar'), true);

    const stripped = sanitizeForbiddenTextDeep(
      'Hemen kuzenlerinizle ve kuzenlerle katıl',
      ['kuzen']
    );
    assert.equal(stripped.text.toLocaleLowerCase('tr-TR').includes('kuzen'), false);
    assert.equal(stripped.strippedCount, 2);

    const objRes = sanitizeObjectForbiddenWordsRecursive(
      {
        id: 'scene-kuzen-1',
        mediaId: 'media-kuzen-99',
        fileName: 'kuzen_video.mp4',
        url: 'blob:kuzen',
        kicker: 'KUZENLER',
        title: 'Kuzenlerinle Oyna',
        subtitle: 'Kuzenlerinizle harika maçlar',
        buttonText: 'Kuzenleri Çağır',
        extraFields: {
          badge: 'Kuzen Modu',
          nested: { note: 'En iyi kuzen ekibi' },
          badges: ['Kuzenler için', 'Hızlı Oyun'],
        },
        cards: [{ title: 'Kuzen Turnuvası', description: 'Kuzenlerinle yarış' }],
        items: [{ title: 'Kuzenlerinle sohbet', value: 'Aktif' }],
      },
      ['kuzen'],
      { kuzen: 'arkadaşlar' }
    );

    assert.equal(objRes.value.id, 'scene-kuzen-1');
    assert.equal(objRes.value.mediaId, 'media-kuzen-99');
    assert.equal(objRes.value.fileName, 'kuzen_video.mp4');
    assert.equal(objRes.value.url, 'blob:kuzen');
    assert.equal(objRes.value.title, 'Arkadaşlar Oyna');
    assert.equal(objRes.value.kicker, 'ARKADAŞLAR');
    assert.equal(objRes.value.extraFields.badge, 'Arkadaşlar Modu');
    assert.equal(objRes.value.extraFields.nested.note, 'En iyi arkadaşlar ekibi');
    assert.equal(objRes.value.extraFields.badges[0], 'Arkadaşlar için');
    assert.equal(objRes.value.cards[0].description, 'Arkadaşlar yarış');
    assert.equal(objRes.value.items[0].title, 'Arkadaşlar sohbet');

    const rb = buildPromptRulebook({
      prompt: 'Yasaklı kelimeler: kuzen. kuzen yerine arkadaşlar kullan.',
      format: '16:9',
      videoStyle: 'energetic_youtube',
    });
    const swept = enforceRulebookOnDraft(
      {
        scenes: [
          {
            type: 'cards',
            templateId: 1,
            title: 'Kuzenlerle Başla',
            extraFields: { note: 'Kuzenlerinizle oynayın' },
          },
        ],
      },
      rb
    );
    assert.equal(swept.strippedCount >= 2, true);
    assert.equal(swept.draft.scenes?.[0]?.title?.toLocaleLowerCase('tr-TR').includes('kuzen'), false);
    assert.equal(
      String(swept.draft.scenes?.[0]?.extraFields?.note ?? '')
        .toLocaleLowerCase('tr-TR')
        .includes('kuzen'),
      false
    );
  });
});
