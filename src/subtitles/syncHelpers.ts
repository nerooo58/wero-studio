import { Scene, SceneTiming } from '../types';
import { buildSceneTimings } from '../engine/timeline';
import { createId } from '../presets';
import { SpeechClip, SubtitleSegment, SubtitleWord } from './types';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export interface FlattenedWordRef {
  segmentId: string;
  wordIdx: number;
  clipId?: string;
  word: SubtitleWord;
}

export function flattenSubtitleWords(segments: SubtitleSegment[]): FlattenedWordRef[] {
  const list: FlattenedWordRef[] = [];
  for (const seg of segments) {
    for (let i = 0; i < seg.words.length; i++) {
      list.push({
        segmentId: seg.id,
        wordIdx: i,
        clipId: seg.clipId,
        word: seg.words[i],
      });
    }
  }
  return list;
}

export function formatExactTimestamp(seconds: number): string {
  const s = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const hundredths = Math.floor((s - Math.floor(s)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(
    hundredths
  ).padStart(2, '0')}`;
}

export function formatRulerTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/**
 * Moves all subtitle segments and word timestamps linked to `clipId` by exact `deltaSec`
 * so dragging a speech clip never breaks word-level lip sync.
 */
export function shiftSubtitlesForClip(
  segments: SubtitleSegment[],
  clipId: string,
  deltaSec: number
): SubtitleSegment[] {
  if (Math.abs(deltaSec) < 0.0005) return segments;
  return segments.map((seg) => {
    if (seg.clipId !== clipId) return seg;
    const words = seg.words.map((w) => ({
      ...w,
      startSec: round3(Math.max(0, w.startSec + deltaSec)),
      endSec: round3(Math.max(0.05, w.endSec + deltaSec)),
    }));
    const startSec = round3(Math.max(0, seg.startSec + deltaSec));
    const endSec = round3(Math.max(startSec + 0.1, seg.endSec + deltaSec));
    return {
      ...seg,
      startSec,
      endSec,
      words,
    };
  });
}

/**
 * Splits a SpeechClip at an exact video timeline timestamp and cleanly partitions
 * all linked subtitle segments & word timestamps between the left and right clips.
 */
export function splitClipAndSubtitles(
  clips: SpeechClip[],
  segments: SubtitleSegment[],
  clipId: string,
  splitTimelineSec: number
): { clips: SpeechClip[]; segments: SubtitleSegment[]; newClipId: string | null } {
  const idx = clips.findIndex((c) => c.id === clipId);
  if (idx === -1) return { clips, segments, newClipId: null };

  const clip = clips[idx];
  const minPiece = 0.25;
  const clipEnd = clip.timelineStartSec + clip.durationSec;

  if (splitTimelineSec <= clip.timelineStartSec + minPiece || splitTimelineSec >= clipEnd - minPiece) {
    return { clips, segments, newClipId: null };
  }

  const leftDur = round3(splitTimelineSec - clip.timelineStartSec);
  const rightDur = round3(clipEnd - splitTimelineSec);
  const rightId = createId('clip');

  const leftClip: SpeechClip = {
    ...clip,
    durationSec: leftDur,
  };
  const rightClip: SpeechClip = {
    ...clip,
    id: rightId,
    name: `${clip.name} (2)`,
    timelineStartSec: round3(splitTimelineSec),
    sourceStartSec: round3(clip.sourceStartSec + leftDur),
    durationSec: rightDur,
  };

  const nextClips = [...clips];
  nextClips.splice(idx, 1, leftClip, rightClip);

  const nextSegments: SubtitleSegment[] = [];
  for (const seg of segments) {
    if (seg.clipId !== clipId) {
      nextSegments.push(seg);
      continue;
    }

    const splitSourceSec = round3(clip.sourceStartSec + leftDur);
    const leftWords: SubtitleWord[] = [];
    const rightWords: SubtitleWord[] = [];

    for (const w of seg.words) {
      const mid = (w.startSec + w.endSec) / 2;
      const baseRelStart =
        w.relStartSec !== undefined && Number.isFinite(w.relStartSec)
          ? w.relStartSec
          : round3(Math.max(0, clip.sourceStartSec + (w.startSec - clip.timelineStartSec)));
      const baseRelEnd =
        w.relEndSec !== undefined && Number.isFinite(w.relEndSec)
          ? w.relEndSec
          : round3(Math.max(baseRelStart + 0.04, clip.sourceStartSec + (w.endSec - clip.timelineStartSec)));

      if (mid < splitTimelineSec) {
        const clampedEnd = round3(Math.min(w.endSec, splitTimelineSec));
        leftWords.push({
          ...w,
          endSec: clampedEnd,
          relStartSec: round3(Math.max(0, baseRelStart)),
          relEndSec: round3(Math.max(baseRelStart + 0.03, Math.min(baseRelEnd, splitSourceSec))),
        });
      } else {
        const clampedStart = round3(Math.max(w.startSec, splitTimelineSec));
        const clampedRelStart = round3(Math.max(splitSourceSec, baseRelStart));
        rightWords.push({
          ...w,
          startSec: clampedStart,
          endSec: round3(Math.max(clampedStart + 0.05, w.endSec)),
          relStartSec: clampedRelStart,
          relEndSec: round3(Math.max(clampedRelStart + 0.04, baseRelEnd)),
        });
      }
    }

    if (leftWords.length > 0) {
      nextSegments.push({
        ...seg,
        clipId: leftClip.id,
        startSec: leftWords[0].startSec,
        endSec: Math.max(leftWords[0].startSec + 0.1, leftWords[leftWords.length - 1].endSec),
        relStartSec: leftWords[0].relStartSec ?? seg.relStartSec,
        relEndSec: leftWords[leftWords.length - 1].relEndSec ?? seg.relEndSec,
        words: leftWords,
      });
    }
    if (rightWords.length > 0) {
      nextSegments.push({
        id: createId('sub'),
        clipId: rightClip.id,
        startSec: rightWords[0].startSec,
        endSec: Math.max(rightWords[0].startSec + 0.1, rightWords[rightWords.length - 1].endSec),
        relStartSec: rightWords[0].relStartSec,
        relEndSec: rightWords[rightWords.length - 1].relEndSec,
        words: rightWords,
      });
    }
  }

  nextSegments.sort((a, b) => a.startSec - b.startSec);
  return { clips: nextClips, segments: nextSegments, newClipId: rightId };
}

/**
 * Updates a single word's text, startSec, or endSec while preserving valid bounds on the
 * parent SubtitleSegment.
 */
export function updateSingleSubtitleWord(
  segments: SubtitleSegment[],
  segmentId: string,
  wordIdx: number,
  patch: Partial<SubtitleWord>
): SubtitleSegment[] {
  return segments.map((seg) => {
    if (seg.id !== segmentId) return seg;
    if (wordIdx < 0 || wordIdx >= seg.words.length) return seg;

    const words = seg.words.map((w, idx) => {
      if (idx !== wordIdx) return w;
      const nextText = patch.text !== undefined ? patch.text : w.text;
      const nextStart =
        patch.startSec !== undefined && Number.isFinite(patch.startSec)
          ? round3(Math.max(0, patch.startSec))
          : w.startSec;
      const rawEnd =
        patch.endSec !== undefined && Number.isFinite(patch.endSec) ? patch.endSec : w.endSec;
      const nextEnd = round3(Math.max(nextStart + 0.05, rawEnd));
      return {
        ...w,
        text: nextText,
        startSec: nextStart,
        endSec: nextEnd,
      };
    });

    const minStart = Math.min(...words.map((w) => w.startSec));
    const maxEnd = Math.max(...words.map((w) => w.endSec));
    return {
      ...seg,
      startSec: round3(minStart),
      endSec: round3(Math.max(minStart + 0.1, maxEnd)),
      words,
    };
  });
}

/**
 * Adjusts a single word's duration by `deltaSec` (for quick -0.1s / +0.1s thumb nudges).
 */
export function nudgeWordDuration(
  segments: SubtitleSegment[],
  segmentId: string,
  wordIdx: number,
  deltaSec: number
): SubtitleSegment[] {
  const seg = segments.find((s) => s.id === segmentId);
  const w = seg?.words[wordIdx];
  if (!w) return segments;
  return updateSingleSubtitleWord(segments, segmentId, wordIdx, {
    endSec: round3(Math.max(w.startSec + 0.06, w.endSec + deltaSec)),
  });
}

/**
 * Tap-Sync helper: locks the tapped word's start time to `tapTimeSec`, cleanly closes
 * the preceding word right at `tapTimeSec`, and assigns a sensible provisional duration
 * to the tapped word.
 */
export function stampWordTapTime(
  segments: SubtitleSegment[],
  flatIndex: number,
  tapTimeSec: number
): SubtitleSegment[] {
  const flat = flattenSubtitleWords(segments);
  const target = flat[flatIndex];
  if (!target) return segments;

  const safeTap = round3(Math.max(0, tapTimeSec));
  const prev = flatIndex > 0 ? flat[flatIndex - 1] : null;
  const next = flatIndex < flat.length - 1 ? flat[flatIndex + 1] : null;

  const provisionalEnd =
    next && next.word.startSec > safeTap + 0.08
      ? round3(next.word.startSec)
      : round3(safeTap + Math.max(0.18, Math.min(0.65, target.word.endSec - target.word.startSec)));

  let updated = segments;

  if (prev && safeTap > prev.word.startSec + 0.05) {
    updated = updateSingleSubtitleWord(updated, prev.segmentId, prev.wordIdx, {
      endSec: safeTap,
    });
  }

  updated = updateSingleSubtitleWord(updated, target.segmentId, target.wordIdx, {
    startSec: safeTap,
    endSec: provisionalEnd,
  });

  return updated;
}

/**
 * Removes all subtitle segments belonging to a deleted speech clip.
 */
export function removeSubtitlesForClip(
  segments: SubtitleSegment[],
  clipId: string
): SubtitleSegment[] {
  return segments.filter((seg) => seg.clipId !== clipId);
}

/**
 * Attaches unlinked subtitles that fall inside a clip's time range to that clip.
 */
export function linkExistingSubtitlesToClip(
  segments: SubtitleSegment[],
  clip: SpeechClip
): SubtitleSegment[] {
  const end = clip.timelineStartSec + clip.durationSec;
  return segments.map((seg) => {
    if (seg.clipId) return seg;
    if (seg.endSec >= clip.timelineStartSec && seg.startSec <= end) {
      return { ...seg, clipId: clip.id };
    }
    return seg;
  });
}

/**
 * Replaces ONLY the subtitles for a given clip (or all unlinked subtitles when clipId is undefined)
 * while leaving all other clips' synced subtitles completely untouched.
 */
export function replaceSubtitlesForScope(
  existing: SubtitleSegment[],
  newSegments: SubtitleSegment[],
  clipId?: string
): SubtitleSegment[] {
  if (!clipId) {
    return [...newSegments].sort((a, b) => a.startSec - b.startSec);
  }
  const kept = existing.filter((s) => s.clipId !== clipId);
  return [...kept, ...newSegments].sort((a, b) => a.startSec - b.startSec);
}

function findOwningTiming(
  startSec: number,
  endSec: number,
  timings: SceneTiming[]
): SceneTiming | null {
  if (timings.length === 0) return null;

  const probeStart = Math.max(0, Number.isFinite(startSec) ? startSec : 0);
  const probeEnd = Math.max(probeStart + 0.02, Number.isFinite(endSec) ? endSec : probeStart + 0.02);

  let best: SceneTiming | null = null;
  let bestOverlap = 0;

  for (const t of timings) {
    const overlap = Math.max(0, Math.min(probeEnd, t.end) - Math.max(probeStart, t.start));
    if (overlap > bestOverlap + 0.0005) {
      bestOverlap = overlap;
      best = t;
    }
  }
  if (best) return best;

  for (const t of timings) {
    if (probeStart >= t.start && probeStart < t.end) {
      return t;
    }
  }
  return timings[timings.length - 1];
}

function shiftSegmentByDelta(seg: SubtitleSegment, deltaSec: number): SubtitleSegment {
  if (Math.abs(deltaSec) < 0.0005) return seg;
  const words = seg.words.map((w) => {
    const nextStart = round3(Math.max(0, w.startSec + deltaSec));
    const nextEnd = round3(Math.max(nextStart + 0.05, w.endSec + deltaSec));
    return {
      ...w,
      startSec: nextStart,
      endSec: nextEnd,
    };
  });
  const startSec = round3(Math.max(0, seg.startSec + deltaSec));
  const endSec = round3(Math.max(startSec + 0.08, seg.endSec + deltaSec));
  return {
    ...seg,
    startSec,
    endSec,
    words,
  };
}

/**
 * Keeps speech clips and subtitles locked to their owning scenes whenever scenes are
 * added ahead of existing scenes, moved/reordered, duplicated, deleted, or resized.
 */
export function shiftMediaOnSceneChange(
  prevScenes: Scene[],
  nextScenes: Scene[],
  clips: SpeechClip[],
  segments: SubtitleSegment[]
): { clips: SpeechClip[]; subtitles: SubtitleSegment[] } {
  if (prevScenes.length === 0 || (clips.length === 0 && segments.length === 0)) {
    return { clips, subtitles: segments };
  }

  const prevTimings = buildSceneTimings(prevScenes);
  const nextTimings = buildSceneTimings(nextScenes);

  const unchanged =
    prevTimings.length === nextTimings.length &&
    prevTimings.every(
      (pt, i) =>
        pt.scene.id === nextTimings[i].scene.id &&
        pt.start === nextTimings[i].start &&
        pt.end === nextTimings[i].end
    );
  if (unchanged) {
    return { clips, subtitles: segments };
  }

  const nextBySceneId = new Map<string, SceneTiming>();
  for (const nt of nextTimings) {
    nextBySceneId.set(nt.scene.id, nt);
  }

  const clipDeltaMap = new Map<string, number>();

  const nextClips = clips
    .map((clip) => {
      const ownerPrev = findOwningTiming(
        clip.timelineStartSec,
        clip.timelineStartSec + Math.max(0.1, clip.durationSec),
        prevTimings
      );
      let rawDelta = 0;
      if (ownerPrev) {
        const ownerNext = nextBySceneId.get(ownerPrev.scene.id);
        if (ownerNext) {
          rawDelta = ownerNext.start - ownerPrev.start;
        }
      }

      const nextStart = round3(Math.max(0, clip.timelineStartSec + rawDelta));
      const appliedDelta = round3(nextStart - clip.timelineStartSec);
      clipDeltaMap.set(clip.id, appliedDelta);

      if (Math.abs(appliedDelta) < 0.0005) return clip;
      return {
        ...clip,
        timelineStartSec: nextStart,
      };
    })
    .sort((a, b) => a.timelineStartSec - b.timelineStartSec);

  const nextSubtitles = segments
    .map((seg) => {
      let delta = 0;
      if (seg.clipId && clipDeltaMap.has(seg.clipId)) {
        delta = clipDeltaMap.get(seg.clipId)!;
      } else {
        const ownerPrev = findOwningTiming(
          seg.startSec,
          Math.max(seg.startSec + 0.05, seg.endSec),
          prevTimings
        );
        if (ownerPrev) {
          const ownerNext = nextBySceneId.get(ownerPrev.scene.id);
          if (ownerNext) {
            delta = ownerNext.start - ownerPrev.start;
          }
        }
      }
      return shiftSegmentByDelta(seg, delta);
    })
    .sort((a, b) => a.startSec - b.startSec);

  return { clips: nextClips, subtitles: nextSubtitles };
}

/**
 * Drift-proof subtitle lock: recomputes every linked word & segment timestamp strictly
 * from its parent SpeechClip's real `timelineStartSec` and `sourceStartSec` using the
 * stored source-relative anchor (`relStartSec` / `relEndSec`).
 * Moving a clip, inserting silent gameplay gaps, or trimming can NEVER accumulate drift.
 */
export function lockSubtitlesToSpeechClips(
  segments: SubtitleSegment[],
  clips: SpeechClip[]
): SubtitleSegment[] {
  if (segments.length === 0 || clips.length === 0) return segments;
  const clipById = new Map<string, SpeechClip>();
  for (const c of clips) {
    clipById.set(c.id, c);
  }

  const next: SubtitleSegment[] = [];
  for (const seg of segments) {
    if (!seg.clipId) {
      next.push(seg);
      continue;
    }
    const clip = clipById.get(seg.clipId);
    if (!clip) {
      next.push(seg);
      continue;
    }

    const clipStart = Math.max(0, clip.timelineStartSec);
    const clipEnd = clipStart + Math.max(0.08, clip.durationSec);
    const srcStart = Math.max(0, clip.sourceStartSec);

    const hasRelAnchors = seg.words.some(
      (w) => w.relStartSec !== undefined && Number.isFinite(w.relStartSec)
    );
    if (!hasRelAnchors) {
      // Clamp safely within clip bounds if legacy segment lacks rel anchors
      const clampedStart = round3(Math.max(clipStart, Math.min(clipEnd - 0.05, seg.startSec)));
      const clampedEnd = round3(Math.max(clampedStart + 0.05, Math.min(clipEnd, seg.endSec)));
      next.push({ ...seg, startSec: clampedStart, endSec: clampedEnd });
      continue;
    }

    const lockedWords: SubtitleWord[] = [];
    for (const w of seg.words) {
      const rStart = w.relStartSec ?? (w.startSec - clipStart + srcStart);
      const rEnd = w.relEndSec ?? Math.max(rStart + 0.04, w.endSec - clipStart + srcStart);
      const absStart = round3(clipStart + (rStart - srcStart));
      const absEnd = round3(clipStart + (rEnd - srcStart));
      if (absEnd <= clipStart + 0.005 || absStart >= clipEnd - 0.005) {
        continue;
      }
      const clampedStart = round3(Math.max(clipStart, absStart));
      const clampedEnd = round3(Math.max(clampedStart + 0.04, Math.min(clipEnd, absEnd)));
      lockedWords.push({
        ...w,
        startSec: clampedStart,
        endSec: clampedEnd,
        relStartSec: round3(Math.max(0, rStart)),
        relEndSec: round3(Math.max(0, rEnd)),
      });
    }

    if (lockedWords.length === 0) continue;
    next.push({
      ...seg,
      startSec: lockedWords[0].startSec,
      endSec: Math.max(
        round3(lockedWords[0].startSec + 0.08),
        lockedWords[lockedWords.length - 1].endSec
      ),
      relStartSec: lockedWords[0].relStartSec ?? seg.relStartSec,
      relEndSec: lockedWords[lockedWords.length - 1].relEndSec ?? seg.relEndSec,
      words: lockedWords,
    });
  }

  return next.sort((a, b) => a.startSec - b.startSec);
}

/**
 * Moves a SpeechClip to an exact new `timelineStartSec` and strictly re-anchors all
 * linked subtitles to that clip with zero cumulative rounding drift.
 */
export function repositionClipAndLockSubtitles(
  clips: SpeechClip[],
  segments: SubtitleSegment[],
  clipId: string,
  newTimelineStartSec: number
): { clips: SpeechClip[]; segments: SubtitleSegment[] } {
  const safeStart = round3(Math.max(0, newTimelineStartSec));
  const target = clips.find((c) => c.id === clipId);
  if (!target) return { clips, segments };

  const delta = round3(safeStart - target.timelineStartSec);
  const nextClips = clips.map((c) =>
    c.id === clipId ? { ...c, timelineStartSec: safeStart } : c
  );

  // If linked words already carry relStartSec, lock mathematically; otherwise shift cleanly
  const hasRel = segments.some(
    (s) =>
      s.clipId === clipId &&
      s.words.some((w) => w.relStartSec !== undefined && Number.isFinite(w.relStartSec))
  );
  const nextSegments = hasRel
    ? lockSubtitlesToSpeechClips(segments, nextClips)
    : shiftSubtitlesForClip(segments, clipId, delta);

  return {
    clips: nextClips.sort((a, b) => a.timelineStartSec - b.timelineStartSec),
    segments: nextSegments,
  };
}


