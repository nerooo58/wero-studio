import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  MAX_LONG_VIDEO_VISION_FRAMES,
  VISION_GROUP_TIMEOUT_MS,
  runVisionGroupWithTimeout,
  selectEvenlySampledItems,
} from '../src/aiDirector/multiAgentOrchestrator';
import {
  containsMediaFilenameLeak,
  sanitizeMediaFilenameLeak,
  sanitizePromptLeak,
  sweepPlanPromptLeaks,
} from '../src/aiDirector/promptLeakSanitizer';
import { runFinalIntegrityGate } from '../src/aiDirector/finalIntegrityGate';
import { buildAgentCredentialPool, buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import {
  buildDeterministicStockQueries,
  extractTranscriptWindowsForStockQueries,
  matchStockMediaToSceneWindows,
} from '../src/zero/stockMediaFetcher';
import { sanitizeYouTubePackage } from '../src/youtube/packager';
import { MediaItem, Scene } from '../src/types';
import { YouTubePackageDraft } from '../src/youtube/types';

test('v1.0.78: Vision batch timeout aborts hung group cleanly and caps 18 images to 12 representative frames', async () => {
  assert.equal(VISION_GROUP_TIMEOUT_MS, 25_000);
  assert.equal(MAX_LONG_VIDEO_VISION_FRAMES, 12);

  const items18 = Array.from({ length: 18 }, (_, i) => ({ id: `img_${i + 1}` }));
  const sampled = selectEvenlySampledItems(items18, MAX_LONG_VIDEO_VISION_FRAMES);
  assert.equal(sampled.length, 12);
  assert.equal(sampled[0].id, 'img_1');
  assert.equal(sampled[sampled.length - 1].id, 'img_18');

  let abortedInsideTask = false;
  const res = await runVisionGroupWithTimeout({
    groupLabel: 'vision_group_3',
    timeoutMs: 40,
    task: (signal) =>
      new Promise<string>((resolveTask) => {
        signal.addEventListener('abort', () => {
          abortedInsideTask = true;
          resolveTask('aborted');
        });
      }),
  });

  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.timedOut, true);
    assert.ok(res.durationMs >= 30);
  }
  assert.equal(abortedInsideTask, true);
});

test('v1.0.78: sanitizeMediaFilenameLeak blocks extensions, slugs, and user/stock filenames across copy & YouTube', () => {
  const filenames = [
    'werostudioeditlemevideosu.mp4',
    'werostudio_video_editlemeani.jpg',
    'googleaistudio.png',
    'github_actions.mp4',
    'pastaruletimenu.jpg',
    'pexels_prehistoric_volcano_for.mp4',
  ];

  const leakyStrings = [
    'werostudioeditlemevideosu.mp4 ile kurgu',
    'Burada werostudio_video_editlemeani sahnesi var',
    'Ekran: googleaistudio ve github_actions gösterildi',
    'Menü görüntüsü pastaruletimenu.jpg',
    'Arka plan ses_kaydi_01.mp3 ve kapak.webp',
    'pexels_prehistoric_volcano_for.mp4',
  ];

  for (const s of leakyStrings) {
    assert.equal(containsMediaFilenameLeak(s, filenames), true, `Expected leak detection for: ${s}`);
    const cleaned = sanitizeMediaFilenameLeak(s, filenames, { fallback: 'Öne Çıkan Anlar' });
    assert.equal(
      containsMediaFilenameLeak(cleaned, filenames),
      false,
      `Cleaned string must not leak filenames: "${cleaned}"`
    );
    assert.ok(!/\.(mp4|mov|mkv|webm|avi|jpg|jpeg|png|webp|mp3|wav|m4a|aac)\b/i.test(cleaned));
  }

  const swept = sweepPlanPromptLeaks({
    raw: {
      summary: 'werostudioeditlemevideosu.mp4 anlatımı',
      scenes: [
        {
          type: 'title',
          templateId: 1,
          title: 'werostudioeditlemevideosu.mp4',
          subtitle: 'github_actions ve googleaistudio ile otomasyon',
          duration: 3,
          transition: 'fade',
        },
      ],
    },
    userPrompt: 'Teknoloji videosu yap',
    mediaFilenames: filenames,
  });

  const sceneTitle = swept.scenes?.[0]?.title ?? '';
  const sceneSub = swept.scenes?.[0]?.subtitle ?? '';
  assert.equal(containsMediaFilenameLeak(sceneTitle, filenames), false);
  assert.equal(containsMediaFilenameLeak(sceneSub, filenames), false);
  assert.equal(containsMediaFilenameLeak(swept.summary ?? '', filenames), false);

  const sanitizedPromptCopy = sanitizePromptLeak({
    candidate: 'pastaruletimenu.jpg',
    userPrompt: 'Menü tanıtımı',
    defaultFallback: 'Öne Çıkan Menü',
    mediaFilenames: filenames,
  });
  assert.equal(sanitizedPromptCopy, 'Öne Çıkan Menü');

  const ytPkg: YouTubePackageDraft = {
    title: 'werostudioeditlemevideosu.mp4 Nasıl Yapılır?',
    titleSuggestions: ['github_actions Rehberi', 'Doğal Başlık'],
    description: 'Bu videoda werostudio_video_editlemeani.jpg ve ses.mp3 anlatılıyor.\n\n0:00 Giriş',
    tags: ['werostudioeditlemevideosu.mp4', 'kurgu', 'github_actions'],
    chapters: [{ startSec: 0, timestamp: '0:00', label: 'Giriş' }],
    visibility: 'unlisted',
    scheduledLocalIso: '',
    source: 'ai',
    pinnedCommentDraft: 'googleaistudio.png kısmını beğendiniz mi?',
    planB: {
      backupTitle: 'pastaruletimenu.jpg İncelemesi',
      backupStrategy: 'curiosity',
      backupStrategyLabel: 'Merak',
      backupCoverText: 'github_actions',
      backupTemplateId: 'tl_two_line_yellow',
      backupTemplateName: 'Two Line Yellow',
      reason: 'Yedek',
    },
  };

  const cleanYt = sanitizeYouTubePackage(ytPkg, undefined, 'Video kurgu', '', 'tr', filenames);
  assert.equal(containsMediaFilenameLeak(cleanYt.title, filenames), false);
  assert.equal(containsMediaFilenameLeak(cleanYt.description, filenames), false);
  assert.equal(containsMediaFilenameLeak(cleanYt.pinnedCommentDraft ?? '', filenames), false);
  assert.equal(containsMediaFilenameLeak(cleanYt.planB?.backupTitle ?? '', filenames), false);
  assert.equal(containsMediaFilenameLeak(cleanYt.planB?.backupCoverText ?? '', filenames), false);
  for (const tag of cleanYt.tags) {
    assert.equal(containsMediaFilenameLeak(tag, filenames), false);
  }
});

test('v1.0.78: runFinalIntegrityGate enforces no consecutive identical templateId or mediaId and handles 60+ scenes rapidly', () => {
  const visualItems: MediaItem[] = [
    { id: 'm1', name: 'werostudioeditlemevideosu.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:1', size: 1000 },
    { id: 'm2', name: 'uzay.jpg', kind: 'image', mimeType: 'image/jpeg', url: 'blob:2', size: 1000 },
    { id: 'm3', name: 'doga.jpg', kind: 'image', mimeType: 'image/jpeg', url: 'blob:3', size: 1000 },
  ];

  const scenes: Scene[] = Array.from({ length: 65 }, (_, i) => ({
    id: `s_${i}`,
    type: 'media',
    templateId: 1, // Deliberate repeated template
    title: i === 0 ? 'werostudioeditlemevideosu.mp4' : `Bölüm ${i + 1} Özel Bilgi`,
    subtitle: `Alt detay ${i + 1}`,
    duration: 3,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: false,
    muteVideo: true,
    mediaStartOffset: 0,
    mediaId: 'm1', // Deliberate repeated media
    mediaSlots: [{ mediaId: 'm1', muteVideo: true, startOffset: 0 }],
  }));

  const t0 = Date.now();
  const res = runFinalIntegrityGate({
    scenes,
    visualItems,
    userPrompt: 'Uzun video kurgusu',
    outputLanguage: 'tr',
  });
  const elapsedMs = Date.now() - t0;

  assert.ok(elapsedMs < 250, `Expected fast non-O(n^2) gate (<250ms), got ${elapsedMs}ms`);
  assert.equal(containsMediaFilenameLeak(res.scenes[0].title, ['werostudioeditlemevideosu.mp4']), false);

  for (let i = 1; i < res.scenes.length; i += 1) {
    assert.notEqual(
      res.scenes[i].templateId,
      res.scenes[i - 1].templateId,
      `Adjacent scenes ${i - 1} and ${i} must never share templateId`
    );
    const prev = res.scenes[i - 1];
    const curr = res.scenes[i];
    if (prev.type === 'media' && curr.type === 'media') {
      assert.notEqual(
        curr.mediaId,
        prev.mediaId,
        `Adjacent media scenes ${i - 1} and ${i} must never share mediaId`
      );
    }
  }
});

test('v1.0.78: Zero Mod matches stock queries and visuals strictly to [startSec..endSec] narration windows', () => {
  const subtitles = [
    { id: 'seg1', startSec: 0, endSec: 5, words: [{ text: 'Dinozorlar milyonlarca yıl önce yaşadı', startSec: 0, endSec: 5 }] },
    { id: 'seg2', startSec: 5, endSec: 12, words: [{ text: 'Derin uzay ve galaksi sistemleri incelendi', startSec: 5, endSec: 12 }] },
    { id: 'seg3', startSec: 12, endSec: 20, words: [{ text: 'Okyanus dalgaları ve deniz ekosistemi değişti', startSec: 12, endSec: 20 }] },
  ];

  const windows = extractTranscriptWindowsForStockQueries(subtitles, 3);
  assert.equal(windows.length, 3);
  assert.equal(windows[0].startSec, 0);
  assert.equal(windows[2].endSec, 20);

  const queries = buildDeterministicStockQueries('Belgesel video', undefined, 3, windows);
  assert.ok(queries.some((q) => /prehistoric|volcano/i.test(q)));
  assert.ok(queries.some((q) => /space|galaxy/i.test(q)));
  assert.ok(queries.some((q) => /ocean|waves/i.test(q)));

  const stockItems: MediaItem[] = [
    { id: 'st_ocean', name: 'ocean waves sea.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:o', size: 100, isTemporaryStock: true },
    { id: 'st_space', name: 'deep space galaxy.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:s', size: 100, isTemporaryStock: true },
    { id: 'st_dino', name: 'prehistoric volcano forest.mp4', kind: 'video', mimeType: 'video/mp4', url: 'blob:d', size: 100, isTemporaryStock: true },
  ];

  const matched = matchStockMediaToSceneWindows({ stockItems, windows });
  assert.equal(matched[0].mediaId, 'st_dino');
  assert.equal(matched[1].mediaId, 'st_space');
  assert.equal(matched[2].mediaId, 'st_ocean');
});

test('v1.0.78: API pool prioritizes healthy Groq keys ahead of invalid keys', () => {
  const pool = buildAgentCredentialPool('transcriber', buildDefaultAgentConfigs(), true, undefined, [
    {
      id: 'bad',
      label: 'Bozuk Groq',
      provider: 'groq',
      apiKey: 'gsk_bad_key',
      enabled: true,
      lastTestStatus: 'invalid',
      createdAt: 1,
    },
    {
      id: 'good',
      label: 'Sağlıklı Groq',
      provider: 'groq',
      apiKey: 'gsk_good_key',
      enabled: true,
      lastTestStatus: 'ready',
      createdAt: 2,
    },
  ]);

  assert.equal(pool[0]?.keyId, 'good');
  assert.equal(pool[1]?.keyId, 'bad');
});

test('v1.0.78: version files match 1.0.78 / versionCode 79 and preserve latest.json sha256', () => {
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
  const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
  const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
  const storage = readFileSync(resolve('src/storage/studioStorage.ts'), 'utf8');
  const logger = readFileSync(resolve('src/diagnostics/crashLogger.ts'), 'utf8');

  assert.equal(pkg.version, '1.0.78');
  assert.equal(pkg.versionCode, 79);
  assert.equal(latest.version, '1.0.78');
  assert.equal(latest.versionCode, 79);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.0.78+79/wero-studio-1.0.78-79.apk'
  );
  assert.equal(
    latest.sha256,
    '0a0936529e6ef23a3e1398facfc114dadb228e8d66abd54262bfccc8488272cf'
  );
  assert.match(gradle, /version:\s*'1\.0\.78',\s*versionCode:\s*79/);
  assert.match(storage, /'1\.0\.78'/);
  assert.match(logger, /'1\.0\.78'/);
  assert.match(logger, /:\s*79;/);
});
