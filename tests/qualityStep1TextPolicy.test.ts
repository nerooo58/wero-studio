import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runFinalIntegrityGate } from '../src/aiDirector/finalIntegrityGate';
import { compactDisplayText } from '../src/aiDirector/localCopywriter';
import {
  collectStockMetadataStrings,
  formatOverlayText,
  hasGroundedNumericSeriesSignal,
  isStockProviderTextLeak,
  toUpperTr,
  trimToCleanBoundary,
} from '../src/aiDirector/textPolicy';
import { getCardsFieldValue } from '../src/scenes/cardsTemplateFields';
import { getCtaFieldValue, hydrateCtaSceneDefaults } from '../src/scenes/ctaTemplateFields';
import { getListFieldValue } from '../src/scenes/listTemplateFields';
import { getMediaFieldValue } from '../src/scenes/mediaTemplateFields';
import { getStatFieldValue } from '../src/scenes/statTemplateFields';
import { getTitleFieldValue, hydrateTitleSceneDefaults } from '../src/scenes/titleTemplateFields';
import { CardsScene, CtaScene, ListScene, MediaItem, MediaScene, StatScene, TitleScene } from '../src/types';

describe('Kalite İyileştirme Adım 1 — Default Leaks, Stock Metadata & TextPolicy', () => {
  it('never leaks curated template default values into title or CTA production output', () => {
    const emptyTitle: TitleScene = {
      id: 't1',
      type: 'title',
      templateId: 1,
      kicker: '',
      title: '',
      subtitle: '',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    const hydratedTitle = hydrateTitleSceneDefaults(emptyTitle, 1);
    assert.equal(getTitleFieldValue(hydratedTitle, 'title'), '');
    assert.equal(getTitleFieldValue(hydratedTitle, 'kicker'), '');
    assert.equal(getTitleFieldValue(hydratedTitle, 'subtitle'), '');
    assert.notEqual(getTitleFieldValue(hydratedTitle, 'title'), 'KARANLIK SOKAKLAR');
    assert.notEqual(getTitleFieldValue(hydratedTitle, 'kicker'), 'BÖLÜM 07');

    const emptyCta: CtaScene = {
      id: 'c1',
      type: 'cta',
      templateId: 21,
      title: '',
      subtitle: '',
      channelName: '',
      handle: '',
      buttonText: '',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    const hydratedCta = hydrateCtaSceneDefaults(emptyCta, 24);
    assert.equal(getCtaFieldValue(hydratedCta, 'question'), '');
    assert.equal(getCtaFieldValue(hydratedCta, 'nextVideoTitle'), '');
    assert.equal(getCtaFieldValue(hydratedCta, 'epCurrent'), '');
    assert.equal(getCtaFieldValue(hydratedCta, 'epTotal'), '');
    assert.equal(getCtaFieldValue(hydratedCta, 'badge'), '');

    const emptyCards: CardsScene = {
      id: 'cd1',
      type: 'cards',
      templateId: 1,
      title: '',
      subtitle: '',
      cards: [],
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    assert.equal(getCardsFieldValue(emptyCards, 'card1Title'), '');

    const emptyList: ListScene = {
      id: 'l1',
      type: 'list',
      templateId: 1,
      title: '',
      subtitle: '',
      style: 'numbered',
      items: [],
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    assert.equal(getListFieldValue(emptyList, 'item1Title'), '');

    const emptyMedia: MediaScene = {
      id: 'm1',
      type: 'media',
      templateId: 1,
      title: '',
      subtitle: '',
      duration: 4,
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
    assert.equal(getMediaFieldValue(emptyMedia, 'kicker'), '');

    const emptyStat: StatScene = {
      id: 's1',
      type: 'stat',
      templateId: 1,
      title: '',
      subtitle: '',
      value: 0,
      prefix: '',
      suffix: '',
      decimals: 0,
      barProgress: 0,
      showBar: false,
      unitLabel: '',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    assert.equal(getStatFieldValue(emptyStat, 'kicker'), '');
  });

  it('enforces unified TextPolicy punctuation, boundary trimming, and Turkish casing', () => {
    // Title strips trailing single period, keeps ? ! … and smart quotes
    assert.equal(formatOverlayText('Büyük Keşif.', { kind: 'title' }), 'Büyük Keşif');
    assert.equal(formatOverlayText('Nasıl Başladı?', { kind: 'title' }), 'Nasıl Başladı?');
    assert.equal(formatOverlayText('İnanılmaz Son!', { kind: 'title' }), 'İnanılmaz Son!');
    assert.equal(formatOverlayText('“Sessiz Anlar…”', { kind: 'title' }), '“Sessiz Anlar…”');
    assert.equal(formatOverlayText('‘Gizli Detay.’', { kind: 'title' }), '‘Gizli Detay’');

    // Subtitle and card keep sentence-ending punctuation (. ? ! …)
    assert.equal(
      formatOverlayText('Bu keşif tüm dengeleri değiştirdi.', { kind: 'subtitle' }),
      'Bu keşif tüm dengeleri değiştirdi.'
    );
    assert.equal(
      formatOverlayText('Sonuç herkesi şaşırttı!', { kind: 'card' }),
      'Sonuç herkesi şaşırttı!'
    );
    assert.equal(
      formatOverlayText('Devamı gelecek mi?', { kind: 'card' }),
      'Devamı gelecek mi?'
    );

    // Dangling clause connectors are stripped without erasing terminal periods
    assert.equal(formatOverlayText('Kısa bir özet,', { kind: 'subtitle' }), 'Kısa bir özet');

    // Never cuts mid-word
    const cut = trimToCleanBoundary('Tarih boyunca şehirler büyüdü ve yeni yollar açıldı.', {
      maxChars: 24,
    });
    assert.equal(cut.trimmed, true);
    assert.equal(cut.text, 'Tarih boyunca şehirler');

    // Turkish uppercase preserves İ/I and diacritics
    assert.equal(toUpperTr('ışık işık ığdır şehir özgürlük çınar'), 'IŞIK İŞIK IĞDIR ŞEHİR ÖZGÜRLÜK ÇINAR');

    // compactDisplayText delegates to TextPolicy
    assert.equal(compactDisplayText('Yeni bir dönem başladı.', 60, 'card'), 'Yeni bir dönem başladı.');
    assert.equal(compactDisplayText('Yeni Bir Dönem.', 60, 'title'), 'Yeni Bir Dönem');
  });

  it('blocks stock provider metadata from leaking into on-screen scene text', () => {
    const stockItem: MediaItem = {
      id: 'stock_1',
      name: 'aerial city night skyline.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:stock_1',
      size: 500_000,
      isTemporaryStock: true,
      stockAttribution: {
        provider: 'pexels',
        id: '991',
        author: 'Demo Author',
        sourceUrl: 'https://example.com',
        kind: 'video',
        description: 'Aerial view of glowing city skyline at midnight traffic',
        tags: ['aerial', 'city', 'skyline', 'night'],
        matchedQuery: 'city night skyline',
      },
    };
    const stockStrings = collectStockMetadataStrings(stockItem);
    assert.equal(isStockProviderTextLeak('Aerial view of glowing city skyline at midnight traffic', stockStrings), true);
    assert.equal(isStockProviderTextLeak('aerial city night skyline', stockStrings), true);
    assert.equal(isStockProviderTextLeak('Yıldızların doğuş süreci', stockStrings), false);

    const leakedScene: MediaScene = {
      id: 'ms1',
      type: 'media',
      templateId: 1,
      mediaId: stockItem.id,
      mediaSlots: [{ mediaId: stockItem.id, muteVideo: true, startOffset: 0 }],
      title: 'Aerial city night skyline',
      subtitle: 'Aerial view of glowing city skyline at midnight traffic',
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

    const auditOnly = runFinalIntegrityGate({
      scenes: [leakedScene],
      visualItems: [stockItem],
      userPrompt: 'Uzay hakkında kısa video hazırla',
      mode: 'audit_only',
    });
    assert.ok((auditOnly.audit.stockMetadataLeaksStripped ?? 0) >= 2);
    assert.equal(auditOnly.scenes[0].title, 'Aerial city night skyline');

    const repaired = runFinalIntegrityGate({
      scenes: [leakedScene],
      visualItems: [stockItem],
      userPrompt: 'Uzay hakkında kısa video hazırla',
      mode: 'repair',
    });
    assert.ok((repaired.audit.filenameLeaksStripped ?? 0) >= 1);
    assert.ok((repaired.audit.stockMetadataLeaksStripped ?? 0) >= 1);
    assert.notEqual(repaired.scenes[0].title, 'Aerial city night skyline');
    assert.notEqual(repaired.scenes[0].subtitle, 'Aerial view of glowing city skyline at midnight traffic');
  });

  it('rejects ungrounded numeric/series labels and strips them in finalIntegrityGate', () => {
    assert.equal(hasGroundedNumericSeriesSignal('BÖLÜM 07', 'Bugün yıldızların oluşumunu inceliyoruz.'), false);
    assert.equal(hasGroundedNumericSeriesSignal('Tamamlanan 3 / 4', 'Kısa doğa belgeseli'), false);
    assert.equal(hasGroundedNumericSeriesSignal('Adım 2', 'Hiç sayı olmayan anlatım metni.'), false);
    assert.equal(hasGroundedNumericSeriesSignal('BÖLÜM 07', 'Bu serinin 7. bölümünde galaksilere bakıyoruz.'), true);
    assert.equal(hasGroundedNumericSeriesSignal('Büyük Keşif', 'Sayı içermeyen başlık'), true);

    const titleScene: TitleScene = {
      id: 'ts1',
      type: 'title',
      templateId: 1,
      kicker: 'BÖLÜM 07',
      title: 'Adım 2: Derin Uzay',
      subtitle: 'Tamamlanan 3 / 4',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    };
    const res = runFinalIntegrityGate({
      scenes: [titleScene],
      visualItems: [],
      userPrompt: 'Derin uzay hakkında bilgilendirici video yap.',
      mode: 'repair',
    });
    assert.ok((res.audit.ungroundedSeriesLabelsStripped ?? 0) >= 3);
    assert.equal((res.scenes[0] as TitleScene).kicker, '');
    assert.ok(!res.scenes[0].title.includes('Adım 2'));
    assert.ok(!(res.scenes[0].subtitle || '').includes('3 / 4'));
  });
});
