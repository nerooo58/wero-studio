import { PluginListenerHandle, registerPlugin } from '@capacitor/core';

export interface DownloadProgressEvent {
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface DownloadAndInstallResult {
  status: 'installer_launched' | 'needs_permission';
  filePath: string;
  sha256?: string;
}

export interface UpdaterPluginInterface {
  fetchManifest(options: { urls: string[] }): Promise<{ jsonText: string; sourceUrl: string }>;
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<{ opened: boolean }>;
  downloadAndInstallApk(options: {
    url: string;
    sha256: string;
    fileName?: string;
  }): Promise<DownloadAndInstallResult>;
  installDownloadedApk(options: { filePath: string }): Promise<DownloadAndInstallResult>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const UpdaterPlugin = registerPlugin<UpdaterPluginInterface>('Updater');
