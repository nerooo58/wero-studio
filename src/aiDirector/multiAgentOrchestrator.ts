import { createId } from '../presets';
import {
  sanitizeSubtitleSegments,
  transcribeWithGroqWhisper,
} from '../subtitles/groqTranscriber';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, SceneType, VideoFormat } from '../types';
import {
  AgentSessionContext,
  computeSafeVideoAudioEnergy,
  extractJsonObjectLoose,
  extractSafeVideoSpeechSummary,
  extractVideoTimelineFrames,
  formatProviderError,
  formatSecTimestamp,
  invokeAgentLLM,
  isKeyExhaustedInSession,
  markKeyExhaustedIfFatal,
  renderImageUrlToJpegBase64,
  resolveAudioDurationSafe,
  round3,
  throwIfAborted,
} from './agentProviders';
import {
  buildCompactCatalogPromptBlock,
  buildLiveCatalogPromptBlock,
  buildUltraCompactCatalogPromptBlock,
  getTemplateMultiFieldSchema,
} from './catalogSummary';
import {
  auditAssembledProjectPlan,
  isIssueCriticalBlocking,
  mergeDesignerScenePatches,
  scoreDirectorPlan,
} from './planValidator';
import { formatPromptRulebookForAgent } from './promptRulebook';
import {
  buildAgentCredentialPool,
  getAgentSourceShortName,
} from './settings';
import {
  AgentConfigsMap,
  AudioTranscriptEntry,
  DIRECTOR_VIDEO_STYLES,
  DirectorDesignerPatchRaw,
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorProvider,
  DirectorVideoStyle,
  MediaContentCard,
  PromptRulebook,
  QAAuditIssue,
  QAAuditReport,
  SpeechPauseMarker,
  VirtualVideoClip,
} from './types';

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

// ===== AGENT 1: Ses Çözümleyici (Groq Whisper) =====

export interface TranscriberAgentResult {
  transcripts: AudioTranscriptEntry[];
  speechClips: SpeechClip[];
  allSubtitles: SubtitleSegment[];
  summaryText: string;
  skipped?: boolean;
  borrowedNote?: string;
  note?: string;
}

function isRetryableGroqWhisperError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err || '').toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('401') ||
    msg.includes('403') ||
    msg.includes('quota') ||
    msg.includes('rate') ||
    msg.includes('limit') ||
    msg.includes('sınır') ||
    msg.includes('kota') ||
    msg.includes('geçersiz') ||
    msg.includes('yetkisiz') ||
    msg.includes('bağlanılamadı') ||
    msg.includes('failed to fetch') ||
    msg.includes('network') ||
    msg.includes('load failed') ||
    msg.includes('timeout')
  );
}

export async function runTranscriberAgent(params: {
  audioItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  format?: VideoFormat;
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
    params.legacyKeys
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

  let timelineCursor = 0;
  let borrowedNote: string | undefined;
  let failedCount = 0;
  let lastFailReason = '';
  let activePoolIdx = 0;

  for (let i = 0; i < params.audioItems.length; i++) {
    throwIfAborted(params.signal);
    const item = params.audioItems[i];
    const meta = params.mediaNotes[item.id];
    const dispName = meta?.displayName?.trim() || item.name;
    const durationSec = round3(await resolveAudioDurationSafe(item));
    const cacheKey = `${item.id}:${durationSec}:${item.size}`;
    const cached = params.cachedTranscripts?.get(cacheKey);

    const clipId = createId('clip');
    const clipStart = round3(timelineCursor);

    params.onItemProgress?.({
      index: i + 1,
      total: params.audioItems.length,
      displayName: dispName,
      detail: cached ? `${dispName} (önbellekten alındı)` : dispName,
      fraction: i / Math.max(1, params.audioItems.length),
    });

    let segments: SubtitleSegment[] = [];
    let transcribedOk = false;

    if (cached && cached.segments.length > 0) {
      const shift = round3(clipStart - cached.timelineStartSec);
      segments = cached.segments.map((seg) => ({
        ...seg,
        id: createId('sub'),
        clipId,
        startSec: round3(Math.max(0, seg.startSec + shift)),
        endSec: round3(Math.max(0.1, seg.endSec + shift)),
        words: seg.words.map((w) => ({
          ...w,
          startSec: round3(Math.max(0, w.startSec + shift)),
          endSec: round3(Math.max(0.05, w.endSec + shift)),
        })),
      }));
      transcribedOk = true;
    } else {
      // Try distinct non-exhausted Groq keys in order starting from last working index
      const orderedPool = [
        ...groqPool.slice(activePoolIdx),
        ...groqPool.slice(0, activePoolIdx),
      ].filter((c) => !isKeyExhaustedInSession(params.session, 'groq', c.apiKey));
      const attemptOrder = orderedPool.length > 0 ? orderedPool : [];
      const maxWordsPerSeg = params.format === '9:16' ? 4 : 6;
      const maxCharsPerSeg = params.format === '9:16' ? 26 : 40;
      const domainTerms = params.rulebook?.domainTerms ?? [];
      const customNote = meta?.note?.trim() || '';
      const vocabPrompt = [
        'Türkçe konuşma ve video anlatımı. Noktalama işaretleri, oyun/proje isimleri ve teknik terimler doğru yazılsın.',
        domainTerms.length > 0 ? `Özel terimler: ${domainTerms.join(', ')}.` : '',
        customNote ? `Konu notu: ${customNote.slice(0, 120)}.` : '',
      ]
        .filter(Boolean)
        .join(' ')
        .slice(0, 460);

      for (const cred of attemptOrder) {
        throwIfAborted(params.signal);
        try {
          segments = await transcribeWithGroqWhisper({
            apiKey: cred.apiKey,
            mediaId: item.id,
            mediaUrl: item.url,
            fileName: item.name,
            language: 'tr',
            prompt: vocabPrompt,
            clipId,
            timelineOffsetSec: clipStart,
            maxWordsPerSegment: maxWordsPerSeg,
            maxCharsPerSegment: maxCharsPerSeg,
            signal: params.signal,
            onProgress: ({ chunkIndex, totalChunks }) => {
              if (totalChunks > 1) {
                params.onItemProgress?.({
                  index: i + 1,
                  total: params.audioItems.length,
                  displayName: dispName,
                  detail: `${dispName} · parça ${chunkIndex}/${totalChunks}`,
                  fraction:
                    (i + (chunkIndex - 1) / totalChunks) / Math.max(1, params.audioItems.length),
                });
              }
            },
          });

          activePoolIdx = groqPool.indexOf(cred);
          if (cred.isFallbackKey) {
            borrowedNote = `Yedek Groq anahtarı kullanıldı: ${getAgentSourceShortName(
              cred.sourceAgentId
            )}`;
          }
          transcribedOk = true;
          break;
        } catch (err) {
          if (params.signal?.aborted) {
            throw new Error('İşlem iptal edildi.');
          }
          markKeyExhaustedIfFatal(params.session, 'groq', cred.apiKey, err);
          lastFailReason = formatProviderError('groq', err, 'transcriber');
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
        mediaId: item.id,
        fileName: item.name,
        displayName: dispName,
        note: meta?.note,
        clipId,
        timelineStartSec: clipStart,
        durationSec,
        segments: sanitized,
        fullText,
        wordCount,
        pauses,
      };

      params.cachedTranscripts?.set(cacheKey, entry);
      transcripts.push(entry);
      allSubtitles.push(...sanitized);
    } else {
      failedCount += 1;
    }

    speechClips.push({
      id: clipId,
      mediaId: item.id,
      name: dispName,
      timelineStartSec: clipStart,
      sourceStartSec: 0,
      durationSec,
      sourceDurationSec: durationSec,
      volume: 1,
      muted: false,
    });

    timelineCursor = round3(clipStart + durationSec);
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
    summaryText: `${transcripts.length} ses, ${totalWords} kelime, ${round3(timelineCursor)} sn altyazı`,
    borrowedNote,
    note: partialNote || borrowedNote,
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

function buildFallbackVirtualClipsForVideo(
  item: MediaItem,
  displayName: string,
  durationSec: number,
  note?: string
): VirtualVideoClip[] {
  const safeDur = Math.max(2, durationSec);
  if (safeDur <= 14) {
    return [
      {
        id: createId('vclip'),
        mediaId: item.id,
        fileName: item.name,
        displayName,
        startSec: 0,
        endSec: round3(safeDur),
        durationSec: round3(safeDur),
        description: note?.trim() || `${displayName} tam kesit`,
        reason: 'Videonun tamamı kısa ve doğrudan kullanıma uygun.',
      },
    ];
  }

  const desiredCount = safeDur >= 600 ? 4 : safeDur >= 120 ? 3 : 2;
  const clipLen = Math.min(12, Math.max(4, Math.round((safeDur * 0.25) / desiredCount * 10) / 10));
  const out: VirtualVideoClip[] = [];

  for (let i = 0; i < desiredCount; i++) {
    const start = round3(
      Math.max(0, Math.min(safeDur - clipLen, ((i + 0.25) / desiredCount) * (safeDur - clipLen)))
    );
    const end = round3(Math.min(safeDur, start + clipLen));
    out.push({
      id: createId('vclip'),
      mediaId: item.id,
      fileName: item.name,
      displayName,
      startSec: start,
      endSec: end,
      durationSec: round3(end - start),
      description: note?.trim()
        ? `${note.trim()} (${i + 1}. an)`
        : `${displayName} öne çıkan kesit ${i + 1}`,
      reason: `Videonun ${formatSecTimestamp(start)}-${formatSecTimestamp(end)} bölümünden dengeli kesit.`,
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
  session?: AgentSessionContext;
  signal?: AbortSignal;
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
      ? params.transcripts
          .map((t) => t.fullText)
          .join(' ')
          .slice(0, 900)
      : '';

  // Strictly collect distinct Groq keys only for optional video speech snippet extraction
  const groqApiKeys = buildAgentCredentialPool(
    'transcriber',
    params.configs,
    false,
    params.legacyKeys
  ).map((c) => c.apiKey);

  const allVirtualClips: VirtualVideoClip[] = [];
  const allContentCards: MediaContentCard[] = [];
  let borrowedNote: string | undefined;
  let fallbackVideosCount = 0;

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
      groqApiKeys,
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

    const userPrompt = [
      params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
      `VİDEO: "${dispName}" (orijinal: "${videoItem.name}", incelenen süre: ${durationSec.toFixed(1)} sn = ${formatSecTimestamp(durationSec)}${
        wasCappedAtOneHour ? ' — 1 saatten uzun olduğu için ilk 60 dk incelendi' : ''
      })`,
      meta?.note?.trim() ? `KULLANICI NOTU: ${meta.note.trim()}` : '',
      `KURGU TARZI: ${styleOption.label}`,
      `KULLANICI KURGU PROMPTU: ${params.userPrompt.trim() || 'Videodan en dikkat çekici ve akıcı anları seç.'}`,
      transcriptSnippet
        ? `DIŞ SES / ANA KONUŞMA ÖZETİ: ${transcriptSnippet}`
        : '',
      energyLines ? `\n${energyLines}` : '',
      speechInfo.speechSummary
        ? `\nVİDEO İÇİ KONUŞMA DÖKÜMÜ:\n${speechInfo.speechSummary}`
        : speechInfo.skippedForMemory
          ? '\n(Video çok uzun/büyük olduğu için bellek koruması aktif: görsel sahne kareleri üzerinden analiz edildi.)'
          : '\n(Video içinde çözümlenen konuşma yok; görsel akış ve ses enerjisine göre kesit seç.)',
      sceneChangeLines ? `\nTARANAN ZAMAN NOKTALARI:\n${sceneChangeLines}` : '',
      `\nBu videodan birbirinden farklı en iyi 1-${desiredMaxClips} sanal kesiti JSON olarak çıkar.`,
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
        systemInstruction,
        userPrompt,
        compactUserPrompt: userPrompt,
        frames,
        frameIntro: `"${dispName}" videosundan zaman sırasıyla alınmış ${frames.length} sahne karesi aşağıdadır. Görsel içerik + ses enerjisi ipuçlarına bakarak ölü anları eleyip en güçlü kesitleri seç.`,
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
        const desc =
          typeof rc?.description === 'string' && rc.description.trim()
            ? rc.description.trim().slice(0, 140)
            : `${dispName} (${formatSecTimestamp(start)}-${formatSecTimestamp(end)})`;
        const tag =
          typeof rc?.contentTag === 'string' && rc.contentTag.trim()
            ? rc.contentTag.trim().slice(0, 40)
            : inferFallbackContentTag(`${dispName} ${meta?.note ?? ''} ${desc}`, 'video');
        const kws = Array.isArray(rc?.keywords)
          ? rc!.keywords!.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 6)
          : extractSimpleKeywords(`${tag} ${desc} ${meta?.note ?? ''}`);
        const energyLevel: 'low' | 'medium' | 'high' =
          rc?.energyLevel === 'high' || rc?.energyLevel === 'low' || rc?.energyLevel === 'medium'
            ? rc.energyLevel
            : /bomba|patla|komik|gül|aksiyon|kazan/.test(tag.toLocaleLowerCase('tr-TR'))
              ? 'high'
              : 'medium';
        const emotion =
          typeof rc?.emotion === 'string' && rc.emotion.trim()
            ? rc.emotion.trim().slice(0, 32)
            : energyLevel === 'high'
              ? 'heyecanlı'
              : 'dengeli';
        const keepOriginalAudio =
          typeof rc?.keepOriginalAudio === 'boolean'
            ? rc.keepOriginalAudio
            : Boolean(rc?.hasSpeech) || energyLevel === 'high';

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
            typeof rc?.reason === 'string' && rc.reason.trim()
              ? rc.reason.trim().slice(0, 180)
              : 'Kurgu promptuna en uygun an',
          hasSpeech: Boolean(rc?.hasSpeech ?? speechInfo.hasSpeech),
          contentTag: tag,
          keywords: kws,
          energyLevel,
          emotion,
          keepOriginalAudio,
        });
      }

      extractedForVideo = deduplicateVirtualClips(extractedForVideo).slice(0, desiredMaxClips);
    } catch (err) {
      if (params.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      // All keys exhausted or unavailable: never abort — delegate to Director with balanced cuts
      fallbackVideosCount += 1;
    }

    if (extractedForVideo.length === 0) {
      extractedForVideo = buildFallbackVirtualClipsForVideo(
        videoItem,
        dispName,
        durationSec,
        meta?.note
      ).map((vc) => {
        const tag = inferFallbackContentTag(`${dispName} ${meta?.note ?? ''} ${vc.description}`, 'video');
        return {
          ...vc,
          contentTag: tag,
          keywords: extractSimpleKeywords(`${tag} ${vc.description}`),
          energyLevel: 'medium',
          emotion: 'dengeli',
          keepOriginalAudio: Boolean(speechInfo.hasSpeech),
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
      });
    }

    // Explicitly drop frame base64 strings immediately before moving to the next video
    frames.length = 0;
    allVirtualClips.push(...extractedForVideo);
  }

  // Analyze uploaded images ONCE to produce clear semantic content cards for Konu Senkronu
  if (imageItems.length > 0) {
    throwIfAborted(params.signal);
    params.onVideoProgress?.({
      index: params.videoItems.length + 1,
      total: params.videoItems.length + 1,
      displayName: `${imageItems.length} görsel`,
      detail: `${imageItems.length} görsel için içerik etiketleri çıkarılıyor`,
      fraction: 0.92,
    });

    const batch = imageItems.slice(0, 12);
    const imgFrames = (
      await Promise.all(
        batch.map(async (item) => {
          const base64Jpeg = await renderImageUrlToJpegBase64(item.url, 320);
          if (!base64Jpeg) return null;
          const dispName = params.mediaNotes[item.id]?.displayName?.trim() || item.name;
          return {
            label: `[Görsel mediaId="${item.id}" | ad="${dispName}"]`,
            base64Jpeg,
          };
        })
      )
    ).filter((x): x is NonNullable<typeof x> => Boolean(x));

    const taggedIds = new Set<string>();
    try {
      const imgListLines = batch.map((it) => {
        const meta = params.mediaNotes[it.id];
        const dName = meta?.displayName?.trim() || it.name;
        return `- mediaId="${it.id}" | ad="${dName}"${meta?.note?.trim() ? ` | not="${meta.note.trim()}"` : ''}`;
      });
      const llmRes = await invokeAgentLLM({
        agentId: 'clipExtractor',
        configs: params.configs,
        allowFallback: params.allowFallback,
        legacyKeys: params.legacyKeys,
        systemInstruction: [
          'Sen Wero Studio Görsel Etiketleyici Ajanısın.',
          'Verilen her görselin içinde gerçekten ne olduğunu inceleyip kısa, net bir Türkçe içerik etiketi (`contentTag`: örn. "menü/lobi", "AI/geliştirme", "oynanış", "komik tepki", "bomba anı", "arayüz/ekran", "kapanış") ve 1 cümlelik özet çıkar.',
          'SADECE geçerli JSON döndür:',
          '{ "tags": [ { "mediaId": "...", "contentTag": "menü/lobi", "summary": "Ana menü ekranı ve mod seçimi", "keywords": ["menü", "lobi"] } ] }',
        ].join('\n'),
        userPrompt: [
          `KULLANICI KURGU PROMPTU: ${params.userPrompt.trim() || 'Görselleri konusuna göre etiketle.'}`,
          `GÖRSELLER:\n${imgListLines.join('\n')}`,
        ].join('\n'),
        compactUserPrompt: `Görselleri etiketle:\n${imgListLines.join('\n')}`,
        frames: imgFrames,
        frameIntro: `Aşağıdaki ${imgFrames.length} görseli inceleyip her biri için gerçek içerik etiketi ve kısa özet döndür.`,
        temperature: 0.2,
        session: params.session,
        signal: params.signal,
      });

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
        const dName = meta?.displayName?.trim() || target.name;
        const summary =
          typeof rt?.summary === 'string' && rt.summary.trim()
            ? rt.summary.trim().slice(0, 140)
            : meta?.note?.trim() || dName;
        const tag =
          typeof rt?.contentTag === 'string' && rt.contentTag.trim()
            ? rt.contentTag.trim().slice(0, 40)
            : inferFallbackContentTag(`${dName} ${summary}`, 'image');
        const kws = Array.isArray(rt?.keywords)
          ? rt!.keywords!.map((k) => String(k || '').trim()).filter(Boolean).slice(0, 6)
          : extractSimpleKeywords(`${tag} ${summary}`);
        const energyLevel: 'low' | 'medium' | 'high' =
          rt?.energyLevel === 'high' || rt?.energyLevel === 'low' || rt?.energyLevel === 'medium'
            ? rt.energyLevel
            : /bomba|patla|komik|gül|aksiyon/.test(tag.toLocaleLowerCase('tr-TR'))
              ? 'high'
              : 'medium';
        const emotion =
          typeof rt?.emotion === 'string' && rt.emotion.trim()
            ? rt.emotion.trim().slice(0, 32)
            : energyLevel === 'high'
              ? 'heyecanlı'
              : 'bilgilendirici';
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
        });
      }
    } catch {
      if (params.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
    }

    // Ensure every uploaded image gets a clean semantic card even if AI skipped or failed
    for (const it of imageItems) {
      if (taggedIds.has(it.id)) continue;
      const meta = params.mediaNotes[it.id];
      const dName = meta?.displayName?.trim() || it.name;
      const summary = meta?.note?.trim() || dName;
      const tag = inferFallbackContentTag(`${dName} ${summary}`, 'image');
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
      });
    }
    imgFrames.length = 0;
  }

  const allDelegated =
    params.videoItems.length > 0 && fallbackVideosCount === params.videoItems.length;
  const note = allDelegated
    ? 'Uygun yedek anahtar çalışmadı; video kesitleri dengeli aralıklarla Ana Yönetmene devredildi.'
    : fallbackVideosCount > 0
      ? `${fallbackVideosCount} video için dengeli kesitler Ana Yönetmene devredildi.`
      : borrowedNote;

  return {
    virtualClips: allVirtualClips,
    contentCards: allContentCards,
    summaryText: allDelegated
      ? `${allContentCards.length} içerik kartı hazırlandı`
      : `${allVirtualClips.length} kesit · ${allContentCards.length} içerik kartı çıkarıldı`,
    delegatedToDirector: allDelegated,
    borrowedNote,
    note,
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
  bgMusicName?: string;
  rulebook?: PromptRulebook;
  previousPlan?: DirectorPlanRaw;
  qaFeedback?: QAAuditReport;
  catalogTier?: 'full' | 'compact' | 'ultra';
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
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

  const audioLines =
    params.speechClips.length > 0
      ? params.speechClips
          .map((clip, idx) => {
            const tr = params.transcripts.find((t) => t.clipId === clip.id);
            const pauseHints =
              tr?.pauses && tr.pauses.length > 0
                ? ` | duraklamalar=[${tr.pauses
                    .slice(0, 6)
                    .map((p) => `${p.startSec.toFixed(1)}s(${p.kind === 'topic_break' ? 'konu' : p.kind === 'pause' ? 'durak' : 'nefes'})`)
                    .join(', ')}]`
                : '';
            return `- [Ses ${idx + 1}] clipId="${clip.id}" | mediaId="${clip.mediaId}" | ad="${clip.name}" | süre=${clip.durationSec.toFixed(1)}sn${pauseHints} | metin="${
              tr ? tr.fullText.slice(0, 380) : 'Metin çözümlenmedi'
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

    const patchUserPrompt = [
      rulebookBlock,
      `DÜZELTİLECEK KRİTİK HATALAR (Tur ${params.qaFeedback.round}):\n${issueLines}`,
      `\nSESLER:\n${audioLines}`,
      needsGlobalAudioPlacement && Array.isArray(params.previousPlan.audioPlacements)
        ? `\nMEVCUT SES YERLEŞİMLERİ:\n${JSON.stringify(params.previousPlan.audioPlacements)}`
        : '',
      `\nİÇERİK KARTLARI:\n${cardLines}`,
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
      systemInstruction: patchSystemInstruction,
      userPrompt: patchUserPrompt,
      compactUserPrompt: patchUserPrompt,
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
    'Sen Wero Studio Kurgu Tasarımcısı (Baş Planlayıcı / Storyboard Mimarı) Ajanısın.',
    'Gerçek bir profesyonel YouTube / Shorts kurgucusu gibi düşün: İçerik Kartlarını (enerji/duygu/etiket/orijinal ses), Konuşma Dökümlerini (duraklama ve konu değişimi işaretleriyle) ve ZORUNLU PROMPT KURALLARINI okuyup eksiksiz bir MASTER ZAMAN ÇİZELGESİ PLANI (JSON) oluştur.',
    'ALTIN KURALLAR:',
    '1. SADECE geçerli JSON nesnesi döndür.',
    '2. SESLERİ ASLA 0:00’DAN ARKA ARKAYA YAPIŞTIRMA! Video toplam süresini yalnızca konuşma süresine eşitleme. Her konuşma klibine (`audioPlacements`) hikâyede ait olduğu gerçek saniyeyi (`timelineStartSec`) ver. Aralarda doğal nefes boşlukları (0.6-2.0 sn), görsel girişler veya yüksek enerjili oynanışın kendi sesiyle aktığı konuşmasız eğlence bölümleri (`isSilentGameplay: true`, `muteVideo: false`) planla!',
    '3. BİREBİR KONU-GÖRÜNTÜ EŞLEŞMESİ (KONU SENKRONU): Konuşma cümlesi neyi anlatıyorsa ekrana o içerik etiketine (`contentTag`) sahip görsel/kesit gelsin! Örn: AI/geliştirme anlatılırken oynanış videosu değil ilgili ekran/görsel veya temiz bir şablon (`title`/`cards`/`list`/`stat`) gelsin. Uyumsuz görüntüyü sadece boşluk doldurmak için KOYMA!',
    '4. Video kesitlerinde verilen `startSec` değerini `startOffset` olarak kullan, sahne süresi kesit/video sınırını aşmasın. Aynı video kesitini veya aynı şablonu art arda tekrarlama! Konuşma çalan sahnede `muteVideo: true`, konuşmasız oynanış/tepki anında `muteVideo: false` yap.',
    '5. TEMPO & MÜZİK DENGESİ: İlk 2-3 saniyede izleyiciyi yakalayan güçlü bir kanca (hook) planla, kapanışı temiz bağla. Arka plan müziği varsa `recommendedBgMusicAutoDuck: true` ve dengeli `recommendedBgMusicVolume` (konuşmalı 0.18-0.28, konuşmasız 0.42-0.58) belirle.',
    '6. Prompttaki format, hedef süre, tempo, üslup, bölüm sırası ve yasaklı/zorunlu kelime kurallarının TAMAMINA harfiyen uy.',
    'JSON ŞEMASI:',
    `{
  "summary": "Plan özeti",
  "targetTotalDurationSec": 32.5,
  "audioPlacements": [
    { "clipId": "...", "mediaId": "...", "timelineStartSec": 1.8, "reason": "Açılış kancasından sonra girer" }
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
      "speechMatch": "İlk cümle veya sessiz oynanış",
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

  const userPrompt = [
    rulebookBlock,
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
    systemInstruction,
    userPrompt,
    compactUserPrompt,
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
}

interface RawCopywriterPayload {
  summary?: string;
  scenes?: RawCopywriterScenePatch[];
}

export async function runCopywriterAgent(params: {
  draft: DirectorPlanRaw;
  format: VideoFormat;
  videoStyle: DirectorVideoStyle;
  userPrompt: string;
  transcripts: AudioTranscriptEntry[];
  virtualClips: VirtualVideoClip[];
  rulebook?: PromptRulebook;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  session?: AgentSessionContext;
  signal?: AbortSignal;
}): Promise<{ draft: DirectorPlanRaw; summaryText: string; borrowedNote?: string }> {
  const scenes = Array.isArray(params.draft?.scenes) ? params.draft.scenes : [];
  if (scenes.length === 0) {
    return { draft: params.draft, summaryText: 'Düzenlenecek sahne bulunamadı.' };
  }

  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];

  // Describe exact editable text fields for every scene (including ALL multi-field extraFields)
  const sceneBriefs = scenes.map((sc, idx) => {
    const type = (sc.type || 'title') as SceneType;
    const tplId = Number(sc.templateId || 1);
    const schema = getTemplateMultiFieldSchema(type, tplId);
    return {
      sceneIndex: idx,
      type,
      templateId: tplId,
      durationSec: sc.duration,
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

  const clipContext =
    params.virtualClips.length > 0
      ? params.virtualClips
          .map(
            (c) =>
              `- ${c.displayName} [${formatSecTimestamp(c.startSec)}-${formatSecTimestamp(c.endSec)}]: ${c.description}`
          )
          .join('\n')
      : '';

  const speechContext =
    params.transcripts.length > 0
      ? params.transcripts
          .map((t) => `[${t.displayName}]: ${t.fullText}`)
          .join('\n')
          .slice(0, 2200)
      : '';

  const systemInstruction = [
    'Sen Wero Studio Metin & Kanca Yazarı (Ekran Metni ve Başlık Uzmanı) Ajanısın.',
    'Görevin: Onaylanan sahnelerin TÜM yazı alanlarını dikkat çekici, merak uyandıran, kısa, hatasız ve doğal Türkçeyle güçlendirmek.',
    'KURALLAR:',
    '1. SADECE geçerli JSON nesnesi döndür.',
    '2. Sahne sırasını, sayısını, `type`, `templateId`, `duration`, `mediaSlots` ve geçişleri ASLA değiştirme; sadece yazı alanlarını üret.',
    '3. ALTYAZIYI PAPAĞAN GİBİ KOPYALAMA! Konuşma metnini birebir tekrarlamak yerine izleyicinin gözüne çarpacak tamamlayıcı vurgu başlıkları, anahtar fikirler ve merak kancaları yaz.',
    '4. Her çoklu alanlı şablonda (`requiredExtraFields`) verilen TÜM anahtarları eksiksiz doldur. Hiçbir alan boş, gereksiz uzun paragraf, klişe dolgu söz veya "Yeni Bölüm / Kendi Medyanız / Kanal Adınız / Örnek" gibi kalıp metin olmasın.',
    '5. İlk sahnede güçlü bir merak kancası kur. Başlık (`title`), alt başlık (`subtitle`) ve rozet (`kicker`) birbirini tekrar etmesin.',
    params.format === '9:16'
      ? '6. 9:16 dikey Shorts formatı için başlıkları 2-5 kelimelik vurucu cümleler halinde tut.'
      : '6. 16:9 yatay video formatı için net, güçlü ve dengeli başlıklar yaz.',
    '7. Promptta verilen ton, kanal kimliği, ZORUNLU ve YASAKLI kelime kurallarına harfiyen uy!',
    'JSON ŞEMASI:',
    '{ "summary": "Kısa Türkçe özet", "scenes": [ { "sceneIndex": 0, "kicker": "...", "title": "...", "subtitle": "...", "extraFields": { "key": "değer" }, "cards": [{ "label": "01", "title": "...", "description": "..." }], "items": [{ "title": "...", "value": "..." }], "unitLabel": "...", "channelName": "...", "handle": "...", "buttonText": "..." } ] }',
  ].join('\n');

  const userPrompt = [
    params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
    `HEDEF FORMAT: ${params.format} | TARZ: ${styleOption.label}`,
    `KULLANICI KURGU PROMPTU: ${params.userPrompt.trim() || 'Vurucu, akıcı ve merak uyandıran Türkçe video metinleri yaz.'}`,
    speechContext ? `\nKONUŞMA METNİ (birebir kopyalama, tamamlayıcı vurgu yaz!):\n${speechContext}` : '',
    clipContext ? `\nKULLANILAN VİDEO KESİTLERİ:\n${clipContext}` : '',
    `\nDOLDURULACAK SAHNELER (${sceneBriefs.length} sahne):\n${JSON.stringify(sceneBriefs)}`,
  ]
    .filter(Boolean)
    .join('\n');

  const llmRes = await invokeAgentLLM({
    agentId: 'copywriter',
    configs: params.configs,
    allowFallback: params.allowFallback,
    legacyKeys: params.legacyKeys,
    systemInstruction,
    userPrompt,
    compactUserPrompt: userPrompt,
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
    };
  }

  let updatedCount = 0;
  const mergedScenes: DirectorPlanSceneRaw[] = scenes.map((orig, idx) => {
    const patch = patches.find((p) => p?.sceneIndex === idx);
    if (!patch || typeof patch !== 'object') return orig;

    updatedCount += 1;
    const next: DirectorPlanSceneRaw = { ...orig };
    if (typeof patch.kicker === 'string' && patch.kicker.trim()) {
      next.kicker = patch.kicker.trim();
    }
    if (typeof patch.title === 'string' && patch.title.trim()) {
      next.title = patch.title.trim();
    }
    if (typeof patch.subtitle === 'string' && patch.subtitle.trim()) {
      next.subtitle = patch.subtitle.trim();
    }

    if (patch.extraFields && typeof patch.extraFields === 'object') {
      const mergedExtra: Record<string, unknown> = {
        ...(orig.extraFields && typeof orig.extraFields === 'object' ? orig.extraFields : {}),
      };
      for (const [k, v] of Object.entries(patch.extraFields)) {
        if (typeof v === 'string' && v.trim()) {
          mergedExtra[k] = v.trim();
        }
      }
      next.extraFields = mergedExtra;
    }

    if (orig.type === 'cards' && Array.isArray(patch.cards) && patch.cards.length > 0) {
      next.cards = patch.cards;
    }
    if (orig.type === 'list' && Array.isArray(patch.items) && patch.items.length > 0) {
      next.items = patch.items;
    }
    if (orig.type === 'stat' && typeof patch.unitLabel === 'string' && patch.unitLabel.trim()) {
      next.unitLabel = patch.unitLabel.trim();
    }
    if (orig.type === 'cta') {
      if (typeof patch.channelName === 'string' && patch.channelName.trim()) {
        next.channelName = patch.channelName.trim();
      }
      if (typeof patch.handle === 'string') {
        next.handle = patch.handle.trim();
      }
      if (typeof patch.buttonText === 'string' && patch.buttonText.trim()) {
        next.buttonText = patch.buttonText.trim();
      }
    }

    return next;
  });

  return {
    draft: {
      ...params.draft,
      ...(typeof parsed?.summary === 'string' && parsed.summary.trim()
        ? { summary: parsed.summary.trim() }
        : {}),
      scenes: mergedScenes,
    },
    summaryText: `${updatedCount} sahnenin başlık ve yazı alanları güçlendirildi`,
    borrowedNote: llmRes.borrowedNote,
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
  userPrompt: string;
  round: number;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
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
    allowSilentGaps: true,
    userPrompt: params.userPrompt,
  });

  // Layer 2: Semantic AI review for prompt completeness, pacing, clip match, transition flow
  let aiIssues: QAAuditIssue[] = [];
  let aiSummary = '';
  let borrowedNote: string | undefined;
  let delegatedNote: string | undefined;

  try {
    const clipSummary =
      params.virtualClips.length > 0
        ? params.virtualClips
            .map(
              (c) =>
                `- ${c.displayName} (mediaId="${c.mediaId}") [${c.startSec.toFixed(1)}-${c.endSec.toFixed(1)}s]: ${c.description}`
            )
            .join('\n')
        : 'Video kesiti yok';

    const compactDraft = {
      summary: params.draft.summary,
      scenes: (params.draft.scenes || []).map((sc, idx) => ({
        i: idx + 1,
        sceneIndex: idx,
        type: sc.type,
        templateId: sc.templateId,
        duration: sc.duration,
        transition: sc.transition,
        kicker: sc.kicker,
        title: sc.title,
        subtitle: sc.subtitle,
        mediaSlots: sc.mediaSlots,
        extraFields: sc.extraFields,
        cardsCount: Array.isArray(sc.cards) ? sc.cards.length : undefined,
        itemsCount: Array.isArray(sc.items) ? sc.items.length : undefined,
      })),
    };

    const cardSummary =
      params.contentCards && params.contentCards.length > 0
        ? params.contentCards
            .map((c) => `- mediaId="${c.mediaId}" [${c.contentTag}] (${c.kind}): ${c.summary}`)
            .join('\n')
        : '';

    const systemInstruction = [
      'Sen Wero Studio Kalite Kontrol & Senkron Denetçisisin.',
      'Planı prompt kurallarına göre denetle; ancak KRİTİK HATA ile KÜÇÜK/ÖZNEL PÜRÜZÜ kesin olarak ayır.',
      'KRİTİK HATA (severity: "high", isCritical: true — YALNIZCA BUNLAR DÜZELTME TURU TETİKLER):',
      '1) Seste anlatılanla ekranda gösterilen görüntünün/etiketin bariz konu uyuşmazlığı.',
      '2) Konuşma seslerinin 0:00’dan hiç nefes boşluğu bırakmadan uç uca yığılması veya çakışması.',
      '3) Boş/siyah sahne, eksik medya yuvası, boş şablon alanı.',
      '4) Altyazı kayması, yanlış sahne süresine taşma.',
      '5) Prompttaki format, zorunlu veya yasaklı kelime kurallarının çiğnenmesi.',
      'KÜÇÜK/ÖZNEL NOTLAR (severity: "low"|"medium", isCritical: false): Ufak ifade tercihleri, geçiş önerileri veya stil puan farkları. Bunlar ASLA tüm planı baştan yazdırmaz!',
      'Her kritik sorunda tam `sceneIndex` (0-tabanlı), `timeRangeLabel` ("0:04-0:08") ve somut `fixInstruction` ver. Kritik sorun yoksa `passed: true` döndür.',
      'SADECE geçerli JSON nesnesi döndür:',
      '{ "passed": true, "summary": "Kısa Türkçe denetim özeti", "issues": [ { "category": "empty_field|media_mismatch|duration_sync|subtitle_sync|transition|prompt_missing|copy_quality", "severity": "high|medium|low", "isCritical": true, "sceneIndex": 0, "timeRangeLabel": "0:04-0:08", "message": "Somut hata açıklaması", "fixInstruction": "Tam olarak nasıl düzeltilecek" } ] }',
    ].join('\n');

    const userPrompt = [
      params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
      `DENETİM TURU: ${params.round}`,
      `KULLANICI PROMPTU: ${params.userPrompt.trim() || 'Eksiksiz, konu senkronlu ve akıcı Türkçe kurgu.'}`,
      params.totalAudioSec > 0
        ? `SON KONUŞMA BİTİŞ: ${params.totalAudioSec.toFixed(1)} sn | ALTYAZI BİTİŞ: ${params.subtitleEndSec.toFixed(1)} sn`
        : 'SES DOSYASI: Yok',
      `MEVCUT GÖRSEL/VİDEO SAYISI: ${params.visualItems.length}`,
      cardSummary ? `İÇERİK KARTLARI:\n${cardSummary}` : `VİDEO KESİTLERİ:\n${clipSummary}`,
      Array.isArray(params.draft.audioPlacements) && params.draft.audioPlacements.length > 0
        ? `SES YERLEŞTİRME PLANI:\n${JSON.stringify(params.draft.audioPlacements)}`
        : '',
      params.transcripts.length > 0
        ? `KONUŞMA ÖZETİ: ${params.transcripts.map((t) => t.fullText).join(' ').slice(0, 750)}`
        : '',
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
      systemInstruction,
      userPrompt,
      compactUserPrompt: userPrompt,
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
    delegatedNote =
      'Uygun yedek anahtar çalışmadı; otomatik kural denetimi ile devam edildi.';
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
