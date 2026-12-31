import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildSceneEvidenceGraph,
  extractGroundedNumbersFromText,
  formatSceneEvidenceGraphForAgent,
  resolveEvidenceNodeForScene,
} from '../src/aiDirector/sceneEvidenceGraph';
import {
  HEAVY_BOX_MEDIA_TEMPLATES,
  MINIMAL_OVERLAY_MEDIA_TEMPLATES,
  TemplateVarietyTracker,
  isStatAllowedByEvidence,
  pickSemanticTemplateWithReason,
} from '../src/aiDirector/semanticMatcher';
import { tightenDeadSilenceGaps } from '../src/aiDirector/scriptAlignment';
import {
  applyDeterministicCriticalRepairs,
  auditAssembledProjectPlan,
} from '../src/aiDirector/planValidator';
import { buildLocalDirectorPlan } from '../src/aiDirector/localDirectorEngine';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { parseEditingIntentSpec } from '../src/aiDirector/intentAudit';
import type {
  DirectorPlanRaw,
  MediaContentCard,
  VirtualVideoClip,
} from '../src/aiDirector/types';
import { GEMINI_MODEL } from '../src/subtitles/geminiTranscriber';
import type { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import type { MediaItem } from '../src/types';

function makeWord(text: string, startSec: number, endSec: number) {
  return { text, startSec, endSec };
}

describe('Wero Studio v1.0.67 — 6 Ajanlı Ortak Beyin, Anlamsal Şablon ve İnsan Gözü QA', () => {
  it('SceneEvidenceGraph tüm medya ve konuşma verisini ev_XX kanıtlarına bağlar ve sahte sayı uydurmaz', () => {
    const fakeVideo: MediaItem = {
      id: 'vid_1',
      name: 'gameplay_climax.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:vid_1',
      size: 12_000_000,
      duration: 18,
      width: 1920,
      height: 1080,
    };
    const vClips: VirtualVideoClip[] = [
      {
        id: 'vc_1',
        mediaId: 'vid_1',
        fileName: 'gameplay_climax.mp4',
        displayName: 'Final Arena Savaşı',
        startSec: 2,
        endSec: 8,
        durationSec: 6,
        description: 'Hızlı boss savaşı ve komik tepki kahkahası',
        reason: 'Yüksek aksiyon',
        contentTag: 'aksiyon',
        keywords: ['boss', 'oynanış', 'hız'],
        energyLevel: 'high',
        energyScore: 0.91,
        emotion: 'kahkaha',
        visualKindHint: 'action',
        confidenceLevel: 'high',
      },
    ];
    const cards: MediaContentCard[] = [
      {
        id: 'card_1',
        mediaId: 'vid_1',
        kind: 'video',
        displayName: 'Final Arena Savaşı',
        contentTag: 'aksiyon',
        summary: 'Final savaşında %42 daha hızlı tepki süresi ölçüldü',
        keywords: ['boss', 'tepkime'],
        energyLevel: 'high',
        visualKindHint: 'action',
        startSec: 2,
        endSec: 8,
        durationSec: 6,
      },
    ];
    const speechClips: SpeechClip[] = [
      {
        id: 'sp_1',
        mediaId: 'aud_1',
        name: 'anlatim.wav',
        timelineStartSec: 0,
        sourceStartSec: 0,
        durationSec: 8,
        sourceDurationSec: 8,
        volume: 1,
        muted: false,
      },
    ];
    const subtitles: SubtitleSegment[] = [
      {
        id: 'sub_1',
        clipId: 'sp_1',
        startSec: 2.1,
        endSec: 5.8,
        words: [
          makeWord('Saat', 2.1, 2.5),
          makeWord('12:30', 2.5, 3.0),
          makeWord('civarında', 3.0, 3.6),
          makeWord('tam', 3.6, 4.0),
          makeWord('144', 4.0, 4.4),
          makeWord('fps', 4.4, 4.9),
          makeWord('gördük', 4.9, 5.4),
          makeWord('haha!', 5.4, 5.8),
        ],
      },
    ];

    // Timestamp 12:30 must NEVER become a stat number; 144 fps and %42 must be grounded
    const plainNumbers = extractGroundedNumbersFromText('Saat 12:30 da buluşalım.');
    assert.equal(plainNumbers.length, 0);

    const realNumbers = extractGroundedNumbersFromText('Performans %42 arttı ve 144 fps oldu');
    assert.ok(realNumbers.some((n) => n.value === 42 && n.unit === '%'));
    assert.ok(realNumbers.some((n) => n.value === 144 && n.unit === 'fps'));

    const graph = buildSceneEvidenceGraph({
      visualItems: [fakeVideo],
      virtualClips: vClips,
      contentCards: cards,
      speechClips,
      subtitles,
      format: '9:16',
      beatTimesSec: [1.0, 2.0, 4.0, 6.0],
    });

    assert.equal(graph.nodes.length, 1);
    const node = graph.nodes[0];
    assert.equal(node.sceneId, 'ev_01');
    assert.equal(node.aspectType, 'horizontal');
    assert.equal(node.motionLevel, 'high');
    assert.equal(node.hasLaughterOrEmotion, true);
    assert.ok(node.extractedNumbers.some((n) => n.value === 144));
    assert.equal(
      node.extractedNumbers.some((n) => n.raw.includes('12:30')),
      false
    );

    const digest = formatSceneEvidenceGraphForAgent(graph);
    assert.ok(digest.includes('ev_01'));
    assert.ok(digest.includes('SAHNE KANIT PANOSU'));

    const resolved = resolveEvidenceNodeForScene(graph, { evidenceId: 'ev_01' }, 2, 8);
    assert.equal(resolved?.sceneId, 'ev_01');
  });

  it('Anlamsal Şablon Eşleştirici: stat için gerçek sayı şartı, yüksek harekette minimal katman, 16:9->9:16 telefon yasağı ve manuel kilit', () => {
    // 1. stat forbidden when no grounded numbers
    assert.equal(isStatAllowedByEvidence([]), false);
    assert.equal(isStatAllowedByEvidence([{ raw: '%40', value: 40, unit: '%', sourceText: 'hız artışı' }]), true);

    // 2. High motion horizontal video inside 9:16 Shorts:
    //    - avoids phone mockups (4, 31)
    //    - picks minimal overlay instead of heavy boxes
    //    - sets focal crop (focusX/focusY + cover)
    //    - provides concise Turkish templateReason
    const highMotionRes = pickSemanticTemplateWithReason({
      sceneType: 'media',
      role: 'media_showcase',
      videoStyle: 'shorts_fast',
      format: '9:16',
      visualRole: 'climax',
      motionLevel: 'high',
      aspectType: 'horizontal',
      visualKindHint: 'action',
      cursor: 0,
      tracker: new TemplateVarietyTracker(),
      maxUsagePerTemplate: 2,
    });
    assert.notEqual(highMotionRes.templateId, 4);
    assert.notEqual(highMotionRes.templateId, 31);
    assert.equal(HEAVY_BOX_MEDIA_TEMPLATES.has(highMotionRes.templateId), false);
    assert.equal(MINIMAL_OVERLAY_MEDIA_TEMPLATES.has(highMotionRes.templateId), true);
    assert.equal(highMotionRes.recommendedFit, 'cover');
    assert.ok(typeof highMotionRes.recommendedFocusX === 'number');
    assert.ok(typeof highMotionRes.recommendedFocusY === 'number');
    assert.ok(highMotionRes.templateReason.length > 10);

    // 3. Manual template lock is NEVER overridden
    const lockedRes = pickSemanticTemplateWithReason({
      sceneType: 'media',
      role: 'media_showcase',
      visualRole: 'climax',
      videoStyle: 'shorts_fast',
      format: '9:16',
      motionLevel: 'high',
      aspectType: 'horizontal',
      manualTemplateLocked: true,
      currentTemplateId: 29,
      cursor: 0,
    });
    assert.equal(lockedRes.templateId, 29);
    assert.match(lockedRes.templateReason, /kilitlenen/i);
  });

  it('6 Kurallı İnsan Gözü QA Denetçisi hataları yakalar ve kilitlenmeden deterministik onarır', () => {
    const prompt = 'Oyun incelemesi Shorts yap, "sponsor" olmasın.';
    const rulebook = buildPromptRulebook({ prompt, format: '9:16', videoStyle: 'shorts_fast' });
    const intentSpec = parseEditingIntentSpec({
      prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
      rulebook,
    });

    const vidItem: MediaItem = {
      id: 'v_action',
      name: 'boss_run.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:v_action',
      size: 5_000_000,
      duration: 12,
      width: 1920,
      height: 1080,
    };

    const evidenceGraph = buildSceneEvidenceGraph({
      visualItems: [vidItem],
      virtualClips: [
        {
          id: 'vc_act',
          mediaId: 'v_action',
          fileName: 'boss_run.mp4',
          displayName: 'Hızlı Boss Koşusu',
          startSec: 0,
          endSec: 6,
          durationSec: 6,
          description: 'Yüksek tempolu sahne',
          reason: 'Aksiyon',
          energyLevel: 'low',
          energyScore: 0.25,
          visualKindHint: 'action',
        },
        {
          id: 'vc_fast',
          mediaId: 'v_action',
          fileName: 'boss_run.mp4',
          displayName: 'Doruk Patlama',
          startSec: 6,
          endSec: 12,
          durationSec: 6,
          description: 'Çok hızlı aksiyon',
          reason: 'Doruk',
          energyLevel: 'high',
          energyScore: 0.92,
          visualKindHint: 'action',
        },
      ],
      contentCards: [],
      speechClips: [],
      subtitles: [],
      format: '9:16',
    });

    const flawedPlan: DirectorPlanRaw = {
      summary: 'Kusurlu test planı',
      scenes: [
        {
          // Rule 2: Weak silent 4s opening media without title/kicker when high-energy clip exists
          type: 'media',
          templateId: 1,
          transition: 'fade',
          duration: 4,
          mediaSlots: [{ mediaId: 'v_action', fileName: 'boss_run.mp4', startOffset: 0 }],
        },
        {
          // Rule 1b: stat without ANY real numbers + Rule 6: mustExclude violation ("sponsor")
          type: 'stat',
          templateId: 2,
          transition: 'slideLeft',
          title: 'Ücretsiz sponsor desteği',
          subtitle: 'Harika performans',
          duration: 3,
        },
        {
          // Rule 3: Visual smothering (heavy opaque box #29 on high-motion video) + Rule 4 excessive words
          type: 'media',
          templateId: 29,
          transition: 'zoomPunch',
          isSilentGameplay: true,
          title: 'Bu çok uzun bir sahne başlığı kelimeleri okunamayacak kadar kalabalık dolduruldu',
          subtitle: 'Ekstra bir sürü kelime daha eklenerek kısa üç saniyelik sahne tamamen yazıya boğuldu',
          duration: 3,
          mediaSlots: [{ mediaId: 'v_action', fileName: 'boss_run.mp4', startOffset: 6 }],
        },
        // Rule 5: 3 consecutive same type + layout + energy scenes
        { type: 'title', templateId: 1, layout: 'framed', transition: 'whipPan', title: 'Bölüm A', subtitle: 'Detay A', duration: 2.5 },
        { type: 'title', templateId: 2, layout: 'framed', transition: 'fade', title: 'Bölüm B', subtitle: 'Detay B', duration: 2.5 },
        { type: 'title', templateId: 3, layout: 'framed', transition: 'slideRight', title: 'Bölüm C', subtitle: 'Detay C', duration: 2.5 },
      ],
    };

    const issues = auditAssembledProjectPlan({
      raw: flawedPlan,
      visualItems: [vidItem],
      mediaNotes: {},
      totalAudioSec: 0,
      subtitleEndSec: 0,
      virtualClips: [],
      speechClips: [],
      subtitles: [],
      format: '9:16',
      rulebook,
      evidenceGraph,
      intentSpec,
      userPrompt: prompt,
    });

    assert.ok(issues.some((it) => /İlk 2\.5 sn açılış kancası/i.test(it.message)));
    assert.ok(issues.some((it) => /sayı olmadan istatistik/i.test(it.message)));
    assert.ok(issues.some((it) => /ağır kutulu #29/i.test(it.message)));
    assert.ok(issues.some((it) => /kelime var.*yoğunluk/i.test(it.message)));
    assert.ok(issues.some((it) => /monotonluk/i.test(it.message)));
    assert.ok(issues.some((it) => /mustExclude/i.test(it.message)));

    const repaired = applyDeterministicCriticalRepairs({
      raw: flawedPlan,
      visualItems: [vidItem],
      mediaNotes: {},
      speechClips: [],
      subtitles: [],
      virtualClips: [],
      rulebook,
      evidenceGraph,
      intentSpec,
      userPrompt: prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
    });

    // stat without real numbers downgraded to cards; heavy box #29 swapped to minimal; opening filled
    assert.notEqual(repaired.draft.scenes?.[1]?.type, 'stat');
    assert.equal(
      HEAVY_BOX_MEDIA_TEMPLATES.has(Number(repaired.draft.scenes?.[2]?.templateId)),
      false
    );
    assert.ok((repaired.draft.scenes?.[0]?.title || '').length > 0);
  });

  it('Doğal Türkçe Ritim ve Nefes/Sessizlik Kesimi: ölü boşlukları daraltır, kahkahayı ve preserveRules kuralını korur, müziğe hizalar', () => {
    const speechClips: SpeechClip[] = [
      {
        id: 'sp_a',
        mediaId: 'aud_a',
        name: 'bolum1.wav',
        timelineStartSec: 0,
        sourceStartSec: 0,
        durationSec: 3.0,
        sourceDurationSec: 3.0,
        volume: 1,
        muted: false,
      },
      {
        id: 'sp_b',
        mediaId: 'aud_b',
        name: 'bolum2.wav',
        timelineStartSec: 5.5, // 2.5s dead silence gap (> 0.7s Shorts cap)
        sourceStartSec: 0,
        durationSec: 3.0,
        sourceDurationSec: 3.0,
        volume: 1,
        muted: false,
      },
    ];
    const subtitles: SubtitleSegment[] = [
      {
        id: 'seg_a',
        clipId: 'sp_a',
        startSec: 0.2,
        endSec: 2.8,
        words: [makeWord('İlk', 0.2, 0.9), makeWord('sahne', 1.0, 2.8)],
      },
      {
        id: 'seg_b',
        clipId: 'sp_b',
        startSec: 5.6,
        endSec: 8.3,
        words: [makeWord('İkinci', 5.6, 6.5), makeWord('bölüm', 6.6, 8.3)],
      },
    ];
    const scenes: DirectorPlanRaw['scenes'] = [
      { type: 'title', templateId: 1, title: 'Giriş', duration: 3.0 },
      { type: 'media', templateId: 1, title: 'Sessiz Ara', duration: 2.8 },
      { type: 'cta', templateId: 1, title: 'Kapanış', duration: 3.2 },
    ];

    // 1. Dead gap > 0.7s in 9:16 gets tightened down to ~0.45s gap
    const tightened = tightenDeadSilenceGaps({
      scenes,
      speechClips,
      subtitles,
      format: '9:16',
      beatTimesSec: [3.0, 6.0, 9.0],
    });
    assert.ok(tightened.tightenedGapsCount >= 1);
    const newGap =
      tightened.speechClips[1].timelineStartSec -
      (tightened.speechClips[0].timelineStartSec + tightened.speechClips[0].durationSec);
    assert.ok(newGap <= 0.55, `9:16 sessizlik boşluğu 0.55sn altına inmeli (gerçek: ${newGap})`);

    // 2. Preserve laughter/emotion window untouched
    const evLaughter = buildSceneEvidenceGraph({
      visualItems: [],
      virtualClips: [],
      contentCards: [],
      speechClips,
      subtitles: [
        {
          id: 'seg_laugh',
          clipId: 'sp_a',
          startSec: 2.9,
          endSec: 5.6,
          words: [makeWord('hahaha', 3.0, 4.0)],
        },
      ],
      format: '9:16',
    });
    const preservedLaugh = tightenDeadSilenceGaps({
      scenes,
      speechClips,
      subtitles: [
        ...subtitles,
        {
          id: 'seg_laugh2',
          startSec: 3.1,
          endSec: 4.1,
          words: [makeWord('haha!', 3.1, 4.1)],
        },
      ],
      format: '9:16',
      evidenceGraph: evLaughter,
    });
    assert.ok(preservedLaugh.preservedCount >= 1);
    assert.equal(preservedLaugh.speechClips[1].timelineStartSec, 5.5);

    // 3. Explicit preserveRules disables cutting
    const preservedByPrompt = tightenDeadSilenceGaps({
      scenes,
      speechClips,
      subtitles,
      format: '9:16',
      preserveRules: ['Nefes ve sessizlik duraklamalarını koru'],
    });
    assert.ok(preservedByPrompt.preservedCount >= 1);
    assert.equal(preservedByPrompt.speechClips[1].timelineStartSec, 5.5);

    // 4. Local director plan emits evidenceId & templateReason on every scene
    const vid: MediaItem = {
      id: 'm_1',
      name: 'devlog.mp4',
      kind: 'video',
      mimeType: 'video/mp4',
      url: 'blob:m1',
      size: 2_000_000,
      duration: 15,
      width: 1920,
      height: 1080,
    };
    const rulebook = buildPromptRulebook({ prompt: 'Devlog hazırla', format: '9:16', videoStyle: 'shorts_fast' });
    const localPlan = buildLocalDirectorPlan({
      visualItems: [vid],
      speechClips: [],
      virtualClips: [
        {
          id: 'vc_local',
          mediaId: 'm_1',
          fileName: 'devlog.mp4',
          displayName: 'Devlog Kaydı',
          startSec: 0,
          endSec: 6,
          durationSec: 6,
          description: 'Kodlama ve oyun testi',
          reason: 'Akıcı geliştirme',
          energyLevel: 'high',
          visualKindHint: 'action',
        },
      ],
      contentCards: [],
      mediaNotes: {},
      userPrompt: 'Devlog hazırla',
      videoStyle: 'shorts_fast',
      format: '9:16',
      rulebook,
    });
    assert.ok((localPlan.scenes?.length ?? 0) >= 3);
    for (const sc of localPlan.scenes ?? []) {
      assert.ok(sc.templateReason && sc.templateReason.length > 5, 'Her sahnede templateReason olmalı');
    }
  });

  it('Tek Gemini modeli kuralı (gemini-3.5-flash-lite) ve v1.0.70 / versionCode 71 tutarlılığı korunur', () => {
    assert.equal(GEMINI_MODEL, 'gemini-3.5-flash-lite');

    const root = process.cwd();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
    const latest = JSON.parse(fs.readFileSync(path.join(root, 'latest.json'), 'utf-8'));
    const gradle = fs.readFileSync(path.join(root, 'android/app/build.gradle'), 'utf-8');

    assert.equal(pkg.version, '1.0.70');
    assert.equal(pkg.versionCode, 71);
    assert.equal(latest.version, '1.0.70');
    assert.equal(latest.versionCode, 71);
    assert.equal(
      latest.sha256,
      '2c170413a8126cb693e507c0261f6089e0bdcab16988f591ccd4f0b16b474690'
    );
    assert.match(gradle, /version:\s*'1\.0\.70',\s*versionCode:\s*71/);
  });
});
