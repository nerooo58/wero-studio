import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Tv,
  Users,
  Video,
  Eye,
} from 'lucide-react';
import {
  connectYouTubeAccount,
  disconnectYouTubeAccount,
  fetchYouTubeChannelSummary,
  getYouTubeAuthStatus,
  isNativeYouTubeSupported,
  refreshYouTubeAuthIfNeeded,
  saveYouTubeClientIdConfig,
} from '../youtube/youtubeService';
import {
  YOUTUBE_APP_PACKAGE,
  YOUTUBE_APP_REDIRECT_URI,
  YOUTUBE_UNVERIFIED_APP_NOTICE,
  YouTubeAuthStatus,
  YouTubeChannelSummary,
  YouTubeRedirectMode,
} from '../youtube/types';
import {
  loadYouTubeUltraAutomation,
  saveYouTubeUltraAutomation,
} from '../youtube/youtubeSettingsStorage';
import { HARDWARE_BLOCKED_ENCODER_NOTICE } from '../storage/studioStorage';
import { saveDiagnosticsLog } from '../diagnostics/crashLogger';

interface YouTubeSettingsSectionProps {
  onStatusChange?: (status: YouTubeAuthStatus) => void;
  onUltraAutomationChange?: (enabled: boolean) => void;
  encoderHardwareBlocked?: boolean;
  onRetryHardwareEncoder?: () => Promise<void> | void;
}

function formatCompactCount(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return raw || '0';
  try {
    return new Intl.NumberFormat('tr-TR', { notation: 'compact', maximumFractionDigits: 1 }).format(num);
  } catch {
    return String(num);
  }
}

export function YouTubeSettingsSection({
  onStatusChange,
  onUltraAutomationChange,
  encoderHardwareBlocked = false,
  onRetryHardwareEncoder,
}: YouTubeSettingsSectionProps) {
  const [status, setStatus] = useState<YouTubeAuthStatus | null>(null);
  const [clientIdDraft, setClientIdDraft] = useState('');
  const [redirectMode, setRedirectMode] = useState<YouTubeRedirectMode>('play_services');
  const [ultraAutomation, setUltraAutomation] = useState<boolean>(() =>
    loadYouTubeUltraAutomation()
  );
  const [channel, setChannel] = useState<YouTubeChannelSummary | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadingChannel, setLoadingChannel] = useState(false);
  const [busyAction, setBusyAction] = useState<'save' | 'connect' | 'disconnect' | null>(null);
  const [feedback, setFeedback] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [encoderResetFeedback, setEncoderResetFeedback] = useState<string | null>(null);
  const [logSaving, setLogSaving] = useState(false);
  const [logFeedback, setLogFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const isNative = isNativeYouTubeSupported();

  const loadChannel = useCallback(async () => {
    if (!isNative) return;
    setLoadingChannel(true);
    try {
      const summary = await fetchYouTubeChannelSummary();
      setChannel(summary);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Kanal özeti alınamadı.';
      if (msg.toLocaleLowerCase('tr-TR').includes('oturum')) {
        setStatus((prev) => (prev ? { ...prev, connected: false, reauthRequired: true } : prev));
      }
      setFeedback({ tone: 'error', text: msg });
    } finally {
      setLoadingChannel(false);
    }
  }, [isNative]);

  const reloadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      let s = await getYouTubeAuthStatus();
      if (s.isNativeAndroid && s.connected) {
        s = await refreshYouTubeAuthIfNeeded();
      }
      setStatus(s);
      setClientIdDraft(s.clientId || '');
      setRedirectMode(s.redirectMode || 'play_services');
      onStatusChange?.(s);
      if (s.isNativeAndroid && s.connected && !s.reauthRequired) {
        await loadChannel();
      } else {
        setChannel(null);
      }
    } finally {
      setLoadingStatus(false);
    }
  }, [loadChannel, onStatusChange]);

  useEffect(() => {
    void reloadStatus();
  }, [reloadStatus]);

  const handleSaveClientId = async () => {
    setBusyAction('save');
    setFeedback(null);
    try {
      const next = await saveYouTubeClientIdConfig(clientIdDraft, redirectMode);
      setStatus(next);
      onStatusChange?.(next);
      setFeedback({
        tone: 'ok',
        text: next.hasClientId
          ? 'Client ID yalnızca bu cihaza kaydedildi.'
          : 'Client ID temizlendi.',
      });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Client ID kaydedilemedi.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConnect = async () => {
    setBusyAction('connect');
    setFeedback(null);
    try {
      const next = await connectYouTubeAccount(clientIdDraft, redirectMode);
      setStatus(next);
      onStatusChange?.(next);
      setFeedback({ tone: 'ok', text: 'YouTube hesabı başarıyla bağlandı.' });
      await loadChannel();
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'YouTube bağlantısı kurulamadı.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setBusyAction('disconnect');
    setFeedback(null);
    try {
      const next = await disconnectYouTubeAccount();
      setStatus(next);
      setChannel(null);
      onStatusChange?.(next);
      setFeedback({ tone: 'info', text: 'YouTube hesabı bağlantısı kesildi ve oturum temizlendi.' });
    } catch (err) {
      setFeedback({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Çıkış yapılırken hata oluştu.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-[#EF4444]/15 border border-[#EF4444]/30 text-[#F87171] inline-flex items-center justify-center shrink-0">
              <Tv className="w-4.5 h-4.5" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-[#F2F4F7]">
                YouTube Hesabı (Data API v3)
              </h3>
              <p className="text-[11px] text-[#8A92A2]">
                Client Secret gerektirmez · Play Services / PKCE · Token yalnızca bu cihazda saklanır
              </p>
            </div>
          </div>

          {loadingStatus ? (
            <Loader2 className="w-4 h-4 text-[#22D3EE] animate-spin shrink-0" />
          ) : status?.connected && !status.reauthRequired ? (
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-[#10B981]/15 border border-[#10B981]/40 text-[#6EE7B7]">
              Bağlı
            </span>
          ) : status?.reauthRequired ? (
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-[#F59E0B]/15 border border-[#F59E0B]/40 text-[#FDE68A]">
              Tekrar Giriş Gerekli
            </span>
          ) : (
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md bg-[#1B1F27] border border-[#2A3140] text-[#98A0AF]">
              Bağlı Değil
            </span>
          )}
        </div>

        {!isNative && (
          <div className="rounded-lg border border-[#06B6D4]/30 bg-[#06B6D4]/8 px-3 py-2 flex items-start gap-2">
            <Info className="w-4 h-4 text-[#22D3EE] shrink-0 mt-0.5" />
            <p className="text-[11px] text-[#CBD5E1] leading-snug">
              Web tarayıcı modundasınız. Doğrudan OAuth bağlantısı ve parçalı yükleme Android APK içinde çalışır; webde paket hazırlama ve tek tıkla kopyalama sorunsuz çalışır.
            </p>
          </div>
        )}

        {status?.reauthRequired && (
          <div className="rounded-lg border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2.5 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
            <p className="text-xs text-[#FDE68A] leading-snug">
              Oturum süreniz doldu veya izin iptal edildi. Lütfen aşağıdan <strong>Tekrar Giriş Yap</strong> ile hesabınızı yeniden bağlayın.
            </p>
          </div>
        )}

        {/* User-provided Google OAuth Client ID (zero embedded credentials!) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <label className="block text-[11px] font-semibold text-[#C8CDD6]">
              {redirectMode === 'play_services'
                ? 'Google OAuth Client ID (İsteğe bağlı — Play Services paket + SHA-1 doğrular)'
                : 'Kendi Google OAuth Client ID’niz (Yalnızca cihazda tutulur)'}
            </label>
          </div>
          {redirectMode === 'play_services' && (
            <p className="text-[11px] text-[#8A92A2] leading-snug">
              <strong>Android Native (Önerilen)</strong> modunda Google Cloud Console’da <em>Custom URI scheme</em> açmanız gerekmez; <span className="font-mono text-[#CBD5E1]">{YOUTUBE_APP_PACKAGE}</span> paket adı ve APK imza <strong>SHA-1</strong> parmak izi doğrudan doğrulanır.
            </p>
          )}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={clientIdDraft}
              onChange={(e) => setClientIdDraft(e.target.value)}
              placeholder={
                redirectMode === 'play_services'
                  ? 'İsteğe bağlı: 123456789-xxxx.apps.googleusercontent.com'
                  : '123456789-xxxx.apps.googleusercontent.com'
              }
              className="flex-1 min-w-0 min-h-[42px] rounded-lg bg-[#08090B] border border-[#252A34] focus:border-[#06B6D4] px-3 text-xs font-mono text-[#F2F4F7] placeholder:text-[#4E5768] focus:outline-none"
            />
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={handleSaveClientId}
              className="min-h-[42px] px-4 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-semibold text-[#F2F4F7] cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {busyAction === 'save' ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </div>

        {/* Auth / Redirect Mode Selector */}
        <div className="space-y-1.5">
          <span className="block text-[11px] font-semibold text-[#98A0AF]">
            Giriş Modu
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setRedirectMode('play_services')}
              className={`min-h-[42px] px-3 py-2 rounded-lg border text-left text-[11px] cursor-pointer transition-colors ${
                redirectMode === 'play_services'
                  ? 'border-[#06B6D4] bg-[#06B6D4]/12 text-[#E0F2FE]'
                  : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A]'
              }`}
            >
              <div className="font-semibold">Android Native (Önerilen)</div>
              <div className="text-[10px] opacity-80 leading-snug">
                Google Play Services · Custom URI gerekmez
              </div>
            </button>
            <button
              type="button"
              onClick={() => setRedirectMode('loopback')}
              className={`min-h-[42px] px-3 py-2 rounded-lg border text-left text-[11px] cursor-pointer transition-colors ${
                redirectMode === 'loopback'
                  ? 'border-[#06B6D4] bg-[#06B6D4]/12 text-[#E0F2FE]'
                  : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A]'
              }`}
            >
              <div className="font-semibold">Loopback PKCE</div>
              <div className="font-mono text-[10px] opacity-80 leading-snug">
                127.0.0.1 · Masaüstü Client ID (secretsiz)
              </div>
            </button>
            <button
              type="button"
              onClick={() => setRedirectMode('app_scheme')}
              className={`min-h-[42px] px-3 py-2 rounded-lg border text-left text-[11px] cursor-pointer transition-colors ${
                redirectMode === 'app_scheme'
                  ? 'border-[#06B6D4] bg-[#06B6D4]/12 text-[#E0F2FE]'
                  : 'border-[#1E222B] bg-[#08090B] text-[#98A0AF] hover:border-[#343B4A]'
              }`}
            >
              <div className="font-semibold">Uygulama Şeması</div>
              <div className="font-mono text-[10px] opacity-80 truncate" title={YOUTUBE_APP_REDIRECT_URI}>
                Console’da Custom URI açık olmalı
              </div>
            </button>
          </div>
        </div>

        {/* Helpful non-secret package info copy pills */}
        <div className="flex flex-wrap items-center gap-2 text-[10px] text-[#8A92A2]">
          <button
            type="button"
            onClick={() => copyText('pkg', YOUTUBE_APP_PACKAGE)}
            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#08090B] border border-[#1E222B] hover:border-[#343B4A] text-[#CBD5E1] font-mono cursor-pointer"
          >
            {copiedKey === 'pkg' ? <Check className="w-3 h-3 text-[#34D399]" /> : <Copy className="w-3 h-3" />}
            <span>Paket: {YOUTUBE_APP_PACKAGE}</span>
          </button>
          <span className="text-[#64748B]">İzinler: youtube.upload, youtube.readonly</span>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {!status?.connected || status.reauthRequired ? (
            <button
              type="button"
              disabled={busyAction !== null || !isNative}
              onClick={handleConnect}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-4 rounded-lg bg-[#EF4444] hover:bg-[#DC2626] disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors"
            >
              {busyAction === 'connect' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogIn className="w-4 h-4" />
              )}
              <span>{status?.reauthRequired ? 'Tekrar Giriş Yap' : 'YouTube Hesabı Bağla'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                disabled={loadingChannel || busyAction !== null}
                onClick={loadChannel}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-[#1B1F27] hover:bg-[#262C38] border border-[#2E3543] text-xs font-semibold text-[#F2F4F7] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingChannel ? 'animate-spin' : ''}`} />
                <span>Kanalı Yenile</span>
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-[#1F1315] hover:bg-[#2C181B] border border-[#EF4444]/40 text-xs font-semibold text-[#FCA5A5] cursor-pointer disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Çıkış Yap</span>
              </button>
            </>
          )}
        </div>

        {feedback && (
          <div
            className={`rounded-lg px-3 py-2 text-xs border ${
              feedback.tone === 'ok'
                ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#A7F3D0]'
                : feedback.tone === 'error'
                  ? 'border-[#EF4444]/40 bg-[#EF4444]/10 text-[#FCA5A5]'
                  : 'border-[#252A34] bg-[#08090B] text-[#CBD5E1]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="rounded-lg border border-[#1E222B] bg-[#08090B] px-3 py-2 flex items-start gap-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#34D399] shrink-0 mt-0.5" />
          <p className="text-[11px] text-[#98A0AF] leading-snug">
            Kaynak kodda veya APK’da hiçbir Client ID, secret ya da token gömülü değildir. {YOUTUBE_UNVERIFIED_APP_NOTICE}
          </p>
        </div>
      </div>

      {/* Connected Channel Summary Card (Low-quota: 2 units total!) */}
      {status?.connected && !status.reauthRequired && channel && (
        <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-3.5">
          <div className="flex items-center gap-3">
            {channel.avatarUrl ? (
              <img
                src={channel.avatarUrl}
                alt={channel.title}
                referrerPolicy="no-referrer"
                className="w-12 h-12 rounded-full object-cover border border-white/10 shrink-0"
              />
            ) : (
              <span className="w-12 h-12 rounded-full bg-[#1B1F27] border border-white/10 flex items-center justify-center text-[#22D3EE] shrink-0">
                <Tv className="w-5 h-5" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <div className="font-display text-sm font-bold text-[#F2F4F7] truncate">
                {channel.title}
              </div>
              {channel.handle && (
                <div className="text-[11px] font-mono text-[#8A92A2] truncate">{channel.handle}</div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-[#8A92A2]">
                <Users className="w-3 h-3" />
                <span>Abone</span>
              </div>
              <div className="mt-1 text-sm font-bold font-mono text-[#F2F4F7]">
                {channel.hiddenSubscriberCount ? 'Gizli' : formatCompactCount(channel.subscriberCount)}
              </div>
            </div>
            <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-[#8A92A2]">
                <Eye className="w-3 h-3" />
                <span>İzlenme</span>
              </div>
              <div className="mt-1 text-sm font-bold font-mono text-[#F2F4F7]">
                {formatCompactCount(channel.viewCount)}
              </div>
            </div>
            <div className="rounded-lg bg-[#08090B] border border-[#1E222B] p-2.5">
              <div className="flex items-center gap-1 text-[10px] text-[#8A92A2]">
                <Video className="w-3 h-3" />
                <span>Video</span>
              </div>
              <div className="mt-1 text-sm font-bold font-mono text-[#F2F4F7]">
                {formatCompactCount(channel.videoCount)}
              </div>
            </div>
          </div>

          {channel.recentVideos.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[#8A92A2]">Son Videolar</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {channel.recentVideos.map((v) => (
                  <a
                    key={v.videoId}
                    href={v.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="flex items-center gap-2.5 p-2 rounded-lg bg-[#08090B] border border-[#1E222B] hover:border-[#343B4A] transition-colors min-w-0"
                  >
                    {v.thumbnailUrl ? (
                      <img
                        src={v.thumbnailUrl}
                        alt={v.title}
                        referrerPolicy="no-referrer"
                        className="w-16 h-9 rounded object-cover shrink-0"
                      />
                    ) : (
                      <span className="w-16 h-9 rounded bg-[#1B1F27] flex items-center justify-center shrink-0">
                        <Video className="w-4 h-4 text-[#64748B]" />
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-[#E5E7EB] truncate flex-1">
                      {v.title}
                    </span>
                    <ExternalLink className="w-3 h-3 text-[#64748B] shrink-0" />
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {/* Ultra Automation Toggle (Default OFF, synced across Settings & AI Wizard) */}
      <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-2.5">
        <button
          type="button"
          role="switch"
          aria-checked={ultraAutomation}
          onClick={() => {
            const next = !ultraAutomation;
            setUltraAutomation(next);
            saveYouTubeUltraAutomation(next);
            onUltraAutomationChange?.(next);
          }}
          className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-[#F2F4F7]">
                Ultra Otomasyon (Onaysız Tam Otomatik Yükleme)
              </span>
              <span
                className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                  ultraAutomation
                    ? 'bg-[#F59E0B]/15 text-[#FDE68A]'
                    : 'bg-[#1B1F27] text-[#8A92A2]'
                }`}
              >
                {ultraAutomation ? 'Açık' : 'Kapalı'}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-[#98A0AF] leading-relaxed">
              {ultraAutomation
                ? 'Açık: “YouTube İçin Hazırla” akışında MP4 dışa aktarma, dosya kontrolü ve oturum doğrulaması geçince İncele ve Onayla modalında beklemeden doğrudan YouTube’a yükler.'
                : 'Kapalı (varsayılan): Yükleme öncesinde İncele ve Onayla penceresi açılır ve son onayınız beklenir.'}
            </p>
          </div>
          <span
            aria-hidden="true"
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
              ultraAutomation ? 'bg-[#F59E0B]' : 'bg-[#252A34]'
            }`}
          >
            <span
              className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-white shadow transition-transform duration-200 ${
                ultraAutomation ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </span>
        </button>
      </div>

      {/* Hardware Encoder Safety Control */}
      {onRetryHardwareEncoder && (
        <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#F2F4F7]">Video Kodlayıcı Modu</span>
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded ${
                encoderHardwareBlocked
                  ? 'bg-[#F59E0B]/15 text-[#FDE68A]'
                  : 'bg-[#10B981]/15 text-[#6EE7B7]'
              }`}
            >
              {encoderHardwareBlocked ? 'Yazılım Modu Kilitli' : 'Otomatik / Hazır'}
            </span>
          </div>
          {encoderHardwareBlocked && (
            <p className="text-[11px] text-[#FDE68A] leading-relaxed">
              {HARDWARE_BLOCKED_ENCODER_NOTICE}
            </p>
          )}
          <button
            type="button"
            onClick={async () => {
              await onRetryHardwareEncoder();
              setEncoderResetFeedback(
                'Donanım kodlayıcı kilidi sıfırlandı. Sonraki dışa aktarmada yeniden test edilebilir.'
              );
            }}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#22D3EE] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Donanım kodlayıcıyı yeniden dene</span>
          </button>
          {encoderResetFeedback && (
            <p className="text-[11px] text-[#6EE7B7] leading-snug">{encoderResetFeedback}</p>
          )}
        </div>
      )}

      {/* Diagnostics / Crash Log Saver */}
      <div className="rounded-xl bg-[#0D0F13] border border-[#1E222B] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#F2F4F7]">Tanı &amp; Çökme Logları</span>
          <span className="text-[10px] font-mono text-[#7E8799]">Downloads/WeroStudio-Logs</span>
        </div>
        <p className="text-[11px] text-[#98A0AF] leading-relaxed">
          Son 200 olay satırını cihazın İndirilenler klasörüne .txt olarak kaydeder. API anahtarları, OAuth tokenları ve şifreler otomatik olarak maskelenir.
        </p>
        <button
          type="button"
          disabled={logSaving}
          onClick={async () => {
            if (logSaving) return;
            setLogSaving(true);
            setLogFeedback(null);
            try {
              const saved = await saveDiagnosticsLog({
                prefix: 'wero-log',
                reason: 'Ayarlar ekranından manuel tanı logu kaydı',
              });
              setLogFeedback({
                ok: true,
                text: `Log kaydedildi: ${saved.savedLocation}`,
              });
            } catch (err) {
              setLogFeedback({
                ok: false,
                text: err instanceof Error ? err.message : 'Log kaydedilemedi.',
              });
            } finally {
              setLogSaving(false);
            }
          }}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#13161C] hover:bg-[#1B1F27] border border-[#252A34] text-xs font-semibold text-[#CBD5E1] hover:text-[#22D3EE] cursor-pointer disabled:opacity-50"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>{logSaving ? 'Kaydediliyor…' : 'Son Logu Kaydet'}</span>
        </button>
        {logFeedback && (
          <p
            className={`text-[11px] leading-snug ${
              logFeedback.ok ? 'text-[#6EE7B7]' : 'text-[#FCA5A5]'
            }`}
          >
            {logFeedback.text}
          </p>
        )}
      </div>
    </div>
  );
}
