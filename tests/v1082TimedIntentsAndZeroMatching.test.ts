import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  extractTimedSceneIntents,
  remapTimedSceneIntentsAfterEdits,
  tightenDeadSilenceGaps,
} from '../src/aiDirector/scriptAlignment';
import {
  buildLocalDirectorPlan,
  sanitizeStage03WorkerInput,
} from '../src/aiDirector/localDirectorEngine';
import {
  MAX_LONG_VIDEO_VISION_FRAMES,
  runHybridClipEnricherAgent,
} from '../src/aiDirector/multiAgentOrchestrator';
import { createAgentSessionContext } from '../src/aiDirector/agentProviders';
import { buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import {
  LOW_STOCK_CONFIDENCE_THRESHOLD,
  STOCK_QUERY_CACHE_MAX_ENTRIES,
  buildDeterministicStockQueries,
  buildStockQueryFromTimedIntent,
  clearStockQueryCacheForTest,
  extractTranscriptWindowsForStockQueries,
  fetchStockMediaForZeroMode,
  getStockQueryCacheSizeForTest,
  matchStockMediaToSceneWindows,
  scoreStockMetadataConfidence,
  timedIntentsToTranscriptWindows,
} from '../src/zero/stockMediaFetcher';
import { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import { MediaItem } from '../src/types';

const PRESERVED_SHA256 =
  '6b7a122600140ae70d8963adb75b943c60e6a992316642e5a05de9c2c6e0a4ec';

function makeWordTimedSubtitles(count: number, stepSec = 4): SubtitleSegment[] {
  const topics = [
    'Volkanik patlamalar lav nehirleri oluşturur.',
    'Okyanus dalgaları mercan resiflerini şekillendirir.',
    'Modern mikroçipler milyarlarca transistör taşır.',
    'Buzullar kutup ikliminin dengesini korur.',
    'Çöl rüzgarları dev kum tepeleri oluşturur.',
    'Yağmur ormanları biyolojik çeşitliliği besler.',
    'Güneş enerjisi panelleri elektriğe dönüşür.',
    'Rüzgar türbinleri kıyı şeridinde enerji üretir.',
    'Kanyonlar milyonlarca yılda suyla oyulur.',
    'Teleskoplar uzak galaksilerin ışığını toplar.',
    'Alpine glaciers melt into crystal mountain rivers.',
    'Autonomous drones scan vast agricultural fields.',
    'Submarine vessels explore deep ocean trenches.',
    'Suspension bridges cross wide misty straits.',
    'Lightning storms illuminate dark monsoon clouds.',
    'Biomedical microscopes reveal living neural cells.',
    'Orbital satellites map shifting tectonic plates.',
    'Ancient terracotta arches preserve bronze carvings.',
    'Highland waterfalls cascade down basalt cliffs.',
    'Electric trains speed through neon metro tunnels.',
    'Robotic welders assemble aerospace titanium frames.',
    'Boreal auroras shimmer above frozen timberlands.',
    'Geothermal geysers erupt across volcanic plateaus.',
    'Quantum cryostats chill superconducting processors.',
  ];
  const segments: SubtitleSegment[] = [];
  for (let i = 0; i < count; i += 1) {
    const startSec = i * stepSec;
    const endSec = startSec + (stepSec - 0.5);
    const sentence = topics[i % topics.length];
    const tokens = sentence.split(/\s+/);
    const perWord = (endSec - startSec) / Math.max(1, tokens.length);
    const words = tokens.map((w, wi) => {
      const ws = Math.round((startSec + wi * perWord) * 1000) / 1000;
      const we = Math.round((startSec + (wi + 1) * perWord - 0.02) * 1000) / 1000;
      return {
        text: w,
        startSec: ws,
        endSec: Math.max(ws + 0.05, we),
        relStartSec: ws,
        relEndSec: Math.max(ws + 0.05, we),
      };
    });
    segments.push({
      id: `sub_${i + 1}`,
      clipId: 'clip_main',
      startSec,
      endSec,
      relStartSec: startSec,
      relEndSec: endSec,
      words,
    });
  }
  return segments;
}

test('v1.0.82: removes fixed 16-window cap and generates word-aligned TimedSceneIntents', () => {
  const subs24 = makeWordTimedSubtitles(24, 4.5);
  const clip: SpeechClip = {
    id: 'clip_main',
    mediaId: 'audio_1',
    name: 'belgesel_ses.mp3',
    timelineStartSec: 0,
    sourceStartSec: 0,
    durationSec: 24 * 4.5,
    sourceDurationSec: 24 * 4.5,
    volume: 1,
    muted: false,
  };

  // Uncapped transcript windows (previously capped at 16)
  const windows = extractTranscriptWindowsForStockQueries(subs24);
  assert.ok(windows.length > 16, `Expected >16 transcript windows without cap, got ${windows.length}`);

  const deterministicQueries = buildDeterministicStockQueries(
    'Doğa ve teknoloji belgeseli 2025 yılında %45 artış',
    undefined,
    24,
    windows
  );
  assert.ok(
    deterministicQueries.length > 16,
    `Expected >16 queries when transcript has >16 windows, got ${deterministicQueries.length}`
  );

  // Word-precision TimedSceneIntents
  const intents = extractTimedSceneIntents({
    subtitles: subs24,
    speechClips: [clip],
    prompt: 'Volkanlar okyanuslar ve enerji üzerine analiz',
    researchFacts: [
      {
        id: 'rf_1',
        title: 'Yenilenebilir enerji',
        summary: '2025 raporunda %45 büyüme kaydedildi.',
        numbers: [
          { value: 45, raw: '%45', sourceText: 'büyüme' },
          { value: 2025, raw: '2025', sourceText: 'yıl' },
        ],
        sourceTitle: 'Wikipedia',
        sourceUrl: 'https://tr.wikipedia.org/wiki/Yenilenebilir_enerji',
        lang: 'tr',
      },
    ],
  });
  assert.ok(intents.length > 16, `Expected >16 timed intents, got ${intents.length}`);
  assert.equal(intents[0].timingPrecision, 'word');
  assert.ok(intents[0].subject.length >= 2);
  assert.ok(intents[0].action.length >= 2);
  assert.ok(intents[0].context.length >= 2);
  assert.equal(typeof intents[0].evidence, 'string');

  // Query derived cleanly from structured subject/action/context
  const structuredQuery = buildStockQueryFromTimedIntent(intents[0]);
  assert.ok(structuredQuery.length >= 3);

  // Approx fallback when segment lacks distinct word-level timestamps
  const approxIntents = extractTimedSceneIntents({
    subtitles: [
      {
        id: 'approx_1',
        clipId: 'clip_main',
        startSec: 1.5,
        endSec: 5.5,
        relStartSec: 1.5,
        relEndSec: 5.5,
        words: [
          {
            text: 'İlk cümle kelime zamanı olmadan gelir.',
            startSec: 1.5,
            endSec: 5.5,
            relStartSec: 1.5,
            relEndSec: 5.5,
          },
        ],
      },
    ],
    speechClips: [clip],
    prompt: 'Test konusu',
  });
  assert.equal(approxIntents.length, 1);
  assert.equal(approxIntents[0].timingPrecision, 'approx');
});

test('v1.0.82: separates sourceStart/sourceEnd (immutable) from timelineStart/timelineEnd after shifts and silence tightening', () => {
  const subs = makeWordTimedSubtitles(3, 5);
  const prevClip: SpeechClip = {
    id: 'clip_1',
    mediaId: 'aud_1',
    name: 'anlatim.wav',
    timelineStartSec: 2,
    sourceStartSec: 0,
    durationSec: 20,
    sourceDurationSec: 20,
    volume: 1,
    muted: false,
  };
  const shiftedSubs = subs.map((s) => ({
    ...s,
    clipId: 'clip_1',
    startSec: s.startSec + 2,
    endSec: s.endSec + 2,
    words: s.words.map((w) => ({
      ...w,
      startSec: w.startSec + 2,
      endSec: w.endSec + 2,
    })),
  }));

  const intents = extractTimedSceneIntents({
    subtitles: shiftedSubs,
    speechClips: [prevClip],
    prompt: 'Bilim anlatımı',
  });
  assert.equal(intents.length, 3);
  const origSourceStarts = intents.map((i) => i.sourceStart);
  const origSourceEnds = intents.map((i) => i.sourceEnd);

  // Timeline clip shifted +6s forward (2s -> 8s), source untouched
  const movedClip: SpeechClip = { ...prevClip, timelineStartSec: 8 };
  const remappedMoved = remapTimedSceneIntentsAfterEdits({
    intents,
    prevSpeechClips: [prevClip],
    nextSpeechClips: [movedClip],
  });
  for (let i = 0; i < intents.length; i += 1) {
    assert.equal(remappedMoved[i].sourceStart, origSourceStarts[i], 'sourceStart must stay immutable');
    assert.equal(remappedMoved[i].sourceEnd, origSourceEnds[i], 'sourceEnd must stay immutable');
    assert.ok(
      Math.abs(remappedMoved[i].timelineStart - (intents[i].timelineStart + 6)) < 0.01,
      'timelineStart must shift by +6s'
    );
    assert.equal(remappedMoved[i].start, remappedMoved[i].timelineStart);
    assert.equal(remappedMoved[i].end, remappedMoved[i].timelineEnd);
  }

  // Silence tightening preserves immutable sourceStart/sourceEnd
  const tightened = tightenDeadSilenceGaps({
    scenes: [
      {
        type: 'title',
        templateId: 1,
        title: 'Giriş',
        subtitle: 'Başlıyor',
        duration: 4,
        transition: 'fade',
      },
      {
        type: 'cards',
        templateId: 2,
        title: 'Ana Konu',
        subtitle: 'Volkanlar ve okyanuslar',
        duration: 16,
        transition: 'slideLeft',
        speechClipId: 'clip_1',
      },
    ],
    speechClips: [movedClip],
    subtitles: shiftedSubs.map((s) => ({
      ...s,
      startSec: s.startSec + 6,
      endSec: s.endSec + 6,
    })),
    format: '16:9',
    timedIntents: remappedMoved,
  });

  assert.equal(tightened.timedIntents?.length, intents.length);
  for (let i = 0; i < intents.length; i += 1) {
    assert.equal(tightened.timedIntents![i].sourceStart, origSourceStarts[i]);
    assert.equal(tightened.timedIntents![i].sourceEnd, origSourceEnds[i]);
  }
});

test('v1.0.82: scores stock strictly on provider description/tags, caches normalized queries, and rejects low-confidence fits', async () => {
  clearStockQueryCacheForTest();
  assert.equal(getStockQueryCacheSizeForTest(), 0);

  // 1) Scoring ignores file name and author when StockMediaAttribution is present
  const deceptiveStockByFilename: MediaItem = {
    id: 'stock_deceptive',
    name: 'pexels_volcano_lava_eruption_cinematic.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:deceptive',
    size: 2048,
    isTemporaryStock: true,
    stockAttribution: {
      provider: 'pexels',
      id: '9001',
      kind: 'video',
      author: 'Volcano Lava Creator',
      sourceUrl: 'https://www.pexels.com/video/flower-9001',
      description: 'Pink flower blooming in peaceful spring meadow garden',
      tags: ['flower', 'meadow', 'petal', 'garden'],
    },
  };
  const accurateStockByMeta: MediaItem = {
    id: 'stock_volcano_meta',
    name: 'clip_881234.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:volcano',
    size: 4096,
    isTemporaryStock: true,
    stockAttribution: {
      provider: 'pexels',
      id: '9002',
      kind: 'video',
      author: 'Generic Author',
      sourceUrl: 'https://www.pexels.com/video/9002',
      description: 'Glowing red volcano lava eruption crater smoke at night',
      tags: ['volcano', 'lava', 'eruption', 'crater'],
    },
  };

  const windows = timedIntentsToTranscriptWindows([
    {
      id: 'int_1',
      sourceStart: 0,
      sourceEnd: 5,
      timelineStart: 0,
      timelineEnd: 5,
      start: 0,
      end: 5,
      spokenText: 'Volkanik patlamalar sıcak lav akıntıları oluşturur.',
      subject: 'volkan lav patlama',
      action: 'volkanik patlama lav',
      context: 'volkanik jeoloji',
      evidence: '',
      timingPrecision: 'word',
    },
    {
      id: 'int_2',
      sourceStart: 5,
      sourceEnd: 10,
      timelineStart: 5,
      timelineEnd: 10,
      start: 5,
      end: 10,
      spokenText: 'Kuantum işlemciler süperiletken devrelerle soğutulur.',
      subject: 'kuantum işlemci devre',
      action: 'süperiletken soğutma',
      context: 'kuantum bilgisayar',
      evidence: '',
      timingPrecision: 'word',
    },
  ]);

  const matched = matchStockMediaToSceneWindows({
    stockItems: [deceptiveStockByFilename, accurateStockByMeta],
    windows,
  });

  // Window 1 matches volcano solely via provider description/tags (ignoring deceptive filename/author)
  assert.equal(matched[0].mediaId, 'stock_volcano_meta');
  assert.equal(matched[0].lowConfidence, false);
  assert.ok(matched[0].confidence >= LOW_STOCK_CONFIDENCE_THRESHOLD);

  // Window 2 ("quantum superconductor circuits") fits neither volcano nor meadow -> flagged lowConfidence for card fallback
  assert.equal(matched[1].mediaId, '');
  assert.equal(matched[1].lowConfidence, true);
  assert.equal(matched[1].fallbackToGraphicCard, true);

  // Direct scorer confirms description + tags only
  const directZero = scoreStockMetadataConfidence('quantum microchip silicon circuit', {
    description: 'Pink flower blooming in spring garden',
    tags: ['flower', 'garden'],
  });
  assert.ok(directZero.confidence < LOW_STOCK_CONFIDENCE_THRESHOLD);

  // 2) Bounded TTL cache prevents duplicate network calls for identical normalized query
  let pexelsSearchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('api.pexels.com/videos/search')) {
      pexelsSearchCalls += 1;
      return new Response(
        JSON.stringify({
          videos: [
            {
              id: 777,
              width: 1920,
              height: 1080,
              duration: 6,
              url: 'https://www.pexels.com/video/ocean-waves-crash-777/',
              alt: 'Deep blue ocean waves crashing on rocky shore',
              tags: ['ocean', 'waves', 'sea', 'coast'],
              user: { name: 'Tester' },
              video_files: [
                { link: 'https://videos.pexels.com/video-files/777/ocean777.mp4', width: 1280, height: 720, file_type: 'video/mp4' },
              ],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('videos.pexels.com/video-files/777/ocean777.mp4')) {
      return new Response(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), {
        status: 200,
        headers: { 'Content-Type': 'video/mp4' },
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  try {
    const res1 = await fetchStockMediaForZeroMode({
      prompt: 'Ocean waves ocean waves',
      targetFormat: '16:9',
      targetCount: 1,
      pexelsApiKey: 'test_px_key_123',
      timedIntents: [
        {
          id: 't1',
          sourceStart: 0,
          sourceEnd: 5,
          timelineStart: 0,
          timelineEnd: 5,
          start: 0,
          end: 5,
          spokenText: 'Okyanus dalgaları kıyıya vuruyor',
          subject: 'ocean waves coast',
          action: 'waves crashing',
          context: 'ocean documentary',
          evidence: '',
          timingPrecision: 'word',
        },
      ],
    });
    const firstCallCount = pexelsSearchCalls;
    assert.ok(firstCallCount >= 1);
    assert.ok(getStockQueryCacheSizeForTest() >= 1);
    assert.ok(getStockQueryCacheSizeForTest() <= STOCK_QUERY_CACHE_MAX_ENTRIES);
    assert.equal(res1.items.length, 1);
    assert.ok((res1.items[0].stockAttribution?.description ?? '').includes('ocean waves'));

    const res2 = await fetchStockMediaForZeroMode({
      prompt: 'Ocean waves ocean waves',
      targetFormat: '16:9',
      targetCount: 1,
      pexelsApiKey: 'test_px_key_123',
      timedIntents: [
        {
          id: 't1b',
          sourceStart: 0,
          sourceEnd: 5,
          timelineStart: 0,
          timelineEnd: 5,
          start: 0,
          end: 5,
          spokenText: 'Okyanus dalgaları kıyıya vuruyor',
          subject: 'ocean waves coast',
          action: 'waves crashing',
          context: 'ocean documentary',
          evidence: '',
          timingPrecision: 'word',
        },
      ],
    });
    assert.equal(pexelsSearchCalls, firstCallCount, 'Second identical normalized stock query must hit cache');
    assert.ok(res2.cacheHits >= 1);
  } finally {
    globalThis.fetch = origFetch;
    clearStockQueryCacheForTest();
  }
});

test('v1.0.82: planner emits contextual graphic/text cards instead of forcing low-confidence stock videos', () => {
  const lowConfStock: MediaItem = {
    id: 'low_conf_vid',
    name: 'pexels_flower_garden.mp4',
    kind: 'video',
    mimeType: 'video/mp4',
    url: 'blob:low-conf',
    size: 4096,
    duration: 12,
    isTemporaryStock: true,
    stockAttribution: {
      provider: 'pexels',
      id: '555',
      kind: 'video',
      author: 'Gardener',
      sourceUrl: 'https://www.pexels.com/video/555',
      description: 'Flower petals in botanical garden greenhouse',
      tags: ['flower', 'botanical', 'garden'],
      confidence: 0.12,
      lowConfidence: true,
    },
  };

  const speechClip: SpeechClip = {
    id: 'sp_1',
    mediaId: 'aud_q',
    name: 'teknoloji_anlatimi.mp3',
    timelineStartSec: 0,
    sourceStartSec: 0,
    durationSec: 12,
    sourceDurationSec: 12,
    volume: 1,
    muted: false,
  };
  const subs = makeWordTimedSubtitles(2, 5.5).map((s) => ({ ...s, clipId: 'sp_1' }));
  const timedIntents = extractTimedSceneIntents({
    subtitles: subs,
    speechClips: [speechClip],
    prompt: '2025 yılında yarı iletken mikroçip üretimi %40 büyüdü.',
  });

  const workerPayload = sanitizeStage03WorkerInput({
    visualItems: [lowConfStock],
    speechClips: [speechClip],
    virtualClips: [
      {
        id: 'vc_low',
        mediaId: lowConfStock.id,
        fileName: lowConfStock.name,
        displayName: 'Botanik bahçesi çiçek görüntüsü',
        startSec: 0,
        endSec: 8,
        durationSec: 8,
        description: 'Flower petals in botanical garden greenhouse',
        reason: 'Stok video',
        hasSpeech: false,
        contentTag: 'görsel sahne',
        keywords: ['flower', 'garden'],
        energyLevel: 'medium',
        emotion: 'dengeli',
        keepOriginalAudio: true,
        confidenceLevel: 'uncertain',
        confidenceScore: 0.12,
      },
    ],
    contentCards: [],
    mediaNotes: {},
    userPrompt: '2025 yılında yarı iletken mikroçip üretimi %40 büyüdü.',
    videoStyle: 'tutorial',
    format: '16:9',
    rulebook: buildPromptRulebook({
      prompt: '2025 yılında yarı iletken mikroçip üretimi %40 büyüdü.',
      format: '16:9',
      videoStyle: 'tutorial',
    }),
    existingSubtitles: subs,
    timedIntents,
    outputLanguage: 'tr',
  });

  assert.equal(workerPayload.visualItems[0].stockAttribution?.lowConfidence, true);
  assert.ok((workerPayload.timedIntents?.length ?? 0) >= 1);

  const plan = buildLocalDirectorPlan(workerPayload);
  const scenes = plan.scenes ?? [];
  const usedLowConfMedia = scenes.some(
    (sc) => sc.type === 'media' && sc.mediaSlots?.some((sl) => sl.mediaId === 'low_conf_vid')
  );
  assert.equal(usedLowConfMedia, false, 'Low-confidence unrelated stock video must not be forced into scenes');
  assert.ok(
    scenes.some((sc) => sc.type === 'cards' || sc.type === 'list' || sc.type === 'stat'),
    'Low-confidence speech windows must fall back to contextual graphic/text cards'
  );
});

test('v1.0.82: Hybrid Stage 02 Vision processes ONLY uncertain candidates and skips high-confidence items', async () => {
  assert.equal(MAX_LONG_VIDEO_VISION_FRAMES, 6);

  const highConfImg: MediaItem = {
    id: 'img_high',
    name: 'menu_ekrani.png',
    kind: 'image',
    mimeType: 'image/png',
    url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    size: 512,
  };
  const uncertainImg: MediaItem = {
    id: 'img_uncertain',
    name: 'IMG_20260401_120001.jpg',
    kind: 'image',
    mimeType: 'image/jpeg',
    url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    size: 512,
  };

  // Case 1: Only high-confidence items -> 0 Vision API calls & immediate skip
  let geminiFetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    geminiFetchCalls += 1;
    return new Response('{}', { status: 500 });
  }) as typeof fetch;

  try {
    const resAllHigh = await runHybridClipEnricherAgent({
      virtualClips: [],
      contentCards: [
        {
          id: 'c_high',
          mediaId: highConfImg.id,
          kind: 'image',
          displayName: 'Menü ekranı',
          contentTag: 'menü/lobi',
          summary: 'Net açıklanmış menü ekranı',
          keywords: ['menü'],
          energyLevel: 'medium',
          emotion: 'bilgilendirici',
          keepOriginalAudio: false,
          confidenceLevel: 'high',
          confidenceScore: 0.91,
        },
      ],
      videoItems: [],
      imageItems: [highConfImg],
      mediaNotes: {},
      userPrompt: 'Menü anlatımı',
      transcripts: [],
      configs: buildDefaultAgentConfigs(),
      allowFallback: true,
      legacyKeys: { groqApiKey: '', geminiApiKey: 'AIzaTestFakeKey12345' },
      session: createAgentSessionContext(),
    });
    assert.equal(geminiFetchCalls, 0, 'High-confidence items must not invoke Gemini Vision');
    assert.match(resAllHigh.summaryText, /yüksek güvenli medya korundu/i);

    // Case 2: Mixed batch -> skipVision sees ONLY uncertain item in workItems
    let progressTotalReported = -1;
    await runHybridClipEnricherAgent({
      virtualClips: [],
      contentCards: [
        {
          id: 'c_high_2',
          mediaId: highConfImg.id,
          kind: 'image',
          displayName: 'Menü ekranı',
          contentTag: 'menü/lobi',
          summary: 'Net açıklanmış menü ekranı',
          keywords: ['menü'],
          energyLevel: 'medium',
          emotion: 'bilgilendirici',
          keepOriginalAudio: false,
          confidenceLevel: 'high',
          confidenceScore: 0.88,
        },
        {
          id: 'c_unc_2',
          mediaId: uncertainImg.id,
          kind: 'image',
          displayName: 'Belirsiz Görsel',
          contentTag: 'görsel sahne',
          summary: 'Görsel sahne',
          keywords: ['görsel'],
          energyLevel: 'medium',
          emotion: 'bilgilendirici',
          keepOriginalAudio: false,
          confidenceLevel: 'uncertain',
          confidenceScore: 0.42,
        },
      ],
      videoItems: [],
      imageItems: [highConfImg, uncertainImg],
      mediaNotes: {},
      userPrompt: 'Test',
      transcripts: [],
      configs: buildDefaultAgentConfigs(),
      allowFallback: true,
      legacyKeys: { groqApiKey: '', geminiApiKey: '' },
      session: createAgentSessionContext(),
      skipVision: true,
      onBatchProgress: (info) => {
        progressTotalReported = info.total;
      },
    });
    assert.equal(progressTotalReported, 1, 'Only the 1 uncertain item should enter Vision workItems queue');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('v1.0.82: version files align at 1.0.82 / versionCode 83 and preserve latest.json sha256', () => {
  const pkg = JSON.parse(fs.readFileSync(path.resolve('package.json'), 'utf8')) as {
    version: string;
    versionCode: number;
  };
  const latest = JSON.parse(fs.readFileSync(path.resolve('latest.json'), 'utf8')) as {
    version: string;
    versionCode: number;
    apkUrl: string;
    sha256: string;
  };
  const gradle = fs.readFileSync(path.resolve('android/app/build.gradle'), 'utf8');
  const storage = fs.readFileSync(path.resolve('src/storage/studioStorage.ts'), 'utf8');
  const logger = fs.readFileSync(path.resolve('src/diagnostics/crashLogger.ts'), 'utf8');

  assert.equal(pkg.version, '1.0.83');
  assert.equal(pkg.versionCode, 84);
  assert.equal(latest.version, '1.0.83');
  assert.equal(latest.versionCode, 84);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.0.83+84/wero-studio-1.0.83-84.apk'
  );
  assert.equal(latest.sha256, PRESERVED_SHA256);
  assert.match(gradle, /version:\s*'1\.0\.83',\s*versionCode:\s*84/);
  assert.match(storage, /'1\.0\.83'/);
  assert.match(logger, /'1\.0\.83'/);
  assert.match(logger, /:\s*84;/);
});
