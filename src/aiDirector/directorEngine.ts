import { createId } from '../presets';
import { decodeMediaToAudioBuffer } from '../subtitles/audioAnalysis';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { MediaItem, SceneType } from '../types';
import {
  AgentSessionContext,
  MultimodalFrame,
  createAgentSessionContext,
  formatSecTimestamp,
  invokeAgentLLM,
  renderImageUrlToJpegBase64,
  resolveAudioDurationSafe,
  round3,
  throwIfAborted,
} from './agentProviders';
import {
  buildCompactCatalogPromptBlock,
  buildLiveCatalogPromptBlock,
  buildUltraCompactCatalogPromptBlock,
  getTemplateMultiFieldSchema,
} from './catalogSummary';
import {
  runClipExtractorAgent,
  runCopywriterAgent,
  runDesignerAgent,
  runQAInspectorAgent,
  runTranscriberAgent,
} from './multiAgentOrchestrator';
import {
  applyDesignerAudioPlacements,
  applyDeterministicCriticalRepairs,
  applyMinorInPlacePolishes,
  auditAssembledProjectPlan,
  enforceRulebookOnDraft,
  extractJsonObjectFromText,
  isIssueCriticalBlocking,
  mergeDesignerScenePatches,
  parsePromptTargetTotalSec,
  scoreDirectorPlan,
  validateAndBuildDirectorPlan,
} from './planValidator';
import {
  buildPromptRulebook,
  formatPromptRulebookForAgent,
} from './promptRulebook';
import {
  buildAgentCredentialPool,
  buildDefaultAgentConfigs,
  isAgentEnabled,
} from './settings';
import {
  AgentConfigsMap,
  AgentId,
  AgentRunStatus,
  AudioTranscriptEntry,
  DIRECTOR_VIDEO_STYLES,
  DirectorDesignerPatchRaw,
  DirectorGenerateOptions,
  DirectorPlanRaw,
  DirectorPlanResult,
  DirectorProvider,
  MediaContentCard,
  PromptRulebook,
  QAAuditReport,
  VirtualVideoClip,
} from './types';

const MAX_QA_REPAIR_ROUNDS = 2;
const QA_PHASE_TIMEOUT_MS = 180_000; // 3 dakika toplam Tasarımcı ⇄ Kalite Kontrol süre sınırı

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

function buildTranscriptSummaryBlock(transcripts: AudioTranscriptEntry[]): string {
  if (transcripts.length === 0) {
    return 'SES DOSYASI: Yüklenmedi. Kullanıcının kurgu promptuna ve video kesitlerine göre dengeli bir sahne akışı (ör. 5-9 sahne) planla.';
  }

  const totalSec =
    transcripts[transcripts.length - 1].timelineStartSec +
    transcripts[transcripts.length - 1].durationSec;
  const lines: string[] = [
    `SES ÇÖZÜMLEYİCİ RAPORU (Toplam ${transcripts.length} dosya, toplam süre: ${round3(totalSec)} sn — sahne sürelerini cümle/segment bitimlerine hizala):`,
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
  mediaNotes: DirectorGenerateOptions['mediaNotes'],
  virtualClips: VirtualVideoClip[]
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
    const dur =
      item.duration && item.duration > 0 ? `${Math.round(item.duration * 10) / 10}s` : 'görsel';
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

  if (virtualClips.length > 0) {
    lines.push('');
    lines.push(
      `KESİT ÇIKARICI RAPORU (${virtualClips.length} sanal video kesiti — bunları mediaSlots içinde startOffset ve sahne duration ile birebir kullan):`
    );
    virtualClips.forEach((clip, idx) => {
      lines.push(
        `- [Kesit ${idx + 1}] mediaId="${clip.mediaId}" | fileName="${clip.displayName}" | startOffset=${clip.startSec.toFixed(1)}s | end=${clip.endSec.toFixed(1)}s (${formatSecTimestamp(clip.startSec)}-${formatSecTimestamp(clip.endSec)}, ${clip.durationSec.toFixed(1)}sn) | hasSpeech=${clip.hasSpeech ? 'true' : 'false'} | Açıklama: ${clip.description} | Neden: ${clip.reason}`
      );
    });
  }

  return lines.join('\n');
}

function buildDirectorPrompt(params: {
  options: DirectorGenerateOptions;
  transcripts: AudioTranscriptEntry[];
  visualItems: MediaItem[];
  virtualClips: VirtualVideoClip[];
  catalogTier: 'full' | 'compact' | 'ultra';
  bgMusicName?: string;
  directorWritesCopy?: boolean;
  rulebook?: PromptRulebook;
}): { systemInstruction: string; userPrompt: string } {
  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.options.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];
  const totalAudioSec =
    params.transcripts.length > 0
      ? params.transcripts[params.transcripts.length - 1].timelineStartSec +
        params.transcripts[params.transcripts.length - 1].durationSec
      : 0;
  const promptTargetSec =
    totalAudioSec === 0 ? parsePromptTargetTotalSec(params.options.prompt) : null;

  const catalogBlock =
    params.catalogTier === 'full'
      ? buildLiveCatalogPromptBlock()
      : params.catalogTier === 'compact'
        ? buildCompactCatalogPromptBlock()
        : buildUltraCompactCatalogPromptBlock();

  const systemInstruction = [
    'Sen Wero Studio 6 ajanlı kurgu ekibinin merkezindeki ANA KURGU YÖNETMENİ ajanısın.',
    'Görevin: Ses Çözümleyici ve Kesit Çıkarıcı ajanlardan gelen çıktıları, kullanıcının görsellerini ve kurgu promptunu birleştirip EKSİKSİZ, DOĞAL DİLLİ ve DOĞRULANABİLİR bir JSON kurgu planı kurmak.',
    ...(params.directorWritesCopy
      ? [
          'ÖNEMLİ NOT: Metin & Kanca Yazarı kapalı/devredilmiş durumda. TÜM sahne kancalarını, başlıklarını, alt başlıklarını ve çoklu extraFields alanlarını vurucu, merak uyandıran ve okunaklı Türkçeyle doğrudan SEN eksiksiz doldur.',
        ]
      : []),
    'KURALLAR:',
    '1. SADECE geçerli JSON nesnesi döndür. Markdown veya ekstra açıklama yazma.',
    '2. Yalnızca katalogda verilen type, templateId, field key, transition, transitionDirection, motionStyle, textAnimation, recommendedBgMotion, recommendedPaletteId ve recommendedSubtitlePreset değerlerini kullan.',
    '3. ŞABLON VE KATEGORİ USTALIĞI (240 ŞABLON):',
    '   - Her sahneye anlamıyla birebir örtüşen şablon seç (ör. alıntı için title#29, VS kıyaslama için title#13/#22 veya media#22/#38, belge/arşiv için title#21/#34 veya media#21, rehber/adım için title#15 veya media#14/#28/#29, önemli sayısal veri için stat#1..40, çoklu görsel kolajı için media#15..24/#31..40).',
    params.catalogTier === 'ultra'
      ? '   - Hızlı kurguda 1-20 arası standart şablonları tercih et; 21-40 şablonu seçersen tüm extraFields alanlarını mutlaka doldur. Aynı şablonu art arda tekrarlama.'
      : '   - Özellikle 21-40 arası çoklu alanlı pro/studio şablonların TÜM `extraFields` alanlarını kısa, net ve anlamlı Türkçe değerlerle doldur. Aynı şablonu art arda tekrarlama.',
    '   - `list` sahnelerinde konuya göre `style` ("numbered", "check", "comparison") seç. `stat` sahnelerinde gerçek veri yoksa abartma; yüzdesiz sayısal metriklerde `showBar: false` kullan.',
    '   - `cta` sahnesinde "Kanal Adınız" veya "@kanaladiniz" gibi boş şablon metinleri YAZMA; konuyla ilgili gerçekçi bir kapanış ve eylem çağrısı yaz.',
    '4. MEDYA YERLEŞİMİ VE KESİT KULLANIMI (ASLA FİLTRE/BOZMA YOK):',
    params.visualItems.length === 0
      ? '   - Yüklenen HİÇBİR görsel/video olmadığı için ASLA type:"media" sahnesi üretme! Tüm sahneler title, cards, list, stat ve cta olmalı.'
      : `   - Yüklenen TÜM ${params.visualItems.length} görsel/video dosyasını eksiksiz şekilde sahnelerdeki \`mediaSlots\` içine \`mediaId\` VE \`fileName\` ile yerleştir; hiçbir görsel/video dışarıda kalmasın ve HİÇBİR yuva boş bırakılmasın.`,
    params.virtualClips.length > 0
      ? '   - Kesit Çıkarıcı ajanının verdiği sanal video kesitlerindeki `startOffset` ve `duration` değerlerini birebir uygula (videoların bitim süresini aşma). Video içinde konuşma varsa ve dış ses yoksa `muteVideo: false`, dış ses konuşuyorsa `muteVideo: true` yap.'
      : '   - Uzun videolarda `startOffset` ile en vurucu ana atla; dış ses konuşuyorsa `muteVideo: true` yap.',
    '   - Ham kamera/telefon dosya adlarını ("IMG_1234", "VID_2025...", "Screenshot_...") ASLA sahne başlığı olarak yazma.',
    '   - Ekran görüntüsü/arayüz/yazı içeren veya hedef oranla ters yönelimli medyalarda `layout: "framed"`, `fit: "contain"` kullan; aynı yönelimli sinematik görsel/videolarda `layout: "fullscreen"`, `fit: "cover"` kullan (altyazı varsa `showCaption: false`).',
    '5. SÜRE, TEMPO VE KONUŞMA KESİM UYUMU:',
    '   - ASLA tüm sahnelere aynı sabit süreyi verme! İçeriğe ve role göre DİNAMİK süre (2-30 sn) ver.',
    '   - Ses dosyaları varsa toplam sahne süresi ses süresine eşit/çok yakın olsun ve sahne değişimleri konuşma cümle bitimlerine denk gelsin.',
    '6. GEÇİŞ, ANİMASYON, PALET, SES DALGASI, MÜZİK VE ALTYAZI:',
    '   - Sahnelerin ruhuna göre `transition`, `transitionDuration` (0.25-1.2 sn), `transitionDirection`, `motionStyle` ve `textAnimation` çeşitlendir.',
    '   - `recommendedPaletteId`, `recommendedBgMotion`, `recommendedShowWaveform`, `recommendedBgMusicVolume`, `recommendedBgMusicAutoDuck`, `recommendedSubtitlePreset`, `recommendedSubtitlePosition`, `recommendedSubtitleWordsPerLine`, `recommendedSubtitleFontSize` alanlarını eksiksiz ayarla.',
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
      "kicker": "Üst rozet",
      "duration": 2.8,
      "transition": "irisCircle",
      "transitionDuration": 0.55,
      "transitionDirection": "left",
      "motionStyle": "smooth|bouncy|elastic|sharp",
      "textAnimation": "normal|wordBounce|typewriter|maskSlide|expandFade",
      "extraFields": { "alanAnahtari": "Değer" },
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
    params.rulebook ? formatPromptRulebookForAgent(params.rulebook) : '',
    `HEDEF FORMAT: ${params.options.format} (${params.options.format === '9:16' ? 'Dikey Shorts/Reels' : 'Yatay YouTube'})`,
    `VİDEO TARZI: ${styleOption.label} — ${styleOption.promptHint}`,
    totalAudioSec > 0
      ? `HEDEF TOPLAM SÜRE (referans — aralara nefes boşluğu ve sessiz oynanış koyabilirsin): Yaklaşık ${Math.round(totalAudioSec * 10) / 10} saniye (${formatSecShort(totalAudioSec)})`
      : promptTargetSec !== null
        ? `HEDEF TOPLAM SÜRE (PROMPT İSTEĞİ): Yaklaşık ${promptTargetSec} saniye (${formatSecShort(promptTargetSec)})`
        : 'HEDEF TOPLAM SÜRE: İçeriğe ve çıkarılan video kesitlerine göre doğal ritimli toplam süre.',
    params.bgMusicName
      ? `ARKA PLAN MÜZİĞİ: "${params.bgMusicName}" yüklü (${totalAudioSec > 0 ? 'konuşma sesleri var, volume 0.18-0.28 ve autoDuck true önerilir' : 'konuşma yok, volume 0.42-0.60 seçilebilir'}).`
      : '',
    '',
    `KULLANICININ KURGU PROMPTU:\n${params.options.prompt.trim() || 'Yüklenen ses, kesit ve görsellere göre profesyonel, akıcı ve dikkat çekici bir Türkçe video kurgusu hazırla.'}`,
    '',
    buildTranscriptSummaryBlock(params.transcripts),
    '',
    buildVisualAssetsBlock(params.visualItems, params.options.mediaNotes, params.virtualClips),
    '',
    catalogBlock,
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, userPrompt };
}

function buildRepairPrompt(params: {
  draft: DirectorPlanRaw;
  qaReport: QAAuditReport;
  visualItems: MediaItem[];
  mediaNotes: DirectorGenerateOptions['mediaNotes'];
  virtualClips: VirtualVideoClip[];
  userPrompt: string;
  totalAudioSec: number;
  subtitleEndSec: number;
  ultraCompact?: boolean;
}): { systemInstruction: string; userPrompt: string } {
  const promptTargetSec =
    params.totalAudioSec === 0 ? parsePromptTargetTotalSec(params.userPrompt) : null;
  const criticalIssues = params.qaReport.issues.filter((it) => isIssueCriticalBlocking(it));
  const issuesToFix = criticalIssues.length > 0 ? criticalIssues : params.qaReport.issues;

  const draftScenes = Array.isArray(params.draft?.scenes) ? params.draft.scenes : [];
  const flaggedIndices = new Set<number>();
  for (const it of issuesToFix) {
    if (typeof it.sceneIndex === 'number' && it.sceneIndex >= 0 && it.sceneIndex < draftScenes.length) {
      flaggedIndices.add(it.sceneIndex);
    }
  }
  if (flaggedIndices.size === 0 && draftScenes.length > 0) {
    flaggedIndices.add(0);
    if (draftScenes.length > 1) flaggedIndices.add(draftScenes.length - 1);
  }

  const targetedScenes = Array.from(flaggedIndices)
    .sort((a, b) => a - b)
    .map((idx) => ({ sceneIndex: idx, scene: draftScenes[idx] }));

  const usedMultiSchemas: string[] = [];
  const seenSchemaKeys = new Set<string>();
  for (const item of targetedScenes) {
    const sc = item.scene;
    if (!sc || typeof sc !== 'object') continue;
    const t = sc.type as SceneType;
    const id =
      typeof sc.templateId === 'number'
        ? Math.round(sc.templateId)
        : Number.parseInt(String(sc.templateId ?? ''), 10);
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
    'Sen Wero Studio ANA KURGU YÖNETMENİ ajanısın (Cerrahi Düzeltme Modu).',
    'Kalite Kontrol YALNIZCA aşağıdaki kritik hataları bildirdi. Sağlıklı sahnelere dokunmadan SADECE belirtilen `sceneIndex` sahnelerini `scenePatches` içinde (ve gerekirse `audioPlacements` alanını) güncelle.',
    'SADECE geçerli JSON döndür: { "audioPlacements"?: [...], "scenePatches": [ { "sceneIndex": 0, ...güncellenmişSahne } ] }',
  ].join('\n');

  const userPrompt = [
    `KULLANICININ İSTEĞİ: ${params.userPrompt.trim() || 'Profesyonel kurgu'}`,
    params.totalAudioSec > 0
      ? `HEDEF TOPLAM SÜRE (SES): ${round3(params.totalAudioSec)} sn | ALTYAZI BİTİŞ: ${round3(params.subtitleEndSec)} sn`
      : promptTargetSec !== null
        ? `HEDEF TOPLAM SÜRE (PROMPT İSTEĞİ): ${promptTargetSec} sn`
        : '',
    '',
    `KRİTİK DENETİM MADDELERİ (Tur ${params.qaReport.round}):`,
    ...issuesToFix.map(
      (it, i) =>
        `${i + 1}. [${it.category}]${
          it.sceneIndex !== undefined ? ` Sahne ${it.sceneIndex + 1} (sceneIndex=${it.sceneIndex})` : ''
        }${it.timeRangeLabel ? ` (${it.timeRangeLabel})` : ''} ${it.message}${
          it.fixInstruction ? ` → ÇÖZÜM: ${it.fixInstruction}` : ''
        }`
    ),
    ...(usedMultiSchemas.length > 0
      ? ['', 'HATALI SAHNELERDEKİ ÇOKLU ŞABLON ANAHTARLARI:', ...usedMultiSchemas]
      : []),
    '',
    buildVisualAssetsBlock(params.visualItems, params.mediaNotes, params.virtualClips),
    '',
    `YALNIZCA BU HATALI SAHNELERİ GÜNCELLE (${draftScenes.length - targetedScenes.length} sağlıklı sahne korunacak):`,
    JSON.stringify(targetedScenes),
    Array.isArray(params.draft?.audioPlacements) && params.draft.audioPlacements.length > 0
      ? `\nMEVCUT SES YERLEŞİMLERİ:\n${JSON.stringify(params.draft.audioPlacements)}`
      : '',
    '',
    params.ultraCompact
      ? buildUltraCompactCatalogPromptBlock()
      : buildCompactCatalogPromptBlock(),
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, userPrompt };
}

async function extractStaticImageFrames(
  visualItems: MediaItem[],
  mediaNotes: DirectorGenerateOptions['mediaNotes']
): Promise<MultimodalFrame[]> {
  const imageItems = visualItems.filter((m) => m.kind === 'image').slice(0, 8);
  if (imageItems.length === 0) return [];
  const results = await Promise.all(
    imageItems.map(async (item): Promise<MultimodalFrame | null> => {
      const base64Jpeg = await renderImageUrlToJpegBase64(item.url, 360);
      if (!base64Jpeg) return null;
      const dispName = mediaNotes[item.id]?.displayName?.trim() || item.name;
      return {
        label: `[Görsel Önizleme: mediaId="${item.id}" | fileName="${dispName}"]`,
        base64Jpeg,
      };
    })
  );
  return results.filter((r): r is MultimodalFrame => Boolean(r));
}

function resolveEffectiveAgentConfigs(options: DirectorGenerateOptions): AgentConfigsMap {
  if (options.agentConfigs) {
    return {
      ...options.agentConfigs,
      director: {
        ...options.agentConfigs.director,
        enabled: true,
      },
    };
  }
  const fallback = buildDefaultAgentConfigs();
  if (options.groqApiKey?.trim()) {
    fallback.transcriber = {
      provider: 'groq',
      apiKey: options.groqApiKey.trim(),
      enabled: true,
    };
  }
  fallback.director = {
    provider: options.primaryProvider,
    apiKey:
      options.primaryProvider === 'groq'
        ? options.groqApiKey.trim()
        : options.geminiApiKey.trim(),
    enabled: true,
  };
  return fallback;
}

export async function runAIDirectorPipeline(
  mediaItems: MediaItem[],
  options: DirectorGenerateOptions
): Promise<DirectorPlanResult> {
  const configs = resolveEffectiveAgentConfigs(options);
  const legacyKeys = {
    groqApiKey: options.groqApiKey,
    geminiApiKey: options.geminiApiKey,
  };

  const transcriberEnabled = isAgentEnabled('transcriber', configs);
  const clipExtractorEnabled = isAgentEnabled('clipExtractor', configs);
  const designerEnabled = isAgentEnabled('designer', configs);
  const copywriterEnabled = isAgentEnabled('copywriter', configs);
  const qaInspectorEnabled = isAgentEnabled('qaInspector', configs);

  const audioItems = options.selectedAudioIds
    .map((id) => mediaItems.find((m) => m.id === id && m.kind === 'audio'))
    .filter((m): m is MediaItem => Boolean(m));

  const visualItems = options.selectedVisualIds
    .map((id) => mediaItems.find((m) => m.id === id && (m.kind === 'image' || m.kind === 'video')))
    .filter((m): m is MediaItem => Boolean(m));

  const videoItems = visualItems.filter((m) => m.kind === 'video');
  const imageItems = visualItems.filter((m) => m.kind === 'image');

  // Shared strict rulebook derived ONCE from the user prompt and distributed to ALL 6 agents
  const rulebook = buildPromptRulebook({
    prompt: options.prompt,
    format: options.format,
    videoStyle: options.videoStyle,
    mediaDisplayNames: [...audioItems, ...visualItems].map(
      (m) => options.mediaNotes[m.id]?.displayName?.trim() || m.name
    ),
  });

  const agentStatuses: Record<AgentId, AgentRunStatus> = {
    transcriber:
      audioItems.length === 0 ? 'skipped' : transcriberEnabled ? 'waiting' : 'delegated',
    clipExtractor:
      visualItems.length === 0 ? 'skipped' : clipExtractorEnabled ? 'waiting' : 'delegated',
    designer: designerEnabled ? 'waiting' : 'delegated',
    qaInspector: qaInspectorEnabled ? 'waiting' : 'delegated',
    copywriter: copywriterEnabled ? 'waiting' : 'delegated',
    director: 'waiting',
  };

  const agentNotes: Partial<Record<AgentId, string>> = {};
  const handoffNotes: string[] = [];
  const agentsSummary: Partial<Record<AgentId, string>> = {};

  const pushHandoffNote = (note: string | undefined) => {
    const clean = note?.trim();
    if (!clean) return;
    if (!handoffNotes.includes(clean)) {
      handoffNotes.push(clean);
    }
  };

  if (audioItems.length > 0 && !transcriberEnabled) {
    const msg = 'Kapalı — mevcut ses/altyazı verisiyle devam edildi.';
    agentNotes.transcriber = msg;
    pushHandoffNote(`Ses Çözümleyici: ${msg}`);
  }
  if (visualItems.length > 0 && !clipExtractorEnabled) {
    const msg = 'Kapalı — medya etiketleme Ana Yönetmene devredildi.';
    agentNotes.clipExtractor = msg;
    pushHandoffNote(`Kesit & Etiketleyici: ${msg}`);
  }
  if (!designerEnabled) {
    const msg = 'Kapalı — zaman çizelgesi planını Ana Yönetmen doğrudan kuracak.';
    agentNotes.designer = msg;
    pushHandoffNote(`Kurgu Tasarımcısı: ${msg}`);
  }
  if (!copywriterEnabled) {
    const msg = 'Kapalı — başlık ve yazılar Ana Yönetmen/Tasarımcıdan korunacak.';
    agentNotes.copywriter = msg;
    pushHandoffNote(`Metin & Kanca Yazarı: ${msg}`);
  }
  if (!qaInspectorEnabled) {
    const msg = 'Kapalı — kurgu bitince doğrudan stüdyoda açılacak.';
    agentNotes.qaInspector = msg;
    pushHandoffNote(`Kalite Kontrol: ${msg}`);
  }

  const pipelineStartMs = Date.now();
  const session: AgentSessionContext = createAgentSessionContext();

  let finishEarlyRequested = false;
  let resolveFinishEarly: (() => void) | null = null;
  const finishEarlyPromise = new Promise<'FINISH_EARLY'>((resolve) => {
    resolveFinishEarly = () => resolve('FINISH_EARLY');
  });
  options.onRegisterFinishEarly?.(() => {
    if (!finishEarlyRequested) {
      finishEarlyRequested = true;
      resolveFinishEarly?.();
    }
  });

  const emit = (
    patch: Omit<
      Parameters<NonNullable<DirectorGenerateOptions['onProgress']>>[0],
      'agentStatuses' | 'agentNotes' | 'handoffNotes' | 'elapsedSec'
    >
  ) => {
    options.onProgress?.({
      ...patch,
      elapsedSec: Math.max(0, Math.round((Date.now() - pipelineStartMs) / 1000)),
      agentStatuses: { ...agentStatuses },
      agentNotes: { ...agentNotes },
      handoffNotes: [...handoffNotes],
    });
  };

  // Pre-validate ONLY Ana Kurgu Yönetmeni (mandatory center agent); disabled/optional agents never block start
  const directorPool = buildAgentCredentialPool(
    'director',
    configs,
    options.allowFallback,
    legacyKeys
  );
  const directorCred = directorPool[0] ?? null;
  if (!directorCred) {
    throw new Error(
      'Ana Kurgu Yönetmeni Ajan — Kurgu oluşturmak için AI Ayarları bölümünden ücretsiz Gemini veya Groq API anahtarı girin.'
    );
  }

  const bgMusicItem = options.bgMusicMediaId
    ? mediaItems.find((m) => m.id === options.bgMusicMediaId)
    : undefined;

  // ===== STEP 1: Ses Çözümleyici Ajan (Groq Whisper — optional/toggleable) =====
  let transcripts: AudioTranscriptEntry[] = [];
  let speechClips: SpeechClip[] = [];
  let allSubtitles: SubtitleSegment[] = [];

  if (audioItems.length > 0 && transcriberEnabled) {
    agentStatuses.transcriber = 'active';
    emit({
      phase: 'transcribing',
      activeAgent: 'transcriber',
      message: `Ses Çözümleyici çalışıyor (0/${audioItems.length})...`,
      detail: 'Kelime kelime zaman damgalı Türkçe çözümleme başlatılıyor',
      percent: 6,
    });

    try {
      const trRes = await runTranscriberAgent({
        audioItems,
        mediaNotes: options.mediaNotes,
        configs,
        allowFallback: options.allowFallback,
        legacyKeys,
        format: options.format,
        rulebook,
        existingSubtitles: options.existingSubtitles,
        cachedTranscripts: options.cachedTranscripts,
        session,
        signal: options.signal,
        onItemProgress: ({ index, total, detail, fraction }) => {
          emit({
            phase: 'transcribing',
            activeAgent: 'transcriber',
            message: `Ses Çözümleyici (${index}/${total} ses çözümleniyor)`,
            detail,
            currentIndex: index,
            totalCount: total,
            percent: Math.round(6 + fraction * 18),
          });
        },
      });
      transcripts = trRes.transcripts;
      speechClips = trRes.speechClips;
      allSubtitles = trRes.allSubtitles;
      agentsSummary.transcriber = trRes.summaryText;

      if (trRes.skipped) {
        agentStatuses.transcriber = 'skipped';
        if (trRes.note) {
          agentNotes.transcriber = trRes.note;
          pushHandoffNote(`Ses Çözümleyici: ${trRes.note}`);
        }
      } else {
        agentStatuses.transcriber = 'done';
        if (trRes.note) {
          agentNotes.transcriber = trRes.note;
          pushHandoffNote(`Ses Çözümleyici: ${trRes.note}`);
        }
      }
      options.audioBuffersReadyCallback?.();
    } catch (err) {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      // Last-resort safety net so transcription never cancels user edit
      agentStatuses.transcriber = 'skipped';
      const msg = 'Ses çözümleme atlandı; mevcut ses dosyaları korundu.';
      agentNotes.transcriber = msg;
      pushHandoffNote(`Ses Çözümleyici: ${msg}`);
      agentsSummary.transcriber = msg;
    }
  } else if (audioItems.length > 0 && !transcriberEnabled) {
    // Keep uploaded audio clips on the timeline + preserve any existing subtitle data
    let cursor = 0;
    for (const item of audioItems) {
      throwIfAborted(options.signal);
      const meta = options.mediaNotes[item.id];
      const dispName = meta?.displayName?.trim() || item.name;
      const durationSec = round3(await resolveAudioDurationSafe(item));
      speechClips.push({
        id: createId('clip'),
        mediaId: item.id,
        name: dispName,
        timelineStartSec: round3(cursor),
        sourceStartSec: 0,
        durationSec,
        sourceDurationSec: durationSec,
        volume: 1,
        muted: false,
      });
      cursor = round3(cursor + durationSec);
    }
    allSubtitles = options.existingSubtitles ?? [];
    agentsSummary.transcriber = `Kapalı — ${speechClips.length} ses (${round3(cursor)} sn) ve mevcut altyazılar korundu.`;
    options.audioBuffersReadyCallback?.();
  } else {
    allSubtitles = options.existingSubtitles ?? [];
    agentsSummary.transcriber = 'Ses dosyası eklenmedi (atlandı).';
  }

  if (bgMusicItem) {
    try {
      await decodeMediaToAudioBuffer(bgMusicItem.id, bgMusicItem.url);
      options.audioBuffersReadyCallback?.();
    } catch {
      // Non-fatal
    }
  }

  // ===== STEP 2: Kesit Çıkarıcı & Görsel Etiketleyici Ajan (ONE-PASS analysis for videos & images) =====
  throwIfAborted(options.signal);
  let virtualClips: VirtualVideoClip[] = [];
  let contentCards: MediaContentCard[] = [];

  if (visualItems.length > 0 && clipExtractorEnabled) {
    agentStatuses.clipExtractor = 'active';
    emit({
      phase: 'clip_extracting',
      activeAgent: 'clipExtractor',
      message: `Kesit & Görsel Etiketleyici çalışıyor`,
      detail: `${videoItems.length} video + ${imageItems.length} görsel bir kez analiz edilip etiketleniyor`,
      percent: 24,
    });

    try {
      const clipRes = await runClipExtractorAgent({
        videoItems,
        imageItems,
        mediaNotes: options.mediaNotes,
        userPrompt: options.prompt,
        videoStyle: options.videoStyle,
        transcripts,
        rulebook,
        configs,
        allowFallback: options.allowFallback,
        legacyKeys,
        session,
        signal: options.signal,
        onVideoProgress: ({ index, total, detail, fraction }) => {
          emit({
            phase: 'clip_extracting',
            activeAgent: 'clipExtractor',
            message: `Kesit & Görsel Etiketleyici (${Math.min(index, total)}/${total})`,
            detail,
            currentIndex: index,
            totalCount: total,
            percent: Math.round(24 + fraction * 18),
          });
        },
      });
      virtualClips = clipRes.virtualClips;
      contentCards = clipRes.contentCards;
      agentsSummary.clipExtractor = clipRes.summaryText;
      agentStatuses.clipExtractor = clipRes.delegatedToDirector ? 'delegated' : 'done';
      if (clipRes.note) {
        agentNotes.clipExtractor = clipRes.note;
        pushHandoffNote(`Kesit & Etiketleyici: ${clipRes.note}`);
      }
    } catch {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      agentStatuses.clipExtractor = 'delegated';
      const msg = 'Hata sonrası medya analizi Ana Kurgu Yönetmenine devredildi.';
      agentNotes.clipExtractor = msg;
      pushHandoffNote(`Kesit & Etiketleyici: ${msg}`);
      agentsSummary.clipExtractor = msg;
    }
  } else if (visualItems.length > 0 && !clipExtractorEnabled) {
    agentsSummary.clipExtractor = `Kapalı — ${visualItems.length} medya Ana Yönetmene devredildi.`;
  } else {
    agentsSummary.clipExtractor = 'Video veya görsel eklenmedi (atlandı).';
  }

  // ===== STEP 3 & 4: Kurgu Tasarımcısı (Designer) ⇄ Kalite Kontrol & Senkron Döngüsü =====
  throwIfAborted(options.signal);
  let parsedRaw: DirectorPlanRaw | null = null;
  let providerUsed: DirectorProvider = directorCred.provider;
  let modelUsed = '';
  let designerPlanSummary: string | undefined;
  let qaReport: QAAuditReport | undefined;
  let qaRoundsUsed = 0;
  let repairPassUsed = false;

  const computeAudioEndFromPlan = (rawPlan: DirectorPlanRaw | null): number => {
    const placements = Array.isArray(rawPlan?.audioPlacements) ? rawPlan!.audioPlacements! : [];
    if (placements.length > 0 && speechClips.length > 0) {
      let maxEnd = 0;
      for (const p of placements) {
        const clip = speechClips.find(
          (c) => (p.clipId && c.id === p.clipId) || (p.mediaId && c.mediaId === p.mediaId)
        );
        if (clip && Number.isFinite(Number(p.timelineStartSec))) {
          maxEnd = Math.max(maxEnd, Number(p.timelineStartSec) + clip.durationSec);
        }
      }
      if (maxEnd > 0) return round3(maxEnd);
    }
    if (speechClips.length > 0) {
      return round3(
        Math.max(...speechClips.map((c) => c.timelineStartSec + c.durationSec))
      );
    }
    return 0;
  };

  const designerAndQaStartMs = Date.now();

  if (designerEnabled) {
    agentStatuses.designer = 'active';
    emit({
      phase: 'designing',
      activeAgent: 'designer',
      message: 'Kurgu Tasarımcısı zaman çizelgesini planlıyor',
      detail: `${contentCards.length} içerik kartı · ${speechClips.length} ses · konu senkronu ve doğal nefes boşlukları kuruluyor`,
      percent: 45,
    });

    try {
      const designRes = await runDesignerAgent({
        contentCards,
        visualItems,
        transcripts,
        speechClips,
        mediaNotes: options.mediaNotes,
        userPrompt: options.prompt,
        videoStyle: options.videoStyle,
        format: options.format,
        bgMusicName: bgMusicItem?.name,
        rulebook,
        catalogTier: directorCred.provider === 'groq' ? 'compact' : 'full',
        configs,
        allowFallback: options.allowFallback,
        legacyKeys,
        session,
        signal: options.signal,
      });
      parsedRaw = designRes.plan;
      providerUsed = designRes.providerUsed;
      modelUsed = designRes.modelUsed;
      designerPlanSummary = designRes.summaryText;
      agentsSummary.designer = designRes.summaryText;
      agentStatuses.designer = 'done';
      if (designRes.borrowedNote) {
        agentNotes.designer = designRes.borrowedNote;
        pushHandoffNote(`Kurgu Tasarımcısı: ${designRes.borrowedNote}`);
      }
    } catch {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      agentStatuses.designer = 'delegated';
      const msg = 'Uygun yedek anahtar çalışmadı; planlama Ana Yönetmene devredildi.';
      agentNotes.designer = msg;
      pushHandoffNote(`Kurgu Tasarımcısı: ${msg}`);
      agentsSummary.designer = msg;
    }
  }

  // Fallback to Ana Kurgu Yönetmeni LLM ONLY when Designer was disabled or delegated
  if (!parsedRaw) {
    throwIfAborted(options.signal);
    agentStatuses.director = 'active';
    emit({
      phase: 'planning',
      activeAgent: 'director',
      message: 'Ana Kurgu Yönetmeni kurguyu planlıyor',
      detail: `${transcripts.length} konuşma · ${virtualClips.length} kesit · ${visualItems.length} medya birleştiriliyor`,
      percent: 50,
    });

    const staticImageFrames =
      directorPool.some((c) => c.provider === 'gemini') && contentCards.length === 0
        ? await extractStaticImageFrames(visualItems, options.mediaNotes)
        : [];

    const fullDirectorPrompts = buildDirectorPrompt({
      options,
      transcripts,
      visualItems,
      virtualClips,
      catalogTier: directorCred.provider === 'groq' ? 'compact' : 'full',
      bgMusicName: bgMusicItem?.name,
      directorWritesCopy: !copywriterEnabled,
      rulebook,
    });
    const compactDirectorPrompts = buildDirectorPrompt({
      options,
      transcripts,
      visualItems,
      virtualClips,
      catalogTier: 'ultra',
      bgMusicName: bgMusicItem?.name,
      directorWritesCopy: !copywriterEnabled,
      rulebook,
    });

    try {
      const dirRes = await invokeAgentLLM({
        agentId: 'director',
        configs,
        allowFallback: options.allowFallback,
        legacyKeys,
        systemInstruction: fullDirectorPrompts.systemInstruction,
        userPrompt: fullDirectorPrompts.userPrompt,
        compactUserPrompt: compactDirectorPrompts.userPrompt,
        frames: staticImageFrames,
        frameIntro:
          'Aşağıda yüklenen görsel önizlemeleri verilmiştir. Her görseli içeriğine uygun sahneye yerleştir, UI/ekran görüntülerini kesme (fit: "contain").',
        temperature: 0.45,
        session,
        signal: options.signal,
      });
      providerUsed = dirRes.providerUsed;
      modelUsed = dirRes.modelUsed;
      parsedRaw = extractJsonObjectFromText(dirRes.text);
      if (dirRes.borrowedNote) {
        agentNotes.director = dirRes.borrowedNote;
        pushHandoffNote(`Ana Yönetmen: ${dirRes.borrowedNote}`);
      }
      agentsSummary.director = `${Array.isArray(parsedRaw.scenes) ? parsedRaw.scenes.length : 0} sahneli plan kuruldu`;
      agentStatuses.director = 'done';
    } catch (err) {
      agentStatuses.director = 'error';
      throw err;
    }
  }

  // Automatic zero-cost minor polish before QA so trivial transition/template repeats never burn an LLM round
  if (parsedRaw) {
    parsedRaw = applyMinorInPlacePolishes(parsedRaw, rulebook).draft;
  }

  // Helper to run an async QA / repair step while allowing instant "Mevcut En İyi Planla Bitir" or 3-min phase cap
  const runCancellableQAStep = async <T>(
    runTask: (stepSignal: AbortSignal) => Promise<T>,
    remainingMs: number
  ): Promise<{ status: 'ok'; value: T } | { status: 'early'; reason: 'user' | 'timeout' }> => {
    if (finishEarlyRequested) return { status: 'early', reason: 'user' };
    if (remainingMs <= 1500) return { status: 'early', reason: 'timeout' };

    const stepController = new AbortController();
    const onParentAbort = () => stepController.abort();
    options.signal?.addEventListener('abort', onParentAbort, { once: true });

    let phaseTimer: ReturnType<typeof setTimeout> | null = null;
    const stepRace = Promise.race<
      { status: 'ok'; value: T } | { status: 'early'; reason: 'user' | 'timeout' }
    >([
      runTask(stepController.signal).then((value) => ({ status: 'ok' as const, value })),
      finishEarlyPromise.then(() => {
        stepController.abort();
        return { status: 'early' as const, reason: 'user' as const };
      }),
      new Promise<{ status: 'early'; reason: 'timeout' }>((resolve) => {
        phaseTimer = globalThis.setTimeout(() => {
          stepController.abort();
          resolve({ status: 'early', reason: 'timeout' });
        }, remainingMs);
      }),
    ]);

    try {
      return await stepRace;
    } finally {
      if (phaseTimer !== null) globalThis.clearTimeout(phaseTimer);
      options.signal?.removeEventListener('abort', onParentAbort);
    }
  };

  // Best-plan snapshot maintained throughout QA (starts with initial Designer/Director plan)
  let bestSnapshot: {
    plan: DirectorPlanRaw;
    score: number;
    criticalCount: number;
    qaReport?: QAAuditReport;
    scoredOnce: boolean;
  } | null = parsedRaw
    ? {
        plan: parsedRaw,
        score: 0,
        criticalCount: Number.POSITIVE_INFINITY,
        qaReport: undefined,
        scoredOnce: false,
      }
    : null;

  // ===== STEP 4: Kalite Kontrol ⇄ Designer Plan Denetim Döngüsü (max 2 tur, akıllı koruma, 3 dk tavan) =====
  if (qaInspectorEnabled && parsedRaw) {
    let previousCriticalSignature = '';

    for (let round = 1; round <= MAX_QA_REPAIR_ROUNDS + 1; round++) {
      throwIfAborted(options.signal);
      const remainingPhaseMs = QA_PHASE_TIMEOUT_MS - (Date.now() - designerAndQaStartMs);
      if (finishEarlyRequested) {
        pushHandoffNote('Kullanıcı isteğiyle mevcut en iyi planla yönetmen aşamasına geçildi.');
        break;
      }
      if (remainingPhaseMs <= 1500) {
        pushHandoffNote('Tasarım ve denetim süre sınırına (3 dk) ulaşıldı; mevcut en iyi plan seçildi.');
        agentStatuses.qaInspector = 'done';
        break;
      }

      qaRoundsUsed = round;
      const plannedAudioEndSec = computeAudioEndFromPlan(parsedRaw);
      const previewPlaced = applyDesignerAudioPlacements(
        speechClips,
        allSubtitles,
        parsedRaw.audioPlacements
      );
      const previewSubEndSec =
        previewPlaced.subtitles.length > 0
          ? previewPlaced.subtitles[previewPlaced.subtitles.length - 1].endSec
          : 0;

      agentStatuses.qaInspector = 'active';
      const qaPercent = Math.min(76, 60 + (round - 1) * 7);
      emit({
        phase: 'qa_checking',
        activeAgent: 'qaInspector',
        qaRound: round,
        maxQaRounds: MAX_QA_REPAIR_ROUNDS,
        criticalIssueCount: bestSnapshot?.scoredOnce ? bestSnapshot.criticalCount : undefined,
        bestPlanScore: bestSnapshot?.scoredOnce ? bestSnapshot.score : undefined,
        canFinishEarly: Boolean(bestSnapshot),
        message:
          round === 1
            ? 'Kalite Kontrol planı denetliyor'
            : `Kalite Kontrol revize planı inceliyor (Tur ${Math.min(round - 1, MAX_QA_REPAIR_ROUNDS)}/${MAX_QA_REPAIR_ROUNDS})`,
        detail: 'Kritik konu uyumu, 0:00 yığılması, boş sahne ve altyazı senkronu kontrol ediliyor',
        percent: qaPercent,
      });

      const qaStepRes = await runCancellableQAStep(
        (stepSignal) =>
          runQAInspectorAgent({
            draft: parsedRaw!,
            visualItems,
            mediaNotes: options.mediaNotes,
            totalAudioSec: plannedAudioEndSec,
            subtitleEndSec: previewSubEndSec,
            virtualClips,
            transcripts,
            contentCards,
            speechClips,
            subtitles: previewPlaced.subtitles,
            format: options.format,
            rulebook,
            userPrompt: options.prompt,
            round,
            configs,
            allowFallback: options.allowFallback,
            legacyKeys,
            session,
            signal: stepSignal,
          }),
        remainingPhaseMs
      );

      if (qaStepRes.status === 'early') {
        if (options.signal?.aborted) throw new Error('İşlem iptal edildi.');
        agentStatuses.qaInspector = 'done';
        pushHandoffNote(
          qaStepRes.reason === 'user'
            ? 'Kullanıcı isteğiyle mevcut en iyi planla devam edildi.'
            : 'Denetim süre sınırına (3 dk) ulaşıldı; mevcut en iyi plan seçildi.'
        );
        break;
      }

      const qaRes = qaStepRes.value;
      const currReport = qaRes.report;
      const currCritCount =
        currReport.criticalCount ??
        currReport.issues.filter((it) => isIssueCriticalBlocking(it)).length;
      const currScore = currReport.qualityScore ?? scoreDirectorPlan({ raw: parsedRaw, issues: currReport.issues }).qualityScore;

      if (qaRes.borrowedNote) {
        agentNotes.qaInspector = qaRes.borrowedNote;
        pushHandoffNote(`Kalite Kontrol: ${qaRes.borrowedNote}`);
      } else if (qaRes.delegatedNote) {
        agentNotes.qaInspector = qaRes.delegatedNote;
        pushHandoffNote(`Kalite Kontrol: ${qaRes.delegatedNote}`);
      }

      // Compare against Best Plan Snapshot & roll back if revision degraded quality!
      const isBetterThanBest =
        !bestSnapshot ||
        !bestSnapshot.scoredOnce ||
        currCritCount < bestSnapshot.criticalCount ||
        (currCritCount === bestSnapshot.criticalCount && currScore >= bestSnapshot.score);

      if (isBetterThanBest) {
        bestSnapshot = {
          plan: parsedRaw,
          score: currScore,
          criticalCount: currCritCount,
          qaReport: currReport,
          scoredOnce: true,
        };
        qaReport = currReport;
      } else if (bestSnapshot) {
        parsedRaw = bestSnapshot.plan;
        qaReport = bestSnapshot.qaReport ?? currReport;
        pushHandoffNote(
          `Kalite skoru artmadığı için önceki en iyi plan (${bestSnapshot.score} puan, ${bestSnapshot.criticalCount} kritik) korundu.`
        );
        agentStatuses.qaInspector = 'done';
        agentsSummary.qaInspector = `En iyi plan korundu (${bestSnapshot.score} puan)`;
        break;
      }

      agentStatuses.qaInspector = qaRes.delegatedNote ? 'delegated' : 'done';
      agentsSummary.qaInspector = currReport.passed
        ? `Plan onaylandı (${round}. tur · ${currScore} puan)`
        : `${currCritCount} kritik hata bulundu (${currScore} puan)`;

      // Exit immediately when ZERO critical issues remain (minor notes never block!) or after max repair rounds
      if (currReport.passed || currCritCount === 0 || round > MAX_QA_REPAIR_ROUNDS) {
        break;
      }

      // Repeat-error circuit breaker: if the exact same critical issue repeats consecutively,
      // stop asking LLMs and repair deterministically in-place.
      const criticalIssues = currReport.issues.filter((it) => isIssueCriticalBlocking(it));
      const currSignature = criticalIssues
        .map((it) => `${it.category}:${it.sceneIndex ?? 'g'}:${it.message.slice(0, 42)}`)
        .sort()
        .join('|');

      if (previousCriticalSignature && currSignature === previousCriticalSignature) {
        const autoRepaired = applyDeterministicCriticalRepairs({
          raw: bestSnapshot!.plan,
          visualItems,
          mediaNotes: options.mediaNotes,
          speechClips,
          virtualClips,
          rulebook,
          userPrompt: options.prompt,
        });
        parsedRaw = autoRepaired.draft;
        repairPassUsed = true;
        const postIssues = auditAssembledProjectPlan({
          raw: parsedRaw,
          visualItems,
          mediaNotes: options.mediaNotes,
          totalAudioSec: computeAudioEndFromPlan(parsedRaw),
          subtitleEndSec: previewSubEndSec,
          virtualClips,
          contentCards,
          speechClips,
          subtitles: previewPlaced.subtitles,
          format: options.format,
          rulebook,
          allowSilentGaps: true,
          userPrompt: options.prompt,
        });
        const postScored = scoreDirectorPlan({ raw: parsedRaw, issues: postIssues });
        const postPassed = postScored.criticalCount === 0;
        const postReport: QAAuditReport = {
          passed: postPassed,
          statusLabel: postPassed ? 'Geçti' : 'Düzeltme Gerekli',
          round,
          criticalCount: postScored.criticalCount,
          minorCount: postScored.minorCount,
          qualityScore: postScored.qualityScore,
          summary: postPassed
            ? 'Tekrarlanan hata otomatik akıllı onarımla giderildi.'
            : `${postScored.criticalCount} kritik madde otomatik onarım sonrası azaltıldı.`,
          issues: postIssues,
        };
        bestSnapshot = {
          plan: parsedRaw,
          score: postScored.qualityScore,
          criticalCount: postScored.criticalCount,
          qaReport: postReport,
          scoredOnce: true,
        };
        qaReport = postReport;
        pushHandoffNote('Tekrarlanan kritik hata için otomatik akıllı onarım uygulandı.');
        break;
      }
      previousCriticalSignature = currSignature;

      // Check phase cap & early finish before dispatching repair
      const remainingBeforeRepairMs = QA_PHASE_TIMEOUT_MS - (Date.now() - designerAndQaStartMs);
      if (finishEarlyRequested) {
        pushHandoffNote('Kullanıcı isteğiyle mevcut en iyi planla devam edildi.');
        break;
      }
      if (remainingBeforeRepairMs <= 1500) {
        pushHandoffNote('Tasarım ve denetim süre sınırına (3 dk) ulaşıldı; mevcut en iyi plan seçildi.');
        break;
      }

      // Send ONLY critical issues to Designer (or Director fallback) for surgical scene patching
      throwIfAborted(options.signal);
      const fixWithDesigner = designerEnabled && agentStatuses.designer !== 'delegated';
      const fixerAgent: AgentId = fixWithDesigner ? 'designer' : 'director';
      agentStatuses[fixerAgent] = 'active';
      emit({
        phase: 'repairing',
        activeAgent: fixerAgent,
        qaRound: round,
        maxQaRounds: MAX_QA_REPAIR_ROUNDS,
        criticalIssueCount: currCritCount,
        minorIssueCount: currReport.minorCount ?? 0,
        bestPlanScore: bestSnapshot?.score,
        canFinishEarly: true,
        message: fixWithDesigner
          ? `Tasarımcı hatalı sahneleri düzeltiyor (Tur ${round}/${MAX_QA_REPAIR_ROUNDS})`
          : `Yönetmen hatalı sahneleri düzeltiyor (Tur ${round}/${MAX_QA_REPAIR_ROUNDS})`,
        detail: `${currCritCount} kritik hata yerinde yamalanıyor — sağlıklı sahneler korunuyor`,
        percent: Math.min(80, qaPercent + 4),
      });

      try {
        const repairStepRes = await runCancellableQAStep(
          async (stepSignal) => {
            if (fixWithDesigner) {
              const revRes = await runDesignerAgent({
                contentCards,
                visualItems,
                transcripts,
                speechClips,
                mediaNotes: options.mediaNotes,
                userPrompt: options.prompt,
                videoStyle: options.videoStyle,
                format: options.format,
                bgMusicName: bgMusicItem?.name,
                rulebook,
                previousPlan: parsedRaw!,
                qaFeedback: currReport,
                catalogTier: providerUsed === 'groq' ? 'ultra' : 'compact',
                configs,
                allowFallback: options.allowFallback,
                legacyKeys,
                session,
                signal: stepSignal,
              });
              return { plan: revRes.plan, summaryText: revRes.summaryText };
            } else {
              const repairPrompts = buildRepairPrompt({
                draft: parsedRaw!,
                qaReport: currReport,
                visualItems,
                mediaNotes: options.mediaNotes,
                virtualClips,
                userPrompt: options.prompt,
                totalAudioSec: plannedAudioEndSec,
                subtitleEndSec: previewSubEndSec,
                ultraCompact: providerUsed === 'groq',
              });
              const repairedRes = await invokeAgentLLM({
                agentId: 'director',
                configs,
                allowFallback: options.allowFallback,
                legacyKeys,
                systemInstruction: repairPrompts.systemInstruction,
                userPrompt: repairPrompts.userPrompt,
                compactUserPrompt: repairPrompts.userPrompt,
                temperature: 0.25,
                session,
                signal: stepSignal,
              });
              const patchCandidate = extractJsonObjectFromText(
                repairedRes.text
              ) as DirectorDesignerPatchRaw;
              const { merged } = mergeDesignerScenePatches(parsedRaw!, patchCandidate);
              return { plan: merged, summaryText: undefined };
            }
          },
          remainingBeforeRepairMs
        );

        if (repairStepRes.status === 'early') {
          if (options.signal?.aborted) throw new Error('İşlem iptal edildi.');
          agentStatuses[fixerAgent] = 'done';
          pushHandoffNote(
            repairStepRes.reason === 'user'
              ? 'Kullanıcı isteğiyle mevcut en iyi planla devam edildi.'
              : 'Denetim süre sınırına (3 dk) ulaşıldı; mevcut en iyi plan seçildi.'
          );
          break;
        }

        const nextCandidate = applyMinorInPlacePolishes(repairStepRes.value.plan, rulebook).draft;
        if (Array.isArray(nextCandidate.scenes) && nextCandidate.scenes.length > 0) {
          parsedRaw = nextCandidate;
          if (repairStepRes.value.summaryText) {
            designerPlanSummary = repairStepRes.value.summaryText;
          }
          repairPassUsed = true;
        }
        agentStatuses[fixerAgent] = 'done';
      } catch {
        if (options.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        agentStatuses[fixerAgent] = 'done';
        break;
      }
    }

    // Always restore best-scoring plan & apply final deterministic critical safety net if needed
    if (bestSnapshot) {
      parsedRaw = bestSnapshot.plan;
      qaReport = bestSnapshot.qaReport ?? qaReport;
      if (bestSnapshot.criticalCount > 0 && parsedRaw) {
        const safetyFixed = applyDeterministicCriticalRepairs({
          raw: parsedRaw,
          visualItems,
          mediaNotes: options.mediaNotes,
          speechClips,
          virtualClips,
          rulebook,
          userPrompt: options.prompt,
        });
        parsedRaw = safetyFixed.draft;
        if (safetyFixed.fixesApplied.length > 0) {
          repairPassUsed = true;
        }
      }
    }
  } else {
    agentsSummary.qaInspector = 'Kapalı — doğrudan stüdyoda açılacak.';
  }

  // ===== STEP 5: Metin & Kanca Yazarı Ajan (polishes copy WITHOUT altering plan order/durations/media) =====
  throwIfAborted(options.signal);
  if (copywriterEnabled && parsedRaw) {
    agentStatuses.copywriter = 'active';
    emit({
      phase: 'copywriting',
      activeAgent: 'copywriter',
      message: 'Metin & Kanca Yazarı başlık ve alanları güçlendiriyor',
      detail: 'Onaylanan sahne sırası, süre ve medya eşleşmesi korunarak metinler parlatılıyor',
      percent: 84,
    });

    try {
      const copyRes = await runCopywriterAgent({
        draft: parsedRaw,
        format: options.format,
        videoStyle: options.videoStyle,
        userPrompt: options.prompt,
        transcripts,
        virtualClips,
        rulebook,
        configs,
        allowFallback: options.allowFallback,
        legacyKeys,
        session,
        signal: options.signal,
      });
      // Faithfully lock Designer's approved scene order, durations, transitions, templates, media slots, and audio placements
      const approvedScenes = Array.isArray(parsedRaw.scenes) ? parsedRaw.scenes : [];
      const polishedScenes = Array.isArray(copyRes.draft.scenes) ? copyRes.draft.scenes : [];
      const lockedScenes = approvedScenes.map((orig, idx) => {
        const pol = polishedScenes[idx];
        if (!pol) return orig;
        return {
          ...pol,
          type: orig.type,
          templateId: orig.templateId,
          duration: orig.duration,
          transition: orig.transition,
          transitionDuration: orig.transitionDuration,
          transitionDirection: orig.transitionDirection,
          motionStyle: orig.motionStyle,
          textAnimation: orig.textAnimation,
          mediaSlots: orig.mediaSlots,
          topicTag: orig.topicTag,
          speechMatch: orig.speechMatch,
          isSilentGameplay: orig.isSilentGameplay,
          layout: orig.layout,
          fit: orig.fit,
          showCaption: orig.showCaption,
        };
      });
      parsedRaw = {
        ...parsedRaw,
        summary: copyRes.draft.summary || parsedRaw.summary,
        scenes: lockedScenes,
        audioPlacements: parsedRaw.audioPlacements,
        targetTotalDurationSec: parsedRaw.targetTotalDurationSec,
      };
      agentsSummary.copywriter = copyRes.summaryText;
      agentStatuses.copywriter = 'done';
      if (copyRes.borrowedNote) {
        agentNotes.copywriter = copyRes.borrowedNote;
        pushHandoffNote(`Metin & Kanca Yazarı: ${copyRes.borrowedNote}`);
      }
    } catch {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      agentStatuses.copywriter = 'delegated';
      const msg =
        'Uygun yedek anahtar çalışmadı; başlık ve yazılar plandan korundu.';
      agentNotes.copywriter = msg;
      pushHandoffNote(`Metin & Kanca Yazarı: ${msg}`);
      agentsSummary.copywriter = 'Onaylı plandaki metinler korundu.';
    }
  } else {
    agentsSummary.copywriter = 'Kapalı — onaylı plandaki metinler korundu.';
  }

  // Final deterministic safety sweep for explicit forbidden words (never alters media/timing)
  const swept = enforceRulebookOnDraft(parsedRaw, rulebook);
  parsedRaw = swept.draft;
  if (swept.strippedCount > 0) {
    pushHandoffNote(`Prompt kuralı uygulandı: ${swept.strippedCount} yasaklı ifade temizlendi.`);
  }

  // ===== STEP 6: Ana Kurgu Yönetmeni Faithful Execution & Drift-Proof Subtitle Lock =====
  throwIfAborted(options.signal);
  agentStatuses.director = 'active';
  emit({
    phase: 'validating',
    activeAgent: 'director',
    message: 'Ana Kurgu Yönetmeni onaylı planı projeye uyguluyor',
    detail: 'Ses yerleşimi, kelime kelime altyazı kilidi, kesit sınırları ve sahneler sabitleniyor',
    percent: 94,
  });

  const placementResult = applyDesignerAudioPlacements(
    speechClips,
    allSubtitles,
    parsedRaw.audioPlacements
  );

  const result = validateAndBuildDirectorPlan({
    raw: parsedRaw,
    format: options.format,
    visualItems,
    mediaNotes: options.mediaNotes,
    speechClips: placementResult.speechClips,
    subtitles: placementResult.subtitles,
    transcripts,
    providerUsed,
    modelUsed,
    userPrompt: options.prompt,
    bgMusicMediaId: options.bgMusicMediaId,
    repairPassUsed,
    preserveDesignerTiming:
      designerEnabled && agentStatuses.designer !== 'delegated'
        ? true
        : placementResult.appliedCount > 0,
    contentCards,
  });

  // Always enforce smooth music auto-ducking when bgMusic + speech coexist
  const finalRecommendedAutoDuck =
    options.bgMusicMediaId && placementResult.speechClips.length > 0
      ? true
      : result.recommendedBgMusicAutoDuck;

  agentStatuses.director = 'done';
  agentsSummary.director = `${result.stats.sceneCount} sahne, ${result.stats.totalDurationSec} sn proje uygulandı`;

  const finalResult: DirectorPlanResult = {
    ...result,
    recommendedBgMusicAutoDuck: finalRecommendedAutoDuck,
    virtualClips,
    contentCards,
    designerPlanSummary,
    promptRulebook: rulebook,
    qaReport,
    qaRoundsUsed,
    agentsSummary,
    handoffNotes,
  };

  emit({
    phase: 'ready',
    activeAgent: 'director',
    message: 'Hazır',
    detail: `${finalResult.stats.sceneCount} sahne oluşturuldu${
      contentCards.length > 0 ? ` · ${contentCards.length} etiket` : ''
    }${qaReport ? ` · Denetim: ${qaReport.statusLabel}` : ''} — Stüdyo açılıyor...`,
    percent: 100,
  });

  return finalResult;
}
