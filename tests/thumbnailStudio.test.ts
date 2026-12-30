import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  THUMBNAIL_ACCENT_SWATCHES,
  THUMBNAIL_HEIGHT,
  THUMBNAIL_JPEG_QUALITY_LADDER,
  THUMBNAIL_TEMPLATES,
  THUMBNAIL_WIDTH,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  createInitialThumbnailDraft,
  fitThumbnailTextLines,
  formatBytesCompact,
  formatThumbnailFileName,
  getContrastingTextColor,
  getThumbnailTemplateById,
  getThumbnailTemplatesByCategory,
  sanitizeThumbnailText,
  splitHeadlineForDualColor,
  validateThumbnailDraft,
} from '../src/thumbnail/templates';
import {
  createInMemoryProjectThumbnailStore,
  deleteProjectThumbnailRecord,
  duplicateProjectThumbnailRecord,
  loadProjectThumbnailRecord,
  sanitizeThumbnailDraftForStorage,
  saveProjectThumbnailRecord,
  shouldPreserveExistingThumbnail,
} from '../src/storage/studioStorage';

describe('Kapak Fotosu (Thumbnail) — 20 Tam Ekran Viral Şablon', () => {
  it('tam olarak 20 benzersiz, tam ekran medyalı ve ön plan PNG destekli şablon tanımlar', () => {
    assert.equal(THUMBNAIL_WIDTH, 1280);
    assert.equal(THUMBNAIL_HEIGHT, 720);
    assert.equal(YOUTUBE_THUMBNAIL_MAX_BYTES, 2 * 1024 * 1024);
    assert.equal(THUMBNAIL_TEMPLATES.length, 20);
    assert.equal(THUMBNAIL_ACCENT_SWATCHES.length, 6);

    const ids = new Set<string>();
    const names = new Set<string>();
    const indices = new Set<number>();

    for (const tpl of THUMBNAIL_TEMPLATES) {
      assert.equal(ids.has(tpl.id), false, `Yinelenen id: ${tpl.id}`);
      assert.equal(names.has(tpl.name), false, `Yinelenen ad: ${tpl.name}`);
      assert.equal(indices.has(tpl.index), false, `Yinelenen sıra: ${tpl.index}`);
      ids.add(tpl.id);
      names.add(tpl.name);
      indices.add(tpl.index);

      // Her şablonda en az 1, en fazla 3 gerçek arka plan medya yuvası + isteğe bağlı ön plan PNG yuvası olmalı
      assert.equal(tpl.slots.length >= 1 && tpl.slots.length <= 3, true);
      assert.ok(tpl.foreground && tpl.foreground.box.w > 0 && tpl.foreground.box.h > 0);
      for (const slot of tpl.slots) {
        assert.equal(slot.rect.x >= 0 && slot.rect.x < 1, true);
        assert.equal(slot.rect.y >= 0 && slot.rect.y < 1, true);
        assert.equal(slot.rect.w > 0 && slot.rect.x + slot.rect.w <= 1.001, true);
        assert.equal(slot.rect.h > 0 && slot.rect.y + slot.rect.h <= 1.001, true);
      }

      // Sahte yer tutucu içeremez
      const blobText = `${tpl.name} ${tpl.description} ${tpl.titlePlaceholder} ${tpl.accentPlaceholder}`.toLocaleLowerCase('tr-TR');
      assert.equal(blobText.includes('kanal adınız'), false);
      assert.equal(blobText.includes('@kanal'), false);
      assert.equal(blobText.includes('lorem'), false);
      assert.equal(blobText.includes('tbd'), false);
    }

    // Kategori dağılımı kontrolü
    assert.equal(getThumbnailTemplatesByCategory('minimal').length, 7);
    assert.equal(getThumbnailTemplatesByCategory('viral').length, 6);
    assert.equal(getThumbnailTemplatesByCategory('split').length, 4);
    assert.equal(getThumbnailTemplatesByCategory('depth').length, 3);
    assert.equal(getThumbnailTemplatesByCategory('all').length, 20);
  });

  it('3D arka yazı katmanı, sarı bant VS, çapraz ışıklı bölünme ve seçim şablonları doğru tanımlıdır', () => {
    assert.equal(getThumbnailTemplateById('behind_big_tilt_text').textBehindForeground, true);
    assert.equal(getThumbnailTemplateById('top_yellow_banner_vs').slots.length, 2);
    assert.equal(getThumbnailTemplateById('split_diagonal_glow').slots.length, 2);
    assert.equal(getThumbnailTemplateById('split_vertical_vs').slots.length, 2);
    assert.equal(getThumbnailTemplateById('collage_triple_clean').slots.length, 3);
    assert.equal(getThumbnailTemplateById('bl_title_tilted_tag').supportsTag, true);
    assert.equal(getThumbnailTemplateById('tr_logo_tilt_number').supportsNumber, true);
    assert.equal(getThumbnailTemplateById('bl_two_choices').supportsChoices, true);

    assert.equal(getContrastingTextColor('#FACC15'), '#08090B');
    assert.equal(getContrastingTextColor('#EF4444'), '#FFFFFF');
    assert.equal(getContrastingTextColor('#A855F7'), '#FFFFFF');
  });

  it('Türkçe karakterli uzun başlıkları kelime ortasından kesmeden otomatik küçültür ve iki renge böler', () => {
    const dual = splitHeadlineForDualColor('Şampiyonluk Maçı Başlıyor');
    assert.equal(dual.primary, 'Şampiyonluk Maçı');
    assert.equal(dual.accent, 'Başlıyor');

    const text = 'KİMSE GÖRMÜYOR SANIYORSUN İŞTE GERÇEK';
    const fit = fitThumbnailTextLines({
      text,
      maxWidth: 460,
      maxHeight: 220,
      maxFontSize: 120,
      minFontSize: 40,
      maxLines: 3,
      measureTextWidth: (s, size) => s.length * size * 0.56,
    });

    assert.equal(fit.fontSize < 120, true);
    assert.equal(fit.lines.length <= 3, true);
    assert.equal(fit.lines.join(' '), text);
  });

  it('taslak doğrulama, sahte yer tutucu temizliği ve dosya adı üretimi güvenle çalışır', () => {
    assert.equal(sanitizeThumbnailText('Kanal Adınız @kanal Lorem TBD Harika Video'), 'Harika Video');
    assert.equal(sanitizeThumbnailText('Türkçe Başlık: ğüşiöç İĞÜŞÖÇ'), 'Türkçe Başlık: ğüşiöç İĞÜŞÖÇ');

    const emptyDraft = createInitialThumbnailDraft({ templateId: 'collage_triple_clean' });
    const emptyCheck = validateThumbnailDraft(emptyDraft);
    assert.equal(emptyCheck.valid, false);
    assert.equal(emptyCheck.requiredSlotCount, 3);
    assert.equal(emptyCheck.filledSlotCount, 0);

    const partialDraft = createInitialThumbnailDraft({
      templateId: 'split_vertical_vs',
      projectTitle: 'Eski vs Yeni',
      firstImageMediaId: 'img-1',
      firstImageUrl: 'blob:img-1',
      firstImageName: 'kapak.png',
    });
    const partialCheck = validateThumbnailDraft(partialDraft);
    assert.equal(partialCheck.valid, true);
    assert.equal(partialCheck.filledSlotCount, 1);
    assert.equal(partialCheck.requiredSlotCount, 2);

    assert.equal(
      formatThumbnailFileName('Büyük Şampiyonluk!', 'jpeg'),
      'buyuk-sampiyonluk-kapak-1280x720.jpg'
    );
    assert.equal(formatThumbnailFileName('Wero Devlog', 'png'), 'wero-devlog-kapak-1280x720.png');
    assert.equal(
      THUMBNAIL_JPEG_QUALITY_LADDER[0] > THUMBNAIL_JPEG_QUALITY_LADDER[THUMBNAIL_JPEG_QUALITY_LADDER.length - 1],
      true
    );
    assert.equal(formatBytesCompact(512 * 1024), '512 KB');
    assert.equal(formatBytesCompact(1.5 * 1024 * 1024), '1.50 MB');
  });

  it('özel kapak fotoğrafı kalıcı kaydedilir, blob: URL temizlenir ve otomatik kapak üzerine yazılmaz', async () => {
    const store = createInMemoryProjectThumbnailStore();
    const draft = createInitialThumbnailDraft({
      templateId: 'tl_two_line_yellow',
      projectTitle: 'Özel Kapak',
      firstImageMediaId: 'img_user_1',
      firstImageUrl: 'blob:https://example.local/ephemeral-123',
      firstImageName: 'benim-kapagim.jpg',
    });
    draft.foregroundMedia = {
      sourceUrl: 'blob:https://example.local/fg-456',
      sourceName: 'logo.png',
      isTempObjectUrl: true,
    };

    const sanitized = sanitizeThumbnailDraftForStorage(draft);
    assert.equal(sanitized.slots.bg.sourceUrl, undefined);
    assert.equal(sanitized.slots.bg.mediaId, 'img_user_1');
    assert.equal(sanitized.slots.bg.sourceName, 'benim-kapagim.jpg');
    assert.equal(sanitized.foregroundMedia?.sourceUrl, undefined);
    assert.equal(sanitized.foregroundMedia?.sourceName, 'logo.png');

    const finalBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], {
      type: 'image/jpeg',
    });
    const slotBlob = new Blob([new Uint8Array([9, 8, 7])], { type: 'image/jpeg' });

    const saved = await saveProjectThumbnailRecord(
      {
        projectId: 'proj_1',
        blob: finalBlob,
        customSlotBlobs: { bg: slotBlob },
        meta: {
          templateId: 'tl_two_line_yellow',
          templateName: 'Özel Yüklenen Kapak',
          mimeType: 'image/jpeg',
          extension: 'jpg',
          byteSize: finalBlob.size,
          width: 1280,
          height: 720,
          source: 'upload',
          isCustom: true,
          savedGalleryLocation: 'Galeri/Pictures/Wero Studio/kapak.jpg',
          draft,
          updatedAt: 1700000000000,
        },
      },
      store
    );

    // Proje tekrar açıldığında / modal kapatılıp açıldığında aynı özel kapak gelir
    const reloaded = await loadProjectThumbnailRecord('proj_1', store);
    assert.ok(reloaded);
    assert.equal(reloaded?.meta.isCustom, true);
    assert.equal(reloaded?.meta.source, 'upload');
    assert.equal(reloaded?.meta.width, 1280);
    assert.equal(reloaded?.meta.height, 720);
    assert.equal(reloaded?.meta.savedGalleryLocation, 'Galeri/Pictures/Wero Studio/kapak.jpg');
    assert.equal(reloaded?.meta.draft.slots.bg.sourceUrl, undefined);
    assert.equal(reloaded?.customSlotBlobs?.bg.size, 3);

    // Otomatik kapak üretimi kullanıcının özel kapağının üzerine YAZMAZ
    assert.equal(shouldPreserveExistingThumbnail(saved.meta, 'auto'), true);
    assert.equal(shouldPreserveExistingThumbnail(saved.meta, 'regenerate'), false);
    assert.equal(shouldPreserveExistingThumbnail(saved.meta, 'upload'), false);
    assert.equal(shouldPreserveExistingThumbnail(saved.meta, 'library'), false);
    assert.equal(shouldPreserveExistingThumbnail(saved.meta, 'template'), false);

    // Kopyalama ve silme senkron çalışır
    const copied = await duplicateProjectThumbnailRecord('proj_1', 'proj_2', store);
    assert.ok(copied);
    assert.equal((await loadProjectThumbnailRecord('proj_2', store))?.meta.source, 'upload');
    await deleteProjectThumbnailRecord('proj_1', store);
    assert.equal(await loadProjectThumbnailRecord('proj_1', store), null);
  });

  it('YouTube yükleme canlı referansı kullanır, optimizer filtresizdir ve Android MediaStore fallback içerir', () => {
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf-8');
    const rendererSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/thumbnail/renderer.ts'), 'utf-8');
    const studioSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/ThumbnailStudioModal.tsx'), 'utf-8');
    const reviewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/YouTubeReviewModal.tsx'), 'utf-8');
    const galleryKt = fs.readFileSync(
      path.resolve(process.cwd(), 'android/app/src/main/java/com/nerooo58/werostudio/MediaGalleryPlugin.kt'),
      'utf-8'
    );

    // Single source of truth + live ref for YouTube upload (never stale closure)
    assert.match(appSrc, /thumbnail:\s*youtubeThumbnailRef\.current/);
    assert.match(appSrc, /shouldPreserveExistingThumbnail\(latestRef\.current\.projectThumbnailMeta,\s*'auto'\)/);
    assert.match(appSrc, /onSaveThumbnail=\{handleSaveStudioThumbnail\}/);
    assert.match(appSrc, /onUploadCustomThumbnail=\{handleUploadCustomYouTubeThumbnail\}/);

    // Optimizer: zero filter, 1280x720, <2 MB, canvas reset in finally
    assert.match(rendererSrc, /export async function optimizeCustomImageForThumbnail/);
    assert.match(rendererSrc, /ctx\.filter = 'none'/);
    assert.match(rendererSrc, /canvas\.width = 0;\s*\n\s*canvas\.height = 0;/);

    // Studio & Review modal UX
    assert.match(studioSrc, /optimizeCustomImageForThumbnail/);
    assert.match(studioSrc, /Kapak fotoğrafı kaydedildi\./);
    assert.match(studioSrc, /pushDiagnosticLog\('ERROR',\s*'THUMBNAIL'/);
    assert.match(reviewSrc, /Kendi Fotoğrafını Yükle/);
    assert.match(reviewSrc, /key=\{thumbnail\.objectUrl\}/);

    // Android MediaStore Pictures/Wero Studio with SecurityException fallback
    assert.match(galleryKt, /MediaStore\.Images\.Media\.EXTERNAL_CONTENT_URI/);
    assert.match(galleryKt, /DIRECTORY_PICTURES\}\/Wero Studio/);
    assert.match(galleryKt, /catch \(sec: SecurityException\)/);
    assert.match(galleryKt, /resolveFallbackImageDir/);
  });
});
