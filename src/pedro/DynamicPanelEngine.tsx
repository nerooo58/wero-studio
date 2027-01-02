import React, { useMemo, useRef, useState } from 'react';
import {
  Code2,
  FileText,
  GripHorizontal,
  ListChecks,
  Maximize2,
  Minimize2,
  Minus,
  Table2,
  X,
} from 'lucide-react';

export type DynamicPanelContentType = 'table' | 'list' | 'markdown' | 'html';

export interface DynamicPanelPosition {
  x: number;
  y: number;
}

export interface DynamicPanelSize {
  width: number;
  height: number;
}

export interface DynamicPanelItem {
  id: string;
  title: string;
  contentType: DynamicPanelContentType;
  data: unknown;
  position: DynamicPanelPosition;
  size: DynamicPanelSize;
  minimized: boolean;
  maximized: boolean;
  zIndex: number;
}

export interface OpenPanelArgs {
  id?: string;
  title?: string;
  contentType?: DynamicPanelContentType | string;
  data?: unknown;
  position?: Partial<DynamicPanelPosition>;
  size?: Partial<DynamicPanelSize>;
}

export interface UpdatePanelArgs {
  id?: string;
  title?: string;
  contentType?: DynamicPanelContentType | string;
  data?: unknown;
  position?: Partial<DynamicPanelPosition>;
  size?: Partial<DynamicPanelSize>;
  minimized?: boolean;
  maximized?: boolean;
}

export interface ClosePanelArgs {
  id?: string;
}

interface DynamicPanelEngineProps {
  panels: DynamicPanelItem[];
  onFocus: (id: string) => void;
  onUpdate: (id: string, patch: Partial<DynamicPanelItem>) => void;
  onClose: (id: string) => void;
}

const MIN_WIDTH = 260;
const MIN_HEIGHT = 170;
const VIEWPORT_MARGIN = 8;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function getViewportBounds(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1024, height: 768 };
  }
  return {
    width: window.innerWidth || 1024,
    height: window.innerHeight || 768,
  };
}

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
          className="px-1.5 py-0.5 rounded bg-white/[0.08] border border-white/[0.08] font-mono text-[11.5px] text-[#FBBF24]"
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

function SafeMarkdownView({ content }: { content: string }) {
  const blocks = useMemo(() => {
    const lines = content.replace(/\r\n/g, '\n').split('\n');
    const out: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      if (trimmed.startsWith('```')) {
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length && !lines[i].trim().startsWith('```')) {
          codeLines.push(lines[i]);
          i += 1;
        }
        i += 1;
        out.push(
          <pre
            key={`code-${i}`}
            className="selectable-text my-2 overflow-x-auto rounded-xl bg-[#050507] border border-white/[0.08] p-3 font-mono text-[11.5px] leading-relaxed text-[#E2E8F0]"
          >
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
        continue;
      }

      if (/^---+$/.test(trimmed) || /^\*\*\*+$/.test(trimmed)) {
        out.push(<hr key={`hr-${i}`} className="my-3 border-white/[0.08]" />);
        i += 1;
        continue;
      }

      if (trimmed.startsWith('### ')) {
        out.push(
          <h4 key={`h3-${i}`} className="mt-3 mb-1 text-[13px] font-semibold text-[#FEF3C7]">
            {renderInlineMarkdown(trimmed.slice(4), `h3-${i}`)}
          </h4>
        );
        i += 1;
        continue;
      }
      if (trimmed.startsWith('## ')) {
        out.push(
          <h3 key={`h2-${i}`} className="mt-3 mb-1.5 text-sm font-semibold text-[#FEF3C7]">
            {renderInlineMarkdown(trimmed.slice(3), `h2-${i}`)}
          </h3>
        );
        i += 1;
        continue;
      }
      if (trimmed.startsWith('# ')) {
        out.push(
          <h2 key={`h1-${i}`} className="mt-2 mb-2 text-[15px] font-semibold tracking-wide text-[#F8FAFC]">
            {renderInlineMarkdown(trimmed.slice(2), `h1-${i}`)}
          </h2>
        );
        i += 1;
        continue;
      }

      if (trimmed.startsWith('> ')) {
        out.push(
          <blockquote
            key={`bq-${i}`}
            className="my-2 border-l-2 border-[#F59E0B]/60 pl-3 text-xs italic text-[#CBD5E1]"
          >
            {renderInlineMarkdown(trimmed.slice(2), `bq-${i}`)}
          </blockquote>
        );
        i += 1;
        continue;
      }

      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i += 1;
        }
        out.push(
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
        out.push(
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

      out.push(
        <p key={`p-${i}`} className="my-1.5 text-[12.5px] leading-relaxed text-[#CBD5E1]">
          {renderInlineMarkdown(trimmed, `p-${i}`)}
        </p>
      );
      i += 1;
    }

    return out;
  }, [content]);

  return <div className="selectable-text space-y-0.5">{blocks}</div>;
}

function PanelIcon({ type }: { type: DynamicPanelContentType }) {
  switch (type) {
    case 'table':
      return <Table2 className="w-3.5 h-3.5 text-[#F59E0B]" />;
    case 'list':
      return <ListChecks className="w-3.5 h-3.5 text-[#F59E0B]" />;
    case 'html':
      return <Code2 className="w-3.5 h-3.5 text-[#F59E0B]" />;
    default:
      return <FileText className="w-3.5 h-3.5 text-[#F59E0B]" />;
  }
}

interface FloatingPanelCardProps {
  panel: DynamicPanelItem;
  onFocus: (id: string) => void;
  onUpdate: (id: string, patch: Partial<DynamicPanelItem>) => void;
  onClose: (id: string) => void;
}

function FloatingPanelCard({ panel, onFocus, onUpdate, onClose }: FloatingPanelCardProps) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);

  const vp = getViewportBounds();
  const maxWidth = Math.max(MIN_WIDTH, vp.width - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(MIN_HEIGHT, vp.height - 96);

  const effectiveWidth = panel.maximized ? maxWidth : clamp(panel.size.width, MIN_WIDTH, maxWidth);
  const effectiveHeight = panel.maximized
    ? maxHeight
    : clamp(panel.size.height, MIN_HEIGHT, maxHeight);

  const effectiveX = panel.maximized
    ? VIEWPORT_MARGIN
    : clamp(panel.position.x, VIEWPORT_MARGIN, Math.max(VIEWPORT_MARGIN, vp.width - effectiveWidth - VIEWPORT_MARGIN));
  const effectiveY = panel.maximized
    ? 68
    : clamp(
        panel.position.y,
        56,
        Math.max(56, vp.height - (panel.minimized ? 56 : effectiveHeight) - VIEWPORT_MARGIN)
      );

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panel.maximized) return;
    if ((e.target as HTMLElement).closest('button')) return;
    onFocus(panel.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: effectiveX,
      originY: effectiveY,
    };
    setDragging(true);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const bounds = getViewportBounds();
    const nextX = clamp(
      drag.originX + dx,
      VIEWPORT_MARGIN,
      Math.max(VIEWPORT_MARGIN, bounds.width - effectiveWidth - VIEWPORT_MARGIN)
    );
    const nextY = clamp(
      drag.originY + dy,
      56,
      Math.max(56, bounds.height - (panel.minimized ? 56 : effectiveHeight) - VIEWPORT_MARGIN)
    );
    onUpdate(panel.id, { position: { x: nextX, y: nextY } });
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragRef.current = null;
      setDragging(false);
    }
  };

  const tableData = useMemo(
    () => (panel.contentType === 'table' ? normalizeTableData(panel.data) : null),
    [panel.contentType, panel.data]
  );

  const listData = useMemo(
    () => (panel.contentType === 'list' ? normalizeListData(panel.data) : null),
    [panel.contentType, panel.data]
  );

  const markdownText = useMemo(
    () => (panel.contentType === 'markdown' ? normalizeMarkdownText(panel.data) : ''),
    [panel.contentType, panel.data]
  );

  const htmlDoc = useMemo(
    () => (panel.contentType === 'html' ? normalizeHtmlPreviewDoc(panel.data) : ''),
    [panel.contentType, panel.data]
  );

  return (
    <section
      aria-label={panel.title}
      onPointerDown={() => onFocus(panel.id)}
      style={{
        left: `${effectiveX}px`,
        top: `${effectiveY}px`,
        width: `${effectiveWidth}px`,
        height: panel.minimized ? 'auto' : `${effectiveHeight}px`,
        zIndex: panel.zIndex,
      }}
      className={`fixed flex flex-col overflow-hidden rounded-2xl bg-[#0D0E12]/92 border backdrop-blur-xl shadow-[0_22px_54px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.06)] transition-shadow ${
        dragging ? 'border-[#F59E0B]/45 shadow-[0_24px_60px_rgba(245,158,11,0.16)]' : 'border-white/[0.08]'
      }`}
    >
      {/* Draggable Header Bar */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
        className={`shrink-0 h-11 px-3 flex items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] touch-none ${
          panel.maximized ? 'cursor-default' : dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
          <div className="w-6 h-6 rounded-lg bg-[#F59E0B]/12 border border-[#F59E0B]/25 flex items-center justify-center shrink-0">
            <PanelIcon type={panel.contentType} />
          </div>
          <span className="truncate font-display text-[12px] font-medium tracking-[0.06em] text-[#F8FAFC]">
            {panel.title}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onUpdate(panel.id, { minimized: !panel.minimized })}
            aria-label={panel.minimized ? 'Genişlet' : 'Küçült'}
            title={panel.minimized ? 'Genişlet' : 'Küçült'}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08] active:scale-[0.94] transition-all cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdate(panel.id, {
                maximized: !panel.maximized,
                minimized: false,
              })
            }
            aria-label={panel.maximized ? 'Normal boyut' : 'Büyüt'}
            title={panel.maximized ? 'Normal boyut' : 'Büyüt'}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08] active:scale-[0.94] transition-all cursor-pointer"
          >
            {panel.maximized ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onClose(panel.id)}
            aria-label="Kapat"
            title="Kapat"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/14 active:scale-[0.94] transition-all cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body Content */}
      {!panel.minimized && (
        <div className="flex-1 min-h-0 overflow-auto p-3.5">
          {panel.contentType === 'table' && tableData && (
            <div className="selectable-text overflow-x-auto rounded-xl border border-white/[0.07] bg-[#050507]/70">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#F59E0B]/[0.08]">
                    {tableData.headers.map((header, idx) => (
                      <th
                        key={`${header}-${idx}`}
                        className="px-3 py-2 font-medium text-[#FEF3C7] whitespace-nowrap"
                      >
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {tableData.rows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={Math.max(1, tableData.headers.length)}
                        className="px-3 py-4 text-center text-[#64748B]"
                      >
                        Kayıt bulunamadı.
                      </td>
                    </tr>
                  ) : (
                    tableData.rows.map((row, rowIdx) => (
                      <tr
                        key={rowIdx}
                        className="border-b border-white/[0.05] last:border-b-0 hover:bg-white/[0.03]"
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
          )}

          {panel.contentType === 'list' && listData && (
            <ul className="selectable-text space-y-2">
              {listData.map((item, idx) => (
                <li
                  key={`${item.title}-${idx}`}
                  className="rounded-xl bg-[#050507]/70 border border-white/[0.07] px-3 py-2.5 flex items-start justify-between gap-2.5"
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span
                      className={`mt-1.5 h-1.5 w-1.5 rounded-full shrink-0 ${
                        item.done ? 'bg-[#10B981]' : 'bg-[#F59E0B]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div
                        className={`text-xs font-medium ${
                          item.done ? 'text-[#94A3B8] line-through' : 'text-[#F8FAFC]'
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
                </li>
              ))}
            </ul>
          )}

          {panel.contentType === 'markdown' && <SafeMarkdownView content={markdownText} />}

          {panel.contentType === 'html' && (
            <div className="h-full min-h-[160px] w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#090A0E]">
              <iframe
                sandbox=""
                title={panel.title}
                srcDoc={htmlDoc}
                className="w-full h-full min-h-[160px] border-0 bg-[#090A0E]"
              />
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function DynamicPanelEngine({
  panels,
  onFocus,
  onUpdate,
  onClose,
}: DynamicPanelEngineProps) {
  if (panels.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      {panels.map((panel) => (
        <div key={panel.id} className="pointer-events-auto">
          <FloatingPanelCard
            panel={panel}
            onFocus={onFocus}
            onUpdate={onUpdate}
            onClose={onClose}
          />
        </div>
      ))}
    </div>
  );
}
