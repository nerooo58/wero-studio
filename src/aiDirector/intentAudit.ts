import { MediaItem, OutputLanguage, SceneType, VideoFormat } from '../types';
import { SpeechClip, SubtitleSegment } from '../subtitles/types';
import { getMediaSlotCount } from '../scenes/mediaSlots';
import { callGeminiMultimodal } from './agentProviders';
import { sanitizeWithRulebookDeep } from './editorialGuards';
import {
  FOCAL_CROP_PRESETS,
  buildDistinctCopyPair,
  extractDistinctFactSentences,
  getSceneTemplateKey,
  normalizeTurkishTextForDedup,
  pickHardUniqueTemplate,
} from './finalIntegrityGate';
import { compactDisplayText } from './localCopywriter';
import { sanitizePromptLeak, sweepPlanPromptLeaks } from './promptLeakSanitizer';
import {
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  DirectorVideoStyle,
  EditingIntentPacing,
  EditingIntentSpec,
  EditingIntentTone,
  EditingVideoType,
  IntentComplianceAuditResult,
  IntentComplianceItem,
  MediaContentCard,
  PromptRulebook,
  ResearchFact,
  VirtualVideoClip,
} from './types';

function uniqueClean(items: string[], maxCount = 12): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const clean = raw
      .replace(/^[\s"'“”‘’()[\],.;:!?-]+|[\s"'“”‘’()[\],.;:!?-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 2 || clean.length > 80) continue;
    const key = clean.toLocaleLowerCase('tr-TR');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

const EXCLUDE_STOP = new Set([
  'bunu',
  'şunu',
  'onları',
  'hiç',
  'asla',
  'sakın',
  'fazla',
  'gereksiz',
  'olmasın',
  'ekleme',
  'koyma',
  'kaldır',
  'kesme',
  'yazı',
  'sahne',
  'video',
  'görsel',
]);

function detectVideoType(
  lower: string,
  format: VideoFormat,
  videoStyle: DirectorVideoStyle
): EditingVideoType {
  if (/(devlog|geliştirme\s+günlüğü|kodlarken|oyun\s+yapımı|oyunumu\s+yap)/.test(lower)) {
    return 'devlog';
  }
  if (/(kıyas|karşılaştır|\bvs\b|farkları|hangisi\s+daha\s+iyi)/.test(lower)) {
    return 'comparison';
  }
  if (/(nasıl\s+yapılır|rehber|eğitim|kurulum|adım\s+adım|öğretici|tutorial)/.test(lower) || videoStyle === 'tutorial') {
    return 'tutorial';
  }
  if (/(belgesel|inceleme\s+dosyası|tarihçe|analiz\s+dosyası)/.test(lower) || videoStyle === 'documentary') {
    return 'documentary';
  }
  if (/(tanıtım|vitrin|showcase|ürün\s+gösterimi|özellikleri)/.test(lower)) {
    return 'showcase';
  }
  if (/(hik[aâ]ye|başından\s+sonuna|serüven|olay\s+örgüsü)/.test(lower)) {
    return 'story';
  }
  if (/(vlog|günlük|gezi|sohbet\s+videosu|kamera\s+arkası)/.test(lower)) {
    return 'vlog';
  }
  if (format === '9:16' || videoStyle === 'shorts_fast' || /(shorts|reels|tiktok|dikey)/.test(lower)) {
    return 'shorts';
  }
  return 'general';
}

function detectPacing(
  lower: string,
  format: VideoFormat,
  rulebook: PromptRulebook
): EditingIntentPacing {
  if (/(çok\s+hızlı|hızlı\s+geçiş|yüksek\s+tempo|tempolu|vurucu|shorts|reels)/.test(lower) || rulebook.tempo === 'fast') {
    return 'hizli';
  }
  if (/(sakin|yavaş|dingin|belgesel|rahat\s+tempo)/.test(lower) || rulebook.tempo === 'calm') {
    return 'sakin';
  }
  return format === '9:16' ? 'hizli' : 'dengeli';
}

function detectTone(
  lower: string,
  videoStyle: DirectorVideoStyle
): EditingIntentTone {
  if (/(komik|espri|mizah|eğlence|troll|gülünç)/.test(lower)) return 'mizahi';
  if (/(enerjik|heyecan|aksiyon|hype|bomba|coşkulu)/.test(lower) || videoStyle === 'shorts_fast') {
    return 'enerjik';
  }
  if (/(ciddi|resmi|belgesel|haber|derinlemesine|kurumsal)/.test(lower) || videoStyle === 'documentary') {
    return 'ciddi';
  }
  return 'samimi';
}

function extractOpeningHookMaxSec(lower: string, format: VideoFormat): number | null {
  const hookMatch = /ilk\s+(\d+(?:[.,]\d+)?)\s*(?:saniye(?:de)?|sn(?:de)?)/.exec(lower);
  if (hookMatch) {
    const val = Number.parseFloat(hookMatch[1].replace(',', '.'));
    if (Number.isFinite(val) && val >= 1.5 && val <= 10) {
      return Math.round(val * 10) / 10;
    }
  }
  return format === '9:16' ? 2.8 : 4.0;
}

function extractExplicitMaxDurationSec(lower: string, rulebook: PromptRulebook): number | null {
  const minCap = /(?:en\s+fazla|maksimum|max\.?|en\s+çok)?\s*(\d+(?:[.,]\d+)?)\s*(?:dakika|dk)\s*(?:altı|altında|geçmesin)?/i.exec(lower);
  if (minCap && /(?:altı|altında|geçmesin|en\s+fazla|maksimum|max\.?|en\s+çok)/.test(lower)) {
    const mins = Number.parseFloat(minCap[1].replace(',', '.'));
    if (Number.isFinite(mins) && mins >= 0.2 && mins <= 30) {
      return Math.round(mins * 60);
    }
  }
  const secCap = /(?:en\s+fazla|maksimum|max\.?|en\s+çok)?\s*(\d+(?:[.,]\d+)?)\s*(?:saniye|sn)\s*(?:altı|altında|geçmesin)?/i.exec(lower);
  if (secCap && /(?:altı|altında|geçmesin|en\s+fazla|maksimum|max\.?|en\s+çok)/.test(lower)) {
    const secs = Number.parseFloat(secCap[1].replace(',', '.'));
    if (Number.isFinite(secs) && secs >= 8 && secs <= 1800) {
      return Math.round(secs);
    }
  }
  return rulebook.targetDurationMaxSec;
}

function clampTemplateCount(n: number): number | null {
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  if (rounded < 2 || rounded > 60) return null;
  return rounded;
}

/**
 * Extracts explicit Turkish template-count constraints from user prompt:
 * - "en az 15 farklı şablon" -> minTemplates: 15
 * - "en fazla 10 şablon" -> maxTemplates: 10
 * - "12 ayrı şablon" -> targetTemplates: 12
 */
export function extractTemplateCountTargets(lower: string): {
  minTemplates: number | null;
  targetTemplates: number | null;
  maxTemplates: number | null;
} {
  let minTemplates: number | null = null;
  let targetTemplates: number | null = null;
  let maxTemplates: number | null = null;

  const minMatch =
    /en\s+az\s+(\d{1,2})\s+(?:farklı\s+|ayrı\s+|değişik\s+|çeşit\s+)?(?:şablon|sablon|template)/i.exec(lower);
  if (minMatch) {
    minTemplates = clampTemplateCount(Number.parseInt(minMatch[1], 10));
  }

  const maxMatch =
    /en\s+fazla\s+(\d{1,2})\s+(?:farklı\s+|ayrı\s+|değişik\s+|çeşit\s+)?(?:şablon|sablon|template)/i.exec(lower);
  if (maxMatch) {
    maxTemplates = clampTemplateCount(Number.parseInt(maxMatch[1], 10));
  }

  const allMatches = Array.from(
    lower.matchAll(/(\d{1,2})\s+(?:farklı\s+|ayrı\s+|değişik\s+|çeşit\s+)?(?:şablon|sablon|template)/gi)
  );
  for (const m of allMatches) {
    const idx = m.index ?? 0;
    const prefix = lower.slice(Math.max(0, idx - 12), idx);
    if (/(?:en\s+az|en\s+fazla)\s*$/i.test(prefix)) continue;
    const parsed = clampTemplateCount(Number.parseInt(m[1], 10));
    if (parsed !== null) {
      targetTemplates = parsed;
      break;
    }
  }

  return { minTemplates, targetTemplates, maxTemplates };
}

function sceneTemplateKey(sc: DirectorPlanSceneRaw): string {
  const type = sc.type || 'media';
  const tid =
    typeof sc.templateId === 'number' && Number.isFinite(sc.templateId) && sc.templateId >= 1
      ? Math.round(sc.templateId)
      : 1;
  return `${type}:${tid}`;
}

export function countUniqueTemplates(scenes: DirectorPlanSceneRaw[]): number {
  const used = new Set<string>();
  for (const sc of scenes) {
    used.add(sceneTemplateKey(sc));
  }
  return used.size;
}

/**
 * Parses a raw user editing prompt into a structured, deterministic `EditingIntentSpec`
 * with full Turkish negation, preservation, format, duration cap, hook, pacing, and tone extraction.
 */
export function parseEditingIntentSpec(params: {
  prompt: string;
  format: VideoFormat;
  videoStyle: DirectorVideoStyle;
  rulebook: PromptRulebook;
  mediaDisplayNames?: string[];
  explicitTargetDurationSec?: number | null;
}): EditingIntentSpec {
  const raw = (params.prompt || '').trim();
  const lower = raw.toLocaleLowerCase('tr-TR');

  const videoType = detectVideoType(lower, params.format, params.videoStyle);
  const pacing = detectPacing(lower, params.format, params.rulebook);
  const tone = detectTone(lower, params.videoStyle);
  const openingHookMaxSec = extractOpeningHookMaxSec(lower, params.format);
  const { minTemplates, targetTemplates, maxTemplates } = extractTemplateCountTargets(lower);

  const targetMaxDurationSec =
    params.explicitTargetDurationSec && params.explicitTargetDurationSec > 0
      ? Math.round(params.explicitTargetDurationSec * 1.15)
      : extractExplicitMaxDurationSec(lower, params.rulebook);
  const targetDurationSec =
    params.explicitTargetDurationSec && params.explicitTargetDurationSec > 0
      ? params.explicitTargetDurationSec
      : params.rulebook.targetDurationSec;
  const targetMinDurationSec =
    params.explicitTargetDurationSec && params.explicitTargetDurationSec > 0
      ? Math.round(params.explicitTargetDurationSec * 0.85)
      : params.rulebook.targetDurationMinSec;

  const mustIncludeRaw: string[] = [...(params.rulebook.requiredWords || [])];
  const mustExcludeRaw: string[] = [
    ...(params.rulebook.forbiddenWords || []),
    ...(params.rulebook.excludeVisualTags || []),
  ];
  const preserveRulesRaw: string[] = [];

  if (params.rulebook.keepUnbrokenSpeech) {
    preserveRulesRaw.push('Konuşma sesleri kesilmeden bütün korunsun');
  }
  if (params.rulebook.preferOriginalVideoAudio) {
    preserveRulesRaw.push('Oyun/tepki/gülüşme anlarında orijinal ses korunsun');
  }
  if (params.rulebook.noSilentBreaks) {
    preserveRulesRaw.push('Gereksiz uzun sessiz boşluklar eklenmesin');
  }

  const clauses = raw
    .split(/[\n.!?;,]+/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 3);

  for (const clause of clauses) {
    const cl = clause.toLocaleLowerCase('tr-TR');

    // Preservation clauses ("X kesme", "Y bölme", "Z kalsın", "dokunma")
    if (/(?:kesme|bölme|kapatma|silme|bozma|dokunma|koru|kalsın)/.test(cl)) {
      if (/(?:gülüş|kahkaha|tepki|konuşma|ses|müzik|sahne|orijinal)/.test(cl)) {
        preserveRulesRaw.push(compactDisplayText(clause, 64));
      }
      continue;
    }

    // Exclusion clauses ("X ekleme", "Y olmasın", "Z kaldır", "asla ...", "yasak", "hariç")
    if (/(?:ekleme|olmasın|koyma|kaldır|çıkar(?:t)?|kullanma|yazma|asla|yasak|hariç|istemiyorum)/.test(cl)) {
      const m = /(?:asla|sakın|lütfen|kesinlikle)?\s*["“'‘]?([a-zA-ZçğıöşüÇĞİÖŞÜ0-9\s_-]{2,34}?)["”'’]?\s*(?:kelime(?:si|sini)?|sahne(?:si|leri)?|kısmı)?\s*(?:ekleme|olmasın|koyma|kaldır|çıkar(?:t)?|kullanma|yazma|hariç|yasak|istemiyorum)/i.exec(
        clause
      );
      if (m) {
        const term = m[1].trim();
        const tl = term.toLocaleLowerCase('tr-TR');
        if (term.length >= 3 && !EXCLUDE_STOP.has(tl)) {
          mustExcludeRaw.push(term);
        }
      }
      continue;
    }

    // Inclusion clauses ("mutlaka X", "kesinlikle X", "X ekle", "X göster", "X olsun")
    if (/(?:mutlaka|kesinlikle|ekle|göster|vurgula|içersin)/.test(cl)) {
      const m = /(?:mutlaka|kesinlikle)?\s*["“'‘]?([a-zA-ZçğıöşüÇĞİÖŞÜ0-9\s_-]{2,36}?)["”'’]?\s*(?:mutlaka|kesinlikle)?\s*(?:ekle|göster|vurgula|geçsin|olsun|içersin)/i.exec(
        clause
      );
      if (m) {
        const term = m[1].trim();
        const tl = term.toLocaleLowerCase('tr-TR');
        if (
          term.length >= 3 &&
          !EXCLUDE_STOP.has(tl) &&
          !/(?:hızlı\s+geçiş|arka\s+plan|saniye|dakika|format|shorts|yatay|dikey)/.test(tl)
        ) {
          mustIncludeRaw.push(term);
        }
      }
    }
  }

  // Filter out exclusions if duplicated in inclusions
  const mustExclude = uniqueClean(mustExcludeRaw, 12);
  const excludeLower = new Set(mustExclude.map((e) => e.toLocaleLowerCase('tr-TR')));
  const mustInclude = uniqueClean(
    mustIncludeRaw.filter((inc) => !excludeLower.has(inc.toLocaleLowerCase('tr-TR'))),
    10
  );
  const preserveRules = uniqueClean(preserveRulesRaw, 8);

  const hookStyle =
    openingHookMaxSec && openingHookMaxSec <= 3
      ? 'İlk 2-3 sn içinde merak uyandıran sert kanca ve güçlü görsel'
      : tone === 'mizahi'
        ? 'Eğlenceli ve şaşırtıcı kanca başlığı'
        : videoType === 'tutorial'
          ? 'Net problem ve somut çözüm vaadiyle giriş'
          : 'Merak uyandıran hızlı açılış kancası';

  const ctaStyle = /yorum/.test(lower)
    ? 'Yorum sorusu odaklı kapanış'
    : /abone/.test(lower)
      ? 'Abone ol vurgulu sade kapanış'
      : /takip/.test(lower)
        ? 'Takip çağrılı kapanış'
        : 'Temiz, kısa teşekkür ve devam çağrısı';

  const musicMood =
    tone === 'enerjik' || pacing === 'hizli'
      ? 'Yüksek tempolu ritmik arka plan (konuşmada otomatik düşer)'
      : tone === 'ciddi' || pacing === 'sakin'
        ? 'Düşük yoğunluklu sinematik atmosfer'
        : 'Sıcak ve akıcı arka plan ritmi';

  const subtitleDensity: EditingIntentSpec['subtitleDensity'] =
    params.format === '9:16' || pacing === 'hizli' ? 'yogun' : pacing === 'sakin' ? 'az' : 'dengeli';

  return {
    videoType,
    aspectRatio: params.format,
    targetDurationSec,
    targetMinDurationSec,
    targetMaxDurationSec,
    openingHookMaxSec,
    pacing,
    tone,
    mustInclude,
    mustExclude,
    preserveRules,
    hookStyle,
    ctaStyle,
    musicMood,
    subtitleDensity,
    minTemplates,
    targetTemplates,
    maxTemplates,
  };
}

/**
 * Optional lightweight AI refinement using ONLY `gemini-3.5-flash-lite` in Hybrid/Full AI modes
 * when deterministic extraction sees rich natural-language nuances. Never blocks or fails the pipeline.
 */
export async function refineEditingIntentSpecWithAI(params: {
  spec: EditingIntentSpec;
  prompt: string;
  geminiApiKey?: string;
  signal?: AbortSignal;
}): Promise<EditingIntentSpec> {
  const key = params.geminiApiKey?.trim();
  const promptText = params.prompt.trim();
  if (!key || promptText.length < 28) {
    return params.spec;
  }

  try {
    const res = await callGeminiMultimodal({
      apiKey: key,
      systemInstruction:
        'Sen Wero Studio prompt çözümleyicisisin. Kullanıcı promptundan yapılandırılmış kurgu niyetini çıkar. Yalnızca geçerli JSON döndür. Mevcut mustExclude yasaklarını asla kaldırma.',
      userPrompt: `Prompt: "${promptText.slice(0, 600)}"
Mevcut çıkarım: ${JSON.stringify({
        videoType: params.spec.videoType,
        pacing: params.spec.pacing,
        tone: params.spec.tone,
        mustInclude: params.spec.mustInclude,
        mustExclude: params.spec.mustExclude,
        preserveRules: params.spec.preserveRules,
      })}
Sadece geliştirilecek alanları JSON döndür:
{ "videoType": "devlog|shorts|tutorial|showcase|story|vlog|comparison|documentary|general", "pacing": "hizli|dengeli|sakin", "tone": "enerjik|samimi|ciddi|mizahi", "mustInclude": [], "mustExclude": [], "preserveRules": [], "hookStyle": "...", "ctaStyle": "..." }`,
      timeoutMs: 7000,
      signal: params.signal,
    });

    const cleaned = (res.text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    const s = cleaned.indexOf('{');
    const e = cleaned.lastIndexOf('}');
    if (s === -1 || e <= s) return params.spec;
    const parsed = JSON.parse(cleaned.slice(s, e + 1)) as Partial<EditingIntentSpec>;

    const validTypes = new Set<EditingVideoType>([
      'devlog', 'shorts', 'tutorial', 'showcase', 'story', 'vlog', 'comparison', 'documentary', 'general',
    ]);
    const validPacings = new Set<EditingIntentPacing>(['hizli', 'dengeli', 'sakin']);
    const validTones = new Set<EditingIntentTone>(['enerjik', 'samimi', 'ciddi', 'mizahi']);

    const mergedExclude = uniqueClean([
      ...params.spec.mustExclude,
      ...(Array.isArray(parsed.mustExclude) ? parsed.mustExclude.filter((x): x is string => typeof x === 'string') : []),
    ], 12);
    const excludeSet = new Set(mergedExclude.map((x) => x.toLocaleLowerCase('tr-TR')));
    const mergedInclude = uniqueClean([
      ...params.spec.mustInclude,
      ...(Array.isArray(parsed.mustInclude) ? parsed.mustInclude.filter((x): x is string => typeof x === 'string') : []),
    ].filter((x) => !excludeSet.has(x.toLocaleLowerCase('tr-TR'))), 10);

    return {
      ...params.spec,
      videoType: parsed.videoType && validTypes.has(parsed.videoType) ? parsed.videoType : params.spec.videoType,
      pacing: parsed.pacing && validPacings.has(parsed.pacing) ? parsed.pacing : params.spec.pacing,
      tone: parsed.tone && validTones.has(parsed.tone) ? parsed.tone : params.spec.tone,
      mustInclude: mergedInclude,
      mustExclude: mergedExclude,
      preserveRules: uniqueClean([
        ...params.spec.preserveRules,
        ...(Array.isArray(parsed.preserveRules) ? parsed.preserveRules.filter((x): x is string => typeof x === 'string') : []),
      ], 8),
      hookStyle: typeof parsed.hookStyle === 'string' && parsed.hookStyle.trim().length >= 6 ? compactDisplayText(parsed.hookStyle, 90) : params.spec.hookStyle,
      ctaStyle: typeof parsed.ctaStyle === 'string' && parsed.ctaStyle.trim().length >= 6 ? compactDisplayText(parsed.ctaStyle, 90) : params.spec.ctaStyle,
    };
  } catch {
    return params.spec;
  }
}

function collectSceneVisibleText(sc: DirectorPlanSceneRaw): string {
  const parts: string[] = [
    sc.kicker ?? '',
    sc.title ?? '',
    sc.subtitle ?? '',
    sc.topicTag ?? '',
    sc.channelName ?? '',
    sc.buttonText ?? '',
  ];
  if (sc.extraFields) {
    for (const val of Object.values(sc.extraFields)) {
      if (typeof val === 'string') parts.push(val);
    }
  }
  if (Array.isArray(sc.cards)) {
    for (const c of sc.cards) {
      parts.push(c.label ?? '', c.title ?? '', c.description ?? '');
    }
  }
  if (Array.isArray(sc.items)) {
    for (const it of sc.items) {
      parts.push(it.title ?? '', it.value ?? '');
    }
  }
  return parts.join(' ').trim();
}

/**
 * Audits an assembled `DirectorPlanRaw` against every rule in `EditingIntentSpec`:
 * `mustInclude`, `mustExclude`, `preserveRules`, `aspectRatio`, and `targetDurationSec` (`targetMaxDurationSec`).
 */
export function auditPlanAgainstIntentSpec(params: {
  draft: DirectorPlanRaw;
  intentSpec: EditingIntentSpec;
  format: VideoFormat;
  speechClips: SpeechClip[];
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
}): IntentComplianceAuditResult {
  const scenes = Array.isArray(params.draft.scenes) ? params.draft.scenes : [];
  const items: IntentComplianceItem[] = [];

  // 1. Aspect Ratio check
  const ratioOk = params.format === params.intentSpec.aspectRatio;
  items.push({
    id: 'aspect-ratio',
    category: 'aspectRatio',
    rule: `Hedef format ${params.intentSpec.aspectRatio}`,
    passed: ratioOk,
    detail: ratioOk
      ? `Zaman çizelgesi ${params.format} formatıyla uyumlu.`
      : `Beklenen ${params.intentSpec.aspectRatio} yerine ${params.format} algılandı.`,
    offendingSceneIndices: [],
  });

  // 2. Target Duration / Max Cap check (e.g. "1 dk altı", "45 sn")
  const totalDur = scenes.reduce((sum, s) => sum + (Number(s.duration) || 4), 0);
  const maxCap = params.intentSpec.targetMaxDurationSec;
  const targetSec = params.intentSpec.targetDurationSec;
  const speechMinDur = params.speechClips.reduce((s, c) => s + c.durationSec, 0);

  if (maxCap !== null && maxCap > 0) {
    // Do not penalize if unbroken speech itself is longer than cap
    const effectiveCap = Math.max(maxCap, speechMinDur > 0 ? speechMinDur + 2.5 : maxCap);
    const ok = totalDur <= effectiveCap + 1.5;
    const offending: number[] = [];
    if (!ok) {
      for (let i = 0; i < scenes.length; i++) {
        if (!scenes[i].speechClipIds?.length && !scenes[i].speechClipId) {
          offending.push(i);
        }
      }
      if (offending.length === 0 && scenes.length > 0) offending.push(scenes.length - 1);
    }
    items.push({
      id: 'duration-cap',
      category: 'targetDuration',
      rule: `Toplam süre <= ${maxCap} sn`,
      passed: ok,
      detail: ok
        ? `Toplam süre (${totalDur.toFixed(1)} sn) hedef sınır içinde.`
        : `Toplam süre (${totalDur.toFixed(1)} sn) üst sınırı (${maxCap} sn) aşıyor.`,
      offendingSceneIndices: offending,
    });
  } else if (targetSec !== null && targetSec > 0) {
    const minOk = Math.max(8, targetSec * 0.72);
    const maxOk = Math.max(targetSec * 1.25, speechMinDur + 4);
    const ok = totalDur >= minOk && totalDur <= maxOk;
    items.push({
      id: 'duration-target',
      category: 'targetDuration',
      rule: `Hedef süre ~${targetSec} sn`,
      passed: ok,
      detail: ok
        ? `Toplam süre (${totalDur.toFixed(1)} sn) hedefe uyumlu.`
        : `Toplam süre (${totalDur.toFixed(1)} sn) hedef ${targetSec} sn bandından sapıyor.`,
      offendingSceneIndices: ok || scenes.length === 0 ? [] : [scenes.length - 1],
    });
  }

  // 3. Opening Hook Timing check ("ilk 3 sn")
  if (params.intentSpec.openingHookMaxSec !== null && scenes.length > 0) {
    const firstDur = Number(scenes[0].duration) || 3;
    const hookOk = firstDur <= params.intentSpec.openingHookMaxSec + 1.2;
    items.push({
      id: 'opening-hook',
      category: 'targetDuration',
      rule: `Açılış kancası <= ${params.intentSpec.openingHookMaxSec} sn`,
      passed: hookOk,
      detail: hookOk
        ? `Açılış sahnesi ${firstDur.toFixed(1)} sn ile hızlı kanca kuruyor.`
        : `Açılış sahnesi (${firstDur.toFixed(1)} sn) ${params.intentSpec.openingHookMaxSec} sn hedefini aşıyor.`,
      offendingSceneIndices: hookOk ? [] : [0],
    });
  }

  // 4. mustInclude check (every required concept appears in visible scene copy or matched tags/media)
  const fullSceneContent = scenes
    .map((sc) => {
      const slotTags = (sc.mediaSlots || [])
        .map((sl) => `${sl.contentTag || ''} ${sl.fileName || ''}`)
        .join(' ');
      return `${collectSceneVisibleText(sc)} ${slotTags}`;
    })
    .join(' ')
    .toLocaleLowerCase('tr-TR');

  for (let i = 0; i < params.intentSpec.mustInclude.length; i++) {
    const term = params.intentSpec.mustInclude[i];
    const tl = term.toLocaleLowerCase('tr-TR');
    const found = fullSceneContent.includes(tl);
    items.push({
      id: `must-include-${i}`,
      category: 'mustInclude',
      rule: `Zorunlu öğe: "${term}"`,
      passed: found,
      detail: found
        ? `"${term}" sahne içeriğinde yer alıyor.`
        : `"${term}" hiçbir sahnede görünmüyor.`,
      offendingSceneIndices: found || scenes.length === 0 ? [] : [0],
    });
  }

  // 5. mustExclude check (forbidden terms & excluded media tags must NEVER appear)
  for (let i = 0; i < params.intentSpec.mustExclude.length; i++) {
    const term = params.intentSpec.mustExclude[i];
    const tl = term.toLocaleLowerCase('tr-TR');
    const offending: number[] = [];
    scenes.forEach((sc, idx) => {
      const text = collectSceneVisibleText(sc).toLocaleLowerCase('tr-TR');
      const slotTags = (sc.mediaSlots || [])
        .map((sl) => {
          const note = sl.mediaId ? params.mediaNotes[sl.mediaId]?.note || '' : '';
          return `${sl.contentTag || ''} ${sl.fileName || ''} ${note}`;
        })
        .join(' ')
        .toLocaleLowerCase('tr-TR');
      if (text.includes(tl) || slotTags.includes(tl)) {
        offending.push(idx);
      }
    });
    const ok = offending.length === 0;
    items.push({
      id: `must-exclude-${i}`,
      category: 'mustExclude',
      rule: `Hariç / Yasaklı: "${term}"`,
      passed: ok,
      detail: ok
        ? `"${term}" hiçbir sahnede kullanılmadı.`
        : `"${term}" ${offending.map((x) => x + 1).join(', ')}. sahne(ler)de bulundu.`,
      offendingSceneIndices: offending,
    });
  }

  // 6. preserveRules check (speech clips attached / unbroken, original audio flag if requested)
  if (params.speechClips.length > 0) {
    const referencedClipIds = new Set<string>();
    for (const sc of scenes) {
      if (sc.speechClipId) referencedClipIds.add(sc.speechClipId);
      if (Array.isArray(sc.speechClipIds)) {
        for (const id of sc.speechClipIds) referencedClipIds.add(id);
      }
    }
    const allAttached = params.speechClips.every((c) => referencedClipIds.has(c.id));
    items.push({
      id: 'preserve-speech',
      category: 'preserveRules',
      rule: 'Konuşma kliplerini eksiksiz koru',
      passed: allAttached,
      detail: allAttached
        ? `Tüm (${params.speechClips.length}) konuşma klibi zaman çizelgesine bağlı.`
        : 'Bazı konuşma klipleri sahnelere bağlı görünmüyor.',
      offendingSceneIndices: allAttached || scenes.length === 0 ? [] : [Math.min(1, scenes.length - 1)],
    });
  }

  // 7. Template Diversity hard constraint (minTemplates / targetTemplates / maxTemplates + no adjacent duplicates)
  const uniqueTemplatesUsed = countUniqueTemplates(scenes);
  const requestedTarget =
    params.intentSpec.minTemplates ?? params.intentSpec.targetTemplates ?? null;
  const maxFeasibleByDuration = Math.max(1, Math.floor(totalDur / 1.8));
  const adjacentDupIndices: number[] = [];
  for (let i = 1; i < scenes.length; i += 1) {
    if (sceneTemplateKey(scenes[i]) === sceneTemplateKey(scenes[i - 1])) {
      adjacentDupIndices.push(i);
    }
  }

  if (requestedTarget !== null && requestedTarget > 0) {
    const effectiveRequired = Math.min(requestedTarget, maxFeasibleByDuration);
    const ok = uniqueTemplatesUsed >= effectiveRequired && adjacentDupIndices.length === 0;
    const offending = new Set<number>(adjacentDupIndices);
    if (uniqueTemplatesUsed < effectiveRequired) {
      // Flag scenes that repeat an already-used template, or longest scenes for splitting
      const seenTpl = new Set<string>();
      scenes.forEach((sc, idx) => {
        const key = sceneTemplateKey(sc);
        if (seenTpl.has(key)) offending.add(idx);
        seenTpl.add(key);
      });
      if (offending.size === 0 && scenes.length > 0) {
        const longestIdx = scenes
          .map((s, idx) => ({ idx, dur: Number(s.duration) || 3 }))
          .sort((a, b) => b.dur - a.dur)[0].idx;
        offending.add(longestIdx);
      }
    }
    items.push({
      id: 'template-diversity-min',
      category: 'templateDiversity',
      rule: `En az ${requestedTarget} farklı şablon`,
      passed: ok,
      detail: ok
        ? `Kullanılan farklı şablon: ${uniqueTemplatesUsed} / Hedef: ${requestedTarget}`
        : `Kullanılan farklı şablon: ${uniqueTemplatesUsed} / Hedef: ${requestedTarget} (süreye göre uygulanabilir min: ${effectiveRequired})`,
      offendingSceneIndices: Array.from(offending).sort((a, b) => a - b),
    });
  } else if (adjacentDupIndices.length > 0) {
    items.push({
      id: 'template-diversity-adjacent',
      category: 'templateDiversity',
      rule: 'Ardışık sahnelerde aynı şablon tekrarlanmasın',
      passed: false,
      detail: `${adjacentDupIndices.map((i) => i + 1).join(', ')}. sahne öncekiyle aynı şablonu kullanıyor.`,
      offendingSceneIndices: adjacentDupIndices,
    });
  }

  if (
    params.intentSpec.maxTemplates !== null &&
    params.intentSpec.maxTemplates !== undefined &&
    params.intentSpec.maxTemplates > 0
  ) {
    const capTpl = params.intentSpec.maxTemplates;
    const ok = uniqueTemplatesUsed <= capTpl;
    items.push({
      id: 'template-diversity-max',
      category: 'templateDiversity',
      rule: `En fazla ${capTpl} farklı şablon`,
      passed: ok,
      detail: ok
        ? `Kullanılan farklı şablon (${uniqueTemplatesUsed}) üst sınır (${capTpl}) içinde.`
        : `Kullanılan farklı şablon (${uniqueTemplatesUsed}) üst sınırı (${capTpl}) aşıyor.`,
      offendingSceneIndices: [],
    });
  }

  const passedCount = items.filter((it) => it.passed).length;
  const scorePct = items.length > 0 ? Math.round((passedCount / items.length) * 100) : 100;
  const diversityFailed = items.some((it) => it.category === 'templateDiversity' && !it.passed);

  return {
    scorePct,
    passed: scorePct >= 95 && !diversityFailed,
    roundsUsed: 0,
    items,
    patchedSceneIndices: [],
    uniqueTemplatesUsed,
    ...(requestedTarget !== null && requestedTarget > 0
      ? { targetTemplatesCount: requestedTarget }
      : {}),
    summaryText:
      requestedTarget !== null && requestedTarget > 0
        ? `Niyet Uyumu: %${scorePct} · Kullanılan farklı şablon: ${uniqueTemplatesUsed} / Hedef: ${requestedTarget}`
        : items.length === 0
          ? 'Niyet uyumu %100'
          : `Niyet Uyumu: %${scorePct} (${passedCount}/${items.length} kural karşılandı)`,
  };
}

/**
 * Targeted Intent Compliance Patch Loop (max 2 rounds):
 * Evaluates the assembled plan against `EditingIntentSpec` and surgically repairs
 * ONLY offending scenes without regenerating healthy scenes, aiming for >= 95% compliance.
 */
export function runIntentCompliancePatchLoop(params: {
  draft: DirectorPlanRaw;
  intentSpec: EditingIntentSpec;
  rulebook: PromptRulebook;
  format: VideoFormat;
  speechClips: SpeechClip[];
  subtitles: SubtitleSegment[];
  visualItems: MediaItem[];
  mediaNotes: Record<string, DirectorMediaNote>;
  contentCards: MediaContentCard[];
  virtualClips: VirtualVideoClip[];
  userPrompt: string;
  researchFacts?: ResearchFact[];
  maxRounds?: number;
  outputLanguage?: OutputLanguage;
}): {
  draft: DirectorPlanRaw;
  audit: IntentComplianceAuditResult;
} {
  const outputLanguage: OutputLanguage = params.outputLanguage === 'en' ? 'en' : 'tr';
  const isEn = outputLanguage === 'en';
  const maxRounds = Math.min(2, Math.max(1, params.maxRounds ?? 2));
  let currentDraft: DirectorPlanRaw = {
    ...params.draft,
    scenes: Array.isArray(params.draft.scenes)
      ? params.draft.scenes.map((sc) => ({ ...sc }))
      : [],
  };
  const patchedIndices = new Set<number>();
  let latestAudit = auditPlanAgainstIntentSpec({
    draft: currentDraft,
    intentSpec: params.intentSpec,
    format: params.format,
    speechClips: params.speechClips,
    visualItems: params.visualItems,
    mediaNotes: params.mediaNotes,
  });

  const hasFailedDiversityInitially = latestAudit.items.some(
    (it) => it.category === 'templateDiversity' && !it.passed
  );
  if (
    (latestAudit.scorePct >= 95 && !hasFailedDiversityInitially) ||
    !currentDraft.scenes ||
    currentDraft.scenes.length === 0
  ) {
    return { draft: currentDraft, audit: latestAudit };
  }

  let roundsUsed = 0;
  for (let round = 1; round <= maxRounds; round++) {
    const hasFailedDiversity = latestAudit.items.some(
      (it) => it.category === 'templateDiversity' && !it.passed
    );
    if (latestAudit.scorePct >= 95 && !hasFailedDiversity) break;
    roundsUsed = round;

    const scenes = currentDraft.scenes!;
    let touchedAny = false;

    for (const item of latestAudit.items) {
      if (item.passed) continue;

      if (item.category === 'mustExclude') {
        const term = item.rule.replace(/^Hariç \/ Yasaklı:\s*"|"$|/g, '').replace(/"$/g, '').trim();
        const termEscaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = termEscaped ? new RegExp(termEscaped, 'gi') : null;

        for (const sIdx of item.offendingSceneIndices) {
          const sc = scenes[sIdx];
          if (!sc) continue;
          patchedIndices.add(sIdx);
          touchedAny = true;

          // Strip excluded term from text fields
          if (re) {
            if (sc.title) sc.title = sanitizeWithRulebookDeep(sc.title.replace(re, '').replace(/\s+/g, ' ').trim(), params.rulebook) || (isEn ? 'Featured Moment' : 'Öne Çıkan An');
            if (sc.subtitle) sc.subtitle = sanitizeWithRulebookDeep(sc.subtitle.replace(re, '').replace(/\s+/g, ' ').trim(), params.rulebook);
            if (sc.kicker) sc.kicker = sc.kicker.replace(re, '').replace(/\s+/g, ' ').trim();
            if (sc.topicTag && re.test(sc.topicTag)) sc.topicTag = isEn ? 'scene' : 'sahne';
          }

          // Replace media slot if its tag/note violates mustExclude
          if (Array.isArray(sc.mediaSlots) && sc.mediaSlots.length > 0 && term) {
            const tl = term.toLocaleLowerCase('tr-TR');
            const safeCard = params.contentCards.find((c) => {
              if (c.kind === 'audio') return false;
              const hay = `${c.contentTag} ${c.displayName} ${c.summary}`.toLocaleLowerCase('tr-TR');
              return !hay.includes(tl);
            });
            sc.mediaSlots = sc.mediaSlots.map((sl) => {
              const note = sl.mediaId ? params.mediaNotes[sl.mediaId]?.note || '' : '';
              const slotHay = `${sl.contentTag || ''} ${sl.fileName || ''} ${note}`.toLocaleLowerCase('tr-TR');
              if (!slotHay.includes(tl)) return sl;
              if (safeCard) {
                const matchedMedia = params.visualItems.find((v) => v.id === safeCard.mediaId);
                return {
                  ...sl,
                  mediaId: safeCard.mediaId,
                  fileName: matchedMedia?.name || safeCard.displayName,
                  contentTag: safeCard.contentTag,
                  startOffset: safeCard.startSec ?? 0,
                };
              }
              return sl;
            });
            // If no safe media exists at all, convert scene cleanly to cards typography
            if (!safeCard && sc.type === 'media') {
              sc.type = 'cards';
              sc.templateId = 1;
              delete sc.mediaSlots;
            }
          }
        }
      } else if (item.category === 'mustInclude') {
        const term = item.rule.replace(/^Zorunlu öğe:\s*"/, '').replace(/"$/, '').trim();
        if (term && scenes.length > 0) {
          // Inject cleanly into an appropriate unlocked title/opener or card without prompt leak
          const targetIdx = scenes.length > 2 && scenes[1].type === 'cards' ? 1 : 0;
          const sc = scenes[targetIdx];
          if (sc) {
            const sanitizedTerm = sanitizePromptLeak({
              candidate: term,
              userPrompt: params.userPrompt,
              rulebook: params.rulebook,
              defaultFallback: term,
              kind: 'scene_subtitle',
            });
            if (sanitizedTerm) {
              const existingSub = sc.subtitle?.trim();
              sc.subtitle = existingSub
                ? compactDisplayText(`${existingSub} · ${sanitizedTerm}`, 130)
                : sanitizedTerm;
              patchedIndices.add(targetIdx);
              touchedAny = true;
            }
          }
        }
      } else if (item.category === 'targetDuration') {
        if (item.id === 'opening-hook' && params.intentSpec.openingHookMaxSec && scenes[0]) {
          scenes[0].duration = Math.max(1.8, Math.min(params.intentSpec.openingHookMaxSec, Number(scenes[0].duration) || 2.5));
          patchedIndices.add(0);
          touchedAny = true;
        } else if (params.intentSpec.targetMaxDurationSec && scenes.length > 1) {
          const cap = params.intentSpec.targetMaxDurationSec;
          let total = scenes.reduce((s, x) => s + (Number(x.duration) || 4), 0);
          let excess = total - cap;
          if (excess > 0) {
            // Trim ONLY unlocked scenes (never cut active speech clips)
            for (const sIdx of item.offendingSceneIndices) {
              if (excess <= 0) break;
              const sc = scenes[sIdx];
              if (!sc || sc.speechClipId || (sc.speechClipIds && sc.speechClipIds.length > 0)) continue;
              const cur = Number(sc.duration) || 3;
              const minFloor = sc.type === 'cta' ? 2.0 : 2.1;
              const reducible = Math.max(0, cur - minFloor);
              if (reducible > 0.1) {
                const cut = Math.min(reducible, excess);
                sc.duration = Math.round((cur - cut) * 10) / 10;
                excess -= cut;
                patchedIndices.add(sIdx);
                touchedAny = true;
              }
            }
            total = scenes.reduce((s, x) => s + (Number(x.duration) || 4), 0);
            currentDraft.targetTotalDurationSec = Math.round(total * 10) / 10;
          }
        }
      } else if (item.category === 'preserveRules' && params.speechClips.length > 0) {
        const referenced = new Set<string>();
        scenes.forEach((sc) => {
          if (sc.speechClipId) referenced.add(sc.speechClipId);
          sc.speechClipIds?.forEach((id) => referenced.add(id));
        });
        const missing = params.speechClips.filter((c) => !referenced.has(c.id));
        if (missing.length > 0 && scenes.length > 0) {
          const anchorIdx = Math.min(1, scenes.length - 1);
          const sc = scenes[anchorIdx];
          sc.speechClipIds = Array.from(new Set([...(sc.speechClipIds || []), ...missing.map((m) => m.id)]));
          patchedIndices.add(anchorIdx);
          touchedAny = true;
        }
      } else if (item.category === 'templateDiversity') {
        const minReq =
          params.intentSpec.minTemplates ?? params.intentSpec.targetTemplates ?? null;
        const totalDur = scenes.reduce((s, x) => s + (Number(x.duration) || 3), 0);
        const maxFeasible = Math.max(1, Math.floor(totalDur / 1.8));
        const goalCount =
          minReq !== null && minReq > 0 ? Math.min(minReq, maxFeasible) : scenes.length;

        // Shared global sets to guarantee ZERO duplicate templates, ZERO adjacent media repeats,
        // and ZERO copied parent text during split-scene diversification.
        const usedTemplateIds = new Set<string>();
        const recentTemplateKeys: string[] = [];
        const usedMediaIds = new Set<string>();
        const usedNormalizedTexts = new Set<string>();
        const factSentences = extractDistinctFactSentences(params.researchFacts);
        const factCursor = { value: 0 };

        for (const existingSc of scenes) {
          usedTemplateIds.add(sceneTemplateKey(existingSc));
          const tNorm = normalizeTurkishTextForDedup(existingSc.title || '');
          const sNorm = normalizeTurkishTextForDedup(existingSc.subtitle || '');
          if (tNorm) usedNormalizedTexts.add(tNorm);
          if (sNorm) usedNormalizedTexts.add(sNorm);
          for (const sl of existingSc.mediaSlots ?? []) {
            if (sl?.mediaId) usedMediaIds.add(sl.mediaId);
          }
        }

        const pickDistinctVisualForChild = (
          parentMediaIds: Set<string>,
          seedIdx: number
        ): MediaItem | undefined => {
          if (params.visualItems.length === 0 || params.rulebook.skipAllVisuals) return undefined;
          const unused = params.visualItems.find(
            (v) => !usedMediaIds.has(v.id) && !parentMediaIds.has(v.id)
          );
          if (unused) return unused;
          const nonParent = params.visualItems.find((v) => !parentMediaIds.has(v.id));
          if (nonParent) return nonParent;
          return params.visualItems[seedIdx % params.visualItems.length];
        };

        // 1. Split longest scenes (down to >= 1.8s each) — NEVER cloning parent title, subtitle, templateId, or mediaId!
        let splitGuard = 0;
        while (scenes.length < goalCount && splitGuard < 40) {
          splitGuard += 1;
          let bestIdx = -1;
          let bestDur = 0;
          for (let i = 0; i < scenes.length; i += 1) {
            const sc = scenes[i];
            const d = Number(sc.duration) || 0;
            const hasLockedSpeech = Boolean(
              sc.speechClipId || (sc.speechClipIds && sc.speechClipIds.length > 0)
            );
            const splitFloor = hasLockedSpeech ? 4.4 : 3.6;
            if (d >= splitFloor && d > bestDur) {
              bestDur = d;
              bestIdx = i;
            }
          }
          if (bestIdx === -1) break;

          const orig = scenes[bestIdx];
          const firstDur = Math.round((bestDur / 2) * 10) / 10;
          const secondDur = Math.round((bestDur - firstDur) * 10) / 10;
          orig.duration = Math.max(1.8, firstDur);

          const parentMediaIds = new Set<string>(
            (orig.mediaSlots ?? []).map((sl) => sl.mediaId).filter((id): id is string => Boolean(id))
          );
          const focal = FOCAL_CROP_PRESETS[(scenes.length + bestIdx) % FOCAL_CROP_PRESETS.length];
          const unusedVisualRemaining = params.visualItems.filter((v) => !usedMediaIds.has(v.id)).length;
          const preferredChildType: SceneType =
            params.visualItems.length > 0 && !params.rulebook.skipAllVisuals && orig.type !== 'media'
              ? 'media'
              : orig.type === 'media'
                ? unusedVisualRemaining > 0 || params.visualItems.length > 1
                  ? 'media'
                  : 'cards'
                : 'cards';

          const childTpl = pickHardUniqueTemplate({
            preferredType: preferredChildType,
            usedTemplateIds,
            recentTemplateKeys: [sceneTemplateKey(orig), ...recentTemplateKeys],
            hasVisuals: params.visualItems.length > 0 && !params.rulebook.skipAllVisuals,
            availableUniqueMediaCount: Math.max(0, unusedVisualRemaining),
            hasRealNumbers: false,
            preferSingleSlotMedia: unusedVisualRemaining <= 2,
          });
          usedTemplateIds.add(getSceneTemplateKey(childTpl.type, childTpl.templateId));
          recentTemplateKeys.push(getSceneTemplateKey(childTpl.type, childTpl.templateId));

          const distinctCopy = buildDistinctCopyPair({
            seedIndex: scenes.length + bestIdx + 1,
            usedNormalizedTexts,
            factSentences,
            factCursor,
            subtitles: params.subtitles,
            userPrompt: params.userPrompt,
            rulebook: params.rulebook,
            outputLanguage,
          });
          const titleNorm = normalizeTurkishTextForDedup(distinctCopy.title);
          const subNorm = normalizeTurkishTextForDedup(distinctCopy.subtitle);
          if (titleNorm) usedNormalizedTexts.add(titleNorm);
          if (subNorm) usedNormalizedTexts.add(subNorm);

          const child: DirectorPlanSceneRaw = {
            type: childTpl.type,
            templateId: childTpl.templateId,
            title: distinctCopy.title,
            subtitle: distinctCopy.subtitle,
            duration: Math.max(1.8, secondDur),
            transition: orig.transition || 'fade',
            templateReason: 'Bölünmüş alt sahneye benzersiz şablon ve yeni açı atandı',
          };

          if (child.type === 'media') {
            const pickedVis = pickDistinctVisualForChild(parentMediaIds, scenes.length + bestIdx + 1);
            if (pickedVis) {
              usedMediaIds.add(pickedVis.id);
              child.mediaSlots = [
                {
                  mediaId: pickedVis.id,
                  fileName: pickedVis.name,
                  startOffset: 0,
                  muteVideo: params.speechClips.length > 0,
                  focusX: focal.x,
                  focusY: focal.y,
                  kenBurns: pickedVis.kind === 'image',
                },
              ];
              child.kenBurns = pickedVis.kind === 'image';
            }
          } else if (child.type === 'cards') {
            child.cards = [
              { label: '01', title: distinctCopy.title, description: distinctCopy.subtitle },
              {
                label: '02',
                title: isEn ? 'Key Distinction' : 'Önemli Ayrım',
                description: compactDisplayText(distinctCopy.subtitle, 84),
              },
            ];
          } else if (child.type === 'list') {
            child.items = [
              { title: distinctCopy.title, value: isEn ? 'New Angle' : 'Yeni Açı' },
              {
                title: compactDisplayText(distinctCopy.subtitle, 44),
                value: isEn ? 'Proof' : 'Kanıt',
              },
            ];
          }

          scenes.splice(bestIdx + 1, 0, child);
          patchedIndices.add(bestIdx);
          patchedIndices.add(bestIdx + 1);
          touchedAny = true;
        }

        // 2. Final pass over ALL scenes: strictly enforce zero duplicate templates and zero adjacent/empty media slots
        const assignedTplKeys = new Set<string>();
        const assignedRecentTplKeys: string[] = [];
        const assignedMediaIds = new Set<string>();

        for (let i = 0; i < scenes.length; i += 1) {
          const sc = scenes[i];
          const curType = (sc.type || 'media') as SceneType;
          const curKey = sceneTemplateKey(sc);
          const unusedMediaLeft = params.visualItems.filter((v) => !assignedMediaIds.has(v.id)).length;
          const isMultiSlotOverBudget =
            curType === 'media' &&
            getMediaSlotCount(sc.templateId || 1) > Math.max(1, unusedMediaLeft);

          if (assignedTplKeys.has(curKey) || isMultiSlotOverBudget) {
            const hasRealNumbers = typeof sc.value === 'number' && Number.isFinite(sc.value);
            const nextPick = pickHardUniqueTemplate({
              preferredType: curType,
              usedTemplateIds: assignedTplKeys,
              recentTemplateKeys: assignedRecentTplKeys,
              hasVisuals: params.visualItems.length > 0 && !params.rulebook.skipAllVisuals,
              availableUniqueMediaCount: unusedMediaLeft,
              hasRealNumbers,
              preferSingleSlotMedia: isMultiSlotOverBudget || unusedMediaLeft <= 2,
            });
            sc.type = nextPick.type;
            sc.templateId = nextPick.templateId;
            sc.templateReason = 'Şablon çeşitliliği için katalogdan benzersiz düzen atandı';

            if (nextPick.type === 'cards' && (!Array.isArray(sc.cards) || sc.cards.length === 0)) {
              const baseTitle = compactDisplayText(sc.title || (isEn ? 'Key Detail' : 'Öne Çıkan Detay'), 48);
              const baseSub = compactDisplayText(sc.subtitle || baseTitle, 90);
              sc.cards = [
                { label: '01', title: baseTitle, description: baseSub },
                { label: '02', title: isEn ? 'Critical Point' : 'Kritik Nokta', description: baseSub },
              ];
            }
            if (nextPick.type === 'list' && (!Array.isArray(sc.items) || sc.items.length === 0)) {
              const baseTitle = compactDisplayText(sc.title || (isEn ? 'Core Point' : 'Temel Nokta'), 48);
              sc.items = [
                { title: baseTitle, value: isEn ? 'Key' : 'Önemli' },
                {
                  title: compactDisplayText(sc.subtitle || (isEn ? 'Main Flow' : 'Ana Akış'), 48),
                  value: isEn ? 'Detail' : 'Detay',
                },
              ];
            }
            patchedIndices.add(i);
            touchedAny = true;
          }

          if (sc.type === 'media' && params.visualItems.length > 0) {
            const neededSlots = Math.max(1, getMediaSlotCount(sc.templateId || 1));
            const prevIds = new Set<string>(
              i > 0
                ? (scenes[i - 1].mediaSlots ?? []).map((sl) => sl.mediaId).filter((id): id is string => Boolean(id))
                : []
            );
            const curSlots = Array.isArray(sc.mediaSlots) ? [...sc.mediaSlots] : [];
            const nextSlots: NonNullable<DirectorPlanSceneRaw['mediaSlots']> = [];
            const inThisScene = new Set<string>();

            for (let si = 0; si < neededSlots; si += 1) {
              const rawSlot = curSlots[si];
              const validExisting = rawSlot?.mediaId
                ? params.visualItems.find((v) => v.id === rawSlot.mediaId)
                : undefined;
              const mustReplace =
                !validExisting ||
                prevIds.has(validExisting.id) ||
                inThisScene.has(validExisting.id) ||
                (assignedMediaIds.has(validExisting.id) &&
                  params.visualItems.some(
                    (v) => !assignedMediaIds.has(v.id) && !prevIds.has(v.id) && !inThisScene.has(v.id)
                  ));
              const pickedVis = mustReplace
                ? params.visualItems.find(
                    (v) => !assignedMediaIds.has(v.id) && !prevIds.has(v.id) && !inThisScene.has(v.id)
                  ) ??
                  params.visualItems.find((v) => !prevIds.has(v.id) && !inThisScene.has(v.id)) ??
                  params.visualItems.find((v) => !inThisScene.has(v.id)) ??
                  params.visualItems[(i + si) % params.visualItems.length]
                : validExisting;
              const focal = FOCAL_CROP_PRESETS[(i * 2 + si) % FOCAL_CROP_PRESETS.length];
              assignedMediaIds.add(pickedVis.id);
              inThisScene.add(pickedVis.id);
              nextSlots.push({
                mediaId: pickedVis.id,
                fileName: pickedVis.name,
                startOffset: pickedVis.kind === 'video' ? (rawSlot?.startOffset ?? 0) : 0,
                muteVideo: rawSlot?.muteVideo ?? (params.speechClips.length > 0),
                focusX: mustReplace ? focal.x : (rawSlot?.focusX ?? focal.x),
                focusY: mustReplace ? focal.y : (rawSlot?.focusY ?? focal.y),
                ...(pickedVis.kind === 'image' && (pickedVis.isTemporaryStock || rawSlot?.kenBurns)
                  ? { kenBurns: true }
                  : {}),
              });
              if (mustReplace) {
                patchedIndices.add(i);
                touchedAny = true;
              }
            }
            sc.mediaSlots = nextSlots;
            if (nextSlots.some((sl) => sl.kenBurns)) sc.kenBurns = true;
          }

          const finalKey = sceneTemplateKey(sc);
          assignedTplKeys.add(finalKey);
          assignedRecentTplKeys.push(finalKey);
        }
      }
    }

    if (!touchedAny) break;

    currentDraft = sweepPlanPromptLeaks({
      raw: currentDraft,
      userPrompt: params.userPrompt,
      rulebook: params.rulebook,
      subtitles: params.subtitles,
      contentCards: params.contentCards,
      mediaNotes: params.mediaNotes,
      outputLanguage,
    });

    latestAudit = auditPlanAgainstIntentSpec({
      draft: currentDraft,
      intentSpec: params.intentSpec,
      format: params.format,
      speechClips: params.speechClips,
      visualItems: params.visualItems,
      mediaNotes: params.mediaNotes,
    });
  }

  const finalUnique = countUniqueTemplates(currentDraft.scenes ?? []);
  const targetTpl = latestAudit.targetTemplatesCount;
  const tplNote =
    targetTpl !== undefined
      ? ` · Kullanılan farklı şablon: ${finalUnique} / Hedef: ${targetTpl}`
      : '';

  return {
    draft: currentDraft,
    audit: {
      ...latestAudit,
      uniqueTemplatesUsed: finalUnique,
      roundsUsed,
      patchedSceneIndices: Array.from(patchedIndices).sort((a, b) => a - b),
      summaryText:
        patchedIndices.size > 0
          ? `Niyet Uyumu: %${latestAudit.scorePct} (${patchedIndices.size} sahne hedefli güncellendi)${tplNote}`
          : latestAudit.summaryText,
    },
  };
}
