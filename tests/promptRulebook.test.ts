import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPromptRulebook,
  extractDomainVocabularyHints,
  findForbiddenWordsInText,
  formatPromptRulebookForAgent,
  stripForbiddenWordsFromText,
} from '../src/aiDirector/promptRulebook';

describe('promptRulebook — Derin Türkçe Prompt Çözümleme', () => {
  it('format, süre aralığı ve tekil süreyi doğru çözer', () => {
    const shortsRule = buildPromptRulebook({
      prompt: 'Hızlı ve komik bir dikey Shorts videosu yap, 35-50 sn sürsün.',
      format: '9:16',
      videoStyle: 'shorts_fast',
    });
    assert.equal(shortsRule.detectedFormatHint, '9:16');
    assert.equal(shortsRule.tempo, 'fast');
    assert.equal(shortsRule.energyCurve, 'fast_punch');
    assert.equal(shortsRule.targetDurationMinSec, 35);
    assert.equal(shortsRule.targetDurationMaxSec, 50);
    assert.equal(shortsRule.targetDurationSec, 43);

    const ytRule = buildPromptRulebook({
      prompt: 'Sakin belgesel tarzında yatay YouTube videosu, 2-3 dakika olsun.',
      format: '16:9',
      videoStyle: 'documentary',
    });
    assert.equal(ytRule.detectedFormatHint, '16:9');
    assert.equal(ytRule.tempo, 'calm');
    assert.equal(ytRule.energyCurve, 'calm_arc');
    assert.equal(ytRule.targetDurationMinSec, 120);
    assert.equal(ytRule.targetDurationMaxSec, 180);

    const uniformRule = buildPromptRulebook({
      prompt: 'Her sahne 4 sn olsun, toplam belirtmiyorum.',
      format: '16:9',
      videoStyle: 'energetic_youtube',
    });
    assert.equal(uniformRule.targetDurationSec, null);
  });

  it('yasaklı ve zorunlu kelimeleri tırnaklı, listeli ve doğal kalıplardan çıkarır', () => {
    const rule = buildPromptRulebook({
      prompt: [
        'Oyun geliştirme devlog videosu yap @WeroDev.',
        '"clickbait" kelimesini kullanma.',
        'Yasaklı: ucuz, sıkıcı.',
        'Asla abartı yazma.',
        'Spoiler hariç.',
        '"Wero Studio" ifadesi mutlaka geçsin.',
        'Zorunlu: Türkçe, yerel.',
      ].join(' '),
      format: '16:9',
      videoStyle: 'energetic_youtube',
    });

    const forbiddenLower = rule.forbiddenWords.map((w) => w.toLocaleLowerCase('tr-TR'));
    assert.ok(forbiddenLower.includes('clickbait'), 'tırnaklı yasaklı kelime bulunmalı');
    assert.ok(forbiddenLower.includes('ucuz'), 'liste yasaklı kelime bulunmalı');
    assert.ok(forbiddenLower.includes('sıkıcı'), 'liste yasaklı kelime bulunmalı');
    assert.ok(forbiddenLower.includes('abartı'), 'doğal yasaklı kelime bulunmalı');
    assert.ok(forbiddenLower.includes('spoiler'), 'hariç kalıbı yasaklı kelime olmalı');

    const reqLower = rule.requiredWords.map((w) => w.toLocaleLowerCase('tr-TR'));
    assert.ok(reqLower.includes('wero studio'), 'tırnaklı zorunlu ifade bulunmalı');
    assert.ok(reqLower.includes('türkçe'), 'liste zorunlu kelime bulunmalı');
    assert.ok(reqLower.includes('yerel'), 'liste zorunlu kelime bulunmalı');
    assert.equal(rule.channelHandle, '@WeroDev');

    const sample = 'Bu clickbait değil, ucuz numara da yok ama Wero Studio burada.';
    assert.deepEqual(
      findForbiddenWordsInText(rule, sample).map((w) => w.toLocaleLowerCase('tr-TR')).sort(),
      ['clickbait', 'ucuz']
    );
    const cleaned = stripForbiddenWordsFromText(rule, sample);
    assert.equal(findForbiddenWordsInText(rule, cleaned).length, 0);
  });

  it('koruma kurallarını yasaklı kelime sanmaz ve bayrakları doğru açar', () => {
    const rule = buildPromptRulebook({
      prompt:
        'Gülüşme sesi kesme, konuşmayı bölme, oyun sesini kapatma! Sadece arayüz ekranlarını göster, oynanış olmasın.',
      format: '16:9',
      videoStyle: 'tutorial',
    });

    assert.equal(rule.keepUnbrokenSpeech, true);
    assert.equal(rule.preferOriginalVideoAudio, true);
    assert.equal(rule.forbiddenWords.length, 0, 'koruma komutları yasaklı kelimeye eklenmemeli');
    assert.ok(rule.preferVisualTags?.includes('menü/lobi'));
    assert.ok(rule.excludeVisualTags?.includes('oynanış'));

    const skipVisualRule = buildPromptRulebook({
      prompt: 'Görsel kullanma, sadece tipografi olsun.',
      format: '9:16',
      videoStyle: 'shorts_fast',
    });
    assert.equal(skipVisualRule.skipAllVisuals, true);

    const formatted = formatPromptRulebookForAgent(rule);
    assert.ok(formatted.includes('ZORUNLU PROMPT KURALLAR LİSTESİ'));
    assert.ok(formatted.includes('ÖNCELİKLİ GÖRSEL TÜRLERİ'));
  });

  it('özel isimleri ve teknik terimleri domain ipuçlarına çıkarır', () => {
    const hints = extractDomainVocabularyHints(
      'Yeni "WeroStudio" sürümünde MP4 ve @WeroOfficial desteği, GPT4o yerine yerel motor.',
      ['sahne_01.mp4', 'arayuz_panel.png']
    );
    assert.ok(hints.some((h) => h.includes('WeroStudio')));
    assert.ok(hints.some((h) => h.includes('@WeroOfficial')));
    assert.ok(!hints.some((h) => /^mp4$/i.test(h)), 'dosya uzantıları gürültü olarak elenmeli');
  });
});
