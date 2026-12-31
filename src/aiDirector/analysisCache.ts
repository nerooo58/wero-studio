import { AudioBeatMap } from '../engine/beatAnalyzer';
import { MediaItem } from '../types';
import { AudioEnergyMap, LocalImageAnalysis, LocalVideoAnalysis, VideoSamplePoint } from './localAnalyzer';
import { AudioTranscriptEntry } from './types';

const CACHE_STORAGE_KEY = 'wero_studio_analysis_cache_v1';
const MAX_CACHE_ENTRIES = 60;
const MAX_CACHE_BYTES = 1_800_000; // ~1.8 MB safe budget for Android WebView localStorage
const MAX_STORED_SIGNATURE_SAMPLES = 40;
const MAX_TRANSCRIPT_SEGMENTS = 600;

export interface CachedVisionTag {
  contentTag: string;
  summary: string;
  keywords: string[];
  energyLevel: 'low' | 'medium' | 'high';
  emotion: string;
  hasSpeech?: boolean;
  keepOriginalAudio?: boolean;
  visualKindHint?: 'action' | 'static_screen' | 'balanced';
  confidenceLevel: 'high' | 'uncertain';
  confidenceScore: number;
  updatedAt: number;
}

interface SerializedSamplePoint {
  timeSec: number;
  motionDelta: number;
  brightness: number;
  detailScore: number;
  isSceneBoundary: boolean;
  sigB64?: string;
}

export interface CachedVideoAnalysis {
  durationSec: number;
  wasCappedAtOneHour: boolean;
  sceneBoundariesSec: number[];
  audioEnergy: AudioEnergyMap | null;
  averageMotion: number;
  visualKindHint: 'action' | 'static_screen' | 'balanced';
  samples: SerializedSamplePoint[];
  updatedAt: number;
}

export interface CachedImageAnalysis {
  aspectRatio: number;
  orientation: 'landscape' | 'portrait' | 'square';
  detailScore: number;
  brightness: number;
  visualKindHint: 'action' | 'static_screen' | 'balanced';
  sigB64?: string;
  updatedAt: number;
}

export interface CachedTranscriptRecord {
  mediaId?: string;
  fileName: string;
  displayName: string;
  durationSec: number;
  timelineStartSec: number;
  fullText: string;
  wordCount: number;
  segments: AudioTranscriptEntry['segments'];
  pauses?: AudioTranscriptEntry['pauses'];
  updatedAt: number;
}

export interface CachedFocalPoint {
  x: number;
  y: number;
  confidence: number;
  updatedAt: number;
}

type CacheEntryKind = 'video' | 'image' | 'transcript' | 'vision' | 'beat' | 'focal';

interface CacheEnvelopeEntry {
  key: string;
  kind: CacheEntryKind;
  lastUsedAt: number;
  approxBytes: number;
  video?: CachedVideoAnalysis;
  image?: CachedImageAnalysis;
  transcript?: CachedTranscriptRecord;
  vision?: CachedVisionTag;
  beat?: AudioBeatMap;
  focal?: CachedFocalPoint;
}

interface AnalysisCacheStore {
  version: 1;
  entries: Record<string, CacheEnvelopeEntry>;
}

export interface AnalysisCacheStats {
  entryCount: number;
  transcriptCount: number;
  videoCount: number;
  imageCount: number;
  visionCount: number;
  approxBytes: number;
}

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      const ls = (globalThis as unknown as { localStorage?: Storage }).localStorage;
      if (ls) return ls;
    }
  } catch {
    return null;
  }
  return null;
}

function uint8ToBase64(bytes: Uint8Array | null | undefined): string | undefined {
  if (!bytes || bytes.length === 0) return undefined;
  try {
    if (typeof btoa === 'function') {
      const CHUNK_SIZE = 0x2000;
      const chunks: string[] = [];
      for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
        const slice = bytes.subarray(i, i + CHUNK_SIZE);
        chunks.push(String.fromCharCode(...slice));
      }
      return btoa(chunks.join(''));
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function base64ToUint8(b64: string | undefined): Uint8Array | null {
  if (!b64 || typeof b64 !== 'string') return null;
  try {
    if (typeof atob === 'function') {
      const binary = atob(b64);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
  } catch {
    return null;
  }
  return null;
}

function fnv1aHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/**
 * Generates a deterministic, collision-resistant local fingerprint for a media file
 * based on kind, filename, byte size, rounded duration, and optional lastModified timestamp.
 */
export function buildMediaFingerprint(
  item: Pick<MediaItem, 'kind' | 'name' | 'size' | 'duration' | 'lastModified'>,
  durationHintSec?: number
): string {
  const durRaw =
    typeof durationHintSec === 'number' && Number.isFinite(durationHintSec) && durationHintSec > 0
      ? durationHintSec
      : typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0
        ? item.duration
        : 0;
  const durBucket = durRaw > 0 ? Math.round(durRaw * 10) : 0;
  const mod =
    typeof item.lastModified === 'number' && Number.isFinite(item.lastModified) && item.lastModified > 0
      ? Math.round(item.lastModified)
      : 0;
  const nameNorm = (item.name || '').trim().toLowerCase();
  const sizeNum = Number.isFinite(item.size) ? Math.max(0, Math.round(item.size)) : 0;
  const raw = `${item.kind}|${nameNorm}|${sizeNum}|d${durBucket}|m${mod}`;
  return `fp_${item.kind[0] || 'm'}_${fnv1aHash(raw)}_${sizeNum.toString(36)}`;
}

/**
 * Generates a time-bucketed fingerprint key for a specific video clip segment's Vision tag.
 */
export function buildVisionClipCacheKey(
  mediaFp: string,
  startSec?: number,
  endSec?: number
): string {
  if (
    typeof startSec === 'number' &&
    Number.isFinite(startSec) &&
    typeof endSec === 'number' &&
    Number.isFinite(endSec)
  ) {
    return `vis:${mediaFp}:${Math.round(startSec * 2)}-${Math.round(endSec * 2)}`;
  }
  return `vis:${mediaFp}:full`;
}

let memoryStoreCache: AnalysisCacheStore | null = null;

function createEmptyStore(): AnalysisCacheStore {
  return { version: 1, entries: {} };
}

function readStore(): AnalysisCacheStore {
  if (memoryStoreCache) return memoryStoreCache;
  const storage = getStorage();
  if (!storage) {
    memoryStoreCache = createEmptyStore();
    return memoryStoreCache;
  }
  try {
    const raw = storage.getItem(CACHE_STORAGE_KEY);
    if (!raw) {
      memoryStoreCache = createEmptyStore();
      return memoryStoreCache;
    }
    const parsed = JSON.parse(raw) as AnalysisCacheStore;
    if (!parsed || parsed.version !== 1 || !parsed.entries || typeof parsed.entries !== 'object') {
      memoryStoreCache = createEmptyStore();
      return memoryStoreCache;
    }
    memoryStoreCache = parsed;
    return memoryStoreCache;
  } catch {
    memoryStoreCache = createEmptyStore();
    return memoryStoreCache;
  }
}

function evictOverflow(store: AnalysisCacheStore, targetMaxBytes = MAX_CACHE_BYTES): void {
  const list = Object.values(store.entries);
  let totalBytes = list.reduce((sum, e) => sum + (e.approxBytes || 0), 0);
  if (list.length <= MAX_CACHE_ENTRIES && totalBytes <= targetMaxBytes) return;

  // Sort oldest-used first (LRU eviction)
  list.sort((a, b) => (a.lastUsedAt || 0) - (b.lastUsedAt || 0));
  let count = list.length;
  for (const entry of list) {
    if (count <= MAX_CACHE_ENTRIES && totalBytes <= targetMaxBytes) break;
    delete store.entries[entry.key];
    totalBytes = Math.max(0, totalBytes - (entry.approxBytes || 0));
    count -= 1;
  }
}

let deferredPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersistStore: AnalysisCacheStore | null = null;

function writeStoreNow(store: AnalysisCacheStore): void {
  evictOverflow(store);
  memoryStoreCache = store;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Storage quota exceeded: aggressively shrink to 50% and retry once
    evictOverflow(store, Math.round(MAX_CACHE_BYTES * 0.45));
    try {
      storage.setItem(CACHE_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // Give up gracefully without interrupting user workflow
    }
  }
}

function scheduleDeferredPersist(store: AnalysisCacheStore, delayMs = 180): void {
  memoryStoreCache = store;
  pendingPersistStore = store;
  if (deferredPersistTimer !== null) return;
  deferredPersistTimer = setTimeout(() => {
    deferredPersistTimer = null;
    const toFlush = pendingPersistStore;
    pendingPersistStore = null;
    if (toFlush) {
      writeStoreNow(toFlush);
    }
  }, delayMs);
}

/**
 * Immediately flushes any deferred cache writes (e.g. once after a Vision batch finishes).
 */
export function flushAnalysisCachePersist(): void {
  if (deferredPersistTimer !== null) {
    clearTimeout(deferredPersistTimer);
    deferredPersistTimer = null;
  }
  const toFlush = pendingPersistStore;
  pendingPersistStore = null;
  if (toFlush) {
    writeStoreNow(toFlush);
  }
}

function persistStore(store: AnalysisCacheStore, defer = false): void {
  if (defer) {
    scheduleDeferredPersist(store);
    return;
  }
  writeStoreNow(store);
}

function estimateEntryBytes(entry: Omit<CacheEnvelopeEntry, 'approxBytes'>): number {
  try {
    return JSON.stringify(entry).length * 2;
  } catch {
    return 0;
  }
}

function upsertEntry(
  key: string,
  kind: CacheEntryKind,
  payload: Partial<Pick<CacheEnvelopeEntry, 'video' | 'image' | 'transcript' | 'vision' | 'beat' | 'focal'>>,
  deferPersist = false
): void {
  const store = readStore();
  const base: Omit<CacheEnvelopeEntry, 'approxBytes'> = {
    key,
    kind,
    lastUsedAt: Date.now(),
    ...payload,
  };
  const approxBytes = estimateEntryBytes(base);
  // Refuse absurdly large single entries (> 450 KB) so one huge transcript never wipes everything else
  if (approxBytes > 450_000) return;
  store.entries[key] = { ...base, approxBytes };
  persistStore(store, deferPersist);
}

function touchAndGetEntry(key: string, expectedKind: CacheEntryKind): CacheEnvelopeEntry | null {
  const store = readStore();
  const found = store.entries[key];
  if (!found || found.kind !== expectedKind) return null;
  found.lastUsedAt = Date.now();
  return found;
}

// ===== Video Local Analysis Cache =====

export function getCachedVideoAnalysis(
  mediaFp: string,
  mediaId: string
): LocalVideoAnalysis | null {
  const entry = touchAndGetEntry(`vid:${mediaFp}`, 'video');
  const v = entry?.video;
  if (!v || !Number.isFinite(v.durationSec) || v.durationSec <= 0) return null;

  const samples: VideoSamplePoint[] = Array.isArray(v.samples)
    ? v.samples.map((s) => ({
        timeSec: s.timeSec,
        motionDelta: s.motionDelta,
        brightness: s.brightness,
        detailScore: s.detailScore,
        isSceneBoundary: Boolean(s.isSceneBoundary),
        signature: base64ToUint8(s.sigB64) ?? new Uint8Array(0),
      }))
    : [];

  return {
    mediaId,
    durationSec: v.durationSec,
    wasCappedAtOneHour: Boolean(v.wasCappedAtOneHour),
    sceneBoundariesSec: Array.isArray(v.sceneBoundariesSec) ? [...v.sceneBoundariesSec] : [],
    audioEnergy: v.audioEnergy ? { ...v.audioEnergy } : null,
    averageMotion: v.averageMotion,
    visualKindHint: v.visualKindHint,
    samples,
  };
}

export function setCachedVideoAnalysis(mediaFp: string, analysis: LocalVideoAnalysis): void {
  if (!mediaFp || !Number.isFinite(analysis.durationSec) || analysis.durationSec <= 0) return;

  // Compactly cap sample count and encode signatures safely
  const rawSamples = Array.isArray(analysis.samples) ? analysis.samples : [];
  const step =
    rawSamples.length > MAX_STORED_SIGNATURE_SAMPLES
      ? rawSamples.length / MAX_STORED_SIGNATURE_SAMPLES
      : 1;
  const compactSamples: SerializedSamplePoint[] = [];
  if (rawSamples.length > 0) {
    const count = Math.min(rawSamples.length, MAX_STORED_SIGNATURE_SAMPLES);
    for (let i = 0; i < count; i++) {
      const s = rawSamples[Math.min(rawSamples.length - 1, Math.floor(i * step))];
      if (!s) continue;
      compactSamples.push({
        timeSec: s.timeSec,
        motionDelta: s.motionDelta,
        brightness: s.brightness,
        detailScore: s.detailScore,
        isSceneBoundary: s.isSceneBoundary,
        // Keep base64 signature compact (~768 chars each) only when total samples stay modest
        sigB64: count <= 24 ? uint8ToBase64(s.signature) : undefined,
      });
    }
  }

  // Cap audio energy window arrays gently so 1-hour videos stay compact
  let compactEnergy: AudioEnergyMap | null = null;
  if (analysis.audioEnergy) {
    const ae = analysis.audioEnergy;
    compactEnergy = {
      durationSec: ae.durationSec,
      windowSec: ae.windowSec,
      peakTimesSec: ae.peakTimesSec.slice(0, 60),
      silentRanges: ae.silentRanges.slice(0, 80),
      speechRegions: ae.speechRegions.slice(0, 120),
      windowEnergy: ae.windowEnergy.slice(0, 360),
      averageEnergy: ae.averageEnergy,
    };
  }

  upsertEntry(`vid:${mediaFp}`, 'video', {
    video: {
      durationSec: analysis.durationSec,
      wasCappedAtOneHour: analysis.wasCappedAtOneHour,
      sceneBoundariesSec: analysis.sceneBoundariesSec.slice(0, 120),
      audioEnergy: compactEnergy,
      averageMotion: analysis.averageMotion,
      visualKindHint: analysis.visualKindHint,
      samples: compactSamples,
      updatedAt: Date.now(),
    },
  });
}

// ===== Image Local Analysis Cache =====

export function getCachedImageAnalysis(
  mediaFp: string,
  mediaId: string
): LocalImageAnalysis | null {
  const entry = touchAndGetEntry(`img:${mediaFp}`, 'image');
  const img = entry?.image;
  if (!img || !Number.isFinite(img.aspectRatio) || img.aspectRatio <= 0) return null;

  return {
    mediaId,
    aspectRatio: img.aspectRatio,
    orientation: img.orientation,
    detailScore: img.detailScore,
    brightness: img.brightness,
    visualKindHint: img.visualKindHint,
    signature: base64ToUint8(img.sigB64),
  };
}

export function setCachedImageAnalysis(mediaFp: string, analysis: LocalImageAnalysis): void {
  if (!mediaFp || !Number.isFinite(analysis.aspectRatio) || analysis.aspectRatio <= 0) return;
  upsertEntry(`img:${mediaFp}`, 'image', {
    image: {
      aspectRatio: analysis.aspectRatio,
      orientation: analysis.orientation,
      detailScore: analysis.detailScore,
      brightness: analysis.brightness,
      visualKindHint: analysis.visualKindHint,
      sigB64: uint8ToBase64(analysis.signature),
      updatedAt: Date.now(),
    },
  });
}

// ===== Groq Word-Level Transcript Cache (Preserves relStartSec / relEndSec!) =====

export function getCachedTranscript(
  mediaFp: string,
  mediaId: string
): AudioTranscriptEntry | null {
  const entry = touchAndGetEntry(`tr:${mediaFp}`, 'transcript');
  const tr = entry?.transcript;
  if (!tr || !Array.isArray(tr.segments) || tr.segments.length === 0) return null;

  return {
    mediaId,
    fileName: tr.fileName,
    displayName: tr.displayName,
    clipId: '',
    timelineStartSec: tr.timelineStartSec,
    durationSec: tr.durationSec,
    segments: tr.segments.map((seg) => ({
      ...seg,
      mediaId,
      relStartSec:
        typeof seg.relStartSec === 'number' && Number.isFinite(seg.relStartSec)
          ? seg.relStartSec
          : Math.max(0, seg.startSec - tr.timelineStartSec),
      relEndSec:
        typeof seg.relEndSec === 'number' && Number.isFinite(seg.relEndSec)
          ? seg.relEndSec
          : Math.max(0.05, seg.endSec - tr.timelineStartSec),
      words: seg.words.map((w) => ({
        ...w,
        relStartSec:
          typeof w.relStartSec === 'number' && Number.isFinite(w.relStartSec)
            ? w.relStartSec
            : Math.max(0, w.startSec - tr.timelineStartSec),
        relEndSec:
          typeof w.relEndSec === 'number' && Number.isFinite(w.relEndSec)
            ? w.relEndSec
            : Math.max(0.05, w.endSec - tr.timelineStartSec),
      })),
    })),
    fullText: tr.fullText,
    wordCount: tr.wordCount,
    pauses: tr.pauses ? [...tr.pauses] : undefined,
  };
}

export function setCachedTranscript(mediaFp: string, entry: AudioTranscriptEntry): void {
  if (!mediaFp || !Array.isArray(entry.segments) || entry.segments.length === 0) return;
  const trimmedSegments = entry.segments.slice(0, MAX_TRANSCRIPT_SEGMENTS).map((seg) => ({
    ...seg,
    relStartSec:
      typeof seg.relStartSec === 'number' && Number.isFinite(seg.relStartSec)
        ? seg.relStartSec
        : Math.max(0, seg.startSec - entry.timelineStartSec),
    relEndSec:
      typeof seg.relEndSec === 'number' && Number.isFinite(seg.relEndSec)
        ? seg.relEndSec
        : Math.max(0.05, seg.endSec - entry.timelineStartSec),
    words: seg.words.map((w) => ({
      ...w,
      relStartSec:
        typeof w.relStartSec === 'number' && Number.isFinite(w.relStartSec)
          ? w.relStartSec
          : Math.max(0, w.startSec - entry.timelineStartSec),
      relEndSec:
        typeof w.relEndSec === 'number' && Number.isFinite(w.relEndSec)
          ? w.relEndSec
          : Math.max(0.05, w.endSec - entry.timelineStartSec),
    })),
  }));

  upsertEntry(`tr:${mediaFp}`, 'transcript', {
    transcript: {
      mediaId: entry.mediaId,
      fileName: entry.fileName,
      displayName: entry.displayName,
      durationSec: entry.durationSec,
      timelineStartSec: entry.timelineStartSec,
      fullText: entry.fullText,
      wordCount: entry.wordCount,
      segments: trimmedSegments,
      pauses: entry.pauses ? entry.pauses.slice(0, 120) : undefined,
      updatedAt: Date.now(),
    },
  });
}

// ===== Gemini Vision Tag Cache =====

export function getCachedVisionTag(
  mediaFp: string,
  startSec?: number,
  endSec?: number
): CachedVisionTag | null {
  const key = buildVisionClipCacheKey(mediaFp, startSec, endSec);
  const entry = touchAndGetEntry(key, 'vision');
  if (!entry?.vision || !entry.vision.contentTag) return null;
  return { ...entry.vision };
}

export function setCachedVisionTag(
  mediaFp: string,
  tag: Omit<CachedVisionTag, 'updatedAt'>,
  startSec?: number,
  endSec?: number,
  deferPersist = true
): void {
  if (!mediaFp || !tag.contentTag) return;
  const key = buildVisionClipCacheKey(mediaFp, startSec, endSec);
  upsertEntry(
    key,
    'vision',
    {
      vision: {
        ...tag,
        keywords: Array.isArray(tag.keywords) ? tag.keywords.slice(0, 8) : [],
        updatedAt: Date.now(),
      },
    },
    deferPersist
  );
}

// ===== Background Music Beat Map Cache (0 API) =====

export function getCachedBeatMap(mediaFp: string): AudioBeatMap | null {
  if (!mediaFp) return null;
  const entry = touchAndGetEntry(`beat:${mediaFp}`, 'beat');
  const b = entry?.beat;
  if (!b || !Array.isArray(b.beatsSec) || !Number.isFinite(b.durationSec) || b.durationSec <= 0) {
    return null;
  }
  return {
    bpm: b.bpm,
    beatsSec: [...b.beatsSec],
    strongBeatsSec: Array.isArray(b.strongBeatsSec) ? [...b.strongBeatsSec] : [...b.beatsSec],
    durationSec: b.durationSec,
    analyzedAt: b.analyzedAt,
  };
}

export function setCachedBeatMap(mediaFp: string, beatMap: AudioBeatMap): void {
  if (!mediaFp || !Number.isFinite(beatMap.durationSec) || beatMap.durationSec <= 0) return;
  upsertEntry(`beat:${mediaFp}`, 'beat', {
    beat: {
      bpm: beatMap.bpm,
      beatsSec: beatMap.beatsSec.slice(0, 360),
      strongBeatsSec: beatMap.strongBeatsSec.slice(0, 180),
      durationSec: beatMap.durationSec,
      analyzedAt: beatMap.analyzedAt || Date.now(),
    },
  });
}

// ===== Smart Media Focal Point Cache (9:16 crop center, zero pixel alteration) =====

export function getCachedFocalPoint(mediaFp: string): CachedFocalPoint | null {
  if (!mediaFp) return null;
  const entry = touchAndGetEntry(`foc:${mediaFp}`, 'focal');
  const f = entry?.focal;
  if (!f || !Number.isFinite(f.x) || !Number.isFinite(f.y)) return null;
  return { ...f };
}

export function setCachedFocalPoint(
  mediaFp: string,
  focal: Omit<CachedFocalPoint, 'updatedAt'>
): void {
  if (!mediaFp || !Number.isFinite(focal.x) || !Number.isFinite(focal.y)) return;
  upsertEntry(`foc:${mediaFp}`, 'focal', {
    focal: {
      x: Math.max(0.1, Math.min(0.9, focal.x)),
      y: Math.max(0.1, Math.min(0.9, focal.y)),
      confidence: Math.max(0, Math.min(1, focal.confidence || 0)),
      updatedAt: Date.now(),
    },
  });
}

export function hasCachedTranscriptForItem(
  item: Pick<MediaItem, 'kind' | 'name' | 'size' | 'duration' | 'lastModified'>
): boolean {
  if (item.kind !== 'audio') return false;
  const fp = buildMediaFingerprint(item);
  const store = readStore();
  return Boolean(store.entries[`tr:${fp}`]?.transcript);
}

export function hasCachedVisionForItem(
  item: Pick<MediaItem, 'kind' | 'name' | 'size' | 'duration' | 'lastModified'>
): boolean {
  const fp = buildMediaFingerprint(item);
  const store = readStore();
  const prefix = `vis:${fp}:`;
  return Object.keys(store.entries).some((k) => k.startsWith(prefix));
}

export function getAnalysisCacheStats(): AnalysisCacheStats {
  const store = readStore();
  let transcriptCount = 0;
  let videoCount = 0;
  let imageCount = 0;
  let visionCount = 0;
  let approxBytes = 0;
  const entries = Object.values(store.entries);
  for (const e of entries) {
    approxBytes += e.approxBytes || 0;
    if (e.kind === 'transcript') transcriptCount += 1;
    else if (e.kind === 'video') videoCount += 1;
    else if (e.kind === 'image') imageCount += 1;
    else if (e.kind === 'vision') visionCount += 1;
  }
  return {
    entryCount: entries.length,
    transcriptCount,
    videoCount,
    imageCount,
    visionCount,
    approxBytes,
  };
}

export function clearAnalysisCache(): void {
  memoryStoreCache = createEmptyStore();
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(CACHE_STORAGE_KEY);
  } catch {
    // Non-fatal
  }
}

export function formatCacheBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
