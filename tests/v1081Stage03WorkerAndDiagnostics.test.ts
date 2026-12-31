import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { parseEditingIntentSpec } from '../src/aiDirector/intentAudit';
import {
  buildLocalDirectorPlanAsync,
  buildLocalDirectorPlanChunkedAsync,
  sanitizeStage03WorkerInput,
} from '../src/aiDirector/localDirectorEngine';
import {
  Stage03WorkerRequest,
  Stage03WorkerResponse,
} from '../src/aiDirector/localDirectorWorker';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { MediaContentCard } from '../src/aiDirector/types';
import {
  LAST_SUCCESSFUL_STAGE_STORAGE_KEY,
  buildDiagnosticReportText,
  clearDiagnosticBufferForTest,
  clearStageTimings,
  getDiagnosticBufferLines,
  getLastSuccessfulStage,
  getLongestUiPauseMs,
  getStageTimingsSummary,
  getUiPauseStats,
  recordLastSuccessfulStage,
  recordPipelineStageEnd,
  recordPipelineStageStart,
  recordUiPauseMs,
  saveDiagnosticsLog,
  startUiLagMonitor,
  stopUiLagMonitor,
} from '../src/diagnostics/crashLogger';
import { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import { MediaItem } from '../src/types';

const PRESERVED_SHA256 =
  '6b7a122600140ae70d8963adb75b943c60e6a992316642e5a05de9c2c6e0a4ec';

function createLongVideoFixture() {
  const prompt =
    '10 dakikalık YouTube videosu yap. En az 20 farklı şablon kullan. Çok enerjik, temiz ve profesyonel olsun.';
  const rulebook = buildPromptRulebook({
    prompt,
    format: '16:9',
    videoStyle: 'energetic_youtube',
  });

  const visualItems: MediaItem[] = Array.from({ length: 21 }, (_, i) => ({
    id: `vis_${i}`,
    name: `stock_card_${i}.jpg`,
    kind: 'image',
    mimeType: 'image/jpeg',
    url: `data:image/jpeg;base64,${'A'.repeat(256)}_${i}`,
    width: 1280,
    height: 720,
    size: 2048,
    isTemporaryStock: true,
  }));

  const contentCards: MediaContentCard[] = visualItems.map((v, i) => ({
    id: `card_${i}`,
    mediaId: v.id,
    kind: 'image',
    displayName: `Kart ${i + 1}`,
    contentTag: 'görsel sahne',
    summary: `Bölüm ${i + 1} yapay zeka ve teknoloji incelemesi`,
    keywords: ['yapay', 'zeka', 'teknoloji', `kart${i}`],
    energyLevel: 'medium',
    emotion: 'bilgilendirici',
    keepOriginalAudio: false,
    confidenceLevel: 'high',
    confidenceScore: 0.9,
  }));

  const speechClips: SpeechClip[] = [
    {
      id: 'sc_long',
      mediaId: 'aud_long',
      name: 'uzun_anlatim.mp3',
      timelineStartSec: 0,
      sourceStartSec: 0,
      durationSec: 611,
      sourceDurationSec: 611,
      volume: 1,
      muted: false,
    },
  ];

  const existingSubtitles: SubtitleSegment[] = Array.from({ length: 180 }, (_, i) => {
    const startSec = i * 3.38;
    const endSec = Math.min(611, (i + 1) * 3.38);
    const words = `Bu bölümde ${i + 1}. adımı ve performans detaylarını inceliyoruz.`
      .split(' ')
      .map((text, wi, arr) => ({
        text,
        startSec: startSec + (wi / arr.length) * (endSec - startSec),
        endSec: startSec + ((wi + 1) / arr.length) * (endSec - startSec),
      }));
    return {
      id: `sub_${i}`,
      clipId: 'sc_long',
      startSec,
      endSec,
      words,
    };
  });

  const intentSpec = parseEditingIntentSpec({
    prompt,
    format: '16:9',
    videoStyle: 'energetic_youtube',
    rulebook,
    mediaDisplayNames: visualItems.map((v) => v.name),
  });

  return {
    visualItems,
    contentCards,
    speechClips,
    existingSubtitles,
    rulebook,
    intentSpec,
    prompt,
  };
}

test('v1.0.81: sanitizeStage03WorkerInput strips binary URLs/blobs for 2 GB RAM safety', () => {
  const fx = createLongVideoFixture();
  const safe = sanitizeStage03WorkerInput({
    visualItems: fx.visualItems,
    speechClips: fx.speechClips,
    virtualClips: [],
    contentCards: fx.contentCards,
    mediaNotes: { vis_0: { mediaId: 'vis_0', note: 'Kapak sahnesi', displayName: 'Kapak' } },
    userPrompt: fx.prompt,
    videoStyle: 'energetic_youtube',
    format: '16:9',
    rulebook: fx.rulebook,
    intentSpec: fx.intentSpec,
    existingSubtitles: fx.existingSubtitles,
    outputLanguage: 'tr',
  });

  assert.equal(safe.visualItems.length, 21);
  for (const item of safe.visualItems) {
    assert.equal(item.url, '');
  }
  const serialized = JSON.stringify(safe);
  assert.equal(serialized.includes('data:image/jpeg;base64'), false);
});

test('v1.0.81: Stage 03 Worker runs compact payload, reports progress, and aborts/terminates cleanly', async () => {
  const fx = createLongVideoFixture();
  let terminatedCount = 0;
  let capturedStartPayload: Stage03WorkerRequest | null = null;
  let capturedCancelMsg: Stage03WorkerRequest | null = null;

  class MockSuccessWorker {
    onmessage: ((ev: MessageEvent<Stage03WorkerResponse>) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;

    postMessage(msg: Stage03WorkerRequest) {
      if (msg.type === 'START') {
        capturedStartPayload = msg;
        setTimeout(() => {
          this.onmessage?.({
            data: {
              type: 'PROGRESS',
              requestId: msg.requestId,
              percent: 55,
              detail: 'Sahneler worker içinde diziliyor',
            },
          } as MessageEvent<Stage03WorkerResponse>);
        }, 5);
        setTimeout(() => {
          this.onmessage?.({
            data: {
              type: 'RESULT',
              requestId: msg.requestId,
              elapsedMs: 12,
              plan: {
                summary: 'Mock Worker Planı',
                scenes: [
                  {
                    type: 'title',
                    templateId: 1,
                    duration: 3,
                    title: 'Açılış',
                  },
                ],
                audioPlacements: [],
              },
            },
          } as MessageEvent<Stage03WorkerResponse>);
        }, 12);
      }
    }

    terminate() {
      terminatedCount += 1;
    }
  }

  const progressSeen: number[] = [];
  const workerPlan = await buildLocalDirectorPlanAsync({
    visualItems: fx.visualItems,
    mediaNotes: {},
    speechClips: fx.speechClips,
    existingSubtitles: fx.existingSubtitles,
    virtualClips: [],
    contentCards: fx.contentCards,
    format: '16:9',
    videoStyle: 'energetic_youtube',
    userPrompt: fx.prompt,
    rulebook: fx.rulebook,
    intentSpec: fx.intentSpec,
    outputLanguage: 'tr',
    workerFactory: () => new MockSuccessWorker() as unknown as Worker,
    onProgress: (info) => progressSeen.push(info.percent),
  });

  assert.equal(workerPlan.summary, 'Mock Worker Planı');
  assert.ok(progressSeen.includes(55));
  assert.equal(terminatedCount, 1);
  assert.ok(capturedStartPayload && capturedStartPayload.type === 'START');
  assert.equal(capturedStartPayload.payload.visualItems[0].url, '');

  // Cancellation test: AbortController triggers CANCEL + immediate worker.terminate()
  const ac = new AbortController();
  let abortTerminated = 0;

  class MockHangWorker {
    onmessage: ((ev: MessageEvent<Stage03WorkerResponse>) => void) | null = null;
    onerror: ((ev: ErrorEvent) => void) | null = null;

    postMessage(msg: Stage03WorkerRequest) {
      if (msg.type === 'START') {
        setTimeout(() => ac.abort(), 10);
      } else if (msg.type === 'CANCEL') {
        capturedCancelMsg = msg;
      }
    }

    terminate() {
      abortTerminated += 1;
    }
  }

  await assert.rejects(
    () =>
      buildLocalDirectorPlanAsync({
        visualItems: fx.visualItems,
        mediaNotes: {},
        speechClips: fx.speechClips,
        existingSubtitles: fx.existingSubtitles,
        virtualClips: [],
        contentCards: fx.contentCards,
        format: '16:9',
        videoStyle: 'energetic_youtube',
        userPrompt: fx.prompt,
        rulebook: fx.rulebook,
        intentSpec: fx.intentSpec,
        outputLanguage: 'tr',
        signal: ac.signal,
        workerFactory: () => new MockHangWorker() as unknown as Worker,
      }),
    /iptal edildi/i
  );

  assert.equal(abortTerminated, 1);
  assert.ok(capturedCancelMsg && capturedCancelMsg.type === 'CANCEL');
});

test('v1.0.81: chunked 5-8ms fallback yields cooperatively and replaces failed worker seamlessly', async () => {
  const fx = createLongVideoFixture();
  clearDiagnosticBufferForTest();

  let yieldCalls = 0;
  const t0 = Date.now();
  const chunkedPlan = await buildLocalDirectorPlanChunkedAsync({
    visualItems: fx.visualItems,
    mediaNotes: {},
    speechClips: fx.speechClips,
    existingSubtitles: fx.existingSubtitles,
    virtualClips: [],
    contentCards: fx.contentCards,
    format: '16:9',
    videoStyle: 'energetic_youtube',
    userPrompt: fx.prompt,
    rulebook: fx.rulebook,
    intentSpec: fx.intentSpec,
    outputLanguage: 'tr',
    sliceBudgetMs: 5,
    yieldFn: async () => {
      yieldCalls += 1;
      await new Promise((r) => setTimeout(r, 0));
    },
  });
  const elapsedMs = Date.now() - t0;

  assert.ok(Array.isArray(chunkedPlan.scenes) && chunkedPlan.scenes.length > 0);
  assert.ok(yieldCalls >= 2, `Expected multiple cooperative slice yields, got ${yieldCalls}`);
  assert.ok(elapsedMs < 2000, `Chunked Stage 03 too slow: ${elapsedMs}ms`);

  // Worker throws -> buildLocalDirectorPlanAsync falls back cleanly to chunked_fallback
  const fallbackPlan = await buildLocalDirectorPlanAsync({
    visualItems: fx.visualItems,
    mediaNotes: {},
    speechClips: fx.speechClips,
    existingSubtitles: fx.existingSubtitles,
    virtualClips: [],
    contentCards: fx.contentCards,
    format: '16:9',
    videoStyle: 'energetic_youtube',
    userPrompt: fx.prompt,
    rulebook: fx.rulebook,
    intentSpec: fx.intentSpec,
    outputLanguage: 'tr',
    workerFactory: () => {
      throw new Error('Worker unsupported in WebView');
    },
  });

  assert.ok(Array.isArray(fallbackPlan.scenes) && fallbackPlan.scenes.length > 0);
  const logs = getDiagnosticBufferLines().join('\n');
  assert.match(logs, /worker_fallback_to_chunked/);
  assert.match(logs, /mode=chunked_fallback/);
});

test('v1.0.81: localPlanCore and localDirectorWorker remain DOM- and Capacitor-independent', () => {
  const coreSrc = fs.readFileSync(path.resolve('src/aiDirector/localPlanCore.ts'), 'utf8');
  const workerSrc = fs.readFileSync(path.resolve('src/aiDirector/localDirectorWorker.ts'), 'utf8');
  const combined = `${coreSrc}\n${workerSrc}`;

  assert.doesNotMatch(combined, /@capacitor\//);
  assert.doesNotMatch(combined, /\bdocument\./);
  assert.doesNotMatch(combined, /\bwindow\./);
  assert.doesNotMatch(combined, /\bcreateElement\(/);
});

test('v1.0.81: stage durations, longestUiPauseMs, and LastSuccessfulStage persist cleanly in diagnostics log', async () => {
  clearDiagnosticBufferForTest();

  // Mock localStorage in Node to test reload persistence
  const store = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage: Partial<Storage> }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  try {
    clearStageTimings();
    startUiLagMonitor({ reset: true });
    assert.equal(getUiPauseStats().active, true);

    recordPipelineStageStart('Stage01_Transcriber', 'Ses Çözümleyici');
    await new Promise((r) => setTimeout(r, 15));
    const st1Ms = recordPipelineStageEnd('Stage01_Transcriber', 'Ses Çözümleyici', 'clips=1');
    recordLastSuccessfulStage({
      stageKey: 'Stage01_Transcriber',
      label: 'Ses Çözümleyici',
      durationMs: st1Ms,
      detail: 'key=AIzaSySecretKey1234567890',
    });

    recordPipelineStageStart('Stage03_Designer', 'Kurgu Tasarımcısı');
    recordUiPauseMs(185);
    recordUiPauseMs(90);
    recordPipelineStageEnd('Stage03_Designer', 'Kurgu Tasarımcısı', 'mode=worker');
    recordLastSuccessfulStage({
      stageKey: 'Stage03_Designer',
      label: 'Kurgu Tasarımcısı',
      durationMs: 42,
      detail: '24 sahne planlandı',
    });

    stopUiLagMonitor();
    assert.equal(getUiPauseStats().active, false);
    assert.ok(getLongestUiPauseMs() >= 185);

    const timings = getStageTimingsSummary();
    assert.equal(timings.Stage01_Transcriber.status, 'done');
    assert.equal(timings.Stage03_Designer.status, 'done');

    const persistedRaw = store.get(LAST_SUCCESSFUL_STAGE_STORAGE_KEY);
    assert.ok(persistedRaw);
    const recovered = getLastSuccessfulStage();
    assert.equal(recovered?.stageKey, 'Stage03_Designer');
    assert.equal(recovered?.appVersion, '1.0.83');

    const reportText = buildDiagnosticReportText({
      title: 'Test Tanı Raporu',
      reason: 'Bearer ya29.testSecretToken123',
    });
    assert.match(reportText, /Son Başarılı Aşama: Stage03_Designer/);
    assert.match(reportText, /En Uzun UI Duraklaması:\s*185 ms/);
    assert.match(reportText, /Aşama Süreleri:.*Stage01_Transcriber=\d+ms.*Stage03_Designer=\d+ms/);
    assert.doesNotMatch(reportText, /ya29\.testSecretToken123/);

    const saved = await saveDiagnosticsLog({ reason: 'Test save' });
    assert.equal(saved.isNativeAndroid, false);
    assert.ok(saved.lineCount >= 3);
  } finally {
    stopUiLagMonitor();
    clearDiagnosticBufferForTest();
    if (prevStorage) {
      (globalThis as { localStorage: Storage }).localStorage = prevStorage;
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  }
});

test('v1.0.81: version files align at 1.0.81 / versionCode 82 and preserve latest.json sha256', () => {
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
