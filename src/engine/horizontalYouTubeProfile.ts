import {
  HorizontalYouTubeReport,
  HorizontalYouTubeRuleStatus,
  MidRollMarker,
  OutputLanguage,
  Scene,
  SceneTiming,
  VideoFormat,
} from '../types';
import { EditingIntentSpec, SceneEvidenceGraph } from '../aiDirector/types';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { buildSceneTimings } from './timeline';
import { sanitizePromptLeak } from '../aiDirector/promptLeakSanitizer';
import {
  computeRecommendedEndScreenDurationSec,
  generateNextVideoBridgeText,
  stripBannedClosingPhrases,
} from './endScreenSafeZone';

export const HORIZONTAL_MAX_STATIC_SCENE_SEC = 8.0;
export const HORIZONTAL_SPLIT_THRESHOLD_SEC = 9.5;
export const HORIZONTAL_HOOK_MAX_SEC = 5.0;
export const MID_ROLL_MIN_VIDEO_DURATION_SEC = 480; // 8:00
export const MID_ROLL_FIRST_MIN_SEC = 90; // 01:30
export const MID_ROLL_FIRST_IDEAL_SEC = 120; // 02:00
export const MID_ROLL_FIRST_MAX_SEC = 165; // 02:45
export const MID_ROLL_MIN_GAP_SEC = 120; // 02:00
export const MID_ROLL_IDEAL_STEP_SEC = 145; // ~02:25
export const MID_ROLL_END_BUFFER_SEC = 45;

const SLOW_INTRO_PATTERNS: Array<{ label: string; re: RegExp }> = [
  { label: 'selam arkadaşlar', re: /\bselam\s+arkadaşlar\b[,!.:\s-]*/gi },
  { label: 'merhaba arkadaşlar', re: /\bmerhaba\s+arkadaşlar\b[,!.:\s-]*/gi },
  { label: 'herkese merhaba', re: /\bherkese\s+merhaba\b[,!.:\s-]*/gi },
  { label: 'kanalıma hoş geldiniz', re: /\bkanal[ıi]ma\s+hoş\s+geldiniz\b[,!.:\s-]*/gi },
  { label: 'kanalımıza hoş geldiniz', re: /\bkanal[ıi]m[ıi]za\s+hoş\s+geldiniz\b[,!.:\s-]*/gi },
  { label: 'abone olmayı unutmayın', re: /\babone\s+olmay[ıi]\s+unutmay[ıi]n\b[,!.:\s-]*/gi },
  { label: 'beğenmeyi unutmayın', re: /\bbeğenmeyi\s+unutmay[ıi]n\b[,!.:\s-]*/gi },
  { label: 'like atmayı unutmayın', re: /\blike\s+atmay[ıi]\s+unutmay[ıi]n\b[,!.:\s-]*/gi },
  { label: 'merhaba ben', re: /\bmerhaba\s+ben(?:\s+[a-zçğıöşü]+)?\b[,!.:\s-]*/gi },
  { label: 'hoş geldiniz', re: /^\s*hoş\s+geldiniz\b[,!.:\s-]*/gi },
];

const ENGEL_RE =
  /\b(engel|hata|kriz|krizi|sorun|çöktü|çöküş|bug|fail|başarısız|zorluk|zorladı|felaket|yanlış|düştü|patladı|kırıldı|problem|risk|dikkat|ama|fakat|ancak|ters gitti|kaybet)\b/i;
const COZUM_RE =
  /\b(çözüm|sonuç|başardık|çözdük|bitti|hazır|tamam|kazandık|çalıştı|düzelt|iyileşti|rekor|final|çıktı|kanıt|ölçüm|özet)\b/i;
const HEDEF_RE =
  /\b(hedef|amaç|plan|yapacağız|deniyoruz|başlıyoruz|giriş|kurulum|neden|nasıl|başla|fikir|görev|challenge)\b/i;
const CURIOSITY_RE =
  /(\?|!|\b(nasıl|neden|gizli|gerçek|sürpriz|büyük|hata|şok|sonuç|sakın|ilk|en|rekor|fark|taktik)\b|\d+)/i;

const TR_STOPWORDS = new Set([
  've',
  'veya',
  'ile',
  'bir',
  'bu',
  'şu',
  'o',
  'da',
  'de',
  'ki',
  'mi',
  'mı',
  'mu',
  'mü',
  'için',
  'gibi',
  'kadar',
  'daha',
  'çok',
  'en',
  'ama',
  'fakat',
  'ancak',
  'olarak',
  'ne',
  'nasıl',
  'neden',
  'olan',
  'video',
  'youtube',
  'yatay',
  'dikey',
  'bölüm',
]);

export function formatMmSs(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatMidRollMarkersCopyText(markers: MidRollMarker[]): string {
  return markers.map((m) => `${m.timestamp} — ${m.reason}`).join('\n');
}

function normalizeTextTokens(text: string): string[] {
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !TR_STOPWORDS.has(w));
}

function stripSlowIntroPhrases(input: string): { text: string; removed: string[] } {
  let out = input;
  const removed: string[] = [];
  for (const pat of SLOW_INTRO_PATTERNS) {
    pat.re.lastIndex = 0;
    if (pat.re.test(out)) {
      removed.push(pat.label);
      pat.re.lastIndex = 0;
      out = out.replace(pat.re, ' ');
    }
  }
  out = out.replace(/^[,.\-–—:;!\s]+/, '').replace(/\s{2,}/g, ' ').trim();
  if (out.length > 0) {
    out = out.charAt(0).toLocaleUpperCase('tr-TR') + out.slice(1);
  }
  return { text: out, removed };
}

function isInsideActiveWindow(tSec: number, startSec: number, endSec: number): boolean {
  return tSec > startSec + 0.08 && tSec < endSec - 0.08;
}

/**
 * Checks if a candidate mid-roll timestamp falls safely BETWEEN sentences/speech clips.
 */
function isSafeMidRollBoundary(
  tSec: number,
  speechClips: SpeechClip[],
  subtitles: SubtitleSegment[]
): boolean {
  for (const clip of speechClips) {
    if (clip.muted || clip.volume <= 0.001 || clip.durationSec <= 0.05) continue;
    if (isInsideActiveWindow(tSec, clip.timelineStartSec, clip.timelineStartSec + clip.durationSec)) {
      return false;
    }
  }
  for (const sub of subtitles) {
    if (sub.endSec <= sub.startSec + 0.05) continue;
    if (isInsideActiveWindow(tSec, sub.startSec, sub.endSec)) {
      return false;
    }
  }
  return true;
}

/**
 * Computes manual Mid-Roll ad marker suggestions for horizontal videos >= 8:00 (480s).
 * Never lands mid-sentence; targets first marker at ~01:30–02:45 and spacing >= 02:00.
 */
export function computeMidRollMarkers(params: {
  timings: SceneTiming[];
  totalDurationSec: number;
  speechClips?: SpeechClip[];
  subtitles?: SubtitleSegment[];
  evidenceGraph?: Pick<SceneEvidenceGraph, 'nodes'>;
}): MidRollMarker[] {
  const { timings, totalDurationSec } = params;
  if (!timings || timings.length < 3 || totalDurationSec < MID_ROLL_MIN_VIDEO_DURATION_SEC) {
    return [];
  }
  const speechClips = params.speechClips ?? [];
  const subtitles = params.subtitles ?? [];
  const evidenceNodes = params.evidenceGraph?.nodes ?? [];

  // Collect all speech-safe natural scene boundaries
  const candidates: Array<{ timeSec: number; sceneIndex: number; score: number; reason: string }> = [];
  for (let i = 1; i < timings.length; i++) {
    const t = timings[i];
    const boundary = Math.round(t.start * 10) / 10;
    if (boundary < MID_ROLL_FIRST_MIN_SEC) continue;
    if (boundary > totalDurationSec - MID_ROLL_END_BUFFER_SEC) continue;
    if (!isSafeMidRollBoundary(boundary, speechClips, subtitles)) continue;

    const prevScene = timings[i - 1].scene;
    const curScene = t.scene;
    const ev = evidenceNodes.find((n) => n.sceneId === curScene.id) ?? evidenceNodes[i];
    const combinedCur = `${curScene.title ?? ''} ${curScene.subtitle ?? ''}`;

    let score = 20;
    let reason = 'Doğal bölüm geçişi';

    if (ev?.visualRole === 'climax' || ENGEL_RE.test(combinedCur)) {
      score += 45;
      reason = 'Yüksek merak / dönüm noktası öncesi';
    } else if (CURIOSITY_RE.test(combinedCur)) {
      score += 28;
      reason = 'Merak uyandıran yeni bölüm geçişi';
    } else if (prevScene.type !== curScene.type) {
      score += 18;
      reason = 'Format değişimi ve temiz bölüm sınırı';
    }

    candidates.push({ timeSec: boundary, sceneIndex: i, score, reason });
  }

  if (candidates.length === 0) return [];

  const selected: MidRollMarker[] = [];

  // 1) Pick first marker near 01:30–02:45 (ideal 02:00)
  const firstPool = candidates.filter(
    (c) => c.timeSec >= MID_ROLL_FIRST_MIN_SEC && c.timeSec <= MID_ROLL_FIRST_MAX_SEC
  );
  const firstPick = (firstPool.length > 0 ? firstPool : candidates)
    .slice()
    .sort((a, b) => {
      const distA = Math.abs(a.timeSec - MID_ROLL_FIRST_IDEAL_SEC);
      const distB = Math.abs(b.timeSec - MID_ROLL_FIRST_IDEAL_SEC);
      return distA - a.score * 0.45 - (distB - b.score * 0.45);
    })[0];

  if (!firstPick) return [];
  selected.push({
    timeSec: firstPick.timeSec,
    timestamp: formatMmSs(firstPick.timeSec),
    reason: firstPick.reason,
    sceneIndex: firstPick.sceneIndex,
  });

  // 2) Greedily pick subsequent markers with min 02:00 spacing near ~02:25 step
  let midRollGuard = 0;
  while (selected.length < 8 && midRollGuard++ < 32) {
    const lastSec = selected[selected.length - 1].timeSec;
    const minNext = lastSec + MID_ROLL_MIN_GAP_SEC;
    if (minNext > totalDurationSec - MID_ROLL_END_BUFFER_SEC) break;

    const idealNext = lastSec + MID_ROLL_IDEAL_STEP_SEC;
    const nextPool = candidates.filter(
      (c) => c.timeSec >= minNext && c.timeSec <= Math.min(totalDurationSec - MID_ROLL_END_BUFFER_SEC, lastSec + 240)
    );
    if (nextPool.length === 0) {
      const anyLater = candidates.filter((c) => c.timeSec >= minNext);
      if (anyLater.length === 0) break;
      const pick = anyLater[0];
      if (!(pick.timeSec > lastSec)) break;
      selected.push({
        timeSec: pick.timeSec,
        timestamp: formatMmSs(pick.timeSec),
        reason: pick.reason,
        sceneIndex: pick.sceneIndex,
      });
      continue;
    }

    const best = nextPool
      .slice()
      .sort(
        (a, b) =>
          Math.abs(a.timeSec - idealNext) -
          a.score * 0.5 -
          (Math.abs(b.timeSec - idealNext) - b.score * 0.5)
      )[0];
    if (!best || !(best.timeSec > lastSec)) break;

    selected.push({
      timeSec: best.timeSec,
      timestamp: formatMmSs(best.timeSec),
      reason: best.reason,
      sceneIndex: best.sceneIndex,
    });
  }

  return selected;
}

/**
 * 3–5s visual change rule: forbids >= 8–10s flat static frames.
 * Uses geometry-only Ken Burns motion (zero color filters), distinct supporting text accents,
 * and clean splits for long static scenes while leaving original media colors untouched.
 */
function applyVisualPacingRule(scenes: Scene[]): { scenes: Scene[]; patchedCount: number } {
  const out: Scene[] = [];
  let patchedCount = 0;

  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    const dur = Math.max(2, Math.min(30, Number(sc.duration) || 4));

    // Never split or disturb a dedicated 16:9 YouTube End Screen closing scene
    if (sc.type === 'cta' && sc.endScreenSafeZone) {
      out.push(sc);
      continue;
    }

    if (dur < HORIZONTAL_MAX_STATIC_SCENE_SEC) {
      out.push(sc);
      continue;
    }

    // Always patch >= 8s scenes with dynamic visual change
    patchedCount++;

    if (dur >= HORIZONTAL_SPLIT_THRESHOLD_SEC) {
      const firstDur = Math.round((dur / 2) * 10) / 10;
      const secondDur = Math.round((dur - firstDur) * 10) / 10;

      if (sc.type === 'media') {
        const altFocusX = i % 2 === 0 ? 0.58 : 0.42;
        const altFocusY = i % 2 === 0 ? 0.45 : 0.55;
        const baseSubtitle = sanitizePromptLeak({
          candidate: sc.subtitle || sc.title || '',
          defaultFallback: '',
          maxLen: 90,
        }).trim();
        out.push({
          ...sc,
          duration: firstDur,
          kenBurns: true,
          focusX: sc.focusX ?? 0.5,
          focusY: sc.focusY ?? 0.48,
        });
        out.push({
          ...sc,
          id: `${sc.id}_pace2`,
          duration: secondDur,
          transition: sc.transition === 'none' ? 'zoomIn' : 'fade',
          transitionDuration: 0.35,
          kenBurns: true,
          focusX: altFocusX,
          focusY: altFocusY,
          mediaStartOffset: (sc.mediaStartOffset ?? 0) + firstDur,
          subtitle: baseSubtitle ? `${baseSubtitle}` : sc.subtitle,
          showCaption: true,
          textAnimation: sc.textAnimation === 'normal' ? 'maskSlide' : sc.textAnimation,
        });
        continue;
      }

      // Non-media static scene split cleanly into two shorter visual beats
      out.push({
        ...sc,
        duration: firstDur,
        textAnimation: sc.textAnimation === 'normal' ? 'maskSlide' : sc.textAnimation,
        motionStyle: sc.motionStyle === 'smooth' ? 'bouncy' : sc.motionStyle,
      });
      out.push({
        ...sc,
        id: `${sc.id}_pace2`,
        duration: secondDur,
        transition: 'slideLeft',
        transitionDuration: 0.35,
        textAnimation: 'expandFade',
        motionStyle: 'sharp',
      });
      continue;
    }

    // 8.0s <= dur < 9.5s: add gentle geometry-only Ken Burns or text/motion accent
    if (sc.type === 'media') {
      out.push({
        ...sc,
        kenBurns: true,
        focusX: i % 2 === 0 ? 0.46 : 0.54,
        focusY: 0.46,
        showCaption: sc.showCaption || Boolean(sc.title || sc.subtitle),
        textAnimation: sc.textAnimation === 'normal' ? 'maskSlide' : sc.textAnimation,
      });
    } else {
      out.push({
        ...sc,
        textAnimation: sc.textAnimation === 'normal' ? 'wordBounce' : sc.textAnimation,
        motionStyle: sc.motionStyle === 'smooth' ? 'bouncy' : sc.motionStyle,
      });
    }
  }

  return { scenes: out, patchedCount };
}

/**
 * First 5s Hook & "Selam Arkadaşlar" Ban:
 * strips slow filler greetings without hurting core topic info, tightens hook duration <= 5s,
 * and computes hookPromiseScore (0..100) comparing title/topic promise vs opening 5s.
 */
function applyHookAndSlowIntroRule(params: {
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  topicTitle: string;
}): {
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  slowIntroRemoved: boolean;
  removedIntroPhrases: string[];
  hookPromiseScore: number;
} {
  const scenes = params.scenes.map((s) => ({ ...s }));
  const removedSet = new Set<string>();
  let slowIntroRemoved = false;

  // Clean opening scene slow greeting phrases & cap hook <= 5s
  if (scenes.length > 0) {
    const first = scenes[0];
    const cleanTitle = stripSlowIntroPhrases(first.title ?? '');
    const cleanSub = stripSlowIntroPhrases(first.subtitle ?? '');
    cleanTitle.removed.forEach((p) => removedSet.add(p));
    cleanSub.removed.forEach((p) => removedSet.add(p));

    if (cleanTitle.removed.length > 0 || cleanSub.removed.length > 0) {
      slowIntroRemoved = true;
      // Preserve real title fallback if stripping left it empty
      const nextSceneTitle = scenes[1]?.title
        ? sanitizePromptLeak({ candidate: scenes[1].title, defaultFallback: '', maxLen: 80 })
        : '';
      first.title = sanitizePromptLeak({
        candidate: cleanTitle.text || nextSceneTitle || first.title,
        defaultFallback: '',
        maxLen: 80,
      }).trim();
      first.subtitle = sanitizePromptLeak({
        candidate: cleanSub.text,
        defaultFallback: '',
        maxLen: 110,
      }).trim();
    } else {
      first.title = sanitizePromptLeak({
        candidate: first.title,
        defaultFallback: '',
        maxLen: 80,
      }).trim();
      first.subtitle = sanitizePromptLeak({
        candidate: first.subtitle,
        defaultFallback: '',
        maxLen: 110,
      }).trim();
    }

    if (first.type === 'title') {
      const cleanKicker = stripSlowIntroPhrases(first.kicker ?? '');
      cleanKicker.removed.forEach((p) => removedSet.add(p));
      if (cleanKicker.removed.length > 0) {
        slowIntroRemoved = true;
        first.kicker = sanitizePromptLeak({
          candidate: cleanKicker.text || 'ÖNE ÇIKAN',
          defaultFallback: 'ÖNE ÇIKAN',
          maxLen: 40,
        }).trim();
      }
    }

    if (first.duration > HORIZONTAL_HOOK_MAX_SEC) {
      first.duration = HORIZONTAL_HOOK_MAX_SEC;
    }
    first.textAnimation = first.textAnimation === 'normal' ? 'wordBounce' : first.textAnimation;
    first.motionStyle = first.motionStyle === 'smooth' ? 'sharp' : first.motionStyle;
  }

  // Strip pure slow-greeting filler from opening subtitles (< 6s)
  const nextSubtitles: SubtitleSegment[] = [];
  for (const sub of params.subtitles) {
    const rawSubText = sub.words.map((w) => w.text).join(' ').trim();
    if (sub.startSec < 6.0 && rawSubText.length > 0) {
      const cleaned = stripSlowIntroPhrases(rawSubText);
      if (cleaned.removed.length > 0) {
        slowIntroRemoved = true;
        cleaned.removed.forEach((p) => removedSet.add(p));
        if (cleaned.text.length < 2) {
          continue; // Drop pure filler greeting subtitle segment
        }
        const cleanedTokens = new Set(
          cleaned.text
            .toLocaleLowerCase('tr-TR')
            .split(/\s+/)
            .map((t) => t.replace(/[^\p{L}\p{N}]/gu, ''))
            .filter(Boolean)
        );
        const keptWords = sub.words.filter((w) => {
          const norm = w.text.toLocaleLowerCase('tr-TR').replace(/[^\p{L}\p{N}]/gu, '');
          return norm.length > 0 && cleanedTokens.has(norm);
        });
        if (keptWords.length === 0) continue;
        nextSubtitles.push({
          ...sub,
          words: keptWords,
        });
        continue;
      }
    }
    nextSubtitles.push(sub);
  }

  // Compute hookPromiseScore (0..100)
  const topicTokens = normalizeTextTokens(params.topicTitle);
  const openingSceneText = `${scenes[0]?.title ?? ''} ${scenes[0]?.subtitle ?? ''} ${scenes[0]?.type === 'title' ? scenes[0].kicker ?? '' : ''}`;
  const openingSubText = nextSubtitles
    .filter((s) => s.startSec < 5.5)
    .map((s) => s.words.map((w) => w.text).join(' '))
    .join(' ');
  const openingCombined = `${openingSceneText} ${openingSubText}`.trim();
  const openingTokenSet = new Set(normalizeTextTokens(openingCombined));

  let score = 45;
  if (topicTokens.length > 0) {
    let matches = 0;
    for (const tk of topicTokens) {
      if (openingTokenSet.has(tk)) matches++;
    }
    const overlapRatio = matches / Math.min(topicTokens.length, 5);
    score += Math.round(Math.min(1, overlapRatio) * 35);
  } else {
    score += openingCombined.length >= 8 ? 25 : 0;
  }

  if (CURIOSITY_RE.test(openingCombined)) {
    score += 12;
  }
  if ((scenes[0]?.duration ?? 5) <= HORIZONTAL_HOOK_MAX_SEC) {
    score += 8;
  }
  // Penalize if slow greeting still slipped through
  const stillHasGreeting = SLOW_INTRO_PATTERNS.some((p) => {
    p.re.lastIndex = 0;
    return p.re.test(openingCombined);
  });
  if (stillHasGreeting) score -= 25;

  return {
    scenes,
    subtitles: nextSubtitles,
    slowIntroRemoved,
    removedIntroPhrases: Array.from(removedSet),
    hookPromiseScore: Math.max(0, Math.min(100, score)),
  };
}

function classifyStoryAct(
  scene: Scene,
  evidenceRole?: string
): 'hedef' | 'engel' | 'cozum' | null {
  const txt = `${scene.title ?? ''} ${scene.subtitle ?? ''}`;
  if (evidenceRole === 'climax' || ENGEL_RE.test(txt)) return 'engel';
  if (scene.type === 'cta' || evidenceRole === 'proof' || COZUM_RE.test(txt)) return 'cozum';
  if (evidenceRole === 'setup' || evidenceRole === 'hook' || HEDEF_RE.test(txt)) return 'hedef';
  return null;
}

/**
 * 3-Act story structure (Hedef -> Engel / Kriz -> Çözüm / Sonuç).
 * Never fabricates crises; orders real obstacle/solution scenes when speech timing isn't locked.
 */
function applyThreeActStoryArcRule(params: {
  scenes: Scene[];
  speechClips: SpeechClip[];
  evidenceGraph?: Pick<SceneEvidenceGraph, 'nodes'>;
}): {
  scenes: Scene[];
  storyArcDetected: boolean;
  storyActs: Array<'hedef' | 'engel' | 'cozum'>;
  reordered: boolean;
} {
  const scenes = params.scenes.slice();
  const evidenceNodes = params.evidenceGraph?.nodes ?? [];
  const actsPresent = new Set<'hedef' | 'engel' | 'cozum'>();

  for (let i = 0; i < scenes.length; i++) {
    const ev = evidenceNodes.find((n) => n.sceneId === scenes[i].id) ?? evidenceNodes[i];
    const act = classifyStoryAct(scenes[i], ev?.visualRole);
    if (act) actsPresent.add(act);
  }

  // Keep speech-synced scenes untouched in order so voiceover alignment stays 100% locked
  const hasLockedSpeech = params.speechClips.some((c) => !c.muted && c.volume > 0.001);
  if (hasLockedSpeech || scenes.length < 4) {
    const orderedActs = (['hedef', 'engel', 'cozum'] as const).filter((a) => actsPresent.has(a));
    return {
      scenes,
      storyArcDetected: actsPresent.has('engel') && actsPresent.has('cozum'),
      storyActs: orderedActs,
      reordered: false,
    };
  }

  // Partition body scenes (keep index 0 opener and final CTA anchored)
  const opener = scenes[0];
  const lastIsCta = scenes[scenes.length - 1]?.type === 'cta';
  const closing = lastIsCta ? scenes[scenes.length - 1] : null;
  const body = scenes.slice(1, lastIsCta ? scenes.length - 1 : scenes.length);

  const hedefList: Scene[] = [];
  const engelList: Scene[] = [];
  const cozumList: Scene[] = [];
  const neutralList: Scene[] = [];

  for (let i = 0; i < body.length; i++) {
    const sc = body[i];
    const ev = evidenceNodes.find((n) => n.sceneId === sc.id) ?? evidenceNodes[i + 1];
    const act = classifyStoryAct(sc, ev?.visualRole);
    if (act === 'hedef') hedefList.push(sc);
    else if (act === 'engel') engelList.push(sc);
    else if (act === 'cozum') cozumList.push(sc);
    else neutralList.push(sc);
  }

  let reordered = false;
  let nextBody = body;
  if (engelList.length > 0 && cozumList.length > 0) {
    // True 3-act ordering: Hedef -> Engel / Kriz -> Neutral B-roll -> Çözüm / Sonuç
    const candidate = [...hedefList, ...neutralList.slice(0, 1), ...engelList, ...neutralList.slice(1), ...cozumList];
    reordered = candidate.some((s, idx) => s.id !== body[idx]?.id);
    nextBody = candidate;
  }

  const orderedActs = (['hedef', 'engel', 'cozum'] as const).filter((a) => actsPresent.has(a));
  return {
    scenes: closing ? [opener, ...nextBody, closing] : [opener, ...nextBody],
    storyArcDetected: engelList.length > 0 && cozumList.length > 0,
    storyActs: orderedActs,
    reordered,
  };
}

/**
 * Applies YouTube 16:9 End Screen safe-zone layout, bans viewer-drop closing clichés,
 * generates a natural curiosity-driven next-video bridge (zero prompt leak, no fake titles),
 * and sets proportional closing duration (15–20s for standard videos, 6–10s for < 90s).
 */
function applyEndScreenSafeZoneAndBridgeRule(params: {
  scenes: Scene[];
  topicTitle: string;
  videoType?: string;
  endScreenSafeZoneEnabled: boolean;
  customEndScreenBridgeText?: string;
  outputLanguage?: OutputLanguage;
}): {
  scenes: Scene[];
  endScreenSafeZoneEnabled: boolean;
  endScreenDurationSec: number;
  removedClosingPhrases: string[];
  bridgeText: string;
  patched: boolean;
} {
  const isEn = params.outputLanguage === 'en';
  const scenes = params.scenes.map((s) => ({ ...s }));
  const removedSet = new Set<string>();
  let patched = false;

  // Locate final CTA scene (always inspect closing scenes for banned phrases even if safe-zone is toggled off)
  let lastCtaIdx = -1;
  for (let i = scenes.length - 1; i >= 0; i--) {
    if (scenes[i].type === 'cta') {
      lastCtaIdx = i;
      break;
    }
  }

  const bridgeText = generateNextVideoBridgeText({
    topicTitle: params.topicTitle,
    videoType: params.videoType,
    customBridgeText: params.customEndScreenBridgeText,
    outputLanguage: params.outputLanguage,
  });
  const defaultBtnLabel = isEn ? 'Subscribe' : 'Abone Ol';

  // Also strip banned closing clichés from any CTA scene title/subtitle/buttonText across the project
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    if (sc.type !== 'cta') continue;

    const cleanTitle = stripBannedClosingPhrases(sc.title ?? '');
    const cleanSub = stripBannedClosingPhrases(sc.subtitle ?? '');
    const cleanBtn = stripBannedClosingPhrases(sc.buttonText ?? '');
    cleanTitle.removed.forEach((p) => removedSet.add(p));
    cleanSub.removed.forEach((p) => removedSet.add(p));
    cleanBtn.removed.forEach((p) => removedSet.add(p));

    if (cleanTitle.removed.length > 0 || cleanSub.removed.length > 0 || cleanBtn.removed.length > 0) {
      patched = true;
    }

    const nextTitle = sanitizePromptLeak({
      candidate:
        params.customEndScreenBridgeText?.trim()
          ? bridgeText
          : cleanTitle.removed.length > 0
            ? cleanTitle.text || bridgeText
            : sc.title || bridgeText,
      defaultFallback: bridgeText,
      maxLen: 96,
    }).trim();

    const nextSub = sanitizePromptLeak({
      candidate: cleanSub.removed.length > 0 ? cleanSub.text : sc.subtitle || '',
      defaultFallback: '',
      maxLen: 110,
    }).trim();

    const rawBtn = cleanBtn.text;
    const localizedBtn =
      isEn && (!rawBtn || /^abone\s+ol$/i.test(rawBtn.trim())) ? 'Subscribe' : rawBtn || defaultBtnLabel;

    scenes[i] = {
      ...sc,
      title: isEn && /^abone\s+ol$/i.test(nextTitle) ? bridgeText : nextTitle,
      subtitle: nextSub,
      buttonText: localizedBtn,
    };
  }

  // If safe-zone is disabled, still keep banned phrases stripped and return cleanly
  if (!params.endScreenSafeZoneEnabled) {
    return {
      scenes,
      endScreenSafeZoneEnabled: false,
      endScreenDurationSec: lastCtaIdx >= 0 ? scenes[lastCtaIdx].duration : 0,
      removedClosingPhrases: Array.from(removedSet),
      bridgeText,
      patched,
    };
  }

  // Compute body duration excluding the closing CTA itself
  const bodyDurationSec = scenes.reduce(
    (sum, s, idx) => (idx === lastCtaIdx ? sum : sum + Math.max(0, Number(s.duration) || 0)),
    0
  );
  const idealEndSec = computeRecommendedEndScreenDurationSec(bodyDurationSec);

  if (lastCtaIdx >= 0 && scenes[lastCtaIdx].type === 'cta') {
    const cta = scenes[lastCtaIdx];
    if (cta.type === 'cta') {
      const prevDur = cta.duration;
      const shouldAdjustDur = Math.abs(prevDur - idealEndSec) >= 0.5;
      if (shouldAdjustDur || !cta.endScreenSafeZone || cta.endScreenBridgeText !== bridgeText) {
        patched = true;
      }
      const nextCtaBridge = sanitizePromptLeak({
        candidate: params.customEndScreenBridgeText?.trim()
          ? bridgeText
          : cta.title && !/^abone\s+ol$/i.test(cta.title.trim())
            ? cta.title
            : bridgeText,
        defaultFallback: bridgeText,
        maxLen: 96,
      }).trim();
      scenes[lastCtaIdx] = {
        ...cta,
        title: nextCtaBridge,
        endScreenSafeZone: true,
        endScreenBridgeText: nextCtaBridge,
        duration: idealEndSec,
      };
      return {
        scenes,
        endScreenSafeZoneEnabled: true,
        endScreenDurationSec: idealEndSec,
        removedClosingPhrases: Array.from(removedSet),
        bridgeText: nextCtaBridge,
        patched,
      };
    }
  }

  // No closing CTA existed — append a clean 16:9 YouTube End Screen safe-zone scene at the tail
  patched = true;
  scenes.push({
    id: `end_screen_${scenes.length + 1}`,
    type: 'cta',
    templateId: 6,
    title: bridgeText,
    subtitle: isEn
      ? 'The next chapter is waiting right below'
      : 'Merak ettiğin devam bölümü hemen aşağıda',
    duration: idealEndSec,
    transition: 'fade',
    transitionDuration: 0.45,
    motionStyle: 'smooth',
    textAnimation: 'expandFade',
    channelName: 'Wero Studio',
    handle: '',
    buttonText: defaultBtnLabel,
    endScreenSafeZone: true,
    endScreenBridgeText: bridgeText,
    source: 'local',
  });

  return {
    scenes,
    endScreenSafeZoneEnabled: true,
    endScreenDurationSec: idealEndSec,
    removedClosingPhrases: Array.from(removedSet),
    bridgeText,
    patched,
  };
}

export interface ApplyHorizontalYouTubeProfileParams {
  format: VideoFormat;
  scenes: Scene[];
  subtitles?: SubtitleSegment[];
  speechClips?: SpeechClip[];
  topicTitle?: string;
  intentSpec?: Pick<EditingIntentSpec, 'videoType' | 'mustInclude'>;
  evidenceGraph?: Pick<SceneEvidenceGraph, 'nodes'>;
  /** Default true for 16:9 horizontal projects. */
  endScreenSafeZoneEnabled?: boolean;
  /** Optional user-authored next-video bridge sentence. */
  customEndScreenBridgeText?: string;
  /** Output language ('tr' | 'en', default 'tr'). */
  outputLanguage?: OutputLanguage;
}

export interface ApplyHorizontalYouTubeProfileResult {
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  report: HorizontalYouTubeReport;
}

/**
 * Shared HorizontalYouTubeProfile applied across ALL 4 modes (Hibrit, Tam AI, Sadece Yerel, Zero Mod)
 * whenever format === '16:9'.
 */
export function applyHorizontalYouTubeProfile(
  params: ApplyHorizontalYouTubeProfileParams
): ApplyHorizontalYouTubeProfileResult {
  const subtitles = params.subtitles ?? [];
  const speechClips = params.speechClips ?? [];

  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';

  if (params.format !== '16:9' || params.scenes.length === 0) {
    return {
      scenes: params.scenes,
      subtitles,
      report: {
        applied: false,
        outputLanguage,
        hookPromiseScore: 0,
        slowIntroRemoved: false,
        removedIntroPhrases: [],
        staticSegmentsPatched: 0,
        storyArcDetected: false,
        storyActs: [],
        midRollMarkers: [],
        rules: [],
      },
    };
  }

  // 1) First 5s Hook & Slow Intro Removal
  const topicTitle =
    params.topicTitle?.trim() ||
    params.intentSpec?.mustInclude?.join(' ') ||
    params.scenes[0]?.title ||
    '';
  const hookRes = applyHookAndSlowIntroRule({
    scenes: params.scenes,
    subtitles,
    topicTitle,
  });

  // 2) 3-Act Story Arc (Hedef -> Engel / Kriz -> Çözüm / Sonuç)
  const arcRes = applyThreeActStoryArcRule({
    scenes: hookRes.scenes,
    speechClips,
    evidenceGraph: params.evidenceGraph,
  });

  // 3) 3–5s Visual Change Rule (forbids 8–10s flat static frames)
  const paceRes = applyVisualPacingRule(arcRes.scenes);

  // 4) 16:9 YouTube End Screen Safe-Zone (15–20s; 6–10s for < 90s) + "Görüşürüz" ban + next-video bridge
  const endScreenRes = applyEndScreenSafeZoneAndBridgeRule({
    scenes: paceRes.scenes,
    topicTitle,
    videoType: params.intentSpec?.videoType,
    endScreenSafeZoneEnabled: params.endScreenSafeZoneEnabled !== false,
    customEndScreenBridgeText: params.customEndScreenBridgeText,
    outputLanguage,
  });

  // 5) 8+ min Manual Mid-Roll Markers (never mid-sentence)
  const finalTimings = buildSceneTimings(endScreenRes.scenes);
  const totalDurationSec =
    finalTimings.length > 0 ? finalTimings[finalTimings.length - 1].end : 0;
  const midRollMarkers = computeMidRollMarkers({
    timings: finalTimings,
    totalDurationSec,
    speechClips,
    subtitles: hookRes.subtitles,
    evidenceGraph: params.evidenceGraph,
  });

  const rules: HorizontalYouTubeRuleStatus[] = [
    {
      id: 'hook_intro',
      label: 'İlk 5 sn Kanca',
      status: hookRes.slowIntroRemoved ? 'patched' : hookRes.hookPromiseScore >= 70 ? 'ok' : 'info',
      detail: hookRes.slowIntroRemoved
        ? `Yavaş giriş temizlendi (${hookRes.removedIntroPhrases.slice(0, 2).join(', ')}) · Uyum: %${hookRes.hookPromiseScore}`
        : `Konu/başlık vaadi uyumu: %${hookRes.hookPromiseScore}`,
    },
    {
      id: 'visual_pacing',
      label: '3–5 sn Görsel Değişim',
      status: paceRes.patchedCount > 0 ? 'patched' : 'ok',
      detail:
        paceRes.patchedCount > 0
          ? `${paceRes.patchedCount} uzun sabit sahne hareketlendirildi/bölündü`
          : '8–10 sn düz sabit kare yok',
    },
    {
      id: 'story_arc',
      label: 'Hedef → Engel → Çözüm',
      status: arcRes.storyArcDetected ? (arcRes.reordered ? 'patched' : 'ok') : 'info',
      detail: arcRes.storyArcDetected
        ? arcRes.reordered
          ? '3 perde ritmi düzenlendi (gerçek engel/çözüm öne alındı)'
          : '3 perde akışı mevcut'
        : arcRes.storyActs.length > 0
          ? `Algılanan perdeler: ${arcRes.storyActs.join(' → ')}`
          : 'Doğal akış korundu (kriz uydurulmadı)',
    },
    {
      id: 'end_screen',
      label: 'Bitiş Ekranı Safe-Zone',
      status: endScreenRes.endScreenSafeZoneEnabled
        ? endScreenRes.removedClosingPhrases.length > 0
          ? 'patched'
          : 'ok'
        : 'na',
      detail: endScreenRes.endScreenSafeZoneEnabled
        ? endScreenRes.removedClosingPhrases.length > 0
          ? `Safe-Zone (${endScreenRes.endScreenDurationSec} sn) · Veda kalıbı temizlendi`
          : `Safe-Zone açık (${endScreenRes.endScreenDurationSec} sn) · Köprü hazır`
        : 'Kapalı (standart kapanış şablonu)',
    },
    {
      id: 'mid_roll',
      label: 'Mid-Roll Önerileri',
      status: midRollMarkers.length > 0 ? 'ok' : 'na',
      detail:
        midRollMarkers.length > 0
          ? `${midRollMarkers.length} manuel nokta hazır (${midRollMarkers.map((m) => m.timestamp).join(', ')})`
          : totalDurationSec >= MID_ROLL_MIN_VIDEO_DURATION_SEC
            ? 'Uygun konuşmasız bölüm sınırı bulunamadı'
            : '8:00+ videolarda otomatik üretilir',
    },
  ];

  return {
    scenes: endScreenRes.scenes,
    subtitles: hookRes.subtitles,
    report: {
      applied: true,
      outputLanguage,
      hookPromiseScore: hookRes.hookPromiseScore,
      slowIntroRemoved: hookRes.slowIntroRemoved,
      removedIntroPhrases: hookRes.removedIntroPhrases,
      staticSegmentsPatched: paceRes.patchedCount,
      storyArcDetected: arcRes.storyArcDetected,
      storyActs: arcRes.storyActs,
      endScreenSafeZoneEnabled: endScreenRes.endScreenSafeZoneEnabled,
      endScreenDurationSec: endScreenRes.endScreenDurationSec,
      removedClosingPhrases: endScreenRes.removedClosingPhrases,
      endScreenBridgeText: endScreenRes.bridgeText,
      midRollMarkers,
      rules,
    },
  };
}
