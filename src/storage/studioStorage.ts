import { SpeechClip, SubtitleSegment, SubtitleStyle } from '../subtitles/types';
import { MediaKind, ProjectSettings, Scene, VideoFormat } from '../types';

const DB_NAME = 'wero_studio_db';
const DB_VERSION = 1;

const STORE_PROJECTS = 'projects';
const STORE_MEDIA = 'media_files';
const STORE_EXPORTS = 'exported_videos';
const STORE_META = 'meta';

const FALLBACK_ACTIVE_PROJECT_KEY = 'wero_active_project_id';

export interface SavedProjectRecord {
  id: string;
  name: string;
  scenes: Scene[];
  settings: ProjectSettings;
  subtitles: SubtitleSegment[];
  subtitleStyle: SubtitleStyle;
  speechClips?: SpeechClip[];
  selectedSceneId: string;
  createdAt: number;
  updatedAt: number;
}

export interface StoredMediaRecord {
  id: string;
  name: string;
  kind: MediaKind;
  mimeType: string;
  size: number;
  duration?: number;
  width?: number;
  height?: number;
  blob: Blob;
  createdAt: number;
}

export interface SavedExportedVideoRecord {
  id: string;
  projectId: string;
  title: string;
  fileName: string;
  mimeType: string;
  extension: string;
  format: VideoFormat;
  duration: number;
  size: number;
  nativeUri?: string | null;
  savedLocation?: string | null;
  createdAt: number;
  blob: Blob;
}

export interface ExportedVideoMeta {
  id: string;
  projectId: string;
  title: string;
  fileName: string;
  mimeType: string;
  extension: string;
  format: VideoFormat;
  duration: number;
  size: number;
  nativeUri?: string | null;
  savedLocation?: string | null;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openStudioDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB kullanılamıyor'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_EXPORTS)) {
        db.createObjectStore(STORE_EXPORTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error || new Error('Veritabanı açılamadı'));
    };
  });

  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Veritabanı isteği başarısız'));
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('İşlem tamamlanamadı'));
    tx.onabort = () => reject(tx.error || new Error('İşlem iptal edildi'));
  });
}

export async function requestPersistentDeviceStorage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Best effort only
  }
}

export async function getActiveProjectId(): Promise<string | null> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_META, 'readonly');
    const row = await idbRequest<{ key: string; value: string } | undefined>(
      tx.objectStore(STORE_META).get('activeProjectId')
    );
    if (row?.value) return row.value;
  } catch {
    // Fall back to localStorage
  }
  try {
    return window.localStorage.getItem(FALLBACK_ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export async function setActiveProjectId(projectId: string): Promise<void> {
  try {
    window.localStorage.setItem(FALLBACK_ACTIVE_PROJECT_KEY, projectId);
  } catch {
    // ignore
  }
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key: 'activeProjectId', value: projectId });
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function loadAllProjects(): Promise<SavedProjectRecord[]> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const items = await idbRequest<SavedProjectRecord[]>(tx.objectStore(STORE_PROJECTS).getAll());
    return (items || []).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  } catch {
    return [];
  }
}

export async function saveProjectRecord(project: SavedProjectRecord): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(project);
    await waitTransaction(tx);
  } catch {
    // ignore transient storage errors
  }
}

export async function deleteProjectRecord(projectId: string): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(projectId);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function loadAllMediaRecords(): Promise<StoredMediaRecord[]> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readonly');
    const items = await idbRequest<StoredMediaRecord[]>(tx.objectStore(STORE_MEDIA).getAll());
    return (items || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  } catch {
    return [];
  }
}

export async function saveMediaRecord(record: StoredMediaRecord): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).put(record);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function updateMediaRecordMetadata(
  mediaId: string,
  patch: Partial<Pick<StoredMediaRecord, 'duration' | 'width' | 'height'>>
): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    const store = tx.objectStore(STORE_MEDIA);
    const existing = await idbRequest<StoredMediaRecord | undefined>(store.get(mediaId));
    if (existing) {
      store.put({ ...existing, ...patch });
    }
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function deleteMediaRecord(mediaId: string): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    tx.objectStore(STORE_MEDIA).delete(mediaId);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function saveExportedVideoRecord(record: SavedExportedVideoRecord): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readwrite');
    tx.objectStore(STORE_EXPORTS).put(record);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}

export async function loadAllExportedVideoMetas(): Promise<ExportedVideoMeta[]> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readonly');
    const records = await idbRequest<SavedExportedVideoRecord[]>(
      tx.objectStore(STORE_EXPORTS).getAll()
    );
    return (records || [])
      .map((r) => ({
        id: r.id,
        projectId: r.projectId,
        title: r.title,
        fileName: r.fileName,
        mimeType: r.mimeType,
        extension: r.extension,
        format: r.format,
        duration: r.duration,
        size: r.size,
        nativeUri: r.nativeUri,
        savedLocation: r.savedLocation,
        createdAt: r.createdAt,
      }))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  } catch {
    return [];
  }
}

export async function loadExportedVideoRecord(
  id: string
): Promise<SavedExportedVideoRecord | null> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readonly');
    const rec = await idbRequest<SavedExportedVideoRecord | undefined>(
      tx.objectStore(STORE_EXPORTS).get(id)
    );
    return rec ?? null;
  } catch {
    return null;
  }
}

export async function deleteExportedVideoRecord(id: string): Promise<void> {
  try {
    const db = await openStudioDb();
    const tx = db.transaction(STORE_EXPORTS, 'readwrite');
    tx.objectStore(STORE_EXPORTS).delete(id);
    await waitTransaction(tx);
  } catch {
    // ignore
  }
}
