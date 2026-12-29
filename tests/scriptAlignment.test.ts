import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runCoherenceSelfAuditPass } from '../src/aiDirector/coherenceAudit';
import { buildLocalCopyInsights } from '../src/aiDirector/localCopywriter';
import { buildLocalDirectorPlan } from '../src/aiDirector/localDirectorEngine';
import {
  applyDeterministicCriticalRepairs,
  auditAssembledProjectPlan,
  validateAndBuildDirectorPlan,
} from '../src/aiDirector/planValidator';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import {
  alignPromptToTranscript,
  buildSpeechBoundSceneWindows,
  enforceSingleTimelineLock,
  findSceneSpeechBoundaryViolations,
  findSubtitleSceneOverflowIssues,
  normalizeTurkishForAlignment,
  snapDraftSceneDurationsToSafeSpeechBoundaries,
  stemTurkishForAlignment,
} from '../src/aiDirector/scriptAlignment';
import { snapScenesToMusicBeats } from '../src/engine/beatAnalyzer';
import { buildSceneTimings } from '../src/engine/timeline';
import type { SpeechClip, SubtitleSegment } from '../src/subtitles/types';
import type { MediaItem, Scene } from '../src/types';

function makeSpeechFixture(): {
  speechClip: SpeechClip;
  subtitles: SubtitleSegment[];
} {
  const speechClip: SpeechClip = {
    id: 'clip-1',
    mediaId: 'audio-1',
    name: 'anlatim.mp3',
    timelineStartSec: 2.5,
    sourceStartSec: 0,
    durationSec: 8.6,
    sourceDurationSec: 8.6,
    volume: 1,
    muted: false,
  };

  // Sentence 1: 2.5 .. 5.2 ("Harika bir hazırlık aşaması tamamladık.")
  // Sentence 2: 5.5 .. 8.2 ("Şimdi yeni kurgu motorunu çalıştırıyoruz.")
  // Sentence 3: 8.5 .. 11.0 ("Sonuçta sıfır kayma ile sahneler kilitlendi.")
  const subtitles: SubtitleSegment[] = [
    {
      id: 'seg-1',
      clipId: 'clip-1',
      startSec: 2.5,
      endSec: 5.2,
      relStartSec: 0.0,
      relEndSec: 2.7,
      words: [
        { text: 'Harika', startSec: 2.5, endSec: 3.1, relStartSec: 0.0, relEndSec: 0.6 },
        { text: 'bir', startSec: 3.15, endSec: 3.45, relStartSec: 0.65, relEndSec: 0.95 },
        { text: 'hazırlık', startSec: 3.5, endSec: 4.15, relStartSec: 1.0, relEndSec: 1.65 },
        { text: 'aşaması', startSec: 4.2, endSec: 4.7, relStartSec: 1.7, relEndSec: 2.2 },
        { text: 'tamamladık.', startSec: 4.75, endSec: 5.2, relStartSec: 2.25, relEndSec: 2.7 },
      ],
    },
    {
      id: 'seg-2',
      clipId: 'clip-1',
      startSec: 5.5,
      endSec: 8.2,
      relStartSec: 3.0,
      relEndSec: 5.7,
      words: [
        { text: 'Şimdi', startSec: 5.5, endSec: 6.0, relStartSec: 3.0, relEndSec: 3.5 },
        { text: 'yeni', startSec: 6.05, endSec: 6.45, relStartSec: 3.55, relEndSec: 3.95 },
        { text: 'kurgu', startSec: 6.5, endSec: 7.0, relStartSec: 4.0, relEndSec: 4.5 },
        { text: 'motorunu', startSec: 7.05, endSec: 7.6, relStartSec: 4.55, relEndSec: 5.1 },
        { text: 'çalıştırıyoruz.', startSec: 7.65, endSec: 8.2, relStartSec: 5.15, relEndSec: 5.7 },
      ],
    },
    {
      id: 'seg-3',
      clipId: 'clip-1',
      startSec: 8.5,
      endSec: 11.0,
      relStartSec: 6.0,
      relEndSec: 8.5,
      words: [
        { text: 'Sonuçta', startSec: 8.5, endSec: 9.0, relStartSec: 6.0, relEndSec: 6.5 },
        { text: 'sıfır', startSec: 9.05, endSec: 9.45, relStartSec: 6.55, relEndSec: 6.95 },
        { text: 'kayma', startSec: 9.5, endSec: 9.95, relStartSec: 7.0, relEndSec: 7.45 },
        { text: 'ile', startSec: 10.0, endSec: 10.25, relStartSec: 7.5, relEndSec: 7.75 },
        { text: 'kilitlendi.', startSec: 10.3, endSec: 11.0, relStartSec: 7.8, relEndSec: 8.5 },
      ],
    },
  ];

  return { speechClip, subtitles };
}

function makeVisuals(): MediaItem[] {
  return [
    {
      id: 'vis-1',
      name: 'hazirlik_ekrani.png',
      kind: 'image',
      url: 'blob:test/vis-1',
      mimeType: 'image/png',
      size: 5120,
      width: 1920,
      height: 1080,
    },
    {
      id: 'vis-2',
      name: 'kurgu_motoru.png',
      kind: 'image',
      url: 'blob:test/vis-2',
      mimeType: 'image/png',
      size: 5120,
      width: 1920,
      height: 1080,
    },
  ];
}

describe('scriptAlignment — Tek Zaman Ekseni ve Yerel Metin Hizalama (0 API)', () => {
  it('Türkçe normalizasyon (ı/i uyumu, ek düşürme) ve bulanık benzerlik ile eşleşen cümlelerin zaman damgasını çıkarır', () => {
    assert.equal(normalizeTurkishForAlignment('Hazırlık aşaması!'), 'hazirlik asamasi');
    assert.equal(stemTurkishForAlignment('motorunu'), stemTurkishForAlignment('motor'));

    const { speechClip, subtitles } = makeSpeechFixture();
    const prompt = [
      '16:9 hızlı kurgu videosu yap, 20 sn olsun.',
      'Harika bir hazirlik asamasini tamamladik.',
      'Yeni kurgu motoru calisiyor.',
      'Bu cumle videoda hic konusulmuyor bambaska bir sey.',
    ].join(' ');

    const alignment = alignPromptToTranscript({
      userPrompt: prompt,
      subtitles,
      speechClips: [speechClip],
    });

    assert.equal(alignment.hasTranscript, true);
    assert.equal(alignment.matchedClauses.length, 2, 'Yalnızca konuşmayla eşleşen 2 cümle dönmeli');
    assert.ok(alignment.matchedClauses[0].startSec! >= 2.4 && alignment.matchedClauses[0].endSec! <= 5.3);
    assert.equal(alignment.matchedClauses[0].speechClipId, 'clip-1');
    assert.ok(alignment.matchedClauses[1].startSec! >= 5.4 && alignment.matchedClauses[1].endSec! <= 8.3);
    assert.equal(alignment.matchedClauses[1].speechClipId, 'clip-1');
    assert.ok(
      alignment.unmatchedClauses.some((u) => u.includes('bambaska')),
      'Eşleşmeyen prompt parçası unmatchedClauses içinde ayrılmalı'
    );
  });

  it('eşleşmeyen prompt parçalarını transkript varken ekran başlığı veya aksiyon maddesi yapmaz', () => {
    const { speechClip, subtitles } = makeSpeechFixture();
    const prompt =
      'Bambaska uydurma bir ekran yazisi ciksin. Harika bir hazirlik asamasi tamamladik. 16:9 olsun.';
    const rulebook = buildPromptRulebook({ prompt, format: '16:9', videoStyle: 'energetic_youtube' });

    const insights = buildLocalCopyInsights({
      userPrompt: prompt,
      subtitles,
      contentCards: [],
      virtualClips: [],
      videoStyle: 'energetic_youtube',
      rulebook,
      isShort: false,
    });

    const combined = `${insights.shortHeadline} ${insights.subHeadline} ${insights.actionPoints.join(' ')}`.toLocaleLowerCase('tr-TR');
    assert.ok(!combined.includes('bambaska'), 'Eşleşmeyen prompt parçası ekrana sızmamalı');
    assert.ok(!combined.includes('uydurma'), 'Eşleşmeyen prompt parçası ekrana sızmamalı');
    assert.ok(
      combined.includes('hazırlık') || combined.includes('kurgu'),
      'Ekran metni transkriptle eşleşen içerikten beslenmeli'
    );

    const validated = validateAndBuildDirectorPlan({
      raw: {
        scenes: [
          {
            type: 'title',
            templateId: 1,
            title: '',
            subtitle: '',
            duration: 2.5,
            transition: 'fade',
          },
          {
            type: 'media',
            templateId: 1,
            duration: 9.2,
            transition: 'slideLeft',
            speechClipId: 'clip-1',
            mediaSlots: [{ mediaId: 'vis-1' }],
          },
        ],
      },
      format: '16:9',
      visualItems: makeVisuals(),
      mediaNotes: {},
      speechClips: [speechClip],
      subtitles,
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'local',
      userPrompt: 'Bambaska ilgisiz rastgele bir prompt cumlesi bu asla cikmasin',
    });

    const titlesLower = validated.scenes.map((s) => `${s.title} ${s.subtitle ?? ''}`.toLocaleLowerCase('tr-TR')).join(' ');
    assert.ok(!titlesLower.includes('bambaska'), 'validateAndBuildDirectorPlan ham promptu başlık yapmamalı');
  });

  it('buildSpeechBoundSceneWindows ve buildLocalDirectorPlan sıfır kelime ortası kesim üretir ve speechClipId bağlar', () => {
    const { speechClip, subtitles } = makeSpeechFixture();
    const prompt = 'Harika bir hazirlik asamasi tamamladik. Yeni kurgu motorunu calistiriyoruz.';
    const rulebook = buildPromptRulebook({ prompt, format: '9:16', videoStyle: 'shorts_fast' });

    const windows = buildSpeechBoundSceneWindows({
      clip: speechClip,
      clipPlayStartSec: 2.5,
      subtitles,
      targetBeatSec: 3.0,
      maxBeatSec: 3.8,
    });
    assert.ok(windows.length >= 2, 'Uzun konuşma klibi cümle sonlarından çoklu pencereye ayrılmalı');

    const localDraft = buildLocalDirectorPlan({
      userPrompt: prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
      visualItems: makeVisuals(),
      mediaNotes: {},
      contentCards: [],
      virtualClips: [],
      speechClips: [speechClip],
      existingSubtitles: subtitles,
      rulebook,
    });

    const built = validateAndBuildDirectorPlan({
      raw: localDraft,
      format: '9:16',
      visualItems: makeVisuals(),
      mediaNotes: {},
      speechClips: [speechClip],
      subtitles,
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'local',
      userPrompt: prompt,
      rulebook,
    });

    // Sıfır kelime ortası / cümle ortası kesim kontrolü
    const violations = findSceneSpeechBoundaryViolations(
      built.scenes,
      built.subtitles,
      built.speechClips
    );
    assert.equal(
      violations.filter((v) => v.kind === 'mid_word').length,
      0,
      `Kelime ortası kesim olmamalı: ${JSON.stringify(violations)}`
    );

    // Altyazıların hepsi bağlı sahne [start, end] aralığının içinde kalmalı
    const overflows = findSubtitleSceneOverflowIssues(built.scenes, built.subtitles);
    assert.equal(
      overflows.length,
      0,
      `Hiçbir altyazı sahne sınırını taşmamalı: ${JSON.stringify(overflows)}`
    );

    // Konuşma içeren tüm sahnelerde speechClipId atanmış olmalı
    const timings = buildSceneTimings(built.scenes);
    for (const tm of timings) {
      const overlapsSpeech =
        tm.end > speechClip.timelineStartSec + 0.25 &&
        tm.start < speechClip.timelineStartSec + speechClip.durationSec - 0.25;
      if (overlapsSpeech) {
        assert.equal(
          tm.scene.speechClipId,
          speechClip.id,
          `Konuşma penceresini kapsayan Sahne ${tm.index + 1} speechClipId taşımalı`
        );
      }
    }
  });

  it('auditAssembledProjectPlan kelime ortası kesim ve sahne dışına taşan altyazıyı yakalar, onarım ve tek eksen kilidi 0 hataya indirir', () => {
    const { speechClip, subtitles } = makeSpeechFixture();

    // Kasıtlı bozuk taslak: ilk sahne 3.8s ("hazırlık" kelimesi 3.5..4.15 tam ortasından kesiyor!)
    const brokenDraft = {
      scenes: [
        {
          type: 'title' as const,
          templateId: 1,
          title: 'Giriş',
          duration: 3.8,
          transition: 'fade',
          speechClipId: 'clip-1',
        },
        {
          type: 'media' as const,
          templateId: 1,
          title: 'Orta',
          duration: 3.6, // boundary 7.4s ("motorunu" 7.05..7.60 kelimesini keser!)
          transition: 'slideLeft',
          speechClipId: 'clip-1',
          mediaSlots: [{ mediaId: 'vis-1' }],
        },
        {
          type: 'media' as const,
          templateId: 1,
          title: 'Son',
          duration: 4.4,
          transition: 'zoomIn',
          speechClipId: 'clip-1',
          mediaSlots: [{ mediaId: 'vis-2' }],
        },
      ],
    };

    const issuesBefore = auditAssembledProjectPlan({
      raw: brokenDraft,
      visualItems: makeVisuals(),
      mediaNotes: {},
      totalAudioSec: 11.1,
      subtitleEndSec: 11.0,
      virtualClips: [],
      speechClips: [speechClip],
      subtitles,
      format: '16:9',
      allowSilentGaps: true,
    });
    assert.ok(
      issuesBefore.some((it) => it.isCritical && it.message.includes('kelimesinin ortasından kesiyor')),
      'Denetçi kelime ortası sahne kesimini kritik hata olarak yakalamalı'
    );
    assert.ok(
      issuesBefore.some((it) => it.isCritical && it.message.includes('sınırını')),
      'Denetçi sahne sınırını aşan altyazıyı yakalamalı'
    );

    const snapped = snapDraftSceneDurationsToSafeSpeechBoundaries({
      scenes: brokenDraft.scenes,
      subtitles,
      speechClips: [speechClip],
    });
    assert.ok(snapped.adjustedCuts > 0, 'Bozuk sahne kesimleri güvenli sınıra çekilmeli');

    const repaired = applyDeterministicCriticalRepairs({
      raw: brokenDraft,
      visualItems: makeVisuals(),
      mediaNotes: {},
      speechClips: [speechClip],
      subtitles,
      virtualClips: [],
    });

    const lockedResult = validateAndBuildDirectorPlan({
      raw: repaired.draft,
      format: '16:9',
      visualItems: makeVisuals(),
      mediaNotes: {},
      speechClips: [speechClip],
      subtitles,
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'local',
      userPrompt: 'Harika bir hazırlık aşaması tamamladık.',
    });

    const remainingMidWord = findSceneSpeechBoundaryViolations(
      lockedResult.scenes,
      lockedResult.subtitles,
      lockedResult.speechClips
    ).filter((v) => v.kind === 'mid_word');
    const remainingOverflows = findSubtitleSceneOverflowIssues(
      lockedResult.scenes,
      lockedResult.subtitles
    );

    assert.equal(remainingMidWord.length, 0, 'Onarım + Tek Eksende 0 kelime ortası kesim olmalı');
    assert.equal(remainingOverflows.length, 0, 'Onarım + Tek Eksende 0 altyazı sahne taşması olmalı');
  });

  it('runCoherenceSelfAuditPass görsel canlılık bölmesinde uzun konuşma sahnesini asla kelime/cümle ortasından bölmez', () => {
    const { speechClip, subtitles } = makeSpeechFixture();
    const rulebook = buildPromptRulebook({
      prompt: 'Harika bir hazırlık aşaması tamamladık.',
      format: '9:16',
      videoStyle: 'shorts_fast',
    });

    const longSpeechDraft = {
      scenes: [
        {
          type: 'title' as const,
          templateId: 1,
          title: 'Giriş',
          duration: 2.3,
          transition: 'fade',
        },
        {
          type: 'cards' as const,
          templateId: 1,
          title: 'Uzun Anlatım',
          subtitle: 'Konuşma akışı',
          duration: 9.0, // > maxVisualSpan, spans 2.3..11.3 covering all 3 sentences
          transition: 'slideLeft',
          speechClipId: 'clip-1',
          speechClipIds: ['clip-1'],
          cards: [
            { label: '01', title: 'Hazırlık', description: 'İlk adım' },
            { label: '02', title: 'Kurgu', description: 'Motor' },
          ],
        },
      ],
    };

    const audited = runCoherenceSelfAuditPass({
      draft: longSpeechDraft,
      format: '9:16',
      videoStyle: 'shorts_fast',
      rulebook,
      visualItems: makeVisuals(),
      mediaNotes: {},
      contentCards: [],
      virtualClips: [],
      speechClips: [speechClip],
      subtitles,
    });

    const auditScenes = audited.plan.scenes ?? [];
    assert.ok(auditScenes.length >= 3, 'Uzun konuşma sahnesi cümle sonlarından güvenli bölünmeli');
    const violations = findSceneSpeechBoundaryViolations(auditScenes, subtitles, [speechClip]);
    assert.equal(
      violations.filter((v) => v.kind === 'mid_word').length,
      0,
      `Coherence bölmesi kelime ortası kesmemeli: ${JSON.stringify(violations)}`
    );
  });

  it('snapScenesToMusicBeats konuşma varken kelimeyi veya cümleyi kesen müzik vuruşuna kaymaz', () => {
    const { speechClip, subtitles } = makeSpeechFixture();
    const scenes: Scene[] = [
      {
        id: 'sc-1',
        type: 'title',
        templateId: 1,
        kicker: '',
        title: 'Giriş',
        subtitle: '',
        duration: 5.35, // right on gap after sentence 1 (ends 5.2, next starts 5.5)
        transition: 'fade',
        transitionDuration: 0.4,
        motionStyle: 'smooth',
        textAnimation: 'maskSlide',
        speechClipId: 'clip-1',
      },
      {
        id: 'sc-2',
        type: 'title',
        templateId: 2,
        kicker: '',
        title: 'Devam',
        subtitle: '',
        duration: 6.0,
        transition: 'slideLeft',
        transitionDuration: 0.4,
        motionStyle: 'smooth',
        textAnimation: 'maskSlide',
        speechClipId: 'clip-1',
      },
    ];

    // Beat at 5.70s is >0.18s away AND would cross "Şimdi" (5.5..6.0)
    const snappedBlocked = snapScenesToMusicBeats({
      scenes,
      beatMap: {
        bpm: 120,
        beatsSec: [5.7],
        strongBeatsSec: [5.7],
        durationSec: 20,
        analyzedAt: 1,
      },
      speechClips: [speechClip],
      subtitles,
    });
    assert.equal(snappedBlocked.snappedCutsCount, 0, 'Kelime üzerinden atlayan müzik vuruşuna kaymamalı');

    // Beat at 5.42s is inside gap [5.2..5.5] and within safe speech tolerance (0.07s shift)
    const snappedSafe = snapScenesToMusicBeats({
      scenes,
      beatMap: {
        bpm: 120,
        beatsSec: [5.42],
        strongBeatsSec: [5.42],
        durationSec: 20,
        analyzedAt: 1,
      },
      speechClips: [speechClip],
      subtitles,
    });
    assert.equal(snappedSafe.snappedCutsCount, 1, 'Cümle arası sessiz boşluktaki yakın vuruşa güvenle hizalanabilir');
    const postViolations = findSceneSpeechBoundaryViolations(
      snappedSafe.scenes,
      subtitles,
      [speechClip]
    );
    assert.equal(postViolations.length, 0);

    // enforceSingleTimelineLock sanity check
    const lockRes = enforceSingleTimelineLock({
      scenes: snappedSafe.scenes,
      subtitles,
      speechClips: [speechClip],
    });
    assert.equal(findSubtitleSceneOverflowIssues(lockRes.scenes, lockRes.subtitles).length, 0);
  });
});
