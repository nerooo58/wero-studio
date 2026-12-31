import { createId } from '../presets';
import {
  sanitizeSubtitleSegments,
  transcribeWithGroqWhisper,
} from '../subtitles/groqTranscriber';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, OutputLanguage, SceneType, VideoFormat } from '../types';
import {
  AgentSessionContext,
  MultimodalFrame,
  computeSafeVideoAudioEnergy,
  createThrottledCallback,
  extractFramesAtTimestamps,
  extractJsonObjectLoose,
  extractSafeVideoSpeechSummary,
  extractVideoTimelineFrames,
  formatProviderError,
  formatSecTimestamp,
  getRotatedHealthyCredentials,
  getSessionDisabledKeyNotes,
  invokeAgentLLM,
  isKeyExhaustedInSession,
  markKeyExhaustedIfFatal,
  markKeyWorkingInSession,
  renderImageUrlToJpegBase64,
  resolveAudioDurationSafe,
  round3,
  throwIfAborted,
  yieldWithPaint,
} from './agentProviders';
import {
  buildCompactCatalogPromptBlock,
  buildLiveCatalogPromptBlock,
  buildUltraCompactCatalogPromptBlock,
  getTemplateMultiFieldSchema,
} from './catalogSummary';
import { pushDiagnosticLog } from '../diagnostics/crashLogger';
import { sanitizeForbiddenWords } from './localCopywriter';
import {
  containsMediaFilenameLeak,
  isPromptCommandOrLeak,
  sanitizeMediaFilenameLeak,
} from './promptLeakSanitizer';
import {
  applyMinorInPlacePolishes,
  auditAssembledProjectPlan,
  extractPromptKeyPhrase,
  isIssueCriticalBlocking,
  isRawCameraFileName,
  isSuspiciousBoilerplateText,
  mergeDesignerScenePatches,
  scoreDirectorPlan,
} from './planValidator';
import { formatPromptRulebookForAgent } from './promptRulebook';
import { AGENT_CONTRACTS, formatRulePriorityForPrompt } from './rulePriority';
import { formatSceneEvidenceGraphForAgent } from './sceneEvidenceGraph';
import {
  buildAgentCredentialPool,
  getAgentSourceShortName,
} from './settings';
import {
  buildMediaFingerprint,
  flushAnalysisCachePersist,
  getCachedTranscript,
  getCachedVisionTag,
  setCachedTranscript,
  setCachedVisionTag,
} from './analysisCache';
import {
  AgentConfigsMap,
  ApiPoolKeyEntry,
  AudioTranscriptEntry,
  DIRECTOR_VIDEO_STYLES,
  DirectorDesignerPatchRaw,
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorProvider,
  DirectorVideoStyle,
  EditingIntentSpec,
  MediaContentCard,
  PromptRulebook,
  QAAuditIssue,
  QAAuditReport,
  SceneEvidenceGraph,
  SpeechPauseMarker,
  VideoFallbackDetail,
  VirtualVideoClip,
} from './types';

const VISION_JUNK_VALUES = new Set([
  'undefined',
  'null',
  'n/a',
  'na',
  'none',
  'tbd',
  'lorem',
  'lorem ipsum',
  'bilinmiyor',
  'yok',
  '-',
  '—',
]);

// =========================================================================
// v1.0.79: Single-Group 6-Frame Vision Cap, 30s Stage 02 Hard Timeout & Logs
// =========================================================================

export const VISION_GROUP_TIMEOUT_MS = 25_000;
export const STAGE_02_HARD_TIMEOUT_MS = 30_000;
export const MAX_LONG_VIDEO_VISION_FRAMES = 6;

function logStage02(
  level: 'INFO' | 'WARN' | 'ERROR',
  step: string,
  durationMs: number,
  extra?: string
): void {
  const detail = extra ? `${step} (${durationMs}ms) ${extra}` : `${step} (${durationMs}ms)`;
  pushDiagnosticLog(level, 'Stage02', detail);
}

/**
 * Evenly samples at most `maxCount` representative items so Stage 02 runs in 1 safe Vision
 * group (max 6 representative frames, 1/1) on Android / low-RAM devices.
 */
export function selectEvenlySampledItems<T>(items: T[], maxCount = MAX_LONG_VIDEO_VISION_FRAMES): T[] {
  if (!Array.isArray(items) || items.length <= maxCount) return items;
  if (maxCount <= 0) return [];
  if (maxCount === 1) return [items[0]];
  const out: T[] = [];
  const step = (items.length - 1) / (maxCount - 1);
  const seen = new Set<number>();
  for (let i = 0; i < maxCount; i += 1) {
    const idx = Math.min(items.length - 1, Math.round(i * step));
    if (!seen.has(idx)) {
      seen.add(idx);
      out.push(items[idx]);
    }
  }
  return out;
}

/**
 * Hard cap across ALL of Stage 02 (default 30s). If exceeded, aborts the child signal
 * and returns `fallbackValue` so Stage 03 proceeds cleanly with available labels.
 */
export async function runStage02WithHardTimeout<T>(params: {
  timeoutMs?: number;
  parentSignal?: AbortSignal;
  task: (signal: AbortSignal) => Promise<T>;
  onTimeoutFallback: () => T;
}): Promise<{ value: T; timedOut: boolean; durationMs: number }> {
  const timeoutMs = params.timeoutMs ?? STAGE_02_HARD_TIMEOUT_MS;
  const startMs = Date.now();
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (params.parentSignal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }
  params.parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error(`Stage 02 süre sınırı aşıldı (${Math.round(timeoutMs / 1000)} sn)`));
    }, Math.max(10, timeoutMs));
  });

  try {
    const value = await Promise.race([params.task(controller.signal), timeoutPromise]);
    const durationMs = Date.now() - startMs;
    if (timedOut) {
      logStage02('WARN', 'stage_02_done', durationMs, 'hard_timeout_fallback');
      return { value: params.onTimeoutFallback(), timedOut: true, durationMs };
    }
    logStage02('INFO', 'stage_02_done', durationMs, 'ok');
    return { value, timedOut: false, durationMs };
  } catch (err) {
    const durationMs = Date.now() - startMs;
    if (params.parentSignal?.aborted) {
      throw err instanceof Error ? err : new Error('İşlem iptal edildi.');
    }
    logStage02(
      'WARN',
      'stage_02_done',
      durationMs,
      timedOut
        ? 'hard_timeout_fallback'
        : `error_fallback: ${err instanceof Error ? err.message : String(err)}`
    );
    return { value: params.onTimeoutFallback(), timedOut, durationMs };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    params.parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Runs a single Vision batch with double protection: AbortController + setTimeout + Promise.race,
 * logging duration in ms to the diagnostic ring buffer under `[Stage02]`.
 */
export async function runVisionGroupWithTimeout<T>(params: {
  groupLabel: string;
  timeoutMs?: number;
  parentSignal?: AbortSignal;
  task: (signal: AbortSignal) => Promise<T>;
}): Promise<{ ok: true; value: T; durationMs: number } | { ok: false; timedOut: boolean; error: unknown; durationMs: number }> {
  const timeoutMs = params.timeoutMs ?? VISION_GROUP_TIMEOUT_MS;
  const startMs = Date.now();
  const controller = new AbortController();
  let timedOut = false;

  const onParentAbort = () => controller.abort();
  if (params.parentSignal?.aborted) {
    return {
      ok: false,
      timedOut: false,
      error: new Error('İşlem iptal edildi.'),
      durationMs: 0,
    };
  }
  params.parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  logStage02('INFO', 'vision_fetch_start', 0, params.groupLabel);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
      reject(new Error(`Vision grubu zaman aşımına uğradı (${Math.round(timeoutMs / 1000)} sn)`));
    }, Math.max(10, timeoutMs));
  });

  try {
    const value = await Promise.race([params.task(controller.signal), timeoutPromise]);
    const durationMs = Date.now() - startMs;
    if (timedOut) {
      logStage02('WARN', 'vision_fetch_end', durationMs, `${params.groupLabel} timeout`);
      return {
        ok: false,
        timedOut: true,
        error: new Error(`Vision grubu zaman aşımına uğradı (${Math.round(timeoutMs / 1000)} sn)`),
        durationMs,
      };
    }
    logStage02('INFO', 'vision_fetch_end', durationMs, `${params.groupLabel} ok`);
    return { ok: true, value, durationMs };
  } catch (error) {
    const durationMs = Date.now() - startMs;
    if (params.parentSignal?.aborted) {
      return { ok: false, timedOut: false, error, durationMs };
    }
    logStage02(
      'WARN',
      'vision_fetch_end',
      durationMs,
      `${params.groupLabel} ${timedOut ? 'timeout' : 'error'}: ${error instanceof Error ? error.message : String(error)}`
    );
    return { ok: false, timedOut, error, durationMs };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    params.parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

function getSafeVisualFallbackSummary(kind: 'video' | 'image', tag?: string): string {
  const cleanTag = tag && !containsMediaFilenameLeak(tag) ? tag.trim() : '';
  if (cleanTag) {
    return kind === 'video' ? `${cleanTag} sahnesi` : `${cleanTag} görseli`;
  }
  return kind === 'video' ? 'Videodan öne çıkan kesit' : 'Görsel içerik detayı';
}

function compactDisplayText(raw: string, maxLen: number): string {
  const s = raw.replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  const sliced = s.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxLen * 0.45) ? sliced.slice(0, lastSpace) : sliced;
  return cut.replace(/[.,;:\-–—]+$/g, '').trim();
}

function sanitizeVisionField(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const cleaned = compactDisplayText(raw, maxLen);
  if (!cleaned) return '';
  if (VISION_JUNK_VALUES.has(cleaned.toLocaleLowerCase('tr-TR'))) return '';
  return cleaned;
}

function detectSpeechPauseMarkers(segments: SubtitleSegment[]): SpeechPauseMarker[] {
  const words = segments.flatMap((s) => s.words).sort((a, b) => a.startSec - b.startSec);
  if (words.length < 2) return [];
  const markers: SpeechPauseMarker[] = [];

  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1];
    const curr = words[i];
    const gap = round3(curr.startSec - prev.endSec);
    const endsSentence = /[.!?…]$/.test(prev.text);

    if (gap >= 0.45 || (endsSentence && gap >= 0.3)) {
      const kind: SpeechPauseMarker['kind'] =
        gap >= 1.35 || (endsSentence && gap >= 0.85)
          ? 'topic_break'
          : gap >= 0.72
            ? 'pause'
            : 'breath';
      const contextBefore = words
        .slice(Math.max(0, i - 4), i)
        .map((w) => w.text)
        .join(' ');
      const contextAfter = words
        .slice(i, Math.min(words.length, i + 4))
        .map((w) => w.text)
        .join(' ');
      markers.push({
        startSec: round3(prev.endSec),
        endSec: round3(curr.startSec),
        durationSec: Math.max(0.1, gap),
        kind,
        contextBefore,
        contextAfter,
      });
    }
  }
  return markers.slice(0, 32);
}

function inferVisualKindHintFromTag(text: string): 'action' | 'static_screen' | 'balanced' {
  const lower = text.toLocaleLowerCase('tr-TR');
  if (/(menü|lobi|arayüz|ekran|kod|geliş|yapay|ai|tablo|ayar|belge|studio|ui|menu|lobby)/.test(lower)) {
    return 'static_screen';
  }
  if (/(oynanış|gameplay|bomba|patla|aksiyon|tepki|komik|gül|kazan|final|boss|savaş|koş)/.test(lower)) {
    return 'action';
  }
  return 'balanced';
}

/**
 * Splits long multi-topic narration files ONLY at genuine topic/sentence pauses
 * (>= 0.72s after sentence end, or >= 1.15s clear silence) when each resulting chunk
 * holds >= 5.5s & >= 8 words so continuous same-topic speech stays unbroken.
 * Re-binds word clipIds while keeping exact source-relative `relStartSec`/`relEndSec`!
 */
export function splitAudioTranscriptsIntoTopicClips(params: {
  transcripts: AudioTranscriptEntry[];
  speechClips: SpeechClip[];
  allSubtitles: SubtitleSegment[];
  isFastTempo?: boolean;
}): {
  transcripts: AudioTranscriptEntry[];
  speechClips: SpeechClip[];
  allSubtitles: SubtitleSegment[];
  splitCount: number;
} {
  const { transcripts, speechClips, allSubtitles, isFastTempo } = params;
  if (speechClips.length === 0 || allSubtitles.length === 0) {
    return { transcripts, speechClips, allSubtitles, splitCount: 0 };
  }

  const nextClips: SpeechClip[] = [];
  const nextTranscripts: AudioTranscriptEntry[] = [];
  const nextSubtitles: SubtitleSegment[] = [];
  let splitCount = 0;

  const minSilenceSec = isFastTempo ? 1.85 : 0.72;
  const minChunkDurSec = 5.5;
  const minChunkWords = 8;

  for (const clip of speechClips) {
    const segsForClip = allSubtitles
      .filter((s) => s.clipId === clip.id)
      .sort((a, b) => a.startSec - b.startSec);
    const tr = transcripts.find((t) => t.clipId === clip.id);

    // Never split short clips (< 13s) or clips without segments
    if (clip.durationSec < 13 || segsForClip.length < 3) {
      nextClips.push(clip);
      if (tr) nextTranscripts.push(tr);
      nextSubtitles.push(...segsForClip);
      continue;
    }

    // Collect candidate cut source offsets at real pauses between segments
    const splitPointsSourceSec: number[] = [];
    let lastCutSrc = clip.sourceStartSec;

    for (let i = 1; i < segsForClip.length; i++) {
      const prevSeg = segsForClip[i - 1];
      const currSeg = segsForClip[i];
      const prevEndSrc =
        prevSeg.relEndSec ??
        round3(clip.sourceStartSec + (prevSeg.endSec - clip.timelineStartSec));
      const currStartSrc =
        currSeg.relStartSec ??
        round3(clip.sourceStartSec + (currSeg.startSec - clip.timelineStartSec));
      const gap = currStartSrc - prevEndSrc;
      const lastWordText = prevSeg.words[prevSeg.words.length - 1]?.text ?? '';
      const endsSentence = /[.!?…]$/.test(lastWordText);

      const qualifies = gap >= 1.15 || (endsSentence && gap >= minSilenceSec);
      if (!qualifies) continue;

      const candidateCut = round3(prevEndSrc + gap * 0.45);
      const chunkWordsCount = segsForClip
        .filter((s) => {
          const st = s.relStartSec ?? round3(clip.sourceStartSec + (s.startSec - clip.timelineStartSec));
          return st >= lastCutSrc - 0.05 && st < candidateCut;
        })
        .reduce((sum, s) => sum + s.words.length, 0);

      const remainingDur = clip.sourceStartSec + clip.durationSec - candidateCut;
      if (
        candidateCut - lastCutSrc >= minChunkDurSec &&
        remainingDur >= minChunkDurSec &&
        chunkWordsCount >= minChunkWords
      ) {
        splitPointsSourceSec.push(candidateCut);
        lastCutSrc = candidateCut;
      }
    }

    if (splitPointsSourceSec.length === 0) {
      nextClips.push(clip);
      if (tr) nextTranscripts.push(tr);
      nextSubtitles.push(...segsForClip);
      continue;
    }

    // Limit splits to max 5 coherent topic sections per long file
    const cuts = splitPointsSourceSec.slice(0, 4);
    const clipEndSrc = round3(clip.sourceStartSec + clip.durationSec);
    const ranges: Array<{ startSrc: number; endSrc: number }> = [];
    let prevSrc = clip.sourceStartSec;
    for (const c of cuts) {
      ranges.push({ startSrc: round3(prevSrc), endSrc: c });
      prevSrc = c;
    }
    ranges.push({ startSrc: round3(prevSrc), endSrc: clipEndSrc });

    let timelineShiftCursor = clip.timelineStartSec;
    for (let ri = 0; ri < ranges.length; ri++) {
      const r = ranges[ri];
      const partDur = round3(Math.max(0.5, r.endSrc - r.startSrc));
      const partClipId = ri === 0 ? clip.id : createId('clip');
      const partStartTimeline = round3(timelineShiftCursor);
      timelineShiftCursor = round3(partStartTimeline + partDur);

      const partSegs = segsForClip
        .filter((s) => {
          const sSrc =
            s.relStartSec ?? round3(clip.sourceStartSec + (s.startSec - clip.timelineStartSec));
          return sSrc >= r.startSrc - 0.04 && (ri === ranges.length - 1 || sSrc < r.endSrc - 0.02);
        })
        .map((s) => ({
          ...s,
          clipId: partClipId,
        }));

      const partFullText = partSegs
        .map((s) => s.words.map((w) => w.text).join(' '))
        .join(' ')
        .trim();
      const partWordCount = partSegs.reduce((sum, s) => sum + s.words.length, 0);

      nextClips.push({
        ...clip,
        id: partClipId,
        name: ranges.length > 1 ? `${clip.name} (${ri + 1}/${ranges.length})` : clip.name,
        timelineStartSec: partStartTimeline,
        sourceStartSec: r.startSrc,
        durationSec: partDur,
      });

      if (tr) {
        nextTranscripts.push({
          ...tr,
          clipId: partClipId,
          displayName: ranges.length > 1 ? `${tr.displayName} (${ri + 1}/${ranges.length})` : tr.displayName,
          timelineStartSec: partStartTimeline,
          durationSec: partDur,
          segments: partSegs,
          fullText: partFullText || tr.fullText,
          wordCount: partWordCount,
          pauses: detectSpeechPauseMarkers(partSegs),
        });
      }
      nextSubtitles.push(...partSegs);
    }
    splitCount += ranges.length - 1;
  }

  return {
    transcripts: nextTranscripts,
    speechClips: nextClips,
    allSubtitles: nextSubtitles,
    splitCount,
  };
}

// ===== AGENT 1: Ses Çözümleyici (Groq Whisper) =====

export interface TranscriberAgentResult {
  transcripts: AudioTranscriptEntry[];
  speechClips: SpeechClip[];
  allSubtitles: SubtitleSegment[];
  summaryText: string;
  skipped?: boolean;
  borrowedNote?: string;
  note?: string;
  cacheHits?: number;
  cachedLabels?: string[];
  failedCount?: number;
}

function isRetryableGroqWhisperError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  if (msg.includes('iptal edildi')) return false;
  if (msg.includes('medya dosyası okunamadı') || msg.includes('ses parçası sunucu boyut sınırını')) {
    return false;
  }
  // Retry across all other healthy Groq keys in the pool on any key/rate/server/model error
  return true;
}

export async function runTranscriberAgent(params: {
  audioItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  apiPool?: ApiPoolKeyEntry[];
  format?: VideoFormat;
  outputLanguage?: OutputLanguage;
  rulebook?: PromptRulebook;
  existingSubtitles?: SubtitleSegment[];
  cachedTranscripts?: Map<string, AudioTranscriptEntry>;
  session?: AgentSessionContext;
  signal?: AbortSignal;
  onItemProgress?: (info: {
    index: number;
    total: number;
    displayName: string;
    detail: string;
    fraction: number;
  }) => void;
}): Promise<TranscriberAgentResult> {
  const transcripts: AudioTranscriptEntry[] = [];
  const speechClips: SpeechClip[] = [];
  const allSubtitles: SubtitleSegment[] = [];

  if (params.audioItems.length === 0) {
    return {
      transcripts,
      speechClips,
      allSubtitles,
      summaryText: 'Ayrı konuşma ses dosyası eklenmedi.',
    };
  }

  // Word-level timestamps strictly use Groq Whisper — never try Gemini keys on Whisper!
  const groqPool = buildAgentCredentialPool(
    'transcriber',
    params.configs,
    false,
    params.legacyKeys,
    params.apiPool
  );

  // Helper to preserve all uploaded audio clips on the timeline even when transcription is skipped
  const buildUntranscribedSpeechClips = async (
    startIdx: number,
    initialCursor: number
  ): Promise<{ clips: SpeechClip[]; totalSec: number }> => {
    const out: SpeechClip[] = [];
    let cursor = initialCursor;
    for (let j = startIdx; j < params.audioItems.length; j++) {
      throwIfAborted(params.signal);
      const item = params.audioItems[j];
      const meta = params.mediaNotes[item.id];
      const dispName = meta?.displayName?.trim() || item.name;
      const durationSec = round3(await resolveAudioDurationSafe(item));
      const clipStart = round3(cursor);
      out.push({
        id: createId('clip'),
        mediaId: item.id,
        name: dispName,
        timelineStartSec: clipStart,
        sourceStartSec: 0,
        durationSec,
        sourceDurationSec: durationSec,
        volume: 1,
        muted: false,
      });
      cursor = round3(clipStart + durationSec);
    }
    return { clips: out, totalSec: cursor };
  };

  if (groqPool.length === 0) {
    const { clips, totalSec } = await buildUntranscribedSpeechClips(0, 0);
    const preservedSubs = params.existingSubtitles ?? [];
    const note =
      'Uygun Groq anahtarı bulunamadı; ses dosyaları korundu, altyazı adımı atlandı.';
    return {
      transcripts: [],
      speechClips: clips,
      allSubtitles: preservedSubs,
      summaryText: `${clips.length} ses korundu (${round3(totalSec)} sn), altyazı atlandı`,
      skipped: true,
      note,
    };
  }

  // Precompute durations & timeline offsets sequentially (memory-safe, deterministic order)
  const preparedItems: Array<{
    index: number;
    item: MediaItem;
    dispName: string;
    note?: string;
    durationSec: number;
    cacheKey: string;
    fingerprint: string;
    clipId: string;
    clipStart: number;
  }> = [];

  let timelineCursor = 0;
  for (let i = 0; i < params.audioItems.length; i++) {
    throwIfAborted(params.signal);
    const item = params.audioItems[i];
    const meta = params.mediaNotes[item.id];
    const dispName = meta?.displayName?.trim() || item.name;
    const durationSec = round3(await resolveAudioDurationSafe(item));
    const clipStart = round3(timelineCursor);
    const fingerprint = buildMediaFingerprint(item, durationSec);
    preparedItems.push({
      index: i,
      item,
      dispName,
      note: meta?.note,
      durationSec,
      cacheKey: `${item.id}:${durationSec}:${item.size}`,
      fingerprint,
      clipId: createId('clip'),
      clipStart,
    });
    timelineCursor = round3(clipStart + durationSec);
  }

  const perItemResults = new Array<{
    entry: AudioTranscriptEntry | null;
    segments: SubtitleSegment[];
    ok: boolean;
    fromCache?: boolean;
    failReason?: string;
    borrowedNote?: string;
  }>(preparedItems.length);

  let completedCount = 0;
  const maxWordsPerSeg = params.format === '9:16' ? 4 : 6;
  const maxCharsPerSeg = params.format === '9:16' ? 26 : 40;
  const domainTerms = params.rulebook?.domainTerms ?? [];

  const processSingleAudio = async (job: (typeof preparedItems)[number]) => {
    throwIfAborted(params.signal);
    const cached =
      params.cachedTranscripts?.get(job.cacheKey) ??
      getCachedTranscript(job.fingerprint, job.item.id);

    let segments: SubtitleSegment[] = [];
    let transcribedOk = false;
    let itemBorrowedNote: string | undefined;
    let itemFailReason = '';
    let fromCache = false;

    if (cached && cached.segments.length > 0) {
      fromCache = true;
      segments = cached.segments.map((seg) => {
        const relStart =
          typeof seg.relStartSec === 'number' && Number.isFinite(seg.relStartSec)
            ? Math.max(0, seg.relStartSec)
            : Math.max(0, seg.startSec - cached.timelineStartSec);
        const relEnd =
          typeof seg.relEndSec === 'number' && Number.isFinite(seg.relEndSec)
            ? Math.max(relStart + 0.08, seg.relEndSec)
            : Math.max(relStart + 0.08, seg.endSec - cached.timelineStartSec);
        return {
          ...seg,
          id: createId('sub'),
          mediaId: job.item.id,
          clipId: job.clipId,
          relStartSec: round3(relStart),
          relEndSec: round3(relEnd),
          startSec: round3(job.clipStart + relStart),
          endSec: round3(job.clipStart + relEnd),
          words: seg.words.map((w) => {
            const wRelStart =
              typeof w.relStartSec === 'number' && Number.isFinite(w.relStartSec)
                ? Math.max(0, w.relStartSec)
                : Math.max(0, w.startSec - cached.timelineStartSec);
            const wRelEnd =
              typeof w.relEndSec === 'number' && Number.isFinite(w.relEndSec)
                ? Math.max(wRelStart + 0.04, w.relEndSec)
                : Math.max(wRelStart + 0.04, w.endSec - cached.timelineStartSec);
            return {
              ...w,
              relStartSec: round3(wRelStart),
              relEndSec: round3(wRelEnd),
              startSec: round3(job.clipStart + wRelStart),
              endSec: round3(job.clipStart + wRelEnd),
            };
          }),
        };
      });
      transcribedOk = true;
      params.session?.usageTracker?.recordCacheHit(1);
      params.session?.usageTracker?.recordGroqCachedAudioSec(job.durationSec);
    } else {
      // Rotate across ALL healthy Groq keys in the pool (zero sleeping, max 1 attempt per key)
      const attemptOrder = getRotatedHealthyCredentials(
        groqPool,
        params.session,
        `transcriber:${job.index}`
      );
      const customNote = job.note?.trim() || '';
      const isEnSpeech = params.outputLanguage === 'en';
      const vocabPrompt = [
        isEnSpeech
          ? 'English spoken commentary and narration. Preserve punctuation, product/game names, and technical terms accurately.'
          : 'Türkçe konuşma ve video anlatımı. Noktalama işaretleri, oyun/proje isimleri ve teknik terimler doğru yazılsın.',
        domainTerms.length > 0
          ? isEnSpeech
            ? `Special terms: ${domainTerms.join(', ')}.`
            : `Özel terimler: ${domainTerms.join(', ')}.`
          : '',
        customNote
          ? isEnSpeech
            ? `Topic note: ${customNote.slice(0, 120)}.`
            : `Konu notu: ${customNote.slice(0, 120)}.`
          : '',
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 460);

      for (const cred of attemptOrder) {
        if (isKeyExhaustedInSession(params.session, 'groq', cred.apiKey)) continue;
        throwIfAborted(params.signal);
        const keyLabel = cred.label || getAgentSourceShortName(cred.sourceAgentId);
        markKeyWorkingInSession(params.session, 'groq', cred.apiKey, true);
        try {
          segments = await transcribeWithGroqWhisper({
            apiKey: cred.apiKey,
            mediaId: job.item.id,
            mediaUrl: job.item.url,
            fileName: job.item.name,
            language: isEnSpeech ? 'en' : 'tr',
            prompt: vocabPrompt,
            clipId: job.clipId,
            timelineOffsetSec: job.clipStart,
            maxWordsPerSegment: maxWordsPerSeg,
            maxCharsPerSegment: maxCharsPerSeg,
            signal: params.signal,
            onProgress: ({ chunkIndex, totalChunks }) => {
              if (totalChunks > 1) {
                params.onItemProgress?.({
                  index: Math.min(preparedItems.length, completedCount + 1),
                  total: preparedItems.length,
                  displayName: job.dispName,
                  detail: `${job.dispName} · parça ${chunkIndex}/${totalChunks} (${keyLabel})`,
                  fraction:
                    (completedCount + (chunkIndex - 1) / totalChunks) /
                    Math.max(1, preparedItems.length),
                });
              }
            },
          });

          markKeyWorkingInSession(params.session, 'groq', cred.apiKey, false);
          if (cred.isFallbackKey) {
            itemBorrowedNote = `Yedek Groq anahtarı kullanıldı: ${keyLabel}`;
          }
          params.session?.usageTracker?.recordGroqAudioSec(job.durationSec);
          transcribedOk = true;
          break;
        } catch (err) {
          if (params.signal?.aborted) {
            markKeyWorkingInSession(params.session, 'groq', cred.apiKey, false);
            throw new Error('İşlem iptal edildi.');
          }
          const marked = markKeyExhaustedIfFatal(params.session, 'groq', cred.apiKey, err, {
            keyId: cred.keyId,
            label: keyLabel,
          });
          if (!marked) {
            markKeyWorkingInSession(params.session, 'groq', cred.apiKey, false);
          }
          itemFailReason = formatProviderError('groq', err, 'transcriber');
          if (!isRetryableGroqWhisperError(err)) {
            break;
          }
        }
      }
    }

    if (transcribedOk) {
      const sanitized = sanitizeSubtitleSegments(segments);
      const fullText = sanitized
        .map((s) => s.words.map((w) => w.text).join(' '))
        .join(' ')
        .trim();
      const wordCount = sanitized.reduce((sum, s) => sum + s.words.length, 0);
      const pauses = detectSpeechPauseMarkers(sanitized);

      const entry: AudioTranscriptEntry = {
        mediaId: job.item.id,
        fileName: job.item.name,
        displayName: job.dispName,
        note: job.note,
        clipId: job.clipId,
        timelineStartSec: job.clipStart,
        durationSec: job.durationSec,
        segments: sanitized,
        fullText,
        wordCount,
        pauses,
      };
      params.cachedTranscripts?.set(job.cacheKey, entry);
      if (!fromCache) {
        setCachedTranscript(job.fingerprint, entry);
      }
      perItemResults[job.index] = {
        entry,
        segments: sanitized,
        ok: true,
        fromCache,
        borrowedNote: itemBorrowedNote,
      };
    } else {
      perItemResults[job.index] = {
        entry: null,
        segments: [],
        ok: false,
        failReason: itemFailReason,
      };
    }

    completedCount += 1;
    params.onItemProgress?.({
      index: completedCount,
      total: preparedItems.length,
      displayName: job.dispName,
      detail: cached ? `${job.dispName} (önbellekten alındı)` : `${job.dispName} tamamlandı`,
      fraction: completedCount / Math.max(1, preparedItems.length),
    });
  };

  // Controlled swarm concurrency: distribute multi-audio jobs across healthy Groq keys (max 3 for tablet RAM safety)
  const healthyGroqCount = groqPool.filter(
    (c) => !isKeyExhaustedInSession(params.session, 'groq', c.apiKey)
  ).length;
  const concurrency = Math.max(1, Math.min(3, healthyGroqCount, preparedItems.length));

  if (concurrency === 1) {
    for (const job of preparedItems) {
      await processSingleAudio(job);
    }
  } else {
    let nextJobIdx = 0;
    const maxWorkerLoops = preparedItems.length + 1;
    const workers = Array.from({ length: concurrency }, async () => {
      let workerGuard = 0;
      while (nextJobIdx < preparedItems.length && workerGuard++ < maxWorkerLoops) {
        const current = nextJobIdx++;
        await processSingleAudio(preparedItems[current]);
      }
    });
    await Promise.all(workers);
  }

  let borrowedNote: string | undefined;
  let failedCount = 0;
  let cacheHits = 0;
  const cachedLabels: string[] = [];
  let lastFailReason = '';

  for (let i = 0; i < preparedItems.length; i++) {
    const job = preparedItems[i];
    const res = perItemResults[i];
    if (res?.ok && res.entry) {
      transcripts.push(res.entry);
      allSubtitles.push(...res.segments);
      if (res.fromCache) {
        cacheHits += 1;
        cachedLabels.push(`${job.dispName} (transkript)`);
      }
      if (res.borrowedNote && !borrowedNote) borrowedNote = res.borrowedNote;
    } else {
      failedCount += 1;
      if (res?.failReason) lastFailReason = res.failReason;
    }
    speechClips.push({
      id: job.clipId,
      mediaId: job.item.id,
      name: job.dispName,
      timelineStartSec: job.clipStart,
      sourceStartSec: 0,
      durationSec: job.durationSec,
      sourceDurationSec: job.durationSec,
      volume: 1,
      muted: false,
    });
  }

  const totalWords = transcripts.reduce((s, t) => s + t.wordCount, 0);
  const allSkipped = failedCount === params.audioItems.length;

  if (allSkipped) {
    const preservedSubs = params.existingSubtitles ?? [];
    const note = lastFailReason.toLowerCase().includes('kota') || lastFailReason.toLowerCase().includes('sınır')
      ? 'Groq kota sınırı doldu ve yedek Groq anahtarı yok; sesler korundu, altyazı adımı atlandı.'
      : 'Groq Whisper yanıt vermedi; sesler korundu, altyazı adımı atlandı.';
    return {
      transcripts: [],
      speechClips,
      allSubtitles: preservedSubs,
      summaryText: `${speechClips.length} ses korundu (${round3(timelineCursor)} sn), altyazı atlandı`,
      skipped: true,
      note,
      failedCount,
    };
  }

  const partialNote =
    failedCount > 0
      ? `${failedCount} ses dosyası çözümlenemedi, ses klibi olarak korundu.`
      : undefined;

  return {
    transcripts,
    speechClips,
    allSubtitles,
    summaryText: `${transcripts.length} ses, ${totalWords} kelime, ${round3(timelineCursor)} sn altyazı${cacheHits > 0 ? ` (${cacheHits} önbellekten)` : ''}`,
    borrowedNote,
    note: partialNote || borrowedNote,
    cacheHits,
    cachedLabels,
    failedCount,
  };
}

// ===== AGENT 2: Kesit Çıkarıcı & Görsel Etiketleyici (Gemini / Groq, Sequential, Max 1 Hour / Video) =====

export interface ClipExtractorResult {
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  summaryText: string;
  delegatedToDirector?: boolean;
  borrowedNote?: string;
  note?: string;
  visionCacheHits?: number;
  cachedLabels?: string[];
  failedVideosCount?: number;
  fallbackDetails?: VideoFallbackDetail[];
}

interface RawExtractedClipsPayload {
  clips?: Array<{
    startSec?: number;
    endSec?: number;
    description?: string;
    reason?: string;
    hasSpeech?: boolean;
    contentTag?: string;
    keywords?: string[];
    energyLevel?: 'low' | 'medium' | 'high';
    emotion?: string;
    keepOriginalAudio?: boolean;
  }>;
}

interface RawImageTagsPayload {
  tags?: Array<{
    mediaId?: string;
    contentTag?: string;
    summary?: string;
    keywords?: string[];
    energyLevel?: 'low' | 'medium' | 'high';
    emotion?: string;
  }>;
}

function inferFallbackContentTag(text: string, kind: 'image' | 'video'): string {
  const lower = text.toLocaleLowerCase('tr-TR');
  if (/menü|lobi|menu|lobby|arayüz|ana\s*ekran/.test(lower)) return 'menü/lobi';
  if (/ai|yapay|kod|geliş|editör|ayar|studio|ekran/.test(lower)) return 'AI/geliştirme';
  if (/bomba|patla|ölüm|tnt|fail|pat/.test(lower)) return 'bomba anı';
  if (/komik|gül|tepki|kahkaha|şok/.test(lower)) return 'komik tepki';
  if (/kapanış|abone|outro|son|bitiş/.test(lower)) return 'kapanış';
  if (/giriş|intro|açılış|kanca/.test(lower)) return 'giriş/kanca';
  return kind === 'video' ? 'oynanış' : 'görsel içerik';
}

function extractSimpleKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLocaleLowerCase('tr-TR')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3)
        .slice(0, 6)
    )
  );
}

export interface FallbackClipEnergyInfo {
  peakMoments: Array<{ timeSec: number; level: 'high' | 'normal' | 'silent'; rms: number }>;
  silentRanges: Array<{ startSec: number; endSec: number }>;
  analyzed: boolean;
}

export interface FallbackClipContext {
  note?: string;
  energyInfo?: FallbackClipEnergyInfo;
  transcriptText?: string;
  hasSpeech?: boolean;
  subtitles?: SubtitleSegment[];
  userPrompt?: string;
}

export function summarizeVideoFallbackReason(
  err: unknown,
  session?: AgentSessionContext
): string {
  const rawMsg = err instanceof Error ? err.message : String(err ?? '').trim();
  const lower = rawMsg.toLocaleLowerCase('tr-TR');
  const disabled = getSessionDisabledKeyNotes(session);

  if (disabled.length > 0) {
    const top = disabled.slice(0, 2).map((k) => {
      const shortCause =
        k.status === 'invalid'
          ? 'hatalı anahtar'
          : k.status === 'daily_limit'
            ? 'günlük kota'
            : k.reason.toLocaleLowerCase('tr-TR').includes('zaman aşım')
              ? 'zaman aşımı'
              : 'dakikalık limit';
      return `${k.label} (${k.maskedKey}: ${shortCause})`;
    });
    const extra = disabled.length > 2 ? ` +${disabled.length - 2} anahtar` : '';
    return `API anahtarları kullanılamadı — ${top.join(', ')}${extra}.`;
  }

  if (
    lower.includes('404') ||
    lower.includes('not_found') ||
    lower.includes('not found') ||
    lower.includes('unsupported gemini api path')
  ) {
    const detail = compactDisplayText(rawMsg, 110);
    return detail
      ? `${detail} — yerel yedekle devam edildi.`
      : 'API uç noktası veya model bulunamadı (404); yerel yedekle devam edildi.';
  }
  if (
    lower.includes('400') ||
    lower.includes('bad request') ||
    lower.includes('invalid_argument') ||
    lower.includes('invalid argument')
  ) {
    if (
      lower.includes('api_key_invalid') ||
      lower.includes('invalid api key') ||
      lower.includes('api key not valid')
    ) {
      return 'API anahtarı hatalı veya yetkisiz; yerel yedekle devam edildi.';
    }
    const detail = compactDisplayText(rawMsg, 110);
    return detail
      ? `${detail} — yerel yedekle devam edildi.`
      : 'Geçersiz API isteği (400); yerel yedekle devam edildi.';
  }
  if (/429|quota|daily|günlük|resource_exhausted|rpm|tpm|rate[_ ]?limit/.test(lower)) {
    const isDaily = /per[_ ]?day|\bperday\b|daily|\brpd\b|\btpd\b|günlük|billing|insufficient_quota/.test(
      lower
    );
    const isPerMin = /per[_ -]?minute|rpm|tpm|dakikalık|rate[_ ]?limit|too many requests/.test(
      lower
    );
    return isDaily && !isPerMin
      ? 'Günlük API kotası doldu; yerel kesitlerle devam edildi.'
      : 'Dakikalık API limiti (soğuma); yerel kesitlerle devam edildi.';
  }
  if (/timeout|zaman aşım|timed out/.test(lower)) {
    return 'API zaman aşımına uğradı; yerel kesitlerle devam edildi.';
  }
  if (
    /401|403|api_key_invalid|invalid api key|api key not valid|yetkisiz|geçersiz api anahtar/.test(
      lower
    )
  ) {
    return 'API anahtarı hatalı veya yetkisiz; yerel kesitlerle devam edildi.';
  }
  if (/anahtar|key/.test(lower) && /bulunamadı|yok|tanımlı/.test(lower)) {
    return 'Aktif API anahtarı bulunamadı; yerel kesitlerle devam edildi.';
  }
  const cleaned = compactDisplayText(
    formatProviderError('gemini', err, 'clipExtractor').replace(/^Kesit & Etiketleyici —\s*/, ''),
    120
  );
  return cleaned
    ? `${cleaned} — yerel kesitlerle devam edildi.`
    : 'Video analizi tamamlanamadı; yerel kesitlerle devam edildi.';
}

function classifyWindowEnergy(
  startSec: number,
  endSec: number,
  energyInfo?: FallbackClipEnergyInfo
): { level: 'low' | 'medium' | 'high'; label: string; emotion: string } {
  if (!energyInfo?.analyzed) {
    return { level: 'medium', label: 'dengeli akış', emotion: 'dengeli' };
  }
  const winDur = Math.max(0.5, endSec - startSec);
  const silentOverlap = energyInfo.silentRanges.reduce((acc, r) => {
    const ov = Math.max(0, Math.min(endSec, r.endSec) - Math.max(startSec, r.startSec));
    return acc + ov;
  }, 0);
  const highPeaks = energyInfo.peakMoments.filter(
    (p) => p.level === 'high' && p.timeSec >= startSec - 0.5 && p.timeSec <= endSec + 0.5
  ).length;
  const normalPeaks = energyInfo.peakMoments.filter(
    (p) => p.level === 'normal' && p.timeSec >= startSec - 0.5 && p.timeSec <= endSec + 0.5
  ).length;

  if (highPeaks > 0) {
    return {
      level: 'high',
      label: highPeaks >= 2 ? 'yüksek enerji ve yoğun ses tepkisi' : 'yüksek enerjili hareketli an',
      emotion: 'heyecanlı',
    };
  }
  if (silentOverlap / winDur >= 0.65) {
    return { level: 'low', label: 'sakin / düşük sesli bölüm', emotion: 'sakin' };
  }
  if (normalPeaks > 0) {
    return { level: 'medium', label: 'orta tempolu canlı akış', emotion: 'akıcı' };
  }
  return { level: 'medium', label: 'dengeli görsel akış', emotion: 'dengeli' };
}

const FALLBACK_POSITION_LABELS = [
  'Açılış kesiti',
  'İlk gelişme',
  'Orta bölüm',
  'Vurgu anı',
  'Geçiş sekansı',
  'Kapanış kesiti',
];

const FALLBACK_UNTRANSCRIBED_ANGLES = [
  'giriş temposu ve kadraj kurulumu',
  'temel aksiyon ve akış değişimi',
  'orta bölüm ritmi ve görsel detay',
  'doruk noktasına geçiş hamlesi',
  'kapanış öncesi özet sekansı',
];

const FALLBACK_REASON_TEMPLATES = [
  (idx: number, total: number, range: string, dur: string, energy: string) =>
    `Yerel yedek seçim (${idx}/${total}): ${range} penceresinde ${dur} sn ${energy} akışı korundu.`,
  (idx: number, total: number, range: string, dur: string, energy: string) =>
    `Plan dışı kesinti önleme (${idx}/${total}): ${range} arasındaki ${dur} sn bölüm (${energy}) alındı.`,
  (idx: number, total: number, range: string, dur: string, energy: string) =>
    `Dengeli zaman aralığı (${idx}/${total}): ${range} diliminden ${dur} sn ${energy} kesiti seçildi.`,
  (idx: number, total: number, range: string, dur: string, energy: string) =>
    `Son aşama yedek kesiti (${idx}/${total}): ${range} aralığındaki ${dur} sn (${energy}) kullanıldı.`,
];

function getFallbackPositionLabel(index: number, total: number): string {
  if (total <= 1) return 'Tam kayıt kesiti';
  if (index === 0) return FALLBACK_POSITION_LABELS[0];
  if (index === total - 1) return FALLBACK_POSITION_LABELS[FALLBACK_POSITION_LABELS.length - 1];
  const innerPool = FALLBACK_POSITION_LABELS.slice(1, -1);
  return innerPool[(index - 1) % innerPool.length];
}

function getVariedFallbackEnergyLabel(
  energy: { level: 'low' | 'medium' | 'high'; label: string },
  index: number
): string {
  if (energy.label !== 'dengeli görsel akış' && energy.label !== 'dengeli akış') {
    return energy.label;
  }
  const neutralVariants = [
    'sakin giriş akışı',
    'dengeli tempo geçişi',
    'kararlı görsel ritim',
    'yumuşak kapanış temposu',
  ];
  return neutralVariants[index % neutralVariants.length];
}

function extractClipTranscriptSnippet(
  startSec: number,
  endSec: number,
  clipIndex: number,
  totalClips: number,
  ctx?: FallbackClipContext,
  usedSnippets?: Set<string>
): string {
  const tryUnique = (candidate: string): string => {
    const cleaned = compactDisplayText(candidate, 68);
    if (!cleaned) return '';
    const norm = cleaned.toLocaleLowerCase('tr-TR');
    if (usedSnippets?.has(norm)) return '';
    usedSnippets?.add(norm);
    return cleaned;
  };

  if (ctx?.subtitles && ctx.subtitles.length > 0) {
    const matching = ctx.subtitles
      .filter((s) => s.endSec > startSec + 0.05 && s.startSec < endSec - 0.05)
      .map((s) => s.words.map((w) => w.text).join(' ').trim())
      .filter(Boolean);
    for (const segText of matching) {
      const unique = tryUnique(segText);
      if (unique) return unique;
    }
    const joined = matching.join(' ');
    if (joined) {
      const unique = tryUnique(joined);
      if (unique) return unique;
    }
  }

  const rawText = ctx?.transcriptText?.replace(/\s+/g, ' ').trim();
  if (!rawText) return '';
  const words = rawText.split(' ').filter(Boolean);
  if (words.length <= 4) {
    return clipIndex === 0 ? tryUnique(rawText) : '';
  }
  const chunkSize = Math.max(4, Math.ceil(words.length / Math.max(1, totalClips)));
  const sliceStart = Math.min(words.length - 1, clipIndex * chunkSize);
  const sliceWords = words.slice(sliceStart, sliceStart + Math.min(chunkSize, 10));
  if (sliceWords.length < 3 || sliceStart >= words.length) return '';
  return tryUnique(sliceWords.join(' '));
}

function resolveCleanFallbackTitle(displayName: string, note?: string): string {
  const cleanDisplay = compactDisplayText(displayName || '', 56);
  if (cleanDisplay && !isRawCameraFileName(cleanDisplay) && !isSuspiciousBoilerplateText(cleanDisplay)) {
    return cleanDisplay;
  }
  const cleanNote = compactDisplayText(note || '', 56);
  if (cleanNote && !isRawCameraFileName(cleanNote) && !isSuspiciousBoilerplateText(cleanNote)) {
    return cleanNote;
  }
  return '';
}

export function buildFallbackVirtualClipsForVideo(
  item: MediaItem,
  displayName: string,
  durationSec: number,
  noteOrContext?: string | FallbackClipContext
): VirtualVideoClip[] {
  const ctx: FallbackClipContext =
    typeof noteOrContext === 'string' ? { note: noteOrContext } : noteOrContext ?? {};
  const trimmedNote = ctx.note?.trim() || '';
  const promptPhrase = extractPromptKeyPhrase(ctx.userPrompt, 56);
  const cleanTitle = resolveCleanFallbackTitle(displayName, trimmedNote);
  const safeDur = Math.max(2, durationSec);
  const usedSnippets = new Set<string>();

  if (safeDur <= 14) {
    const start = 0;
    const end = round3(safeDur);
    const dur = round3(end - start);
    const energy = classifyWindowEnergy(start, end, ctx.energyInfo);
    const energyLabel = getVariedFallbackEnergyLabel(energy, 0);
    const snippet = extractClipTranscriptSnippet(start, end, 0, 1, ctx, usedSnippets);
    // Strict priority: 1) transcript snippet -> 2) prompt key phrase -> 3) clean title. Skip if none exist.
    const primaryText = snippet || promptPhrase || cleanTitle;
    if (!primaryText) {
      return [];
    }
    const descParts = [
      `Tam kayıt (${formatSecTimestamp(start)}–${formatSecTimestamp(end)}, ${dur.toFixed(1)} sn)`,
      energyLabel,
      snippet ? `"${snippet}"` : primaryText,
    ];

    return [
      {
        id: createId('vclip'),
        mediaId: item.id,
        fileName: item.name,
        displayName,
        startSec: start,
        endSec: end,
        durationSec: dur,
        description: compactDisplayText(descParts.join(' · '), 140),
        reason: `Yerel yedek seçim (1/1): kısa kaydın tamamı (${dur.toFixed(1)} sn, ${energyLabel}) korundu.`,
        hasSpeech: snippet ? true : ctx.hasSpeech,
        energyLevel: energy.level,
        emotion: energy.emotion,
        source: 'fallback',
      },
    ];
  }

  const desiredCount = safeDur >= 600 ? 4 : safeDur >= 120 ? 3 : 2;
  const clipLen = Math.min(12, Math.max(4, Math.round(((safeDur * 0.25) / desiredCount) * 10) / 10));
  const out: VirtualVideoClip[] = [];

  for (let i = 0; i < desiredCount; i++) {
    const start = round3(
      Math.max(0, Math.min(safeDur - clipLen, ((i + 0.25) / desiredCount) * (safeDur - clipLen)))
    );
    const end = round3(Math.min(safeDur, start + clipLen));
    const dur = round3(end - start);
    const rangeLabel = `${formatSecTimestamp(start)}–${formatSecTimestamp(end)}`;
    const positionLabel = getFallbackPositionLabel(i, desiredCount);
    const energy = classifyWindowEnergy(start, end, ctx.energyInfo);
    const energyLabel = getVariedFallbackEnergyLabel(energy, i);
    const snippet = extractClipTranscriptSnippet(start, end, i, desiredCount, ctx, usedSnippets);
    const pct = Math.max(1, Math.min(99, Math.round((start / safeDur) * 100)));

    // Strict priority: 1) transcript snippet -> 2) prompt key phrase -> 3) clean title. Skip if none exist.
    const primaryText = snippet || promptPhrase || cleanTitle;
    if (!primaryText) {
      continue;
    }

    const descParts = [
      `${positionLabel} (${i + 1}/${desiredCount}) · ${rangeLabel} (${dur.toFixed(1)} sn)`,
      energyLabel,
    ];
    if (snippet) {
      descParts.push(`"${snippet}"`);
    } else if (promptPhrase) {
      descParts.push(promptPhrase);
    } else if (i === desiredCount - 1) {
      descParts.push(`${primaryText} final dilimi (%${pct})`);
    } else {
      const angle = FALLBACK_UNTRANSCRIBED_ANGLES[i % FALLBACK_UNTRANSCRIBED_ANGLES.length];
      descParts.push(`${primaryText} — ${angle} (%${pct})`);
    }

    const reasonBase = FALLBACK_REASON_TEMPLATES[i % FALLBACK_REASON_TEMPLATES.length](
      i + 1,
      desiredCount,
      rangeLabel,
      dur.toFixed(1),
      energyLabel
    );
    const reasonText = snippet ? `${reasonBase} Eşleşen konuşma parçası bağlandı.` : reasonBase;

    out.push({
      id: createId('vclip'),
      mediaId: item.id,
      fileName: item.name,
      displayName,
      startSec: start,
      endSec: end,
      durationSec: dur,
      description: compactDisplayText(descParts.join(' · '), 140),
      reason: compactDisplayText(reasonText, 180),
      hasSpeech: snippet ? true : ctx.hasSpeech,
      energyLevel: energy.level,
      emotion: energy.emotion,
      source: 'fallback',
    });
  }
  return out;
}

function deduplicateVirtualClips(clips: VirtualVideoClip[]): VirtualVideoClip[] {
  const sorted = [...clips].sort((a, b) => a.startSec - b.startSec);
  const kept: VirtualVideoClip[] = [];
  for (const clip of sorted) {
    const overlapsExisting = kept.some((existing) => {
      const overlapStart = Math.max(existing.startSec, clip.startSec);
      const overlapEnd = Math.min(existing.endSec, clip.endSec);
      const overlapDur = Math.max(0, overlapEnd - overlapStart);
      const minDur = Math.max(0.5, Math.min(existing.durationSec, clip.durationSec));
      return overlapDur / minDur >= 0.45 || Math.abs(existing.startSec - clip.startSec) < 2.0;
    });
    if (!overlapsExisting) {
      kept.push(clip);
    }
  }
  return kept;
}

export async function runClipExtractorAgent(params: {
  videoItems: MediaItem[];
  imageItems?: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  userPrompt: string;
  videoStyle: DirectorVideoStyle;
  transcripts: AudioTranscriptEntry[];
  rulebook?: PromptRulebook;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  apiPool?: ApiPoolKeyEntry[];
  session?: AgentSessionContext;
  signal?: AbortSignal;
  skipVision?: boolean;
  onVideoProgress?: (info: {
    index: number;
    total: number;
    displayName: string;
    detail: string;
    fraction: number;
  }) => void;
}): Promise<ClipExtractorResult> {
  const imageItems = params.imageItems ?? [];
  if (params.videoItems.length === 0 && imageItems.length === 0) {
    return {
      virtualClips: [],
      contentCards: [],
      summaryText: 'Video veya görsel yüklenmedi; içerik etiketleme atlandı.',
    };
  }

  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];
  const transcriptSnippet =
    params.transcripts.length > 0
      ? compactDisplayText(
          params.transcripts.map((t) => t.fullText).join(' '),
          360
        )
      : '';

  // Strictly collect distinct Groq keys from Central Pool only for optional video speech snippet extraction
  const groqCredentials = buildAgentCredentialPool(
    'transcriber',
    params.configs,
    false,
    params.legacyKeys,
    params.apiPool
  ).map((c) => ({ apiKey: c.apiKey, keyId: c.keyId, label: c.label }));

  const allVirtualClips: VirtualVideoClip[] = [];
  const allContentCards: MediaContentCard[] = [];
  let borrowedNote: string | undefined;
  let fallbackVideosCount = 0;
  const fallbackDetails: VideoFallbackDetail[] = [];

  for (let i = 0; i < params.videoItems.length; i++) {
    throwIfAborted(params.signal);
    const videoItem = params.videoItems[i];
    const meta = params.mediaNotes[videoItem.id];
    const dispName = meta?.displayName?.trim() || videoItem.name;

    params.onVideoProgress?.({
      index: i + 1,
      total: params.videoItems.length,
      displayName: dispName,
      detail: `${dispName} · sahne kareleri taranıyor`,
      fraction: i / params.videoItems.length,
    });

    // Sequential, memory-safe visual frame extraction (supports up to 1 hour / 3600s)
    const { durationSec, frames, wasCappedAtOneHour } = await extractVideoTimelineFrames({
      url: videoItem.url,
      durationHint: videoItem.duration,
      labelPrefix: dispName,
      maxDim: 320,
      signal: params.signal,
      onSampleProgress: (sampled, total, timeSec) => {
        params.onVideoProgress?.({
          index: i + 1,
          total: params.videoItems.length,
          displayName: dispName,
          detail: `${dispName} · kare ${sampled}/${total} (${formatSecTimestamp(timeSec)})`,
          fraction: (i + (sampled / Math.max(1, total)) * 0.55) / params.videoItems.length,
        });
      },
    });

    throwIfAborted(params.signal);
    await yieldWithPaint();

    // Safe timestamped speech inspection (skips full PCM decode if video is too large for phone RAM)
    params.onVideoProgress?.({
      index: i + 1,
      total: params.videoItems.length,
      displayName: dispName,
      detail: `${dispName} · ses akışı kontrol ediliyor`,
      fraction: (i + 0.65) / params.videoItems.length,
    });

    // Lightweight RMS audio energy peak & dead-silence detection (with strict tablet RAM guard)
    const energyInfo = await computeSafeVideoAudioEnergy({
      item: videoItem,
      durationSec,
      sampleTimesSec: frames.map((f) => f.timeSec ?? 0).filter((t) => t > 0),
    });

    const speechInfo = await extractSafeVideoSpeechSummary({
      item: videoItem,
      durationSec,
      groqCredentials,
      session: params.session,
      signal: params.signal,
    });

    throwIfAborted(params.signal);

    // Ask Kesit Çıkarıcı Agent to pick best non-overlapping high-value virtual clip intervals
    params.onVideoProgress?.({
      index: i + 1,
      total: params.videoItems.length,
      displayName: dispName,
      detail: `${dispName} · en güçlü anlar seçiliyor`,
      fraction: (i + 0.8) / params.videoItems.length,
    });

    const desiredMaxClips =
      durationSec >= 900 ? 6 : durationSec >= 180 ? 5 : durationSec >= 30 ? 4 : 2;
    const systemInstruction = [
      'Sen Wero Studio Kesit Çıkarıcı ve İçerik Etiketleyici Ajanısın.',
      formatRulePriorityForPrompt(true),
      'Görevin: Tek bir ham videonun zaman damgalı sahne karelerini, ses enerjisi tepe noktalarını ve varsa konuşma dökümünü birlikte değerlendirip EN GÜÇLÜ sanal kesit aralıklarını (`startSec`, `endSec`) çıkarmak.',
      'KURALLAR:',
      '1. SADECE geçerli JSON nesnesi döndür.',
      `2. Kesitler 0 ile ${durationSec.toFixed(1)} saniye arasında olmalı. Her kesit 2.5 ile 22 saniye arası olsun.`,
      '3. Öncelik ver: komik tepkiler, gülüşmeler, ani aksiyon, patlama/heyecan, kazanma-kaybetme anları, net öğretici ekranlar.',
      '4. ELE: ölü bekleme, yükleme ekranı, hareketsiz menü/sessiz boşluk ve birbirini tekrar eden benzer açı/anları.',
      '5. Her kesit için net `contentTag` ("menü/lobi", "AI/geliştirme", "oynanış", "komik tepki", "bomba anı", "kazanma/kaybetme", "giriş/kanca", "kapanış"), `energyLevel` ("low"|"medium"|"high"), `emotion`, `keepOriginalAudio` (oyun/tepki/gülüşme sesi korunmaya değer mi?) ve kısa `description` ver.',
      '6. Videoyu değiştirme veya filtre önerme.',
      'JSON ŞEMASI:',
      '{ "clips": [ { "startSec": 4.0, "endSec": 11.5, "contentTag": "komik tepki", "energyLevel": "high", "emotion": "komik/heyecanlı", "keepOriginalAudio": true, "keywords": ["tepki", "kahkaha"], "description": "Ekranda tam olarak ne oluyor", "reason": "Neden bu an seçildi", "hasSpeech": false } ] }',
    ].join('\n');

    const sceneChangeLines = frames
      .map((f) => {
        if (f.timeSec === undefined) return '';
        const sc = f.sceneChangeScore ?? 0;
        const scTag = sc >= 18 ? ' [Yüksek sahne değişimi]' : sc <= 2 ? ' [Sabit/durağan kare]' : '';
        return `- ${formatSecTimestamp(f.timeSec)} (${f.timeSec.toFixed(1)}s)${scTag}`;
      })
      .filter(Boolean)
      .join('\n');

    const energyLines = energyInfo.analyzed
      ? [
          energyInfo.peakMoments.some((p) => p.level === 'high')
            ? `YÜKSEK SES ENERJİSİ ANLARI (tepki/aksiyon adayı): ${energyInfo.peakMoments
                .filter((p) => p.level === 'high')
                .map((p) => `${formatSecTimestamp(p.timeSec)} (${p.timeSec.toFixed(0)}s)`)
                .join(', ')}`
            : '',
          energyInfo.silentRanges.length > 0
            ? `SESSİZ / ÖLÜ BOŞLUK ARALIKLARI (mümkünse ele): ${energyInfo.silentRanges
                .map((r) => `${formatSecTimestamp(r.startSec)}-${formatSecTimestamp(r.endSec)}`)
                .join(', ')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : '';

    const compactTopicCue = compactDisplayText(
      params.userPrompt.trim() || transcriptSnippet || styleOption.label,
      240
    );

    const userPrompt = [
      `VİDEO: "${dispName}" (incelenen süre: ${durationSec.toFixed(1)} sn = ${formatSecTimestamp(durationSec)}${
        wasCappedAtOneHour ? ' — ilk 60 dk incelendi' : ''
      })`,
      meta?.note?.trim() ? `NOT: ${compactDisplayText(meta.note, 160)}` : '',
      `TARZ: ${styleOption.label} | KONU İPUCU: ${compactTopicCue}`,
      energyLines ? `\n${energyLines}` : '',
      speechInfo.speechSummary
        ? `\nVİDEO İÇİ KONUŞMA:\n${compactDisplayText(speechInfo.speechSummary, 320)}`
        : speechInfo.skippedForMemory
          ? '\n(Görsel sahne kareleri + ses enerjisi üzerinden analiz edildi.)'
          : '',
      sceneChangeLines ? `\nTARANAN ZAMAN NOKTALARI:\n${sceneChangeLines}` : '',
      `\nBu videodan birbirinden farklı en iyi 1-${desiredMaxClips} sanal kesiti JSON olarak çıkar.`,
    ]
      .filter(Boolean)
      .join('\n');

    const compactVideoPrompt = [
      `VİDEO: "${dispName}" (${durationSec.toFixed(1)} sn)`,
      meta?.note?.trim() ? `NOT: ${compactDisplayText(meta.note, 140)}` : '',
      transcriptSnippet ? `KONU İPUCU: ${compactDisplayText(transcriptSnippet, 220)}` : '',
      energyLines,
      sceneChangeLines,
      `1-${desiredMaxClips} sanal kesiti JSON döndür.`,
    ]
      .filter(Boolean)
      .join('\n');

    let extractedForVideo: VirtualVideoClip[] = [];

    try {
      const llmRes = await invokeAgentLLM({
        agentId: 'clipExtractor',
        configs: params.configs,
        allowFallback: params.allowFallback,
        legacyKeys: params.legacyKeys,
        apiPool: params.apiPool,
        rotationKey: `clipExtractor:video:${i}`,
        systemInstruction,
        userPrompt,
        compactUserPrompt: compactVideoPrompt,
        frames,
        frameIntro: `"${dispName}" videosundan zaman sırasıyla alınmış ${frames.length} sahne karesi aşağıdadır. Görsel içerik + ses enerjisi ipuçlarına bakarak ölü anları eleyip en güçlü kesitleri seç.`,
        modelTier: AGENT_CONTRACTS.clipExtractor.modelTier,
        temperature: 0.25,
        session: params.session,
        signal: params.signal,
      });

      if (llmRes.borrowedNote) {
        borrowedNote = llmRes.borrowedNote;
      }

      const parsed = extractJsonObjectLoose<RawExtractedClipsPayload>(llmRes.text);
      const rawClips = Array.isArray(parsed?.clips) ? parsed!.clips! : [];

      for (const rc of rawClips.slice(0, desiredMaxClips + 2)) {
        const sRaw = Number(rc?.startSec);
        const eRaw = Number(rc?.endSec);
        if (!Number.isFinite(sRaw) || !Number.isFinite(eRaw)) continue;
        const start = round3(Math.max(0, Math.min(Math.max(0, durationSec - 2), sRaw)));
        const end = round3(
          Math.max(start + Math.min(2, durationSec), Math.min(durationSec, eRaw))
        );
        const dur = round3(end - start);
        if (dur < 1.5) continue;
        const rawDesc = sanitizeVisionField(rc?.description, 140);
        const desc =
          rawDesc || `${dispName} (${formatSecTimestamp(start)}-${formatSecTimestamp(end)})`;
        const rawTag = sanitizeVisionField(rc?.contentTag, 40);
        const tag =
          rawTag || inferFallbackContentTag(`${dispName} ${meta?.note ?? ''} ${desc}`, 'video');
        const kws = Array.isArray(rc?.keywords)
          ? rc!.keywords!
              .map((k) => sanitizeVisionField(k, 32))
              .filter((k) => k.length > 1)
              .slice(0, 6)
          : extractSimpleKeywords(`${tag} ${desc} ${meta?.note ?? ''}`);
        const energyLevel: 'low' | 'medium' | 'high' =
          rc?.energyLevel === 'high' || rc?.energyLevel === 'low' || rc?.energyLevel === 'medium'
            ? rc.energyLevel
            : /bomba|patla|komik|gül|aksiyon|kazan/.test(tag.toLocaleLowerCase('tr-TR'))
              ? 'high'
              : 'medium';
        const rawEmotion = sanitizeVisionField(rc?.emotion, 32);
        const emotion =
          rawEmotion || (energyLevel === 'high' ? 'heyecanlı' : 'dengeli');
        const keepOriginalAudio =
          typeof rc?.keepOriginalAudio === 'boolean'
            ? rc.keepOriginalAudio
            : Boolean(rc?.hasSpeech) || energyLevel === 'high';

        const visualHint = inferVisualKindHintFromTag(`${tag} ${desc}`);
        extractedForVideo.push({
          id: createId('vclip'),
          mediaId: videoItem.id,
          fileName: videoItem.name,
          displayName: dispName,
          startSec: start,
          endSec: end,
          durationSec: dur,
          description: desc,
          reason:
            sanitizeVisionField(rc?.reason, 180) || 'Kurgu promptuna en uygun an',
          hasSpeech: Boolean(rc?.hasSpeech ?? speechInfo.hasSpeech),
          contentTag: tag,
          keywords: kws,
          energyLevel,
          emotion,
          keepOriginalAudio,
          confidenceLevel: 'high',
          confidenceScore: 0.92,
          visualKindHint: visualHint,
        });
      }

      extractedForVideo = deduplicateVirtualClips(extractedForVideo).slice(0, desiredMaxClips);
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      // All keys exhausted or unavailable: never abort silently — record exact video & reason and notify live UI
      const fbReason = summarizeVideoFallbackReason(err, params.session);
      fallbackVideosCount += 1;
      fallbackDetails.push({
        mediaId: videoItem.id,
        displayName: dispName,
        reason: fbReason,
      });
      params.onVideoProgress?.({
        index: i + 1,
        total: params.videoItems.length,
        displayName: dispName,
        detail: `Yedek mod (${dispName}): ${fbReason}`,
        fraction: (i + 0.92) / params.videoItems.length,
      });
    }

    if (extractedForVideo.length === 0) {
      const alreadyRecorded = fallbackDetails.some((d) => d.mediaId === videoItem.id);
      if (!alreadyRecorded) {
        const emptyReason = 'AI geçerli kesit döndürmedi; yerel dengeli kesit üretildi.';
        fallbackVideosCount += 1;
        fallbackDetails.push({
          mediaId: videoItem.id,
          displayName: dispName,
          reason: emptyReason,
        });
        params.onVideoProgress?.({
          index: i + 1,
          total: params.videoItems.length,
          displayName: dispName,
          detail: `Yedek mod (${dispName}): ${emptyReason}`,
          fraction: (i + 0.92) / params.videoItems.length,
        });
      }
      const perVideoTranscript = speechInfo.speechSummary || transcriptSnippet || undefined;
      extractedForVideo = buildFallbackVirtualClipsForVideo(
        videoItem,
        dispName,
        durationSec,
        {
          note: meta?.note,
          energyInfo,
          hasSpeech: Boolean(speechInfo.hasSpeech),
          transcriptText: perVideoTranscript,
          userPrompt: params.userPrompt,
        }
      ).map((vc) => {
        const tag = inferFallbackContentTag(`${dispName} ${meta?.note ?? ''} ${vc.description}`, 'video');
        const resolvedEnergy = vc.energyLevel ?? 'medium';
        return {
          ...vc,
          contentTag: tag,
          keywords: extractSimpleKeywords(`${tag} ${vc.description}`),
          energyLevel: resolvedEnergy,
          emotion: vc.emotion ?? (resolvedEnergy === 'high' ? 'heyecanlı' : resolvedEnergy === 'low' ? 'sakin' : 'dengeli'),
          keepOriginalAudio: Boolean(speechInfo.hasSpeech) || resolvedEnergy === 'high',
          confidenceLevel: 'uncertain',
          confidenceScore: 0.45,
          visualKindHint: inferVisualKindHintFromTag(`${tag} ${vc.description}`),
        };
      });
    }

    // Build standardized MediaContentCard for every extracted video clip (analyzed ONCE!)
    for (const vc of extractedForVideo) {
      allContentCards.push({
        id: createId('card'),
        mediaId: vc.mediaId,
        kind: 'video',
        displayName: vc.displayName,
        contentTag: vc.contentTag || inferFallbackContentTag(vc.description, 'video'),
        summary: vc.description,
        keywords: vc.keywords || extractSimpleKeywords(vc.description),
        durationSec: vc.durationSec,
        startSec: vc.startSec,
        endSec: vc.endSec,
        hasSpeech: vc.hasSpeech,
        energyLevel: vc.energyLevel ?? 'medium',
        emotion: vc.emotion ?? 'dengeli',
        keepOriginalAudio: vc.keepOriginalAudio ?? false,
        confidenceLevel: vc.confidenceLevel ?? 'high',
        confidenceScore: vc.confidenceScore ?? 0.9,
        visualKindHint: vc.visualKindHint ?? inferVisualKindHintFromTag(`${vc.contentTag ?? ''} ${vc.description}`),
      });
    }

    // Explicitly drop frame base64 strings immediately before moving to the next video
    frames.length = 0;
    allVirtualClips.push(...extractedForVideo);
  }

  let fullVisionCacheHits = 0;
  const fullCachedLabels: string[] = [];

  // Analyze ALL uploaded images ONCE in safe batches of 6 via Gemini Vision for true Konu Senkronu
  if (imageItems.length > 0) {
    throwIfAborted(params.signal);
    const taggedIds = new Set<string>();
    const uncachedImageItems: MediaItem[] = [];
    for (const img of imageItems) {
      const fp = buildMediaFingerprint(img);
      const cached = getCachedVisionTag(fp);
      if (cached) {
        const meta = params.mediaNotes[img.id];
        const dName = meta?.displayName?.trim() || '';
        taggedIds.add(img.id);
        fullVisionCacheHits += 1;
        fullCachedLabels.push(`${dName || cached.contentTag || 'Görsel'} (Vision)`);
        params.session?.usageTracker?.recordCacheHit(1);
        const safeSummary =
          cached.summary && !containsMediaFilenameLeak(cached.summary, [img.name, dName].filter(Boolean))
            ? cached.summary
            : meta?.note?.trim() && !containsMediaFilenameLeak(meta.note, [img.name, dName].filter(Boolean))
              ? meta.note.trim()
              : getSafeVisualFallbackSummary('image', cached.contentTag);
        allContentCards.push({
          id: createId('card'),
          mediaId: img.id,
          kind: 'image',
          displayName: dName,
          contentTag: cached.contentTag,
          summary: safeSummary,
          keywords: cached.keywords,
          energyLevel: cached.energyLevel,
          emotion: cached.emotion,
          keepOriginalAudio: false,
          confidenceLevel: cached.confidenceLevel,
          confidenceScore: cached.confidenceScore,
          visualKindHint: cached.visualKindHint ?? inferVisualKindHintFromTag(`${cached.contentTag} ${safeSummary}`),
        });
      } else {
        uncachedImageItems.push(img);
      }
      await yieldWithPaint();
    }

    // Single safe Vision batch (max 6 representative frames, 1/1) so low-RAM Android devices never freeze
    const visionImageQueue = params.skipVision
      ? []
      : selectEvenlySampledItems(uncachedImageItems, MAX_LONG_VIDEO_VISION_FRAMES);
    const IMAGE_BATCH_SIZE = 6;
    const totalBatches = Math.ceil(visionImageQueue.length / IMAGE_BATCH_SIZE);
    let completedBatches = 0;
    const stage02StartMs = Date.now();
    const throttledImgProgress = createThrottledCallback(
      (info: {
        index: number;
        total: number;
        displayName: string;
        detail: string;
        fraction: number;
      }) => params.onVideoProgress?.(info),
      450
    );

    const processImageBatch = async (bIdx: number): Promise<void> => {
      throwIfAborted(params.signal);
      const batch = visionImageQueue.slice(bIdx * IMAGE_BATCH_SIZE, (bIdx + 1) * IMAGE_BATCH_SIZE);
      logStage02(
        'INFO',
        'batch_start',
        Date.now() - stage02StartMs,
        `images grup ${bIdx + 1}/${totalBatches} count=${batch.length}`
      );
      throttledImgProgress.call({
        index: params.videoItems.length + 1,
        total: params.videoItems.length + 1,
        displayName: `${imageItems.length} görsel`,
        detail: `${visionImageQueue.length} temsilci görsel Vision ile inceleniyor (grup ${bIdx + 1}/${totalBatches})`,
        fraction: 0.85 + 0.14 * ((completedBatches + 0.4) / Math.max(1, totalBatches)),
      });

      const decodeStartMs = Date.now();
      logStage02('INFO', 'frame_decode_start', decodeStartMs - stage02StartMs, `images=${batch.length}`);
      const imgFrames: MultimodalFrame[] = [];
      for (const item of batch) {
        throwIfAborted(params.signal);
        try {
          const base64Jpeg = await renderImageUrlToJpegBase64(item.url, 280);
          if (!base64Jpeg) continue;
          const dispName = params.mediaNotes[item.id]?.displayName?.trim() || '';
          imgFrames.push({
            label: dispName
              ? `[Görsel mediaId="${item.id}" | ipucu="${dispName}"]`
              : `[Görsel mediaId="${item.id}"]`,
            base64Jpeg,
          });
        } catch {
          // Skip broken/unreadable image without breaking the batch
        }
        await yieldWithPaint();
      }
      logStage02(
        'INFO',
        'frame_decode_end',
        Date.now() - decodeStartMs,
        `decoded=${imgFrames.length}/${batch.length}`
      );

      if (imgFrames.length === 0) {
        completedBatches += 1;
        return;
      }

      try {
        const imgListLines = batch.map((it) => {
          const meta = params.mediaNotes[it.id];
          const dName = meta?.displayName?.trim() || it.name;
          return `- mediaId="${it.id}"${meta?.note?.trim() ? ` | not="${meta.note.trim()}"` : ''} | iç_referans="${dName}"`;
        });
        const batchFilenames = batch.flatMap((it) => [it.name, params.mediaNotes[it.id]?.displayName ?? '']);

        const groupRes = await runVisionGroupWithTimeout({
          groupLabel: `vision_group_${bIdx + 1}`,
          timeoutMs: VISION_GROUP_TIMEOUT_MS,
          parentSignal: params.signal,
          task: (groupSignal) =>
            invokeAgentLLM({
              agentId: 'clipExtractor',
              configs: params.configs,
              allowFallback: params.allowFallback,
              legacyKeys: params.legacyKeys,
              apiPool: params.apiPool,
              rotationKey: `clipExtractor:images:${bIdx}`,
              systemInstruction: [
                'Sen Wero Studio Görsel Vision Etiketleyici Ajanısın.',
                'Sana gönderilen HER görsel karesine bizzat bak! Dosya adına göre tahmin yürütme.',
                'KESİN KURAL: Medya dosya adlarını yalnızca referans için oku; hiçbir dosya adını, uzantıyı (.mp4, .jpg, .png) veya teknik kimliği `contentTag`, `summary` veya `keywords` içine ASLA yazma.',
                'Görselin içinde gerçekten ne olduğunu belirle ve kısa net Türkçe `contentTag`, 1 cümle `summary`, `keywords` (2-5 kelime), `energyLevel` ("low"|"medium"|"high") ve `emotion` döndür.',
                'SADECE geçerli JSON döndür:',
                '{ "tags": [ { "mediaId": "...", "contentTag": "menü/lobi", "summary": "Ana menü ekranı ve mod seçimi görünüyor", "keywords": ["menü", "lobi", "arayüz"], "energyLevel": "medium", "emotion": "bilgilendirici" } ] }',
              ].join('\n'),
              userPrompt: [
                `KONU: ${compactDisplayText(params.userPrompt || 'Görselleri içindekilere bakarak etiketle.', 240)}`,
                `GÖRSELLER (${batch.length} adet):\n${imgListLines.join('\n')}`,
              ].join('\n'),
              compactUserPrompt: `Görselleri görerek etiketle:\n${imgListLines.join('\n')}`,
              frames: imgFrames,
              frameIntro: `Aşağıdaki ${imgFrames.length} görseli inceleyip HER BİRİ için gerçek görsel içeriğine dayalı etiket ve kısa özet döndür.`,
              modelTier: AGENT_CONTRACTS.clipExtractor.modelTier,
              temperature: 0.2,
              session: params.session,
              signal: groupSignal,
            }),
        });

        if (!groupRes.ok) {
          if (params.signal?.aborted) {
            throw new Error('İşlem iptal edildi.');
          }
          return;
        }

        const llmRes = groupRes.value;
        if (llmRes.borrowedNote && !borrowedNote) {
          borrowedNote = llmRes.borrowedNote;
        }

        const parsed = extractJsonObjectLoose<RawImageTagsPayload>(llmRes.text);
        const rawTags = Array.isArray(parsed?.tags) ? parsed!.tags! : [];
        for (const rt of rawTags) {
          const target = batch.find((b) => b.id === rt?.mediaId);
          if (!target || taggedIds.has(target.id)) continue;
          taggedIds.add(target.id);
          const meta = params.mediaNotes[target.id];
          const dName = meta?.displayName?.trim() || '';
          const rawTag = sanitizeMediaFilenameLeak(sanitizeVisionField(rt?.contentTag, 40), batchFilenames);
          const tag = rawTag || inferFallbackContentTag(`${meta?.note ?? ''}`, 'image');
          const rawSummary = sanitizeMediaFilenameLeak(sanitizeVisionField(rt?.summary, 140), batchFilenames);
          const cleanNote = meta?.note?.trim()
            ? sanitizeMediaFilenameLeak(meta.note.trim(), batchFilenames)
            : '';
          const summary = rawSummary || cleanNote || getSafeVisualFallbackSummary('image', tag);
          const kws = Array.isArray(rt?.keywords)
            ? rt!.keywords!
                .map((k) => sanitizeVisionField(k, 32))
                .filter((k) => k.length > 1)
                .slice(0, 6)
            : extractSimpleKeywords(`${tag} ${summary}`);
          const energyLevel: 'low' | 'medium' | 'high' =
            rt?.energyLevel === 'high' || rt?.energyLevel === 'low' || rt?.energyLevel === 'medium'
              ? rt.energyLevel
              : /bomba|patla|komik|gül|aksiyon/.test(tag.toLocaleLowerCase('tr-TR'))
                ? 'high'
                : 'medium';
          const emotion =
            sanitizeVisionField(rt?.emotion, 32) ||
            (energyLevel === 'high' ? 'heyecanlı' : 'bilgilendirici');
          allContentCards.push({
            id: createId('card'),
            mediaId: target.id,
            kind: 'image',
            displayName: dName,
            contentTag: tag,
            summary,
            keywords: kws,
            energyLevel,
            emotion,
            keepOriginalAudio: false,
            confidenceLevel: 'high',
            confidenceScore: 0.94,
            visualKindHint: inferVisualKindHintFromTag(`${tag} ${summary}`),
          });
          setCachedVisionTag(
            buildMediaFingerprint(target),
            {
              contentTag: tag,
              summary,
              keywords: kws,
              energyLevel,
              emotion,
              visualKindHint: inferVisualKindHintFromTag(`${tag} ${summary}`),
              confidenceLevel: 'high',
              confidenceScore: 0.94,
            },
            undefined,
            undefined,
            true
          );
        }
      } catch (err) {
        if (params.signal?.aborted) {
          throw err instanceof Error ? err : new Error('İşlem iptal edildi.');
        }
      } finally {
        imgFrames.length = 0;
        completedBatches += 1;
        flushAnalysisCachePersist();
        await yieldWithPaint();
      }
    };

    try {
      for (let idx = 0; idx < totalBatches; idx += 1) {
        throwIfAborted(params.signal);
        await processImageBatch(idx);
      }
    } finally {
      throttledImgProgress.flush();
    }

    // Ensure every uploaded image gets a clean semantic card even if Vision missed/timed out/skipped (NO raw filenames!)
    for (const it of imageItems) {
      if (taggedIds.has(it.id)) continue;
      const meta = params.mediaNotes[it.id];
      const dName = meta?.displayName?.trim() || '';
      const cleanNote = meta?.note?.trim()
        ? sanitizeMediaFilenameLeak(meta.note.trim(), [it.name, dName].filter(Boolean))
        : '';
      const tag = inferFallbackContentTag(`${cleanNote}`, 'image');
      const summary = cleanNote || getSafeVisualFallbackSummary('image', tag);
      allContentCards.push({
        id: createId('card'),
        mediaId: it.id,
        kind: 'image',
        displayName: dName,
        contentTag: tag,
        summary,
        keywords: extractSimpleKeywords(`${tag} ${summary}`),
        energyLevel: 'medium',
        emotion: 'bilgilendirici',
        keepOriginalAudio: false,
        confidenceLevel: 'uncertain',
        confidenceScore: 0.45,
        visualKindHint: inferVisualKindHintFromTag(`${tag} ${summary}`),
      });
      await yieldWithPaint();
    }
    logStage02(
      'INFO',
      'stage_02_done',
      Date.now() - stage02StartMs,
      `images=${imageItems.length} visionBatches=${totalBatches} skipVision=${Boolean(params.skipVision)}`
    );
  }

  const allDelegated =
    params.videoItems.length > 0 && fallbackVideosCount === params.videoItems.length;
  const fallbackNamesPreview = fallbackDetails
    .slice(0, 3)
    .map((d) => `${d.displayName} (${d.reason})`)
    .join('; ');
  const fallbackExtra =
    fallbackDetails.length > 3 ? ` +${fallbackDetails.length - 3} video daha.` : '';
  const note = allDelegated
    ? `AI video analizi çalışmadı; yerel/yedek kesitler kullanıldı: ${fallbackNamesPreview}${fallbackExtra}`
    : fallbackVideosCount > 0
      ? `${fallbackVideosCount} video yedek modda üretildi: ${fallbackNamesPreview}${fallbackExtra}`
      : borrowedNote;

  return {
    virtualClips: allVirtualClips,
    contentCards: allContentCards,
    summaryText: allDelegated
      ? `${allContentCards.length} içerik kartı (yerel yedek mod)`
      : `${allVirtualClips.length} kesit · ${allContentCards.length} içerik kartı çıkarıldı${fullVisionCacheHits > 0 ? ` (${fullVisionCacheHits} önbellekten)` : ''}${fallbackVideosCount > 0 ? ` · ${fallbackVideosCount} yedek` : ''}`,
    delegatedToDirector: allDelegated,
    borrowedNote,
    note,
    visionCacheHits: fullVisionCacheHits,
    cachedLabels: fullCachedLabels,
    failedVideosCount: fallbackVideosCount,
    fallbackDetails: fallbackDetails.length > 0 ? fallbackDetails : undefined,
  };
}

// ===== AGENT 3: Kurgu Tasarımcısı / Designer (Master Timeline Planner) =====

export async function runDesignerAgent(params: {
  contentCards: MediaContentCard[];
  visualItems: MediaItem[];
  transcripts: AudioTranscriptEntry[];
  speechClips: SpeechClip[];
  mediaNotes: Record<string, DirectorMediaNote>;
  userPrompt: string;
  videoStyle: DirectorVideoStyle;
  format: VideoFormat;
  outputLanguage?: OutputLanguage;
  bgMusicName?: string;
  rulebook?: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  intentSpec?: EditingIntentSpec;
  previousPlan?: DirectorPlanRaw;
  qaFeedback?: QAAuditReport;
  catalogTier?: 'full' | 'compact' | 'ultra';
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  apiPool?: ApiPoolKeyEntry[];
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<{
  plan: DirectorPlanRaw;
  providerUsed: DirectorProvider;
  modelUsed: string;
  summaryText: string;
  borrowedNote?: string;
}> {
  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];

  const tier = params.catalogTier ?? 'compact';
  const catalogBlock =
    tier === 'full'
      ? buildLiveCatalogPromptBlock()
      : tier === 'compact'
        ? buildCompactCatalogPromptBlock()
        : buildUltraCompactCatalogPromptBlock();

  const cardLines =
    params.contentCards.length > 0
      ? params.contentCards
          .map(
            (c, idx) =>
              `- [Kart ${idx + 1}] mediaId="${c.mediaId}" | tür=${c.kind} | etiket="${c.contentTag}" | enerji=${c.energyLevel ?? 'medium'} | duygu=${c.emotion ?? 'dengeli'} | ad="${c.displayName}"${
                c.startSec !== undefined && c.endSec !== undefined
                  ? ` | kesit=${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s (${c.durationSec?.toFixed(1)}sn)`
                  : ''
              }${c.kind === 'video' ? ` | orijinalSes=${c.keepOriginalAudio ? 'KORU (muteVideo:false)' : c.hasSpeech ? 'konuşmalı' : 'opsiyonel'}` : ''} | özet="${c.summary}" | anahtar=${c.keywords.join(',')}`
          )
          .join('\n')
      : 'Görsel veya video kartı yok — yalnızca tipografi, kartlar, liste, istatistik ve kapanış şablonları kullan.';

  const audioTextCap = params.speechClips.length > 5 ? 240 : 320;
  const audioLines =
    params.speechClips.length > 0
      ? params.speechClips
          .map((clip, idx) => {
            const tr = params.transcripts.find((t) => t.clipId === clip.id);
            const pauseHints =
              tr?.pauses && tr.pauses.length > 0
                ? ` | duraklamalar=[${tr.pauses
                    .slice(0, 5)
                    .map((p) => `${p.startSec.toFixed(1)}s(${p.kind === 'topic_break' ? 'konu' : p.kind === 'pause' ? 'durak' : 'nefes'})`)
                    .join(', ')}]`
                : '';
            return `- [Ses ${idx + 1}] clipId="${clip.id}" | mediaId="${clip.mediaId}" | ad="${clip.name}" | süre=${clip.durationSec.toFixed(1)}sn${pauseHints} | metin="${
              tr ? compactDisplayText(tr.fullText, audioTextCap) : 'Metin çözümlenmedi'
            }"`;
          })
          .join('\n')
      : 'Ayrı konuşma ses dosyası yok.';

  const totalSpeechOnlySec = params.speechClips.reduce((sum, c) => sum + c.durationSec, 0);
  const rulebookBlock = params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '';

  // === SURGICAL PATCH MODE: Only fix broken scenes identified by QA Inspector ===
  const isSurgicalPatchMode = Boolean(
    params.previousPlan &&
      Array.isArray(params.previousPlan.scenes) &&
      params.previousPlan.scenes.length > 0 &&
      params.qaFeedback &&
      !params.qaFeedback.passed
  );

  if (isSurgicalPatchMode && params.previousPlan && params.qaFeedback) {
    const criticalIssues = params.qaFeedback.issues.filter((it) => isIssueCriticalBlocking(it));
    const issuesToFix = criticalIssues.length > 0 ? criticalIssues : params.qaFeedback.issues;
    const prevScenes = params.previousPlan.scenes || [];

    const flaggedIndices = new Set<number>();
    let needsGlobalAudioPlacement = false;
    for (const iss of issuesToFix) {
      if (typeof iss.sceneIndex === 'number' && iss.sceneIndex >= 0 && iss.sceneIndex < prevScenes.length) {
        flaggedIndices.add(iss.sceneIndex);
      } else if (iss.category === 'duration_sync' || iss.category === 'subtitle_sync') {
        needsGlobalAudioPlacement = true;
        if (prevScenes.length > 0) flaggedIndices.add(prevScenes.length - 1);
      } else if (iss.category === 'media_mismatch' || iss.category === 'prompt_missing') {
        if (prevScenes.length > 0) flaggedIndices.add(0);
      }
    }
    if (flaggedIndices.size === 0 && prevScenes.length > 0) {
      flaggedIndices.add(0);
    }

    const targetedScenes = Array.from(flaggedIndices)
      .sort((a, b) => a - b)
      .map((idx) => ({
        sceneIndex: idx,
        scene: prevScenes[idx],
      }));

    const patchSystemInstruction = [
      'Sen Wero Studio Kurgu Tasarımcısı (Cerrahi Hata Düzeltme Modu) Ajanısın.',
      params.outputLanguage === 'en'
        ? 'CRITICAL OUTPUT LANGUAGE RULE (ENGLISH CHANNEL MODE): Write ALL viewer-facing scene text fields (title, subtitle, kicker, buttonText, items, cards, extraFields) strictly in natural, punchy ENGLISH with ZERO Turkish words or templates!'
        : '',
      formatRulePriorityForPrompt(true),
      'Kalite Kontrol YALNIZCA belirli sahnelerde veya ses yerleşiminde KRİTİK hata tespit etti.',
      'ALTIN KURAL: Onaylanmış sağlıklı sahnelere KESİNLİKLE DOKUNMA ve TÜM PLANI BAŞTAN YAZMA!',
      'Yalnızca aşağıda verilen hatalı `sceneIndex` numaraları için güncellenmiş sahne nesnelerini `scenePatches` dizisi içinde döndür. Ses yerleşimi hatası varsa `audioPlacements` dizisini de düzelt.',
      'SADECE geçerli JSON döndür:',
      `{
  "audioPlacements": [ { "clipId": "...", "mediaId": "...", "timelineStartSec": 1.2, "reason": "Nefes boşluklu yerleşim" } ],
  "scenePatches": [
    {
      "sceneIndex": 2,
      "type": "media|title|cards|list|stat|cta",
      "templateId": 1,
      "topicTag": "...",
      "title": "...",
      "subtitle": "...",
      "duration": 4.5,
      "transition": "slideLeft",
      "mediaSlots": [{ "mediaId": "...", "fileName": "...", "muteVideo": true, "startOffset": 0 }]
    }
  ]
}`,
    ].join('\n');

    const issueLines = issuesToFix
      .map(
        (it, i) =>
          `${i + 1}. [KRİTİK · ${it.category}]${
            it.sceneIndex !== undefined ? ` Sahne ${it.sceneIndex + 1} (sceneIndex=${it.sceneIndex})` : ''
          }${it.timeRangeLabel ? ` (${it.timeRangeLabel})` : ''}: ${it.message}${
            it.fixInstruction ? ` → ÇÖZÜM: ${it.fixInstruction}` : ''
          }`
      )
      .join('\n');

    const targetedMediaIds = new Set<string>();
    const needsMediaCardsForPatch =
      issuesToFix.some((it) => it.category === 'media_mismatch') ||
      targetedScenes.some((t) => t.scene?.type === 'media');
    for (const t of targetedScenes) {
      if (Array.isArray(t.scene?.mediaSlots)) {
        for (const sl of t.scene.mediaSlots) {
          if (sl?.mediaId) targetedMediaIds.add(sl.mediaId);
        }
      }
    }
    const scopedCards = needsMediaCardsForPatch
      ? params.contentCards
          .filter((c, idx) => targetedMediaIds.has(c.mediaId) || idx < 10)
          .slice(0, 12)
      : [];
    const scopedCardLines =
      scopedCards.length > 0
        ? scopedCards
            .map(
              (c, idx) =>
                `- [Kart ${idx + 1}] mediaId="${c.mediaId}" | tür=${c.kind} | etiket="${c.contentTag}" | enerji=${c.energyLevel ?? 'medium'} | ad="${c.displayName}"${
                  c.startSec !== undefined && c.endSec !== undefined
                    ? ` | kesit=${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s`
                    : ''
                } | özet="${compactDisplayText(c.summary, 90)}"`
            )
            .join('\n')
        : '';

    const patchUserPrompt = [
      rulebookBlock,
      `DÜZELTİLECEK KRİTİK HATALAR (Tur ${params.qaFeedback.round}):\n${issueLines}`,
      needsGlobalAudioPlacement ? `\nSESLER:\n${audioLines}` : '',
      needsGlobalAudioPlacement && Array.isArray(params.previousPlan.audioPlacements)
        ? `\nMEVCUT SES YERLEŞİMLERİ:\n${JSON.stringify(params.previousPlan.audioPlacements)}`
        : '',
      scopedCardLines ? `\nİLGİLİ İÇERİK KARTLARI:\n${scopedCardLines}` : '',
      `\nYALNIZCA BU HATALI SAHNELERİ GÜNCELLE (Diğer ${prevScenes.length - targetedScenes.length} sağlıklı sahne korunacak):\n${JSON.stringify(targetedScenes)}`,
      `\n${buildUltraCompactCatalogPromptBlock()}`,
    ]
      .filter(Boolean)
      .join('\n');

    const llmRes = await invokeAgentLLM({
      agentId: 'designer',
      configs: params.configs,
      allowFallback: params.allowFallback,
      legacyKeys: params.legacyKeys,
      apiPool: params.apiPool,
      rotationKey: 'designer:patch',
      systemInstruction: patchSystemInstruction,
      userPrompt: patchUserPrompt,
      compactUserPrompt: patchUserPrompt,
      modelTier: AGENT_CONTRACTS.designer.modelTier,
      temperature: 0.25,
      session: params.session,
      signal: params.signal,
    });

    const parsedPatch = extractJsonObjectLoose<DirectorDesignerPatchRaw>(llmRes.text);
    if (!parsedPatch) {
      throw new Error('Tasarımcı hata düzeltme yaması üretemedi.');
    }

    const { merged, patchedSceneCount } = mergeDesignerScenePatches(params.previousPlan, parsedPatch);
    if (!Array.isArray(merged.scenes) || merged.scenes.length === 0) {
      throw new Error('Tasarımcı geçerli düzeltme planı üretemedi.');
    }

    return {
      plan: merged,
      providerUsed: llmRes.providerUsed,
      modelUsed: llmRes.modelUsed,
      summaryText: `${patchedSceneCount} hatalı sahne yerinde güncellendi (diğer ${Math.max(0, prevScenes.length - patchedSceneCount)} sahne korundu)`,
      borrowedNote: llmRes.borrowedNote,
    };
  }

  const systemInstruction = [
    'Sen Wero Studio Kurgu Tasarımcısı (Profesyonel Kurgu & Dikkat Eğrisi Mimarı) Ajanısın.',
    params.outputLanguage === 'en'
      ? 'CRITICAL OUTPUT LANGUAGE RULE (ENGLISH CHANNEL MODE): Write ALL viewer-facing on-screen text (title, subtitle, kicker, buttonText, items, cards, unitLabel, extraFields) strictly in natural ENGLISH with ZERO Turkish words or cliché outro phrases ("bye", "thanks for watching", "see you next time", "video is over"). Keep internal engineering fields or instructions clean.'
      : '',
    formatRulePriorityForPrompt(true),
    'ÖNCE HİKÂYE & DİKKAT EĞRİSİNİ KUR (SESİ 0:00’DAN ZORLA DİZME!): Açılış Kancası (0–3 sn içinde en güçlü görsel + merak sorusu/vaat, ASLA boş bekleme ekranı yok) → Konuşma–Görüntü Uyumlu Gelişme → Final Öncesi En Yüksek Enerjili Doruk / Payoff → Kısa, Doğal Kapanış CTA.',
    'PROFESYONEL KURGU KURALLARI:',
    '1. SADECE geçerli JSON nesnesi döndür.',
    '2. GÖRSEL CANLILIK (SESİ KESMEDEN!): Uzun bir konuşma sırasında ekran ASLA 8–10 saniye donmasın! Yatay 16:9 videoda her ~3.5–6.5 sn, dikey 9:16 Shorts’ta her ~1.8–3.2 sn aralığında görsel/kesit/kart/vurgulu şablon değiştir. DİKKAT: `speechClipIds` dizisini SADECE o konuşma bloğunun ilk sahnesine bağla (`audioPlacements` kesintisiz oynar), sonraki görsel değişim sahnelerini aynı konuşmanın üstüne `speechClipIds` eklemeden ardışık diz — konuşma sesini ASLA bölme!',
    '3. 4 SİNYALLİ KONU–GÖRÜNTÜ + KRONOLOJİ EŞLEŞMESİ: Her sahnede şu 4 sinyali birlikte tart: (a) gerçek görsel etiket/Vision özeti, (b) konuşma kök anlamı/eşanlamı, (c) medya doğası (arayüz/ekran/kod anlatılırken statik ekran/kartlar, aksiyon/komik anda hareketli kesit), (d) yönelim uyumu + hikâye kronolojisi (menü/lobi → geliştirme → oynanış → doruk/kazanma → kapanış).',
    '4. KATİ BELİRSİZLİK KURALI: Anlatılan konuya gerçekten uyan görsel/kesit yoksa ASLA rastgele alakasız oynanış videosu koyma! Onun yerine rolüne uygun temiz `cards` (karşılaştırma/vurgulu), `list` (adım adım) veya `stat` (yalnızca gerçek veriden sayısal vurgu) sahnesi üret.',
    '5. ROL TABANLI ŞABLON & TUTARLI GEÇİŞ AİLESİ (2–3 GEÇİŞ DİSİPLİNİ): Şablonu sahnenin rolüne göre seç (`hook`, `comparison`, `step_list`, `stat_highlight`, `emphasis_card`, `closing_cta`). Ardışık iki sahnede asla aynı şablonu veya aynı geçişi tekrarlama; video boyunca tek bir 2–3 geçişlik aile kullan.',
    '6. `visualSelectionReason` alanına neden bu görseli/şablonu seçtiğini izleyici mantığıyla net 1 cümle Türkçe yaz ("AI Kurgu Özeti" panelinde gösterilecek).',
    '7. Prompttaki format, hedef süre/aralık, tempo, üslup, bölüm sırası, zorunlu öğeler ve yasaklı/hariç tutulan unsurların TAMAMINA uy; arka plan müziği için `recommendedBgMusicAutoDuck: true` ayarla.',
    'JSON ŞEMASI:',
    `{
  "summary": "Plan özeti",
  "targetTotalDurationSec": 32.5,
  "audioPlacements": [
    { "clipId": "...", "mediaId": "...", "timelineStartSec": 2.6, "reason": "Açılış sahnesinden sonra girer" }
  ],
  "recommendedPaletteId": "gece-studyo",
  "recommendedBgMotion": "floatingShapes",
  "recommendedShowWaveform": true,
  "recommendedBgMusicVolume": 0.24,
  "recommendedBgMusicAutoDuck": true,
  "recommendedSubtitlePosition": "bottom|top|center",
  "recommendedSubtitlePreset": "shorts_bold|clean_bar|box_highlight|neon_pop",
  "recommendedSubtitleWordsPerLine": ${params.format === '9:16' ? 3 : 5},
  "recommendedSubtitleFontSize": ${params.format === '9:16' ? 54 : 46},
  "scenes": [
    {
      "type": "title|media|cards|list|stat|cta",
      "templateId": 1,
      "topicTag": "giriş/kanca",
      "speechClipIds": ["clip_..."],
      "speechMatch": "Bu sahnede çalan konuşma konusu veya sessiz oynanış",
      "visualSelectionReason": "Neden bu görsel/şablon seçildi",
      "isSilentGameplay": false,
      "title": "...",
      "subtitle": "...",
      "kicker": "...",
      "duration": 3.2,
      "transition": "fade|slideLeft|zoomIn|irisCircle|diagonalWipe",
      "transitionDuration": 0.5,
      "motionStyle": "smooth|bouncy|elastic|sharp",
      "textAnimation": "normal|wordBounce|typewriter|maskSlide|expandFade",
      "mediaSlots": [{ "mediaId": "...", "contentTag": "AI/geliştirme", "muteVideo": true, "startOffset": 0 }],
      "layout": "framed|fullscreen",
      "fit": "contain|cover",
      "showCaption": false
    }
  ]
}`,
  ].join('\n');

  const evidenceBlock = formatSceneEvidenceGraphForAgent(params.evidenceGraph, 16);

  const userPrompt = [
    rulebookBlock,
    evidenceBlock,
    `HEDEF FORMAT: ${params.format} | TARZ: ${styleOption.label} — ${styleOption.promptHint}`,
    `KULLANICI KURGU PROMPTU: ${params.userPrompt.trim() || 'Konu senkronu güçlü, nefes boşluklu ve akıcı Türkçe video planı.'}`,
    totalSpeechOnlySec > 0
      ? `KONUŞMA TOPLAM SÜRESİ (yalnızca referans — video bundan uzun olabilir, sesleri boşluksuz yapıştırma!): ${totalSpeechOnlySec.toFixed(1)} sn`
      : '',
    params.bgMusicName ? `ARKA PLAN MÜZİĞİ: "${params.bgMusicName}" yüklü (konuşmada düşür, geçiş ve eğlence anlarında hafif yükselt)` : '',
    `\nKONUŞMA KLİPLERİ (${params.speechClips.length} adet):\n${audioLines}`,
    `\nİÇERİK KARTLARI (${params.contentCards.length} adet — etiket ve enerjiyle birebir eşleştir):\n${cardLines}`,
    `\n${catalogBlock}`,
  ]
    .filter(Boolean)
    .join('\n');

  const compactUserPrompt = [
    rulebookBlock,
    evidenceBlock,
    `FORMAT: ${params.format} | TARZ: ${styleOption.label}`,
    `PROMPT: ${params.userPrompt.trim().slice(0, 500)}`,
    `SESLER:\n${audioLines}`,
    `KARTLAR:\n${cardLines}`,
    buildUltraCompactCatalogPromptBlock(),
  ]
    .filter(Boolean)
    .join('\n');

  const llmRes = await invokeAgentLLM({
    agentId: 'designer',
    configs: params.configs,
    allowFallback: params.allowFallback,
    legacyKeys: params.legacyKeys,
    apiPool: params.apiPool,
    rotationKey: 'designer:plan',
    systemInstruction,
    userPrompt,
    compactUserPrompt,
    modelTier: AGENT_CONTRACTS.designer.modelTier,
    temperature: 0.4,
    session: params.session,
    signal: params.signal,
  });

  const parsed = extractJsonObjectLoose<DirectorPlanRaw>(llmRes.text);
  if (!parsed || !Array.isArray(parsed.scenes) || parsed.scenes.length === 0) {
    throw new Error('Tasarımcı geçerli bir zaman çizelgesi planı üretemedi.');
  }

  return {
    plan: parsed,
    providerUsed: llmRes.providerUsed,
    modelUsed: llmRes.modelUsed,
    summaryText: `${parsed.scenes.length} sahne · ${Array.isArray(parsed.audioPlacements) ? parsed.audioPlacements.length : 0} zamanlı ses yerleşimi planlandı`,
    borrowedNote: llmRes.borrowedNote,
  };
}

// ===== AGENT 3: Metin & Kanca Yazarı (Gemini / Groq) =====

interface RawCopywriterScenePatch {
  sceneIndex?: number;
  speechSegmentId?: string;
  kicker?: string;
  title?: string;
  subtitle?: string;
  extraFields?: Record<string, string>;
  cards?: Array<{ label?: string; title?: string; description?: string }>;
  items?: Array<{ title?: string; value?: string }>;
  unitLabel?: string;
  channelName?: string;
  handle?: string;
  buttonText?: string;
  // Explicitly recognized only to detect & strip AI-invented timestamps
  startSec?: unknown;
  endSec?: unknown;
  duration?: unknown;
  timelineStartSec?: unknown;
  alignedStartSec?: unknown;
  alignedEndSec?: unknown;
}

interface RawCopywriterPayload {
  summary?: string;
  scenes?: RawCopywriterScenePatch[];
}

export interface CopywriterSpeechBinding {
  sceneIndex: number;
  speechSegmentId?: string;
  allowedSegmentIds: string[];
  alignedStartSec: number;
  alignedEndSec: number;
  alignedSpeechSnippet: string;
}

export interface CopywriterPatchStats {
  updatedCount: number;
  rejectedIdCount: number;
  cleanedFieldCount: number;
  droppedTimeFieldsCount: number;
}

/**
 * Computes code-owned aligned speech bindings per scene so the AI Copywriter
 * receives ONLY the matching speech segment ID & text (never the entire video transcript).
 */
export function buildCopywriterSpeechBindings(
  scenes: DirectorPlanSceneRaw[],
  speechClips?: SpeechClip[],
  subtitles?: SubtitleSegment[]
): CopywriterSpeechBinding[] {
  const subs = Array.isArray(subtitles) ? subtitles : [];
  const clips = Array.isArray(speechClips) ? speechClips : [];
  const bindings: CopywriterSpeechBinding[] = [];
  let cursor = 0;

  for (let idx = 0; idx < scenes.length; idx++) {
    const sc = scenes[idx];
    const dur = Math.max(1.5, Number(sc.duration) || 4);
    const winStart = round3(cursor);
    const winEnd = round3(cursor + dur);
    cursor = winEnd;

    const matchingSubs = subs
      .filter((s) => {
        if (!s?.id || !Array.isArray(s.words) || s.words.length === 0) return false;
        const overlapsWindow = s.endSec > winStart + 0.1 && s.startSec < winEnd - 0.1;
        return overlapsWindow;
      })
      .sort((a, b) => a.startSec - b.startSec);

    if (matchingSubs.length > 0) {
      const allowedIds = matchingSubs.map((s) => s.id);
      const joinedText = matchingSubs
        .map((s) => s.words.map((w) => w.text).join(' ').trim())
        .filter(Boolean)
        .join(' ');
      bindings.push({
        sceneIndex: idx,
        speechSegmentId: matchingSubs[0].id,
        allowedSegmentIds: allowedIds,
        alignedStartSec: round3(matchingSubs[0].startSec),
        alignedEndSec: round3(matchingSubs[matchingSubs.length - 1].endSec),
        alignedSpeechSnippet: compactDisplayText(joinedText, 180),
      });
      continue;
    }

    const boundClipId =
      (typeof sc.speechClipId === 'string' && sc.speechClipId.trim()) ||
      (Array.isArray(sc.speechClipIds) && sc.speechClipIds[0]?.trim()) ||
      '';
    if (boundClipId) {
      const clip = clips.find((c) => c.id === boundClipId);
      const clipSubs = subs
        .filter((s) => s.clipId === boundClipId && s.words?.length > 0)
        .sort((a, b) => a.startSec - b.startSec);
      const snippetText =
        clipSubs.length > 0
          ? clipSubs
              .slice(0, 2)
              .map((s) => s.words.map((w) => w.text).join(' ').trim())
              .join(' ')
          : sc.speechMatch || '';
      bindings.push({
        sceneIndex: idx,
        speechSegmentId: clipSubs[0]?.id || boundClipId,
        allowedSegmentIds: clipSubs.length > 0 ? clipSubs.map((s) => s.id) : [boundClipId],
        alignedStartSec: round3(clip ? clip.timelineStartSec : winStart),
        alignedEndSec: round3(clip ? clip.timelineStartSec + clip.durationSec : winEnd),
        alignedSpeechSnippet: compactDisplayText(snippetText, 180),
      });
      continue;
    }

    bindings.push({
      sceneIndex: idx,
      speechSegmentId: undefined,
      allowedSegmentIds: [],
      alignedStartSec: winStart,
      alignedEndSec: winEnd,
      alignedSpeechSnippet: '',
    });
  }

  return bindings;
}

/**
 * Validates and cleans a single AI-returned copy field:
 * strips forbidden words, rejects empty/placeholder/raw-filename/dangling-ellipsis/bullet-dump strings,
 * and clamps length at clean word boundaries. Falls back safely to existing local text on failure.
 */
export function sanitizeCopywriterTextField(
  rawValue: unknown,
  opts: {
    maxChars: number;
    rulebook?: PromptRulebook;
    fallback?: string;
    allowRawHandle?: boolean;
    userPrompt?: string;
    transcriptText?: string;
  }
): { value: string | undefined; changed: boolean } {
  if (typeof rawValue !== 'string') {
    return { value: opts.fallback, changed: false };
  }
  const normalized = rawValue.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return { value: opts.fallback, changed: true };
  }

  // Reject pipe/bullet tag dumps like "A • B • C" or "x | y | z"
  const separatorHits = (normalized.match(/[•|]/g) || []).length;
  if (separatorHits >= 2 && normalized.split(/[•|]/).every((part) => part.trim().split(/\s+/).length <= 3)) {
    return { value: opts.fallback, changed: true };
  }

  // Reject dangling ellipsis cuts
  let cleaned = normalized.replace(/(?:\.{2,}|…+)\s*$/g, '').trim();
  if (!cleaned) {
    return { value: opts.fallback, changed: true };
  }

  const withoutForbidden = sanitizeForbiddenWords(cleaned, opts.rulebook);
  if (withoutForbidden !== cleaned) {
    cleaned = withoutForbidden;
  }

  if (
    cleaned.length < 2 ||
    isSuspiciousBoilerplateText(cleaned) ||
    (!opts.allowRawHandle && isRawCameraFileName(cleaned)) ||
    isPromptCommandOrLeak(cleaned, opts.userPrompt, {
      transcriptText: opts.transcriptText,
      allowedRequiredWords: opts.rulebook?.requiredWords,
    })
  ) {
    return { value: opts.fallback, changed: true };
  }

  const clamped = compactDisplayText(cleaned, opts.maxChars);
  if (clamped.length < 2) {
    return { value: opts.fallback, changed: true };
  }

  const wasCleaned = clamped !== normalized;
  return { value: clamped, changed: wasCleaned };
}

export async function runCopywriterAgent(params: {
  draft: DirectorPlanRaw;
  format: VideoFormat;
  outputLanguage?: 'tr' | 'en';
  videoStyle: DirectorVideoStyle;
  userPrompt: string;
  transcripts: AudioTranscriptEntry[];
  virtualClips: VirtualVideoClip[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  rulebook?: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  apiPool?: ApiPoolKeyEntry[];
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<{
  draft: DirectorPlanRaw;
  summaryText: string;
  borrowedNote?: string;
  stats?: CopywriterPatchStats;
}> {
  const scenes = Array.isArray(params.draft?.scenes) ? params.draft.scenes : [];
  if (scenes.length === 0) {
    return { draft: params.draft, summaryText: 'Düzenlenecek sahne bulunamadı.' };
  }

  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];

  const bindings = buildCopywriterSpeechBindings(scenes, params.speechClips, params.subtitles);
  const hasAnyAlignedSpeech = bindings.some((b) => Boolean(b.speechSegmentId));

  // Send ONLY minimal editable text fields + aligned speechSegmentId & snippet (zero full-video transcript dump!)
  const sceneBriefs = scenes.map((sc, idx) => {
    const type = (sc.type || 'title') as SceneType;
    const tplId = Number(sc.templateId || 1);
    const schema = getTemplateMultiFieldSchema(type, tplId);
    const binding = bindings[idx];
    return {
      sceneIndex: idx,
      type,
      ...(binding.speechSegmentId
        ? {
            speechSegmentId: binding.speechSegmentId,
            alignedSpeechSnippet: binding.alignedSpeechSnippet,
          }
        : {}),
      ...(sc.topicTag ? { topicTag: sc.topicTag } : {}),
      currentKicker: sc.kicker || '',
      currentTitle: sc.title || '',
      currentSubtitle: sc.subtitle || '',
      ...(schema && schema.length > 0
        ? {
            requiredExtraFields: schema.map((f) => ({ key: f.key, label: f.label })),
            currentExtraFields: sc.extraFields || {},
          }
        : {}),
      ...(type === 'cards' && !schema ? { currentCards: sc.cards || [] } : {}),
      ...(type === 'list' && !schema ? { currentItems: sc.items || [] } : {}),
      ...(type === 'stat' && !schema ? { currentUnitLabel: sc.unitLabel || '', value: sc.value } : {}),
      ...(type === 'cta'
        ? {
            currentChannelName: sc.channelName || '',
            currentHandle: sc.handle || '',
            currentButtonText: sc.buttonText || '',
          }
        : {}),
    };
  });

  // Compact context hint only when no aligned subtitle/clip segments exist at all (never full raw transcript)
  const fallbackTopicHint =
    !hasAnyAlignedSpeech && params.virtualClips.length > 0
      ? compactDisplayText(
          params.virtualClips
            .slice(0, 6)
            .map((c) => c.contentTag || c.displayName)
            .filter(Boolean)
            .join(', '),
          140
        )
      : '';

  const isEn = params.outputLanguage === 'en';
  const systemInstruction = isEn
    ? [
        'You are the Wero Studio Copywriter & Hook Specialist agent.',
        formatRulePriorityForPrompt(true),
        'CRITICAL LANGUAGE RULE: Write ALL viewer-facing on-screen text strictly in natural, punchy ENGLISH (ZERO Turkish words, filler labels, or leaked Turkish templates).',
        'RULES:',
        '1. Return ONLY a valid JSON object.',
        '2. NEVER modify scene order, count, `type`, `templateId`, `duration`, `mediaSlots`, or transitions; NEVER emit timing fields.',
        '3. LOCK IDs: If `speechSegmentId` is provided, return the EXACT same ID.',
        '4. Do NOT parrot subtitles verbatim; craft complementary headline hooks.',
        '5. No cut-off sentences ending with "...", fake stats, or cliché filler.',
        '6. Fill ALL `requiredExtraFields` keys cleanly in English; no placeholders like "New Chapter" or "Channel Name".',
        '7. First scene opens with a strong topic-grounded hook. Closing CTA must be a curiosity-driven next-video bridge — NEVER write "bye", "thanks for watching", "see you in the next one", "see you", or "video is over".',
        params.format === '9:16'
          ? '8. For 9:16 vertical Shorts, keep headlines short, complete, and punchy in English.'
          : '8. For 16:9 horizontal YouTube, write clear, balanced, compelling English headlines and subtitles.',
        '9. ZERO PROMPT LEAK: NEVER copy technical editing instructions into on-screen text.',
        'JSON SCHEMA:',
        '{ "summary": "Short English summary", "scenes": [ { "sceneIndex": 0, "speechSegmentId": "exact ID if present", "kicker": "...", "title": "...", "subtitle": "...", "extraFields": { "key": "value" }, "cards": [{ "label": "01", "title": "...", "description": "..." }], "items": [{ "title": "...", "value": "..." }], "unitLabel": "...", "channelName": "...", "handle": "...", "buttonText": "Subscribe" } ] }',
      ].join('\n')
    : [
        'Sen Wero Studio Metin & Kanca Yazarı (Ekran Metni ve Başlık Uzmanı) Ajanısın.',
        formatRulePriorityForPrompt(true),
        'Görevin: Onaylanan sahnelerin yazı alanlarını dikkat çekici, eksiksiz ve doğal Türkçeyle güçlendirmek.',
        'KURALLAR:',
        '1. SADECE geçerli JSON nesnesi döndür.',
        '2. Sahne sırasını, sayısını, `type`, `templateId`, `duration`, `mediaSlots` ve geçişleri ASLA değiştirme; `startSec`, `endSec`, `duration`, `timelineStartSec` gibi zaman alanları ASLA üretme.',
        '3. KİMİ/ID KİLİDİ: Bir sahnede `speechSegmentId` verilmişse yanıtında BİREBİR aynı `speechSegmentId` değerini döndür; yeni ID uydurma ve eşleşmeyen sahneye ID yazma.',
        '4. ALTYAZIYI PAPAĞAN GİBİ KOPYALAMA! Verilen `alignedSpeechSnippet` içeriğini birebir tekrarlamak yerine tamamlayıcı vurgu başlıkları ve merak kancaları yaz.',
        '5. CÜMLELERİ ASLA YARIDA KESME ve KLİŞE YAZMA! "kelime1 • kelime2" gibi kopuk diziler, sonu "..." ile biten yarım cümleler, uydurma puan/yüzde/istatistik veya "harika anlar / şok gelişme / hoş geldiniz" gibi klişe dolgu ifadeleri yazma.',
        '6. Her çoklu alanlı şablonda (`requiredExtraFields`) verilen TÜM anahtarları eksiksiz doldur; boş, yer tutucu veya "Yeni Bölüm / Kendi Medyanız / Kanal Adınız" gibi kalıp metin üretme.',
        '7. İlk sahnede videonun gerçek konusundan çıkan güçlü bir merak kancası kur; kapanış CTA kısa ve yönlendirici olsun ("görüşürüz", "hoşça kalın", "kendinize iyi bakın", "bay bay", "izlediğiniz için teşekkürler", "video burada bitti" YAZMA; uydurma video adı vermeden merak uyandıran bir sonraki video köprüsü kur). Başlık (`title`), alt başlık (`subtitle`) ve rozet (`kicker`) birbirini tekrar etmesin.',
        params.format === '9:16'
          ? '8. 9:16 dikey Shorts formatı için başlıkları tam anlamlı, kısa ve vurucu Türkçe cümleler halinde tut.'
          : '8. 16:9 yatay video formatı için net, güçlü ve dengeli Türkçe başlıklar ve açıklamalar yaz.',
        '9. Promptta verilen ton, kanal kimliği, ZORUNLU ve YASAKLI kelime kurallarına harfiyen uy!',
        '10. KRİTİK YASAK — PROMPT SIZINTISI SIFIR: Kullanıcının kurgu promptu yalnızca teknik/yaratıcı YÖNERGEDİR. "Bu bir denemedir", "kırmızı arka plan ekle", "hızlı geçiş yap", "Shorts olsun" gibi prompt cümlelerini veya komutlarını ASLA sahne başlığına, alt başlığa veya kart metinlerine kopyalama! Ekran metinlerini sadece videodaki konuşma (alignedSpeechSnippet) ve görsel içerik etiketlerinden türet.',
        'JSON ŞEMASI:',
        '{ "summary": "Kısa Türkçe özet", "scenes": [ { "sceneIndex": 0, "speechSegmentId": "varsa birebir aynı ID", "kicker": "...", "title": "...", "subtitle": "...", "extraFields": { "key": "değer" }, "cards": [{ "label": "01", "title": "...", "description": "..." }], "items": [{ "title": "...", "value": "..." }], "unitLabel": "...", "channelName": "...", "handle": "...", "buttonText": "..." } ] }',
      ].join('\n');

  const evidenceBlock = formatSceneEvidenceGraphForAgent(params.evidenceGraph, 12);
  const compactCopyPrompt = [
    params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
    evidenceBlock,
    `FORMAT: ${params.format} | TARZ: ${styleOption.label}`,
    `KULLANICI YÖNERGESİ (BU METNİ EKRANA KOPYALAMA, SADECE TARZ/TON REFERANSI OLARAK KULLAN): ${compactDisplayText(params.userPrompt || 'Akıcı Türkçe video metinleri yaz.', 320)}`,
    fallbackTopicHint ? `KONU ETİKETLERİ: ${fallbackTopicHint}` : '',
    `DOLDURULACAK SAHNE YAZILARI (${sceneBriefs.length}):\n${JSON.stringify(sceneBriefs)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const llmRes = await invokeAgentLLM({
    agentId: 'copywriter',
    configs: params.configs,
    allowFallback: params.allowFallback,
    legacyKeys: params.legacyKeys,
    apiPool: params.apiPool,
    rotationKey: 'copywriter',
    systemInstruction,
    userPrompt: compactCopyPrompt,
    compactUserPrompt: compactCopyPrompt,
    modelTier: AGENT_CONTRACTS.copywriter.modelTier,
    temperature: 0.65,
    session: params.session,
    signal: params.signal,
  });

  const parsed = extractJsonObjectLoose<RawCopywriterPayload>(llmRes.text);
  const patches = Array.isArray(parsed?.scenes) ? parsed!.scenes! : [];
  if (patches.length === 0) {
    return {
      draft: params.draft,
      summaryText: 'Mevcut metinler korundu.',
      borrowedNote: llmRes.borrowedNote,
      stats: { updatedCount: 0, rejectedIdCount: 0, cleanedFieldCount: 0, droppedTimeFieldsCount: 0 },
    };
  }

  const titleCap = params.format === '9:16' ? 110 : 150;
  const subCap = params.format === '9:16' ? 200 : 260;
  let updatedCount = 0;
  let rejectedIdCount = 0;
  let cleanedFieldCount = 0;
  let droppedTimeFieldsCount = 0;

  const mergedScenes: DirectorPlanSceneRaw[] = scenes.map((orig, idx) => {
    const binding = bindings[idx];
    const patch = patches.find((p) => p?.sceneIndex === idx);
    if (!patch || typeof patch !== 'object') {
      return binding.speechSegmentId ? { ...orig, speechSegmentId: binding.speechSegmentId } : orig;
    }

    // Track & ignore any AI-invented timestamp fields
    const forbiddenTimeKeys: Array<keyof RawCopywriterScenePatch> = [
      'startSec',
      'endSec',
      'duration',
      'timelineStartSec',
      'alignedStartSec',
      'alignedEndSec',
    ];
    for (const tk of forbiddenTimeKeys) {
      if (patch[tk] !== undefined) droppedTimeFieldsCount += 1;
    }

    // Enforce strict speechSegmentId lock
    const returnedId = typeof patch.speechSegmentId === 'string' ? patch.speechSegmentId.trim() : '';
    if (binding.speechSegmentId) {
      const allowedSet = new Set(binding.allowedSegmentIds);
      if (!returnedId || !allowedSet.has(returnedId)) {
        rejectedIdCount += 1;
        return { ...orig, speechSegmentId: binding.speechSegmentId };
      }
    } else if (returnedId) {
      // Unbound scene must NOT accept a fabricated speech segment ID
      rejectedIdCount += 1;
      return orig;
    }

    const next: DirectorPlanSceneRaw = {
      ...orig,
      ...(binding.speechSegmentId ? { speechSegmentId: binding.speechSegmentId } : {}),
    };

    const copyTranscriptText = params.transcripts
      .map((t) => t.fullText)
      .filter(Boolean)
      .join(' ');

    if (patch.kicker !== undefined) {
      const res = sanitizeCopywriterTextField(patch.kicker, {
        maxChars: 56,
        rulebook: params.rulebook,
        fallback: orig.kicker,
        userPrompt: params.userPrompt,
        transcriptText: copyTranscriptText,
      });
      if (res.changed) cleanedFieldCount += 1;
      next.kicker = res.value;
    }
    if (patch.title !== undefined) {
      const res = sanitizeCopywriterTextField(patch.title, {
        maxChars: titleCap,
        rulebook: params.rulebook,
        fallback: orig.title,
        userPrompt: params.userPrompt,
        transcriptText: copyTranscriptText,
      });
      if (res.changed) cleanedFieldCount += 1;
      next.title = res.value;
    }
    if (patch.subtitle !== undefined) {
      const res = sanitizeCopywriterTextField(patch.subtitle, {
        maxChars: subCap,
        rulebook: params.rulebook,
        fallback: orig.subtitle,
        userPrompt: params.userPrompt,
        transcriptText: copyTranscriptText,
      });
      if (res.changed) cleanedFieldCount += 1;
      next.subtitle = res.value;
    }

    if (patch.extraFields && typeof patch.extraFields === 'object') {
      const origExtra = orig.extraFields && typeof orig.extraFields === 'object' ? orig.extraFields : {};
      const mergedExtra: Record<string, unknown> = { ...origExtra };
      for (const [k, v] of Object.entries(patch.extraFields)) {
        const res = sanitizeCopywriterTextField(v, {
          maxChars: 120,
          rulebook: params.rulebook,
          fallback: typeof origExtra[k] === 'string' ? (origExtra[k] as string) : undefined,
          userPrompt: params.userPrompt,
          transcriptText: copyTranscriptText,
        });
        if (res.changed) cleanedFieldCount += 1;
        if (res.value) mergedExtra[k] = res.value;
      }
      next.extraFields = mergedExtra;
    }

    if (orig.type === 'cards' && Array.isArray(patch.cards) && patch.cards.length > 0) {
      const safeCards = patch.cards
        .map((c, ci) => {
          const origCard = orig.cards?.[ci];
          const tRes = sanitizeCopywriterTextField(c?.title, {
            maxChars: 72,
            rulebook: params.rulebook,
            fallback: origCard?.title,
          });
          const dRes = sanitizeCopywriterTextField(c?.description, {
            maxChars: 120,
            rulebook: params.rulebook,
            fallback: origCard?.description,
          });
          const lRes = sanitizeCopywriterTextField(c?.label, {
            maxChars: 24,
            rulebook: params.rulebook,
            fallback: origCard?.label,
          });
          if (tRes.changed) cleanedFieldCount += 1;
          if (dRes.changed) cleanedFieldCount += 1;
          if (lRes.changed) cleanedFieldCount += 1;
          if (!tRes.value) return null;
          return {
            ...(lRes.value ? { label: lRes.value } : {}),
            title: tRes.value,
            ...(dRes.value ? { description: dRes.value } : {}),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (safeCards.length > 0) {
        next.cards = safeCards;
      }
    }

    if (orig.type === 'list' && Array.isArray(patch.items) && patch.items.length > 0) {
      const safeItems = patch.items
        .map((it, li) => {
          const origItem = orig.items?.[li];
          const tRes = sanitizeCopywriterTextField(it?.title, {
            maxChars: 80,
            rulebook: params.rulebook,
            fallback: origItem?.title,
          });
          const vRes = sanitizeCopywriterTextField(it?.value, {
            maxChars: 40,
            rulebook: params.rulebook,
            fallback: origItem?.value,
          });
          if (tRes.changed) cleanedFieldCount += 1;
          if (vRes.changed) cleanedFieldCount += 1;
          if (!tRes.value) return null;
          return {
            title: tRes.value,
            ...(vRes.value ? { value: vRes.value } : {}),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));
      if (safeItems.length > 0) {
        next.items = safeItems;
      }
    }

    if (orig.type === 'stat' && patch.unitLabel !== undefined) {
      const uRes = sanitizeCopywriterTextField(patch.unitLabel, {
        maxChars: 48,
        rulebook: params.rulebook,
        fallback: orig.unitLabel,
      });
      if (uRes.changed) cleanedFieldCount += 1;
      next.unitLabel = uRes.value;
    }

    if (orig.type === 'cta') {
      if (patch.channelName !== undefined) {
        const chRes = sanitizeCopywriterTextField(patch.channelName, {
          maxChars: 48,
          rulebook: params.rulebook,
          fallback: orig.channelName,
        });
        if (chRes.changed) cleanedFieldCount += 1;
        next.channelName = chRes.value;
      }
      if (patch.handle !== undefined) {
        const hRes = sanitizeCopywriterTextField(patch.handle, {
          maxChars: 40,
          rulebook: params.rulebook,
          fallback: orig.handle,
          allowRawHandle: true,
        });
        if (hRes.changed) cleanedFieldCount += 1;
        next.handle = hRes.value;
      }
      if (patch.buttonText !== undefined) {
        const bRes = sanitizeCopywriterTextField(patch.buttonText, {
          maxChars: 36,
          rulebook: params.rulebook,
          fallback: orig.buttonText,
        });
        if (bRes.changed) cleanedFieldCount += 1;
        next.buttonText = bRes.value;
      }
    }

    updatedCount += 1;
    return next;
  });

  const cleanSummaryRes = sanitizeCopywriterTextField(parsed?.summary, {
    maxChars: 180,
    rulebook: params.rulebook,
    fallback: params.draft.summary,
  });

  const statNotes: string[] = [];
  if (rejectedIdCount > 0) statNotes.push(`${rejectedIdCount} uyumsuz ID reddedildi`);
  if (cleanedFieldCount > 0) statNotes.push(`${cleanedFieldCount} alan temizlendi`);
  if (droppedTimeFieldsCount > 0) statNotes.push(`${droppedTimeFieldsCount} uydurma zaman alanı yok sayıldı`);

  return {
    draft: {
      ...params.draft,
      ...(cleanSummaryRes.value ? { summary: cleanSummaryRes.value } : {}),
      scenes: mergedScenes,
    },
    summaryText: `${updatedCount} sahnenin başlık ve yazı alanları ID kilidiyle güçlendirildi${
      statNotes.length > 0 ? ` (${statNotes.join(', ')})` : ''
    }`,
    borrowedNote: llmRes.borrowedNote,
    stats: {
      updatedCount,
      rejectedIdCount,
      cleanedFieldCount,
      droppedTimeFieldsCount,
    },
  };
}

// ===== AGENT 4: Kalite Kontrol & Senkron (Gemini / Groq) =====

interface RawQAPayload {
  passed?: boolean;
  summary?: string;
  issues?: Array<{
    category?: string;
    severity?: string;
    isCritical?: boolean;
    sceneIndex?: number;
    timeRangeLabel?: string;
    fixInstruction?: string;
    message?: string;
  }>;
}

const VALID_QA_CATEGORIES = new Set<QAAuditIssue['category']>([
  'empty_field',
  'media_mismatch',
  'duration_sync',
  'subtitle_sync',
  'transition',
  'prompt_missing',
  'copy_quality',
]);

export interface QAInspectorResult {
  report: QAAuditReport;
  borrowedNote?: string;
  delegatedNote?: string;
}

export async function runQAInspectorAgent(params: {
  draft: DirectorPlanRaw;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  totalAudioSec: number;
  subtitleEndSec: number;
  virtualClips: VirtualVideoClip[];
  transcripts: AudioTranscriptEntry[];
  contentCards?: MediaContentCard[];
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  format?: VideoFormat;
  rulebook?: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  intentSpec?: EditingIntentSpec;
  userPrompt: string;
  round: number;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  apiPool?: ApiPoolKeyEntry[];
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<QAInspectorResult> {
  // Layer 1: Exact deterministic inspection (zero hallucination)
  const deterministicIssues = auditAssembledProjectPlan({
    raw: params.draft,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    totalAudioSec: params.totalAudioSec,
    subtitleEndSec: params.subtitleEndSec,
    virtualClips: params.virtualClips,
    contentCards: params.contentCards,
    speechClips: params.speechClips,
    subtitles: params.subtitles,
    format: params.format,
    rulebook: params.rulebook,
    evidenceGraph: params.evidenceGraph,
    intentSpec: params.intentSpec,
    allowSilentGaps: true,
    userPrompt: params.userPrompt,
  });

  // Layer 2: Semantic AI review for prompt completeness, pacing, clip match, transition flow
  let aiIssues: QAAuditIssue[] = [];
  let aiSummary = '';
  let borrowedNote: string | undefined;
  let delegatedNote: string | undefined;

  try {
    const compactDraft = {
      scenes: (params.draft.scenes || []).map((sc, idx) => ({
        sceneIndex: idx,
        type: sc.type,
        templateId: sc.templateId,
        duration: sc.duration,
        transition: sc.transition,
        topicTag: sc.topicTag,
        title: sc.title ? compactDisplayText(sc.title, 72) : undefined,
        subtitle: sc.subtitle ? compactDisplayText(sc.subtitle, 96) : undefined,
        mediaIds: Array.isArray(sc.mediaSlots)
          ? sc.mediaSlots.map((sl) => ({ mediaId: sl.mediaId, startOffset: sl.startOffset }))
          : undefined,
        filledExtraKeys: sc.extraFields ? Object.keys(sc.extraFields).length : undefined,
      })),
    };

    const cardSummary =
      params.contentCards && params.contentCards.length > 0
        ? params.contentCards
            .slice(0, 20)
            .map((c) => `- mediaId="${c.mediaId}" [${c.contentTag}] (${c.kind}): ${compactDisplayText(c.summary, 80)}`)
            .join('\n')
        : params.virtualClips.length > 0
          ? params.virtualClips
              .slice(0, 14)
              .map((c) => `- mediaId="${c.mediaId}" [${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s]: ${compactDisplayText(c.description, 80)}`)
              .join('\n')
          : 'Görsel/kesit yok';

    const systemInstruction = [
      'Sen Wero Studio İnsan Gözü Kalite Kontrol & Senkron Denetçisisin.',
      formatRulePriorityForPrompt(true),
      'Planı aşağıdaki 6 İNSAN GÖZÜ KURALINA ve prompt niyetine göre denetle; KRİTİK HATA ile KÜÇÜK/ÖZNEL PÜRÜZÜ kesin ayır:',
      'KRİTİK HATA (severity: "high", isCritical: true — YALNIZCA BUNLAR DÜZELTME TURU TETİKLER):',
      '1) Ses–görüntü konu uyuşmazlığı veya kanıtta gerçek sayı yokken uydurma `stat`/puan kartı kullanımı.',
      '2) Zayıf açılış: İlk 2.5 sn boş, düşük enerjili veya kancasız başlıyor.',
      '3) Görsel boğma: Hareketli video karesi devasa/ağır opak metin kutusuyla kapatılıyor veya yatay 16:9 kare dikey telefon çerçevesine sıkıştırılıyor.',
      '4) Konuşma seslerinin 0:00’dan nefes boşluğu bırakmadan yığılması / çakışması veya boş/siyah sahne.',
      '5) Okunamayacak metin yoğunluğu (kısa sahneye sığmayacak kadar uzun yazı) veya altyazı taşması.',
      '6) Prompt sızıntısı (yönerge cümlelerinin ekrana yazılması) veya yasaklı/zorunlu EditingIntentSpec ihlali.',
      'KÜÇÜK/ÖZNEL NOTLAR (severity: "low"|"medium", isCritical: false): Monoton 3+ ardışık sahne enerjisi veya küçük geçiş/stil önerileri.',
      'Her kritik sorunda tam `sceneIndex` (0-tabanlı), `timeRangeLabel` ("0:04-0:08") ve somut `fixInstruction` ver. Kritik sorun yoksa `passed: true` döndür.',
      'SADECE geçerli JSON nesnesi döndür:',
      '{ "passed": true, "summary": "Kısa Türkçe denetim özeti", "issues": [ { "category": "empty_field|media_mismatch|duration_sync|subtitle_sync|transition|prompt_missing|copy_quality", "severity": "high|medium|low", "isCritical": true, "sceneIndex": 0, "timeRangeLabel": "0:04-0:08", "message": "Somut hata açıklaması", "fixInstruction": "Tam olarak nasıl düzeltilecek" } ] }',
    ].join('\n');

    const transcriptDigest =
      params.transcripts.length > 0
        ? compactDisplayText(params.transcripts.map((t) => t.fullText).join(' '), 480)
        : '';

    const qaEvidenceBlock = formatSceneEvidenceGraphForAgent(params.evidenceGraph, 14);
    const userPrompt = [
      params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
      qaEvidenceBlock,
      `DENETİM TURU: ${params.round}`,
      `KULLANICI PROMPTU: ${compactDisplayText(params.userPrompt || 'Eksiksiz, konu senkronlu ve akıcı Türkçe kurgu.', 360)}`,
      params.totalAudioSec > 0
        ? `SON KONUŞMA BİTİŞ: ${params.totalAudioSec.toFixed(1)} sn | ALTYAZI BİTİŞ: ${params.subtitleEndSec.toFixed(1)} sn`
        : 'SES DOSYASI: Yok',
      `MEVCUT GÖRSEL/VİDEO SAYISI: ${params.visualItems.length}`,
      `MEDYA ÖZETİ:\n${cardSummary}`,
      Array.isArray(params.draft.audioPlacements) && params.draft.audioPlacements.length > 0
        ? `SES YERLEŞTİRME PLANI:\n${JSON.stringify(params.draft.audioPlacements)}`
        : '',
      transcriptDigest ? `KONUŞMA ÖZETİ: ${transcriptDigest}` : '',
      deterministicIssues.length > 0
        ? `\nOTOMATİK TESPİT EDİLEN SORUNLAR (${deterministicIssues.length}):\n${deterministicIssues.map((it, i) => `${i + 1}. [${it.isCritical ? 'KRİTİK' : 'NOT'}] ${it.timeRangeLabel ? `[${it.timeRangeLabel}] ` : ''}${it.message}`).join('\n')}`
        : '\nOTOMATİK KONTROL: Temiz geçti.',
      `\nDENETLENECEK KURGU PLANI:\n${JSON.stringify(compactDraft)}`,
    ]
      .filter(Boolean)
      .join('\n');

    const llmRes = await invokeAgentLLM({
      agentId: 'qaInspector',
      configs: params.configs,
      allowFallback: params.allowFallback,
      legacyKeys: params.legacyKeys,
      apiPool: params.apiPool,
      rotationKey: `qaInspector:${params.round}`,
      systemInstruction,
      userPrompt,
      compactUserPrompt: userPrompt,
      modelTier: AGENT_CONTRACTS.qaInspector.modelTier,
      temperature: 0.15,
      session: params.session,
      signal: params.signal,
    });

    if (llmRes.borrowedNote) {
      borrowedNote = llmRes.borrowedNote;
    }

    const parsed = extractJsonObjectLoose<RawQAPayload>(llmRes.text);
    if (parsed) {
      aiSummary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
      if (Array.isArray(parsed.issues)) {
        aiIssues = parsed.issues
          .filter((it) => typeof it?.message === 'string' && it.message.trim().length > 4)
          .slice(0, 8)
          .map((it) => {
            const category = VALID_QA_CATEGORIES.has(it.category as QAAuditIssue['category'])
              ? (it.category as QAAuditIssue['category'])
              : 'copy_quality';
            const severity: QAAuditIssue['severity'] =
              it.severity === 'high' || it.severity === 'medium' || it.severity === 'low'
                ? it.severity
                : 'medium';
            const rawSceneIdx =
              typeof it.sceneIndex === 'number' && Number.isFinite(it.sceneIndex)
                ? Math.round(it.sceneIndex)
                : undefined;
            const provisional: QAAuditIssue = {
              category,
              severity,
              isCritical:
                category === 'transition' || category === 'copy_quality'
                  ? false
                  : typeof it.isCritical === 'boolean'
                    ? it.isCritical
                    : severity === 'high',
              sceneIndex: rawSceneIdx,
              timeRangeLabel:
                typeof it.timeRangeLabel === 'string' && it.timeRangeLabel.trim()
                  ? it.timeRangeLabel.trim().slice(0, 24)
                  : undefined,
              fixInstruction:
                typeof it.fixInstruction === 'string' && it.fixInstruction.trim()
                  ? it.fixInstruction.trim().slice(0, 180)
                  : undefined,
              message: it.message!.trim(),
            };
            provisional.isCritical = isIssueCriticalBlocking(provisional);
            return provisional;
          });
      }
    }
  } catch (err) {
    if (params.signal?.aborted) {
      throw new Error('İşlem iptal edildi.');
    }
    // If QA AI keys are exhausted/unavailable, deterministic checks still protect the video!
    delegatedNote = summarizeVideoFallbackReason(err, params.session);
  }

  // Merge deterministic + AI issues without duplicating nearly identical messages
  const mergedIssues: QAAuditIssue[] = [...deterministicIssues];
  for (const aiItem of aiIssues) {
    const norm = aiItem.message.toLocaleLowerCase('tr-TR').slice(0, 48);
    const exists = mergedIssues.some((d) =>
      d.message.toLocaleLowerCase('tr-TR').includes(norm.slice(0, 28))
    );
    if (!exists) {
      mergedIssues.push(aiItem);
    }
  }

  mergedIssues.sort((a, b) => Number(isIssueCriticalBlocking(b)) - Number(isIssueCriticalBlocking(a)));

  const scored = scoreDirectorPlan({ raw: params.draft, issues: mergedIssues });
  const criticalIssues = mergedIssues.filter((it) => isIssueCriticalBlocking(it));
  const minorNotes = mergedIssues
    .filter((it) => !isIssueCriticalBlocking(it))
    .map((it) => it.message)
    .slice(0, 6);

  // ONLY critical issues trigger a QA repair round; minor subjective hints pass cleanly as notes!
  const passed = scored.criticalCount === 0;

  return {
    report: {
      passed,
      statusLabel: passed ? 'Geçti' : 'Düzeltme Gerekli',
      round: params.round,
      criticalCount: scored.criticalCount,
      minorCount: scored.minorCount,
      qualityScore: scored.qualityScore,
      minorNotes,
      summary:
        aiSummary ||
        (passed
          ? minorNotes.length > 0
            ? `Kritik hata yok (${minorNotes.length} küçük not dikkate alındı).`
            : 'Tüm sahneler, yazılar, kesitler ve senkron kontrolleri temiz geçti.'
          : `${criticalIssues.length} kritik hata için hedefli düzeltme istendi.`),
      issues: mergedIssues.slice(0, 12),
    },
    borrowedNote,
    delegatedNote,
  };
}

interface HybridClipEnrichPayload {
  clips?: Array<{
    clipId?: string;
    contentTag?: string;
    summary?: string;
    keywords?: string[];
    emotion?: string;
    energyLevel?: 'low' | 'medium' | 'high';
    visualType?: 'oynanış' | 'arayüz' | 'görsel';
    hasSpeech?: boolean;
    keepOriginalAudio?: boolean;
  }>;
  images?: Array<{
    mediaId?: string;
    contentTag?: string;
    summary?: string;
    keywords?: string[];
    emotion?: string;
    energyLevel?: 'low' | 'medium' | 'high';
    visualType?: 'oynanış' | 'arayüz' | 'görsel';
  }>;
}

/**
 * Hybrid Vision Co-Agent (Kesit & Görsel Etiketleyici):
 * Local sequential scanner extracted timestamped video segments cleanly without overflowing tablet RAM.
 * AI inspects compact compressed real JPEG frames for EVERY uploaded image and EVERY extracted video clip
 * in sequential batches of 6 frames via healthy Gemini Vision keys in the Central Pool.
 */
export async function runHybridClipEnricherAgent(params: {
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  videoItems: MediaItem[];
  imageItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  userPrompt: string;
  transcripts: AudioTranscriptEntry[];
  rulebook?: PromptRulebook;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey: string; geminiApiKey: string };
  apiPool?: ApiPoolKeyEntry[];
  session: AgentSessionContext;
  signal?: AbortSignal;
  skipVision?: boolean;
  onBatchProgress?: (info: { done: number; total: number; detail: string }) => void;
}): Promise<{
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  enrichedCount: number;
  summaryText: string;
  borrowedNote?: string;
  fallbackNote?: string;
  hadPartialFailure?: boolean;
  fallbackDetails?: VideoFallbackDetail[];
  visionCacheHits: number;
  cachedLabels: string[];
  cachedMediaIds: string[];
}> {
  const nextClips = params.virtualClips.map((c) => ({ ...c }));
  const nextCards = params.contentCards.map((c) => ({ ...c }));
  const allImageCards = nextCards.filter((c) => c.kind === 'image');

  if (nextClips.length === 0 && allImageCards.length === 0) {
    return {
      virtualClips: nextClips,
      contentCards: nextCards,
      enrichedCount: 0,
      summaryText: 'Etiketlenecek medya bulunamadı.',
      visionCacheHits: 0,
      cachedLabels: [],
      cachedMediaIds: [],
    };
  }

  const videoFpById = new Map<string, string>();
  for (const vid of params.videoItems) {
    videoFpById.set(vid.id, buildMediaFingerprint(vid));
  }
  const imageFpById = new Map<string, string>();
  for (const img of params.imageItems) {
    imageFpById.set(img.id, buildMediaFingerprint(img));
  }

  type VisionWorkItem =
    | { kind: 'clip'; clip: VirtualVideoClip }
    | { kind: 'image'; card: MediaContentCard };

  const isHighConfidenceLocalCandidate = (
    confidenceLevel?: 'high' | 'uncertain',
    confidenceScore?: number
  ): boolean =>
    confidenceLevel === 'high' ||
    (confidenceLevel !== 'uncertain' && typeof confidenceScore === 'number' && confidenceScore >= 0.68);

  const workItems: VisionWorkItem[] = [];
  let visionCacheHits = 0;
  let highConfidenceSkippedCount = 0;
  let enrichedCount = 0;
  const cachedLabels: string[] = [];
  const cachedMediaIds: string[] = [];

  // 1. Check device-local Vision tag cache first (0 API calls on re-runs!)
  for (const clip of nextClips) {
    const fp = videoFpById.get(clip.mediaId);
    const cached = fp ? getCachedVisionTag(fp, clip.startSec, clip.endSec) : null;
    if (cached) {
      clip.contentTag = cached.contentTag;
      clip.description = cached.summary || clip.description;
      if (cached.keywords.length > 0) clip.keywords = cached.keywords;
      clip.energyLevel = cached.energyLevel;
      clip.emotion = cached.emotion;
      if (typeof cached.hasSpeech === 'boolean') clip.hasSpeech = cached.hasSpeech;
      if (typeof cached.keepOriginalAudio === 'boolean') {
        clip.keepOriginalAudio = cached.keepOriginalAudio;
      }
      if (cached.visualKindHint) clip.visualKindHint = cached.visualKindHint;
      clip.confidenceLevel = cached.confidenceLevel;
      clip.confidenceScore = cached.confidenceScore;

      const matchingCard = nextCards.find(
        (card) =>
          card.mediaId === clip.mediaId &&
          (card.startSec === undefined || Math.abs(card.startSec - clip.startSec) < 0.25)
      );
      if (matchingCard) {
        matchingCard.contentTag = cached.contentTag;
        matchingCard.summary = cached.summary || matchingCard.summary;
        if (cached.keywords.length > 0) matchingCard.keywords = cached.keywords;
        matchingCard.energyLevel = cached.energyLevel;
        matchingCard.emotion = cached.emotion;
        if (typeof cached.hasSpeech === 'boolean') matchingCard.hasSpeech = cached.hasSpeech;
        if (typeof cached.keepOriginalAudio === 'boolean') {
          matchingCard.keepOriginalAudio = cached.keepOriginalAudio;
        }
        if (cached.visualKindHint) matchingCard.visualKindHint = cached.visualKindHint;
        matchingCard.confidenceLevel = cached.confidenceLevel;
        matchingCard.confidenceScore = cached.confidenceScore;
      }
      visionCacheHits += 1;
      enrichedCount += 1;
      cachedMediaIds.push(`${clip.mediaId}:${clip.startSec.toFixed(1)}-${clip.endSec.toFixed(1)}`);
      cachedLabels.push(`${clip.displayName} (Vision)`);
      params.session.usageTracker?.recordCacheHit(1);
    } else if (isHighConfidenceLocalCandidate(clip.confidenceLevel, clip.confidenceScore)) {
      highConfidenceSkippedCount += 1;
    } else {
      workItems.push({ kind: 'clip', clip });
    }
  }

  for (const imgCard of allImageCards) {
    const fp = imageFpById.get(imgCard.mediaId);
    const cached = fp ? getCachedVisionTag(fp) : null;
    if (cached) {
      imgCard.contentTag = cached.contentTag;
      imgCard.summary = cached.summary || imgCard.summary;
      if (cached.keywords.length > 0) imgCard.keywords = cached.keywords;
      imgCard.energyLevel = cached.energyLevel;
      imgCard.emotion = cached.emotion;
      if (cached.visualKindHint) imgCard.visualKindHint = cached.visualKindHint;
      imgCard.confidenceLevel = cached.confidenceLevel;
      imgCard.confidenceScore = cached.confidenceScore;
      visionCacheHits += 1;
      enrichedCount += 1;
      cachedMediaIds.push(imgCard.mediaId);
      cachedLabels.push(`${imgCard.displayName} (Vision)`);
      params.session.usageTracker?.recordCacheHit(1);
    } else if (isHighConfidenceLocalCandidate(imgCard.confidenceLevel, imgCard.confidenceScore)) {
      highConfidenceSkippedCount += 1;
    } else {
      workItems.push({ kind: 'image', card: imgCard });
    }
  }

  if (workItems.length === 0) {
    logStage02(
      'INFO',
      'stage_02_done',
      0,
      `uncertain=0 high_conf_skipped=${highConfidenceSkippedCount} cached=${visionCacheHits}`
    );
    const readyCount = visionCacheHits + highConfidenceSkippedCount;
    const readyDetail =
      visionCacheHits > 0 && highConfidenceSkippedCount > 0
        ? `${visionCacheHits} önbellek + ${highConfidenceSkippedCount} yüksek güvenli medya hazır (0 API)`
        : highConfidenceSkippedCount > 0
          ? `${highConfidenceSkippedCount} yüksek güvenli medya korundu, Vision atlandı (0 API)`
          : `${visionCacheHits} görsel/kesit etiketi önbellekten yüklendi (0 API)`;
    const readySummary =
      visionCacheHits > 0 && highConfidenceSkippedCount > 0
        ? `Vision optimize: ${visionCacheHits} önbellekten, ${highConfidenceSkippedCount} yüksek güvenli medya yerel olarak korundu (0 API).`
        : highConfidenceSkippedCount > 0
          ? `Yerel güven yeterli: ${highConfidenceSkippedCount} yüksek güvenli medya korundu (Vision 0 API).`
          : `Vision önbelleği: ${visionCacheHits} görsel ve kesit etiketi hazır (0 API).`;
    params.onBatchProgress?.({
      done: readyCount,
      total: readyCount,
      detail: readyDetail,
    });
    return {
      virtualClips: nextClips,
      contentCards: nextCards,
      enrichedCount,
      summaryText: readySummary,
      visionCacheHits,
      cachedLabels,
      cachedMediaIds,
    };
  }

  if (params.skipVision) {
    logStage02('INFO', 'stage_02_done', 0, `skipVision=true cached=${visionCacheHits} local=${workItems.length} high_conf_skipped=${highConfidenceSkippedCount}`);
    params.onBatchProgress?.({
      done: workItems.length + visionCacheHits,
      total: workItems.length + visionCacheHits,
      detail: 'Hızlı yerel etiketleme kullanıldı (Vision atlandı).',
    });
    return {
      virtualClips: nextClips,
      contentCards: nextCards,
      enrichedCount,
      summaryText: `Hızlı yerel etiketleme: ${nextClips.length + allImageCards.length} medya hazır (Vision atlandı).`,
      visionCacheHits,
      cachedLabels,
      cachedMediaIds,
    };
  }

  // Single safe Vision batch (max 6 evenly sampled representative frames, 1/1)
  // over uncertain/low-confidence candidates only so Android/low-RAM devices stay fast.
  const sampledWorkItems = selectEvenlySampledItems(workItems, MAX_LONG_VIDEO_VISION_FRAMES);
  const BATCH_SIZE = 6;
  const totalBatches = Math.ceil(sampledWorkItems.length / BATCH_SIZE);
  const stage02StartMs = Date.now();
  const throttledProgress = createThrottledCallback(
    (info: { done: number; total: number; detail: string }) => params.onBatchProgress?.(info),
    450
  );
  const compactTopicCue = compactDisplayText(
    params.userPrompt.trim() ||
      (params.transcripts.length > 0 ? params.transcripts[0].fullText : ''),
    140
  );

  const systemInstruction = [
    'Sen Wero Studio Gerçek Görsel Okuyucu (Gemini Vision) Etiketleyici Ajanısın.',
    formatRulePriorityForPrompt(true),
    'Sana verilen HER video kesiti karesine ve HER görsele bizzat bak! Dosya adına veya sadece hareket skoruna göre ASLA tahmin yürütme.',
    'KESİN KURAL: Medya dosya adlarını yalnızca hangi klibin ne olduğunu anlamak için oku; hiçbir dosya adını, uzantıyı (.mp4, .jpg, .png) veya teknik kimliği `contentTag`, `summary` veya `keywords` içine ASLA yazma.',
    'Gördüğün içeriğe göre her biri için: net Türkçe `contentTag` (örn. "menü/lobi", "AI/geliştirme", "oynanış", "komik tepki", "bomba anı", "ekran görüntüsü", "kod/ayar", "kapanış"), 1 cümle `summary`, `keywords` (2-5 kelime), `visualType` ("oynanış"|"arayüz"|"görsel"), `energyLevel` ("low"|"medium"|"high"), `emotion`, video ise `hasSpeech` ve `keepOriginalAudio` döndür.',
    'SADECE geçerli JSON nesnesi döndür:',
    `{
  "clips": [
    { "clipId": "...", "contentTag": "oynanış", "visualType": "oynanış", "energyLevel": "high", "summary": "...", "keywords": ["..."], "emotion": "heyecanlı", "hasSpeech": false, "keepOriginalAudio": true }
  ],
  "images": [
    { "mediaId": "...", "contentTag": "AI/geliştirme", "visualType": "arayüz", "energyLevel": "medium", "summary": "...", "keywords": ["..."], "emotion": "bilgilendirici" }
  ]
}`,
  ].join('\n');

  let borrowedNote: string | undefined;
  let hadFailure = false;
  let freshEnrichedCount = 0;
  const hybridFallbackDetails: VideoFallbackDetail[] = [];

  for (let bIdx = 0; bIdx < totalBatches; bIdx++) {
    throwIfAborted(params.signal);
    const batch = sampledWorkItems.slice(bIdx * BATCH_SIZE, (bIdx + 1) * BATCH_SIZE);
    const batchClips = batch
      .filter((w): w is { kind: 'clip'; clip: VirtualVideoClip } => w.kind === 'clip')
      .map((w) => w.clip);
    const batchImages = batch
      .filter((w): w is { kind: 'image'; card: MediaContentCard } => w.kind === 'image')
      .map((w) => w.card);

    logStage02(
      'INFO',
      'batch_start',
      Date.now() - stage02StartMs,
      `hybrid grup ${bIdx + 1}/${totalBatches} clips=${batchClips.length} images=${batchImages.length}`
    );
    throttledProgress.call({
      done: bIdx * BATCH_SIZE,
      total: sampledWorkItems.length,
      detail: `Vision ile ${sampledWorkItems.length} temsilci görsel/kesit inceleniyor (grup ${bIdx + 1}/${totalBatches})`,
    });

    const decodeStartMs = Date.now();
    logStage02(
      'INFO',
      'frame_decode_start',
      decodeStartMs - stage02StartMs,
      `clips=${batchClips.length} images=${batchImages.length}`
    );
    const batchFrames: MultimodalFrame[] = [];
    const clipsByMedia = new Map<string, VirtualVideoClip[]>();
    for (const clip of batchClips) {
      const arr = clipsByMedia.get(clip.mediaId) ?? [];
      arr.push(clip);
      clipsByMedia.set(clip.mediaId, arr);
    }

    for (const [mediaId, mediaClips] of clipsByMedia.entries()) {
      throwIfAborted(params.signal);
      const vid = params.videoItems.find((v) => v.id === mediaId);
      if (!vid) continue;
      try {
        const grabbed = await extractFramesAtTimestamps({
          url: vid.url,
          timestampsSec: mediaClips.map((c) => ({
            clipId: c.id,
            timeSec:
              typeof c.peakTimeSec === 'number' && Number.isFinite(c.peakTimeSec)
                ? c.peakTimeSec
                : round3((c.startSec + c.endSec) / 2),
            label: `[VideoKesit clipId="${c.id}" mediaId="${c.mediaId}" ${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s] ${c.displayName}`,
          })),
          maxDim: 240,
          signal: params.signal,
        });
        for (const f of grabbed) {
          batchFrames.push({
            label: f.label,
            base64Jpeg: f.base64Jpeg,
            timeSec: f.timeSec,
          });
        }
      } catch {
        if (params.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        // Skip unreadable video frame grab without aborting other clips in this batch
      }
      await yieldWithPaint();
    }

    for (const imgCard of batchImages) {
      throwIfAborted(params.signal);
      const imgItem = params.imageItems.find((i) => i.id === imgCard.mediaId);
      if (!imgItem) continue;
      try {
        const b64 = await renderImageUrlToJpegBase64(imgItem.url, 260);
        if (b64) {
          batchFrames.push({
            label: `[Görsel mediaId="${imgCard.mediaId}"] ${imgCard.displayName}`,
            base64Jpeg: b64,
          });
        }
      } catch {
        // Non-fatal
      }
      await yieldWithPaint();
    }

    logStage02(
      'INFO',
      'frame_decode_end',
      Date.now() - decodeStartMs,
      `decoded=${batchFrames.length}/${batch.length}`
    );

    if (batchFrames.length === 0) continue;

    const clipLines = batchClips
      .map(
        (c) =>
          `- clipId="${c.id}" | mediaId="${c.mediaId}" | aralık=${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s | enerjiİpucu=${c.energyLevel ?? 'medium'} | ad="${c.displayName}"`
      )
      .join('\n');

    const imgLines = batchImages
      .map((c) => `- mediaId="${c.mediaId}" | ad="${c.displayName}" | not="${params.mediaNotes[c.mediaId]?.note ?? ''}"`)
      .join('\n');

    const userPrompt = [
      compactTopicCue ? `KONU İPUCU: ${compactTopicCue}` : '',
      clipLines ? `BU GRUPTAKİ VİDEO KESİTLERİ (${batchClips.length}):\n${clipLines}` : '',
      imgLines ? `BU GRUPTAKİ GÖRSELLER (${batchImages.length}):\n${imgLines}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const batchFilenames = [
      ...batchClips.map((c) => c.displayName),
      ...batchImages.map((c) => c.displayName),
    ];

    try {
      const groupRes = await runVisionGroupWithTimeout({
        groupLabel: `vision_group_${bIdx + 1}`,
        timeoutMs: VISION_GROUP_TIMEOUT_MS,
        parentSignal: params.signal,
        task: (groupSignal) =>
          invokeAgentLLM({
            agentId: 'clipExtractor',
            configs: params.configs,
            allowFallback: params.allowFallback,
            legacyKeys: params.legacyKeys,
            apiPool: params.apiPool,
            rotationKey: `clipExtractor:hybrid:${bIdx}`,
            systemInstruction,
            userPrompt,
            compactUserPrompt: userPrompt,
            frames: batchFrames,
            frameIntro: `Grup ${bIdx + 1}/${totalBatches}: Aşağıdaki gerçek kareleri bizzat görerek her birini doğru etiketle.`,
            modelTier: AGENT_CONTRACTS.clipExtractor.modelTier,
            temperature: 0.2,
            session: params.session,
            signal: groupSignal,
          }),
      });

      if (groupRes.ok === false) {
        if (params.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        const errObj = 'error' in groupRes ? groupRes.error : undefined;
        throw errObj instanceof Error
          ? errObj
          : new Error(`Vision grup ${bIdx + 1}/${totalBatches} zaman aşımına uğradı.`);
      }

      const llmRes = groupRes.value;
      if (llmRes.borrowedNote && !borrowedNote) {
        borrowedNote = llmRes.borrowedNote;
      }

      const parsed = extractJsonObjectLoose<HybridClipEnrichPayload>(llmRes.text);
      if (parsed && Array.isArray(parsed.clips)) {
        for (const item of parsed.clips) {
          if (!item?.clipId) continue;
          const clip = nextClips.find((c) => c.id === item.clipId);
          if (!clip) continue;
          const tag = sanitizeMediaFilenameLeak(sanitizeVisionField(item.contentTag, 40), batchFilenames);
          const summary = sanitizeMediaFilenameLeak(sanitizeVisionField(item.summary, 140), batchFilenames);
          const keywords = Array.isArray(item.keywords)
            ? item.keywords
                .map((k) => sanitizeMediaFilenameLeak(sanitizeVisionField(k, 32), batchFilenames))
                .filter((k) => k.length > 1)
                .slice(0, 5)
            : [];
          const emotion = sanitizeVisionField(item.emotion, 28);
          const visualHint: 'action' | 'static_screen' | 'balanced' =
            item.visualType === 'arayüz'
              ? 'static_screen'
              : item.visualType === 'oynanış'
                ? 'action'
                : inferVisualKindHintFromTag(`${tag || clip.contentTag || ''} ${summary || clip.description}`);

          if (tag) clip.contentTag = tag;
          if (summary) clip.description = summary;
          if (keywords.length > 0) clip.keywords = keywords;
          if (emotion) clip.emotion = emotion;
          if (item.energyLevel === 'low' || item.energyLevel === 'medium' || item.energyLevel === 'high') {
            clip.energyLevel = item.energyLevel;
          }
          if (typeof item.hasSpeech === 'boolean') clip.hasSpeech = item.hasSpeech;
          if (typeof item.keepOriginalAudio === 'boolean') clip.keepOriginalAudio = item.keepOriginalAudio;
          clip.visualKindHint = visualHint;
          clip.confidenceLevel = 'high';
          clip.confidenceScore = 0.94;

          const matchingCard = nextCards.find(
            (card) =>
              card.mediaId === clip.mediaId &&
              (card.startSec === undefined || Math.abs(card.startSec - clip.startSec) < 0.25)
          );
          if (matchingCard) {
            if (tag) matchingCard.contentTag = tag;
            if (summary) matchingCard.summary = summary;
            if (keywords.length > 0) matchingCard.keywords = keywords;
            if (emotion) matchingCard.emotion = emotion;
            matchingCard.energyLevel = clip.energyLevel;
            matchingCard.hasSpeech = clip.hasSpeech;
            matchingCard.keepOriginalAudio = clip.keepOriginalAudio;
            matchingCard.visualKindHint = visualHint;
            matchingCard.confidenceLevel = 'high';
            matchingCard.confidenceScore = 0.94;
          }
          enrichedCount += 1;
          freshEnrichedCount += 1;
          const vfp = videoFpById.get(clip.mediaId);
          if (vfp && clip.contentTag) {
            setCachedVisionTag(
              vfp,
              {
                contentTag: clip.contentTag,
                summary: clip.description,
                keywords: clip.keywords ?? [],
                energyLevel: clip.energyLevel ?? 'medium',
                emotion: clip.emotion ?? 'dengeli',
                hasSpeech: clip.hasSpeech,
                keepOriginalAudio: clip.keepOriginalAudio,
                visualKindHint: clip.visualKindHint,
                confidenceLevel: 'high',
                confidenceScore: 0.94,
              },
              clip.startSec,
              clip.endSec
            );
          }
        }
      }

      if (parsed && Array.isArray(parsed.images)) {
        for (const item of parsed.images) {
          if (!item?.mediaId) continue;
          const imgCard = nextCards.find((c) => c.mediaId === item.mediaId && c.kind === 'image');
          if (!imgCard) continue;
          const tag = sanitizeMediaFilenameLeak(sanitizeVisionField(item.contentTag, 40), batchFilenames);
          const summary = sanitizeMediaFilenameLeak(sanitizeVisionField(item.summary, 140), batchFilenames);
          const keywords = Array.isArray(item.keywords)
            ? item.keywords
                .map((k) => sanitizeMediaFilenameLeak(sanitizeVisionField(k, 32), batchFilenames))
                .filter((k) => k.length > 1)
                .slice(0, 5)
            : [];
          const emotion = sanitizeVisionField(item.emotion, 28);
          const visualHint: 'action' | 'static_screen' | 'balanced' =
            item.visualType === 'arayüz'
              ? 'static_screen'
              : item.visualType === 'oynanış'
                ? 'action'
                : inferVisualKindHintFromTag(`${tag || imgCard.contentTag} ${summary || imgCard.summary}`);

          if (tag) imgCard.contentTag = tag;
          if (summary) imgCard.summary = summary;
          if (keywords.length > 0) imgCard.keywords = keywords;
          if (emotion) imgCard.emotion = emotion;
          if (item.energyLevel === 'low' || item.energyLevel === 'medium' || item.energyLevel === 'high') {
            imgCard.energyLevel = item.energyLevel;
          }
          imgCard.visualKindHint = visualHint;
          imgCard.confidenceLevel = 'high';
          imgCard.confidenceScore = 0.94;
          enrichedCount += 1;
          freshEnrichedCount += 1;
          const ifp = imageFpById.get(imgCard.mediaId);
          if (ifp && imgCard.contentTag) {
            setCachedVisionTag(ifp, {
              contentTag: imgCard.contentTag,
              summary: imgCard.summary,
              keywords: imgCard.keywords ?? [],
              energyLevel: imgCard.energyLevel ?? 'medium',
              emotion: imgCard.emotion ?? 'bilgilendirici',
              visualKindHint: imgCard.visualKindHint,
              confidenceLevel: 'high',
              confidenceScore: 0.94,
            });
          }
        }
      }
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      hadFailure = true;
      const fbReason = summarizeVideoFallbackReason(err, params.session);
      for (const bc of batchClips) {
        if (!hybridFallbackDetails.some((d) => d.mediaId === bc.mediaId)) {
          hybridFallbackDetails.push({
            mediaId: bc.mediaId,
            displayName: bc.displayName,
            reason: fbReason,
          });
        }
      }
      for (const bi of batchImages) {
        if (!hybridFallbackDetails.some((d) => d.mediaId === bi.mediaId)) {
          hybridFallbackDetails.push({
            mediaId: bi.mediaId,
            displayName: bi.displayName,
            reason: fbReason,
          });
        }
      }
    } finally {
      // Immediately release batch JPEG strings from tablet RAM & flush deferred cache writes once
      batchFrames.length = 0;
      flushAnalysisCachePersist();
      await yieldWithPaint();
    }
  }

  throttledProgress.flush();
  logStage02(
    'INFO',
    'stage_02_done',
    Date.now() - stage02StartMs,
    `enriched=${enrichedCount}/${workItems.length + visionCacheHits} sampled=${sampledWorkItems.length}`
  );

  const totalItems = workItems.length + visionCacheHits;
  const hybNamesPreview = hybridFallbackDetails
    .slice(0, 3)
    .map((d) => `${d.displayName} (${d.reason})`)
    .join('; ');
  const hybExtra =
    hybridFallbackDetails.length > 3 ? ` +${hybridFallbackDetails.length - 3} medya daha.` : '';
  return {
    virtualClips: nextClips,
    contentCards: nextCards,
    enrichedCount,
    summaryText:
      enrichedCount > 0
        ? `Hibrit Vision: ${enrichedCount}/${totalItems} görsel ve kesit etiketlendi${visionCacheHits > 0 ? ` (${visionCacheHits} önbellekten)` : ''}${hadFailure ? ' · kısmi yerel yedek' : ''}.`
        : 'Yerel medya etiketleri doğrulandı.',
    borrowedNote,
    fallbackNote:
      hadFailure && freshEnrichedCount === 0
        ? hybNamesPreview
          ? `Vision yanıt vermedi; yerel etiketler kullanıldı: ${hybNamesPreview}${hybExtra}`
          : 'API havuzunda uygun Gemini Vision anahtarı yanıt vermedi; yerel medya etiketleri kullanıldı.'
        : hadFailure && freshEnrichedCount > 0
          ? hybNamesPreview
            ? `Bazı Vision paketleri yedek moda düştü: ${hybNamesPreview}${hybExtra}`
            : 'Bazı Vision paketleri yanıt vermedi; kalan medya yerel etiketlerle tamamlandı.'
          : undefined,
    hadPartialFailure: hadFailure,
    fallbackDetails: hybridFallbackDetails.length > 0 ? hybridFallbackDetails : undefined,
    visionCacheHits,
    cachedLabels,
    cachedMediaIds,
  };
}

/**
 * Hybrid Co-Agent (Kurgu Tasarımcısı İnce Ayar):
 * Local designer already created the complete pacing, pauses, transitions, templates and music balance.
 * AI performs ONE lightweight pass returning only surgical `scenePatches` to tighten speech-to-visual topic matching.
 */
export async function runHybridDesignerRefinerAgent(params: {
  localPlan: DirectorPlanRaw;
  contentCards: MediaContentCard[];
  transcripts: AudioTranscriptEntry[];
  speechClips: SpeechClip[];
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  userPrompt: string;
  format: VideoFormat;
  outputLanguage?: OutputLanguage;
  rulebook?: PromptRulebook;
  evidenceGraph?: SceneEvidenceGraph;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey: string; geminiApiKey: string };
  apiPool?: ApiPoolKeyEntry[];
  session: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<{
  plan: DirectorPlanRaw;
  providerUsed?: DirectorProvider;
  modelUsed?: string;
  patchedCount: number;
  summaryText: string;
  borrowedNote?: string;
  fallbackNote?: string;
}> {
  const localScenes = Array.isArray(params.localPlan.scenes) ? params.localPlan.scenes : [];
  if (localScenes.length === 0) {
    return {
      plan: params.localPlan,
      patchedCount: 0,
      summaryText: 'Yerel plan korundu.',
    };
  }

  const cardLines =
    params.contentCards.length > 0
      ? params.contentCards
          .slice(0, 28)
          .map(
            (c, idx) =>
              `- [Kart ${idx + 1}] mediaId="${c.mediaId}" | tür=${c.kind} | etiket="${c.contentTag}" | ad="${c.displayName}"${
                c.startSec !== undefined ? ` | startOffset=${c.startSec.toFixed(1)}` : ''
              } | özet="${c.summary}"`
          )
          .join('\n')
      : 'Görsel kartı yok.';

  const speechLines =
    params.speechClips.length > 0
      ? params.speechClips
          .map((clip, idx) => {
            const tr = params.transcripts.find((t) => t.clipId === clip.id);
            const placement = params.localPlan.audioPlacements?.find(
              (p) => (p.clipId && p.clipId === clip.id) || (p.mediaId && p.mediaId === clip.mediaId)
            );
            const start = placement?.timelineStartSec ?? clip.timelineStartSec;
            return `- [Ses ${idx + 1}] clipId="${clip.id}" | başlangıç=${start.toFixed(1)}s | süre=${clip.durationSec.toFixed(1)}s | metin="${
              tr ? tr.fullText.slice(0, 280) : clip.name
            }"`;
          })
          .join('\n')
      : 'Konuşma sesi yok.';

  const sceneSummary = localScenes.map((s, idx) => ({
    sceneIndex: idx,
    type: s.type,
    templateId: s.templateId,
    duration: s.duration,
    topicTag: s.topicTag,
    speechMatch: s.speechMatch,
    title: s.title,
    subtitle: s.subtitle,
    mediaSlots: (s.mediaSlots ?? []).map((sl) => ({
      mediaId: sl.mediaId,
      muteVideo: sl.muteVideo,
      startOffset: sl.startOffset,
    })),
  }));

  const systemInstruction = [
    'Sen Wero Studio Hibrit Kurgu Tasarımcısı (Konu–Görsel & Kronoloji İnce Ayar) Ajanısın.',
    params.outputLanguage === 'en'
      ? 'CRITICAL OUTPUT LANGUAGE RULE (ENGLISH CHANNEL MODE): Write any patched viewer-facing `title` or `subtitle` fields strictly in natural ENGLISH with ZERO Turkish words or templates.'
      : '',
    formatRulePriorityForPrompt(true),
    'Yerel tasarımcı tüm dikkat eğrisini, görsel canlılık ritmini, nefes boşluklarını, rol tabanlı şablonları ve müzik dengesini ZATEN kurdu.',
    'Görevin: Özellikle "uncertain" veya belirsiz sahnelerde konuşma metniyle ekrandaki görselin 4 sinyalli uyumunu ve hikâye kronolojisini (menü/lobi → açıklama → oynanış → doruk → kapanış) kontrol edip YALNIZCA daha isabetli eşleşme gereken sahnelere küçük `scenePatches` döndürmek.',
    'KURALLAR:',
    '1. SADECE `scenePatches` içinde değiştirmek istediğin `sceneIndex` için `mediaSlots` (geçerli mediaId + startOffset), `topicTag`, `speechMatch`, `visualSelectionReason` veya kısa `title`/`subtitle` uyarlaması ver.',
    '2. Konuşma ile görsel arasında gerçek anlam bağı yoksa asla rastgele oynanış videosu atama; yerel kart/tipografi düzenine dokunma.',
    '3. `type`, `templateId`, `duration`, `transition` değerlerini DEĞİŞTİRME; boş slot bırakma; ses yerleşimi zaten iyi ise `audioPlacements` gönderme. Yasaklı kelimelere kesinlikle uy.',
    '4. SADECE geçerli JSON döndür:',
    `{
  "scenePatches": [
    {
      "sceneIndex": 1,
      "topicTag": "AI/geliştirme",
      "speechMatch": "AI altyapısından bahsedilen cümle",
      "visualSelectionReason": "Konuşmadaki yapay zeka vurgusu ile arayüz ekranı doğrudan eşleştiği için seçildi.",
      "mediaSlots": [{ "mediaId": "...", "muteVideo": true, "startOffset": 4.2 }]
    }
  ]
}`,
  ].join('\n');

  const hybEvidenceBlock = formatSceneEvidenceGraphForAgent(params.evidenceGraph, 14);
  const userPrompt = [
    params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
    hybEvidenceBlock,
    `FORMAT: ${params.format} | PROMPT: ${params.userPrompt.trim().slice(0, 320) || 'Doğal ve senkronlu kurgu'}`,
    `KONUŞMA & ZAMAN ÇİZELGESİ:\n${speechLines}`,
    `ELDEKİ MEDYA KARTLARI:\n${cardLines}`,
    `YEREL PLAN SAHNELERİ:\n${JSON.stringify(sceneSummary)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const llmRes = await invokeAgentLLM({
      agentId: 'designer',
      configs: params.configs,
      allowFallback: params.allowFallback,
      legacyKeys: params.legacyKeys,
      apiPool: params.apiPool,
      rotationKey: 'designer:hybrid',
      systemInstruction,
      userPrompt,
      compactUserPrompt: userPrompt,
      modelTier: AGENT_CONTRACTS.designer.modelTier,
      temperature: 0.2,
      session: params.session,
      signal: params.signal,
    });

    const parsedPatch = extractJsonObjectLoose<DirectorDesignerPatchRaw>(llmRes.text);
    if (!parsedPatch || !Array.isArray(parsedPatch.scenePatches) || parsedPatch.scenePatches.length === 0) {
      return {
        plan: params.localPlan,
        providerUsed: llmRes.providerUsed,
        modelUsed: llmRes.modelUsed,
        patchedCount: 0,
        summaryText: 'Yerel kurgu iskeleti zaten dengeli bulundu.',
        borrowedNote: llmRes.borrowedNote,
      };
    }

    const validMediaIds = new Set(params.visualItems.map((v) => v.id));
    const safePatches = parsedPatch.scenePatches
      .filter((p) => p && typeof p.sceneIndex === 'number' && p.sceneIndex >= 0 && p.sceneIndex < localScenes.length)
      .map((p) => {
        const orig = localScenes[Math.round(p.sceneIndex)];
        const safeMediaSlots =
          Array.isArray(p.mediaSlots) && p.mediaSlots.length > 0 && validMediaIds.size > 0
            ? p.mediaSlots.filter((sl) => sl?.mediaId && validMediaIds.has(sl.mediaId))
            : undefined;
        return {
          ...p,
          type: orig.type,
          templateId: orig.templateId,
          duration: orig.duration,
          transition: orig.transition,
          transitionDuration: orig.transitionDuration,
          transitionDirection: orig.transitionDirection,
          motionStyle: orig.motionStyle,
          textAnimation: orig.textAnimation,
          mediaSlots:
            safeMediaSlots && safeMediaSlots.length > 0 ? safeMediaSlots : orig.mediaSlots,
        };
      });

    const { merged, patchedSceneCount } = mergeDesignerScenePatches(params.localPlan, {
      scenePatches: safePatches,
    });
    const polished = applyMinorInPlacePolishes(merged, params.rulebook, params.format).draft;

    return {
      plan: polished,
      providerUsed: llmRes.providerUsed,
      modelUsed: llmRes.modelUsed,
      patchedCount: patchedSceneCount,
      summaryText:
        patchedSceneCount > 0
          ? `Yerel iskelet üzerine ${patchedSceneCount} sahnede AI konu-görüntü ince ayarı uygulandı.`
          : 'Yerel kurgu planı onaylandı.',
      borrowedNote: llmRes.borrowedNote,
    };
  } catch (err) {
    if (params.signal?.aborted) {
      throw new Error('İşlem iptal edildi.');
    }
    return {
      plan: params.localPlan,
      patchedCount: 0,
      summaryText: 'Yerel kurgu planı korundu.',
      fallbackNote: summarizeVideoFallbackReason(err, params.session),
    };
  }
}
