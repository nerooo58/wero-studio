import { VideoFormat } from '../types';
import { parsePromptTargetTotalSec } from './planValidator';
import { DirectorVideoStyle, PromptRulebook } from './types';
import {
  extractForbiddenReplacementsFromPrompt,
  sanitizeForbiddenTextDeep,
} from './editorialGuards';
import { isPromptCommandText } from './promptLeakSanitizer';
import { formatOverlayText } from './textPolicy';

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

const PRESERVATION_VERBS = /(?:kesme|bölme|kapatma|silme|atlama|kısma|bozma|çıkarma)/i;
const PRESERVATION_NOUNS = /(?:ses|sesi|sesini|konuşma|konuşmayı|konuşmaları|gülüşme|kahkaha|oyun\s+sesi|müziği|orijinal\s+ses|tepki|altyazı)/i;

const BAN_GENERIC_NOISE = new Set([
  'bunu',
  'böyle',
  'şunu',
  'hiç',
  'asla',
  'sakın',
  'artık',
  'fazla',
  'gereksiz',
  'boş',
  'kötü',
  'uzun',
  'kısa',
  'video',
  'görsel',
  'medya',
  'sahne',
  'ses',
  'müzik',
  'intro',
  'giriş',
  'oynanış',
  'oyun sesi',
  'konuşma',
  'boşluk',
  'nefes boşluğu',
  'sessiz boşluk',
]);

function parseDurationRangeFromPrompt(raw: string): {
  minSec: number | null;
  maxSec: number | null;
  midSec: number | null;
} {
  if (!raw) return { minSec: null, maxSec: null, midSec: null };
  const lower = raw.toLocaleLowerCase('tr-TR');
  if (lower.includes('her sahne') || lower.includes('her biri')) {
    return { minSec: null, maxSec: null, midSec: null };
  }

  // Range in minutes: "5-7 dk", "2 ila 3 dakika", "1,5 - 2 dk"
  const minRange =
    /(\d+(?:[.,]\d+)?)\s*(?:-|–|—|\bila\b|\bile\b)\s*(\d+(?:[.,]\d+)?)\s*(?:dakika(?:lık)?|dk(?:'lık|'lik)?)/i.exec(
      lower
    );
  if (minRange) {
    const a = Number.parseFloat(minRange[1].replace(',', '.'));
    const b = Number.parseFloat(minRange[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b) && a > 0 && b >= a && b <= 30) {
      const minSec = Math.round(a * 60);
      const maxSec = Math.round(b * 60);
      return { minSec, maxSec, midSec: Math.round((minSec + maxSec) / 2) };
    }
  }

  // Range in seconds: "35-50 sn", "40 ila 60 saniye"
  const secRange =
    /(\d+(?:[.,]\d+)?)\s*(?:-|–|—|\bila\b|\bile\b)\s*(\d+(?:[.,]\d+)?)\s*(?:saniye(?:lik)?|sn(?:'lik|'lık)?)/i.exec(
      lower
    );
  if (secRange) {
    const a = Number.parseFloat(secRange[1].replace(',', '.'));
    const b = Number.parseFloat(secRange[2].replace(',', '.'));
    if (Number.isFinite(a) && Number.isFinite(b) && a >= 5 && b >= a && b <= 1800) {
      const minSec = Math.round(a);
      const maxSec = Math.round(b);
      return { minSec, maxSec, midSec: Math.round((minSec + maxSec) / 2) };
    }
  }

  // Upper-bound duration phrases: "1 dk altı", "60 sn altında", "en fazla 45 sn", "maksimum 1 dakika"
  const maxMinMatch =
    /(?:en\s+fazla|maksimum|max\.?|en\s+çok)?\s*(\d+(?:[.,]\d+)?)\s*(?:dakika|dk)(?:\s*(?:altı|altında|geçmesin|aşamayacak|ve\s+altı))?/i.exec(
      lower
    );
  const hasExplicitMinUnderCap =
    maxMinMatch &&
    /(?:altı|altında|geçmesin|en\s+fazla|maksimum|max\.?|en\s+çok)/.test(lower);
  if (hasExplicitMinUnderCap && maxMinMatch) {
    const mins = Number.parseFloat(maxMinMatch[1].replace(',', '.'));
    if (Number.isFinite(mins) && mins >= 0.2 && mins <= 30) {
      const capSec = Math.round(mins * 60);
      return {
        minSec: Math.max(10, Math.round(capSec * 0.5)),
        maxSec: capSec,
        midSec: Math.round(capSec * 0.85),
      };
    }
  }

  const maxSecMatch =
    /(?:en\s+fazla|maksimum|max\.?|en\s+çok)?\s*(\d+(?:[.,]\d+)?)\s*(?:saniye|sn)(?:\s*(?:altı|altında|geçmesin))?/i.exec(
      lower
    );
  const hasExplicitSecUnderCap =
    maxSecMatch &&
    /(?:altı|altında|geçmesin|en\s+fazla|maksimum|max\.?|en\s+çok)/.test(lower);
  if (hasExplicitSecUnderCap && maxSecMatch) {
    const capSec = Math.round(Number.parseFloat(maxSecMatch[1].replace(',', '.')));
    if (Number.isFinite(capSec) && capSec >= 8 && capSec <= 1800) {
      return {
        minSec: Math.max(6, Math.round(capSec * 0.55)),
        maxSec: capSec,
        midSec: Math.round(capSec * 0.88),
      };
    }
  }

  // Larger single duration in minutes (e.g. "8 dk video", "6 dakikalık")
  const singleMin =
    /(?:toplam(?:da)?\s*|yaklaşık\s*)?(\d+(?:[.,]\d+)?)\s*(?:dakika(?:lık)?|dk(?:'lık|'lik)?)/i.exec(
      lower
    );
  if (singleMin) {
    const mins = Number.parseFloat(singleMin[1].replace(',', '.'));
    if (Number.isFinite(mins) && mins >= 0.25 && mins <= 30) {
      const sec = Math.round(mins * 60);
      return { minSec: Math.round(sec * 0.9), maxSec: Math.round(sec * 1.1), midSec: sec };
    }
  }

  const single = parsePromptTargetTotalSec(raw);
  if (single !== null) {
    return {
      minSec: Math.round(single * 0.9),
      maxSec: Math.round(single * 1.1),
      midSec: single,
    };
  }
  return { minSec: null, maxSec: null, midSec: null };
}

function detectFormatHintFromPrompt(lower: string): VideoFormat | undefined {
  const wantsPortrait = /(?:9:16|dikey|shorts|reels|tiktok|vertical)/.test(lower);
  const wantsLandscape = /(?:16:9|yatay|youtube\s+videosu|uzun\s+video|horizontal)/.test(lower);
  if (wantsPortrait && !wantsLandscape) return '9:16';
  if (wantsLandscape && !wantsPortrait) return '16:9';
  return undefined;
}

function extractMainTopicAndSubtopics(raw: string): {
  mainTopic: string | undefined;
  subtopics: string[];
} {
  if (!raw.trim()) return { mainTopic: undefined, subtopics: [] };
  const sentences = raw
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6);

  const metaCommandRe = /^(?:kesinlikle|asla|sakın|lütfen|not:|kural:|format:|süre:|tempo:|yasak|zorunlu|bu\s+bir\s+deneme|bu\s+bir\s+test)/i;
  const contentSentences = sentences.filter((s) => {
    const l = s.toLocaleLowerCase('tr-TR');
    if (/^(?:abone|yorum|takip)\b/.test(l) && s.length < 40) return false;
    if (isPromptCommandText(s) && s.length < 65) return false;
    return !metaCommandRe.test(l) || s.length > 55;
  });

  const stripBoilerplate = (s: string) =>
    s
      .replace(
        /(?:profesyonel\s+bir\s+)?(?:youtube|shorts|reels)?\s*(?:video(?:su)?|kurgusu|edit(?:i)?)\s*(?:hazırla|yap|oluştur|kurgula)/gi,
        ''
      )
      .replace(/(?:hızlı\s+geçiş(?:ler)?|arka\s*plan\s+[^\s]+(?:\s+[^\s]+)?)\s*(?:olsun|ekle|koy|yap|kullan)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

  const firstTopicRaw = stripBoilerplate(contentSentences[0] ?? '');
  const mainTopic =
    firstTopicRaw.length >= 4 && !isPromptCommandText(firstTopicRaw)
      ? formatOverlayText(firstTopicRaw, { kind: 'title', maxChars: 110 })
      : undefined;

  const subtopics: string[] = [];
  for (const s of contentSentences.slice(0, 5)) {
    const clauses = s
      .split(/,|;|\bardından\b|\bsonra\b|\bönce\b|\bve\b/gi)
      .map((c) => stripBoilerplate(c))
      .filter((c) => c.length >= 5 && c.length <= 70);
    for (const c of clauses) {
      const l = c.toLocaleLowerCase('tr-TR');
      if (/(?:kullanma|olmasın|koyma|yazma|yasak)/.test(l)) continue;
      if (isPromptCommandText(c)) continue;
      if (!subtopics.some((ex) => ex.toLocaleLowerCase('tr-TR') === l)) {
        subtopics.push(c);
      }
      if (subtopics.length >= 6) break;
    }
    if (subtopics.length >= 6) break;
  }

  return { mainTopic, subtopics };
}

function detectTargetAudience(lower: string): string | undefined {
  if (/(?:yeni\s+başlayan|hiç\s+bilmeyen|temel\s+seviye|sıfırdan)/.test(lower)) {
    return 'Yeni başlayanlar ve konuyu ilk kez öğrenenler';
  }
  if (/(?:oyuncu|gamer|oyun\s+sever|valorant|minecraft|cs2|pubg|fortnite|gta)/.test(lower)) {
    return 'Oyun ve eğlence odaklı izleyici kitlesi';
  }
  if (/(?:geliştirici|yazılımcı|kod|mühendis|yapay\s+zek[aâ]|ai|teknoloji)/.test(lower)) {
    return 'Teknoloji, yazılım ve AI meraklıları';
  }
  if (/(?:genç|shorts|reels|tiktok|hızlı\s+tüketim)/.test(lower)) {
    return 'Hızlı akış seven mobil / Shorts izleyicisi';
  }
  if (/(?:öğrenci|ders|eğitim|sınav|akademik)/.test(lower)) {
    return 'Öğrenme odaklı eğitim izleyicisi';
  }
  return undefined;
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

  const quoteRe = /["“'‘]([^"”'’]{2,36})["”'’]/g;
  let qm: RegExpExecArray | null;
  let qGuard = 0;
  while ((qm = quoteRe.exec(combined)) !== null && qGuard++ < 64) {
    if (qm.index === quoteRe.lastIndex) quoteRe.lastIndex += 1;
    terms.push(qm[1]);
  }

  const handleRe = /@[a-zA-Z0-9._-]{2,28}/g;
  let hm: RegExpExecArray | null;
  let hGuard = 0;
  while ((hm = handleRe.exec(combined)) !== null && hGuard++ < 64) {
    if (hm.index === handleRe.lastIndex) handleRe.lastIndex += 1;
    terms.push(hm[0]);
  }

  const techRe = /\b(?:[A-Z][a-z]+[A-Z][a-zA-Z0-9]*|[A-ZÇĞİÖŞÜ]{2,8}|[A-Za-z]+\d+[A-Za-z0-9]*)\b/g;
  let tm: RegExpExecArray | null;
  let tGuard = 0;
  while ((tm = techRe.exec(combined)) !== null && tGuard++ < 64) {
    if (tm.index === techRe.lastIndex) techRe.lastIndex += 1;
    if (!/^(MP4|MP3|WAV|M4A|PNG|JPG|JPEG|WEBM|IMG|VID|DSC)$/i.test(tm[0])) {
      terms.push(tm[0]);
    }
  }

  return uniqueCleanList(terms, 18);
}

/**
 * Deep Turkish Prompt Understanding Engine:
 * Parses natural, messy, conversational Turkish prompts into a rich structured editing
 * brief & rulebook shared across ALL 6 agents (Local, Hybrid, and Full AI).
 */
export function buildPromptRulebook(params: {
  prompt: string;
  format: VideoFormat;
  videoStyle: DirectorVideoStyle;
  mediaDisplayNames?: string[];
}): PromptRulebook {
  const raw = (params.prompt || '').trim();
  const lower = raw.toLocaleLowerCase('tr-TR');

  const detectedFormatHint = detectFormatHintFromPrompt(lower);
  const { minSec, maxSec, midSec } = parseDurationRangeFromPrompt(raw);
  const targetDurationSec = midSec;

  // Tempo detection
  let tempo: PromptRulebook['tempo'] =
    params.videoStyle === 'shorts_fast' || detectedFormatHint === '9:16'
      ? 'fast'
      : params.videoStyle === 'documentary'
        ? 'calm'
        : 'medium';
  if (/(çok\s+hızlı|ultra\s+hızlı|yüksek\s+tempo|dinamik|tempolu|vurucu|hızlı\s+kesim|shorts|reels)/.test(lower)) {
    tempo = 'fast';
  } else if (/(sakin|yavaş|sinematik|belgesel|dingin|ağır|derinlemesine)/.test(lower)) {
    tempo = 'calm';
  }

  // Energy curve selection
  let energyCurve: PromptRulebook['energyCurve'] =
    tempo === 'fast' || params.format === '9:16'
      ? 'fast_punch'
      : params.videoStyle === 'tutorial'
        ? 'steady_tutorial'
        : params.videoStyle === 'documentary'
          ? 'calm_arc'
          : 'hook_climb_climax';
  if (/(eğitim|rehber|nasıl\s+yapılır|kurulum|adım\s+adım)/.test(lower) && tempo !== 'fast') {
    energyCurve = 'steady_tutorial';
  } else if (/(doruk|bomba|komik|heyecan|patlama|zirve)/.test(lower) && tempo !== 'fast') {
    energyCurve = 'hook_climb_climax';
  }

  // Tone detection
  const toneHints: string[] = [];
  if (/(komik|espri|eğlence|mizah|gülünç|absürt|troll)/.test(lower)) toneHints.push('komik/eğlenceli');
  if (/(heyecan|enerjik|coşkulu|gaza|aksiyon|hype|bomba)/.test(lower)) toneHints.push('enerjik/heyecanlı');
  if (/(ciddi|belgesel|gizem|gerilim|merak|dramatik)/.test(lower)) toneHints.push('sinematik/meraklı');
  if (/(eğitim|öğretici|rehber|adım\s+adım|açıklayıcı|net|detaylı)/.test(lower)) toneHints.push('net/öğretici');
  if (/(profesyonel|kurumsal|modern|minimal|temiz)/.test(lower)) toneHints.push('modern/profesyonel');
  if (/(samimi|doğal|sohbet|arkadaşça|akıcı)/.test(lower)) toneHints.push('samimi/doğal');

  // Deep Turkish negation, ban & exclusion parser
  const forbiddenRaw: string[] = [];
  const excludeVisualTags: string[] = [];
  const preferVisualTags: string[] = [];

  // 1. Explicit quoted bans: "X" kullanma / olmasın / geçmesin / ekleme / kaldır
  const quotedBeforeBanRe = /["“'‘]([^"”'’]{2,40})["”'’]\s*(?:kelime(?:si|sini|leri|lerini)?|ifade(?:si|sini)?|söz(?:ü|ünü)?|yazı(?:sı|sını)?)?\s*(?:kullanma|yazma|olmasın|geçmesin|ekleme|koyma|kaldır|çıkar(?:t)?|istemiyorum|yasak)/gi;
  let m: RegExpExecArray | null;
  let qbGuard = 0;
  while ((m = quotedBeforeBanRe.exec(raw)) !== null && qbGuard++ < 64) {
    if (m.index === quotedBeforeBanRe.lastIndex) quotedBeforeBanRe.lastIndex += 1;
    forbiddenRaw.push(m[1]);
  }

  // 2. Colon lists: yasaklı: x, y / kullanma: a, b
  const afterBanRe = /(?:yasaklı?(?:\s+kelimeler)?|kullanma|yazma|geçirme|olmasın|ekleme|kaldır)\s*[:=-]\s*([^\n.!?]{2,120})/gi;
  let abGuard = 0;
  while ((m = afterBanRe.exec(raw)) !== null && abGuard++ < 64) {
    if (m.index === afterBanRe.lastIndex) afterBanRe.lastIndex += 1;
    forbiddenRaw.push(...splitCandidateTerms(m[1]));
  }

  // 3. Explicit unquoted Turkish word/phrase bans: "X kelimesi olmasın", "asla X yazma", "sakın X kullanma", "X kaldır", "X hariç"
  const clauses = raw
    .split(/[\n.!?;,]+/)
    .map((c) => c.trim())
    .filter((c) => c.length >= 4);

  const mediaRules: string[] = ['Yüklenen görsel ve videolara ASLA filtre, renk değişimi veya bozma uygulama.'];
  let preferOriginalVideoAudio = false;
  let keepUnbrokenSpeech = false;
  let noSilentBreaks = false;
  let skipAllVisuals = false;

  for (const clause of clauses) {
    const cl = clause.toLocaleLowerCase('tr-TR');

    // Preservation commands ("gülüşme sesi kesme", "konuşmayı bölme", "oyun sesini kapatma")
    if (PRESERVATION_VERBS.test(cl) && PRESERVATION_NOUNS.test(cl)) {
      if (/(?:konuşma|anlatım|ses(?:i|ini|leri|lerini)?)/.test(cl)) {
        keepUnbrokenSpeech = true;
        mediaRules.push('Konuşma ve gülüşme/tepki sesleri asla kesilmeden bütün korunsun.');
      }
      if (/(?:gülüşme|kahkaha|oyun\s+sesi|orijinal\s+ses|tepki)/.test(cl)) {
        preferOriginalVideoAudio = true;
      }
      continue;
    }

    // Visual-only / audio-only directives inside clauses
    if (/(?:görsel\s+kullanma|medyasız|medya\s+kullanma|sadece\s+yazı)/.test(cl)) {
      skipAllVisuals = true;
      continue;
    }
    if (/(?:sessiz\s+boşluk|nefes\s+boşluğu|es\s+bırakma|ara\s+koyma).*(?:olmasın|koyma|bırakma|yapma)/.test(cl)) {
      noSilentBreaks = true;
      mediaRules.push('Sahne aralarına uzun sessiz nefes boşluğu ekleme.');
    }
    if (/(?:oyun(?:un|anışın)?\s+sesi(?:ni)?\s+(?:koyma|kullanma|kapat|olmasın|kıs)|sessiz\s+oynanış\s+olmasın)/.test(cl)) {
      mediaRules.push('Video kesitlerinde dış anlatım varken veya genel olarak oyun sesini kıs/kapat.');
    } else if (/(?:oyun(?:un|anışın)?\s+(?:kendi\s+)?sesi|orijinal\s+ses|videonun\s+kendi\s+sesi|konuşmasız\s+bölüm|gülüşme)/.test(cl)) {
      preferOriginalVideoAudio = true;
    }

    if (/(?:sadece|yalnızca)\s+(?:arayüz|ekran|kod|menü)/.test(cl)) {
      preferVisualTags.push('AI/geliştirme', 'menü/lobi', 'ekran/bilgi');
      excludeVisualTags.push('oynanış', 'bomba anı');
      mediaRules.push('Yalnızca arayüz, ekran görüntüsü ve sistem görsellerine öncelik ver.');
    }
    if (/(?:oynanış|oyun\s+videosu|gameplay).*(?:olmasın|koyma|gösterme|kullanma|kaldır|hariç)/.test(cl)) {
      excludeVisualTags.push('oynanış', 'yüksek aksiyon');
    }

    // Detect "X kelimesi/ifadesi/sözü kullanma/olmasın/geçmesin/yazma/kaldır"
    const namedWordBan = /([a-zA-ZçğıöşüÇĞİÖŞÜ0-9_-]{2,28})\s+(?:kelime(?:si|sini)?|ifade(?:si|sini)?|söz(?:ü|ünü)?|terim(?:i|ini)?)\s+(?:olmasın|geçmesin|kullanma|yazma|ekleme|kaldır|hariç|yasak)/i.exec(
      clause
    );
    if (namedWordBan) {
      forbiddenRaw.push(namedWordBan[1]);
    }

    // Detect "(asla|sakın)? X (kullanma|yazma|koyma|ekleme|kaldır|olmasın|geçmesin)"
    const naturalBan = /^(?:ama\s+|lütfen\s+|kesinlikle\s+|asla\s+|sakın\s+)*([a-zA-ZçğıöşüÇĞİÖŞÜ0-9\s_-]{2,34}?)\s+(?:kullanma|yazma|ekleme|koyma|kaldır|çıkar(?:t)?|geçmesin|olmasın|istemiyorum)$/i.exec(
      clause
    );
    if (naturalBan) {
      const candidate = naturalBan[1].trim();
      const candLower = candidate.toLocaleLowerCase('tr-TR');
      if (
        candidate.length >= 3 &&
        candidate.split(/\s+/).length <= 3 &&
        !BAN_GENERIC_NOISE.has(candLower) &&
        !PRESERVATION_NOUNS.test(candLower)
      ) {
        forbiddenRaw.push(candidate);
      }
    }

    // Detect "X hariç"
    const haricMatch = /([a-zA-ZçğıöşüÇĞİÖŞÜ0-9_-]{3,28})\s+hariç/i.exec(clause);
    if (haricMatch) {
      const term = haricMatch[1].trim();
      if (!BAN_GENERIC_NOISE.has(term.toLocaleLowerCase('tr-TR'))) {
        forbiddenRaw.push(term);
      }
    }
  }

  // Fallback legacy unquoted word-ban scan across full raw prompt
  const wordBanRe = /([a-zA-ZçğıöşüÇĞİÖŞÜ0-9_-]{3,28})\s+kelime(?:si|sini)\s+(?:kullanma|yazma|geçmesin|olmasın|ekleme|kaldır|yasak)/gi;
  let wbGuard = 0;
  while ((m = wordBanRe.exec(raw)) !== null && wbGuard++ < 64) {
    if (m.index === wordBanRe.lastIndex) wordBanRe.lastIndex += 1;
    forbiddenRaw.push(m[1]);
  }
  const forbiddenWords = uniqueCleanList(forbiddenRaw, 12);

  // Required phrases
  const requiredRaw: string[] = [];
  const quotedReqRe = /["“'‘]([^"”'’]{2,40})["”'’]\s*(?:kelime(?:si|sini|leri|lerini)?|ifade(?:si|sini)?|söz(?:ü|ünü)?|başlık(?:ı|ını)?)?\s*(?:mutlaka|kesinlikle|geçsin|olsun|ekle|kullan|vurgula|içersin)/gi;
  let qrGuard = 0;
  while ((m = quotedReqRe.exec(raw)) !== null && qrGuard++ < 64) {
    if (m.index === quotedReqRe.lastIndex) quotedReqRe.lastIndex += 1;
    requiredRaw.push(m[1]);
  }
  const afterReqRe = /(?:mutlaka\s+(?:kullan|ekle|geçsin|olsun|yaz)|zorunlu(?:\s+kelimeler)?)\s*[:=-]\s*([^\n.!?]{2,120})/gi;
  let arGuard = 0;
  while ((m = afterReqRe.exec(raw)) !== null && arGuard++ < 64) {
    if (m.index === afterReqRe.lastIndex) afterReqRe.lastIndex += 1;
    requiredRaw.push(...splitCandidateTerms(m[1]));
  }
  const mustIncludeRe = /(?:mutlaka|kesinlikle)\s+["“'‘]?([a-zA-ZçğıöşüÇĞİÖŞÜ0-9\s_-]{2,32})["”'’]?\s+(?:geçsin|vurgula|olsun|ekle|kullan)/gi;
  let miGuard = 0;
  while ((m = mustIncludeRe.exec(raw)) !== null && miGuard++ < 64) {
    if (m.index === mustIncludeRe.lastIndex) mustIncludeRe.lastIndex += 1;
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

  // Narrative section weights based on style & energy curve
  const sectionWeights: Array<{ label: string; weightPct: number }> =
    energyCurve === 'fast_punch'
      ? [
          { label: 'Açılış Kancası (0-3 sn)', weightPct: 16 },
          { label: 'Hızlı Gelişme & Kanıt', weightPct: 54 },
          { label: 'Doruk / Komik An', weightPct: 20 },
          { label: 'Sıkı Kapanış CTA', weightPct: 10 },
        ]
      : energyCurve === 'steady_tutorial'
        ? [
            { label: 'Kısa Problem & Kanca', weightPct: 12 },
            { label: 'Adım Adım Anlatım & Ekran', weightPct: 62 },
            { label: 'Pratik Örnek / Sonuç', weightPct: 16 },
            { label: 'Net Kapanış CTA', weightPct: 10 },
          ]
        : energyCurve === 'calm_arc'
          ? [
              { label: 'Sinematik Giriş', weightPct: 15 },
              { label: 'Derin Gelişme & Bağlam', weightPct: 60 },
              { label: 'Güçlü Kırılma / Çıkarım', weightPct: 15 },
              { label: 'Sakin Kapanış', weightPct: 10 },
            ]
          : [
              { label: 'Güçlü Açılış Kancası (İlk 3-8 sn)', weightPct: 14 },
              { label: 'Tempolu Gelişme & Nefes Boşlukları', weightPct: 56 },
              { label: 'Final Öncesi Doruk / Komik Kesit', weightPct: 20 },
              { label: 'Temiz Kapanış & CTA', weightPct: 10 },
            ];

  if (skipAllVisuals) {
    mediaRules.push('Kullanıcı medya kullanılmamasını istedi (görsel/video sahnesi üretme).');
  }
  if (preferOriginalVideoAudio) {
    mediaRules.push('Uygun oynanış/tepki/gülüşme kesitlerinde orijinal video sesini koru (muteVideo: false).');
  }
  if (keepUnbrokenSpeech || /(konuşma(?:yı|ları)?\s+kesme|sesi\s+bölme|seslerin\s+tamamı)/.test(lower)) {
    keepUnbrokenSpeech = true;
    mediaRules.push('Yüklenen konuşma seslerinin tamamı bölünmeden korunsun.');
  }

  const handleMatch = /(@[a-zA-Z0-9._-]{2,30})/.exec(raw);
  const channelHandle = handleMatch ? handleMatch[1].replace(/[._-]+$/, '') : undefined;
  const domainTerms = extractDomainVocabularyHints(raw, params.mediaDisplayNames);
  const { mainTopic, subtopics } = extractMainTopicAndSubtopics(raw);
  const targetAudience = detectTargetAudience(lower);

  return {
    targetFormat: params.format,
    detectedFormatHint,
    targetDurationSec,
    targetDurationMinSec: minSec,
    targetDurationMaxSec: maxSec,
    tempo,
    energyCurve,
    mainTopic,
    subtopics,
    targetAudience,
    toneHints,
    forbiddenWords,
    forbiddenReplacements: extractForbiddenReplacementsFromPrompt(raw, forbiddenWords),
    requiredWords,
    sectionOrderHints,
    sectionWeights,
    mediaRules: uniqueCleanList(mediaRules, 8),
    excludeVisualTags: uniqueCleanList(excludeVisualTags, 6),
    preferVisualTags: uniqueCleanList(preferVisualTags, 6),
    noSilentBreaks,
    keepUnbrokenSpeech,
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
  const curveLabels: Record<NonNullable<PromptRulebook['energyCurve']>, string> = {
    hook_climb_climax: 'Kanca → Yükselen Gelişme → Nefes/Aksiyon → Final Öncesi Doruk → Kapanış',
    fast_punch: 'Anında Kanca → Hızlı Kesim (1.5-3.5 sn görsel değişim) → Çarpıcı Final',
    steady_tutorial: 'Problem Kancası → Adım Adım Ekran/Arayüz → Somut Sonuç → Kapanış',
    calm_arc: 'Merak Açılışı → Derinlikli Anlatım → Çıkarım Zirvesi → Zarif Kapanış',
  };

  const lines: string[] = [
    'ZORUNLU PROMPT KURALLAR LİSTESİ & KURGU BRİEFİ (HİÇBİRİNİ ATLAMA):',
    `- Format: ${rulebook.targetFormat} (${rulebook.targetFormat === '9:16' ? 'Dikey mobil/Shorts' : 'Yatay YouTube'})${
      rulebook.detectedFormatHint && rulebook.detectedFormatHint !== rulebook.targetFormat
        ? ` [Prompt ipucu: ${rulebook.detectedFormatHint}]`
        : ''
    }`,
    `- Tempo: ${rulebook.tempo === 'fast' ? 'Hızlı ve dinamik' : rulebook.tempo === 'calm' ? 'Sakin ve sinematik' : 'Dengeli ve akıcı'}`,
  ];

  if (rulebook.mainTopic) {
    lines.push(`- Ana Konu: ${rulebook.mainTopic}`);
  }
  if (rulebook.subtopics && rulebook.subtopics.length > 0) {
    lines.push(`- Alt Başlıklar: ${rulebook.subtopics.join(' · ')}`);
  }
  if (rulebook.targetAudience) {
    lines.push(`- Hedef Kitle: ${rulebook.targetAudience}`);
  }
  if (rulebook.energyCurve) {
    lines.push(`- Enerji & Dikkat Eğrisi: ${curveLabels[rulebook.energyCurve]}`);
  }
  if (rulebook.targetDurationMinSec && rulebook.targetDurationMaxSec && rulebook.targetDurationMinSec !== rulebook.targetDurationMaxSec) {
    lines.push(`- Hedef Toplam Süre Aralığı: ${rulebook.targetDurationMinSec}–${rulebook.targetDurationMaxSec} sn`);
  } else if (rulebook.targetDurationSec !== null) {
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
  if (rulebook.preferVisualTags && rulebook.preferVisualTags.length > 0) {
    lines.push(`- ÖNCELİKLİ GÖRSEL TÜRLERİ: ${rulebook.preferVisualTags.join(', ')}`);
  }
  if (rulebook.excludeVisualTags && rulebook.excludeVisualTags.length > 0) {
    lines.push(`- KAÇINILACAK GÖRSEL TÜRLERİ: ${rulebook.excludeVisualTags.join(', ')}`);
  }
  if (rulebook.sectionWeights && rulebook.sectionWeights.length > 0) {
    lines.push(
      `- Bölüm Ağırlıkları: ${rulebook.sectionWeights.map((w) => `${w.label} (~%${w.weightPct})`).join(' | ')}`
    );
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
  return sanitizeForbiddenTextDeep(
    text,
    rulebook.forbiddenWords,
    rulebook.forbiddenReplacements
  ).text;
}
