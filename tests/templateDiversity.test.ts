import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runCoherenceSelfAuditPass } from '../src/aiDirector/coherenceAudit';
import { buildLocalDirectorPlan } from '../src/aiDirector/localDirectorEngine';
import {
  applyDeterministicCriticalRepairs,
  applyMinorInPlacePolishes,
  auditAssembledProjectPlan,
  enforceVideoWideTemplateDiversity,
} from '../src/aiDirector/planValidator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import {
  createTemplateVarietyTracker,
  getClassicTemplatesForCategory,
  getMaxTemplateUsageForSceneCount,
  pickRoleBasedTemplate,
} from '../src/aiDirector/semanticMatcher';
import type { DirectorMediaNote, DirectorPlanSceneRaw, VirtualVideoClip } from '../src/aiDirector/types';
import { getMediaSlotCount } from '../src/scenes/mediaSlots';
import type { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import type { MediaItem } from '../src/types';

function makeLongSpeechFixture(sentenceCount = 30, secPerSentence = 4.0): {
  speechClip: SpeechClip;
  subtitles: SubtitleSegment[];
} {
  const totalSec = sentenceCount * secPerSentence;
  const speechClip: SpeechClip = {
    id: 'clip-div',
    mediaId: 'audio-div',
    name: 'anlatim_uzun.mp3',
    timelineStartSec: 3.4,
    sourceStartSec: 0,
    durationSec: totalSec,
    sourceDurationSec: totalSec,
    volume: 1,
    muted: false,
  };

  const subtitles: SubtitleSegment[] = [];
  for (let i = 0; i < sentenceCount; i++) {
    const relStart = i * secPerSentence + 0.1;
    const relEnd = (i + 1) * secPerSentence - 0.15;
    const absStart = speechClip.timelineStartSec + relStart;
    const absEnd = speechClip.timelineStartSec + relEnd;
    const wordDur = (relEnd - relStart) / 4;
    subtitles.push({
      id: `seg-${i + 1}`,
      clipId: speechClip.id,
      startSec: absStart,
      endSec: absEnd,
      relStartSec: relStart,
      relEndSec: relEnd,
      words: [
        { text: 'Bölüm', startSec: absStart, endSec: absStart + wordDur, relStartSec: relStart, relEndSec: relStart + wordDur },
        { text: `${i + 1}`, startSec: absStart + wordDur, endSec: absStart + wordDur * 2, relStartSec: relStart + wordDur, relEndSec: relStart + wordDur * 2 },
        { text: 'rehber', startSec: absStart + wordDur * 2, endSec: absStart + wordDur * 3, relStartSec: relStart + wordDur * 2, relEndSec: relStart + wordDur * 3 },
        { text: 'örneği.', startSec: absStart + wordDur * 3, endSec: absEnd, relStartSec: relStart + wordDur * 3, relEndSec: relEnd },
      ],
    });
  }

  return { speechClip, subtitles };
}

function makeMediaItem(id: string, name: string, kind: 'image' | 'video', duration?: number): MediaItem {
  return {
    id,
    name,
    kind,
    url: `blob:test/${id}`,
    mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
    size: 4000,
    width: 1920,
    height: 1080,
    duration,
  };
}

describe('Video Geneli Şablon Çeşitliliği (%10 Tavanı, Shuffle-Bag ve Manuel Kilit)', () => {
  it('getMaxTemplateUsageForSceneCount kısa ve uzun videolarda doğru tavanı döndürür', () => {
    assert.equal(getMaxTemplateUsageForSceneCount(3), 1);
    assert.equal(getMaxTemplateUsageForSceneCount(8), 1);
    assert.equal(getMaxTemplateUsageForSceneCount(10), 1);
    assert.equal(getMaxTemplateUsageForSceneCount(12), 2);
    assert.equal(getMaxTemplateUsageForSceneCount(20), 2);
    assert.equal(getMaxTemplateUsageForSceneCount(24), 3);
  });

  it('TemplateVarietyTracker karıştır-tükenene kadar tekrar etme kuralıyla tüm havuzu tüketir', () => {
    const tracker = createTemplateVarietyTracker(42);
    const pool = getClassicTemplatesForCategory('media', 1);
    const seen = new Set<number>();
    let prev: number | undefined;
    for (let i = 0; i < pool.length; i++) {
      const id = pickRoleBasedTemplate({
        role: 'media_showcase',
        sceneType: 'media',
        videoStyle: 'energetic_youtube',
        isShort: false,
        prevTemplateId: prev,
        prevSceneType: i > 0 ? 'media' : undefined,
        cursor: i,
        requiredMediaSlots: 1,
        tracker,
      });
      assert.notEqual(id, prev, 'ardışık aynı şablon seçilmemeli');
      seen.add(id);
      prev = id;
    }
    assert.equal(seen.size, pool.length, '1-slot medya havuzundaki tüm klasik şablonlar tükenene kadar tekrar edilmemeli');
  });

  it('uzun yatay video planında hiçbir şablon %10 tavanını ve ardışıklık kuralını ihlal etmez', () => {
    const { speechClip, subtitles } = makeLongSpeechFixture(32, 4.0);
    const visualItems: MediaItem[] = [];
    const virtualClips: VirtualVideoClip[] = [];
    const mediaNotes: Record<string, DirectorMediaNote> = {};
    for (let i = 0; i < 8; i++) {
      const id = `vid-${i + 1}`;
      visualItems.push(makeMediaItem(id, `oynanis_bolum_${i + 1}.mp4`, 'video', 12));
      mediaNotes[id] = { mediaId: id, displayName: `Bölüm ${i + 1}`, note: `Bölüm ${i + 1} rehber örneği` };
      virtualClips.push({
        id: `vc-${i + 1}`,
        mediaId: id,
        fileName: `oynanis_bolum_${i + 1}.mp4`,
        displayName: `Bölüm ${i + 1}`,
        startSec: 1.0,
        endSec: 7.5,
        durationSec: 6.5,
        contentTag: `Bölüm ${i + 1}`,
        description: `Bölüm ${i + 1} rehber örneği`,
        keywords: ['bölüm', 'rehber', 'örneği', `${i + 1}`],
        energyLevel: 'high',
        energyScore: 0.78,
        reason: 'Yüksek enerjili oynanış kesiti',
        visualKindHint: 'action',
        confidenceLevel: 'high',
        confidenceScore: 0.88,
      });
    }

    const rulebook = buildPromptRulebook({
      prompt: 'Uzun yatay eğitim videosu oluştur, akıcı ve çeşitli şablonlar kullan.',
      format: '16:9',
      videoStyle: 'tutorial',
    });

    const draft = buildLocalDirectorPlan({
      visualItems,
      speechClips: [speechClip],
      virtualClips,
      contentCards: [],
      mediaNotes,
      userPrompt: 'Uzun yatay eğitim videosu oluştur.',
      videoStyle: 'tutorial',
      format: '16:9',
      rulebook,
      existingSubtitles: subtitles,
    });

    const scenes = draft.scenes ?? [];
    assert.ok(scenes.length >= 12, `En az 12 sahne üretilmeli (üretilen: ${scenes.length})`);

    const maxAllowed = getMaxTemplateUsageForSceneCount(scenes.length);
    const counts = new Map<string, number>();
    for (let i = 0; i < scenes.length; i++) {
      const sc = scenes[i];
      const key = `${sc.type}:${sc.templateId}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      if (i > 0) {
        const prev = scenes[i - 1];
        assert.ok(
          !(sc.type === prev.type && sc.templateId === prev.templateId),
          `Sahne ${i} ve ${i + 1} arka arkaya aynı şablonu kullanmamalı (${key})`
        );
      }
    }
    for (const [key, count] of counts.entries()) {
      assert.ok(
        count <= maxAllowed,
        `${key} video genelinde ${count} kez kullanılmış, tavan ${maxAllowed} (toplam ${scenes.length} sahne)`
      );
    }
  });

  it('auditAssembledProjectPlan %10 tavan aşımını yakalar ve enforceVideoWideTemplateDiversity çoklu yuva uyumuyla onarır', () => {
    const visuals: MediaItem[] = Array.from({ length: 12 }, (_, idx) =>
      makeMediaItem(`m-${idx + 1}`, `ekran_${idx + 1}.png`, 'image')
    );

    const repetitiveScenes: DirectorPlanSceneRaw[] = [
      { type: 'title', templateId: 1, title: 'Giriş', duration: 3.4, transition: 'fade' },
      ...Array.from({ length: 8 }, (_, idx): DirectorPlanSceneRaw => ({
        type: 'media',
        templateId: idx === 0 ? 9 : 2, // media#2 repeated 7 times across 10 scenes! And idx 0 uses 2-slot #9
        title: `Anlatım ${idx + 1}`,
        duration: 5.5,
        transition: idx % 2 === 0 ? 'slideLeft' : 'crossZoom',
        mediaSlots:
          idx === 0
            ? [
                { mediaId: 'm-1', fileName: 'ekran_1.png' },
                { mediaId: 'm-2', fileName: 'ekran_2.png' },
              ]
            : [{ mediaId: `m-${idx + 2}`, fileName: `ekran_${idx + 2}.png` }],
      })),
      { type: 'cta', templateId: 1, title: 'Abone Ol', duration: 5.0, transition: 'fade' },
    ];

    const auditIssues = auditAssembledProjectPlan({
      raw: { scenes: repetitiveScenes },
      format: '16:9',
      speechClips: [],
      subtitles: [],
      visualItems: visuals,
      contentCards: [],
      mediaNotes: {},
      virtualClips: [],
      totalAudioSec: 0,
      subtitleEndSec: 0,
      userPrompt: 'Yatay çeşitli kurgu planı',
    });
    assert.ok(
      auditIssues.some((it) => it.isCritical && it.message.includes('%10 sınırı')),
      'Denetleyici %10 şablon aşımını kritik sorun olarak işaretlemeli'
    );

    const repaired = applyDeterministicCriticalRepairs({
      raw: { scenes: repetitiveScenes },
      visualItems: visuals,
      mediaNotes: {},
      speechClips: [],
      virtualClips: [],
      format: '16:9',
      videoStyle: 'energetic_youtube',
      userPrompt: 'Yatay çeşitli kurgu planı',
    });

    const maxAllowed = getMaxTemplateUsageForSceneCount(repaired.draft.scenes!.length);
    const usage = new Map<string, number>();
    for (let i = 0; i < repaired.draft.scenes!.length; i++) {
      const sc = repaired.draft.scenes![i];
      const key = `${sc.type}:${sc.templateId}`;
      usage.set(key, (usage.get(key) ?? 0) + 1);
      if (sc.type === 'media' && (sc.mediaSlots?.length ?? 0) >= 2) {
        assert.equal(
          getMediaSlotCount(sc.templateId),
          sc.mediaSlots!.length,
          'Çok yuvalı medya sahneleri değiştirildiğinde yuva sayısı korunmalı'
        );
      }
      if (i > 0) {
        const prev = repaired.draft.scenes![i - 1];
        assert.ok(!(sc.type === prev.type && sc.templateId === prev.templateId));
      }
    }
    for (const [k, c] of usage.entries()) {
      assert.ok(c <= maxAllowed, `Onarım sonrası ${k} sayısı (${c}) tavanı (${maxAllowed}) aşmamalı`);
    }
  });

  it('manualTemplateLocked: true ile işaretli kullanıcı şablon seçimlerine asla dokunulmaz', () => {
    const lockedScenes: DirectorPlanSceneRaw[] = [
      { type: 'title', templateId: 1, title: 'Başlık', duration: 3.5, transition: 'fade' },
      {
        type: 'cards',
        templateId: 6,
        manualTemplateLocked: true,
        title: 'Özel Seçim 1',
        duration: 5.5,
        transition: 'slideLeft',
        cards: [
          { label: '01', title: 'A', description: 'Açıklama A' },
          { label: '02', title: 'B', description: 'Açıklama B' },
        ],
      },
      {
        type: 'cards',
        templateId: 6,
        manualTemplateLocked: true,
        title: 'Özel Seçim 2',
        duration: 5.5,
        transition: 'crossZoom',
        cards: [
          { label: '01', title: 'C', description: 'Açıklama C' },
          { label: '02', title: 'D', description: 'Açıklama D' },
        ],
      },
      {
        type: 'cards',
        templateId: 6, // Unlocked 3rd duplicate -> MUST be swapped cleanly
        title: 'Otomatik Sahne',
        duration: 5.5,
        transition: 'wipeRight',
        cards: [
          { label: '01', title: 'E', description: 'Açıklama E' },
          { label: '02', title: 'F', description: 'Açıklama F' },
        ],
      },
      { type: 'cta', templateId: 2, title: 'Kapanış', duration: 5.0, transition: 'fade' },
    ];

    const divRes = enforceVideoWideTemplateDiversity({
      scenes: lockedScenes,
      format: '16:9',
      videoStyle: 'energetic_youtube',
    });
    assert.equal(divRes.scenes[1].templateId, 6, 'Kilitli sahne 1 değiştirilmemeli');
    assert.equal(divRes.scenes[2].templateId, 6, 'Kilitli sahne 2 değiştirilmemeli');
    assert.notEqual(divRes.scenes[3].templateId, 6, 'Kilitsiz tekrar eden sahne değiştirilmeli');

    const polishRes = applyMinorInPlacePolishes({ scenes: lockedScenes }, undefined, '16:9');
    assert.equal(polishRes.draft.scenes![1].templateId, 6);
    assert.equal(polishRes.draft.scenes![2].templateId, 6);
    assert.notEqual(polishRes.draft.scenes![3].templateId, 6);

    const rulebook = buildPromptRulebook({ prompt: 'Test', format: '16:9', videoStyle: 'energetic_youtube' });
    const cohRes = runCoherenceSelfAuditPass({
      draft: { scenes: lockedScenes },
      format: '16:9',
      videoStyle: 'energetic_youtube',
      rulebook,
      visualItems: [],
      mediaNotes: {},
      contentCards: [],
      virtualClips: [],
      speechClips: [],
      subtitles: [],
    });
    assert.equal(cohRes.plan.scenes![1].templateId, 6);
    assert.equal(cohRes.plan.scenes![2].templateId, 6);
    assert.notEqual(cohRes.plan.scenes![3].templateId, 6);
  });
});
