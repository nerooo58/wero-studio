import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  analyzeThumbnailRgbaPixels,
  broadenQueryToTier2,
  enhanceStockQueryForCinema,
  fetchStockMediaForZeroMode,
  getTier3MoodFallbackQuery,
  isBlacklistedStockCandidate,
  StockCandidate,
  THUMB_SAMPLE_HEIGHT,
  THUMB_SAMPLE_WIDTH,
} from '../src/zero/stockMediaFetcher';
import {
  countUniqueTemplates,
  parseEditingIntentSpec,
  runIntentCompliancePatchLoop,
} from '../src/aiDirector/intentAudit';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { computeKenBurnsCrop } from '../src/engine/canvasHelpers';
import { MediaItem } from '../src/types';

function makeRgbaFrame(
  fill: (x: number, y: number) => [number, number, number]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(THUMB_SAMPLE_WIDTH * THUMB_SAMPLE_HEIGHT * 4);
  for (let y = 0; y < THUMB_SAMPLE_HEIGHT; y += 1) {
    for (let x = 0; x < THUMB_SAMPLE_WIDTH; x += 1) {
      const idx = (y * THUMB_SAMPLE_WIDTH + x) * 4;
      const [r, g, b] = fill(x, y);
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
    }
  }
  return buf;
}

describe('Wero Studio v1.0.69 — Zero Mod Kalite Filtresi, Sıfır Boş Sahne & Zorunlu Şablon Sayısı', () => {
  it('Kara liste yeşil ekran, chroma key, izole ve çöp şablon adaylarını kesin olarak eler', () => {
    const base: StockCandidate = {
      provider: 'pixabay',
      id: '101',
      kind: 'video',
      width: 1920,
      height: 1080,
      durationSec: 6,
      downloadUrl: 'https://cdn.pixabay.com/video/101.mp4',
      sourceUrl: 'https://pixabay.com/videos/101/',
      author: 'Creator',
      mimeType: 'video/mp4',
      tags: 'prehistoric forest mist volcano',
    };

    assert.equal(isBlacklistedStockCandidate(base), false);
    assert.equal(isBlacklistedStockCandidate({ ...base, tags: 'dinosaur green screen 3d' }), true);
    assert.equal(isBlacklistedStockCandidate({ ...base, tags: 'chroma key reptile' }), true);
    assert.equal(isBlacklistedStockCandidate({ ...base, tags: 'blue screen studio' }), true);
    assert.equal(isBlacklistedStockCandidate({ ...base, tags: 'isolated object white background' }), true);
    assert.equal(isBlacklistedStockCandidate({ ...base, tags: 'subscribe lower third overlay' }), true);
    assert.equal(isBlacklistedStockCandidate({ ...base, sourceUrl: 'https://pixabay.com/videos/template-countdown-99/' }), true);
  });

  it('64x36 thumbnail piksel ön kontrolü >28% yeşil/mavi ekranı ve düz boş kareyi reddeder', () => {
    const greenScreen = makeRgbaFrame(() => [25, 225, 30]);
    const greenRes = analyzeThumbnailRgbaPixels(greenScreen);
    assert.equal(greenRes.ok, false);
    assert.equal(greenRes.reason, 'green_screen');

    const blueScreen = makeRgbaFrame(() => [25, 45, 235]);
    const blueRes = analyzeThumbnailRgbaPixels(blueScreen);
    assert.equal(blueRes.ok, false);
    assert.equal(blueRes.reason, 'blue_screen');

    const flatWhite = makeRgbaFrame(() => [248, 248, 248]);
    const whiteRes = analyzeThumbnailRgbaPixels(flatWhite);
    assert.equal(whiteRes.ok, false);

    // Realistic sky/horizon/forest scene with high luminance contrast
    const cinematic = makeRgbaFrame((x, y) => {
      if (y < 14) return [180 - x, 130 - y * 2, 95];
      if (y < 24) return [70 + (x % 15), 85, 65];
      return [28 + (x % 20), 34, 24];
    });
    const okRes = analyzeThumbnailRgbaPixels(cinematic);
    assert.equal(okRes.ok, true);
    assert.ok(okRes.contrastScore > 20);
  });

  it('3 kademeli sorgu iyileştirme ve yedekleme yeşil ekranı atlayıp en kontrastlı temiz klibi hero yapar', async () => {
    const enhanced = enhanceStockQueryForCinema('dinosaur forest');
    assert.match(enhanced, /cinematic|documentary|realistic|landscape|dramatic/i);
    assert.equal(broadenQueryToTier2('prehistoric volcano fog cinematic'), 'prehistoric volcano');
    assert.match(getTier3MoodFallbackQuery('Dinozorlar neden yok oldu?'), /prehistoric|volcano|forest|fog/i);

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('pixabay.com/api/videos')) {
        if (url.includes('q=') && !url.toLowerCase().includes('prehistoric')) {
          return new Response(
            JSON.stringify({
              hits: [
                {
                  id: 1,
                  tags: 'dinosaur green screen chroma key',
                  duration: 6,
                  user: 'BadUser',
                  pageURL: 'https://pixabay.com/videos/1/',
                  videos: {
                    medium: {
                      url: 'https://cdn.pixabay.com/video/bad.mp4',
                      width: 1280,
                      height: 720,
                      thumbnail: 'https://cdn.pixabay.com/thumb/bad.jpg',
                    },
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            hits: [
              {
                id: 20,
                tags: 'volcano smoke clouds landscape',
                duration: 8,
                user: 'GoodLow',
                pageURL: 'https://pixabay.com/videos/20/',
                videos: {
                  medium: {
                    url: 'https://cdn.pixabay.com/video/good-low.mp4',
                    width: 1280,
                    height: 720,
                    thumbnail: 'https://cdn.pixabay.com/thumb/low.jpg',
                  },
                },
              },
              {
                id: 21,
                tags: 'dramatic prehistoric forest fog sunset',
                duration: 8,
                user: 'GoodHero',
                pageURL: 'https://pixabay.com/videos/21/',
                videos: {
                  medium: {
                    url: 'https://cdn.pixabay.com/video/good-hero.mp4',
                    width: 1280,
                    height: 720,
                    thumbnail: 'https://cdn.pixabay.com/thumb/hero.jpg',
                  },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('pixabay.com/api/')) {
        return new Response(JSON.stringify({ hits: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'content-type': 'video/mp4' },
      });
    };

    const result = await fetchStockMediaForZeroMode({
      prompt: 'Dinozorlar neden yok oldu?',
      targetFormat: '16:9',
      targetCount: 2,
      pixabayApiKey: 'demo-key',
      fetchImpl: mockFetch,
      pixelCheckImpl: async (thumbUrl) => {
        if (thumbUrl.includes('bad.jpg')) {
          return {
            ok: false,
            reason: 'green_screen',
            greenRatio: 0.72,
            blueRatio: 0,
            lumaStdDev: 18,
            meanLuma: 150,
            contrastScore: 0,
          };
        }
        return {
          ok: true,
          greenRatio: 0.02,
          blueRatio: 0.03,
          lumaStdDev: thumbUrl.includes('hero.jpg') ? 58 : 28,
          meanLuma: 110,
          contrastScore: thumbUrl.includes('hero.jpg') ? 85 : 32,
        };
      },
    });

    assert.ok(result.items.length >= 1);
    assert.ok(result.heroMediaId);
    assert.equal(result.items[0].id, result.heroMediaId);
    assert.ok(result.items.every((it) => !it.name.toLowerCase().includes('green')));
  });

  it('Prompt içinden minTemplates / targetTemplates / maxTemplates değerlerini ayrıştırır', () => {
    const prompt1 = 'Belgesel tarzı dinozor videosu hazırla, en az 15 farklı şablon kullan.';
    const spec1 = parseEditingIntentSpec({
      prompt: prompt1,
      format: '16:9',
      videoStyle: 'documentary',
      rulebook: buildPromptRulebook({ prompt: prompt1, format: '16:9', videoStyle: 'documentary' }),
    });
    assert.equal(spec1.minTemplates, 15);

    const prompt2 = '12 ayrı şablon ile hızlı bir video kurgula.';
    const spec2 = parseEditingIntentSpec({
      prompt: prompt2,
      format: '16:9',
      videoStyle: 'shorts_fast',
      rulebook: buildPromptRulebook({ prompt: prompt2, format: '16:9', videoStyle: 'shorts_fast' }),
    });
    assert.equal(spec2.targetTemplates, 12);

    const prompt3 = 'En fazla 8 şablon kullanarak sade bir rehber yap.';
    const spec3 = parseEditingIntentSpec({
      prompt: prompt3,
      format: '16:9',
      videoStyle: 'tutorial',
      rulebook: buildPromptRulebook({ prompt: prompt3, format: '16:9', videoStyle: 'tutorial' }),
    });
    assert.equal(spec3.maxTemplates, 8);
  });

  it('minTemplates=15 sert kuralı uzun sahneleri böler ve ardışık tekrarsız >=15 benzersiz şablon üretir', () => {
    const prompt = 'Dinozorlar belgeseli yap, en az 15 farklı şablon kullan.';
    const rulebook = buildPromptRulebook({ prompt, format: '16:9', videoStyle: 'documentary' });
    const intentSpec = parseEditingIntentSpec({
      prompt,
      format: '16:9',
      videoStyle: 'documentary',
      rulebook,
    });
    const visuals: MediaItem[] = [
      {
        id: 'img_1',
        name: 'volcano.jpg',
        kind: 'image',
        mimeType: 'image/jpeg',
        url: 'blob:volcano',
        size: 120_000,
        width: 1920,
        height: 1080,
        isTemporaryStock: true,
      },
      {
        id: 'img_2',
        name: 'forest.jpg',
        kind: 'image',
        mimeType: 'image/jpeg',
        url: 'blob:forest',
        size: 110_000,
        width: 1920,
        height: 1080,
        isTemporaryStock: true,
      },
    ];

    const res = runIntentCompliancePatchLoop({
      draft: {
        summary: 'Dinozor belgeseli',
        scenes: [
          { type: 'title', templateId: 1, title: 'Dinozorlar', duration: 6 },
          {
            type: 'media',
            templateId: 1,
            title: 'Asteroit Etkisi',
            duration: 12,
            mediaSlots: [{ mediaId: 'img_1', fileName: 'volcano.jpg', startOffset: 0 }],
          },
          {
            type: 'media',
            templateId: 1,
            title: 'Ormanların Sonu',
            duration: 12,
            mediaSlots: [{ mediaId: 'img_2', fileName: 'forest.jpg', startOffset: 0 }],
          },
          { type: 'cards', templateId: 1, title: 'Kanıtlar', duration: 10 },
          { type: 'cta', templateId: 1, title: 'İzlediğiniz için teşekkürler', duration: 5 },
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
      maxRounds: 2,
    });

    const scenes = res.draft.scenes ?? [];
    const uniqueCount = countUniqueTemplates(scenes);
    assert.ok(uniqueCount >= 15, `Beklenen >= 15 benzersiz şablon, üretilen: ${uniqueCount}`);
    assert.equal(res.audit.uniqueTemplatesUsed, uniqueCount);
    assert.equal(res.audit.targetTemplatesCount, 15);
    assert.match(res.audit.summaryText, /Kullanılan farklı şablon:\s*\d+\s*\/\s*Hedef:\s*15/);

    for (let i = 1; i < scenes.length; i += 1) {
      const prev = `${scenes[i - 1].type}:${scenes[i - 1].templateId ?? 1}`;
      const cur = `${scenes[i].type}:${scenes[i].templateId ?? 1}`;
      assert.notEqual(cur, prev, `Ardışık sahneler ${i} ve ${i + 1} aynı şablonu kullanmamalı`);
    }

    // Zero empty media scenes
    for (const sc of scenes) {
      if (sc.type === 'media') {
        assert.ok(sc.mediaSlots && sc.mediaSlots[0]?.mediaId, 'Medya sahnesi boş bırakılamaz');
      }
    }
  });

  it('Ken Burns kırpma motoru p=0 -> p=1 arasında pürüzsüz zoom/pan üretir ve filtre uygulamaz', () => {
    const start = computeKenBurnsCrop(1920, 1080, 1920, 1080, 0.5, 0.5, {
      progress: 0,
      zoomFrom: 1.02,
      zoomTo: 1.12,
      panX: 0.7,
      panY: -0.3,
    });
    const end = computeKenBurnsCrop(1920, 1080, 1920, 1080, 0.5, 0.5, {
      progress: 1,
      zoomFrom: 1.02,
      zoomTo: 1.12,
      panX: 0.7,
      panY: -0.3,
    });

    assert.ok(end.scale > start.scale);
    assert.ok(end.cropW < start.cropW);
    assert.ok(end.cropX !== start.cropX);
    assert.ok(end.cropX >= 0 && end.cropX + end.cropW <= 1920.01);
    assert.ok(end.cropY >= 0 && end.cropY + end.cropH <= 1080.01);
  });

  it('Sürüm dosyaları v1.0.69 / versionCode 70 ile tutarlıdır ve sha256 korunmuştur', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
    const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
    const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
    const storage = readFileSync(resolve('src/storage/studioStorage.ts'), 'utf8');
    const logger = readFileSync(resolve('src/diagnostics/crashLogger.ts'), 'utf8');

    assert.equal(pkg.version, '1.0.69');
    assert.equal(pkg.versionCode, 70);
    assert.equal(latest.version, '1.0.69');
    assert.equal(latest.versionCode, 70);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.69+70/wero-studio-1.0.69-70.apk'
    );
    assert.equal(
      latest.sha256,
      'c198ef2d2cbf5b6b8dfe29f006593ea60be94cec101e0f64197d125b43d878d2'
    );
    assert.match(gradle, /version:\s*'1\.0\.69',\s*versionCode:\s*70/);
    assert.match(storage, /'1\.0\.69'/);
    assert.match(logger, /'1\.0\.69'/);
    assert.match(logger, /:\s*70;/);
  });
});
