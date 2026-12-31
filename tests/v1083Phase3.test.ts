import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runFinalIntegrityGate } from '../src/aiDirector/finalIntegrityGate';
import { verifyVisibleSceneTextSources } from '../src/aiDirector/promptLeakSanitizer';
import {
  TEMPLATE_INDEX,
  TEMPLATE_INDEX_BY_CATEGORY,
  queryTopTemplatesForScene,
} from '../src/scenes/templates/catalog';
import {
  TITLE_THUMBNAIL_WEIGHTS,
  buildAndScoreThumbnailCandidates,
  scoreTitleOrThumbnailCandidates,
} from '../src/youtube/packager';
import { MediaItem, MediaScene, Scene } from '../src/types';

test('Faz 3: kaynakta ham dosya adı sızıntısını keser ve export öncesi görünür metni doğrular', () => {
  const res = verifyVisibleSceneTextSources({
    mediaFilenames: ['IMG_20260412_184512.jpg', 'VID_9921_FINAL.mp4'],
    scenes: [
      {
        id: 's1',
        type: 'media',
        templateId: 1,
        title: 'IMG_20260412_184512.jpg',
        subtitle: 'Gerçek anlatım cümlesi',
      },
      {
        id: 's2',
        type: 'cards',
        templateId: 1,
        title: 'Özet Kartları',
        cards: [
          { id: 'c1', label: '01', title: 'VID_9921_FINAL.mp4', description: 'Doğrulanmış özet' },
        ],
      },
    ],
  });

  assert.ok(res.strippedCount >= 2);
  assert.equal(res.scenes[0].title, '');
  assert.equal(res.scenes[0].subtitle, 'Gerçek anlatım cümlesi');
  assert.equal((res.scenes[1].cards as Array<{ title: string }>)[0].title, '');
  assert.equal((res.scenes[1].cards as Array<{ description: string }>)[0].description, 'Doğrulanmış özet');
});

test('Faz 3: 240 şablonu indeksler, sadece en uygun 3-5 adayı puanlar ve 2-3 sahnelik tekrar yasağı uygular', () => {
  assert.equal(TEMPLATE_INDEX.length, 240);
  assert.equal(TEMPLATE_INDEX_BY_CATEGORY.media.length, 40);
  assert.equal(TEMPLATE_INDEX_BY_CATEGORY.cards.length, 40);

  const recent = ['media:1', 'media:2', 'media:3'];
  const top = queryTopTemplatesForScene({
    category: 'media',
    maxVisualNeed: 1,
    preferredVisualNeed: 1,
    textCapacity: 'low',
    preferredMotion: 'balanced',
    recentTemplateKeys: recent,
    cooldownWindow: 3,
    limit: 5,
  });

  assert.ok(top.length >= 3 && top.length <= 5);
  for (const cand of top) {
    assert.equal(recent.includes(cand.entry.key), false, `Cooldown içindeki şablon seçilmemeli: ${cand.entry.key}`);
    assert.ok(cand.entry.visualNeed <= 1);
  }

  // Older repeats get penalized instead of globally banned
  const usedCounts = new Map<string, number>([['media:4', 2]]);
  const withPenalty = queryTopTemplatesForScene({
    category: 'media',
    maxVisualNeed: 1,
    preferredVisualNeed: 1,
    recentTemplateKeys: ['media:1', 'media:2'],
    cooldownWindow: 2,
    usedTemplateCounts: usedCounts,
    limit: 5,
  });
  assert.ok(withPenalty.length > 0);
  assert.notEqual(withPenalty[0].entry.key, 'media:4', 'Eski tekrarlanan şablon puan cezası nedeniyle ilk sırada olmamalı');
});

test('Faz 3: finalIntegrityGate audit_only modunda sahneleri değiştirmeden raporlar', () => {
  const visuals: MediaItem[] = [
    { id: 'v1', name: 'raw_cam_01.jpg', kind: 'image', mimeType: 'image/jpeg', url: 'blob:v1', size: 1000 },
  ];
  const scenes: Scene[] = [
    {
      id: 's1',
      type: 'media',
      templateId: 1,
      title: 'raw_cam_01.jpg',
      subtitle: 'Açılış',
      duration: 4,
      transition: 'fade',
      transitionDuration: 0.3,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      layout: 'fullscreen',
      fit: 'cover',
      showCaption: true,
      muteVideo: true,
      mediaStartOffset: 0,
      mediaSlots: [{ mediaId: 'v1', muteVideo: true, startOffset: 0 }],
    } as MediaScene,
  ];

  const auditRes = runFinalIntegrityGate({
    scenes,
    visualItems: visuals,
    userPrompt: 'Deneme',
    mode: 'audit_only',
  });

  // Read-only audit preserves scene reference and flags the leak without mutating
  assert.equal(auditRes.scenes, scenes);
  assert.equal((auditRes.audit.filenameLeaksStripped ?? 0) >= 1, true);
});

test('Faz 3: başlık/kapak adaylarını 35/25/20/20 ağırlıklarla puanlar ve desteksiz vaatleri eler', () => {
  assert.equal(TITLE_THUMBNAIL_WEIGHTS.accuracy, 0.35);
  assert.equal(TITLE_THUMBNAIL_WEIGHTS.specificity, 0.25);
  assert.equal(TITLE_THUMBNAIL_WEIGHTS.curiosity, 0.2);
  assert.equal(TITLE_THUMBNAIL_WEIGHTS.readability, 0.2);

  const sourceText =
    'Unity oyun motorunda mobil optimizasyon yaptık. Draw call sayısı 120 seviyesinden 45 seviyesine düştü ve kare hızı kararlı hale geldi.';

  const titleRes = scoreTitleOrThumbnailCandidates({
    kind: 'title',
    sourceText,
    outputLanguage: 'tr',
    candidates: [
      'Unity Mobil Optimizasyon: 120’den 45’e Nasıl Düştü?',
      '%100 Garanti 10 Milyon İndirme Sırrı!',
      'Kare Hızı ve Draw Call Testi Sonuçları',
      'Kısa Not',
    ],
  });

  assert.equal(titleRes.rejected.length, 1);
  assert.match(titleRes.rejected[0].rejectionReason ?? '', /unsupported_/);
  assert.ok(titleRes.best);
  assert.equal(titleRes.best?.text, 'Unity Mobil Optimizasyon: 120’den 45’e Nasıl Düştü?');

  const thumbRes = buildAndScoreThumbnailCandidates({
    sourceText,
    youtubeTitle: 'Unity Mobil Optimizasyon: 120’den 45’e Nasıl Düştü?',
    sceneTitles: ['Draw Call Testi', 'Kare Hızı Ölçümü', 'Bellek Temizliği'],
    outputLanguage: 'tr',
  });
  assert.ok(thumbRes.candidates.length >= 1 && thumbRes.candidates.length <= 3);
  const words = thumbRes.bestText.trim().split(/\s+/).filter(Boolean);
  assert.ok(words.length >= 2 && words.length <= 4, `Kapak metni 2-4 kelime olmalı, alınan: "${thumbRes.bestText}"`);
});

test('Faz 3: sürüm dosyaları v1.0.83 / versionCode 84 ile hizalıdır ve latest.json sha256 korunur', () => {
  const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'));
  const latest = JSON.parse(readFileSync(resolve('latest.json'), 'utf8'));
  const gradle = readFileSync(resolve('android/app/build.gradle'), 'utf8');
  const storage = readFileSync(resolve('src/storage/studioStorage.ts'), 'utf8');
  const logger = readFileSync(resolve('src/diagnostics/crashLogger.ts'), 'utf8');

  assert.equal(pkg.version, '1.0.83');
  assert.equal(pkg.versionCode, 84);
  assert.equal(latest.version, '1.0.83');
  assert.equal(latest.versionCode, 84);
  assert.equal(
    latest.apkUrl,
    'https://github.com/nerooo58/wero-studio/releases/download/v1.0.83+84/wero-studio-1.0.83-84.apk'
  );
  assert.equal(
    latest.sha256,
    '6b7a122600140ae70d8963adb75b943c60e6a992316642e5a05de9c2c6e0a4ec'
  );
  assert.match(gradle, /version:\s*'1\.0\.83',\s*versionCode:\s*84/);
  assert.match(storage, /'1\.0\.83'/);
  assert.match(logger, /'1\.0\.83'/);
  assert.match(logger, /:\s*84;/);
});
