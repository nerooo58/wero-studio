import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildLocalDirectorPlan } from '../src/aiDirector/localDirectorEngine';
import {
  applyDeterministicCriticalRepairs,
  auditAssembledProjectPlan,
  computeTargetSceneCountBounds,
  consolidateShortScenesForHorizontal,
  getFormatPacingProfile,
} from '../src/aiDirector/planValidator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import { findSceneSpeechBoundaryViolations } from '../src/aiDirector/scriptAlignment';
import type { DirectorMediaNote, MediaContentCard, VirtualVideoClip } from '../src/aiDirector/types';
import type { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import type { MediaItem } from '../src/types';

function makeLongSpeechFixture(sentenceCount = 30, secPerSentence = 4.0): {
  speechClip: SpeechClip;
  subtitles: SubtitleSegment[];
} {
  const totalSec = sentenceCount * secPerSentence;
  const speechClip: SpeechClip = {
    id: 'clip-120',
    mediaId: 'audio-120',
    name: 'uzun_anlatim.mp3',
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
        { text: `Bölüm`, startSec: absStart, endSec: absStart + wordDur, relStartSec: relStart, relEndSec: relStart + wordDur },
        { text: `${i + 1}`, startSec: absStart + wordDur, endSec: absStart + wordDur * 2, relStartSec: relStart + wordDur, relEndSec: relStart + wordDur * 2 },
        { text: `konu`, startSec: absStart + wordDur * 2, endSec: absStart + wordDur * 3, relStartSec: relStart + wordDur * 2, relEndSec: relStart + wordDur * 3 },
        { text: `anlatılıyor.`, startSec: absStart + wordDur * 3, endSec: absEnd, relStartSec: relStart + wordDur * 3, relEndSec: relEnd },
      ],
    });
  }

  return { speechClip, subtitles };
}

describe('Yatay (16:9) Sahne Temposu, Kısa Klip Birleştirme ve Denetim Kuralları', () => {
  it('format tempo profili 16:9 yatayda 5.2–6.0 sn, 9:16 Shorts modunda 2.4 sn uygular', () => {
    const yt = getFormatPacingProfile('16:9', 'energetic_youtube');
    const doc = getFormatPacingProfile('16:9', 'documentary');
    const shorts = getFormatPacingProfile('9:16', 'shorts_fast');

    assert.equal(yt.isShort, false);
    assert.ok(yt.minSceneSec >= 5.0 && yt.minSceneSec <= 6.0);
    assert.equal(doc.minSceneSec, 6.0);
    assert.equal(shorts.isShort, true);
    assert.equal(shorts.minSceneSec, 2.4);
  });

  it('~2 dakikalık (120 sn) yatay kurguda 35-40 hızlı kesim yerine dengeli sahne sayısı (<= 24) ve >= 5.0 sn ortalama üretir', () => {
    const { speechClip, subtitles } = makeLongSpeechFixture(30, 4.0);
    const visualItems: MediaItem[] = [
      { id: 'vid-main', name: 'oynanis_ana.mp4', kind: 'video', url: 'blob:1', mimeType: 'video/mp4', size: 1000, duration: 150, width: 1920, height: 1080 },
    ];
    const virtualClips: VirtualVideoClip[] = Array.from({ length: 12 }, (_, i) => ({
      id: `vc-${i}`,
      mediaId: 'vid-main',
      fileName: 'oynanis_ana.mp4',
      displayName: `Bölüm ${i + 1} Sahnesi`,
      startSec: i * 10,
      endSec: i * 10 + 7.5,
      durationSec: 7.5,
      description: `Bölüm ${i + 1} konu anlatılıyor`,
      reason: 'Konu akışı',
      contentTag: 'anlatım',
      keywords: ['bölüm', 'konu'],
      energyLevel: 'medium',
      confidenceLevel: 'high',
      confidenceScore: 0.85,
    }));
    const rulebook = buildPromptRulebook({ prompt: '120 saniyelik dengeli YouTube analiz videosu hazırla', format: '16:9', videoStyle: 'energetic_youtube' });
    const plan = buildLocalDirectorPlan({
      visualItems,
      speechClips: [speechClip],
      virtualClips,
      contentCards: [],
      mediaNotes: {},
      userPrompt: '120 saniyelik dengeli YouTube analiz videosu hazırla',
      videoStyle: 'energetic_youtube',
      format: '16:9',
      rulebook,
      existingSubtitles: subtitles,
    });

    const scenes = plan.scenes ?? [];
    const totalDur = scenes.reduce((s, sc) => s + (sc.duration ?? 0), 0);
    const avgDur = totalDur / Math.max(1, scenes.length);
    const bounds = computeTargetSceneCountBounds({
      targetDurationSec: totalDur,
      format: '16:9',
      videoStyle: 'energetic_youtube',
      speechClipCount: 1,
    });

    assert.ok(scenes.length <= bounds.maxScenes, `Sahne sayısı ${scenes.length} <= ${bounds.maxScenes} olmalı`);
    assert.ok(scenes.length <= 24, `2 dakikalık yatay videoda sahne sayısı ${scenes.length} <= 24 olmalı`);
    assert.ok(avgDur >= 5.0, `Ortalama sahne süresi ${avgDur.toFixed(2)} >= 5.0 sn olmalı`);

    // Kelime/cümle ortasından kesim olmamalı
    const violations = findSceneSpeechBoundaryViolations(scenes, subtitles, [speechClip]);
    assert.equal(violations.length, 0, 'Yatay birleştirme sonrası konuşma sınırı ihlali olmamalı');
  });

  it('yatay saf görsel kurguda 2-3 sn kısa klipleri tek başına yanıp söndürmez, komşuyla birleştirip tüm medyaları korur', () => {
    const visualItems: MediaItem[] = Array.from({ length: 8 }, (_, i) => ({
      id: `v-${i + 1}`,
      name: `klip_${i + 1}.mp4`,
      kind: 'video',
      url: `blob:v${i + 1}`,
      mimeType: 'video/mp4',
      size: 1000,
      duration: 6,
      width: 1920,
      height: 1080,
    }));
    const virtualClips: VirtualVideoClip[] = visualItems.map((v, i) => ({
      id: `vc-short-${i + 1}`,
      mediaId: v.id,
      fileName: v.name,
      displayName: `Kısa Kesit ${i + 1}`,
      startSec: 0,
      endSec: 2.8,
      durationSec: 2.8,
      description: `Aksiyon kesiti ${i + 1}`,
      reason: 'Kısa klip',
      contentTag: 'aksiyon',
      energyLevel: 'high',
      confidenceLevel: 'high',
      confidenceScore: 0.85,
    }));
    const contentCards: MediaContentCard[] = virtualClips.map((vc) => ({
      id: `card-${vc.id}`,
      mediaId: vc.mediaId,
      kind: 'video',
      displayName: vc.displayName,
      contentTag: 'aksiyon',
      summary: vc.description,
      keywords: ['aksiyon'],
      durationSec: vc.durationSec,
      energyLevel: 'high',
    }));
    const rulebook = buildPromptRulebook({ prompt: 'Yatay özet montajı oluştur', format: '16:9', videoStyle: 'energetic_youtube' });
    const plan = buildLocalDirectorPlan({
      visualItems,
      speechClips: [],
      virtualClips,
      contentCards,
      mediaNotes: {},
      userPrompt: 'Yatay özet montajı oluştur',
      videoStyle: 'energetic_youtube',
      format: '16:9',
      rulebook,
      existingSubtitles: [],
    });

    const scenes = plan.scenes ?? [];
    const bodyMediaScenes = scenes.filter((s, idx) => !(idx === 0 && s.type === 'title') && s.type !== 'cta');
    assert.ok(bodyMediaScenes.length >= 3, 'Gövde medya sahneleri oluşmalı');
    for (const sc of bodyMediaScenes) {
      assert.ok((sc.duration ?? 0) >= 5.2, `Yatay gövde sahnesi (${sc.duration}s) en az 5.2 sn olmalı`);
    }

    const usedMediaIds = new Set(
      scenes.flatMap((s) => (s.mediaSlots ?? []).map((sl) => sl.mediaId).filter(Boolean))
    );
    assert.equal(usedMediaIds.size, visualItems.length, 'Birleştirme hiçbir kısa klibi dışarıda bırakmamalı');
  });

  it('tekil kısa konuşma klibinde (3.2 sn) konuşma süresine öncelik verir ve gereksiz 3 sn sessiz dolgu eklemez', () => {
    const shortSpeech: SpeechClip = {
      id: 'sp-short',
      mediaId: 'aud-short',
      name: 'kisa_yorum.mp3',
      timelineStartSec: 3.4,
      sourceStartSec: 0,
      durationSec: 3.2,
      sourceDurationSec: 3.2,
      volume: 1,
      muted: false,
    };
    const shortSubs: SubtitleSegment[] = [
      {
        id: 'ss-1',
        clipId: 'sp-short',
        startSec: 3.4,
        endSec: 6.5,
        relStartSec: 0,
        relEndSec: 3.1,
        words: [
          { text: 'Burası', startSec: 3.4, endSec: 4.1, relStartSec: 0, relEndSec: 0.7 },
          { text: 'çok', startSec: 4.15, endSec: 4.7, relStartSec: 0.75, relEndSec: 1.3 },
          { text: 'kritik', startSec: 4.75, endSec: 5.6, relStartSec: 1.35, relEndSec: 2.2 },
          { text: 'an!', startSec: 5.65, endSec: 6.5, relStartSec: 2.25, relEndSec: 3.1 },
        ],
      },
    ];
    const visualItems: MediaItem[] = [
      { id: 'img-1', name: 'ekran.png', kind: 'image', url: 'blob:1', mimeType: 'image/png', size: 1000, width: 1920, height: 1080 },
      { id: 'img-2', name: 'detay.png', kind: 'image', url: 'blob:2', mimeType: 'image/png', size: 1000, width: 1920, height: 1080 },
    ];
    const rulebook = buildPromptRulebook({ prompt: 'Yatay kısa yorum videosu', format: '16:9', videoStyle: 'energetic_youtube' });
    const plan = buildLocalDirectorPlan({
      visualItems,
      speechClips: [shortSpeech],
      virtualClips: [],
      contentCards: [],
      mediaNotes: {},
      userPrompt: 'Yatay kısa yorum videosu',
      videoStyle: 'energetic_youtube',
      format: '16:9',
      rulebook,
      existingSubtitles: shortSubs,
    });

    const speechScene = (plan.scenes ?? []).find((s) => s.speechClipId === 'sp-short');
    assert.ok(speechScene, 'Tekil konuşma klibi sahneye bağlanmalı');
    assert.ok(
      (speechScene!.duration ?? 0) <= 4.2,
      `3.2 sn tekil konuşma klibine zorla 6 sn sessiz dolgu eklenmemeli (gelen: ${speechScene!.duration}s)`
    );

    const issues = auditAssembledProjectPlan({
      raw: plan,
      visualItems,
      mediaNotes: {},
      totalAudioSec: 6.8,
      subtitleEndSec: 6.5,
      virtualClips: [],
      speechClips: [shortSpeech],
      subtitles: shortSubs,
      format: '16:9',
      rulebook,
      userPrompt: 'Yatay kısa yorum videosu',
    });
    const pacingCritical = issues.find(
      (it) => it.isCritical && it.message.includes('aşırı kısa sahne yığılması')
    );
    assert.equal(pacingCritical, undefined, 'Tekil kısa konuşma sahnesi yanlış pozitif kısa-sahne hatası üretmemeli');
  });

  it('9:16 Shorts modunda 2.4 sn dinamik kısa tempo korunur', () => {
    const { speechClip, subtitles } = makeLongSpeechFixture(8, 3.0);
    const rulebook = buildPromptRulebook({ prompt: 'Hızlı dikey Shorts videosu', format: '9:16', videoStyle: 'shorts_fast' });
    const plan = buildLocalDirectorPlan({
      visualItems: [],
      speechClips: [speechClip],
      virtualClips: [],
      contentCards: [],
      mediaNotes: {},
      userPrompt: 'Hızlı dikey Shorts videosu',
      videoStyle: 'shorts_fast',
      format: '9:16',
      rulebook,
      existingSubtitles: subtitles,
    });

    const scenes = plan.scenes ?? [];
    assert.ok(scenes.length >= 6, `9:16 Shorts modunda dinamik kısa kesimler korunmalı (gelen: ${scenes.length})`);
    assert.ok((scenes[0]?.duration ?? 0) <= 2.4, 'Shorts açılış kancası hızlı (~2.1 sn) kalmalı');
  });

  it('planValidator yatay aşırı kısa sahne yığılması + sahne sayısı taşmasını yakalar ve deterministik onarır', () => {
    const mediaNotes: Record<string, DirectorMediaNote> = {};
    const visualItems: MediaItem[] = [
      { id: 'm1', name: 'klip_bir.mp4', kind: 'video', url: 'blob:1', mimeType: 'video/mp4', size: 1000, duration: 90, width: 1920, height: 1080 },
    ];
    // Simulate a bloated 36-scene rapid-cut horizontal draft (~3.1s per scene = 112s)
    const bloatedScenes = [
      { type: 'title', templateId: 6, title: 'Giriş Kancası', subtitle: 'Özet', duration: 3.0, transition: 'fade' },
      ...Array.from({ length: 34 }, (_, i) => ({
        type: 'media',
        templateId: i % 2 === 0 ? 1 : 2,
        title: `Bölüm ${i + 1}`,
        subtitle: `Açıklama ${i + 1}`,
        duration: 3.1,
        transition: i % 2 === 0 ? 'slideLeft' : 'fade',
        mediaSlots: [{ mediaId: 'm1', fileName: 'klip_bir.mp4', startOffset: i * 2 }],
      })),
      { type: 'cta', templateId: 1, title: 'Kapanış', subtitle: 'Abone Ol', buttonText: 'Takip Et', duration: 3.4, transition: 'fade' },
    ];

    const raw = { scenes: bloatedScenes };
    const auditBefore = auditAssembledProjectPlan({
      raw,
      visualItems,
      mediaNotes,
      totalAudioSec: 0,
      subtitleEndSec: 0,
      virtualClips: [],
      format: '16:9',
      userPrompt: 'Yatay kurgu planı',
    });

    assert.ok(
      auditBefore.some((it) => it.isCritical && it.message.includes('aşırı kısa sahne yığılması')),
      'Denetçi yatay aşırı kısa sahne yığılmasını yakalamalı'
    );
    assert.ok(
      auditBefore.some((it) => it.isCritical && it.message.includes('hedef sahne sayısı taşması')),
      'Denetçi yatay hedef sahne sayısı taşmasını yakalamalı'
    );

    const directMerge = consolidateShortScenesForHorizontal({
      scenes: bloatedScenes,
      format: '16:9',
      videoStyle: 'energetic_youtube',
      targetDurationSec: 112,
    });
    assert.ok(directMerge.mergedCount > 0, 'Kısa sahne birleştirici çalışmalı');
    assert.ok(directMerge.scenes.length <= 22, `36 sahnelik plan <= 22 sahneye düşmeli (gelen: ${directMerge.scenes.length})`);

    const repaired = applyDeterministicCriticalRepairs({
      raw,
      visualItems,
      mediaNotes,
      speechClips: [],
      virtualClips: [],
      format: '16:9',
      videoStyle: 'energetic_youtube',
      userPrompt: 'Yatay kurgu planı',
    });
    const repairedScenes = repaired.draft.scenes ?? [];
    const repairedTotal = repairedScenes.reduce((s, sc) => s + (sc.duration ?? 0), 0);
    assert.ok(repairedScenes.length <= 22, `Onarım sonrası sahne sayısı <= 22 olmalı (gelen: ${repairedScenes.length})`);
    assert.ok(repairedTotal / repairedScenes.length >= 5.0, 'Onarım sonrası ortalama sahne süresi >= 5.0 sn olmalı');

    const auditAfter = auditAssembledProjectPlan({
      raw: repaired.draft,
      visualItems,
      mediaNotes,
      totalAudioSec: 0,
      subtitleEndSec: 0,
      virtualClips: [],
      format: '16:9',
      userPrompt: 'Yatay kurgu planı',
    });
    assert.equal(
      auditAfter.filter((it) => it.isCritical && (it.message.includes('kısa sahne') || it.message.includes('taşması'))).length,
      0,
      'Onarım sonrası yatay tempo/taşma kritik hatası kalmamalı'
    );
  });
});
