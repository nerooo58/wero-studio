import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  MEDIA_CALLBACK_TIMEOUT_MS,
  createThrottledCallback,
  withTimeout,
  yieldWithPaint,
} from '../src/aiDirector/agentProviders';
import {
  MAX_LONG_VIDEO_VISION_FRAMES,
  STAGE_02_HARD_TIMEOUT_MS,
  runHybridClipEnricherAgent,
  runStage02WithHardTimeout,
  selectEvenlySampledItems,
} from '../src/aiDirector/multiAgentOrchestrator';
import { createAgentSessionContext } from '../src/aiDirector/agentProviders';
import { buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import { getDiagnosticBufferLines } from '../src/diagnostics/crashLogger';
import { MediaItem } from '../src/types';

const PRESERVED_SHA256 =
  '6b7a122600140ae70d8963adb75b943c60e6a992316642e5a05de9c2c6e0a4ec';

test('v1.0.79: Stage 02 caps Vision to 1 safe group (max 6 representative frames) and enforces 30s hard cap', async () => {
  assert.equal(MAX_LONG_VIDEO_VISION_FRAMES, 6);
  assert.equal(STAGE_02_HARD_TIMEOUT_MS, 30_000);
  assert.equal(MEDIA_CALLBACK_TIMEOUT_MS, 6_000);

  const items18 = Array.from({ length: 18 }, (_, i) => ({ id: `img_${i + 1}` }));
  const sampled = selectEvenlySampledItems(items18, MAX_LONG_VIDEO_VISION_FRAMES);
  assert.equal(sampled.length, 6);
  assert.equal(sampled[0].id, 'img_1');
  assert.equal(sampled[sampled.length - 1].id, 'img_18');

  let abortedOnHardCap = false;
  const capped = await runStage02WithHardTimeout({
    timeoutMs: 35,
    task: (signal) =>
      new Promise<string>((resolve) => {
        signal.addEventListener('abort', () => {
          abortedOnHardCap = true;
        });
        setTimeout(() => resolve('too_late'), 200);
      }),
    onTimeoutFallback: () => 'local_fallback_labels',
  });

  assert.equal(capped.timedOut, true);
  assert.equal(capped.value, 'local_fallback_labels');
  assert.equal(abortedOnHardCap, true);
});

test('v1.0.79: withTimeout resolves cleanly on never-resolving media callbacks (img/toBlob/seek/FileReader)', async () => {
  const hungCallback = new Promise<string | null>(() => {
    // Intentionally never resolves (simulates hung Android WebView canvas.toBlob / FileReader / video.onseeked)
  });
  const started = Date.now();
  const result = await withTimeout(hungCallback, 40, null);
  const elapsed = Date.now() - started;

  assert.equal(result, null);
  assert.ok(elapsed >= 30 && elapsed < 1000, `Unexpected timeout duration: ${elapsed}ms`);

  const paintStarted = Date.now();
  await yieldWithPaint(16);
  assert.ok(Date.now() - paintStarted >= 10);
});

test('v1.0.79: createThrottledCallback throttles rapid progress updates (~450ms) and flushes trailing event', async () => {
  const events: number[] = [];
  const throttled = createThrottledCallback((n: number) => {
    events.push(n);
  }, 450);

  for (let i = 1; i <= 10; i += 1) {
    throttled.call(i);
  }
  assert.equal(events.length, 1);
  assert.equal(events[0], 1);

  throttled.flush();
  assert.equal(events.length, 2);
  assert.equal(events[1], 10);
});

test('v1.0.79: skipVision fast path bypasses Vision network calls and logs [Stage02] timing entry', async () => {
  const imgItem: MediaItem = {
    id: 'img_fast_1',
    name: 'ekran_goruntusu.png',
    kind: 'image',
    mimeType: 'image/png',
    url: 'blob:mock-1',
    size: 1024,
  };

  let progressCalled = 0;
  const res = await runHybridClipEnricherAgent({
    virtualClips: [],
    contentCards: [
      {
        id: 'card_1',
        mediaId: imgItem.id,
        kind: 'image',
        displayName: 'Ekran görüntüsü',
        contentTag: 'arayüz',
        summary: 'Yerel etiketli görsel',
        keywords: ['arayüz'],
        energyLevel: 'medium',
        emotion: 'bilgilendirici',
        keepOriginalAudio: false,
        confidenceLevel: 'uncertain',
        confidenceScore: 0.5,
      },
    ],
    videoItems: [],
    imageItems: [imgItem],
    mediaNotes: {},
    userPrompt: 'Hızlı kurgu',
    transcripts: [],
    configs: buildDefaultAgentConfigs(),
    allowFallback: true,
    legacyKeys: { groqApiKey: '', geminiApiKey: '' },
    session: createAgentSessionContext(),
    skipVision: true,
    onBatchProgress: () => {
      progressCalled += 1;
    },
  });

  assert.equal(res.hadPartialFailure, undefined);
  assert.match(res.summaryText, /Vision atlandı/i);
  assert.equal(progressCalled, 1);
  const stage02Logs = getDiagnosticBufferLines().filter((l) => l.includes('[Stage02]'));
  assert.ok(stage02Logs.some((l) => l.includes('stage_02_done')));
});

test('v1.0.79: version files match 1.0.79 / versionCode 80 and preserve latest.json sha256', () => {
  const root = process.cwd();
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version: string;
    versionCode: number;
  };
  const latest = JSON.parse(fs.readFileSync(path.join(root, 'latest.json'), 'utf8')) as {
    version: string;
    versionCode: number;
    apkUrl: string;
    sha256: string;
  };
  const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf8');
  const storage = fs.readFileSync(path.join(root, 'src/storage/studioStorage.ts'), 'utf8');
  const logger = fs.readFileSync(path.join(root, 'src/diagnostics/crashLogger.ts'), 'utf8');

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
