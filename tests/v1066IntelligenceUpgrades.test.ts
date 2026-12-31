import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  auditPlanAgainstIntentSpec,
  parseEditingIntentSpec,
  runIntentCompliancePatchLoop,
} from '../src/aiDirector/intentAudit';
import { isClicheTurkishCopy, buildLocalCopyInsights } from '../src/aiDirector/localCopywriter';
import { buildLocalDirectorPlan } from '../src/aiDirector/localDirectorEngine';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import type { DirectorPlanRaw, MediaContentCard, VirtualVideoClip } from '../src/aiDirector/types';
import { createSceneByType } from '../src/presets';
import type { MediaItem } from '../src/types';
import {
  buildLocalYouTubePackageDraft,
  pickBestThumbnailTemplateForVideo,
} from '../src/youtube/packager';
import { scoreHeroFramePixels } from '../src/youtube/youtubeService';
import { shouldPreserveExistingThumbnail } from '../src/storage/studioStorage';

describe('Wero Studio v1.0.66 — Akıllı Prompt Anlama, Uyum Denetimi, Metin ve Thumbnail Motoru', () => {
  it('EditingIntentSpec Türkçe olumsuzlama, süre sınırı ve video türünü doğru ayrıştırır', () => {
    const prompt =
      'Devlog videosu hazırla. 1 dk altı olsun, ilk 3 sn hızlı kanca kur. "hata" kelimesini ekleme, "sponsor" olmasın, gülüşme sesini kesme, arayüzü mutlaka göster.';
    const rulebook = buildPromptRulebook({
      prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
    });
    const spec = parseEditingIntentSpec({
      prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
      rulebook,
    });

    assert.equal(spec.videoType, 'devlog');
    assert.equal(spec.aspectRatio, '9:16');
    assert.equal(spec.pacing, 'hizli');
    assert.equal(spec.targetMaxDurationSec, 60);
    assert.equal(spec.openingHookMaxSec, 3);
    assert.ok(
      spec.mustExclude.some((x) => x.toLocaleLowerCase('tr-TR').includes('hata')),
      'ekleme komutu mustExclude içine alınmalı'
    );
    assert.ok(
      spec.mustExclude.some((x) => x.toLocaleLowerCase('tr-TR').includes('sponsor')),
      'olmasın komutu mustExclude içine alınmalı'
    );
    assert.ok(
      spec.mustInclude.some((x) => x.toLocaleLowerCase('tr-TR').includes('arayüz')),
      'mutlaka göster komutu mustInclude içine alınmalı'
    );
    assert.ok(
      spec.preserveRules.some((r) => /gülüş|ses|korunsun/i.test(r)),
      'gülüşme/ses koruma kuralı preserveRules içinde olmalı'
    );
  });

  it('Intent Compliance Patch Loop yalnızca hatalı sahnelere dokunup >=%95 uyum sağlar', () => {
    const prompt = '1 dk altı hızlı shorts hazırla. "reklam" olmasın, "performans" mutlaka geçsin.';
    const rulebook = buildPromptRulebook({
      prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
    });
    const intentSpec = parseEditingIntentSpec({
      prompt,
      format: '9:16',
      videoStyle: 'shorts_fast',
      rulebook,
    });

    const brokenDraft: DirectorPlanRaw = {
      summary: 'Örnek plan',
      scenes: [
        { type: 'title', templateId: 1, title: 'Hızlı Başlangıç', subtitle: 'İlk kare', duration: 6.0 },
        { type: 'cards', templateId: 1, title: 'reklam alanı', subtitle: 'reklam mesajı', duration: 28 },
        { type: 'cta', templateId: 1, title: 'Devam Et', subtitle: 'Abone Ol', duration: 30 },
      ],
    };

    const preAudit = auditPlanAgainstIntentSpec({
      draft: brokenDraft,
      intentSpec,
      format: '9:16',
      speechClips: [],
      visualItems: [],
      mediaNotes: {},
    });
    assert.ok(preAudit.scorePct < 95);

    const patched = runIntentCompliancePatchLoop({
      draft: brokenDraft,
      intentSpec,
      rulebook,
      format: '9:16',
      speechClips: [],
      subtitles: [],
      visualItems: [],
      mediaNotes: {},
      contentCards: [],
      virtualClips: [],
      userPrompt: prompt,
      maxRounds: 2,
    });

    assert.ok(patched.audit.roundsUsed <= 2);
    assert.ok(patched.audit.scorePct >= 95, `Beklenen >=95, gelen: ${patched.audit.scorePct}`);
    const joined = JSON.stringify(patched.draft.scenes).toLocaleLowerCase('tr-TR');
    assert.ok(!joined.includes('reklam'), 'Yasaklı kelime patched plan içinde kalmamalı');
    assert.ok(joined.includes('performans'), 'Zorunlu öğe patched plan içinde yer almalı');
  });

  it('Klişe başlıkları eler ve Shorts temposunu 1.8–3.2 sn bandına yakın korur', () => {
    assert.equal(isClicheTurkishCopy('Harika Anlar'), true);
    assert.equal(isClicheTurkishCopy('Şok Gelişme!'), true);
    assert.equal(isClicheTurkishCopy('Render Motorunda %40 Hız Kazancı'), false);

    const prompt = 'Yapay zeka video motoru devlog özeti, hızlı geçişli shorts.';
    const rulebook = buildPromptRulebook({ prompt, format: '9:16', videoStyle: 'shorts_fast' });
    const insights = buildLocalCopyInsights({
      userPrompt: prompt,
      subtitles: [
        {
          id: 's1',
          clipId: 'c1',
          startSec: 0,
          endSec: 2.8,
          words: [
            { text: 'Yeni', startSec: 0, endSec: 0.4 },
            { text: 'render', startSec: 0.5, endSec: 1.0 },
            { text: 'motorunu', startSec: 1.1, endSec: 1.8 },
            { text: 'hızlandırdık', startSec: 1.9, endSec: 2.7 },
          ],
        },
      ],
      contentCards: [],
      virtualClips: [],
      videoStyle: 'shorts_fast',
      rulebook,
      isShort: true,
    });
    assert.ok(!isClicheTurkishCopy(insights.shortHeadline));
    assert.ok(!insights.shortHeadline.endsWith('...'));

    const media: MediaItem[] = [
      {
        id: 'v1',
        name: 'render_test.mp4',
        kind: 'video',
        url: 'blob:v1',
        mimeType: 'video/mp4',
        size: 1024000,
        duration: 20,
      },
    ];
    const clips: VirtualVideoClip[] = [
      {
        id: 'vc1',
        mediaId: 'v1',
        fileName: 'render_test.mp4',
        displayName: 'Render Testi',
        startSec: 1,
        endSec: 4,
        durationSec: 3,
        contentTag: 'AI/geliştirme',
        description: 'Kod derleme anı',
        reason: 'Yüksek enerji ve geliştirme etiketiyle seçildi',
        keywords: ['render', 'kod'],
        energyLevel: 'high',
        energyScore: 0.85,
        confidenceLevel: 'high',
        confidenceScore: 0.9,
        keepOriginalAudio: true,
      },
    ];
    const cards: MediaContentCard[] = [
      {
        id: 'card1',
        mediaId: 'v1',
        displayName: 'Render Testi',
        kind: 'video',
        contentTag: 'AI/geliştirme',
        summary: 'Kod derleme anı',
        keywords: ['render', 'kod'],
        confidenceLevel: 'high',
        confidenceScore: 0.9,
      },
    ];
    const plan = buildLocalDirectorPlan({
      visualItems: media,
      speechClips: [],
      virtualClips: clips,
      contentCards: cards,
      mediaNotes: {},
      userPrompt: prompt,
      videoStyle: 'shorts_fast',
      format: '9:16',
      rulebook,
    });
    assert.ok((plan.scenes?.length ?? 0) >= 3);
    assert.ok((plan.scenes?.[0]?.duration ?? 9) <= 3.0, 'Açılış kancası ilk 3 saniyede olmalı');
  });

  it('YouTube başlıkları 3 farklı strateji üretir ve thumbnail başlığını birebir kopyalamaz', () => {
    const scenes = [
      { ...createSceneByType('title', 1), title: 'Yeni Render Motoru', duration: 2.5 },
      { ...createSceneByType('media', 1), title: 'Hata Ayıklama Süreci', duration: 3.0 },
    ];
    const mediaItems: MediaItem[] = [
      {
        id: 'img1',
        name: 'ekran.png',
        kind: 'image',
        url: 'blob:img1',
        mimeType: 'image/png',
        size: 512000,
        width: 1280,
        height: 720,
      },
      {
        id: 'vid1',
        name: 'gameplay.mp4',
        kind: 'video',
        url: 'blob:vid1',
        mimeType: 'video/mp4',
        size: 1024000,
        duration: 15,
      },
    ];

    const pkg = buildLocalYouTubePackageDraft({
      scenes,
      prompt: 'Bu bir testtir, hızlı geçiş ekle',
      format: '16:9',
      transcriptText: 'Bugün render motorundaki bellek sızıntısını çözdük ve hızı iki katına çıkardık.',
    });

    assert.equal(pkg.titleSuggestions.length, 3);
    assert.equal(new Set(pkg.titleSuggestions).size, 3, '3 başlık önerisi birbirinden farklı olmalı');
    assert.equal(pkg.titleStrategies?.length, 3);
    assert.ok(!pkg.description.toLocaleLowerCase('tr-TR').includes('bu bir testtir'));

    const picked = pickBestThumbnailTemplateForVideo({
      scenes,
      mediaItems,
      titleHint: pkg.title,
      prompt: 'Devlog test videosu',
    });

    const thumbTitle = `${picked.draft.title} ${picked.draft.accentText}`.trim();
    assert.ok(thumbTitle.split(/\s+/).length <= 4, 'Thumbnail başlığı 2-3 kelimelik vurucu olmalı');
    assert.notEqual(
      thumbTitle.toLocaleLowerCase('tr-TR'),
      pkg.title.toLocaleLowerCase('tr-TR'),
      'Thumbnail yazısı YouTube video başlığının birebir kopyası olmamalı'
    );
    assert.ok(picked.templateReason.length >= 10, 'Şablon seçim nedeni döndürülmeli');
    assert.ok(
      picked.videoFramesNeeded.every((v) => v.candidateSeekTimesSec.length >= 1),
      'Video slotları için aday zaman damgaları hesaplanmalı'
    );
  });

  it('Hero frame piksel skorlayıcı siyah/bulanık kareleri eler ve özel kapağı korur', () => {
    const w = 32;
    const h = 18;

    // 1. Siyah kare
    const blackRgba = new Uint8ClampedArray(w * h * 4).fill(0);
    for (let i = 3; i < blackRgba.length; i += 4) blackRgba[i] = 255;
    const blackScore = scoreHeroFramePixels(blackRgba, w, h);
    assert.equal(blackScore.isBlackOrBlank, true);

    // 2. Bulanık / tekdüze gri kare
    const blurryRgba = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < blurryRgba.length; i += 4) {
      blurryRgba[i] = 120;
      blurryRgba[i + 1] = 120;
      blurryRgba[i + 2] = 120;
      blurryRgba[i + 3] = 255;
    }
    const blurryScore = scoreHeroFramePixels(blurryRgba, w, h);
    assert.equal(blurryScore.isTooBlurry, true);

    // 3. Keskin, kontrastlı hero kare
    const sharpRgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const val = (x + y) % 2 === 0 && x > 6 ? 225 : 45;
        sharpRgba[o] = val;
        sharpRgba[o + 1] = val;
        sharpRgba[o + 2] = val;
        sharpRgba[o + 3] = 255;
      }
    }
    const sharpScore = scoreHeroFramePixels(sharpRgba, w, h);
    assert.equal(sharpScore.isBlackOrBlank, false);
    assert.equal(sharpScore.isTooBlurry, false);
    assert.ok(sharpScore.score > blurryScore.score);
    assert.ok(sharpScore.score > blackScore.score);

    // Özel yüklenen/kaydedilen kapak asla ezilmemeli
    assert.equal(
      shouldPreserveExistingThumbnail(
        {
          templateId: 'tl_two_line_yellow',
          templateName: 'Çift Satır Sarı Vurgu',
          draft: {
            templateId: 'tl_two_line_yellow',
            title: 'ÖZEL',
            accentText: 'KAPAK',
            tag: '',
            bigNumber: '',
            choiceLeft: '',
            choiceRight: '',
            accentColor: '#FACC15',
            showSafeArea: false,
            exportFormat: 'jpeg',
            slots: {},
          },
          mimeType: 'image/jpeg',
          extension: 'jpg',
          byteSize: 10240,
          width: 1280,
          height: 720,
          isCustom: true,
          source: 'upload',
          updatedAt: Date.now(),
        },
        'auto'
      ),
      true
    );
  });

  it('Sürüm dosyaları güncel sürümle (1.0.75 / versionCode 76) tutarlı güncellenmiş ve sha256 korunmuştur', () => {
    const root = process.cwd();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8'));
    const latest = JSON.parse(fs.readFileSync(path.join(root, 'latest.json'), 'utf-8'));

    assert.equal(pkg.version, '1.0.75');
    assert.equal(pkg.versionCode, 76);
    assert.equal(latest.version, '1.0.75');
    assert.equal(latest.versionCode, 76);
    assert.equal(
      latest.sha256,
      '2c170413a8126cb693e507c0261f6089e0bdcab16988f591ccd4f0b16b474690'
    );
  });
});
