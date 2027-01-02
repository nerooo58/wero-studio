import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileArchive,
  FileCode2,
  FileText,
  GripHorizontal,
  Loader2,
  Package,
  X,
} from 'lucide-react';

export type TaskLogStatus = 'running' | 'done' | 'error' | 'pending';

export interface TaskLogEntry {
  id: string;
  text: string;
  status: TaskLogStatus;
  timestamp: number;
}

export interface TaskFileChip {
  id: string;
  name: string;
  mimeType?: string;
  sizeLabel?: string;
  url?: string;
  content?: string;
  onOpen?: () => void;
}

export interface TaskConfirmRequest {
  id: string;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export interface TaskMonitorProps {
  visible: boolean;
  title?: string;
  logs: TaskLogEntry[];
  files?: TaskFileChip[];
  confirmRequest?: TaskConfirmRequest | null;
  onDismiss?: () => void;
  onOpenFile?: (file: TaskFileChip) => void;
}

function getFileExtension(name: string): string {
  const parts = name.split('.');
  if (parts.length < 2) return 'FILE';
  return parts[parts.length - 1].toUpperCase().slice(0, 6);
}

function FileChipIcon({ name }: { name: string }) {
  const ext = getFileExtension(name).toLowerCase();
  if (ext === 'zip' || ext === 'tar' || ext === 'gz' || ext === 'rar') {
    return <FileArchive className="w-4 h-4 text-[#F59E0B] shrink-0" />;
  }
  if (ext === 'apk') {
    return <Package className="w-4 h-4 text-[#F59E0B] shrink-0" />;
  }
  if (ext === 'json' || ext === 'js' || ext === 'ts' || ext === 'html') {
    return <FileCode2 className="w-4 h-4 text-[#F59E0B] shrink-0" />;
  }
  return <FileText className="w-4 h-4 text-[#F59E0B] shrink-0" />;
}

export function TaskMonitor({
  visible,
  title = 'Canlı İşlem Monitörü',
  logs,
  files = [],
  confirmRequest = null,
  onDismiss,
  onOpenFile,
}: TaskMonitorProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    width: number;
    height: number;
  } | null>(null);

  const hasRunning = logs.some((entry) => entry.status === 'running');

  if (!visible) return null;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: rect.left,
      originY: rect.top,
      width: rect.width,
      height: rect.height,
    };
    setDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const maxX = Math.max(8, window.innerWidth - drag.width - 8);
    const maxY = Math.max(56, window.innerHeight - drag.height - 8);
    const nextX = Math.min(maxX, Math.max(8, drag.originX + (e.clientX - drag.startX)));
    const nextY = Math.min(maxY, Math.max(56, drag.originY + (e.clientY - drag.startY)));
    setPosition({ x: nextX, y: nextY });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragRef.current = null;
      setDragging(false);
    }
  };

  const handleFileClick = (file: TaskFileChip) => {
    if (file.onOpen) {
      file.onOpen();
      return;
    }
    if (onOpenFile) {
      onOpenFile(file);
      return;
    }
    if (file.url) {
      const a = document.createElement('a');
      a.href = file.url;
      a.download = file.name;
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } else if (file.content !== undefined) {
      const blob = new Blob([file.content], { type: file.mimeType || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    }
  };

  return (
    <aside
      ref={cardRef}
      aria-label={title}
      style={
        position
          ? { left: `${position.x}px`, top: `${position.y}px`, right: 'auto', bottom: 'auto' }
          : undefined
      }
      className={`fixed z-40 right-3.5 bottom-24 sm:right-6 sm:bottom-8 w-[min(92vw,310px)] rounded-2xl bg-[#0D0E12]/92 border backdrop-blur-xl shadow-[0_18px_46px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.06)] overflow-hidden transition-shadow ${
        dragging ? 'border-[#F59E0B]/50' : 'border-white/[0.08]'
      }`}
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={`h-10 px-3 flex items-center justify-between gap-2 border-b border-white/[0.07] bg-white/[0.02] touch-none ${
          dragging ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
          {hasRunning ? (
            <Loader2 className="w-3.5 h-3.5 text-[#F59E0B] animate-spin shrink-0" />
          ) : (
            <span className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.85)] shrink-0" />
          )}
          <span className="truncate font-display text-[11px] font-medium tracking-[0.12em] text-[#F8FAFC] uppercase">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={collapsed ? 'Monitörü aç' : 'Monitörü daralt'}
            className="w-6 h-6 rounded-md flex items-center justify-center text-[#94A3B8] hover:text-[#FEF3C7] hover:bg-white/[0.08] cursor-pointer"
          >
            {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Monitörü kapat"
              className="w-6 h-6 rounded-md flex items-center justify-center text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/15 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className="p-3 space-y-2.5">
          {/* Live Action Logs */}
          <div className="max-h-36 overflow-y-auto space-y-1.5 pr-0.5">
            {logs.length === 0 ? (
              <div className="text-[11px] text-[#64748B] py-1">Aktif işlem yok.</div>
            ) : (
              logs.map((entry) => (
                <div key={entry.id} className="flex items-start gap-2 text-[11.5px] leading-snug">
                  {entry.status === 'running' && (
                    <Loader2 className="mt-0.5 w-3.5 h-3.5 text-[#F59E0B] animate-spin shrink-0" />
                  )}
                  {entry.status === 'done' && (
                    <CheckCircle2 className="mt-0.5 w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                  )}
                  {entry.status === 'error' && (
                    <AlertCircle className="mt-0.5 w-3.5 h-3.5 text-[#F87171] shrink-0" />
                  )}
                  {entry.status === 'pending' && (
                    <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-white/30 shrink-0 mx-1" />
                  )}
                  <span
                    className={`min-w-0 break-words ${
                      entry.status === 'error'
                        ? 'text-[#FCA5A5]'
                        : entry.status === 'running'
                          ? 'text-[#FEF3C7]'
                          : 'text-[#CBD5E1]'
                    }`}
                  >
                    {entry.text}
                  </span>
                </div>
              ))
            )}
          </div>

          {/* Clickable Generated File Chips */}
          {files.length > 0 && (
            <div className="pt-1.5 border-t border-white/[0.07] space-y-1.5">
              {files.map((file) => (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => handleFileClick(file)}
                  className="w-full rounded-xl bg-[#050507]/85 hover:bg-[#151821] border border-[#F59E0B]/28 hover:border-[#F59E0B]/55 px-2.5 py-2 flex items-center justify-between gap-2 text-left transition-all active:scale-[0.985] cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <FileChipIcon name={file.name} />
                    <div className="min-w-0">
                      <div className="truncate text-[11.5px] font-medium text-[#F8FAFC]">
                        {file.name}
                      </div>
                      {file.sizeLabel && (
                        <div className="text-[10px] text-[#94A3B8]">{file.sizeLabel}</div>
                      )}
                    </div>
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/15 text-[9.5px] font-mono font-medium text-[#FEF3C7] shrink-0">
                    {getFileExtension(file.name)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* Built-in Confirmation Controls for Critical Actions */}
          {confirmRequest && (
            <div className="rounded-xl bg-[#F59E0B]/[0.07] border border-[#F59E0B]/35 p-2.5 space-y-2">
              <div>
                <div className="text-[11.5px] font-semibold text-[#FEF3C7]">
                  {confirmRequest.title}
                </div>
                {confirmRequest.description && (
                  <p className="mt-0.5 text-[10.5px] text-[#CBD5E1] leading-snug">
                    {confirmRequest.description}
                  </p>
                )}
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={confirmRequest.onCancel}
                  className="h-7 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] font-medium text-[#CBD5E1] active:scale-[0.96] transition-all cursor-pointer"
                >
                  {confirmRequest.cancelLabel || 'İptal'}
                </button>
                <button
                  type="button"
                  onClick={confirmRequest.onConfirm}
                  className={`h-7 px-3 rounded-lg text-[11px] font-semibold active:scale-[0.96] transition-all cursor-pointer ${
                    confirmRequest.danger
                      ? 'bg-[#EF4444] hover:bg-[#F87171] text-white'
                      : 'bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:from-[#FBBF24] hover:to-[#F59E0B] text-[#050507]'
                  }`}
                >
                  {confirmRequest.confirmLabel || 'Onayla'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
