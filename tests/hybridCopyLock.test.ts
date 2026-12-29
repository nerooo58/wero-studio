import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCopywriterSpeechBindings,
  runCopywriterAgent,
  sanitizeCopywriterTextField,
} from '../src/aiDirector/multiAgentOrchestrator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import type { ApiPoolKeyEntry, DirectorPlanSceneRaw } from '../src/aiDirector/types';
import type { SpeechClip, SubtitleSegment } from '../src/subtitles/types';

function makeSubSegment(
  id: string,
  clipId: string,
  startSec: number,
  endSec: number,
  text: string
): SubtitleSegment {
  const words = text.split(' ').filter(Boolean);
  const step = (endSec - startSec) / Math.max(1, words.length);
  return {
    id,
    clipId,
    startSec,
    endSec,
    relStartSec: startSec,
    relEndSec: endSec,
    words: words.map((w, i) => ({
      text: w,
      startSec: startSec + i * step,
      endSec: startSec + (i + 1) * step,
      relStartSec: startSec + i * step,
      relEndSec: startSec + (i + 1) * step,
    })),
  };
}

describe('Hibrit AI Ekran Yazıları — Konuşma Parçası ID Kilidi ve Çıktı Doğrulama', () => {
  const originalFetch = globalThis.fetch;

  const mockPool: ApiPoolKeyEntry[] = [
    {
      id: 'mock-groq-copy',
      label: 'Mock Groq Copywriter',
      provider: 'groq',
      apiKey: 'gsk_MOCK_COPY_TEST_KEY',
      enabled: true,
      createdAt: Date.now(),
    },
  ];

  const speechClips: SpeechClip[] = [
    {
      id: 'clip-1',
      mediaId: 'aud-1',
      name: 'anlatim.mp3',
      timelineStartSec: 3.0,
      sourceStartSec: 0,
      durationSec: 12.0,
      sourceDurationSec: 12.0,
      volume: 1,
      muted: false,
    },
  ];

  const subtitles: SubtitleSegment[] = [
    makeSubSegment('seg-intro', 'clip-1', 3.2, 8.2, 'İlk adımda kurulum ayarlarını düzenliyoruz.'),
    makeSubSegment('seg-result', 'clip-1', 8.6, 14.5, 'Sonuçta performans iki katına çıkıyor.'),
  ];

  const draftScenes: DirectorPlanSceneRaw[] = [
    {
      type: 'title',
      templateId: 6,
      kicker: 'BAŞLIYORUZ',
      title: 'Kurulum Rehberi',
      subtitle: 'Hızlı başlangıç',
      duration: 3.0,
    },
    {
      type: 'media',
      templateId: 2,
      kicker: 'ADIM 01',
      title: 'Ayarları Düzenle',
      subtitle: 'Temel kurulum adımı',
      duration: 5.5,
      speechClipId: 'clip-1',
    },
    {
      type: 'cards',
      templateId: 4,
      kicker: 'SONUÇ',
      title: 'Performans Artışı',
      subtitle: 'Gerçek ölçüm özeti',
      duration: 6.2,
      speechClipId: 'clip-1',
      cards: [{ label: '01', title: 'Hız', description: 'İki kat hızlı yanıt' }],
    },
  ];

  beforeEach(() => {
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('buildCopywriterSpeechBindings her sahneyi yalnızca örtüşen konuşma parçası ID’sine ve zaman aralığına kilitler', () => {
    const bindings = buildCopywriterSpeechBindings(draftScenes, speechClips, subtitles);
    assert.equal(bindings.length, 3);
    assert.equal(bindings[0].speechSegmentId, undefined, 'Sessiz açılış sahnesi konuşma ID’si almamalı');
    assert.equal(bindings[1].speechSegmentId, 'seg-intro');
    assert.equal(bindings[1].alignedStartSec, 3.2);
    assert.equal(bindings[1].alignedEndSec, 8.2);
    assert.equal(bindings[2].speechSegmentId, 'seg-result');
    assert.equal(bindings[2].alignedStartSec, 8.6);
    assert.equal(bindings[2].alignedEndSec, 14.5);
  });

  it('sanitizeCopywriterTextField boş, yasaklı, yer tutucu, dosya adı, • yığını, yarım cümle ve aşırı uzun metni temizler', () => {
    const rulebook = buildPromptRulebook({
      prompt: 'Rehber videosu, "clickbait" kelimesi yasak.',
      format: '16:9',
      videoStyle: 'tutorial',
    });

    assert.equal(
      sanitizeCopywriterTextField('   ', { maxChars: 60, rulebook, fallback: 'Orijinal' }).value,
      'Orijinal'
    );
    assert.equal(
      sanitizeCopywriterTextField('Yeni Bölüm', { maxChars: 60, rulebook, fallback: 'Orijinal' }).value,
      'Orijinal'
    );
    assert.equal(
      sanitizeCopywriterTextField('Cyber Horizon', { maxChars: 60, rulebook, fallback: 'Orijinal' }).value,
      'Orijinal'
    );
    assert.equal(
      sanitizeCopywriterTextField('IMG_20261229_0012.jpg', { maxChars: 60, rulebook, fallback: 'Orijinal' }).value,
      'Orijinal'
    );
    assert.equal(
      sanitizeCopywriterTextField('Hız • Güç • Stil', { maxChars: 60, rulebook, fallback: 'Orijinal' }).value,
      'Orijinal'
    );
    assert.equal(
      sanitizeCopywriterTextField('Harika Kurulum Adımları...', { maxChars: 60, rulebook, fallback: 'Orijinal' }).value,
      'Harika Kurulum Adımları'
    );
    const cleanedForbidden = sanitizeCopywriterTextField('Büyük clickbait Olmadan Net Ayarlar', {
      maxChars: 60,
      rulebook,
      fallback: 'Orijinal',
    }).value;
    assert.ok(cleanedForbidden && !cleanedForbidden.toLocaleLowerCase('tr-TR').includes('clickbait'));

    const longInput = 'Bu çok uzun bir Türkçe başlık metnidir ve ekran sınırını kesinlikle aşmaması için kelime sınırında kırpılmalıdır.';
    const clamped = sanitizeCopywriterTextField(longInput, {
      maxChars: 45,
      rulebook,
      fallback: 'Orijinal',
    }).value;
    assert.ok(clamped && clamped.length <= 45);
  });

  it('runCopywriterAgent tam transkripti göndermez, uydurma zamanı yok sayar ve uyumsuz/sahte ID’yi reddeder', async () => {
    let capturedPromptBody = '';
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('api.groq.com/openai/v1/chat/completions')) {
        capturedPromptBody = typeof init?.body === 'string' ? init.body : '';
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    summary: 'Güncel özet',
                    scenes: [
                      {
                        sceneIndex: 0,
                        speechSegmentId: 'sahte-id-999', // Unbound scene fabricating ID -> MUST reject
                        title: 'Reddedilmeli Başlık',
                      },
                      {
                        sceneIndex: 1,
                        speechSegmentId: 'seg-intro', // Exact matching ID -> MUST accept + drop invented time fields + clean text
                        title: 'Temiz Kurulum Adımı...',
                        subtitle: 'clickbait Olmadan Net Ayarlar',
                        duration: 99.9,
                        startSec: 42,
                        endSec: 88,
                        timelineStartSec: 12,
                      },
                      {
                        sceneIndex: 2,
                        speechSegmentId: 'seg-yanlis', // Wrong ID for scene 2 -> MUST reject
                        title: 'Bu Da Reddedilmeli',
                      },
                    ],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 80 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Beklenmeyen fetch URL: ${url}`);
    }) as typeof fetch;

    const rulebook = buildPromptRulebook({
      prompt: 'Kurulum rehberi hazırla, "clickbait" kullanma.',
      format: '16:9',
      videoStyle: 'tutorial',
    });

    const configs = buildDefaultAgentConfigs();
    configs.copywriter = { ...configs.copywriter, provider: 'groq', enabled: true };

    const res = await runCopywriterAgent({
      draft: { scenes: draftScenes },
      format: '16:9',
      videoStyle: 'tutorial',
      userPrompt: 'Kurulum rehberi hazırla, "clickbait" kullanma.',
      transcripts: [
        {
          clipId: 'clip-1',
          mediaId: 'aud-1',
          fileName: 'anlatim.mp3',
          displayName: 'anlatim.mp3',
          timelineStartSec: 3.0,
          durationSec: 60,
          fullText: 'GIZLI_TAM_TRANSKRIPT_GONDERILMEMELI birinci bölüm ikinci bölüm üçüncü bölüm',
          segments: [],
          wordCount: 7,
        },
      ],
      virtualClips: [],
      speechClips,
      subtitles,
      rulebook,
      configs,
      allowFallback: false,
      legacyKeys: {},
      apiPool: mockPool,
    });

    // Token saving: unrelated full transcript MUST NOT be dumped into prompt
    assert.ok(
      !capturedPromptBody.includes('GIZLI_TAM_TRANSKRIPT_GONDERILMEMELI'),
      'Tüm transkript AI promptuna dökülmemeli'
    );
    assert.ok(capturedPromptBody.includes('seg-intro'), 'Hizalanmış konuşma ID gönderilmeli');
    assert.ok(capturedPromptBody.includes('seg-result'), 'Hizalanmış konuşma ID gönderilmeli');

    const outScenes = res.draft.scenes!;
    // Scene 0: fabricated ID rejected
    assert.equal(outScenes[0].title, 'Kurulum Rehberi');
    assert.equal(outScenes[0].speechSegmentId, undefined);

    // Scene 1: matching ID accepted, text sanitized, invented timestamps completely dropped
    assert.equal(outScenes[1].speechSegmentId, 'seg-intro');
    assert.equal(outScenes[1].title, 'Temiz Kurulum Adımı');
    assert.ok(outScenes[1].subtitle && !outScenes[1].subtitle.toLocaleLowerCase('tr-TR').includes('clickbait'));
    assert.equal(outScenes[1].duration, 5.5, 'AI tarafından uydurulan süre asla uygulanmamalı');
    assert.equal('startSec' in outScenes[1], false);
    assert.equal('endSec' in outScenes[1], false);
    assert.equal('timelineStartSec' in outScenes[1], false);

    // Scene 2: mismatched ID rejected
    assert.equal(outScenes[2].title, 'Performans Artışı');
    assert.equal(outScenes[2].speechSegmentId, 'seg-result');

    assert.equal(res.stats?.rejectedIdCount, 2);
    assert.equal(res.stats?.droppedTimeFieldsCount, 4);
    assert.ok((res.stats?.cleanedFieldCount ?? 0) >= 2);
  });
});
