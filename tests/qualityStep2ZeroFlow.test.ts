import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  alignZeroModeStockToSceneWindows,
  broadenQueryToTier2,
  buildFocusedSceneStockQueries,
  buildSceneNarrationStockWindows,
  collectCleanStockAttributions,
  fetchStockMediaForZeroMode,
  findTopicMoodFallbackQuery,
} from '../src/zero/stockMediaFetcher';
import { MediaItem, MediaScene, Scene } from '../src/types';

function makeStockVideo(params: {
  id: string;
  provider?: 'pexels' | 'pixabay';
  author: string;
  description: string;
  tags: string[];
  lowConfidence?: boolean;
}): MediaItem {
  const provider = params.provider ?? 'pexels';
  return {
    id: params.id,
    name: `${params.id}.mp4`,
    kind: 'video',
    mimeType: 'video/mp4',
    url: `blob:${params.id}`,
    size: 250_000,
    duration: 6,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
    stockAttribution: {
      provider,
      id: params.id,
      author: params.author,
      sourceUrl: `https://example.com/${params.id}`,
      kind: 'video',
      description: params.description,
      tags: params.tags,
      confidence: params.lowConfidence ? 0.1 : 0.85,
      lowConfidence: params.lowConfidence,
    },
  };
}

describe('Kalite İyileştirme Adım 2 — Zero Mod Anlatı→Stok Sırası, Koşulsuz Senkron & Nötr Fallback', () => {
  it('directorEngine runs stock fetching ONLY via missing-media toggle without TTS or Wikipedia auto-research', () => {
    const engineSrc = readFileSync(resolve('src/aiDirector/directorEngine.ts'), 'utf8');
    const stageIdx = engineSrc.indexOf("recordPipelineStageStart('Stage06b_MissingStock'");
    const fetchIdx = engineSrc.indexOf('fetchStockMediaForZeroMode(');
    const uncondSyncIdx = engineSrc.indexOf('alignZeroModeStockToSceneWindows(');

    assert.ok(stageIdx >= 0, 'Missing-media stock stage must exist');
    assert.ok(fetchIdx > stageIdx, 'Stock fetch must execute inside missing-media stock stage');
    assert.ok(uncondSyncIdx > fetchIdx, 'Sync must run after missing-media stock fetch');
    assert.equal(
      engineSrc.includes('synthesizeGeminiTts'),
      false,
      'TTS synthesis must be completely removed from directorEngine'
    );
    assert.equal(
      engineSrc.includes('fetchZeroFactResearch'),
      false,
      'Wikipedia auto-research must not run from the missing-media stock toggle'
    );
    assert.equal(
      engineSrc.includes('if (isZeroMode && addedMediaItems.length > 0 && allSubtitles.length > 0)'),
      false,
      'Subtitle-only sync gate must be removed'
    );
  });

  it('builds 2-3 focused queries per scene strictly from spokenText', () => {
    const queries = buildFocusedSceneStockQueries(
      'Volkan patlaması sonrası okyanus dalgaları ve buzul dağlar oluştu.',
      3
    );
    assert.ok(queries.length >= 2 && queries.length <= 3);
    assert.ok(queries.some((q) => /volcano|lava/i.test(q)));
    assert.ok(queries.some((q) => /glacier|ice|ocean|wave/i.test(q)));
  });

  it('syncs stock media and locks scene boundaries to TTS duration even with zero subtitles', () => {
    const volcanoStock = makeStockVideo({
      id: 'sv1',
      author: 'Ali Kaya',
      description: 'Active volcano lava eruption crater night',
      tags: ['volcano', 'lava', 'eruption', 'crater'],
    });
    const oceanStock = makeStockVideo({
      id: 'so1',
      provider: 'pixabay',
      author: 'Ece Demir',
      description: 'Deep blue ocean waves underwater reef',
      tags: ['ocean', 'waves', 'underwater'],
    });
    const unusedStock = makeStockVideo({
      id: 'su1',
      author: 'Unused Author',
      description: 'Red flower garden macro closeup',
      tags: ['flower', 'garden'],
    });

    const scenes: MediaScene[] = [
      {
        id: 'sc1',
        type: 'media',
        templateId: 1,
        title: 'Volkanik Patlama',
        subtitle: 'Lavlar kraterden yükseldi.',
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
      },
      {
        id: 'sc2',
        type: 'media',
        templateId: 2,
        title: 'Okyanus Dalgaları',
        subtitle: 'Sular kıyıya vurdu.',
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
      },
      {
        id: 'sc3',
        type: 'media',
        templateId: 3,
        title: 'Soyut Düşünce',
        subtitle: 'Gelecek planları üzerine kısa bir değerlendirme.',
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
      },
    ];

    const sceneChunks = [
      { sceneIndex: 0, sceneId: 'sc1', text: 'Volkan patlaması ve lavlar kraterden yükseldi.' },
      { sceneIndex: 1, sceneId: 'sc2', text: 'Ardından derin okyanus dalgaları kıyıyı şekillendirdi.' },
      { sceneIndex: 2, sceneId: 'sc3', text: 'Tamamen soyut bir değerlendirme ve özet.' },
    ];

    const windows = buildSceneNarrationStockWindows({
      scenes,
      sceneChunks,
      subtitles: [],
      ttsDurationSec: 18,
    });
    assert.equal(windows.length, 3);
    const totalWinDur = windows[windows.length - 1].endSec;
    assert.ok(Math.abs(totalWinDur - 18) < 0.2);

    const aligned = alignZeroModeStockToSceneWindows({
      scenes,
      stockItems: [oceanStock, volcanoStock, unusedStock],
      sceneChunks,
      subtitles: [],
      ttsDurationSec: 18,
    });

    assert.equal(aligned.scenes[0].type, 'media');
    assert.equal(aligned.scenes[0].mediaId, 'sv1');
    assert.equal(aligned.scenes[1].type, 'media');
    assert.equal(aligned.scenes[1].mediaId, 'so1');
    // Unmatched scene falls back cleanly to neutral text scene instead of unrelated flower clip
    assert.equal(aligned.scenes[2].type, 'title');
    assert.equal(aligned.neutralFallbackCount, 1);

    const lockedTotalDur = aligned.scenes.reduce((sum, s) => sum + s.duration, 0);
    assert.ok(Math.abs(lockedTotalDur - 18) < 0.25);

    const attributions = collectCleanStockAttributions(aligned.scenes as Scene[], [
      oceanStock,
      volcanoStock,
      unusedStock,
    ]);
    assert.equal(attributions.length, 2);
    assert.ok(attributions.some((a) => a.author === 'Ali Kaya' && a.provider === 'pexels'));
    assert.ok(attributions.some((a) => a.author === 'Ece Demir' && a.provider === 'pixabay'));
    assert.ok(attributions.every((a) => a.author !== 'Unused Author'));
  });

  it('tightens Tier 2/3 fallbacks and rejects unrelated low-confidence stock under strictRelevance', async () => {
    assert.equal(broadenQueryToTier2(''), '');
    assert.equal(broadenQueryToTier2('microchip'), 'microchip');
    assert.equal(findTopicMoodFallbackQuery('genel değerlendirme ve özet'), null);

    const unrelatedFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('pixabay.com/api/videos')) {
        return new Response(
          JSON.stringify({
            hits: [
              {
                id: 99,
                tags: 'red flower garden wedding bouquet',
                duration: 6,
                user: 'FlowerUser',
                pageURL: 'https://pixabay.com/videos/99/',
                videos: {
                  medium: {
                    url: 'https://cdn.pixabay.com/video/flower.mp4',
                    width: 1280,
                    height: 720,
                    thumbnail: 'https://cdn.pixabay.com/thumb/flower.jpg',
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ hits: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const res = await fetchStockMediaForZeroMode({
      prompt: '',
      transcriptWindows: [
        {
          startSec: 0,
          endSec: 5,
          text: 'Mikroçip ve yarı iletken devre üretimi.',
          subject: 'microchip silicon circuit',
        },
      ],
      targetFormat: '16:9',
      targetCount: 1,
      pixabayApiKey: 'demo-key',
      strictRelevance: true,
      allowGenericMoodFallback: false,
      fetchImpl: unrelatedFetch,
      pixelCheckImpl: async () => ({
        ok: true,
        greenRatio: 0.01,
        blueRatio: 0.01,
        lumaStdDev: 40,
        meanLuma: 120,
        contrastScore: 60,
      }),
    });

    assert.equal(res.items.length, 0, 'Strict relevance must reject unrelated flower clip for microchip query');
    assert.equal(res.attributions.length, 0);
  });
});
