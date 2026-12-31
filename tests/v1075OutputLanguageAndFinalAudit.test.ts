import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { buildLocalDirectorPlan } from '../src/aiDirector/localDirectorEngine';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { sanitizePromptLeak } from '../src/aiDirector/promptLeakSanitizer';
import { runFinalIntegrityGate } from '../src/aiDirector/finalIntegrityGate';
import {
  MediaContentCard,
  SceneEvidenceGraph,
  VirtualVideoClip,
} from '../src/aiDirector/types';
import {
  generateNextVideoBridgeText,
  hasBannedClosingPhrase,
  stripBannedClosingPhrases,
} from '../src/engine/endScreenSafeZone';
import { applyHorizontalYouTubeProfile } from '../src/engine/horizontalYouTubeProfile';
import { normalizeProjectSettings } from '../src/storage/studioStorage';
import {
  buildLocalYouTubePackageDraft,
  buildPinnedCommentDraft,
  buildYouTubePlanB,
  computeTimelineChapters,
  pickBestThumbnailTemplateForVideo,
} from '../src/youtube/packager';
import { MediaItem, MediaScene, Scene } from '../src/types';

const TURKISH_CHARS_RE = /[çğıöşüÇĞİÖŞÜ]/;
const TURKISH_PACKAGER_LEAKS = [
  'Bölümler',
  'Görsel Kaynaklar',
  'Abone Ol',
  'Öne Çıkan',
  'Sıradaki Video',
  'Bölüm ',
  'Giriş',
  'Kapanış',
];

function assertNoTurkishLeak(text: string, label: string): void {
  assert.equal(
    TURKISH_CHARS_RE.test(text),
    false,
    `${label} should not contain Turkish characters: "${text}"`
  );
  for (const leak of TURKISH_PACKAGER_LEAKS) {
    assert.equal(
      text.includes(leak),
      false,
      `${label} should not contain Turkish label "${leak}": "${text}"`
    );
  }
}

function makeEnglishStockImage(id: string, name: string): MediaItem {
  return {
    id,
    name,
    kind: 'image',
    mimeType: 'image/jpeg',
    url: `blob:${id}`,
    size: 140_000,
    width: 1920,
    height: 1080,
    isTemporaryStock: true,
    stockAttribution: {
      provider: 'pexels',
      id,
      author: 'Alex Rivera',
      sourceUrl: `https://www.pexels.com/photo/${id}`,
      kind: 'image',
    },
  };
}

function makeSampleEvidenceGraph(isEn: boolean): SceneEvidenceGraph {
  return {
    version: 1,
    targetFormat: '16:9',
    createdAt: Date.now(),
    beatTimesSec: [2, 6, 10],
    groundedNumbersCount: 2,
    summary: isEn
      ? 'Deep-sea hydrothermal vents and extremophile life'
      : 'Derin okyanus hidrotermal bacaları ve ekstremofil yaşam',
    nodes: [
      {
        sceneId: 'sc_2',
        startSec: 0,
        endSec: 6,
        mediaRef: {
          mediaId: 'img_1',
          fileName: 'vent.jpg',
          kind: 'image',
        },
        aspectType: 'horizontal',
        transcriptText: isEn
          ? 'Sunlight never reaches three thousand meters below the surface.'
          : 'Güneş ışığı yüzeyin üç bin metre altına asla ulaşmaz.',
        speechEnergy: 0.7,
        hasLaughterOrEmotion: false,
        silenceGapMs: 250,
        visionTags: isEn ? ['vent', 'ocean'] : ['baca', 'okyanus'],
        motionLevel: 'medium',
        visualRole: 'hook',
        extractedNumbers: [{ raw: '3000', value: 3000, unit: 'm' }],
        contentSummary: isEn ? 'Thermal vent plume' : 'Termal baca dumanı',
      },
      {
        sceneId: 'sc_3',
        startSec: 6,
        endSec: 12,
        mediaRef: {
          mediaId: 'img_2',
          fileName: 'tube_worms.jpg',
          kind: 'image',
        },
        aspectType: 'horizontal',
        transcriptText: isEn
          ? 'Giant tube worms thrive near four-hundred-degree mineral vents.'
          : 'Dev tüp solucanları dört yüz derecelik mineral bacalarının yanında yaşar.',
        speechEnergy: 0.75,
        hasLaughterOrEmotion: false,
        silenceGapMs: 250,
        visionTags: isEn ? ['tube worms', 'ecosystem'] : ['tüp solucanı', 'ekosistem'],
        motionLevel: 'medium',
        visualRole: 'proof',
        extractedNumbers: [{ raw: '400', value: 400, unit: 'C' }],
        contentSummary: isEn ? 'Deep-sea ecosystem' : 'Derin deniz ekosistemi',
      },
    ],
  };
}

function makeEnglishSampleScenes(): Scene[] {
  const s1: Scene = {
    id: 'sc_1',
    type: 'title',
    templateId: 1,
    kicker: 'DEEP OCEAN',
    title: 'How Life Thrives Without Sunlight',
    subtitle: 'Inside four-hundred-degree ocean vents',
    duration: 5,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
  const s2: MediaScene = {
    id: 'sc_2',
    type: 'media',
    templateId: 14, // 3-slot template to also exercise slot hydration
    title: 'Extreme Thermal Chemistry',
    subtitle: 'Minerals fuel entire colonies',
    duration: 11, // triggers visual pacing split (> 9.5s)
    transition: 'slideLeft',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: true,
    muteVideo: true,
    mediaStartOffset: 0,
    mediaSlots: [{ mediaId: 'img_1', muteVideo: true, startOffset: 0 }],
  };
  const s3: MediaScene = {
    id: 'sc_3',
    type: 'media',
    templateId: 1,
    title: 'Pressure Crushing Everything Else',
    subtitle: 'Survival bottleneck at three kilometers',
    duration: 16,
    transition: 'zoomPunch',
    transitionDuration: 0.3,
    motionStyle: 'sharp',
    textAnimation: 'normal',
    layout: 'fullscreen',
    fit: 'cover',
    showCaption: true,
    muteVideo: true,
    mediaStartOffset: 0,
    mediaSlots: [{ mediaId: 'img_2', muteVideo: true, startOffset: 0 }],
  };
  const s4: Scene = {
    id: 'sc_4',
    type: 'cta',
    templateId: 6,
    channelName: 'Deep Science',
    handle: '@deepscience',
    buttonText: 'Subscribe',
    title: 'Thanks for watching, see you in the next one!',
    subtitle: 'Goodbye everyone, video is over',
    duration: 6,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
  return [s1, s2, s3, s4];
}

describe('Wero Studio v1.0.75 — TR / EN Çıktı Dili Seçici ve 16:9 4-Mod Final Doğrulaması', () => {
  it("normalizeProjectSettings varsayılan outputLanguage değerini 'tr' tutar ve 'en' seçimini korur", () => {
    const defaultSettings = normalizeProjectSettings();
    assert.equal(defaultSettings.outputLanguage, 'tr');

    const enSettings = normalizeProjectSettings({ outputLanguage: 'en', format: '16:9' });
    assert.equal(enSettings.outputLanguage, 'en');
    assert.equal(enSettings.format, '16:9');
  });

  it('İngilizce kapanış klişelerini (bye, thanks for watching, see you in the next one, video is over) yakalar ve temizler', () => {
    const phrases = [
      'Thanks for watching!',
      'Thank you for watching this video.',
      'See you in the next one!',
      'See you next time',
      'See you soon',
      'The video is over, goodbye.',
      "That's all folks, bye everyone",
    ];
    for (const p of phrases) {
      assert.equal(hasBannedClosingPhrase(p), true, `Cliché should be flagged: ${p}`);
      const stripped = stripBannedClosingPhrases(p);
      assert.equal(
        hasBannedClosingPhrase(stripped.text),
        false,
        `Stripped text must be free of cliché: ${stripped.text}`
      );
      assert.ok(stripped.removed.length >= 1);
    }

    const enBridge = generateNextVideoBridgeText({
      topicTitle: 'Battery Thermal Experiment',
      videoType: 'experiment',
      customBridgeText: 'Thanks for watching! See you in the next one!',
      outputLanguage: 'en',
    });
    assertNoTurkishLeak(enBridge, 'English next-video bridge');
    assert.equal(hasBannedClosingPhrase(enBridge), false);

    const trBridge = generateNextVideoBridgeText({
      topicTitle: 'Pil Testi',
      videoType: 'deney',
      outputLanguage: 'tr',
    });
    assert.match(trBridge, /videoda|videoya|göz at/i);
  });

  it('outputLanguage === "en" için yerel plan, Final Integrity Gate ve Yatay Profil sıfır Türkçe sızıntısı üretir', () => {
    const prompt = 'Deep sea hydrothermal vents ecosystem discovery';
    const rulebook = buildPromptRulebook({
      prompt,
      format: '16:9',
      videoStyle: 'documentary',
      mediaDisplayNames: ['vent.jpg', 'tube_worms.jpg'],
    });
    const visuals = [
      makeEnglishStockImage('img_1', 'Hydrothermal vent plume'),
      makeEnglishStockImage('img_2', 'Giant tube worms'),
      makeEnglishStockImage('img_3', 'Ocean floor crust'),
    ];
    const cards: MediaContentCard[] = [
      {
        id: 'card_1',
        mediaId: 'img_1',
        kind: 'image',
        displayName: 'vent.jpg',
        contentTag: 'ocean',
        summary: 'Mineral plumes at three thousand meters depth',
        keywords: ['ocean', 'vent'],
      },
      {
        id: 'card_2',
        mediaId: 'img_2',
        kind: 'image',
        displayName: 'tube_worms.jpg',
        contentTag: 'biology',
        summary: 'Bacteria oxidize hydrogen sulfide for energy',
        keywords: ['biology', 'worms'],
      },
    ];
    const virtualClips: VirtualVideoClip[] = [];

    const plan = buildLocalDirectorPlan({
      visualItems: visuals,
      speechClips: [],
      virtualClips,
      contentCards: cards,
      mediaNotes: {},
      userPrompt: prompt,
      videoStyle: 'documentary',
      format: '16:9',
      rulebook,
      evidenceGraph: makeSampleEvidenceGraph(true),
      outputLanguage: 'en',
    });

    assert.ok(plan.scenes.length >= 3);
    for (const sc of plan.scenes) {
      assertNoTurkishLeak(sc.title || '', `LocalPlan scene(${sc.type}).title`);
      assertNoTurkishLeak(sc.subtitle || '', `LocalPlan scene(${sc.type}).subtitle`);
      if (sc.buttonText) {
        assertNoTurkishLeak(sc.buttonText, 'LocalPlan cta.buttonText');
      }
    }

    // Exercise FinalIntegrityGate & applyHorizontalYouTubeProfile on sample scenes (including 3-slot hydration & cliché removal)
    const gateRes = runFinalIntegrityGate({
      scenes: makeEnglishSampleScenes(),
      visualItems: visuals,
      userPrompt: prompt,
      rulebook,
      outputLanguage: 'en',
    });
    assert.equal(gateRes.audit.emptyMediaSlots, 0);

    const profRes = applyHorizontalYouTubeProfile({
      format: '16:9',
      scenes: gateRes.scenes,
      topicTitle: 'How Life Thrives Without Sunlight',
      evidenceGraph: makeSampleEvidenceGraph(true),
      endScreenSafeZoneEnabled: true,
      outputLanguage: 'en',
    });

    assert.equal(profRes.report.applied, true);
    assert.equal(profRes.report.outputLanguage, 'en');
    assert.ok((profRes.report.removedClosingPhrases?.length ?? 0) >= 1);

    const tail = profRes.scenes[profRes.scenes.length - 1];
    assert.equal(tail.type, 'cta');
    if (tail.type === 'cta') {
      assert.equal(hasBannedClosingPhrase(tail.title || ''), false);
      assert.equal(hasBannedClosingPhrase(tail.subtitle || ''), false);
      assertNoTurkishLeak(tail.title || '', 'EndScreen CTA title');
      assertNoTurkishLeak(tail.subtitle || '', 'EndScreen CTA subtitle');
      assertNoTurkishLeak(tail.buttonText || '', 'EndScreen CTA buttonText');
      assertNoTurkishLeak(tail.endScreenBridgeText || '', 'EndScreen bridge');
    }

    // Fallback strings in sanitizePromptLeak also switch cleanly to EN
    const leakRes = sanitizePromptLeak({
      candidate: 'Kurgu yap ve 1080p altyazı ekle',
      userPrompt: '1080p altyazı ekle',
      kind: 'scene_title',
      outputLanguage: 'en',
    });
    assertNoTurkishLeak(leakRes, 'sanitizePromptLeak EN fallback');
  });

  it('outputLanguage === "en" için YouTube paketleme (başlık, SEO, bölümler, sabit yorum, kapak ve B Planı) doğal İngilizce üretir; TR modu korunur', () => {
    const enScenes = makeEnglishSampleScenes();
    const visuals = [
      makeEnglishStockImage('img_1', 'Thermal vent'),
      makeEnglishStockImage('img_2', 'Tube worms'),
    ];

    const enPkg = buildLocalYouTubePackageDraft({
      scenes: enScenes,
      prompt: 'How deep ocean life survives extreme heat',
      format: '16:9',
      outputLanguage: 'en',
      stockAttributions: visuals
        .map((v) => v.stockAttribution)
        .filter((a): a is NonNullable<typeof a> => Boolean(a)),
    });

    assertNoTurkishLeak(enPkg.title, 'EN YouTube title');
    assertNoTurkishLeak(enPkg.description, 'EN YouTube description');
    assert.match(enPkg.description, /Chapters:/);
    assert.match(enPkg.description, /Image Sources:/);
    assert.equal(enPkg.chapters[0].timestamp, '0:00');
    assertNoTurkishLeak(enPkg.chapters.map((c) => c.label).join(' '), 'EN chapters');

    const enPinned = buildPinnedCommentDraft({
      title: enPkg.title,
      topic: 'Deep Ocean Life',
      categoryId: '27',
      outputLanguage: 'en',
    });
    assertNoTurkishLeak(enPinned, 'EN pinned comment');

    const enPlanB = buildYouTubePlanB({
      primaryTitle: enPkg.title,
      titleStrategies: enPkg.titleStrategies,
      coverText: 'NO SUNLIGHT?',
      topic: 'Deep Ocean Life',
      outputLanguage: 'en',
    });
    assertNoTurkishLeak(enPlanB.backupTitle, 'EN Plan B title');
    assertNoTurkishLeak(enPlanB.backupCoverText, 'EN Plan B cover');

    const enThumb = pickBestThumbnailTemplateForVideo({
      scenes: enScenes,
      mediaItems: visuals,
      prompt: 'How deep ocean life survives extreme heat',
      outputLanguage: 'en',
    });
    assertNoTurkishLeak(enThumb.templateReason, 'EN thumbnail reason');
    assertNoTurkishLeak(enThumb.draft.title, 'EN thumbnail title');
    assertNoTurkishLeak(enThumb.draft.accentText, 'EN thumbnail accentText');

    // Verify TR mode stays intact
    const trChapters = computeTimelineChapters(
      [
        {
          id: 'tr1',
          type: 'title',
          templateId: 1,
          kicker: 'ÖZEL',
          title: '',
          subtitle: '',
          duration: 5,
          transition: 'fade',
          transitionDuration: 0.4,
          motionStyle: 'smooth',
          textAnimation: 'normal',
        },
        {
          id: 'tr2',
          type: 'cta',
          templateId: 1,
          channelName: 'Wero Studio',
          handle: '@werostudio',
          buttonText: 'Abone Ol',
          title: '',
          subtitle: '',
          duration: 6,
          transition: 'fade',
          transitionDuration: 0.4,
          motionStyle: 'smooth',
          textAnimation: 'normal',
        },
      ],
      undefined,
      'tr'
    );
    assert.equal(trChapters[0].label, 'Giriş');
    assert.equal(trChapters[1].label, 'Kapanış');
  });

  it('4 Mod (Hibrit, Tam AI, Sadece Yerel, Zero Mod) 16:9 final entegrasyonu ve sürüm v1.0.75 (76) tutarlılığı doğrulanır', () => {
    const typesSrc = readFileSync('src/aiDirector/types.ts', 'utf-8');
    const directorSrc = readFileSync('src/aiDirector/directorEngine.ts', 'utf-8');
    const orchestratorSrc = readFileSync('src/aiDirector/multiAgentOrchestrator.ts', 'utf-8');
    const rendererSrc = readFileSync('src/engine/renderer.ts', 'utf-8');
    const stylePanelSrc = readFileSync('src/components/StylePanel.tsx', 'utf-8');
    const wizardSrc = readFileSync('src/aiDirector/AIDirectorModal.tsx', 'utf-8');
    const timelineSrc = readFileSync('src/components/Timeline.tsx', 'utf-8');
    const appSrc = readFileSync('src/App.tsx', 'utf-8');

    // All 4 modes & shared horizontal profile + outputLanguage wiring
    for (const modeToken of ["'hybrid'", "'full_ai'", "'local_only'", "'zero'"]) {
      assert.ok(typesSrc.includes(modeToken), `DirectorRunMode missing mode ${modeToken}`);
    }
    assert.match(directorSrc, /const isZeroMode = runMode === 'zero'/);
    assert.match(directorSrc, /const isLocalOnly = runMode === 'local_only'/);
    assert.match(directorSrc, /const isHybrid = runMode === 'hybrid' \|\| isZeroMode/);
    assert.match(directorSrc, /const pipelineOutputLanguage:\s*OutputLanguage\s*=\s*\n?\s*options\.wizardConfig\?\.outputLanguage\s*\?\?\s*options\.outputLanguage\s*\?\?\s*'tr'/);
    assert.match(directorSrc, /applyHorizontalYouTubeProfile\(/);
    assert.match(directorSrc, /outputLanguage:\s*pipelineOutputLanguage/);
    assert.match(orchestratorSrc, /language:\s*isEnSpeech\s*\?\s*'en'\s*:\s*'tr'/);
    assert.match(orchestratorSrc, /CRITICAL OUTPUT LANGUAGE RULE \(ENGLISH CHANNEL MODE\)/);

    // Renderer passes outputLanguage to scenes and never draws dashed end-screen guides on export
    assert.match(rendererSrc, /outputLanguage:\s*settings\.outputLanguage\s*\?\?\s*'tr'/);
    assert.match(rendererSrc, /opts\.showEndScreenGuides === true/);

    // UI selectors & status badge
    assert.match(stylePanelSrc, /Çıktı Dili/);
    assert.match(wizardSrc, /Çıktı Dili/);
    assert.match(timelineSrc, /Yatay YouTube Standart: Hazır \(Dil:/);

    // Single export pipeline shared across main export and Prepare for YouTube
    assert.match(appSrc, /outputLanguage:\s*resolvedOutputLanguage/);
    assert.match(appSrc, /runCleanExport/);

    // Version consistency (1.0.75 / versionCode 76) & preserved sha256
    const pkg = JSON.parse(readFileSync('package.json', 'utf-8')) as {
      version: string;
      versionCode: number;
    };
    const latest = JSON.parse(readFileSync('latest.json', 'utf-8')) as {
      version: string;
      versionCode: number;
      sha256: string;
      apkUrl: string;
    };
    const gradle = readFileSync('android/app/build.gradle', 'utf-8');
    const storage = readFileSync('src/storage/studioStorage.ts', 'utf-8');
    const logger = readFileSync('src/diagnostics/crashLogger.ts', 'utf-8');

    assert.equal(pkg.version, '1.0.79');
    assert.equal(pkg.versionCode, 80);
    assert.equal(latest.version, '1.0.79');
    assert.equal(latest.versionCode, 80);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.79+80/wero-studio-1.0.79-80.apk'
    );
    assert.equal(
      latest.sha256,
      '731cb582b90001700bd4a67ace167bf51a29d6ecf44d6e96faeb0fbc2dfc6f9c'
    );
    assert.match(gradle, /version:\s*'1\.0\.79',\s*versionCode:\s*80/);
    assert.match(storage, /'1\.0\.79'/);
    assert.match(logger, /'1\.0\.79'/);
    assert.match(logger, /:\s*80;/);
  });
});
