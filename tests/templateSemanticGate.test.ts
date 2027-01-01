import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAFE_NEUTRAL_TEMPLATE,
  hasSeriesEpisodeIntent,
  isTemplateSemanticallyAllowed,
} from '../src/aiDirector/editorialGuards';
import { remapExtraFieldsOnTemplateSwap } from '../src/aiDirector/fieldProvenance';
import { enforceVideoWideTemplateDiversity } from '../src/aiDirector/planValidator';
import { createTemplateVarietyTracker } from '../src/aiDirector/semanticMatcher';
import { hydrateTitleSceneDefaults, getTitleFieldValue } from '../src/scenes/titleTemplateFields';
import { hydrateCardsSceneDefaults } from '../src/scenes/cardsTemplateFields';
import { hydrateListSceneDefaults } from '../src/scenes/listTemplateFields';
import { hydrateMediaSceneDefaults } from '../src/scenes/mediaTemplateFields';
import { hydrateStatSceneDefaults } from '../src/scenes/statTemplateFields';
import { hydrateCtaSceneDefaults } from '../src/scenes/ctaTemplateFields';
import type {
  CardsScene,
  CtaScene,
  ListScene,
  MediaScene,
  StatScene,
  TitleScene,
} from '../src/types';

describe('templateSemanticGate', () => {
  it('a) blocks epNumber/epSeries templates when there is no explicit numbered episode/series signal', () => {
    // Bare keywords WITHOUT a number must NOT unlock series/episode templates
    assert.equal(hasSeriesEpisodeIntent('Yıldızların doğuşu hakkında belgesel.'), false);
    assert.equal(hasSeriesEpisodeIntent('Wero Studio ile yeni bir bölüm'), false);
    assert.equal(hasSeriesEpisodeIntent('Bu bölümde yeni özellikleri inceliyoruz'), false);
    assert.equal(hasSeriesEpisodeIntent('Harika bir seri başlıyor'), false);
    assert.equal(hasSeriesEpisodeIntent('Yeni sezon yakında'), false);
    assert.equal(hasSeriesEpisodeIntent('Devlog güncellemesi'), false);
    assert.equal(hasSeriesEpisodeIntent('Episode review coming soon'), false);

    // Explicit keyword + number MUST unlock series/episode templates
    assert.equal(hasSeriesEpisodeIntent('Bu serinin 4. bölümünde galaksilere bakıyoruz.'), true);
    assert.equal(hasSeriesEpisodeIntent('Bölüm 7 başlıyor'), true);
    assert.equal(hasSeriesEpisodeIntent('Sezon 2 açılışı'), true);
    assert.equal(hasSeriesEpisodeIntent('Episode 12 summary'), true);
    assert.equal(hasSeriesEpisodeIntent('Devlog #12 performans artışı'), true);
    assert.equal(hasSeriesEpisodeIntent('Seri 3 başlangıç'), true);

    assert.equal(
      isTemplateSemanticallyAllowed('title', 24, 'Bu bölümde yeni özellikleri inceliyoruz').allowed,
      false
    );
    assert.equal(
      isTemplateSemanticallyAllowed('title', 24, 'Bu bölümde yeni özellikleri inceliyoruz').reason,
      'series_episode_mismatch'
    );

    // Diversity pass must replace episode template 24 even after an earlier numbered scene seeded the bag
    const res = enforceVideoWideTemplateDiversity({
      format: '16:9',
      videoStyle: 'documentary',
      seed: 42,
      scenes: [
        {
          type: 'title',
          templateId: 24,
          duration: 4,
          title: 'Bölüm 4: Galaksiler',
          subtitle: 'Bu serinin 4. bölümünde galaksileri inceliyoruz.',
          extraFields: { epSeries: 'UZAY', epNumber: 'BÖLÜM 04' },
        },
        {
          type: 'title',
          templateId: 24,
          duration: 4,
          title: 'Yeni Bölüm Analizi',
          subtitle: 'Bu bölümde sadece genel değerlendirme yapıyoruz.',
          extraFields: { epSeries: 'KARANLIK SOKAKLAR', epNumber: 'BÖLÜM 07' },
        },
      ],
    });

    assert.equal(res.scenes[0].templateId, 24);
    assert.notEqual(res.scenes[1].templateId, 24);
    assert.notEqual(res.scenes[1].templateId, 12);
    assert.notEqual(res.scenes[1].templateId, 36);

    // Tracker itself must never leak a cached bag template outside the caller's eligible set
    const tracker = createTemplateVarietyTracker(99);
    tracker.pickNext({
      sceneType: 'title',
      rolePool: [24],
      categoryPool: [24, 6],
      bagKey: 'div:title:1',
    });
    const nextPick = tracker.pickNext({
      sceneType: 'title',
      rolePool: [6],
      categoryPool: [6, 1],
      bagKey: 'div:title:1',
    });
    assert.notEqual(nextPick, 24);
    assert.ok([6, 1].includes(nextPick));
  });

  it('b) falls back to the plain title template when no semantically eligible candidate exists', () => {
    const res = enforceVideoWideTemplateDiversity({
      format: '16:9',
      videoStyle: 'documentary',
      availableVisualCount: 0,
      scenes: [
        {
          type: 'media',
          templateId: 13,
          duration: 4,
          title: 'Genel Sahne',
          subtitle: 'Sayısal veya inceleme sinyali yok.',
          extraFields: { scoreBadge: '9/10' },
        },
        {
          type: 'title',
          templateId: 1,
          duration: 4,
          title: 'Giriş',
          subtitle: 'Basit açılış',
        },
      ],
    });

    assert.equal(res.scenes[0].type, 'title');
    assert.equal(res.scenes[0].templateId, SAFE_NEUTRAL_TEMPLATE.title);
    assert.equal(
      isTemplateSemanticallyAllowed('title', res.scenes[0].templateId, 'Genel Sahne', 0).allowed,
      true
    );
    assert.equal(res.scenes[0].extraFields?.scoreBadge, undefined);
  });

  it('c) strips incompatible extraFields on template swap via remapExtraFieldsOnTemplateSwap', () => {
    const swap = remapExtraFieldsOnTemplateSwap({
      sceneType: 'title',
      fromTemplateId: 24,
      toTemplateId: SAFE_NEUTRAL_TEMPLATE.title,
      extraFields: {
        epSeries: 'SERİ A',
        epNumber: 'BÖLÜM 09',
        epPrevNote: 'Önceki not',
      },
      sceneIndex: 0,
    });

    assert.equal(swap.remapped, undefined);
    assert.deepEqual(swap.keptKeys, []);
    assert.ok(swap.droppedKeys.includes('epSeries'));
    assert.ok(swap.droppedKeys.includes('epNumber'));
    assert.ok(swap.droppedKeys.includes('epPrevNote'));

    const divRes = enforceVideoWideTemplateDiversity({
      format: '16:9',
      videoStyle: 'documentary',
      scenes: [
        {
          type: 'title',
          templateId: 24,
          duration: 4,
          title: 'Genel Açılış',
          subtitle: 'Seri numarası içermeyen sade bir video konusu.',
          extraFields: {
            epSeries: 'KARANLIK SOKAKLAR',
            epNumber: 'BÖLÜM 07',
          },
        },
        {
          type: 'title',
          templateId: 2,
          duration: 4,
          title: 'Devam',
          subtitle: 'İkinci sahne.',
        },
      ],
    });

    assert.notEqual(divRes.scenes[0].templateId, 24);
    assert.equal(divRes.scenes[0].extraFields?.epSeries, undefined);
    assert.equal(divRes.scenes[0].extraFields?.epNumber, undefined);
  });

  it('d) does not inject schema defaultValue into scene fields when left empty', () => {
    const baseCommon = {
      id: 'sc_1',
      title: '',
      subtitle: '',
      duration: 4,
      transition: 'fade' as const,
      transitionDuration: 0.4,
      motionStyle: 'smooth' as const,
      textAnimation: 'normal' as const,
    };

    const titleScene: TitleScene = { ...baseCommon, type: 'title', templateId: 24, kicker: '' };
    const hydratedTitle = hydrateTitleSceneDefaults(titleScene, 24);
    assert.equal(hydratedTitle.title, '');
    assert.equal(hydratedTitle.subtitle, '');
    assert.equal(getTitleFieldValue(hydratedTitle, 'epSeries'), '');
    assert.equal(getTitleFieldValue(hydratedTitle, 'epNumber'), '');
    assert.equal(hydratedTitle.extraFields?.epSeries, undefined);
    assert.equal(hydratedTitle.extraFields?.epNumber, undefined);

    const cardsScene: CardsScene = { ...baseCommon, type: 'cards', templateId: 21, cards: [] };
    const hydratedCards = hydrateCardsSceneDefaults(cardsScene, 21);
    assert.equal(hydratedCards.title, '');
    assert.equal(hydratedCards.subtitle, '');
    assert.deepEqual(hydratedCards.extraFields, {});

    const listScene: ListScene = {
      ...baseCommon,
      type: 'list',
      templateId: 21,
      style: 'numbered',
      items: [],
    };
    const hydratedList = hydrateListSceneDefaults(listScene, 21);
    assert.equal(hydratedList.title, '');
    assert.equal(hydratedList.subtitle, '');
    assert.deepEqual(hydratedList.extraFields, {});

    const mediaScene: MediaScene = {
      ...baseCommon,
      type: 'media',
      templateId: 21,
      layout: 'fullscreen',
      fit: 'cover',
      showCaption: true,
      muteVideo: false,
      mediaStartOffset: 0,
    };
    const hydratedMedia = hydrateMediaSceneDefaults(mediaScene, 21);
    assert.equal(hydratedMedia.title, '');
    assert.equal(hydratedMedia.subtitle, '');
    assert.deepEqual(hydratedMedia.extraFields, {});

    const statScene: StatScene = {
      ...baseCommon,
      type: 'stat',
      templateId: 21,
      value: 0,
      prefix: '',
      suffix: '',
      decimals: 0,
      barProgress: 0,
      showBar: false,
      unitLabel: '',
    };
    const hydratedStat = hydrateStatSceneDefaults(statScene, 21);
    assert.equal(hydratedStat.title, '');
    assert.equal(hydratedStat.subtitle, '');
    assert.deepEqual(hydratedStat.extraFields, {});

    const ctaScene: CtaScene = {
      ...baseCommon,
      type: 'cta',
      templateId: 36,
      channelName: '',
      handle: '',
      buttonText: '',
    };
    const hydratedCta = hydrateCtaSceneDefaults(ctaScene, 36);
    assert.equal(hydratedCta.title, '');
    assert.equal(hydratedCta.subtitle, '');
    assert.deepEqual(hydratedCta.extraFields, {});
  });
});
