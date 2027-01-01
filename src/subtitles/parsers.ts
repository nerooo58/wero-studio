import { createId } from '../presets';
import { SubtitleSegment, SubtitleWord } from './types';

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function tokenizeWords(text: string): string[] {
  return text
    .replace(/\r/g, ' ')
    .replace(/\n/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function wordWeight(word: string): number {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, '');
  const base = Math.max(2, letters.length);
  const pauseBonus = /[.!?…]$/.test(word) ? 3.2 : /[,;:]$/.test(word) ? 1.6 : 0;
  return base + pauseBonus;
}

/**
 * Distributes timing proportionally across words within [startSec, endSec].
 */
export function distributeWordsInWindow(
  wordsText: string[],
  startSec: number,
  endSec: number
): SubtitleWord[] {
  const cleanWords = wordsText.map((w) => w.trim()).filter(Boolean);
  if (cleanWords.length === 0) return [];

  const safeStart = Math.max(0, Number.isFinite(startSec) ? startSec : 0);
  const safeEnd = Math.max(safeStart + Math.max(0.2, cleanWords.length * 0.08), Number.isFinite(endSec) ? endSec : safeStart + 1);
  const totalSpan = safeEnd - safeStart;

  const weights = cleanWords.map(wordWeight);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || cleanWords.length;

  const words: SubtitleWord[] = [];
  let cursor = safeStart;

  for (let i = 0; i < cleanWords.length; i++) {
    const isLast = i === cleanWords.length - 1;
    const slice = isLast ? safeEnd - cursor : (totalSpan * weights[i]) / totalWeight;
    const wordStart = round3(cursor);
    const wordEnd = round3(isLast ? safeEnd : Math.max(wordStart + 0.05, cursor + slice));
    words.push({
      text: cleanWords[i],
      startSec: wordStart,
      endSec: wordEnd,
    });
    cursor = wordEnd;
  }

  return words;
}

function parseTimestampToSeconds(raw: string): number | null {
  const cleaned = raw.trim().replace(',', '.');
  // Supports HH:MM:SS.mmm or MM:SS.mmm
  const match = cleaned.match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;

  const hasHours = match[1] !== undefined;
  const hours = hasHours ? parseInt(match[1], 10) : 0;
  const minutes = parseInt(match[2], 10);
  const seconds = parseInt(match[3], 10);
  const msRaw = (match[4] ?? '0').padEnd(3, '0').slice(0, 3);
  const ms = parseInt(msRaw, 10);

  if ([hours, minutes, seconds, ms].some((n) => Number.isNaN(n))) return null;
  return round3(hours * 3600 + minutes * 60 + seconds + ms / 1000);
}

function stripSubtitleMarkup(line: string): string {
  return line
    .replace(/<\d{1,2}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?>/g, ' ')
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\{\\[^}]+\}/g, '')
    .trim();
}

/**
 * Parses standard .srt or WebVTT (.vtt) subtitle files into SubtitleSegment[].
 */
export function parseSrtOrVtt(rawText: string): SubtitleSegment[] {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized.split(/\n{2,}/);
  const segments: SubtitleSegment[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;

    // Skip VTT header/metadata blocks
    const firstUpper = lines[0].toUpperCase();
    if (
      firstUpper.startsWith('WEBVTT') ||
      firstUpper.startsWith('NOTE') ||
      firstUpper.startsWith('STYLE') ||
      firstUpper.startsWith('REGION')
    ) {
      continue;
    }

    const timingLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingLineIdx === -1) continue;

    const timingLine = lines[timingLineIdx];
    const arrowParts = timingLine.split('-->');
    if (arrowParts.length < 2) continue;

    const startRaw = arrowParts[0].trim();
    // Strip WebVTT cue settings (e.g. "align:start position:0%") after end time
    const endRaw = arrowParts[1].trim().split(/\s+/)[0];

    const startSec = parseTimestampToSeconds(startRaw);
    const endSec = parseTimestampToSeconds(endRaw);
    if (startSec === null || endSec === null) continue;

    const safeStart = Math.max(0, startSec);
    const safeEnd = Math.max(safeStart + 0.2, endSec);

    const cueLines = lines.slice(timingLineIdx + 1).map(stripSubtitleMarkup).filter(Boolean);
    const wordsText = tokenizeWords(cueLines.join(' '));
    if (wordsText.length === 0) continue;

    const words = distributeWordsInWindow(wordsText, safeStart, safeEnd);
    segments.push({
      id: createId('sub'),
      startSec: round3(safeStart),
      endSec: round3(safeEnd),
      words,
    });
  }

  return segments.sort((a, b) => a.startSec - b.startSec);
}

/**
 * Generates proportional timed SubtitleSegment[] from plain Turkish/multi-language text
 * across totalDurationSec (100% offline, zero API key required).
 */
export function generateTimedSubtitlesFromText(
  rawText: string,
  totalDurationSec: number,
  maxWordsPerSegment = 7
): SubtitleSegment[] {
  const cleaned = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!cleaned) return [];

  const duration = Math.max(2, Number.isFinite(totalDurationSec) ? totalDurationSec : 12);
  const safeMaxWords = Math.max(3, Math.min(12, maxWordsPerSegment));

  // First split by explicit newlines and sentence punctuation
  const rawClauses = cleaned
    .split(/\n+|(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const phrases: string[][] = [];
  for (const clause of rawClauses) {
    const words = tokenizeWords(clause);
    if (words.length === 0) continue;
    if (words.length <= safeMaxWords) {
      phrases.push(words);
    } else {
      for (let i = 0; i < words.length; i += safeMaxWords) {
        phrases.push(words.slice(i, i + safeMaxWords));
      }
    }
  }

  if (phrases.length === 0) return [];

  const leadPad = Math.min(0.15, duration * 0.02);
  const tailPad = Math.min(0.15, duration * 0.02);
  const usableSpan = Math.max(1, duration - leadPad - tailPad);

  const phraseWeights = phrases.map((words) =>
    words.reduce((sum, w) => sum + wordWeight(w), 0)
  );
  const totalWeight = phraseWeights.reduce((acc, w) => acc + w, 0) || phrases.length;

  const segments: SubtitleSegment[] = [];
  let cursor = leadPad;

  for (let i = 0; i < phrases.length; i++) {
    const isLast = i === phrases.length - 1;
    const span = isLast
      ? leadPad + usableSpan - cursor
      : (usableSpan * phraseWeights[i]) / totalWeight;
    const segStart = round3(cursor);
    const segEnd = round3(isLast ? leadPad + usableSpan : Math.max(segStart + 0.35, cursor + span));
    const words = distributeWordsInWindow(phrases[i], segStart, segEnd);

    segments.push({
      id: createId('sub'),
      startSec: segStart,
      endSec: segEnd,
      words,
    });

    cursor = segEnd;
  }

  return segments;
}

export function rebalanceSegmentWords(
  segment: SubtitleSegment,
  newText: string,
  startSec: number,
  endSec: number
): SubtitleSegment {
  const safeStart = Math.max(0, round3(startSec));
  const safeEnd = Math.max(round3(safeStart + 0.2), round3(endSec));
  const tokens = tokenizeWords(newText);
  const safeTokens = tokens.length > 0 ? tokens : segment.words.map((w) => w.text);
  return {
    ...segment,
    startSec: safeStart,
    endSec: safeEnd,
    words: distributeWordsInWindow(safeTokens, safeStart, safeEnd),
  };
}

export function formatSubtitleTimestamp(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

export type SrtExportableItem =
  | SubtitleSegment
  | {
      start: number;
      end: number;
      text: string;
    };

function formatSrtTimestamp(seconds: number): string {
  const totalMs = Math.max(0, Math.round((Number.isFinite(seconds) ? seconds : 0) * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  return `${String(hrs).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Converts subtitle items (SubtitleSegment[] or { start, end, text }[]) into standard .srt format.
 */
export function formatSubtitlesToSrt(
  subtitles: SrtExportableItem[],
  offsetSec = 0
): string {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return '';
  const safeOffset = Number.isFinite(offsetSec) ? offsetSec : 0;

  const blocks: string[] = [];
  let cueIndex = 1;

  for (const item of subtitles) {
    const rawStart = 'startSec' in item ? item.startSec : item.start;
    const rawEnd = 'endSec' in item ? item.endSec : item.end;
    const rawText =
      'words' in item
        ? item.words
            .map((w) => w.text)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
        : (item.text ?? '').replace(/\r\n/g, '\n').trim();

    if (!rawText) continue;

    const start = Math.max(0, (Number.isFinite(rawStart) ? rawStart : 0) + safeOffset);
    const end = Math.max(start + 0.05, (Number.isFinite(rawEnd) ? rawEnd : start + 1) + safeOffset);

    blocks.push(
      `${cueIndex}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${rawText}`
    );
    cueIndex += 1;
  }

  return blocks.join('\n\n');
}
