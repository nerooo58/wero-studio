import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, Mic, MicOff, Send, X } from 'lucide-react';
import {
  DynamicPanelArrangeMode,
  DynamicPanelContentType,
  DynamicPanelEngine,
  DynamicPanelItem,
  computeTiledLayouts,
} from './DynamicPanelEngine';
import { PedroGeminiLiveClient, PedroLiveStatus, PedroToolCall } from './geminiLive';
import { PedroCore } from './PedroCore';
import {
  API_VAULT_UPDATED_EVENT,
  callExternalApi,
  getActiveKey,
  getActiveVaultSummaryForPrompt,
  getPrimaryGeminiEntryFromVault,
  getPrimaryGeminiKeyFromVault,
  listConfiguredApis,
  markVaultKeyCooldown,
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
import { TaskConfirmRequest, TaskFileChip, TaskLogEntry, TaskMonitor } from './TaskMonitor';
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

interface PedroHomeScreenProps {
  onOpenDrawer: () => void;
  onOpenApiSettings: () => void;
  wakeTriggerNonce?: number;
}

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
  const clientRef = useRef<PedroGeminiLiveClient | null>(null);
  const [status, setStatus] = useState<PedroLiveStatus>(() => {
    const key = getPrimaryGeminiKeyFromVault() || getActiveKey('gemini');
    return key ? 'idle' : 'no_api_key';
  });
  const [statusDetail, setStatusDetail] = useState<string>('');
  const [muted, setMuted] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [textDraft, setTextDraft] = useState('');
  const [lastCaption, setLastCaption] = useState<{ role: 'user' | 'model'; text: string } | null>(
    null
  );
  const [voiceWarning, setVoiceWarning] = useState<string>('');
  const voiceWarningTimerRef = useRef<number | null>(null);
  const captionTimerRef = useRef<number | null>(null);
  const zCounterRef = useRef<number>(40);
  const activeGeminiEntryIdRef = useRef<string | null>(null);
  const failoverAttemptsRef = useRef<Set<string>>(new Set());
  const connectPedroRef = useRef<
    ((geminiKey: string, entryId?: string | null, enforceVoicePrint?: boolean) => Promise<void>) | null
  >(null);

  const showVoiceWarning = useCallback((message: string) => {
    setVoiceWarning(message);
    if (voiceWarningTimerRef.current !== null) {
      window.clearTimeout(voiceWarningTimerRef.current);
    }
    voiceWarningTimerRef.current = window.setTimeout(() => {
      setVoiceWarning('');
      voiceWarningTimerRef.current = null;
    }, 4200);
  }, []);

  const [panels, setPanels] = useState<DynamicPanelItem[]>([]);
  const [monitorVisible, setMonitorVisible] = useState(false);
  const [monitorLogs, setMonitorLogs] = useState<TaskLogEntry[]>([]);
  const [monitorFiles] = useState<TaskFileChip[]>([]);
  const [confirmRequest, setConfirmRequest] = useState<TaskConfirmRequest | null>(null);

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
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, closing: true } : p)));
    window.setTimeout(() => {
      setPanels((prev) => prev.filter((p) => p.id !== id));
    }, 190);
  }, []);

  const handleArrangePanels = useCallback(
    (mode: DynamicPanelArrangeMode, targetId?: string) => {
      if (mode === 'closeAll') {
        setPanels((prev) => prev.map((p) => ({ ...p, closing: true })));
        window.setTimeout(() => {
          setPanels([]);
        }, 190);
        appendTaskLog('Tüm pencereler kapatıldı', 'done');
        return;
      }

      if (mode === 'minimizeAll') {
        setPanels((prev) => prev.map((p) => ({ ...p, minimized: true, maximized: false })));
        appendTaskLog('Tüm pencereler docka indirildi', 'done');
        return;
      }

      if (mode === 'focus' && targetId) {
        zCounterRef.current += 1;
        const nextZ = zCounterRef.current;
        setPanels((prev) =>
          prev.map((p) =>
            p.id === targetId ? { ...p, minimized: false, closing: false, zIndex: nextZ } : p
          )
        );
        return;
      }

      if (mode === 'tile') {
        setPanels((prev) => {
          const layoutMap = computeTiledLayouts(prev);
          return prev.map((p) => {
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
          });
        });
        appendTaskLog('Pencereler ızgara düzeninde dizildi', 'done');
        return;
      }

      if (mode === 'cascade') {
        setPanels((prev) => {
          const vpW = typeof window !== 'undefined' ? window.innerWidth : 1024;
          const vpH = typeof window !== 'undefined' ? window.innerHeight : 768;
          const cardW = Math.min(460, Math.max(280, vpW - 64));
          const cardH = Math.min(360, Math.max(220, vpH - 180));
          return prev.map((p, idx) => {
            zCounterRef.current += 1;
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
              zIndex: zCounterRef.current,
            };
          });
        });
        appendTaskLog('Pencereler basamaklı dizildi', 'done');
      }
    },
    [appendTaskLog]
  );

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
        const badge = typeof args.badge === 'string' && args.badge.trim() ? args.badge.trim() : undefined;
        const pinned = Boolean(args.pinned);
        const rawPos = args.position as { x?: number; y?: number } | undefined;
        const rawSize = args.size as { width?: number; height?: number } | undefined;

        zCounterRef.current += 1;
        const nextZ = zCounterRef.current;

        setPanels((prev) => {
          const offset = (prev.length % 5) * 26;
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
        handleArrangePanels(rawMode, targetId);
        return { ok: true, mode: rawMode };
      }

      if (call.name === 'readMemory') {
        const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
        return readMemory({ fileName }).then((res) => {
          appendTaskLog(
            res.ok ? `Hafıza okundu: ${res.fileName}` : `Hafıza bulunamadı: ${fileName}`,
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'writeMemory') {
        const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
        const content = typeof args.content === 'string' ? args.content : '';
        return writeMemory({ fileName, content }).then((res) => {
          appendTaskLog(`Hafızaya yazıldı: ${res.fileName}`, res.ok ? 'done' : 'error');
          if (res.permissionRequired) {
            setConfirmRequest({
              id: `mem-perm-${Date.now()}`,
              title: 'Depolama İzni Gerekli',
              description: 'Pedro/ klasörüne kalıcı yazma için izin verilsin mi?',
              confirmLabel: 'İzin Ver',
              cancelLabel: 'Sonra',
              onConfirm: () => {
                setConfirmRequest(null);
                void ensurePedroMemoryAccess().then((perm) => {
                  appendTaskLog(
                    perm.granted ? 'Pedro/ klasör izni onaylandı.' : 'Yerel bellek kullanılıyor.',
                    perm.granted ? 'done' : 'error'
                  );
                });
              },
              onCancel: () => setConfirmRequest(null),
            });
          }
          return res;
        });
      }

      if (call.name === 'updateMemory') {
        const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
        const oldText = typeof args.oldText === 'string' ? args.oldText : '';
        const newText = typeof args.newText === 'string' ? args.newText : '';
        return updateMemory({ fileName, oldText, newText }).then((res) => {
          appendTaskLog(`Hafıza güncellendi: ${res.fileName}`, res.ok ? 'done' : 'error');
          return res;
        });
      }

      if (call.name === 'deleteMemory') {
        const fileName = typeof args.fileName === 'string' ? args.fileName : 'hafiza.md';
        const targetText = typeof args.targetText === 'string' ? args.targetText : '';
        return deleteMemory({ fileName, targetText }).then((res) => {
          appendTaskLog(
            targetText ? `Hafızadan silindi: ${res.fileName}` : `Dosya silindi: ${res.fileName}`,
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'listMemoryFiles') {
        return listMemoryFiles().then((res) => {
          appendTaskLog(
            `Hafıza dosyaları listelendi (${res.files?.length ?? 0})`,
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'listConfiguredApis') {
        const res = listConfiguredApis();
        appendTaskLog(`Aktif API listesi okundu (${res.apis.length})`, 'done');
        return res;
      }

      if (call.name === 'callExternalApi') {
        const apiName = typeof args.apiName === 'string' ? args.apiName : 'API';
        appendTaskLog(`API Çağrısı: ${apiName}...`, 'running');
        return callExternalApi(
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
            onFailover: (fromLabel, toLabel) => {
              appendTaskLog(
                `Kota doldu → Yedek API'ye geçildi (${fromLabel} → ${toLabel})`,
                'running'
              );
            },
          }
        ).then((res) => {
          appendTaskLog(
            res.ok
              ? `API Yanıtı: ${res.apiName || apiName} (${res.status ?? 200})`
              : `API Hatası: ${res.apiName || apiName}`,
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'listBluetoothDevices') {
        appendTaskLog('Bluetooth cihazları taranıyor...', 'running');
        return listBluetoothDevices().then((res) => {
          appendTaskLog(
            res.ok
              ? `Bluetooth: ${res.devices.length} eşleşmiş cihaz`
              : res.message || 'Bluetooth listesi alınamadı',
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'connectBluetooth') {
        const deviceQuery =
          typeof args.deviceQuery === 'string'
            ? args.deviceQuery
            : typeof args.query === 'string'
              ? args.query
              : '';
        appendTaskLog(
          deviceQuery ? `Bluetooth bağlanıyor: ${deviceQuery}...` : 'Bluetooth cihaza bağlanıyor...',
          'running'
        );
        return connectBluetoothDevice(deviceQuery).then((res) => {
          appendTaskLog(
            res.message ||
              (res.connected
                ? `Bağlandı: ${res.deviceName || deviceQuery || 'Cihaz'}`
                : 'Bluetooth bağlantısı başlatılamadı'),
            res.ok ? 'done' : 'error'
          );
          return res;
        });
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
        appendTaskLog('Ses seviyesi ayarlanıyor...', 'running');
        return setDeviceVolume({
          stream: rawStream,
          action: rawAction,
          level: rawLevel,
        }).then((res) => {
          appendTaskLog(
            res.message || (res.ok ? `Ses: %${res.level ?? 0}` : 'Ses ayarlanamadı'),
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'playMusic') {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        const app = typeof args.app === 'string' ? args.app.trim() : undefined;
        appendTaskLog(
          query ? `Müzik açılıyor: ${query}` : 'Müzik başlatılıyor...',
          'running'
        );
        return playDeviceMusic({ query, app }).then((res) => {
          appendTaskLog(
            res.message || (res.ok ? `Çalınıyor: ${query}` : 'Müzik açılamadı'),
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      if (call.name === 'mediaControl') {
        const command = (
          typeof args.command === 'string' ? args.command : 'play'
        ) as MediaCommandType;
        return sendDeviceMediaControl(command).then((res) => {
          appendTaskLog(
            res.message || `Medya: ${command}`,
            res.ok ? 'done' : 'error'
          );
          return res;
        });
      }

      appendTaskLog(`Bilinmeyen araç çağrısı: ${call.name}`, 'error');
      return { ok: false, error: `Desteklenmeyen araç: ${call.name}` };
    },
    [appendTaskLog, handleArrangePanels, handleClosePanel]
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
        if (next === 'listening' || next === 'speaking') {
          failoverAttemptsRef.current.clear();
        }
      },
      onTranscript: (role, text) => {
        showCaption(role, text);
      },
      onToolCall: handlePedroToolCall,
      onSearchStatus: (message, sources) => {
        appendTaskLog(message, sources && sources.length > 0 ? 'done' : 'running');
      },
      onQuotaOrAuthError: (reason) => {
        const failedId = activeGeminiEntryIdRef.current;
        if (failedId && failedId !== 'legacy-gemini') {
          failoverAttemptsRef.current.add(failedId);
          markVaultKeyCooldown(failedId, reason);
        }
        const nextEntry = getPrimaryGeminiEntryFromVault();
        if (
          nextEntry &&
          nextEntry.id !== failedId &&
          !failoverAttemptsRef.current.has(nextEntry.id)
        ) {
          failoverAttemptsRef.current.add(nextEntry.id);
          appendTaskLog(`Kota doldu → Yedek API'ye geçildi (${nextEntry.label})`, 'running');
          void connectPedroRef.current?.(nextEntry.key, nextEntry.id, false);
          return true;
        }
        return false;
      },
      onError: (msg) => {
        setStatusDetail(msg);
      },
    });
    clientRef.current = client;

    // Refresh key status on mount without auto-failing loudly if key is missing
    const syncGeminiKeyStatus = () => {
      const geminiEntry = getPrimaryGeminiEntryFromVault();
      if (!geminiEntry) {
        setStatus((prev) => (prev === 'idle' || prev === 'no_api_key' ? 'no_api_key' : prev));
        activeGeminiEntryIdRef.current = null;
      } else {
        activeGeminiEntryIdRef.current = geminiEntry.id;
        setStatus((prev) => (prev === 'no_api_key' ? 'idle' : prev));
        setStatusDetail((prev) =>
          prev === 'Gemini Live API anahtarı girilmemiş.' ? '' : prev
        );
      }
    };
    syncGeminiKeyStatus();

    const handleVaultSync = () => syncGeminiKeyStatus();
    window.addEventListener(API_VAULT_UPDATED_EVENT, handleVaultSync);
    window.addEventListener('storage', handleVaultSync);
    window.addEventListener('focus', handleVaultSync);

    return () => {
      window.removeEventListener(API_VAULT_UPDATED_EVENT, handleVaultSync);
      window.removeEventListener('storage', handleVaultSync);
      window.removeEventListener('focus', handleVaultSync);
      if (captionTimerRef.current !== null) {
        window.clearTimeout(captionTimerRef.current);
      }
      if (voiceWarningTimerRef.current !== null) {
        window.clearTimeout(voiceWarningTimerRef.current);
      }
      client.disconnect();
      clientRef.current = null;
    };
  }, [appendTaskLog, handlePedroToolCall, showCaption]);

  const sampleWaveform = useCallback((out: Float32Array) => {
    return clientRef.current ? clientRef.current.sampleWaveform(out) : 0;
  }, []);

  const connectPedroWithContext = useCallback(
    async (geminiKey: string, entryId?: string | null, enforceVoicePrint = false) => {
      const client = clientRef.current;
      if (!client) return;

      if (enforceVoicePrint && isVoicePrintEnabled() && loadVoicePrintProfile()) {
        appendTaskLog('Ses izi doğrulanıyor...', 'running');
        const check = await verifySpeakerWithLiveSample(1150);
        if (!check.allowed) {
          appendTaskLog('Yabancı Ses Yok Sayıldı', 'error');
          showVoiceWarning('Yabancı Ses Yok Sayıldı');
          return;
        }
        appendTaskLog(`Ses izi doğrulandı (%${Math.round(check.score * 100)})`, 'done');
      }

      activeGeminiEntryIdRef.current = entryId ?? null;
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
      setMuted(false);
      client.setMuted(false);
      await client.connect(geminiKey, { voiceName, memoryContext, apiVaultContext });
    },
    [appendTaskLog, showVoiceWarning]
  );

  useEffect(() => {
    connectPedroRef.current = connectPedroWithContext;
  }, [connectPedroWithContext]);

  const isLiveActive = status === 'listening' || status === 'speaking' || status === 'ready';

  useEffect(() => {
    void notifyWakeWordSessionActive(isLiveActive);
  }, [isLiveActive]);

  // Auto-start Pedro Live when woken by custom wake phrase or Android Digital Assistant
  useEffect(() => {
    if (wakeTriggerNonce <= 0) return;
    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
      setStatus('no_api_key');
      setStatusDetail('Gemini Live API anahtarı girilmemiş.');
      return;
    }
    failoverAttemptsRef.current.clear();
    void connectPedroWithContext(geminiEntry.key, geminiEntry.id, true);
  }, [connectPedroWithContext, wakeTriggerNonce]);

  const handleToggleMic = async () => {
    const client = clientRef.current;
    if (!client) return;

    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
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
      failoverAttemptsRef.current.clear();
      await connectPedroWithContext(geminiEntry.key, geminiEntry.id, true);
      return;
    }

    const nextMuted = !muted;
    setMuted(nextMuted);
    client.setMuted(nextMuted);
  };

  const handleCloseSession = () => {
    clientRef.current?.disconnect();
    failoverAttemptsRef.current.clear();
    setMuted(false);
    setKeyboardOpen(false);
    const geminiKey = getPrimaryGeminiKeyFromVault();
    setStatus(geminiKey ? 'idle' : 'no_api_key');
    setStatusDetail('');
  };

  const handleSubmitText = async (e: FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean) return;

    const geminiEntry = getPrimaryGeminiEntryFromVault();
    if (!geminiEntry) {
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
      failoverAttemptsRef.current.clear();
      await connectPedroWithContext(geminiEntry.key, geminiEntry.id, false);
    }

    const sent = client.sendTextMessage(clean);
    if (sent) {
      setTextDraft('');
    } else {
      showCaption('user', clean);
      setTextDraft('');
    }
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

      {/* DynamicPanelEngine v2: Multi-Window Dark-Glass System & Mini Dock */}
      <DynamicPanelEngine
        panels={panels}
        onFocus={handleFocusPanel}
        onUpdate={handleUpdatePanel}
        onClose={handleClosePanel}
        onArrange={handleArrangePanels}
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
