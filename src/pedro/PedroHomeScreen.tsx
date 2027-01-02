import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Mic, MicOff, Send, X } from 'lucide-react';
import {
  DynamicPanelContentType,
  DynamicPanelEngine,
  DynamicPanelItem,
} from './DynamicPanelEngine';
import { PedroGeminiLiveClient, PedroLiveStatus, PedroToolCall } from './geminiLive';
import { PedroCore } from './PedroCore';
import { loadPedroApiKeys } from './pedroStorage';
import { TaskConfirmRequest, TaskFileChip, TaskLogEntry, TaskMonitor } from './TaskMonitor';

interface PedroHomeScreenProps {
  onOpenDrawer: () => void;
  onOpenApiSettings: () => void;
}

const VALID_PANEL_TYPES = new Set<DynamicPanelContentType>(['table', 'list', 'markdown', 'html']);

function toPanelContentType(raw: unknown): DynamicPanelContentType {
  const val = String(raw || '').toLowerCase() as DynamicPanelContentType;
  return VALID_PANEL_TYPES.has(val) ? val : 'markdown';
}

const STATUS_LABELS: Record<PedroLiveStatus, string> = {
  idle: 'HAZIR',
  connecting: 'BAĞLANIYOR...',
  ready: 'HAZIR',
  listening: 'DİNLİYORUM',
  speaking: 'KONUŞUYOR',
  reconnecting: 'YENİDEN BAĞLANIYOR...',
  no_api_key: 'API GEREKLİ',
  mic_permission_denied: 'MİKROFON İZNİ GEREKLİ',
  error: 'BAĞLANTI HATASI',
};

export function PedroHomeScreen({
  onOpenDrawer,
  onOpenApiSettings,
}: PedroHomeScreenProps) {
  const clientRef = useRef<PedroGeminiLiveClient | null>(null);
  const [status, setStatus] = useState<PedroLiveStatus>(() => {
    const key = loadPedroApiKeys().geminiKey;
    return key ? 'idle' : 'no_api_key';
  });
  const [statusDetail, setStatusDetail] = useState<string>('');
  const [muted, setMuted] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [lastCaption, setLastCaption] = useState<{ role: 'user' | 'model'; text: string } | null>(
    null
  );
  const captionTimerRef = useRef<number | null>(null);
  const zCounterRef = useRef<number>(40);

  const [panels, setPanels] = useState<DynamicPanelItem[]>([]);
  const [monitorVisible, setMonitorVisible] = useState(false);
  const [monitorLogs, setMonitorLogs] = useState<TaskLogEntry[]>([]);
  const [monitorFiles] = useState<TaskFileChip[]>([]);
  const [confirmRequest] = useState<TaskConfirmRequest | null>(null);

  const appendTaskLog = useCallback((text: string, logStatus: TaskLogEntry['status'] = 'done') => {
    setMonitorVisible(true);
    setMonitorLogs((prev) => {
      const next: TaskLogEntry[] = [
        ...prev.slice(-14),
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text,
          status: logStatus,
          timestamp: Date.now(),
        },
      ];
      return next;
    });
  }, []);

  const handleFocusPanel = useCallback((id: string) => {
    zCounterRef.current += 1;
    const nextZ = zCounterRef.current;
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, zIndex: nextZ } : p)));
  }, []);

  const handleUpdatePanel = useCallback((id: string, patch: Partial<DynamicPanelItem>) => {
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  }, []);

  const handleClosePanel = useCallback((id: string) => {
    setPanels((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const handlePedroToolCall = useCallback(
    (call: PedroToolCall) => {
      const args = call.args || {};

      if (call.name === 'openPanel') {
        const panelId =
          typeof args.id === 'string' && args.id.trim()
            ? args.id.trim()
            : `panel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const title =
          typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Pedro Panel';
        const contentType = toPanelContentType(args.contentType);
        const rawPos = args.position as { x?: number; y?: number } | undefined;
        const rawSize = args.size as { width?: number; height?: number } | undefined;

        zCounterRef.current += 1;
        const nextZ = zCounterRef.current;

        setPanels((prev) => {
          const offset = (prev.length % 5) * 24;
          const vpW = typeof window !== 'undefined' ? window.innerWidth : 1024;
          const defaultW = Math.min(440, Math.max(280, vpW - 32));
          const nextItem: DynamicPanelItem = {
            id: panelId,
            title,
            contentType,
            data: args.data ?? '',
            position: {
              x:
                typeof rawPos?.x === 'number'
                  ? rawPos.x
                  : Math.max(12, Math.round((vpW - defaultW) / 2) + offset),
              y: typeof rawPos?.y === 'number' ? rawPos.y : 88 + offset,
            },
            size: {
              width: typeof rawSize?.width === 'number' ? rawSize.width : defaultW,
              height: typeof rawSize?.height === 'number' ? rawSize.height : 320,
            },
            minimized: false,
            maximized: false,
            zIndex: nextZ,
          };
          const exists = prev.some((p) => p.id === panelId);
          return exists ? prev.map((p) => (p.id === panelId ? nextItem : p)) : [...prev, nextItem];
        });

        appendTaskLog(`Panel açıldı: ${title}`, 'done');
        return { ok: true, id: panelId };
      }

      if (call.name === 'updatePanel') {
        const panelId = typeof args.id === 'string' ? args.id.trim() : '';
        if (!panelId) return { ok: false, error: 'Geçersiz panel id.' };
        zCounterRef.current += 1;
        const nextZ = zCounterRef.current;

        setPanels((prev) =>
          prev.map((p) => {
            if (p.id !== panelId) return p;
            const rawPos = args.position as { x?: number; y?: number } | undefined;
            const rawSize = args.size as { width?: number; height?: number } | undefined;
            return {
              ...p,
              title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : p.title,
              contentType: args.contentType ? toPanelContentType(args.contentType) : p.contentType,
              data: args.data !== undefined ? args.data : p.data,
              position: rawPos
                ? {
                    x: typeof rawPos.x === 'number' ? rawPos.x : p.position.x,
                    y: typeof rawPos.y === 'number' ? rawPos.y : p.position.y,
                  }
                : p.position,
              size: rawSize
                ? {
                    width: typeof rawSize.width === 'number' ? rawSize.width : p.size.width,
                    height: typeof rawSize.height === 'number' ? rawSize.height : p.size.height,
                  }
                : p.size,
              minimized: typeof args.minimized === 'boolean' ? args.minimized : p.minimized,
              maximized: typeof args.maximized === 'boolean' ? args.maximized : p.maximized,
              zIndex: nextZ,
            };
          })
        );

        appendTaskLog(`Panel güncellendi: ${panelId}`, 'done');
        return { ok: true, id: panelId };
      }

      if (call.name === 'closePanel') {
        const panelId = typeof args.id === 'string' ? args.id.trim() : '';
        if (!panelId) return { ok: false, error: 'Geçersiz panel id.' };
        handleClosePanel(panelId);
        appendTaskLog(`Panel kapatıldı: ${panelId}`, 'done');
        return { ok: true, id: panelId };
      }

      appendTaskLog(`Bilinmeyen araç çağrısı: ${call.name}`, 'error');
      return { ok: false, error: `Desteklenmeyen araç: ${call.name}` };
    },
    [appendTaskLog, handleClosePanel]
  );

  const showCaption = useCallback((role: 'user' | 'model', text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setLastCaption({ role, text: trimmed.slice(0, 140) });
    if (captionTimerRef.current !== null) {
      window.clearTimeout(captionTimerRef.current);
    }
    captionTimerRef.current = window.setTimeout(() => {
      setLastCaption(null);
      captionTimerRef.current = null;
    }, 5500);
  }, []);

  useEffect(() => {
    const client = new PedroGeminiLiveClient({
      onStatusChange: (next, detail) => {
        setStatus(next);
        setStatusDetail(detail || '');
      },
      onTranscript: (role, text) => {
        showCaption(role, text);
      },
      onToolCall: handlePedroToolCall,
      onError: (msg) => {
        setStatusDetail(msg);
      },
    });
    clientRef.current = client;

    // Refresh key status on mount without auto-failing loudly if key is missing
    const { geminiKey } = loadPedroApiKeys();
    if (!geminiKey) {
      setStatus('no_api_key');
    }

    return () => {
      if (captionTimerRef.current !== null) {
        window.clearTimeout(captionTimerRef.current);
      }
      client.disconnect();
      clientRef.current = null;
    };
  }, [handlePedroToolCall, showCaption]);

  const sampleWaveform = useCallback((out: Float32Array) => {
    return clientRef.current ? clientRef.current.sampleWaveform(out) : 0;
  }, []);

  const handleToggleMic = async () => {
    const client = clientRef.current;
    if (!client) return;

    const { geminiKey } = loadPedroApiKeys();
    if (!geminiKey) {
      setStatus('no_api_key');
      setStatusDetail('Gemini Live API anahtarı girilmemiş.');
      return;
    }

    if (
      status === 'idle' ||
      status === 'error' ||
      status === 'no_api_key' ||
      status === 'mic_permission_denied'
    ) {
      setMuted(false);
      client.setMuted(false);
      await client.connect(geminiKey);
      return;
    }

    const nextMuted = !muted;
    setMuted(nextMuted);
    client.setMuted(nextMuted);
  };

  const handleCloseSession = () => {
    clientRef.current?.disconnect();
    setMuted(false);
    setKeyboardOpen(false);
    const { geminiKey } = loadPedroApiKeys();
    setStatus(geminiKey ? 'idle' : 'no_api_key');
    setStatusDetail('');
  };

  const handleSubmitText = async (e: FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean) return;

    const { geminiKey } = loadPedroApiKeys();
    if (!geminiKey) {
      setStatus('no_api_key');
      setStatusDetail('Gemini Live API anahtarı girilmemiş.');
      return;
    }

    const client = clientRef.current;
    if (!client) return;

    if (
      status === 'idle' ||
      status === 'error' ||
      status === 'no_api_key' ||
      status === 'mic_permission_denied'
    ) {
      await client.connect(geminiKey);
    }

    const sent = client.sendTextMessage(clean);
    if (sent) {
      setTextDraft('');
    } else {
      showCaption('user', clean);
      setTextDraft('');
    }
  };

  const isLiveActive = status === 'listening' || status === 'speaking' || status === 'ready';
  const statusLabel = STATUS_LABELS[status] || 'HAZIR';

  const statusDotClass = useMemo(() => {
    if (status === 'no_api_key' || status === 'error' || status === 'mic_permission_denied') {
      return 'bg-[#EF4444] shadow-[0_0_12px_rgba(239,68,68,0.85)]';
    }
    if (status === 'connecting' || status === 'reconnecting') {
      return 'bg-[#F59E0B] animate-pulse shadow-[0_0_14px_rgba(245,158,11,0.95)]';
    }
    if (status === 'speaking' || status === 'listening') {
      return 'bg-[#F59E0B] shadow-[0_0_16px_rgba(245,158,11,0.95)]';
    }
    return 'bg-[#F59E0B]/85 shadow-[0_0_12px_rgba(245,158,11,0.65)]';
  }, [status]);

  return (
    <div className="relative h-[100dvh] w-full overflow-hidden bg-[#050507] text-[#F8FAFC] flex flex-col">
      {/* Subtle warm ambient radial backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_48%,rgba(245,158,11,0.09)_0%,rgba(120,53,15,0.03)_36%,transparent_68%)]"
      />

      {/* Responsive Header: Portrait phone centered brand + live dot | Tablet left-aligned brand */}
      <header className="relative z-20 shrink-0 px-5 sm:px-8 pt-5 sm:pt-7 pb-2 flex items-center justify-between">
        {/* Left: Circular two-line hamburger + Tablet brand */}
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={onOpenDrawer}
            aria-label="Menüyü aç"
            className="w-11 h-11 rounded-full bg-[#0D0E12]/90 border border-white/[0.11] hover:border-[#F59E0B]/45 backdrop-blur-xl shadow-[0_6px_22px_rgba(0,0,0,0.55)] flex flex-col items-center justify-center gap-[5px] active:scale-[0.95] transition-all cursor-pointer shrink-0"
          >
            <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
            <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
          </button>

          {/* Tablet / Desktop Brand Block (left-aligned next to menu) */}
          <div className="hidden sm:flex flex-col min-w-0">
            <span className="font-display text-[17px] font-medium tracking-[0.26em] text-[#F8FAFC] leading-none">
              PEDRO
            </span>
            <span className="mt-1.5 flex items-center gap-1.5 text-[10px] font-medium tracking-[0.22em] text-[#94A3B8] uppercase">
              <span
                className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`}
                aria-hidden="true"
              />
              <span>AI ASSISTANT</span>
            </span>
          </div>
        </div>

        {/* Phone Portrait Centered Brand */}
        <div className="sm:hidden absolute left-1/2 -translate-x-1/2 text-center pointer-events-none">
          <div className="font-display text-[19px] font-medium tracking-[0.26em] text-[#F8FAFC] leading-none">
            PEDRO
          </div>
          <div className="mt-1.5 text-[9.5px] font-medium tracking-[0.24em] text-[#94A3B8] uppercase">
            AI ASSISTANT
          </div>
        </div>

        {/* Phone Right Live Dot inside dark halo ring */}
        <div className="sm:hidden flex items-center justify-center w-11 h-11 rounded-full bg-[#0D0E12]/70 border border-[#F59E0B]/20 shadow-[0_0_24px_rgba(245,158,11,0.18)]">
          <span className={`h-3 w-3 rounded-full ${statusDotClass}`} aria-label={statusLabel} />
        </div>

        {/* Tablet right spacer */}
        <div className="hidden sm:block w-11" aria-hidden="true" />
      </header>

      {/* Center Stage: Live Animated Pedro Core */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-2 sm:px-6">
        <div className="w-full flex-1 min-h-[240px] max-h-[62dvh] flex items-center justify-center">
          <PedroCore status={status} sampleWaveform={sampleWaveform} />
        </div>

        {/* Status Text + Micro Dots */}
        <div className="shrink-0 flex flex-col items-center text-center mt-1 sm:mt-2 mb-3 sm:mb-4 px-4">
          <div
            className={`font-display text-[12px] sm:text-[13px] font-medium tracking-[0.34em] uppercase transition-colors ${
              status === 'no_api_key' || status === 'error' || status === 'mic_permission_denied'
                ? 'text-[#FBBF24]'
                : status === 'speaking'
                  ? 'text-[#FEF3C7]'
                  : 'text-[#CBD5E1]'
            }`}
          >
            {statusLabel}
          </div>

          {/* Delicate indicator dots matching the reference screenshots */}
          <div className="mt-2.5 flex items-center gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <span
                key={idx}
                className={`rounded-full transition-all duration-300 ${
                  idx === 3
                    ? status === 'speaking' || status === 'listening'
                      ? 'h-1.5 w-1.5 bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.9)]'
                      : 'h-1 w-1 bg-[#F59E0B]/70'
                    : 'h-1 w-1 bg-white/20'
                }`}
              />
            ))}
          </div>

          {/* Graceful mic permission denied retry pill */}
          {status === 'mic_permission_denied' && (
            <button
              type="button"
              onClick={handleToggleMic}
              className="mt-3 px-3.5 py-1.5 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20 text-[#FEF3C7] text-[11px] font-medium tracking-wide transition-all active:scale-[0.97] cursor-pointer"
            >
              Mikrofon izni ver ve tekrar dene
            </button>
          )}

          {/* Graceful API key missing / error action pill */}
          {(status === 'no_api_key' || status === 'error') && (
            <button
              type="button"
              onClick={onOpenApiSettings}
              className="mt-3 px-3.5 py-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/10 hover:bg-[#F59E0B]/18 text-[#FEF3C7] text-[11px] font-medium tracking-wide transition-all active:scale-[0.97] cursor-pointer"
            >
              {status === 'no_api_key'
                ? 'Ayarlar > API’ler üzerinden anahtar ekle'
                : `${statusDetail || 'Yeniden dene'} · API Ayarları`}
            </button>
          )}

          {/* Subtle ephemeral transcript caption */}
          {lastCaption && (
            <p className="mt-2.5 max-w-md text-xs text-[#94A3B8] line-clamp-2 leading-relaxed">
              <span className="text-[#F59E0B] font-medium mr-1.5">
                {lastCaption.role === 'user' ? 'Sen:' : 'Pedro:'}
              </span>
              {lastCaption.text}
            </p>
          )}
        </div>
      </main>

      {/* Optional Compact Inline Text Input Drawer (when Keyboard is toggled) */}
      {keyboardOpen && (
        <form
          onSubmit={handleSubmitText}
          className="relative z-20 mx-auto mb-2.5 w-[min(92vw,420px)] flex items-center gap-2 rounded-2xl bg-[#0D0E12]/95 border border-white/[0.1] backdrop-blur-xl px-3 py-2 shadow-[0_12px_36px_rgba(0,0,0,0.65)]"
        >
          <input
            type="text"
            autoFocus
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Pedro’ya yaz..."
            aria-label="Pedro’ya mesaj yaz"
            className="selectable-text flex-1 min-w-0 bg-transparent text-sm text-[#F8FAFC] placeholder-[#64748B] focus:outline-none px-1"
          />
          <button
            type="submit"
            disabled={!textDraft.trim()}
            aria-label="Gönder"
            className="w-8 h-8 rounded-xl bg-[#F59E0B] hover:bg-[#FBBF24] disabled:opacity-40 text-[#050507] flex items-center justify-center transition-all active:scale-[0.95] cursor-pointer shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      )}

      {/* Bottom Floating Dark Glass Control Pill Bar */}
      <footer className="relative z-20 shrink-0 pb-6 sm:pb-8 flex items-center justify-center px-4">
        <div className="inline-flex items-center rounded-full bg-[#0D0E12]/88 border border-white/[0.1] backdrop-blur-2xl shadow-[0_14px_40px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1.5 gap-1">
          {/* Keyboard Input Toggle */}
          <button
            type="button"
            onClick={() => setKeyboardOpen((prev) => !prev)}
            aria-label="Yazılı giriş"
            title="Yazılı giriş"
            className={`w-12 h-10 sm:w-11 sm:h-9 rounded-full flex items-center justify-center transition-all active:scale-[0.94] cursor-pointer ${
              keyboardOpen
                ? 'bg-[#F59E0B]/18 text-[#FEF3C7]'
                : 'text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.06]'
            }`}
          >
            <Keyboard className="w-[18px] h-[18px]" />
          </button>

          <span className="h-5 w-px bg-white/[0.08]" aria-hidden="true" />

          {/* Microphone / Mute Primary Button */}
          <button
            type="button"
            onClick={handleToggleMic}
            aria-label={isLiveActive && !muted ? 'Mikrofonu sessize al' : 'Mikrofonu aç'}
            title={isLiveActive && !muted ? 'Mikrofonu sessize al' : 'Mikrofonu aç'}
            className={`w-12 h-10 sm:w-11 sm:h-9 rounded-full flex items-center justify-center transition-all active:scale-[0.94] cursor-pointer ${
              isLiveActive && !muted
                ? 'bg-[#F59E0B]/18 text-[#FEF3C7] shadow-[0_0_18px_rgba(245,158,11,0.22)]'
                : muted
                  ? 'text-[#FCA5A5] hover:bg-[#EF4444]/15'
                  : 'text-[#FBBF24] hover:bg-[#F59E0B]/12'
            }`}
          >
            {muted ? (
              <MicOff className="w-[18px] h-[18px]" />
            ) : (
              <Mic className="w-[18px] h-[18px]" />
            )}
          </button>

          <span className="h-5 w-px bg-white/[0.08]" aria-hidden="true" />

          {/* End / Close Session */}
          <button
            type="button"
            onClick={handleCloseSession}
            aria-label="Oturumu kapat"
            title="Oturumu kapat"
            className="w-12 h-10 sm:w-11 sm:h-9 rounded-full flex items-center justify-center text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.06] transition-all active:scale-[0.94] cursor-pointer"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>
      </footer>

      {/* Faz 2: Universal Draggable Dynamic Floating Panels */}
      <DynamicPanelEngine
        panels={panels}
        onFocus={handleFocusPanel}
        onUpdate={handleUpdatePanel}
        onClose={handleClosePanel}
      />

      {/* Faz 2: Live Task Monitor (bottom-right draggable dark-glass card) */}
      <TaskMonitor
        visible={monitorVisible}
        logs={monitorLogs}
        files={monitorFiles}
        confirmRequest={confirmRequest}
        onDismiss={() => setMonitorVisible(false)}
      />
    </div>
  );
}
