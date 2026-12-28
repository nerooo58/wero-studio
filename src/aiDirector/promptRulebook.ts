import { VideoFormat } from '../types';
import { parsePromptTargetTotalSec } from './planValidator';
import { DirectorVideoStyle, PromptRulebook } from './types';

function uniqueCleanList(items: string[], maxCount = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw
      .replace(/^[\s"'“”‘’()[\],.;:!?-]+|[\s"'“”‘’()[\],.;:!?-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (clean.length < 2 || clean.length > 60) continue;
    const key = clean.toLocaleLowerCase('tr-TR');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
}

function splitCandidateTerms(segment: string): string[] {
  return segment
    .split(/,|;|\bveya\b|\bya\s+da\b|\bve\b/gi)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2 && s.length <= 45);
}

/**
 * Extracts explicit proper nouns, game titles, quoted phrases, and technical terms
 * from the user prompt and media notes to help Groq Whisper preserve Turkish spelling.
 */
export function extractDomainVocabularyHints(
  userPrompt: string,
  mediaDisplayNames: string[] = []
): string[] {
  const terms: string[] = [];
  const combined = `${userPrompt}\n${mediaDisplayNames.join(' ')}`;

  // Quoted phrases
  const quoteRe = /["“'‘]([^"”'’]{2,36})["”'’]/g;
  let qm: RegExpExecArray | null;
  while ((qm = quoteRe.exec(combined)) !== null) {
    terms.push(qm[1]);
  }

  // @handles
  const handleRe = /@[a-zA-Z0-9._-]{2,28}/g;
  let hm: RegExpExecArray | null;
  while ((hm = handleRe.exec(combined)) !== null) {
    terms.push(hm[0]);
  }

  // Likely game/project/technical terms (CamelCase, ALLCAPS>=2, or mixed alphanumeric)
  const techRe = /\b(?:[A-Z][a-z]+[A-Z][a-zA-Z0-9]*|[A-ZÇĞİÖŞÜ]{2,8}|[A-Za-z]+\d+[A-Za-z0-9]*)\b/g;
  let tm: RegExpExecArray | null;
  while ((tm = techRe.exec(combined)) !== null) {
    if (!/^(MP4|MP3|WAV|M4A|PNG|JPG|JPEG|WEBM|IMG|VID|DSC)$/i.test(tm[0])) {
      terms.push(tm[0]);
    }
  }

  return uniqueCleanList(terms, 18);
}

/**
 * Parses the user's free-form Turkish prompt into a strict, structured rulebook
 * shared across ALL 6 agents so no constraint (duration, tempo, forbidden/required
 * words, section order, media rules) is ever ignored.
 */
export function buildPromptRulebook(params: {
  prompt: string;
  format: VideoFormat;
  videoStyle: DirectorVideoStyle;
  mediaDisplayNames?: string[];
}): PromptRulebook {
  const raw = (params.prompt || '').trim();
  const lower = raw.toLocaleLowerCase('tr-TR');

  const targetDurationSec = parsePromptTargetTotalSec(raw);

  // Tempo detection
  let tempo: PromptRulebook['tempo'] =
    params.videoStyle === 'shorts_fast'
      ? 'fast'
      : params.videoStyle === 'documentary'
        ? 'calm'
        : 'medium';
  if (/(çok\s+hızlı|ultra\s+hızlı|yüksek\s+tempo|dinamik|tempolu|vurucu|hızlı\s+kesim|shorts)/.test(lower)) {
    tempo = 'fast';
  } else if (/(sakin|yavaş|sinematik|belgesel|dingin|ağır|derinlemesine)/.test(lower)) {
    tempo = 'calm';
  }

  // Tone detection
  const toneHints: string[] = [];
  if (/(komik|espri|eğlence|mizah|gülünç|absürt)/.test(lower)) toneHints.push('komik/eğlenceli');
  if (/(heyecan|enerjik|coşkulu|gaza|aksiyon|hype)/.test(lower)) toneHints.push('enerjik/heyecanlı');
  if (/(ciddi|belgesel|gizem|gerilim|merak|dramatik)/.test(lower)) toneHints.push('sinematik/meraklı');
  if (/(eğitim|öğretici|rehber|adım\s+adım|açıklayıcı|net)/.test(lower)) toneHints.push('net/öğretici');
  if (/(profesyonel|kurumsal|modern|minimal|temiz)/.test(lower)) toneHints.push('modern/profesyonel');
  if (/(samimi|doğal|sohbet|arkadaşça)/.test(lower)) toneHints.push('samimi/doğal');

  // Forbidden phrases
  const forbiddenRaw: string[] = [];
  const quotedBeforeBanRe = /["“'‘]([^"”'’]{2,40})["”'’]\s*(?:kelime(?:si|sini|leri|lerini)?|ifade(?:si|sini)?|söz(?:ü|ünü)?|yazı(?:sı|sını)?)?\s*(?:kullanma|yazma|olmasın|geçmesin|ekleme|istemiyorum|yasak)/gi;
  let m: RegExpExecArray | null;
  while ((m = quotedBeforeBanRe.exec(raw)) !== null) {
    forbiddenRaw.push(m[1]);
  }
  const afterBanRe = /(?:yasaklı?(?:\s+kelimeler)?|kullanma|yazma|geçirme|olmasın)\s*[:=-]\s*([^\n.!?]{2,120})/gi;
  while ((m = afterBanRe.exec(raw)) !== null) {
    forbiddenRaw.push(...splitCandidateTerms(m[1]));
  }
  const wordBanRe = /([a-zA-ZçğıöşüÇĞİÖŞÜ0-9_-]{3,28})\s+kelime(?:si|sini)\s+(?:kullanma|yazma|geçmesin|olmasın|yasak)/gi;
  while ((m = wordBanRe.exec(raw)) !== null) {
    forbiddenRaw.push(m[1]);
  }
  const forbiddenWords = uniqueCleanList(forbiddenRaw, 10);

  // Required phrases
  const requiredRaw: string[] = [];
  const quotedReqRe = /["“'‘]([^"”'’]{2,40})["”'’]\s*(?:kelime(?:si|sini|leri|lerini)?|ifade(?:si|sini)?|söz(?:ü|ünü)?|başlık(?:ı|ını)?)?\s*(?:mutlaka|kesinlikle|geçsin|olsun|ekle|kullan|vurgula|içersin)/gi;
  while ((m = quotedReqRe.exec(raw)) !== null) {
    requiredRaw.push(m[1]);
  }
  const afterReqRe = /(?:mutlaka\s+(?:kullan|ekle|geçsin|olsun|yaz)|zorunlu(?:\s+kelimeler)?)\s*[:=-]\s*([^\n.!?]{2,120})/gi;
  while ((m = afterReqRe.exec(raw)) !== null) {
    requiredRaw.push(...splitCandidateTerms(m[1]));
  }
  const mustIncludeRe = /(?:mutlaka|kesinlikle)\s+["“'‘]?([a-zA-ZçğıöşüÇĞİÖŞÜ0-9\s_-]{2,32})["”'’]?\s+(?:geçsin|vurgula|olsun|ekle|kullan)/gi;
  while ((m = mustIncludeRe.exec(raw)) !== null) {
    requiredRaw.push(m[1]);
  }
  const requiredWords = uniqueCleanList(
    requiredRaw.filter(
      (rw) => !forbiddenWords.some((fw) => fw.toLocaleLowerCase('tr-TR') === rw.toLocaleLowerCase('tr-TR'))
    ),
    10
  );

  // Ordered section hints
  const sectionOrderHints: string[] = [];
  const orderSentences = raw
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 8 && s.length <= 140);
  for (const sent of orderSentences) {
    const sl = sent.toLocaleLowerCase('tr-TR');
    if (/(^\d+[).]|önce\b|ilk\s+olarak|açılışta|başta\b|sonra\b|ardından\b|ortada\b|kapanışta|en\s+sonda|finalde)/.test(sl)) {
      sectionOrderHints.push(sent);
      if (sectionOrderHints.length >= 6) break;
    }
  }

  // Media rules
  const mediaRules: string[] = ['Yüklenen görsel ve videolara ASLA filtre, renk değişimi veya bozma uygulama.'];
  const skipAllVisuals = /(görsel\s+kullanma|medyasız|medya\s+kullanma|sadece\s+yazı)/.test(lower);
  if (skipAllVisuals) {
    mediaRules.push('Kullanıcı medya kullanılmamasını istedi (görsel/video sahnesi üretme).');
  }
  const preferOriginalVideoAudio = /(oyun(?:un|anışın)?\s+(?:kendi\s+)?sesi|orijinal\s+ses|videonun\s+kendi\s+sesi|konuşmasız\s+bölüm|gülüşme)/.test(lower);
  if (preferOriginalVideoAudio) {
    mediaRules.push('Uygun oynanış/tepki kesitlerinde orijinal video sesini koru (muteVideo: false).');
  }
  if (/(konuşma(?:yı|ları)?\s+kesme|sesi\s+bölme|seslerin\s+tamamı)/.test(lower)) {
    mediaRules.push('Yüklenen konuşma seslerinin tamamı eksiksiz korunsun.');
  }

  const handleMatch = /(@[a-zA-Z0-9._-]{2,30})/.exec(raw);
  const channelHandle = handleMatch ? handleMatch[1] : undefined;

  const domainTerms = extractDomainVocabularyHints(raw, params.mediaDisplayNames);

  return {
    targetFormat: params.format,
    targetDurationSec,
    tempo,
    toneHints,
    forbiddenWords,
    requiredWords,
    sectionOrderHints,
    mediaRules,
    skipAllVisuals,
    preferOriginalVideoAudio,
    channelHandle,
    domainTerms,
  };
}

/**
 * Formats the shared PromptRulebook into a concise, mandatory checklist block
 * injected into every agent's instructions so no prompt rule is overlooked.
 */
export function formatPromptRulebookForAgent(rulebook: PromptRulebook): string {
  const lines: string[] = [
    'ZORUNLU PROMPT KURALLAR LİSTESİ (HİÇBİRİNİ ATLAMA):',
    `- Format: ${rulebook.targetFormat} (${rulebook.targetFormat === '9:16' ? 'Dikey mobil/Shorts' : 'Yatay YouTube'})`,
    `- Tempo: ${rulebook.tempo === 'fast' ? 'Hızlı ve dinamik' : rulebook.tempo === 'calm' ? 'Sakin ve sinematik' : 'Dengeli ve akıcı'}`,
  ];
  if (rulebook.targetDurationSec !== null) {
    lines.push(`- Hedef Toplam Süre: Yaklaşık ${rulebook.targetDurationSec} sn`);
  }
  if (rulebook.toneHints.length > 0) {
    lines.push(`- Üslup / Ton: ${rulebook.toneHints.join(', ')}`);
  }
  if (rulebook.channelHandle) {
    lines.push(`- Kanal Kimliği: ${rulebook.channelHandle}`);
  }
  if (rulebook.requiredWords.length > 0) {
    lines.push(`- ZORUNLU KELİMELER (mutlaka geçir): ${rulebook.requiredWords.join(', ')}`);
  }
  if (rulebook.forbiddenWords.length > 0) {
    lines.push(`- YASAKLI KELİMELER (ekran metninde ASLA kullanma): ${rulebook.forbiddenWords.join(', ')}`);
  }
  if (rulebook.sectionOrderHints.length > 0) {
    lines.push(`- Bölüm Sırası Kuralları:`);
    rulebook.sectionOrderHints.forEach((h, i) => lines.push(`  ${i + 1}) ${h}`));
  }
  if (rulebook.mediaRules.length > 0) {
    lines.push(`- Medya Kuralları: ${rulebook.mediaRules.join(' | ')}`);
  }
  return lines.join('\n');
}

/**
 * Deterministically checks text fields against forbidden words from the PromptRulebook.
 */
export function findForbiddenWordsInText(rulebook: PromptRulebook, text: string): string[] {
  if (!rulebook.forbiddenWords.length || !text) return [];
  const lower = text.toLocaleLowerCase('tr-TR');
  const hits: string[] = [];
  for (const fw of rulebook.forbiddenWords) {
    const fwl = fw.toLocaleLowerCase('tr-TR');
    if (fwl.length >= 2 && lower.includes(fwl)) {
      hits.push(fw);
    }
  }
  return hits;
}

/**
 * Strips any forbidden phrase occurrence from a string as a final safety net
 * without mangling surrounding punctuation or spacing.
 */
export function stripForbiddenWordsFromText(rulebook: PromptRulebook, text: string): string {
  if (!rulebook.forbiddenWords.length || !text) return text;
  let out = text;
  for (const fw of rulebook.forbiddenWords) {
    const escaped = fw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '').replace(/\s{2,}/g, ' ').trim();
  }
  return out;
}
