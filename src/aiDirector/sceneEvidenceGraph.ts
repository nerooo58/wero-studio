import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, VideoFormat } from '../types';
import {
  AudioTranscriptEntry,
  DirectorMediaNote,
  DirectorPlanSceneRaw,
  MediaContentCard,
  ResearchFact,
  SceneEvidenceAspectType,
  SceneEvidenceGraph,
  SceneEvidenceMotionLevel,
  SceneEvidenceNode,
  SceneEvidenceNumber,
  SceneEvidenceVisualRole,
  VirtualVideoClip,
} from './types';
import { sanitizeMediaFilenameLeak } from './promptLeakSanitizer';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

export function detectAspectTypeFromDimensions(
  width?: number,
  height?: number
): SceneEvidenceAspectType {
  if (!width || !height || width <= 0 || height <= 0) {
    return 'horizontal';
  }
  const ratio = width / height;
  if (ratio >= 1.12) return 'horizontal';
  if (ratio <= 0.88) return 'vertical';
  return 'square';
}

/**
 * Extracts ONLY real grounded numbers explicitly spoken in transcript or verified in media summaries.
 * Never fabricates scores, percentages, or timestamps; ignores standalone clock times like 00:12.
 */
export function extractGroundedNumbersFromText(text?: string): SceneEvidenceNumber[] {
  if (!text || !text.trim()) return [];
  const clean = text.replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
  const out: SceneEvidenceNumber[] = [];
  const seen = new Set<string>();

  // Percentage before or after number (%45 or 45%)
  const pctRe = /(?:%\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*%)/g;
  let m: RegExpExecArray | null;
  let pctGuard = 0;
  while ((m = pctRe.exec(clean)) !== null && pctGuard++ < 64) {
    if (m.index === pctRe.lastIndex) pctRe.lastIndex += 1;
    const rawNum = m[1] || m[2];
    const value = Number.parseFloat(rawNum.replace(',', '.'));
    if (!Number.isFinite(value)) continue;
    const raw = `%${rawNum}`;
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push({ raw, value, unit: '%', sourceText: clean.slice(0, 120) });
    }
  }

  // Numbers followed by meaningful metrics/units or rating slash (e.g. 60 FPS, 100 TL, 8/10, 3 adım, 2 kat)
  const unitRe =
    /\b(\d+(?:[.,]\d+)?)\s*(fps|ms|sn|saniye|dk|dakika|saat|gb|mb|hz|kat|kez|defa|adet|kişi|tl|dolar|euro|puan|bölüm|gün|ay|yıl|milyon|bin|k|m|\/\s*10|\/\s*100)\b/gi;
  let unitGuard = 0;
  while ((m = unitRe.exec(clean)) !== null && unitGuard++ < 64) {
    if (m.index === unitRe.lastIndex) unitRe.lastIndex += 1;
    const numStr = m[1];
    const unit = m[2].replace(/\s+/g, '');
    const value = Number.parseFloat(numStr.replace(',', '.'));
    if (!Number.isFinite(value)) continue;
    const raw = `${numStr} ${unit}`;
    if (!seen.has(raw)) {
      seen.add(raw);
      out.push({ raw, value, unit, sourceText: clean.slice(0, 120) });
    }
  }

  return out.slice(0, 6);
}

const EMOTION_OR_LAUGHTER_RE =
  /(kahkaha|gülüş|gülme|haha|hehe|ehue|şaka|komik|eğlence|şaşır|vay\s*be|inanılmaz|tepki|heyecan|çığlık|bomba|kritik|eyvah|oo+h)/i;

function inferMotionLevel(
  clip?: VirtualVideoClip,
  card?: MediaContentCard,
  speechEnergy = 0.5
): SceneEvidenceMotionLevel {
  const score = clip?.motionScore ?? card?.motionScore;
  if (typeof score === 'number' && Number.isFinite(score)) {
    if (score >= 0.65) return 'high';
    if (score <= 0.28) return 'low';
    return 'medium';
  }
  const hint = clip?.visualKindHint ?? card?.visualKindHint;
  if (hint === 'action') return 'high';
  if (hint === 'static_screen') return 'low';
  const e = clip?.energyLevel ?? card?.energyLevel;
  if (e === 'high') return 'high';
  if (e === 'low' && speechEnergy < 0.4) return 'low';
  return 'medium';
}

function inferVisualRole(params: {
  idx: number;
  totalCount: number;
  emotionText: string;
  energyLevel?: 'low' | 'medium' | 'high';
  hasNumbers: boolean;
  motionLevel: SceneEvidenceMotionLevel;
  transcriptText: string;
  hasLaughterOrEmotion: boolean;
}): SceneEvidenceVisualRole {
  const lower = `${params.emotionText} ${params.transcriptText}`.toLocaleLowerCase('tr-TR');
  if (params.idx === 0) return 'hook';
  if (
    params.idx === params.totalCount - 1 &&
    /(abone|yorum|beğen|takip|sonraki|görüşürüz|kapanış)/i.test(lower)
  ) {
    return 'cta';
  }
  if (params.hasLaughterOrEmotion) return 'reaction';
  if (
    params.idx >= Math.max(1, params.totalCount - 2) &&
    (params.energyLevel === 'high' || /(doruk|sonuç|kazan|patla|final|rekor)/i.test(lower))
  ) {
    return 'climax';
  }
  if (params.hasNumbers || /(karşılaştır|kanıt|ekran|sonuç|test|incele|fps|skor)/i.test(lower)) {
    return 'proof';
  }
  if (params.idx === 1 || /(kurulum|neden|başta|önce|hazır|ayar|menü)/i.test(lower)) {
    return 'setup';
  }
  return 'broll';
}

function computeSilenceGapAfterTime(
  endSec: number,
  subtitles: SubtitleSegment[],
  speechClips: SpeechClip[]
): number {
  let nextSpeechStart = Infinity;
  for (const seg of subtitles) {
    if (seg.startSec >= endSec - 0.05) {
      nextSpeechStart = Math.min(nextSpeechStart, seg.startSec);
    }
  }
  for (const clip of speechClips) {
    if (clip.timelineStartSec >= endSec - 0.05) {
      nextSpeechStart = Math.min(nextSpeechStart, clip.timelineStartSec);
    }
  }
  if (!Number.isFinite(nextSpeechStart)) return 0;
  return Math.max(0, Math.round((nextSpeechStart - endSec) * 1000));
}

function collectTranscriptForWindow(
  startSec: number,
  endSec: number,
  subtitles: SubtitleSegment[],
  transcripts: AudioTranscriptEntry[]
): string {
  const segTexts = subtitles
    .filter((s) => s.endSec > startSec + 0.04 && s.startSec < endSec - 0.04)
    .map((s) =>
      s.words && s.words.length > 0
        ? s.words.map((w) => w.text).join(' ').trim()
        : ''
    )
    .filter(Boolean);
  if (segTexts.length > 0) {
    return segTexts.join(' ').replace(/\s+/g, ' ').trim();
  }
  const matchingClip = transcripts.find(
    (t) =>
      t.timelineStartSec + t.durationSec > startSec + 0.05 &&
      t.timelineStartSec < endSec - 0.05
  );
  return matchingClip ? matchingClip.fullText.slice(0, 220).trim() : '';
}

/**
 * Builds the canonical shared SceneEvidenceGraph from real media/transcript/Vision artifacts.
 * All 6 agents anchor decisions to these compact `ev_XX` scene records without inventing data.
 */
export function buildSceneEvidenceGraph(params: {
  visualItems: MediaItem[];
  virtualClips: VirtualVideoClip[];
  contentCards: MediaContentCard[];
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  transcripts?: AudioTranscriptEntry[];
  mediaNotes?: Record<string, DirectorMediaNote>;
  userPrompt?: string;
  format: VideoFormat;
  beatTimesSec?: number[];
  researchFacts?: ResearchFact[];
}): SceneEvidenceGraph {
  const transcripts = params.transcripts ?? [];
  const mediaNotes = params.mediaNotes ?? {};
  const visualById = new Map(params.visualItems.map((v) => [v.id, v]));
  const rawEntries: Array<{
    startSec: number;
    endSec: number;
    mediaRef: SceneEvidenceNode['mediaRef'];
    aspectType: SceneEvidenceAspectType;
    transcriptText: string;
    speechEnergy: number;
    emotionText: string;
    visionTags: string[];
    motionLevel: SceneEvidenceMotionLevel;
    energyLevel?: 'low' | 'medium' | 'high';
    contentSummary?: string;
  }> = [];

  // 1. Primary video segments from virtualClips
  const coveredVideoIds = new Set<string>();
  const sortedVClips = [...params.virtualClips].sort((a, b) => {
    if (a.mediaId === b.mediaId) return a.startSec - b.startSec;
    return a.startSec - b.startSec;
  });

  const mediaFilenames = params.visualItems.map((v) => v.name).filter(Boolean);
  const cardsByMediaId = new Map<string, MediaContentCard[]>();
  for (const c of params.contentCards) {
    const arr = cardsByMediaId.get(c.mediaId) ?? [];
    arr.push(c);
    cardsByMediaId.set(c.mediaId, arr);
  }

  for (const vc of sortedVClips) {
    coveredVideoIds.add(vc.mediaId);
    const item = visualById.get(vc.mediaId);
    const mediaCards = cardsByMediaId.get(vc.mediaId) ?? [];
    const card = mediaCards.find(
      (c) => c.startSec === undefined || Math.abs(c.startSec - vc.startSec) < 1.5
    );
    const tags = Array.from(
      new Set(
        [vc.contentTag, ...(vc.keywords ?? []), ...(card?.keywords ?? [])]
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .slice(0, 6)
      )
    );
    const tText = collectTranscriptForWindow(vc.startSec, vc.endSec, params.subtitles, transcripts);
    const energyScore =
      typeof vc.energyScore === 'number'
        ? Math.max(0, Math.min(1, vc.energyScore))
        : vc.energyLevel === 'high'
          ? 0.84
          : vc.energyLevel === 'low'
            ? 0.28
            : 0.54;
    const motionLevel = inferMotionLevel(vc, card, energyScore);

    rawEntries.push({
      startSec: round3(Math.max(0, vc.startSec)),
      endSec: round3(Math.max(vc.startSec + 0.5, vc.endSec)),
      mediaRef: {
        mediaId: vc.mediaId,
        fileName: vc.fileName || item?.name,
        kind: 'video',
        startOffset: round3(vc.startSec),
        width: item?.width,
        height: item?.height,
      },
      aspectType: detectAspectTypeFromDimensions(item?.width, item?.height),
      transcriptText: tText,
      speechEnergy: round3(energyScore),
      emotionText: `${vc.emotion ?? ''} ${card?.emotion ?? ''} ${vc.description ?? ''}`,
      visionTags: tags,
      motionLevel,
      energyLevel: vc.energyLevel ?? card?.energyLevel,
      contentSummary: sanitizeMediaFilenameLeak(
        vc.description || card?.summary || mediaNotes[vc.mediaId]?.note || '',
        mediaFilenames,
        { fallback: '' }
      ) || undefined,
    });
  }

  // 2. Remaining visual items (images or videos not split into virtualClips)
  let nonClipCursor = 0;
  for (const item of params.visualItems) {
    if (item.kind === 'video' && coveredVideoIds.has(item.id)) continue;
    const card = (cardsByMediaId.get(item.id) ?? [])[0];
    const tags = Array.from(
      new Set(
        [card?.contentTag, ...(card?.keywords ?? [])]
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .slice(0, 6)
      )
    );
    const dur =
      item.kind === 'video' && item.duration && item.duration > 1
        ? Math.min(12, item.duration)
        : 4;
    const startSec = round3(nonClipCursor);
    const endSec = round3(startSec + dur);
    nonClipCursor = endSec;

    const tText = collectTranscriptForWindow(startSec, endSec, params.subtitles, transcripts);
    const energyScore =
      typeof card?.energyScore === 'number'
        ? Math.max(0, Math.min(1, card.energyScore))
        : card?.energyLevel === 'high'
          ? 0.8
          : card?.energyLevel === 'low'
            ? 0.3
            : 0.5;
    rawEntries.push({
      startSec,
      endSec,
      mediaRef: {
        mediaId: item.id,
        fileName: item.name,
        kind: item.kind === 'video' ? 'video' : 'image',
        startOffset: 0,
        width: item.width,
        height: item.height,
      },
      aspectType: detectAspectTypeFromDimensions(item.width, item.height),
      transcriptText: tText,
      speechEnergy: round3(energyScore),
      emotionText: `${card?.emotion ?? ''} ${card?.summary ?? ''} ${mediaNotes[item.id]?.note ?? ''}`,
      visionTags: tags,
      motionLevel: inferMotionLevel(undefined, card, energyScore),
      energyLevel: card?.energyLevel,
      contentSummary: sanitizeMediaFilenameLeak(
        card?.summary || mediaNotes[item.id]?.note || '',
        mediaFilenames,
        { fallback: '' }
      ) || undefined,
    });
  }

  // 3. Speech-only windows when no visual items were provided (or extra speech clips exist)
  if (rawEntries.length === 0) {
    if (params.subtitles.length > 0) {
      for (const seg of params.subtitles.slice(0, 16)) {
        const text = seg.words.map((w) => w.text).join(' ').trim();
        rawEntries.push({
          startSec: round3(seg.startSec),
          endSec: round3(Math.max(seg.startSec + 1.5, seg.endSec)),
          mediaRef: {
            kind: 'audio',
            startOffset: round3(seg.startSec),
          },
          aspectType: params.format === '9:16' ? 'vertical' : 'horizontal',
          transcriptText: text,
          speechEnergy: EMOTION_OR_LAUGHTER_RE.test(text) ? 0.82 : 0.56,
          emotionText: text,
          visionTags: [],
          motionLevel: 'low',
          contentSummary: text,
        });
      }
    } else if (params.speechClips.length > 0) {
      for (const clip of params.speechClips) {
        const tr = transcripts.find((t) => t.clipId === clip.id);
        const startSec = round3(clip.timelineStartSec);
        const endSec = round3(startSec + clip.durationSec);
        rawEntries.push({
          startSec,
          endSec,
          mediaRef: {
            mediaId: clip.mediaId,
            fileName: clip.name,
            kind: 'audio',
            startOffset: 0,
          },
          aspectType: params.format === '9:16' ? 'vertical' : 'horizontal',
          transcriptText: tr?.fullText || '',
          speechEnergy: 0.55,
          emotionText: tr?.fullText || '',
          visionTags: [],
          motionLevel: 'low',
          contentSummary: sanitizeMediaFilenameLeak(tr?.fullText?.slice(0, 120) || '', [clip.name], {
            fallback: 'Ses kaydı bölümü',
          }),
        });
      }
    }
  }

  const totalCount = rawEntries.length;
  let groundedNumbersCount = 0;

  const nodes: SceneEvidenceNode[] = rawEntries.map((entry, idx) => {
    const numSource = `${entry.transcriptText} ${entry.contentSummary ?? ''}`.trim();
    const extractedNumbers = extractGroundedNumbersFromText(numSource);
    groundedNumbersCount += extractedNumbers.length;

    const hasLaughterOrEmotion =
      EMOTION_OR_LAUGHTER_RE.test(`${entry.emotionText} ${entry.transcriptText}`) ||
      entry.speechEnergy >= 0.82;

    const silenceGapMs = computeSilenceGapAfterTime(
      entry.endSec,
      params.subtitles,
      params.speechClips
    );

    const visualRole = inferVisualRole({
      idx,
      totalCount,
      emotionText: entry.emotionText,
      energyLevel: entry.energyLevel,
      hasNumbers: extractedNumbers.length > 0,
      motionLevel: entry.motionLevel,
      transcriptText: entry.transcriptText,
      hasLaughterOrEmotion,
    });

    const sceneId = `ev_${String(idx + 1).padStart(2, '0')}`;
    return {
      sceneId,
      startSec: entry.startSec,
      endSec: entry.endSec,
      mediaRef: entry.mediaRef,
      aspectType: entry.aspectType,
      transcriptText: entry.transcriptText,
      speechEnergy: entry.speechEnergy,
      hasLaughterOrEmotion,
      silenceGapMs,
      visionTags: entry.visionTags,
      motionLevel: entry.motionLevel,
      visualRole,
      extractedNumbers,
      contentSummary: entry.contentSummary,
    };
  });

  const beatTimesSec = (params.beatTimesSec ?? []).slice(0, 180);
  const researchFacts = params.researchFacts && params.researchFacts.length > 0
    ? params.researchFacts
    : undefined;
  const researchNumbersCount = researchFacts
    ? researchFacts.reduce((acc, f) => acc + f.numbers.length, 0)
    : 0;
  const totalGroundedNumbers = groundedNumbersCount + researchNumbersCount;
  const summary =
    nodes.length > 0 || (researchFacts && researchFacts.length > 0)
      ? `${nodes.length} sahne kanıt düğümü hazırlandı (${totalGroundedNumbers} gerçek sayısal veri${researchFacts ? `, ${researchFacts.length} Wikipedia özeti` : ''}, ${nodes.filter((n) => n.motionLevel === 'high').length} yüksek hareket).`
      : 'Henüz sahne kanıtı yok (metin tabanlı kurgu).';

  return {
    version: 1,
    targetFormat: params.format,
    createdAt: Date.now(),
    nodes,
    beatTimesSec,
    groundedNumbersCount: totalGroundedNumbers,
    researchFacts,
    summary,
  };
}

/**
 * Formats compact SceneEvidenceGraph prompt context shared by Designer, Copywriter, QA & Director.
 */
export function formatSceneEvidenceGraphForAgent(
  graph?: SceneEvidenceGraph,
  maxNodes = 16
): string {
  if (!graph || (graph.nodes.length === 0 && (!graph.researchFacts || graph.researchFacts.length === 0))) {
    return '';
  }
  const lines = [
    `SAHNE KANIT PANOSU (${graph.nodes.length} kayıt · Format: ${graph.targetFormat}):`,
    'KURAL: Yalnızca buradaki sceneId kanıtlarına dayan; gerçek veri (sayı/etiket) yoksa ASLA sayı uydurma veya stat kartı seçme!',
  ];
  for (const n of graph.nodes.slice(0, maxNodes)) {
    const nums =
      n.extractedNumbers.length > 0
        ? `sayılar=[${n.extractedNumbers.map((x) => x.raw).join(', ')}]`
        : 'SAYI YOK->stat YASAK';
    const tags = n.visionTags.length > 0 ? n.visionTags.slice(0, 3).join(',') : '-';
    const flags = [
      `rol=${n.visualRole}`,
      `hareket=${n.motionLevel}`,
      `yön=${n.aspectType}`,
      n.hasLaughterOrEmotion ? 'duygu/kahkaha' : '',
      n.silenceGapMs >= 650 ? `sessizlik=${(n.silenceGapMs / 1000).toFixed(1)}s` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    const mediaLabel = n.mediaRef.mediaId
      ? `${n.mediaRef.kind}:${n.mediaRef.mediaId}@${(n.mediaRef.startOffset ?? 0).toFixed(1)}s`
      : n.mediaRef.kind;
    const trSnippet = n.transcriptText ? ` | söz="${n.transcriptText.slice(0, 65)}"` : '';
    lines.push(
      `- [${n.sceneId}] ${n.startSec.toFixed(1)}-${n.endSec.toFixed(1)}s | ${mediaLabel} | ${flags} | etiket=[${tags}] | ${nums}${trSnippet}`
    );
  }
  if (graph.researchFacts && graph.researchFacts.length > 0) {
    lines.push(`DOĞRULANMIŞ ARAŞTIRMA NOTLARI (${graph.researchFacts.length} kaynak — Wikipedia):`);
    for (const f of graph.researchFacts.slice(0, 4)) {
      const fNums =
        f.numbers.length > 0 ? ` | veriler=[${f.numbers.map((x) => x.raw).join(', ')}]` : '';
      lines.push(`- [${f.id}] ${f.title} (${f.lang.toUpperCase()}): ${f.summary.slice(0, 220)}${fNums}`);
    }
  }
  if (graph.beatTimesSec.length > 0) {
    lines.push(
      `- Müzik Vuruş Izgarası (${graph.beatTimesSec.length} beat): sessiz görsel kesimlerini vuruşlara hizala.`
    );
  }
  return lines.join('\n');
}

/**
 * Matches a draft or final scene to its strongest canonical SceneEvidenceNode.
 */
export function resolveEvidenceNodeForScene(
  graph: SceneEvidenceGraph | undefined,
  scene: Pick<DirectorPlanSceneRaw, 'evidenceId' | 'mediaSlots' | 'speechMatch' | 'title'>,
  startSec?: number,
  endSec?: number
): SceneEvidenceNode | undefined {
  if (!graph || graph.nodes.length === 0) return undefined;

  if (scene.evidenceId) {
    const exact = graph.nodes.find((n) => n.sceneId === scene.evidenceId);
    if (exact) return exact;
  }

  const slot = Array.isArray(scene.mediaSlots) ? scene.mediaSlots[0] : undefined;
  if (slot?.mediaId) {
    const matchingMedia = graph.nodes.filter((n) => n.mediaRef.mediaId === slot.mediaId);
    if (matchingMedia.length === 1) return matchingMedia[0];
    if (matchingMedia.length > 1) {
      const targetOff = typeof slot.startOffset === 'number' ? slot.startOffset : 0;
      return [...matchingMedia].sort(
        (a, b) =>
          Math.abs((a.mediaRef.startOffset ?? a.startSec) - targetOff) -
          Math.abs((b.mediaRef.startOffset ?? b.startSec) - targetOff)
      )[0];
    }
  }

  if (typeof startSec === 'number' && typeof endSec === 'number') {
    const mid = (startSec + endSec) / 2;
    let best: SceneEvidenceNode | undefined;
    let bestOverlap = -1;
    for (const n of graph.nodes) {
      const ov = Math.max(0, Math.min(endSec, n.endSec) - Math.max(startSec, n.startSec));
      if (ov > bestOverlap) {
        bestOverlap = ov;
        best = n;
      }
    }
    if (best && bestOverlap > 0.1) return best;
    return [...graph.nodes].sort(
      (a, b) =>
        Math.abs((a.startSec + a.endSec) / 2 - mid) -
        Math.abs((b.startSec + b.endSec) / 2 - mid)
    )[0];
  }

  return graph.nodes[0];
}
