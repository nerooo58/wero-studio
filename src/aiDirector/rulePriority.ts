import { SpeechClip } from '../subtitles/types';
import { MediaItem, SceneType, VideoFormat } from '../types';
import {
  AgentId,
  DirectorMediaNote,
  DirectorPlanRaw,
  DirectorPlanSceneRaw,
  PromptRulebook,
} from './types';

/**
 * Tekil Merkezi Kural Öncelik Hiyerarşisi (1 = En Yüksek Öncelik):
 * Ajanlar, yerel motorlar ve doğrulayıcılar arasında çelişki doğduğunda her modül
 * bu sırayı tek doğruluk kaynağı (Single Source of Truth) olarak uygular.
 */
export type RulePriorityLevelId =
  | 'user_prompt_and_manual'
  | 'media_integrity_and_safety'
  | 'subtitle_lock_and_speech_continuity'
  | 'duration_readability_and_safe_zones'
  | 'ai_creative_plan_and_copy'
  | 'local_defaults';

export interface RulePriorityEntry {
  priority: 1 | 2 | 3 | 4 | 5 | 6;
  id: RulePriorityLevelId;
  title: string;
  rule: string;
}

export const RULE_PRIORITY_HIERARCHY: readonly RulePriorityEntry[] = [
  {
    priority: 1,
    id: 'user_prompt_and_manual',
    title: 'Kullanıcı Prompt Kuralları ve Manuel Seçimler',
    rule: 'Kullanıcının yasaklı/zorunlu kelimeleri, format/süre/tempo talimatları, görsel kapatma isteği ve manuel kanal/tema/ses seçimleri her AI önerisinin üstündedir.',
  },
  {
    priority: 2,
    id: 'media_integrity_and_safety',
    title: 'Ham Medya Bütünlüğü ve Çökme Koruması',
    rule: 'Yüklenen fotoğraf ve videolara kesinlikle filtre, parlaklık, kontrast veya renk düzeltmesi uygulanmaz; boş medya yuvası veya dosya sonu taşması bırakılmaz.',
  },
  {
    priority: 3,
    id: 'subtitle_lock_and_speech_continuity',
    title: 'Altyazı Kilidi ve Konuşma Sürekliliği',
    rule: 'Kelime bazlı altyazılar (relStartSec/relEndSec) bağlı SpeechClip başlangıcına kilitlidir; iki konuşma klibi üst üste binemez ve video süresi konuşmayı kesemez.',
  },
  {
    priority: 4,
    id: 'duration_readability_and_safe_zones',
    title: 'Akıllı Süre, Okunabilirlik ve 9:16 Güvenli Alanlar',
    rule: 'Sahne süreleri [2, 30] sn sınırında tutulur, 9:16 güvenli kenarlar ile yüksek kontrast korunur ve geçişler tutarlı 2–3 geçişlik tek aile içinde kalır.',
  },
  {
    priority: 5,
    id: 'ai_creative_plan_and_copy',
    title: 'AI Yaratıcı Plan ve Metin Önerileri',
    rule: 'Tasarımcı, Yazıcı ve Kalite Kontrol ajanlarının önerdiği şablon, başlık ve akış kararları 1–4. seviye kurallarla çelişmediği sürece uygulanır.',
  },
  {
    priority: 6,
    id: 'local_defaults',
    title: 'Yerel Motor Varsayılanları',
    rule: 'AI yanıtı olmadığında veya eksik alan kaldığında devreye giren cihaz içi güvenli başlık/süre/geçiş varsayılanlarıdır.',
  },
] as const;

export type AgentModelTier = 'light' | 'strong';

export interface AgentContractSpec {
  agentId: AgentId;
  stageLabel: string;
  modelTier: AgentModelTier;
  requiredInputs: string[];
  excludedInputs: string[];
  expectedOutput: string;
  onFailureFallback: string;
}

export const AGENT_CONTRACTS: Record<AgentId, AgentContractSpec> = {
  transcriber: {
    agentId: 'transcriber',
    stageLabel: 'Ses Çözümleyici',
    modelTier: 'light',
    requiredInputs: ['audioItemUrl', 'durationSec', 'groqLanguage'],
    excludedInputs: ['visualFrames', 'templateCatalog', 'unrelatedPromptCopy'],
    expectedOutput: 'Kelime bazlı relStartSec/relEndSec altyazı segmentleri ve SpeechPauseMarker listesi.',
    onFailureFallback: 'Mevcut altyazılar ve cihaz içi RMS sessizlik algılama ile SpeechClip hazırlanır.',
  },
  clipExtractor: {
    agentId: 'clipExtractor',
    stageLabel: 'Kesit & Görsel Etiketleyici',
    modelTier: 'light',
    requiredInputs: ['singleVideoFramesOrImageBatch', 'energyPeaks', 'compactTopicCue'],
    excludedInputs: ['templateCatalog', 'fullOtherAudioTranscripts', 'previousPlans'],
    expectedOutput: 'Zaman damgalı VirtualVideoClip kesitleri ve MediaContentCard içerik etiketleri.',
    onFailureFallback: 'Yerel kare/enerji tarayıcısı ölü anları eleyip dengeli kesit kartları üretir.',
  },
  designer: {
    agentId: 'designer',
    stageLabel: 'Kurgu Tasarımcısı',
    modelTier: 'strong',
    requiredInputs: ['contentCards', 'speechClipsSummary', 'rulebookDigest', 'catalogSlice'],
    excludedInputs: ['rawBase64FramesIfCardsExist', 'wordLevelTimestamps'],
    expectedOutput: 'JSON sahne zaman çizelgesi, konu-görüntü eşleşmeleri ve audioPlacements.',
    onFailureFallback: 'Hibritte yerel iskelet korunur; Tam AI’da görev Ana Yönetmen / yerel motora devredilir.',
  },
  qaInspector: {
    agentId: 'qaInspector',
    stageLabel: 'Kalite Kontrol & Senkron',
    modelTier: 'light',
    requiredInputs: ['compactScenesDigest', 'cardTagsSummary', 'deterministicIssues', 'rulebookDigest'],
    excludedInputs: ['templateCatalog', 'rawWordTimestamps', 'fullImageData'],
    expectedOutput: 'passed/issues JSON raporu (isCritical yalnızca engelleyici hatalarda true).',
    onFailureFallback: 'Deterministik QA kuralları (auditAssembledProjectPlan + onarım) videoyu korur.',
  },
  copywriter: {
    agentId: 'copywriter',
    stageLabel: 'Metin & Kanca Yazarı',
    modelTier: 'strong',
    requiredInputs: ['editableSceneFieldsOnly', 'compactSpeechCue', 'rulebookDigest'],
    excludedInputs: ['mediaSlots', 'transitions', 'templateCatalog', 'durationCalculations'],
    expectedOutput: 'Yalnızca mevcut sceneIndex yazıları (kicker, title, subtitle, extraFields, cards, items).',
    onFailureFallback: 'Onaylı plandaki yerel/mevcut metinler bozulmadan korunur.',
  },
  director: {
    agentId: 'director',
    stageLabel: 'Ana Kurgu Yönetmeni',
    modelTier: 'strong',
    requiredInputs: ['validatedOrDraftPlan', 'rulebook', 'speechClips', 'subtitles', 'visualItems'],
    excludedInputs: ['rawTempDecodeBuffers'],
    expectedOutput: 'Kurallara tam uyumlu Scene[], kilitli SubtitleSegment[] ve AIDiagnosticSummary.',
    onFailureFallback: 'Merkezi öncelik onarıcısı + yerel kurgu motoru eksiksiz son planı kurar.',
  },
};

export function formatRulePriorityForPrompt(compact = false): string {
  if (compact) {
    return 'KURAL ÖNCELİK SIRASI (1>6): 1) Kullanıcı prompt yasak/zorunlu/format kuralları > 2) Ham medyaya sıfır filtre & sıfır boş yuva > 3) Altyazı kilidi & çakışmasız konuşma > 4) Süre [2-30sn] & okunabilirlik > 5) AI tasarım/metin önerileri.';
  }
  return [
    'MERKEZİ KURAL ÖNCELİK HİYERARŞİSİ (Çelişkide üst sıradaki her zaman kazanır):',
    ...RULE_PRIORITY_HIERARCHY.slice(0, 5).map(
      (r) => `${r.priority}. [${r.title}]: ${r.rule}`
    ),
  ].join('\n');
}

function stripForbiddenFromValue(val: string, forbiddenWords: string[]): { text: string; changed: boolean } {
  let out = val;
  let changed = false;
  for (const fw of forbiddenWords) {
    const clean = fw.trim();
    if (!clean) continue;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(escaped, 'gi');
    if (re.test(out)) {
      out = out.replace(re, '').replace(/\s{2,}/g, ' ').trim();
      changed = true;
    }
  }
  return { text: out, changed };
}

function collectCompactSceneText(sc: DirectorPlanSceneRaw): string {
  const parts: string[] = [];
  if (typeof sc.kicker === 'string') parts.push(sc.kicker);
  if (typeof sc.title === 'string') parts.push(sc.title);
  if (typeof sc.subtitle === 'string') parts.push(sc.subtitle);
  if (sc.extraFields && typeof sc.extraFields === 'object') {
    for (const v of Object.values(sc.extraFields)) {
      if (typeof v === 'string') parts.push(v);
    }
  }
  if (Array.isArray(sc.cards)) {
    for (const c of sc.cards) {
      if (c?.title) parts.push(c.title);
      if (c?.description) parts.push(c.description);
    }
  }
  if (Array.isArray(sc.items)) {
    for (const it of sc.items) {
      if (it?.title) parts.push(it.title);
      if (it?.value) parts.push(it.value);
    }
  }
  return parts.join(' ').trim();
}

/**
 * Enforces Priorities 1 → 4 deterministically on any draft plan so AI outputs and local validators
 * never contradict each other. Never modifies or filters uploaded visual media pixels.
 */
export function enforceCentralRulePriorities(params: {
  raw: DirectorPlanRaw;
  rulebook?: PromptRulebook;
  visualItems: MediaItem[];
  mediaNotes?: Record<string, DirectorMediaNote>;
  speechClips: SpeechClip[];
  format?: VideoFormat;
}): {
  draft: DirectorPlanRaw;
  resolutionNotes: string[];
  conflictsResolved: number;
} {
  const resolutionNotes: string[] = [];
  let conflictsResolved = 0;

  const scenesIn = Array.isArray(params.raw?.scenes) ? params.raw.scenes : [];
  if (scenesIn.length === 0) {
    return { draft: params.raw, resolutionNotes, conflictsResolved: 0 };
  }

  const validTypes = new Set<SceneType>(['title', 'media', 'cards', 'list', 'stat', 'cta']);
  const forbidden = params.rulebook?.forbiddenWords ?? [];
  const nextScenes: DirectorPlanSceneRaw[] = scenesIn.map((orig) => ({
    ...orig,
    mediaSlots: Array.isArray(orig.mediaSlots) ? orig.mediaSlots.map((m) => ({ ...m })) : undefined,
    extraFields: orig.extraFields ? { ...orig.extraFields } : undefined,
    cards: Array.isArray(orig.cards) ? orig.cards.map((c) => ({ ...c })) : undefined,
    items: Array.isArray(orig.items) ? orig.items.map((it) => ({ ...it })) : undefined,
  }));

  // Priority 1 + Priority 2 + Priority 4 per-scene sweep
  for (let i = 0; i < nextScenes.length; i++) {
    const sc = nextScenes[i];

    // Priority 1: skipAllVisuals overrides AI media scene choices; zero visual items triggers Priority 2 fallback
    if (sc.type === 'media' && (params.rulebook?.skipAllVisuals || params.visualItems.length === 0)) {
      sc.type = 'title';
      sc.templateId = 6;
      delete sc.mediaSlots;
      conflictsResolved += 1;
      resolutionNotes.push(
        params.rulebook?.skipAllVisuals
          ? `Öncelik 1: Sahne ${i + 1} "görselsiz kurgu" kuralı gereği başlık sahnesine çevrildi.`
          : `Öncelik 2: Sahne ${i + 1} medya bulunmadığı için başlık sahnesine çevrildi.`
      );
    } else if (!sc.type || !validTypes.has(sc.type as SceneType)) {
      sc.type = 'title';
      conflictsResolved += 1;
    }

    // Priority 1: Explicit prompt forbidden words always win over AI copy
    if (forbidden.length > 0) {
      let strippedHere = false;
      if (typeof sc.kicker === 'string') {
        const r = stripForbiddenFromValue(sc.kicker, forbidden);
        sc.kicker = r.text;
        strippedHere = strippedHere || r.changed;
      }
      if (typeof sc.title === 'string') {
        const r = stripForbiddenFromValue(sc.title, forbidden);
        sc.title = r.text;
        strippedHere = strippedHere || r.changed;
      }
      if (typeof sc.subtitle === 'string') {
        const r = stripForbiddenFromValue(sc.subtitle, forbidden);
        sc.subtitle = r.text;
        strippedHere = strippedHere || r.changed;
      }
      if (typeof sc.buttonText === 'string') {
        const r = stripForbiddenFromValue(sc.buttonText, forbidden);
        sc.buttonText = r.text;
        strippedHere = strippedHere || r.changed;
      }
      if (sc.extraFields) {
        for (const [k, v] of Object.entries(sc.extraFields)) {
          if (typeof v === 'string') {
            const r = stripForbiddenFromValue(v, forbidden);
            sc.extraFields[k] = r.text;
            strippedHere = strippedHere || r.changed;
          }
        }
      }
      if (Array.isArray(sc.cards)) {
        for (const c of sc.cards) {
          if (typeof c.title === 'string') {
            const r = stripForbiddenFromValue(c.title, forbidden);
            c.title = r.text;
            strippedHere = strippedHere || r.changed;
          }
          if (typeof c.description === 'string') {
            const r = stripForbiddenFromValue(c.description, forbidden);
            c.description = r.text;
            strippedHere = strippedHere || r.changed;
          }
        }
      }
      if (Array.isArray(sc.items)) {
        for (const it of sc.items) {
          if (typeof it.title === 'string') {
            const r = stripForbiddenFromValue(it.title, forbidden);
            it.title = r.text;
            strippedHere = strippedHere || r.changed;
          }
          if (typeof it.value === 'string') {
            const r = stripForbiddenFromValue(it.value, forbidden);
            it.value = r.text;
            strippedHere = strippedHere || r.changed;
          }
        }
      }
      if (strippedHere) {
        conflictsResolved += 1;
        resolutionNotes.push(`Öncelik 1: Sahne ${i + 1} içindeki yasaklı ifade temizlendi.`);
      }
    }

    // Priority 4: Duration safety bounds [2.0, 30.0]s
    if (typeof sc.duration === 'number' && Number.isFinite(sc.duration)) {
      const clamped = Math.round(Math.max(2, Math.min(30, sc.duration)) * 10) / 10;
      if (Math.abs(clamped - sc.duration) > 0.05) {
        sc.duration = clamped;
        conflictsResolved += 1;
      }
    }
  }

  // Priority 1: Required prompt words safety injection if omitted by AI copywriter
  const requiredWords = params.rulebook?.requiredWords ?? [];
  if (requiredWords.length > 0 && nextScenes.length > 0) {
    const joinedLower = nextScenes.map(collectCompactSceneText).join(' ').toLocaleLowerCase('tr-TR');
    const missingReq = requiredWords.filter(
      (rw) => rw.trim().length > 0 && !joinedLower.includes(rw.trim().toLocaleLowerCase('tr-TR'))
    );
    if (missingReq.length > 0) {
      const targetIdx = nextScenes[0].type === 'media' && nextScenes.length > 1 ? 1 : 0;
      const target = nextScenes[targetIdx];
      const existingSub = typeof target.subtitle === 'string' ? target.subtitle.trim() : '';
      target.subtitle = [existingSub, ...missingReq].filter(Boolean).join(' · ').slice(0, 220);
      conflictsResolved += 1;
      resolutionNotes.push(
        `Öncelik 1: Zorunlu ifade (${missingReq.join(', ')}) sahneye koruma olarak eklendi.`
      );
    }
  }

  // Priority 3: Speech continuity (non-overlapping monotonic audioPlacements & timeline duration >= maxAudioEnd)
  let nextPlacements = Array.isArray(params.raw.audioPlacements)
    ? params.raw.audioPlacements.map((p) => ({ ...p }))
    : undefined;

  if (nextPlacements && nextPlacements.length > 1 && params.speechClips.length > 0) {
    const sorted = nextPlacements
      .map((p) => {
        const clip = params.speechClips.find(
          (c) => (p.clipId && c.id === p.clipId) || (p.mediaId && c.mediaId === p.mediaId)
        );
        return { p, dur: clip?.durationSec ?? 0 };
      })
      .sort((a, b) => (Number(a.p.timelineStartSec) || 0) - (Number(b.p.timelineStartSec) || 0));

    let prevEnd = 0;
    let overlapFixed = false;
    for (let i = 0; i < sorted.length; i++) {
      const item = sorted[i];
      const rawStart = Math.max(0, Number(item.p.timelineStartSec) || 0);
      const safeStart = i > 0 && rawStart < prevEnd - 0.02 ? Math.round((prevEnd + 0.15) * 1000) / 1000 : rawStart;
      if (safeStart !== rawStart) {
        item.p.timelineStartSec = safeStart;
        overlapFixed = true;
      }
      prevEnd = safeStart + item.dur;
    }
    if (overlapFixed) {
      nextPlacements = sorted.map((s) => s.p);
      conflictsResolved += 1;
      resolutionNotes.push('Öncelik 3: Çakışan konuşma yerleşimleri milisaniye kilidini korumak için sıraya alındı.');
    }
  }

  if (params.speechClips.length > 0 && nextScenes.length > 0) {
    const maxAudioEnd = params.speechClips.reduce((mx, clip) => {
      const p = nextPlacements?.find(
        (pl) => (pl.clipId && pl.clipId === clip.id) || (pl.mediaId && pl.mediaId === clip.mediaId)
      );
      const start =
        p && Number.isFinite(Number(p.timelineStartSec)) ? Math.max(0, Number(p.timelineStartSec)) : clip.timelineStartSec;
      return Math.max(mx, start + clip.durationSec);
    }, 0);

    const totalDur = nextScenes.reduce(
      (s, sc) => s + (typeof sc.duration === 'number' && Number.isFinite(sc.duration) ? sc.duration : 4),
      0
    );
    if (maxAudioEnd > totalDur + 0.4) {
      const needed = maxAudioEnd + 0.4 - totalDur;
      const last = nextScenes[nextScenes.length - 1];
      const baseDur = typeof last.duration === 'number' && Number.isFinite(last.duration) ? last.duration : 4;
      const expanded = Math.min(30, Math.round((baseDur + needed) * 10) / 10);
      last.duration = expanded;
      conflictsResolved += 1;
      resolutionNotes.push('Öncelik 3: Toplam video süresi konuşma bitişini kesmeyecek şekilde uzatıldı.');
    }
  }

  return {
    draft: {
      ...params.raw,
      ...(nextPlacements ? { audioPlacements: nextPlacements } : {}),
      scenes: nextScenes,
    },
    resolutionNotes,
    conflictsResolved,
  };
}
