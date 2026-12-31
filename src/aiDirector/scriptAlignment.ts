import { buildSceneTimings } from '../engine/timeline';
import { createId } from '../presets';
import { SpeechClip, SubtitleSegment, SubtitleWord } from '../subtitles/types';
import { Scene, VideoFormat } from '../types';
import { stemTurkishWord } from './semanticMatcher';
import {
  DirectorPlanSceneRaw,
  ResearchFact,
  SceneEvidenceGraph,
  TimedSceneIntent,
} from './types';

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

const ALIGN_STOP_WORDS = new Set([
  've', 'ile', 'bir', 'bu', 'da', 'de', 'ki', 'icin', 'olan', 'olarak', 'gibi',
  'cok', 'daha', 'en', 'ama', 'fakat', 'ancak', 'veya', 'ya', 'hem', 'ben', 'sen',
  'biz', 'siz', 'onlar', 'su', 'o', 'var', 'yok', 'mi', 'mu', 'ne', 'nasil', 'neden',
  'kadar', 'sonra', 'once', 'simdi', 'burada', 'iste', 'evet', 'hayir', 'sey',
]);

const FOLDED_TR_SUFFIXES = [
  'larindan', 'lerinden', 'larinda', 'lerinde', 'larimiz', 'lerimiz', 'siniz', 'sunuz',
  'yorum', 'yoruz', 'miyor', 'muyor', 'irken', 'arken', 'diginda', 'tiginda',
  'larina', 'lerine', 'lari', 'leri', 'ndan', 'nden', 'tigi', 'digi', 'acak', 'ecek',
  'inca', 'ince', 'arak', 'erek', 'masi', 'mesi', 'ligi', 'lugu', 'cisi', 'cusu',
  'dan', 'den', 'tan', 'ten', 'lar', 'ler', 'lik', 'luk', 'mis', 'mus', 'iyor', 'uyor',
  'mak', 'mek', 'ken', 'yla', 'yle', 'siz', 'suz', 'sin', 'sun',
  'da', 'de', 'ta', 'te', 'ya', 'ye', 'na', 'ne', 'yi', 'yu', 'in', 'un',
  'i', 'u', 'a', 'e',
];

/**
 * Turkish normalization with ı/i harmony and diacritic folding so slightly varied
 * spellings or Whisper/user differences ("hazırlık" / "hazirlik") match reliably.
 */
export function normalizeTurkishForAlignment(text: string): string {
  if (!text) return '';
  return text
    .toLocaleLowerCase('tr-TR')
    .replace(/â/g, 'a')
    .replace(/î/g, 'i')
    .replace(/û/g, 'u')
    .replace(/ı/g, 'i')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips Turkish agglutinative suffixes on top of ı/i-harmonized roots (min root length 3).
 */
export function stemTurkishForAlignment(raw: string): string {
  const preStemmed = stemTurkishWord(raw);
  let w = normalizeTurkishForAlignment(preStemmed).replace(/\s+/g, '');
  if (w.length <= 3) return w;

  for (let pass = 0; pass < 2; pass++) {
    let stripped = false;
    for (const suf of FOLDED_TR_SUFFIXES) {
      if (w.endsWith(suf) && w.length - suf.length >= 3) {
        w = w.slice(0, w.length - suf.length);
        stripped = true;
        break;
      }
    }
    if (!stripped) break;
  }
  return w;
}

function tokenizeFoldedStems(text: string): string[] {
  const norm = normalizeTurkishForAlignment(text);
  if (!norm) return [];
  return norm
    .split(' ')
    .filter((t) => t.length >= 2 && !ALIGN_STOP_WORDS.has(t))
    .map(stemTurkishForAlignment)
    .filter((s) => s.length >= 2);
}

/**
 * Character bigram Dice similarity over ı/i-harmonized strings (0..1).
 */
export function computeCharDiceSimilarity(a: string, b: string): number {
  const na = normalizeTurkishForAlignment(a);
  const nb = normalizeTurkishForAlignment(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) {
    return na === nb ? 1 : 0;
  }

  const bigrams = (s: string): Map<string, number> => {
    const map = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) {
      const bg = s.slice(i, i + 2);
      map.set(bg, (map.get(bg) ?? 0) + 1);
    }
    return map;
  };

  const bgA = bigrams(na);
  const bgB = bigrams(nb);
  let inter = 0;
  let total = 0;
  for (const c of bgA.values()) total += c;
  for (const c of bgB.values()) total += c;
  for (const [bg, countA] of bgA.entries()) {
    const countB = bgB.get(bg);
    if (countB) inter += Math.min(countA, countB);
  }
  return total > 0 ? (2 * inter) / total : 0;
}

/**
 * Longest Common Subsequence ratio over stemmed Turkish word arrays (0..1).
 */
export function computeTokenLcsSimilarity(stemsA: string[], stemsB: string[]): {
  f1: number;
  recallA: number;
  lcsLen: number;
} {
  const m = stemsA.length;
  const n = stemsB.length;
  if (m === 0 || n === 0) return { f1: 0, recallA: 0, lcsLen: 0 };

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const sa = stemsA[i - 1];
      const sb = stemsB[j - 1];
      const match =
        sa === sb ||
        (sa.length >= 4 && sb.length >= 4 && (sa.startsWith(sb) || sb.startsWith(sa)));
      if (match) {
        dp[i][j] = dp[i - 1][j - 1] + 1;
      } else {
        dp[i][j] = dp[i - 1][j] >= dp[i][j - 1] ? dp[i - 1][j] : dp[i][j - 1];
      }
    }
  }

  const lcsLen = dp[m][n];
  return {
    f1: (2 * lcsLen) / (m + n),
    recallA: lcsLen / m,
    lcsLen,
  };
}

/**
 * Combined fuzzy Turkish similarity combining token-level LCS + character bigram Dice (0..1).
 */
export function computeTurkishAlignmentSimilarity(clause: string, transcriptWindow: string): number {
  const na = normalizeTurkishForAlignment(clause);
  const nb = normalizeTurkishForAlignment(transcriptWindow);
  if (!na || !nb) return 0;
  if (na === nb) return 1;

  const stemsA = tokenizeFoldedStems(clause);
  const stemsB = tokenizeFoldedStems(transcriptWindow);
  const dice = computeCharDiceSimilarity(na, nb);

  if (stemsA.length === 0 || stemsB.length === 0) {
    return dice;
  }

  const lcs = computeTokenLcsSimilarity(stemsA, stemsB);
  const tokenScore = lcs.f1 * 0.7 + lcs.recallA * 0.3;
  return Math.max(0, Math.min(1, tokenScore * 0.62 + dice * 0.38));
}

/**
 * Identifies meta/directive prompt fragments (duration, format, style commands, banned word rules)
 * so they are NEVER leaked onto the screen as scene titles or unmatched script cards.
 */
export function isPromptDirectiveClause(clause: string): boolean {
  const trimmed = clause.trim();
  if (!trimmed) return true;
  const norm = normalizeTurkishForAlignment(trimmed);
  if (!norm || norm.length < 3) return true;

  if (
    /^(?:9\s*16|16\s*9|dikey|yatay)\b/.test(norm) ||
    /\b\d+\s*(?:-\s*\d+\s*)?(?:sn|saniye|dk|dakika)\b/.test(norm) ||
    /\b(?:kelimesi|ifadesi)\s+(?:olmasin|kullanma|gecmesin|gecsin|yer\s+alsin)\b/.test(norm) ||
    /\bmutlaka\s+(?:gecsin|ekle|kullan)\b/.test(norm) ||
    /\bgorsel\s+(?:kullanma|olmasin)\b/.test(norm) ||
    /\b(?:videosu|kurgusu|shorts\s+videosu|devlog\s+videosu|ozet\s+videosu)\s*(?:yap|olsun|sursun|hazirla|kurgula)?$/.test(
      norm
    ) ||
    /\b(?:hizli|sakin|enerjik|komik|belgesel)\s+(?:ve\s+\w+\s+)?(?:dikey\s+|yatay\s+)?(?:shorts|youtube|tarzinda)\b/.test(
      norm
    ) ||
    /\b(?:abone\s+ol|yorum\s+yap|begen)\s+(?:cagrisi|ekle|koy)\b/.test(norm)
  ) {
    return true;
  }
  return false;
}

/**
 * Splits a user prompt into meaningful narrative/script clauses, omitting technical directives.
 */
export function splitPromptIntoScriptClauses(userPrompt: string): string[] {
  if (!userPrompt || !userPrompt.trim()) return [];
  const rawParts = userPrompt
    .split(/[.!?\n;]+/)
    .flatMap((part) => {
      const subParts = part.split(/\s*[,–—]\s*/);
      return subParts.length > 1 && part.length > 68 ? subParts : [part];
    })
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 4);

  const clauses: string[] = [];
  for (const part of rawParts) {
    if (isPromptDirectiveClause(part)) continue;
    const stems = tokenizeFoldedStems(part);
    if (stems.length === 0) continue;
    clauses.push(part);
  }
  return clauses;
}

export interface TranscriptWordAnchor {
  flatIndex: number;
  word: SubtitleWord;
  text: string;
  startSec: number;
  endSec: number;
  clipId?: string;
  segmentId: string;
  normToken: string;
  stem: string;
  endsSentence: boolean;
  isSegmentEnd: boolean;
}

export function flattenTranscriptWords(
  subtitles: SubtitleSegment[],
  speechClips: SpeechClip[] = []
): TranscriptWordAnchor[] {
  const sortedSegs = [...subtitles].sort((a, b) => a.startSec - b.startSec);
  const flat: TranscriptWordAnchor[] = [];

  for (const seg of sortedSegs) {
    const words = Array.isArray(seg.words) ? seg.words : [];
    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi];
      const text = (w.text || '').trim();
      if (!text) continue;
      const startSec = Number.isFinite(w.startSec) ? w.startSec : seg.startSec;
      const endSec = Number.isFinite(w.endSec) ? Math.max(startSec + 0.04, w.endSec) : seg.endSec;
      const mid = (startSec + endSec) / 2;

      let resolvedClipId = seg.clipId;
      if (!resolvedClipId && speechClips.length > 0) {
        const containing = speechClips.find(
          (c) => mid >= c.timelineStartSec - 0.05 && mid <= c.timelineStartSec + c.durationSec + 0.05
        );
        resolvedClipId = containing?.id;
      }

      flat.push({
        flatIndex: flat.length,
        word: w,
        text,
        startSec: round3(startSec),
        endSec: round3(endSec),
        clipId: resolvedClipId,
        segmentId: seg.id,
        normToken: normalizeTurkishForAlignment(text),
        stem: stemTurkishForAlignment(text),
        endsSentence: /[.!?…]+["'”’)\]]*$/.test(text),
        isSegmentEnd: wi === words.length - 1,
      });
    }
  }

  flat.sort((a, b) => a.startSec - b.startSec);
  for (let i = 0; i < flat.length; i++) {
    flat[i].flatIndex = i;
  }
  return flat;
}

export interface ScriptClauseAlignment {
  clause: string;
  matched: boolean;
  similarity: number;
  startSec?: number;
  endSec?: number;
  speechClipId?: string;
  matchedText?: string;
  wordStartIndex?: number;
  wordEndIndex?: number;
}

export interface ScriptAlignmentResult {
  clauses: ScriptClauseAlignment[];
  matchedClauses: ScriptClauseAlignment[];
  unmatchedClauses: string[];
  hasTranscript: boolean;
}

/**
 * Local (0 API) script alignment: matches clauses from the user's prompt against word-level
 * transcript timestamps using Turkish normalization (ı/i harmony, suffix stripping) and fuzzy
 * Dice + LCS similarity. Unmatched prompt clauses remain explicitly unmatched and MUST NOT be
 * rendered onto scenes as random titles.
 */
export function alignPromptToTranscript(params: {
  userPrompt: string;
  subtitles: SubtitleSegment[];
  speechClips?: SpeechClip[];
  minSimilarity?: number;
}): ScriptAlignmentResult {
  const clausesText = splitPromptIntoScriptClauses(params.userPrompt);
  const flatWords = flattenTranscriptWords(params.subtitles, params.speechClips);

  if (flatWords.length === 0) {
    return {
      clauses: clausesText.map((clause) => ({
        clause,
        matched: false,
        similarity: 0,
      })),
      matchedClauses: [],
      unmatchedClauses: clausesText,
      hasTranscript: false,
    };
  }

  // Build inverted index over pre-stemmed transcript words ONCE (O(W)) so matching
  // each prompt clause skips non-matching windows immediately instead of running
  // O(C * W * winLen) regex/stem/DP LCS loops (which froze 10:11+ videos on tablets).
  const stemToPositions = new Map<string, number[]>();
  const prefix4ToPositions = new Map<string, number[]>();
  for (let i = 0; i < flatWords.length; i++) {
    const st = flatWords[i].stem;
    if (st && st.length >= 2) {
      let arr = stemToPositions.get(st);
      if (!arr) {
        arr = [];
        stemToPositions.set(st, arr);
      }
      if (arr.length < 240) arr.push(i);
      if (st.length >= 4) {
        const p4 = st.slice(0, 4);
        let pArr = prefix4ToPositions.get(p4);
        if (!pArr) {
          pArr = [];
          prefix4ToPositions.set(p4, pArr);
        }
        if (pArr.length < 240) pArr.push(i);
      }
    }
  }

  const MAX_CANDIDATE_STARTS_PER_CLAUSE = 96;
  const results: ScriptClauseAlignment[] = [];
  const matchedClauses: ScriptClauseAlignment[] = [];
  const unmatchedClauses: string[] = [];
  let lastMatchedWordIdx = -1;

  const computeFastTokenLcs = (stemsA: string[], stemsB: string[]): { f1: number; recallA: number } => {
    const m = stemsA.length;
    const n = stemsB.length;
    if (m === 0 || n === 0) return { f1: 0, recallA: 0 };
    const prev = new Int32Array(n + 1);
    const curr = new Int32Array(n + 1);
    for (let i = 1; i <= m; i++) {
      const sa = stemsA[i - 1];
      curr.fill(0);
      for (let j = 1; j <= n; j++) {
        const sb = stemsB[j - 1];
        const match =
          sa === sb ||
          (sa.length >= 4 && sb.length >= 4 && (sa.startsWith(sb) || sb.startsWith(sa)));
        if (match) {
          curr[j] = prev[j - 1] + 1;
        } else {
          curr[j] = prev[j] >= curr[j - 1] ? prev[j] : curr[j - 1];
        }
      }
      prev.set(curr);
    }
    const lcsLen = prev[n];
    return {
      f1: (2 * lcsLen) / (m + n),
      recallA: lcsLen / m,
    };
  };

  for (const clause of clausesText) {
    const clauseNorm = normalizeTurkishForAlignment(clause);
    const clauseStems = tokenizeFoldedStems(clause);
    if (clauseStems.length === 0 || !clauseNorm) {
      results.push({ clause, matched: false, similarity: 0 });
      unmatchedClauses.push(clause);
      continue;
    }

    const minWin = Math.max(1, clauseStems.length - 1);
    const maxWin = Math.min(flatWords.length, clauseStems.length + 4);
    const threshold = clauseStems.length <= 1 ? 0.58 : (params.minSimilarity ?? 0.45);

    // Gather candidate start positions using the inverted index
    const startVotes = new Map<number, number>();
    const uniqueClauseStems = Array.from(new Set(clauseStems));
    for (const cStem of uniqueClauseStems) {
      const exactHits = stemToPositions.get(cStem);
      if (exactHits) {
        for (const pos of exactHits) {
          startVotes.set(pos, (startVotes.get(pos) ?? 0) + 2);
        }
      } else if (cStem.length >= 4) {
        const pHits = prefix4ToPositions.get(cStem.slice(0, 4));
        if (pHits) {
          for (const pos of pHits) {
            startVotes.set(pos, (startVotes.get(pos) ?? 0) + 1);
          }
        }
      }
    }

    if (startVotes.size === 0) {
      results.push({ clause, matched: false, similarity: 0 });
      unmatchedClauses.push(clause);
      continue;
    }

    // Expand anchor positions into candidate window starts (bounded & ranked by stem hit density)
    const candidateStartScores = new Map<number, number>();
    const backSpan = Math.min(maxWin - 1, 6);
    for (const [pos, vote] of startVotes.entries()) {
      const winFrom = Math.max(0, pos - backSpan);
      // Record anchor itself plus earliest window start covering it
      candidateStartScores.set(pos, Math.max(candidateStartScores.get(pos) ?? 0, vote));
      if (winFrom !== pos) {
        candidateStartScores.set(winFrom, (candidateStartScores.get(winFrom) ?? 0) + vote);
      }
    }

    const rankedStarts = Array.from(candidateStartScores.entries())
      .sort((a, b) => {
        if (b[1] !== a[1]) return b[1] - a[1];
        const aAfter = a[0] > lastMatchedWordIdx ? 1 : 0;
        const bAfter = b[0] > lastMatchedWordIdx ? 1 : 0;
        if (bAfter !== aAfter) return bAfter - aAfter;
        return a[0] - b[0];
      })
      .slice(0, MAX_CANDIDATE_STARTS_PER_CLAUSE)
      .map((entry) => entry[0]);

    let bestScore = 0;
    let bestStartIdx = -1;
    let bestEndIdx = -1;

    for (const start of rankedStarts) {
      const startClip = flatWords[start].clipId;
      for (let len = minWin; len <= maxWin && start + len <= flatWords.length; len++) {
        const end = start + len - 1;
        const endClip = flatWords[end].clipId;
        if (startClip && endClip && startClip !== endClip) {
          break;
        }

        // Fast pre-computed stem + normToken reuse (zero re-stemming, zero regex)
        const winStems: string[] = [];
        const winNormParts: string[] = [];
        for (let k = start; k <= end; k++) {
          const fw = flatWords[k];
          if (fw.normToken) {
            winNormParts.push(fw.normToken);
            if (fw.normToken.length >= 2 && !ALIGN_STOP_WORDS.has(fw.normToken) && fw.stem.length >= 2) {
              winStems.push(fw.stem);
            }
          }
        }
        if (winNormParts.length === 0) continue;
        const winNorm = winNormParts.join(' ');
        const lcs = computeFastTokenLcs(clauseStems, winStems);
        const tokenScore = lcs.f1 * 0.7 + lcs.recallA * 0.3;
        // Skip bigram Dice entirely when token score cannot reach threshold even with dice=1
        const chronoBonus = start > lastMatchedWordIdx ? 0.02 : 0;
        if (tokenScore * 0.62 + 0.38 + chronoBonus < Math.max(threshold, bestScore)) {
          continue;
        }
        const dice = computeCharDiceSimilarity(clauseNorm, winNorm);
        const sim = Math.max(0, Math.min(1, tokenScore * 0.62 + dice * 0.38));
        const adjusted = sim + chronoBonus;

        if (adjusted > bestScore) {
          bestScore = adjusted;
          bestStartIdx = start;
          bestEndIdx = end;
        }
      }
    }

    const rawBestScore = Math.min(1, Math.round(bestScore * 1000) / 1000);
    if (bestStartIdx >= 0 && bestEndIdx >= bestStartIdx && bestScore >= threshold) {
      const startAnchor = flatWords[bestStartIdx];
      const endAnchor = flatWords[bestEndIdx];
      const aligned: ScriptClauseAlignment = {
        clause,
        matched: true,
        similarity: rawBestScore,
        startSec: startAnchor.startSec,
        endSec: endAnchor.endSec,
        speechClipId: startAnchor.clipId ?? endAnchor.clipId,
        matchedText: flatWords
          .slice(bestStartIdx, bestEndIdx + 1)
          .map((w) => w.text)
          .join(' '),
        wordStartIndex: bestStartIdx,
        wordEndIndex: bestEndIdx,
      };
      lastMatchedWordIdx = bestEndIdx;
      results.push(aligned);
      matchedClauses.push(aligned);
    } else {
      results.push({ clause, matched: false, similarity: rawBestScore });
      unmatchedClauses.push(clause);
    }
  }

  return {
    clauses: results,
    matchedClauses,
    unmatchedClauses,
    hasTranscript: true,
  };
}

/**
 * Finds a matched prompt clause whose transcript timestamps fall inside [winStartSec, winEndSec].
 */
export function findAlignedClauseForWindow(
  alignment: ScriptAlignmentResult,
  winStartSec: number,
  winEndSec: number
): ScriptClauseAlignment | undefined {
  let best: ScriptClauseAlignment | undefined;
  let bestOverlap = 0;

  for (const m of alignment.matchedClauses) {
    if (m.startSec === undefined || m.endSec === undefined) continue;
    const overlap = Math.max(0, Math.min(winEndSec, m.endSec) - Math.max(winStartSec, m.startSec));
    if (overlap > bestOverlap + 0.05) {
      bestOverlap = overlap;
      best = m;
    }
  }
  return best;
}

/**
 * True strictly when `boundarySec` falls inside a spoken word
 * (`word.startSec + 0.04 < boundarySec < word.endSec - 0.04`, scaling gently for sub-150ms words).
 */
export function isBoundaryInsideWord(
  boundarySec: number,
  word: { startSec: number; endSec: number }
): boolean {
  const dur = Math.max(0, word.endSec - word.startSec);
  if (dur <= 0.02) return false;
  const margin = Math.min(0.04, Math.max(0.008, dur * 0.2));
  return boundarySec > word.startSec + margin && boundarySec < word.endSec - margin;
}

export interface SafeSpeechCutPoint {
  timeSec: number;
  kind: 'sentence_end' | 'clip_edge' | 'segment_end' | 'pause_gap' | 'word_gap';
  priority: 1 | 2 | 3 | 4;
}

/**
 * Enumerates safe non-word-splitting timeline cut candidates ordered by priority:
 * 4 = sentence end / speech clip edge, 3 = segment end, 2 = pause gap (>= 0.20s), 1 = inter-word gap.
 */
function findWordCoveringTime(
  sortedWords: TranscriptWordAnchor[],
  boundarySec: number
): TranscriptWordAnchor | undefined {
  let lo = 0;
  let hi = sortedWords.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = sortedWords[mid];
    if (boundarySec <= w.startSec) {
      hi = mid - 1;
    } else if (boundarySec >= w.endSec) {
      lo = mid + 1;
    } else {
      if (isBoundaryInsideWord(boundarySec, w)) return w;
      break;
    }
  }
  // Check immediate neighbors in case of slight overlapping timestamps
  const startCheck = Math.max(0, lo - 2);
  const endCheck = Math.min(sortedWords.length - 1, lo + 2);
  for (let i = startCheck; i <= endCheck; i++) {
    if (isBoundaryInsideWord(boundarySec, sortedWords[i])) return sortedWords[i];
  }
  return undefined;
}

export function collectSafeSpeechCutPoints(
  subtitles: SubtitleSegment[],
  speechClips: SpeechClip[] = []
): SafeSpeechCutPoint[] {
  const flatWords = flattenTranscriptWords(subtitles, speechClips);
  const points: SafeSpeechCutPoint[] = [];

  for (const clip of speechClips) {
    if (clip.muted || clip.volume <= 0.001) continue;
    const cs = round3(Math.max(0, clip.timelineStartSec));
    const ce = round3(cs + Math.max(0.1, clip.durationSec));
    if (!findWordCoveringTime(flatWords, cs)) {
      points.push({ timeSec: cs, kind: 'clip_edge', priority: 4 });
    }
    if (!findWordCoveringTime(flatWords, ce)) {
      points.push({ timeSec: ce, kind: 'clip_edge', priority: 4 });
    }
  }

  for (let i = 0; i < flatWords.length; i++) {
    const curr = flatWords[i];
    const next = i + 1 < flatWords.length ? flatWords[i + 1] : null;
    const gap = next ? Math.max(0, next.startSec - curr.endSec) : 0.25;
    const safeAt = next
      ? gap >= 0.02
        ? round3(curr.endSec + Math.min(0.14, gap * 0.5))
        : round3((curr.endSec + next.startSec) * 0.5)
      : round3(curr.endSec + 0.08);

    // Binary search check so candidate does not collide with another word (O(log W))
    if (findWordCoveringTime(flatWords, safeAt)) continue;

    if (curr.endsSentence) {
      points.push({ timeSec: safeAt, kind: 'sentence_end', priority: 4 });
    } else if (curr.isSegmentEnd && gap >= 0.015) {
      points.push({ timeSec: safeAt, kind: 'segment_end', priority: 3 });
    } else if (gap >= 0.2) {
      points.push({ timeSec: safeAt, kind: 'pause_gap', priority: 2 });
    } else if (gap >= 0.002) {
      points.push({ timeSec: safeAt, kind: 'word_gap', priority: 1 });
    }
  }

  // Deduplicate points closer than 0.03s keeping highest priority
  points.sort((a, b) => a.timeSec - b.timeSec || b.priority - a.priority);
  const deduped: SafeSpeechCutPoint[] = [];
  for (const p of points) {
    const prev = deduped[deduped.length - 1];
    if (prev && Math.abs(prev.timeSec - p.timeSec) < 0.03) {
      if (p.priority > prev.priority) {
        deduped[deduped.length - 1] = p;
      }
      continue;
    }
    deduped.push(p);
  }
  return deduped;
}

export interface SpeechBoundaryViolation {
  boundaryIndex: number; // cut between scene[boundaryIndex] and scene[boundaryIndex + 1]
  boundarySec: number;
  kind: 'mid_word' | 'mid_sentence';
  wordText?: string;
  wordStartSec?: number;
  wordEndSec?: number;
  segmentText?: string;
}

/**
 * Checks every interior scene cut against spoken words & segments:
 * - Flags any cut inside a spoken word (`word.startSec + 0.04 < cut < word.endSec - 0.04`)
 * - Flags any cut splitting a continuous non-sentence-ending spoken segment mid-sentence
 */
export function findSceneSpeechBoundaryViolations(
  scenes: Array<{ duration?: number }>,
  subtitles: SubtitleSegment[],
  speechClips: SpeechClip[] = []
): SpeechBoundaryViolation[] {
  if (scenes.length < 2 || subtitles.length === 0) return [];

  const flatWords = flattenTranscriptWords(subtitles, speechClips);
  if (flatWords.length === 0) return [];

  const safePoints = collectSafeSpeechCutPoints(subtitles, speechClips);
  const violations: SpeechBoundaryViolation[] = [];

  let cursor = 0;
  for (let i = 0; i < scenes.length - 1; i++) {
    const dur = Math.max(2, Math.min(30, Number(scenes[i]?.duration) || 4));
    cursor = round3(cursor + dur);
    const boundary = cursor;

    const hitWord = flatWords.find((w) => isBoundaryInsideWord(boundary, w));
    if (hitWord) {
      violations.push({
        boundaryIndex: i,
        boundarySec: boundary,
        kind: 'mid_word',
        wordText: hitWord.text,
        wordStartSec: hitWord.startSec,
        wordEndSec: hitWord.endSec,
      });
      continue;
    }

    // Also detect mid-sentence cut inside an ongoing spoken segment that lacks sentence end / pause
    const activeSeg = subtitles.find(
      (seg) => boundary > seg.startSec + 0.06 && boundary < seg.endSec - 0.06
    );
    if (activeSeg) {
      const nearSentenceEndOrPause = safePoints.some(
        (sp) => sp.priority >= 2 && Math.abs(sp.timeSec - boundary) <= 0.14
      );
      if (!nearSentenceEndOrPause) {
        violations.push({
          boundaryIndex: i,
          boundarySec: boundary,
          kind: 'mid_sentence',
          segmentText: activeSeg.words.map((w) => w.text).join(' ').slice(0, 60),
        });
      }
    }
  }

  return violations;
}

export interface SpeechBoundSceneWindow {
  relStartSec: number;
  relEndSec: number;
  durationSec: number;
  speechText: string;
  matchedClause?: ScriptClauseAlignment;
}

/**
 * Partitions a single SpeechClip into 1..N visual windows strictly along real sentence or
 * SubtitleSegment endings (falling back to natural pause gaps only if one unbroken sentence
 * exceeds 10s), never splitting inside a word or cutting mid-sentence unnecessarily.
 */
export function buildSpeechBoundSceneWindows(params: {
  clip: SpeechClip;
  clipPlayStartSec: number;
  subtitles: SubtitleSegment[];
  targetBeatSec: number;
  maxBeatSec: number;
  minSceneDur?: number;
  alignment?: ScriptAlignmentResult;
}): SpeechBoundSceneWindow[] {
  const { clip, clipPlayStartSec, subtitles, targetBeatSec, maxBeatSec, alignment } = params;
  const requiredSpan = round3(Math.max(2.4, clip.durationSec + 0.36));

  // Collect words belonging to this clip normalized relative to clip.timelineStartSec
  const clipWords = flattenTranscriptWords(
    subtitles.filter(
      (s) =>
        s.clipId === clip.id ||
        (s.endSec > clip.timelineStartSec + 0.05 &&
          s.startSec < clip.timelineStartSec + clip.durationSec - 0.05)
    ),
    [clip]
  );

  if (clipWords.length === 0) {
    return [
      {
        relStartSec: 0,
        relEndSec: requiredSpan,
        durationSec: requiredSpan,
        speechText: clip.name,
      },
    ];
  }

  // Candidate relative cut points measured from clip start [0 .. requiredSpan]
  interface RelCandidate {
    relSec: number;
    priority: number; // 4: sentence end, 3: segment end, 2: pause >= 0.22s
  }
  const relCandidates: RelCandidate[] = [];
  for (let i = 0; i < clipWords.length - 1; i++) {
    const curr = clipWords[i];
    const next = clipWords[i + 1];
    const currEndRel = round3(curr.endSec - clip.timelineStartSec);
    const nextStartRel = round3(next.startSec - clip.timelineStartSec);
    const gap = Math.max(0, nextStartRel - currEndRel);

    if (curr.endsSentence) {
      relCandidates.push({
        relSec: round3(currEndRel + Math.min(0.14, gap * 0.5)),
        priority: 4,
      });
    } else if (curr.isSegmentEnd && gap >= 0.02) {
      relCandidates.push({
        relSec: round3(currEndRel + Math.min(0.14, gap * 0.5)),
        priority: 3,
      });
    } else if (gap >= 0.22) {
      relCandidates.push({
        relSec: round3(currEndRel + gap * 0.5),
        priority: 2,
      });
    }
  }

  // Greedily pick clean scene cuts respecting minSceneDur (2.05s Shorts, 5-6s horizontal) and sentence fidelity
  const minSceneDur = Math.max(2.05, params.minSceneDur ?? 2.05);
  const maxStepReach = Math.max(maxBeatSec + 3.0, minSceneDur >= 5 ? 13.5 : 9.5);
  const maxPauseReach = Math.max(maxBeatSec + 4.0, minSceneDur >= 5 ? 15.0 : 11.5);
  const cuts: number[] = [];
  let windowStart = 0;

  const maxCutGuard = 95;
  let cutGuard = 0;
  while (requiredSpan - windowStart > maxBeatSec && cuts.length < 18 && cutGuard++ < maxCutGuard) {
    const remainingAfterMin = requiredSpan - minSceneDur;
    if (remainingAfterMin <= windowStart + minSceneDur * 0.9) break;
    const eligibleSentenceOrSeg = relCandidates.filter(
      (c) =>
        c.priority >= 3 &&
        c.relSec >= windowStart + minSceneDur &&
        c.relSec <= remainingAfterMin &&
        c.relSec - windowStart <= maxStepReach
    );

    const pool =
      eligibleSentenceOrSeg.length > 0
        ? eligibleSentenceOrSeg
        : relCandidates.filter(
            (c) =>
              c.priority >= 2 &&
              c.relSec >= windowStart + minSceneDur &&
              c.relSec <= remainingAfterMin &&
              c.relSec - windowStart <= maxPauseReach
          );

    if (pool.length === 0) break;

    const idealCut = windowStart + targetBeatSec;
    pool.sort((a, b) => {
      if (b.priority !== a.priority) {
        // Sentence ends strongly preferred over segment/pause unless far beyond reach
        return b.priority - a.priority;
      }
      return Math.abs(a.relSec - idealCut) - Math.abs(b.relSec - idealCut);
    });

    const picked = pool[0];
    if (!picked || !(picked.relSec > windowStart + 0.05)) break;
    cuts.push(picked.relSec);
    windowStart = picked.relSec;
  }

  const boundaries = [0, ...cuts, requiredSpan];
  const windows: SpeechBoundSceneWindow[] = [];

  for (let i = 0; i < boundaries.length - 1; i++) {
    const rStart = boundaries[i];
    const rEnd = boundaries[i + 1];
    const dur = round3(Math.max(2.0, rEnd - rStart));
    const absStartOrig = clip.timelineStartSec + rStart;
    const absEndOrig = clip.timelineStartSec + rEnd;

    const wordsInWin = clipWords.filter((w) => {
      const mid = (w.startSec + w.endSec) / 2;
      return mid >= absStartOrig - 0.03 && mid <= absEndOrig + 0.03;
    });
    const speechText = wordsInWin.map((w) => w.text).join(' ').trim();
    const matchedClause = alignment
      ? findAlignedClauseForWindow(
          alignment,
          absStartOrig,
          absEndOrig
        ) ??
        findAlignedClauseForWindow(
          alignment,
          clipPlayStartSec + rStart,
          clipPlayStartSec + rEnd
        )
      : undefined;

    windows.push({
      relStartSec: rStart,
      relEndSec: rEnd,
      durationSec: dur,
      speechText: speechText || clip.name,
      matchedClause,
    });
  }

  return windows;
}

/**
 * Checks whether any boundary between `scenes` lands mid-word or mid-sentence, and snaps
 * those boundaries deterministically to the nearest safe word/sentence/segment cut point
 * while keeping every scene duration inside `[2, 30]` seconds.
 */
export function snapDraftSceneDurationsToSafeSpeechBoundaries(params: {
  scenes: DirectorPlanSceneRaw[];
  subtitles: SubtitleSegment[];
  speechClips?: SpeechClip[];
}): { scenes: DirectorPlanSceneRaw[]; adjustedCuts: number } {
  const { scenes, subtitles, speechClips = [] } = params;
  if (scenes.length < 2 || subtitles.length === 0) {
    return { scenes, adjustedCuts: 0 };
  }

  const flatWords = flattenTranscriptWords(subtitles, speechClips);
  if (flatWords.length === 0) return { scenes, adjustedCuts: 0 };

  const safePoints = collectSafeSpeechCutPoints(subtitles, speechClips);
  if (safePoints.length === 0) return { scenes, adjustedCuts: 0 };

  const working = scenes.map((s) => ({
    ...s,
    duration: Math.round(Math.max(2, Math.min(30, Number(s.duration) || 4)) * 100) / 100,
  }));

  let runningStart = 0;
  let adjustedCuts = 0;

  for (let i = 0; i < working.length - 1; i++) {
    const cur = working[i];
    const next = working[i + 1];
    const curDur = cur.duration ?? 4;
    const nextDur = next.duration ?? 4;
    const curBoundary = round3(runningStart + curDur);

    const midWordHit = flatWords.find((w) => isBoundaryInsideWord(curBoundary, w));
    const activeSeg = subtitles.find(
      (seg) => curBoundary > seg.startSec + 0.06 && curBoundary < seg.endSec - 0.06
    );
    const onHighPrioritySafe = safePoints.some(
      (sp) => sp.priority >= 2 && Math.abs(sp.timeSec - curBoundary) <= 0.05
    );

    if (!midWordHit && (!activeSeg || onHighPrioritySafe)) {
      runningStart = round3(runningStart + curDur);
      continue;
    }

    // Compute allowable boundary range [minB, maxB] preserving [2, 30]s for cur (and ideally next)
    const minB = round3(runningStart + 2.0);
    const maxB = round3(runningStart + Math.min(30, curDur + Math.max(0, nextDur - 2.0)));
    const combinedEnd = round3(runningStart + curDur + nextDur);

    const pickBestCandidate = (
      allowExceedNext: boolean
    ): SafeSpeechCutPoint | undefined => {
      const upper = allowExceedNext ? round3(runningStart + 30) : maxB;
      const candidates = safePoints.filter(
        (sp) =>
          sp.timeSec >= minB - 0.001 &&
          sp.timeSec <= upper + 0.001 &&
          Math.abs(sp.timeSec - curBoundary) <= (midWordHit ? 3.5 : 4.5) &&
          !flatWords.some((w) => isBoundaryInsideWord(sp.timeSec, w))
      );
      if (candidates.length === 0) return undefined;

      candidates.sort((a, b) => {
        const distA = Math.abs(a.timeSec - curBoundary);
        const distB = Math.abs(b.timeSec - curBoundary);
        // Strongly prefer sentence/segment/clip boundaries within 1.8s, otherwise pick closest safe word gap
        const scoreA = distA - (a.priority >= 3 ? 0.9 : a.priority === 2 ? 0.45 : 0);
        const scoreB = distB - (b.priority >= 3 ? 0.9 : b.priority === 2 ? 0.45 : 0);
        return scoreA - scoreB;
      });
      return candidates[0];
    };

    const chosen = pickBestCandidate(false) ?? pickBestCandidate(true);
    if (chosen) {
      const newCurDur = round3(Math.max(2, Math.min(30, chosen.timeSec - runningStart)));
      const remainingDur = combinedEnd - (runningStart + newCurDur);
      const newNextDur = round3(Math.max(2, Math.min(30, remainingDur)));
      cur.duration = newCurDur;
      next.duration = newNextDur;
      adjustedCuts += 1;
      runningStart = round3(runningStart + newCurDur);
    } else {
      runningStart = round3(runningStart + curDur);
    }
  }

  return {
    scenes: adjustedCuts > 0 ? working : scenes,
    adjustedCuts,
  };
}

/**
 * Splits any SubtitleSegment spanning multiple scenes cleanly along word boundaries and clamps
 * infinitesimal boundary rounding so EVERY subtitle segment lies inside its bound scene's
 * `[sceneStart, sceneEnd]` interval without changing source audio or word `relStartSec` anchors.
 */
export function alignSubtitlesToSceneBoundaries(
  scenes: Scene[],
  subtitles: SubtitleSegment[]
): { subtitles: SubtitleSegment[]; splitCount: number; clampedCount: number } {
  if (scenes.length === 0 || subtitles.length === 0) {
    return { subtitles, splitCount: 0, clampedCount: 0 };
  }

  const timings = buildSceneTimings(scenes);
  const out: SubtitleSegment[] = [];
  let splitCount = 0;
  let clampedCount = 0;

  const findSceneForTime = (t: number) => {
    for (let i = 0; i < timings.length; i++) {
      const tm = timings[i];
      if (t < tm.end - 0.002 || i === timings.length - 1) {
        return tm;
      }
    }
    return timings[timings.length - 1];
  };

  for (const seg of subtitles) {
    const words = Array.isArray(seg.words) ? seg.words : [];
    if (words.length === 0) {
      const mid = (seg.startSec + seg.endSec) / 2;
      const owner = findSceneForTime(mid);
      const sStart = Math.max(owner.start, seg.startSec);
      const sEnd = Math.min(owner.end, seg.endSec);
      if (sEnd > sStart + 0.04) {
        out.push({
          ...seg,
          startSec: round3(sStart),
          endSec: round3(sEnd),
        });
      }
      continue;
    }

    // Group contiguous words by owning scene
    const buckets: Array<{ ownerIdx: number; start: number; end: number; words: SubtitleWord[] }> = [];
    for (const w of words) {
      const mid = (w.startSec + w.endSec) / 2;
      const owner = findSceneForTime(mid);
      const last = buckets[buckets.length - 1];
      if (last && last.ownerIdx === owner.index) {
        last.words.push({ ...w });
      } else {
        buckets.push({
          ownerIdx: owner.index,
          start: owner.start,
          end: owner.end,
          words: [{ ...w }],
        });
      }
    }

    if (buckets.length > 1) {
      splitCount += buckets.length - 1;
    }

    for (let bi = 0; bi < buckets.length; bi++) {
      const b = buckets[bi];
      const clampedWords = b.words.map((w) => {
        const ws = round3(Math.max(b.start, w.startSec));
        const we = round3(Math.min(b.end, Math.max(ws + 0.04, w.endSec)));
        const finalEnd = we > b.end ? round3(b.end) : we;
        const finalStart = finalEnd < ws + 0.02 ? round3(Math.max(b.start, finalEnd - 0.04)) : ws;
        if (Math.abs(finalStart - w.startSec) > 0.002 || Math.abs(finalEnd - w.endSec) > 0.002) {
          clampedCount += 1;
        }
        return {
          ...w,
          startSec: finalStart,
          endSec: Math.max(finalStart + 0.02, finalEnd),
        };
      });

      const segStart = clampedWords[0].startSec;
      const segEnd = Math.min(
        round3(b.end),
        Math.max(round3(segStart + 0.04), clampedWords[clampedWords.length - 1].endSec)
      );

      out.push({
        ...seg,
        id: bi === 0 ? seg.id : `${seg.id}_sc${b.ownerIdx}`,
        startSec: segStart,
        endSec: segEnd,
        relStartSec: clampedWords[0].relStartSec ?? seg.relStartSec,
        relEndSec: clampedWords[clampedWords.length - 1].relEndSec ?? seg.relEndSec,
        words: clampedWords,
      });
    }
  }

  out.sort((a, b) => a.startSec - b.startSec);
  return { subtitles: out, splitCount, clampedCount };
}

export interface SubtitleSceneOverflowIssue {
  segmentId: string;
  sceneIndex: number;
  segStartSec: number;
  segEndSec: number;
  sceneStartSec: number;
  sceneEndSec: number;
}

/**
 * Checks whether every subtitle segment fits strictly inside one scene's [start, end] interval.
 */
export function findSubtitleSceneOverflowIssues(
  scenes: Array<{ duration?: number }>,
  subtitles: SubtitleSegment[]
): SubtitleSceneOverflowIssue[] {
  if (scenes.length === 0 || subtitles.length === 0) return [];

  const timings: Array<{ index: number; start: number; end: number }> = [];
  let cursor = 0;
  for (let i = 0; i < scenes.length; i++) {
    const dur = Math.max(2, Math.min(30, Number(scenes[i]?.duration) || 4));
    const start = round3(cursor);
    const end = round3(cursor + dur);
    timings.push({ index: i, start, end });
    cursor = end;
  }

  const issues: SubtitleSceneOverflowIssue[] = [];
  const EPS = 0.03;
  for (const seg of subtitles) {
    const mid = (seg.startSec + seg.endSec) / 2;
    const owner =
      timings.find((tm) => mid >= tm.start - EPS && mid <= tm.end + EPS) ??
      timings[timings.length - 1];
    if (seg.startSec < owner.start - EPS || seg.endSec > owner.end + EPS) {
      issues.push({
        segmentId: seg.id,
        sceneIndex: owner.index,
        segStartSec: seg.startSec,
        segEndSec: seg.endSec,
        sceneStartSec: owner.start,
        sceneEndSec: owner.end,
      });
    }
  }
  return issues;
}

/**
 * Binds every runtime Scene covering spoken audio to its owning `speechClipId`.
 */
export function bindScenesToSpeechClips(
  scenes: Scene[],
  speechClips: SpeechClip[],
  subtitles: SubtitleSegment[] = []
): Scene[] {
  if (scenes.length === 0 || speechClips.length === 0) return scenes;
  const timings = buildSceneTimings(scenes);

  return timings.map((tm) => {
    const existingValid =
      tm.scene.speechClipId && speechClips.some((c) => c.id === tm.scene.speechClipId)
        ? tm.scene.speechClipId
        : undefined;

    let bestClipId: string | undefined;
    let bestOverlap = 0;
    for (const clip of speechClips) {
      if (clip.muted || clip.volume <= 0.001) continue;
      const cs = clip.timelineStartSec;
      const ce = cs + clip.durationSec;
      const overlap = Math.max(0, Math.min(tm.end, ce) - Math.max(tm.start, cs));
      if (overlap > bestOverlap + 0.02) {
        bestOverlap = overlap;
        bestClipId = clip.id;
      }
    }

    if (!bestClipId && subtitles.length > 0) {
      const overlappingSub = subtitles.find(
        (s) => s.clipId && s.endSec > tm.start + 0.05 && s.startSec < tm.end - 0.05
      );
      if (overlappingSub?.clipId && speechClips.some((c) => c.id === overlappingSub.clipId)) {
        bestClipId = overlappingSub.clipId;
      }
    }

    const resolvedClipId = bestOverlap >= 0.15 ? bestClipId : existingValid ?? bestClipId;
    if (!resolvedClipId || resolvedClipId === tm.scene.speechClipId) {
      return tm.scene;
    }
    return {
      ...tm.scene,
      speechClipId: resolvedClipId,
    };
  });
}

/**
 * Final Single-Timeline Lock executed during plan validation:
 * 1) Guarantees 0 mid-word cuts and snaps speech-period cuts to safe word/sentence/segment ends.
 * 2) Splits/aligns subtitle segments cleanly at scene transitions so every subtitle line lies
 *    within its bound scene's [start, end] interval.
 * 3) Binds every spoken scene to its owning `speechClipId`.
 */
export function enforceSingleTimelineLock(params: {
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  speechClips: SpeechClip[];
}): {
  scenes: Scene[];
  subtitles: SubtitleSegment[];
  boundaryFixesCount: number;
  subtitleSplitsCount: number;
} {
  const { speechClips } = params;
  if (params.scenes.length === 0) {
    return {
      scenes: params.scenes,
      subtitles: params.subtitles,
      boundaryFixesCount: 0,
      subtitleSplitsCount: 0,
    };
  }

  let currentScenes = params.scenes.map((s) => ({ ...s }));
  let boundaryFixesCount = 0;

  if (params.subtitles.length > 0 && currentScenes.length >= 2) {
    const snapped = snapDraftSceneDurationsToSafeSpeechBoundaries({
      scenes: currentScenes.map((s) => ({
        duration: s.duration,
        speechClipId: s.speechClipId,
      })),
      subtitles: params.subtitles,
      speechClips,
    });
    if (snapped.adjustedCuts > 0) {
      boundaryFixesCount = snapped.adjustedCuts;
      currentScenes = currentScenes.map((s, idx) => ({
        ...s,
        duration: snapped.scenes[idx]?.duration ?? s.duration,
      }));
    }
  }

  // Ensure total duration still covers the end of all spoken subtitles/clips
  const maxAudioOrSubEnd = Math.max(
    speechClips.length > 0
      ? Math.max(...speechClips.map((c) => c.timelineStartSec + c.durationSec))
      : 0,
    params.subtitles.length > 0
      ? Math.max(...params.subtitles.map((s) => s.endSec))
      : 0
  );
  if (maxAudioOrSubEnd > 0) {
    const totalDur = currentScenes.reduce((sum, s) => sum + s.duration, 0);
    if (maxAudioOrSubEnd > totalDur + 0.05) {
      const deficit = round3(maxAudioOrSubEnd + 0.15 - totalDur);
      const last = currentScenes[currentScenes.length - 1];
      const expanded = round3(Math.min(30, last.duration + deficit));
      const added = expanded - last.duration;
      last.duration = expanded;
      if (added < deficit - 0.1) {
        const extra = createId('sc');
        currentScenes.push({
          ...last,
          id: extra,
          type: 'title',
          templateId: 6,
          kicker: '',
          title: 'Özet',
          subtitle: '',
          duration: Math.max(2, Math.min(30, round3(deficit - added))),
          transition: 'fade',
        } as Scene);
      }
    }
  }

  const alignedSubs = alignSubtitlesToSceneBoundaries(currentScenes, params.subtitles);
  const boundScenes = bindScenesToSpeechClips(currentScenes, speechClips, alignedSubs.subtitles);

  return {
    scenes: boundScenes,
    subtitles: alignedSubs.subtitles,
    boundaryFixesCount,
    subtitleSplitsCount: alignedSubs.splitCount,
  };
}

export interface SilenceTightenResult {
  scenes: DirectorPlanSceneRaw[];
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  timedIntents?: TimedSceneIntent[];
  tightenedGapsCount: number;
  beatAlignedCutsCount: number;
  preservedCount: number;
}

const PRESERVE_SILENCE_RULE_RE =
  /(sessizlik|durak|nefes|kahkaha|gülüş|tepki|bekleme|yavaş|sakin|koru)/i;
const LAUGHTER_TEXT_RE = /(kahkaha|gülüş|gülme|haha|hehe|hahaha|😂|🤣)/i;

function isLaughterOrEmotionWindow(
  startSec: number,
  endSec: number,
  subtitles: SubtitleSegment[],
  evidenceGraph?: SceneEvidenceGraph
): boolean {
  if (evidenceGraph) {
    for (const node of evidenceGraph.nodes) {
      if (
        node.hasLaughterOrEmotion &&
        node.endSec >= startSec - 0.35 &&
        node.startSec <= endSec + 0.35
      ) {
        return true;
      }
    }
  }
  return subtitles.some(
    (seg) =>
      seg.endSec >= startSec - 0.5 &&
      seg.startSec <= endSec + 0.5 &&
      LAUGHTER_TEXT_RE.test(seg.words.map((w) => w.text).join(' '))
  );
}

/**
 * Natural Turkish Rhythm & Breath/Silence Cutter:
 * - Never cuts mid-word, mid-laughter, or inside protected `preserveRules` moments.
 * - Tightens oversized dead silence gaps (>0.7s in 9:16 Shorts, >1.2s in 16:9 horizontal).
 * - Aligns non-speech visual scene transitions onto music `beatTimesSec` when available.
 */
export function tightenDeadSilenceGaps(params: {
  scenes: DirectorPlanSceneRaw[];
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  format: VideoFormat;
  preserveRules?: string[];
  evidenceGraph?: SceneEvidenceGraph;
  beatTimesSec?: number[];
  timedIntents?: TimedSceneIntent[];
}): SilenceTightenResult {
  const maxDeadGapSec = params.format === '9:16' ? 0.7 : 1.2;
  const targetKeepGapSec = params.format === '9:16' ? 0.45 : 0.75;
  const preserveSilenceGlobally = (params.preserveRules ?? []).some((r) =>
    PRESERVE_SILENCE_RULE_RE.test(r)
  );

  let workingClips = params.speechClips.map((c) => ({ ...c }));
  let workingSubs = params.subtitles.map((s) => ({
    ...s,
    words: s.words.map((w) => ({ ...w })),
  }));
  let workingScenes = params.scenes.map((s) => ({ ...s }));
  let tightenedGapsCount = 0;
  let beatAlignedCutsCount = 0;
  let preservedCount = 0;

  // 1. Tighten dead silence gaps between consecutive speech clips (shifting downstream clips & subtitles safely)
  if (!preserveSilenceGlobally && workingClips.length >= 2) {
    workingClips.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    let cumulativeShift = 0;
    const clipShifts = new Map<string, number>();

    for (let i = 1; i < workingClips.length; i++) {
      const prev = workingClips[i - 1];
      const curr = workingClips[i];
      const prevOrigEnd = prev.timelineStartSec + prev.durationSec;
      const gap = curr.timelineStartSec - prevOrigEnd;

      if (gap > maxDeadGapSec + 0.05) {
        if (isLaughterOrEmotionWindow(prevOrigEnd, curr.timelineStartSec, params.subtitles, params.evidenceGraph)) {
          preservedCount += 1;
        } else {
          const trimSec = round3(gap - targetKeepGapSec);
          cumulativeShift = round3(cumulativeShift + trimSec);
          tightenedGapsCount += 1;
        }
      }
      if (cumulativeShift > 0) {
        clipShifts.set(curr.id, cumulativeShift);
      }
    }

    if (tightenedGapsCount > 0) {
      workingClips = workingClips.map((c) => {
        const shift = clipShifts.get(c.id) ?? 0;
        return shift > 0
          ? { ...c, timelineStartSec: round3(Math.max(0, c.timelineStartSec - shift)) }
          : c;
      });
      workingSubs = workingSubs.map((s) => {
        const shift = s.clipId ? clipShifts.get(s.clipId) ?? 0 : 0;
        if (shift <= 0) return s;
        return {
          ...s,
          startSec: round3(Math.max(0, s.startSec - shift)),
          endSec: round3(Math.max(0.05, s.endSec - shift)),
          words: s.words.map((w) => ({
            ...w,
            startSec: round3(Math.max(0, w.startSec - shift)),
            endSec: round3(Math.max(0.04, w.endSec - shift)),
          })),
        };
      });
    }
  } else if (preserveSilenceGlobally) {
    preservedCount += 1;
  }

  // 2. Tighten silent non-speech dead filler scenes & align silent cuts to music beats (never cutting inside speech)
  const flatWords = flattenTranscriptWords(workingSubs, workingClips);
  const beats = (params.beatTimesSec ?? params.evidenceGraph?.beatTimesSec ?? []).filter((b) =>
    Number.isFinite(b) && b > 0
  );

  let cursor = 0;
  for (let i = 0; i < workingScenes.length; i++) {
    const sc = workingScenes[i];
    const dur = Math.max(2, Math.min(30, Number(sc.duration) || 4));
    const scStart = round3(cursor);
    const scEnd = round3(cursor + dur);

    const overlappingSpeech = workingSubs.some(
      (sub) => sub.endSec > scStart + 0.05 && sub.startSec < scEnd - 0.05
    );
    const overlappingClip = workingClips.some(
      (c) => c.timelineStartSec + c.durationSec > scStart + 0.05 && c.timelineStartSec < scEnd - 0.05
    );
    const hasLaughter = isLaughterOrEmotionWindow(scStart, scEnd, workingSubs, params.evidenceGraph);

    // Silent dead-gap tightening (only when NOT a protected pause/laughter/gameplay highlight)
    if (!preserveSilenceGlobally && !overlappingSpeech && !overlappingClip && !hasLaughter) {
      const cap = params.format === '9:16' ? 2.4 : 4.2;
      if (!sc.isSilentGameplay && dur > cap + 0.8 && i > 0 && sc.type !== 'cta') {
        workingScenes[i] = { ...sc, duration: cap };
        tightenedGapsCount += 1;
        cursor = round3(scStart + cap);
        continue;
      }
    }

    // Beat alignment ONLY for silent visual boundaries where no word is active
    if (beats.length > 0 && i < workingScenes.length - 1 && !overlappingSpeech && !hasLaughter) {
      const boundary = scEnd;
      const inWord = flatWords.some((w) => isBoundaryInsideWord(boundary, w));
      if (!inWord) {
        let bestBeat: number | undefined;
        let bestDist = 0.36;
        for (const bt of beats) {
          const d = Math.abs(bt - boundary);
          if (d < bestDist) {
            bestDist = d;
            bestBeat = bt;
          }
        }
        if (bestBeat !== undefined && Math.abs(bestBeat - boundary) >= 0.06) {
          const newDur = round3(Math.max(2.0, Math.min(30, bestBeat - scStart)));
          const delta = round3(newDur - dur);
          const nextSc = workingScenes[i + 1];
          const nextDur = Math.max(2.0, Math.min(30, Number(nextSc.duration) || 4));
          const candidateNextDur = round3(nextDur - delta);
          if (
            candidateNextDur >= 2.0 &&
            candidateNextDur <= 30 &&
            !flatWords.some((w) => isBoundaryInsideWord(bestBeat!, w))
          ) {
            workingScenes[i] = { ...sc, duration: newDur };
            workingScenes[i + 1] = { ...nextSc, duration: candidateNextDur };
            beatAlignedCutsCount += 1;
            cursor = round3(scStart + newDur);
            continue;
          }
        }
      }
    }

    cursor = scEnd;
  }

  const remappedTimedIntents =
    params.timedIntents && params.timedIntents.length > 0
      ? remapTimedSceneIntentsAfterEdits({
          intents: params.timedIntents,
          prevSpeechClips: params.speechClips,
          nextSpeechClips: workingClips,
          updatedSubtitles: workingSubs,
        })
      : undefined;

  return {
    scenes: workingScenes,
    speechClips: workingClips,
    subtitles: workingSubs,
    ...(remappedTimedIntents ? { timedIntents: remappedTimedIntents } : {}),
    tightenedGapsCount,
    beatAlignedCutsCount,
    preservedCount,
  };
}

const INTENT_ACTION_RULES: ReadonlyArray<[RegExp, string]> = [
  [/(patla|patlıyor|püskür|çarp|çarptı|yok ol|tüken|çök)/i, 'erupting dramatic impact'],
  [/(keşfet|keşif|araştır|incele|gözlem|ölç|tarıyor|bak)/i, 'exploring observing analyzing'],
  [/(büyü|geliş|yüksel|art|hızlan|uç|koş|hareket|ak)/i, 'moving rising growing dynamically'],
  [/(inşa|kur|yap|üret|kodla|tasarla|yaz|oluştur)/i, 'building creating crafting'],
  [/(dönüş|değiş|evrim|eriy|süzül|parla)/i, 'transforming evolving glowing'],
  [/(konuş|anlat|açıkla|tartış|sor|göster)/i, 'presenting explaining demonstrating'],
];

const INTENT_CONTEXT_RULES: ReadonlyArray<[RegExp, string]> = [
  [/(dinozor|jurassic|tarih\s*öncesi|fosil|meteor|asteroit)/i, 'prehistoric ancient wild landscape'],
  [/(uzay|evren|galaksi|nebula|kara\s*delik|gezegen|mars|yıldız)/i, 'deep cosmic space dark atmosphere'],
  [/(okyanus|deniz|dalga|su\s*altı|mercan|sahil)/i, 'deep ocean coastal nature environment'],
  [/(orman|doğa|dağ|volkan|iklim|vadi|yağmur)/i, 'dramatic natural outdoor terrain'],
  [/(şehir|istanbul|sokak|bina|mimari|köprü)/i, 'urban city architecture environment'],
  [/(yapay\s*zeka|yazılım|kod|bilgisayar|teknoloji|robot|sunucu)/i, 'modern technology workspace laboratory'],
  [/(tarih|antik|osmanlı|roma|müze|uygarlık)/i, 'historical ruins museum documentary'],
  [/(finans|ekonomi|borsa|para|yatırım|şirket)/i, 'business finance cityscape setting'],
  [/(sağlık|beyin|kalp|hücre|tıp|laboratuvar|deney)/i, 'medical laboratory research setting'],
  [/(spor|koşu|antrenman|stadyum|maç)/i, 'athletic sports action arena'],
  [/(mutfak|yemek|kahve|tarif)/i, 'warm culinary kitchen setting'],
];

const INTENT_SUBJECT_MAP: ReadonlyArray<[RegExp, string]> = [
  [/(dinozor|t-?rex|fosil)/i, 'prehistoric dinosaur landscape'],
  [/(kara\s*delik)/i, 'black hole space'],
  [/(uzay|galaksi|evren|yıldız)/i, 'deep space galaxy'],
  [/(gezegen|mars|dünya|\bay\b)/i, 'planet earth space'],
  [/(okyanus|deniz|dalga)/i, 'ocean waves sea'],
  [/(volkan|lav|krater)/i, 'volcano lava smoke'],
  [/(orman|ağaç|doğa|dağ)/i, 'forest mountain nature'],
  [/(yapay\s*zeka|robot|otomasyon)/i, 'artificial intelligence technology'],
  [/(kod|yazılım|bilgisayar|ekran|uygulama)/i, 'software coding computer screen'],
  [/(şehir|sokak|bina|istanbul)/i, 'city skyline street'],
  [/(tarih|antik|osmanlı|roma|harabe)/i, 'ancient ruins history'],
  [/(bilim|laboratuvar|deney|mikroskop)/i, 'science laboratory research'],
  [/(finans|ekonomi|borsa|para|yatırım)/i, 'finance economy chart'],
  [/(sağlık|tıp|beyin|kalp)/i, 'medical brain heart'],
  [/(iklim|güneş|enerji|rüzgar)/i, 'solar wind climate'],
  [/(araba|yol|seyahat|trafik)/i, 'mountain road travel'],
  [/(hayvan|kedi|köpek|kuş|aslan|kartal)/i, 'wildlife animals nature'],
  [/(kitap|okul|eğitim|kütüphane)/i, 'library books education'],
  [/(yemek|kahve|mutfak)/i, 'cooking kitchen coffee'],
];

function extractNumericEvidenceSnippet(
  spokenText: string,
  researchFacts?: ResearchFact[]
): string {
  const numericMatches = spokenText.match(/(?:%\s*\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*%|\b\d+(?:[.,]\d+)?\b(?:\s*(?:milyon|milyar|bin|yıl|sn|saniye|dk|saat|km|m|kg|kat|kişi|derece|°c))?)/gi);
  if (numericMatches && numericMatches.length > 0) {
    return Array.from(new Set(numericMatches.map((m) => m.trim())))
      .slice(0, 3)
      .join(', ');
  }
  if (researchFacts && researchFacts.length > 0) {
    const spokenStems = new Set(tokenizeFoldedStems(spokenText));
    for (const fact of researchFacts) {
      const factStems = tokenizeFoldedStems(`${fact.title} ${fact.summary}`);
      if (factStems.some((st) => spokenStems.has(st)) && fact.numbers.length > 0) {
        return fact.numbers
          .slice(0, 2)
          .map((n) => n.raw)
          .join(', ');
      }
    }
  }
  const cleanWords = spokenText
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length >= 4 && !ALIGN_STOP_WORDS.has(normalizeTurkishForAlignment(w)));
  return cleanWords.slice(0, 3).join(' ');
}

function buildIntentSemantics(
  spokenText: string,
  prompt?: string,
  researchFacts?: ResearchFact[]
): { subject: string; action: string; context: string; evidence: string } {
  let subject = '';
  for (const [pattern, mapped] of INTENT_SUBJECT_MAP) {
    pattern.lastIndex = 0;
    if (pattern.test(spokenText)) {
      subject = mapped;
      break;
    }
  }
  if (!subject) {
    const cleanedTokens = normalizeTurkishForAlignment(spokenText)
      .split(' ')
      .filter((t) => t.length >= 3 && !ALIGN_STOP_WORDS.has(t));
    subject = cleanedTokens.slice(0, 3).join(' ');
  }
  if (!subject && prompt) {
    for (const [pattern, mapped] of INTENT_SUBJECT_MAP) {
      pattern.lastIndex = 0;
      if (pattern.test(prompt)) {
        subject = mapped;
        break;
      }
    }
  }

  let action = 'visual scene progression';
  for (const [pattern, mapped] of INTENT_ACTION_RULES) {
    pattern.lastIndex = 0;
    if (pattern.test(spokenText)) {
      action = mapped;
      break;
    }
  }

  let context = '';
  const contextHaystack = `${spokenText} ${prompt ?? ''}`;
  for (const [pattern, mapped] of INTENT_CONTEXT_RULES) {
    pattern.lastIndex = 0;
    if (pattern.test(contextHaystack)) {
      context = mapped;
      break;
    }
  }
  if (!context) {
    context = 'realistic documentary atmospheric environment';
  }

  return {
    subject: subject || 'documentary visual focus',
    action,
    context,
    evidence: extractNumericEvidenceSnippet(spokenText, researchFacts),
  };
}

function isSegmentWordLevelAccurate(seg: SubtitleSegment): boolean {
  const words = seg.words ?? [];
  if (words.length < 2) return false;
  let validCount = 0;
  let prevStart = -1;
  let distinctStarts = 0;
  for (const w of words) {
    if (
      typeof w.startSec === 'number' &&
      typeof w.endSec === 'number' &&
      Number.isFinite(w.startSec) &&
      Number.isFinite(w.endSec) &&
      w.endSec > w.startSec
    ) {
      validCount += 1;
      if (prevStart < 0 || Math.abs(w.startSec - prevStart) > 0.015) {
        distinctStarts += 1;
        prevStart = w.startSec;
      }
    }
  }
  return validCount >= 2 && distinctStarts >= 2;
}

/**
 * Produces dynamic, uncapped `TimedSceneIntent` records aligned to Whisper
 * word timestamps & sentence boundaries (no arbitrary 16-window compression limit),
 * keeping original spoken `sourceStart`/`sourceEnd` separate from editable `timelineStart`/`timelineEnd`.
 */
export function extractTimedSceneIntents(params: {
  subtitles?: SubtitleSegment[];
  speechClips?: SpeechClip[];
  prompt?: string;
  researchFacts?: ResearchFact[];
  targetWindowDurationSec?: number;
  minWindowDurationSec?: number;
}): TimedSceneIntent[] {
  const subtitles = Array.isArray(params.subtitles) ? params.subtitles : [];
  const speechClips = Array.isArray(params.speechClips) ? params.speechClips : [];
  const targetDur = Math.max(3, Math.min(16, params.targetWindowDurationSec ?? 7.5));
  const minDur = Math.max(1.5, Math.min(targetDur, params.minWindowDurationSec ?? 2.4));
  const clipMap = new Map(speechClips.map((c) => [c.id, c]));

  const findOwningClip = (
    clipId: string | undefined,
    timelineMidSec: number
  ): SpeechClip | undefined => {
    if (clipId && clipMap.has(clipId)) return clipMap.get(clipId);
    for (const c of speechClips) {
      const cEnd = c.timelineStartSec + c.durationSec;
      if (timelineMidSec >= c.timelineStartSec - 0.15 && timelineMidSec <= cEnd + 0.15) {
        return c;
      }
    }
    return undefined;
  };

  interface TokenUnit {
    text: string;
    timelineStart: number;
    timelineEnd: number;
    sourceStart: number;
    sourceEnd: number;
    speechClipId?: string;
    precision: 'word' | 'approx';
  }

  const units: TokenUnit[] = [];
  const sortedSubs = [...subtitles].sort((a, b) => a.startSec - b.startSec);

  for (const seg of sortedSubs) {
    const segTextFromWords = (seg.words ?? []).map((w) => w.text).join(' ').replace(/\s+/g, ' ').trim();
    const segText = segTextFromWords || String((seg as { text?: string }).text ?? '').replace(/\s+/g, ' ').trim();
    if (segText.length < 3) continue;
    const segMid = (seg.startSec + seg.endSec) / 2;
    const clip = findOwningClip(seg.clipId, segMid);
    const wordAccurate = isSegmentWordLevelAccurate(seg);

    if (wordAccurate) {
      for (const w of seg.words) {
        const tlS = round3(Math.max(0, Number(w.startSec) || 0));
        const tlE = round3(Math.max(tlS + 0.04, Number(w.endSec) || tlS + 0.25));
        let srcS: number;
        let srcE: number;
        if (
          typeof w.relStartSec === 'number' &&
          typeof w.relEndSec === 'number' &&
          Number.isFinite(w.relStartSec) &&
          Number.isFinite(w.relEndSec)
        ) {
          srcS = round3(Math.max(0, w.relStartSec));
          srcE = round3(Math.max(srcS + 0.04, w.relEndSec));
        } else if (clip) {
          srcS = round3(Math.max(0, clip.sourceStartSec + (tlS - clip.timelineStartSec)));
          srcE = round3(Math.max(srcS + 0.04, clip.sourceStartSec + (tlE - clip.timelineStartSec)));
        } else {
          srcS = tlS;
          srcE = tlE;
        }
        units.push({
          text: w.text,
          timelineStart: tlS,
          timelineEnd: tlE,
          sourceStart: srcS,
          sourceEnd: srcE,
          speechClipId: seg.clipId ?? clip?.id,
          precision: 'word',
        });
      }
    } else {
      const tlS = round3(Math.max(0, Number(seg.startSec) || 0));
      const tlE = round3(Math.max(tlS + 0.2, Number(seg.endSec) || tlS + 2));
      const srcS =
        typeof seg.relStartSec === 'number' && Number.isFinite(seg.relStartSec)
          ? round3(Math.max(0, seg.relStartSec))
          : clip
            ? round3(Math.max(0, clip.sourceStartSec + (tlS - clip.timelineStartSec)))
            : tlS;
      const srcE =
        typeof seg.relEndSec === 'number' && Number.isFinite(seg.relEndSec)
          ? round3(Math.max(srcS + 0.2, seg.relEndSec))
          : clip
            ? round3(Math.max(srcS + 0.2, clip.sourceStartSec + (tlE - clip.timelineStartSec)))
            : tlE;
      units.push({
        text: segText,
        timelineStart: tlS,
        timelineEnd: tlE,
        sourceStart: srcS,
        sourceEnd: srcE,
        speechClipId: seg.clipId ?? clip?.id,
        precision: 'approx',
      });
    }
  }

  const intents: TimedSceneIntent[] = [];
  if (units.length > 0) {
    let bucket: TokenUnit[] = [];
    const flushBucket = () => {
      if (bucket.length === 0) return;
      const first = bucket[0];
      const last = bucket[bucket.length - 1];
      const spokenText = bucket
        .map((u) => u.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (spokenText.length >= 3) {
        const sem = buildIntentSemantics(spokenText, params.prompt, params.researchFacts);
        const allWordPrecision = bucket.every((u) => u.precision === 'word');
        const tlStart = round3(first.timelineStart);
        const tlEnd = round3(Math.max(tlStart + 0.15, last.timelineEnd));
        intents.push({
          id: `intent_${intents.length + 1}`,
          sourceStart: round3(first.sourceStart),
          sourceEnd: round3(Math.max(first.sourceStart + 0.15, last.sourceEnd)),
          timelineStart: tlStart,
          timelineEnd: tlEnd,
          start: tlStart,
          end: tlEnd,
          spokenText,
          subject: sem.subject,
          action: sem.action,
          context: sem.context,
          evidence: sem.evidence,
          timingPrecision: allWordPrecision ? 'word' : 'approx',
          speechClipId: first.speechClipId,
        });
      }
      bucket = [];
    };

    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      const prev = bucket[bucket.length - 1];
      const clipChanged = Boolean(prev && u.speechClipId && prev.speechClipId && u.speechClipId !== prev.speechClipId);
      const longPauseBefore = Boolean(prev && u.timelineStart - prev.timelineEnd >= 0.65);

      if (prev && (clipChanged || longPauseBefore)) {
        const curDur = prev.timelineEnd - bucket[0].timelineStart;
        if (curDur >= minDur || clipChanged) {
          flushBucket();
        }
      }

      bucket.push(u);
      const bucketDur = u.timelineEnd - bucket[0].timelineStart;
      const endsSentence = /[.!?…]+["')»]?$/.test(u.text.trim());
      const nextPause = i + 1 < units.length ? units[i + 1].timelineStart - u.timelineEnd : 0;

      if (
        (endsSentence && bucketDur >= minDur) ||
        (nextPause >= 0.48 && bucketDur >= Math.max(minDur, 3.2)) ||
        bucketDur >= targetDur
      ) {
        flushBucket();
      }
    }
    flushBucket();
    return intents;
  }

  // Fallback when subtitles are unavailable: derive approx windows from speech clips or prompt
  for (const clip of speechClips) {
    const chunkDur = 8;
    const count = Math.max(1, Math.ceil(clip.durationSec / chunkDur));
    const step = clip.durationSec / count;
    for (let i = 0; i < count; i += 1) {
      const srcOffsetS = round3(i * step);
      const srcOffsetE = round3(Math.min(clip.durationSec, (i + 1) * step));
      const srcStart = round3(clip.sourceStartSec + srcOffsetS);
      const srcEnd = round3(clip.sourceStartSec + srcOffsetE);
      const tlStart = round3(clip.timelineStartSec + srcOffsetS);
      const tlEnd = round3(clip.timelineStartSec + srcOffsetE);
      const spokenText = `${clip.name} (${i + 1}/${count})`.trim();
      const sem = buildIntentSemantics(params.prompt || spokenText, params.prompt, params.researchFacts);
      intents.push({
        id: `intent_${intents.length + 1}`,
        sourceStart: srcStart,
        sourceEnd: srcEnd,
        timelineStart: tlStart,
        timelineEnd: tlEnd,
        start: tlStart,
        end: tlEnd,
        spokenText: params.prompt?.trim() || spokenText,
        subject: sem.subject,
        action: sem.action,
        context: sem.context,
        evidence: sem.evidence,
        timingPrecision: 'approx',
        speechClipId: clip.id,
      });
    }
  }

  return intents;
}

/**
 * Re-projects editable `timelineStart`/`timelineEnd` (`start`/`end`) coordinates after
 * clip offsets, trims (`sourceStartSec`/`durationSec`), or dead-silence tightening
 * while leaving immutable spoken `sourceStart`/`sourceEnd` untouched.
 */
export function remapTimedSceneIntentsAfterEdits(params: {
  intents: TimedSceneIntent[];
  prevSpeechClips?: SpeechClip[];
  nextSpeechClips: SpeechClip[];
  updatedSubtitles?: SubtitleSegment[];
}): TimedSceneIntent[] {
  const { intents, prevSpeechClips = [], nextSpeechClips, updatedSubtitles } = params;
  if (!Array.isArray(intents) || intents.length === 0) return [];

  const nextById = new Map(nextSpeechClips.map((c) => [c.id, c]));
  const prevById = new Map(prevSpeechClips.map((c) => [c.id, c]));

  return intents.map((intent) => {
    let targetClip: SpeechClip | undefined = intent.speechClipId
      ? nextById.get(intent.speechClipId)
      : undefined;

    if (!targetClip && nextSpeechClips.length > 0) {
      // Match by source range overlap first, then fallback to previous clip time range
      targetClip =
        nextSpeechClips.find((c) => {
          const clipSrcEnd = c.sourceStartSec + c.durationSec;
          return intent.sourceEnd > c.sourceStartSec && intent.sourceStart < clipSrcEnd;
        }) ?? nextSpeechClips[0];
    }

    if (!targetClip) {
      return { ...intent };
    }

    const clipSrcStart = targetClip.sourceStartSec;
    const clipSrcEnd = targetClip.sourceStartSec + targetClip.durationSec;
    const clampedSrcStart = Math.max(clipSrcStart, Math.min(clipSrcEnd, intent.sourceStart));
    const clampedSrcEnd = Math.max(clampedSrcStart, Math.min(clipSrcEnd, intent.sourceEnd));

    let nextTimelineStart = round3(
      targetClip.timelineStartSec + (clampedSrcStart - clipSrcStart)
    );
    let nextTimelineEnd = round3(
      targetClip.timelineStartSec + (clampedSrcEnd - clipSrcStart)
    );

    // Cross-check if updatedSubtitles carry exact shifted timestamps for overlapping source/words
    if (updatedSubtitles && updatedSubtitles.length > 0) {
      const prevClip = intent.speechClipId ? prevById.get(intent.speechClipId) : undefined;
      if (prevClip) {
        const deltaShift = targetClip.timelineStartSec - prevClip.timelineStartSec;
        const trimShift = targetClip.sourceStartSec - prevClip.sourceStartSec;
        const subMatch = updatedSubtitles.find(
          (s) =>
            (!intent.speechClipId || s.clipId === intent.speechClipId) &&
            typeof s.relStartSec === 'number' &&
            typeof s.relEndSec === 'number' &&
            s.relEndSec > intent.sourceStart &&
            s.relStartSec < intent.sourceEnd
        );
        if (subMatch && deltaShift === 0 && trimShift === 0) {
          nextTimelineStart = round3(Math.max(targetClip.timelineStartSec, subMatch.startSec));
          nextTimelineEnd = round3(
            Math.min(
              targetClip.timelineStartSec + targetClip.durationSec,
              Math.max(nextTimelineStart + 0.1, subMatch.endSec)
            )
          );
        }
      }
    }

    const tlEndSafe = round3(Math.max(nextTimelineStart + 0.05, nextTimelineEnd));
    return {
      ...intent,
      // sourceStart and sourceEnd remain strictly immutable!
      sourceStart: intent.sourceStart,
      sourceEnd: intent.sourceEnd,
      timelineStart: nextTimelineStart,
      timelineEnd: tlEndSafe,
      start: nextTimelineStart,
      end: tlEndSafe,
    };
  });
}
