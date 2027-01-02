import {
  DynamicPanelArrangeMode,
  DynamicPanelContentType,
  DynamicPanelItem,
  computeTiledLayouts,
} from './DynamicPanelEngine';
import {
  PedroGeminiLiveClient,
  PedroLiveStatus,
  PedroToolCall,
  getSharedPedroLiveClient,
} from './geminiLive';
import {
  API_VAULT_UPDATED_EVENT,
  advanceActiveKeyAfterFailure,
  callExternalApi,
  getActiveKey,
  getActiveVaultSummaryForPrompt,
  getPrimaryGeminiEntryFromVault,
  getPrimaryGeminiKeyFromVault,
  listConfiguredApis,
  recordVaultKeyError,
} from './apiVault';
import { getActiveConnectorsSummaryForPrompt } from './connectors';
import {
  deleteMemory,
  ensurePedroMemoryAccess,
  listMemoryFiles,
  loadBootstrapMemoryContext,
  readMemory,
  updateMemory,
  writeMemory,
} from './pedroMemory';
import { loadPedroVoice } from './pedroStorage';
import { TaskConfirmRequest, TaskFileChip, TaskLogEntry } from './TaskMonitor';
import {
  isVoicePrintEnabled,
  loadVoicePrintProfile,
  verifySpeakerWithLiveSample,
} from './voicePrint';
import { notifyWakeWordSessionActive } from './wakeWordBridge';
import {
  MediaCommandType,
  VolumeActionType,
  VolumeStreamType,
  connectBluetoothDevice,
  listBluetoothDevices,
  playDeviceMusic,
  sendDeviceMediaControl,
  setDeviceVolume,
} from './deviceControlBridge';
import {
  OverlayOrbState,
  OverlayServiceState,
  captureSingleScreenFrame,
  disableOverlayMode,
  enableOverlayMode,
  getOverlayServiceState,
  subscribeOverlayEvents,
  syncOverlayOrbState,
} from './overlayBridge';

const VALID_PANEL_TYPES = new Set<DynamicPanelContentType>([
  'table',
  'list',
  'markdown',
  'html',
  'chart',
  'gallery',
  'image',
  'code',
  'sources',
]);

function toPanelContentType(raw: unknown): DynamicPanelContentType {
  const val = String(raw || '').toLowerCase() as DynamicPanelContentType;
  return VALID_PANEL_TYPES.has(val) ? val : 'markdown';
}

export interface PedroSessionSnapshot {
  status: PedroLiveStatus;
  statusDetail: string;
  muted: boolean;
  isProcessing: boolean;
  lastCaption: { role: 'user' | 'model'; text: string } | null;
  voiceWarning: string;
  panels: DynamicPanelItem[];
  monitorVisible: boolean;
  monitorLogs: TaskLogEntry[];
  monitorFiles: TaskFileChip[];
  confirmRequest: TaskConfirmRequest | null;
  overlayState: OverlayServiceState;
  overlayNotice: string;
}

class PedroSingleSessionController {
  private listeners = new Set<() => void>();
  private initialized = false;
  private client: PedroGeminiLiveClient | null = null;

  private zCounter = 40;
  private activeGeminiEntryId: string | null = null;
  private failoverAttempts = new Set<string>();
  private toolBusyCount = 0;
  private voiceWarningTimer: number | null = null;
  private captionTimer: number | null = null;
  private overlayNoticeTimer: number | null = null;
  private unsubOverlayEvents: (() => void) | null = null;

  private snapshot: PedroSessionSnapshot = {
    status:
      getPrimaryGeminiKeyFromVault() || getActiveKey('gemini') ? 'idle' : 'no_api_key',
    statusDetail: '',
    muted: false,
    isProcessing: false,
    lastCaption: null,
    voiceWarning: '',
    panels: [],
    monitorVisible: false,
    monitorLogs: [],
    monitorFiles: [],
    confirmRequest: null,
    overlayState: {
      enabled: false,
      running: false,
      hasPermission: false,
      state: 'idle',
      nativeSupported: false,
    },
    overlayNotice: '',
  };

  public ensureInitialized(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.client = getSharedPedroLiveClient({
      onStatusChange: (next, detail) => {
        if (next === 'listening' || next === 'speaking') {
          this.failoverAttempts.clear();
        }
        this.updateSnapshot((prev) => ({
          ...prev,
          status: next,
          statusDetail: detail || '',
        }));
      },
      onTranscript: (role, text) => {
        this.showCaption(role, text);
      },
      onToolCall: (call) => this.handleToolCall(call),
      onSearchStatus: (message, sources) => {
        this.appendTaskLog(message, sources && sources.length > 0 ? 'done' : 'running');
      },
      onKeyError: (info) => {
        const failedId = this.activeGeminiEntryId;
        console.error('[PedroSession] Live key/session error:', {
          failedId,
          kind: info.kind,
          code: info.code,
          reason: info.reason,
        });

        if (failedId && failedId !== 'legacy-gemini') {
          this.failoverAttempts.add(failedId);
          recordVaultKeyError(failedId, info.reason, info.kind, info.code);
        }

        const nextEntry = advanceActiveKeyAfterFailure(
          'gemini',
          failedId || '',
          this.failoverAttempts
        );

        if (
          nextEntry &&
          nextEntry.id !== failedId &&
          !this.failoverAttempts.has(nextEntry.id)
        ) {
          this.failoverAttempts.add(nextEntry.id);
          const logPrefix =
            info.kind === 'quota'
              ? `Kota doldu (${info.reason})`
              : info.kind === 'auth'
                ? `Yetki/Anahtar hatası (${info.reason})`
                : info.kind === 'model'
                  ? `Model desteklenmedi (${info.reason})`
                  : `Bağlantı hatası (${info.reason})`;
          this.appendTaskLog(
            `${logPrefix} → Yedek API (${nextEntry.label} · ${nextEntry.index + 1}/${nextEntry.total})`,
            'running'
          );
          void this.connectWithContext(nextEntry.key, nextEntry.id, false);
          return true;
        }

        const triedCount = Math.max(1, this.failoverAttempts.size);
        this.appendTaskLog(
          `Bağlantı başarısız (${triedCount} anahtar denendi): ${info.reason}`,
          'error'
        );
        return false;
      },
      onError: (msg) => {
        this.updateSnapshot((prev) => ({
          ...prev,
          statusDetail: msg,
        }));
      },
    });

    this.syncGeminiKeyStatus();
    void this.refreshOverlayState();
    void notifyWakeWordSessionActive(this.isSessionBlockingWakeWord(this.snapshot));

    if (typeof window !== 'undefined') {
      const handleVaultSync = () => this.syncGeminiKeyStatus();
      const handleFocus = () => {
        this.syncGeminiKeyStatus();
        void this.refreshOverlayState();
      };
      window.addEventListener(API_VAULT_UPDATED_EVENT, handleVaultSync);
      window.addEventListener('storage', handleVaultSync);
      window.addEventListener('focus', handleFocus);
    }

    void subscribeOverlayEvents({
      onAction: (action) => {
        if (action === 'toggleMic') {
          void this.toggleMic();
        } else if (action === 'closeOverlay') {
          this.appendTaskLog('Yüzen çekirdek kapatıldı', 'done');
          void this.refreshOverlayState();
        } else if (action === 'overlayShown' || action === 'overlayHidden') {
          void this.refreshOverlayState();
        }
      },
      onPermissionChanged: () => {
        void this.refreshOverlayState();
      },
    }).then((unsub) => {
      this.unsubOverlayEvents = unsub;
    });
  }

  public subscribe(listener: () => void): () => void {
    this.ensureInitialized();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getSnapshot(): PedroSessionSnapshot {
    return this.snapshot;
  }

  public getOrbState(snap: PedroSessionSnapshot = this.snapshot): OverlayOrbState {
    if (snap.status === 'speaking') return 'speaking';
    if (snap.isProcessing) return 'thinking';
    if (snap.status === 'listening' && !snap.muted) return 'listening';
    return 'idle';
  }

  private computeIsProcessing(snap: PedroSessionSnapshot): boolean {
    return (
      snap.status === 'connecting' ||
      snap.status === 'reconnecting' ||
      this.toolBusyCount > 0 ||
      snap.monitorLogs.some((l) => l.status === 'running')
    );
  }

  private isSessionBlockingWakeWord(snap: PedroSessionSnapshot): boolean {
    const liveActive =
      snap.status === 'connecting' ||
      snap.status === 'reconnecting' ||
      snap.status === 'ready' ||
      snap.status === 'listening' ||
      snap.status === 'speaking';
    const overlayActive = Boolean(snap.overlayState.enabled || snap.overlayState.running);
    return liveActive || overlayActive;
  }

  private updateSnapshot(updater: (prev: PedroSessionSnapshot) => PedroSessionSnapshot): void {
    const prev = this.snapshot;
    const draft = updater(prev);
    const nextIsProcessing = this.computeIsProcessing(draft);
    const next: PedroSessionSnapshot =
      draft.isProcessing === nextIsProcessing
        ? draft
        : { ...draft, isProcessing: nextIsProcessing };
    this.snapshot = next;

    const prevOrb = this.getOrbState(prev);
    const nextOrb = this.getOrbState(next);
    if (prevOrb !== nextOrb) {
      void syncOverlayOrbState(nextOrb);
    }

    const prevBlocked = this.isSessionBlockingWakeWord(prev);
    const nextBlocked = this.isSessionBlockingWakeWord(next);
    if (prevBlocked !== nextBlocked) {
      void notifyWakeWordSessionActive(nextBlocked);
    }

    for (const listener of this.listeners) {
      listener();
    }
  }

  public syncGeminiKeyStatus(): void {
    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
      this.activeGeminiEntryId = null;
      this.updateSnapshot((prev) => ({
        ...prev,
        status: prev.status === 'idle' || prev.status === 'no_api_key' ? 'no_api_key' : prev.status,
      }));
    } else {
      this.activeGeminiEntryId = geminiEntry.id;
      this.updateSnapshot((prev) => ({
        ...prev,
        status: prev.status === 'no_api_key' ? 'idle' : prev.status,
        statusDetail:
          prev.statusDetail === 'Gemini Live API anahtarı girilmemiş.' ? '' : prev.statusDetail,
      }));
    }
  }

  public async refreshOverlayState(): Promise<OverlayServiceState> {
    const st = await getOverlayServiceState();
    this.updateSnapshot((prev) => ({
      ...prev,
      overlayState: st,
    }));
    void syncOverlayOrbState(this.getOrbState());
    return st;
  }

  public async toggleOverlay(): Promise<void> {
    this.ensureInitialized();
    const cur = this.snapshot.overlayState;
    const isCurrentlyActive = cur.enabled || cur.running;
    if (isCurrentlyActive) {
      const res = await disableOverlayMode();
      await this.refreshOverlayState();
      this.showOverlayNotice(res.ok ? 'Yüzen çekirdek kapatıldı.' : '');
      return;
    }

    const orbState = this.getOrbState();
    const res = await enableOverlayMode(orbState);
    await this.refreshOverlayState();
    if (res.permissionRequired) {
      this.showOverlayNotice(
        res.openedSettings
          ? 'Ekran üzerinde gösterme izni açıldı; onayladığınızda çekirdek hemen gelir.'
          : 'Diğer uygulamaların üzerinde gösterme izni gerekli.'
      );
    } else if (res.enabled) {
      this.showOverlayNotice('Yüzen çekirdek aktif (tek Pedro oturumu).');
    }
  }

  private showOverlayNotice(msg: string): void {
    this.updateSnapshot((prev) => ({ ...prev, overlayNotice: msg }));
    if (this.overlayNoticeTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.overlayNoticeTimer);
    }
    if (msg && typeof window !== 'undefined') {
      this.overlayNoticeTimer = window.setTimeout(() => {
        this.overlayNoticeTimer = null;
        this.updateSnapshot((prev) => ({ ...prev, overlayNotice: '' }));
      }, 4200);
    }
  }

  private showVoiceWarning(message: string): void {
    this.updateSnapshot((prev) => ({ ...prev, voiceWarning: message }));
    if (this.voiceWarningTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.voiceWarningTimer);
    }
    if (typeof window !== 'undefined') {
      this.voiceWarningTimer = window.setTimeout(() => {
        this.voiceWarningTimer = null;
        this.updateSnapshot((prev) => ({ ...prev, voiceWarning: '' }));
      }, 4200);
    }
  }

  private showCaption(role: 'user' | 'model', text: string): void {
    const trimmed = text.trim();
    if (!trimmed) return;
    this.updateSnapshot((prev) => ({
      ...prev,
      lastCaption: { role, text: trimmed.slice(0, 140) },
    }));
    if (this.captionTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.captionTimer);
    }
    if (typeof window !== 'undefined') {
      this.captionTimer = window.setTimeout(() => {
        this.captionTimer = null;
        this.updateSnapshot((prev) => ({ ...prev, lastCaption: null }));
      }, 5500);
    }
  }

  public appendTaskLog(text: string, logStatus: TaskLogEntry['status'] = 'done'): void {
    this.updateSnapshot((prev) => ({
      ...prev,
      monitorVisible: true,
      monitorLogs: [
        ...prev.monitorLogs.slice(-14),
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text,
          status: logStatus,
          timestamp: Date.now(),
        },
      ],
    }));
  }

  public dismissMonitor(): void {
    this.updateSnapshot((prev) => ({ ...prev, monitorVisible: false }));
  }

  public focusPanel(id: string): void {
    this.zCounter += 1;
    const nextZ = this.zCounter;
    this.updateSnapshot((prev) => ({
      ...prev,
      panels: prev.panels.map((p) => (p.id === id ? { ...p, zIndex: nextZ } : p)),
    }));
  }

  public updatePanel(id: string, patch: Partial<DynamicPanelItem>): void {
    this.updateSnapshot((prev) => ({
      ...prev,
      panels: prev.panels.map((p) => (p.id === id ? { ...p, ...patch } : p)),
    }));
  }

  public closePanel(id: string): void {
    this.updateSnapshot((prev) => ({
      ...prev,
      panels: prev.panels.map((p) => (p.id === id ? { ...p, closing: true } : p)),
    }));
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        this.updateSnapshot((prev) => ({
          ...prev,
          panels: prev.panels.filter((p) => p.id !== id),
        }));
      }, 190);
    }
  }

  public arrangePanels(mode: DynamicPanelArrangeMode, targetId?: string): void {
    if (mode === 'closeAll') {
      this.updateSnapshot((prev) => ({
        ...prev,
        panels: prev.panels.map((p) => ({ ...p, closing: true })),
      }));
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          this.updateSnapshot((prev) => ({ ...prev, panels: [] }));
        }, 190);
      }
      this.appendTaskLog('Tüm pencereler kapatıldı', 'done');
      return;
    }

    if (mode === 'minimizeAll') {
      this.updateSnapshot((prev) => ({
        ...prev,
        panels: prev.panels.map((p) => ({ ...p, minimized: true, maximized: false })),
      }));
      this.appendTaskLog('Tüm pencereler docka indirildi', 'done');
      return;
    }

    if (mode === 'focus' && targetId) {
      this.zCounter += 1;
      const nextZ = this.zCounter;
      this.updateSnapshot((prev) => ({
        ...prev,
        panels: prev.panels.map((p) =>
          p.id === targetId ? { ...p, minimized: false, closing: false, zIndex: nextZ } : p
        ),
      }));
      return;
    }

    if (mode === 'tile') {
      this.updateSnapshot((prev) => {
        const layoutMap = computeTiledLayouts(prev.panels);
        return {
          ...prev,
          panels: prev.panels.map((p) => {
            const rect = layoutMap.get(p.id);
            if (!rect) return p;
            return {
              ...p,
              minimized: false,
              maximized: false,
              snap: 'none',
              position: { x: rect.x, y: rect.y },
              size: { width: rect.width, height: rect.height },
            };
          }),
        };
      });
      this.appendTaskLog('Pencereler ızgara düzeninde dizildi', 'done');
      return;
    }

    if (mode === 'cascade') {
      this.updateSnapshot((prev) => {
        const vpW = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const vpH = typeof window !== 'undefined' ? window.innerHeight : 768;
        const cardW = Math.min(460, Math.max(280, vpW - 64));
        const cardH = Math.min(360, Math.max(220, vpH - 180));
        return {
          ...prev,
          panels: prev.panels.map((p, idx) => {
            this.zCounter += 1;
            const step = (idx % 6) * 28;
            return {
              ...p,
              minimized: false,
              maximized: false,
              snap: 'none',
              position: {
                x: Math.max(12, Math.round((vpW - cardW) / 3) + step),
                y: 72 + step,
              },
              size: { width: cardW, height: cardH },
              zIndex: this.zCounter,
            };
          }),
        };
      });
      this.appendTaskLog('Pencereler basamaklı dizildi', 'done');
    }
  }

  public sampleWaveform = (out: Float32Array): number => {
    return this.client ? this.client.sampleWaveform(out) : 0;
  };

  public async connectWithContext(
    geminiKey: string,
    entryId?: string | null,
    enforceVoicePrint = false
  ): Promise<void> {
    this.ensureInitialized();
    const client = this.client;
    if (!client) return;

    void notifyWakeWordSessionActive(true);

    if (enforceVoicePrint && isVoicePrintEnabled() && loadVoicePrintProfile()) {
      this.appendTaskLog('Ses izi doğrulanıyor...', 'running');
      const check = await verifySpeakerWithLiveSample(1150);
      if (!check.allowed) {
        this.appendTaskLog('Yabancı Ses Yok Sayıldı', 'error');
        this.showVoiceWarning('Yabancı Ses Yok Sayıldı');
        void notifyWakeWordSessionActive(this.isSessionBlockingWakeWord(this.snapshot));
        return;
      }
      this.appendTaskLog(`Ses izi doğrulandı (%${Math.round(check.score * 100)})`, 'done');
    }

    this.activeGeminiEntryId = entryId ?? null;
    const voiceName = loadPedroVoice();
    const memoryContext = await loadBootstrapMemoryContext();
    const vaultSummary = getActiveVaultSummaryForPrompt();
    const connectorSummary = getActiveConnectorsSummaryForPrompt();
    const apiVaultContext = [
      vaultSummary,
      connectorSummary ? `[BAĞLI KONEKTÖRLER]\n${connectorSummary}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    this.updateSnapshot((prev) => ({ ...prev, muted: false }));
    client.setMuted(false);
    await client.connect(geminiKey, { voiceName, memoryContext, apiVaultContext });
  }

  public async triggerWakeWordStart(): Promise<void> {
    this.ensureInitialized();
    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
      this.updateSnapshot((prev) => ({
        ...prev,
        status: 'no_api_key',
        statusDetail: 'Gemini Live API anahtarı girilmemiş.',
      }));
      return;
    }
    this.failoverAttempts.clear();
    await this.connectWithContext(geminiEntry.key, geminiEntry.id, true);
  }

  public async toggleMic(): Promise<void> {
    this.ensureInitialized();
    const client = this.client;
    if (!client) return;

    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
      this.updateSnapshot((prev) => ({
        ...prev,
        status: 'no_api_key',
        statusDetail: 'Gemini Live API anahtarı girilmemiş.',
      }));
      return;
    }

    const st = this.snapshot.status;
    if (
      st === 'idle' ||
      st === 'error' ||
      st === 'no_api_key' ||
      st === 'mic_permission_denied'
    ) {
      this.failoverAttempts.clear();
      await this.connectWithContext(geminiEntry.key, geminiEntry.id, true);
      return;
    }

    const nextMuted = !this.snapshot.muted;
    this.updateSnapshot((prev) => ({ ...prev, muted: nextMuted }));
    client.setMuted(nextMuted);
  }

  public closeSession(): void {
    this.ensureInitialized();
    this.client?.disconnect();
    this.failoverAttempts.clear();
    const geminiKey = getPrimaryGeminiKeyFromVault();
    this.updateSnapshot((prev) => ({
      ...prev,
      muted: false,
      status: geminiKey ? 'idle' : 'no_api_key',
      statusDetail: '',
    }));
  }

  public async sendText(rawText: string): Promise<boolean> {
    this.ensureInitialized();
    const clean = rawText.trim();
    if (!clean) return false;

    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
      this.updateSnapshot((prev) => ({
        ...prev,
        status: 'no_api_key',
        statusDetail: 'Gemini Live API anahtarı girilmemiş.',
      }));
      return false;
    }

    const client = this.client;
    if (!client) return false;

    const st = this.snapshot.status;
    if (
      st === 'idle' ||
      st === 'error' ||
      st === 'no_api_key' ||
      st === 'mic_permission_denied'
    ) {
      this.failoverAttempts.clear();
      await this.connectWithContext(geminiEntry.key, geminiEntry.id, false);
    }

    const sent = client.sendTextMessage(clean);
    if (!sent) {
      this.showCaption('user', clean);
    }
    return sent;
  }

  private async handleToolCall(call: PedroToolCall): Promise<unknown> {
    const args = call.args || {};

    if (call.name === 'inspectScreen') {
      this.toolBusyCount += 1;
      this.appendTaskLog('Ekran karesi alınıyor (tek seferlik)...', 'running');
      try {
        const frame = await captureSingleScreenFrame();
        if (!frame.ok || !frame.base64) {
          this.appendTaskLog(
            frame.error || 'Ekran karesi alınamadı',
            'error'
          );
          return {
            ok: false,
            captured: false,
            permissionDenied: Boolean(frame.permissionDenied),
            error: frame.error || 'Ekran karesi yakalanamadı.',
          };
        }

        const sent = this.client?.sendImageFrame(
          frame.base64,
          frame.mimeType || 'image/jpeg'
        );
        if (!sent) {
          this.appendTaskLog('Ekran karesi oturuma gönderilemedi', 'error');
          return {
            ok: false,
            captured: false,
            error: 'Canlı Pedro oturumu kapalı olduğu için kare gönderilemedi.',
          };
        }

        const dims =
          frame.width && frame.height ? `${frame.width}×${frame.height}` : '720p';
        this.appendTaskLog(`Ekran karesi analiz ediliyor (${dims})`, 'done');
        return {
          ok: true,
          captured: true,
          width: frame.width ?? 720,
          height: frame.height ?? 1280,
          mimeType: frame.mimeType || 'image/jpeg',
          instruction:
            'Anlık tek ekran karesi oturuma eklendi. Yalnızca karede gerçekten gördüğün butonun adını ve konumunu tek, net bir adımla söyle.',
        };
      } finally {
        this.toolBusyCount = Math.max(0, this.toolBusyCount - 1);
        this.updateSnapshot((prev) => prev);
      }
    }

    if (call.name === 'openPanel') {
      const panelId =
        typeof args.id === 'string' && args.id.trim()
          ? args.id.trim()
          : `panel-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const title =
        typeof args.title === 'string' && args.title.trim() ? args.title.trim() : 'Pedro Panel';
      const contentType = toPanelContentType(args.contentType);
      const badge = typeof args.badge === 'string' && args.badge.trim() ? args.badge.trim() : undefined;
      const pinned = Boolean(args.pinned);
      const rawPos = args.position as { x?: number; y?: number } | undefined;
      const rawSize = args.size as { width?: number; height?: number } | undefined;

      this.zCounter += 1;
      const nextZ = this.zCounter;

      this.updateSnapshot((prev) => {
        const offset = (prev.panels.length % 5) * 26;
        const vpW = typeof window !== 'undefined' ? window.innerWidth : 1024;
        const defaultW = Math.min(
          contentType === 'chart' || contentType === 'table' ? 500 : 440,
          Math.max(280, vpW - 32)
        );
        const nextItem: DynamicPanelItem = {
          id: panelId,
          title,
          contentType,
          badge,
          pinned,
          data: args.data ?? '',
          position: {
            x:
              typeof rawPos?.x === 'number'
                ? rawPos.x
                : Math.max(12, Math.round((vpW - defaultW) / 2) + offset),
            y: typeof rawPos?.y === 'number' ? rawPos.y : 84 + offset,
          },
          size: {
            width: typeof rawSize?.width === 'number' ? rawSize.width : defaultW,
            height:
              typeof rawSize?.height === 'number'
                ? rawSize.height
                : contentType === 'chart'
                  ? 340
                  : 330,
          },
          minimized: false,
          maximized: false,
          snap: 'none',
          zIndex: nextZ,
          closing: false,
        };
        const exists = prev.panels.some((p) => p.id === panelId);
        return {
          ...prev,
          panels: exists
            ? prev.panels.map((p) => (p.id === panelId ? nextItem : p))
            : [...prev.panels, nextItem],
        };
      });

      this.appendTaskLog(`Panel açıldı: ${title}`, 'done');
      return { ok: true, id: panelId };
    }

    if (call.name === 'updatePanel') {
      const panelId = typeof args.id === 'string' ? args.id.trim() : '';
      if (!panelId) return { ok: false, error: 'Geçersiz panel id.' };
      this.zCounter += 1;
      const nextZ = this.zCounter;

      this.updateSnapshot((prev) => ({
        ...prev,
        panels: prev.panels.map((p) => {
          if (p.id !== panelId) return p;
          const rawPos = args.position as { x?: number; y?: number } | undefined;
          const rawSize = args.size as { width?: number; height?: number } | undefined;
          return {
            ...p,
            title: typeof args.title === 'string' && args.title.trim() ? args.title.trim() : p.title,
            badge: typeof args.badge === 'string' ? args.badge.trim() || undefined : p.badge,
            pinned: typeof args.pinned === 'boolean' ? args.pinned : p.pinned,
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
        }),
      }));

      this.appendTaskLog(`Panel güncellendi: ${panelId}`, 'done');
      return { ok: true, id: panelId };
    }

    if (call.name === 'closePanel') {
      const panelId = typeof args.id === 'string' ? args.id.trim() : '';
      if (!panelId) return { ok: false, error: 'Geçersiz panel id.' };
      this.closePanel(panelId);
      this.appendTaskLog(`Panel kapatıldı: ${panelId}`, 'done');
      return { ok: true, id: panelId };
    }

    if (call.name === 'arrangePanels') {
      const rawMode = String(args.mode || 'tile') as DynamicPanelArrangeMode;
      const targetId = typeof args.targetId === 'string' ? args.targetId.trim() : undefined;
      const validModes: DynamicPanelArrangeMode[] = [
        'tile',
        'cascade',
        'minimizeAll',
        'closeAll',
        'focus',
      ];
      if (!validModes.includes(rawMode)) {
        return { ok: false, error: 'Geçersiz arrangePanels modu.' };
      }
      this.arrangePanels(rawMode, targetId);
      return { ok: true, mode: rawMode };
    }

    if (call.name === 'readMemory') {
      const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
      const res = await readMemory({ fileName });
      this.appendTaskLog(
        res.ok ? `Hafıza okundu: ${res.fileName}` : `Hafıza bulunamadı: ${fileName}`,
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'writeMemory') {
      const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
      const content = typeof args.content === 'string' ? args.content : '';
      const res = await writeMemory({ fileName, content });
      this.appendTaskLog(`Hafızaya yazıldı: ${res.fileName}`, res.ok ? 'done' : 'error');
      if (res.permissionRequired) {
        this.updateSnapshot((prev) => ({
          ...prev,
          confirmRequest: {
            id: `mem-perm-${Date.now()}`,
            title: 'Depolama İzni Gerekli',
            description: 'Pedro/ klasörüne kalıcı yazma için izin verilsin mi?',
            confirmLabel: 'İzin Ver',
            cancelLabel: 'Sonra',
            onConfirm: () => {
              this.updateSnapshot((p) => ({ ...p, confirmRequest: null }));
              void ensurePedroMemoryAccess().then((perm) => {
                this.appendTaskLog(
                  perm.granted ? 'Pedro/ klasör izni onaylandı.' : 'Yerel bellek kullanılıyor.',
                  perm.granted ? 'done' : 'error'
                );
              });
            },
            onCancel: () => {
              this.updateSnapshot((p) => ({ ...p, confirmRequest: null }));
            },
          },
        }));
      }
      return res;
    }

    if (call.name === 'updateMemory') {
      const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
      const oldText = typeof args.oldText === 'string' ? args.oldText : '';
      const newText = typeof args.newText === 'string' ? args.newText : '';
      const res = await updateMemory({ fileName, oldText, newText });
      this.appendTaskLog(`Hafıza güncellendi: ${res.fileName}`, res.ok ? 'done' : 'error');
      return res;
    }

    if (call.name === 'deleteMemory') {
      const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
      const targetText = typeof args.targetText === 'string' ? args.targetText : '';
      const res = await deleteMemory({ fileName, targetText });
      this.appendTaskLog(
        targetText ? `Hafızadan silindi: ${res.fileName}` : `Dosya silindi: ${res.fileName}`,
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'listMemoryFiles') {
      const res = await listMemoryFiles();
      this.appendTaskLog(
        `Hafıza dosyaları listelendi (${res.files?.length ?? 0})`,
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'listConfiguredApis') {
      const res = listConfiguredApis();
      this.appendTaskLog(`Aktif API listesi okundu (${res.apis.length})`, 'done');
      return res;
    }

    if (call.name === 'callExternalApi') {
      const apiName = typeof args.apiName === 'string' ? args.apiName : 'API';
      this.appendTaskLog(`API Çağrısı: ${apiName}...`, 'running');
      const res = await callExternalApi(
        {
          apiName,
          url: typeof args.url === 'string' ? args.url : '',
          method: typeof args.method === 'string' ? args.method : 'GET',
          headers:
            args.headers && typeof args.headers === 'object'
              ? (args.headers as Record<string, string>)
              : undefined,
          body: args.body,
        },
        {
          onFailover: (fromLabel, toLabel, reason) => {
            this.appendTaskLog(
              `${reason || 'API Hatası'} → Yedek API'ye geçildi (${fromLabel} → ${toLabel})`,
              'running'
            );
          },
        }
      );
      this.appendTaskLog(
        res.ok
          ? `API Yanıtı: ${res.apiName || apiName} (${res.status ?? 200})`
          : `API Hatası (${res.apiName || apiName}): ${res.error || `HTTP ${res.status ?? '—'}`}`,
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'listBluetoothDevices') {
      this.appendTaskLog('Bluetooth cihazları taranıyor...', 'running');
      const res = await listBluetoothDevices();
      this.appendTaskLog(
        res.ok
          ? `Bluetooth: ${res.devices.length} eşleşmiş cihaz`
          : res.message || 'Bluetooth listesi alınamadı',
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'connectBluetooth') {
      const deviceQuery =
        typeof args.deviceQuery === 'string'
          ? args.deviceQuery
          : typeof args.query === 'string'
            ? args.query
            : '';
      this.appendTaskLog(
        deviceQuery ? `Bluetooth bağlanıyor: ${deviceQuery}...` : 'Bluetooth cihaza bağlanıyor...',
        'running'
      );
      const res = await connectBluetoothDevice(deviceQuery);
      this.appendTaskLog(
        res.message ||
          (res.connected
            ? `Bağlandı: ${res.deviceName || deviceQuery || 'Cihaz'}`
            : 'Bluetooth bağlantısı başlatılamadı'),
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'setVolume') {
      const rawAction =
        typeof args.action === 'string' ? (args.action as VolumeActionType) : undefined;
      const rawStream =
        typeof args.stream === 'string' ? (args.stream as VolumeStreamType) : 'music';
      const rawLevel =
        typeof args.level === 'number' && Number.isFinite(args.level)
          ? Math.round(args.level)
          : undefined;
      this.appendTaskLog('Ses seviyesi ayarlanıyor...', 'running');
      const res = await setDeviceVolume({
        stream: rawStream,
        action: rawAction,
        level: rawLevel,
      });
      this.appendTaskLog(
        res.message || (res.ok ? `Ses: %${res.level ?? 0}` : 'Ses ayarlanamadı'),
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'playMusic') {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      const app = typeof args.app === 'string' ? args.app.trim() : undefined;
      this.appendTaskLog(
        query ? `Müzik açılıyor: ${query}` : 'Müzik başlatılıyor...',
        'running'
      );
      const res = await playDeviceMusic({ query, app });
      this.appendTaskLog(
        res.message || (res.ok ? `Çalınıyor: ${query}` : 'Müzik açılamadı'),
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    if (call.name === 'mediaControl') {
      const command = (
        typeof args.command === 'string' ? args.command : 'play'
      ) as MediaCommandType;
      const res = await sendDeviceMediaControl(command);
      this.appendTaskLog(
        res.message || `Medya: ${command}`,
        res.ok ? 'done' : 'error'
      );
      return res;
    }

    this.appendTaskLog(`Bilinmeyen araç çağrısı: ${call.name}`, 'error');
    return { ok: false, error: `Desteklenmeyen araç: ${call.name}` };
  }
}

export const pedroSession = new PedroSingleSessionController();
