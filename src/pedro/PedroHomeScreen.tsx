import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Mic, MicOff, PictureInPicture2, Send, X } from 'lucide-react';
import { DynamicPanelEngine } from './DynamicPanelEngine';
import { PedroLiveStatus } from './geminiLive';
import { resolveOverlayStatusBadge } from './overlayBridge';
import { PedroCore } from './PedroCore';
import { pedroSession } from './pedroSession';
import { TaskMonitor } from './TaskMonitor';

interface PedroHomeScreenProps {
  onOpenDrawer: () => void;
  onOpenApiSettings: () => void;
  wakeTriggerNonce?: number;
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
  wakeTriggerNonce = 0,
}: PedroHomeScreenProps) {
  const [snap, setSnap] = useState(() => {
    pedroSession.ensureInitialized();
    return pedroSession.getSnapshot();
  });
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const lastWakeNonceRef = useRef<number>(0);

  useEffect(() => {
    const unsub = pedroSession.subscribe(() => {
      setSnap(pedroSession.getSnapshot());
    });
    void pedroSession.refreshOverlayState();
    return unsub;
  }, []);

  // Auto-start single Pedro Live session when woken by wake phrase or Android Digital Assistant
  useEffect(() => {
    if (wakeTriggerNonce <= 0 || wakeTriggerNonce === lastWakeNonceRef.current) return;
    lastWakeNonceRef.current = wakeTriggerNonce;
    void pedroSession.triggerWakeWordStart();
  }, [wakeTriggerNonce]);

  const {
    status,
    statusDetail,
    muted,
    isProcessing,
    lastCaption,
    voiceWarning,
    panels,
    monitorVisible,
    monitorLogs,
    monitorFiles,
    confirmRequest,
    overlayState,
    overlayNotice,
  } = snap;

  const isLiveActive = status === 'listening' || status === 'speaking' || status === 'ready';
  const overlayBadgeText = resolveOverlayStatusBadge(overlayState);
  const isOverlayActive = overlayBadgeText === 'Aktif (Tek Oturum)';
  const isOverlayPermNeeded = overlayBadgeText === 'İzin Gerekli';

  const handleToggleMic = async () => {
    await pedroSession.toggleMic();
  };

  const handleCloseSession = () => {
    pedroSession.closeSession();
    setKeyboardOpen(false);
  };

  const handleSubmitText = async (e: FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean) return;
    await pedroSession.sendText(clean);
    setTextDraft('');
  };

  const handleToggleOverlay = async () => {
    await pedroSession.toggleOverlay();
  };

  const statusLabel = STATUS_LABELS[status] || 'HAZIR';

  const statusDotClass = useMemo(() => {
    if (status === 'no_api_key' || status === 'error' || status === 'mic_permission_denied') {
      return 'bg-[#EF4444] shadow-[0_0_12px_rgba(239,68,68,0.85)]';
    }
    if (status === 'connecting' || status === 'reconnecting') {
      return 'bg-[#38BDF8] animate-pulse shadow-[0_0_14px_rgba(56,189,248,0.95)]';
    }
    if (status === 'speaking') {
      return 'bg-[#F59E0B] shadow-[0_0_16px_rgba(245,158,11,0.95)] transition-colors duration-500';
    }
    if (status === 'listening') {
      return 'bg-[#38BDF8] shadow-[0_0_16px_rgba(56,189,248,0.95)] transition-colors duration-500';
    }
    return 'bg-[#38BDF8]/80 shadow-[0_0_12px_rgba(56,189,248,0.65)] transition-colors duration-500';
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

        {/* Right: Quick 1-click Overlay status pill (desktop/tablet) + Phone live dot */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleToggleOverlay}
            aria-pressed={isOverlayActive}
            aria-label={`Yüzen Çekirdek (Overlay): ${overlayBadgeText}`}
            className={`hidden sm:inline-flex items-center gap-2 h-10 px-3.5 rounded-full border backdrop-blur-xl text-[11px] font-medium tracking-wide transition-all active:scale-[0.96] cursor-pointer ${
              isOverlayActive
                ? 'bg-[#22D3EE]/14 border-[#22D3EE]/45 text-[#E0F2FE]'
                : isOverlayPermNeeded
                  ? 'bg-[#F59E0B]/14 border-[#F59E0B]/45 text-[#FEF3C7]'
                  : 'bg-[#0D0E12]/85 border-white/[0.1] text-[#CBD5E1] hover:border-white/[0.22]'
            }`}
          >
            <PictureInPicture2 className="w-3.5 h-3.5 shrink-0" />
            <span>Yüzen Çekirdek</span>
            <span className="text-[10px] opacity-80">• {overlayBadgeText}</span>
          </button>

          <div className="sm:hidden flex items-center justify-center w-11 h-11 rounded-full bg-[#0D0E12]/70 border border-[#F59E0B]/20 shadow-[0_0_24px_rgba(245,158,11,0.18)]">
            <span className={`h-3 w-3 rounded-full ${statusDotClass}`} aria-label={statusLabel} />
          </div>
        </div>
      </header>

      {/* Center Stage: Live Animated Pedro Core */}
      <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-2 sm:px-6">
        <div className="w-full flex-1 min-h-[240px] max-h-[62dvh] flex items-center justify-center">
          <PedroCore
            status={status}
            sampleWaveform={pedroSession.sampleWaveform}
            isProcessing={isProcessing}
          />
        </div>

        {/* Status Text + Micro Dots */}
        <div className="shrink-0 flex flex-col items-center text-center mt-1 sm:mt-2 mb-3 sm:mb-4 px-4">
          <div
            className={`font-display text-[12px] sm:text-[13px] font-medium tracking-[0.34em] uppercase transition-colors duration-500 ${
              status === 'no_api_key' || status === 'error' || status === 'mic_permission_denied'
                ? 'text-[#FBBF24]'
                : status === 'speaking'
                  ? 'text-[#FEF3C7]'
                  : status === 'listening'
                    ? 'text-[#BAE6FD]'
                    : 'text-[#CBD5E1]'
            }`}
          >
            {statusLabel}
          </div>

          {/* Delicate indicator dots matching the active blue/amber mode */}
          <div className="mt-2.5 flex items-center gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <span
                key={idx}
                className={`rounded-full transition-all duration-500 ${
                  idx === 3
                    ? status === 'speaking'
                      ? 'h-1.5 w-1.5 bg-[#F59E0B] shadow-[0_0_8px_rgba(245,158,11,0.9)]'
                      : status === 'listening'
                        ? 'h-1.5 w-1.5 bg-[#38BDF8] shadow-[0_0_8px_rgba(56,189,248,0.9)]'
                        : 'h-1 w-1 bg-[#38BDF8]/70'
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

          {/* Temporary warning when a non-owner voice is ignored */}
          {voiceWarning && (
            <div className="mt-3 px-3.5 py-1.5 rounded-full border border-[#EF4444]/40 bg-[#EF4444]/12 text-[#FECACA] text-[11px] font-medium tracking-wide">
              {voiceWarning}
            </div>
          )}

          {/* Overlay permission or activation feedback */}
          {overlayNotice && (
            <div className="mt-2.5 px-3.5 py-1.5 rounded-full border border-[#22D3EE]/35 bg-[#22D3EE]/10 text-[#E0F2FE] text-[11px] font-medium tracking-wide">
              {overlayNotice}
            </div>
          )}

          {/* Graceful API key missing / error action */}
          {status === 'no_api_key' && (
            <button
              type="button"
              onClick={onOpenApiSettings}
              className="mt-3 px-3.5 py-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/10 hover:bg-[#F59E0B]/18 text-[#FEF3C7] text-[11px] font-medium tracking-wide transition-all active:scale-[0.97] cursor-pointer"
            >
              Ayarlar &gt; API’ler üzerinden anahtar ekle
            </button>
          )}
          {status === 'error' && (
            <div className="mt-3 max-w-md flex flex-col items-center gap-2">
              {statusDetail && (
                <p className="px-3 py-1.5 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 text-[#FECACA] text-[11px] leading-snug break-words">
                  {statusDetail}
                </p>
              )}
              <button
                type="button"
                onClick={onOpenApiSettings}
                className="px-3.5 py-1.5 rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/10 hover:bg-[#F59E0B]/18 text-[#FEF3C7] text-[11px] font-medium tracking-wide transition-all active:scale-[0.97] cursor-pointer"
              >
                API Ayarları · Tekrar Dene
              </button>
            </div>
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
      <footer className="relative z-20 shrink-0 pb-6 sm:pb-8 flex flex-col items-center justify-center gap-2 px-4">
        <div className="inline-flex items-center rounded-full bg-[#0D0E12]/88 border border-white/[0.1] backdrop-blur-2xl shadow-[0_14px_40px_rgba(0,0,0,0.72),inset_0_1px_0_rgba(255,255,255,0.06)] px-2 py-1.5 gap-1">
          {/* Keyboard Input Toggle */}
          <button
            type="button"
            onClick={() => setKeyboardOpen((prev) => !prev)}
            aria-label="Yazılı giriş"
            title="Yazılı giriş"
            className={`w-12 h-11 sm:w-11 sm:h-9 rounded-full flex items-center justify-center transition-all active:scale-[0.94] cursor-pointer ${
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
            className={`w-12 h-11 sm:w-11 sm:h-9 rounded-full flex items-center justify-center transition-all active:scale-[0.94] cursor-pointer ${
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

          {/* 1-Click Floating Core Overlay Toggle */}
          <button
            type="button"
            onClick={handleToggleOverlay}
            aria-pressed={isOverlayActive}
            aria-label={`Yüzen Çekirdek (Overlay): ${overlayBadgeText}`}
            title={`Yüzen Çekirdek (Overlay) • ${overlayBadgeText}`}
            className={`w-12 h-11 sm:w-11 sm:h-9 rounded-full flex items-center justify-center transition-all active:scale-[0.94] cursor-pointer ${
              isOverlayActive
                ? 'bg-[#22D3EE]/20 text-[#E0F2FE] shadow-[0_0_18px_rgba(34,211,238,0.24)]'
                : isOverlayPermNeeded
                  ? 'text-[#FBBF24] hover:bg-[#F59E0B]/14'
                  : 'text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.06]'
            }`}
          >
            <PictureInPicture2 className="w-[18px] h-[18px]" />
          </button>

          <span className="h-5 w-px bg-white/[0.08]" aria-hidden="true" />

          {/* End / Close Session */}
          <button
            type="button"
            onClick={handleCloseSession}
            aria-label="Oturumu kapat"
            title="Oturumu kapat"
            className="w-12 h-11 sm:w-11 sm:h-9 rounded-full flex items-center justify-center text-[#CBD5E1] hover:text-[#F8FAFC] hover:bg-white/[0.06] transition-all active:scale-[0.94] cursor-pointer"
          >
            <X className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Compact Phone Overlay Status Text (no extra chrome when idle) */}
        <div className="sm:hidden text-[10.5px] font-medium tracking-wide text-[#94A3B8]">
          Yüzen Çekirdek:{' '}
          <span
            className={
              isOverlayActive
                ? 'text-[#22D3EE]'
                : isOverlayPermNeeded
                  ? 'text-[#FBBF24]'
                  : 'text-[#CBD5E1]'
            }
          >
            {overlayBadgeText}
          </span>
        </div>
      </footer>

      {/* DynamicPanelEngine v2: Multi-Window Dark-Glass System & Mini Dock */}
      <DynamicPanelEngine
        panels={panels}
        onFocus={(id) => pedroSession.focusPanel(id)}
        onUpdate={(id, patch) => pedroSession.updatePanel(id, patch)}
        onClose={(id) => pedroSession.closePanel(id)}
        onArrange={(mode, targetId) => pedroSession.arrangePanels(mode, targetId)}
      />

      {/* Faz 2: Live Task Monitor (bottom-right draggable dark-glass card) */}
      <TaskMonitor
        visible={monitorVisible}
        logs={monitorLogs}
        files={monitorFiles}
        confirmRequest={confirmRequest}
        onDismiss={() => pedroSession.dismissMonitor()}
      />
    </div>
  );
}
