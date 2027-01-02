import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Search,
  X,
  ZoomIn,
} from 'lucide-react';

export type DynamicPanelContentType =
  | 'table'
  | 'list'
  | 'markdown'
  | 'html'
  | 'chart'
  | 'gallery'
  | 'image'
  | 'code'
  | 'sources';

const CHART_COLORS = [
  '#F59E0B',
  '#38BDF8',
  '#10B981',
  '#FBBF24',
  '#818CF8',
  '#FB7185',
  '#2DD4BF',
  '#F97316',
];

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  try {
    return JSON.stringify(val);
  } catch {
    return String(val);
  }
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function isSafeImageSrc(raw: string): boolean {
  const trimmed = raw.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(trimmed)) {
    return true;
  }
  return isSafeExternalUrl(trimmed);
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.focus();
    el.select();
    const ok = document.execCommand('copy');
    el.remove();
    return ok;
  } catch {
    return false;
  }
}

export function serializePanelContentForCopy(
  contentType: DynamicPanelContentType,
  data: unknown
): string {
  if (typeof data === 'string') return data;
  if (contentType === 'code' && data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (typeof rec.code === 'string') return rec.code;
  }
  if (contentType === 'markdown' && data && typeof data === 'object') {
    const rec = data as Record<string, unknown>;
    if (typeof rec.markdown === 'string') return rec.markdown;
    if (typeof rec.text === 'string') return rec.text;
    if (typeof rec.content === 'string') return rec.content;
  }
  if (contentType === 'table') {
    const t = normalizeTableData(data);
    return [t.headers.join('\t'), ...t.rows.map((r) => r.join('\t'))].join('\n');
  }
  if (contentType === 'list') {
    const items = normalizeListData(data);
    return items
      .map((it) => `${it.done ? '[x]' : '[ ]'} ${it.title}${it.detail ? ` — ${it.detail}` : ''}`)
      .join('\n');
  }
  if (contentType === 'sources') {
    const src = normalizeSourcesData(data);
    return src
      .map((s) => `${s.title}${s.source ? ` (${s.source})` : ''}${s.url ? `\n${s.url}` : ''}`)
      .join('\n\n');
  }
  try {
    return JSON.stringify(data, null, 2);
  } catch {
    return String(data ?? '');
  }
}

/* ============================================================================
 * 1) MARKDOWN RENDERER (headings, bold/italic, checklists, quotes, copyable code)
 * ============================================================================ */

function normalizeMarkdownText(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.markdown === 'string') return obj.markdown;
    if (typeof obj.text === 'string') return obj.text;
    if (typeof obj.content === 'string') return obj.content;
    try {
      return '```json\n' + JSON.stringify(raw, null, 2) + '\n```';
    } catch {
      return String(raw);
    }
  }
  return String(raw ?? '');
}

function renderInlineMarkdown(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(text);
  let partIdx = 0;

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${partIdx}`} className="font-semibold text-[#FEF3C7]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${partIdx}`}
          className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.1] font-mono text-[11px] text-[#FBBF24]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={`${keyPrefix}-i-${partIdx}`} className="italic text-[#E2E8F0]">
          {token.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + token.length;
    partIdx += 1;
    match = regex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function CopyableCodeSnippet({ code, language }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    void copyTextSafe(code).then((ok) => {
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }
    });
  };
  return (
    <div className="my-2 overflow-hidden rounded-xl border border-white/[0.09] bg-[#050609]">
      <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.025] px-3 py-1.5">
        <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#94A3B8]">
          {language || 'kod'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-medium text-[#CBD5E1] hover:bg-white/[0.08] hover:text-[#FEF3C7] cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
        </button>
      </div>
      <pre className="selectable-text overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed text-[#E2E8F0]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function PanelMarkdownView({ data }: { data: unknown }) {
  const content = useMemo(() => normalizeMarkdownText(data), [data]);
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});

  const toggleCheck = (key: string, defaultChecked: boolean) => {
    setCheckedMap((prev) => ({
      ...prev,
      [key]: !(prev[key] ?? defaultChecked),
    }));
  };

  const lines = useMemo(() => content.replace(/\r\n/g, '\n').split('\n'), [content]);

  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(<CopyableCodeSnippet key={`cb-${i}`} language={lang} code={codeLines.join('\n')} />);
      continue;
    }

    if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-white/[0.09]" />);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h4 key={`h3-${i}`} className="mt-3 mb-1 text-[13px] font-semibold text-[#FEF3C7]">
          {renderInlineMarkdown(trimmed.slice(4), `h3-${i}`)}
        </h4>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h3 key={`h2-${i}`} className="mt-3.5 mb-1.5 text-sm font-semibold text-[#FEF3C7]">
          {renderInlineMarkdown(trimmed.slice(3), `h2-${i}`)}
        </h3>
      );
      i += 1;
      continue;
    }
    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h2
          key={`h1-${i}`}
          className="mt-1.5 mb-2 pb-1.5 border-b border-white/[0.07] text-[15px] font-semibold tracking-wide text-[#F8FAFC]"
        >
          {renderInlineMarkdown(trimmed.slice(2), `h1-${i}`)}
        </h2>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2 rounded-r-xl border-l-2 border-[#F59E0B]/70 bg-[#F59E0B]/[0.05] px-3 py-2 text-xs italic text-[#E2E8F0] leading-relaxed"
        >
          {renderInlineMarkdown(quoteLines.join(' '), `bq-${i}`)}
        </blockquote>
      );
      continue;
    }

    if (/^[-*•]\s+\[([ xX])\]\s+/.test(trimmed)) {
      const tasks: Array<{ key: string; text: string; initialDone: boolean }> = [];
      while (i < lines.length && /^[-*•]\s+\[([ xX])\]\s+/.test(lines[i].trim())) {
        const m = lines[i].trim().match(/^[-*•]\s+\[([ xX])\]\s+(.*)$/);
        if (m) {
          tasks.push({ key: `chk-${i}`, text: m[2], initialDone: m[1].toLowerCase() === 'x' });
        }
        i += 1;
      }
      blocks.push(
        <ul key={`chk-list-${i}`} className="my-1.5 space-y-1.5">
          {tasks.map((t) => {
            const done = checkedMap[t.key] ?? t.initialDone;
            return (
              <li key={t.key}>
                <button
                  type="button"
                  onClick={() => toggleCheck(t.key, t.initialDone)}
                  className="w-full text-left flex items-start gap-2.5 rounded-lg px-2 py-1 hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <span
                    className={`mt-0.5 h-4 w-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                      done
                        ? 'bg-[#10B981]/20 border-[#10B981]/60 text-[#6EE7B7]'
                        : 'bg-white/[0.03] border-white/[0.2] text-transparent'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  <span
                    className={`text-[12.5px] leading-relaxed ${
                      done ? 'text-[#94A3B8] line-through' : 'text-[#E2E8F0]'
                    }`}
                  >
                    {renderInlineMarkdown(t.text, t.key)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      );
      continue;
    }

    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (
        i < lines.length &&
        /^[-*•]\s+/.test(lines[i].trim()) &&
        !/^[-*•]\s+\[([ xX])\]\s+/.test(lines[i].trim())
      ) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1.5 space-y-1 pl-4 list-disc marker:text-[#F59E0B]">
          {items.map((it, idx) => (
            <li key={`li-${i}-${idx}`} className="text-[12.5px] leading-relaxed text-[#CBD5E1]">
              {renderInlineMarkdown(it, `li-${i}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-1.5 space-y-1 pl-4 list-decimal marker:text-[#F59E0B]">
          {items.map((it, idx) => (
            <li key={`oli-${i}-${idx}`} className="text-[12.5px] leading-relaxed text-[#CBD5E1]">
              {renderInlineMarkdown(it, `oli-${i}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="my-1.5 text-[12.5px] leading-relaxed text-[#CBD5E1]">
        {renderInlineMarkdown(trimmed, `p-${i}`)}
      </p>
    );
    i += 1;
  }

  return <div className="selectable-text space-y-0.5">{blocks}</div>;
}

/* ============================================================================
 * 2) TABLE RENDERER (live search filter, sortable columns, zebra rows)
 * ============================================================================ */

function normalizeTableData(raw: unknown): { headers: string[]; rows: string[][] } {
  let source: unknown = raw;
  if (typeof source === 'string') {
    const rawStr = source;
    try {
      source = JSON.parse(rawStr);
    } catch {
      return {
        headers: ['Veri'],
        rows: rawStr
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((line) => [line]),
      };
    }
  }

  if (Array.isArray(source)) {
    if (source.length === 0) return { headers: ['Boş'], rows: [] };
    if (Array.isArray(source[0])) {
      const firstRow = source[0] as unknown[];
      const headers = firstRow.map((cell, i) => String(cell ?? `Sütun ${i + 1}`));
      const rows = source.slice(1).map((r) =>
        Array.isArray(r) ? headers.map((_, idx) => formatCellValue(r[idx])) : [formatCellValue(r)]
      );
      return { headers, rows };
    }
    if (typeof source[0] === 'object' && source[0] !== null) {
      const keySet = new Set<string>();
      for (const item of source) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          for (const key of Object.keys(item as Record<string, unknown>)) {
            keySet.add(key);
          }
        }
      }
      const headers = Array.from(keySet);
      const rows = source.map((item) => {
        const record =
          item && typeof item === 'object' && !Array.isArray(item)
            ? (item as Record<string, unknown>)
            : {};
        return headers.map((h) => formatCellValue(record[h]));
      });
      return { headers, rows };
    }
    return {
      headers: ['Değer'],
      rows: source.map((item) => [formatCellValue(item)]),
    };
  }

  if (source && typeof source === 'object') {
    const obj = source as Record<string, unknown>;
    const rawHeaders = Array.isArray(obj.headers)
      ? obj.headers
      : Array.isArray(obj.columns)
        ? obj.columns
        : null;
    const rawRows = Array.isArray(obj.rows) ? obj.rows : null;

    if (rawRows) {
      if (rawHeaders && rawHeaders.length > 0) {
        const headers = rawHeaders.map((h, i) => String(h ?? `Sütun ${i + 1}`));
        const rows = rawRows.map((row) => {
          if (Array.isArray(row)) {
            return headers.map((_, idx) => formatCellValue(row[idx]));
          }
          if (row && typeof row === 'object') {
            const rec = row as Record<string, unknown>;
            return headers.map((h) => formatCellValue(rec[h]));
          }
          return [formatCellValue(row)];
        });
        return { headers, rows };
      }
      return normalizeTableData(rawRows);
    }

    const entries = Object.entries(obj);
    return {
      headers: ['Alan', 'Değer'],
      rows: entries.map(([k, v]) => [k, formatCellValue(v)]),
    };
  }

  return {
    headers: ['Bilgi'],
    rows: [[formatCellValue(source)]],
  };
}

export function PanelTableView({ data }: { data: unknown }) {
  const tableData = useMemo(() => normalizeTableData(data), [data]);
  const [query, setQuery] = useState('');
  const [sortCol, setSortCol] = useState<number | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const handleSort = (idx: number) => {
    if (sortCol === idx) {
      if (sortDir === 'asc') {
        setSortDir('desc');
      } else {
        setSortCol(null);
      }
    } else {
      setSortCol(idx);
      setSortDir('asc');
    }
  };

  const processedRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    let rows = q
      ? tableData.rows.filter((r) => r.some((cell) => cell.toLocaleLowerCase('tr-TR').includes(q)))
      : [...tableData.rows];

    if (sortCol !== null) {
      rows = [...rows].sort((a, b) => {
        const av = a[sortCol] ?? '';
        const bv = b[sortCol] ?? '';
        const an = Number(av.replace(',', '.').replace(/[^\d.-]/g, ''));
        const bn = Number(bv.replace(',', '.').replace(/[^\d.-]/g, ''));
        let cmp = 0;
        if (av !== '' && bv !== '' && Number.isFinite(an) && Number.isFinite(bn)) {
          cmp = an - bn;
        } else {
          cmp = av.localeCompare(bv, 'tr-TR', { numeric: true, sensitivity: 'base' });
        }
        return sortDir === 'asc' ? cmp : -cmp;
      });
    }
    return rows;
  }, [query, sortCol, sortDir, tableData.rows]);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748B]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tabloda ara..."
            aria-label="Tabloda ara"
            className="selectable-text w-full h-8 rounded-xl bg-[#050609]/80 border border-white/[0.09] focus:border-[#F59E0B]/50 pl-8 pr-7 text-[11.5px] text-[#F8FAFC] placeholder-[#64748B] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Aramayı temizle"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#F8FAFC] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <span className="shrink-0 px-2 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] font-mono text-[10px] text-[#94A3B8]">
          {processedRows.length}/{tableData.rows.length}
        </span>
      </div>

      <div className="selectable-text overflow-x-auto rounded-xl border border-white/[0.08] bg-[#050609]/70">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-white/[0.09] bg-[#F59E0B]/[0.08]">
              {tableData.headers.map((header, idx) => {
                const isSorted = sortCol === idx;
                return (
                  <th key={`${header}-${idx}`} className="whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => handleSort(idx)}
                      className="w-full px-3 py-2 flex items-center gap-1.5 font-medium text-[#FEF3C7] hover:bg-[#F59E0B]/[0.08] transition-colors cursor-pointer"
                    >
                      <span>{header}</span>
                      {isSorted ? (
                        sortDir === 'asc' ? (
                          <ArrowUp className="w-3 h-3 text-[#F59E0B]" />
                        ) : (
                          <ArrowDown className="w-3 h-3 text-[#F59E0B]" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 text-[#94A3B8]/55" />
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {processedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={Math.max(1, tableData.headers.length)}
                  className="px-3 py-5 text-center text-[#64748B]"
                >
                  Eşleşen kayıt bulunamadı.
                </td>
              </tr>
            ) : (
              processedRows.map((row, rowIdx) => (
                <tr
                  key={rowIdx}
                  className="border-b border-white/[0.05] last:border-b-0 even:bg-white/[0.025] hover:bg-[#F59E0B]/[0.05] transition-colors"
                >
                  {row.map((cell, cellIdx) => (
                    <td key={cellIdx} className="px-3 py-2 text-[#CBD5E1] align-top">
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3) INTERACTIVE LIST RENDERER
 * ============================================================================ */

interface NormalizedListItem {
  title: string;
  detail?: string;
  badge?: string;
  done?: boolean;
}

function normalizeListData(raw: unknown): NormalizedListItem[] {
  let source: unknown = raw;
  if (typeof source === 'string') {
    const rawStr = source;
    try {
      source = JSON.parse(rawStr);
    } catch {
      return rawStr
        .split('\n')
        .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter(Boolean)
        .map((line) => ({ title: line }));
    }
  }

  if (source && typeof source === 'object' && !Array.isArray(source)) {
    const obj = source as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      source = obj.items;
    } else {
      return Object.entries(obj).map(([k, v]) => ({
        title: k,
        detail: formatCellValue(v),
      }));
    }
  }

  if (!Array.isArray(source)) {
    return [{ title: formatCellValue(source) }];
  }

  return source.map((item) => {
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      return { title: String(item) };
    }
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const rec = item as Record<string, unknown>;
      const title = String(rec.title ?? rec.label ?? rec.name ?? rec.text ?? formatCellValue(rec));
      const detailRaw = rec.detail ?? rec.subtitle ?? rec.description ?? rec.value;
      const badgeRaw = rec.badge ?? rec.status ?? rec.tag;
      return {
        title,
        detail: detailRaw !== undefined && detailRaw !== null ? formatCellValue(detailRaw) : undefined,
        badge: badgeRaw !== undefined && badgeRaw !== null ? formatCellValue(badgeRaw) : undefined,
        done: Boolean(rec.done ?? rec.checked ?? rec.completed),
      };
    }
    return { title: formatCellValue(item) };
  });
}

export function PanelListView({ data }: { data: unknown }) {
  const listData = useMemo(() => normalizeListData(data), [data]);
  const [checkedMap, setCheckedMap] = useState<Record<number, boolean>>({});

  return (
    <ul className="selectable-text space-y-2">
      {listData.map((item, idx) => {
        const done = checkedMap[idx] ?? Boolean(item.done);
        return (
          <li key={`${item.title}-${idx}`}>
            <button
              type="button"
              onClick={() => setCheckedMap((prev) => ({ ...prev, [idx]: !done }))}
              className="w-full text-left rounded-xl bg-[#050609]/70 hover:bg-white/[0.04] border border-white/[0.07] hover:border-[#F59E0B]/28 px-3 py-2.5 flex items-start justify-between gap-2.5 transition-all cursor-pointer"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  className={`mt-0.5 h-4 w-4 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                    done
                      ? 'bg-[#10B981]/20 border-[#10B981]/60 text-[#6EE7B7]'
                      : 'bg-white/[0.03] border-[#F59E0B]/40 text-transparent'
                  }`}
                >
                  <Check className="w-2.5 h-2.5 stroke-[3]" />
                </span>
                <div className="min-w-0">
                  <div
                    className={`text-xs font-medium ${
                      done ? 'text-[#94A3B8] line-through' : 'text-[#F8FAFC]'
                    }`}
                  >
                    {item.title}
                  </div>
                  {item.detail && (
                    <div className="mt-0.5 text-[11px] text-[#94A3B8] leading-snug">
                      {item.detail}
                    </div>
                  )}
                </div>
              </div>
              {item.badge && (
                <span className="px-2 py-0.5 rounded-md bg-[#F59E0B]/12 border border-[#F59E0B]/28 text-[10px] font-medium text-[#FEF3C7] shrink-0">
                  {item.badge}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/* ============================================================================
 * 4) LIGHTWEIGHT SVG CHART RENDERER (bar / line / donut)
 * ============================================================================ */

interface NormalizedChartData {
  chartType: 'bar' | 'line' | 'donut';
  unit?: string;
  points: Array<{ label: string; value: number; color: string }>;
}

function normalizeChartData(raw: unknown): NormalizedChartData {
  let source: unknown = raw;
  if (typeof source === 'string') {
    const rawStr = source;
    try {
      source = JSON.parse(rawStr);
    } catch {
      return { chartType: 'bar', points: [] };
    }
  }

  let chartType: 'bar' | 'line' | 'donut' = 'bar';
  let unit: string | undefined;
  const points: Array<{ label: string; value: number; color: string }> = [];

  if (source && typeof source === 'object' && !Array.isArray(source)) {
    const obj = source as Record<string, unknown>;
    const rawType = String(obj.chartType ?? obj.type ?? obj.kind ?? 'bar').toLowerCase();
    if (rawType.includes('line') || rawType.includes('çizgi')) chartType = 'line';
    else if (rawType.includes('donut') || rawType.includes('ring') || rawType.includes('pie') || rawType.includes('halka')) {
      chartType = 'donut';
    }
    if (typeof obj.unit === 'string' && obj.unit.trim()) unit = obj.unit.trim();

    if (Array.isArray(obj.labels) && Array.isArray(obj.values)) {
      obj.labels.forEach((lbl, idx) => {
        const val = Number(obj.values ? (obj.values as unknown[])[idx] : 0);
        points.push({
          label: String(lbl ?? `#${idx + 1}`),
          value: Number.isFinite(val) ? val : 0,
          color: CHART_COLORS[idx % CHART_COLORS.length],
        });
      });
    } else if (Array.isArray(obj.items) || Array.isArray(obj.data) || Array.isArray(obj.series)) {
      const list = (obj.items ?? obj.data ?? obj.series) as unknown[];
      list.forEach((it, idx) => {
        if (it && typeof it === 'object') {
          const rec = it as Record<string, unknown>;
          const val = Number(rec.value ?? rec.y ?? rec.count ?? rec.amount ?? 0);
          points.push({
            label: String(rec.label ?? rec.name ?? rec.x ?? `#${idx + 1}`),
            value: Number.isFinite(val) ? val : 0,
            color:
              typeof rec.color === 'string' && rec.color.trim()
                ? rec.color.trim()
                : CHART_COLORS[idx % CHART_COLORS.length],
          });
        }
      });
    } else {
      Object.entries(obj).forEach(([k, v], idx) => {
        const num = Number(v);
        if (Number.isFinite(num)) {
          points.push({
            label: k,
            value: num,
            color: CHART_COLORS[idx % CHART_COLORS.length],
          });
        }
      });
    }
  } else if (Array.isArray(source)) {
    source.forEach((it, idx) => {
      if (it && typeof it === 'object') {
        const rec = it as Record<string, unknown>;
        const val = Number(rec.value ?? rec.y ?? rec.count ?? 0);
        points.push({
          label: String(rec.label ?? rec.name ?? `#${idx + 1}`),
          value: Number.isFinite(val) ? val : 0,
          color: CHART_COLORS[idx % CHART_COLORS.length],
        });
      }
    });
  }

  return { chartType, unit, points };
}

export function PanelChartView({ data }: { data: unknown }) {
  const chart = useMemo(() => normalizeChartData(data), [data]);
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  if (chart.points.length === 0) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#050609]/70 p-6 text-center text-xs text-[#64748B]">
        Grafik verisi bulunamadı.
      </div>
    );
  }

  const maxVal = Math.max(1, ...chart.points.map((p) => Math.max(0, p.value)));
  const totalVal = chart.points.reduce((acc, p) => acc + Math.max(0, p.value), 0) || 1;
  const activePoint = activeIdx !== null ? chart.points[activeIdx] : null;
  const fmt = (v: number) => `${v.toLocaleString('tr-TR')}${chart.unit ? ` ${chart.unit}` : ''}`;

  return (
    <div className="space-y-3">
      {/* Compact active value readout */}
      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#050609]/70 border border-white/[0.07] px-3 py-2 text-xs">
        <span className="text-[#94A3B8] truncate">
          {activePoint ? activePoint.label : 'Bir noktaya veya sütuna dokunun'}
        </span>
        <span className="font-mono font-semibold text-[#FEF3C7] shrink-0">
          {activePoint ? fmt(activePoint.value) : `Toplam: ${fmt(totalVal)}`}
        </span>
      </div>

      {chart.chartType === 'bar' && (
        <div className="rounded-xl bg-[#050609]/75 border border-white/[0.07] p-3">
          <svg viewBox="0 0 360 190" className="w-full h-44" role="img" aria-label="Çubuk grafik">
            {[0.25, 0.5, 0.75, 1].map((t) => {
              const y = 152 - t * 124;
              return (
                <line
                  key={t}
                  x1="12"
                  y1={y}
                  x2="348"
                  y2={y}
                  stroke="rgba(255,255,255,0.06)"
                  strokeDasharray="3 4"
                />
              );
            })}
            {chart.points.map((p, idx) => {
              const slot = 324 / chart.points.length;
              const barW = Math.min(44, Math.max(12, slot * 0.62));
              const x = 18 + idx * slot + (slot - barW) / 2;
              const h = Math.max(4, (Math.max(0, p.value) / maxVal) * 124);
              const y = 152 - h;
              const selected = activeIdx === idx;
              return (
                <g
                  key={`${p.label}-${idx}`}
                  onPointerEnter={() => setActiveIdx(idx)}
                  onClick={() => setActiveIdx(idx)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={h}
                    rx={5}
                    fill={p.color}
                    fillOpacity={selected || activeIdx === null ? 0.92 : 0.4}
                  />
                  <text
                    x={x + barW / 2}
                    y={y - 5}
                    textAnchor="middle"
                    fontSize="9"
                    fill="#FEF3C7"
                    opacity={selected ? 1 : 0.75}
                  >
                    {p.value}
                  </text>
                  <text
                    x={x + barW / 2}
                    y={170}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill={selected ? '#F8FAFC' : '#94A3B8'}
                  >
                    {p.label.length > 8 ? `${p.label.slice(0, 7)}…` : p.label}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}

      {chart.chartType === 'line' && (
        <div className="rounded-xl bg-[#050609]/75 border border-white/[0.07] p-3">
          {(() => {
            const coords = chart.points.map((p, idx) => {
              const step = chart.points.length > 1 ? 316 / (chart.points.length - 1) : 0;
              const x = chart.points.length > 1 ? 22 + idx * step : 180;
              const y = 150 - (Math.max(0, p.value) / maxVal) * 122;
              return { x, y, ...p };
            });
            const pathD = coords.map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
            const areaD = `${pathD} L ${coords[coords.length - 1].x} 150 L ${coords[0].x} 150 Z`;
            return (
              <svg viewBox="0 0 360 190" className="w-full h-44" role="img" aria-label="Çizgi grafik">
                <defs>
                  <linearGradient id="pedro-line-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#F59E0B" stopOpacity="0.32" />
                    <stop offset="100%" stopColor="#F59E0B" stopOpacity="0" />
                  </linearGradient>
                </defs>
                {[0.25, 0.5, 0.75, 1].map((t) => {
                  const y = 150 - t * 122;
                  return (
                    <line
                      key={t}
                      x1="12"
                      y1={y}
                      x2="348"
                      y2={y}
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray="3 4"
                    />
                  );
                })}
                <path d={areaD} fill="url(#pedro-line-grad)" />
                <path
                  d={pathD}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {coords.map((c, idx) => {
                  const selected = activeIdx === idx;
                  return (
                    <g
                      key={`${c.label}-${idx}`}
                      onPointerEnter={() => setActiveIdx(idx)}
                      onClick={() => setActiveIdx(idx)}
                      className="cursor-pointer"
                    >
                      <circle cx={c.x} cy={c.y} r={selected ? 6.5 : 4.5} fill="#050609" stroke={c.color} strokeWidth="2.4" />
                      <text
                        x={c.x}
                        y={170}
                        textAnchor="middle"
                        fontSize="9.5"
                        fill={selected ? '#F8FAFC' : '#94A3B8'}
                      >
                        {c.label.length > 8 ? `${c.label.slice(0, 7)}…` : c.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            );
          })()}
        </div>
      )}

      {chart.chartType === 'donut' && (
        <div className="rounded-xl bg-[#050609]/75 border border-white/[0.07] p-3 flex flex-col sm:flex-row items-center gap-4">
          {(() => {
            const radius = 56;
            const circumference = 2 * Math.PI * radius;
            let offset = 0;
            return (
              <svg viewBox="0 0 156 156" className="w-36 h-36 shrink-0" role="img" aria-label="Halka grafik">
                <circle cx="78" cy="78" r={radius} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="18" />
                {chart.points.map((p, idx) => {
                  const ratio = Math.max(0, p.value) / totalVal;
                  const dash = ratio * circumference;
                  const segOffset = offset;
                  offset += dash;
                  const selected = activeIdx === idx;
                  return (
                    <circle
                      key={`${p.label}-${idx}`}
                      cx="78"
                      cy="78"
                      r={radius}
                      fill="none"
                      stroke={p.color}
                      strokeWidth={selected ? 21 : 18}
                      strokeDasharray={`${Math.max(1, dash - 2)} ${circumference}`}
                      strokeDashoffset={-segOffset}
                      transform="rotate(-90 78 78)"
                      opacity={selected || activeIdx === null ? 0.95 : 0.45}
                      onPointerEnter={() => setActiveIdx(idx)}
                      onClick={() => setActiveIdx(idx)}
                      className="cursor-pointer transition-all"
                    />
                  );
                })}
                <text x="78" y="75" textAnchor="middle" fontSize="13" fontWeight="600" fill="#F8FAFC">
                  {activePoint ? `${Math.round((activePoint.value / totalVal) * 100)}%` : '100%'}
                </text>
                <text x="78" y="92" textAnchor="middle" fontSize="9.5" fill="#94A3B8">
                  {activePoint ? activePoint.label.slice(0, 12) : 'Toplam'}
                </text>
              </svg>
            );
          })()}

          <div className="flex-1 min-w-0 w-full space-y-1.5">
            {chart.points.map((p, idx) => {
              const pct = Math.round((Math.max(0, p.value) / totalVal) * 100);
              const selected = activeIdx === idx;
              return (
                <button
                  key={`${p.label}-${idx}`}
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`w-full flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[11px] transition-colors cursor-pointer ${
                    selected ? 'bg-white/[0.08] text-[#F8FAFC]' : 'text-[#CBD5E1] hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: p.color }} />
                    <span className="truncate">{p.label}</span>
                  </span>
                  <span className="font-mono text-[#FEF3C7] shrink-0">{pct}%</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 5) GALLERY / IMAGE RENDERER (zoom + fullscreen lightbox)
 * ============================================================================ */

interface NormalizedImageItem {
  url: string;
  caption?: string;
}

function normalizeImagesData(raw: unknown): NormalizedImageItem[] {
  const out: NormalizedImageItem[] = [];
  const pushItem = (item: unknown) => {
    if (typeof item === 'string' && isSafeImageSrc(item)) {
      out.push({ url: item.trim() });
      return;
    }
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const url = String(rec.url ?? rec.src ?? rec.image ?? '');
      if (url && isSafeImageSrc(url)) {
        out.push({
          url: url.trim(),
          caption:
            typeof rec.caption === 'string'
              ? rec.caption
              : typeof rec.title === 'string'
                ? rec.title
                : undefined,
        });
      }
    }
  };

  if (Array.isArray(raw)) {
    raw.forEach(pushItem);
  } else if (raw && typeof raw === 'object') {
    const rec = raw as Record<string, unknown>;
    if (Array.isArray(rec.images)) rec.images.forEach(pushItem);
    else if (Array.isArray(rec.items)) rec.items.forEach(pushItem);
    else pushItem(rec);
  } else {
    pushItem(raw);
  }
  return out;
}

export function PanelGalleryView({ data }: { data: unknown }) {
  const images = useMemo(() => normalizeImagesData(data), [data]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);

  if (images.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#050609]/60 p-6 flex flex-col items-center gap-2 text-xs text-[#64748B]">
        <ImageIcon className="w-6 h-6 text-[#64748B]" />
        <span>Gösterilecek güvenli görsel bulunamadı.</span>
      </div>
    );
  }

  return (
    <>
      <div className={`grid gap-2.5 ${images.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
        {images.map((img, idx) => (
          <button
            key={`${img.url}-${idx}`}
            type="button"
            onClick={() => setLightboxIdx(idx)}
            className="group relative overflow-hidden rounded-xl border border-white/[0.09] bg-[#050609] text-left cursor-pointer"
          >
            <img
              src={img.url}
              alt={img.caption || `Görsel ${idx + 1}`}
              loading="lazy"
              className="w-full h-40 object-cover transition-transform duration-300 group-hover:scale-[1.04]"
            />
            <span className="absolute right-2 top-2 w-7 h-7 rounded-lg bg-black/55 border border-white/15 backdrop-blur-sm flex items-center justify-center text-[#FEF3C7] opacity-85 group-hover:opacity-100">
              <ZoomIn className="w-3.5 h-3.5" />
            </span>
            {img.caption && (
              <div className="px-2.5 py-1.5 text-[11px] text-[#CBD5E1] truncate border-t border-white/[0.06]">
                {img.caption}
              </div>
            )}
          </button>
        ))}
      </div>

      {lightboxIdx !== null && images[lightboxIdx] && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[120] bg-black/88 backdrop-blur-lg flex items-center justify-center p-4"
          onClick={() => setLightboxIdx(null)}
        >
          <div
            className="relative max-w-[92vw] max-h-[88vh] flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={images[lightboxIdx].url}
              alt={images[lightboxIdx].caption || 'Tam ekran görsel'}
              className="max-w-[92vw] max-h-[78vh] rounded-2xl border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.85)] object-contain"
            />
            <div className="flex items-center gap-3 text-xs text-[#E2E8F0]">
              {images.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIdx((lightboxIdx - 1 + images.length) % images.length)
                  }
                  aria-label="Önceki görsel"
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              <span className="truncate max-w-[60vw]">
                {images[lightboxIdx].caption || `${lightboxIdx + 1} / ${images.length}`}
              </span>
              {images.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxIdx((lightboxIdx + 1) % images.length)}
                  aria-label="Sonraki görsel"
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setLightboxIdx(null)}
                aria-label="Kapat"
                className="w-8 h-8 rounded-full bg-[#F59E0B]/20 hover:bg-[#F59E0B]/35 text-[#FEF3C7] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/* ============================================================================
 * 6) CODE BLOCK RENDERER (line numbers, language badge, copy)
 * ============================================================================ */

export function PanelCodeView({ data }: { data: unknown }) {
  const [copied, setCopied] = useState(false);

  const { code, language } = useMemo(() => {
    if (typeof data === 'string') return { code: data, language: 'code' };
    if (data && typeof data === 'object') {
      const rec = data as Record<string, unknown>;
      return {
        code: String(rec.code ?? rec.content ?? rec.text ?? JSON.stringify(data, null, 2)),
        language: String(rec.language ?? rec.lang ?? 'code'),
      };
    }
    return { code: String(data ?? ''), language: 'code' };
  }, [data]);

  const lines = useMemo(() => code.replace(/\r\n/g, '\n').split('\n'), [code]);

  const handleCopy = () => {
    void copyTextSafe(code).then((ok) => {
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      }
    });
  };

  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.09] bg-[#050609]">
      <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.03] px-3 py-1.5">
        <span className="px-2 py-0.5 rounded bg-[#38BDF8]/14 border border-[#38BDF8]/30 font-mono text-[10px] uppercase tracking-[0.12em] text-[#BAE6FD]">
          {language}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10.5px] font-medium text-[#CBD5E1] hover:bg-white/[0.08] hover:text-[#FEF3C7] cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-[#10B981]" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
        </button>
      </div>
      <div className="selectable-text overflow-x-auto p-3 font-mono text-[11.5px] leading-[1.6]">
        {lines.map((line, idx) => (
          <div key={idx} className="flex min-w-max">
            <span className="select-none w-8 pr-3 text-right text-[#475569] shrink-0">
              {idx + 1}
            </span>
            <span className="text-[#E2E8F0] whitespace-pre">{line || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ============================================================================
 * 7) SANDBOXED HTML PREVIEW RENDERER
 * ============================================================================ */

function normalizeHtmlPreviewDoc(raw: unknown): string {
  let html = '';
  if (typeof raw === 'string') {
    html = raw;
  } else if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    html = String(obj.html ?? obj.content ?? obj.markup ?? '');
  } else {
    html = String(raw ?? '');
  }

  const trimmed = html.trim();
  if (/<!doctype html/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return trimmed;
  }

  return `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <style>
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 14px;
        background: #090a0e;
        color: #f8fafc;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 13px;
        line-height: 1.5;
      }
      a { color: #fbbf24; }
      h1, h2, h3 { color: #fef3c7; margin: 0 0 8px; }
      p { margin: 0 0 8px; color: #cbd5e1; }
      table { width: 100%; border-collapse: collapse; margin: 8px 0; }
      th, td { border: 1px solid rgba(255,255,255,0.12); padding: 6px 8px; text-align: left; }
      th { background: rgba(245,158,11,0.14); color: #fef3c7; }
    </style>
  </head>
  <body>${trimmed}</body>
</html>`;
}

export function PanelHtmlView({ data, title }: { data: unknown; title: string }) {
  const htmlDoc = useMemo(() => normalizeHtmlPreviewDoc(data), [data]);
  return (
    <div className="h-full min-h-[160px] w-full overflow-hidden rounded-xl border border-white/[0.09] bg-[#090A0E]">
      <iframe
        sandbox=""
        title={title}
        srcDoc={htmlDoc}
        className="w-full h-full min-h-[160px] border-0 bg-[#090A0E]"
      />
    </div>
  );
}

/* ============================================================================
 * 8) SOURCES / NEWS CARDS RENDERER
 * ============================================================================ */

interface NormalizedSourceItem {
  title: string;
  summary?: string;
  source?: string;
  date?: string;
  url?: string;
}

function normalizeSourcesData(raw: unknown): NormalizedSourceItem[] {
  let source: unknown = raw;
  if (typeof source === 'string') {
    const rawStr = source;
    try {
      source = JSON.parse(rawStr);
    } catch {
      return [{ title: rawStr }];
    }
  }
  const arr: unknown[] = Array.isArray(source)
    ? source
    : source && typeof source === 'object'
      ? Array.isArray((source as Record<string, unknown>).sources)
        ? ((source as Record<string, unknown>).sources as unknown[])
        : Array.isArray((source as Record<string, unknown>).items)
          ? ((source as Record<string, unknown>).items as unknown[])
          : [source]
      : [];

  return arr.map((item) => {
    if (typeof item === 'string') return { title: item };
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const rawUrl = typeof rec.url === 'string' ? rec.url : typeof rec.link === 'string' ? rec.link : '';
      return {
        title: String(rec.title ?? rec.name ?? 'Kaynak'),
        summary:
          typeof rec.summary === 'string'
            ? rec.summary
            : typeof rec.snippet === 'string'
              ? rec.snippet
              : typeof rec.description === 'string'
                ? rec.description
                : undefined,
        source:
          typeof rec.source === 'string'
            ? rec.source
            : typeof rec.domain === 'string'
              ? rec.domain
              : undefined,
        date: typeof rec.date === 'string' ? rec.date : undefined,
        url: rawUrl && isSafeExternalUrl(rawUrl) ? rawUrl : undefined,
      };
    }
    return { title: String(item ?? 'Kaynak') };
  });
}

export function PanelSourcesView({ data }: { data: unknown }) {
  const sources = useMemo(() => normalizeSourcesData(data), [data]);

  if (sources.length === 0) {
    return (
      <div className="rounded-xl border border-white/[0.08] bg-[#050609]/70 p-6 text-center text-xs text-[#64748B]">
        Kaynak bulunamadı.
      </div>
    );
  }

  return (
    <div className="selectable-text space-y-2.5">
      {sources.map((src, idx) => (
        <article
          key={`${src.title}-${idx}`}
          className="rounded-xl bg-[#050609]/75 border border-white/[0.08] hover:border-[#F59E0B]/35 p-3 space-y-1.5 transition-colors"
        >
          <div className="flex items-start justify-between gap-2">
            <h4 className="text-[12.5px] font-semibold text-[#F8FAFC] leading-snug">
              {src.title}
            </h4>
            {src.url && (
              <a
                href={src.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Kaynağı aç"
                className="shrink-0 w-7 h-7 rounded-lg bg-[#38BDF8]/12 border border-[#38BDF8]/25 hover:bg-[#38BDF8]/22 flex items-center justify-center text-[#BAE6FD]"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
          {src.summary && (
            <p className="text-[11.5px] text-[#94A3B8] leading-relaxed">{src.summary}</p>
          )}
          <div className="flex items-center gap-2 pt-0.5 flex-wrap">
            {src.source && (
              <span className="px-2 py-0.5 rounded-md bg-[#F59E0B]/12 border border-[#F59E0B]/28 text-[10px] font-medium text-[#FEF3C7]">
                {src.source}
              </span>
            )}
            {src.date && <span className="text-[10px] text-[#64748B]">{src.date}</span>}
          </div>
        </article>
      ))}
    </div>
  );
}
