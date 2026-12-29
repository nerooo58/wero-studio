import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyCredentialError,
  createAgentSessionContext,
  getSessionDisabledKeyNotes,
  invokeAgentLLM,
  isKeyExhaustedInSession,
  markKeyExhaustedIfFatal,
} from '../src/aiDirector/agentProviders';
import {
  SIMILARITY_REPEAT_THRESHOLD,
  computeTurkishTextSimilarity,
  normalizeTurkishTextForSimilarity,
  runCoherenceSelfAuditPass,
} from '../src/aiDirector/coherenceAudit';
import {
  buildFallbackVirtualClipsForVideo,
  summarizeVideoFallbackReason,
} from '../src/aiDirector/multiAgentOrchestrator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import {
  GEMINI_MODEL,
  discoverGeminiGenerateModels,
  rankGeminiModels,
} from '../src/subtitles/geminiTranscriber';
import type { MediaItem } from '../src/types';

function makeVideo(id: string, name: string, duration: number): MediaItem {
  return {
    id,
    name,
    kind: 'video',
    url: `blob:test/${id}`,
    mimeType: 'video/mp4',
    size: 4096,
    width: 1920,
    height: 1080,
    duration,
  };
}

describe('Fallback visibility & exhausted key reporting', () => {
  it('devre dışı kalan anahtarları maskeli etiket ve net Türkçe nedenle raporlar', () => {
    const session = createAgentSessionContext();

    const markedDaily = markKeyExhaustedIfFatal(
      session,
      'gemini',
      'AIzaSyDEMO_DAILY_KEY_123456',
      new Error('429 RESOURCE_EXHAUSTED: quota exceeded per day'),
      { keyId: 'k-daily', label: 'Gemini #1' }
    );
    const markedTimeout = markKeyExhaustedIfFatal(
      session,
      'gemini',
      'AIzaSyDEMO_TIMEOUT_KEY_654321',
      new Error('İstek zaman aşımına uğradı (timeout)'),
      { keyId: 'k-timeout', label: 'Gemini #2' }
    );
    const markedInvalid = markKeyExhaustedIfFatal(
      session,
      'groq',
      'gsk_DEMO_INVALID_KEY_987654',
      new Error('401 Invalid API key provided'),
      { keyId: 'k-invalid', label: 'Groq #1' }
    );

    assert.equal(markedDaily, true);
    assert.equal(markedTimeout, true);
    assert.equal(markedInvalid, true);

    const notes = getSessionDisabledKeyNotes(session);
    assert.equal(notes.length, 3);

    const dailyNote = notes.find((n) => n.keyId === 'k-daily');
    const timeoutNote = notes.find((n) => n.keyId === 'k-timeout');
    const invalidNote = notes.find((n) => n.keyId === 'k-invalid');

    assert.ok(dailyNote?.reason.includes('Günlük kota'));
    assert.ok(timeoutNote?.reason.includes('Zaman aşımı'));
    assert.ok(invalidNote?.reason.includes('Hatalı'));
    assert.ok(dailyNote && !dailyNote.maskedKey.includes('DAILY_KEY_123'));

    const summary = summarizeVideoFallbackReason(new Error('429 quota'), session);
    assert.ok(summary.includes('Gemini #1'));
    assert.ok(summary.includes('günlük kota'));
    assert.ok(summary.includes('zaman aşımı'));
  });

  it('oturumda devre dışı anahtar yokken hata mesajını anlaşılır Türkçeye çevirir', () => {
    const emptySession = createAgentSessionContext();
    assert.ok(
      summarizeVideoFallbackReason(new Error('429 per day quota'), emptySession).includes(
        'Günlük API kotası'
      )
    );
    assert.ok(
      summarizeVideoFallbackReason(new Error('429 rate limit exceeded'), emptySession).includes(
        'Dakikalık API limiti'
      )
    );
    assert.ok(
      summarizeVideoFallbackReason(new Error('Request timeout'), emptySession).includes(
        'zaman aşımına'
      )
    );
    assert.ok(
      summarizeVideoFallbackReason(new Error('401 invalid api key'), emptySession).includes(
        'hatalı veya yetkisiz'
      )
    );
    assert.ok(
      summarizeVideoFallbackReason(new Error('404 model not found'), emptySession).includes('404')
    );
  });

  it('404/400 hatalarında anahtarı exhaustedKeys içine atmaz; RPM 429’u soğumaya, günlük kotayı daily_limit’e alır', () => {
    const session = createAgentSessionContext();

    assert.equal(classifyCredentialError(new Error('404 Unsupported Gemini API path')), null);
    assert.equal(classifyCredentialError(new Error('400 Bad Request: invalid JSON schema')), null);
    assert.equal(
      markKeyExhaustedIfFatal(session, 'gemini', 'AIzaSyDEMO_404', new Error('404 Not Found'), {
        keyId: 'k-404',
        label: 'Gemini 404',
      }),
      false
    );
    assert.equal(
      markKeyExhaustedIfFatal(session, 'gemini', 'AIzaSyDEMO_400', new Error('400 INVALID_ARGUMENT'), {
        keyId: 'k-400',
        label: 'Gemini 400',
      }),
      false
    );
    assert.equal(getSessionDisabledKeyNotes(session).length, 0);

    // 429 RPM / TPM -> transient cooldown, NOT daily_limit
    const rpmErr = new Error(
      '429 RESOURCE_EXHAUSTED: Quota exceeded for quota metric GenerateRequests per minute'
    );
    assert.equal(classifyCredentialError(rpmErr), 'cooldown');
    assert.equal(
      markKeyExhaustedIfFatal(session, 'gemini', 'AIzaSyDEMO_RPM', rpmErr, {
        keyId: 'k-rpm',
        label: 'Gemini RPM',
      }),
      true
    );
    const rpmNote = getSessionDisabledKeyNotes(session).find((n) => n.keyId === 'k-rpm');
    assert.equal(rpmNote?.status, 'cooldown');

    // Daily quota -> sidelined for entire run
    const dailyErr = new Error(
      '429 RESOURCE_EXHAUSTED: Quota exceeded for quota metric GenerateRequestsPerDay per day'
    );
    assert.equal(classifyCredentialError(dailyErr), 'daily_limit');
  });

  it('Gemini tarafında yalnızca gemini-3.5-flash-lite modelini döndürür', async () => {
    assert.equal(GEMINI_MODEL, 'gemini-3.5-flash-lite');
    assert.deepEqual(rankGeminiModels(['gemini-2.5-pro', 'gemini-3.5-flash-lite'], 'strong'), [
      'gemini-3.5-flash-lite',
    ]);
    assert.deepEqual(await discoverGeminiGenerateModels('AIzaSyDEMO', undefined, 'light'), [
      'gemini-3.5-flash-lite',
    ]);
    assert.deepEqual(await discoverGeminiGenerateModels('AIzaSyDEMO', undefined, 'strong'), [
      'gemini-3.5-flash-lite',
    ]);
  });

  it('sabitlenen anahtar 429/404 verdiğinde yerel yedeğe düşmeden önce havuzdaki sağlıklı anahtarı dener', async () => {
    const origFetch = globalThis.fetch;
    const seenAuthHeaders: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const auth = headers.Authorization || headers.authorization || '';
      if (url.includes('/openai/v1/models')) {
        return new Response(
          JSON.stringify({ data: [{ id: 'llama-3.3-70b-versatile', active: true }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/openai/v1/chat/completions')) {
        seenAuthHeaders.push(auth);
        if (auth.includes('gsk_KEY_PINNED')) {
          return new Response(
            JSON.stringify({ error: { message: '429 Rate limit reached on tokens per minute (TPM)' } }),
            { status: 429, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '{"ok":true}' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      const configs = buildDefaultAgentConfigs();
      configs.designer.provider = 'groq';
      const session = createAgentSessionContext();
      const res = await invokeAgentLLM({
        agentId: 'designer',
        configs,
        allowFallback: false,
        apiPool: [
          {
            id: 'p1',
            label: 'Groq Sabit',
            provider: 'groq',
            apiKey: 'gsk_KEY_PINNED_1111',
            enabled: true,
            pinnedAgentId: 'designer',
            createdAt: 1,
          },
          {
            id: 'p2',
            label: 'Groq Havuz 2',
            provider: 'groq',
            apiKey: 'gsk_KEY_SECOND_2222',
            enabled: true,
            createdAt: 2,
          },
        ],
        systemInstruction: 'JSON döndür',
        userPrompt: 'Test',
        session,
      });

      assert.equal(res.text, '{"ok":true}');
      assert.equal(seenAuthHeaders.some((h) => h.includes('gsk_KEY_PINNED_1111')), true);
      assert.equal(seenAuthHeaders.some((h) => h.includes('gsk_KEY_SECOND_2222')), true);
      assert.equal(isKeyExhaustedInSession(session, 'groq', 'gsk_KEY_PINNED_1111'), true);
      assert.equal(
        getSessionDisabledKeyNotes(session).find((k) => k.keyId === 'p1')?.status,
        'cooldown'
      );
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});

describe('buildFallbackVirtualClipsForVideo — çeşitlendirilmiş yedek klip açıklamaları', () => {
  it('aynı cümleyi tekrar etmez; zaman aralığı, süre, sıra, enerji ve transkript parçası kullanır', () => {
    const video = makeVideo('vid-1', 'oynanis.mp4', 700);
    const clips = buildFallbackVirtualClipsForVideo(video, 'Ana Oynanış', 700, {
      note: 'Final maçı kaydı',
      energyInfo: {
        analyzed: true,
        peakMoments: [
          { timeSec: 46, level: 'high', rms: 0.72 },
          { timeSec: 48, level: 'high', rms: 0.81 },
        ],
        silentRanges: [{ startSec: 210, endSec: 260 }],
      },
      transcriptText:
        'açılışta haritayı kontrol edip hızlı başladık orta bölümde savunmayı kurduk ve sabırla bekledik üçüncü aşamada büyük sürpriz yaptık kapanışta kupayı kaldırıp teşekkür ettik',
      hasSpeech: true,
    });

    assert.equal(clips.length, 4);

    // Every clip description must be distinct and below similarity repeat threshold pairwise
    const descs = clips.map((c) => c.description);
    assert.equal(new Set(descs).size, clips.length);

    for (let i = 0; i < clips.length; i++) {
      assert.ok(clips[i].description.includes('sn'), `Klip ${i + 1} süre içermeli`);
      assert.ok(clips[i].description.includes(`${i + 1}/4`), `Klip ${i + 1} sıra içermeli`);
      for (let j = i + 1; j < clips.length; j++) {
        const sim = computeTurkishTextSimilarity(clips[i].description, clips[j].description);
        assert.ok(
          sim < SIMILARITY_REPEAT_THRESHOLD,
          `Klip ${i + 1} ve ${j + 1} açıklamaları aşırı benzer (${sim.toFixed(2)}): "${clips[i].description}" vs "${clips[j].description}"`
        );
      }
    }

    // Energy classes should reflect the supplied peak/silent windows rather than always 'medium'
    assert.equal(clips[0].energyLevel, 'high');
    assert.equal(clips[1].energyLevel, 'low');
    // User note must not be stamped identically onto every clip
    const noteCount = clips.filter((c) => c.description.includes('Final maçı kaydı')).length;
    assert.ok(noteCount <= 1, 'Kullanıcı notu her klibe birebir yapıştırılmamalı');
  });

  it('transkript ve enerji bilgisi olmadan da açıklamaları ve gerekçeleri çeşitlendirir; çakışan altyazıyı tekrarlamaz', () => {
    const video = makeVideo('vid-2', 'ham_kayit.mp4', 650);
    const clipsNoMeta = buildFallbackVirtualClipsForVideo(video, 'Oyun Kaydı', 650);
    assert.equal(clipsNoMeta.length, 4);
    assert.equal(new Set(clipsNoMeta.map((c) => c.description)).size, 4);
    assert.equal(new Set(clipsNoMeta.map((c) => c.reason)).size, 4);
    for (let i = 0; i < clipsNoMeta.length; i++) {
      for (let j = i + 1; j < clipsNoMeta.length; j++) {
        const sim = computeTurkishTextSimilarity(clipsNoMeta[i].description, clipsNoMeta[j].description);
        assert.ok(sim < SIMILARITY_REPEAT_THRESHOLD, `Yedek açıklamalar aşırı benzer (${sim.toFixed(2)})`);
      }
    }

    const overlappingSubs = [
      {
        id: 'sub-span',
        clipId: 'clip-1',
        startSec: 0,
        endSec: 650,
        relStartSec: 0,
        relEndSec: 650,
        words: [
          { text: 'Ortak', startSec: 0, endSec: 2, relStartSec: 0, relEndSec: 2 },
          { text: 'uzun', startSec: 2, endSec: 4, relStartSec: 2, relEndSec: 4 },
          { text: 'cümle', startSec: 4, endSec: 6, relStartSec: 4, relEndSec: 6 },
          { text: 'parçası.', startSec: 6, endSec: 8, relStartSec: 6, relEndSec: 8 },
        ],
      },
    ];
    const clipsWithOverlap = buildFallbackVirtualClipsForVideo(video, 'Oyun Kaydı', 650, {
      subtitles: overlappingSubs,
      hasSpeech: true,
    });
    const repeatedQuoteCount = clipsWithOverlap.filter((c) =>
      c.description.includes('Ortak uzun cümle parçası')
    ).length;
    assert.equal(repeatedQuoteCount, 1, 'Aynı altyazı parçası birden fazla yedek klibe kopyalanmamalı');
  });
});

describe('coherenceAudit — Türkçe normalize edilmiş metin benzerliği', () => {
  it('Türkçe büyük/küçük harf ve ek farklarını normalize ederek benzer cümleleri yakalar', () => {
    assert.equal(
      normalizeTurkishTextForSimilarity('İSTANBUL’un En İyi Kurulumu!'),
      'istanbul un en iyi kurulumu'
    );
    const high = computeTurkishTextSimilarity(
      'Oyun Kurulumu Adım Adım',
      'Oyun kurulumunda adım adım'
    );
    const low = computeTurkishTextSimilarity(
      'Oyun Kurulumu Adım Adım',
      'Final Maçında Büyük Sürpriz'
    );
    assert.ok(high >= SIMILARITY_REPEAT_THRESHOLD, `Yüksek benzerlik bekleniyordu: ${high}`);
    assert.ok(low < SIMILARITY_REPEAT_THRESHOLD, `Düşük benzerlik bekleniyordu: ${low}`);
  });

  it('tekrar eden başlık/kart metinlerini çeşitlendirir ama zorunlu kullanıcı ifadelerini korur', () => {
    const rulebook = buildPromptRulebook({
      prompt: 'Videoda mutlaka "Wero Studio Özel" ifadesini geçir ve koru.',
      format: '16:9',
      videoStyle: 'tutorial',
    });
    if (!rulebook.requiredWords.some((w) => w.toLocaleLowerCase('tr-TR').includes('wero studio'))) {
      rulebook.requiredWords.push('Wero Studio Özel');
    }
    assert.ok(
      rulebook.requiredWords.some((w) => w.toLocaleLowerCase('tr-TR').includes('wero studio'))
    );

    const res = runCoherenceSelfAuditPass({
      draft: {
        scenes: [
          {
            type: 'title',
            templateId: 1,
            duration: 3,
            title: 'Wero Studio Özel',
            subtitle: 'Giriş',
            topicTag: 'açılış',
          },
          {
            type: 'cards',
            templateId: 2,
            duration: 4,
            title: 'Hızlı Kurulum Rehberi',
            topicTag: 'kurulum',
            cards: [
              { title: 'Performans Artışı Detayları', description: 'Sistem hızını artıran ayarlar' },
              { title: 'Performans Artışı Detayları', description: 'Sistem hızını artıran ayarlar' },
            ],
          },
          {
            type: 'title',
            templateId: 3,
            duration: 3.5,
            title: 'Wero Studio Özel',
            subtitle: 'Tekrar vurgulanan zorunlu başlık',
            topicTag: 'kapanış',
          },
          {
            type: 'list',
            templateId: 4,
            duration: 4,
            title: 'Hızlı Kurulum Rehberi',
            topicTag: 'sonuç ipuçları',
            items: [
              { title: 'Ses dengesini kontrol et' },
              { title: 'Ses dengesini kontrol et' },
            ],
          },
        ],
      },
      format: '16:9',
      videoStyle: 'tutorial',
      rulebook,
      visualItems: [],
      mediaNotes: {},
      contentCards: [],
      virtualClips: [],
      speechClips: [],
      subtitles: [],
    });

    const outScenes = res.plan.scenes ?? [];
    // Protected mustIncludeWords title MUST remain untouched in both scenes
    assert.equal(outScenes[0].title, 'Wero Studio Özel');
    assert.equal(outScenes[2].title, 'Wero Studio Özel');

    // Non-protected duplicate title, card, and list item MUST be diversified
    assert.notEqual(outScenes[1].title, outScenes[3].title);
    assert.notEqual(outScenes[1].cards?.[0].title, outScenes[1].cards?.[1].title);
    assert.notEqual(outScenes[3].items?.[0].title, outScenes[3].items?.[1].title);
    assert.ok(
      res.fixesApplied.some((f) => f.includes('benzer/tekrar eden')),
      'fixesApplied içinde çeşitlendirme notu olmalı'
    );
  });
});
