import { callGeminiMultimodal } from '../aiDirector/agentProviders';
import { sanitizePromptLeak } from '../aiDirector/promptLeakSanitizer';
import { loadApiPool } from '../aiDirector/settings';
import { sanitizeThumbnailText } from './templates';

export interface ThumbnailAiSuggestionResult {
  suggestions: string[];
  errorMessage?: string;
}

function parseSuggestionArray(rawText: string, contextHint?: string): string[] {
  const cleaned = (rawText || '')
    .replace(/```json/gi, '')
    .replace(/```/g, '')
    .trim();

  const cleanList = (arr: string[]): string[] =>
    arr
      .map((s) =>
        sanitizePromptLeak({
          candidate: sanitizeThumbnailText(s, 30),
          userPrompt: contextHint,
          defaultFallback: '',
          maxLen: 30,
          kind: 'thumbnail',
        })
      )
      .filter((s) => s.length >= 2)
      .slice(0, 3);

  const tryExtractJson = (input: string): string[] => {
    const start = input.indexOf('[');
    const end = input.lastIndexOf(']');
    if (start === -1 || end <= start) return [];
    const parsed = JSON.parse(input.slice(start, end + 1));
    if (!Array.isArray(parsed)) return [];
    return cleanList(parsed.filter((v): v is string => typeof v === 'string'));
  };

  try {
    const jsonArr = tryExtractJson(cleaned);
    if (jsonArr.length > 0) return jsonArr;
  } catch {
    // Fallback to line-based parsing
  }

  return cleanList(
    cleaned
      .split(/\r?\n/)
      .map((line) => line.replace(/^[\d\-*•.)\s]+/, '').replace(/^["'“”]+|["'“”]+$/g, ''))
  );
}

/**
 * Lightweight optional AI headline helper using ONLY the single configured Gemini model
 * (`gemini-3.5-flash-lite`) via the centralized API Pool. Never throws when API is absent.
 */
export async function suggestThumbnailHeadlines(params: {
  projectName?: string;
  userContext?: string;
  templateName?: string;
}): Promise<ThumbnailAiSuggestionResult> {
  const pool = loadApiPool();
  const geminiEntry = pool.find(
    (entry) => entry.enabled && entry.provider === 'gemini' && entry.apiKey.trim().length > 0
  );

  if (!geminiEntry) {
    return {
      suggestions: [],
      errorMessage: 'API Havuzunda etkin Gemini anahtarı bulunamadı. Yazıyı elle düzenleyebilirsiniz.',
    };
  }

  const contextLines = [
    params.projectName ? `Proje Başlığı: ${params.projectName}` : '',
    params.userContext ? `Ek Bağlam / Not: ${params.userContext}` : '',
    params.templateName ? `Kapak Şablonu: ${params.templateName}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const userPrompt = `${contextLines || 'Genel YouTube videosu'}

Bu video için YouTube kapağında büyük ve net okunacak tam 3 adet en keskin 2-3 kelimelik Türkçe kapak yazısı öner.
Kurallar:
- Yalnızca JSON string dizisi döndür: ["...", "...", "..."]
- Video başlığını birebir tekrarlama; kapağa uygun 2-3 kelimelik çarpıcı kanca yaz.
- Kullanıcının teknik komutlarını kopyalama; sahte kanal adı, "@kanal", "TBD", "Lorem" yazma.
- Türkçe karakterleri (ğ, ş, ı, İ, ö, ü, ç) doğru kullan.`;

  try {
    const res = await callGeminiMultimodal({
      apiKey: geminiEntry.apiKey,
      systemInstruction:
        'Sen Wero Studio için kısa, net, yüksek tıklanabilir 2-3 kelimelik Türkçe YouTube kapak başlıkları üreten editörsün. Yalnızca JSON dizi döndür.',
      userPrompt,
      timeoutMs: 14000,
    });
    const parsed = parseSuggestionArray(res.text, params.userContext);
    if (parsed.length === 0) {
      return {
        suggestions: [],
        errorMessage: 'AI geçerli öneri döndürmedi. Yazıyı elle düzenleyebilirsiniz.',
      };
    }
    return { suggestions: parsed };
  } catch {
    return {
      suggestions: [],
      errorMessage: 'AI önerisi şu an alınamadı. İnternet veya API kotasını kontrol edin.',
    };
  }
}
