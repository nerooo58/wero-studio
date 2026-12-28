import { GoogleGenAI } from '@google/genai';
import { createId } from '../presets';
import { discoverGeminiGenerateModels } from '../subtitles/geminiTranscriber';
import {
  sanitizeSubtitleSegments,
  transcribeWithGroqWhisper,
} from '../subtitles/groqTranscriber';
import { decodeMediaToAudioBuffer } from '../subtitles/audioAnalysis';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, SceneType } from '../types';
import {
  buildCompactCatalogPromptBlock,
  buildLiveCatalogPromptBlock,
  buildUltraCompactCatalogPromptBlock,
  getTemplateMultiFieldSchema,
} from './catalogSummary';
import {
  auditDirectorDraftPlan,
  extractJsonObjectFromText,
  parsePromptTargetTotalSec,
  validateAndBuildDirectorPlan,
} from './planValidator';
import {
  AudioTranscriptEntry,
  DIRECTOR_VIDEO_STYLES,
  DirectorGenerateOptions,
  DirectorPlanRaw,
  DirectorPlanResult,
  DirectorProvider,
} from './types';

const GROQ_CHAT_ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models';

const GROQ_PREFERRED_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
  'moonshotai/kimi-k2-instruct',
  'llama-3.1-8b-instant',
];

const GROQ_FALLBACK_MODELS = [
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'llama-3.3-70b-versatile',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
  'llama-3.1-8b-instant',
];

function formatSecShort(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = Math.round((s % 60) * 10) / 10;
  return mins > 0 ? `${mins}dk ${rem}sn` : `${rem}sn`;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toLowerCase() : '';
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('İşlem iptal edildi.');
  }
}

function formatProviderError(provider: DirectorProvider, err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const lower = raw.toLowerCase();
  const label = provider === 'gemini' ? 'Gemini' : 'Groq';

  if (lower.includes('iptal edildi')) return 'İşlem iptal edildi.';
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('api key') ||
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('yetkisiz')
  ) {
    return `${label} API anahtarı geçersiz veya eksik. Lütfen AI Ayarları bölümünden kontrol edin.`;
  }
  if (
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate') ||
    lower.includes('resource_exhausted') ||
    lower.includes('sınır')
  ) {
    return `${label} ücretsiz istek/kota sınırı doldu. Kısa süre bekleyip tekrar deneyin veya yedek yapay zekâyı seçin.`;
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('load failed') ||
    lower.includes('bağlanılamadı')
  ) {
    return `${label} sunucusuna bağlanılamadı. İnternet bağlantınızı kontrol edip tekrar deneyin.`;
  }
  return raw || `${label} yanıt verirken bir hata oluştu.`;
}

function buildTranscriptSummaryBlock(transcripts: AudioTranscriptEntry[]): string {
  if (transcripts.length === 0) {
    return 'SES DOSYASI: Yüklenmedi. Kullanıcının kurgu promptuna göre dengeli bir sahne akışı (ör. 5-9 sahne) planla.';
  }

  const totalSec = transcripts[transcripts.length - 1].timelineStartSec + transcripts[transcripts.length - 1].durationSec;
  const lines: string[] = [
    `SES DOSYALARI (Toplam ${transcripts.length} dosya, sırayla dizili toplam süre: ${round3(totalSec)} sn — sahne sürelerini cümle/segment bitimlerine hizala):`,
  ];

  for (let i = 0; i < transcripts.length; i++) {
    const t = transcripts[i];
    const start = round3(t.timelineStartSec);
    const end = round3(t.timelineStartSec + t.durationSec);
    lines.push(
      `\n[Ses ${i + 1}] "${t.displayName}" (orijinal: ${t.fileName}) | ${start}s - ${end}s (${round3(t.durationSec)}s) | ${t.wordCount} kelime${t.note ? ` | Not: ${t.note}` : ''}`
    );

    const segLines = t.segments.slice(0, 120).map((seg) => {
      const txt = seg.words.map((w) => w.text).join(' ');
      const segDur = Math.max(0.4, round3(seg.endSec - seg.startSec));
      return `  ${seg.startSec.toFixed(1)}-${seg.endSec.toFixed(1)}s (${segDur.toFixed(1)}sn): ${txt}`;
    });
    if (segLines.length > 0) {
      lines.push(...segLines);
    } else if (t.fullText) {
      lines.push(`  Metin: ${t.fullText}`);
    }
    if (t.segments.length > 120) {
      lines.push(`  (... devamı toplam ${t.segments.length} segment ...)`);
    }
  }

  return lines.join('\n');
}

function buildVisualAssetsBlock(
  visualItems: MediaItem[],
  mediaNotes: DirectorGenerateOptions['mediaNotes']
): string {
  if (visualItems.length === 0) {
    return 'GÖRSEL / VİDEO DOSYALARI: Yüklenmedi. Yalnızca tipografi, kartlar, liste, istatistik ve kapanış şablonlarını seç.';
  }

  const lines: string[] = [
    `GÖRSEL VE VİDEO DOSYALARI (Toplam ${visualItems.length} dosya — medya sahnelerine doğru yuvalarla yerleştir, ASLA filtre/bozma önerme):`,
  ];

  visualItems.forEach((item, idx) => {
    const meta = mediaNotes[item.id];
    const dispName = meta?.displayName?.trim() || item.name;
    const ext = getFileExtension(item.name);
    const dur = item.duration && item.duration > 0 ? `${Math.round(item.duration * 10) / 10}s` : 'görsel';
    const orientPart =
      item.width && item.height
        ? `, boyut: ${item.width}x${item.height} (${
            item.width > item.height ? 'Yatay' : item.width < item.height ? 'Dikey' : 'Kare'
          })`
        : '';
    const notePart = meta?.note?.trim() ? ` | Not: ${meta.note.trim()}` : '';
    lines.push(
      `- [${idx + 1}] mediaId="${item.id}" | fileName="${dispName}" (orijinal: "${item.name}", tür: ${item.kind}${ext ? `, .${ext}` : ''}, süre: ${dur}${orientPart})${notePart}`
    );
  });

  return lines.join('\n');
}

function buildDirectorPrompt(params: {
  options: DirectorGenerateOptions;
  transcripts: AudioTranscriptEntry[];
  visualItems: MediaItem[];
  catalogTier: 'full' | 'compact' | 'ultra';
  bgMusicName?: string;
}): { systemInstruction: string; userPrompt: string } {
  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.options.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];
  const totalAudioSec =
    params.transcripts.length > 0
      ? params.transcripts[params.transcripts.length - 1].timelineStartSec +
        params.transcripts[params.transcripts.length - 1].durationSec
      : 0;
  const promptTargetSec = totalAudioSec === 0 ? parsePromptTargetTotalSec(params.options.prompt) : null;

  const catalogBlock =
    params.catalogTier === 'full'
      ? buildLiveCatalogPromptBlock()
      : params.catalogTier === 'compact'
        ? buildCompactCatalogPromptBlock()
        : buildUltraCompactCatalogPromptBlock();

  const systemInstruction = [
    'Sen Wero Studio için üst düzey bir Türkçe video kurgu yönetmeni ve editörüsün.',
    'Görevin: Kullanıcının kurgu isteğini, zaman damgalı ses transkriptlerini ve yüklediği görsel/video dosyalarını (görsel içerikleri dahil) analiz ederek UYGULAMADAKİ TÜM OPSİYONLARI en mantıklı şekilde kullanan EKSİKSİZ, DOĞAL DİLLİ ve DOĞRULANABİLİR bir JSON kurgu planı üretmek.',
    'KURALLAR:',
    '1. SADECE geçerli JSON nesnesi döndür. Markdown veya ekstra açıklama yazma.',
    '2. Yalnızca katalogda verilen type, templateId, field key, transition, transitionDirection, motionStyle, textAnimation, recommendedBgMotion, recommendedPaletteId ve recommendedSubtitlePreset değerlerini kullan.',
    '3. ŞABLON VE KATEGORİ USTALIĞI (240 ŞABLON):',
    '   - Her sahneye anlamıyla birebir örtüşen şablon seç (ör. alıntı için title#29, VS kıyaslama için title#13/#22 veya media#22/#38, belge/arşiv için title#21/#34 veya media#21, rehber/adım için title#15 veya media#14/#28/#29, önemli sayısal veri için stat#1..40, çoklu görsel kolajı için media#15..24/#31..40).',
    params.catalogTier === 'ultra'
      ? '   - Hızlı kurguda 1-20 arası standart şablonları (kicker/title/subtitle, cards[], items[], value/unitLabel, mediaSlots[]) tercih et; 21-40 şablonu seçersen tüm extraFields alanlarını mutlaka doldur. Aynı şablonu art arda tekrarlama.'
      : '   - Özellikle 21-40 arası çoklu alanlı pro/studio şablonların TÜM `extraFields` alanlarını kısa, net ve anlamlı Türkçe değerlerle doldur. Aynı şablonu art arda tekrarlama.',
    '   - `list` sahnelerinde konuya göre `style` ("numbered", "check", "comparison") seç. `stat` sahnelerinde gerçek veri yoksa abartma; yüzdesiz sayısal metriklerde `showBar: false` kullan.',
    '   - `cta` sahnesinde "Kanal Adınız" veya "@kanaladiniz" gibi boş şablon metinleri YAZMA; konuyla ilgili gerçekçi bir kapanış ve eylem çağrısı yaz.',
    '4. MEDYA YERLEŞİMİ, ORAN VE KIRPMA MANTIĞI (ASLA FİLTRE/BOZMA YOK):',
    params.visualItems.length === 0
      ? '   - Yüklenen HİÇBİR görsel/video olmadığı için ASLA type:"media" sahnesi üretme! Tüm sahneler title, cards, list, stat ve cta olmalı.'
      : `   - Yüklenen TÜM ${params.visualItems.length} görsel/video dosyasını eksiksiz şekilde sahnelerdeki \`mediaSlots\` içine \`mediaId\` VE \`fileName\` ile yerleştir; hiçbir görsel/video dışarıda kalmasın ve HİÇBİR yuva boş bırakılmasın. Çok slotlu şablon seçtiysen yuva sayısı eldeki dosya sayısını aşmasın.`,
    '   - Ham kamera/telefon dosya adlarını ("IMG_1234", "VID_2025...", "Screenshot_...") ASLA sahne başlığı olarak yazma; açıklayıcı Türkçe başlık üret.',
    '   - Ekran görüntüsü, arayüz, yazı/tablo içeren görsellerde veya hedef video oranıyla ters yönelimli (ör. 16:9 videoda dikey görsel) medyalarda ASLA kesme yapma: `layout: "framed"`, `fit: "contain"` kullan!',
    '   - Hedef oranla aynı yönelimde sinematik B-roll veya atmosferik video/fotoğraflarda `layout: "fullscreen"`, `fit: "cover"` kullan. Eğer tam ekran medyada altta konuşma altyazısı varsa metin çakışmasını önlemek için `showCaption: false` ayarla.',
    '   - Uzun videolarda `startOffset` ile en vurucu ana atla (gerekirse aynı videonun farklı `startOffset` kesitlerini ayrı sahnelerde kullan); video içinde önemli konuşma/ses varsa `muteVideo: false`, ses yoksa veya dış ses konuşuyorsa `muteVideo: true` yap.',
    '5. YAZIM VE ANLATIM KALİTESİ (ÇOK ÖNEMLİ):',
    '   - Doğal, vurucu, merak uyandıran editöryal Türkçe kullan. Çeviri kokan veya robotik kalıplardan kaçın.',
    '   - "Yeni Bölüm", "Kendi Medyanız", "Anlatım devam ediyor", "İşte bu noktada", "Gelin birlikte inceleyelim" gibi boş şablon cümleleri ASLA yazma.',
    '   - Başlık (`title`), alt yazı (`subtitle`), rozet (`kicker`), kartlar (`cards`), liste (`items`) ve istatistik (`stat`) birbirini tekrar etmesin; her alan yeni ve somut bir bilgi versin.',
    '   - 9:16 dikey formatta başlıkları 2-5 kelime (vurucu), 16:9 yatay formatta net ve okunaklı tut.',
    '6. SÜRE, TEMPO VE KONUŞMA KESİM UYUMU (ÇOK ÖNEMLİ):',
    '   - ASLA tüm sahnelere aynı sabit süreyi (ör. 4 sn veya 5 sn) verme! Kullanıcı özellikle "her sahne X saniye" demedikçe süreler içeriğe ve role göre DİNAMİK değişsin (2-30 sn arası).',
    '   - Promptta sahne süresi veya toplam süre verildiyse (ör. "toplam 45 sn", "açılış 2.5 sn") o sürelere birebir uy.',
    '   - Promptta süre verilmediyse role göre ayarla: hızlı kanca açılışı 2.4-3.5 sn, keskin istatistik 3.0-4.2 sn, yoğun kart/liste sahnesi 4.8-8.5 sn, video klibi veya konuşma bloğu 5-18 sn (video/ses uzunluğuna orantılı), kapanış CTA 3.0-4.5 sn.',
    '   - Ses dosyaları varsa sahnelerin `duration` toplamı toplam ses süresine eşit/çok yakın olsun ve sahne değişimleri konuşma cümle bitimlerine (`startSec`/`endSec`) denk gelsin.',
    '7. GEÇİŞ, ANİMASYON, PALET, SES DALGASI, MÜZİK VE ALTYAZI BÜTÜNLÜĞÜ:',
    '   - `transition` ve `transitionDuration` (0.25-1.2 sn) + `transitionDirection` değerlerini sahne ruhuna göre seç: hızlı Shorts/enerjik kesmelerde `shutterFlash`, `zoomPunch`, `whipPan` (0.3-0.45 sn); sinematik hikâyede `lightLeak`, `dipToBlack`, `focusShift` (0.75-1.05 sn); düzenli geçişlerde `hexMosaic`, `splitCurtain`, `irisCircle` (0.5-0.7 sn). Aynı geçişi baskın kullanma.',
    '   - Her sahneye uygun `motionStyle` ve `textAnimation` seç (ör. alıntı/günlük için `typewriter`, kanca için `wordBounce`+`bouncy`/`sharp`, sakin akış için `maskSlide`+`smooth`).',
    '   - Proje geneli: konuya en uygun `recommendedPaletteId`, `recommendedBgMotion`, ses dalga formu görünümü `recommendedShowWaveform` (konuşma/müzik varsa veya enerjikse true, sade sinematikse false), müzik varsa `recommendedBgMusicVolume` (konuşma varsa 0.18-0.28, sadece müzikse 0.45-0.6) ve `recommendedBgMusicAutoDuck` seç.',
    '   - Altyazı stili: `recommendedSubtitlePreset` (`shorts_bold|clean_bar|box_highlight|neon_pop`), `recommendedSubtitlePosition` (`bottom|top|center` — şablon yazılarıyla çakışmayacak yer!), `recommendedSubtitleWordsPerLine` (`2-3` Shorts hızlı için, `4-5` YouTube için) ve `recommendedSubtitleFontSize` (`38-62`) ayarla.',
    'JSON ŞEMASI:',
    `{
  "summary": "Kısa Türkçe özet",
  "recommendedPaletteId": "gece-studyo",
  "recommendedBgMotion": "floatingShapes",
  "recommendedShowWaveform": true,
  "recommendedBgMusicVolume": 0.24,
  "recommendedBgMusicAutoDuck": true,
  "recommendedSubtitlePosition": "bottom|top|center",
  "recommendedSubtitlePreset": "shorts_bold|clean_bar|box_highlight|neon_pop",
  "recommendedSubtitleWordsPerLine": 3,
  "recommendedSubtitleFontSize": 52,
  "scenes": [
    {
      "type": "title|media|cards|list|stat|cta",
      "templateId": 1,
      "title": "Somut ve vurucu başlık",
      "subtitle": "Başlığı tekrar etmeyen destekleyici kısa bilgi",
      "kicker": "Üst rozet (ör. BÖLÜM 01)",
      "duration": 2.8,
      "transition": "irisCircle",
      "transitionDuration": 0.55,
      "transitionDirection": "left",
      "motionStyle": "smooth|bouncy|elastic|sharp",
      "textAnimation": "normal|wordBounce|typewriter|maskSlide|expandFade",
      "extraFields": { "alanAnahtari": "Konuyla uyumlu kısa Türkçe değer" },
      "mediaSlots": [{ "mediaId": "...", "fileName": "...", "muteVideo": true, "startOffset": 0 }],
      "layout": "framed|fullscreen",
      "fit": "contain|cover",
      "showCaption": true,
      "cards": [{ "label": "01", "title": "...", "description": "..." }],
      "style": "numbered|check|comparison",
      "items": [{ "title": "...", "value": "..." }],
      "value": 100, "prefix": "%", "suffix": "", "decimals": 0, "barProgress": 100, "showBar": true, "unitLabel": "...",
      "channelName": "Proje veya Konu Adı", "handle": "", "buttonText": "Abone Ol"
    }
  ]
}`,
  ].join('\n');

  const userPrompt = [
    `HEDEF FORMAT: ${params.options.format} (${params.options.format === '9:16' ? 'Dikey Shorts/Reels' : 'Yatay YouTube'})`,
    `VİDEO TARZI: ${styleOption.label} — ${styleOption.promptHint}`,
    totalAudioSec > 0
      ? `HEDEF TOPLAM SÜRE: Yaklaşık ${Math.round(totalAudioSec * 10) / 10} saniye (${formatSecShort(totalAudioSec)})`
      : promptTargetSec !== null
        ? `HEDEF TOPLAM SÜRE (PROMPT İSTEĞİ): Yaklaşık ${promptTargetSec} saniye (${formatSecShort(promptTargetSec)})`
        : 'HEDEF TOPLAM SÜRE: Prompttaki sahne sayısına ve içerik yoğunluğuna göre doğal süre (ör. kısa kanca sahneleri 2.5-3.5 sn, video/anlatım sahneleri 5-12 sn).',
    params.bgMusicName
      ? `ARKA PLAN MÜZİĞİ: "${params.bgMusicName}" yüklü (${totalAudioSec > 0 ? 'konuşma sesleri var, volume 0.18-0.28 ve autoDuck true önerilir' : 'konuşma yok, müziği öne çıkarmak için volume 0.42-0.60 seçilebilir'}).`
      : '',
    '',
    `KULLANICININ KURGU PROMPTU:\n${params.options.prompt.trim() || 'Yüklenen ses ve medya dosyalarına göre profesyonel, akıcı ve dikkat çekici bir Türkçe video kurgusu hazırla.'}`,
    '',
    buildTranscriptSummaryBlock(params.transcripts),
    '',
    buildVisualAssetsBlock(params.visualItems, params.options.mediaNotes),
    '',
    catalogBlock,
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, userPrompt };
}

function buildRepairPrompt(params: {
  draft: DirectorPlanRaw;
  issues: string[];
  visualItems: MediaItem[];
  mediaNotes: DirectorGenerateOptions['mediaNotes'];
  userPrompt: string;
  totalAudioSec: number;
  ultraCompact?: boolean;
}): { systemInstruction: string; userPrompt: string } {
  const promptTargetSec = params.totalAudioSec === 0 ? parsePromptTargetTotalSec(params.userPrompt) : null;
  const usedMultiSchemas: string[] = [];
  const seenSchemaKeys = new Set<string>();
  const draftScenes = Array.isArray(params.draft?.scenes) ? params.draft.scenes : [];
  for (const sc of draftScenes) {
    if (!sc || typeof sc !== 'object') continue;
    const t = sc.type as SceneType;
    const id = typeof sc.templateId === 'number' ? Math.round(sc.templateId) : Number.parseInt(String(sc.templateId ?? ''), 10);
    if (!Number.isFinite(id)) continue;
    const keyTag = `${t}#${id}`;
    if (seenSchemaKeys.has(keyTag)) continue;
    const schema = getTemplateMultiFieldSchema(t, id);
    if (schema && schema.length > 0) {
      seenSchemaKeys.add(keyTag);
      usedMultiSchemas.push(`- ${keyTag}: ${schema.map((f) => `${f.key} (${f.label})`).join(', ')}`);
    }
  }

  const systemInstruction = [
    'Sen Wero Studio kurgu planı denetleyicisi ve kıdemli Türkçe editörsün.',
    'Sana verilen taslak JSON kurgu planındaki sorunları sessizce düzelt ve SADECE düzeltilmiş tam JSON nesnesini döndür.',
    'Özellikle şu kusurları kesinlikle düzelt: (1) tüm sahnelere aynı sabit süreyi (ör. 4s) verme — sahnenin rolüne, metin/kart yoğunluğuna ve video süresine göre 2-30 sn arası doğal ritim kur; (2) jenerik/tekrarlı/anlamsız veya ham kamera adı (IMG_..., VID_...) içeren başlıkları konuyla uyumlu vurucu Türkçe metinlerle yenile; (3) tek tip geçiş monotonluğunu kır; (4) geçersiz templateId, boş extraFields/cards[]/items[], boş medya yuvası, kullanılmayan görsel/video ve toplam süre sapmasını düzelt.',
  ].join('\n');

  const userPrompt = [
    `KULLANICININ İSTEĞİ: ${params.userPrompt.trim() || 'Profesyonel kurgu'}`,
    params.totalAudioSec > 0
      ? `HEDEF TOPLAM SÜRE: ${round3(params.totalAudioSec)} sn`
      : promptTargetSec !== null
        ? `HEDEF TOPLAM SÜRE (PROMPT İSTEĞİ): ${promptTargetSec} sn`
        : '',
    '',
    'TESPİT EDİLEN SORUNLAR (HEPSİNİ DÜZELT):',
    ...params.issues.map((it, i) => `${i + 1}. ${it}`),
    ...(usedMultiSchemas.length > 0
      ? ['', 'TASLAKTA KULLANILAN ÇOKLU ALANLI ŞABLON ANAHTARLARI:', ...usedMultiSchemas]
      : []),
    '',
    buildVisualAssetsBlock(params.visualItems, params.mediaNotes),
    '',
    'DÜZELTİLECEK TASLAK JSON:',
    JSON.stringify(params.draft),
    '',
    params.ultraCompact
      ? buildUltraCompactCatalogPromptBlock()
      : buildCompactCatalogPromptBlock(),
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, userPrompt };
}

function isExcludedGroqModel(id: string): boolean {
  const lower = id.toLowerCase();
  return (
    lower.includes('whisper') ||
    lower.includes('tts') ||
    lower.includes('playai') ||
    lower.includes('orpheus') ||
    lower.includes('guard') ||
    lower.includes('safeguard') ||
    lower.includes('nomic') ||
    lower.includes('allam') ||
    lower.includes('distil')
  );
}

async function discoverGroqDirectorModels(
  apiKey: string,
  signal?: AbortSignal
): Promise<string[]> {
  try {
    const res = await fetch(GROQ_MODELS_ENDPOINT, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${apiKey.trim()}`,
      },
      signal,
    });
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new Error(
          'Groq API anahtarı geçersiz veya yetkisiz. Lütfen AI Ayarları bölümünden kontrol edin.'
        );
      }
      return [...GROQ_FALLBACK_MODELS];
    }

    const payload = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const activeIds = (payload.data ?? [])
      .filter((m) => m.active !== false && typeof m.id === 'string')
      .map((m) => (m.id || '').trim())
      .filter((id) => id.length > 0 && !isExcludedGroqModel(id));

    if (activeIds.length === 0) {
      return [...GROQ_FALLBACK_MODELS];
    }

    const score = (id: string): number => {
      const idx = GROQ_PREFERRED_MODELS.indexOf(id);
      if (idx >= 0) return idx;
      if (id.includes('llama-4')) return 20;
      if (id.includes('70b')) return 25;
      if (id.includes('qwen')) return 30;
      if (id.includes('gpt-oss')) return 35;
      return 50;
    };

    return Array.from(new Set(activeIds)).sort((a, b) => score(a) - score(b));
  } catch (err) {
    if (signal?.aborted) {
      throw new Error('İşlem iptal edildi.');
    }
    if (
      err instanceof Error &&
      err.message.includes('Groq API anahtarı geçersiz')
    ) {
      throw err;
    }
    return [...GROQ_FALLBACK_MODELS];
  }
}

interface GeminiVisualThumbnail {
  mediaId: string;
  label: string;
  base64Jpeg: string;
}

async function renderImageUrlToJpegBase64(url: string, maxDim = 384): Promise<string | null> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 1500);
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const w = img.naturalWidth || img.width || 1;
        const h = img.naturalHeight || img.height || 1;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(16, Math.round(w * scale));
        const ch = Math.max(16, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.68);
        const comma = dataUrl.indexOf(',');
        resolve(comma >= 0 ? dataUrl.slice(comma + 1) : null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

async function renderVideoUrlToJpegBase64(
  url: string,
  durationHint?: number,
  maxDim = 384
): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.crossOrigin = 'anonymous';

    let settled = false;
    const finish = (res: string | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(res);
    };

    const timer = window.setTimeout(() => finish(null), 1800);

    const captureFrame = () => {
      try {
        const w = video.videoWidth || 320;
        const h = video.videoHeight || 180;
        const scale = Math.min(1, maxDim / Math.max(w, h));
        const cw = Math.max(16, Math.round(w * scale));
        const ch = Math.max(16, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, cw, ch);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
        const comma = dataUrl.indexOf(',');
        finish(comma >= 0 ? dataUrl.slice(comma + 1) : null);
      } catch {
        finish(null);
      }
    };

    video.onloadedmetadata = () => {
      const targetSec = Math.min(
        Math.max(0.1, (video.duration || durationHint || 2) * 0.25),
        1.2
      );
      try {
        video.currentTime = targetSec;
      } catch {
        captureFrame();
      }
    };
    video.onseeked = captureFrame;
    video.onloadeddata = () => {
      if (video.readyState >= 2 && Math.abs(video.currentTime) < 0.05) {
        captureFrame();
      }
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

async function extractVisualThumbnailsForGemini(
  visualItems: MediaItem[],
  mediaNotes: DirectorGenerateOptions['mediaNotes']
): Promise<GeminiVisualThumbnail[]> {
  if (typeof document === 'undefined' || visualItems.length === 0) return [];
  const targets = visualItems.slice(0, 10);
  const results = await Promise.all(
    targets.map(async (item): Promise<GeminiVisualThumbnail | null> => {
      const base64Jpeg =
        item.kind === 'video'
          ? await renderVideoUrlToJpegBase64(item.url, item.duration)
          : await renderImageUrlToJpegBase64(item.url);
      if (!base64Jpeg) return null;
      const dispName = mediaNotes[item.id]?.displayName?.trim() || item.name;
      return {
        mediaId: item.id,
        label: `[Medya Önizleme: mediaId="${item.id}" | fileName="${dispName}" (${item.kind})]`,
        base64Jpeg,
      };
    })
  );
  return results.filter((r): r is GeminiVisualThumbnail => Boolean(r));
}

async function callGeminiDirector(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  visualThumbnails?: GeminiVisualThumbnail[];
  signal?: AbortSignal;
}): Promise<{ text: string; modelUsed: string }> {
  const cleanKey = params.apiKey.trim();
  const models = await discoverGeminiGenerateModels(cleanKey, params.signal);
  const ai = new GoogleGenAI({ apiKey: cleanKey });
  let lastError: unknown = null;

  const hasImages = Boolean(params.visualThumbnails && params.visualThumbnails.length > 0);
  const multimodalContents = hasImages
    ? [
        {
          text:
            'Aşağıda kullanıcının yüklediği görsel ve video kare önizlemeleri sırayla verilmiştir. Her sahnede hangi medyanın ne gösterdiğini görerek seçim yap, UI/ekran görüntülerini kesme (fit: "contain").',
        },
        ...params.visualThumbnails!.flatMap((thumb) => [
          { text: thumb.label },
          { inlineData: { mimeType: 'image/jpeg', data: thumb.base64Jpeg } },
        ]),
        { text: params.userPrompt },
      ]
    : params.userPrompt;

  for (const model of models.slice(0, 6)) {
    throwIfAborted(params.signal);
    const contentModes = hasImages ? [multimodalContents, params.userPrompt] : [params.userPrompt];

    for (const contents of contentModes) {
      let modelFatal = false;
      for (const useJsonMime of [true, false]) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents,
            config: {
              systemInstruction: params.systemInstruction,
              ...(useJsonMime ? { responseMimeType: 'application/json' } : {}),
            },
          });
          const text = (response.text || '').trim();
          if (!text) {
            throw new Error('Gemini boş yanıt döndürdü.');
          }
          return { text, modelUsed: model };
        } catch (err) {
          if (params.signal?.aborted) {
            throw new Error('İşlem iptal edildi.');
          }
          lastError = err;
          const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
          if (msg.includes('api_key_invalid') || msg.includes('401') || msg.includes('403')) {
            throw err;
          }
          const isMimeRejection =
            useJsonMime &&
            (msg.includes('responsemimetype') ||
              msg.includes('response_mime_type') ||
              msg.includes('json mode is not enabled') ||
              msg.includes('invalid argument'));
          if (!isMimeRejection) {
            const isImageUnsupported =
              typeof contents !== 'string' &&
              (msg.includes('image') ||
                msg.includes('multimodal') ||
                msg.includes('inline_data') ||
                msg.includes('unsupported'));
            if (!isImageUnsupported) {
              modelFatal = true;
            }
            break;
          }
        }
      }
      if (modelFatal) break;
    }
  }

  throw lastError ?? new Error('Gemini yanıt vermedi.');
}

function isGroqSizeOrTpmError(status: number, errText: string): boolean {
  const lower = errText.toLowerCase();
  return (
    status === 413 ||
    lower.includes('too large') ||
    lower.includes('tokens per minute') ||
    lower.includes('request entity') ||
    lower.includes('context_length') ||
    lower.includes('maximum context length') ||
    (status === 429 && lower.includes('requested'))
  );
}

async function sendGroqChatCompletion(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  useJsonFormat: boolean;
  signal?: AbortSignal;
}): Promise<{ ok: true; text: string } | { ok: false; status: number; errText: string }> {
  const bodyObj: Record<string, unknown> = {
    model: params.model,
    temperature: 0.45,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.userPrompt },
    ],
  };
  if (params.useJsonFormat) {
    bodyObj.response_format = { type: 'json_object' };
  }

  const response = await fetch(GROQ_CHAT_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.apiKey.trim()}`,
    },
    body: JSON.stringify(bodyObj),
    signal: params.signal,
  });

  if (!response.ok) {
    let errText = '';
    try {
      const json = (await response.json()) as { error?: { message?: string } };
      errText = json?.error?.message || '';
    } catch {
      errText = '';
    }
    return { ok: false, status: response.status, errText };
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const text = data?.choices?.[0]?.message?.content?.trim() || '';
  if (!text) {
    return { ok: false, status: 500, errText: 'Groq boş kurgu planı döndürdü.' };
  }
  return { ok: true, text };
}

async function callGroqDirector(params: {
  apiKey: string;
  systemInstruction: string;
  userPrompt: string;
  ultraCompactUserPrompt?: string;
  signal?: AbortSignal;
}): Promise<{ text: string; modelUsed: string }> {
  const models = await discoverGroqDirectorModels(params.apiKey, params.signal);
  let lastError: unknown = null;

  for (const model of models.slice(0, 6)) {
    throwIfAborted(params.signal);
    const promptVariants = params.ultraCompactUserPrompt
      ? [params.userPrompt, params.ultraCompactUserPrompt]
      : [params.userPrompt];

    let activePromptIdx = 0;
    let useJsonFormat = true;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const promptToUse = promptVariants[activePromptIdx] ?? params.userPrompt;
        const res = await sendGroqChatCompletion({
          apiKey: params.apiKey,
          model,
          systemInstruction: params.systemInstruction,
          userPrompt: promptToUse,
          useJsonFormat,
          signal: params.signal,
        });

        if ('text' in res) {
          return { text: res.text, modelUsed: model };
        }

        const err = new Error(res.errText || `Groq HTTP ${res.status}`);
        if (res.status === 401 || res.status === 403) {
          throw err;
        }
        lastError = err;

        const lower = res.errText.toLowerCase();
        // If prompt exceeded free-tier TPM / payload size and we have an ultra-compact variant, shrink immediately
        if (
          isGroqSizeOrTpmError(res.status, res.errText) &&
          activePromptIdx + 1 < promptVariants.length
        ) {
          activePromptIdx += 1;
          continue;
        }

        // If model rejected json_object constraint, retry same model in plain text mode
        if (
          useJsonFormat &&
          res.status === 400 &&
          (lower.includes('response_format') ||
            lower.includes('json_validate_failed') ||
            lower.includes('json'))
        ) {
          useJsonFormat = false;
          continue;
        }

        break;
      } catch (err) {
        if (params.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        lastError = err;
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('401') || msg.includes('403') || msg.includes('geçersiz')) {
          throw err;
        }
        break;
      }
    }
  }

  throw lastError ?? new Error('Groq AI yanıt vermedi.');
}

async function resolveAudioDuration(item: MediaItem): Promise<number> {
  if (item.duration && Number.isFinite(item.duration) && item.duration > 0.2) {
    return item.duration;
  }
  try {
    const buf = await decodeMediaToAudioBuffer(item.id, item.url);
    return Math.max(0.5, buf.duration);
  } catch {
    return 5;
  }
}

export async function runAIDirectorPipeline(
  mediaItems: MediaItem[],
  options: DirectorGenerateOptions
): Promise<DirectorPlanResult> {
  const groqKey = options.groqApiKey.trim();
  const geminiKey = options.geminiApiKey.trim();

  const audioItems = options.selectedAudioIds
    .map((id) => mediaItems.find((m) => m.id === id && m.kind === 'audio'))
    .filter((m): m is MediaItem => Boolean(m));

  const visualItems = options.selectedVisualIds
    .map((id) => mediaItems.find((m) => m.id === id && (m.kind === 'image' || m.kind === 'video')))
    .filter((m): m is MediaItem => Boolean(m));

  // Validate keys before starting work
  if (audioItems.length > 0 && !groqKey) {
    throw new Error(
      'Ses dosyalarını kelime bazlı analiz etmek için ücretsiz Groq API anahtarı gerekiyor. AI Ayarları bölümünden ekleyebilirsiniz.'
    );
  }

  const wantsGemini = options.primaryProvider === 'gemini';
  if (wantsGemini && !geminiKey && !(options.allowFallback && groqKey)) {
    throw new Error(
      'Kurgu planı oluşturmak için ücretsiz Gemini API anahtarı gerekiyor (veya yedek olarak Groq anahtarı girebilirsiniz).'
    );
  }
  if (!wantsGemini && !groqKey && !(options.allowFallback && geminiKey)) {
    throw new Error(
      'Kurgu planı oluşturmak için ücretsiz Groq API anahtarı gerekiyor (veya yedek olarak Gemini anahtarı girebilirsiniz).'
    );
  }

  const bgMusicItem = options.bgMusicMediaId
    ? mediaItems.find((m) => m.id === options.bgMusicMediaId)
    : undefined;

  // ===== STAGE 1: Word-level audio transcription via Groq Whisper =====
  const transcripts: AudioTranscriptEntry[] = [];
  const speechClips: SpeechClip[] = [];
  const allSubtitles: SubtitleSegment[] = [];
  let timelineCursor = 0;

  if (audioItems.length > 0) {
    options.onProgress?.({
      phase: 'transcribing',
      message: `Ses dosyaları çözümleniyor...`,
      detail: `${audioItems.length} ses dosyası hazırlanıyor`,
      percent: 10,
    });
  } else {
    options.onProgress?.({
      phase: 'planning',
      message: 'Kurgu promptu ve medyalar analiz ediliyor...',
      detail: `${visualItems.length} görsel/video inceleniyor`,
      percent: 38,
    });
  }

  for (let i = 0; i < audioItems.length; i++) {
    throwIfAborted(options.signal);
    const item = audioItems[i];
    const meta = options.mediaNotes[item.id];
    const dispName = meta?.displayName?.trim() || item.name;
    const durationSec = round3(await resolveAudioDuration(item));
    const cacheKey = `${item.id}:${durationSec}:${item.size}`;
    const cached = options.cachedTranscripts?.get(cacheKey);

    const clipId = createId('clip');
    const clipStart = round3(timelineCursor);

    options.onProgress?.({
      phase: 'transcribing',
      message: `Ses dosyaları çözümleniyor (${i + 1}/${audioItems.length})...`,
      detail: cached ? `${dispName} (önbellekten yüklendi)` : dispName,
      currentIndex: i + 1,
      totalCount: audioItems.length,
      percent: Math.round(12 + (i / Math.max(1, audioItems.length)) * 30),
    });

    let segments: SubtitleSegment[];
    if (cached && cached.segments.length > 0) {
      // Shift cached word timestamps cleanly to the current sequential timeline position
      const shift = round3(clipStart - cached.timelineStartSec);
      segments = cached.segments.map((seg) => ({
        ...seg,
        id: createId('sub'),
        clipId,
        startSec: round3(Math.max(0, seg.startSec + shift)),
        endSec: round3(Math.max(0.1, seg.endSec + shift)),
        words: seg.words.map((w) => ({
          ...w,
          startSec: round3(Math.max(0, w.startSec + shift)),
          endSec: round3(Math.max(0.05, w.endSec + shift)),
        })),
      }));
    } else {
      try {
        segments = await transcribeWithGroqWhisper({
          apiKey: groqKey,
          mediaId: item.id,
          mediaUrl: item.url,
          fileName: item.name,
          language: 'tr',
          clipId,
          timelineOffsetSec: clipStart,
          maxWordsPerSegment: 5,
          onProgress: ({ chunkIndex, totalChunks }) => {
            if (totalChunks > 1) {
              options.onProgress?.({
                phase: 'transcribing',
                message: `Ses dosyaları çözümleniyor (${i + 1}/${audioItems.length})...`,
                detail: `${dispName} · parça ${chunkIndex}/${totalChunks}`,
                currentIndex: i + 1,
                totalCount: audioItems.length,
                percent: Math.round(
                  12 + ((i + (chunkIndex - 1) / totalChunks) / Math.max(1, audioItems.length)) * 30
                ),
              });
            }
          },
        });
      } catch (err) {
        throw new Error(formatProviderError('groq', err));
      }
    }

    const sanitized = sanitizeSubtitleSegments(segments);
    const fullText = sanitized
      .map((s) => s.words.map((w) => w.text).join(' '))
      .join(' ')
      .trim();
    const wordCount = sanitized.reduce((sum, s) => sum + s.words.length, 0);

    const entry: AudioTranscriptEntry = {
      mediaId: item.id,
      fileName: item.name,
      displayName: dispName,
      note: meta?.note,
      clipId,
      timelineStartSec: clipStart,
      durationSec,
      segments: sanitized,
      fullText,
      wordCount,
    };

    options.cachedTranscripts?.set(cacheKey, entry);
    transcripts.push(entry);
    allSubtitles.push(...sanitized);

    speechClips.push({
      id: clipId,
      mediaId: item.id,
      name: dispName,
      timelineStartSec: clipStart,
      sourceStartSec: 0,
      durationSec,
      sourceDurationSec: durationSec,
      volume: 1,
      muted: false,
    });

    timelineCursor = round3(clipStart + durationSec);
  }

  if (audioItems.length > 0) {
    options.audioBuffersReadyCallback?.();
  }

  if (bgMusicItem) {
    try {
      await decodeMediaToAudioBuffer(bgMusicItem.id, bgMusicItem.url);
      options.audioBuffersReadyCallback?.();
    } catch {
      // Non-fatal; playback/export also decodes safely
    }
  }

  // ===== STAGE 2: AI Director Edit Plan (Gemini primary, Groq fallback/selectable) =====
  throwIfAborted(options.signal);

  options.onProgress?.({
    phase: 'planning',
    message: 'Kurgu promptu ve medyalar analiz ediliyor...',
    detail: `${transcripts.length} konuşma · ${visualItems.length} görsel/video eşleştiriliyor`,
    percent: 50,
  });

  const providerOrder: DirectorProvider[] = [];
  if (wantsGemini) {
    if (geminiKey) providerOrder.push('gemini');
    if (options.allowFallback && groqKey) providerOrder.push('groq');
  } else {
    if (groqKey) providerOrder.push('groq');
    if (options.allowFallback && geminiKey) providerOrder.push('gemini');
  }

  let rawResponseText = '';
  let providerUsed: DirectorProvider = providerOrder[0];
  let modelUsed = '';
  let lastDirectorError: string | null = null;

  const visualThumbnails =
    visualItems.length > 0 && (wantsGemini || (options.allowFallback && Boolean(geminiKey)))
      ? await extractVisualThumbnailsForGemini(visualItems, options.mediaNotes)
      : [];

  for (let pIdx = 0; pIdx < providerOrder.length; pIdx++) {
    const provider = providerOrder[pIdx];
    const isFallback = pIdx > 0;
    options.onProgress?.({
      phase: 'planning',
      message: isFallback
        ? 'Yedek yapay zekâ şablonları ve geçişleri yerleştiriyor...'
        : 'Şablonlar, yazılar ve geçişler yerleştiriliyor...',
      detail:
        provider === 'gemini'
          ? visualThumbnails.length > 0
            ? `Gemini AI (${visualThumbnails.length} görseli inceleyerek) kurguluyor`
            : 'Gemini AI kurgu planını oluşturuyor'
          : 'Groq AI kurgu planını oluşturuyor',
      percent: 62,
    });

    const { systemInstruction, userPrompt } = buildDirectorPrompt({
      options,
      transcripts,
      visualItems,
      catalogTier: provider === 'groq' ? 'compact' : 'full',
      bgMusicName: bgMusicItem?.name,
    });

    const ultraPrompt =
      provider === 'groq'
        ? buildDirectorPrompt({
            options,
            transcripts,
            visualItems,
            catalogTier: 'ultra',
            bgMusicName: bgMusicItem?.name,
          }).userPrompt
        : undefined;

    try {
      if (provider === 'gemini') {
        const res = await callGeminiDirector({
          apiKey: geminiKey,
          systemInstruction,
          userPrompt,
          visualThumbnails,
          signal: options.signal,
        });
        rawResponseText = res.text;
        modelUsed = res.modelUsed;
        providerUsed = 'gemini';
        break;
      } else {
        const res = await callGroqDirector({
          apiKey: groqKey,
          systemInstruction,
          userPrompt,
          ultraCompactUserPrompt: ultraPrompt,
          signal: options.signal,
        });
        rawResponseText = res.text;
        modelUsed = res.modelUsed;
        providerUsed = 'groq';
        break;
      }
    } catch (err) {
      lastDirectorError = formatProviderError(provider, err);
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
    }
  }

  if (!rawResponseText) {
    throw new Error(
      lastDirectorError || 'AI yönetmen yanıt üretemedi. Lütfen ayarlarınızı kontrol edip tekrar deneyin.'
    );
  }

  // ===== STAGE 3: Silent Quality Audit & Auto-Repair Pass =====
  throwIfAborted(options.signal);
  let parsedRaw = extractJsonObjectFromText(rawResponseText);
  let repairPassUsed = false;
  const totalAudioSec =
    transcripts.length > 0
      ? transcripts[transcripts.length - 1].timelineStartSec +
        transcripts[transcripts.length - 1].durationSec
      : 0;

  const auditIssues = auditDirectorDraftPlan({
    raw: parsedRaw,
    visualItems,
    mediaNotes: options.mediaNotes,
    totalAudioSec,
    userPrompt: options.prompt,
  });

  if (auditIssues.length > 0) {
    options.onProgress?.({
      phase: 'repairing',
      message: 'Kurgu planı incelenip iyileştiriliyor...',
      detail: `${auditIssues.length} detay otomatik tamamlanıyor`,
      percent: 84,
    });

    try {
      const { systemInstruction, userPrompt } = buildRepairPrompt({
        draft: parsedRaw,
        issues: auditIssues,
        visualItems,
        mediaNotes: options.mediaNotes,
        userPrompt: options.prompt,
        totalAudioSec,
        ultraCompact: providerUsed === 'groq',
      });

      const repairedRes =
        providerUsed === 'gemini'
          ? await callGeminiDirector({
              apiKey: geminiKey,
              systemInstruction,
              userPrompt,
              signal: options.signal,
            })
          : await callGroqDirector({
              apiKey: groqKey,
              systemInstruction,
              userPrompt,
              signal: options.signal,
            });

      const candidateRaw = extractJsonObjectFromText(repairedRes.text);
      const remainingIssues = auditDirectorDraftPlan({
        raw: candidateRaw,
        visualItems,
        mediaNotes: options.mediaNotes,
        totalAudioSec,
        userPrompt: options.prompt,
      });

      if (
        Array.isArray(candidateRaw.scenes) &&
        candidateRaw.scenes.length > 0 &&
        remainingIssues.length <= auditIssues.length
      ) {
        parsedRaw = candidateRaw;
        repairPassUsed = true;
      }
    } catch {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      // Keep original draft and let deterministic validator resolve any issues safely
    }
  }

  // ===== STAGE 4: Deterministic validation, smart subtitle placement & final ready state =====
  throwIfAborted(options.signal);
  options.onProgress?.({
    phase: 'validating',
    message: 'Altyazı senkronu ve doğrulama yapılıyor...',
    detail: 'Şablon alanları, medya yuvaları ve altyazı konumu sabitleniyor',
    percent: 95,
  });

  const result = validateAndBuildDirectorPlan({
    raw: parsedRaw,
    format: options.format,
    visualItems,
    mediaNotes: options.mediaNotes,
    speechClips,
    subtitles: allSubtitles,
    transcripts,
    providerUsed,
    modelUsed,
    userPrompt: options.prompt,
    bgMusicMediaId: options.bgMusicMediaId,
    repairPassUsed,
  });

  options.onProgress?.({
    phase: 'ready',
    message: 'Hazır',
    detail: `${result.stats.sceneCount} sahne oluşturuldu, stüdyoda açılıyor...`,
    percent: 100,
  });

  return result;
}
