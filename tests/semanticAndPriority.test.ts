import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildPromptRulebook } from '../src/aiDirector/promptRulebook';
import {
  RULE_PRIORITY_HIERARCHY,
  enforceCentralRulePriorities,
  formatRulePriorityForPrompt,
} from '../src/aiDirector/rulePriority';
import {
  detectEditorialRoleFromText,
  scoreVisualFourSignals,
  stemTurkishWord,
  tokenizeAndStemTurkish,
} from '../src/aiDirector/semanticMatcher';
import type { MediaItem } from '../src/types';

function makeVisual(id: string, name: string, kind: 'image' | 'video' = 'image'): MediaItem {
  return {
    id,
    name,
    kind,
    url: `blob:test/${id}`,
    mimeType: kind === 'video' ? 'video/mp4' : 'image/jpeg',
    size: 2048,
    width: 1920,
    height: 1080,
    duration: kind === 'video' ? 12 : undefined,
  };
}

describe('semanticMatcher — 4 Sinyalli Konu–Medya Eşleştirme', () => {
  it('Türkçe ekleri ve eşanlam kümelerini doğru normalleştirir', () => {
    assert.equal(stemTurkishWord('oynanışlarını'), 'oynanışlar');
    assert.equal(stemTurkishWord('oynanışı'), 'oynanış');
    const vec = tokenizeAndStemTurkish('Arayüz panelindeki ayarları güncelledik');
    assert.ok(vec.clusters.has('ui_screen'));
    assert.ok(detectEditorialRoleFromText('Adım adım kurulum nasıl yapılır?').sceneTypeHint === 'list');
    assert.equal(detectEditorialRoleFromText('Performans %45 hızlandı').sceneTypeHint, 'stat');
  });

  it('açıklama/kod/arayüz anlatımında alakasız aksiyon oynanışını reddeder, ekran görüntüsünü seçer', () => {
    const rulebook = buildPromptRulebook({
      prompt: 'Arayüz tasarımını ve yapay zekâ kod ayarlarını anlat.',
      format: '16:9',
      videoStyle: 'tutorial',
    });

    const uiScore = scoreVisualFourSignals({
      topicText: 'Yapay zekâ ayar paneli ve yeni arayüz tasarımı nasıl çalışıyor',
      format: '16:9',
      sceneNarrativeProgress: 0.25,
      rulebook,
      candidate: {
        kind: 'image',
        displayName: 'ayarlar_paneli.png',
        contentTag: 'AI/geliştirme',
        keywords: ['arayüz', 'panel', 'ayar', 'kod'],
        summary: 'Uygulamanın yeni karanlık ayarlar ekranı',
        visualKindHint: 'static_screen',
        confidenceLevel: 'high',
        width: 1920,
        height: 1080,
      },
    });

    const randomActionScore = scoreVisualFourSignals({
      topicText: 'Yapay zekâ ayar paneli ve yeni arayüz tasarımı nasıl çalışıyor',
      format: '16:9',
      sceneNarrativeProgress: 0.25,
      rulebook,
      candidate: {
        kind: 'video',
        displayName: 'VID_9999.mp4',
        contentTag: 'bomba anı',
        keywords: ['patlama', 'çatışma', 'skor'],
        summary: 'Hızlı çatışma ve patlama sekansı',
        visualKindHint: 'action',
        energyLevel: 'high',
        confidenceLevel: 'uncertain',
        width: 1080,
        height: 1920,
        startSec: 9,
        sourceDurationSec: 12,
      },
    });

    assert.ok(uiScore.totalScore > 0.55, `UI görseli yüksek skor almalı (${uiScore.totalScore})`);
    assert.ok(
      randomActionScore.totalScore < 0.08,
      `Uyumsuz aksiyon klibi reddedilmeli (<0.08, alınan: ${randomActionScore.totalScore})`
    );
    assert.ok(randomActionScore.signals.mediaNatureScore < 0);
  });

  it('excludeVisualTags ile yasaklı görsel türlerini güçlü biçimde cezalandırır', () => {
    const rulebook = buildPromptRulebook({
      prompt: 'Sadece arayüz ekranlarını göster, oynanış olmasın.',
      format: '16:9',
      videoStyle: 'tutorial',
    });

    const excluded = scoreVisualFourSignals({
      topicText: 'Yeni özellikler ve sistem özeti',
      format: '16:9',
      sceneNarrativeProgress: 0.4,
      rulebook,
      candidate: {
        kind: 'video',
        displayName: 'mac_kaydi.mp4',
        contentTag: 'oynanış',
        keywords: ['maç', 'aksiyon'],
        visualKindHint: 'action',
        energyLevel: 'high',
        confidenceLevel: 'high',
      },
    });

    assert.ok(excluded.signals.mediaNatureScore <= -0.5);
  });
});

describe('rulePriority — Merkezi Kural Öncelik Sırası ve Çakışma Çözümü', () => {
  it('6 seviyeli hiyerarşi eksiksiz ve 1→6 sıralıdır', () => {
    assert.equal(RULE_PRIORITY_HIERARCHY.length, 6);
    assert.deepEqual(
      RULE_PRIORITY_HIERARCHY.map((e) => e.priority),
      [1, 2, 3, 4, 5, 6]
    );
    assert.ok(formatRulePriorityForPrompt(true).includes('1>6'));
    assert.ok(formatRulePriorityForPrompt(false).includes('Kullanıcı Prompt Kuralları'));
  });

  it('Öncelik 1–4 çakışmalarını deterministik çözer (yasaklı/zorunlu, görselsiz, çakışan ses, süre sınırı)', () => {
    const rulebook = buildPromptRulebook({
      prompt: 'Görsel kullanma, "abartı" kelimesi olmasın, "Wero" mutlaka geçsin.',
      format: '16:9',
      videoStyle: 'energetic_youtube',
    });

    const res = enforceCentralRulePriorities({
      raw: {
        audioPlacements: [
          { clipId: 'c1', timelineStartSec: 0 },
          { clipId: 'c2', timelineStartSec: 2.0 }, // overlaps c1 (duration 5s)
        ],
        scenes: [
          {
            type: 'media',
            templateId: 2,
            title: 'Büyük abartı açılışı',
            subtitle: 'Çok hızlı abartı anlatım',
            duration: 1.0, // below 2.0s min bound
            mediaSlots: [{ mediaId: 'img1' }],
          },
          {
            type: 'title',
            templateId: 6,
            title: 'Devam Bölümü',
            subtitle: 'Kısa özet',
            duration: 45, // above 30.0s max bound
          },
        ],
      },
      rulebook,
      visualItems: [makeVisual('img1', 'kapak.png', 'image')],
      speechClips: [
        {
          id: 'c1',
          mediaId: 'a1',
          name: 'ses1.mp3',
          timelineStartSec: 0,
          sourceStartSec: 0,
          durationSec: 5,
          sourceDurationSec: 5,
          volume: 1,
          muted: false,
        },
        {
          id: 'c2',
          mediaId: 'a2',
          name: 'ses2.mp3',
          timelineStartSec: 5.15,
          sourceStartSec: 0,
          durationSec: 4,
          sourceDurationSec: 4,
          volume: 1,
          muted: false,
        },
      ],
      format: '16:9',
    });

    const scenes = res.draft.scenes ?? [];
    assert.ok(res.conflictsResolved >= 4);
    assert.equal(scenes[0].type, 'title', 'skipAllVisuals media sahnesini title yapmalı');
    assert.equal(scenes[0].mediaSlots, undefined);
    assert.ok(!JSON.stringify(scenes).toLocaleLowerCase('tr-TR').includes('abartı'));
    assert.ok(JSON.stringify(scenes).includes('Wero'), 'zorunlu kelime koruma olarak eklenmeli');
    assert.equal(scenes[0].duration, 2, 'süre alt sınırı 2 sn olmalı');
    assert.equal(scenes[1].duration, 30, 'süre üst sınırı 30 sn olmalı');

    const placements = res.draft.audioPlacements ?? [];
    assert.ok(
      placements[1].timelineStartSec >= placements[0].timelineStartSec + 5,
      'çakışan konuşma klipleri ayrılmalı'
    );
  });

  it('medya yoksa Öncelik 2 ile media sahnesini title sahnesine çevirir ve konuşma bitişine kadar süreyi uzatır', () => {
    const res = enforceCentralRulePriorities({
      raw: {
        scenes: [
          { type: 'media', templateId: 1, title: 'Medya', duration: 3 },
          { type: 'cta', templateId: 1, title: 'Kapanış', duration: 3 },
        ],
      },
      visualItems: [],
      speechClips: [
        {
          id: 'c1',
          mediaId: 'a1',
          name: 'anlatim.mp3',
          timelineStartSec: 0,
          sourceStartSec: 0,
          durationSec: 10,
          sourceDurationSec: 10,
          volume: 1,
          muted: false,
        },
      ],
      format: '9:16',
    });

    const scenes = res.draft.scenes ?? [];
    assert.equal(scenes[0].type, 'title');
    const total = scenes.reduce((sum, s) => sum + (s.duration ?? 0), 0);
    assert.ok(total >= 10, `toplam süre konuşmayı kesmemeli (${total} >= 10)`);
  });
});
