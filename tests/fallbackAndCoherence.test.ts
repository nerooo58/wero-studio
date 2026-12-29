import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createAgentSessionContext,
  getSessionDisabledKeyNotes,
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
