import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_TTS_VOICE,
  GEMINI_TEXT_MODEL,
  GEMINI_TTS_MODEL,
  TTS_QUOTA_FALLBACK_MESSAGE,
  TTS_VOICES,
  TtsCacheAdapter,
  TtsCacheRecord,
  buildSafeNarrationScript,
  buildTtsCacheKey,
  buildTtsSpeechClipAndSubtitles,
  pcm16ToWavBlob,
  shouldRunTtsForProject,
  splitNarrationForQuotaSafeChunks,
  synthesizeGeminiTts,
} from '../src/audio/geminiTtsService';
import { buildCleanAudioTrackSpecs } from '../src/engine/cleanExportEngine';
import { buildSceneTimings } from '../src/engine/timeline';
import { MediaItem, Scene } from '../src/types';
import { THEME_PALETTES } from '../src/presets';
import { ApiPoolKeyEntry } from '../src/aiDirector/types';

function createTestCacheAdapter(): TtsCacheAdapter {
  const store = new Map<string, TtsCacheRecord>();
  return {
    async get(key) {
      return store.get(key) ?? null;
    },
    async set(record) {
      store.set(record.key, record);
    },
    async deleteByProject(projectId) {
      for (const [k, v] of store.entries()) {
        if (v.projectId === projectId) store.delete(k);
      }
    },
  };
}

function makeTestScenes(): Scene[] {
  return [
    {
      id: 's1',
      type: 'title',
      templateId: 1,
      title: 'Uzayda Yaşam İzleri Bulundu',
      subtitle: 'Yeni teleskop verileri bilim dünyasını şaşırttı',
      kicker: 'BİLİM',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
    {
      id: 's2',
      type: 'stat',
      templateId: 1,
      title: 'Su Buharı Oranı',
      subtitle: 'Atmosfer analizinde net artış tespit edildi',
      value: 74,
      prefix: '%',
      suffix: '',
      decimals: 0,
      barProgress: 74,
      showBar: true,
      unitLabel: 'oranında su buharı',
      duration: 4,
      transition: 'slideLeft',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
  ];
}

const TEST_POOL: ApiPoolKeyEntry[] = [
  {
    id: 'k1',
    provider: 'gemini',
    label: 'Test Key 1',
    apiKey: 'AIzaSyTESTKEYVALUE0123456789ABCDEF',
    enabled: true,
    createdAt: 1,
  },
];

test('v1.0.76: model constants obey single-endpoint rule with no deprecated TTS models', () => {
  assert.equal(GEMINI_TEXT_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(GEMINI_TTS_MODEL, 'gemini-3.8-flash-lite-tts');
  assert.equal(DEFAULT_TTS_VOICE, 'Charon');
  assert.deepEqual([...TTS_VOICES], ['Charon', 'Kore', 'Puck', 'Aoede', 'Fenrir']);
  assert.ok(!GEMINI_TTS_MODEL.includes('3.1'));
  assert.ok(!GEMINI_TTS_MODEL.includes('2.5'));
});

test('v1.0.76: user audio priority always blocks TTS from overwriting user narration', () => {
  assert.equal(shouldRunTtsForProject({ ttsEnabled: true, hasUserAudio: true }), false);
  assert.equal(shouldRunTtsForProject({ ttsEnabled: false, hasUserAudio: false }), false);
  assert.equal(shouldRunTtsForProject({ ttsEnabled: true, hasUserAudio: false }), true);
});

test('v1.0.76: pcm16ToWavBlob produces valid RIFF/WAVE header and exact durationSec', () => {
  // 24000 Hz * 1 channel * 2 bytes/sample * 2 seconds = 96000 bytes
  const pcm = new Uint8Array(96000);
  const { blob, durationSec, sizeBytes } = pcm16ToWavBlob(pcm, 24000, 1, 16);
  assert.equal(blob.type, 'audio/wav');
  assert.equal(sizeBytes, 96044);
  assert.equal(durationSec, 2);
});

test('v1.0.76: single-request synthesis hits disk cache with 0 API calls on repeat invocation', async () => {
  const cache = createTestCacheAdapter();
  const fakePcmBase64 = Buffer.from(new Uint8Array(48000)).toString('base64'); // 1.0 sec @ 24kHz PCM16
  let fetchCount = 0;
  let lastUrl = '';

  const mockFetch = (async (input: string | URL | Request) => {
    fetchCount += 1;
    lastUrl = String(input);
    return new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  inlineData: {
                    data: fakePcmBase64,
                    mimeType: 'audio/L16;rate=24000',
                  },
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const first = await synthesizeGeminiTts({
    projectId: 'proj-cache-test',
    text: 'Uzayda yaşam izleri bulundu. Yeni veriler bilim dünyasını şaşırttı.',
    voiceName: 'Charon',
    tone: 'calm',
    language: 'tr',
    apiPool: TEST_POOL,
    cacheAdapter: cache,
    fetchImpl: mockFetch,
  });

  assert.equal(first.ok, true);
  assert.equal(first.cacheHit, false);
  assert.equal(first.apiCallsMade, 1);
  assert.equal(fetchCount, 1);
  assert.ok(lastUrl.includes('gemini-3.8-flash-lite-tts'));
  assert.equal(first.durationSec, 1);

  const second = await synthesizeGeminiTts({
    projectId: 'proj-cache-test',
    text: 'Uzayda yaşam izleri bulundu. Yeni veriler bilim dünyasını şaşırttı.',
    voiceName: 'Charon',
    tone: 'calm',
    language: 'tr',
    apiPool: TEST_POOL,
    cacheAdapter: cache,
    fetchImpl: mockFetch,
  });

  assert.equal(second.ok, true);
  assert.equal(second.cacheHit, true);
  assert.equal(second.apiCallsMade, 0);
  assert.equal(fetchCount, 1, 'Cache hit must not make any extra API call');
});

test('v1.0.76: 429 quota error and network error degrade gracefully to music + subtitle fallback', async () => {
  const cache = createTestCacheAdapter();
  const mock429Fetch = (async () => new Response('quota exceeded', { status: 429 })) as typeof fetch;

  const res429 = await synthesizeGeminiTts({
    projectId: 'proj-quota',
    text: 'Kısa test anlatımı.',
    voiceName: 'Kore',
    tone: 'energetic',
    language: 'tr',
    apiPool: TEST_POOL,
    cacheAdapter: cache,
    fetchImpl: mock429Fetch,
  });

  assert.equal(res429.ok, false);
  assert.equal(res429.fallbackToMusicSubtitles, true);
  assert.equal(res429.warning, TTS_QUOTA_FALLBACK_MESSAGE);

  const mockNetErrFetch = (async () => {
    throw new Error('Network offline');
  }) as typeof fetch;

  const resNet = await synthesizeGeminiTts({
    projectId: 'proj-net',
    text: 'Bağlantı kesintisi testi.',
    voiceName: 'Puck',
    tone: 'curious',
    language: 'tr',
    apiPool: TEST_POOL,
    cacheAdapter: cache,
    fetchImpl: mockNetErrFetch,
  });

  assert.equal(resNet.ok, false);
  assert.equal(resNet.fallbackToMusicSubtitles, true);
  assert.equal(resNet.warning, TTS_QUOTA_FALLBACK_MESSAGE);
});

test('v1.0.76: sanitizePromptLeak strips prompt commands and separates TR/EN cache keys', () => {
  const scenes: Scene[] = [
    ...makeTestScenes(),
    {
      id: 's3',
      type: 'title',
      templateId: 2,
      title: 'Arka plan kırmızı olsun ve hızlı geçiş yap',
      subtitle: 'Videoyu Shorts formatında yap',
      kicker: '',
      duration: 3,
      transition: 'fade',
      transitionDuration: 0.3,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
  ];
  const narration = buildSafeNarrationScript({ scenes, outputLanguage: 'tr' });
  assert.ok(narration.fullText.includes('Uzayda Yaşam İzleri Bulundu'));
  assert.ok(!narration.fullText.toLowerCase().includes('arka plan kırmızı olsun'));
  assert.ok(!narration.fullText.toLowerCase().includes('hızlı geçiş yap'));

  const trKey = buildTtsCacheKey({
    projectId: 'p1',
    text: 'Hello space',
    voiceName: 'Charon',
    language: 'tr',
    tone: 'calm',
  });
  const enKey = buildTtsCacheKey({
    projectId: 'p1',
    text: 'Hello space',
    voiceName: 'Charon',
    language: 'en',
    tone: 'calm',
  });
  assert.notEqual(trKey.key, enKey.key);

  const singleChunk = splitNarrationForQuotaSafeChunks('Kısa metin. '.repeat(80));
  assert.equal(singleChunk.length, 1);
});

test('v1.0.76: TTS speech clip wires into CleanExportEngine audio specs with -22 dB ducking envelope', () => {
  const scenes = makeTestScenes();
  const narration = buildSafeNarrationScript({ scenes, outputLanguage: 'tr' });
  const ttsMediaId = 'tts_audio_123';
  const synced = buildTtsSpeechClipAndSubtitles({
    mediaId: ttsMediaId,
    mediaName: 'AI Seslendirme (Charon - TR).wav',
    durationSec: 12.5,
    sceneChunks: narration.sceneChunks,
    fullText: narration.fullText,
    scenes,
  });

  assert.equal(synced.speechClip.mediaId, ttsMediaId);
  assert.equal(synced.speechClip.durationSec, 12.5);
  assert.ok(synced.subtitles.length > 0);
  assert.ok(synced.subtitles[synced.subtitles.length - 1].endSec <= 12.51);

  const mediaItems: MediaItem[] = [
    {
      id: ttsMediaId,
      name: 'AI Seslendirme (Charon - TR).wav',
      kind: 'audio',
      mimeType: 'audio/wav',
      url: 'blob:tts-test',
      size: 600044,
      duration: 12.5,
    },
    {
      id: 'bg-music-1',
      name: 'Ambient.mp3',
      kind: 'audio',
      mimeType: 'audio/mpeg',
      url: 'blob:bg-test',
      size: 100000,
      duration: 60,
    },
  ];

  const timings = buildSceneTimings(synced.alignedScenes);
  const tracks = buildCleanAudioTrackSpecs({
    timings,
    mediaItems,
    settings: {
      format: '16:9',
      outputLanguage: 'tr',
      palette: THEME_PALETTES[0],
      showWaveform: true,
      backgroundMotion: 'none',
      masterAudioVolume: 1,
      masterAudioMuted: false,
      bgMusicMediaId: 'bg-music-1',
      bgMusicVolume: 0.2,
      bgMusicAutoDuck: true,
      voiceoverSource: 'tts',
    },
    speechClips: [synced.speechClip],
    totalDuration: 13.1,
  });

  const ttsTrack = tracks.find((t) => t.id === `spk_${synced.speechClip.id}`);
  const musicTrack = tracks.find((t) => t.id === 'bg_music');
  assert.ok(ttsTrack, 'CleanExportEngine must include the TTS speech track');
  assert.ok(musicTrack, 'CleanExportEngine must include background music track');
  assert.ok(
    musicTrack.envelopePoints && musicTrack.envelopePoints.some((p) => p.gain < 0.2),
    'Background music must auto-duck beneath active TTS narration'
  );
});
