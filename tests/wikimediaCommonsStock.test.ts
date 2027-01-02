import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearStockQueryCacheForTest,
  fetchStockMediaForZeroMode,
  isProperNounOrBrandQuery,
  searchInteractiveStockMedia,
  searchWikimediaCommonsCandidates,
} from '../src/zero/stockMediaFetcher';
import { formatStockAttributionBlock } from '../src/youtube/packager';

test('isProperNounOrBrandQuery detects games/apps/brands while keeping generic stock queries false', () => {
  assert.equal(isProperNounOrBrandQuery('Flappy Bird'), true);
  assert.equal(isProperNounOrBrandQuery('Android'), true);
  assert.equal(isProperNounOrBrandQuery('GitHub'), true);
  assert.equal(isProperNounOrBrandQuery('Apollo 11'), true);
  assert.equal(isProperNounOrBrandQuery('Minecraft'), true);

  assert.equal(isProperNounOrBrandQuery('volcano lava eruption'), false);
  assert.equal(isProperNounOrBrandQuery('deep ocean coral reef'), false);
  assert.equal(isProperNounOrBrandQuery('city skyline night'), false);
});

test('searchWikimediaCommonsCandidates uses origin=* and strictly filters MIME & dimensions', async () => {
  let requestedUrl = '';
  const mockFetch: typeof fetch = async (input) => {
    requestedUrl = String(input);
    return new Response(
      JSON.stringify({
        query: {
          pages: {
            '101': {
              pageid: 101,
              index: 0,
              title: 'File:Flappy Bird screenshot.png',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Flappy_Bird_screenshot.png',
                  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Flappy_Bird_screenshot.png/720px-Flappy_Bird_screenshot.png',
                  thumbwidth: 720,
                  thumbheight: 1280,
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Flappy_Bird_screenshot.png',
                  mime: 'image/png',
                  width: 720,
                  height: 1280,
                  extmetadata: {
                    Artist: { value: '<a href="https://example.org">Dong Nguyen</a>' },
                    ImageDescription: { value: 'Flappy Bird mobile game gameplay screenshot' },
                    Categories: { value: 'Flappy Bird|Mobile video games' },
                  },
                },
              ],
            },
            '102': {
              pageid: 102,
              index: 1,
              title: 'File:Tiny_icon.svg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/b/bc/Tiny_icon.svg',
                  mime: 'image/svg+xml',
                  width: 1024,
                  height: 1024,
                },
              ],
            },
            '103': {
              pageid: 103,
              index: 2,
              title: 'File:Small_thumb.jpg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/c/cd/Small_thumb.jpg',
                  mime: 'image/jpeg',
                  width: 240,
                  height: 240,
                },
              ],
            },
            '104': {
              pageid: 104,
              index: 3,
              title: 'File:Flappy_Bird_hi_res_cabinet.jpg',
              imageinfo: [
                {
                  url: 'https://upload.wikimedia.org/wikipedia/commons/d/de/Flappy_Bird_hi_res_cabinet.jpg',
                  thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/d/de/Flappy_Bird_hi_res_cabinet.jpg/1280px-Flappy_Bird_hi_res_cabinet.jpg',
                  thumbwidth: 1280,
                  thumbheight: 720,
                  mime: 'image/jpeg',
                  width: 4000,
                  height: 2250,
                  extmetadata: {
                    Artist: { value: 'Wikimedia Photographer' },
                    ImageDescription: { value: 'Flappy Bird arcade cabinet display' },
                  },
                },
              ],
            },
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };

  const results = await searchWikimediaCommonsCandidates({
    query: 'Flappy Bird',
    fetchImpl: mockFetch,
  });

  assert.match(requestedUrl, /^https:\/\/commons\.wikimedia\.org\/w\/api\.php\?/);
  assert.match(requestedUrl, /[?&]origin=\*/);
  assert.match(requestedUrl, /[?&]gsrnamespace=6/);
  assert.equal(results.length, 2, 'Only valid >=480px JPEG/PNG/WEBP results should remain');
  assert.equal(results[0].provider, 'wikimedia');
  assert.equal(results[0].author, 'Dong Nguyen');
  assert.equal(results[1].width, 1280);
  assert.equal(results[1].height, 720);
  assert.match(results[1].downloadUrl, /1280px-/);
});

test('fetchStockMediaForZeroMode routes proper nouns to Wikimedia first and falls back on empty Pixabay results', async () => {
  clearStockQueryCacheForTest();
  const calledUrls: string[] = [];

  const mockFetch: typeof fetch = async (input) => {
    const url = String(input);
    calledUrls.push(url);
    if (url.startsWith('https://commons.wikimedia.org/')) {
      return new Response(
        JSON.stringify({
          query: {
            pages: {
              '201': {
                pageid: 201,
                index: 0,
                title: 'File:Android_robot_display.jpg',
                imageinfo: [
                  {
                    url: 'https://upload.wikimedia.org/wikipedia/commons/e/ef/Android_robot_display.jpg',
                    thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/e/ef/Android_robot_display.jpg/1280px-Android_robot_display.jpg',
                    thumbwidth: 1280,
                    thumbheight: 720,
                    mime: 'image/jpeg',
                    width: 1280,
                    height: 720,
                    extmetadata: {
                      Artist: { value: 'Tech Archive' },
                      ImageDescription: { value: 'Android hardware and operating system showcase' },
                      Categories: { value: 'Android (operating system)|Mobile technology' },
                    },
                  },
                ],
              },
              '202': {
                pageid: 202,
                index: 1,
                title: 'File:Android_phone_screen.png',
                imageinfo: [
                  {
                    url: 'https://upload.wikimedia.org/wikipedia/commons/f/fa/Android_phone_screen.png',
                    thumburl: 'https://upload.wikimedia.org/wikipedia/commons/thumb/f/fa/Android_phone_screen.png/900px-Android_phone_screen.png',
                    thumbwidth: 900,
                    thumbheight: 1600,
                    mime: 'image/png',
                    width: 900,
                    height: 1600,
                    extmetadata: {
                      Artist: { value: 'Mobile Archive' },
                      ImageDescription: { value: 'Android operating system interface screen' },
                    },
                  },
                ],
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('https://upload.wikimedia.org/')) {
      return new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      });
    }
    // Empty Pixabay response
    return new Response(JSON.stringify({ hits: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  // Proper noun ("Android") works even WITHOUT Pixabay/Pexels API keys via Wikimedia
  const entityRes = await fetchStockMediaForZeroMode({
    prompt: 'Android',
    targetFormat: '16:9',
    targetCount: 1,
    allowWikimedia: true,
    fetchImpl: mockFetch,
  });

  assert.equal(entityRes.missingKeys, false);
  assert.equal(entityRes.items.length, 1);
  assert.equal(entityRes.items[0].stockAttribution?.provider, 'wikimedia');
  assert.ok(calledUrls.some((u) => u.startsWith('https://commons.wikimedia.org/')));

  const creditBlock = formatStockAttributionBlock(entityRes.attributions);
  assert.match(creditBlock, /\(Wikimedia Commons\)/);

  // Interactive source switcher returns missingKeyForSource on Pixabay without key, and works on Wikimedia without key
  const pixabayNoKey = await searchInteractiveStockMedia({
    query: 'GitHub',
    source: 'pixabay',
    targetFormat: '16:9',
    pixabayApiKey: '',
    fetchImpl: mockFetch,
  });
  assert.equal(pixabayNoKey.missingKeyForSource, true);
  assert.equal(pixabayNoKey.candidates.length, 0);

  const wikimediaInteractive = await searchInteractiveStockMedia({
    query: 'Android',
    source: 'wikimedia',
    targetFormat: '16:9',
    fetchImpl: mockFetch,
  });
  assert.ok(wikimediaInteractive.candidates.length >= 1);
  assert.equal(wikimediaInteractive.candidates[0].provider, 'wikimedia');
});
