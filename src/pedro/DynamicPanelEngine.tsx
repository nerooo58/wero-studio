import React, { useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  Code2,
  Copy,
  FileText,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  ListChecks,
  Maximize2,
  Minimize2,
  Minus,
  Pin,
  PinOff,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  DynamicPanelContentType,
  PanelChartView,
  PanelCodeView,
  PanelGalleryView,
  PanelHtmlView,
  PanelListView,
  PanelMarkdownView,
  PanelSourcesView,
  PanelTableView,
  serializePanelContentForCopy,
} from './panelRenderers';

export type { DynamicPanelContentType };

export type DynamicPanelSnapZone = 'none' | 'left' | 'right' | 'full';

export type DynamicPanelArrangeMode =
  | 'tile'
  | 'cascade'
  | 'minimizeAll'
  | 'closeAll'
  | 'focus';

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
  badge?: string;
  position: DynamicPanelPosition;
  size: DynamicPanelSize;
  minimized: boolean;
  maximized: boolean;
  pinned?: boolean;
  snap?: DynamicPanelSnapZone;
  zIndex: number;
  closing?: boolean;
}

export interface OpenPanelArgs {
  id?: string;
  title?: string;
  contentType?: DynamicPanelContentType | string;
  data?: unknown;
  badge?: string;
  position?: Partial<DynamicPanelPosition>;
  size?: Partial<DynamicPanelSize>;
  pinned?: boolean;
}

export interface UpdatePanelArgs {
  id?: string;
  title?: string;
  contentType?: DynamicPanelContentType | string;
  data?: unknown;
  badge?: string;
  position?: Partial<DynamicPanelPosition>;
  size?: Partial<DynamicPanelSize>;
  minimized?: boolean;
  maximized?: boolean;
  pinned?: boolean;
}

export interface ClosePanelArgs {
  id?: string;
}

export interface ArrangePanelsArgs {
  mode?: DynamicPanelArrangeMode;
  targetId?: string;
}

interface DynamicPanelEngineProps {
  panels: DynamicPanelItem[];
  onFocus: (id: string) => void;
  onUpdate: (id: string, patch: Partial<DynamicPanelItem>) => void;
  onClose: (id: string) => void;
  onArrange?: (mode: DynamicPanelArrangeMode, targetId?: string) => void;
}

const MIN_WIDTH = 260;
const MIN_HEIGHT = 180;
const VIEWPORT_MARGIN = 10;
const TOP_SAFE = 62;
const BOTTOM_DOCK_RESERVE = 128;
const SNAP_EDGE_THRESHOLD = 28;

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

function computeSnapRect(
  zone: DynamicPanelSnapZone,
  vp: { width: number; height: number }
): { x: number; y: number; width: number; height: number } | null {
  const usableW = Math.max(MIN_WIDTH, vp.width - VIEWPORT_MARGIN * 2);
  const usableH = Math.max(MIN_HEIGHT, vp.height - TOP_SAFE - VIEWPORT_MARGIN - 8);
  if (zone === 'full') {
    return { x: VIEWPORT_MARGIN, y: TOP_SAFE, width: usableW, height: usableH };
  }
  if (zone === 'left') {
    const w = Math.max(MIN_WIDTH, Math.floor((usableW - VIEWPORT_MARGIN) / 2));
    return { x: VIEWPORT_MARGIN, y: TOP_SAFE, width: w, height: usableH };
  }
  if (zone === 'right') {
    const w = Math.max(MIN_WIDTH, Math.floor((usableW - VIEWPORT_MARGIN) / 2));
    return { x: vp.width - VIEWPORT_MARGIN - w, y: TOP_SAFE, width: w, height: usableH };
  }
  return null;
}

function detectSnapZone(
  clientX: number,
  clientY: number,
  vp: { width: number; height: number }
): DynamicPanelSnapZone {
  if (clientY <= TOP_SAFE + 8) return 'full';
  if (clientX <= SNAP_EDGE_THRESHOLD) return 'left';
  if (clientX >= vp.width - SNAP_EDGE_THRESHOLD) return 'right';
  return 'none';
}

function PanelIcon({ type, className = 'w-3.5 h-3.5' }: { type: DynamicPanelContentType; className?: string }) {
  switch (type) {
    case 'table':
      return <Table2 className={className} />;
    case 'list':
      return <ListChecks className={className} />;
    case 'html':
      return <Code2 className={className} />;
    case 'code':
      return <Code2 className={className} />;
    case 'chart':
      return <BarChart3 className={className} />;
    case 'gallery':
    case 'image':
      return <ImageIcon className={className} />;
    case 'sources':
      return <Globe className={className} />;
    default:
      return <FileText className={className} />;
  }
}

function getBadgeStyle(badge: string): { dot: string; pill: string } {
  const lower = badge.toLocaleLowerCase('tr-TR');
  if (lower.includes('canlı') || lower.includes('live')) {
    return {
      dot: 'bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.9)] animate-pulse',
      pill: 'bg-[#10B981]/14 border-[#10B981]/30 text-[#6EE7B7]',
    };
  }
  if (lower.includes('internet') || lower.includes('arama') || lower.includes('kaynak')) {
    return {
      dot: 'bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.85)]',
      pill: 'bg-[#38BDF8]/14 border-[#38BDF8]/30 text-[#BAE6FD]',
    };
  }
  if (lower.includes('hafıza') || lower.includes('bellek')) {
    return {
      dot: 'bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.85)]',
      pill: 'bg-[#F59E0B]/14 border-[#F59E0B]/30 text-[#FEF3C7]',
    };
  }
  return {
    dot: 'bg-[#F59E0B]',
    pill: 'bg-white/[0.06] border-white/[0.12] text-[#CBD5E1]',
  };
}

interface FloatingPanelCardProps {
  panel: DynamicPanelItem;
  isActive: boolean;
  onFocus: (id: string) => void;
  onUpdate: (id: string, patch: Partial<DynamicPanelItem>) => void;
  onClose: (id: string) => void;
  onSnapPreview: (zone: DynamicPanelSnapZone) => void;
}

function FloatingPanelCard({
  panel,
  isActive,
  onFocus,
  onUpdate,
  onClose,
  onSnapPreview,
}: FloatingPanelCardProps) {
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originW: number;
    originH: number;
  } | null>(null);

  const [dragging, setDragging] = useState(false);
  const [resizing, setResizing] = useState(false);
  const [copied, setCopied] = useState(false);

  const vp = getViewportBounds();
  const maxWidth = Math.max(MIN_WIDTH, vp.width - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(MIN_HEIGHT, vp.height - TOP_SAFE - VIEWPORT_MARGIN);

  const snapRect =
    !panel.maximized && panel.snap && panel.snap !== 'none'
      ? computeSnapRect(panel.snap, vp)
      : null;

  const effectiveWidth = panel.maximized
    ? maxWidth
    : snapRect
      ? snapRect.width
      : clamp(panel.size.width, MIN_WIDTH, maxWidth);
  const effectiveHeight = panel.maximized
    ? maxHeight
    : snapRect
      ? snapRect.height
      : clamp(panel.size.height, MIN_HEIGHT, maxHeight);

  const effectiveX = panel.maximized
    ? VIEWPORT_MARGIN
    : snapRect
      ? snapRect.x
      : clamp(
          panel.position.x,
          VIEWPORT_MARGIN,
          Math.max(VIEWPORT_MARGIN, vp.width - effectiveWidth - VIEWPORT_MARGIN)
        );
  const effectiveY = panel.maximized
    ? TOP_SAFE
    : snapRect
      ? snapRect.y
      : clamp(
          panel.position.y,
          TOP_SAFE,
          Math.max(TOP_SAFE, vp.height - effectiveHeight - VIEWPORT_MARGIN)
        );

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panel.maximized || panel.closing) return;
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
      TOP_SAFE,
      Math.max(TOP_SAFE, bounds.height - effectiveHeight - VIEWPORT_MARGIN)
    );
    onUpdate(panel.id, {
      snap: 'none',
      position: { x: nextX, y: nextY },
    });
    const zone = detectSnapZone(e.clientX, e.clientY, bounds);
    onSnapPreview(zone);
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const bounds = getViewportBounds();
      const zone = detectSnapZone(e.clientX, e.clientY, bounds);
      dragRef.current = null;
      setDragging(false);
      onSnapPreview('none');
      if (zone === 'full') {
        onUpdate(panel.id, { maximized: true, snap: 'full' });
      } else if (zone === 'left' || zone === 'right') {
        const rect = computeSnapRect(zone, bounds);
        if (rect) {
          onUpdate(panel.id, {
            maximized: false,
            snap: zone,
            position: { x: rect.x, y: rect.y },
            size: { width: rect.width, height: rect.height },
          });
        }
      }
    }
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (panel.maximized || panel.closing) return;
    e.stopPropagation();
    onFocus(panel.id);
    e.currentTarget.setPointerCapture(e.pointerId);
    resizeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originW: effectiveWidth,
      originH: effectiveHeight,
    };
    setResizing(true);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = resizeRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const bounds = getViewportBounds();
    const nextW = clamp(
      r.originW + (e.clientX - r.startX),
      MIN_WIDTH,
      Math.max(MIN_WIDTH, bounds.width - effectiveX - VIEWPORT_MARGIN)
    );
    const nextH = clamp(
      r.originH + (e.clientY - r.startY),
      MIN_HEIGHT,
      Math.max(MIN_HEIGHT, bounds.height - effectiveY - VIEWPORT_MARGIN)
    );
    onUpdate(panel.id, {
      snap: 'none',
      size: { width: nextW, height: nextH },
    });
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (resizeRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      resizeRef.current = null;
      setResizing(false);
    }
  };

  const handleCopyContent = () => {
    const serialized = serializePanelContentForCopy(panel.contentType, panel.data);
    void (async () => {
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(serialized);
        } else {
          const ta = document.createElement('textarea');
          ta.value = serialized;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
      } catch {
        // Ignore clipboard errors silently
      }
    })();
  };

  const badgeStyle = panel.badge ? getBadgeStyle(panel.badge) : null;
  const computedZ = panel.zIndex + (panel.pinned ? 100 : 0);

  return (
    <section
      aria-label={panel.title}
      onPointerDown={() => onFocus(panel.id)}
      style={{
        left: `${effectiveX}px`,
        top: `${effectiveY}px`,
        width: `${effectiveWidth}px`,
        height: `${effectiveHeight}px`,
        zIndex: computedZ,
      }}
      className={`fixed flex flex-col overflow-hidden rounded-2xl bg-[#0B0D12]/[0.82] backdrop-blur-xl border transition-[opacity,border-color,box-shadow] duration-200 ${
        panel.closing ? 'pedro-panel-exit' : 'pedro-panel-enter'
      } ${
        dragging || resizing
          ? 'border-[#F59E0B]/55 shadow-[0_28px_72px_rgba(0,0,0,0.82),0_0_32px_rgba(245,158,11,0.16),inset_0_1px_0_rgba(254,243,199,0.14)] opacity-100'
          : isActive
            ? 'border-[#F59E0B]/40 shadow-[0_24px_64px_rgba(0,0,0,0.78),0_0_24px_rgba(245,158,11,0.11),inset_0_1px_0_rgba(254,243,199,0.12)] opacity-100'
            : 'border-white/[0.10] shadow-[0_14px_36px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.06)] opacity-[0.86]'
      }`}
    >
      {/* Top Window Bar */}
      <div
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={handleHeaderPointerUp}
        onPointerCancel={handleHeaderPointerUp}
        onDoubleClick={() =>
          onUpdate(panel.id, {
            maximized: !panel.maximized,
            snap: panel.maximized ? 'none' : 'full',
          })
        }
        className={`shrink-0 h-11 px-3 flex items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.025] touch-none ${
          panel.maximized ? 'cursor-default' : dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {/* Left: Content icon + title + optional status badge */}
        <div className="flex items-center gap-2 min-w-0">
          <div
            className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 ${
              isActive
                ? 'bg-[#F59E0B]/16 border-[#F59E0B]/35 text-[#FBBF24]'
                : 'bg-white/[0.06] border-white/[0.12] text-[#CBD5E1]'
            }`}
          >
            <PanelIcon type={panel.contentType} />
          </div>
          <span className="truncate font-display text-[12px] font-medium tracking-[0.04em] text-[#F8FAFC]">
            {panel.title}
          </span>
          {panel.badge && badgeStyle && (
            <span
              className={`hidden xs:inline-flex sm:inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${badgeStyle.pill}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${badgeStyle.dot}`} />
              <span>{panel.badge}</span>
            </span>
          )}
        </div>

        {/* Right: Pin, Minimize, Maximize, Copy, Close */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => onUpdate(panel.id, { pinned: !panel.pinned })}
            aria-label={panel.pinned ? 'Sabitlemeyi kaldır' : 'Üstte sabitle'}
            title={panel.pinned ? 'Sabitlemeyi kaldır' : 'Üstte sabitle'}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition-all active:scale-[0.92] cursor-pointer ${
              panel.pinned
                ? 'bg-[#F59E0B]/18 text-[#FBBF24]'
                : 'text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08]'
            }`}
          >
            {panel.pinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => onUpdate(panel.id, { minimized: true })}
            aria-label="Dock'a küçült"
            title="Dock'a küçült"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08] active:scale-[0.92] transition-all cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() =>
              onUpdate(panel.id, {
                maximized: !panel.maximized,
                snap: panel.maximized ? 'none' : 'full',
              })
            }
            aria-label={panel.maximized ? 'Eski boyut' : 'Tam ekran'}
            title={panel.maximized ? 'Eski boyut' : 'Tam ekran'}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08] active:scale-[0.92] transition-all cursor-pointer"
          >
            {panel.maximized ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={handleCopyContent}
            aria-label="İçeriği kopyala"
            title="İçeriği kopyala"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08] active:scale-[0.92] transition-all cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-[#10B981]" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onClose(panel.id)}
            aria-label="Kapat"
            title="Kapat"
            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/16 active:scale-[0.92] transition-all cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body Content */}
      <div className="flex-1 min-h-0 overflow-auto p-3.5">
        {panel.contentType === 'table' && <PanelTableView data={panel.data} />}
        {panel.contentType === 'list' && <PanelListView data={panel.data} />}
        {panel.contentType === 'markdown' && <PanelMarkdownView data={panel.data} />}
        {panel.contentType === 'html' && <PanelHtmlView data={panel.data} title={panel.title} />}
        {panel.contentType === 'chart' && <PanelChartView data={panel.data} />}
        {(panel.contentType === 'gallery' || panel.contentType === 'image') && (
          <PanelGalleryView data={panel.data} />
        )}
        {panel.contentType === 'code' && <PanelCodeView data={panel.data} />}
        {panel.contentType === 'sources' && <PanelSourcesView data={panel.data} />}
      </div>

      {/* Touch Resize Handle (bottom-right) */}
      {!panel.maximized && (
        <button
          type="button"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          aria-label="Boyutlandır"
          title="Boyutlandır"
          className="absolute right-0.5 bottom-0.5 w-6 h-6 flex items-end justify-end p-1 text-[#94A3B8]/60 hover:text-[#FBBF24] touch-none cursor-nwse-resize"
        >
          <svg viewBox="0 0 12 12" className="w-3 h-3" fill="none" aria-hidden="true">
            <path d="M11 3L3 11M11 7L7 11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      )}
    </section>
  );
}

export function computeTiledLayouts(
  panels: DynamicPanelItem[],
  vp = getViewportBounds()
): Map<string, { x: number; y: number; width: number; height: number }> {
  const result = new Map<string, { x: number; y: number; width: number; height: number }>();
  const visible = panels.filter((p) => !p.closing);
  if (visible.length === 0) return result;

  const usableW = Math.max(MIN_WIDTH, vp.width - VIEWPORT_MARGIN * 2);
  const usableH = Math.max(MIN_HEIGHT, vp.height - TOP_SAFE - BOTTOM_DOCK_RESERVE);
  const cols = visible.length === 1 ? 1 : visible.length <= 4 ? 2 : 3;
  const rows = Math.ceil(visible.length / cols);
  const gap = 10;
  const cellW = Math.max(MIN_WIDTH, Math.floor((usableW - gap * (cols - 1)) / cols));
  const cellH = Math.max(MIN_HEIGHT, Math.floor((usableH - gap * (rows - 1)) / rows));

  visible.forEach((p, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    result.set(p.id, {
      x: VIEWPORT_MARGIN + col * (cellW + gap),
      y: TOP_SAFE + row * (cellH + gap),
      width: cellW,
      height: cellH,
    });
  });

  return result;
}

export function DynamicPanelEngine({
  panels,
  onFocus,
  onUpdate,
  onClose,
  onArrange,
}: DynamicPanelEngineProps) {
  const [snapPreview, setSnapPreview] = useState<DynamicPanelSnapZone>('none');

  const visiblePanels = useMemo(
    () => panels.filter((p) => !p.minimized),
    [panels]
  );

  const minimizedPanels = useMemo(
    () => panels.filter((p) => p.minimized && !p.closing),
    [panels]
  );

  const activePanelId = useMemo(() => {
    let best: DynamicPanelItem | null = null;
    let bestScore = -Infinity;
    for (const p of visiblePanels) {
      if (p.closing) continue;
      const score = p.zIndex + (p.pinned ? 100 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best?.id ?? null;
  }, [visiblePanels]);

  if (panels.length === 0) return null;

  const vp = getViewportBounds();
  const snapRect = snapPreview !== 'none' ? computeSnapRect(snapPreview, vp) : null;
  const showDock = minimizedPanels.length > 0 || panels.filter((p) => !p.closing).length >= 2;

  return (
    <div className="pointer-events-none fixed inset-0 z-30">
      {/* Translucent amber snap preview silhouette while dragging near edges */}
      {snapRect && (
        <div
          aria-hidden="true"
          style={{
            left: `${snapRect.x}px`,
            top: `${snapRect.y}px`,
            width: `${snapRect.width}px`,
            height: `${snapRect.height}px`,
          }}
          className="fixed z-20 rounded-2xl border-2 border-[#F59E0B]/60 bg-[#F59E0B]/10 backdrop-blur-[2px] transition-all duration-150"
        />
      )}

      {/* Open floating windows */}
      {visiblePanels.map((panel) => (
        <div key={panel.id} className="pointer-events-auto">
          <FloatingPanelCard
            panel={panel}
            isActive={panel.id === activePanelId}
            onFocus={onFocus}
            onUpdate={onUpdate}
            onClose={onClose}
            onSnapPreview={setSnapPreview}
          />
        </div>
      ))}

      {/* Bottom Mini Dock for minimized windows & quick multi-window actions */}
      {showDock && (
        <div className="pointer-events-auto fixed bottom-[82px] sm:bottom-[92px] left-1/2 -translate-x-1/2 z-[115] max-w-[92vw] pedro-dock-enter">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar rounded-full bg-[#0B0D12]/[0.86] border border-white/[0.11] backdrop-blur-2xl px-2.5 py-1.5 shadow-[0_14px_38px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.08)]">
            {minimizedPanels.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onUpdate(p.id, { minimized: false });
                  onFocus(p.id);
                }}
                title={`${p.title} penceresini aç`}
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-white/[0.06] hover:bg-[#F59E0B]/16 border border-white/[0.08] hover:border-[#F59E0B]/35 text-[11px] font-medium text-[#F8FAFC] transition-all active:scale-[0.96] cursor-pointer shrink-0 max-w-[160px]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B] shrink-0" />
                <PanelIcon type={p.contentType} className="w-3 h-3 text-[#FBBF24] shrink-0" />
                <span className="truncate">{p.title}</span>
              </button>
            ))}

            {minimizedPanels.length > 0 && panels.filter((p) => !p.closing).length >= 2 && (
              <span className="h-4 w-px bg-white/[0.12] shrink-0" aria-hidden="true" />
            )}

            {panels.filter((p) => !p.closing).length >= 2 && onArrange && (
              <>
                <button
                  type="button"
                  onClick={() => onArrange('tile')}
                  title="Tümünü Diz"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-white/[0.05] hover:bg-[#38BDF8]/16 border border-white/[0.08] hover:border-[#38BDF8]/35 text-[11px] font-medium text-[#BAE6FD] transition-all active:scale-[0.96] cursor-pointer shrink-0"
                >
                  <LayoutGrid className="w-3 h-3" />
                  <span className="whitespace-nowrap">Tümünü Diz</span>
                </button>
                <button
                  type="button"
                  onClick={() => onArrange('closeAll')}
                  title="Tümünü Kapat"
                  className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-white/[0.05] hover:bg-[#EF4444]/16 border border-white/[0.08] hover:border-[#EF4444]/35 text-[11px] font-medium text-[#FCA5A5] transition-all active:scale-[0.96] cursor-pointer shrink-0"
                >
                  <Trash2 className="w-3 h-3" />
                  <span className="whitespace-nowrap">Tümünü Kapat</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
