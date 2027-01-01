import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateAndBuildDirectorPlan } from '../src/aiDirector/planValidator';
import type { DirectorPlanSceneRaw } from '../src/aiDirector/types';
import type { TitleScene } from '../src/types';

function make40Scenes(duration: number, speechClipId?: string): DirectorPlanSceneRaw[] {
  return Array.from({ length: 40 }, (_, i) => ({
    type: 'title',
    templateId: (i % 10) + 1,
    duration,
    kicker: '',
    title: `Sahne Başlığı ${i + 1}`,
    subtitle: `Konu özeti ${i + 1}.`,
    ...(speechClipId ? { speechClipId } : {}),
  }));
}

describe('fillerKicker', () => {
  it('never generates numbered "BÖLÜM N" kicker or internal transition subtitle in speech-bound filler scenes', () => {
    // 40 speech-bound scenes @ 4s = 160s; speech extends to 215s so tail extension (+26s) still leaves filler deficit
    const result = validateAndBuildDirectorPlan({
      raw: {
        summary: '40 sahneli test planı',
        scenes: make40Scenes(4, 'sp_1'),
      },
      format: '16:9',
      visualItems: [],
      mediaNotes: {},
      speechClips: [
        {
          id: 'sp_1',
          mediaId: 'audio_1',
          name: 'anlatim.wav',
          sourceStartSec: 0,
          sourceDurationSec: 215,
          timelineStartSec: 0,
          durationSec: 215,
          volume: 1,
          muted: false,
        },
      ],
      subtitles: [],
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'test',
      userPrompt: 'Doğa belgeseli',
    });

    const fillers = result.scenes.filter(
      (s): s is TitleScene => s.type === 'title' && s.title === 'Öne Çıkan Detay'
    );
    assert.ok(fillers.length > 0, 'Dolgu sahnesi oluşturulmalı');
    for (const filler of fillers) {
      assert.doesNotMatch(filler.kicker, /BÖLÜM\s*\d+/i);
      assert.doesNotMatch(filler.kicker, /BÖLÜM/i);
      assert.equal(filler.kicker, '');
      assert.doesNotMatch(filler.subtitle, /Ses akışındaki bir sonraki vurguya geçiş/i);
      assert.equal(filler.subtitle, '');
    }
  });

  it('never generates numbered "BÖLÜM N" kicker or internal transition subtitle in scaled non-speech filler scenes', () => {
    // 40 non-speech scenes @ 30s = 1200s max capacity; audio ends at 1250s forcing continuation fillers
    const result = validateAndBuildDirectorPlan({
      raw: {
        summary: '40 sahneli ölçeklenmiş test planı',
        scenes: make40Scenes(30),
      },
      format: '16:9',
      visualItems: [],
      mediaNotes: {},
      speechClips: [
        {
          id: 'sp_long',
          mediaId: 'audio_long',
          name: 'uzun_anlatim.wav',
          sourceStartSec: 0,
          sourceDurationSec: 1250,
          timelineStartSec: 0,
          durationSec: 1250,
          volume: 1,
          muted: false,
        },
      ],
      subtitles: [],
      transcripts: [],
      providerUsed: 'gemini',
      modelUsed: 'test',
      userPrompt: 'Uzun analiz videosu',
    });

    const fillers = result.scenes.filter(
      (s): s is TitleScene => s.type === 'title' && s.title === 'Öne Çıkan Detay'
    );
    assert.ok(fillers.length > 0, 'Dolgu sahnesi oluşturulmalı');
    for (const filler of fillers) {
      assert.doesNotMatch(filler.kicker, /BÖLÜM\s*\d+/i);
      assert.doesNotMatch(filler.kicker, /BÖLÜM/i);
      assert.equal(filler.kicker, '');
      assert.doesNotMatch(filler.subtitle, /Ses akışındaki bir sonraki vurguya geçiş/i);
      assert.equal(filler.subtitle, '');
    }
  });
});
