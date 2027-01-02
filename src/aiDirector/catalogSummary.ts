import {
  ALL_TRANSITIONS,
  BACKGROUND_MOTION_LABELS,
  DIRECTIONAL_TRANSITIONS,
  MOTION_STYLE_LABELS,
  TEXT_ANIMATION_LABELS,
  TRANSITION_CATEGORY_LABELS,
  TRANSITION_CATEGORY_MAP,
  TRANSITION_DIRECTION_LABELS,
  TRANSITION_LABELS_FULL,
} from '../engine/animations';
import { THEME_PALETTES } from '../presets';
import { CARDS_MULTI_FIELD_SCHEMAS } from '../scenes/cardsTemplateFields';
import { LIST_MULTI_FIELD_SCHEMAS } from '../scenes/listTemplateFields';
import { getMediaSlotCount, getMediaSlotShortTag } from '../scenes/mediaSlots';
import { MEDIA_MULTI_FIELD_SCHEMAS } from '../scenes/mediaTemplateFields';
import { STAT_MULTI_FIELD_SCHEMAS } from '../scenes/statTemplateFields';
import { CTA_MULTI_FIELD_SCHEMAS } from '../scenes/ctaTemplateFields';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';
import { TITLE_MULTI_FIELD_SCHEMAS } from '../scenes/titleTemplateFields';
import { SUBTITLE_PRESET_OPTIONS } from '../subtitles/types';
import { SceneType, TransitionType } from '../types';

export interface FieldSchemaEntry {
  key: string;
  label: string;
}

export interface TemplateFieldFullDef {
  key: string;
  label: string;
  maxLength: number;
  multiline?: boolean;
  mono?: boolean;
  halfWidth?: boolean;
}

/**
 * Deterministic character-limit guidance for template text fields (since *TemplateFields
 * files do not declare explicit maxLength values).
 */
export function inferTemplateFieldMaxLength(
  key: string,
  opts: { multiline?: boolean; mono?: boolean; halfWidth?: boolean } = {}
): number {
  const k = key.toLowerCase();
  if (k === 'vsbadge' || k === 'decimals' || k === 'showbar') return 8;
  if (k === 'prefix' || k === 'suffix' || k === 'pctunit' || k === 'unitlabel' || k.endsWith('unit')) return 12;
  if (k === 'value' || k === 'barprogress' || k === 'avgfps' || k === 'minfps' || k === 'maxfps' || k.endsWith('val') || k.endsWith('score')) return 18;
  if (k === 'handle') return 32;
  if (k === 'buttontext' || k === 'kicker' || k.endsWith('badge') || k.endsWith('tag') || k.endsWith('lbl') || k.endsWith('label') || k.endsWith('code')) return 32;
  if (k === 'channelname') return 40;
  if (k.includes('date') || k.includes('period') || k.includes('source')) return 48;
  if (opts.multiline) return 180;
  if (k === 'subtitle' || k.includes('desc') || k.includes('note') || k.includes('summary') || k.includes('bridge') || k.includes('ticker') || k.includes('quote')) return 140;
  if (opts.mono && opts.halfWidth) return 28;
  if (opts.mono) return 48;
  if (k === 'title' || k.endsWith('title') || k.endsWith('name')) return 64;
  return opts.halfWidth ? 42 : 90;
}

const CLASSIC_FIELD_LABELS: Record<string, string> = {
  title: 'Ana Başlık',
  subtitle: 'Alt Başlık',
  kicker: 'Üst Etiket',
  cards: 'Kartlar (label, title, description)',
  items: 'Liste Maddeleri (title, value)',
  style: 'Liste Stili',
  value: 'Sayısal Değer',
  prefix: 'Ön Ek',
  suffix: 'Son Ek',
  decimals: 'Ondalık Basamak',
  unitLabel: 'Birim Etiketi',
  barProgress: 'Çubuk Yüzdesi (0-100)',
  showBar: 'İlerleme Çubuğu Göster',
  channelName: 'Kanal Adı',
  handle: 'Kullanıcı Adı (@handle)',
  buttonText: 'Buton Metni',
};

/**
 * Returns the exact multi-field schema definitions for a template, or null for classic templates.
 */
export function getTemplateMultiFieldSchema(
  type: SceneType,
  templateId: number
): FieldSchemaEntry[] | null {
  switch (type) {
    case 'title':
      return TITLE_MULTI_FIELD_SCHEMAS[templateId] ?? null;
    case 'media':
      return MEDIA_MULTI_FIELD_SCHEMAS[templateId] ?? null;
    case 'cards':
      return CARDS_MULTI_FIELD_SCHEMAS[templateId] ?? null;
    case 'list':
      return LIST_MULTI_FIELD_SCHEMAS[templateId] ?? null;
    case 'stat':
      return STAT_MULTI_FIELD_SCHEMAS[templateId] ?? null;
    case 'cta':
      return CTA_MULTI_FIELD_SCHEMAS[templateId] ?? null;
    case 'chart':
      return null;
  }
}

/**
 * Returns full field definitions (key, label, maxLength, multiline/mono/halfWidth)
 * for ANY of the 240 templates (both classic 1..20 and multi-field 21..40).
 */
export function getTemplateFieldDefs(
  type: SceneType,
  templateId: number
): TemplateFieldFullDef[] {
  const multiMap: Record<
    SceneType,
    Record<number, Array<{ key: string; label: string; multiline?: boolean; mono?: boolean; halfWidth?: boolean }>>
  > = {
    title: TITLE_MULTI_FIELD_SCHEMAS,
    media: MEDIA_MULTI_FIELD_SCHEMAS,
    cards: CARDS_MULTI_FIELD_SCHEMAS,
    list: LIST_MULTI_FIELD_SCHEMAS,
    stat: STAT_MULTI_FIELD_SCHEMAS,
    cta: CTA_MULTI_FIELD_SCHEMAS,
    chart: {},
  };
  const multiDefs = multiMap[type]?.[templateId];
  if (multiDefs && multiDefs.length > 0) {
    return multiDefs.map((def) => ({
      key: def.key,
      label: def.label,
      maxLength: inferTemplateFieldMaxLength(def.key, def),
      ...(def.multiline ? { multiline: true } : {}),
      ...(def.mono ? { mono: true } : {}),
      ...(def.halfWidth ? { halfWidth: true } : {}),
    }));
  }

  return getTemplateExpectedFields(type, templateId)
    .filter((key) => key !== 'media')
    .map((key) => {
      const multiline = key === 'subtitle';
      const mono =
        key === 'kicker' ||
        key === 'value' ||
        key === 'prefix' ||
        key === 'suffix' ||
        key === 'decimals' ||
        key === 'barProgress' ||
        key === 'unitLabel' ||
        key === 'handle';
      return {
        key,
        label: CLASSIC_FIELD_LABELS[key] ?? key,
        maxLength: inferTemplateFieldMaxLength(key, { multiline, mono }),
        ...(multiline ? { multiline: true } : {}),
        ...(mono ? { mono: true } : {}),
      };
    });
}

export function getTotalCatalogTemplateCount(): number {
  return (Object.keys(TEMPLATE_CATALOG) as SceneType[]).reduce(
    (sum, type) => sum + TEMPLATE_CATALOG[type].length,
    0
  );
}

const CLASSIC_STAT_EXTRA_KEYS: Record<number, string[]> = {
  1: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress', 'showBar'],
  2: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  3: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  4: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  5: ['value', 'prefix', 'suffix', 'decimals'],
  6: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel'],
  7: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel'],
  8: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel'],
  9: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  10: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  11: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  12: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel'],
  13: ['value', 'decimals', 'unitLabel'],
  14: ['value', 'decimals', 'unitLabel'],
  15: ['value', 'prefix', 'suffix', 'decimals', 'barProgress'],
  16: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  17: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel', 'barProgress'],
  18: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel'],
  19: ['barProgress', 'unitLabel'],
  20: ['value', 'prefix', 'suffix', 'decimals', 'unitLabel'],
};

const CLASSIC_CTA_FIELDS: Record<number, string[]> = {
  1: ['title', 'channelName', 'handle', 'buttonText'],
  2: ['title', 'channelName', 'handle', 'buttonText'],
  3: ['title', 'channelName', 'handle', 'buttonText'],
  4: ['title', 'channelName', 'buttonText'],
  5: ['title', 'subtitle', 'channelName', 'buttonText'],
  6: ['title', 'subtitle', 'channelName', 'handle', 'buttonText'],
  7: ['title', 'channelName', 'handle', 'buttonText'],
  8: ['channelName', 'handle', 'buttonText'],
  9: ['title', 'channelName', 'buttonText'],
  10: ['title', 'subtitle', 'buttonText'],
  11: ['title', 'buttonText'],
  12: ['title', 'channelName', 'handle', 'buttonText'],
  13: ['title', 'channelName', 'buttonText'],
  14: ['title', 'handle', 'buttonText'],
  15: ['title', 'buttonText'],
  16: ['title', 'subtitle', 'channelName', 'handle', 'buttonText'],
  17: ['title', 'subtitle', 'channelName', 'handle', 'buttonText'],
  18: ['title', 'buttonText'],
  19: ['title', 'channelName', 'buttonText'],
  20: ['title', 'buttonText'],
};

function dedupeFieldKeys(keys: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const key of keys) {
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/**
 * Returns the exact machine-readable list of text/data field keys actually read
 * by a template ID across all 6 families (classic 1..20 and multi-field 21..40).
 */
export function getTemplateExpectedFields(type: SceneType, templateId: number): string[] {
  const multiSchema = getTemplateMultiFieldSchema(type, templateId);
  if (multiSchema && multiSchema.length > 0) {
    const keys = multiSchema.map((entry) => entry.key);
    if (type === 'media') {
      keys.push('media');
    }
    return dedupeFieldKeys(keys);
  }

  switch (type) {
    case 'title':
      return ['title', 'subtitle', 'kicker'];
    case 'media':
      return templateId === 19 || templateId === 20
        ? ['title', 'media']
        : ['title', 'subtitle', 'media'];
    case 'cards':
      return templateId === 8 ? ['title', 'cards'] : ['title', 'subtitle', 'cards'];
    case 'list':
      return ['title', 'subtitle', 'items'];
    case 'stat': {
      const extraKeys = CLASSIC_STAT_EXTRA_KEYS[templateId] ?? [
        'value',
        'prefix',
        'suffix',
        'decimals',
        'unitLabel',
      ];
      return ['title', 'subtitle', ...extraKeys];
    }
    case 'cta':
      return [...(CLASSIC_CTA_FIELDS[templateId] ?? ['title', 'subtitle', 'channelName', 'handle', 'buttonText'])];
    case 'chart':
      return ['title', 'subtitle', 'chart'];
  }
}

/**
 * Builds the complete `templateSchemas` map for `_weroExportContext` covering
 * all 240 templates in `TEMPLATE_CATALOG` (`title:1` .. `cta:40`).
 */
export function buildTemplateSchemasMap(): Record<string, string[]> {
  const schemas: Record<string, string[]> = {};
  for (const type of ['title', 'media', 'cards', 'list', 'stat', 'cta', 'chart'] as SceneType[]) {
    for (const meta of TEMPLATE_CATALOG[type]) {
      schemas[`${type}:${meta.id}`] = getTemplateExpectedFields(type, meta.id);
    }
  }
  return schemas;
}

function buildCategorizedTransitionsLine(): string {
  const grouped: Record<string, string[]> = {};
  for (const t of ALL_TRANSITIONS) {
    const cat = TRANSITION_CATEGORY_MAP[t as TransitionType] || 'classic';
    if (!grouped[cat]) grouped[cat] = [];
    grouped[cat].push(`${t} (${TRANSITION_LABELS_FULL[t]})`);
  }
  return (Object.keys(grouped) as Array<keyof typeof TRANSITION_CATEGORY_LABELS>)
    .map((cat) => `- ${TRANSITION_CATEGORY_LABELS[cat]}: ${grouped[cat].join(', ')}`)
    .join('\n');
}

/**
 * Generates a compact, exact, live catalog reference covering ALL 240 templates,
 * their real media slot counts, their exact extraFields keys, categorized transitions,
 * transition durations, directions, motion styles, text animations, background motions,
 * waveform/music options, subtitle presets, and palettes.
 */
export function buildLiveCatalogPromptBlock(): string {
  const lines: string[] = [];

  lines.push('=== WERO STUDIO CANLI ŞABLON KATALOĞU ===');
  lines.push(`Toplam şablon: ${getTotalCatalogTemplateCount()} (6 kategori). YALNIZCA bu ID ve alan adlarını kullan.`);
  lines.push('');

  const typeHeaders: Record<SceneType, string> = {
    title: 'KATEGORİ "title" (Başlık / Açılış) — klasik (1-20): kicker,title,subtitle | çoklu alanlı (21-40): extraFields',
    media: 'KATEGORİ "media" (Kendi Medya Sahnesi) — mediaSlots ile yüklenen görsel/video atanır (layout: framed|fullscreen, fit: contain|cover, showCaption: true|false; ASLA filtre yok!)',
    cards: 'KATEGORİ "cards" (Kartlar / Vurgu) — klasik (1-20): cards[{label,title,description}] | çoklu alanlı (21-40): extraFields',
    list: 'KATEGORİ "list" (Madde / Sıralama / Liste) — klasik (1-20): style(numbered|check|comparison),items[{title,value}] | çoklu alanlı (21-40): extraFields',
    stat: 'KATEGORİ "stat" (İstatistik / Sayaç) — klasik (1-20): value,prefix,suffix,decimals,barProgress,showBar,unitLabel | çoklu alanlı (21-40): extraFields',
    cta: 'KATEGORİ "cta" (Kapanış / Çağrı) — klasik (1-20): title,subtitle,channelName,handle,buttonText | çoklu alanlı (21-40): extraFields',
    chart: 'KATEGORİ "chart" (Animasyonlu Grafik / Tablo) — 1:line, 2:bar, 3:pie, 4:table (chart: {type, unit, accentColor, source, labels, values, columns, rows})',
  };

  for (const type of ['title', 'media', 'cards', 'list', 'stat', 'cta', 'chart'] as SceneType[]) {
    lines.push(typeHeaders[type]);
    for (const meta of TEMPLATE_CATALOG[type]) {
      const parts: string[] = [`#${meta.id} ${meta.name} (${meta.shortDesc})`];
      if (type === 'media') {
        const slotCount = getMediaSlotCount(meta.id);
        const slotTags: string[] = [];
        for (let i = 0; i < slotCount; i++) {
          slotTags.push(getMediaSlotShortTag(meta.id, i));
        }
        parts.push(`[medya:${slotCount} (${slotTags.join(', ')})]`);
      }
      const schema = getTemplateMultiFieldSchema(type, meta.id);
      if (schema && schema.length > 0) {
        parts.push(`[alanlar:${schema.map((f) => f.key).join(',')}]`);
      }
      lines.push(`- ${parts.join(' ')}`);
    }
    lines.push('');
  }

  lines.push('=== GEÇİŞ EFEKTLERİ (transition) VE SÜRESİ (transitionDuration: 0.25-1.2 sn) ===');
  lines.push(buildCategorizedTransitionsLine());
  lines.push('');
  lines.push('YÖN DESTEKLEYEN GEÇİŞLER (transitionDirection):');
  lines.push(
    `Geçişler: ${Array.from(DIRECTIONAL_TRANSITIONS).join(', ')} | Yönler: ${Object.keys(TRANSITION_DIRECTION_LABELS).join(', ')}`
  );
  lines.push('');
  lines.push(`HAREKET TARZLARI (motionStyle): ${Object.keys(MOTION_STYLE_LABELS).join(', ')}`);
  lines.push(`METİN ANİMASYONLARI (textAnimation): ${Object.keys(TEXT_ANIMATION_LABELS).join(', ')}`);
  lines.push(`ARKA PLAN HAREKETİ (recommendedBgMotion): ${Object.keys(BACKGROUND_MOTION_LABELS).join(', ')}`);
  lines.push(
    `RENK PALETLERİ (recommendedPaletteId): ${THEME_PALETTES.map((p) => `${p.id} (${p.name})`).join(', ')}`
  );
  lines.push(
    `ALTYAZI STİLLERİ (recommendedSubtitlePreset): ${SUBTITLE_PRESET_OPTIONS.map((p) => `${p.id} (${p.name}: ${p.hint})`).join(', ')}`
  );
  lines.push(
    'DİĞER PROJE AYARLARI: recommendedShowWaveform (true|false), recommendedBgMusicVolume (0.15-0.65), recommendedBgMusicAutoDuck (true|false), recommendedSubtitlePosition (bottom|top|center), recommendedSubtitleWordsPerLine (2-6), recommendedSubtitleFontSize (38-64)'
  );

  return lines.join('\n');
}

/**
 * Lighter catalog block for smaller/rate-limited fallback models (like Groq Llama 70B)
 * while still listing ALL real templates, media slot counts, and exact multi-field keys.
 */
export function buildCompactCatalogPromptBlock(): string {
  const lines: string[] = [];
  lines.push(`ŞABLONLAR (toplam ${getTotalCatalogTemplateCount()}):`);
  for (const type of ['title', 'media', 'cards', 'list', 'stat', 'cta', 'chart'] as SceneType[]) {
    const entries = TEMPLATE_CATALOG[type].map((meta) => {
      const schema = getTemplateMultiFieldSchema(type, meta.id);
      const mediaTag = type === 'media' ? `|m${getMediaSlotCount(meta.id)}` : '';
      const keysTag = schema && schema.length > 0 ? `|f:${schema.map((f) => f.key).join('/')}` : '';
      return `${meta.id}:${meta.name}${mediaTag}${keysTag}`;
    });
    lines.push(`${type}: ${entries.join('; ')}`);
  }
  lines.push(`transition (duration 0.25-1.2s): ${ALL_TRANSITIONS.join(',')}`);
  lines.push(`transitionDirection (${Array.from(DIRECTIONAL_TRANSITIONS).join(',')}): left,right,up,down`);
  lines.push(`motionStyle: ${Object.keys(MOTION_STYLE_LABELS).join(',')}`);
  lines.push(`textAnimation: ${Object.keys(TEXT_ANIMATION_LABELS).join(',')}`);
  lines.push(`recommendedBgMotion: ${Object.keys(BACKGROUND_MOTION_LABELS).join(',')}`);
  lines.push(`recommendedPaletteId: ${THEME_PALETTES.map((p) => p.id).join(',')}`);
  lines.push(`recommendedSubtitlePreset: ${SUBTITLE_PRESET_OPTIONS.map((p) => p.id).join(',')}`);
  lines.push('options: recommendedShowWaveform(bool), recommendedBgMusicVolume(0.15-0.65), recommendedBgMusicAutoDuck(bool), recommendedSubtitlePosition(bottom|top|center), recommendedSubtitleWordsPerLine(2-6), recommendedSubtitleFontSize(38-64)');
  return lines.join('\n');
}

/**
 * Ultra-lightweight catalog summary (~5k chars) covering ALL 240 templates ID:Name
 * for Groq free-tier TPM constraints without hiding 75% of the catalog.
 */
export function buildUltraCompactCatalogPromptBlock(): string {
  const lines: string[] = [];
  lines.push(`TÜM ŞABLONLAR (${getTotalCatalogTemplateCount()}):`);
  lines.push(
    'NOT: 1-20 arası şablonlar standart alanları (kicker/title/subtitle, cards[], items[], value/unitLabel, mediaSlots[]) kullanır. 21-40 şablonlarını yalnızca tüm extraFields anahtarlarını biliyorsan seç; aksi halde 1-20 şablonlarını tercih et.'
  );
  for (const type of ['title', 'media', 'cards', 'list', 'stat', 'cta', 'chart'] as SceneType[]) {
    const entries = TEMPLATE_CATALOG[type].map((meta) => {
      const mTag = type === 'media' && getMediaSlotCount(meta.id) > 1 ? `(m${getMediaSlotCount(meta.id)})` : '';
      return `${meta.id}:${meta.name}${mTag}`;
    });
    lines.push(`${type}: ${entries.join(', ')}`);
  }
  lines.push(`transition: ${ALL_TRANSITIONS.join(',')}`);
  lines.push(`transitionDirection (${Array.from(DIRECTIONAL_TRANSITIONS).join(',')}): left,right,up,down`);
  lines.push(`motionStyle: ${Object.keys(MOTION_STYLE_LABELS).join(',')}`);
  lines.push(`textAnimation: ${Object.keys(TEXT_ANIMATION_LABELS).join(',')}`);
  lines.push(`recommendedBgMotion: ${Object.keys(BACKGROUND_MOTION_LABELS).join(',')}`);
  lines.push(`recommendedPaletteId: ${THEME_PALETTES.map((p) => p.id).join(',')}`);
  lines.push(`recommendedSubtitlePreset: ${SUBTITLE_PRESET_OPTIONS.map((p) => p.id).join(',')}`);
  return lines.join('\n');
}


