import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OVERLAY_WORD_BOUNDARY_MIN_RATIO,
  applyOverlayPunctuationPolicy,
  compactDisplayText,
  formatOverlayText,
  toUpperTr,
  trimToCleanBoundary,
} from '../src/aiDirector/textPolicy';
import { compactDisplayText as localCopywriterCompactDisplayText } from '../src/aiDirector/localCopywriter';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';

describe('textPolicy', () => {
  it('re-exports the exact same compactDisplayText function reference from localCopywriter', () => {
    assert.strictEqual(localCopywriterCompactDisplayText, compactDisplayText);
  });

  it('strips trailing single period on title while preserving ?, !, and ellipsis', () => {
    assert.equal(
      formatOverlayText('Yeni Bir Dönem Başladı.', { kind: 'title' }),
      'Yeni Bir Dönem Başladı'
    );
    assert.equal(
      formatOverlayText('Neden Bu Kadar Hızlı?', { kind: 'title' }),
      'Neden Bu Kadar Hızlı?'
    );
    assert.equal(
      formatOverlayText('İnanılmaz Sonuç!', { kind: 'title' }),
      'İnanılmaz Sonuç!'
    );
    assert.equal(
      formatOverlayText('Beklenen an geldi…', { kind: 'title' }),
      'Beklenen an geldi…'
    );
    assert.equal(
      formatOverlayText('Devam ediyor...', { kind: 'title' }),
      'Devam ediyor...'
    );
    assert.equal(
      formatOverlayText('Kısa Başlık, ', { kind: 'title' }),
      'Kısa Başlık'
    );
  });

  it('preserves sentence-ending ., ?, ! on subtitle while removing dangling clause connectors', () => {
    assert.equal(
      formatOverlayText('Bu yöntem zaman kazandırıyor.', { kind: 'subtitle' }),
      'Bu yöntem zaman kazandırıyor.'
    );
    assert.equal(
      formatOverlayText('Sizce doğru mu?', { kind: 'subtitle' }),
      'Sizce doğru mu?'
    );
    assert.equal(
      formatOverlayText('Kesinlikle dikkat et!', { kind: 'subtitle' }),
      'Kesinlikle dikkat et!'
    );
    assert.equal(
      formatOverlayText('İlk adım olarak,', { kind: 'subtitle' }),
      'İlk adım olarak'
    );
    assert.equal(
      formatOverlayText('Özetlemek gerekirse —', { kind: 'subtitle' }),
      'Özetlemek gerekirse'
    );

    // Oversized subtitle trimmed by maxWords prefers sentence end inside budget and keeps period
    const trimmed = formatOverlayText(
      'İlk cümle net bitti. Ardından çok uzun bir devam açıklaması geliyor.',
      { kind: 'subtitle', maxWords: 6 }
    );
    assert.equal(trimmed, 'İlk cümle net bitti.');
  });

  it('never cuts mid-word when a whitespace boundary exists', () => {
    const sample = 'Tarih boyunca şehirler büyüdü ve yeni yollar açıldı.';
    const cut = trimToCleanBoundary(sample, { maxChars: 24 });
    assert.equal(cut.trimmed, true);
    assert.equal(cut.text, 'Tarih boyunca şehirler');

    const compacted = compactDisplayText(sample, 24, 'subtitle');
    assert.equal(compacted, 'Tarih boyunca şehirler');
    assert.equal(sample[compacted.length], ' ');

    // Also test maxChars cutting right inside a word when space is below preferred ratio
    const shortLead = 'Bir süperuzunbirleşikTürkçekelimedenemesi daha var';
    const maxChars = 20;
    const minRatioIndex = Math.floor(maxChars * OVERLAY_WORD_BOUNDARY_MIN_RATIO);
    assert.ok(shortLead.slice(0, maxChars).lastIndexOf(' ') < minRatioIndex);
    const safeCut = compactDisplayText(shortLead, maxChars, 'card');
    assert.equal(safeCut, 'Bir');
  });

  it('preserves Turkish letters ı, İ, ş, ğ, ç, ö, ü when uppercasing', () => {
    assert.equal(
      toUpperTr('ışık işık ığdır şehir özgürlük çınar ümit'),
      'IŞIK İŞIK IĞDIR ŞEHİR ÖZGÜRLÜK ÇINAR ÜMİT'
    );
    assert.equal(
      formatOverlayText('İstanbul’da güneşli bir öğleden sonra.', {
        kind: 'title',
        uppercaseTr: true,
      }),
      'İSTANBUL’DA GÜNEŞLİ BİR ÖĞLEDEN SONRA'
    );
  });

  it('preserves Turkish smart quotes and ellipsis across punctuation policies', () => {
    assert.equal(
      formatOverlayText('“Büyük değişim başladı.”', { kind: 'subtitle' }),
      '“Büyük değişim başladı.”'
    );
    assert.equal(
      formatOverlayText('“Büyük değişim başladı.”', { kind: 'title' }),
      '“Büyük değişim başladı”'
    );
    assert.equal(
      formatOverlayText('‘Sabır en büyük güçtür…’', { kind: 'card' }),
      '‘Sabır en büyük güçtür…’'
    );
    assert.equal(
      applyOverlayPunctuationPolicy('Ve hikaye devam ediyor…', 'subtitle'),
      'Ve hikaye devam ediyor…'
    );
    assert.equal(
      formatOverlayText('Çok uzun bir açıklama metni burada sürüyor ve uzuyor', {
        kind: 'subtitle',
        maxChars: 28,
        ellipsisOnTrim: true,
      }).endsWith('…'),
      true
    );
  });

  it('cuts strictly on a word boundary after threshold in compactDisplayText', () => {
    const text = 'Yatay kurgu ritmi izleyiciyi ekranda tutmayı başarıyor ve merak duygusunu canlı bırakıyor';
    const maxChars = 42;
    const minBoundary = Math.floor(maxChars * OVERLAY_WORD_BOUNDARY_MIN_RATIO);
    const result = compactDisplayText(text, maxChars, 'card');

    assert.ok(result.length <= maxChars);
    assert.ok(result.length >= minBoundary);
    assert.ok(!result.endsWith(' '));
    // Verify the character immediately following result in source is whitespace (whole word)
    assert.equal(text[result.length], ' ');
  });

  it('routes promptRulebook mainTopic cleanly through title text policy without mid-word slice', () => {
    const longTopic =
      'Türkiye’nin tarihi taş köprülerini ve antik su kemerlerini adım adım keşfettiğimiz kapsamlı belgesel yolculuğu başlıyor.';
    const rulebook = buildPromptRulebook({
      prompt: longTopic,
      format: '16:9',
      videoStyle: 'documentary',
    });
    assert.ok(rulebook.mainTopic);
    assert.ok(rulebook.mainTopic.length <= 110);
    assert.ok(!rulebook.mainTopic.endsWith('.'));
    // Ensure mainTopic ends on a whole word (next char in longTopic is whitespace or punctuation)
    const nextChar = longTopic[rulebook.mainTopic.length];
    assert.ok(
      nextChar === ' ' || nextChar === ',' || nextChar === '.' || nextChar === undefined,
      `mainTopic kelime ortasından kesildi: "${rulebook.mainTopic}" (sonraki: "${nextChar}")`
    );
  });
});
