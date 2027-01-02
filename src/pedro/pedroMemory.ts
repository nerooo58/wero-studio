import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';

const MEMORY_FOLDER = 'Pedro';
const DEFAULT_MEMORY_FILE = 'hafiza.md';
const WEB_STORAGE_KEY = 'pedro_memory_files_v1';

const DEFAULT_MEMORY_TEMPLATE = `# Pedro Kalıcı Hafıza

- Hitap: Efendim
- Asistan: Pedro (kişisel yapay zeka asistanı)
- Proje: Wero Studio entegrasyonu aktif
`;

export interface MemoryResult {
  ok: boolean;
  fileName?: string;
  content?: string;
  files?: string[];
  source: 'android_documents' | 'local_storage';
  permissionRequired?: boolean;
  error?: string;
}

function isNativeAndroid(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function sanitizeMemoryFileName(raw?: string): string {
  const base = (raw || DEFAULT_MEMORY_FILE)
    .trim()
    .replace(/\\/g, '/')
    .split('/')
    .pop() || DEFAULT_MEMORY_FILE;
  const cleaned = base.replace(/[^a-zA-Z0-9._\-\u00C0-\u024F]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return DEFAULT_MEMORY_FILE;
  }
  return cleaned.toLowerCase().endsWith('.md') ? cleaned : `${cleaned}.md`;
}

function readWebStore(): Record<string, string> {
  if (typeof window === 'undefined' || !window.localStorage) return {};
  try {
    const raw = window.localStorage.getItem(WEB_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
    return {};
  } catch {
    return {};
  }
}

function writeWebStore(store: Record<string, string>): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(WEB_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Ignore quota errors
  }
}

function ensureWebSeedFile(): Record<string, string> {
  const store = readWebStore();
  if (!(DEFAULT_MEMORY_FILE in store)) {
    store[DEFAULT_MEMORY_FILE] = DEFAULT_MEMORY_TEMPLATE;
    writeWebStore(store);
  }
  return store;
}

export async function ensurePedroMemoryAccess(): Promise<{
  granted: boolean;
  source: 'android_documents' | 'local_storage';
  error?: string;
}> {
  if (!isNativeAndroid()) {
    ensureWebSeedFile();
    return { granted: true, source: 'local_storage' };
  }

  try {
    const perm = await Filesystem.checkPermissions();
    if (perm.publicStorage !== 'granted') {
      const requested = await Filesystem.requestPermissions();
      if (requested.publicStorage !== 'granted') {
        // Android 11+ scoped storage still allows app-owned Documents/Pedro without publicStorage on many builds.
        // We probe mkdir below before concluding denial.
      }
    }
  } catch {
    // Older/newer Android versions may throw on checkPermissions; probe directory directly.
  }

  try {
    await Filesystem.mkdir({
      path: MEMORY_FOLDER,
      directory: Directory.Documents,
      recursive: true,
    });
  } catch {
    // Directory may already exist
  }

  try {
    await Filesystem.stat({
      path: `${MEMORY_FOLDER}/${DEFAULT_MEMORY_FILE}`,
      directory: Directory.Documents,
    });
    return { granted: true, source: 'android_documents' };
  } catch {
    try {
      await Filesystem.writeFile({
        path: `${MEMORY_FOLDER}/${DEFAULT_MEMORY_FILE}`,
        data: DEFAULT_MEMORY_TEMPLATE,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      return { granted: true, source: 'android_documents' };
    } catch (err) {
      ensureWebSeedFile();
      return {
        granted: false,
        source: 'local_storage',
        error: err instanceof Error ? err.message : 'Pedro bellek klasörüne yazılamadı.',
      };
    }
  }
}

export async function readMemory(args: { fileName?: string } = {}): Promise<MemoryResult> {
  const fileName = sanitizeMemoryFileName(args.fileName);

  if (isNativeAndroid()) {
    try {
      await ensurePedroMemoryAccess();
      const res = await Filesystem.readFile({
        path: `${MEMORY_FOLDER}/${fileName}`,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
      });
      const content = typeof res.data === 'string' ? res.data : '';
      return { ok: true, fileName, content, source: 'android_documents' };
    } catch (err) {
      const fallback = ensureWebSeedFile();
      if (fileName in fallback) {
        return { ok: true, fileName, content: fallback[fileName], source: 'local_storage' };
      }
      return {
        ok: false,
        fileName,
        source: 'android_documents',
        error: err instanceof Error ? err.message : `${fileName} bulunamadı.`,
      };
    }
  }

  const store = ensureWebSeedFile();
  if (!(fileName in store)) {
    return {
      ok: false,
      fileName,
      source: 'local_storage',
      error: `${fileName} bulunamadı.`,
    };
  }
  return { ok: true, fileName, content: store[fileName], source: 'local_storage' };
}

export async function writeMemory(args: {
  fileName?: string;
  content: string;
}): Promise<MemoryResult> {
  const fileName = sanitizeMemoryFileName(args.fileName);
  const content = String(args.content ?? '');

  if (isNativeAndroid()) {
    try {
      await Filesystem.mkdir({
        path: MEMORY_FOLDER,
        directory: Directory.Documents,
        recursive: true,
      }).catch(() => {});
      await Filesystem.writeFile({
        path: `${MEMORY_FOLDER}/${fileName}`,
        data: content,
        directory: Directory.Documents,
        encoding: Encoding.UTF8,
        recursive: true,
      });
      // Mirror in web store so instant boot context never misses recent writes
      const store = ensureWebSeedFile();
      store[fileName] = content;
      writeWebStore(store);
      return { ok: true, fileName, content, source: 'android_documents' };
    } catch (err) {
      const store = ensureWebSeedFile();
      store[fileName] = content;
      writeWebStore(store);
      return {
        ok: true,
        fileName,
        content,
        source: 'local_storage',
        permissionRequired: true,
        error: err instanceof Error ? err.message : 'Cihaz klasörü izni gerekiyor.',
      };
    }
  }

  const store = ensureWebSeedFile();
  store[fileName] = content;
  writeWebStore(store);
  return { ok: true, fileName, content, source: 'local_storage' };
}

export async function updateMemory(args: {
  fileName?: string;
  oldText?: string;
  newText: string;
}): Promise<MemoryResult> {
  const fileName = sanitizeMemoryFileName(args.fileName);
  const existing = await readMemory({ fileName });
  const baseText = existing.ok && typeof existing.content === 'string' ? existing.content : '';
  const oldText = String(args.oldText ?? '');
  const newText = String(args.newText ?? '');

  let updated: string;
  if (oldText && baseText.includes(oldText)) {
    updated = baseText.replace(oldText, newText);
  } else if (!baseText.trim()) {
    updated = newText;
  } else {
    const separator = baseText.endsWith('\n') ? '' : '\n';
    updated = `${baseText}${separator}${newText}\n`;
  }

  return writeMemory({ fileName, content: updated });
}

export async function deleteMemory(args: {
  fileName?: string;
  targetText?: string;
}): Promise<MemoryResult> {
  const fileName = sanitizeMemoryFileName(args.fileName);
  const targetText = typeof args.targetText === 'string' ? args.targetText : '';

  if (targetText.trim()) {
    const existing = await readMemory({ fileName });
    if (!existing.ok) return existing;
    const prev = existing.content ?? '';
    const next = prev
      .split(targetText)
      .join('')
      .replace(/\n{3,}/g, '\n\n')
      .trimEnd();
    return writeMemory({ fileName, content: next ? `${next}\n` : '' });
  }

  if (isNativeAndroid()) {
    try {
      await Filesystem.deleteFile({
        path: `${MEMORY_FOLDER}/${fileName}`,
        directory: Directory.Documents,
      });
      const store = readWebStore();
      delete store[fileName];
      writeWebStore(store);
      return { ok: true, fileName, source: 'android_documents' };
    } catch (err) {
      const store = readWebStore();
      if (fileName in store) {
        delete store[fileName];
        writeWebStore(store);
        return { ok: true, fileName, source: 'local_storage' };
      }
      return {
        ok: false,
        fileName,
        source: 'android_documents',
        error: err instanceof Error ? err.message : `${fileName} silinemedi.`,
      };
    }
  }

  const store = readWebStore();
  if (!(fileName in store)) {
    return { ok: false, fileName, source: 'local_storage', error: `${fileName} bulunamadı.` };
  }
  delete store[fileName];
  writeWebStore(store);
  return { ok: true, fileName, source: 'local_storage' };
}

export async function listMemoryFiles(): Promise<MemoryResult> {
  if (isNativeAndroid()) {
    try {
      await ensurePedroMemoryAccess();
      const res = await Filesystem.readdir({
        path: MEMORY_FOLDER,
        directory: Directory.Documents,
      });
      const files = res.files
        .map((f) => (typeof f === 'string' ? f : f.name))
        .filter((name) => name.toLowerCase().endsWith('.md'))
        .sort();
      return { ok: true, files, source: 'android_documents' };
    } catch (err) {
      const store = ensureWebSeedFile();
      return {
        ok: true,
        files: Object.keys(store).sort(),
        source: 'local_storage',
        permissionRequired: true,
        error: err instanceof Error ? err.message : undefined,
      };
    }
  }

  const store = ensureWebSeedFile();
  return {
    ok: true,
    files: Object.keys(store).sort(),
    source: 'local_storage',
  };
}

/**
 * Loads Pedro/hafiza.md automatically for Gemini Live session system context.
 */
export async function loadBootstrapMemoryContext(): Promise<string> {
  const res = await readMemory({ fileName: DEFAULT_MEMORY_FILE });
  if (!res.ok || !res.content) return '';
  return res.content.trim().slice(0, 6000);
}
