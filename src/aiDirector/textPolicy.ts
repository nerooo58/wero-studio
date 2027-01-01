import { StockMediaAttribution } from '../types';

export type OverlayTextKind = 'title' | 'subtitle' | 'card';

export interface FormatOverlayTextOptions {
  kind: OverlayTextKind;
  maxWords?: number;
  maxChars?: number;
  uppercaseTr?: boolean;
  /** Preserve ellipsis if text had to be shortened mid-thought. Default: false. */
  ellipsisOnTrim?: boolean;
}

export interface TrimBoundaryOptions {
  maxChars?: number;
  maxWords?: number;
  kind?: OverlayTextKind;
  ellipsisOnTrim?: boolean;
}

const TRAILING_CLAUSE_DELIM_RE = /[,;:\-–—]+$/;
const TR_WORD_TOKEN_RE = /[\p{L}\p{N}]+/gu;
export const OVERLAY_WORD_BOUNDARY_MIN_RATIO = 0.35;

/**
 * Single Turkish-safe uppercase helper preserving İ/I, Ş, Ğ, Ü, Ö, Ç.
 */
export function toUpperTr(text: string): string {
  return (text || '').toLocaleUpperCase('tr-TR');
}

/**
 * Normalizes whitespace while preserving Turkish smart quotes (“ ”, ‘ ’) and ellipsis (…).
 */
export function normalizeOverlayWhitespace(text: string): string {
  return (text || '')
    .replace(/\r\n/g, ' ')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/\n+/g, ' ')
    .trim();
}

/**
 * Pure boundary trimmer (step 1 of TextPolicy): cuts strictly on sentence, clause, or
 * whole-word boundaries — never mid-word and never blindly stripping terminal periods.
 */
export function trimToCleanBoundary(
  rawText: string,
  options: TrimBoundaryOptions = {}
): { text: string; trimmed: boolean } {
  const normalized = normalizeOverlayWhitespace(rawText);
  if (!normalized) return { text: '', trimmed: false };

  let current = normalized;
  let trimmed = false;

  // 1) Enforce maxWords first while keeping whole words intact
  if (typeof options.maxWords === 'number' && options.maxWords > 0) {
    const words = current.split(' ').filter(Boolean);
    if (words.length > options.maxWords) {
      // If a clause/sentence end exists within the word budget, prefer stopping there
      const candidateWords = words.slice(0, options.maxWords);
      let sentenceEndIdx = -1;
      for (let i = candidateWords.length - 1; i >= Math.max(0, Math.floor(options.maxWords * 0.5)); i -= 1) {
        if (/[.!?…]$/.test(candidateWords[i])) {
          sentenceEndIdx = i;
          break;
        }
      }
      current =
        sentenceEndIdx >= 0
          ? candidateWords.slice(0, sentenceEndIdx + 1).join(' ')
          : candidateWords.join(' ');
      trimmed = true;
    }
  }

  // 2) Enforce maxChars on sentence/clause/word boundaries
  if (typeof options.maxChars === 'number' && options.maxChars > 0 && current.length > options.maxChars) {
    const maxChars = Math.max(1, Math.floor(options.maxChars));
    const slice = current.slice(0, maxChars);

    // Prefer a complete sentence boundary inside the latter half of the slice
    let bestBoundary = -1;
    for (let i = slice.length - 1; i >= Math.floor(maxChars * 0.5); i -= 1) {
      const ch = slice[i];
      if (ch === '.' || ch === '!' || ch === '?' || ch === '…') {
        bestBoundary = i + 1;
        break;
      }
    }

    if (bestBoundary > 0) {
      current = slice.slice(0, bestBoundary).trim();
    } else {
      // Otherwise prefer a clause boundary (, ; : —) if comfortably inside budget
      let clauseBoundary = -1;
      for (let i = slice.length - 1; i >= Math.floor(maxChars * 0.55); i -= 1) {
        const ch = slice[i];
        if (ch === ',' || ch === ';' || ch === ':' || ch === '–' || ch === '—') {
          clauseBoundary = i;
          break;
        }
      }
      if (clauseBoundary > 0) {
        current = slice.slice(0, clauseBoundary).trim();
      } else {
        const lastSpace = slice.lastIndexOf(' ');
        const minWordBoundary = Math.floor(maxChars * OVERLAY_WORD_BOUNDARY_MIN_RATIO);
        if (lastSpace > 0 && lastSpace >= minWordBoundary) {
          current = slice.slice(0, lastSpace).trim();
        } else if (lastSpace > 0) {
          // Even below the preferred ratio, preserve whole-word integrity over cutting mid-word
          current = slice.slice(0, lastSpace).trim();
        } else {
          // Single unbroken word longer than maxChars: keep slice prefix cleanly
          current = slice.trim();
        }
      }
    }
    trimmed = true;
  }

  return { text: current, trimmed };
}

/**
 * Pure punctuation formatter (step 2 of TextPolicy):
 * - Always strips dangling clause connectors (`, ; : - – —`).
 * - `kind === 'title'`: removes trailing period (`.`), preserves `?` / `!` / `…` and Turkish quotes.
 * - `kind === 'subtitle' | 'card'`: preserves sentence-ending punctuation (`.`, `?`, `!`, `…`).
 */
export function applyOverlayPunctuationPolicy(
  rawText: string,
  kind: OverlayTextKind,
  opts?: { trimmed?: boolean; ellipsisOnTrim?: boolean; uppercaseTr?: boolean }
): string {
  let out = normalizeOverlayWhitespace(rawText);
  if (!out) return '';

  // Remove only dangling incomplete clause punctuation (NEVER erase terminal . ? ! here)
  out = out.replace(TRAILING_CLAUSE_DELIM_RE, '').trim();

  // Preserve closing quotes while checking punctuation immediately before them
  const endsWithSmartQuote = out.endsWith('”') || out.endsWith('’');
  const trailingQuote = endsWithSmartQuote ? out.slice(-1) : '';
  const body = trailingQuote ? out.slice(0, -1).trimEnd() : out;

  let formattedBody = body.replace(TRAILING_CLAUSE_DELIM_RE, '').trimEnd();

  if (kind === 'title') {
    // Strip trailing single periods on titles (preserve ellipsis … and ? / !)
    if (formattedBody.endsWith('.') && !formattedBody.endsWith('...')) {
      formattedBody = formattedBody.replace(/\.+$/g, '').trimEnd();
    }
    if (opts?.trimmed && opts?.ellipsisOnTrim && !/[!?…]$/.test(formattedBody)) {
      formattedBody = `${formattedBody}…`;
    }
  } else {
    // subtitle | card: strictly keep sentence-ending punctuation (. ? ! …)
    if (opts?.trimmed && opts?.ellipsisOnTrim && !/[.!?…]$/.test(formattedBody)) {
      formattedBody = `${formattedBody}…`;
    }
  }

  out = `${formattedBody}${trailingQuote}`.trim();
  if (opts?.uppercaseTr) {
    out = toUpperTr(out);
  }
  return out;
}

/**
 * Single authoritative TextPolicy entry point for overlay text formatting & trimming.
 * Strictly separates boundary trimming from kind-aware punctuation formatting.
 */
export function formatOverlayText(
  text: string,
  options: FormatOverlayTextOptions
): string {
  if (!text) return '';
  const { text: cutText, trimmed } = trimToCleanBoundary(text, {
    maxWords: options.maxWords,
    maxChars: options.maxChars,
    kind: options.kind,
    ellipsisOnTrim: options.ellipsisOnTrim,
  });
  return applyOverlayPunctuationPolicy(cutText, options.kind, {
    trimmed,
    ellipsisOnTrim: options.ellipsisOnTrim,
    uppercaseTr: options.uppercaseTr,
  });
}

/**
 * Single authoritative display-text compaction helper backed by TextPolicy.
 * Clamps length cleanly on sentence/clause/word boundaries and applies kind-aware punctuation.
 */
export function compactDisplayText(
  text: string,
  maxChars: number,
  kind: OverlayTextKind = 'card'
): string {
  return formatOverlayText(text, { kind, maxChars });
}

function extractOverlapTokens(text: string): string[] {
  const matches = (text || '').toLocaleLowerCase('tr-TR').match(TR_WORD_TOKEN_RE) ?? [];
  return matches.filter((tok) => tok.length >= 3);
}

/**
 * Detects whether a visible overlay/card text substantially copies stock provider
 * metadata (`description`, `tags`, `matchedQuery`, `name`) so it can be blocked from export.
 */
export function computeStockMetadataOverlap(
  candidateText: string,
  stockTexts: string[]
): number {
  const candTokens = extractOverlapTokens(candidateText);
  if (candTokens.length === 0) return 0;

  const candLower = normalizeOverlayWhitespace(candidateText).toLocaleLowerCase('tr-TR');
  let bestOverlap = 0;

  for (const rawStock of stockTexts) {
    const stockNorm = normalizeOverlayWhitespace(rawStock).toLocaleLowerCase('tr-TR');
    if (!stockNorm || stockNorm.length < 3) continue;
    if (candLower === stockNorm) return 1;
    if (candLower.length >= 8 && stockNorm.includes(candLower)) return 0.95;

    const stockTokenSet = new Set(extractOverlapTokens(stockNorm));
    if (stockTokenSet.size === 0) continue;
    let shared = 0;
    for (const tok of candTokens) {
      if (stockTokenSet.has(tok)) shared += 1;
    }
    const ratio = shared / candTokens.length;
    if (ratio > bestOverlap) bestOverlap = ratio;
  }

  return bestOverlap;
}

export function collectStockMetadataStrings(
  item: { name?: string; isTemporaryStock?: boolean; stockAttribution?: StockMediaAttribution } | undefined
): string[] {
  if (!item?.isTemporaryStock) return [];
  const out: string[] = [];
  if (item.name?.trim()) {
    const base = item.name.replace(/\.[a-zA-Z0-9]{2,5}$/, '').replace(/[_-]+/g, ' ').trim();
    if (base) out.push(base);
  }
  const attr = item.stockAttribution;
  if (attr?.description?.trim()) out.push(attr.description.trim());
  if (attr?.matchedQuery?.trim()) out.push(attr.matchedQuery.trim());
  if (Array.isArray(attr?.tags) && attr.tags.length > 0) {
    out.push(attr.tags.join(' '));
    for (const tag of attr.tags) {
      if (tag?.trim()) out.push(tag.trim());
    }
  }
  return out;
}

export function isStockProviderTextLeak(
  candidateText: string,
  stockMetadataStrings: string[],
  threshold = 0.72
): boolean {
  if (!candidateText?.trim() || stockMetadataStrings.length === 0) return false;
  return computeStockMetadataOverlap(candidateText, stockMetadataStrings) >= threshold;
}

/**
 * Checks whether a numeric/series label like "Bölüm 07", "Adım 2", or "1/3" is actually
 * grounded in the verified source text before allowing it to appear on screen.
 */
export function hasGroundedNumericSeriesSignal(
  label: string,
  sourceText: string
): boolean {
  const trimmed = (label || '').trim();
  if (!trimmed) return true;
  const hasSlashRatio = /\b\d+\s*\/\s*\d+\b/.test(trimmed);
  const looksLikeSeriesOrCount =
    hasSlashRatio ||
    /\b(?:bölüm|bolum|part|episode|ep|adım|adim|step|sayı|sayi|issue|seviye|level)\b/i.test(
      trimmed
    );
  if (!looksLikeSeriesOrCount) return true;
  const nums = trimmed.match(/\d+/g) ?? [];
  if (nums.length === 0) return true;
  const srcLower = (sourceText || '').toLocaleLowerCase('tr-TR');
  if (!srcLower) return false;
  return nums.every((rawNum) => {
    const numVal = String(Number(rawNum));
    return new RegExp(`(?<!\\d)0*${numVal}(?!\\d)`).test(srcLower);
  });
}
