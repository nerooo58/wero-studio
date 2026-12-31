import { MediaItem, OutputLanguage, SceneType, VideoFormat } from '../types';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { round3 } from './agentProviders';
import { compactDisplayText, sanitizeForbiddenWords } from './localCopywriter';
import { findForbiddenWordsInText } from './promptRulebook';
import { enforceVideoWideTemplateDiversity } from './planValidator';
import { enforceCentralRulePriorities } from './rulePriority';
import {
  collectSafeSpeechCutPoints,
  snapDraftSceneDurationsToSafeSpeechBoundaries,
} from './scriptAlignment';
import {
  createTemplateVarietyTracker,
  detectEditorialRoleFromText,
  getMaxTemplateUsageForSceneCount,
  pickEnergyAlignedTransition,
  pickRoleBasedTemplate,
  scoreVisualFourSignals,
  stemTurkishWord,
} from './semanticMatcher';
import {
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  MediaContentCard,
  PromptRulebook,
  VirtualVideoClip,
} from './types';

export interface CoherenceAuditResult {
  plan: DirectorPlanRaw;
  fixesApplied: string[];
  editorialNotes: string[];
}

export const SIMILARITY_REPEAT_THRESHOLD = 0.72;

export function normalizeTurkishTextForSimilarity(text: string): string {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/["'“”‘’«».,!?;:()[\]{}\\/|+_*~`^@#–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function computeTurkishTextSimilarity(a: string, b: string): number {
  const na = normalizeTurkishTextForSimilarity(a);
  const nb = normalizeTurkishTextForSimilarity(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const tokensA = na
    .split(' ')
    .filter((w) => w.length >= 2)
    .map((w) => stemTurkishWord(w));
  const tokensB = nb
    .split(' ')
    .filter((w) => w.length >= 2)
    .map((w) => stemTurkishWord(w));
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let tokenInter = 0;
  for (const t of setA) {
    if (setB.has(t)) tokenInter += 1;
  }
  const tokenUnion = setA.size + setB.size - tokenInter;
  const jaccard = tokenUnion > 0 ? tokenInter / tokenUnion : 0;

  // Character bigram Dice similarity to catch minor spelling / Turkish suffix drift
  const buildBigrams = (s: string): Map<string, number> => {
    const map = new Map<string, number>();
    const compact = s.replace(/\s+/g, ' ');
    for (let i = 0; i < compact.length - 1; i++) {
      const bg = compact.slice(i, i + 2);
      map.set(bg, (map.get(bg) ?? 0) + 1);
    }
    return map;
  };
  const bgA = buildBigrams(na);
  const bgB = buildBigrams(nb);
  let bgInter = 0;
  let bgTotal = 0;
  for (const count of bgA.values()) bgTotal += count;
  for (const count of bgB.values()) bgTotal += count;
  for (const [bg, countA] of bgA.entries()) {
    const countB = bgB.get(bg);
    if (countB) bgInter += Math.min(countA, countB);
  }
  const dice = bgTotal > 0 ? (2 * bgInter) / bgTotal : 0;

  return Math.max(0, Math.min(1, jaccard * 0.6 + dice * 0.4));
}

function buildProtectedPhraseSet(
  rulebook: PromptRulebook,
  mediaNotes: Record<string, DirectorMediaNote>
): string[] {
  const raw: string[] = [];
  for (const w of rulebook.requiredWords ?? []) {
    const n = normalizeTurkishTextForSimilarity(w);
    if (n.length >= 2) raw.push(n);
  }
  if (rulebook.channelHandle) {
    const ch = normalizeTurkishTextForSimilarity(rulebook.channelHandle);
    if (ch.length >= 2) raw.push(ch);
  }
  // Respect any quoted phrases from user prompt summary/notes
  const noteValues = Object.values(mediaNotes ?? {});
  for (const mn of noteValues) {
    if (mn?.note) {
      const n = normalizeTurkishTextForSimilarity(mn.note);
      if (n.length >= 4) raw.push(n);
    }
  }
  return Array.from(new Set(raw));
}

function isProtectedUserText(text: string, protectedPhrases: string[]): boolean {
  const norm = normalizeTurkishTextForSimilarity(text);
  if (!norm) return false;
  return protectedPhrases.some(
    (p) => norm === p || norm.includes(p) || (norm.length >= 6 && p.includes(norm))
  );
}

function isEligibleForSimilarityCheck(text: string): boolean {
  const norm = normalizeTurkishTextForSimilarity(text);
  if (!norm) return false;
  const tokens = norm.split(' ').filter((w) => w.length >= 2);
  return tokens.length >= 2 || norm.length >= 10;
}

function pickUnusedContextSuffix(params: {
  scene: DirectorPlanSceneRaw;
  sceneIndex: number;
  startSec: number;
  endSec: number;
  subtitles: SubtitleSegment[];
  existingNormalized: string[];
  originalNorm: string;
  outputLanguage?: OutputLanguage;
}): string {
  const { scene, sceneIndex, startSec, endSec, subtitles, existingNormalized, originalNorm } =
    params;
  const isEn = params.outputLanguage === 'en';

  const isNovel = (candidate: string) => {
    const cNorm = normalizeTurkishTextForSimilarity(candidate);
    if (!cNorm || cNorm === originalNorm) return false;
    return existingNormalized.every((prev) => computeTurkishTextSimilarity(cNorm, prev) < 0.72);
  };

  // 1) Distinct transcript snippet from this exact scene window
  const windowText = getWindowTranscriptText(subtitles, startSec, endSec);
  if (windowText) {
    const snippet = compactDisplayText(windowText, 46);
    if (isNovel(snippet)) return snippet;
  }

  // 2) Scene topicTag if different from the repeated phrase
  if (scene.topicTag?.trim() && isNovel(scene.topicTag)) {
    return compactDisplayText(scene.topicTag.trim(), 36);
  }

  // 3) Distinct clip/role context fallback
  const stageLabels = isEn
    ? ['Opening Highlight', 'Core Detail', 'Featured Moment', 'Final Recap']
    : ['Açılış Vurgusu', 'Temel Detay', 'Öne Çıkan An', 'Sonuç Özeti'];
  const baseLabel = stageLabels[sceneIndex % stageLabels.length];
  return isEn ? `Part ${sceneIndex + 1} · ${baseLabel}` : `Bölüm ${sceneIndex + 1} · ${baseLabel}`;
}

function getWindowTranscriptText(
  subtitles: SubtitleSegment[],
  startSec: number,
  endSec: number
): string {
  return subtitles
    .filter((s) => s.endSec > startSec + 0.05 && s.startSec < endSec - 0.05)
    .map((s) => s.words.map((w) => w.text).join(' '))
    .join(' ')
    .trim();
}

/**
 * Single-Pass Logical Coherence Self-Audit (Loop-Free):
 * Evaluates the drafted plan through a first-time viewer's eyes right before
 * final application by the Ana Kurgu Yönetmeni across Local, Hybrid, and Full AI modes.
 * - Verifies opening hook speed & impact
 * - Enforces Visual Liveness intervals (16:9 <= 7.5s, 9:16 <= 4.0s) WITHOUT splitting SpeechClip audio
 * - Catches off-topic or prompt-excluded media scenes using 4-signal scoring and swaps cleanly
 * - Eliminates consecutive template/transition repetition & duplicate clip slices
 * - Records plain-Turkish rationale notes for the "AI Kurgu Özeti" panel
 */
export function runCoherenceSelfAuditPass(params: {
  draft: DirectorPlanRaw;
  format: VideoFormat;
  videoStyle: DirectorVideoStyle;
  rulebook: PromptRulebook;
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  contentCards: MediaContentCard[];
  virtualClips: VirtualVideoClip[];
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  outputLanguage?: OutputLanguage;
}): CoherenceAuditResult {
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const scenesIn = Array.isArray(params.draft.scenes) ? params.draft.scenes : [];
  if (scenesIn.length === 0) {
    return {
      plan: params.draft,
      fixesApplied: [],
      editorialNotes: ['Tek turlu mantık denetimi: Sahne listesi boş olduğu için değişiklik yapılmadı.'],
    };
  }

  const isShort =
    params.format === '9:16' ||
    params.rulebook.detectedFormatHint === '9:16' ||
    params.videoStyle === 'shorts_fast';
  const fixesApplied: string[] = [];
  const nextScenes: DirectorPlanSceneRaw[] = scenesIn.map((s) => ({
    ...s,
    mediaSlots: Array.isArray(s.mediaSlots) ? s.mediaSlots.map((m) => ({ ...m })) : undefined,
    cards: Array.isArray(s.cards) ? s.cards.map((c) => ({ ...c })) : undefined,
    items: Array.isArray(s.items) ? s.items.map((it) => ({ ...it })) : undefined,
  }));

  // Index used clip slices & images so we never duplicate an active visual during swaps
  const usedClipKeys = new Set<string>();
  const usedImageIds = new Set<string>();
  for (const sc of nextScenes) {
    for (const sl of sc.mediaSlots ?? []) {
      if (!sl.mediaId) continue;
      const item = params.visualItems.find((v) => v.id === sl.mediaId);
      if (item?.kind === 'image') {
        usedImageIds.add(sl.mediaId);
      } else {
        const off = Math.round((sl.startOffset ?? 0) * 2);
        usedClipKeys.add(`${sl.mediaId}:${off}`);
      }
    }
  }

  const videoDurationById = new Map<string, number>();
  for (const v of params.visualItems) {
    if (v.kind === 'video' && v.duration && Number.isFinite(v.duration)) {
      videoDurationById.set(v.id, v.duration);
    }
  }

  const auditTracker = createTemplateVarietyTracker(
    nextScenes.length * 131 + params.visualItems.length * 19 + 7
  );
  auditTracker.seedFromScenes(nextScenes);
  const auditMaxTemplateUsage = getMaxTemplateUsageForSceneCount(nextScenes.length);

  // 1. Opening Hook Audit (First scene without bound audio should not drag > 3.6s in Shorts or > 4.2s in 16:9)
  const firstScene = nextScenes[0];
  if (
    firstScene &&
    !(firstScene.speechClipIds?.length || firstScene.speechClipId) &&
    typeof firstScene.duration === 'number'
  ) {
    const maxOpener = isShort ? 2.8 : params.videoStyle === 'documentary' ? 3.8 : 3.2;
    if (firstScene.duration > maxOpener + 0.6) {
      firstScene.duration = maxOpener;
      fixesApplied.push(
        `Açılış kancası ilk ${maxOpener} sn içinde dikkati yakalayacak şekilde sıkılaştırıldı.`
      );
    }
  }

  // 2. Topic–Visual Alignment Check & Off-Topic Guard (4-signal check per speech-backed media scene)
  let tCursor = 0;
  let offTopicFixed = 0;
  for (let i = 0; i < nextScenes.length; i++) {
    const sc = nextScenes[i];
    const dur = Math.max(1.8, sc.duration ?? (isShort ? 2.8 : 4.4));
    const winStart = tCursor;
    const winEnd = round3(tCursor + dur);
    tCursor = winEnd;

    if (sc.type !== 'media' || sc.isSilentGameplay || !sc.mediaSlots || sc.mediaSlots.length !== 1) {
      continue;
    }

    const slot = sc.mediaSlots[0];
    if (!slot?.mediaId) continue;

    const topicText =
      sc.speechMatch?.trim() ||
      getWindowTranscriptText(params.subtitles, winStart, winEnd) ||
      `${sc.topicTag ?? ''} ${sc.title ?? ''}`.trim();

    if (topicText.length < 6) continue;

    const vItem = params.visualItems.find((v) => v.id === slot.mediaId);
    const card =
      params.contentCards.find(
        (c) =>
          c.mediaId === slot.mediaId &&
          (c.startSec === undefined || Math.abs(c.startSec - (slot.startOffset ?? 0)) < 1.2)
      ) ?? params.contentCards.find((c) => c.mediaId === slot.mediaId);
    const vClip = params.virtualClips.find(
      (vc) => vc.mediaId === slot.mediaId && Math.abs(vc.startSec - (slot.startOffset ?? 0)) < 1.2
    );

    const narrativeProgress = i / Math.max(1, nextScenes.length - 1);
    const currRes = scoreVisualFourSignals({
      topicText,
      subtopics: params.rulebook.subtopics,
      format: params.format,
      sceneNarrativeProgress: narrativeProgress,
      rulebook: params.rulebook,
      candidate: {
        kind: vItem?.kind === 'video' ? 'video' : 'image',
        displayName: vClip?.displayName ?? card?.displayName ?? vItem?.name,
        contentTag: vClip?.contentTag ?? card?.contentTag ?? slot.contentTag,
        keywords: vClip?.keywords ?? card?.keywords,
        summary: vClip?.description ?? card?.summary ?? params.mediaNotes[slot.mediaId]?.note,
        visualKindHint: vClip?.visualKindHint ?? card?.visualKindHint,
        energyLevel: vClip?.energyLevel ?? card?.energyLevel,
        confidenceLevel: vClip?.confidenceLevel ?? card?.confidenceLevel,
        confidenceScore: vClip?.confidenceScore ?? card?.confidenceScore,
        width: vItem?.width,
        height: vItem?.height,
        startSec: slot.startOffset,
        sourceDurationSec: videoDurationById.get(slot.mediaId),
      },
    });

    // Flag clearly off-topic / banned action media under explanatory narration (< 0.08)
    if (currRes.totalScore < 0.08 && params.subtitles.length > 0) {
      // Search unused clips/images for a genuinely matching visual (>= 0.30)
      let bestSwap:
        | { kind: 'video'; vc: VirtualVideoClip; score: number }
        | { kind: 'image'; item: MediaItem; card?: MediaContentCard; score: number }
        | null = null;

      for (const vc of params.virtualClips) {
        const key = `${vc.mediaId}:${Math.round(vc.startSec * 2)}`;
        if (usedClipKeys.has(key)) continue;
        const alt = scoreVisualFourSignals({
          topicText,
          subtopics: params.rulebook.subtopics,
          format: params.format,
          sceneNarrativeProgress: narrativeProgress,
          rulebook: params.rulebook,
          candidate: {
            kind: 'video',
            displayName: vc.displayName,
            contentTag: vc.contentTag,
            keywords: vc.keywords,
            summary: vc.description,
            visualKindHint: vc.visualKindHint,
            energyLevel: vc.energyLevel,
            confidenceLevel: vc.confidenceLevel,
            confidenceScore: vc.confidenceScore,
            startSec: vc.startSec,
            sourceDurationSec: videoDurationById.get(vc.mediaId),
          },
        });
        if (alt.totalScore >= 0.3 && (!bestSwap || alt.totalScore > bestSwap.score)) {
          bestSwap = { kind: 'video', vc, score: alt.totalScore };
        }
      }
      for (const img of params.visualItems.filter((v) => v.kind === 'image')) {
        if (usedImageIds.has(img.id)) continue;
        const c = params.contentCards.find((cc) => cc.mediaId === img.id);
        const alt = scoreVisualFourSignals({
          topicText,
          subtopics: params.rulebook.subtopics,
          format: params.format,
          sceneNarrativeProgress: narrativeProgress,
          rulebook: params.rulebook,
          candidate: {
            kind: 'image',
            displayName: c?.displayName ?? '',
            contentTag: c?.contentTag,
            keywords: c?.keywords,
            summary: c?.summary ?? params.mediaNotes[img.id]?.note,
            visualKindHint: c?.visualKindHint,
            energyLevel: c?.energyLevel,
            confidenceLevel: c?.confidenceLevel,
            confidenceScore: c?.confidenceScore,
            width: img.width,
            height: img.height,
          },
        });
        if (alt.totalScore >= 0.3 && (!bestSwap || alt.totalScore > bestSwap.score)) {
          bestSwap = { kind: 'image', item: img, card: c, score: alt.totalScore };
        }
      }

      if (bestSwap?.kind === 'video') {
        const vc = bestSwap.vc;
        usedClipKeys.add(`${vc.mediaId}:${Math.round(vc.startSec * 2)}`);
        sc.mediaSlots = [
          {
            mediaId: vc.mediaId,
            fileName: vc.fileName,
            startOffset: vc.startSec,
            muteVideo: true,
            contentTag: vc.contentTag,
          },
        ];
        sc.topicTag = vc.contentTag;
        sc.visualSelectionReason = `Mantık denetimi: Alakasız görsel yerine konuşmayla uyumlu "${vc.contentTag || vc.displayName}" kesitine geçildi.`;
        offTopicFixed += 1;
      } else if (bestSwap?.kind === 'image') {
        const { item: img, card: c } = bestSwap;
        usedImageIds.add(img.id);
        sc.mediaSlots = [
          {
            mediaId: img.id,
            fileName: img.name,
            muteVideo: false,
            contentTag: c?.contentTag,
          },
        ];
        sc.topicTag = c?.contentTag;
        sc.visualSelectionReason = `Mantık denetimi: Konuyla uyumlu "${c?.contentTag || 'eşleşen görsel'}" görseliyle değiştirildi.`;
        offTopicFixed += 1;
      } else {
        // Strict Uncertainty Rule: convert off-topic gameplay into a clean role-matched typography scene!
        const { role, sceneTypeHint, listStyleHint } = detectEditorialRoleFromText(topicText);
        const fallbackType: SceneType =
          sceneTypeHint === 'stat' ? 'cards' : sceneTypeHint === 'list' ? 'list' : 'cards';
        const tpl = pickRoleBasedTemplate({
          role,
          sceneType: fallbackType,
          videoStyle: params.videoStyle,
          isShort,
          cursor: i,
          tracker: auditTracker,
          maxUsagePerTemplate: auditMaxTemplateUsage,
        });
        const cleanHeading = sanitizeForbiddenWords(
          compactDisplayText(topicText, isShort ? 52 : 68),
          params.rulebook
        );
        sc.type = fallbackType;
        sc.templateId = tpl;
        sc.mediaSlots = undefined;
        sc.layout = undefined;
        sc.fit = undefined;
        sc.kicker = isEn
          ? role === 'comparison'
            ? 'COMPARISON'
            : 'KEY FOCUS'
          : role === 'comparison'
            ? 'KARŞILAŞTIRMA'
            : 'KONU VURGUSU';
        sc.title = cleanHeading || sc.title || (isEn ? 'Key Point' : 'Öne Çıkan Nokta');
        if (fallbackType === 'list') {
          sc.style = listStyleHint ?? 'numbered';
          sc.items = [
            { title: cleanHeading || (isEn ? 'Main Topic' : 'Ana Konu'), value: '01' },
            {
              title: compactDisplayText(sc.subtitle || (isEn ? 'Core detail' : 'Temel detay'), 56),
              value: '02',
            },
          ];
        } else {
          sc.cards = [
            {
              label: '01',
              title: cleanHeading || (isEn ? 'Main Topic' : 'Ana Konu'),
              description: isEn ? 'Aligned with narration' : 'Konuşmayla uyumlu vurgu',
            },
            {
              label: '02',
              title: compactDisplayText(sc.subtitle || (isEn ? 'Key Detail' : 'Önemli Detay'), 46),
              description: isEn ? 'Clear visual support' : 'Net görsel destek',
            },
          ];
        }
        sc.visualSelectionReason =
          'Mantık denetimi: Bu bölümde konuşma konusuyla uyuşmayan medya kaldırılıp temiz tipografi/kart sahnesine dönüştürüldü.';
        offTopicFixed += 1;
      }
    }
  }
  if (offTopicFixed > 0) {
    fixesApplied.push(`${offTopicFixed} alakasız/uyumsuz görsel eşleşmesi tek turda düzeltildi.`);
  }

  // 3. Visual Liveness Cadence Audit (split overly long static/single-visual scenes WITHOUT splitting speech audio or words!)
  const minSplitPartDur = isShort ? 2.0 : params.videoStyle === 'documentary' ? 6.0 : 5.2;
  const maxVisualSpan = isShort ? 4.1 : params.videoStyle === 'documentary' ? 14.0 : 12.0;
  const targetSplitStep = isShort ? 2.8 : params.videoStyle === 'documentary' ? 7.2 : 6.2;
  const safeSpeechCutPoints =
    params.subtitles.length > 0
      ? collectSafeSpeechCutPoints(params.subtitles, params.speechClips)
      : [];
  const livelyScenes: DirectorPlanSceneRaw[] = [];
  let livenessSplits = 0;
  let sceneCursor = 0;

  for (let i = 0; i < nextScenes.length; i++) {
    const sc = nextScenes[i];
    const dur = sc.duration ?? 4.0;
    const scStart = round3(sceneCursor);
    const scEnd = round3(sceneCursor + dur);
    sceneCursor = scEnd;

    const canSplitVisual =
      dur > maxVisualSpan &&
      dur >= minSplitPartDur * 2 &&
      sc.type !== 'cta' &&
      !sc.isSilentGameplay &&
      livelyScenes.length < 28;

    if (!canSplitVisual) {
      livelyScenes.push(sc);
      continue;
    }

    const hasOverlappingSpeech = params.subtitles.some(
      (sub) => sub.endSec > scStart + 0.05 && sub.startSec < scEnd - 0.05
    );

    let splitBoundaries: number[] | null = null;
    if (hasOverlappingSpeech) {
      const innerCandidates = safeSpeechCutPoints.filter(
        (sp) => sp.timeSec >= scStart + minSplitPartDur && sp.timeSec <= scEnd - minSplitPartDur
      );
      const pickedCuts: number[] = [];
      let winStart = scStart;
      let splitGuard = 0;
      while (scEnd - winStart > maxVisualSpan && pickedCuts.length < 2 && splitGuard++ < 8) {
        const sentenceSegPool = innerCandidates.filter(
          (sp) =>
            sp.priority >= 3 &&
            sp.timeSec >= winStart + minSplitPartDur &&
            sp.timeSec <= scEnd - minSplitPartDur
        );
        const pausePool =
          sentenceSegPool.length > 0
            ? sentenceSegPool
            : innerCandidates.filter(
                (sp) =>
                  sp.priority >= 2 &&
                  sp.timeSec >= winStart + minSplitPartDur &&
                  sp.timeSec <= scEnd - minSplitPartDur
              );
        if (pausePool.length === 0) break;
        const ideal = winStart + targetSplitStep;
        pausePool.sort((a, b) => {
          if (b.priority !== a.priority) return b.priority - a.priority;
          return Math.abs(a.timeSec - ideal) - Math.abs(b.timeSec - ideal);
        });
        if (!(pausePool[0].timeSec > winStart)) break;
        pickedCuts.push(pausePool[0].timeSec);
        winStart = pausePool[0].timeSec;
      }
      if (pickedCuts.length > 0) {
        splitBoundaries = [scStart, ...pickedCuts, scEnd];
      } else {
        // No sentence/segment/pause boundary inside this speech scene -> preserve intact (0 mid-word/mid-sentence cuts)
        livelyScenes.push(sc);
        continue;
      }
    } else {
      const maxPartsByMinDur = Math.max(1, Math.floor(dur / minSplitPartDur));
      const parts = Math.min(3, maxPartsByMinDur, Math.max(2, Math.ceil(dur / targetSplitStep)));
      if (parts < 2) {
        livelyScenes.push(sc);
        continue;
      }
      const partDur = round3(dur / parts);
      splitBoundaries = [scStart];
      for (let p = 1; p < parts; p++) {
        splitBoundaries.push(round3(scStart + partDur * p));
      }
      splitBoundaries.push(scEnd);
    }

    const parts = splitBoundaries.length - 1;
    for (let p = 0; p < parts; p++) {
      const partDur = round3(Math.max(minSplitPartDur, splitBoundaries[p + 1] - splitBoundaries[p]));
      if (p === 0) {
        livelyScenes.push({
          ...sc,
          duration: partDur,
          visualSelectionReason:
            sc.visualSelectionReason ||
            'Görsel canlılık kuralı gereği uzun anlatım konuşma sınırlarından bölündü (kelime/cümle kesilmedi).',
        });
      } else {
        // Create a fresh complementary visual beat without altering audio ownership (`speechClipIds` stays only on part 0!)
        const roleInfo = detectEditorialRoleFromText(sc.speechMatch || sc.title || '');
        const altType: SceneType = sc.type === 'cards' ? 'list' : 'cards';
        const prev = livelyScenes[livelyScenes.length - 1];
        const altTpl = pickRoleBasedTemplate({
          role: roleInfo.role,
          sceneType: altType,
          videoStyle: params.videoStyle,
          isShort,
          prevTemplateId: prev?.templateId,
          prevSceneType: prev?.type as SceneType | undefined,
          cursor: i + p,
          tracker: auditTracker,
          maxUsagePerTemplate: auditMaxTemplateUsage,
        });
        const altTrans = pickEnergyAlignedTransition({
          energy: params.rulebook.tempo === 'fast' ? 'high' : 'medium',
          isShort,
          videoStyle: params.videoStyle,
          prevTransition: prev?.transition,
          cursor: i + p,
        });
        const beatTitle = sanitizeForbiddenWords(
          compactDisplayText(
            sc.subtitle || sc.title || (isEn ? 'Key Continuation' : 'Devam Vurgusu'),
            isShort ? 50 : 66
          ),
          params.rulebook
        );
        livelyScenes.push({
          type: altType,
          templateId: altTpl,
          style: altType === 'list' ? roleInfo.listStyleHint ?? 'numbered' : undefined,
          kicker: isEn ? 'KEY CONTINUATION' : 'DEVAM VURGUSU',
          title: beatTitle,
          subtitle: sc.topicTag
            ? isEn
              ? `${sc.topicTag} in focus`
              : `${sc.topicTag} odaklı akış`
            : isEn
              ? 'Story continues'
              : 'Anlatım sürüyor',
          cards:
            altType === 'cards'
              ? [
                  {
                    label: '01',
                    title: beatTitle,
                    description: isEn ? 'Main takeaway continues' : 'Ana vurgu devam ediyor',
                  },
                  {
                    label: '02',
                    title: sc.topicTag || (isEn ? 'Core Point' : 'Temel Nokta'),
                    description: isEn ? 'Fresh visual angle' : 'Görsel tazelik değişimi',
                  },
                ]
              : undefined,
          items:
            altType === 'list'
              ? [
                  { title: beatTitle, value: isEn ? 'Highlight' : 'Vurgu' },
                  {
                    title: sc.topicTag || (isEn ? 'Important Detail' : 'Önemli Ayrıntı'),
                    value: isEn ? 'Detail' : 'Detay',
                  },
                ]
              : undefined,
          duration: partDur,
          transition: altTrans.transition,
          transitionDuration: altTrans.durationSec,
          topicTag: sc.topicTag,
          speechClipId: sc.speechClipId,
          speechMatch: sc.speechMatch,
          visualSelectionReason:
            'Konuşma kesilmeden ekrandaki statik süreyi kırmak için cümle sınırında tamamlayıcı görsel değişim eklendi.',
          matchConfidence: 'high',
          matchConfidenceScore: 0.85,
        });
      }
    }
    livenessSplits += 1;
  }
  if (livenessSplits > 0) {
    fixesApplied.push(
      `${livenessSplits} uzun sabit sahne konuşma ve kelime sınırları korunarak görsel değişimlere bölündü.`
    );
  }

  if (params.subtitles.length > 0 && livelyScenes.length >= 2) {
    const snappedAfterLiveness = snapDraftSceneDurationsToSafeSpeechBoundaries({
      scenes: livelyScenes,
      subtitles: params.subtitles,
      speechClips: params.speechClips,
    });
    if (snappedAfterLiveness.adjustedCuts > 0) {
      for (let idx = 0; idx < livelyScenes.length; idx++) {
        livelyScenes[idx] = snappedAfterLiveness.scenes[idx];
      }
      fixesApplied.push(
        `${snappedAfterLiveness.adjustedCuts} sahne sınırı güvenli konuşma/cümle sonuna hizalandı.`
      );
    }
  }

  // 4. Final anti-repetition, clip slice deduplication, and forbidden word sweep
  let repeatFixes = 0;
  const seenSliceSig = new Set<string>();
  for (let i = 0; i < livelyScenes.length; i++) {
    const sc = livelyScenes[i];
    const cleanTitle = sc.title ? sanitizeForbiddenWords(sc.title, params.rulebook) : sc.title;
    const cleanSub = sc.subtitle ? sanitizeForbiddenWords(sc.subtitle, params.rulebook) : sc.subtitle;
    if (
      (sc.title && findForbiddenWordsInText(params.rulebook, sc.title).length > 0) ||
      (sc.subtitle && findForbiddenWordsInText(params.rulebook, sc.subtitle).length > 0)
    ) {
      fixesApplied.push(`Sahne ${i + 1} içindeki yasaklı ifade temizlendi.`);
    }
    sc.title = cleanTitle;
    sc.subtitle = cleanSub;
    if (sc.kicker) sc.kicker = sanitizeForbiddenWords(sc.kicker, params.rulebook);

    // Prevent consecutive identical transitions
    if (i > 0) {
      const prev = livelyScenes[i - 1];
      if (sc.transition && sc.transition === prev.transition) {
        const tr = pickEnergyAlignedTransition({
          energy: sc.isSilentGameplay ? 'high' : 'medium',
          isShort,
          videoStyle: params.videoStyle,
          prevTransition: prev.transition,
          cursor: i + 2,
        });
        sc.transition = tr.transition;
        sc.transitionDuration = tr.durationSec;
        repeatFixes += 1;
      }
    }

    // Track exact duplicate clip slices
    if (sc.type === 'media' && sc.mediaSlots?.length === 1) {
      const sl = sc.mediaSlots[0];
      const item = params.visualItems.find((v) => v.id === sl.mediaId);
      if (item?.kind === 'video') {
        const sig = `${sl.mediaId}:${Math.round((sl.startOffset ?? 0) * 2)}`;
        if (seenSliceSig.has(sig)) {
          const unused = params.virtualClips.find(
            (vc) => !seenSliceSig.has(`${vc.mediaId}:${Math.round(vc.startSec * 2)}`)
          );
          if (unused) {
            sl.mediaId = unused.mediaId;
            sl.fileName = unused.fileName;
            sl.startOffset = unused.startSec;
            sl.contentTag = unused.contentTag;
            seenSliceSig.add(`${unused.mediaId}:${Math.round(unused.startSec * 2)}`);
            fixesApplied.push(`Sahne ${i + 1}'deki tekrar video kesiti farklı anla değiştirildi.`);
          }
        } else {
          seenSliceSig.add(sig);
        }
      }
    }
  }
  const diversityAudit = enforceVideoWideTemplateDiversity({
    scenes: livelyScenes,
    format: params.format,
    videoStyle: params.videoStyle,
  });
  if (diversityAudit.replacedCount > 0) {
    for (let idx = 0; idx < livelyScenes.length; idx++) {
      livelyScenes[idx] = diversityAudit.scenes[idx];
    }
    repeatFixes += diversityAudit.replacedCount;
  }
  if (repeatFixes > 0) {
    fixesApplied.push(`${repeatFixes} tekrar eden/aşırı kullanılan şablon ve geçiş çeşitlendirildi.`);
  }

  // 5. Turkish-normalized sentence/title/card similarity audit (preserves user-mandated phrases)
  const protectedPhrases = buildProtectedPhraseSet(params.rulebook, params.mediaNotes);
  const seenTextsByBucket: Record<'title' | 'card' | 'item', string[]> = {
    title: [],
    card: [],
    item: [],
  };
  let textRepeatFixes = 0;
  const unresolvedRepeatWarnings: string[] = [];

  let simCursor = 0;
  for (let i = 0; i < livelyScenes.length; i++) {
    const sc = livelyScenes[i];
    const scDur = Math.max(1, Number(sc.duration) || 4);
    const scStart = round3(simCursor);
    const scEnd = round3(simCursor + scDur);
    simCursor = scEnd;

    const diversifyIfRepeated = (
      currentText: string | undefined,
      bucket: 'title' | 'card' | 'item',
      maxLen: number,
      label: string
    ): string | undefined => {
      if (!currentText || !isEligibleForSimilarityCheck(currentText)) return currentText;
      if (isProtectedUserText(currentText, protectedPhrases)) {
        seenTextsByBucket[bucket].push(currentText);
        return currentText;
      }

      const normCurr = normalizeTurkishTextForSimilarity(currentText);
      const isDuplicate = seenTextsByBucket[bucket].some(
        (prev) => computeTurkishTextSimilarity(currentText, prev) >= SIMILARITY_REPEAT_THRESHOLD
      );
      if (!isDuplicate) {
        seenTextsByBucket[bucket].push(currentText);
        return currentText;
      }

      const ctxCandidate = pickUnusedContextSuffix({
        scene: sc,
        sceneIndex: i,
        startSec: scStart,
        endSec: scEnd,
        subtitles: params.subtitles,
        existingNormalized: seenTextsByBucket[bucket],
        originalNorm: normCurr,
        outputLanguage,
      });

      const diversified = compactDisplayText(
        ctxCandidate.startsWith('Bölüm ') || ctxCandidate.startsWith('Part ')
          ? `${compactDisplayText(currentText, Math.max(20, maxLen - ctxCandidate.length - 3))} (${ctxCandidate})`
          : ctxCandidate,
        maxLen
      );
      const stillSimilar = seenTextsByBucket[bucket].some(
        (prev) => computeTurkishTextSimilarity(diversified, prev) >= SIMILARITY_REPEAT_THRESHOLD
      );
      if (!stillSimilar) {
        seenTextsByBucket[bucket].push(diversified);
        textRepeatFixes += 1;
        return diversified;
      }

      unresolvedRepeatWarnings.push(
        `Sahne ${i + 1} (${label}) metni diğer sahnelerle yüksek benzerlik taşıyor.`
      );
      seenTextsByBucket[bucket].push(currentText);
      return currentText;
    };

    if (sc.title) {
      sc.title = diversifyIfRepeated(sc.title, 'title', isShort ? 54 : 72, 'başlık');
    }
    if (Array.isArray(sc.cards)) {
      for (let cIdx = 0; cIdx < sc.cards.length; cIdx++) {
        const card = sc.cards[cIdx];
        if (card.title) {
          card.title =
            diversifyIfRepeated(card.title, 'card', 56, `kart ${cIdx + 1} başlığı`) ?? card.title;
        }
        if (card.description) {
          card.description =
            diversifyIfRepeated(card.description, 'card', 96, `kart ${cIdx + 1} açıklaması`) ??
            card.description;
        }
      }
    }
    if (Array.isArray(sc.items)) {
      for (let itIdx = 0; itIdx < sc.items.length; itIdx++) {
        const item = sc.items[itIdx];
        if (item.title) {
          item.title =
            diversifyIfRepeated(item.title, 'item', 64, `liste öğesi ${itIdx + 1}`) ?? item.title;
        }
      }
    }
  }
  if (textRepeatFixes > 0) {
    fixesApplied.push(`${textRepeatFixes} benzer/tekrar eden başlık veya kart metni çeşitlendirildi.`);
  }

  // Enforce central priority hierarchy (1 -> 4) so coherence adjustments never override user prompt or audio continuity
  const priorityResult = enforceCentralRulePriorities({
    raw: { ...params.draft, scenes: livelyScenes },
    rulebook: params.rulebook,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
    speechClips: params.speechClips,
    format: params.format,
  });
  const finalScenes = Array.isArray(priorityResult.draft.scenes)
    ? priorityResult.draft.scenes
    : livelyScenes;
  if (priorityResult.resolutionNotes.length > 0) {
    fixesApplied.push(...priorityResult.resolutionNotes);
  }

  // Compute clear plain-Turkish editorial rationale summary for "AI Kurgu Özeti"
  const totalDur = round3(finalScenes.reduce((s, sc) => s + (sc.duration ?? 4), 0));
  const avgSceneSec = round3(totalDur / Math.max(1, finalScenes.length));
  const silentClipsCount = finalScenes.filter((s) => s.isSilentGameplay).length;
  const typoScenesCount = finalScenes.filter(
    (s) => s.type === 'cards' || s.type === 'list' || s.type === 'stat'
  ).length;

  const editorialNotes: string[] = [
    `Açılış & Ritim: İlk sahne ${round3(finalScenes[0]?.duration ?? 2.5)} sn ile kanca atar; ortalama sahne temposu ${avgSceneSec} sn (${isShort ? '9:16 Dikey Hızlı Akış' : '16:9 Yatay Dinamik Akış'}).`,
    `Konu–Görsel Uyumu: 4 sinyalli eşleşme (etiket, Türkçe kök/eşanlam, medya türü, yönelim-kronoloji) + ${typoScenesCount} rol tabanlı bilgi/kart sahnesi${silentClipsCount > 0 ? ` · ${silentClipsCount} nefes/oynanış arası` : ''}.`,
    fixesApplied.length > 0
      ? `Tek Turlu Mantık Denetimi: ${fixesApplied.join(' ')}`
      : 'Tek Turlu Mantık Denetimi: Tüm sahnelerde akış kırılması, tekrar veya konu uyuşmazlığı saptanmadı.',
    ...unresolvedRepeatWarnings,
  ];

  return {
    plan: {
      ...priorityResult.draft,
      scenes: finalScenes,
    },
    fixesApplied,
    editorialNotes,
  };
}
