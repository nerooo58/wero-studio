import { SceneType } from '../types';
import { getCardsTemplateFields } from '../scenes/cardsTemplateFields';
import { getCtaTemplateFields } from '../scenes/ctaTemplateFields';
import { getListTemplateFields } from '../scenes/listTemplateFields';
import { getMediaTemplateFields } from '../scenes/mediaTemplateFields';
import { getStatTemplateFields } from '../scenes/statTemplateFields';
import { getTitleTemplateFields } from '../scenes/titleTemplateFields';

export type FieldProvenanceSource = 'ai' | 'local' | 'template_swap' | 'transcript';

export interface FieldProvenanceRecord {
  sceneIndex: number;
  sceneId?: string;
  templateId: number;
  fieldKey: string;
  value: string;
  source: FieldProvenanceSource;
  timestampMs: number;
}

const MAX_PROVENANCE_RECORDS = 400;
const provenanceLog: FieldProvenanceRecord[] = [];

export function recordFieldProvenance(
  entry: Omit<FieldProvenanceRecord, 'timestampMs'> & { timestampMs?: number }
): void {
  const value = typeof entry.value === 'string' ? entry.value.trim() : String(entry.value ?? '').trim();
  if (!value) return;
  if (provenanceLog.length >= MAX_PROVENANCE_RECORDS) {
    provenanceLog.shift();
  }
  provenanceLog.push({
    sceneIndex: entry.sceneIndex,
    ...(entry.sceneId ? { sceneId: entry.sceneId } : {}),
    templateId: entry.templateId,
    fieldKey: entry.fieldKey,
    value: value.slice(0, 120),
    source: entry.source,
    timestampMs: entry.timestampMs ?? Date.now(),
  });
}

export function recordSceneFieldsProvenance(params: {
  sceneIndex: number;
  sceneId?: string;
  templateId: number;
  fields: Record<string, string | undefined | null>;
  source: FieldProvenanceSource;
}): void {
  for (const [fieldKey, val] of Object.entries(params.fields)) {
    if (typeof val === 'string' && val.trim()) {
      recordFieldProvenance({
        sceneIndex: params.sceneIndex,
        sceneId: params.sceneId,
        templateId: params.templateId,
        fieldKey,
        value: val,
        source: params.source,
      });
    }
  }
}

export function getFieldProvenanceLog(): FieldProvenanceRecord[] {
  return [...provenanceLog];
}

export function clearFieldProvenanceLog(): void {
  provenanceLog.length = 0;
}

export function formatFieldProvenanceSummary(
  records: FieldProvenanceRecord[] = provenanceLog,
  limit = 16
): string {
  return records
    .slice(-Math.max(1, limit))
    .map(
      (r) =>
        `s${r.sceneIndex}[t${r.templateId}].${r.fieldKey}="${r.value}" (${r.source})`
    )
    .join(' | ');
}

/**
 * Returns the exact set of allowed `extraFields` keys defined for the destination template schema.
 */
export function getAllowedFieldKeysForTemplate(
  sceneType: SceneType,
  templateId: number
): Set<string> {
  let defs: Array<{ key: string }> = [];
  switch (sceneType) {
    case 'title':
      defs = getTitleTemplateFields(templateId);
      break;
    case 'cta':
      defs = getCtaTemplateFields(templateId);
      break;
    case 'cards':
      defs = getCardsTemplateFields(templateId);
      break;
    case 'list':
      defs = getListTemplateFields(templateId);
      break;
    case 'media':
      defs = getMediaTemplateFields(templateId);
      break;
    case 'stat':
      defs = getStatTemplateFields(templateId);
      break;
    case 'chart':
      defs = [{ key: 'title' }, { key: 'subtitle' }];
      break;
  }
  return new Set(defs.map((d) => d.key));
}

/**
 * Strictly remaps `extraFields` when swapping from `fromTemplateId` to `toTemplateId`:
 * keeps ONLY keys that exist in the destination template schema and drops all incompatible keys.
 */
export function remapExtraFieldsOnTemplateSwap(params: {
  sceneType: SceneType;
  fromTemplateId: number;
  toTemplateId: number;
  extraFields?: Record<string, unknown>;
  sceneIndex?: number;
  sceneId?: string;
}): {
  remapped: Record<string, string> | undefined;
  keptKeys: string[];
  droppedKeys: string[];
} {
  const { sceneType, fromTemplateId, toTemplateId, extraFields, sceneIndex, sceneId } = params;
  if (!extraFields || Object.keys(extraFields).length === 0) {
    return { remapped: undefined, keptKeys: [], droppedKeys: [] };
  }
  if (fromTemplateId === toTemplateId) {
    const cleanSame: Record<string, string> = {};
    for (const [k, v] of Object.entries(extraFields)) {
      if (typeof v === 'string' && v.trim()) cleanSame[k] = v;
    }
    const keys = Object.keys(cleanSame);
    return { remapped: keys.length > 0 ? cleanSame : undefined, keptKeys: keys, droppedKeys: [] };
  }

  const allowedKeys = getAllowedFieldKeysForTemplate(sceneType, toTemplateId);
  const remapped: Record<string, string> = {};
  const keptKeys: string[] = [];
  const droppedKeys: string[] = [];

  for (const [key, value] of Object.entries(extraFields)) {
    if (allowedKeys.has(key) && typeof value === 'string' && value.trim()) {
      remapped[key] = value;
      keptKeys.push(key);
      if (typeof sceneIndex === 'number') {
        recordFieldProvenance({
          sceneIndex,
          sceneId,
          templateId: toTemplateId,
          fieldKey: key,
          value,
          source: 'template_swap',
        });
      }
    } else {
      droppedKeys.push(key);
    }
  }

  return {
    remapped: keptKeys.length > 0 ? remapped : undefined,
    keptKeys,
    droppedKeys,
  };
}
