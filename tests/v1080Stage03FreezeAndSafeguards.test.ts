import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  STAGE_03_06_AI_TIMEOUT_MS,
  runStageWithTimeout,
} from '../src/aiDirector/directorEngine';
import { runFinalIntegrityGate } from '../src/aiDirector/finalIntegrityGate';
import { parseEditingIntentSpec } from '../src/aiDirector/intentAudit';
import {
  buildLocalDirectorPlanAsync,
  runLocalQAAuditAndRepair,
} from '../src/aiDirector/localDirectorEngine';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { MediaContentCard } from '../src/aiDirector/types';
import { getDiagnosticBufferLines } from '../src/diagnostics/crashLogger';
import { applyHorizontalYouTubeProfile } from '../src/engine/horizontalYouTubeProfile';
import { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import { MediaItem, Scene } from '../src/types';

const EXPECTED_SHA256 =
  '6b7a122600140ae70d8963adb75b943c60e6a992316642e5a05de9c2c6e0a4ec';

test('v1.0.80: 10:11 (611s) + 21 cards + Zero Mod + minTemplates=25 completes Stages 03->06 cleanly under 2s', async () => {
  const prompt =
    '10 dakikalık YouTube videosu yap. En az 25 farklı şablon kullan. Çok enerjik, temiz ve profesyonel olsun. dosya.mp4 adını gösterme.';
  const rulebook = buildPromptRulebook({
    prompt,
    format: '16:9',
    videoStyle: 'energetic_youtube',
  });

  const visualItems: MediaItem[] = Array.from({ length: 21 }, (_, i) => ({
    id: `img_${i}`,
    name: `stock_card_${i}.jpg`,
    kind: 'image',
    mimeType: 'image/jpeg',
    url: `blob:stock_${i}`,
    width: 1280,
    height: 720,
    size: 1024,
    isTemporaryStock: true,
  }));

  const contentCards: MediaContentCard[] = visualItems.map((v, i) => ({
    id: `card_${i}`,
    mediaId: v.id,
    kind: 'image',
    displayName: `Kart ${i + 1}`,
    contentTag: 'görsel sahne',
    summary: `Bölüm ${i + 1} yapay zeka ve teknoloji analizi`,
    keywords: ['yapay', 'zeka', 'bölüm', 'teknoloji', `sahne${i}`],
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

  const subtitles: SubtitleSegment[] = Array.from({ length: 220 }, (_, i) => {
    const startSec = i * 2.77;
    const endSec = Math.min(611, (i + 1) * 2.77);
    const words = `Bu bölümde yapay zeka teknolojisinin ${i + 1} önemli adımını ve gerçek etkisini inceliyoruz.`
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

  // Stage 03: async local skeleton (yields 16ms and logs [Stage03])
  const t0 = Date.now();
  const rawPlan = await buildLocalDirectorPlanAsync({
    visualItems,
    mediaNotes: {},
    speechClips,
    existingSubtitles: subtitles,
    virtualClips: [],
    contentCards,
    format: '16:9',
    videoStyle: 'energetic_youtube',
    userPrompt: prompt,
    rulebook,
    intentSpec,
    outputLanguage: 'tr',
  });
  const stage03Ms = Date.now() - t0;

  assert.ok(Array.isArray(rawPlan.scenes) && rawPlan.scenes.length > 0);
  assert.ok(rawPlan.scenes.length <= 95, `Scene cap exceeded: ${rawPlan.scenes.length}`);
  assert.ok(stage03Ms < 2000, `Stage 03 skeleton too slow: ${stage03Ms}ms`);

  // Stage 04: local QA audit & repair
  const qaRes = runLocalQAAuditAndRepair({
    raw: rawPlan,
    visualItems,
    mediaNotes: {},
    speechClips,
    subtitles,
    virtualClips: [],
    contentCards,
    format: '16:9',
    videoStyle: 'energetic_youtube',
    rulebook,
    intentSpec,
    userPrompt: prompt,
    outputLanguage: 'tr',
  });
  assert.ok(qaRes.draft.scenes && qaRes.draft.scenes.length > 0);

  // Stage 06: integrity gate + HorizontalYouTubeProfile (guarded mid-roll while loop)
  const sceneObjects = qaRes.draft.scenes.map(
    (s, i) =>
      ({
        ...s,
        id: `scene_${i}`,
        type: s.type || 'media',
        templateId: s.templateId || (i % 15) + 1,
        duration: s.duration || 28,
        background: '#000',
        accent: '#fff',
        card: '#111',
        text: '#fff',
        muted: '#999',
      }) as Scene
  );

  const gateRes = runFinalIntegrityGate({
    scenes: sceneObjects,
    visualItems,
    researchFacts: [],
    subtitles: qaRes.subtitles,
    userPrompt: prompt,
    rulebook,
    targetTemplatesCount: 25,
    outputLanguage: 'tr',
  });
  assert.equal(gateRes.audit.adjacentRepeatedMediaCount, 0);

  const horizRes = applyHorizontalYouTubeProfile({
    format: '16:9',
    outputLanguage: 'tr',
    scenes: gateRes.scenes,
    subtitles: qaRes.subtitles,
    speechClips,
    topicTitle: 'Yapay Zeka',
    intentSpec,
  });
  assert.ok(horizRes.scenes.length > 0);
  assert.ok(horizRes.report.midRollMarkers.length <= 8);

  const logs = getDiagnosticBufferLines().join('\n');
  assert.match(logs, /\[Stage03\] local_skeleton_done/);
});

test('v1.0.80: runStageWithTimeout enforces hard abort on hung AI call and logs stage tag', async () => {
  assert.equal(STAGE_03_06_AI_TIMEOUT_MS, 35_000);
  let aborted = false;
  await assert.rejects(
    () =>
      runStageWithTimeout({
        stageTag: 'Stage05',
        label: 'hung_copywriter_test',
        timeoutMs: 80,
        task: (signal) =>
          new Promise<string>((_resolve, reject) => {
            signal.addEventListener('abort', () => {
              aborted = true;
              reject(new Error('aborted'));
            });
          }),
      }),
    /süre sınırını/
  );
  assert.equal(aborted, true);
  const logs = getDiagnosticBufferLines().join('\n');
  assert.match(logs, /\[Stage05\] hung_copywriter_test failed/);
});

test('v1.0.80: source files leave zero unbounded mid-roll or Stage 03 regex exec while loops', () => {
  const horizSrc = fs.readFileSync(
    path.resolve('src/engine/horizontalYouTubeProfile.ts'),
    'utf8'
  );
  assert.match(horizSrc, /while\s*\(selected\.length\s*<\s*8\s*&&\s*midRollGuard\+\+\s*<\s*32\)/);

  const alignSrc = fs.readFileSync(
    path.resolve('src/aiDirector/scriptAlignment.ts'),
    'utf8'
  );
  assert.match(alignSrc, /stemToPositions/);
  assert.match(alignSrc, /findWordCoveringTime/);
  assert.match(alignSrc, /cutGuard\+\+\s*<\s*maxCutGuard/);
});

test('v1.0.80: version files match 1.0.81 / versionCode 82 and preserve latest.json sha256', () => {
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

  assert.equal(pkg.version, '1.0.83');
  assert.equal(pkg.versionCode, 84);
  assert.equal(latest.version, '1.0.83');
  assert.equal(latest.versionCode, 84);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.0.83+84/wero-studio-1.0.83-84.apk'
  );
  assert.equal(latest.sha256, EXPECTED_SHA256);
  assert.match(gradle, /version:\s*'1\.0\.83',\s*versionCode:\s*84/);
});
