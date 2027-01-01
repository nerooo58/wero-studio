import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HYBRID_MIN_KEYWORD_OVERLAP,
  applyHybridWindowTextGrounding,
  computeWindowKeywordOverlap,
  extractShortTranscriptSentence,
} from '../src/aiDirector/planValidator';
import type { SubtitleSegment } from '../src/subtitles/types';
import type { CardsScene, TitleScene } from '../src/types';

function makeTitleScene(id: string, duration: number, title: string, subtitle: string): TitleScene {
  return {
    id,
    type: 'title',
    templateId: 1,
    kicker: '',
    title,
    subtitle,
    duration,
    transition: 'fade',
    transitionDuration: 0.4,
    motionStyle: 'smooth',
    textAnimation: 'normal',
  };
}

describe('hybridWindowText', () => {
  it('excludes speech outside each scene [start, end] window, even inside a spanning segment', () => {
    const subtitles: SubtitleSegment[] = [
      {
        id: 'seg_1',
        startSec: 0,
        endSec: 12,
        words: [
          { text: 'Başlangıçta', startSec: 0.2, endSec: 1.0 },
          { text: 'uzay', startSec: 1.1, endSec: 1.8 },
          { text: 'teleskobu', startSec: 1.9, endSec: 2.9 },
          { text: 'görüntülerini', startSec: 3.0, endSec: 4.1 },
          { text: 'inceliyoruz.', startSec: 4.2, endSec: 4.9 },
          // Scene 2 window [5, 10]
          { text: 'Güneş', startSec: 5.2, endSec: 5.8 },
          { text: 'enerjisi', startSec: 5.9, endSec: 6.7 },
          { text: 'panelleri', startSec: 6.8, endSec: 7.7 },
          { text: 'yüksek', startSec: 7.8, endSec: 8.4 },
          { text: 'verim', startSec: 8.5, endSec: 9.0 },
          { text: 'sağlıyor.', startSec: 9.1, endSec: 9.8 },
          // Outside scene 2
          { text: 'Sonunda', startSec: 10.2, endSec: 10.9 },
          { text: 'batarya', startSec: 11.0, endSec: 11.8 },
        ],
      },
    ];

    const scene2Extracted = extractShortTranscriptSentence({
      subtitles,
      windowStartSec: 5,
      windowEndSec: 10,
      transcriptText: 'Genel transkriptte geçen alakasız otomobil kelimesi.',
      maxLen: 80,
    });
    assert.ok(scene2Extracted.includes('Güneş enerjisi'));
    assert.doesNotMatch(scene2Extracted, /uzay|teleskobu|batarya|otomobil/i);

    const grounded = applyHybridWindowTextGrounding(
      [
        makeTitleScene('sc_1', 5, 'Alakasız Başlık', 'Alakasız Alt Yazı.'),
        makeTitleScene('sc_2', 5, 'Başka Konu', 'Başka Açıklama.'),
      ],
      subtitles
    );

    assert.doesNotMatch(grounded[0].title, /Güneş|enerjisi|batarya/i);
    assert.doesNotMatch(grounded[1].title, /uzay|teleskobu|batarya/i);
    assert.match(grounded[1].title, /Güneş enerjisi panelleri/i);
  });

  it('leaves overlay text empty when scene window has fewer than 3 spoken words', () => {
    const subtitles: SubtitleSegment[] = [
      {
        id: 'seg_short',
        startSec: 0,
        endSec: 10,
        words: [
          { text: 'Evet', startSec: 0.5, endSec: 1.0 },
          { text: 'tamam', startSec: 1.2, endSec: 1.8 },
          // Far outside scene 1 [0, 5]
          { text: 'Kapsamlı', startSec: 6.0, endSec: 6.8 },
          { text: 'analiz', startSec: 6.9, endSec: 7.5 },
          { text: 'burada', startSec: 7.6, endSec: 8.2 },
          { text: 'başlıyor.', startSec: 8.3, endSec: 9.0 },
        ],
      },
    ];

    assert.equal(
      extractShortTranscriptSentence({
        subtitles,
        windowStartSec: 0,
        windowEndSec: 5,
        transcriptText: 'Bu genel metin sızmamalı.',
      }),
      ''
    );

    const grounded = applyHybridWindowTextGrounding(
      [
        makeTitleScene('sc_few', 5, 'Genel Başlık', 'Genel Alt Yazı'),
        makeTitleScene('sc_silent', 5, 'Dosya IMG_1234.mp4', 'Yedek'),
      ],
      [
        {
          id: 'seg_only_two',
          startSec: 0,
          endSec: 2,
          words: [
            { text: 'Evet', startSec: 0.5, endSec: 1.0 },
            { text: 'tamam', startSec: 1.2, endSec: 1.8 },
          ],
        },
      ]
    );

    assert.equal(grounded[0].title, '');
    assert.equal(grounded[0].subtitle, '');
    assert.equal(grounded[1].title, '');
    assert.equal(grounded[1].subtitle, '');
  });

  it('drops low-overlap text and cards relative to the scene transcript window', () => {
    const windowText = 'Deniz ekosisteminde mercan resifleri yüzlerce balık türüne barınak oluyor.';
    const lowOverlap = computeWindowKeywordOverlap('Oyun performans ayarları ve ekran kartı', windowText);
    assert.ok(lowOverlap < HYBRID_MIN_KEYWORD_OVERLAP);

    const subtitles: SubtitleSegment[] = [
      {
        id: 'seg_ocean',
        startSec: 0,
        endSec: 6,
        words: [
          { text: 'Deniz', startSec: 0.2, endSec: 0.8 },
          { text: 'ekosisteminde', startSec: 0.9, endSec: 1.9 },
          { text: 'mercan', startSec: 2.0, endSec: 2.6 },
          { text: 'resifleri', startSec: 2.7, endSec: 3.5 },
          { text: 'barınak', startSec: 3.6, endSec: 4.3 },
          { text: 'oluyor.', startSec: 4.4, endSec: 5.2 },
        ],
      },
    ];

    const cardsScene: CardsScene = {
      id: 'sc_cards',
      type: 'cards',
      templateId: 1,
      title: 'IMG_9999.mp4',
      subtitle: 'Oyun ayarları ve fps artışı.',
      duration: 6,
      transition: 'fade',
      transitionDuration: 0.4,
      motionStyle: 'smooth',
      textAnimation: 'normal',
      cards: [
        {
          id: 'c_bad',
          label: '01',
          title: 'Ekran Kartı',
          description: 'Yüksek çözünürlük ayarları',
        },
        {
          id: 'c_good',
          label: '02',
          title: 'Mercan Resifleri.',
          description: 'Deniz ekosisteminde barınak oluyor.',
        },
      ],
    };

    const [result] = applyHybridWindowTextGrounding([cardsScene], subtitles) as CardsScene[];
    assert.doesNotMatch(result.title, /IMG_9999|Oyun/i);
    assert.match(result.title, /Deniz ekosisteminde/i);
    assert.doesNotMatch(result.subtitle, /Oyun|fps/i);
    assert.equal(result.cards[0].title, '');
    assert.equal(result.cards[0].description, '');
    assert.equal(result.cards[1].title, 'Mercan Resifleri.');
    assert.equal(result.cards[1].description, 'Deniz ekosisteminde barınak oluyor.');
  });

  it('formats output via TextPolicy formatOverlayText (no trailing period on titles, preserved on subtitles)', () => {
    const subtitles: SubtitleSegment[] = [
      {
        id: 'seg_fmt',
        startSec: 0,
        endSec: 6,
        words: [
          { text: 'Yeni', startSec: 0.2, endSec: 0.7 },
          { text: 'batarya', startSec: 0.8, endSec: 1.5 },
          { text: 'teknolojisi', startSec: 1.6, endSec: 2.6 },
          { text: 'menzili', startSec: 2.7, endSec: 3.4 },
          { text: 'artırıyor.', startSec: 3.5, endSec: 4.5 },
        ],
      },
    ];

    const [grounded] = applyHybridWindowTextGrounding(
      [makeTitleScene('sc_fmt', 6, 'Yeni batarya teknolojisi.', 'Yeni batarya teknolojisi menzili artırıyor.')],
      subtitles
    );

    assert.equal(grounded.title, 'Yeni batarya teknolojisi');
    assert.ok(!grounded.title.endsWith('.'));
    assert.equal(grounded.subtitle, 'Yeni batarya teknolojisi menzili artırıyor.');
  });
});
