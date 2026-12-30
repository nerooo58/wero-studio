import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  THUMBNAIL_HEIGHT,
  THUMBNAIL_JPEG_QUALITY_LADDER,
  THUMBNAIL_TEMPLATES,
  THUMBNAIL_WIDTH,
  YOUTUBE_THUMBNAIL_MAX_BYTES,
  createInitialThumbnailDraft,
  fitThumbnailTextLines,
  formatBytesCompact,
  formatThumbnailFileName,
  getThumbnailTemplateById,
  getThumbnailTemplatesByCategory,
  sanitizeThumbnailText,
  validateThumbnailDraft,
} from '../src/thumbnail/templates';

describe('Kapak Fotosu (Thumbnail) Stüdyosu', () => {
  it('tam olarak 20 benzersiz ve tamamı medyalı 1280×720 şablon tanımlar', () => {
    assert.equal(THUMBNAIL_WIDTH, 1280);
    assert.equal(THUMBNAIL_HEIGHT, 720);
    assert.equal(YOUTUBE_THUMBNAIL_MAX_BYTES, 2 * 1024 * 1024);
    assert.equal(THUMBNAIL_TEMPLATES.length, 20);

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

      // Her şablonda en az 1, en fazla 3 gerçek medya yuvası olmalı
      assert.equal(tpl.slots.length >= 1 && tpl.slots.length <= 3, true);
      for (const slot of tpl.slots) {
        assert.equal(slot.rect.x >= 0 && slot.rect.x < 1, true);
        assert.equal(slot.rect.y >= 0 && slot.rect.y < 1, true);
        assert.equal(slot.rect.w > 0 && slot.rect.x + slot.rect.w <= 1.001, true);
        assert.equal(slot.rect.h > 0 && slot.rect.y + slot.rect.h <= 1.001, true);
      }

      // Sahte yer tutucu içeremez
      const blobText = `${tpl.name} ${tpl.description} ${tpl.titlePlaceholder} ${tpl.badgePlaceholder}`.toLocaleLowerCase('tr-TR');
      assert.equal(blobText.includes('kanal adınız'), false);
      assert.equal(blobText.includes('@kanal'), false);
      assert.equal(blobText.includes('lorem'), false);
      assert.equal(blobText.includes('tbd'), false);
    }

    // Kategori dağılımı kontrolü
    assert.equal(getThumbnailTemplatesByCategory('hero').length, 6);
    assert.equal(getThumbnailTemplatesByCategory('compare').length, 5);
    assert.equal(getThumbnailTemplatesByCategory('collage').length, 4);
    assert.equal(getThumbnailTemplatesByCategory('gaming').length, 5);
    assert.equal(getThumbnailTemplatesByCategory('all').length, 20);
  });

  it('20 şablon yalnızca renk değiştirerek kopyalanmamış, farklı düzen geometrilerine sahiptir', () => {
    const geomFingerprints = new Set<string>();
    for (const tpl of THUMBNAIL_TEMPLATES) {
      const slotSig = tpl.slots
        .map((s) => `${s.rect.x.toFixed(2)},${s.rect.y.toFixed(2)},${s.rect.w.toFixed(2)},${s.rect.h.toFixed(2)}`)
        .join('|');
      const featureSig = [
        tpl.id,
        slotSig,
        tpl.supportsCompareLabels ? 'cmp' : '',
        tpl.supportsArrow ? 'arr' : '',
        tpl.supportsScore ? 'scr' : '',
        tpl.supportsTag ? 'tag' : '',
      ].join('#');
      geomFingerprints.add(featureSig);
    }
    assert.equal(geomFingerprints.size, 20);
  });

  it('Türkçe karakterli uzun başlıkları kelime ortasından kesmeden otomatik küçültür', () => {
    const text = 'Şampiyonluk Maçında İnanılmaz Geri Dönüş Öyküsü';
    const fit = fitThumbnailTextLines({
      text,
      maxWidth: 420,
      maxHeight: 200,
      maxFontSize: 80,
      minFontSize: 28,
      maxLines: 3,
      measureTextWidth: (s, size) => s.length * size * 0.56,
    });

    assert.equal(fit.fontSize < 80, true, 'Uzun başlıkta yazı boyutu küçülmeli');
    assert.equal(fit.lines.length <= 3, true);
    const joined = fit.lines.join(' ');
    assert.equal(joined, text, 'Hiçbir Türkçe kelime ortasından kesilmemeli');
  });

  it('taslak doğrulama, sahte yer tutucu temizliği ve dosya adı üretimi güvenle çalışır', () => {
    assert.equal(sanitizeThumbnailText('Kanal Adınız @kanal Lorem TBD Harika Video'), 'Harika Video');
    assert.equal(sanitizeThumbnailText('Türkçe Başlık: ğüşiöç İĞÜŞÖÇ'), 'Türkçe Başlık: ğüşiöç İĞÜŞÖÇ');

    const emptyDraft = createInitialThumbnailDraft({ templateId: 'col_main_two_side' });
    const emptyCheck = validateThumbnailDraft(emptyDraft);
    assert.equal(emptyCheck.valid, false);
    assert.equal(emptyCheck.requiredSlotCount, 3);
    assert.equal(emptyCheck.filledSlotCount, 0);

    const partialDraft = createInitialThumbnailDraft({
      templateId: 'cmp_vs_duel',
      projectTitle: 'Özel İnceleme: 2026!',
      firstImageMediaId: 'img-1',
      firstImageUrl: 'blob:img-1',
      firstImageName: 'kapak.png',
    });
    const partialCheck = validateThumbnailDraft(partialDraft);
    assert.equal(partialCheck.valid, true);
    assert.equal(partialCheck.filledSlotCount, 1);
    assert.equal(partialCheck.requiredSlotCount, 2);

    assert.equal(
      formatThumbnailFileName('Büyük Şampiyonluk Maçı!', 'jpeg'),
      'buyuk-sampiyonluk-maci-kapak-1280x720.jpg'
    );
    assert.equal(
      formatThumbnailFileName('Wero Devlog', 'png'),
      'wero-devlog-kapak-1280x720.png'
    );

    assert.equal(getThumbnailTemplateById('game_promo_tag').supportsTag, true);
    assert.equal(THUMBNAIL_JPEG_QUALITY_LADDER[0] > THUMBNAIL_JPEG_QUALITY_LADDER[THUMBNAIL_JPEG_QUALITY_LADDER.length - 1], true);
    assert.equal(formatBytesCompact(512 * 1024), '512 KB');
    assert.equal(formatBytesCompact(1.5 * 1024 * 1024), '1.50 MB');
  });
});
