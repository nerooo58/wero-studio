/**
 * Wero Studio — Çıktı Kalitesi Ölçüm Seti (Benchmark)
 *
 * Üç gerçekçi senaryoda (Yatay YouTube Devlog, Dikey Komik Shorts, Sadece Yerel/API'siz Proje)
 * kurgu çıktısını sayısal kalite kriterleriyle puanlar. Gelecekteki değişikliklerin kaliteyi
 * artırıp artırmadığını hızlıca karşılaştırmak için tasarlanmıştır.
 *
 * Çalıştırma: npm run benchmark
 */
import { runAIDirectorPipeline } from '../src/aiDirector/directorEngine';
import { isRawCameraFileName } from '../src/aiDirector/planValidator';
import { buildDefaultAgentConfigs } from '../src/aiDirector/settings';
import type { DirectorGenerateOptions, DirectorPlanResult } from '../src/aiDirector/types';
import { TRANSITION_FAMILIES } from '../src/engine/transitionFamilies';
import type { MediaItem } from '../src/types';
import type { SubtitleSegment } from '../src/subtitles/types';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(k: string) {
      return map.get(k) ?? null;
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    removeItem(k: string) {
      map.delete(k);
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
  };
}

interface QualityScenario {
  id: string;
  label: string;
  media: MediaItem[];
  options: DirectorGenerateOptions;
  expected: {
    minDurationSec: number;
    maxDurationSec: number;
    maxOpenerSec: number;
    forbiddenWords: string[];
    requiredWords: string[];
    expectAllVisualsPlaced: boolean;
  };
}

interface CriterionCheck {
  name: string;
  weight: number;
  passed: boolean;
  detail: string;
}

const BOILERPLATE_PATTERNS = [
  'cyber horizon',
  'cyber frontier',
  'nova games',
  'wero cup',
  '@kanaladiniz',
  'kanal adınız',
  'sahneyi seçin',
  'medyanızı ekleyin',
  'tarayıcıda çalışır',
];

function evaluatePlanQuality(
  scenario: QualityScenario,
  result: DirectorPlanResult
): { totalScore: number; checks: CriterionCheck[] } {
  const checks: CriterionCheck[] = [];
  const scenes = result.scenes;
  const totalDur = Math.round(scenes.reduce((s, sc) => s + sc.duration, 0) * 10) / 10;

  // 1. Açılış kancası (18 puan)
  const first = scenes[0];
  const openerText = first ? `${first.title ?? ''}`.trim() : '';
  const hasHook =
    Boolean(first) &&
    first.duration <= scenario.expected.maxOpenerSec &&
    (first.type === 'media' || openerText.length >= 3);
  checks.push({
    name: 'Açılış Kancası',
    weight: 18,
    passed: hasHook,
    detail: first ? `İlk sahne ${first.duration} sn (${first.type})` : 'Sahne yok',
  });

  // 2. Boş sahne / boş medya yuvası yok (20 puan)
  let emptyIssue = '';
  for (let i = 0; i < scenes.length; i++) {
    const sc = scenes[i];
    if (sc.type === 'media') {
      const slots = sc.mediaSlots ?? [];
      if (slots.length === 0 || slots.some((sl) => !sl.mediaId)) {
        emptyIssue = `Sahne ${i + 1} medya yuvası boş`;
        break;
      }
    } else if (!sc.title?.trim()) {
      emptyIssue = `Sahne ${i + 1} başlığı boş`;
      break;
    }
  }
  checks.push({
    name: 'Boş Sahne / Yuva Yok',
    weight: 20,
    passed: scenes.length >= 3 && !emptyIssue,
    detail: emptyIssue || `${scenes.length} sahne eksiksiz dolu`,
  });

  // 3. Yasaklı kelime, yer tutucu ve ham kamera adı yok (18 puan)
  const fullJsonLower = JSON.stringify(scenes).toLocaleLowerCase('tr-TR');
  const forbiddenHit = scenario.expected.forbiddenWords.find((w) =>
    fullJsonLower.includes(w.toLocaleLowerCase('tr-TR'))
  );
  const boilerplateHit = BOILERPLATE_PATTERNS.find((b) => fullJsonLower.includes(b));
  const rawNameTitle = scenes.find((s) => s.title && isRawCameraFileName(s.title));
  const requiredMiss = scenario.expected.requiredWords.find(
    (w) => !fullJsonLower.includes(w.toLocaleLowerCase('tr-TR'))
  );
  const cleanCopy = !forbiddenHit && !boilerplateHit && !rawNameTitle && !requiredMiss;
  checks.push({
    name: 'Temiz Metin & Kurallar',
    weight: 18,
    passed: cleanCopy,
    detail: cleanCopy
      ? 'Yasaklı kelime, yer tutucu ve ham dosya adı yok'
      : `Sorun: ${forbiddenHit || boilerplateHit || rawNameTitle?.title || `eksik: ${requiredMiss}`}`,
  });

  // 4. Süre hedef aralığında (16 puan)
  const inRange =
    totalDur >= scenario.expected.minDurationSec &&
    totalDur <= scenario.expected.maxDurationSec;
  checks.push({
    name: 'Hedef Süre Uyumu',
    weight: 16,
    passed: inRange,
    detail: `${totalDur} sn (hedef: ${scenario.expected.minDurationSec}–${scenario.expected.maxDurationSec} sn)`,
  });

  // 5. Altyazı kayması yok (14 puan)
  let maxDrift = 0;
  for (const seg of result.subtitles) {
    if (!seg.clipId) continue;
    const clip = result.speechClips.find((c) => c.id === seg.clipId);
    if (!clip) continue;
    for (const w of seg.words) {
      if (w.relStartSec === undefined) continue;
      const expectedStart = clip.timelineStartSec + (w.relStartSec - clip.sourceStartSec);
      maxDrift = Math.max(maxDrift, Math.abs(w.startSec - expectedStart));
    }
  }
  checks.push({
    name: 'Altyazı Kilidi',
    weight: 14,
    passed: maxDrift <= 0.025,
    detail:
      result.subtitles.length === 0
        ? 'Altyazısız senaryo (kayma: 0.000 sn)'
        : `Maks. sapma: ${maxDrift.toFixed(3)} sn`,
  });

  // 6. Geçiş ailesi tutarlılığı ve ardışık tekrarsızlık (14 puan)
  const usedTransitions = scenes.map((s) => s.transition);
  const matchingFamily = Object.values(TRANSITION_FAMILIES).find((fam) => {
    const allowed = new Set<string>([...fam.transitions, 'none']);
    return usedTransitions.every((t) => allowed.has(t));
  });
  let consecutiveRepeat = false;
  for (let i = 1; i < usedTransitions.length; i++) {
    if (usedTransitions[i] === usedTransitions[i - 1]) {
      consecutiveRepeat = true;
      break;
    }
  }
  checks.push({
    name: 'Geçiş Ailesi Tutarlılığı',
    weight: 14,
    passed: Boolean(matchingFamily) && !consecutiveRepeat,
    detail: matchingFamily
      ? `${matchingFamily.label}${consecutiveRepeat ? ' (tekrar var)' : ' (tekrarsız)'}`
      : `Karma geçişler: ${Array.from(new Set(usedTransitions)).join(', ')}`,
  });

  const totalScore = checks.reduce((sum, c) => sum + (c.passed ? c.weight : 0), 0);
  return { totalScore, checks };
}

function buildScenarios(): QualityScenario[] {
  const baseConfigs = buildDefaultAgentConfigs();
  for (const id of Object.keys(baseConfigs) as Array<keyof typeof baseConfigs>) {
    baseConfigs[id] = { ...baseConfigs[id], enabled: false, apiKey: '' };
  }

  const ytMedia: MediaItem[] = [
    {
      id: 'yt-ui',
      name: 'arayuz_paneli.png',
      kind: 'image',
      url: 'blob:bench/yt-ui',
      mimeType: 'image/png',
      size: 62000,
      width: 1920,
      height: 1080,
    },
    {
      id: 'yt-code',
      name: 'kurgu_kodu.png',
      kind: 'image',
      url: 'blob:bench/yt-code',
      mimeType: 'image/png',
      size: 58000,
      width: 1920,
      height: 1080,
    },
  ];

  const shortsSubs: SubtitleSegment[] = [
    {
      id: 's-seg-1',
      clipId: undefined,
      startSec: 0.4,
      endSec: 3.1,
      words: [
        { text: 'Bunu', startSec: 0.4, endSec: 0.9 },
        { text: 'beklemiyordum', startSec: 1.0, endSec: 2.0 },
        { text: 'gerçekten', startSec: 2.1, endSec: 3.1 },
      ],
    },
  ];

  const shortsMedia: MediaItem[] = [
    {
      id: 'sh-1',
      name: 'komik_tepki.png',
      kind: 'image',
      url: 'blob:bench/sh-1',
      mimeType: 'image/png',
      size: 40000,
      width: 1080,
      height: 1920,
    },
    {
      id: 'sh-2',
      name: 'final_ekrani.png',
      kind: 'image',
      url: 'blob:bench/sh-2',
      mimeType: 'image/png',
      size: 42000,
      width: 1080,
      height: 1920,
    },
  ];

  const offlineMedia: MediaItem[] = [
    {
      id: 'off-1',
      name: 'arsiv_belge.png',
      kind: 'image',
      url: 'blob:bench/off-1',
      mimeType: 'image/png',
      size: 44000,
      width: 1920,
      height: 1080,
    },
    {
      id: 'off-2',
      name: 'ozet_tablo.png',
      kind: 'image',
      url: 'blob:bench/off-2',
      mimeType: 'image/png',
      size: 46000,
      width: 1920,
      height: 1080,
    },
  ];

  return [
    {
      id: 'youtube_devlog_16_9',
      label: 'Yatay YouTube Devlog (16:9)',
      media: ytMedia,
      options: {
        runMode: 'local_only',
        prompt:
          'Enerjik YouTube devlog videosu yap, 20-36 sn olsun. "clickbait" kelimesi kullanma. "Wero Studio" mutlaka geçsin.',
        videoStyle: 'energetic_youtube',
        format: '16:9',
        primaryProvider: 'groq',
        allowFallback: false,
        groqApiKey: '',
        geminiApiKey: '',
        agentConfigs: baseConfigs,
        apiPool: [],
        selectedAudioIds: [],
        selectedVisualIds: ['yt-ui', 'yt-code'],
        mediaNotes: {
          'yt-ui': { mediaId: 'yt-ui', displayName: 'Yeni Arayüz', note: 'Karanlık Mat Pro Stüdyo ekranı' },
          'yt-code': { mediaId: 'yt-code', displayName: 'Kurgu Motoru', note: 'Otomatik test sonuçları' },
        },
        existingSubtitles: [],
      },
      expected: {
        minDurationSec: 12,
        maxDurationSec: 40,
        maxOpenerSec: 4.5,
        forbiddenWords: ['clickbait'],
        requiredWords: ['Wero Studio'],
        expectAllVisualsPlaced: true,
      },
    },
    {
      id: 'funny_shorts_9_16',
      label: 'Dikey Komik Shorts (9:16)',
      media: shortsMedia,
      options: {
        runMode: 'local_only',
        prompt:
          'Hızlı ve komik dikey Shorts videosu, 10-22 sn sürsün. "sıkıcı" kelimesi olmasın.',
        videoStyle: 'shorts_fast',
        format: '9:16',
        primaryProvider: 'groq',
        allowFallback: false,
        groqApiKey: '',
        geminiApiKey: '',
        agentConfigs: baseConfigs,
        apiPool: [],
        selectedAudioIds: [],
        selectedVisualIds: ['sh-1', 'sh-2'],
        mediaNotes: {
          'sh-1': { mediaId: 'sh-1', displayName: 'Komik Tepki', note: 'Beklenmedik hata anı' },
          'sh-2': { mediaId: 'sh-2', displayName: 'Final Ekranı', note: 'Şaşırtıcı sonuç karesi' },
        },
        existingSubtitles: shortsSubs,
      },
      expected: {
        minDurationSec: 8,
        maxDurationSec: 26,
        maxOpenerSec: 3.5,
        forbiddenWords: ['sıkıcı'],
        requiredWords: [],
        expectAllVisualsPlaced: true,
      },
    },
    {
      id: 'offline_documentary_16_9',
      label: 'Çevrimdışı / API’siz Belgesel Proje (16:9)',
      media: offlineMedia,
      options: {
        runMode: 'local_only',
        prompt:
          'Sakin belgesel tarzında çevrimdışı özet videosu, 14-30 sn olsun. "abartı" kelimesi geçmesin.',
        videoStyle: 'documentary',
        format: '16:9',
        primaryProvider: 'groq',
        allowFallback: false,
        groqApiKey: '',
        geminiApiKey: '',
        agentConfigs: baseConfigs,
        apiPool: [],
        selectedAudioIds: [],
        selectedVisualIds: ['off-1', 'off-2'],
        mediaNotes: {
          'off-1': { mediaId: 'off-1', displayName: 'Arşiv Belgesi', note: 'İlk sürüm notları' },
          'off-2': { mediaId: 'off-2', displayName: 'Özet Tablo', note: 'Performans karşılaştırması' },
        },
        existingSubtitles: [],
      },
      expected: {
        minDurationSec: 12,
        maxDurationSec: 34,
        maxOpenerSec: 4.5,
        forbiddenWords: ['abartı'],
        requiredWords: [],
        expectAllVisualsPlaced: true,
      },
    },
  ];
}

async function main() {
  Object.defineProperty(globalThis, 'localStorage', {
    value: createMemoryStorage(),
    configurable: true,
    writable: true,
  });

  const scenarios = buildScenarios();
  const scores: number[] = [];
  let failedAny = false;

  console.log('\n=== Wero Studio Çıktı Kalitesi Ölçüm Seti ===\n');

  for (const sc of scenarios) {
    const plan = await runAIDirectorPipeline(sc.media, sc.options);
    const { totalScore, checks } = evaluatePlanQuality(sc, plan);
    scores.push(totalScore);
    if (totalScore < 85) failedAny = true;

    console.log(`[${totalScore}/100] ${sc.label}`);
    for (const c of checks) {
      const icon = c.passed ? 'OK  ' : 'FAIL';
      console.log(`  - ${icon} ${c.name} (${c.weight}p): ${c.detail}`);
    }
    console.log('');
  }

  const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
  console.log(`Genel Ortalama Kalite Skoru: ${avg}/100`);

  if (failedAny) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Benchmark hatası:', err);
  process.exitCode = 1;
});
