import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  isLowResolutionThumbnailImage,
  mergeYouTubeTitleOptions,
  sortLibraryImagesForThumbnail,
  validateYouTubeTitle,
} from '../src/youtube/packager';

describe('YouTube Onay Ekranı — Başlık Doğrulama ve Thumbnail Önceliği (v1.0.53)', () => {
  it('başlık doğrulama boş, <2 karakter ve >100 karakter değerleri reddeder', () => {
    assert.equal(validateYouTubeTitle('').valid, false);
    assert.equal(validateYouTubeTitle('    ').valid, false);
    assert.equal(validateYouTubeTitle('A').valid, false);

    const exact100 = 'K'.repeat(100);
    const ok100 = validateYouTubeTitle(exact100);
    assert.equal(ok100.valid, true);
    assert.equal(ok100.value.length, 100);

    const over100 = 'K'.repeat(101);
    const bad101 = validateYouTubeTitle(over100);
    assert.equal(bad101.valid, false);
    assert.ok(bad101.error?.includes('100'));

    const cleaned = validateYouTubeTitle('  Yeni   <Oyun>   İncelemesi  ');
    assert.equal(cleaned.valid, true);
    assert.equal(cleaned.value, 'Yeni Oyun İncelemesi');
  });

  it('AI önerileri ve kullanıcı başlıklarını tek listede Türkçe küçük/büyük harf duyarsız birleştirir', () => {
    const merged = mergeYouTubeTitleOptions(
      ['İstanbul Gezisi', 'Büyük Final'],
      ['istanbul gezisi', 'Kendi Başlığım'],
      'Son Seçim'
    );

    assert.deepEqual(merged, [
      { title: 'İstanbul Gezisi', origin: 'ai' },
      { title: 'Büyük Final', origin: 'ai' },
      { title: 'Kendi Başlığım', origin: 'custom' },
      { title: 'Son Seçim', origin: 'custom' },
    ]);
  });

  it('adı "thumbnail" içeren görselleri dosya adına dokunmadan öne sıralar', () => {
    const input = [
      { id: '1', name: 'foto_01.jpg' },
      { id: '2', name: 'My_Thumbnail_Final.png' },
      { id: '3', name: 'ekran_goruntusu.png' },
      { id: '4', name: 'THUMBNAIL-kapak.webp' },
      { id: '5', name: 'sahne_2.jpg' },
    ];
    const snapshot = input.map((i) => ({ ...i }));

    const sorted = sortLibraryImagesForThumbnail(input);
    assert.deepEqual(
      sorted.map((i) => i.id),
      ['2', '4', '1', '3', '5']
    );
    // Input array and file names remain untouched
    assert.deepEqual(input, snapshot);
  });

  it('kısa kenarı 720 px altındaki görseller için düşük çözünürlük uyarısı tespit eder', () => {
    assert.equal(isLowResolutionThumbnailImage(640, 480), true);
    assert.equal(isLowResolutionThumbnailImage(1280, 700), true);
    assert.equal(isLowResolutionThumbnailImage(1280, 720), false);
    assert.equal(isLowResolutionThumbnailImage(720, 1280), false);
    assert.equal(isLowResolutionThumbnailImage(undefined, undefined), false);
    assert.equal(isLowResolutionThumbnailImage(0, 0), false);
  });
});
