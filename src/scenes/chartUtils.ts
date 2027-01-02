import { ChartSceneData, ChartType } from '../types';

export const CHART_TEMPLATE_ID_BY_TYPE: Record<ChartType, number> = {
  line: 1,
  bar: 2,
  pie: 3,
  table: 4,
};

export const CHART_TYPE_BY_TEMPLATE_ID: Record<number, ChartType> = {
  1: 'line',
  2: 'bar',
  3: 'pie',
  4: 'table',
};

export const CHART_TYPE_LIST: readonly ChartType[] = ['line', 'bar', 'pie', 'table'] as const;

export const CHART_TYPE_LABELS: Record<ChartType, string> = {
  line: 'Çizgi',
  bar: 'Sütun',
  pie: 'Halka',
  table: 'Tablo',
};

export function chartTypeFromTemplateId(templateId?: number): ChartType {
  if (templateId && CHART_TYPE_BY_TEMPLATE_ID[templateId]) {
    return CHART_TYPE_BY_TEMPLATE_ID[templateId];
  }
  return 'line';
}

export function templateIdFromChartType(type?: ChartType): number {
  if (type && CHART_TEMPLATE_ID_BY_TYPE[type]) {
    return CHART_TEMPLATE_ID_BY_TYPE[type];
  }
  return 1;
}

export function createDefaultChartData(chartType: ChartType = 'line'): ChartSceneData {
  switch (chartType) {
    case 'bar':
      return {
        type: 'bar',
        unit: 'M',
        accentColor: '#22D3EE',
        source: 'Kaynak: Appfigures / Wikipedia',
        labels: ['2021', '2022', '2023', '2024'],
        values: [12, 28, 45, 72],
        columns: ['Dönem', 'Değer', 'Durum'],
        rows: [
          ['2021', '12M', 'Başlangıç'],
          ['2024', '72M', 'Zirve'],
        ],
      };
    case 'pie':
      return {
        type: 'pie',
        unit: '%',
        accentColor: '#22D3EE',
        source: 'Kaynak: Platform Dağılım Analizi',
        labels: ['Mobil', 'Masaüstü', 'Konsol'],
        values: [58, 29, 13],
        columns: ['Platform', 'Pay', 'Durum'],
        rows: [
          ['Mobil', '%58', 'Lider'],
          ['Masaüstü', '%29', 'İkinci'],
        ],
      };
    case 'table':
      return {
        type: 'table',
        unit: '',
        accentColor: '#22D3EE',
        source: 'Kaynak: Appfigures / Wikipedia',
        labels: ['May 2013', 'Oca 2014', 'Şub 2014'],
        values: [0.1, 1.5, 50],
        columns: ['Yıl', 'İndirme', 'Durum'],
        rows: [
          ['2013', '100 Bin', 'Yükseliş'],
          ['2014', '50 Milyon', 'Zirve'],
          ['2015', 'Arşiv', 'Efsane'],
        ],
      };
    case 'line':
    default:
      return {
        type: 'line',
        unit: 'M',
        accentColor: '#22D3EE',
        source: 'Kaynak: Appfigures / Wikipedia',
        labels: ['May 2013', 'Oca 2014', 'Şub 2014'],
        values: [0.1, 1.5, 50],
        columns: ['Yıl', 'İndirme', 'Durum'],
        rows: [
          ['2013', '100 Bin', 'Yükseliş'],
          ['2014', '50 Milyon', 'Zirve'],
        ],
      };
  }
}

export function normalizeChartData(
  rawChart: Partial<ChartSceneData> | undefined,
  fallbackTemplateId = 1
): ChartSceneData {
  const inferredType: ChartType =
    rawChart?.type && CHART_TEMPLATE_ID_BY_TYPE[rawChart.type]
      ? rawChart.type
      : chartTypeFromTemplateId(fallbackTemplateId);
  const defaults = createDefaultChartData(inferredType);

  const hasRaw = rawChart !== undefined;
  const unit =
    typeof rawChart?.unit === 'string'
      ? rawChart.unit.trim().slice(0, 16)
      : hasRaw
        ? ''
        : defaults.unit ?? '';
  const accentColor =
    typeof rawChart?.accentColor === 'string' && /^#[0-9a-f]{3,8}$/i.test(rawChart.accentColor.trim())
      ? rawChart.accentColor.trim()
      : defaults.accentColor ?? '#22D3EE';
  const source =
    typeof rawChart?.source === 'string'
      ? rawChart.source.trim().slice(0, 120)
      : hasRaw
        ? ''
        : defaults.source ?? '';

  const labels = Array.isArray(rawChart?.labels) && rawChart.labels.length > 0
    ? rawChart.labels.map((l) => String(l ?? '').trim() || '—').slice(0, 16)
    : [...(defaults.labels ?? [])];

  const values = Array.isArray(rawChart?.values) && rawChart.values.length > 0
    ? rawChart.values.slice(0, 16).map((v) => {
        const n = typeof v === 'number' ? v : Number.parseFloat(String(v ?? '').replace(',', '.'));
        return Number.isFinite(n) ? n : 0;
      })
    : [...(defaults.values ?? [])];

  // Keep labels/values length aligned without dropping user entries
  const pairLen = Math.max(labels.length, values.length);
  while (labels.length < pairLen) labels.push(`#${labels.length + 1}`);
  while (values.length < pairLen) values.push(0);

  const columns = Array.isArray(rawChart?.columns) && rawChart.columns.length > 0
    ? rawChart.columns.map((c) => String(c ?? '').trim() || 'Sütun').slice(0, 6)
    : [...(defaults.columns ?? [])];

  const rows = Array.isArray(rawChart?.rows) && rawChart.rows.length > 0
    ? rawChart.rows.slice(0, 12).map((row) => {
        const arr = Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : [String(row ?? '')];
        while (arr.length < columns.length) arr.push('');
        return arr.slice(0, columns.length);
      })
    : (defaults.rows ?? []).map((r) => [...r]);

  return {
    type: inferredType,
    unit,
    accentColor,
    source,
    labels,
    values,
    columns,
    rows,
  };
}

export function formatChartNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const abs = Math.abs(value);
  if (abs === 0) return '0';
  const rounded =
    abs >= 100
      ? Math.round(value)
      : abs >= 10
        ? Math.round(value * 10) / 10
        : Math.round(value * 100) / 100;
  return String(rounded);
}

export function formatChartValue(value: number, unit?: string): string {
  const numStr = formatChartNumber(value);
  const u = (unit ?? '').trim();
  if (!u) return numStr;
  if (/^[$€£₺¥]/.test(u) && u.length <= 2) {
    return value < 0 ? `-${u}${numStr.replace(/^-/, '')}` : `${u}${numStr}`;
  }
  if (u === '%') {
    return `${numStr}%`;
  }
  if (u.length <= 2) {
    return `${numStr}${u}`;
  }
  return `${numStr} ${u}`;
}
