import { createId } from '../presets';
import {
  sanitizeSubtitleSegments,
  transcribeWithGroqWhisper,
} from '../subtitles/groqTranscriber';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, SceneType, VideoFormat } from '../types';
import {
  extractJsonObjectLoose,
  extractSafeVideoSpeechSummary,
  extractVideoTimelineFrames,
  formatProviderError,
  formatSecTimestamp,
  invokeAgentLLM,
  resolveAudioDurationSafe,
  round3,
  throwIfAborted,
} from './agentProviders';
import { getTemplateMultiFieldSchema } from './catalogSummary';
import { auditAssembledProjectPlan } from './planValidator';
import {
  buildAgentCredentialPool,
  getAgentSourceShortName,
} from './settings';
import {
  AgentConfigsMap,
  AudioTranscriptEntry,
  DIRECTOR_VIDEO_STYLES,
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  QAAuditIssue,
  QAAuditReport,
  VirtualVideoClip,
} from './types';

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
  existingSubtitles?: SubtitleSegment[];
  cachedTranscripts?: Map<string, AudioTranscriptEntry>;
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
      // Try all distinct Groq keys in order starting from last working index
      const attemptOrder = [
        ...groqPool.slice(activePoolIdx),
        ...groqPool.slice(0, activePoolIdx),
      ];

      for (const cred of attemptOrder) {
        throwIfAborted(params.signal);
        try {
          segments = await transcribeWithGroqWhisper({
            apiKey: cred.apiKey,
            mediaId: item.id,
            mediaUrl: item.url,
            fileName: item.name,
            language: 'tr',
            clipId,
            timelineOffsetSec: clipStart,
            maxWordsPerSegment: 5,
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

// ===== AGENT 2: Kesit Çıkarıcı (Gemini / Groq, Sequential, Max 1 Hour / Video) =====

export interface ClipExtractorResult {
  virtualClips: VirtualVideoClip[];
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
  }>;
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

export async function runClipExtractorAgent(params: {
  videoItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  userPrompt: string;
  videoStyle: DirectorVideoStyle;
  transcripts: AudioTranscriptEntry[];
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
  signal?: AbortSignal;
  onVideoProgress?: (info: {
    index: number;
    total: number;
    displayName: string;
    detail: string;
    fraction: number;
  }) => void;
}): Promise<ClipExtractorResult> {
  if (params.videoItems.length === 0) {
    return {
      virtualClips: [],
      summaryText: 'Video yüklenmedi; kesit çıkarma atlandı.',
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

    const speechInfo = await extractSafeVideoSpeechSummary({
      item: videoItem,
      durationSec,
      groqApiKeys,
      signal: params.signal,
    });

    throwIfAborted(params.signal);

    // Ask Kesit Çıkarıcı Agent to pick best virtual clip intervals (no video duplication!)
    params.onVideoProgress?.({
      index: i + 1,
      total: params.videoItems.length,
      displayName: dispName,
      detail: `${dispName} · en uygun kesitler seçiliyor`,
      fraction: (i + 0.8) / params.videoItems.length,
    });

    const desiredMaxClips =
      durationSec >= 900 ? 6 : durationSec >= 180 ? 5 : durationSec >= 30 ? 4 : 2;
    const systemInstruction = [
      'Sen Wero Studio Kesit Çıkarıcı Ajanısın.',
      'Görevin: Verilen tek bir videonun zaman damgalı sahne karelerini ve varsa konuşma dökümünü inceleyerek kullanıcının kurgu promptuna EN UYGUN sanal kesit aralıklarını (`startSec`, `endSec`) belirlemek.',
      'KURALLAR:',
      '1. SADECE geçerli JSON nesnesi döndür.',
      `2. Kesitler 0 ile ${durationSec.toFixed(1)} saniye arasında olmalı. Her kesit 2.5 ile 25 saniye arası olsun.`,
      '3. Birbirinin kopyası olmayan, görsel hareketi/anlamı veya konuşması güçlü anları seç.',
      '4. Videoyu değiştirme veya filtre önerme; sadece sanal saniye aralığı + kısa Türkçe açıklama + neden seçildiğini ver.',
      'JSON ŞEMASI:',
      '{ "clips": [ { "startSec": 4.0, "endSec": 11.5, "description": "Kısa net açıklama", "reason": "Neden bu an seçildi", "hasSpeech": false } ] }',
    ].join('\n');

    const sceneChangeLines = frames
      .map((f) =>
        f.timeSec !== undefined
          ? `- ${formatSecTimestamp(f.timeSec)} (${f.timeSec.toFixed(1)}s)${
              (f.sceneChangeScore ?? 0) >= 18 ? ' [Yüksek sahne değişimi]' : ''
            }`
          : ''
      )
      .filter(Boolean)
      .join('\n');

    const userPrompt = [
      `VİDEO: "${dispName}" (orijinal: "${videoItem.name}", incelenen süre: ${durationSec.toFixed(1)} sn = ${formatSecTimestamp(durationSec)}${
        wasCappedAtOneHour ? ' — 1 saatten uzun olduğu için ilk 60 dk incelendi' : ''
      })`,
      meta?.note?.trim() ? `KULLANICI NOTU: ${meta.note.trim()}` : '',
      `KURGU TARZI: ${styleOption.label}`,
      `KULLANICI KURGU PROMPTU: ${params.userPrompt.trim() || 'Videodan en dikkat çekici ve akıcı anları seç.'}`,
      transcriptSnippet
        ? `DIŞ SES / ANA KONUŞMA ÖZETİ: ${transcriptSnippet}`
        : '',
      speechInfo.speechSummary
        ? `\nVİDEO İÇİ KONUŞMA DÖKÜMÜ:\n${speechInfo.speechSummary}`
        : speechInfo.skippedForMemory
          ? '\n(Video çok uzun/büyük olduğu için bellek koruması aktif: görsel sahne kareleri üzerinden analiz edildi.)'
          : '\n(Video içinde çözümlenen konuşma yok; görsel akışa göre kesit seç.)',
      sceneChangeLines ? `\nTARANAN ZAMAN NOKTALARI:\n${sceneChangeLines}` : '',
      `\nBu videodan en iyi 1-${desiredMaxClips} sanal kesiti JSON olarak çıkar.`,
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
        frameIntro: `"${dispName}" videosundan zaman sırasıyla alınmış ${frames.length} sahne karesi aşağıdadır. Görsel içeriğe bakarak en uygun kesit başlangıç–bitiş saniyelerini belirle.`,
        temperature: 0.3,
        signal: params.signal,
      });

      if (llmRes.borrowedNote) {
        borrowedNote = llmRes.borrowedNote;
      }

      const parsed = extractJsonObjectLoose<RawExtractedClipsPayload>(llmRes.text);
      const rawClips = Array.isArray(parsed?.clips) ? parsed!.clips! : [];

      for (const rc of rawClips.slice(0, desiredMaxClips)) {
        const sRaw = Number(rc?.startSec);
        const eRaw = Number(rc?.endSec);
        if (!Number.isFinite(sRaw) || !Number.isFinite(eRaw)) continue;
        const start = round3(Math.max(0, Math.min(Math.max(0, durationSec - 2), sRaw)));
        const end = round3(
          Math.max(start + Math.min(2, durationSec), Math.min(durationSec, eRaw))
        );
        const dur = round3(end - start);
        if (dur < 1.5) continue;
        extractedForVideo.push({
          id: createId('vclip'),
          mediaId: videoItem.id,
          fileName: videoItem.name,
          displayName: dispName,
          startSec: start,
          endSec: end,
          durationSec: dur,
          description:
            typeof rc?.description === 'string' && rc.description.trim()
              ? rc.description.trim().slice(0, 140)
              : `${dispName} (${formatSecTimestamp(start)}-${formatSecTimestamp(end)})`,
          reason:
            typeof rc?.reason === 'string' && rc.reason.trim()
              ? rc.reason.trim().slice(0, 180)
              : 'Kurgu promptuna en uygun an',
          hasSpeech: Boolean(rc?.hasSpeech ?? speechInfo.hasSpeech),
        });
      }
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
      );
    }

    // Explicitly drop frame base64 strings immediately before moving to the next video
    frames.length = 0;
    allVirtualClips.push(...extractedForVideo);
  }

  const allDelegated = fallbackVideosCount === params.videoItems.length;
  const note = allDelegated
    ? 'Uygun yedek anahtar çalışmadı; video kesitleri dengeli aralıklarla Ana Yönetmene devredildi.'
    : fallbackVideosCount > 0
      ? `${fallbackVideosCount} video için dengeli kesitler Ana Yönetmene devredildi.`
      : borrowedNote;

  return {
    virtualClips: allVirtualClips,
    summaryText: allDelegated
      ? `${params.videoItems.length} video için dengeli kesitler hazırlandı`
      : `${params.videoItems.length} videodan ${allVirtualClips.length} sanal kesit çıkarıldı`,
    delegatedToDirector: allDelegated,
    borrowedNote,
    note,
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
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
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
    'Sen Wero Studio Metin & Kanca Yazarı Ajanısın.',
    'Görevin: Ana Kurgu Yönetmeninin kurduğu sahnelerin TÜM yazı alanlarını dikkat çekici, merak uyandıran, kısa, okunaklı ve doğal Türkçeyle güçlendirmek ve eksiksiz doldurmak.',
    'KURALLAR:',
    '1. SADECE geçerli JSON nesnesi döndür.',
    '2. Sahne sırasını, sayısını, `type`, `templateId`, `duration`, `mediaSlots` ve geçişleri ASLA değiştirme; sadece yazı alanlarını üret.',
    '3. Her çoklu alanlı şablonda (`requiredExtraFields`) verilen TÜM anahtarları eksiksiz doldur. Hiçbir alan boş veya "Yeni Bölüm / Kendi Medyanız / Kanal Adınız / Örnek" gibi kalıp metin olmasın.',
    '4. İlk sahnede güçlü bir merak kancası kur. Başlık (`title`), alt başlık (`subtitle`) ve rozet (`kicker`) birbirini tekrar etmesin.',
    params.format === '9:16'
      ? '5. 9:16 dikey Shorts formatı için başlıkları 2-5 kelimelik vurucu cümleler halinde tut.'
      : '5. 16:9 yatay video formatı için net, güçlü ve dengeli başlıklar yaz.',
    'JSON ŞEMASI:',
    '{ "summary": "Kısa Türkçe özet", "scenes": [ { "sceneIndex": 0, "kicker": "...", "title": "...", "subtitle": "...", "extraFields": { "key": "değer" }, "cards": [{ "label": "01", "title": "...", "description": "..." }], "items": [{ "title": "...", "value": "..." }], "unitLabel": "...", "channelName": "...", "handle": "...", "buttonText": "..." } ] }',
  ].join('\n');

  const userPrompt = [
    `HEDEF FORMAT: ${params.format} | TARZ: ${styleOption.label}`,
    `KULLANICI KURGU PROMPTU: ${params.userPrompt.trim() || 'Vurucu, akıcı ve merak uyandıran Türkçe video metinleri yaz.'}`,
    speechContext ? `\nKONUŞMA METNİ:\n${speechContext}` : '',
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
    sceneIndex?: number;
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
  userPrompt: string;
  round: number;
  configs: AgentConfigsMap;
  allowFallback: boolean;
  legacyKeys: { groqApiKey?: string; geminiApiKey?: string };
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

    const systemInstruction = [
      'Sen Wero Studio Kalite Kontrol & Senkron Ajanısın.',
      'Hazırlanan kurgu planını baştan sona denetleyip net bir Denetim Raporu ver.',
      'Kontrol et: (1) boş kalan yazı/medya alanı, (2) yanlış eşleşen kesit/görsel, (3) video süresi taşması, (4) kayan altyazı, (5) uygunsuz/monoton geçiş, (6) kullanıcının promptunda istenip atlanan madde.',
      'SADECE geçerli JSON nesnesi döndür. Sorun yoksa `passed: true, issues: []` ver; gereksiz/küçük eleştiri uydurma, sadece gerçek ve düzeltilebilir kusurları bildir.',
      'JSON ŞEMASI:',
      '{ "passed": true, "summary": "Kısa Türkçe denetim özeti", "issues": [ { "category": "empty_field|media_mismatch|duration_sync|subtitle_sync|transition|prompt_missing|copy_quality", "severity": "high|medium|low", "sceneIndex": 0, "message": "Somut düzeltme talimatı" } ] }',
    ].join('\n');

    const userPrompt = [
      `DENETİM TURU: ${params.round}`,
      `KULLANICI PROMPTU: ${params.userPrompt.trim() || 'Eksiksiz, akıcı ve dikkat çekici Türkçe kurgu.'}`,
      params.totalAudioSec > 0
        ? `SES SÜRESİ: ${params.totalAudioSec.toFixed(1)} sn | ALTYAZI BİTİŞ: ${params.subtitleEndSec.toFixed(1)} sn`
        : 'SES DOSYASI: Yok',
      `MEVCUT GÖRSEL/VİDEO SAYISI: ${params.visualItems.length}`,
      `VİDEO KESİTLERİ:\n${clipSummary}`,
      params.transcripts.length > 0
        ? `KONUŞMA ÖZETİ: ${params.transcripts.map((t) => t.fullText).join(' ').slice(0, 700)}`
        : '',
      deterministicIssues.length > 0
        ? `\nOTOMATİK TESPİT EDİLEN SORUNLAR (${deterministicIssues.length}):\n${deterministicIssues.map((it, i) => `${i + 1}. ${it.message}`).join('\n')}`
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
      temperature: 0.2,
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
          .map((it) => ({
            category: VALID_QA_CATEGORIES.has(it.category as QAAuditIssue['category'])
              ? (it.category as QAAuditIssue['category'])
              : 'copy_quality',
            severity:
              it.severity === 'high' || it.severity === 'medium' || it.severity === 'low'
                ? it.severity
                : 'medium',
            sceneIndex:
              typeof it.sceneIndex === 'number' && Number.isFinite(it.sceneIndex)
                ? it.sceneIndex
                : undefined,
            message: it.message!.trim(),
          }));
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

  const passed = mergedIssues.length === 0;
  return {
    report: {
      passed,
      statusLabel: passed ? 'Geçti' : 'Düzeltme Gerekli',
      round: params.round,
      summary:
        aiSummary ||
        (passed
          ? 'Tüm sahneler, yazılar, kesitler ve senkron kontrolleri temiz geçti.'
          : `${mergedIssues.length} düzeltme maddesi Ana Kurgu Yönetmenine iletildi.`),
      issues: mergedIssues.slice(0, 12),
    },
    borrowedNote,
    delegatedNote,
  };
}
