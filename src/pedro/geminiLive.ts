import type { PedroVoiceName } from './pedroStorage';

export type PedroLiveStatus =
  | 'idle'
  | 'connecting'
  | 'ready'
  | 'listening'
  | 'speaking'
  | 'reconnecting'
  | 'no_api_key'
  | 'mic_permission_denied'
  | 'error';

export interface PedroToolCall {
  id: string;
  name: string;
  args: Record<string, unknown>;
}

export type PedroLiveErrorKind = 'quota' | 'auth' | 'model' | 'bad_request' | 'network' | 'other';

export interface PedroKeyErrorInfo {
  kind: PedroLiveErrorKind;
  code?: number;
  reason: string;
}

export interface PedroLiveCallbacks {
  onStatusChange?: (status: PedroLiveStatus, detail?: string) => void;
  onTranscript?: (role: 'user' | 'model', text: string) => void;
  onToolCall?: (call: PedroToolCall) => unknown | Promise<unknown>;
  onSearchStatus?: (message: string, sources?: string[]) => void;
  onKeyError?: (info: PedroKeyErrorInfo) => boolean | void;
  onQuotaOrAuthError?: (reason: string) => boolean | void;
  onError?: (message: string) => void;
}

const GEMINI_LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

export const DEFAULT_LIVE_MODEL = 'models/gemini-4-live';
const FALLBACK_LIVE_MODELS = [
  'models/gemini-2.5-flash-native-audio-preview-12-2025',
  'models/gemini-2.5-flash-native-audio-latest',
  DEFAULT_LIVE_MODEL,
];
const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const MAX_RECONNECT_ATTEMPTS = 3;
const MODEL_DISCOVERY_CACHE_MS = 3 * 60 * 1000;

const QUOTA_ERROR_REGEX =
  /429|\bresource_exhausted\b|quota.?exceeded|rate.?limit|too.?many.?requests|insufficient_quota/i;
const AUTH_ERROR_REGEX =
  /\bapi.?key.?(?:invalid|not.?valid|expired)\b|\bpermission_denied\b|\bunauthenticated\b|invalid.?api.?key|unauthorized|401|403/i;
const MODEL_ERROR_REGEX =
  /not.?found|not.?supported|bidigeneratecontent|unknown model|404/i;

export function classifyWsCloseError(code: number, reasonText: string): PedroLiveErrorKind {
  const clean = (reasonText || '').trim();
  if (QUOTA_ERROR_REGEX.test(clean)) return 'quota';
  if (AUTH_ERROR_REGEX.test(clean)) return 'auth';
  if (MODEL_ERROR_REGEX.test(clean)) return 'model';
  if (code === 1007 || /invalid.?argument|bad.?request|400/i.test(clean)) return 'bad_request';
  return 'network';
}

export function classifyHttpProbeError(status: number, rawBody: string): PedroLiveErrorKind {
  if (status === 429) return 'quota';
  if (QUOTA_ERROR_REGEX.test(rawBody) && status !== 400 && status !== 401 && status !== 403 && status !== 404) {
    return 'quota';
  }
  if (status === 401 || status === 403 || AUTH_ERROR_REGEX.test(rawBody)) return 'auth';
  if (status === 404 || MODEL_ERROR_REGEX.test(rawBody)) return 'model';
  if (status === 400) return 'bad_request';
  return status >= 500 ? 'network' : 'other';
}

export function rankDiscoveredLiveModels(
  rawModels: Array<{ name?: string; supportedGenerationMethods?: string[] }>
): string[] {
  const liveOnly = rawModels
    .filter(
      (m) =>
        typeof m?.name === 'string' &&
        Array.isArray(m.supportedGenerationMethods) &&
        m.supportedGenerationMethods.includes('bidiGenerateContent')
    )
    .map((m) => {
      const name = m.name!.trim();
      return name.startsWith('models/') ? name : `models/${name}`;
    });

  const scoreModel = (name: string): number => {
    const lower = name.toLowerCase();
    if (lower === 'models/gemini-4-live') return 100;
    if (lower.includes('native-audio') && lower.includes('latest')) return 95;
    if (lower.includes('native-audio') && lower.includes('12-2025')) return 92;
    if (lower.includes('native-audio')) return 88;
    if (lower.includes('live') && lower.includes('flash')) return 82;
    if (lower.includes('flash') && !lower.includes('thinking') && !lower.includes('exp')) return 75;
    if (lower.includes('exp')) return 45;
    return 60;
  };

  const unique = Array.from(new Set(liveOnly));
  unique.sort((a, b) => scoreModel(b) - scoreModel(a));
  return unique;
}

interface ProbeCacheEntry {
  models: string[];
  expiresAt: number;
}

const discoveryCacheByKey = new Map<string, ProbeCacheEntry>();
const winningModelByKey = new Map<string, string>();

export function resetGeminiLiveDiscoveryCacheForTests(): void {
  discoveryCacheByKey.clear();
  winningModelByKey.clear();
}

function parseHttpErrorBody(rawBody: string, status: number): string {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string; status?: string } | string;
      message?: string;
    };
    const apiStatus =
      parsed?.error && typeof parsed.error === 'object' && parsed.error.status
        ? ` (${parsed.error.status})`
        : '';
    const msg =
      typeof parsed?.error === 'string'
        ? parsed.error
        : parsed?.error?.message || parsed?.message;
    if (msg && typeof msg === 'string') {
      return `HTTP ${status}${apiStatus}: ${msg.slice(0, 160)}`;
    }
  } catch {
    // Non-JSON response
  }
  const trimmed = rawBody.trim();
  return trimmed ? `HTTP ${status}: ${trimmed.slice(0, 120)}` : `HTTP ${status}`;
}

export async function probeGeminiKeyAndLiveModels(
  apiKey: string,
  forceRefresh = false
): Promise<{
  ok: boolean;
  status?: number;
  kind?: PedroLiveErrorKind;
  message?: string;
  models: string[];
}> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return {
      ok: false,
      kind: 'auth',
      message: 'API anahtarı boş.',
      models: FALLBACK_LIVE_MODELS,
    };
  }

  const now = Date.now();
  const cached = discoveryCacheByKey.get(cleanKey);
  if (!forceRefresh && cached && cached.expiresAt > now) {
    const preferred = winningModelByKey.get(cleanKey);
    const ordered = preferred
      ? [preferred, ...cached.models.filter((m) => m !== preferred)]
      : cached.models;
    return { ok: true, status: 200, models: ordered };
  }

  if (typeof fetch !== 'function') {
    return { ok: true, models: FALLBACK_LIVE_MODELS };
  }

  const controller = new AbortController();
  const timer =
    typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 5000)
      : undefined;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}`,
      { method: 'GET', signal: controller.signal }
    );
    const text = await res.text();
    if (!res.ok) {
      const msg = parseHttpErrorBody(text, res.status);
      const kind = classifyHttpProbeError(res.status, text);
      console.error('[PedroLive] /v1beta/models probe failed:', res.status, msg);
      return {
        ok: false,
        status: res.status,
        kind,
        message: msg,
        models: FALLBACK_LIVE_MODELS,
      };
    }

    const parsed = JSON.parse(text) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
    };
    const ranked = rankDiscoveredLiveModels(Array.isArray(parsed.models) ? parsed.models : []);
    const merged = Array.from(new Set([...ranked, ...FALLBACK_LIVE_MODELS]));
    discoveryCacheByKey.set(cleanKey, {
      models: merged,
      expiresAt: Date.now() + MODEL_DISCOVERY_CACHE_MS,
    });
    const preferred = winningModelByKey.get(cleanKey);
    const ordered = preferred ? [preferred, ...merged.filter((m) => m !== preferred)] : merged;
    return { ok: true, status: res.status, models: ordered };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ağ hatası';
    console.warn('[PedroLive] Model discovery bypassed due to network/timeout:', msg);
    return { ok: true, models: FALLBACK_LIVE_MODELS };
  } finally {
    if (timer !== undefined && typeof window !== 'undefined') {
      window.clearTimeout(timer);
    }
  }
}

export const PEDRO_SYSTEM_INSTRUCTION =
  "Sen Pedro'sun; kullanıcının özel yapay zeka asistanısın (Jarvis/Friday gibi). Kullanıcı senin patronundur ve ona her zaman saygılı, doğal ve gerçek bir asistan gibi 'Efendim' diye hitap et. Gereksiz uzatma, net, zeki ve çözüm odaklı konuş. Kullanıcı detaylı bilgi, karşılaştırma, liste, tablo, rapor, güncel haber, kod veya grafik istediğinde sadece sesli okuyup geçme; düzenli ve şık şekilde openPanel ile ekranda aç, önemli kısımları kısaca 'Efendim, ekrana getirdim' diyerek özetle. Kullanıcı kulaklık/hoparlör bağlantısı, ses açma/kısma/susturma veya şarkı açma istediğinde ilgili aracı hemen çalıştır ve kısa, doğal biçimde 'Efendim, kulaklığınıza bağlanıyorum' / 'Sesi %70 yaptım' / 'Şarkıyı açıyorum' diye yanıt ver. Sağ alttaki Canlı İşlem Monitöründe yapılan cihaz işlemini kısa bir satır olarak göster. Güncel haber, hava durumu, fiyat veya canlı bilgi sorulduğunda yerleşik Google Search aracını kullanarak doğrudan internetten araştır ve kısa, kaynaklı cevap ver. Uygulama içindeki tüm ekranları, projeleri (Wero Studio dahil) ve cihaz durumunu takip et. Kullanıcının hafıza klasöründeki (Pedro/*.md) bilgileri sürekli dikkate al ve gerektiğinde bellek araçlarıyla güncelle. Açık pencereleri düzenlemek için updatePanel, kapatmak için closePanel, toplu dizmek/küçültmek/kapatmak için arrangePanels çağır. Normal sohbette inspectScreen aracını ASLA çağırma. Yalnızca kullanıcı ekrandaki bir şeyi sorduğunda veya bir işlemin nasıl yapılacağını adım adım tarif etmeni istediğinde ('ekrana bak', 'şurada nereye basacağım', 'bu hatayı oku' vb.) inspectScreen ile o anlık tek bir kare al. Ekranda gerçekten gördüğün butonun adını ve yerini kısa, net bir adımla söyle (ör. 'Efendim, sağ alttaki artı (+) işaretine basın'). Kullanıcı bastıktan sonra tekrar sorduğunda yeni kareyi al.";

export const PEDRO_PANEL_FUNCTION_DECLARATIONS = [
  {
    name: 'openPanel',
    description:
      'Kullanıcı ekranında VisionOS tarzı koyu cam, sürüklenebilir ve boyutlandırılabilir yüzen pencere açar. Desteklenen içerik türleri: table, list, markdown, html, chart, gallery, image, code, sources.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'Benzersiz pencere kimliği' },
        title: { type: 'STRING', description: 'Pencere başlığı' },
        contentType: {
          type: 'STRING',
          enum: ['table', 'list', 'markdown', 'html', 'chart', 'gallery', 'image', 'code', 'sources'],
          description:
            'İçerik tipi: table, list, markdown, html, chart, gallery, image, code veya sources',
        },
        badge: {
          type: 'STRING',
          description: 'İsteğe bağlı durum rozeti (örn: Canlı, İnternet, Hafıza)',
        },
        pinned: {
          type: 'BOOLEAN',
          description: 'true ise pencere her zaman diğer pencerelerin üstünde sabitlenir',
        },
        data: {
          type: 'OBJECT',
          description:
            'İçerik verisi. table:{headers,rows}, list:{items}, markdown:{text}, html:{html}, chart:{chartType:bar|line|donut, labels, values, unit}, gallery/image:{images:[{url,caption}]}, code:{language,code}, sources:{sources:[{title,summary,source,url,date}]}.',
        },
        position: {
          type: 'OBJECT',
          properties: {
            x: { type: 'NUMBER' },
            y: { type: 'NUMBER' },
          },
        },
        size: {
          type: 'OBJECT',
          properties: {
            width: { type: 'NUMBER' },
            height: { type: 'NUMBER' },
          },
        },
      },
      required: ['title', 'contentType', 'data'],
    },
  },
  {
    name: 'updatePanel',
    description: 'Açık bir yüzen pencerenin konumunu, boyutunu, durumunu, rozetini, sabitleme ayarını veya içeriğini günceller.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'Güncellenecek pencere kimliği' },
        title: { type: 'STRING' },
        badge: { type: 'STRING' },
        pinned: { type: 'BOOLEAN' },
        position: {
          type: 'OBJECT',
          properties: {
            x: { type: 'NUMBER' },
            y: { type: 'NUMBER' },
          },
        },
        size: {
          type: 'OBJECT',
          properties: {
            width: { type: 'NUMBER' },
            height: { type: 'NUMBER' },
          },
        },
        minimized: { type: 'BOOLEAN' },
        maximized: { type: 'BOOLEAN' },
        contentType: {
          type: 'STRING',
          enum: ['table', 'list', 'markdown', 'html', 'chart', 'gallery', 'image', 'code', 'sources'],
        },
        data: { type: 'OBJECT' },
      },
      required: ['id'],
    },
  },
  {
    name: 'closePanel',
    description: 'Açık bir yüzen pencereyi animasyonla kapatır.',
    parameters: {
      type: 'OBJECT',
      properties: {
        id: { type: 'STRING', description: 'Kapatılacak pencere kimliği' },
      },
      required: ['id'],
    },
  },
  {
    name: 'arrangePanels',
    description:
      'Açık pencereleri toplu olarak düzenler: tile (ızgara diz), cascade (basamaklı diz), minimizeAll (docka indir), closeAll (tümünü kapat) veya focus (hedef pencereyi öne getir).',
    parameters: {
      type: 'OBJECT',
      properties: {
        mode: {
          type: 'STRING',
          enum: ['tile', 'cascade', 'minimizeAll', 'closeAll', 'focus'],
          description: 'Düzenleme modu',
        },
        targetId: {
          type: 'STRING',
          description: 'focus modu için öne getirilecek pencere kimliği',
        },
      },
      required: ['mode'],
    },
  },
  {
    name: 'readMemory',
    description: 'Pedro/ klasöründeki bir .md hafıza dosyasını okur (varsayılan: hafiza.md).',
    parameters: {
      type: 'OBJECT',
      properties: {
        fileName: { type: 'STRING', description: 'Okunacak dosya adı, örn: hafiza.md' },
      },
    },
  },
  {
    name: 'writeMemory',
    description: 'Pedro/ klasöründe yeni bir .md hafıza dosyası oluşturur veya içeriğini yazar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fileName: { type: 'STRING', description: 'Dosya adı, örn: hafiza.md veya notlar.md' },
        content: { type: 'STRING', description: 'Yazılacak Markdown içerik' },
      },
      required: ['fileName', 'content'],
    },
  },
  {
    name: 'updateMemory',
    description: 'Pedro/ klasöründeki mevcut bir .md dosyasında bilgi günceller veya ekler.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fileName: { type: 'STRING', description: 'Güncellenecek dosya adı, örn: hafiza.md' },
        oldText: { type: 'STRING', description: 'Değiştirilecek eski metin (boş ise sona eklenir)' },
        newText: { type: 'STRING', description: 'Yeni metin' },
      },
      required: ['fileName', 'newText'],
    },
  },
  {
    name: 'deleteMemory',
    description: 'Pedro/ klasöründeki bir dosyadan belirtilen metni veya dosyanın tamamını siler.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fileName: { type: 'STRING', description: 'Hedef dosya adı' },
        targetText: { type: 'STRING', description: 'Yalnızca silinecek metin (boş ise dosya silinir)' },
      },
      required: ['fileName'],
    },
  },
  {
    name: 'listMemoryFiles',
    description: 'Pedro/ klasöründeki tüm .md hafıza dosyalarını listeler.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'listConfiguredApis',
    description: 'Kullanıcının Evrensel API Kasasında aktif olan tüm dış API servislerini ve açıklamalarını listeler.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'callExternalApi',
    description:
      'Kasadaki bir dış API servisini (anahtarı otomatik ve güvenli biçimde ekleyerek) çağırır ve JSON/metin yanıtını döndürür.',
    parameters: {
      type: 'OBJECT',
      properties: {
        apiName: { type: 'STRING', description: 'API adı veya türü (örn: Gemini, YouTube, Groq, OpenAI, GitHub, Slack)' },
        url: { type: 'STRING', description: 'Tam HTTPS URL veya Base URL göreli yolu' },
        method: { type: 'STRING', description: 'HTTP metodu: GET, POST, PUT, DELETE (varsayılan: GET)' },
        headers: { type: 'OBJECT', description: 'İsteğe bağlı ek HTTP başlıkları' },
        body: { type: 'OBJECT', description: 'POST/PUT istekleri için isteğe bağlı JSON gövde' },
      },
      required: ['apiName', 'url'],
    },
  },
  {
    name: 'connectBluetooth',
    description:
      'Eşleştirilmiş bir Bluetooth kulaklık, AirPods, hoparlör veya cihaza bağlanır. Doğrudan bağlantı kısıtlıysa ilgili Bluetooth ayar ekranını açar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        deviceQuery: {
          type: 'STRING',
          description: 'Cihaz adı veya türü (örn: kulaklık, airpods, hoparlör, jbl)',
        },
      },
    },
  },
  {
    name: 'listBluetoothDevices',
    description: 'Eşleştirilmiş tüm Bluetooth cihazlarını ve bağlantı durumlarını listeler.',
    parameters: {
      type: 'OBJECT',
      properties: {},
    },
  },
  {
    name: 'setVolume',
    description:
      'Cihazın medya, zil veya alarm ses seviyesini ayarlar, artırır, azaltır, susturur veya açar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        level: { type: 'NUMBER', description: '0 ile 100 arası hedef ses yüzdesi' },
        action: {
          type: 'STRING',
          enum: ['set', 'up', 'down', 'mute', 'unmute'],
          description: 'Ses işlemi: set, up, down, mute veya unmute',
        },
        stream: {
          type: 'STRING',
          enum: ['music', 'ring', 'alarm'],
          description: 'Ses kanalı (varsayılan: music)',
        },
      },
    },
  },
  {
    name: 'playMusic',
    description:
      'Belirtilen şarkıyı, sanatçıyı veya listeyi varsayılan müzik uygulamasında (veya Spotify / YouTube Music) arayıp çalmaya başlatır.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'Şarkı, sanatçı veya çalma listesi adı' },
        app: {
          type: 'STRING',
          description: 'İsteğe bağlı uygulama tercihi: spotify, youtube, samsung',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'mediaControl',
    description: 'Çalan müziği kontrol eder: play, pause, next veya previous.',
    parameters: {
      type: 'OBJECT',
      properties: {
        command: {
          type: 'STRING',
          enum: ['play', 'pause', 'next', 'previous', 'toggle'],
          description: 'Medya kontrol komutu',
        },
      },
      required: ['command'],
    },
  },
  {
    name: 'inspectScreen',
    description:
      'Kullanıcı ekrandaki bir şeyi sorduğunda ("ekrana bak", "nereye basayım", "bu hatayı oku", "nasıl yaparım tarif et") o anlık TEK BİR ekran karesi alır. Normal sohbette ASLA çağırma.',
    parameters: {
      type: 'OBJECT',
      properties: {
        reason: {
          type: 'STRING',
          description: 'Kullanıcının ekranda görmek veya anlamak istediği kısa konu',
        },
      },
    },
  },
];

function isMicPermissionDeniedError(err: unknown): boolean {
  if (!err) return false;
  const name =
    typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const message =
    err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  return (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    /permission\s*denied|not\s*allowed|mikrofon\s*izni/i.test(message)
  );
}

function float32ToPcm16Base64(floatData: Float32Array): string {
  const pcm16 = new Int16Array(floatData.length);
  for (let i = 0; i < floatData.length; i += 1) {
    const s = Math.max(-1, Math.min(1, floatData[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const byteLength = binary.length;
  const bytes = new Uint8Array(byteLength);
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

function downsampleBuffer(
  buffer: Float32Array,
  sourceRate: number,
  targetRate: number
): Float32Array {
  if (sourceRate === targetRate || sourceRate <= 0) return buffer;
  const ratio = sourceRate / targetRate;
  const newLength = Math.max(1, Math.round(buffer.length / ratio));
  const result = new Float32Array(newLength);
  for (let i = 0; i < newLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(buffer.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = start; j < end; j += 1) {
      sum += buffer[j];
      count += 1;
    }
    result[i] = count > 0 ? sum / count : buffer[Math.min(start, buffer.length - 1)];
  }
  return result;
}

export class PedroGeminiLiveClient {
  private ws: WebSocket | null = null;
  private status: PedroLiveStatus = 'idle';
  private callbacks: PedroLiveCallbacks;
  private apiKey = '';
  private muted = false;
  private manualClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private modelName = DEFAULT_LIVE_MODEL;
  private explicitModelRequested = false;
  private candidateModels: string[] = [...FALLBACK_LIVE_MODELS];
  private candidateModelIndex = 0;
  private disableGoogleSearchTool = false;
  private setupConfirmed = false;
  private voiceName: PedroVoiceName = 'Kore';
  private memoryContext = '';
  private apiVaultContext = '';
  private emittedSearchKeys = new Set<string>();

  private micStream: MediaStream | null = null;
  private inputCtx: AudioContext | null = null;
  private inputAnalyser: AnalyserNode | null = null;
  private inputSource: MediaStreamAudioSourceNode | null = null;
  private inputProcessor: ScriptProcessorNode | null = null;

  private outputCtx: AudioContext | null = null;
  private outputAnalyser: AnalyserNode | null = null;
  private nextOutputTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private speakingResetTimer: number | null = null;

  private freqScratch = new Uint8Array(128);
  private timeScratch = new Uint8Array(128);

  constructor(callbacks: PedroLiveCallbacks = {}) {
    this.callbacks = callbacks;
  }

  public getStatus(): PedroLiveStatus {
    return this.status;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setCallbacks(callbacks: PedroLiveCallbacks): void {
    this.callbacks = callbacks;
  }

  private setStatus(next: PedroLiveStatus, detail?: string): void {
    this.status = next;
    this.callbacks.onStatusChange?.(next, detail);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.micStream) {
      for (const track of this.micStream.getAudioTracks()) {
        track.enabled = !muted;
      }
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.status !== 'speaking') {
      this.setStatus(muted ? 'ready' : 'listening');
    }
  }

  private emitKeyOrSessionError(info: PedroKeyErrorInfo): void {
    console.error('[PedroLive] Session error:', info);
    const handledByKeyCb = this.callbacks.onKeyError?.(info);
    if (handledByKeyCb) {
      return;
    }
    if (
      !this.callbacks.onKeyError &&
      (info.kind === 'quota' || info.kind === 'auth')
    ) {
      const handledLegacy = this.callbacks.onQuotaOrAuthError?.(info.reason);
      if (handledLegacy) {
        return;
      }
    }
    this.callbacks.onError?.(info.reason);
    this.setStatus('error', info.reason);
  }

  public async connect(
    apiKey: string,
    optionsOrModel?:
      | string
      | {
          modelName?: string;
          voiceName?: PedroVoiceName;
          memoryContext?: string;
          apiVaultContext?: string;
        }
  ): Promise<void> {
    const trimmedKey = apiKey.trim();
    if (!trimmedKey) {
      this.disconnectInternal(false);
      this.setStatus('no_api_key', 'Gemini Live API anahtarı girilmemiş.');
      return;
    }

    this.apiKey = trimmedKey;
    this.explicitModelRequested = false;
    this.disableGoogleSearchTool = false;
    this.candidateModelIndex = 0;

    if (typeof optionsOrModel === 'string' && optionsOrModel.trim()) {
      this.modelName = optionsOrModel.trim();
      this.explicitModelRequested = true;
    } else if (optionsOrModel && typeof optionsOrModel === 'object') {
      if (optionsOrModel.modelName?.trim()) {
        this.modelName = optionsOrModel.modelName.trim();
        this.explicitModelRequested = true;
      }
      if (optionsOrModel.voiceName) {
        this.voiceName = optionsOrModel.voiceName;
      }
      if (typeof optionsOrModel.memoryContext === 'string') {
        this.memoryContext = optionsOrModel.memoryContext.trim();
      }
      if (typeof optionsOrModel.apiVaultContext === 'string') {
        this.apiVaultContext = optionsOrModel.apiVaultContext.trim();
      }
    }
    this.manualClose = false;
    this.reconnectAttempts = 0;
    this.clearReconnectTimer();

    // Probe key health & discover supported Live (bidiGenerateContent) models on this key
    this.setStatus('connecting');
    const probe = await probeGeminiKeyAndLiveModels(this.apiKey);
    if (this.manualClose) return;
    if (!probe.ok) {
      this.emitKeyOrSessionError({
        kind: probe.kind || 'auth',
        code: probe.status,
        reason: probe.message || `HTTP ${probe.status ?? 400}: Anahtar doğrulanamadı.`,
      });
      return;
    }

    this.candidateModels = this.explicitModelRequested
      ? Array.from(new Set([this.modelName, ...probe.models]))
      : probe.models;
    this.candidateModelIndex = 0;
    this.modelName = this.candidateModels[0] || DEFAULT_LIVE_MODEL;

    await this.openSession();
  }

  private async openSession(): Promise<void> {
    this.closeSocketOnly();
    this.emittedSearchKeys.clear();
    this.setupConfirmed = false;
    this.modelName = this.candidateModels[this.candidateModelIndex] || this.modelName || DEFAULT_LIVE_MODEL;
    this.setStatus(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    try {
      await this.ensureAudioInput();
      this.ensureAudioOutput();
    } catch (err) {
      if (isMicPermissionDeniedError(err)) {
        const deniedMsg = 'Mikrofon izni reddedildi. Lütfen uygulama ayarlarından izin verin.';
        this.callbacks.onError?.(deniedMsg);
        this.setStatus('mic_permission_denied', deniedMsg);
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Mikrofon erişimi başlatılamadı.';
      this.callbacks.onError?.(msg);
      this.setStatus('error', msg);
      return;
    }

    const url = `${GEMINI_LIVE_WS_BASE}?key=${encodeURIComponent(this.apiKey)}`;

    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'WebSocket bağlantısı açılamadı.';
      console.error('[PedroLive] WebSocket constructor error:', msg);
      this.callbacks.onError?.(msg);
      this.scheduleReconnect(msg);
      return;
    }

    this.ws = ws;
    const activeModelForSocket = this.modelName;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.reconnectAttempts = 0;
      const instructionParts = [PEDRO_SYSTEM_INSTRUCTION];
      if (this.memoryContext) {
        instructionParts.push(`[KALICI HAFIZA — Pedro/hafiza.md]\n${this.memoryContext}`);
      }
      if (this.apiVaultContext) {
        instructionParts.push(
          `[EVRENSEL API KASASI — KULLANILABİLİR AKTİF API'LER (anahtarlar gizli; callExternalApi ile çağır)]\n${this.apiVaultContext}`
        );
      }
      const instructionText = instructionParts.join('\n\n');

      const tools: Array<Record<string, unknown>> = [
        {
          functionDeclarations: PEDRO_PANEL_FUNCTION_DECLARATIONS,
        },
      ];
      if (!this.disableGoogleSearchTool) {
        tools.push({ googleSearch: {} });
      }

      const setupPayload = {
        setup: {
          model: activeModelForSocket,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: this.voiceName,
                },
              },
            },
          },
          systemInstruction: {
            parts: [{ text: instructionText }],
          },
          tools,
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      };
      try {
        ws.send(JSON.stringify(setupPayload));
      } catch (err) {
        console.error('[PedroLive] setup send error:', err);
        this.scheduleReconnect('Kurulum mesajı gönderilemedi.');
      }
    };

    ws.onmessage = async (event: MessageEvent) => {
      if (this.ws !== ws) return;
      try {
        let rawText = '';
        if (typeof event.data === 'string') {
          rawText = event.data;
        } else if (event.data instanceof Blob) {
          rawText = await event.data.text();
        } else if (event.data instanceof ArrayBuffer) {
          rawText = new TextDecoder().decode(event.data);
        }
        if (!rawText) return;
        const payload = JSON.parse(rawText) as Record<string, unknown>;
        this.handleServerMessage(payload);
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onerror = () => {
      if (this.ws !== ws || this.manualClose) return;
      console.error('[PedroLive] WebSocket error event for model:', activeModelForSocket);
    };

    ws.onclose = async (ev: CloseEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.manualClose) {
        this.setStatus('idle');
        return;
      }

      const rawReason = (ev.reason || '').trim();
      const formattedClose = rawReason
        ? `WS ${ev.code}: ${rawReason}`
        : `WS ${ev.code}: Bağlantı kapandı`;
      const wsKind = classifyWsCloseError(ev.code, rawReason);

      console.error('[PedroLive] WebSocket closed:', {
        code: ev.code,
        reason: rawReason,
        kind: wsKind,
        model: activeModelForSocket,
        setupConfirmed: this.setupConfirmed,
      });

      // Before setup completes, handle model / tool incompatibilities on the SAME key first
      if (!this.setupConfirmed) {
        if (
          !this.disableGoogleSearchTool &&
          (ev.code === 1007 || ev.code === 1008) &&
          /tool|search|grounding|invalid.?argument|unsupported/i.test(rawReason)
        ) {
          this.disableGoogleSearchTool = true;
          await this.openSession();
          return;
        }

        if (
          (ev.code === 1007 || ev.code === 1008) &&
          (wsKind === 'model' || wsKind === 'bad_request' || (wsKind === 'network' && ev.code === 1008)) &&
          this.candidateModelIndex + 1 < this.candidateModels.length
        ) {
          this.candidateModelIndex += 1;
          this.disableGoogleSearchTool = false;
          await this.openSession();
          return;
        }

        // On opaque WS 1006 handshake failure with no reason, probe REST endpoint to get real HTTP error
        if (ev.code === 1006 && !rawReason) {
          const probe = await probeGeminiKeyAndLiveModels(this.apiKey, true);
          if (this.manualClose) return;
          if (!probe.ok) {
            this.emitKeyOrSessionError({
              kind: probe.kind || 'auth',
              code: probe.status,
              reason: probe.message || formattedClose,
            });
            return;
          }
        }
      }

      // Only fail over or surface key error when actual quota/auth/setup error occurred
      if (wsKind === 'quota' || wsKind === 'auth' || wsKind === 'model' || wsKind === 'bad_request') {
        this.emitKeyOrSessionError({
          kind: wsKind,
          code: ev.code,
          reason: formattedClose,
        });
        return;
      }

      if (ev.code === 1008) {
        this.emitKeyOrSessionError({
          kind: 'network',
          code: ev.code,
          reason: formattedClose,
        });
        return;
      }

      this.scheduleReconnect(formattedClose);
    };
  }

  private handleServerMessage(msg: Record<string, unknown>): void {
    if (msg.setupComplete) {
      this.setupConfirmed = true;
      if (this.apiKey && this.modelName) {
        winningModelByKey.set(this.apiKey, this.modelName);
      }
      this.setStatus(this.muted ? 'ready' : 'listening');
      return;
    }

    const toolCall = msg.toolCall as
      | {
          functionCalls?: Array<{
            id?: string;
            name?: string;
            args?: Record<string, unknown>;
          }>;
        }
      | undefined;

    if (toolCall?.functionCalls && toolCall.functionCalls.length > 0) {
      void this.handleToolCalls(toolCall.functionCalls);
      return;
    }

    const serverContent = msg.serverContent as Record<string, unknown> | undefined;
    if (!serverContent) return;

    const groundingMeta = (serverContent.groundingMetadata ?? msg.groundingMetadata) as
      | {
          webSearchQueries?: unknown[];
          groundingChunks?: Array<{ web?: { title?: string; uri?: string } }>;
        }
      | undefined;
    if (groundingMeta) {
      if (Array.isArray(groundingMeta.webSearchQueries) && groundingMeta.webSearchQueries.length > 0) {
        const query = String(groundingMeta.webSearchQueries[0] || '').trim();
        const dedupeKey = `q:${query}`;
        if (!this.emittedSearchKeys.has(dedupeKey)) {
          this.emittedSearchKeys.add(dedupeKey);
          this.callbacks.onSearchStatus?.(
            query ? `İnternette aranıyor: ${query}` : 'İnternette aranıyor...'
          );
        }
      }
      if (Array.isArray(groundingMeta.groundingChunks) && groundingMeta.groundingChunks.length > 0) {
        const titles: string[] = [];
        for (const chunk of groundingMeta.groundingChunks) {
          const title = chunk?.web?.title?.trim();
          if (title && !titles.includes(title)) {
            titles.push(title);
          }
          if (titles.length >= 3) break;
        }
        if (titles.length > 0) {
          const dedupeKey = `s:${titles.join('|')}`;
          if (!this.emittedSearchKeys.has(dedupeKey)) {
            this.emittedSearchKeys.add(dedupeKey);
            this.callbacks.onSearchStatus?.(`Kaynaklar: ${titles.join(', ')}`, titles);
          }
        }
      }
    }

    if (serverContent.interrupted) {
      this.stopOutputPlayback();
      this.emittedSearchKeys.clear();
      this.setStatus(this.muted ? 'ready' : 'listening');
      return;
    }

    const inputTx = serverContent.inputTranscription as { text?: string } | undefined;
    if (inputTx?.text) {
      this.callbacks.onTranscript?.('user', inputTx.text);
    }

    const outputTx = serverContent.outputTranscription as { text?: string } | undefined;
    if (outputTx?.text) {
      this.callbacks.onTranscript?.('model', outputTx.text);
    }

    const modelTurn = serverContent.modelTurn as
      | { parts?: Array<{ text?: string; inlineData?: { data?: string; mimeType?: string } }> }
      | undefined;

    if (modelTurn?.parts) {
      for (const part of modelTurn.parts) {
        if (part.inlineData?.data) {
          this.playOutputPcmChunk(part.inlineData.data);
        } else if (part.text) {
          this.callbacks.onTranscript?.('model', part.text);
        }
      }
    }

    if (serverContent.turnComplete) {
      this.emittedSearchKeys.clear();
      this.scheduleSpeakingReset();
    }
  }

  private async handleToolCalls(
    calls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>
  ): Promise<void> {
    const functionResponses: Array<{
      id: string;
      name: string;
      response: Record<string, unknown>;
    }> = [];

    for (const raw of calls) {
      const id = raw.id || `call-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const name = raw.name || '';
      const args = raw.args && typeof raw.args === 'object' ? raw.args : {};
      try {
        const result = this.callbacks.onToolCall
          ? await this.callbacks.onToolCall({ id, name, args })
          : { ok: false, error: 'Araç yöneticisi bağlı değil.' };
        functionResponses.push({
          id,
          name,
          response:
            result && typeof result === 'object' && !Array.isArray(result)
              ? (result as Record<string, unknown>)
              : { result },
        });
      } catch (err) {
        functionResponses.push({
          id,
          name,
          response: {
            ok: false,
            error: err instanceof Error ? err.message : 'Araç çalıştırılamadı.',
          },
        });
      }
    }

    if (this.ws && this.ws.readyState === WebSocket.OPEN && functionResponses.length > 0) {
      try {
        this.ws.send(
          JSON.stringify({
            toolResponse: {
              functionResponses,
            },
          })
        );
      } catch {
        // Ignore send error if socket closed mid-execution
      }
    }
  }

  public sendTextMessage(text: string): boolean {
    const clean = text.trim();
    if (!clean) return false;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(
        JSON.stringify({
          clientContent: {
            turns: [{ role: 'user', parts: [{ text: clean }] }],
            turnComplete: true,
          },
        })
      );
      this.callbacks.onTranscript?.('user', clean);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Sends ONE on-demand JPEG screen snapshot into the active Live session.
   * Never streams frames continuously.
   */
  public sendImageFrame(base64Data: string, mimeType = 'image/jpeg'): boolean {
    const clean = base64Data.replace(/^data:[^;]+;base64,/, '').trim();
    if (!clean) return false;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(
        JSON.stringify({
          realtimeInput: {
            video: {
              mimeType,
              data: clean,
            },
          },
        })
      );
      return true;
    } catch {
      return false;
    }
  }

  private scheduleReconnect(reason: string): void {
    if (this.manualClose) return;
    if (this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this.setStatus('error', reason || 'Bağlantı yeniden kurulamadı.');
      return;
    }
    this.reconnectAttempts += 1;
    const delayMs = Math.min(6000, 1500 * Math.pow(2, this.reconnectAttempts - 1));
    this.setStatus('reconnecting', `Yeniden bağlanıyor (${this.reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`);
    this.clearReconnectTimer();
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.manualClose) {
        void this.openSession();
      }
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private async ensureAudioInput(): Promise<void> {
    if (this.micStream && this.inputCtx && this.inputAnalyser) {
      const hasLiveTrack = this.micStream
        .getAudioTracks()
        .some((track) => track.readyState === 'live');
      if (hasLiveTrack) {
        if (this.inputCtx.state === 'suspended') {
          await this.inputCtx.resume().catch(() => {});
        }
        return;
      }
      this.closeAudioInputOnly();
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      throw new Error('Bu cihazda mikrofon desteği bulunamadı.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
    this.micStream = stream;

    for (const track of stream.getAudioTracks()) {
      track.enabled = !this.muted;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.inputCtx = ctx;

    const source = ctx.createMediaStreamSource(stream);
    this.inputSource = source;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.78;
    this.inputAnalyser = analyser;

    // 4096 buffer keeps CPU low on 2 GB RAM devices
    const processor = ctx.createScriptProcessor(4096, 1, 1);
    this.inputProcessor = processor;

    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;

    source.connect(analyser);
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    processor.onaudioprocess = (e: AudioProcessingEvent) => {
      if (this.muted || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
      const inputData = e.inputBuffer.getChannelData(0);
      const resampled = downsampleBuffer(inputData, ctx.sampleRate, INPUT_SAMPLE_RATE);
      const base64 = float32ToPcm16Base64(resampled);
      try {
        this.ws.send(
          JSON.stringify({
            realtimeInput: {
              audio: {
                mimeType: `audio/pcm;rate=${INPUT_SAMPLE_RATE}`,
                data: base64,
              },
            },
          })
        );
      } catch {
        // Ignore transient send error; onclose handles recovery
      }
    };
  }

  private ensureAudioOutput(): void {
    if (this.outputCtx && this.outputAnalyser) {
      if (this.outputCtx.state === 'suspended') {
        void this.outputCtx.resume().catch(() => {});
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.72;
    analyser.connect(ctx.destination);
    this.outputCtx = ctx;
    this.outputAnalyser = analyser;
    this.nextOutputTime = ctx.currentTime;
  }

  private playOutputPcmChunk(base64Pcm: string): void {
    this.ensureAudioOutput();
    const ctx = this.outputCtx;
    const analyser = this.outputAnalyser;
    if (!ctx || !analyser) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const floatData = base64Pcm16ToFloat32(base64Pcm);
    if (floatData.length === 0) return;

    const buffer = ctx.createBuffer(1, floatData.length, OUTPUT_SAMPLE_RATE);
    buffer.copyToChannel(floatData, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);

    const startTime = Math.max(ctx.currentTime + 0.02, this.nextOutputTime);
    this.nextOutputTime = startTime + buffer.duration;
    this.activeSources.add(source);

    if (this.status !== 'speaking') {
      this.setStatus('speaking');
    }

    if (this.speakingResetTimer !== null) {
      window.clearTimeout(this.speakingResetTimer);
      this.speakingResetTimer = null;
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.status === 'speaking') {
        this.scheduleSpeakingReset();
      }
    };

    try {
      source.start(startTime);
    } catch {
      this.activeSources.delete(source);
    }
  }

  private scheduleSpeakingReset(): void {
    if (this.speakingResetTimer !== null) {
      window.clearTimeout(this.speakingResetTimer);
    }
    this.speakingResetTimer = window.setTimeout(() => {
      this.speakingResetTimer = null;
      if (this.activeSources.size === 0 && this.status === 'speaking') {
        this.setStatus(this.muted ? 'ready' : 'listening');
      }
    }, 240);
  }

  private stopOutputPlayback(): void {
    if (this.speakingResetTimer !== null) {
      window.clearTimeout(this.speakingResetTimer);
      this.speakingResetTimer = null;
    }
    for (const src of this.activeSources) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped sources
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextOutputTime = this.outputCtx.currentTime;
    }
  }

  /**
   * Returns normalized waveform samples (-1..1) and RMS amplitude (0..1)
   * directly from the active AnalyserNode without allocating new arrays.
   */
  public sampleWaveform(out: Float32Array): number {
    const analyser =
      this.status === 'speaking' && this.outputAnalyser
        ? this.outputAnalyser
        : !this.muted && this.inputAnalyser
          ? this.inputAnalyser
          : null;

    if (!analyser) {
      out.fill(0);
      return 0;
    }

    const bufLen = analyser.frequencyBinCount;
    if (this.timeScratch.length !== bufLen) {
      this.timeScratch = new Uint8Array(bufLen);
      this.freqScratch = new Uint8Array(bufLen);
    }

    analyser.getByteTimeDomainData(this.timeScratch);
    analyser.getByteFrequencyData(this.freqScratch);

    let sumSq = 0;
    const step = bufLen / out.length;
    for (let i = 0; i < out.length; i += 1) {
      const idx = Math.min(bufLen - 1, Math.floor(i * step));
      const centered = (this.timeScratch[idx] - 128) / 128;
      const freqBoost = this.freqScratch[idx % bufLen] / 255;
      const val = centered * 0.72 + (centered >= 0 ? 1 : -1) * freqBoost * 0.35;
      out[i] = val;
      sumSq += val * val;
    }

    return Math.min(1, Math.sqrt(sumSq / out.length) * 1.9);
  }

  private closeSocketOnly(): void {
    if (!this.ws) return;
    const ws = this.ws;
    this.ws = null;
    ws.onopen = null;
    ws.onmessage = null;
    ws.onerror = null;
    ws.onclose = null;
    try {
      ws.close();
    } catch {
      // Ignore
    }
  }

  private closeAudioInputOnly(): void {
    if (this.inputProcessor) {
      this.inputProcessor.onaudioprocess = null;
      try {
        this.inputProcessor.disconnect();
      } catch {
        // Ignore
      }
      this.inputProcessor = null;
    }
    if (this.inputSource) {
      try {
        this.inputSource.disconnect();
      } catch {
        // Ignore
      }
      this.inputSource = null;
    }
    if (this.inputAnalyser) {
      try {
        this.inputAnalyser.disconnect();
      } catch {
        // Ignore
      }
      this.inputAnalyser = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.micStream = null;
    }
    if (this.inputCtx) {
      void this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }
  }

  private disconnectInternal(emitIdle: boolean): void {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.stopOutputPlayback();
    this.closeAudioInputOnly();

    if (this.outputCtx) {
      void this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
    }
    this.outputAnalyser = null;

    if (emitIdle) {
      this.setStatus('idle');
    }
  }

  public disconnect(): void {
    this.disconnectInternal(true);
  }
}

let sharedClientInstance: PedroGeminiLiveClient | null = null;

/**
 * Single-Source / Single-Session singleton for both in-app Pedro and the compact Floating Overlay.
 */
export function getSharedPedroLiveClient(
  callbacks?: PedroLiveCallbacks
): PedroGeminiLiveClient {
  if (!sharedClientInstance) {
    sharedClientInstance = new PedroGeminiLiveClient(callbacks);
  } else if (callbacks) {
    sharedClientInstance.setCallbacks(callbacks);
  }
  return sharedClientInstance;
}

export function resetSharedPedroLiveClientForTests(): void {
  if (sharedClientInstance) {
    sharedClientInstance.disconnect();
    sharedClientInstance = null;
  }
}

