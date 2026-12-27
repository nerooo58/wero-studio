import {
  AlertCircle,
  CheckCircle2,
  Download,
  Loader2,
  RefreshCw,
  ShieldAlert,
  X,
} from 'lucide-react';
import { InstalledVersionInfo, RemoteReleaseManifest } from './updaterService';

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-modal-title"
    >
      <div className="w-full max-w-md rounded-xl bg-[#151820] border border-[#2A303E] p-6 shadow-[0_28px_80px_rgba(0,0,0,0.7)]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="update-modal-title" className="text-lg font-bold text-[#F3F6FA]">
              {state.status === 'checking' && 'Güncelleme Denetleniyor'}
              {state.status === 'upToDate' && 'Wero Studio Güncel'}
              {state.status === 'available' && `Yeni sürüm: v${state.remote.version}`}
              {state.status === 'downloading' && `İndiriliyor: v${state.remote.version}`}
              {state.status === 'needsPermission' && 'Kurulum İzni Gerekli'}
              {state.status === 'launched' && 'Kurulum Başlatıldı'}
              {state.status === 'error' && 'Güncelleme Hatası'}
            </h2>
            <p className="mt-1 text-xs font-mono tabular-nums text-[#8C98AB]">
              {state.status === 'available' &&
                `Mevcut: v${state.current.version} (${state.current.versionCode}) → Yeni: v${state.remote.version} (${state.remote.versionCode})`}
              {state.status === 'upToDate' &&
                `Yüklü sürüm: v${state.current.version} (${state.current.versionCode})`}
              {(state.status === 'downloading' ||
                state.status === 'needsPermission' ||
                state.status === 'launched') &&
                `Sürüm v${state.remote.version} · SHA-256 doğrulamalı`}
            </p>
          </div>

          {!isBusy && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Kapat"
              className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#8C98AB] hover:text-white hover:bg-[#232936] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {state.status === 'checking' && (
          <div className="mt-6 flex items-center gap-3 text-sm text-[#CBD5E1]">
            <Loader2 className="w-5 h-5 text-[#3B82F6] animate-spin shrink-0" />
            <span>GitHub Releases üzerinden en son sürüm kontrol ediliyor...</span>
          </div>
        )}

        {state.status === 'upToDate' && (
          <div className="mt-5">
            <div className="flex items-start gap-3 text-sm text-[#CBD5E1]">
              <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                En güncel Wero Studio sürümünü kullanıyorsunuz.
              </span>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md bg-[#232936] hover:bg-[#2E3646] text-sm font-medium text-[#F3F6FA] transition-colors cursor-pointer"
              >
                Tamam
              </button>
            </div>
          </div>
        )}

        {state.status === 'available' && (
          <div className="mt-5">
            {state.remote.releaseNotes && (
              <div className="rounded-lg bg-[#0E1117] border border-[#242A36] p-3.5 text-xs text-[#CBD5E1] leading-relaxed whitespace-pre-line max-h-40 overflow-y-auto">
                {state.remote.releaseNotes}
              </div>
            )}
            {!state.current.isNativeAndroid && (
              <p className="mt-3 text-xs text-[#94A0B4] leading-relaxed">
                Web tarayıcı önizlemesindesiniz. Güncelle butonuna bastığınızda APK dosyasını doğrudan indirebilirsiniz.
              </p>
            )}
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md border border-[#323A4A] text-sm font-medium text-[#CBD5E1] hover:bg-[#232936] transition-colors cursor-pointer"
              >
                Sonra
              </button>
              {state.current.isNativeAndroid ? (
                <button
                  type="button"
                  onClick={() => onStartUpdate(state.remote)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Güncelle</span>
                </button>
              ) : (
                <a
                  href={state.remote.apkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors"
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
            <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#CBD5E1] mb-2">
              <span>
                {state.totalBytes > 0
                  ? `${formatBytes(state.downloadedBytes)} / ${formatBytes(state.totalBytes)}`
                  : formatBytes(state.downloadedBytes)}
              </span>
              <span>{state.progress >= 0 ? `%${state.progress}` : '...'}</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#242A36] overflow-hidden">
              <div
                className="h-full bg-[#3B82F6] transition-[width] duration-150"
                style={{
                  width: `${
                    state.progress >= 0 ? Math.min(100, Math.max(4, state.progress)) : 35
                  }%`,
                }}
              />
            </div>
            <p className="mt-3 text-xs text-[#8C98AB] leading-relaxed">
              APK indiriliyor ve SHA-256 bütünlük kontrolü yapılıyor. Lütfen uygulamayı kapatmayın.
            </p>
          </div>
        )}

        {state.status === 'needsPermission' && (
          <div className="mt-5">
            <div className="flex items-start gap-3 text-sm text-[#CBD5E1]">
              <ShieldAlert className="w-5 h-5 text-[#F59E0B] shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                Güncelleme dosyası indirildi ve SHA-256 ile doğrulandı. Kurulumu başlatmak için
                Android ayarlarından Wero Studio için uygulama yükleme iznini açın.
              </span>
            </div>
            <div className="mt-6 flex flex-wrap items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onOpenPermissionSettings}
                className="px-3.5 py-2 rounded-md border border-[#323A4A] text-sm font-medium text-[#CBD5E1] hover:bg-[#232936] transition-colors cursor-pointer"
              >
                Ayarları Aç
              </button>
              <button
                type="button"
                onClick={() => onRetryInstallAfterPermission(state.remote, state.filePath)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <span>Kurulumu Başlat</span>
              </button>
            </div>
          </div>
        )}

        {state.status === 'launched' && (
          <div className="mt-5">
            <div className="flex items-start gap-3 text-sm text-[#CBD5E1]">
              <CheckCircle2 className="w-5 h-5 text-[#22C55E] shrink-0 mt-0.5" />
              <span className="leading-relaxed">
                SHA-256 doğrulaması tamamlandı ve Android paket yükleyicisi açıldı. Ekrandaki
                onayla güncellemeyi tamamlayabilirsiniz.
              </span>
            </div>
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md bg-[#232936] hover:bg-[#2E3646] text-sm font-medium text-[#F3F6FA] transition-colors cursor-pointer"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="mt-5">
            <div className="flex items-start gap-3 text-sm text-[#CBD5E1]">
              <AlertCircle className="w-5 h-5 text-[#F87171] shrink-0 mt-0.5" />
              <span className="leading-relaxed">{state.message}</span>
            </div>
            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-md border border-[#323A4A] text-sm font-medium text-[#CBD5E1] hover:bg-[#232936] transition-colors cursor-pointer"
              >
                Kapat
              </button>
              <button
                type="button"
                onClick={() =>
                  state.remote ? onStartUpdate(state.remote) : onRetryCheck()
                }
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#3B82F6] hover:bg-[#2563EB] text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Tekrar Dene</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
