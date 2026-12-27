import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { GITHUB_RELEASES_URL } from './config';
import { InstalledVersionInfo, RemoteReleaseManifest } from './updaterService';
import weroLogo from '../assets/images/wero_studio_logo_1798405642834.jpg';

export type UpdateModalState =
  | { status: 'closed' }
  | { status: 'checking' }
  | { status: 'upToDate'; current: InstalledVersionInfo }
  | { status: 'available'; current: InstalledVersionInfo; remote: RemoteReleaseManifest }
  | {
      status: 'downloading';
      remote: RemoteReleaseManifest;
      progress: number;
      downloadedBytes: number;
      totalBytes: number;
    }
  | {
      status: 'needsPermission';
      remote: RemoteReleaseManifest;
      filePath: string;
    }
  | { status: 'launched'; remote: RemoteReleaseManifest }
  | { status: 'error'; message: string; remote?: RemoteReleaseManifest };

interface UpdateModalProps {
  state: UpdateModalState;
  onClose: () => void;
  onStartUpdate: (remote: RemoteReleaseManifest) => void;
  onOpenPermissionSettings: () => void;
  onRetryInstallAfterPermission: (remote: RemoteReleaseManifest, filePath: string) => void;
  onRetryCheck: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateModal({
  state,
  onClose,
  onStartUpdate,
  onOpenPermissionSettings,
  onRetryInstallAfterPermission,
  onRetryCheck,
}: UpdateModalProps) {
  if (state.status === 'closed') return null;

  const isBusy = state.status === 'checking' || state.status === 'downloading';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#11141B] border border-white/[0.1] p-6 shadow-[0_32px_88px_rgba(0,0,0,0.75)]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={weroLogo}
              alt="Wero Studio"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-white/[0.12] shadow-[0_2px_10px_rgba(59,130,246,0.25)] shrink-0"
            />
            <div className="min-w-0">
              <h2 id="update-modal-title" className="text-lg font-bold text-[#F4F6FA] truncate">
                {state.status === 'checking' && 'Güncelleme Denetleniyor'}
                {state.status === 'upToDate' && 'Wero Studio Güncel'}
                {state.status === 'available' && `Yeni sürüm: v${state.remote.version}`}
                {state.status === 'downloading' && `İndiriliyor: v${state.remote.version}`}
                {state.status === 'needsPermission' && 'Kurulum İzni Gerekli'}
                {state.status === 'launched' && 'Kurulum Başlatıldı'}
                {state.status === 'error' && 'Güncelleme Hatası'}
              </h2>
              <p className="mt-1 text-xs font-mono tabular-nums text-[#8792A8]">
                {state.status === 'available' &&
                  `v${state.current.version} (${state.current.versionCode}) → v${state.remote.version} (${state.remote.versionCode})`}
                {state.status === 'upToDate' &&
                  `Sürüm v${state.current.version} (${state.current.versionCode})`}
                {(state.status === 'checking' || state.status === 'error') &&
                  `Mevcut sürüm: v${__APP_VERSION__} (${__APP_VERSION_CODE__})`}
                {(state.status === 'downloading' ||
                  state.status === 'needsPermission' ||
                  state.status === 'launched') &&
                  `v${state.remote.version} · SHA-256 doğrulamalı`}
              </p>
            </div>
          </div>

          {!isBusy && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-[#8792A8] hover:text-white hover:bg-[#1E2431] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {state.status === 'checking' && (
          <div className="mt-6 rounded-xl bg-[#0D1016] border border-white/[0.06] p-4 flex items-center gap-3 text-sm text-[#CBD5E1]">
            <Loader2 className="w-5 h-5 text-[#60A5FA] animate-spin shrink-0" />
            <span>En son sürüm kontrol ediliyor...</span>
          </div>
        )}

        {state.status === 'upToDate' && (
          <div className="mt-5">
            <div className="rounded-xl bg-[#0D1016] border border-white/[0.06] p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#22C55E]/15 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
              </span>
              <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                En güncel Wero Studio sürümünü kullanıyorsunuz.
              </span>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-5 rounded-xl bg-[#1F2636] hover:bg-[#293348] text-sm font-semibold text-[#F4F6FA] transition-colors cursor-pointer"
              >
                Tamam
              </button>
            </div>
          </div>
        )}

        {state.status === 'available' && (
          <div className="mt-5">
            {state.remote.releaseNotes && (
              <div className="rounded-xl bg-[#0D1016] border border-white/[0.06] p-3.5 text-xs text-[#CBD5E1] leading-relaxed whitespace-pre-line max-h-40 overflow-y-auto">
                {state.remote.releaseNotes}
              </div>
            )}
            {!state.current.isNativeAndroid && (
              <p className="mt-3 text-xs text-[#8792A8] leading-relaxed">
                Web önizlemesindesiniz. Doğrudan APK olarak indirebilirsiniz.
              </p>
            )}
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] transition-colors cursor-pointer"
              >
                Sonra
              </button>
              {state.current.isNativeAndroid ? (
                <button
                  type="button"
                  onClick={() => onStartUpdate(state.remote)}
                  className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Güncelle</span>
                </button>
              ) : (
                <a
                  href={state.remote.apkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
                >
                  <Download className="w-4 h-4" />
                  <span>APK İndir</span>
                </a>
              )}
            </div>
          </div>
        )}

        {state.status === 'downloading' && (
          <div className="mt-6">
            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#DCE2EE] mb-2.5">
              <span>
                {state.totalBytes > 0
                  ? `${formatBytes(state.downloadedBytes)} / ${formatBytes(state.totalBytes)}`
                  : formatBytes(state.downloadedBytes)}
              </span>
              <span className="font-semibold text-[#60A5FA]">
                {state.progress >= 0 ? `%${state.progress}` : '...'}
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#1E2433] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#3B82F6] transition-[width] duration-150"
                style={{
                  width: `${
                    state.progress >= 0 ? Math.min(100, Math.max(4, state.progress)) : 35
                  }%`,
                }}
              />
            </div>
            <p className="mt-3.5 text-xs text-[#8792A8] leading-relaxed">
              APK indiriliyor ve SHA-256 doğrulaması yapılıyor.
            </p>
          </div>
        )}

        {state.status === 'needsPermission' && (
          <div className="mt-5">
            <div className="rounded-xl bg-[#0D1016] border border-[#F59E0B]/25 p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#F59E0B]/15 flex items-center justify-center shrink-0">
                <ShieldAlert className="w-4 h-4 text-[#FBBF24]" />
              </span>
              <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                Güncelleme doğrulandı. Kurulumu tamamlamak için uygulama yükleme iznini açın.
              </span>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onOpenPermissionSettings}
                className="min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] transition-colors cursor-pointer"
              >
                Ayarları Aç
              </button>
              <button
                type="button"
                onClick={() => onRetryInstallAfterPermission(state.remote, state.filePath)}
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>Kurulumu Başlat</span>
              </button>
            </div>
          </div>
        )}

        {state.status === 'launched' && (
          <div className="mt-5">
            <div className="rounded-xl bg-[#0D1016] border border-white/[0.06] p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#22C55E]/15 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 text-[#4ADE80]" />
              </span>
              <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                SHA-256 doğrulaması tamamlandı ve Android yükleyicisi açıldı.
              </span>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-5 rounded-xl bg-[#1F2636] hover:bg-[#293348] text-sm font-semibold text-[#F4F6FA] transition-colors cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="mt-5">
            <div className="rounded-xl bg-[#0D1016] border border-[#F87171]/20 p-4 flex items-start gap-3">
              <span className="w-8 h-8 rounded-full bg-[#F87171]/15 flex items-center justify-center shrink-0">
                <AlertCircle className="w-4 h-4 text-[#FCA5A5]" />
              </span>
              <span className="text-xs sm:text-sm text-[#CBD5E1] leading-relaxed pt-1">
                {state.message}
              </span>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-2.5">
              <a
                href={state.remote?.apkUrl || GITHUB_RELEASES_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-3.5 rounded-xl bg-[#171B24] border border-white/[0.1] text-xs font-semibold text-[#CBD5E1] hover:bg-[#202634] transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Sürümleri Aç</span>
              </a>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 rounded-xl bg-[#171B24] border border-white/[0.1] text-sm font-semibold text-[#CBD5E1] hover:bg-[#202634] transition-colors cursor-pointer"
                >
                  Kapat
                </button>
                <button
                  type="button"
                  onClick={() =>
                    state.remote ? onStartUpdate(state.remote) : onRetryCheck()
                  }
                  className="inline-flex items-center justify-center gap-2 min-h-[42px] px-5 rounded-xl bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Tekrar Dene</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
