import assert from 'node:assert/strict';
import { verifyLatestApkSha256 } from './apkSha256Check';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

import {
  buildSceneEvidenceGraph,
  formatSceneEvidenceGraphForAgent,
} from '../src/aiDirector/sceneEvidenceGraph';
import { DIRECTOR_RUN_MODES, normalizeDirectorRunMode } from '../src/aiDirector/types';
import { redactSensitiveText } from '../src/diagnostics/crashLogger';
import { GEMINI_MODEL } from '../src/subtitles/geminiTranscriber';
import {
  buildLocalYouTubePackageDraft,
  formatStockAttributionBlock,
} from '../src/youtube/packager';
import {
  extractWikipediaSearchQueries,
  fetchZeroFactResearch,
  needsFactualResearch,
} from '../src/zero/factResearch';
import {
  MISSING_STOCK_KEY_MESSAGE,
  buildDeterministicStockQueries,
  cleanupTemporaryStockMedia,
  fetchStockMediaForZeroMode,
  scoreAndFilterStockCandidates,
  selectBestCappedPexelsVideoFile,
  selectBestCappedPixabayVideoFile,
} from '../src/zero/stockMediaFetcher';

describe('Wero Studio v1.0.68 — Zero Mod (Sıfır İş)', () => {
  it('DIRECTOR_RUN_MODES yalnızca hybrid ve full_ai içerir; eski zero/local_only kayıtları hybrid moduna düşer', () => {
    const ids = DIRECTOR_RUN_MODES.map((m) => m.id);
    assert.deepEqual(ids, ['hybrid', 'full_ai']);
    assert.equal(normalizeDirectorRunMode('zero'), 'hybrid');
    assert.equal(normalizeDirectorRunMode('local_only'), 'hybrid');
    assert.equal(normalizeDirectorRunMode('local'), 'hybrid');
    assert.equal(normalizeDirectorRunMode('ai'), 'full_ai');
    assert.equal(GEMINI_MODEL, 'gemini-3.5-flash-lite');
  });

  it('Wikipedia araştırma gereksinimini doğru ayırır (bilimsel/tarihi evet, sade vlog hayır)', () => {
    assert.equal(needsFactualResearch('Kara delikler nasıl oluşur? 45 sn Shorts'), true);
    assert.equal(needsFactualResearch('İstanbul tarihi ve Osmanlı mimarisi'), true);
    assert.equal(needsFactualResearch('Günlük vlog alışveriş montaj'), false);
    const queries = extractWikipediaSearchQueries("45 sn'lik Shorts kara delikler hakkında hazırla");
    assert.ok(queries.length >= 1);
    assert.match(queries[0].toLowerCase(), /kara delik/);
  });

  it('Wikipedia REST API araştırması gerçek sayı/tarihleri çıkarır ve çevrimdışıyken çökmez', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('tr.wikipedia.org/w/api.php')) {
        return new Response(
          JSON.stringify({
            query: { search: [{ title: 'Kara delik' }] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('tr.wikipedia.org/api/rest_v1/page/summary/')) {
        return new Response(
          JSON.stringify({
            type: 'standard',
            title: 'Kara delik',
            extract:
              'Kara delik, çekim gücü ışık dahil hiçbir şeyin kaçamayacağı kadar güçlü bir uzay bölgesidir. 1916 yılında genel görelilik ile öngörülmüş, 2019 yılında %100 doğrulukla ilk kez görüntülenmiştir.',
            content_urls: {
              desktop: { page: 'https://tr.wikipedia.org/wiki/Kara_delik' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('', { status: 404 });
    };

    const facts = await fetchZeroFactResearch({
      prompt: 'Kara delikler tarihi hakkında 45 sn Shorts',
      fetchImpl: mockFetch,
    });
    assert.equal(facts.length, 1);
    assert.equal(facts[0].lang, 'tr');
    assert.match(facts[0].sourceUrl, /^https:\/\/tr\.wikipedia\.org\//);
    assert.ok(facts[0].numbers.some((n) => n.raw === '1916'));
    assert.ok(facts[0].numbers.some((n) => n.raw === '%100'));

    // Graceful offline failure (no throw, no fabricated numbers)
    const offlineFacts = await fetchZeroFactResearch({
      prompt: 'Kara delikler bilimi nedir?',
      fetchImpl: async () => {
        throw new Error('Network offline');
      },
    });
    assert.deepEqual(offlineFacts, []);

    // SceneEvidenceGraph carries verified Wikipedia research facts
    const graph = buildSceneEvidenceGraph({
      visualItems: [],
      virtualClips: [],
      contentCards: [],
      speechClips: [],
      subtitles: [],
      format: '9:16',
      researchFacts: facts,
    });
    assert.equal(graph.researchFacts?.length, 1);
    assert.ok(graph.groundedNumbersCount >= 2);
    const formatted = formatSceneEvidenceGraphForAgent(graph);
    assert.match(formatted, /Wikipedia/);
    assert.match(formatted, /1916/);
  });

  it('Pexels/Pixabay anahtarı yoksa Türkçe net uyarı döndürür', async () => {
    const res = await fetchStockMediaForZeroMode({
      prompt: 'Uzay hakkında kısa video',
      targetFormat: '9:16',
      targetCount: 3,
      pexelsApiKey: '',
      pixabayApiKey: '',
    });
    assert.equal(res.missingKeys, true);
    assert.equal(res.items.length, 0);
    assert.equal(res.warning, MISSING_STOCK_KEY_MESSAGE);
  });

  it('2 GB RAM koruması: 4K elenir, yalnızca <=1080p ve doğru yönelim/tekrarsız medya seçilir', () => {
    const pexelsChoice = selectBestCappedPexelsVideoFile(
      [
        { file_type: 'video/mp4', width: 2160, height: 3840, link: 'https://videos.pexels.com/4k.mp4' },
        { file_type: 'video/mp4', width: 1080, height: 1920, link: 'https://videos.pexels.com/1080p.mp4' },
        { file_type: 'video/mp4', width: 1280, height: 720, link: 'https://videos.pexels.com/land.mp4' },
      ],
      '9:16'
    );
    assert.ok(pexelsChoice);
    assert.equal(pexelsChoice.link, 'https://videos.pexels.com/1080p.mp4');

    const pixabayChoice = selectBestCappedPixabayVideoFile({
      large: { url: 'https://cdn.pixabay.com/4k.mp4', width: 3840, height: 2160 },
      medium: { url: 'https://cdn.pixabay.com/720p.mp4', width: 1280, height: 720 },
    });
    assert.ok(pixabayChoice);
    assert.equal(pixabayChoice.link, 'https://cdn.pixabay.com/720p.mp4');

    const ranked = scoreAndFilterStockCandidates(
      [
        {
          provider: 'pexels',
          id: 'dup1',
          kind: 'video',
          width: 1080,
          height: 1920,
          durationSec: 6,
          downloadUrl: 'https://videos.pexels.com/a.mp4',
          sourceUrl: 'https://www.pexels.com/video/1',
          author: 'Ali',
          mimeType: 'video/mp4',
          tags: 'space',
        },
        {
          provider: 'pexels',
          id: 'wm1',
          kind: 'image',
          width: 1080,
          height: 1920,
          downloadUrl: 'https://images.pexels.com/wm.jpg',
          sourceUrl: 'https://www.pexels.com/photo/2',
          author: 'GettyImages',
          mimeType: 'image/jpeg',
          tags: 'watermark sample',
        },
        {
          provider: 'pexels',
          id: 'good_v',
          kind: 'video',
          width: 1080,
          height: 1920,
          durationSec: 8,
          downloadUrl: 'https://videos.pexels.com/vertical.mp4',
          sourceUrl: 'https://www.pexels.com/video/3',
          author: 'Zeynep',
          mimeType: 'video/mp4',
          tags: 'space stars',
        },
        {
          provider: 'pexels',
          id: 'good_h',
          kind: 'video',
          width: 1920,
          height: 1080,
          durationSec: 8,
          downloadUrl: 'https://videos.pexels.com/horizontal.mp4',
          sourceUrl: 'https://www.pexels.com/video/4',
          author: 'Can',
          mimeType: 'video/mp4',
          tags: 'space galaxy',
        },
      ],
      '9:16',
      new Set(['pexels:dup1']),
      new Set()
    );
    assert.equal(ranked.length, 2);
    assert.equal(ranked[0].id, 'good_v');
    assert.equal(ranked[1].id, 'good_h');
  });

  it('Deterministik İngilizce stok sorgu üretici Türkçe konuları çevirir ve iptalde temizlik yapar', () => {
    const queries = buildDeterministicStockQueries('Uzay ve bilim tarihi', undefined, 3);
    assert.ok(queries.some((q) => /space/.test(q)));
    assert.ok(queries.some((q) => /science/.test(q)));

    // Safe cleanup helper only counts temporary stock items
    const cleaned = cleanupTemporaryStockMedia([
      {
        id: 'u1',
        name: 'own.mp4',
        kind: 'video',
        mimeType: 'video/mp4',
        url: 'blob:user-own',
        size: 1024,
        isTemporaryStock: false,
      },
    ]);
    assert.equal(cleaned, 0);
  });

  it('API anahtarı maskeleme Pexels/Pixabay anahtarlarını ve ham Authorization başlığını gizler', () => {
    const rawPexelsKey = 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789AbCdEfGhIjKlMnOpQrSt';
    const logged = redactSensitiveText(
      `Authorization: ${rawPexelsKey}\npexels_api_key=${rawPexelsKey}\npixabayApiKey: 99887766-abcdef123456\nhttps://pixabay.com/api/?key=99887766-abcdef&q=space`
    );
    assert.ok(!logged.includes(rawPexelsKey), 'Ham Pexels anahtarı logda kalmamalı');
    assert.ok(!logged.includes('99887766-abcdef'), 'Pixabay anahtarı logda kalmamalı');
    assert.match(logged, /\[MASKED\]/);
  });

  it('YouTube açıklamasına stok kaynakçası isteğe bağlı olarak güvenle eklenir', () => {
    const block = formatStockAttributionBlock([
      {
        provider: 'pexels',
        id: '101',
        author: 'Mehmet Yılmaz',
        sourceUrl: 'https://www.pexels.com/video/101',
        kind: 'video',
      },
      {
        provider: 'pexels',
        id: '101',
        author: 'Mehmet Yılmaz',
        sourceUrl: 'https://www.pexels.com/video/101',
        kind: 'video',
      },
      {
        provider: 'pixabay',
        id: '202',
        author: 'NatureLab',
        sourceUrl: 'https://pixabay.com/videos/202',
        kind: 'video',
      },
    ]);
    assert.match(block, /Görsel Kaynaklar:/);
    assert.match(block, /Mehmet Yılmaz \(Pexels\)/);
    assert.match(block, /NatureLab \(Pixabay\)/);
    assert.equal(block.split('Mehmet Yılmaz').length - 1, 1);

    const draft = buildLocalYouTubePackageDraft({
      scenes: [],
      prompt: 'Uzay keşfi',
      format: '9:16',
      stockAttributions: [
        {
          provider: 'pexels',
          id: '101',
          author: 'Mehmet Yılmaz',
          sourceUrl: 'https://www.pexels.com/video/101',
          kind: 'video',
        },
      ],
    });
    assert.match(draft.description, /Mehmet Yılmaz \(Pexels\)/);
  });

  it('Sürüm dosyaları v1.0.75 / versionCode 76 ile tutarlıdır ve sha256 korunmuştur', (t) => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
    const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
    const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
    const storage = readFileSync(resolve('src/storage/studioStorage.ts'), 'utf8');
    const logger = readFileSync(resolve('src/diagnostics/crashLogger.ts'), 'utf8');

    assert.equal(pkg.version, '1.0.99');
    assert.equal(pkg.versionCode, 100);
    assert.equal(latest.version, '1.0.99');
    assert.equal(latest.versionCode, 100);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.99+100/wero-studio-1.0.99-100.apk'
    );
    verifyLatestApkSha256(t, latest);
    assert.match(gradle, /version:\s*'1\.0\.99',\s*versionCode:\s*100/);
    assert.match(storage, /'1\.0\.94'/);
    assert.match(logger, /'1\.0\.94'/);
    assert.match(logger, /:\s*91;/);
  });
});
