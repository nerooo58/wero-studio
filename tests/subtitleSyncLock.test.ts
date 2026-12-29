import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSubtitlesForFormat } from '../src/aiDirector/localDirectorEngine';
import {
  lockSubtitlesToSpeechClips,
  repositionClipAndLockSubtitles,
  splitClipAndSubtitles,
} from '../src/subtitles/syncHelpers';
import type { SpeechClip, SubtitleSegment } from '../src/subtitles/types';

function createFixture(): { clip: SpeechClip; segments: SubtitleSegment[] } {
  const clip: SpeechClip = {
    id: 'clip-1',
    mediaId: 'audio-1',
    name: 'kayit.mp3',
    timelineStartSec: 2.0,
    sourceStartSec: 0,
    durationSec: 6.0,
    sourceDurationSec: 6.0,
    volume: 1,
    muted: false,
  };
  const segments: SubtitleSegment[] = [
    {
      id: 'seg-1',
      clipId: 'clip-1',
      startSec: 2.2,
      endSec: 7.4,
      relStartSec: 0.2,
      relEndSec: 5.4,
      words: [
        { text: 'Merhaba', startSec: 2.2, endSec: 2.8, relStartSec: 0.2, relEndSec: 0.8 },
        { text: 'bugün', startSec: 2.9, endSec: 3.5, relStartSec: 0.9, relEndSec: 1.5 },
        { text: 'Wero', startSec: 3.6, endSec: 4.1, relStartSec: 1.6, relEndSec: 2.1 },
        { text: 'Studio', startSec: 4.2, endSec: 4.8, relStartSec: 2.2, relEndSec: 2.8 },
        { text: 'altyazı', startSec: 5.1, endSec: 5.8, relStartSec: 3.1, relEndSec: 3.8 },
        { text: 'kilidini', startSec: 5.9, endSec: 6.6, relStartSec: 3.9, relEndSec: 4.6 },
        { text: 'test', startSec: 6.7, endSec: 7.0, relStartSec: 4.7, relEndSec: 5.0 },
        { text: 'ediyoruz', startSec: 7.05, endSec: 7.4, relStartSec: 5.05, relEndSec: 5.4 },
      ],
    },
  ];
  return { clip, segments };
}

describe('syncHelpers — Kelime Bazlı Altyazı Kilidi ve Sıfır Kayma', () => {
  it('klibi 10 kez taşıdıktan sonra bile sıfır birikimli kayma (drift) gösterir', () => {
    const { clip, segments } = createFixture();
    let clips: SpeechClip[] = [clip];
    let subs: SubtitleSegment[] = segments;

    const moves = [0, 3.333, 7.125, 1.444, 9.876, 4.2, 0.5, 12.111, 6.0, 2.75];
    for (const target of moves) {
      const moved = repositionClipAndLockSubtitles(clips, subs, clip.id, target);
      clips = moved.clips;
      subs = moved.segments;
    }

    const finalClip = clips[0];
    assert.equal(finalClip.timelineStartSec, 2.75);
    const words = subs.flatMap((s) => s.words);
    assert.equal(words.length, 8);
    for (const w of words) {
      const expectedStart = Math.round((finalClip.timelineStartSec + (w.relStartSec! - finalClip.sourceStartSec)) * 1000) / 1000;
      const expectedEnd = Math.round((finalClip.timelineStartSec + (w.relEndSec! - finalClip.sourceStartSec)) * 1000) / 1000;
      assert.equal(w.startSec, expectedStart, `kelime "${w.text}" başlangıç kayması olmamalı`);
      assert.equal(w.endSec, expectedEnd, `kelime "${w.text}" bitiş kayması olmamalı`);
    }
  });

  it('klip bölme sonrası kelimeleri kayıpsız ayırır ve her iki parçayı bağımsız kilitler', () => {
    const { clip, segments } = createFixture();
    const splitAt = 5.0; // between "Studio" (ends 4.8) and "altyazı" (starts 5.1)
    const split = splitClipAndSubtitles([clip], segments, clip.id, splitAt);

    assert.equal(split.clips.length, 2);
    assert.ok(split.newClipId);

    const [leftClip, rightClip] = split.clips;
    assert.equal(leftClip.durationSec, 3.0);
    assert.equal(rightClip.timelineStartSec, 5.0);
    assert.equal(rightClip.sourceStartSec, 3.0);
    assert.equal(rightClip.durationSec, 3.0);

    const leftWords = split.segments.filter((s) => s.clipId === leftClip.id).flatMap((s) => s.words);
    const rightWords = split.segments.filter((s) => s.clipId === rightClip.id).flatMap((s) => s.words);
    assert.deepEqual(
      leftWords.map((w) => w.text),
      ['Merhaba', 'bugün', 'Wero', 'Studio']
    );
    assert.deepEqual(
      rightWords.map((w) => w.text),
      ['altyazı', 'kilidini', 'test', 'ediyoruz']
    );

    // Move right clip forward by 2 seconds (inserting silent gameplay gap)
    const moved = repositionClipAndLockSubtitles(split.clips, split.segments, rightClip.id, 7.0);
    const lockedRightWords = moved.segments
      .filter((s) => s.clipId === rightClip.id)
      .flatMap((s) => s.words);
    const lockedLeftWords = moved.segments
      .filter((s) => s.clipId === leftClip.id)
      .flatMap((s) => s.words);

    assert.equal(lockedLeftWords[0].startSec, 2.2, 'sol klip sabit kalmalı');
    assert.equal(lockedRightWords[0].startSec, 7.1, 'sağ klip yeni başlangıcına (7.0 + 0.1) kilitlenmeli');
  });

  it('kırpılan klip dışındaki kelimeleri güvenli şekilde dışlar ve sınırları korur', () => {
    const { clip, segments } = createFixture();
    const trimmedClip: SpeechClip = { ...clip, sourceStartSec: 1.5, durationSec: 2.5 }; // source [1.5..4.0]
    const locked = lockSubtitlesToSpeechClips(segments, [trimmedClip]);
    const texts = locked.flatMap((s) => s.words.map((w) => w.text));
    assert.ok(!texts.includes('Merhaba'));
    assert.ok(!texts.includes('ediyoruz'));
    assert.ok(texts.includes('Wero'));
    assert.ok(texts.includes('Studio'));
  });

  it('normalizeSubtitlesForFormat uzun satırları kelime zamanını değiştirmeden böler', () => {
    const { segments } = createFixture();
    const origTimestamps = segments.flatMap((s) => s.words.map((w) => [w.text, w.startSec, w.endSec]));
    const norm = normalizeSubtitlesForFormat(segments, '9:16');
    assert.ok(norm.splitCount >= 1);
    const nextTimestamps = norm.subtitles.flatMap((s) => s.words.map((w) => [w.text, w.startSec, w.endSec]));
    assert.deepEqual(nextTimestamps, origTimestamps);
  });
});
