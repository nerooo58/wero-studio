import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runAIDirectorPipeline } from '../src/aiDirector/directorEngine';
import { buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import type { ApiPoolKeyEntry, DirectorGenerateOptions } from '../src/aiDirector/types';
import type { MediaItem } from '../src/types';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeSampleMedia(): MediaItem[] {
  return [
    {
      id: 'img-ui',
      name: 'arayuz_paneli.png',
      kind: 'image',
      url: 'blob:mock/img-ui',
      mimeType: 'image/png',
      size: 54000,
      width: 1920,
      height: 1080,
    },
    {
      id: 'img-sonuc',
      name: 'sonuc_ekrani.png',
      kind: 'image',
      url: 'blob:mock/img-sonuc',
      mimeType: 'image/png',
      size: 48000,
      width: 1920,
      height: 1080,
    },
  ];
}

function buildMockGroqJsonContent(promptText: string): string {
  const lower = promptText.toLocaleLowerCase('tr-TR');

  // QA Inspector agent response
  if (lower.includes('"passed"') || lower.includes('kalite kontrol') || lower.includes('denetçi')) {
    return JSON.stringify({
      passed: true,
      summary: 'Mock QA: Kurgu akışı, süreler ve yasaklı kelime temizliği onaylandı.',
      issues: [],
    });
  }

  // Copywriter agent response
  if (lower.includes('sceneindex') || lower.includes('metin & kanca') || lower.includes('düzenlenebilir')) {
    return JSON.stringify({
      scenes: [
        {
          sceneIndex: 0,
          kicker: 'DEVLOG',
          title: 'Yerel ve Hızlı Stüdyo',
          subtitle: 'Wero Studio ile sıfır veri kaybı ve temiz kurgu',
        },
      ],
    });
  }

  // Designer / Refiner / Director full plan response (deliberately includes a forbidden word to verify guardrail stripping!)
  return JSON.stringify({
    summary: 'Mock AI kurgu planı oluşturuldu.',
    recommendedPaletteId: 'gece-studyo',
    recommendedBgMotion: 'floatingShapes',
    recommendedShowWaveform: false,
    recommendedSubtitlePreset: 'clean_bar',
    recommendedSubtitlePosition: 'bottom',
    scenes: [
      {
        type: 'title',
        templateId: 6,
        kicker: 'BÖLÜM 01',
        title: 'clickbait Olmadan Wero Studio',
        subtitle: 'Arayüz yenilikleri ve yerel test altyapısı',
        duration: 3.0,
        transition: 'fade',
        transitionDuration: 0.45,
      },
      {
        type: 'media',
        templateId: 2,
        title: 'Yeni Arayüz Paneli',
        subtitle: 'Karanlık Mat Pro Stüdyo düzeni',
        duration: 5.0,
        transition: 'slideLeft',
        transitionDuration: 0.45,
        layout: 'framed',
        fit: 'contain',
        mediaSlots: [{ mediaId: 'img-ui', fileName: 'arayuz_paneli.png' }],
      },
      {
        type: 'media',
        templateId: 2,
        title: 'Sonuç Ekranı',
        subtitle: 'Otomatik testlerle doğrulanan çıktı',
        duration: 4.5,
        transition: 'diagonalWipe',
        transitionDuration: 0.45,
        layout: 'framed',
        fit: 'contain',
        mediaSlots: [{ mediaId: 'img-sonuc', fileName: 'sonuc_ekrani.png' }],
      },
      {
        type: 'cta',
        templateId: 1,
        title: 'Görüşlerini Paylaş',
        subtitle: 'Yeni sürümleri kaçırmamak için takip et',
        channelName: 'Wero Studio',
        buttonText: 'Abone Ol',
        duration: 3.5,
        transition: 'fade',
        transitionDuration: 0.45,
      },
    ],
  });
}

describe('runAIDirectorPipeline — 3 Mod Temel Akış Testleri (Mock API)', () => {
  const originalFetch = globalThis.fetch;
  const originalLocalStorage = (globalThis as { localStorage?: Storage }).localStorage;
  let fetchCalls: string[] = [];

  const mockPool: ApiPoolKeyEntry[] = [
    {
      id: 'mock-groq-1',
      label: 'Mock Groq Anahtarı',
      provider: 'groq',
      apiKey: 'gsk_MOCK_TEST_KEY_DO_NOT_LEAK_123456',
      enabled: true,
      createdAt: Date.now(),
    },
  ];

  beforeEach(() => {
    fetchCalls = [];
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchCalls.push(url);

      if (url.includes('api.groq.com/openai/v1/models')) {
        return new Response(
          JSON.stringify({
            data: [
              { id: 'llama-3.3-70b-versatile', active: true },
              { id: 'meta-llama/llama-4-scout-17b-16e-instruct', active: true },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        const rawBody = typeof init?.body === 'string' ? init.body : '{}';
        const content = buildMockGroqJsonContent(rawBody);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content } }],
            usage: { prompt_tokens: 180, completion_tokens: 120 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      throw new Error(`Beklenmeyen ağ çağrısı (mock engelledi): ${url}`);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, 'localStorage', {
        value: originalLocalStorage,
        configurable: true,
        writable: true,
      });
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  function makeOptions(runMode: DirectorGenerateOptions['runMode'], offlineFallback = false): DirectorGenerateOptions {
    const agentConfigs = buildDefaultAgentConfigs();
    for (const id of Object.keys(agentConfigs) as Array<keyof typeof agentConfigs>) {
      agentConfigs[id] = {
        ...agentConfigs[id],
        provider: 'groq',
        apiKey: '',
        enabled: !offlineFallback,
      };
    }

    return {
      runMode,
      prompt: 'Wero Studio arayüz devlog videosu, 16-24 sn olsun. "clickbait" kelimesi kullanma. "Wero Studio" mutlaka geçsin.',
      videoStyle: 'energetic_youtube',
      format: '16:9',
      primaryProvider: 'groq',
      allowFallback: false,
      groqApiKey: '',
      geminiApiKey: '',
      agentConfigs,
      apiPool: offlineFallback ? [] : mockPool,
      selectedAudioIds: [],
      selectedVisualIds: ['img-ui', 'img-sonuc'],
      mediaNotes: {
        'img-ui': { mediaId: 'img-ui', displayName: 'Arayüz Paneli', note: 'Yeni karanlık stüdyo arayüzü' },
        'img-sonuc': { mediaId: 'img-sonuc', displayName: 'Sonuç Ekranı', note: 'Test başarı ekranı' },
      },
      existingSubtitles: [],
    };
  }

  it('Hibrit modu API anahtarı yokken sıfır ağ çağrısı ile yerel yedek plan üretir', async () => {
    const res = await runAIDirectorPipeline(makeSampleMedia(), makeOptions('hybrid', true));

    assert.equal(fetchCalls.length, 0, 'API anahtarsız hibrit modda ağ isteği yapılmamalı');
    assert.ok(res.scenes.length >= 3, 'en az 3 sahne üretilmeli');
    assert.equal(res.stats.uniqueMediaUsed, 2, 'her iki görsel yerleştirilmeli');
    assert.ok(!JSON.stringify(res.scenes).toLocaleLowerCase('tr-TR').includes('clickbait'));
    assert.ok(JSON.stringify(res.scenes).includes('Wero Studio'));
    assert.ok(!JSON.stringify(res).includes('gsk_MOCK_TEST_KEY'));
  });

  it('Hibrit (hybrid) modu yerel iskeleti koruyarak mock AI ile zenginleştirir', async () => {
    const res = await runAIDirectorPipeline(makeSampleMedia(), makeOptions('hybrid'));

    assert.ok(res.scenes.length >= 3);
    assert.equal(res.stats.uniqueMediaUsed, 2);
    assert.ok(!JSON.stringify(res.scenes).toLocaleLowerCase('tr-TR').includes('clickbait'));
    assert.ok(JSON.stringify(res.scenes).includes('Wero Studio'));
    assert.ok(!JSON.stringify(res).includes('gsk_MOCK_TEST_KEY'), 'API anahtarı çıktıda asla görünmemeli');
  });

  it('Tam AI (full_ai) modu mock API havuzuyla çalışıp kurallara uyumlu plan üretir', async () => {
    const res = await runAIDirectorPipeline(makeSampleMedia(), makeOptions('full_ai'));

    assert.ok(fetchCalls.some((u) => u.includes('api.groq.com')), 'full_ai mock Groq çağrısı yapmalı');
    assert.ok(res.scenes.length >= 3);
    assert.equal(res.stats.uniqueMediaUsed, 2);
    assert.ok(!JSON.stringify(res.scenes).toLocaleLowerCase('tr-TR').includes('clickbait'));
    assert.ok(JSON.stringify(res.scenes).includes('Wero Studio'));
    assert.ok(!JSON.stringify(res).includes('gsk_MOCK_TEST_KEY'), 'API anahtarı çıktıda asla görünmemeli');
  });
});
