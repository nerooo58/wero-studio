import {
  enforceTransitionFamilyOnDraftScenes,
  inferBestTransitionFamilyFromScenes,
} from '../engine/transitionFamilies';
import { buildSceneTimings } from '../engine/timeline';
import { applyHorizontalYouTubeProfile } from '../engine/horizontalYouTubeProfile';
import {
  BG_MUSIC_AUTO_BASE_VOLUME,
  detectMusicDropWindows,
  generateTimelineSfxEvents,
} from '../audio/sfxEngine';
import {
  DEFAULT_TTS_TONE,
  DEFAULT_TTS_VOICE,
  buildSafeNarrationScript,
  buildTtsSpeechClipAndSubtitles,
  normalizeTtsTone,
  normalizeTtsVoice,
  shouldRunTtsForProject,
  synthesizeGeminiTts,
} from '../audio/geminiTtsService';
import { createId } from '../presets';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import {
  HorizontalYouTubeReport,
  MediaItem,
  MidRollMarker,
  OutputLanguage,
  SceneType,
  StockMediaAttribution,
  VideoFormat,
} from '../types';
import {
  clearStageTimings,
  pushDiagnosticLog,
  recordLastSuccessfulStage,
  recordPipelineStageEnd,
  recordPipelineStageStart,
  startUiLagMonitor,
  stopUiLagMonitor,
} from '../diagnostics/crashLogger';
import { fetchZeroFactResearch, needsFactualResearch } from '../zero/factResearch';
import {
  clearFieldProvenanceLog,
  formatFieldProvenanceSummary,
  getFieldProvenanceLog,
  recordSceneFieldsProvenance,
} from './fieldProvenance';
import {
  MISSING_STOCK_KEY_MESSAGE,
  alignZeroModeStockToSceneWindows,
  buildFocusedSceneStockQueries,
  buildSceneNarrationStockWindows,
  cleanupTemporaryStockMedia,
  collectCleanStockAttributions,
  extractTranscriptWindowsForStockQueries,
  fetchStockMediaForZeroMode,
  matchStockMediaToSceneWindows,
  timedIntentsToTranscriptWindows,
} from '../zero/stockMediaFetcher';
import {
  AgentSessionContext,
  MultimodalFrame,
  createAgentSessionContext,
  createThrottledCallback,
  formatSecTimestamp,
  getSessionDisabledKeyNotes,
  invokeAgentLLM,
  isKeyExhaustedInSession,
  renderImageUrlToJpegBase64,
  resolveAudioDurationSafe,
  round3,
  throwIfAborted,
  yieldToMain,
} from './agentProviders';
import {
  buildCompactCatalogPromptBlock,
  buildLiveCatalogPromptBlock,
  buildUltraCompactCatalogPromptBlock,
  getTemplateMultiFieldSchema,
} from './catalogSummary';
import {
  analyzeLocalMediaCardsAndClips,
  buildLocalDirectorPlanAsync,
  prepareLocalAudioClips,
  runLocalQAAuditAndRepair,
} from './localDirectorEngine';
import { runCoherenceSelfAuditPass } from './coherenceAudit';
import { compactDisplayText } from './localCopywriter';
import { sweepPlanPromptLeaks } from './promptLeakSanitizer';
import {
  STAGE_02_HARD_TIMEOUT_MS,
  runClipExtractorAgent,
  runCopywriterAgent,
  runDesignerAgent,
  runHybridClipEnricherAgent,
  runHybridDesignerRefinerAgent,
  runQAInspectorAgent,
  runStage02WithHardTimeout,
  runTranscriberAgent,
  splitAudioTranscriptsIntoTopicClips,
  summarizeVideoFallbackReason,
} from './multiAgentOrchestrator';
import {
  applyDesignerAudioPlacements,
  applyDeterministicCriticalRepairs,
  applyHybridWindowTextGrounding,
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
  buildMediaFingerprint,
  getCachedBeatMap,
} from './analysisCache';
import {
  buildSceneEvidenceGraph,
  formatSceneEvidenceGraphForAgent,
} from './sceneEvidenceGraph';
import {
  parseEditingIntentSpec,
  runIntentCompliancePatchLoop,
} from './intentAudit';
import {
  extractTimedSceneIntents,
  remapTimedSceneIntentsAfterEdits,
} from './scriptAlignment';
import { runFinalIntegrityGate } from './finalIntegrityGate';
import {
  AGENT_CONTRACTS,
  enforceCentralRulePriorities,
  formatRulePriorityForPrompt,
} from './rulePriority';
import {
  buildAgentCredentialPool,
  buildDefaultAgentConfigs,
  isAgentEnabled,
  loadApiPool,
} from './settings';
import {
  AIDiagnosticMediaEntry,
  AIDiagnosticSceneEntry,
  AIDiagnosticSummary,
  AgentConfigsMap,
  AgentId,
  AgentRunStatus,
  AgentSessionDisabledKeyNote,
  AudioTranscriptEntry,
  CacheHitSummary,
  DIRECTOR_RUN_MODES,
  DIRECTOR_VIDEO_STYLES,
  DirectorDesignerPatchRaw,
  DirectorGenerateOptions,
  DirectorPlanRaw,
  DirectorPlanResult,
  DirectorPlanSceneRaw,
  DirectorProvider,
  DirectorRunMode,
  MediaContentCard,
  PlannedAudioPlacement,
  PromptRulebook,
  QAAuditReport,
  RunUsageSummary,
  SceneEvidenceGraph,
  StageFallbackNotice,
  VirtualVideoClip,
} from './types';
import { createRunUsageTracker, recordDailyUsage } from './usageTracker';

const MAX_QA_REPAIR_ROUNDS = 2;
const QA_PHASE_TIMEOUT_MS = 180_000; // 3 dakika toplam Tasarımcı ⇄ Kalite Kontrol süre sınırı
export const STAGE_03_06_AI_TIMEOUT_MS = 35_000; // v1.0.80: 03–06 aşamalarındaki her AI çağrısı için sert 35 sn üst sınır

export async function runStageWithTimeout<T>(params: {
  stageTag: 'Stage03' | 'Stage04' | 'Stage05' | 'Stage06';
  label: string;
  timeoutMs?: number;
  parentSignal?: AbortSignal;
  task: (signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const timeoutMs = params.timeoutMs ?? STAGE_03_06_AI_TIMEOUT_MS;
  const t0 = Date.now();
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  params.parentSignal?.addEventListener('abort', onParentAbort, { once: true });

  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;
  let timeoutErr: Error | null = null;
  try {
    const result = await Promise.race<T>([
      params.task(controller.signal),
      new Promise<T>((_, reject) => {
        timer = globalThis.setTimeout(() => {
          timedOut = true;
          timeoutErr = new Error(
            `${params.label} süre sınırını (${Math.round(timeoutMs / 1000)} sn) aştı.`
          );
          timeoutErr.name = 'StageTimeoutError';
          controller.abort();
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
    pushDiagnosticLog(
      'INFO',
      'AIDirector',
      `[${params.stageTag}] ${params.label} ok (${Date.now() - t0}ms)`
    );
    return result;
  } catch (err) {
    const effectiveErr =
      timedOut && !params.parentSignal?.aborted && timeoutErr ? timeoutErr : err;
    pushDiagnosticLog(
      'WARN',
      'AIDirector',
      `[${params.stageTag}] ${params.label} failed (${Date.now() - t0}ms): ${effectiveErr instanceof Error ? effectiveErr.message : String(effectiveErr)}`
    );
    throw effectiveErr;
  } finally {
    if (timer !== null) globalThis.clearTimeout(timer);
    params.parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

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
  evidenceGraph?: SceneEvidenceGraph;
}): { systemInstruction: string; userPrompt: string } {
  const isEn = (params.options.wizardConfig?.outputLanguage ?? params.options.outputLanguage) === 'en';
  const styleOption =
    DIRECTOR_VIDEO_STYLES.find((s) => s.id === params.options.videoStyle) ??
    DIRECTOR_VIDEO_STYLES[0];
  const totalAudioSec =
    params.transcripts.length > 0
      ? params.transcripts[params.transcripts.length - 1].timelineStartSec +
        params.transcripts[params.transcripts.length - 1].durationSec
      : 0;
  const explicitTargetSec =
    params.options.wizardConfig?.targetDurationSec ?? params.options.targetDurationSec ?? null;
  const promptTargetSec =
    explicitTargetSec !== null && explicitTargetSec > 0
      ? explicitTargetSec
      : totalAudioSec === 0
        ? parsePromptTargetTotalSec(params.options.prompt)
        : null;

  const catalogBlock =
    params.catalogTier === 'full'
      ? buildLiveCatalogPromptBlock()
      : params.catalogTier === 'compact'
        ? buildCompactCatalogPromptBlock()
        : buildUltraCompactCatalogPromptBlock();

  const systemInstruction = [
    'Sen Wero Studio 6 ajanlı kurgu ekibinin merkezindeki ANA KURGU YÖNETMENİ ajanısın.',
    formatRulePriorityForPrompt(true),
    ...(isEn
      ? [
          'CRITICAL OUTPUT LANGUAGE RULE (ENGLISH CHANNEL MODE): Write ALL viewer-facing on-screen text ("title", "subtitle", "kicker", "cards", "items", "extraFields", "unitLabel", "buttonText", "channelName") strictly in natural, crisp ENGLISH. ZERO Turkish words, translations, or filler labels anywhere on screen. Never use banned English closing clichés ("bye", "thanks for watching", "see you in the next one", "see you", "video is over").',
        ]
      : []),
    'Görevin: Ses Çözümleyici ve Kesit Çıkarıcı ajanlardan gelen çıktıları, kullanıcının görsellerini ve kurgu promptunu birleştirip EKSİKSİZ, DOĞAL DİLLİ ve DOĞRULANABİLİR bir JSON kurgu planı kurmak.',
    ...(params.directorWritesCopy
      ? [
          isEn
            ? 'IMPORTANT NOTE: The Copywriter agent is disabled. Fill ALL scene hooks, titles, subtitles, and extraFields directly in natural, punchy ENGLISH.'
            : 'ÖNEMLİ NOT: Metin & Kanca Yazarı kapalı/devredilmiş durumda. TÜM sahne kancalarını, başlıklarını, alt başlıklarını ve çoklu extraFields alanlarını vurucu, merak uyandıran ve okunaklı Türkçeyle doğrudan SEN eksiksiz doldur.',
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
    '   - Medya dosya adlarını yalnızca hangi klibin ne olduğunu anlamak için oku; hiçbir dosya adını, uzantıyı (.mp4, .jpg, .png, .mp3, .wav) veya teknik kimliği ekrana, başlığa, alt başlığa, karta, açıklamaya veya sabit yoruma ASLA yazma.',
    '   - SIFIR PROMPT SIZINTISI: KULLANICININ KURGU PROMPTU YALNIZCA TEKNİK/YARATICI YÖNERGEDİR; EKRAN METİNLERİNE ("title", "subtitle", "kicker", "cards", "items", "extraFields") ASLA KOPYALAMA! ("Bu bir denemedir", "arka plan kırmızı olsun", "hızlı geçiş yap", "Shorts olsun" gibi komutları asla ekrana yazma.)',
    '   - Ekran görüntüsü/arayüz/yazı içeren veya hedef oranla ters yönelimli medyalarda `layout: "framed"`, `fit: "contain"` kullan; aynı yönelimli sinematik görsel/videolarda `layout: "fullscreen"`, `fit: "cover"` kullan (altyazı varsa `showCaption: false`).',
    '5. SÜRE, GÖRSEL CANLILIK, DİKKAT EĞRİSİ VE KONUŞMA UYUMU:',
    '   - İlk 3–8 sn güçlü kanca ile açılmalı, final hemen öncesi en enerjik kesitlerden biri gelmeli, kapanış CTA kısa ve net olmalı.',
    '   - Konuşma sesini ASLA bölme; ancak uzun konuşmalarda ekran donmasın (16:9 her ~3–7 sn, 9:16 Shorts her ~1.5–3.5 sn görsel/kart değiştir; `speechClipIds` yalnız bloğun ilk sahnesinde kalsın).',
    '   - Konuya gerçek uyumu olmayan rastgele oynanış videosu KOYMA; rolüne uygun temiz cards/list/stat şablonu seç.',
    '6. GEÇİŞ, ANİMASYON, PALET, SES DALGASI, MÜZİK VE ALTYAZI:',
    '   - Tüm video boyunca temaya ve tempoya uygun TEK BİR uyumlu geçiş ailesi (2–3 tamamlayıcı geçiş; ör. sinematikte fade/focusShift/dipToBlack veya dinamikte slideLeft/zoomPunch/whipPan) seç ve aynı geçişi art arda tekrarlama; `transitionDuration` (0.25–0.85 sn), `motionStyle` ve `textAnimation` değerlerini sahne rolüne göre ayarla.',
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
      "evidenceId": "ev_01",
      "templateReason": "Bu sahne için neden bu şablon seçildi (kısa Türkçe gerekçe)",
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
    params.evidenceGraph ? formatSceneEvidenceGraphForAgent(params.evidenceGraph, 14) : '',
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

  const needsMediaAssetsInRepair =
    issuesToFix.some((it) => it.category === 'media_mismatch') ||
    targetedScenes.some((t) => t.scene?.type === 'media');

  const systemInstruction = [
    'Sen Wero Studio ANA KURGU YÖNETMENİ ajanısın (Cerrahi Düzeltme Modu).',
    formatRulePriorityForPrompt(true),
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
    needsMediaAssetsInRepair
      ? `\n${buildVisualAssetsBlock(params.visualItems, params.mediaNotes, params.virtualClips)}`
      : '',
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
      const dispName = mediaNotes[item.id]?.displayName?.trim() || '';
      return {
        label: dispName
          ? `[Görsel Önizleme: mediaId="${item.id}" | etiket="${dispName}"]`
          : `[Görsel Önizleme: mediaId="${item.id}"]`,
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
  const runMode: DirectorRunMode = options.runMode ?? 'hybrid';
  const runModeLabel =
    DIRECTOR_RUN_MODES.find((m) => m.id === runMode)?.label ?? 'Hibrit (Kod + AI)';
  const isZeroMode = runMode === 'zero';
  const isLocalOnly = runMode === 'local_only';
  const isHybrid = runMode === 'hybrid' || isZeroMode;
  const apiPool = isLocalOnly ? [] : options.apiPool ?? loadApiPool();
  const legacyKeys = isLocalOnly
    ? { groqApiKey: '', geminiApiKey: '' }
    : {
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

  let visualItems = options.selectedVisualIds
    .map((id) => mediaItems.find((m) => m.id === id && (m.kind === 'image' || m.kind === 'video')))
    .filter((m): m is MediaItem => Boolean(m));

  let videoItems = visualItems.filter((m) => m.kind === 'video');
  let imageItems = visualItems.filter((m) => m.kind === 'image');

  const authoritativeFormat: VideoFormat = options.wizardConfig?.format ?? options.format;
  const pipelineOutputLanguage: OutputLanguage =
    options.wizardConfig?.outputLanguage ?? options.outputLanguage ?? 'tr';
  const explicitTargetSec =
    options.wizardConfig?.targetDurationSec ?? options.targetDurationSec ?? null;
  const effectiveOptions: DirectorGenerateOptions = {
    ...options,
    format: authoritativeFormat,
    outputLanguage: pipelineOutputLanguage,
    targetDurationSec: explicitTargetSec,
  };

  // Shared strict rulebook derived ONCE from the user prompt and distributed to ALL 6 agents
  const rulebook = buildPromptRulebook({
    prompt: options.prompt,
    format: authoritativeFormat,
    videoStyle: options.videoStyle,
    mediaDisplayNames: [...audioItems, ...visualItems].map(
      (m) => options.mediaNotes[m.id]?.displayName?.trim() || m.name
    ),
  });
  rulebook.targetFormat = authoritativeFormat;
  if (explicitTargetSec !== null && explicitTargetSec > 0) {
    rulebook.targetDurationSec = explicitTargetSec;
    rulebook.targetDurationMinSec = Math.round(explicitTargetSec * 0.85);
    rulebook.targetDurationMaxSec = Math.round(explicitTargetSec * 1.15);
  }

  const intentSpec = parseEditingIntentSpec({
    prompt: options.prompt,
    format: authoritativeFormat,
    videoStyle: options.videoStyle,
    rulebook,
    mediaDisplayNames: [...audioItems, ...visualItems].map(
      (m) => options.mediaNotes[m.id]?.displayName?.trim() || m.name
    ),
    explicitTargetDurationSec: explicitTargetSec,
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
  const fallbackNotices: StageFallbackNotice[] = [];
  const cachedMediaKeySet = new Set<string>();
  const cacheSummary: CacheHitSummary = {
    transcriptHits: 0,
    videoAnalysisHits: 0,
    imageAnalysisHits: 0,
    visionTagHits: 0,
    cachedLabels: [],
  };
  const usageTracker = createRunUsageTracker();

  const pushCacheLabels = (labels?: string[]) => {
    if (!labels) return;
    for (const lbl of labels) {
      if (lbl && !cacheSummary.cachedLabels.includes(lbl)) {
        cacheSummary.cachedLabels.push(lbl);
      }
    }
  };

  const formatCacheNote = (): string | undefined => {
    const parts: string[] = [];
    if (cacheSummary.transcriptHits > 0) parts.push(`${cacheSummary.transcriptHits} transkript`);
    if (cacheSummary.videoAnalysisHits > 0) parts.push(`${cacheSummary.videoAnalysisHits} video analizi`);
    if (cacheSummary.imageAnalysisHits > 0) parts.push(`${cacheSummary.imageAnalysisHits} görsel analizi`);
    if (cacheSummary.visionTagHits > 0) parts.push(`${cacheSummary.visionTagHits} Vision etiketi`);
    return parts.length > 0 ? `Önbellekten: ${parts.join(' · ')}` : undefined;
  };

  const pushFallbackNotice = (notice: StageFallbackNotice) => {
    if (isLocalOnly) return;
    const exists = fallbackNotices.some(
      (n) => n.agentId === notice.agentId && n.reason === notice.reason
    );
    if (!exists) {
      fallbackNotices.push(notice);
    }
  };

  const pushHandoffNote = (note: string | undefined) => {
    const clean = note?.trim();
    if (!clean) return;
    if (!handoffNotes.includes(clean)) {
      handoffNotes.push(clean);
    }
  };

  const pushModelSwitchIfAny = (agentId: AgentId, stageLabel: string, note?: string) => {
    if (note && note.includes('yerine')) {
      pushFallbackNotice({
        agentId,
        stageLabel,
        kind: 'partial_result',
        reason: note,
      });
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
  let lastProgressSnapshot: Parameters<NonNullable<DirectorGenerateOptions['onProgress']>>[0] | null =
    null;

  const getPoolTelemetry = (agentId?: AgentId) => {
    if (isLocalOnly) {
      return {
        runMode,
        runModeLabel,
        activePoolHealthyCount: 0,
        activePoolTotalCount: 0,
        activePoolProviderLabel: '0 API — Çevrimdışı',
        disabledPoolKeys: [],
      };
    }
    const targetAgent: AgentId = agentId ?? 'director';
    const allowFb = targetAgent === 'transcriber' ? false : options.allowFallback;
    const rawCreds = buildAgentCredentialPool(targetAgent, configs, allowFb, legacyKeys, apiPool);
    const healthyCount = rawCreds.filter(
      (c) => !isKeyExhaustedInSession(session, c.provider, c.apiKey)
    ).length;
    const primaryProv: DirectorProvider =
      targetAgent === 'transcriber' ? 'groq' : configs[targetAgent]?.provider ?? 'gemini';
    const provLabel =
      targetAgent === 'transcriber'
        ? 'Groq'
        : primaryProv === 'gemini'
          ? 'Gemini'
          : 'Groq';
    return {
      runMode,
      runModeLabel,
      activePoolHealthyCount: healthyCount,
      activePoolTotalCount: rawCreds.length,
      activePoolProviderLabel: provLabel,
      disabledPoolKeys: getSessionDisabledKeyNotes(session),
    };
  };

  const session: AgentSessionContext = createAgentSessionContext(() => {
    if (!lastProgressSnapshot) return;
    const tel = getPoolTelemetry(lastProgressSnapshot.activeAgent);
    options.onProgress?.({
      ...lastProgressSnapshot,
      ...tel,
      elapsedSec: Math.max(0, Math.round((Date.now() - pipelineStartMs) / 1000)),
      agentStatuses: { ...agentStatuses },
      agentNotes: { ...agentNotes },
      handoffNotes: [...handoffNotes],
      cacheNote: formatCacheNote(),
      fallbackNotices: fallbackNotices.length > 0 ? [...fallbackNotices] : undefined,
      runUsage: usageTracker.getSnapshot(),
    });
  }, usageTracker);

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
    const tel = getPoolTelemetry(patch.activeAgent);
    const payload: Parameters<NonNullable<DirectorGenerateOptions['onProgress']>>[0] = {
      ...tel,
      ...patch,
      elapsedSec: Math.max(0, Math.round((Date.now() - pipelineStartMs) / 1000)),
      agentStatuses: { ...agentStatuses },
      agentNotes: { ...agentNotes },
      handoffNotes: [...handoffNotes],
      cacheNote: formatCacheNote(),
      fallbackNotices: fallbackNotices.length > 0 ? [...fallbackNotices] : undefined,
      runUsage: usageTracker.getSnapshot(),
    };
    lastProgressSnapshot = payload;
    options.onProgress?.(payload);
  };

  // v1.0.80: Throttle rapid progress updates in Stages 03–06 to ~2x/sec (450ms) so UI never stalls
  const throttledStageEmit = createThrottledCallback(
    (
      patch: Omit<
        Parameters<NonNullable<DirectorGenerateOptions['onProgress']>>[0],
        'agentStatuses' | 'agentNotes' | 'handoffNotes' | 'elapsedSec'
      >
    ) => {
      emit(patch);
    },
    450
  );

  // Pre-validate API Pool ONLY for Full AI / Hybrid (Local-Only starts with ZERO keys!)
  const directorPool = isLocalOnly
    ? []
    : buildAgentCredentialPool('director', configs, options.allowFallback, legacyKeys, apiPool);
  const directorCred = directorPool[0] ?? null;
  if (!isLocalOnly && !directorCred) {
    if (isHybrid) {
      const msg = 'API Havuzunda aktif anahtar yok; Hibrit mod cihaz içi yerel ajanlarla devam etti.';
      pushHandoffNote(msg);
      pushFallbackNotice({
        agentId: 'director',
        stageLabel: 'Genel Mod',
        kind: 'local_fallback',
        reason: msg,
      });
    } else {
      throw new Error(
        'Ana Kurgu Yönetmeni Ajan — Tam AI kurgu oluşturmak için API Havuzuna ücretsiz Gemini veya Groq anahtarı ekleyin ya da "Sadece Yerel" modunu seçin.'
      );
    }
  }

  const bgMusicItem = options.bgMusicMediaId
    ? mediaItems.find((m) => m.id === options.bgMusicMediaId)
    : undefined;

  let cancelStage02Emit: (() => void) | null = null;
  clearStageTimings();
  startUiLagMonitor({ reset: true });

  try {
  // ===== STEP 0 (Zero Mod Only): Free Wikipedia Research + Royalty-Free Stock Media =====
  let researchFacts: import('./types').ResearchFact[] = [];
  const addedMediaItems: MediaItem[] = [];
  let zeroHeroMediaId: string | undefined;
  let stockAttributions: StockMediaAttribution[] = [];
  let zeroDeferredStockConfig: {
    pexelsKey: string;
    pixabayKey: string;
    stockNeeded: number;
    geminiKeyForQueries: string;
  } | null = null;

  if (isZeroMode) {
    recordPipelineStageStart('Stage00_ZeroStock', 'Zero Mod Araştırma & Ön Hazırlık');
    const pexelsKey = (options.pexelsApiKey ?? '').trim();
    const pixabayKey = (options.pixabayApiKey ?? '').trim();

    if (!pexelsKey && !pixabayKey && visualItems.length === 0) {
      throw new Error(MISSING_STOCK_KEY_MESSAGE);
    }

    if (needsFactualResearch(options.prompt)) {
      emit({
        phase: 'researching',
        activeAgent: 'designer',
        message: 'Wikipedia araştırması yapılıyor…',
        detail: 'Gerçek özet ve doğrulanmış tarih/sayı bilgileri aranıyor (0₺)',
        localWorkNote: 'Zero Mod: Ücretsiz TR/EN Wikipedia REST API sorgulanıyor',
        percent: 4,
      });
      researchFacts = await fetchZeroFactResearch({
        prompt: options.prompt,
        signal: options.signal,
      });
      if (researchFacts.length > 0) {
        pushHandoffNote(
          `Zero Mod: ${researchFacts.length} Wikipedia özeti ve gerçek veri araştırma panosuna eklendi.`
        );
      }
      throwIfAborted(options.signal);
    }

    const requestedTemplatesForBudget =
      intentSpec.minTemplates ?? intentSpec.targetTemplates ?? 0;
    const baseDesiredVisuals = explicitTargetSec
      ? Math.max(4, Math.min(12, Math.round(explicitTargetSec / 6.5)))
      : 6;
    const requiredMediaSlots = Math.max(
      baseDesiredVisuals,
      requestedTemplatesForBudget > 0
        ? Math.min(20, Math.ceil(requestedTemplatesForBudget * 0.9))
        : 0
    );
    const stockNeeded = Math.max(0, requiredMediaSlots - visualItems.length);

    if (stockNeeded > 0) {
      if (!pexelsKey && !pixabayKey) {
        pushHandoffNote(`${MISSING_STOCK_KEY_MESSAGE} — mevcut kullanıcı medyalarıyla devam edildi.`);
      } else {
        // Narrative-first: defer stock fetching until after scene plan & spokenText are generated!
        const geminiKeyForQueries =
          directorCred?.provider === 'gemini'
            ? directorCred.apiKey
            : (options.geminiApiKey ?? '').trim();
        zeroDeferredStockConfig = {
          pexelsKey,
          pixabayKey,
          stockNeeded,
          geminiKeyForQueries,
        };
        pushHandoffNote(
          'Zero Mod: Stok medya araması anlatı metni ve sahne planı oluştuktan sonra sahne bazlı sorgularla çalıştırılacak.'
        );
      }
    }
    const zeroMs = recordPipelineStageEnd(
      'Stage00_ZeroStock',
      'Zero Mod Araştırma & Ön Hazırlık',
      `deferred_stock=${zeroDeferredStockConfig?.stockNeeded ?? 0}, facts=${researchFacts.length}`
    );
    recordLastSuccessfulStage({
      stageKey: 'Stage00_ZeroStock',
      label: 'Zero Mod Araştırma & Ön Hazırlık',
      durationMs: zeroMs,
      detail: `${researchFacts.length} araştırma kaynağı`,
    });
  }

  // ===== STEP 1: Ses Çözümleyici (Groq Whisper in AI/Hybrid; local offline regions in Local-Only) =====
  recordPipelineStageStart('Stage01_Transcriber', 'Ses Çözümleyici');
  let transcripts: AudioTranscriptEntry[] = [];
  let speechClips: SpeechClip[] = [];
  let allSubtitles: SubtitleSegment[] = [];

  if (isLocalOnly && audioItems.length > 0) {
    agentStatuses.transcriber = 'active';
    emit({
      phase: 'transcribing',
      activeAgent: 'transcriber',
      message: 'Yerel ses analizi çalışıyor (0 API)',
      detail: 'Sessizlik algılama ve ses süreleri cihaz içinde hesaplanıyor',
      localWorkNote: 'Yerel: Sessizlik algılama ve ses süreleri hesaplanıyor',
      percent: 12,
    });
    const localAudio = await prepareLocalAudioClips({
      audioItems,
      mediaNotes: options.mediaNotes,
      existingSubtitles: options.existingSubtitles,
      rulebook,
      signal: options.signal,
    });
    speechClips = localAudio.speechClips;
    allSubtitles = localAudio.subtitles;
    agentsSummary.transcriber = localAudio.summaryText;
    agentStatuses.transcriber = 'done';
    options.audioBuffersReadyCallback?.();
  } else if (audioItems.length > 0 && transcriberEnabled) {
    agentStatuses.transcriber = 'active';
    emit({
      phase: 'transcribing',
      activeAgent: 'transcriber',
      message: `Ses Çözümleyici çalışıyor (0/${audioItems.length})...`,
      detail: 'Kelime kelime zaman damgalı Türkçe çözümleme başlatılıyor',
      localWorkNote: 'Yerel: Ses klipleri hazırlanıyor ve zaman çizelgesi kilitleniyor',
      aiSupportNote: 'AI Destek: Groq Whisper kelime bazlı altyazı çıkarıyor',
      percent: 6,
    });

    try {
      const trRes = await runTranscriberAgent({
        audioItems,
        mediaNotes: options.mediaNotes,
        configs,
        allowFallback: options.allowFallback,
        legacyKeys,
        apiPool,
        format: authoritativeFormat,
        outputLanguage: pipelineOutputLanguage,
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
            localWorkNote: 'Yerel: Ses klibi başlangıç/kırpma milisaniye kilidi hazırlanıyor',
            aiSupportNote: 'AI Destek: Groq Whisper havuz rotasyonuyla çözümlüyor',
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
      if (trRes.cacheHits && trRes.cacheHits > 0) {
        cacheSummary.transcriptHits += trRes.cacheHits;
        pushCacheLabels(trRes.cachedLabels);
      }

      if (trRes.skipped) {
        const localAudioFallback = await prepareLocalAudioClips({
          audioItems,
          mediaNotes: options.mediaNotes,
          existingSubtitles: allSubtitles.length > 0 ? allSubtitles : options.existingSubtitles,
          rulebook,
          signal: options.signal,
        });
        speechClips = localAudioFallback.speechClips;
        allSubtitles = localAudioFallback.subtitles;
        agentStatuses.transcriber = 'skipped';
        const infoMsg =
          trRes.note ||
          'Groq anahtarı bulunamadı veya limite girdi — yerel sessizlik algılama ve mevcut altyazı ile devam edildi.';
        agentNotes.transcriber = infoMsg;
        pushHandoffNote(`Ses Çözümleyici: ${infoMsg}`);
        pushFallbackNotice({
          agentId: 'transcriber',
          stageLabel: 'Ses Çözümleyici',
          kind: 'skipped',
          reason: infoMsg,
        });
        agentsSummary.transcriber = `${localAudioFallback.summaryText} (Groq atlandı)`;
      } else {
        agentStatuses.transcriber = 'done';
        if (trRes.failedCount && trRes.failedCount > 0) {
          pushFallbackNotice({
            agentId: 'transcriber',
            stageLabel: 'Ses Çözümleyici',
            kind: 'partial_result',
            reason: `${trRes.failedCount} ses dosyası çözümlenemedi; ses klibi olarak korundu.`,
          });
        }
        if (transcripts.length > 0 && speechClips.length > 0) {
          const prevCount = speechClips.length;
          const topicSplit = splitAudioTranscriptsIntoTopicClips({
            transcripts,
            speechClips,
            allSubtitles,
            isFastTempo: rulebook.tempo === 'fast',
          });
          transcripts = topicSplit.transcripts;
          speechClips = topicSplit.speechClips;
          allSubtitles = topicSplit.allSubtitles;
          if (speechClips.length > prevCount) {
            pushHandoffNote(
              `Konuşma Konu Bölümleme: ${prevCount} uzun anlatım doğal duraklamalardan ${speechClips.length} konu parçasına ayrıldı.`
            );
          }
        }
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
      const localAudioFallback = await prepareLocalAudioClips({
        audioItems,
        mediaNotes: options.mediaNotes,
        existingSubtitles: options.existingSubtitles,
        rulebook,
        signal: options.signal,
      });
      speechClips = localAudioFallback.speechClips;
      allSubtitles = localAudioFallback.subtitles;
      agentStatuses.transcriber = 'skipped';
      const msg =
        'Groq altyazı servisi yanıt vermedi — yerel sessizlik algılama ve mevcut altyazılarla devam edildi.';
      agentNotes.transcriber = msg;
      pushHandoffNote(`Ses Çözümleyici: ${msg}`);
      pushFallbackNotice({
        agentId: 'transcriber',
        stageLabel: 'Ses Çözümleyici',
        kind: 'local_fallback',
        reason: msg,
      });
      agentsSummary.transcriber = msg;
      options.audioBuffersReadyCallback?.();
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

  // Defer background music PCM decoding until playback, beat-snap apply, or export
  if (bgMusicItem) {
    options.audioBuffersReadyCallback?.();
  }

  const stage01Ms = recordPipelineStageEnd(
    'Stage01_Transcriber',
    'Ses Çözümleyici',
    `clips=${speechClips.length}, subs=${allSubtitles.length}`
  );
  recordLastSuccessfulStage({
    stageKey: 'Stage01_Transcriber',
    label: 'Ses Çözümleyici',
    durationMs: stage01Ms,
    detail: `${speechClips.length} ses, ${allSubtitles.length} altyazı`,
  });

  // Extract structured word/sentence-aligned TimedSceneIntents (no 16-window cap, immutable sourceStart/End)
  let timedIntents = extractTimedSceneIntents({
    subtitles: allSubtitles,
    speechClips,
    prompt: options.prompt,
    researchFacts,
  });

  // ===== STEP 2: Kesit Çıkarıcı & Görsel Etiketleyici Ajan (ONE-PASS analysis for videos & images) =====
  throwIfAborted(options.signal);
  recordPipelineStageStart('Stage02_ClipVision', 'Kesit & Görsel Etiketleyici');
  let virtualClips: VirtualVideoClip[] = [];
  let contentCards: MediaContentCard[] = [];
  const skipVision = Boolean(options.skipVision ?? options.wizardConfig?.skipVision);
  const throttledStage02Emit = createThrottledCallback(
    (patch: Parameters<typeof emit>[0]) => emit(patch),
    450
  );
  cancelStage02Emit = () => throttledStage02Emit.cancel();

  const clipExtractorPoolHealthy =
    !isLocalOnly &&
    !skipVision &&
    buildAgentCredentialPool('clipExtractor', configs, options.allowFallback, legacyKeys, apiPool).some(
      (c) => !isKeyExhaustedInSession(session, c.provider, c.apiKey)
    );

  if (visualItems.length > 0 && isLocalOnly) {
    agentStatuses.clipExtractor = 'active';
    emit({
      phase: 'clip_extracting',
      activeAgent: 'clipExtractor',
      message: 'Yerel video/görsel analizi çalışıyor (0 API)',
      detail: `${videoItems.length} video (maks. 1 sa) + ${imageItems.length} görsel sırayla taranıyor`,
      localWorkNote: 'Yerel: Sıralı tarama, enerji tepeleri, sahne kesimleri ve tekrar kare elemesi',
      percent: 26,
    });
    const localAnalyzed = await analyzeLocalMediaCardsAndClips({
      videoItems,
      imageItems,
      mediaNotes: options.mediaNotes,
      signal: options.signal,
      onItemProgress: ({ index, total, detail, fraction }) => {
        emit({
          phase: 'clip_extracting',
          activeAgent: 'clipExtractor',
          message: `Yerel Kesit & Analiz (${Math.min(index, total)}/${total})`,
          detail,
          localWorkNote: `Yerel: ${videoItems.length} video + ${imageItems.length} görsel bellek dostu taranıyor`,
          currentIndex: index,
          totalCount: total,
          percent: Math.round(26 + fraction * 18),
        });
      },
    });
    virtualClips = localAnalyzed.virtualClips;
    contentCards = localAnalyzed.contentCards;
    agentsSummary.clipExtractor = localAnalyzed.summaryText;
    cacheSummary.videoAnalysisHits += localAnalyzed.videoCacheHits;
    cacheSummary.imageAnalysisHits += localAnalyzed.imageCacheHits;
    pushCacheLabels(localAnalyzed.cachedLabels);
    if (localAnalyzed.videoCacheHits + localAnalyzed.imageCacheHits > 0) {
      usageTracker.recordCacheHit(localAnalyzed.videoCacheHits + localAnalyzed.imageCacheHits);
    }
    if (localAnalyzed.removedDuplicateCount > 0) {
      pushHandoffNote(
        `Yerel analiz: ${localAnalyzed.removedDuplicateCount} tekrar/benzer kare elendi, ${localAnalyzed.highConfidenceCount} yüksek güvenli kart üretildi.`
      );
    }
    agentStatuses.clipExtractor = 'done';
  } else if (visualItems.length > 0 && isHybrid) {
    // HYBRID PARTNERSHIP: Local sequential analyzer picks peak clips & removes dead silence/duplicates first;
    // AI inspects ONLY 1 tiny 240px frame per selected clip + uncertain images (no full video scan!).
    agentStatuses.clipExtractor = clipExtractorEnabled ? 'active' : 'delegated';
    emit({
      phase: 'clip_extracting',
      activeAgent: 'clipExtractor',
      message: 'Hibrit Kesit & Görsel Analizi (Yerel tarama + AI etiketleme)',
      detail: `${videoItems.length} video sırayla taranıyor — enerji tepeleri ve sessiz anlar ayıklanıyor`,
      localWorkNote: 'Yerel: En iyi kesit sınırları ve enerji tepeleri çıkarılıyor',
      percent: 24,
    });

    const localAnalyzed = await analyzeLocalMediaCardsAndClips({
      videoItems,
      imageItems,
      mediaNotes: options.mediaNotes,
      signal: options.signal,
      onItemProgress: ({ index, total, detail, fraction }) => {
        emit({
          phase: 'clip_extracting',
          activeAgent: 'clipExtractor',
          message: `Yerel Kesit Çıkarıcı (${Math.min(index, total)}/${total})`,
          detail,
          localWorkNote: `Yerel: ${videoItems.length} video + ${imageItems.length} görsel sırayla tarandı`,
          currentIndex: index,
          totalCount: total,
          percent: Math.round(24 + fraction * 12),
        });
      },
    });
    virtualClips = localAnalyzed.virtualClips;
    contentCards = localAnalyzed.contentCards;
    cacheSummary.videoAnalysisHits += localAnalyzed.videoCacheHits;
    cacheSummary.imageAnalysisHits += localAnalyzed.imageCacheHits;
    pushCacheLabels(localAnalyzed.cachedLabels);
    if (localAnalyzed.videoCacheHits + localAnalyzed.imageCacheHits > 0) {
      usageTracker.recordCacheHit(localAnalyzed.videoCacheHits + localAnalyzed.imageCacheHits);
    }
    if (localAnalyzed.removedDuplicateCount > 0) {
      pushHandoffNote(
        `Yerel tarama: ${localAnalyzed.removedDuplicateCount} tekrar kare elendi, ${localAnalyzed.virtualClips.length} kesit seçildi.`
      );
    }

    await yieldToMain();
    throwIfAborted(options.signal);

    if (clipExtractorEnabled && clipExtractorPoolHealthy) {
      const uncertainClips = virtualClips.filter((vc) => vc.confidenceLevel !== 'high').length;
      const uncertainImgs = contentCards.filter(
        (c) => c.kind === 'image' && c.confidenceLevel !== 'high'
      ).length;
      const totalVisionCount = uncertainClips + uncertainImgs;
      emit({
        phase: 'clip_extracting',
        activeAgent: 'clipExtractor',
        message: 'Temsilci kareler Gemini Vision ile etiketleniyor',
        detail: `${totalVisionCount} düşük güvenli medya/kesit içinden tek güvenli grup (maks. 6 kare, 1/1)`,
        localWorkNote: `Yerel: ${virtualClips.length} kesit & ${localAnalyzed.removedDuplicateCount} tekrar temizliği tamam`,
        aiSupportNote: 'AI Destek: Yalnızca belirsiz adaylar (30 sn üst sınır)',
        percent: 36,
      });

      const cappedHybRes = await runStage02WithHardTimeout<
        Awaited<ReturnType<typeof runHybridClipEnricherAgent>>
      >({
        timeoutMs: STAGE_02_HARD_TIMEOUT_MS,
        parentSignal: options.signal,
        task: (stageSignal) =>
          runHybridClipEnricherAgent({
            virtualClips,
            contentCards,
            videoItems,
            imageItems,
            mediaNotes: options.mediaNotes,
            userPrompt: options.prompt,
            transcripts,
            rulebook,
            configs,
            allowFallback: options.allowFallback,
            legacyKeys,
            apiPool,
            session,
            signal: stageSignal,
            skipVision,
            onBatchProgress: ({ done, total, detail }) => {
              const frac = total > 0 ? done / total : 1;
              throttledStage02Emit.call({
                phase: 'clip_extracting',
                activeAgent: 'clipExtractor',
                message: `Görsel Okuma & Etiketleme (${done}/${total})`,
                detail: detail || 'Tek güvenli Vision paketi (maks. 6 kare) işleniyor',
                localWorkNote: 'Yerel RAM Koruması: İşlenen kareler anında serbest bırakılıyor',
                aiSupportNote: `AI Destek: ${done}/${total} görsel/kesit etiketlendi`,
                currentIndex: done,
                totalCount: total,
                percent: Math.round(36 + frac * 8),
              });
            },
          }),
        onTimeoutFallback: () => ({
          virtualClips,
          contentCards,
          enrichedCount: 0,
          summaryText: 'Stage 02 30 sn sınırına ulaştı; yerel etiketlerle devam edildi.',
          fallbackNote: 'Stage 02 süre sınırı (30 sn) aşıldığı için yerel etiketlerle Kurgu Tasarımcısına geçildi.',
          hadPartialFailure: true,
          visionCacheHits: 0,
          cachedLabels: [] as string[],
          cachedMediaIds: [] as string[],
        }),
      });
      throttledStage02Emit.flush();
      const hybClipRes = cappedHybRes.value;
      virtualClips = hybClipRes.virtualClips;
      contentCards = hybClipRes.contentCards;
      agentsSummary.clipExtractor = hybClipRes.summaryText;
      if (hybClipRes.visionCacheHits > 0) {
        cacheSummary.visionTagHits += hybClipRes.visionCacheHits;
        pushCacheLabels(hybClipRes.cachedLabels);
        for (const ck of hybClipRes.cachedMediaIds) {
          cachedMediaKeySet.add(ck);
        }
      }
      if (hybClipRes.fallbackDetails && hybClipRes.fallbackDetails.length > 0) {
        const shown = hybClipRes.fallbackDetails.slice(0, 4);
        for (const fd of shown) {
          pushFallbackNotice({
            agentId: 'clipExtractor',
            stageLabel: `Vision Yedek · ${fd.displayName}`,
            kind: hybClipRes.enrichedCount > 0 ? 'partial_result' : 'local_fallback',
            reason: fd.reason,
          });
        }
        if (hybClipRes.fallbackDetails.length > 4) {
          pushFallbackNotice({
            agentId: 'clipExtractor',
            stageLabel: 'Vision & Kesit Etiketleyici',
            kind: 'partial_result',
            reason: `+${hybClipRes.fallbackDetails.length - 4} ek medya daha yerel etiketle tamamlandı.`,
          });
        }
      } else if (hybClipRes.fallbackNote) {
        pushFallbackNotice({
          agentId: 'clipExtractor',
          stageLabel: 'Vision & Kesit Etiketleyici',
          kind: hybClipRes.hadPartialFailure && hybClipRes.enrichedCount > 0 ? 'partial_result' : 'local_fallback',
          reason: hybClipRes.fallbackNote,
        });
      }
      if (hybClipRes.borrowedNote) {
        agentNotes.clipExtractor = hybClipRes.borrowedNote;
        pushHandoffNote(`Kesit & Etiketleyici: ${hybClipRes.borrowedNote}`);
        pushModelSwitchIfAny('clipExtractor', 'Vision & Kesit Etiketleyici', hybClipRes.borrowedNote);
      } else if (hybClipRes.fallbackNote) {
        agentNotes.clipExtractor = hybClipRes.fallbackNote;
        pushHandoffNote(`Kesit & Etiketleyici: ${hybClipRes.fallbackNote}`);
      } else if (hybClipRes.enrichedCount > 0) {
        agentNotes.clipExtractor = `Yerel kesitler korundu; ${hybClipRes.enrichedCount} kesit/görsel AI ile etiketlendi${hybClipRes.visionCacheHits > 0 ? ` (${hybClipRes.visionCacheHits} önbellekten)` : ''}.`;
      }
      agentStatuses.clipExtractor = 'done';
    } else if (!clipExtractorEnabled) {
      agentsSummary.clipExtractor = `Kapalı — yerel motor ${virtualClips.length} kesit hazırladı.`;
      agentStatuses.clipExtractor = 'delegated';
    } else if (skipVision) {
      const msg = 'Hızlı Yerel Etiketleme aktif — Vision atlandı, yerel etiketlerle devam edildi.';
      agentsSummary.clipExtractor = msg;
      agentNotes.clipExtractor = msg;
      pushHandoffNote(msg);
      agentStatuses.clipExtractor = 'done';
    } else {
      const msg = 'API havuzunda uygun Vision anahtarı olmadığı için yerel kesit etiketleri kullanıldı.';
      agentsSummary.clipExtractor = localAnalyzed.summaryText;
      agentNotes.clipExtractor = msg;
      pushFallbackNotice({
        agentId: 'clipExtractor',
        stageLabel: 'Vision & Kesit Etiketleyici',
        kind: 'local_fallback',
        reason: msg,
      });
      agentStatuses.clipExtractor = 'done';
    }
  } else if (visualItems.length > 0 && clipExtractorEnabled && Boolean(directorCred) && !skipVision) {
    agentStatuses.clipExtractor = 'active';
    emit({
      phase: 'clip_extracting',
      activeAgent: 'clipExtractor',
      message: `Kesit & Görsel Etiketleyici çalışıyor`,
      detail: `${videoItems.length} video + ${imageItems.length} görsel güvenli tek grup (maks. 6 kare) ile analiz ediliyor`,
      aiSupportNote: 'AI Destek: 30 sn üst sınır koruması aktif',
      percent: 24,
    });

    try {
      const cappedClipRes = await runStage02WithHardTimeout<
        Awaited<ReturnType<typeof runClipExtractorAgent>>
      >({
        timeoutMs: STAGE_02_HARD_TIMEOUT_MS,
        parentSignal: options.signal,
        task: (stageSignal) =>
          runClipExtractorAgent({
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
            apiPool,
            session,
            signal: stageSignal,
            skipVision,
            onVideoProgress: ({ index, total, detail, fraction }) => {
              throttledStage02Emit.call({
                phase: 'clip_extracting',
                activeAgent: 'clipExtractor',
                message: `Kesit & Görsel Etiketleyici (${Math.min(index, total)}/${total})`,
                detail,
                aiSupportNote: 'AI Destek: Kesit sınırları ve sahne içerikleri çıkarılıyor',
                currentIndex: index,
                totalCount: total,
                percent: Math.round(24 + fraction * 18),
              });
            },
          }),
        onTimeoutFallback: () => ({
          virtualClips: [] as VirtualVideoClip[],
          contentCards: [] as MediaContentCard[],
          summaryText: 'Stage 02 30 sn sınırına ulaştı; yerel analiz kullanıldı.',
          delegatedToDirector: true,
          note: 'Stage 02 süre sınırı (30 sn) aşıldığı için yerel etiketlerle devam edildi.',
        }),
      });
      throttledStage02Emit.flush();
      const clipRes = cappedClipRes.value;
      virtualClips = clipRes.virtualClips;
      contentCards = clipRes.contentCards;
      agentsSummary.clipExtractor = clipRes.summaryText;
      agentStatuses.clipExtractor = clipRes.delegatedToDirector ? 'delegated' : 'done';
      if (clipRes.visionCacheHits && clipRes.visionCacheHits > 0) {
        cacheSummary.visionTagHits += clipRes.visionCacheHits;
        pushCacheLabels(clipRes.cachedLabels);
      }
      if (clipRes.fallbackDetails && clipRes.fallbackDetails.length > 0) {
        const shown = clipRes.fallbackDetails.slice(0, 4);
        for (const fd of shown) {
          pushFallbackNotice({
            agentId: 'clipExtractor',
            stageLabel: `Yerel Kesit · ${fd.displayName}`,
            kind: clipRes.delegatedToDirector ? 'local_fallback' : 'partial_result',
            reason: fd.reason,
          });
        }
        if (clipRes.fallbackDetails.length > 4) {
          pushFallbackNotice({
            agentId: 'clipExtractor',
            stageLabel: 'Kesit & Etiketleyici',
            kind: clipRes.delegatedToDirector ? 'local_fallback' : 'partial_result',
            reason: `+${clipRes.fallbackDetails.length - 4} ek video daha yedek modda üretildi.`,
          });
        }
      } else if (clipRes.delegatedToDirector || (clipRes.failedVideosCount && clipRes.failedVideosCount > 0)) {
        pushFallbackNotice({
          agentId: 'clipExtractor',
          stageLabel: 'Kesit & Etiketleyici',
          kind: clipRes.delegatedToDirector ? 'local_fallback' : 'partial_result',
          reason:
            clipRes.note ||
            `${clipRes.failedVideosCount} video için dengeli yerel kesit kullanıldı.`,
        });
      }
      if (clipRes.note) {
        agentNotes.clipExtractor = clipRes.note;
        pushHandoffNote(`Kesit & Etiketleyici: ${clipRes.note}`);
      }
    } catch (err) {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      agentStatuses.clipExtractor = 'delegated';
      const msg = summarizeVideoFallbackReason(err, session);
      agentNotes.clipExtractor = msg;
      pushHandoffNote(`Kesit & Etiketleyici: ${msg}`);
      pushFallbackNotice({
        agentId: 'clipExtractor',
        stageLabel: 'Kesit & Etiketleyici',
        kind: 'local_fallback',
        reason: msg,
      });
      agentsSummary.clipExtractor = msg;
    }
  } else if (visualItems.length > 0 && skipVision) {
    const localAnalyzed = await analyzeLocalMediaCardsAndClips({
      videoItems,
      imageItems,
      mediaNotes: options.mediaNotes,
      signal: options.signal,
    });
    virtualClips = localAnalyzed.virtualClips;
    contentCards = localAnalyzed.contentCards;
    const msg = `Hızlı yerel etiketleme: ${visualItems.length} medya hazır (Vision atlandı).`;
    agentsSummary.clipExtractor = msg;
    agentNotes.clipExtractor = msg;
    pushHandoffNote(msg);
    agentStatuses.clipExtractor = 'done';
  } else if (visualItems.length > 0 && !clipExtractorEnabled) {
    agentsSummary.clipExtractor = `Kapalı — ${visualItems.length} medya Ana Yönetmene devredildi.`;
  } else {
    agentsSummary.clipExtractor = 'Video veya görsel eklenmedi (atlandı).';
  }
  throttledStage02Emit.cancel();
  const stage02Ms = recordPipelineStageEnd(
    'Stage02_ClipVision',
    'Kesit & Görsel Etiketleyici',
    `clips=${virtualClips.length}, cards=${contentCards.length}`
  );
  recordLastSuccessfulStage({
    stageKey: 'Stage02_ClipVision',
    label: 'Kesit & Görsel Etiketleyici',
    durationMs: stage02Ms,
    detail: `${virtualClips.length} kesit, ${contentCards.length} kart`,
  });

  // Zero Mod audio-visual sync: align unconditionally whenever stock media and any windows exist (even without user subtitles)
  if (isZeroMode && addedMediaItems.length > 0) {
    const syncWindows =
      timedIntents.length > 0
        ? timedIntentsToTranscriptWindows(timedIntents)
        : allSubtitles.length > 0
          ? extractTranscriptWindowsForStockQueries(allSubtitles)
          : [];
    const matches =
      syncWindows.length > 0
        ? matchStockMediaToSceneWindows({
            stockItems: addedMediaItems,
            windows: syncWindows,
          })
        : [];
    const highConfMatches = matches.filter((m) => Boolean(m.mediaId) && !m.lowConfidence);
    const lowConfWindows = matches.filter((m) => m.lowConfidence || !m.mediaId);
    if (matches.length > 0) {
      const byId = new Map(addedMediaItems.map((it) => [it.id, it]));
      const orderedIds: string[] = [];
      const seenIds = new Set<string>();
      for (const m of highConfMatches) {
        if (!seenIds.has(m.mediaId) && byId.has(m.mediaId)) {
          seenIds.add(m.mediaId);
          orderedIds.push(m.mediaId);
        }
      }
      for (const it of addedMediaItems) {
        if (!seenIds.has(it.id)) orderedIds.push(it.id);
      }
      const userVisuals = visualItems.filter((v) => !v.isTemporaryStock);
      const reorderedStock = orderedIds.map((id) => byId.get(id)!).filter(Boolean);
      visualItems = [...userVisuals, ...reorderedStock];
      videoItems = visualItems.filter((m) => m.kind === 'video');
      imageItems = visualItems.filter((m) => m.kind === 'image');
      pushDiagnosticLog(
        'INFO',
        'AIDirector',
        `zero_mod_window_sync matched=${highConfMatches.length} lowConf=${lowConfWindows.length} windows=${syncWindows.length}`
      );
    }
  }

  // Yield to main thread between Stage 02 and Stage 03 so scrolling & Cancel stay responsive on long videos
  await yieldToMain();
  const evidenceStartMs = Date.now();

  // Build shared canonical SceneEvidenceGraph & load bg music beat timestamps before Stage 3 & 4
  const bgMusicBeatsSec = bgMusicItem
    ? getCachedBeatMap(buildMediaFingerprint(bgMusicItem))?.beatsSec
    : undefined;
  const evidenceGraph = buildSceneEvidenceGraph({
    visualItems,
    virtualClips,
    contentCards,
    speechClips,
    subtitles: allSubtitles,
    transcripts,
    mediaNotes: options.mediaNotes,
    userPrompt: options.prompt,
    format: authoritativeFormat,
    beatTimesSec: bgMusicBeatsSec,
    researchFacts,
  });
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `evidence_graph_build (${Date.now() - evidenceStartMs}ms, nodes=${evidenceGraph.nodes.length})`
  );
  await yieldToMain();

  // ===== STEP 3 & 4: Kurgu Tasarımcısı (Designer) ⇄ Kalite Kontrol & Senkron Döngüsü =====
  throwIfAborted(options.signal);
  recordPipelineStageStart('Stage03_Designer', 'Kurgu Tasarımcısı');
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `director_start (visuals=${visualItems.length}, clips=${virtualClips.length}, subs=${allSubtitles.length})`
  );
  let parsedRaw: DirectorPlanRaw | null = null;
  let providerUsed: DirectorProvider = directorCred?.provider ?? 'gemini';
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
  const hasHealthyPoolForPlanning =
    !isLocalOnly &&
    Boolean(directorCred) &&
    directorPool.some((c) => !isKeyExhaustedInSession(session, c.provider, c.apiKey));

  // Build local-first baseline plan asynchronously in a cancellable Worker / 5–8 ms chunked slices
  const buildBaselineLocalDraftAsync = () =>
    buildLocalDirectorPlanAsync({
      visualItems,
      speechClips,
      virtualClips,
      contentCards,
      mediaNotes: options.mediaNotes,
      userPrompt: options.prompt,
      videoStyle: options.videoStyle,
      format: authoritativeFormat,
      rulebook,
      intentSpec,
      timedIntents: timedIntents.length > 0 ? timedIntents : undefined,
      evidenceGraph,
      beatTimesSec: bgMusicBeatsSec,
      existingSubtitles: allSubtitles,
      outputLanguage: pipelineOutputLanguage,
      signal: options.signal,
      onProgress: ({ percent, detail }) => {
        const mappedPercent = Math.min(54, Math.max(45, Math.round(45 + (percent / 100) * 9)));
        throttledStageEmit.call({
          phase: 'designing',
          activeAgent: 'designer',
          message: isLocalOnly
            ? 'Yerel Kurgu Tasarımcısı planı oluşturuyor (0 API)'
            : isHybrid
              ? 'Hibrit Kurgu Tasarımcısı iskeleti kuruyor'
              : 'Kurgu Tasarımcısı iskeleti hazırlıyor',
          detail,
          localWorkNote: 'Yerel: Arka plan Worker üzerinde hikâye, tempo ve şablonlar kuruluyor',
          percent: mappedPercent,
        });
      },
    });

  if (isLocalOnly || !hasHealthyPoolForPlanning) {
    agentStatuses.designer = 'active';
    throttledStageEmit.call({
      phase: 'designing',
      activeAgent: 'designer',
      message: isLocalOnly
        ? 'Yerel Kurgu Tasarımcısı planı oluşturuyor (0 API)'
        : 'API havuzu dolu olduğu için yerel plan kuruluyor',
      detail: `${contentCards.length} içerik kartı · ${speechClips.length} ses yerel kurallarla diziliyor`,
      localWorkNote: 'Yerel: Hikâye akışı, nefes boşlukları, şablon/geçiş çeşitliliği ve müzik dengesi kuruluyor',
      percent: 52,
    });
    const tLocal0 = Date.now();
    parsedRaw = await buildBaselineLocalDraftAsync();
    pushDiagnosticLog(
      'INFO',
      'AIDirector',
      `[Stage03] local_only_plan (${Date.now() - tLocal0}ms, scenes=${parsedRaw.scenes?.length ?? 0})`
    );
    providerUsed = 'gemini';
    modelUsed = 'local-engine';
    designerPlanSummary = parsedRaw.summary;
    agentsSummary.designer = parsedRaw.summary;
    agentStatuses.designer = 'done';
  } else if (isHybrid) {
    // HYBRID PARTNERSHIP: Local Designer creates the full rhythm/pauses/templates/music skeleton (0 API),
    // then AI performs ONE lightweight topic-to-visual sync refinement pass via surgical scenePatches!
    agentStatuses.designer = designerEnabled ? 'active' : 'delegated';
    throttledStageEmit.call({
      phase: 'designing',
      activeAgent: 'designer',
      message: 'Hibrit Kurgu Tasarımcısı iskeleti kuruyor',
      detail: `${contentCards.length} kart · ${speechClips.length} ses yerel olarak diziliyor, ardından AI konu eşleşmesini netleştirecek`,
      localWorkNote: 'Yerel: Hikâye ritmi, nefes boşlukları ve şablon/müzik iskeleti kuruluyor',
      percent: 45,
    });

    await yieldToMain();
    throwIfAborted(options.signal);

    const tHyb0 = Date.now();
    const localBaselinePlan = await buildBaselineLocalDraftAsync();
    pushDiagnosticLog(
      'INFO',
      'AIDirector',
      `[Stage03] hybrid_baseline_done (${Date.now() - tHyb0}ms, scenes=${localBaselinePlan.scenes?.length ?? 0})`
    );
    parsedRaw = localBaselinePlan;
    providerUsed = directorCred?.provider ?? 'gemini';
    modelUsed = 'local-engine';
    designerPlanSummary = localBaselinePlan.summary;
    agentsSummary.designer = localBaselinePlan.summary;

    await yieldToMain();
    throwIfAborted(options.signal);

    if (designerEnabled) {
      throttledStageEmit.call({
        phase: 'designing',
        activeAgent: 'designer',
        message: 'AI Destek konu-görüntü senkronunu inceliyor (Hibrit)',
        detail: `${localBaselinePlan.scenes?.length ?? 0} sahneli yerel iskelet üzerine yalnızca gerekli konu eşleşmesi yamaları isteniyor`,
        localWorkNote: `Yerel: ${localBaselinePlan.scenes?.length ?? 0} sahneli tempo & şablon planı hazır`,
        aiSupportNote: 'AI Destek: Konuşma cümleleriyle görsel eşleşmesi keskinleştiriliyor (maks. 35 sn)',
        percent: 52,
      });

      try {
        const hybDesignRes = await runStageWithTimeout<
          Awaited<ReturnType<typeof runHybridDesignerRefinerAgent>>
        >({
          stageTag: 'Stage03',
          label: 'hybrid_designer_refiner',
          timeoutMs: STAGE_03_06_AI_TIMEOUT_MS,
          parentSignal: options.signal,
          task: (stageSignal) =>
            runHybridDesignerRefinerAgent({
              localPlan: localBaselinePlan,
              contentCards,
              transcripts,
              speechClips,
              visualItems,
              mediaNotes: options.mediaNotes,
              userPrompt: options.prompt,
              format: authoritativeFormat,
              outputLanguage: pipelineOutputLanguage,
              rulebook,
              evidenceGraph,
              configs,
              allowFallback: options.allowFallback,
              legacyKeys,
              apiPool,
              session,
              signal: stageSignal,
            }),
        });
        parsedRaw = hybDesignRes.plan;
        providerUsed = hybDesignRes.providerUsed ?? providerUsed;
        modelUsed = hybDesignRes.modelUsed ?? 'local-hybrid';
        designerPlanSummary = hybDesignRes.summaryText;
        agentsSummary.designer = hybDesignRes.summaryText;
        agentStatuses.designer = 'done';
        if (hybDesignRes.fallbackNote) {
          pushFallbackNotice({
            agentId: 'designer',
            stageLabel: 'Kurgu Tasarımcısı',
            kind: 'local_fallback',
            reason: hybDesignRes.fallbackNote,
          });
        }
        if (hybDesignRes.borrowedNote) {
          agentNotes.designer = hybDesignRes.borrowedNote;
          pushHandoffNote(`Kurgu Tasarımcısı: ${hybDesignRes.borrowedNote}`);
          pushModelSwitchIfAny('designer', 'Kurgu Tasarımcısı', hybDesignRes.borrowedNote);
        } else if (hybDesignRes.fallbackNote) {
          agentNotes.designer = hybDesignRes.fallbackNote;
          pushHandoffNote(`Kurgu Tasarımcısı: ${hybDesignRes.fallbackNote}`);
        } else if (hybDesignRes.patchedCount > 0) {
          agentNotes.designer = `Yerel iskelet korundu; ${hybDesignRes.patchedCount} sahnede AI senkron ince ayarı yapıldı.`;
        }
      } catch (hybErr) {
        if (options.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        const msg = summarizeVideoFallbackReason(hybErr, session);
        agentStatuses.designer = 'done';
        agentNotes.designer = msg;
        pushHandoffNote(`Kurgu Tasarımcısı (AI süre/hata koruması): ${msg}`);
        pushFallbackNotice({
          agentId: 'designer',
          stageLabel: 'Kurgu Tasarımcısı',
          kind: 'local_fallback',
          reason: msg,
        });
      }
    }
  } else if (designerEnabled) {
    agentStatuses.designer = 'active';
    emit({
      phase: 'designing',
      activeAgent: 'designer',
      message: 'Kurgu Tasarımcısı zaman çizelgesini planlıyor',
      detail: `${contentCards.length} içerik kartı · ${speechClips.length} ses · konu senkronu ve doğal nefes boşlukları kuruluyor`,
      aiSupportNote: 'AI Destek: Sıfırdan master zaman çizelgesi oluşturuluyor',
      percent: 45,
    });

    try {
      const designRes = await runStageWithTimeout<
        Awaited<ReturnType<typeof runDesignerAgent>>
      >({
        stageTag: 'Stage03',
        label: 'full_designer_agent',
        timeoutMs: STAGE_03_06_AI_TIMEOUT_MS,
        parentSignal: options.signal,
        task: (stageSignal) =>
          runDesignerAgent({
            contentCards,
            visualItems,
            transcripts,
            speechClips,
            mediaNotes: options.mediaNotes,
            userPrompt: options.prompt,
            videoStyle: options.videoStyle,
            format: authoritativeFormat,
            outputLanguage: pipelineOutputLanguage,
            bgMusicName: bgMusicItem?.name,
            rulebook,
            evidenceGraph,
            intentSpec,
            catalogTier: 'compact',
            configs,
            allowFallback: options.allowFallback,
            legacyKeys,
            apiPool,
            session,
            signal: stageSignal,
          }),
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
        pushModelSwitchIfAny('designer', 'Kurgu Tasarımcısı', designRes.borrowedNote);
      }
    } catch (err) {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      agentStatuses.designer = 'delegated';
      const msg = summarizeVideoFallbackReason(err, session);
      agentNotes.designer = msg;
      pushHandoffNote(`Kurgu Tasarımcısı: ${msg}`);
      pushFallbackNotice({
        agentId: 'designer',
        stageLabel: 'Kurgu Tasarımcısı',
        kind: 'local_fallback',
        reason: msg,
      });
      agentsSummary.designer = msg;
    }
  }

  // Fallback to Ana Kurgu Yönetmeni LLM ONLY when Designer was disabled/delegated and pool is healthy
  if (!parsedRaw && hasHealthyPoolForPlanning) {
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
      options: effectiveOptions,
      transcripts,
      visualItems,
      virtualClips,
      catalogTier: 'compact',
      bgMusicName: bgMusicItem?.name,
      directorWritesCopy: !copywriterEnabled,
      rulebook,
      evidenceGraph,
    });
    const compactDirectorPrompts = buildDirectorPrompt({
      options: effectiveOptions,
      transcripts,
      visualItems,
      virtualClips,
      catalogTier: 'ultra',
      bgMusicName: bgMusicItem?.name,
      directorWritesCopy: !copywriterEnabled,
      rulebook,
      evidenceGraph,
    });

    try {
      const dirRes = await runStageWithTimeout<
        Awaited<ReturnType<typeof invokeAgentLLM>>
      >({
        stageTag: 'Stage03',
        label: 'director_fallback_llm',
        timeoutMs: STAGE_03_06_AI_TIMEOUT_MS,
        parentSignal: options.signal,
        task: (stageSignal) =>
          invokeAgentLLM({
            agentId: 'director',
            configs,
            allowFallback: options.allowFallback,
            legacyKeys,
            apiPool,
            rotationKey: 'director:plan',
            systemInstruction: fullDirectorPrompts.systemInstruction,
            userPrompt: fullDirectorPrompts.userPrompt,
            compactUserPrompt: compactDirectorPrompts.userPrompt,
            frames: staticImageFrames,
            frameIntro:
              'Aşağıda yüklenen görsel önizlemeleri verilmiştir. Her görseli içeriğine uygun sahneye yerleştir, UI/ekran görüntülerini kesme (fit: "contain").',
            modelTier: AGENT_CONTRACTS.director.modelTier,
            temperature: 0.45,
            session,
            signal: stageSignal,
          }),
      });
      providerUsed = dirRes.providerUsed;
      modelUsed = dirRes.modelUsed;
      parsedRaw = extractJsonObjectFromText(dirRes.text);
      if (dirRes.borrowedNote) {
        agentNotes.director = dirRes.borrowedNote;
        pushHandoffNote(`Ana Yönetmen: ${dirRes.borrowedNote}`);
        if (dirRes.modelFallbackNote) {
          pushFallbackNotice({
            agentId: 'director',
            stageLabel: 'Ana Kurgu Yönetmeni',
            kind: 'partial_result',
            reason: dirRes.modelFallbackNote,
          });
        }
      }
      agentsSummary.director = `${Array.isArray(parsedRaw.scenes) ? parsedRaw.scenes.length : 0} sahneli plan kuruldu`;
      agentStatuses.director = 'done';
    } catch (err) {
      if (isHybrid) {
        const msg = summarizeVideoFallbackReason(err, session);
        parsedRaw = await buildBaselineLocalDraftAsync();
        modelUsed = 'local-hybrid-fallback';
        pushHandoffNote(msg);
        pushFallbackNotice({
          agentId: 'director',
          stageLabel: 'Ana Kurgu Yönetmeni',
          kind: 'local_fallback',
          reason: msg,
        });
        agentStatuses.director = 'done';
      } else {
        agentStatuses.director = 'error';
        throw err;
      }
    }
  } else if (!parsedRaw) {
    parsedRaw = await buildBaselineLocalDraftAsync();
    modelUsed = 'local-engine';
  }

  // Automatic zero-cost minor polish before QA so trivial transition/template repeats never burn an LLM round
  if (parsedRaw) {
    parsedRaw = applyMinorInPlacePolishes(parsedRaw, rulebook, authoritativeFormat).draft;
  }
  const stage03Ms = recordPipelineStageEnd(
    'Stage03_Designer',
    'Kurgu Tasarımcısı',
    `scenes=${parsedRaw?.scenes?.length ?? 0}, model=${modelUsed || 'local'}`
  );
  recordLastSuccessfulStage({
    stageKey: 'Stage03_Designer',
    label: 'Kurgu Tasarımcısı',
    durationMs: stage03Ms,
    detail: `${parsedRaw?.scenes?.length ?? 0} sahne planlandı`,
  });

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

  // ===== STEP 4: Kalite Kontrol ⇄ Designer Plan Denetim Döngüsü (Yerel QA + max 1-2 AI turu) =====
  recordPipelineStageStart('Stage04_QA', 'Kalite Kontrol & Senkron');
  if (parsedRaw && isHybrid && hasHealthyPoolForPlanning) {
    // Hybrid first cleans ALL technical & structural issues at zero API cost
    emit({
      phase: 'qa_checking',
      activeAgent: 'qaInspector',
      qaRound: 1,
      maxQaRounds: 1,
      canFinishEarly: true,
      message: 'Yerel Kalite & Senkron ön taraması yapılıyor (0 API)',
      detail: 'Boş alan, yasaklı kelime, tekrar şablon ve ses çakışmaları anında temizleniyor',
      localWorkNote: 'Yerel QA: Teknik hatalar ve altyazı satır kırılımları ücretsiz onarıldı',
      percent: 58,
    });
    await yieldToMain();
    throwIfAborted(options.signal);
    const preHybridQa = runLocalQAAuditAndRepair({
      raw: parsedRaw,
      visualItems,
      mediaNotes: options.mediaNotes,
      speechClips,
      subtitles: allSubtitles,
      virtualClips,
      contentCards,
      format: authoritativeFormat,
      videoStyle: options.videoStyle,
      rulebook,
      evidenceGraph,
      intentSpec,
      userPrompt: options.prompt,
      outputLanguage: pipelineOutputLanguage,
    });
    parsedRaw = preHybridQa.draft;
    allSubtitles = preHybridQa.subtitles;
    qaReport = preHybridQa.qaReport;
    await yieldToMain();
    throwIfAborted(options.signal);
    if (preHybridQa.fixesApplied.length > 0) {
      repairPassUsed = true;
      pushHandoffNote(`Yerel QA ön temizlik: ${preHybridQa.fixesApplied.length} teknik madde düzeltildi.`);
    }
    if (bestSnapshot) {
      bestSnapshot = {
        plan: parsedRaw,
        score: preHybridQa.qaReport.qualityScore ?? 85,
        criticalCount: preHybridQa.qaReport.criticalCount ?? 0,
        qaReport: preHybridQa.qaReport,
        scoredOnce: true,
      };
    }
  }

  const effectiveMaxQaRounds = isHybrid ? 1 : MAX_QA_REPAIR_ROUNDS;

  if (parsedRaw && (isLocalOnly || !hasHealthyPoolForPlanning)) {
    agentStatuses.qaInspector = 'active';
    emit({
      phase: 'qa_checking',
      activeAgent: 'qaInspector',
      qaRound: 1,
      maxQaRounds: 1,
      canFinishEarly: true,
      message: isLocalOnly
        ? 'Yerel kalite ve senkron denetimi yapılıyor (0 API)'
        : 'Yerel hızlı kalite denetimi yapılıyor',
      detail: 'Boş alan, yasaklı kelime, tekrar şablon, altyazı okunurluğu ve ses sürekliliği onarılıyor',
      localWorkNote: 'Yerel QA: Tüm teknik kurallar, yasaklı kelimeler ve altyazı senkronu denetlendi',
      percent: 72,
    });
    const localQa = runLocalQAAuditAndRepair({
      raw: parsedRaw,
      visualItems,
      mediaNotes: options.mediaNotes,
      speechClips,
      subtitles: allSubtitles,
      virtualClips,
      contentCards,
      format: authoritativeFormat,
      videoStyle: options.videoStyle,
      rulebook,
      evidenceGraph,
      intentSpec,
      userPrompt: options.prompt,
      outputLanguage: pipelineOutputLanguage,
    });
    parsedRaw = localQa.draft;
    allSubtitles = localQa.subtitles;
    qaReport = localQa.qaReport;
    qaRoundsUsed = 1;
    repairPassUsed = localQa.fixesApplied.length > 0;
    agentStatuses.qaInspector = 'done';
    agentsSummary.qaInspector = qaReport.summary;
    if (!isLocalOnly && !hasHealthyPoolForPlanning) {
      pushFallbackNotice({
        agentId: 'qaInspector',
        stageLabel: 'Kalite Kontrol',
        kind: 'local_fallback',
        reason: 'API havuzu uygun olmadığı için yerel kalite ve senkron denetimi uygulandı.',
      });
    }
    if (localQa.fixesApplied.length > 0) {
      agentNotes.qaInspector = `${localQa.fixesApplied.length} otomatik onarım uygulandı.`;
    }
  } else if (qaInspectorEnabled && parsedRaw) {
    let previousCriticalSignature = '';

    for (let round = 1; round <= effectiveMaxQaRounds + 1; round++) {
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
        maxQaRounds: effectiveMaxQaRounds,
        criticalIssueCount: bestSnapshot?.scoredOnce ? bestSnapshot.criticalCount : undefined,
        bestPlanScore: bestSnapshot?.scoredOnce ? bestSnapshot.score : undefined,
        canFinishEarly: Boolean(bestSnapshot),
        message: isHybrid
          ? 'Kalite Kontrol izleyici gözüyle son bakış yapıyor (Hibrit)'
          : round === 1
            ? 'Kalite Kontrol planı denetliyor'
            : `Kalite Kontrol revize planı inceliyor (Tur ${Math.min(round - 1, effectiveMaxQaRounds)}/${effectiveMaxQaRounds})`,
        detail: isHybrid
          ? 'Teknik kontroller yerel motorda bitti; konuşma-görüntü konu akışı kontrol ediliyor'
          : 'Kritik konu uyumu, 0:00 yığılması, boş sahne ve altyazı senkronu kontrol ediliyor',
        localWorkNote: isHybrid ? 'Yerel QA: Teknik hatalar temizlendi' : undefined,
        aiSupportNote: isHybrid
          ? 'AI Destek: İzleyici gözüyle konu & duygu akışı denetleniyor'
          : 'AI Destek: Kalite ve zaman çizelgesi denetleniyor',
        percent: qaPercent,
      });

      const tQaStart = Date.now();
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
            format: authoritativeFormat,
            rulebook,
            evidenceGraph,
            intentSpec,
            userPrompt: options.prompt,
            round,
            configs,
            allowFallback: options.allowFallback,
            legacyKeys,
            apiPool,
            session,
            signal: stepSignal,
          }),
        Math.min(remainingPhaseMs, STAGE_03_06_AI_TIMEOUT_MS)
      );
      pushDiagnosticLog(
        'INFO',
        'AIDirector',
        `[Stage04] qa_round_${round} (${Date.now() - tQaStart}ms, status=${qaStepRes.status})`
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
        pushModelSwitchIfAny('qaInspector', 'Kalite Kontrol', qaRes.borrowedNote);
      } else if (qaRes.delegatedNote) {
        agentNotes.qaInspector = qaRes.delegatedNote;
        pushHandoffNote(`Kalite Kontrol: ${qaRes.delegatedNote}`);
        pushFallbackNotice({
          agentId: 'qaInspector',
          stageLabel: 'Kalite Kontrol',
          kind: 'local_fallback',
          reason: qaRes.delegatedNote,
        });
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
      if (currReport.passed || currCritCount === 0 || round > effectiveMaxQaRounds) {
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
          subtitles: allSubtitles,
          virtualClips,
          rulebook,
          evidenceGraph,
          intentSpec,
          userPrompt: options.prompt,
          format: authoritativeFormat,
          videoStyle: options.videoStyle,
          outputLanguage: pipelineOutputLanguage,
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
          format: authoritativeFormat,
          rulebook,
          evidenceGraph,
          intentSpec,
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
        maxQaRounds: effectiveMaxQaRounds,
        criticalIssueCount: currCritCount,
        minorIssueCount: currReport.minorCount ?? 0,
        bestPlanScore: bestSnapshot?.score,
        canFinishEarly: true,
        message: fixWithDesigner
          ? `Tasarımcı hatalı sahneleri düzeltiyor (Tur ${round}/${effectiveMaxQaRounds})`
          : `Yönetmen hatalı sahneleri düzeltiyor (Tur ${round}/${effectiveMaxQaRounds})`,
        detail: `${currCritCount} kritik hata yerinde yamalanıyor — sağlıklı sahneler korunuyor`,
        aiSupportNote: 'AI Destek: Yalnızca hatalı sahneler yerinde yamalanıyor',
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
                format: authoritativeFormat,
                outputLanguage: pipelineOutputLanguage,
                bgMusicName: bgMusicItem?.name,
                rulebook,
                evidenceGraph,
                intentSpec,
                previousPlan: parsedRaw!,
                qaFeedback: currReport,
                catalogTier: providerUsed === 'groq' ? 'ultra' : 'compact',
                configs,
                allowFallback: options.allowFallback,
                legacyKeys,
                apiPool,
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
                apiPool,
                rotationKey: 'director:repair',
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
          Math.min(remainingBeforeRepairMs, STAGE_03_06_AI_TIMEOUT_MS)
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

        const nextCandidate = applyMinorInPlacePolishes(repairStepRes.value.plan, rulebook, authoritativeFormat).draft;
        if (Array.isArray(nextCandidate.scenes) && nextCandidate.scenes.length > 0) {
          parsedRaw = nextCandidate;
          if (repairStepRes.value.summaryText) {
            designerPlanSummary = repairStepRes.value.summaryText;
          }
          repairPassUsed = true;
        }
        agentStatuses[fixerAgent] = 'done';
      } catch (repairErr) {
        if (options.signal?.aborted) {
          throw new Error('İşlem iptal edildi.');
        }
        const reason =
          repairErr instanceof Error && repairErr.message.trim()
            ? compactDisplayText(repairErr.message, 120)
            : 'Onarım adımı yanıt vermedi';
        const noteMsg = `Senkron onarımı tamamlanamadı (${reason}); önceki en yüksek puanlı plan korundu.`;
        pushHandoffNote(noteMsg);
        pushFallbackNotice({
          agentId: fixerAgent,
          stageLabel: 'Senkron Onarım',
          kind: 'local_fallback',
          reason: noteMsg,
        });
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
          subtitles: allSubtitles,
          virtualClips,
          rulebook,
          evidenceGraph,
          intentSpec,
          userPrompt: options.prompt,
          format: authoritativeFormat,
          videoStyle: options.videoStyle,
          outputLanguage: pipelineOutputLanguage,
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
  const stage04Ms = recordPipelineStageEnd(
    'Stage04_QA',
    'Kalite Kontrol & Senkron',
    `rounds=${qaRoundsUsed}, repair=${repairPassUsed}`
  );
  recordLastSuccessfulStage({
    stageKey: 'Stage04_QA',
    label: 'Kalite Kontrol & Senkron',
    durationMs: stage04Ms,
    detail: qaReport?.summary || `${qaRoundsUsed} denetim turu`,
  });

  // ===== STEP 5: Metin & Kanca Yazarı Ajan (polishes copy WITHOUT altering plan order/durations/media) =====
  await yieldToMain();
  throwIfAborted(options.signal);
  recordPipelineStageStart('Stage05_Copywriter', 'Metin & Kanca Yazarı');
  if (copywriterEnabled && parsedRaw && !isLocalOnly && hasHealthyPoolForPlanning) {
    agentStatuses.copywriter = 'active';
    emit({
      phase: 'copywriting',
      activeAgent: 'copywriter',
      message: isHybrid
        ? 'Hibrit Metin & Kanca Yazarı başlık ve CTA alanlarını parlatıyor'
        : 'Metin & Kanca Yazarı başlık ve alanları güçlendiriyor',
      detail: 'Onaylanan sahne sırası, süre ve medya eşleşmesi korunarak metinler parlatılıyor',
      localWorkNote: isHybrid
        ? 'Yerel: Tüm alanlar kural/uzunluk sınırlarıyla dolu ve hazır'
        : undefined,
      aiSupportNote: 'AI Destek: Kanca, başlık ve kapanış yazıları akıcı hale getiriliyor',
      percent: 84,
    });

    try {
      const preCopyPlaced = applyDesignerAudioPlacements(
        speechClips,
        allSubtitles,
        parsedRaw.audioPlacements
      );
      const copyRes = await runStageWithTimeout<
        Awaited<ReturnType<typeof runCopywriterAgent>>
      >({
        stageTag: 'Stage05',
        label: 'copywriter_agent',
        timeoutMs: STAGE_03_06_AI_TIMEOUT_MS,
        parentSignal: options.signal,
        task: (stageSignal) =>
          runCopywriterAgent({
            draft: parsedRaw!,
            format: authoritativeFormat,
            outputLanguage: pipelineOutputLanguage,
            videoStyle: options.videoStyle,
            userPrompt: options.prompt,
            transcripts,
            virtualClips,
            speechClips: preCopyPlaced.speechClips,
            subtitles: preCopyPlaced.subtitles,
            rulebook,
            evidenceGraph,
            configs,
            allowFallback: options.allowFallback,
            legacyKeys,
            apiPool,
            session,
            signal: stageSignal,
          }),
      });
      // Faithfully lock Designer's approved scene order, durations, transitions, templates, media slots, and audio placements
      // Copy ONLY validated editable text fields + locked speechSegmentId (never spread arbitrary AI keys or timestamps)
      const titleCap = authoritativeFormat === '9:16' ? 110 : 150;
      const subCap = authoritativeFormat === '9:16' ? 200 : 260;
      const approvedScenes = Array.isArray(parsedRaw.scenes) ? parsedRaw.scenes : [];
      const polishedScenes = Array.isArray(copyRes.draft.scenes) ? copyRes.draft.scenes : [];
      const lockedScenes = approvedScenes.map((orig, idx) => {
        const pol = polishedScenes[idx];
        if (!pol) return orig;
        return {
          ...orig,
          title: typeof pol.title === 'string' && pol.title.trim() ? compactDisplayText(pol.title, titleCap) : orig.title,
          subtitle:
            typeof pol.subtitle === 'string' && pol.subtitle.trim()
              ? compactDisplayText(pol.subtitle, subCap)
              : orig.subtitle,
          kicker: typeof pol.kicker === 'string' && pol.kicker.trim() ? compactDisplayText(pol.kicker, 56) : orig.kicker,
          ...(pol.extraFields ? { extraFields: pol.extraFields } : {}),
          ...(orig.type === 'cards' && Array.isArray(pol.cards) ? { cards: pol.cards } : {}),
          ...(orig.type === 'list' && Array.isArray(pol.items) ? { items: pol.items } : {}),
          ...(orig.type === 'stat' && typeof pol.unitLabel === 'string' ? { unitLabel: pol.unitLabel } : {}),
          ...(orig.type === 'cta'
            ? {
                ...(typeof pol.channelName === 'string' ? { channelName: pol.channelName } : {}),
                ...(typeof pol.handle === 'string' ? { handle: pol.handle } : {}),
                ...(typeof pol.buttonText === 'string' ? { buttonText: pol.buttonText } : {}),
              }
            : {}),
          ...(pol.speechSegmentId ? { speechSegmentId: pol.speechSegmentId } : {}),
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
        pushModelSwitchIfAny('copywriter', 'Metin & Kanca Yazarı', copyRes.borrowedNote);
      }
    } catch (err) {
      if (options.signal?.aborted) {
        throw new Error('İşlem iptal edildi.');
      }
      agentStatuses.copywriter = 'delegated';
      const msg = summarizeVideoFallbackReason(err, session);
      agentNotes.copywriter = msg;
      pushHandoffNote(`Metin & Kanca Yazarı: ${msg}`);
      pushFallbackNotice({
        agentId: 'copywriter',
        stageLabel: 'Metin & Kanca Yazarı',
        kind: 'local_fallback',
        reason: msg,
      });
      agentsSummary.copywriter = 'Onaylı plandaki yerel metinler korundu.';
    }
  } else if (isLocalOnly) {
    const aiEnhanceCount = Array.isArray(parsedRaw?.scenes)
      ? parsedRaw!.scenes!.filter((s) => s.aiEnhanceCandidate).length
      : 0;
    agentStatuses.copywriter = 'done';
    agentsSummary.copywriter = `Yerel başlık ve kanca motoru tüm alanları doldurdu (0 API${aiEnhanceCount > 0 ? `, ${aiEnhanceCount} sahne Hibrit AI ile güçlendirilebilir` : ''}).`;
    agentNotes.copywriter = `Tüm şablon alanları dolduruldu${aiEnhanceCount > 0 ? ` · ${aiEnhanceCount} kanca/başlık AI’ye hazır` : ''}.`;
  } else {
    agentsSummary.copywriter = 'Kapalı — onaylı plandaki metinler korundu.';
  }

  // Final deterministic safety sweep for explicit forbidden words & central rule priorities 1-4
  const swept = enforceRulebookOnDraft(parsedRaw, rulebook);
  const prioritizedFinal = swept.draft
    ? enforceCentralRulePriorities({
        raw: swept.draft,
        rulebook,
        visualItems,
        mediaNotes: options.mediaNotes,
        speechClips,
        format: authoritativeFormat,
      })
    : null;
  parsedRaw = prioritizedFinal ? prioritizedFinal.draft : swept.draft;
  if (swept.strippedCount > 0) {
    pushHandoffNote(`Prompt kuralı uygulandı: ${swept.strippedCount} yasaklı ifade temizlendi.`);
  }
  if (prioritizedFinal && prioritizedFinal.conflictsResolved > 0) {
    prioritizedFinal.resolutionNotes.forEach((note) => pushHandoffNote(note));
  }

  // ===== STEP 5.5: Single-Pass Viewer Coherence Self-Audit (All Modes, Loop-Free) =====
  let coherenceEditorialNotes: string[] = [];
  if (parsedRaw) {
    const preAuditPlaced = applyDesignerAudioPlacements(
      speechClips,
      allSubtitles,
      parsedRaw.audioPlacements
    );
    const coherenceRes = runCoherenceSelfAuditPass({
      draft: parsedRaw,
      format: authoritativeFormat,
      videoStyle: options.videoStyle,
      rulebook,
      visualItems,
      mediaNotes: options.mediaNotes,
      contentCards,
      virtualClips,
      speechClips: preAuditPlaced.speechClips,
      subtitles: preAuditPlaced.subtitles,
      outputLanguage: pipelineOutputLanguage,
    });
    parsedRaw = coherenceRes.plan;
    coherenceEditorialNotes = coherenceRes.editorialNotes;
    if (coherenceRes.fixesApplied.length > 0) {
      repairPassUsed = true;
      pushHandoffNote(`Tek Turlu Mantık Denetimi: ${coherenceRes.fixesApplied.join(' ')}`);
    }
  }

  const stage05Ms = recordPipelineStageEnd(
    'Stage05_Copywriter',
    'Metin & Kanca Yazarı',
    `coherenceNotes=${coherenceEditorialNotes.length}`
  );
  recordLastSuccessfulStage({
    stageKey: 'Stage05_Copywriter',
    label: 'Metin & Kanca Yazarı',
    durationMs: stage05Ms,
    detail: agentsSummary.copywriter,
  });

  // ===== STEP 6: Ana Kurgu Yönetmeni Faithful Execution & Drift-Proof Subtitle Lock =====
  await yieldToMain();
  throwIfAborted(options.signal);
  recordPipelineStageStart('Stage06_Finalize', 'Ana Yönetmen & Bütünlük Kapısı');
  agentStatuses.director = 'active';
  emit({
    phase: 'validating',
    activeAgent: 'director',
    message: 'Ana Kurgu Yönetmeni onaylı planı projeye uyguluyor',
    detail: 'Ses yerleşimi, kelime kelime altyazı kilidi, kesit sınırları ve sahneler sabitleniyor',
    localWorkNote: 'Yerel: Altyazılar ses klip başlangıcına milisaniye kilitleniyor, ham medyalar korunuyor',
    percent: 94,
  });

  if (parsedRaw && Array.isArray(parsedRaw.scenes) && parsedRaw.scenes.length >= 3) {
    const family = inferBestTransitionFamilyFromScenes(parsedRaw.scenes, {
      videoStyle: options.videoStyle,
      format: authoritativeFormat,
      tempo: rulebook.tempo,
      prompt: options.prompt,
    });
    const normalizedTrans = enforceTransitionFamilyOnDraftScenes(parsedRaw.scenes, family);
    if (normalizedTrans.changedCount > 0) {
      parsedRaw = { ...parsedRaw, scenes: normalizedTrans.scenes };
    }
  }

  // ===== STEP 5.6: Intent Compliance Audit & Surgical Patch Loop (<= 2 rounds) =====
  let intentCompliance = undefined;
  if (parsedRaw) {
    const complianceRes = runIntentCompliancePatchLoop({
      draft: parsedRaw,
      intentSpec,
      rulebook,
      format: authoritativeFormat,
      speechClips,
      subtitles: allSubtitles,
      visualItems,
      mediaNotes: options.mediaNotes,
      contentCards,
      virtualClips,
      userPrompt: options.prompt,
      researchFacts,
      outputLanguage: pipelineOutputLanguage,
      maxRounds: 2,
    });
    parsedRaw = complianceRes.draft;
    intentCompliance = complianceRes.audit;
    coherenceEditorialNotes = [...coherenceEditorialNotes, complianceRes.audit.summaryText];
    if (complianceRes.audit.patchedSceneIndices.length > 0) {
      repairPassUsed = true;
      pushHandoffNote(complianceRes.audit.summaryText);
    }
  }

  // Final Zero-Prompt-Leak & Zero-Filename-Leak sweep across all scenes & screen copy before building validated plan
  if (parsedRaw) {
    parsedRaw = sweepPlanPromptLeaks({
      raw: parsedRaw,
      userPrompt: options.prompt,
      rulebook,
      subtitles: allSubtitles,
      contentCards,
      mediaNotes: options.mediaNotes,
      mediaFilenames: mediaItems.map((m) => m.name),
      outputLanguage: pipelineOutputLanguage,
    });
  }

  // ===== STEP 5.7: Zero Empty Scenes Guarantee (never force unrelated low-confidence stock in Zero Mode) =====
  if (parsedRaw && Array.isArray(parsedRaw.scenes) && visualItems.length > 0 && !isZeroMode) {
    const validVisualIds = new Set(visualItems.map((v) => v.id));
    const focalCycle: ReadonlyArray<{ x: number; y: number }> = [
      { x: 0.5, y: 0.45 },
      { x: 0.34, y: 0.42 },
      { x: 0.66, y: 0.54 },
      { x: 0.5, y: 0.32 },
      { x: 0.5, y: 0.66 },
    ];
    const preferredPool = visualItems.filter(
      (v) => !v.isTemporaryStock || !v.stockAttribution?.lowConfidence
    );
    const activePool = preferredPool.length > 0 ? preferredPool : visualItems;
    const heroItem =
      (zeroHeroMediaId ? activePool.find((v) => v.id === zeroHeroMediaId) : undefined) ??
      activePool[0];
    let firstMediaHandled = false;
    let emptyFilledCount = 0;

    parsedRaw.scenes = parsedRaw.scenes.map((sc, idx) => {
      if (sc.type !== 'media') return sc;
      const existingSlots = Array.isArray(sc.mediaSlots) ? sc.mediaSlots : [];
      const firstValid =
        existingSlots.length > 0 &&
        existingSlots[0]?.mediaId &&
        validVisualIds.has(existingSlots[0].mediaId);

      let nextSlots = existingSlots.map((sl) => ({ ...sl }));

      if (!firstValid) {
        const picked =
          !firstMediaHandled && isZeroMode && heroItem
            ? heroItem
            : activePool[idx % activePool.length];
        const focal = focalCycle[idx % focalCycle.length];
        console.info(
          `[ZeroMod] Boş sahne (${idx + 1}) odak kırpma ile dolduruldu: ${picked.id} (${focal.x}, ${focal.y})`
        );
        emptyFilledCount += 1;
        nextSlots = [
          {
            mediaId: picked.id,
            fileName: picked.name,
            startOffset: 0,
            muteVideo: speechClips.length > 0 && !sc.isSilentGameplay,
            focusX: focal.x,
            focusY: focal.y,
            kenBurns: picked.isTemporaryStock && picked.kind === 'image' ? true : undefined,
          },
        ];
      } else if (!firstMediaHandled && isZeroMode && heroItem) {
        // Put the highest-contrast clean clip in the opening 3 seconds for dramatic hook
        nextSlots[0] = {
          ...nextSlots[0],
          mediaId: heroItem.id,
          fileName: heroItem.name,
          startOffset: 0,
          kenBurns: heroItem.kind === 'image' ? true : undefined,
        };
      }

      firstMediaHandled = true;

      // Enable gentle geometry-only Ken Burns motion on Zero Mod stock photos
      let hasStockPhoto = false;
      nextSlots = nextSlots.map((sl, si) => {
        const vis = sl.mediaId ? visualItems.find((v) => v.id === sl.mediaId) : undefined;
        if (vis && vis.isTemporaryStock && vis.kind === 'image') {
          hasStockPhoto = true;
          const focal = focalCycle[(idx + si) % focalCycle.length];
          return {
            ...sl,
            focusX: sl.focusX ?? focal.x,
            focusY: sl.focusY ?? focal.y,
            kenBurns: true,
          };
        }
        return sl;
      });

      return {
        ...sc,
        ...(hasStockPhoto ? { kenBurns: true } : {}),
        mediaSlots: nextSlots,
      };
    });

    if (emptyFilledCount > 0) {
      pushHandoffNote(
        `Zero Mod: ${emptyFilledCount} boş medya sahnesi en temiz görsel ve farklı odak kırpmayla dolduruldu.`
      );
    }
  }

  const sceneDerivedPlacements = deriveSceneBoundAudioPlacements(
    Array.isArray(parsedRaw.scenes) ? parsedRaw.scenes : [],
    speechClips,
    parsedRaw.audioPlacements
  );

  const placementResult = applyDesignerAudioPlacements(
    speechClips,
    allSubtitles,
    sceneDerivedPlacements
  );
  timedIntents = remapTimedSceneIntentsAfterEdits({
    intents: timedIntents,
    prevSpeechClips: speechClips,
    nextSpeechClips: placementResult.speechClips,
    updatedSubtitles: placementResult.subtitles,
  });

  const result = validateAndBuildDirectorPlan({
    raw: parsedRaw,
    format: authoritativeFormat,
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
    rulebook,
    outputLanguage: pipelineOutputLanguage,
  });

  if (runMode === 'hybrid' && result.subtitles.length > 0) {
    result.scenes = applyHybridWindowTextGrounding(result.scenes, result.subtitles);
  }

  // Always honor explicit user music auto-duck toggle when bgMusic + speech coexist
  const explicitAutoDuck =
    options.wizardConfig?.bgMusicAutoDuck ?? options.bgMusicAutoDuck;
  const finalRecommendedAutoDuck =
    explicitAutoDuck !== undefined
      ? explicitAutoDuck
      : options.bgMusicMediaId && placementResult.speechClips.length > 0
        ? true
        : result.recommendedBgMusicAutoDuck;
  const finalRecommendedSubtitlesEnabled =
    options.wizardConfig?.subtitlesEnabled ?? options.subtitlesEnabled ?? true;
  const finalRecommendedSfxEnabled =
    options.wizardConfig?.sfxEnabled ?? options.sfxEnabled ?? true;

  const finalEndScreenSafeZoneEnabled =
    authoritativeFormat === '16:9'
      ? (options.wizardConfig?.endScreenSafeZoneEnabled ??
          options.endScreenSafeZoneEnabled ??
          true)
      : false;
  const finalCustomEndScreenBridge =
    options.wizardConfig?.customEndScreenBridgeText ?? options.customEndScreenBridgeText;

  // Apply shared HorizontalYouTubeProfile BEFORE the single final integrity gate so no stage mutates scenes afterward
  const tHoriz0 = Date.now();
  const horizontalRes = applyHorizontalYouTubeProfile({
    format: authoritativeFormat,
    outputLanguage: pipelineOutputLanguage,
    scenes: result.scenes,
    subtitles: result.subtitles,
    speechClips: result.speechClips,
    topicTitle: rulebook.mainTopic || options.prompt,
    intentSpec,
    evidenceGraph,
    endScreenSafeZoneEnabled: finalEndScreenSafeZoneEnabled,
    customEndScreenBridgeText: finalCustomEndScreenBridge,
  });
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `[Stage06] horizontal_profile (${Date.now() - tHoriz0}ms, applied=${horizontalRes.report.applied}, midRolls=${horizontalRes.report.midRollMarkers.length})`
  );
  result.scenes = horizontalRes.scenes;
  result.subtitles = horizontalRes.subtitles;
  const horizontalProfile = horizontalRes.report;

  // ===== STEP 6.5: Single Final Slot Hydration & Zero-Repeat Integrity Gate =====
  await yieldToMain();
  const integrityStartMs = Date.now();
  const finalTargetTemplatesCount =
    intentSpec.minTemplates ?? intentSpec.targetTemplates ?? undefined;
  const integrityRes = runFinalIntegrityGate({
    scenes: result.scenes,
    visualItems,
    researchFacts,
    subtitles: result.subtitles,
    userPrompt: options.prompt,
    rulebook,
    targetTemplatesCount: finalTargetTemplatesCount,
    heroMediaId: zeroHeroMediaId,
    outputLanguage: pipelineOutputLanguage,
  });
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `[Stage06] integrity_gate (${Date.now() - integrityStartMs}ms, scenes=${integrityRes.scenes.length}, strippedLeaks=${integrityRes.audit.filenameLeaksStripped ?? 0})`
  );
  result.scenes = integrityRes.scenes;
  const integrityAudit = integrityRes.audit;
  result.stats.sceneCount = integrityRes.scenes.length;
  result.stats.mediaSlotCount = integrityAudit.requiredMediaSlots;
  result.stats.uniqueMediaUsed = new Set(
    integrityRes.scenes.flatMap((sc) =>
      sc.type === 'media'
        ? (sc.mediaSlots ?? []).map((sl) => sl.mediaId).filter((id): id is string => Boolean(id))
        : []
    )
  ).size;

  const integrityNote = `Son Bütünlük Kapısı: ${integrityAudit.emptyMediaSlots} boş slot · ${integrityAudit.uniqueTemplatesUsed} farklı şablon (tekrar: ${integrityAudit.repeatedTemplatesCount}) · ${integrityAudit.adjacentRepeatedMediaCount} ardışık medya tekrarı · ${integrityAudit.repeatedTextCount} tekrarlanan yazı`;
  coherenceEditorialNotes = [...coherenceEditorialNotes, integrityNote];
  if (integrityAudit.emptyMediaSlots > 0) {
    const emptySlotWarn = `Uyarı: ${integrityAudit.emptyMediaSlots} boş medya yuvası tespit edildi; nötr/metin sahnesine dönüştürme uygulandı.`;
    pushHandoffNote(emptySlotWarn);
    pushDiagnosticLog('WARN', 'AIDirector', emptySlotWarn);
  }
  if (
    integrityAudit.hydratedSlotsCount > 0 ||
    integrityAudit.replacedTemplatesCount > 0 ||
    integrityAudit.replacedMediaCount > 0 ||
    integrityAudit.rewrittenTextsCount > 0
  ) {
    pushHandoffNote(
      `Bütünlük Kapısı onarımı: ${integrityAudit.hydratedSlotsCount} boş slot dolduruldu, ${integrityAudit.replacedTemplatesCount} şablon, ${integrityAudit.replacedMediaCount} medya, ${integrityAudit.rewrittenTextsCount} metin benzersizleştirildi.`
    );
  }

  // Record lightweight provenance snapshot for final visible scene fields so unexpected values are traceable without adb
  const provenanceSourceTag =
    isLocalOnly ? 'local' : result.subtitles.length > 0 ? 'transcript' : 'ai';
  result.scenes.forEach((sc, sIdx) => {
    recordSceneFieldsProvenance({
      sceneIndex: sIdx,
      sceneId: sc.id,
      templateId: sc.templateId,
      fields: {
        title: sc.title,
        subtitle: sc.subtitle,
        ...(sc.type === 'title' ? { kicker: sc.kicker } : {}),
        ...(sc.extraFields ?? {}),
      },
      source: provenanceSourceTag,
    });
  });
  const provenanceSummary = formatFieldProvenanceSummary(getFieldProvenanceLog(), 16);
  if (provenanceSummary) {
    pushDiagnosticLog('INFO', 'AIDirector', `field_provenance: ${provenanceSummary}`);
  }
  clearFieldProvenanceLog();

  // === Step 6.6: Build Narration Script FIRST (always before Zero Mode per-scene stock fetch) ===
  const narrationForStockAndTts = buildSafeNarrationScript({
    scenes: result.scenes,
    subtitles: result.subtitles,
    outputLanguage: pipelineOutputLanguage,
  });

  // === Step 6.6b (Zero Mod Narrative-First Stock Fetch): 2-3 focused queries per scene spokenText ===
  if (isZeroMode && zeroDeferredStockConfig) {
    recordPipelineStageStart('Stage06b_ZeroNarrativeStock', 'Zero Mod Sahne Bazlı Stok Arama');
    const sceneNarrationWindows = buildSceneNarrationStockWindows({
      scenes: result.scenes,
      sceneChunks: narrationForStockAndTts.sceneChunks,
      subtitles: result.subtitles,
    });
    const perSceneFocusedWindows = sceneNarrationWindows.map((win) => {
      const focused = buildFocusedSceneStockQueries(win.text, 3);
      return {
        ...win,
        subject: focused[0] || win.subject || '',
        action: focused[1] || win.action || '',
        context: focused[2] || win.context || '',
      };
    });

    if (perSceneFocusedWindows.some((w) => w.subject || w.action || w.context)) {
      emit({
        phase: 'fetching_stock',
        activeAgent: 'clipExtractor',
        message: 'Sahne anlatılarına göre telifsiz stok medya aranıyor…',
        detail: `${perSceneFocusedWindows.length} sahne için odaklı sorgular çalıştırılıyor (≤1080p)`,
        percent: 91,
      });
      const stockRes = await fetchStockMediaForZeroMode({
        prompt: '',
        intentSpec,
        researchFacts,
        transcriptWindows: perSceneFocusedWindows,
        targetFormat: authoritativeFormat,
        targetCount: zeroDeferredStockConfig.stockNeeded,
        pexelsApiKey: zeroDeferredStockConfig.pexelsKey,
        pixabayApiKey: zeroDeferredStockConfig.pixabayKey,
        geminiApiKey: zeroDeferredStockConfig.geminiKeyForQueries,
        strictRelevance: true,
        allowGenericMoodFallback: false,
        signal: options.signal,
        onProgress: (info) => {
          emit({
            phase: 'fetching_stock',
            activeAgent: 'clipExtractor',
            message: info.message,
            detail: info.detail,
            currentIndex: info.current,
            totalCount: info.total,
            percent: 91 + Math.round((info.current / Math.max(1, info.total)) * 3),
          });
        },
      });
      if (stockRes.aborted) {
        cleanupTemporaryStockMedia(stockRes.items);
        throwIfAborted(options.signal);
      }
      if (stockRes.items.length > 0) {
        addedMediaItems.push(...stockRes.items);
        visualItems = [...visualItems, ...stockRes.items];
        videoItems = visualItems.filter((m) => m.kind === 'video');
        imageItems = visualItems.filter((m) => m.kind === 'image');
        zeroHeroMediaId = stockRes.heroMediaId ?? stockRes.items[0]?.id;
        if (clipExtractorEnabled && agentStatuses.clipExtractor === 'skipped') {
          agentStatuses.clipExtractor = 'waiting';
        }
        const filteredCount =
          stockRes.rejectedByBlacklistCount + stockRes.rejectedByPixelCount;
        pushHandoffNote(
          `Zero Mod: Anlatı metninden türetilen sahne sorgularıyla ${stockRes.items.length} güvenilir stok medya eklendi (≤1080p${
            filteredCount > 0 ? `, ${filteredCount} düşük/kalitesiz aday elendi` : ''
          }).`
        );
      } else {
        pushHandoffNote(
          stockRes.warning ||
            'Zero Mod: Güvenilir eşleşen stok klip bulunamadığından nötr metin odaklı sahneler korundu.'
        );
      }
    } else {
      pushHandoffNote(
        'Zero Mod: Sahne anlatı metinlerinden odaklı arama terimi çıkmadığı için nötr metin sahneleri korundu.'
      );
    }

    const zeroStockMs = recordPipelineStageEnd(
      'Stage06b_ZeroNarrativeStock',
      'Zero Mod Sahne Bazlı Stok Arama',
      `stock=${addedMediaItems.length}, windows=${perSceneFocusedWindows.length}`
    );
    recordLastSuccessfulStage({
      stageKey: 'Stage06b_ZeroNarrativeStock',
      label: 'Zero Mod Sahne Bazlı Stok Arama',
      durationMs: zeroStockMs,
      detail: `${addedMediaItems.length} stok medya`,
    });
  }

  // === v1.0.76: Optional Natural AI TTS Narration (gemini-3.8-flash-lite-tts) ===
  // Strictly skips if user uploaded their own audio recording (user audio ALWAYS wins).
  const requestedTtsEnabled = Boolean(options.wizardConfig?.ttsEnabled ?? options.ttsEnabled);
  const resolvedTtsVoice = normalizeTtsVoice(
    options.wizardConfig?.ttsVoice ?? options.ttsVoice ?? DEFAULT_TTS_VOICE
  );
  const resolvedTtsTone = normalizeTtsTone(
    options.wizardConfig?.ttsTone ?? options.ttsTone ?? DEFAULT_TTS_TONE
  );
  const hasUserSpeechAudio = audioItems.length > 0;
  let finalVoiceoverSource: 'none' | 'user' | 'tts' = hasUserSpeechAudio ? 'user' : 'none';
  let ttsAudioBlob: Blob | null = null;
  let ttsDurationSec: number | undefined;
  let ttsCacheKey: string | null = null;
  let ttsCacheHit = false;
  let ttsWarning: string | null = null;

  if (shouldRunTtsForProject({ ttsEnabled: requestedTtsEnabled, hasUserAudio: hasUserSpeechAudio })) {
    const narration = narrationForStockAndTts;
    if (narration.fullText) {
      emit({
        phase: 'validating',
        activeAgent: 'copywriter',
        message: 'AI Seslendirme (TTS) hazırlanıyor...',
        detail: `${resolvedTtsVoice} · ${pipelineOutputLanguage.toUpperCase()} · Tek istek + disk önbellek`,
        percent: 94,
      });
      const ttsRes = await synthesizeGeminiTts({
        projectId: options.projectId || `wizard-${authoritativeFormat}`,
        text: narration.fullText,
        voiceName: resolvedTtsVoice,
        tone: resolvedTtsTone,
        language: pipelineOutputLanguage,
        apiPool: options.apiPool,
        signal: options.signal,
        onLog: (m) => pushHandoffNote(m),
      });
      ttsCacheKey = ttsRes.cacheKey;
      ttsCacheHit = ttsRes.cacheHit;

      if (ttsRes.ok && ttsRes.blob && ttsRes.durationSec && ttsRes.durationSec > 0) {
        const ttsMediaId = createId('tts_audio');
        const ttsMediaName = `AI Seslendirme (${resolvedTtsVoice} - ${pipelineOutputLanguage.toUpperCase()}).wav`;
        const ttsUrl =
          typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
            ? URL.createObjectURL(ttsRes.blob)
            : '';
        const ttsMediaItem: MediaItem = {
          id: ttsMediaId,
          name: ttsMediaName,
          kind: 'audio',
          mimeType: 'audio/wav',
          url: ttsUrl,
          size: ttsRes.sizeBytes ?? ttsRes.blob.size,
          duration: ttsRes.durationSec,
        };
        addedMediaItems.push(ttsMediaItem);
        const synced = buildTtsSpeechClipAndSubtitles({
          mediaId: ttsMediaId,
          mediaName: ttsMediaName,
          durationSec: ttsRes.durationSec,
          sceneChunks: narration.sceneChunks,
          fullText: narration.fullText,
          scenes: result.scenes,
        });
        result.speechClips = [synced.speechClip];
        result.subtitles = synced.subtitles;
        result.scenes = synced.alignedScenes;
        finalVoiceoverSource = 'tts';
        ttsAudioBlob = ttsRes.blob;
        ttsDurationSec = ttsRes.durationSec;
        pushHandoffNote(
          ttsRes.cacheHit
            ? `AI TTS önbellekten yüklendi (${resolvedTtsVoice}, ${ttsRes.durationSec.toFixed(1)} sn, 0 API çağrısı)`
            : `AI TTS üretildi (${resolvedTtsVoice}, ${ttsRes.durationSec.toFixed(1)} sn, ${ttsRes.apiCallsMade} istek)`
        );
      } else {
        ttsWarning = ttsRes.warning ?? null;
        if (ttsWarning) {
          pushHandoffNote(ttsWarning);
        }
      }
    }
  } else if (requestedTtsEnabled && hasUserSpeechAudio) {
    pushHandoffNote('Kullanıcı ses kaydı mevcut olduğu için AI TTS atlandı (kullanıcı sesi öncelikli).');
  }

  // === Step 6.7 (Zero Mod Unconditional Audio-Visual Sync + Neutral Fallback + Clean Attributions) ===
  // Runs unconditionally even when user audio / subtitles are absent, locking to TTS sceneChunks when present.
  if (isZeroMode) {
    const stockPool = visualItems.filter((v) => v.isTemporaryStock);
    if (stockPool.length > 0 || narrationForStockAndTts.sceneChunks.length > 0) {
      const zeroSync = alignZeroModeStockToSceneWindows({
        scenes: result.scenes,
        stockItems: stockPool,
        sceneChunks: narrationForStockAndTts.sceneChunks,
        subtitles: result.subtitles,
        ttsDurationSec,
      });
      result.scenes = zeroSync.scenes;
      if (zeroSync.matchedCount > 0 || zeroSync.neutralFallbackCount > 0) {
        pushHandoffNote(
          `Zero Mod senkron: ${zeroSync.matchedCount} sahne eşleşen stok medya ile kilitlendi` +
            (zeroSync.neutralFallbackCount > 0
              ? `, ${zeroSync.neutralFallbackCount} düşük güvenli sahne nötr metin sahnesine düşürüldü.`
              : '.')
        );
      }
      pushDiagnosticLog(
        'INFO',
        'AIDirector',
        `zero_mod_unconditional_sync matched=${zeroSync.matchedCount} neutral=${zeroSync.neutralFallbackCount} windows=${zeroSync.windows.length} ttsDur=${ttsDurationSec ?? 0}`
      );
    }
    stockAttributions = collectCleanStockAttributions(result.scenes, visualItems);
    result.stats.mediaSlotCount = result.scenes.filter((s) => s.type === 'media').length;
    result.stats.uniqueMediaUsed = new Set(
      result.scenes.flatMap((sc) =>
        sc.type === 'media'
          ? (sc.mediaSlots ?? []).map((sl) => sl.mediaId).filter((id): id is string => Boolean(id))
          : []
      )
    ).size;
  }

  // Compute offline royalty-free SFX events & dramatic Music Drop windows for ALL 4 modes
  const builtTimings = buildSceneTimings(result.scenes);
  const totalDurSec =
    builtTimings.length > 0 ? builtTimings[builtTimings.length - 1].end : result.stats.totalDurationSec;
  result.stats.sceneCount = result.scenes.length;
  result.stats.totalDurationSec = Math.round(totalDurSec * 10) / 10;
  if (horizontalProfile.applied) {
    pushHandoffNote(
      `Yatay YouTube Profili uygulandı: kanca uyumu %${horizontalProfile.hookPromiseScore}` +
        (horizontalProfile.staticSegmentsPatched > 0
          ? ` · ${horizontalProfile.staticSegmentsPatched} uzun sahne hareketlendirildi`
          : '') +
        (horizontalProfile.endScreenSafeZoneEnabled
          ? ` · Bitiş Ekranı Safe-Zone (${horizontalProfile.endScreenDurationSec} sn)`
          : '') +
        (horizontalProfile.midRollMarkers.length > 0
          ? ` · ${horizontalProfile.midRollMarkers.length} mid-roll noktası önerildi`
          : '')
    );
  }
  const plannedSfxEvents = finalRecommendedSfxEnabled
    ? generateTimelineSfxEvents({
        timings: builtTimings,
        speechClips: result.speechClips,
        evidenceGraph,
        sfxEnabled: true,
      })
    : [];
  const plannedMusicDrops = options.bgMusicMediaId
    ? detectMusicDropWindows({
        timings: builtTimings,
        totalDurationSec: totalDurSec,
        evidenceGraph,
      })
    : [];
  const calibratedBgMusicVol =
    options.bgMusicMediaId && result.speechClips.length > 0
      ? Math.min(result.recommendedBgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME, 0.26)
      : (result.recommendedBgMusicVolume ?? BG_MUSIC_AUTO_BASE_VOLUME);

  agentStatuses.director = 'done';
  agentsSummary.director = `${result.stats.sceneCount} sahne, ${result.stats.totalDurationSec} sn proje uygulandı`;

  const highMediaCount = contentCards.filter((c) => c.confidenceLevel === 'high').length;
  const uncertainMediaCount = contentCards.filter((c) => c.confidenceLevel === 'uncertain').length;
  const plannedScenesList = Array.isArray(parsedRaw.scenes) ? parsedRaw.scenes : [];
  const highSceneCount = plannedScenesList.filter((s) => s.matchConfidence === 'high').length;
  const uncertainSceneCount = plannedScenesList.filter((s) => s.matchConfidence === 'uncertain').length;
  const aiEnhanceSceneIndices = plannedScenesList
    .map((s, idx) => (s.aiEnhanceCandidate ? idx : -1))
    .filter((idx) => idx >= 0);

  const finalRunUsage = usageTracker.getSnapshot();
  if (!isLocalOnly || finalRunUsage.cacheHits > 0) {
    recordDailyUsage(finalRunUsage);
  }
  const hasAnyCacheHit =
    cacheSummary.transcriptHits +
      cacheSummary.videoAnalysisHits +
      cacheSummary.imageAnalysisHits +
      cacheSummary.visionTagHits >
    0;

  const finalDisabledPoolKeys = getSessionDisabledKeyNotes(session);

  const diagnosticSummary = buildDiagnosticSummary({
    mode: options.runMode ?? 'hybrid',
    contentCards,
    virtualClips,
    builtScenes: result.scenes,
    rawScenes: plannedScenesList,
    subtitles: result.subtitles,
    evidenceGraph,
    editorialNotes: coherenceEditorialNotes,
    cacheSummary: hasAnyCacheHit ? cacheSummary : undefined,
    cachedMediaKeySet,
    fallbackNotices: fallbackNotices.length > 0 ? fallbackNotices : undefined,
    disabledPoolKeys: finalDisabledPoolKeys.length > 0 ? finalDisabledPoolKeys : undefined,
    runUsage: finalRunUsage,
    uniqueTemplatesUsed: integrityAudit.uniqueTemplatesUsed,
    targetTemplatesCount: finalTargetTemplatesCount,
    emptyMediaSlots: integrityAudit.emptyMediaSlots,
    repeatedTemplatesCount: integrityAudit.repeatedTemplatesCount,
    adjacentRepeatedMediaCount: integrityAudit.adjacentRepeatedMediaCount,
    repeatedTextCount: integrityAudit.repeatedTextCount,
    horizontalProfile: horizontalProfile.applied ? horizontalProfile : undefined,
    midRollMarkers:
      horizontalProfile.midRollMarkers.length > 0 ? horizontalProfile.midRollMarkers : undefined,
  });

  const finalResult: DirectorPlanResult = {
    ...result,
    format: authoritativeFormat,
    recommendedBgMusicVolume: calibratedBgMusicVol,
    recommendedBgMusicAutoDuck: finalRecommendedAutoDuck,
    recommendedSfxEnabled: finalRecommendedSfxEnabled,
    sfxEvents: plannedSfxEvents,
    musicDrops: plannedMusicDrops.length > 0 ? plannedMusicDrops : undefined,
    midRollMarkers:
      horizontalProfile.midRollMarkers.length > 0 ? horizontalProfile.midRollMarkers : undefined,
    horizontalProfile: horizontalProfile.applied ? horizontalProfile : undefined,
    recommendedEndScreenSafeZoneEnabled: finalEndScreenSafeZoneEnabled,
    recommendedEndScreenBridgeText: horizontalProfile.endScreenBridgeText,
    recommendedSubtitlesEnabled: finalRecommendedSubtitlesEnabled,
    wizardConfig: options.wizardConfig,
    virtualClips,
    contentCards,
    designerPlanSummary,
    promptRulebook: rulebook,
    intentSpec,
    intentCompliance,
    timedIntents: timedIntents.length > 0 ? timedIntents : undefined,
    evidenceGraph,
    researchFacts: researchFacts.length > 0 ? researchFacts : undefined,
    addedMediaItems: addedMediaItems.length > 0 ? addedMediaItems : undefined,
    stockAttributions: stockAttributions.length > 0 ? stockAttributions : undefined,
    voiceoverSource: finalVoiceoverSource,
    ttsEnabled: requestedTtsEnabled,
    ttsVoice: resolvedTtsVoice,
    ttsTone: resolvedTtsTone,
    ttsWarning,
    ttsAudioBlob,
    ttsDurationSec,
    ttsCacheKey,
    ttsCacheHit,
    qaReport,
    qaRoundsUsed,
    agentsSummary,
    handoffNotes,
    confidenceSummary: {
      highMediaCount,
      uncertainMediaCount,
      highSceneCount,
      uncertainSceneCount,
      aiEnhanceSceneIndices,
    },
    diagnosticSummary,
  };

  const stage06Ms = recordPipelineStageEnd(
    'Stage06_Finalize',
    'Ana Yönetmen & Bütünlük Kapısı',
    `scenes=${finalResult.stats.sceneCount}, dur=${finalResult.stats.totalDurationSec}s`
  );
  recordLastSuccessfulStage({
    stageKey: 'Stage06_Finalize',
    label: 'Ana Yönetmen & Bütünlük Kapısı',
    durationMs: stage06Ms,
    detail: `${finalResult.stats.sceneCount} sahne · ${finalResult.stats.totalDurationSec} sn`,
  });

  throttledStageEmit.cancel();
  pushDiagnosticLog(
    'INFO',
    'AIDirector',
    `[Stage06] pipeline_ready (${Date.now() - pipelineStartMs}ms, scenes=${finalResult.stats.sceneCount}, dur=${finalResult.stats.totalDurationSec}s)`
  );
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
  } finally {
    cancelStage02Emit?.();
    throttledStageEmit.cancel();
    stopUiLagMonitor();
  }
}

/**
 * Derives non-overlapping audioPlacements anchored to owning scenes whenever
 * scenes explicitly carry `speechClipIds` / `speechClipId`, preserving silence gaps.
 */
function deriveSceneBoundAudioPlacements(
  rawScenes: DirectorPlanSceneRaw[],
  speechClips: SpeechClip[],
  existingPlacements?: PlannedAudioPlacement[]
): PlannedAudioPlacement[] | undefined {
  if (speechClips.length === 0) return existingPlacements;

  const sceneStartTimes: number[] = [];
  let cursor = 0;
  for (const sc of rawScenes) {
    sceneStartTimes.push(round3(cursor));
    const dur =
      typeof sc?.duration === 'number' && Number.isFinite(sc.duration)
        ? Math.max(1.5, Math.min(30, sc.duration))
        : 4;
    cursor = round3(cursor + dur);
  }

  const sceneBoundStarts = new Map<string, number>();
  const seenScenes = new Map<number, number>();
  for (let idx = 0; idx < rawScenes.length; idx++) {
    const sc = rawScenes[idx];
    const boundIds = [
      ...(Array.isArray(sc?.speechClipIds) ? sc.speechClipIds : []),
      ...(sc?.speechClipId ? [sc.speechClipId] : []),
    ].filter((id): id is string => typeof id === 'string' && id.trim().length > 0);
    if (boundIds.length === 0) continue;

    let localCursor = sceneStartTimes[idx] ?? 0;
    const prevEnd = seenScenes.get(idx);
    if (prevEnd !== undefined && prevEnd > localCursor) {
      localCursor = prevEnd;
    }
    for (const cid of boundIds) {
      if (sceneBoundStarts.has(cid)) continue;
      const clip = speechClips.find((c) => c.id === cid);
      if (!clip) continue;
      sceneBoundStarts.set(cid, round3(localCursor));
      localCursor = round3(localCursor + clip.durationSec + 0.25);
    }
    seenScenes.set(idx, localCursor);
  }

  if (sceneBoundStarts.size === 0) {
    return existingPlacements;
  }

  const merged: PlannedAudioPlacement[] = [];
  let fallbackCursor = 0;
  for (const clip of speechClips) {
    const boundStart = sceneBoundStarts.get(clip.id);
    const existing = existingPlacements?.find(
      (p) => (p.clipId && p.clipId === clip.id) || (p.mediaId && p.mediaId === clip.mediaId)
    );
    const candidateStart =
      boundStart !== undefined
        ? boundStart
        : existing && Number.isFinite(existing.timelineStartSec)
          ? existing.timelineStartSec
          : clip.timelineStartSec;
    const safeStart = round3(Math.max(fallbackCursor, candidateStart));
    merged.push({
      clipId: clip.id,
      mediaId: clip.mediaId,
      timelineStartSec: safeStart,
      reason: boundStart !== undefined ? 'Sahne konusuna doğrudan kilitlendi' : existing?.reason,
    });
    fallbackCursor = round3(safeStart + clip.durationSec + 0.15);
  }
  return merged;
}

function buildDiagnosticSummary(params: {
  mode: DirectorRunMode;
  contentCards: MediaContentCard[];
  virtualClips: VirtualVideoClip[];
  builtScenes: DirectorPlanResult['scenes'];
  rawScenes: DirectorPlanSceneRaw[];
  subtitles: SubtitleSegment[];
  evidenceGraph?: SceneEvidenceGraph;
  editorialNotes?: string[];
  cacheSummary?: CacheHitSummary;
  cachedMediaKeySet?: Set<string>;
  fallbackNotices?: StageFallbackNotice[];
  disabledPoolKeys?: AgentSessionDisabledKeyNote[];
  runUsage?: RunUsageSummary;
  uniqueTemplatesUsed?: number;
  targetTemplatesCount?: number;
  emptyMediaSlots?: number;
  repeatedTemplatesCount?: number;
  adjacentRepeatedMediaCount?: number;
  repeatedTextCount?: number;
  horizontalProfile?: HorizontalYouTubeReport;
  midRollMarkers?: MidRollMarker[];
}): AIDiagnosticSummary {
  const {
    mode,
    contentCards,
    virtualClips,
    builtScenes,
    rawScenes,
    subtitles,
    evidenceGraph,
    editorialNotes,
    cacheSummary,
    cachedMediaKeySet,
    fallbackNotices,
    disabledPoolKeys,
    runUsage,
    uniqueTemplatesUsed,
    targetTemplatesCount,
    emptyMediaSlots,
    repeatedTemplatesCount,
    adjacentRepeatedMediaCount,
    repeatedTextCount,
    horizontalProfile,
    midRollMarkers,
  } = params;
  const mediaTags: AIDiagnosticMediaEntry[] = [];
  const seenMedia = new Set<string>();

  for (const vc of virtualClips) {
    seenMedia.add(`${vc.mediaId}:${vc.id}`);
    const clipCacheKey = `${vc.mediaId}:${vc.startSec.toFixed(1)}-${vc.endSec.toFixed(1)}`;
    mediaTags.push({
      mediaId: vc.mediaId,
      displayName: `${vc.displayName} (${formatSecTimestamp(vc.startSec)}–${formatSecTimestamp(vc.endSec)})`,
      kind: 'video',
      contentTag: vc.contentTag || 'oynanış',
      summary: vc.description,
      visionVerified: vc.confidenceLevel === 'high' && mode !== 'local_only',
      fromCache: cachedMediaKeySet?.has(clipCacheKey) || undefined,
      startSec: vc.startSec,
      endSec: vc.endSec,
    });
  }
  for (const card of contentCards) {
    if (card.kind === 'audio') continue;
    if (card.kind === 'video' && virtualClips.some((vc) => vc.mediaId === card.mediaId)) {
      continue;
    }
    const k = `${card.mediaId}:${card.id}`;
    if (seenMedia.has(k)) continue;
    seenMedia.add(k);
    mediaTags.push({
      mediaId: card.mediaId,
      displayName: card.displayName,
      kind: card.kind,
      contentTag: card.contentTag || 'görsel',
      summary: card.summary,
      visionVerified: card.confidenceLevel === 'high' && mode !== 'local_only',
      fromCache: cachedMediaKeySet?.has(card.mediaId) || undefined,
      startSec: card.startSec,
      endSec: card.endSec,
    });
  }

  let cursor = 0;
  const scenes: AIDiagnosticSceneEntry[] = builtScenes.map((sc, idx) => {
    const startSec = round3(cursor);
    const endSec = round3(cursor + sc.duration);
    cursor = endSec;

    const raw = rawScenes[idx];
    const windowSubs = subtitles
      .filter((sub) => sub.endSec > startSec + 0.05 && sub.startSec < endSec - 0.05)
      .map((sub) => sub.words.map((w) => w.text).join(' ').trim())
      .filter(Boolean);

    const speechSummary =
      raw?.speechMatch?.trim() ||
      (windowSubs.length > 0
        ? compactDisplayText(windowSubs.join(' '), 160)
        : raw?.isSilentGameplay
          ? 'Konuşmasız yüksek enerjili oynanış penceresi'
          : 'Konuşmasız görsel / tipografi sahnesi');

    const selectionReason =
      raw?.visualSelectionReason?.trim() ||
      (sc.type === 'media'
        ? raw?.isSilentGameplay
          ? 'Yüksek enerjili aksiyon kesiti doğal ses ve yükseltilmiş müzikle seçildi'
          : raw?.topicTag
            ? `"${raw.topicTag}" konusuyla eşleşen görsel/kesit yerleştirildi`
            : 'Anlatım akışına uygun görsel sahne seçildi'
        : sc.type === 'title'
          ? 'Bölüm / açılış kancası için temiz tipografi şablonu kullanıldı'
          : sc.type === 'cta'
            ? 'Kapanış ve izleyici yönlendirmesi için CTA şablonu kullanıldı'
            : 'Konuşmaya uygun temiz bilgi/kart şablonu kullanıldı');

    const matchedEvidenceId =
      raw?.evidenceId ||
      evidenceGraph?.nodes[idx]?.sceneId;

    return {
      sceneIndex: idx,
      title: sc.title || `Sahne ${idx + 1}`,
      type: sc.type,
      startSec,
      endSec,
      speechSummary,
      selectionReason,
      ...(matchedEvidenceId ? { evidenceId: matchedEvidenceId } : {}),
      ...(raw?.templateReason ? { templateReason: raw.templateReason } : {}),
      topicTag: raw?.topicTag,
      isSilentGameplay: raw?.isSilentGameplay,
    };
  });

  const visionInspectedCount = mediaTags.filter((m) => m.visionVerified).length;

  return {
    runMode: mode,
    visionInspectedCount,
    totalVisualAssetsCount: mediaTags.length,
    mediaTags,
    scenes,
    ...(editorialNotes && editorialNotes.length > 0 ? { editorialNotes } : {}),
    ...(cacheSummary ? { cacheSummary } : {}),
    ...(fallbackNotices && fallbackNotices.length > 0 ? { fallbackNotices } : {}),
    ...(disabledPoolKeys && disabledPoolKeys.length > 0 ? { disabledPoolKeys } : {}),
    ...(runUsage ? { runUsage } : {}),
    ...(uniqueTemplatesUsed !== undefined ? { uniqueTemplatesUsed } : {}),
    ...(targetTemplatesCount !== undefined ? { targetTemplatesCount } : {}),
    ...(emptyMediaSlots !== undefined ? { emptyMediaSlots } : {}),
    ...(repeatedTemplatesCount !== undefined ? { repeatedTemplatesCount } : {}),
    ...(adjacentRepeatedMediaCount !== undefined ? { adjacentRepeatedMediaCount } : {}),
    ...(repeatedTextCount !== undefined ? { repeatedTextCount } : {}),
    ...(horizontalProfile ? { horizontalProfile } : {}),
    ...(midRollMarkers && midRollMarkers.length > 0 ? { midRollMarkers } : {}),
  };
}
