import assert from 'node:assert/strict';
import fs from 'node:fs';
import { describe, it } from 'node:test';
import {
  buildLocalYouTubePackageDraft,
  buildPinnedCommentDraft,
  buildYouTubePlanB,
  checkCoverTitleOverlap,
  evaluateCopyrightOriginalityPreCheck,
  evaluateMobileReadability,
  formatFullPackageCopyText,
  sanitizeYouTubePackage,
  sanitizeYouTubeTags,
  scoreYouTubeTitleLength,
  suggestYouTubeCategoryId,
  tightenYouTubeTitle,
  validateChaptersAscending,
} from '../src/youtube/packager';
import {
  YOUTUBE_CATEGORY_OPTIONS,
  YOUTUBE_IDEAL_TITLE_MAX,
  YOUTUBE_MAX_TAGS_COUNT,
} from '../src/youtube/types';
import { createInitialThumbnailDraft } from '../src/thumbnail/templates';
import type { Scene } from '../src/types';

function makeSampleScenes(): Scene[] {
  return [
    {
      id: 's1',
      type: 'title',
      templateId: 1,
      kicker: 'ÖZEL',
      title: 'Yapay Zekâ Editör Kurulumu',
      subtitle: 'Hızlı başlangıç',
      duration: 6,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
    {
      id: 's2',
      type: 'media',
      templateId: 1,
      layout: 'fullscreen',
      fit: 'cover',
      showCaption: true,
      muteVideo: false,
      mediaStartOffset: 0,
      title: 'Gerçek Performans Testi',
      subtitle: 'Tablet üzerinde ölçüm',
      duration: 12,
      transition: 'slideLeft',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
    {
      id: 's3',
      type: 'cta',
      templateId: 1,
      channelName: 'Wero Studio',
      handle: '@werostudio',
      buttonText: 'Abone Ol',
      title: 'Sonuç ve Öneriler',
      subtitle: 'Yorumlara yazın',
      duration: 10,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
    },
  ];
}

describe('Wero Studio v1.0.74 — YouTube Başlık/Kapak Odak, SEO, Kategori, AI Beyanı, Sabit Yorum & B Planı', () => {
  it('Başlık 50–60 karakter skorlaması yapar ve 65 karakter üstünü kelime bölmeden sıkılaştırır', () => {
    const idealTitle = 'Yapay Zeka ile 5 Dakikada Profesyonel Video Kurgusu!!!';
    assert.ok(idealTitle.length >= 50 && idealTitle.length <= 60);
    const idealScore = scoreYouTubeTitleLength(idealTitle);
    assert.equal(idealScore.status, 'ideal');
    assert.equal(idealScore.score, 100);

    const shortScore = scoreYouTubeTitleLength('Kısa Başlık');
    assert.equal(shortScore.status, 'short');
    assert.ok(shortScore.score < 100);

    const longTitle =
      'Bu Çok Uzun Başlık Mobilde Kesilecek Kadar Fazla Kelime İçeriyor ve Hemen Sıkılaştırılması Gerekiyor?';
    assert.ok(longTitle.length > 65);
    const longScore = scoreYouTubeTitleLength(longTitle);
    assert.equal(longScore.status, 'long');
    assert.ok(longScore.score < 70);

    const tightened = tightenYouTubeTitle(longTitle, YOUTUBE_IDEAL_TITLE_MAX);
    assert.ok(tightened.length <= YOUTUBE_IDEAL_TITLE_MAX);
    assert.ok(tightened.endsWith('?'));
    assert.equal(tightened.includes('  '), false);
  });

  it('Kapak yazısı ile video başlığı aynı cümleyi tekrarladığında örtüşme uyarısı üretir', () => {
    const dup = checkCoverTitleOverlap(
      'Profesyonel Video Kurgusu',
      'Yapay Zeka ile Profesyonel Video Kurgusu Nasıl Yapılır?'
    );
    assert.equal(dup.hasOverlap, true);
    assert.ok(dup.warning && dup.warning.length > 10);

    const distinct = checkCoverTitleOverlap(
      'BÜYÜK FARK!',
      'Yapay Zeka ile 5 Dakikada Profesyonel Video Kurgusu'
    );
    assert.equal(distinct.hasOverlap, false);
    assert.equal(distinct.warning, undefined);
  });

  it('Etiketleri kesinlikle 5–8 aralığında sınırlar (maks 8) ve bölüm saatlerini artan sırada doğrular', () => {
    const manyTags = Array.from({ length: 18 }, (_, i) => `etiket${i + 1}`);
    const sanitized = sanitizeYouTubeTags(manyTags);
    assert.equal(sanitized.length, YOUTUBE_MAX_TAGS_COUNT);
    assert.equal(sanitized.length, 8);

    const validChapters = validateChaptersAscending([
      { startSec: 0, timestamp: '0:00', label: 'Giriş' },
      { startSec: 12, timestamp: '0:12', label: 'Kurulum' },
      { startSec: 65, timestamp: '1:05', label: 'Sonuç' },
    ]);
    assert.equal(validChapters.valid, true);

    const validZeroPadded = validateChaptersAscending([
      { startSec: 0, timestamp: '00:00', label: 'Giriş' },
      { startSec: 30, timestamp: '00:30', label: 'Test' },
    ]);
    assert.equal(validZeroPadded.valid, true);

    const badChapters = validateChaptersAscending([
      { startSec: 10, timestamp: '0:10', label: 'Giriş' },
      { startSec: 8, timestamp: '0:08', label: 'Hata' },
    ]);
    assert.equal(badChapters.valid, false);
    assert.equal(badChapters.startsAtZero, false);
    assert.equal(badChapters.strictlyAscending, false);
  });

  it('Kategori önerisi (20/24/27/28) doğru çalışır ve YouTubeAuthPlugin.kt categoryId + containsSyntheticMedia taşır', () => {
    assert.deepEqual(
      YOUTUBE_CATEGORY_OPTIONS.map((c) => c.id),
      ['20', '28', '24', '27']
    );
    assert.equal(
      suggestYouTubeCategoryId({ title: 'Yapay Zekâ ve Android Devlog Güncellemesi' }),
      '28'
    );
    assert.equal(
      suggestYouTubeCategoryId({ title: 'Minecraft Survival Bölüm 1 Oynanış' }),
      '20'
    );
    assert.equal(
      suggestYouTubeCategoryId({ title: 'İngilizce Kelime Ezberleme Adım Adım Ders Rehberi' }),
      '27'
    );
    assert.equal(
      suggestYouTubeCategoryId({ title: 'Hafta Sonu Komik Sokak Şakaları Vlog' }),
      '24'
    );

    const kt = fs.readFileSync(
      'android/app/src/main/java/com/nerooo58/werostudio/YouTubeAuthPlugin.kt',
      'utf-8'
    );
    assert.match(kt, /call\.getString\("categoryId"\)/);
    assert.match(kt, /put\("categoryId",\s*categoryId\)/);
    assert.match(kt, /call\.getBoolean\("containsSyntheticMedia"/);
    assert.match(kt, /put\("containsSyntheticMedia",\s*true\)/);

    const ytSvc = fs.readFileSync('src/youtube/youtubeService.ts', 'utf-8');
    assert.match(ytSvc, /categoryId:\s*params\.pkg\.categoryId/);
    assert.match(ytSvc, /containsSyntheticMedia:\s*Boolean\(params\.pkg\.containsSyntheticMedia\)/);
  });

  it('Sabitlenecek ilk yorum prompt sızıntısızdır ve B Planı farklı stratejide yedek başlık + kapak üretir', () => {
    const prompt = 'Bu bir denemedir kırmızı arka planlı hızlı video yap';
    const pkg = buildLocalYouTubePackageDraft({
      scenes: makeSampleScenes(),
      prompt,
      projectName: 'Yapay Zekâ Testi',
      format: '16:9',
      stockAttributions: [
        { provider: 'pexels', id: 'p1', author: 'Test Foto', sourceUrl: 'https://pexels.com', kind: 'image' },
      ],
    });

    assert.ok(pkg.tags.length <= YOUTUBE_MAX_TAGS_COUNT);
    assert.ok(pkg.pinnedCommentDraft && pkg.pinnedCommentDraft.length > 15);
    assert.equal(/denemedir|kırmızı arka plan/i.test(pkg.pinnedCommentDraft), false);
    assert.equal(/denemedir|kırmızı arka plan/i.test(pkg.description), false);

    assert.ok(pkg.planB);
    assert.notEqual(pkg.planB.backupTitle, pkg.title);
    assert.notEqual(pkg.planB.backupStrategy, 'curiosity');
    assert.ok(pkg.planB.backupTitle.length <= YOUTUBE_IDEAL_TITLE_MAX);
    assert.ok(pkg.planB.backupCoverText.trim().length > 0);

    const pinnedDirect = buildPinnedCommentDraft({
      title: 'Android Performans Testi',
      userPrompt: prompt,
      categoryId: '28',
    });
    assert.equal(/denemedir/i.test(pinnedDirect), false);

    const planBDirect = buildYouTubePlanB({
      primaryTitle: 'Deneme Başlık Nasıl Oldu?',
      titleStrategies: pkg.titleStrategies,
      primaryTemplateId: 'tl_two_line_red_strip',
      topic: 'Performans Testi',
    });
    assert.notEqual(planBDirect.backupTemplateId, 'tl_two_line_red_strip');

    const copied = formatFullPackageCopyText(pkg);
    assert.ok(copied.includes('Kategori:'));
    assert.ok(copied.includes('Sabitlenecek İlk Yorum:'));
    assert.ok(copied.includes('B Planı (CTR Düşükse):'));

    const sanitized = sanitizeYouTubePackage(pkg, undefined, prompt);
    assert.ok(sanitized.tags.length <= YOUTUBE_MAX_TAGS_COUNT);
  });

  it('Telif/özgünlük ön kontrolü ve ~180px mobil okunabilirlik skoru doğru çalışır', () => {
    const pkg = buildLocalYouTubePackageDraft({
      scenes: makeSampleScenes(),
      projectName: 'Tablet Testi',
      format: '16:9',
      stockAttributions: [
        { provider: 'pixabay', id: 'x1', author: 'Ali', sourceUrl: 'https://pixabay.com', kind: 'image' },
      ],
    });
    const check = evaluateCopyrightOriginalityPreCheck({
      sfxEnabled: true,
      hasBgMusic: false,
      isZeroMode: true,
      stockAttributions: [
        { provider: 'pixabay', id: 'x1', author: 'Ali', sourceUrl: 'https://pixabay.com', kind: 'image' },
      ],
      pkg,
    });
    assert.equal(check.allClear, true);
    assert.equal(check.audioOk, true);
    assert.equal(check.stockAttributionOk, true);
    assert.equal(check.promptLeakCount, 0);

    const goodRead = evaluateMobileReadability({
      coverText: 'BÜYÜK FARK',
      accentColor: '#FACC15',
      scenes: makeSampleScenes(),
    });
    assert.equal(goodRead.level, 'good');
    assert.ok(goodRead.score >= 85);

    const poorRead = evaluateMobileReadability({
      coverText: 'Bu kapakta gereğinden fazla çok uzun bir cümle yer alıyor',
      accentColor: '#222222',
      scenes: [
        {
          ...makeSampleScenes()[0],
          title: 'Bu sahne başlığı mobil ekranlar için oldukça uzun ve çok satıra sığmak zorunda kalıyor',
        },
      ],
    });
    assert.equal(poorRead.level, 'poor');
    assert.ok(poorRead.warnings.length >= 2);
  });

  it('Kapak odak katmanları (kırmızı ok, dev ?, Öncesi/Sonrası) filtresiz tanımlıdır', () => {
    const draft = createInitialThumbnailDraft({ projectTitle: 'Kıyaslama' });
    draft.focusOverlay = {
      showArrow: true,
      arrowPos: { x: 0.55, y: 0.45, angleDeg: -20 },
      showQuestionMark: true,
      questionPos: { x: 0.78, y: 0.34 },
      showBeforeAfter: true,
      beforeLabel: 'ÖNCESİ',
      afterLabel: 'SONRASI',
    };
    assert.equal(draft.focusOverlay.showArrow, true);
    assert.equal(draft.focusOverlay.showQuestionMark, true);
    assert.equal(draft.focusOverlay.showBeforeAfter, true);

    const rendererSrc = fs.readFileSync('src/thumbnail/renderer.ts', 'utf-8');
    assert.match(rendererSrc, /function drawFocusOverlays/);
    assert.match(rendererSrc, /ctx\.filter = 'none'/);
    assert.match(rendererSrc, /ÖNCESİ/);
    assert.match(rendererSrc, /SONRASI/);
  });

  it('Sürüm dosyaları v1.0.75 / versionCode 76 ile tutarlıdır ve sha256 korunmuştur', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf-8')) as {
      version: string;
      versionCode: number;
    };
    const latest = JSON.parse(fs.readFileSync('latest.json', 'utf-8')) as {
      version: string;
      versionCode: number;
      sha256: string;
      apkUrl: string;
    };
    const gradle = fs.readFileSync('android/app/build.gradle', 'utf-8');
    const storage = fs.readFileSync('src/storage/studioStorage.ts', 'utf-8');
    const logger = fs.readFileSync('src/diagnostics/crashLogger.ts', 'utf-8');

    assert.equal(pkg.version, '1.0.77');
    assert.equal(pkg.versionCode, 78);
    assert.equal(latest.version, '1.0.77');
    assert.equal(latest.versionCode, 78);
    assert.equal(
      latest.apkUrl,
      'https://github.com/nerooo58/wero-studio/releases/download/v1.0.77+78/wero-studio-1.0.77-78.apk'
    );
    assert.equal(
      latest.sha256,
      '0a0936529e6ef23a3e1398facfc114dadb228e8d66abd54262bfccc8488272cf'
    );
    assert.match(gradle, /version:\s*'1\.0\.77',\s*versionCode:\s*78/);
    assert.match(storage, /'1\.0\.77'/);
    assert.match(logger, /'1\.0\.77'/);
    assert.match(logger, /:\s*78;/);
  });
});
