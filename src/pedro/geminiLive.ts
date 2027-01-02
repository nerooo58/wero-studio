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

export interface PedroLiveCallbacks {
  onStatusChange?: (status: PedroLiveStatus, detail?: string) => void;
  onTranscript?: (role: 'user' | 'model', text: string) => void;
  onToolCall?: (call: PedroToolCall) => unknown | Promise<unknown>;
  onSearchStatus?: (message: string, sources?: string[]) => void;
  onQuotaOrAuthError?: (reason: string) => boolean | void;
  onError?: (message: string) => void;
}

const GEMINI_LIVE_WS_BASE =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

const DEFAULT_LIVE_MODEL = 'models/gemini-4-live';
const INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const MAX_RECONNECT_ATTEMPTS = 3;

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
    if (typeof optionsOrModel === 'string' && optionsOrModel.trim()) {
      this.modelName = optionsOrModel.trim();
    } else if (optionsOrModel && typeof optionsOrModel === 'object') {
      if (optionsOrModel.modelName?.trim()) {
        this.modelName = optionsOrModel.modelName.trim();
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

    await this.openSession();
  }

  private async openSession(): Promise<void> {
    this.closeSocketOnly();
    this.emittedSearchKeys.clear();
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
      this.callbacks.onError?.(msg);
      this.scheduleReconnect(msg);
      return;
    }

    this.ws = ws;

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

      const setupPayload = {
        setup: {
          model: this.modelName,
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
          tools: [
            {
              functionDeclarations: PEDRO_PANEL_FUNCTION_DECLARATIONS,
            },
            {
              googleSearch: {},
            },
          ],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      };
      try {
        ws.send(JSON.stringify(setupPayload));
      } catch {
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
      this.callbacks.onError?.('Gemini Live bağlantı hatası oluştu.');
    };

    ws.onclose = (ev: CloseEvent) => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.manualClose) {
        this.setStatus('idle');
        return;
      }

      // 1007 / 1008 or quota/key errors trigger automatic failover if a backup key exists
      const reasonText = ev.reason || '';
      const isQuotaOrAuth =
        ev.code === 1008 ||
        ev.code === 1007 ||
        /quota|429|rate|limit|exhausted|api.?key|invalid|unauthorized|permission/i.test(reasonText);
      if (isQuotaOrAuth) {
        const reason = reasonText || 'API anahtarı veya kota hatası.';
        const handledByFailover = this.callbacks.onQuotaOrAuthError?.(reason);
        if (handledByFailover) {
          return;
        }
        this.callbacks.onError?.(reason);
        this.setStatus('error', reason);
        return;
      }

      this.scheduleReconnect(reasonText || 'Bağlantı koptu.');
    };
  }

  private handleServerMessage(msg: Record<string, unknown>): void {
    if (msg.setupComplete) {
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
      if (this.inputCtx.state === 'suspended') {
        await this.inputCtx.resume().catch(() => {});
      }
      return;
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

  private disconnectInternal(emitIdle: boolean): void {
    this.manualClose = true;
    this.clearReconnectTimer();
    this.closeSocketOnly();
    this.stopOutputPlayback();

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

