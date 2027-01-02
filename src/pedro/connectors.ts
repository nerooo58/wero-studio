import {
  ApiVaultEntry,
  ApiVaultProviderType,
  loadApiVault,
  testApiVaultEntry,
} from './apiVault';

export type ConnectorId = 'github' | 'youtube' | 'webhook' | 'drive' | 'gamma';
export type ConnectorStatus = 'connected' | 'error' | 'disconnected';

export interface ConnectorDefinition {
  id: ConnectorId;
  name: string;
  desc: string;
  preferredTypes: ApiVaultProviderType[];
  supportsCustomUrl?: boolean;
  defaultUrlPlaceholder?: string;
}

export interface ConnectorBinding {
  id: ConnectorId;
  vaultEntryId?: string;
  customUrl?: string;
  status: ConnectorStatus;
  lastMessage?: string;
  lastCheckedAt?: number;
}

export const CONNECTOR_DEFINITIONS: ConnectorDefinition[] = [
  {
    id: 'github',
    name: 'GitHub',
    desc: 'Depolar, kullanıcı profili ve sürüm takibi (canlı doğrulama)',
    preferredTypes: ['github'],
  },
  {
    id: 'youtube',
    name: 'YouTube Data API',
    desc: 'Kanal, trend ve video arama sorguları',
    preferredTypes: ['youtube', 'gemini'],
  },
  {
    id: 'webhook',
    name: 'Özel Webhook / REST (n8n, Make vb.)',
    desc: 'Dış otomasyon ve özel servis uç noktaları',
    preferredTypes: ['custom'],
    supportsCustomUrl: true,
    defaultUrlPlaceholder: 'https://hook.eu1.make.com/... veya https://api.ornek.com/health',
  },
  {
    id: 'drive',
    name: 'Google Drive',
    desc: 'Bulut belge/yedek bağlantısı (API kasası veya özel uç nokta)',
    preferredTypes: ['custom', 'gemini'],
    supportsCustomUrl: true,
    defaultUrlPlaceholder: 'https://www.googleapis.com/drive/v3/about?fields=user',
  },
  {
    id: 'gamma',
    name: 'Gamma',
    desc: 'Sunum ve içerik üretimi API bağlantısı',
    preferredTypes: ['custom'],
    supportsCustomUrl: true,
    defaultUrlPlaceholder: 'https://api.gamma.app/v1/...',
  },
];

const CONNECTORS_STORAGE_KEY = 'pedro_connectors_v1';

export function loadConnectorBindings(): Record<ConnectorId, ConnectorBinding> {
  const defaults: Record<ConnectorId, ConnectorBinding> = {
    github: { id: 'github', status: 'disconnected' },
    youtube: { id: 'youtube', status: 'disconnected' },
    webhook: { id: 'webhook', status: 'disconnected' },
    drive: { id: 'drive', status: 'disconnected' },
    gamma: { id: 'gamma', status: 'disconnected' },
  };
  if (typeof window === 'undefined' || !window.localStorage) return defaults;
  try {
    const raw = window.localStorage.getItem(CONNECTORS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<Record<ConnectorId, Partial<ConnectorBinding>>>;
    for (const def of CONNECTOR_DEFINITIONS) {
      const saved = parsed[def.id];
      if (saved && typeof saved === 'object') {
        defaults[def.id] = {
          id: def.id,
          vaultEntryId: typeof saved.vaultEntryId === 'string' ? saved.vaultEntryId : undefined,
          customUrl: typeof saved.customUrl === 'string' ? saved.customUrl : undefined,
          status:
            saved.status === 'connected' || saved.status === 'error'
              ? saved.status
              : 'disconnected',
          lastMessage: typeof saved.lastMessage === 'string' ? saved.lastMessage : undefined,
          lastCheckedAt:
            typeof saved.lastCheckedAt === 'number' ? saved.lastCheckedAt : undefined,
        };
      }
    }
    return defaults;
  } catch {
    return defaults;
  }
}

export function saveConnectorBindings(
  bindings: Record<ConnectorId, ConnectorBinding>
): Record<ConnectorId, ConnectorBinding> {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(CONNECTORS_STORAGE_KEY, JSON.stringify(bindings));
    } catch {
      // Ignore quota errors
    }
  }
  return bindings;
}

export function updateConnectorBinding(
  id: ConnectorId,
  patch: Partial<Omit<ConnectorBinding, 'id'>>
): Record<ConnectorId, ConnectorBinding> {
  const current = loadConnectorBindings();
  const next: Record<ConnectorId, ConnectorBinding> = {
    ...current,
    [id]: {
      ...current[id],
      ...patch,
      id,
    },
  };
  return saveConnectorBindings(next);
}

export async function testConnectorConnection(
  id: ConnectorId
): Promise<{ binding: ConnectorBinding; ok: boolean; message: string }> {
  const bindings = loadConnectorBindings();
  const current = bindings[id];
  const vault = loadApiVault();
  const entry: ApiVaultEntry | undefined = current.vaultEntryId
    ? vault.find((e) => e.id === current.vaultEntryId)
    : undefined;

  let ok = false;
  let message = 'API kasasından bir anahtar seçilmedi.';

  if (id === 'github') {
    if (!entry) {
      message = 'Önce API kasasından bir GitHub token seçin.';
    } else {
      const res = await testApiVaultEntry({
        id: entry.id,
        type: 'github',
        key: entry.key,
        baseUrl: entry.baseUrl || 'https://api.github.com',
      });
      ok = res.ok;
      message = res.message;
    }
  } else if (id === 'youtube') {
    if (!entry) {
      message = 'Önce API kasasından bir YouTube Data API anahtarı seçin.';
    } else {
      const res = await testApiVaultEntry({
        id: entry.id,
        type: 'youtube',
        key: entry.key,
        baseUrl: entry.baseUrl || 'https://www.googleapis.com/youtube/v3',
      });
      ok = res.ok;
      message = res.message;
    }
  } else {
    const targetUrl = (current.customUrl || entry?.baseUrl || '').trim();
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      message = 'Geçerli bir uç nokta URL adresi (https://...) girin.';
    } else {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const headers: Record<string, string> = {};
        if (entry?.key.trim()) {
          headers.Authorization = `Bearer ${entry.key.trim()}`;
        }
        const res = await fetch(targetUrl, {
          method: 'GET',
          headers,
          signal: controller.signal,
        });
        ok = res.ok;
        message = res.ok ? `Bağlandı ✓ (HTTP ${res.status})` : `HTTP ${res.status} ${res.statusText || ''}`.trim();
      } catch (err) {
        ok = false;
        message =
          err instanceof Error && err.name === 'AbortError'
            ? 'Zaman aşımı (10 sn)'
            : err instanceof Error
              ? err.message
              : 'Bağlantı hatası';
      } finally {
        window.clearTimeout(timer);
      }
    }
  }

  const updatedBinding: ConnectorBinding = {
    ...current,
    status: ok ? 'connected' : 'error',
    lastMessage: message,
    lastCheckedAt: Date.now(),
  };
  updateConnectorBinding(id, {
    status: updatedBinding.status,
    lastMessage: updatedBinding.lastMessage,
    lastCheckedAt: updatedBinding.lastCheckedAt,
  });

  return { binding: updatedBinding, ok, message };
}

/**
 * Returns metadata ONLY (no raw secrets) for Pedro's Gemini Live system context.
 */
export function getActiveConnectorsSummaryForPrompt(): string {
  const bindings = loadConnectorBindings();
  const vault = loadApiVault();
  const lines: string[] = [];

  for (const def of CONNECTOR_DEFINITIONS) {
    const b = bindings[def.id];
    if (b.status !== 'connected' && !b.vaultEntryId && !b.customUrl) continue;
    const entry = b.vaultEntryId ? vault.find((e) => e.id === b.vaultEntryId) : undefined;
    const parts = [
      `durum: ${b.status === 'connected' ? 'bağlı' : b.status === 'error' ? 'hatalı' : 'seçili'}`,
    ];
    if (entry) parts.push(`apiName: "${entry.label}"`);
    if (b.customUrl) parts.push(`url: ${b.customUrl}`);
    lines.push(`- ${def.name} (${parts.join(', ')})`);
  }
  return lines.join('\n');
}
