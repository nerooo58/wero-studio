import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BatteryCharging,
  Check,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  FolderGit2,
  Globe,
  HardDrive,
  Loader2,
  Mic,
  Network,
  PictureInPicture2,
  Plug,
  Plus,
  Presentation,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Youtube,
} from 'lucide-react';
import {
  API_PROVIDER_OPTIONS,
  API_VAULT_UPDATED_EVENT,
  ApiVaultEntry,
  ApiVaultProviderType,
  ApiVaultTestResult,
  addApiVaultEntry,
  clearVaultKeyCooldown,
  deleteApiVaultEntry,
  detectApiProvider,
  getDefaultBaseUrlForType,
  getDefaultLabelForType,
  getProviderBadge,
  getRemainingCooldownSeconds,
  getVaultPoolStatus,
  loadApiVault,
  maskApiKey,
  recordVaultKeyError,
  resetAllVaultErrors,
  testApiVaultEntry,
  updateApiVaultEntry,
} from './apiVault';
import {
  CONNECTOR_DEFINITIONS,
  ConnectorBinding,
  ConnectorId,
  loadConnectorBindings,
  testConnectorConnection,
  updateConnectorBinding,
} from './connectors';
import {
  DEFAULT_WAKE_PHRASES,
  PEDRO_VOICE_OPTIONS,
  PedroStorageSummary,
  PedroVoiceName,
  clearTemporaryCaches,
  formatStorageBytes,
  inspectPedroStorage,
  loadPedroVoice,
  savePedroVoice,
} from './pedroStorage';
import { ensurePedroMemoryAccess } from './pedroMemory';
import {
  VoicePrintProfile,
  isVoicePrintEnabled,
  loadVoicePrintProfile,
  recordVoiceSample,
  resetVoicePrintProfile,
  saveVoicePrintProfileFromSamples,
  setVoicePrintEnabled,
} from './voicePrint';
import {
  getWakeWordServiceState,
  requestIgnoreBatteryOptimizations,
  setWakeWordPhrases,
  setWakeWordServiceEnabled,
} from './wakeWordBridge';
import { resolveOverlayStatusBadge } from './overlayBridge';
import { pedroSession } from './pedroSession';

export type PedroSettingsSection = 'root' | 'apis' | 'connectors' | 'storage' | 'version';

interface PedroSettingsScreenProps {
  onOpenDrawer: () => void;
  initialSection?: PedroSettingsSection;
  projectCount: number;
  hasUpdateBadge: boolean;
  onCheckUpdates: () => void;
}

const CONNECTOR_ICONS: Record<ConnectorId, typeof FolderGit2> = {
  github: FolderGit2,
  youtube: Youtube,
  webhook: Globe,
  drive: HardDrive,
  gamma: Presentation,
};

export function PedroSettingsScreen({
  onOpenDrawer,
  initialSection = 'root',
  projectCount,
  hasUpdateBadge,
  onCheckUpdates,
}: PedroSettingsScreenProps) {
  const [section, setSection] = useState<PedroSettingsSection>(initialSection);

  // Universal API Vault state
  const [vaultEntries, setVaultEntries] = useState<ApiVaultEntry[]>([]);
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [newApiType, setNewApiType] = useState<ApiVaultProviderType>('gemini');
  const [newApiTypeManuallySet, setNewApiTypeManuallySet] = useState(false);
  const [newApiLabel, setNewApiLabel] = useState('');
  const [newApiBaseUrl, setNewApiBaseUrl] = useState('');
  const [showNewApiKey, setShowNewApiKey] = useState(false);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [testingApiIds, setTestingApiIds] = useState<Record<string, boolean>>({});
  const [apiTestResults, setApiTestResults] = useState<Record<string, ApiVaultTestResult>>({});
  const [apiSavedBanner, setApiSavedBanner] = useState(false);
  const [apiBannerText, setApiBannerText] = useState('API kasası güncellendi');

  // Live Connectors state
  const [connectors, setConnectors] = useState<Record<ConnectorId, ConnectorBinding>>(() =>
    loadConnectorBindings()
  );
  const [testingConnectors, setTestingConnectors] = useState<Record<string, boolean>>({});

  // Voice Print ("Sadece Beni Tanı") state
  const [voiceProfile, setVoiceProfile] = useState<VoicePrintProfile | null>(null);
  const [voicePrintOn, setVoicePrintOn] = useState(false);
  const [enrolledSamples, setEnrolledSamples] = useState<number[][]>([]);
  const [recordingSample, setRecordingSample] = useState(false);
  const [voicePrintNotice, setVoicePrintNotice] = useState('');

  // Voice & Wake-Word state
  const [selectedVoice, setSelectedVoice] = useState<PedroVoiceName>(() => loadPedroVoice());
  const [wakeWordEnabled, setWakeWordEnabled] = useState(false);
  const [wakeWordRunning, setWakeWordRunning] = useState(false);
  const [wakeHasMicPerm, setWakeHasMicPerm] = useState(true);
  const [wakeHasNotifPerm, setWakeHasNotifPerm] = useState(true);
  const [wakeBatteryOptimized, setWakeBatteryOptimized] = useState(false);
  const [wakePhrases, setWakePhrases] = useState<string>(DEFAULT_WAKE_PHRASES);
  const [wakeWordNotice, setWakeWordNotice] = useState('');

  // Storage state
  const [storage, setStorage] = useState<PedroStorageSummary | null>(null);
  const [clearingCache, setClearingCache] = useState(false);
  const [cacheNotice, setCacheNotice] = useState('');

  // Floating Core Overlay state (single shared session)
  const [sessionSnap, setSessionSnap] = useState(() => {
    pedroSession.ensureInitialized();
    return pedroSession.getSnapshot();
  });

  useEffect(() => {
    const unsub = pedroSession.subscribe(() => {
      setSessionSnap(pedroSession.getSnapshot());
    });
    void pedroSession.refreshOverlayState();
    return unsub;
  }, []);

  const showApiNotice = (text: string) => {
    setApiBannerText(text);
    setApiSavedBanner(true);
    window.setTimeout(() => setApiSavedBanner(false), 2600);
  };

  const refreshWakeWordStatus = async () => {
    const st = await getWakeWordServiceState();
    setWakeWordEnabled(st.enabled);
    setWakeWordRunning(st.running);
    setWakeHasMicPerm(st.hasMicPermission);
    setWakeHasNotifPerm(st.hasNotificationPermission);
    setWakeBatteryOptimized(st.batteryOptimized);
    setWakePhrases(st.phrases || DEFAULT_WAKE_PHRASES);
  };

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (section === 'apis') {
      setVaultEntries(loadApiVault());
      setSelectedVoice(loadPedroVoice());
      setVoiceProfile(loadVoicePrintProfile());
      setVoicePrintOn(isVoicePrintEnabled());
      setApiSavedBanner(false);
      setWakeWordNotice('');
      setVoicePrintNotice('');
      void refreshWakeWordStatus();
      const onFocus = () => {
        setVaultEntries(loadApiVault());
        void refreshWakeWordStatus();
      };
      const onVaultUpdated = () => {
        setVaultEntries(loadApiVault());
      };
      window.addEventListener('focus', onFocus);
      window.addEventListener(API_VAULT_UPDATED_EVENT, onVaultUpdated);
      return () => {
        window.removeEventListener('focus', onFocus);
        window.removeEventListener(API_VAULT_UPDATED_EVENT, onVaultUpdated);
      };
    } else if (section === 'connectors') {
      setVaultEntries(loadApiVault());
      setConnectors(loadConnectorBindings());
    } else if (section === 'storage') {
      void inspectPedroStorage().then(setStorage);
      setCacheNotice('');
    }
    return undefined;
  }, [section]);

  const detectedDraft = detectApiProvider(newApiKey);
  const selectedDraftType: ApiVaultProviderType = newApiTypeManuallySet
    ? newApiType
    : newApiKey.trim()
      ? detectedDraft.type
      : newApiType;

  const handleAddApiEntry = () => {
    const cleanKey = newApiKey.trim();
    if (!cleanKey) return;
    const chosenType = selectedDraftType;
    const added = addApiVaultEntry({
      key: cleanKey,
      label: newApiLabel.trim() || getDefaultLabelForType(chosenType),
      type: chosenType,
      baseUrl: newApiBaseUrl.trim() || getDefaultBaseUrlForType(chosenType),
      enabled: true,
    });
    if (added) {
      setVaultEntries(loadApiVault());
      setNewApiKey('');
      setNewApiType('gemini');
      setNewApiTypeManuallySet(false);
      setNewApiLabel('');
      setNewApiBaseUrl('');
      setShowNewApiKey(false);
      setAddFormOpen(false);
      showApiNotice(`${added.label} (${getProviderBadge(added.type)}) kasaya eklendi`);
    }
  };

  const handleChangeApiEntryType = (entry: ApiVaultEntry, nextType: ApiVaultProviderType) => {
    const updated = updateApiVaultEntry(entry.id, { type: nextType });
    setVaultEntries(updated);
    setApiTestResults((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    showApiNotice(`${entry.label} türü "${getProviderBadge(nextType)}" olarak güncellendi`);
  };

  const handleTestApiEntry = async (entry: ApiVaultEntry) => {
    setTestingApiIds((prev) => ({ ...prev, [entry.id]: true }));
    try {
      const result = await testApiVaultEntry(entry);
      setApiTestResults((prev) => ({ ...prev, [entry.id]: result }));
      if (result.ok) {
        clearVaultKeyCooldown(entry.id);
      } else {
        recordVaultKeyError(
          entry.id,
          result.message,
          result.errorKind || 'other',
          result.status
        );
      }
      setVaultEntries(loadApiVault());
    } finally {
      setTestingApiIds((prev) => ({ ...prev, [entry.id]: false }));
    }
  };

  const handleResetApiEntry = (entry: ApiVaultEntry) => {
    const updated = clearVaultKeyCooldown(entry.id);
    setVaultEntries(updated);
    setApiTestResults((prev) => {
      const next = { ...prev };
      delete next[entry.id];
      return next;
    });
    showApiNotice(`${entry.label} durumu sıfırlandı`);
  };

  const handleResetAllErrors = () => {
    const updated = resetAllVaultErrors();
    setVaultEntries(updated);
    setApiTestResults({});
    showApiNotice('Tüm anahtar hata ve soğuma durumları sıfırlandı');
  };

  const handleToggleApiEntry = (entry: ApiVaultEntry) => {
    const updated = updateApiVaultEntry(entry.id, { enabled: !entry.enabled });
    setVaultEntries(updated);
  };

  const handleDeleteApiEntry = (id: string) => {
    const updated = deleteApiVaultEntry(id);
    setVaultEntries(updated);
    setApiTestResults((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    showApiNotice('API anahtarı silindi');
  };

  const handleRecordVoiceSample = async () => {
    if (recordingSample) return;
    setRecordingSample(true);
    setVoicePrintNotice('Konuşun: “Hey Pedro”...');
    try {
      const res = await recordVoiceSample(1500);
      if (!res.ok || !res.vector) {
        setVoicePrintNotice(res.error || 'Ses örneği alınamadı.');
        return;
      }
      const nextSamples = [...enrolledSamples, res.vector];
      if (nextSamples.length >= 3) {
        const saved = saveVoicePrintProfileFromSamples(nextSamples);
        setVoiceProfile(saved);
        setVoicePrintOn(true);
        setEnrolledSamples([]);
        setVoicePrintNotice('Ses iziniz kaydedildi! Artık yalnızca sizin sesiniz tanınır.');
      } else {
        setEnrolledSamples(nextSamples);
        setVoicePrintNotice(`Örnek ${nextSamples.length}/3 alındı. Lütfen tekrar “Hey Pedro” deyin.`);
      }
    } finally {
      setRecordingSample(false);
    }
  };

  const handleToggleVoicePrint = () => {
    if (!voiceProfile && !voicePrintOn) {
      setVoicePrintNotice('Önce 3 kısa ses örneği kaydedin.');
      return;
    }
    const next = !voicePrintOn;
    setVoicePrintOn(next);
    setVoicePrintEnabled(next);
    setVoicePrintNotice(
      next ? 'Sadece patronun sesi dinlenecek.' : 'Ses izi doğrulaması kapatıldı.'
    );
  };

  const handleResetVoicePrint = () => {
    resetVoicePrintProfile();
    setVoiceProfile(null);
    setVoicePrintOn(false);
    setEnrolledSamples([]);
    setVoicePrintNotice('Ses izi sıfırlandı.');
  };

  const handleToggleWakeWord = async () => {
    const next = !wakeWordEnabled;
    setWakeWordEnabled(next);
    const res = await setWakeWordServiceEnabled(next);
    setWakeWordRunning(Boolean(res.running));
    if (typeof res.hasMicPermission === 'boolean') setWakeHasMicPerm(res.hasMicPermission);
    if (typeof res.hasNotificationPermission === 'boolean') {
      setWakeHasNotifPerm(res.hasNotificationPermission);
    }
    if (typeof res.batteryOptimized === 'boolean') {
      setWakeBatteryOptimized(res.batteryOptimized);
    }
    if (res.permissionRequired) {
      setWakeWordNotice('Uyandırma servisi için mikrofon izni gerekli.');
    } else if (next) {
      setWakeWordNotice(
        res.nativeSupported
          ? res.running
            ? 'Hey Pedro arka plan servisi aktif.'
            : 'Hey Pedro aktif — uygulama arka plana alındığında dinlemeye başlar (ön planda ve Live oturumunda kapalıdır).'
          : 'Tercih kaydedildi (Android uygulamasında arka planda çalışır).'
      );
    } else {
      setWakeWordNotice('Hey Pedro uyandırma servisi kapatıldı.');
    }
  };

  const handleRequestIgnoreBattery = async () => {
    const res = await requestIgnoreBatteryOptimizations();
    if (!res.nativeSupported) {
      setWakeWordNotice('Bu ayar Android uygulamasında sistem pil ekranını açar.');
      return;
    }
    if (res.alreadyIgnored) {
      setWakeBatteryOptimized(false);
      setWakeWordNotice('Pil optimizasyonu zaten devre dışı ✓');
    } else if (res.opened) {
      setWakeWordNotice('Açılan ekranda Pedro için “Kısıtlama Yok / İzin Ver” seçin.');
    } else {
      setWakeWordNotice('Pil ayarları açılamadı; Sistem Ayarları > Pil menüsünden kapatın.');
    }
  };

  const handleSaveWakePhrases = async () => {
    const saved = await setWakeWordPhrases(wakePhrases);
    setWakePhrases(saved);
    setWakeWordNotice(`Uyandırma ifadeleri güncellendi: ${saved}`);
  };

  const handleConnectorBindingChange = (
    id: ConnectorId,
    patch: Partial<Omit<ConnectorBinding, 'id'>>
  ) => {
    const next = updateConnectorBinding(id, {
      ...patch,
      status: patch.vaultEntryId !== undefined || patch.customUrl !== undefined ? 'disconnected' : undefined,
      lastMessage: undefined,
    });
    setConnectors(next);
  };

  const handleTestConnector = async (id: ConnectorId) => {
    setTestingConnectors((prev) => ({ ...prev, [id]: true }));
    try {
      const res = await testConnectorConnection(id);
      setConnectors((prev) => ({ ...prev, [id]: res.binding }));
    } finally {
      setTestingConnectors((prev) => ({ ...prev, [id]: false }));
    }
  };

  const handleEnsureMemoryFolder = async () => {
    const res = await ensurePedroMemoryAccess();
    setCacheNotice(
      res.granted
        ? res.source === 'android_documents'
          ? 'Belgeler/Pedro/hafiza.md klasörü hazır.'
          : 'Web yerel belleği (Pedro/hafiza.md) hazır.'
        : 'Klasör izni alınamadı; yerel yedek bellek kullanılıyor.'
    );
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    try {
      const { clearedEntries } = await clearTemporaryCaches();
      const updated = await inspectPedroStorage();
      setStorage(updated);
      setCacheNotice(
        clearedEntries > 0
          ? `Önbellek temizlendi (${clearedEntries} kayıt). Projeler ve API anahtarları korundu.`
          : 'Temizlenecek geçici önbellek bulunamadı.'
      );
    } finally {
      setClearingCache(false);
    }
  };

  const appVersion =
    typeof __APP_VERSION__ !== 'undefined' && __APP_VERSION__
      ? __APP_VERSION__
      : '2.1.1';

  const sectionSubtitle =
    section === 'apis'
      ? 'API ANAHTARLARI'
      : section === 'connectors'
        ? 'KONEKTÖRLER'
        : section === 'storage'
          ? 'DEPOLAMA YÖNETİMİ'
          : section === 'version'
            ? 'UYGULAMA SÜRÜMÜ'
            : 'AYARLAR';

  return (
    <div className="relative min-h-[100dvh] w-full bg-[#050507] text-[#F8FAFC] flex flex-col overflow-x-hidden">
      {/* Subtle ambient amber HUD rings behind settings cards */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center overflow-hidden"
      >
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(245,158,11,0.08)_0%,rgba(120,53,15,0.025)_42%,transparent_72%)]" />
        <svg
          viewBox="0 0 800 800"
          className="w-[min(115vw,760px)] h-[min(115vw,760px)] opacity-30"
          fill="none"
        >
          <circle cx="400" cy="400" r="350" stroke="#F59E0B" strokeOpacity="0.24" strokeWidth="1" />
          <circle
            cx="400"
            cy="400"
            r="275"
            stroke="#F59E0B"
            strokeOpacity="0.22"
            strokeWidth="1"
            strokeDasharray="4 10"
          />
          <circle cx="400" cy="400" r="190" stroke="#F59E0B" strokeOpacity="0.16" strokeWidth="0.9" />
          <line x1="0" y1="400" x2="80" y2="400" stroke="#F59E0B" strokeOpacity="0.3" strokeWidth="1" />
          <line x1="720" y1="400" x2="800" y2="400" stroke="#F59E0B" strokeOpacity="0.3" strokeWidth="1" />
        </svg>
      </div>

      {/* Top Bar */}
      <header className="relative z-20 shrink-0 h-[76px] sm:h-[84px] border-b border-white/[0.06] bg-[#050507]/75 backdrop-blur-md px-5 sm:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {section === 'root' ? (
            <button
              type="button"
              onClick={onOpenDrawer}
              aria-label="Menüyü aç"
              className="w-11 h-11 rounded-full bg-[#0D0E12]/90 border border-white/[0.11] hover:border-[#F59E0B]/45 backdrop-blur-xl shadow-[0_6px_22px_rgba(0,0,0,0.55)] flex flex-col items-center justify-center gap-[5px] active:scale-[0.95] transition-all cursor-pointer shrink-0"
            >
              <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
              <span className="block h-[1.5px] w-4 rounded-full bg-[#F8FAFC]" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setSection('root')}
              aria-label="Ayarlara geri dön"
              className="w-11 h-11 rounded-full bg-[#0D0E12]/90 border border-white/[0.11] hover:border-[#F59E0B]/45 backdrop-blur-xl flex items-center justify-center text-[#F8FAFC] active:scale-[0.95] transition-all cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-4.5 h-4.5" />
            </button>
          )}

          <div className="min-w-0">
            <div className="text-[10px] font-medium tracking-[0.22em] text-[#94A3B8] uppercase truncate">
              PEDRO • SİSTEM AYARLARI
            </div>
            <h1 className="mt-0.5 font-display text-lg sm:text-[21px] font-semibold tracking-[0.16em] text-[#F8FAFC] truncate">
              {sectionSubtitle}
            </h1>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 w-full max-w-2xl mx-auto px-5 sm:px-6 py-8 sm:py-10 flex flex-col justify-center">
        {section === 'root' && (
          <div className="space-y-3.5">
            {/* 1) API'ler */}
            <button
              type="button"
              onClick={() => setSection('apis')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <Network className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    API&apos;ler
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Anahtarlar, uç noktalar ve erişim izinleri
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>

            {/* 2) Konektörler */}
            <button
              type="button"
              onClick={() => setSection('connectors')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <Plug className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    Konektörler
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Harici servisler, veri akışları ve entegrasyonlar
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>

            {/* 3) Depolama Yönetimi */}
            <button
              type="button"
              onClick={() => setSection('storage')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <HardDrive className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    Depolama Yönetimi
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Önbellek, yerel veriler ve bulut senkronizasyonu
                  </p>
                </div>
              </div>
              <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
            </button>

            {/* 4) Overlay Modu (Yüzen Çekirdek) */}
            {(() => {
              const overlayStatusText = resolveOverlayStatusBadge(sessionSnap.overlayState);
              const overlayOn = overlayStatusText === 'Aktif (Tek Oturum)';
              const overlayPerm = overlayStatusText === 'İzin Gerekli';
              return (
                <div className="rounded-2xl bg-[#0D0E12]/90 border border-white/[0.08] backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 space-y-2.5 shadow-[0_10px_30px_rgba(0,0,0,0.4)]">
                  <div className="flex items-center justify-between gap-4">
                    <div className="flex items-center gap-4 min-w-0">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#22D3EE] shrink-0">
                        <PictureInPicture2 className="w-6 h-6 stroke-[1.7]" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                            Yüzen Çekirdek (Overlay Modu)
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded border text-[10.5px] font-medium whitespace-nowrap ${
                              overlayOn
                                ? 'bg-[#22D3EE]/14 border-[#22D3EE]/35 text-[#BAE6FD]'
                                : overlayPerm
                                  ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FCD34D]'
                                  : 'bg-white/[0.06] border-white/[0.12] text-[#94A3B8]'
                            }`}
                          >
                            {overlayStatusText}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[#94A3B8]">
                          56dp kompakt yüzen küre · Tek dokunuş mikrofon, basılı tut kapat. Ekranı yalnızca sorulduğunda tek kare okur.
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={overlayOn}
                      aria-label="Yüzen Çekirdek Overlay Modu"
                      onClick={() => {
                        void pedroSession.toggleOverlay();
                      }}
                      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                        overlayOn
                          ? 'bg-[#22D3EE] border-[#67E8F9]'
                          : 'bg-[#050507] border-white/[0.15]'
                      }`}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                          overlayOn ? 'translate-x-5.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>

                  {sessionSnap.overlayNotice && (
                    <p className="text-[11px] font-medium text-[#BAE6FD] pl-14">
                      {sessionSnap.overlayNotice}
                    </p>
                  )}
                </div>
              );
            })()}

            {/* 5) Uygulama Sürümü */}
            <button
              type="button"
              onClick={() => setSection('version')}
              className="group w-full rounded-2xl bg-[#0D0E12]/90 hover:bg-[#14161D]/95 border border-white/[0.08] hover:border-[#F59E0B]/35 backdrop-blur-xl px-5 sm:px-6 py-4.5 sm:py-5 flex items-center justify-between gap-4 text-left transition-all duration-150 active:scale-[0.985] cursor-pointer shadow-[0_10px_30px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-4 min-w-0">
                <div className="w-10 h-10 rounded-xl flex items-center justify-center text-[#F59E0B] shrink-0">
                  <Cpu className="w-6 h-6 stroke-[1.7]" />
                </div>
                <div className="min-w-0">
                  <div className="font-display text-[15px] sm:text-base font-semibold text-[#F8FAFC] tracking-wide">
                    Uygulama Sürümü
                  </div>
                  <p className="mt-0.5 text-xs text-[#94A3B8] truncate">
                    Sistem güncellemeleri ve lisans bilgileri
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <span className="px-2.5 py-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#FBBF24] text-[11px] font-medium whitespace-nowrap">
                  {hasUpdateBadge ? 'Güncelleme Var' : `v${appVersion} Güncel`}
                </span>
                <ChevronRight className="w-4.5 h-4.5 text-[#94A3B8] group-hover:text-[#F59E0B] group-hover:translate-x-0.5 transition-all shrink-0" />
              </div>
            </button>
          </div>
        )}

        {/* Sub-page: API'ler — Evrensel API Kasası */}
        {section === 'apis' && (
          <div className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] backdrop-blur-xl p-5 sm:p-6 space-y-5 shadow-[0_16px_44px_rgba(0,0,0,0.5)]">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div className="space-y-1">
                <h2 className="font-display text-base font-semibold text-[#F8FAFC]">
                  Evrensel API Kasası
                </h2>
                <p className="text-xs text-[#94A3B8]">
                  Anahtarı yapıştırın; Pedro servisi otomatik tanısın ve güvenle kullansın.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {vaultEntries.some((e) => Boolean(e.lastError || e.cooldownUntil)) && (
                  <button
                    type="button"
                    onClick={handleResetAllErrors}
                    className="inline-flex items-center gap-1 h-9 px-3 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium text-[#E2E8F0] transition-all cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Sıfırla</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAddFormOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:from-[#FBBF24] hover:to-[#F59E0B] text-[#050507] text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer shrink-0 shadow-[0_4px_14px_rgba(245,158,11,0.28)]"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                  <span>API Ekle</span>
                </button>
              </div>
            </div>

            {/* Smart Add API Form */}
            {addFormOpen && (
              <div className="rounded-xl bg-[#050507] border border-[#F59E0B]/35 p-4 space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]">
                    <label htmlFor="vault-new-key">API Anahtarı</label>
                    {newApiKey.trim() && (
                      <span className="px-2 py-0.5 rounded-md bg-[#38BDF8]/14 border border-[#38BDF8]/35 text-[10.5px] font-medium text-[#BAE6FD]">
                        Algılandı: {detectedDraft.badge}
                      </span>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <input
                      id="vault-new-key"
                      type={showNewApiKey ? 'text' : 'password'}
                      value={newApiKey}
                      onChange={(e) => {
                        const val = e.target.value;
                        setNewApiKey(val);
                        if (!newApiTypeManuallySet && val.trim()) {
                          const det = detectApiProvider(val);
                          setNewApiType(det.type);
                        }
                      }}
                      placeholder="AIza..., gsk_..., sk-..., ghp_..., xoxb-..."
                      autoComplete="off"
                      className="selectable-text w-full h-10 rounded-xl bg-[#0D0E12] border border-white/[0.1] focus:border-[#F59E0B]/60 pl-3 pr-10 text-xs text-[#F8FAFC] placeholder-[#475569] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewApiKey((v) => !v)}
                      aria-label={showNewApiKey ? 'Gizle' : 'Göster'}
                      className="absolute right-2 p-1.5 text-[#94A3B8] hover:text-[#F8FAFC] cursor-pointer"
                    >
                      {showNewApiKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                {/* Explicit Manual Service / API Type Selector */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="vault-new-type"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    Servis / API Türü
                  </label>
                  <select
                    id="vault-new-type"
                    value={selectedDraftType}
                    onChange={(e) => {
                      const nextType = e.target.value as ApiVaultProviderType;
                      setNewApiType(nextType);
                      setNewApiTypeManuallySet(true);
                    }}
                    className="w-full h-10 rounded-xl bg-[#0D0E12] border border-white/[0.12] focus:border-[#F59E0B]/60 px-3 text-xs text-[#F8FAFC] focus:outline-none cursor-pointer"
                  >
                    {API_PROVIDER_OPTIONS.map((opt) => (
                      <option key={opt.type} value={opt.type} className="bg-[#0D0E12] text-[#F8FAFC]">
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={newApiLabel}
                    onChange={(e) => setNewApiLabel(e.target.value)}
                    placeholder={
                      selectedDraftType === 'custom'
                        ? 'Etiket (örn. Benim API)'
                        : getDefaultLabelForType(selectedDraftType)
                    }
                    aria-label="API etiketi"
                    className="selectable-text h-9 rounded-xl bg-[#0D0E12] border border-white/[0.1] focus:border-[#F59E0B]/60 px-3 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none"
                  />
                  <input
                    type="url"
                    value={newApiBaseUrl}
                    onChange={(e) => setNewApiBaseUrl(e.target.value)}
                    placeholder={
                      getDefaultBaseUrlForType(selectedDraftType) ||
                      'Base URL (https://...)'
                    }
                    aria-label="Base URL"
                    className="selectable-text h-9 rounded-xl bg-[#0D0E12] border border-white/[0.1] focus:border-[#F59E0B]/60 px-3 text-xs text-[#F8FAFC] placeholder-[#64748B] focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setAddFormOpen(false);
                      setNewApiKey('');
                      setNewApiType('gemini');
                      setNewApiTypeManuallySet(false);
                      setNewApiLabel('');
                      setNewApiBaseUrl('');
                    }}
                    className="h-8 px-3 rounded-lg bg-white/[0.06] text-[#CBD5E1] text-xs font-medium cursor-pointer"
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    disabled={!newApiKey.trim()}
                    onClick={handleAddApiEntry}
                    className="h-8 px-4 rounded-lg bg-[#F59E0B] hover:bg-[#FBBF24] disabled:opacity-40 text-[#050507] text-xs font-semibold cursor-pointer"
                  >
                    Kasaya Ekle
                  </button>
                </div>
              </div>
            )}

            {/* Saved Vault Entries */}
            <div className="space-y-2.5">
              {vaultEntries.length === 0 ? (
                <div className="rounded-xl bg-[#050507] border border-dashed border-white/[0.1] p-4 text-center text-xs text-[#64748B]">
                  Henüz kayıtlı API anahtarı yok. Başlamak için “+ API Ekle”ye dokunun.
                </div>
              ) : (
                vaultEntries.map((entry) => {
                  const revealed = Boolean(revealedIds[entry.id]);
                  const poolStatus = getVaultPoolStatus(entry, vaultEntries);
                  const remainingSec = getRemainingCooldownSeconds(entry);
                  const hasErrorOrCooldown = Boolean(entry.cooldownUntil || entry.lastError);
                  const testing = Boolean(testingApiIds[entry.id]);
                  const testResult = apiTestResults[entry.id];
                  return (
                    <div
                      key={entry.id}
                      className={`rounded-xl border px-3.5 py-3 space-y-2 transition-colors ${
                        entry.enabled
                          ? 'bg-[#050507] border-white/[0.09]'
                          : 'bg-[#050507]/50 border-white/[0.05] opacity-65'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-semibold text-[#F8FAFC] truncate">
                              {entry.label}
                            </span>
                            {poolStatus === 'active' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#10B981]/14 border border-[#10B981]/30 text-[10px] font-medium text-[#6EE7B7]">
                                Aktif
                              </span>
                            )}
                            {poolStatus === 'standby' && (
                              <span className="px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.12] text-[10px] font-medium text-[#CBD5E1]">
                                Yedek
                              </span>
                            )}
                            {poolStatus === 'cooldown' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F59E0B]/16 border border-[#F59E0B]/35 text-[10px] font-medium text-[#FCD34D]">
                                Kota Doldu ({remainingSec > 0 ? `${remainingSec} sn` : 'Oto Geçiş'})
                              </span>
                            )}
                            {poolStatus === 'error' && (
                              <span className="px-1.5 py-0.5 rounded bg-[#EF4444]/16 border border-[#EF4444]/35 text-[10px] font-medium text-[#FCA5A5]">
                                {entry.lastErrorCode ? `Hata (${entry.lastErrorCode})` : 'Hata'}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex items-center gap-2 flex-wrap">
                            <code className="font-mono text-[11px] text-[#94A3B8] truncate">
                              {revealed ? entry.key : maskApiKey(entry.key)}
                            </code>
                            <button
                              type="button"
                              onClick={() =>
                                setRevealedIds((prev) => ({
                                  ...prev,
                                  [entry.id]: !prev[entry.id],
                                }))
                              }
                              aria-label={revealed ? 'Anahtarı gizle' : 'Anahtarı göster'}
                              className="text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                            >
                              {revealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={entry.enabled}
                            aria-label={`${entry.label} aktiflik`}
                            onClick={() => handleToggleApiEntry(entry)}
                            className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors cursor-pointer ${
                              entry.enabled
                                ? 'bg-[#F59E0B] border-[#FBBF24]'
                                : 'bg-[#0D0E12] border-white/[0.15]'
                            }`}
                          >
                            <span
                              className={`inline-block h-3.5 w-3.5 rounded-full bg-white transition-transform ${
                                entry.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteApiEntry(entry.id)}
                            aria-label={`${entry.label} sil`}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-[#94A3B8] hover:text-[#FCA5A5] hover:bg-[#EF4444]/12 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Editable Type + Reset + Live Test Action */}
                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/[0.06] flex-wrap">
                        <select
                          aria-label={`${entry.label} servis türü`}
                          value={entry.type}
                          onChange={(e) =>
                            handleChangeApiEntryType(entry, e.target.value as ApiVaultProviderType)
                          }
                          className="h-7 rounded-lg bg-[#0D0E12] border border-white/[0.1] px-2 text-[11px] text-[#BAE6FD] focus:border-[#F59E0B]/50 focus:outline-none cursor-pointer"
                        >
                          {API_PROVIDER_OPTIONS.map((opt) => (
                            <option
                              key={opt.type}
                              value={opt.type}
                              className="bg-[#0D0E12] text-[#F8FAFC]"
                            >
                              {opt.label}
                            </option>
                          ))}
                          {entry.type === 'slack' && (
                            <option value="slack" className="bg-[#0D0E12] text-[#F8FAFC]">
                              Slack API
                            </option>
                          )}
                        </select>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {hasErrorOrCooldown && (
                            <button
                              type="button"
                              onClick={() => handleResetApiEntry(entry)}
                              className="inline-flex items-center gap-1 h-7 px-2 rounded-lg bg-white/[0.05] hover:bg-[#F59E0B]/16 border border-white/[0.1] hover:border-[#F59E0B]/40 text-[11px] font-medium text-[#CBD5E1] cursor-pointer"
                            >
                              <span>Sıfırla</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={testing}
                            onClick={() => {
                              void handleTestApiEntry(entry);
                            }}
                            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-[#38BDF8]/16 border border-white/[0.1] hover:border-[#38BDF8]/40 text-[11px] font-medium text-[#E2E8F0] disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            {testing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <RefreshCw className="w-3 h-3" />
                            )}
                            <span>Test Et</span>
                          </button>
                        </div>
                      </div>

                      {testResult ? (
                        <div
                          className={`text-[11px] font-medium break-words ${
                            testResult.ok ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
                          }`}
                        >
                          {testResult.message}
                        </div>
                      ) : entry.lastError ? (
                        <div
                          className={`text-[11px] font-medium break-words ${
                            entry.lastErrorKind === 'quota' ? 'text-[#FCD34D]' : 'text-[#FCA5A5]'
                          }`}
                        >
                          {entry.lastError}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>

            {apiSavedBanner && (
              <div className="text-xs text-[#FBBF24] flex items-center gap-1.5">
                <Check className="w-4 h-4" />
                <span>{apiBannerText}</span>
              </div>
            )}

            {/* Pedro Voice Selector */}
            <div className="pt-2 border-t border-white/[0.07] space-y-2">
              <div className="flex items-center justify-between text-xs font-medium text-[#CBD5E1]">
                <span>Pedro Ses Tonu</span>
                <span className="text-[11px] text-[#38BDF8]">Gemini Live</span>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {PEDRO_VOICE_OPTIONS.map((opt) => {
                  const active = selectedVoice === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSelectedVoice(opt.id);
                        savePedroVoice(opt.id);
                      }}
                      className={`w-full h-10 rounded-xl px-3.5 flex items-center justify-between text-xs font-medium border transition-all active:scale-[0.99] cursor-pointer ${
                        active
                          ? 'bg-[#F59E0B]/14 border-[#F59E0B]/55 text-[#FEF3C7]'
                          : 'bg-[#050507] border-white/[0.08] text-[#94A3B8] hover:border-white/[0.18] hover:text-[#F8FAFC]'
                      }`}
                    >
                      <span>{opt.label}</span>
                      {active && <Check className="w-4 h-4 text-[#F59E0B]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* "Hey Pedro" Background Wake-Word Toggle & Custom Phrases */}
            <div className="pt-2 border-t border-white/[0.07] space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-medium text-[#F8FAFC]">
                      Hey Pedro Uyandırma Servisi
                    </span>
                    {!wakeHasMicPerm || (wakeWordEnabled && !wakeHasNotifPerm) ? (
                      <span className="px-2 py-0.5 rounded bg-[#EF4444]/15 border border-[#EF4444]/35 text-[10px] font-medium text-[#FCA5A5]">
                        İzin Eksik
                      </span>
                    ) : wakeWordEnabled && wakeWordRunning ? (
                      <span className="px-2 py-0.5 rounded bg-[#10B981]/14 border border-[#10B981]/35 text-[10px] font-medium text-[#6EE7B7]">
                        Servis Çalışıyor ✓
                      </span>
                    ) : wakeWordEnabled ? (
                      <span className="px-2 py-0.5 rounded bg-[#38BDF8]/14 border border-[#38BDF8]/35 text-[10px] font-medium text-[#BAE6FD]">
                        Arka Planda Hazır ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded bg-white/[0.06] border border-white/[0.12] text-[10px] font-medium text-[#94A3B8]">
                        Kapalı
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                    {wakeWordNotice || 'Uygulama ve Live oturumu kapalıyken arka planda sessizce dinler; Dijital Asistan olarak da seçilebilir.'}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={wakeWordEnabled}
                  aria-label="Hey Pedro uyandırma servisi"
                  onClick={handleToggleWakeWord}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    wakeWordEnabled
                      ? 'bg-[#F59E0B] border-[#FBBF24]'
                      : 'bg-[#050507] border-white/[0.15]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      wakeWordEnabled ? 'translate-x-5.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  void handleRequestIgnoreBattery();
                }}
                className={`w-full h-9 rounded-xl px-3 flex items-center justify-center gap-2 text-[11.5px] font-medium border transition-all active:scale-[0.985] cursor-pointer ${
                  wakeBatteryOptimized
                    ? 'bg-[#F59E0B]/14 border-[#F59E0B]/45 text-[#FEF3C7] hover:bg-[#F59E0B]/20'
                    : 'bg-[#050507] border-white/[0.1] text-[#CBD5E1] hover:border-[#F59E0B]/35'
                }`}
              >
                <BatteryCharging className="w-4 h-4 text-[#F59E0B] shrink-0" />
                <span className="truncate">
                  Pil Optimizasyonunu Kapat (Arka Planda Öldürme)
                </span>
              </button>

              <div className="space-y-1.5">
                <label
                  htmlFor="pedro-wake-phrases"
                  className="block text-[11px] font-medium text-[#CBD5E1]"
                >
                  Uyandırma Cümleleri (virgülle ayırın)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="pedro-wake-phrases"
                    type="text"
                    value={wakePhrases}
                    onChange={(e) => setWakePhrases(e.target.value)}
                    onBlur={() => {
                      void handleSaveWakePhrases();
                    }}
                    placeholder="hey pedro, kalk bakalım pedro, uyan pedro"
                    className="selectable-text flex-1 min-w-0 h-9 rounded-xl bg-[#050507] border border-white/[0.1] focus:border-[#F59E0B]/60 px-3 text-xs text-[#F8FAFC] placeholder-[#475569] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      void handleSaveWakePhrases();
                    }}
                    className="h-9 px-3.5 rounded-xl bg-white/[0.06] hover:bg-[#F59E0B]/18 border border-white/[0.1] hover:border-[#F59E0B]/40 text-xs font-medium text-[#F8FAFC] hover:text-[#FEF3C7] transition-all active:scale-[0.97] cursor-pointer shrink-0"
                  >
                    Kaydet
                  </button>
                </div>
              </div>
            </div>

            {/* Voice Print ("Ses İzi — Sadece Beni Tanı") Card */}
            <div className="pt-2 border-t border-white/[0.07] space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-[#38BDF8]/12 border border-[#38BDF8]/25 flex items-center justify-center text-[#38BDF8] shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#F8FAFC]">
                      Ses İzi (Sadece Beni Tanı)
                    </div>
                    <p className="text-[11px] text-[#94A3B8] truncate">
                      {voiceProfile
                        ? `Kayıtlı (${voiceProfile.sampleCount} örnek) — cihaz içi doğrulama`
                        : '3 kısa “Hey Pedro” örneğiyle yerel profil oluşturun'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={voicePrintOn}
                  aria-label="Sadece benim sesimi dinle"
                  onClick={handleToggleVoicePrint}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                    voicePrintOn
                      ? 'bg-[#38BDF8] border-[#7DD3FC]'
                      : 'bg-[#050507] border-white/[0.15]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${
                      voicePrintOn ? 'translate-x-5.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={recordingSample}
                  onClick={handleRecordVoiceSample}
                  className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-[#38BDF8]/14 hover:bg-[#38BDF8]/22 border border-[#38BDF8]/35 text-[#E0F2FE] text-xs font-medium disabled:opacity-60 cursor-pointer"
                >
                  <Mic className={`w-3.5 h-3.5 ${recordingSample ? 'animate-pulse text-[#F59E0B]' : ''}`} />
                  <span>
                    {recordingSample
                      ? 'Kaydediliyor...'
                      : `Örnek ${Math.min(3, enrolledSamples.length + 1)}/3 Kaydet`}
                  </span>
                </button>

                {(voiceProfile || enrolledSamples.length > 0) && (
                  <button
                    type="button"
                    onClick={handleResetVoicePrint}
                    className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-white/[0.05] hover:bg-[#EF4444]/14 border border-white/[0.09] hover:border-[#EF4444]/35 text-[#CBD5E1] hover:text-[#FCA5A5] text-xs font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Ses İzini Sıfırla</span>
                  </button>
                )}
              </div>

              {voicePrintNotice && (
                <p className="text-[11px] text-[#BAE6FD]">{voicePrintNotice}</p>
              )}
            </div>
          </div>
        )}

        {/* Sub-page: Konektörler (Live API Vault Backed) */}
        {section === 'connectors' && (
          <div className="space-y-3">
            {CONNECTOR_DEFINITIONS.map((item) => {
              const Icon = CONNECTOR_ICONS[item.id];
              const binding = connectors[item.id];
              const testing = Boolean(testingConnectors[item.id]);
              const badgeClass =
                binding.status === 'connected'
                  ? 'bg-[#10B981]/14 border-[#10B981]/35 text-[#6EE7B7]'
                  : binding.status === 'error'
                    ? 'bg-[#EF4444]/14 border-[#EF4444]/35 text-[#FCA5A5]'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#94A3B8]';
              const badgeText =
                binding.status === 'connected'
                  ? 'Bağlı'
                  : binding.status === 'error'
                    ? 'Hata'
                    : 'Bağlı Değil';
              const sortedVault = [...vaultEntries].sort((a, b) => {
                const aPref = item.preferredTypes.includes(a.type) ? 0 : 1;
                const bPref = item.preferredTypes.includes(b.type) ? 0 : 1;
                return aPref - bPref;
              });

              return (
                <div
                  key={item.id}
                  className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] p-4 sm:p-5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#F59E0B]/10 border border-[#F59E0B]/20 flex items-center justify-center text-[#F59E0B] shrink-0">
                        <Icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#F8FAFC]">{item.name}</div>
                        <p className="text-xs text-[#94A3B8]">{item.desc}</p>
                      </div>
                    </div>
                    <span
                      className={`px-2.5 py-1 rounded-full border text-[10.5px] font-medium shrink-0 ${badgeClass}`}
                    >
                      {badgeText}
                    </span>
                  </div>

                  <div className="space-y-2 pt-2 border-t border-white/[0.06]">
                    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                      <select
                        aria-label={`${item.name} için API Kasasından Bağla`}
                        value={binding.vaultEntryId || ''}
                        onChange={(e) =>
                          handleConnectorBindingChange(item.id, {
                            vaultEntryId: e.target.value || undefined,
                          })
                        }
                        className="flex-1 min-w-0 h-9 rounded-xl bg-[#050507] border border-white/[0.1] focus:border-[#F59E0B]/55 px-3 text-xs text-[#F8FAFC] focus:outline-none cursor-pointer"
                      >
                        <option value="" className="bg-[#050507] text-[#94A3B8]">
                          API Kasasından Bağla...
                        </option>
                        {sortedVault.map((v) => (
                          <option
                            key={v.id}
                            value={v.id}
                            className="bg-[#050507] text-[#F8FAFC]"
                          >
                            {v.label} ({getProviderBadge(v.type)})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={testing}
                        onClick={() => {
                          void handleTestConnector(item.id);
                        }}
                        className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-xl bg-[#F59E0B]/14 hover:bg-[#F59E0B]/22 border border-[#F59E0B]/40 text-[#FEF3C7] text-xs font-semibold disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        {testing ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>Bağlantıyı Test Et</span>
                      </button>
                    </div>

                    {item.supportsCustomUrl && (
                      <input
                        type="url"
                        value={binding.customUrl || ''}
                        onChange={(e) =>
                          handleConnectorBindingChange(item.id, {
                            customUrl: e.target.value,
                          })
                        }
                        placeholder={item.defaultUrlPlaceholder}
                        aria-label={`${item.name} URL`}
                        className="selectable-text w-full h-9 rounded-xl bg-[#050507] border border-white/[0.1] focus:border-[#F59E0B]/55 px-3 text-xs text-[#F8FAFC] placeholder-[#475569] focus:outline-none"
                      />
                    )}

                    {binding.lastMessage && (
                      <p
                        className={`text-[11px] font-medium ${
                          binding.status === 'connected' ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
                        }`}
                      >
                        {binding.lastMessage}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Sub-page: Depolama Yönetimi */}
        {section === 'storage' && (
          <div className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] backdrop-blur-xl p-5 sm:p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-[#050507] border border-white/[0.07] p-4">
                <div className="text-[11px] text-[#94A3B8]">Yerel Ayarlar</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#F8FAFC]">
                  {storage ? formatStorageBytes(storage.localStorageBytes) : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#050507] border border-white/[0.07] p-4">
                <div className="text-[11px] text-[#94A3B8]">Toplam Tahmini</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#F8FAFC]">
                  {storage?.estimatedUsageBytes !== null && storage?.estimatedUsageBytes !== undefined
                    ? formatStorageBytes(storage.estimatedUsageBytes)
                    : '—'}
                </div>
              </div>
              <div className="rounded-xl bg-[#050507] border border-white/[0.07] p-4">
                <div className="text-[11px] text-[#94A3B8]">Kayıtlı Proje</div>
                <div className="mt-1 font-mono text-base font-semibold text-[#F59E0B]">
                  {projectCount}
                </div>
              </div>
            </div>

            {cacheNotice && (
              <div className="rounded-xl border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2.5 text-xs text-[#FEF3C7]">
                {cacheNotice}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <p className="text-xs text-[#94A3B8]">
                Yalnızca geçici önbellek ve önizleme kareleri temizlenir; projeleriniz silinmez.
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleEnsureMemoryFolder}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[#38BDF8]/35 bg-[#38BDF8]/10 hover:bg-[#38BDF8]/18 text-[#E0F2FE] text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer shrink-0"
                >
                  <HardDrive className="w-4 h-4 text-[#38BDF8]" />
                  <span>Pedro/ İzni Kontrol Et</span>
                </button>
                <button
                  type="button"
                  disabled={clearingCache}
                  onClick={handleClearCache}
                  className="inline-flex items-center gap-2 h-10 px-4 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/12 hover:bg-[#F59E0B]/20 text-[#FEF3C7] text-xs font-semibold transition-all active:scale-[0.97] disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4 text-[#F59E0B]" />
                  <span>{clearingCache ? 'Temizleniyor...' : 'Önbelleği Temizle'}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Sub-page: Uygulama Sürümü */}
        {section === 'version' && (
          <div className="rounded-2xl bg-[#0D0E12]/92 border border-white/[0.08] backdrop-blur-xl p-5 sm:p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold tracking-wide text-[#F8FAFC]">
                  Pedro &amp; Wero Studio
                </h2>
                <p className="mt-1 text-xs text-[#94A3B8]">
                  Çekirdek motor sürümü: <span className="font-mono text-[#CBD5E1]">v{appVersion}</span>
                </p>
              </div>
              <span className="px-3 py-1 rounded-full border border-[#F59E0B]/45 bg-[#F59E0B]/12 text-[#FBBF24] text-xs font-medium shrink-0">
                {`v${appVersion} Güncel`}
              </span>
            </div>

            <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-3">
              <span className="text-xs text-[#94A3B8]">
                {hasUpdateBadge ? 'Yeni bir sürüm indirilebilir.' : 'Tüm bileşenler güncel.'}
              </span>
              <button
                type="button"
                onClick={onCheckUpdates}
                className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:from-[#FBBF24] hover:to-[#F59E0B] text-[#050507] text-xs font-semibold transition-all active:scale-[0.97] cursor-pointer shrink-0"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Güncellemeyi Kontrol Et</span>
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Nominal Footer matching Reference Image 4 */}
      <footer className="relative z-10 shrink-0 pb-5 px-6 flex items-center justify-center">
        <div className="flex items-center gap-3 text-[10px] font-medium tracking-[0.26em] text-[#64748B] uppercase">
          <span className="hidden sm:inline-block h-px w-12 bg-gradient-to-r from-transparent to-[#F59E0B]/40" />
          <span>PEDRO AI • TÜM SİSTEMLER NOMİNAL</span>
          <span className="hidden sm:inline-block h-px w-12 bg-gradient-to-l from-transparent to-[#F59E0B]/40" />
        </div>
      </footer>
    </div>
  );
}
