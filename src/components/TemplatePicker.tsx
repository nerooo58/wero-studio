import { SceneType } from '../types';
import { TEMPLATE_CATALOG } from '../scenes/templates/catalog';

interface TemplatePickerProps {
  sceneType: SceneType;
  selectedId: number;
  onSelect: (templateId: number) => void;
}

export function TemplateThumbnail({
  type,
  id,
  active,
}: {
  type: SceneType;
  id: number;
  active: boolean;
}) {
  const accent = active ? '#60A5FA' : '#64748B';
  const fill = active ? 'rgba(59,130,246,0.22)' : 'rgba(148,163,184,0.14)';
  const line = active ? '#E2E8F0' : '#94A3B8';

  const renderShape = () => {
    if (type === 'title') {
      switch (id) {
        case 1:
          return (
            <>
              <line x1="12" y1="6" x2="18" y2="10" stroke={accent} strokeWidth="1.5" />
              <line x1="36" y1="6" x2="30" y2="10" stroke={accent} strokeWidth="1.5" />
              <line x1="12" y1="22" x2="18" y2="18" stroke={accent} strokeWidth="1.5" />
              <line x1="36" y1="22" x2="30" y2="18" stroke={accent} strokeWidth="1.5" />
              <rect x="14" y="11" width="20" height="6" rx="1.5" fill={line} />
            </>
          );
        case 2:
          return (
            <>
              <rect x="7" y="5" width="34" height="18" rx="3" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="12" y="11" width="16" height="4" rx="1" fill={line} />
              <rect x="30" y="10" width="2.5" height="7" fill={accent} />
            </>
          );
        case 3:
          return (
            <>
              <rect x="2" y="10" width="44" height="8" transform="rotate(-10 24 14)" fill={accent} />
              <rect x="13" y="12" width="22" height="4" rx="1" transform="rotate(-10 24 14)" fill="#0F172A" />
            </>
          );
        case 4:
          return (
            <>
              <rect x="4" y="4" width="10" height="20" fill={fill} />
              <rect x="34" y="4" width="10" height="20" fill={fill} />
              <line x1="14" y1="4" x2="14" y2="24" stroke={accent} strokeWidth="1.5" />
              <line x1="34" y1="4" x2="34" y2="24" stroke={accent} strokeWidth="1.5" />
              <rect x="17" y="11" width="14" height="5" rx="1" fill={line} />
            </>
          );
        case 5:
          return (
            <>
              <text x="6" y="17" fontSize="14" fontWeight="800" fill="none" stroke={accent} strokeWidth="0.6" opacity="0.55">
                AA
              </text>
              <rect x="8" y="11" width="22" height="5" rx="1" fill={line} />
            </>
          );
        case 6:
          return (
            <>
              <rect x="4" y="3" width="40" height="3" fill="#020617" />
              <rect x="4" y="22" width="40" height="3" fill="#020617" />
              <rect x="18" y="7" width="12" height="3" rx="1.5" fill={accent} />
              <rect x="11" y="12" width="26" height="5" rx="1" fill={line} />
            </>
          );
        case 7:
          return (
            <>
              <rect x="8" y="5" width="32" height="18" fill="none" stroke={accent} strokeWidth="1.5" />
              <rect x="14" y="11" width="20" height="5" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="7" y="5" width="22" height="5" rx="1" fill={fill} />
              <rect x="19" y="11.5" width="22" height="5" rx="1" fill={accent} />
              <rect x="9" y="18" width="18" height="5" rx="1" fill={line} />
            </>
          );
        case 9:
          return (
            <>
              <circle cx="24" cy="14" r="9" fill="none" stroke={accent} strokeWidth="1.3" />
              <circle cx="24" cy="5" r="1.8" fill={accent} />
              <rect x="16" y="12" width="16" height="4" rx="1" fill={line} />
            </>
          );
        default:
          return (
            <>
              <polygon points="10,7 41,7 37,21 6,21" fill={accent} opacity="0.35" />
              <polygon points="8,6 39,6 35,20 4,20" fill={fill} stroke={line} strokeWidth="1.2" />
              <rect x="13" y="11" width="20" height="4" rx="1" fill={line} />
            </>
          );
      }
    }

    if (type === 'media') {
      switch (id) {
        case 1:
          return <rect x="4" y="4" width="40" height="20" rx="1" fill={fill} stroke={accent} strokeWidth="1" />;
        case 2:
          return <rect x="9" y="5" width="30" height="18" rx="4" fill={fill} stroke={line} strokeWidth="1.2" />;
        case 3:
          return (
            <>
              <rect x="4" y="4" width="17" height="20" fill={fill} />
              <rect x="21" y="4" width="23" height="20" fill={accent} opacity="0.45" />
              <rect x="7" y="10" width="11" height="2.5" rx="1" fill={line} />
              <rect x="7" y="14" width="8" height="2" rx="1" fill={line} opacity="0.6" />
            </>
          );
        case 4:
          return (
            <>
              <rect x="26" y="3" width="13" height="22" rx="3" fill={fill} stroke={line} strokeWidth="1.3" />
              <rect x="7" y="9" width="14" height="3" rx="1" fill={line} />
              <rect x="7" y="14" width="11" height="2" rx="1" fill={accent} />
            </>
          );
        case 5:
          return (
            <>
              <rect x="10" y="4" width="28" height="15" rx="2" fill={fill} stroke={line} strokeWidth="1.3" />
              <rect x="21" y="19" width="6" height="3" fill={accent} />
              <rect x="16" y="22" width="16" height="2" rx="1" fill={line} />
            </>
          );
        case 6:
          return (
            <g transform="rotate(-6 24 14)">
              <rect x="13" y="4" width="22" height="20" rx="1" fill="#F8FAFC" />
              <rect x="15" y="6" width="18" height="12" fill={accent} opacity="0.6" />
            </g>
          );
        case 7:
          return (
            <>
              <polygon points="24,4 44,4 44,24 18,24" fill={fill} stroke={accent} strokeWidth="1.5" />
              <rect x="6" y="10" width="11" height="3" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="4" y="4" width="40" height="4" fill={accent} />
              <rect x="4" y="8" width="40" height="11" fill={fill} />
              <rect x="4" y="19" width="40" height="5" fill={line} opacity="0.35" />
            </>
          );
        case 9:
          return (
            <>
              <rect x="5" y="5" width="23" height="18" rx="2.5" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="30" y="5" width="13" height="12" rx="2.5" fill={accent} />
            </>
          );
        default:
          return (
            <>
              <rect x="4" y="4" width="40" height="14" fill={fill} />
              <line x1="8" y1="20" x2="8" y2="24" stroke={accent} strokeWidth="2" />
              <rect x="11" y="20" width="22" height="2.5" rx="1" fill={line} />
            </>
          );
      }
    }

    if (type === 'cards') {
      switch (id) {
        case 1:
          return (
            <>
              <rect x="10" y="5" width="12" height="11" rx="1.5" fill={line} opacity="0.7" />
              <rect x="26" y="6" width="12" height="10" rx="1.5" fill={line} opacity="0.7" />
              <rect x="6" y="13" width="36" height="11" rx="2.5" fill={accent} />
            </>
          );
        case 2:
          return (
            <>
              <rect x="10" y="7" width="11" height="15" rx="1.5" transform="rotate(-14 15 20)" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="18.5" y="5" width="11" height="16" rx="1.5" fill={accent} />
              <rect x="27" y="7" width="11" height="15" rx="1.5" transform="rotate(14 33 20)" fill={fill} stroke={line} strokeWidth="0.9" />
            </>
          );
        case 3:
          return (
            <>
              <rect x="2" y="8" width="10" height="12" rx="1.5" fill={fill} />
              <rect x="15" y="5" width="18" height="18" rx="2" fill={accent} />
              <rect x="36" y="8" width="10" height="12" rx="1.5" fill={fill} />
            </>
          );
        case 4:
          return (
            <>
              <rect x="7" y="4" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="26" y="4" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="7" y="15" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
              <rect x="26" y="15" width="15" height="9" rx="1.5" fill={fill} stroke={accent} strokeWidth="1" />
            </>
          );
        case 5:
          return (
            <>
              <rect x="5" y="4" width="13" height="7" rx="1.5" fill={fill} />
              <rect x="17" y="10.5" width="13" height="7" rx="1.5" fill={line} opacity="0.65" />
              <rect x="29" y="17" width="13" height="7" rx="1.5" fill={accent} />
            </>
          );
        case 6:
          return (
            <>
              <rect x="6" y="9" width="9" height="11" rx="1.5" fill={fill} opacity="0.55" />
              <rect x="17" y="5" width="14" height="18" rx="2" fill={accent} />
              <rect x="33" y="9" width="9" height="11" rx="1.5" fill={fill} opacity="0.55" />
            </>
          );
        case 7:
          return (
            <>
              <rect x="5" y="5" width="16" height="18" rx="2" fill={fill} stroke={line} strokeWidth="1" />
              <rect x="27" y="5" width="16" height="18" rx="2" fill={accent} />
              <circle cx="24" cy="14" r="4.5" fill="#0F172A" stroke={accent} strokeWidth="1.2" />
            </>
          );
        case 8:
          return (
            <>
              <ellipse cx="24" cy="14" rx="16" ry="8" fill="none" stroke={accent} strokeDasharray="2 2" strokeWidth="1" />
              <circle cx="24" cy="14" r="4.5" fill={accent} />
              <rect x="5" y="11" width="7" height="5" rx="1" fill={line} />
              <rect x="36" y="11" width="7" height="5" rx="1" fill={line} />
            </>
          );
        case 9:
          return (
            <>
              <line x1="6" y1="14" x2="42" y2="14" stroke={accent} strokeWidth="1.5" />
              <rect x="7" y="5" width="10" height="6" rx="1" fill={fill} stroke={line} strokeWidth="0.8" />
              <rect x="19" y="17" width="10" height="6" rx="1" fill={accent} />
              <rect x="31" y="5" width="10" height="6" rx="1" fill={fill} stroke={line} strokeWidth="0.8" />
            </>
          );
        default:
          return (
            <>
              <rect x="15" y="4" width="22" height="14" rx="2" fill={fill} opacity="0.5" />
              <rect x="12" y="7" width="22" height="14" rx="2" fill={line} opacity="0.55" />
              <rect x="9" y="10" width="22" height="14" rx="2" fill={accent} />
            </>
          );
      }
    }

    if (type === 'list') {
      switch (id) {
        case 1:
          return (
            <>
              <text x="6" y="11" fontSize="8" fontWeight="800" fill={accent}>1</text>
              <rect x="13" y="6" width="28" height="4" rx="1" fill={fill} />
              <text x="6" y="21" fontSize="8" fontWeight="800" fill={accent}>2</text>
              <rect x="13" y="16" width="28" height="4" rx="1" fill={fill} />
            </>
          );
        case 2:
          return (
            <>
              <circle cx="9" cy="8" r="3" fill={accent} />
              <rect x="15" y="6.5" width="25" height="3" rx="1" fill={line} />
              <circle cx="9" cy="15" r="3" fill={accent} />
              <rect x="15" y="13.5" width="22" height="3" rx="1" fill={line} />
              <circle cx="9" cy="22" r="3" fill={fill} />
              <rect x="15" y="20.5" width="19" height="3" rx="1" fill={line} opacity="0.5" />
            </>
          );
        case 3:
          return (
            <>
              <line x1="12" y1="5" x2="12" y2="23" stroke={accent} strokeWidth="1.5" />
              <circle cx="12" cy="7" r="2.2" fill={accent} />
              <circle cx="12" cy="14" r="2.2" fill={accent} />
              <circle cx="12" cy="21" r="2.2" fill={accent} />
              <rect x="18" y="5.5" width="22" height="3" rx="1" fill={line} />
              <rect x="18" y="12.5" width="18" height="3" rx="1" fill={line} />
              <rect x="18" y="19.5" width="20" height="3" rx="1" fill={line} />
            </>
          );
        case 4:
          return (
            <>
              <rect x="5" y="5" width="24" height="4.5" rx="1.5" fill={fill} />
              <rect x="19" y="12" width="24" height="4.5" rx="1.5" fill={accent} />
              <rect x="5" y="19" width="24" height="4.5" rx="1.5" fill={fill} />
            </>
          );
        case 5:
          return (
            <>
              <rect x="6" y="6" width="15" height="6" rx="3" fill={accent} />
              <rect x="24" y="6" width="18" height="6" rx="3" fill={fill} />
              <rect x="10" y="15" width="20" height="6" rx="3" fill={fill} />
              <rect x="32" y="15" width="10" height="6" rx="3" fill={accent} />
            </>
          );
        case 6:
          return (
            <>
              <rect x="6" y="7" width="34" height="3" rx="1.5" fill={accent} />
              <rect x="6" y="13" width="26" height="3" rx="1.5" fill={accent} opacity="0.75" />
              <rect x="6" y="19" width="18" height="3" rx="1.5" fill={accent} opacity="0.5" />
            </>
          );
        case 7:
          return (
            <>
              <rect x="6" y="5" width="36" height="18" rx="2" fill={fill} stroke={line} strokeWidth="0.9" />
              <rect x="9" y="8" width="4" height="4" rx="1" fill={accent} />
              <rect x="16" y="9" width="22" height="2" rx="1" fill={line} />
              <rect x="9" y="15" width="4" height="4" rx="1" fill={accent} />
              <rect x="16" y="16" width="18" height="2" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="6" y="16" width="8" height="8" rx="1" fill={fill} />
              <rect x="16" y="12" width="8" height="12" rx="1" fill={fill} />
              <rect x="26" y="8" width="8" height="16" rx="1" fill={line} opacity="0.5" />
              <rect x="36" y="4" width="8" height="20" rx="1" fill={accent} />
            </>
          );
        case 9:
          return (
            <>
              <rect x="6" y="5" width="6" height="5" rx="1" fill={accent} />
              <rect x="14" y="5" width="28" height="5" rx="1" fill={fill} />
              <rect x="6" y="12" width="6" height="5" rx="1" fill={fill} />
              <rect x="14" y="12" width="28" height="5" rx="1" fill={fill} />
              <rect x="6" y="19" width="6" height="5" rx="1" fill={fill} />
              <rect x="14" y="19" width="28" height="5" rx="1" fill={fill} />
            </>
          );
        default:
          return (
            <>
              <rect x="6" y="5" width="36" height="4.5" rx="1" fill={accent} />
              <rect x="6" y="11" width="36" height="4" rx="0.5" fill={fill} />
              <rect x="6" y="16.5" width="36" height="4" rx="0.5" fill={fill} />
              <line x1="30" y1="10" x2="30" y2="21" stroke={line} strokeWidth="0.8" opacity="0.4" />
            </>
          );
      }
    }

    if (type === 'stat') {
      switch (id) {
        case 1:
          return (
            <>
              <rect x="9" y="7" width="30" height="14" rx="3" fill={fill} stroke={accent} strokeWidth="1.2" />
              <rect x="13" y="10" width="5" height="8" rx="1" fill={line} />
              <rect x="21.5" y="10" width="5" height="8" rx="1" fill={line} />
              <rect x="30" y="10" width="5" height="8" rx="1" fill={accent} />
            </>
          );
        case 2:
          return (
            <>
              <circle cx="24" cy="14" r="9" fill="none" stroke={fill} strokeWidth="3" />
              <path d="M24 5 A9 9 0 1 1 16 18" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" />
            </>
          );
        case 3:
          return (
            <>
              <rect x="8" y="16" width="5" height="8" rx="1" fill={fill} />
              <rect x="16" y="12" width="5" height="12" rx="1" fill={fill} />
              <rect x="24" y="14" width="5" height="10" rx="1" fill={fill} />
              <rect x="32" y="5" width="6" height="19" rx="1" fill={accent} />
            </>
          );
        case 4:
          return (
            <>
              <rect x="6" y="6" width="36" height="4.5" rx="2" fill={accent} />
              <rect x="6" y="13" width="24" height="4.5" rx="2" fill={fill} />
              <rect x="6" y="20" width="15" height="4.5" rx="2" fill={fill} />
            </>
          );
        case 5:
          return (
            <>
              <rect x="5" y="6" width="15" height="16" rx="2" fill={fill} />
              <rect x="28" y="6" width="15" height="16" rx="2" fill={accent} />
              <text x="21.5" y="17" fontSize="8" fill={accent}>→</text>
            </>
          );
        case 6:
          return (
            <>
              <polygon points="24,4 32,7 35,14 32,21 24,24 16,21 13,14 16,7" fill={fill} stroke={accent} strokeWidth="1.5" />
              <rect x="19" y="12" width="10" height="4" rx="1" fill={line} />
            </>
          );
        case 7:
          return (
            <>
              <circle cx="24" cy="14" r="9" fill="none" stroke={accent} strokeWidth="2.5" strokeDasharray="2 2.4" />
              <rect x="19" y="12" width="10" height="4" rx="1" fill={line} />
            </>
          );
        case 8:
          return (
            <>
              <rect x="5" y="7" width="11" height="14" rx="2" fill={fill} />
              <rect x="18.5" y="5" width="11" height="18" rx="2" fill={accent} />
              <rect x="32" y="7" width="11" height="14" rx="2" fill={fill} />
            </>
          );
        case 9:
          return (
            <>
              <line x1="6" y1="16" x2="42" y2="16" stroke={fill} strokeWidth="2.5" />
              <line x1="6" y1="16" x2="31" y2="16" stroke={accent} strokeWidth="2.5" />
              <circle cx="31" cy="16" r="3" fill={accent} />
              <rect x="14" y="6" width="20" height="5" rx="1" fill={line} />
            </>
          );
        default:
          return (
            <>
              <polyline points="6,22 15,17 24,18 32,10 41,5" fill="none" stroke={accent} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="41" cy="5" r="2.2" fill={accent} />
            </>
          );
      }
    }

    // CTA
    switch (id) {
      case 1:
        return (
          <>
            <rect x="9" y="4" width="30" height="20" rx="3" fill={fill} stroke={line} strokeWidth="1" />
            <circle cx="24" cy="10" r="3.5" fill={accent} />
            <rect x="16" y="17" width="16" height="4" rx="1.5" fill={accent} />
          </>
        );
      case 2:
        return (
          <>
            <rect x="6" y="5" width="16" height="10" rx="1.5" fill={fill} stroke={accent} strokeDasharray="2 1.5" strokeWidth="1" />
            <rect x="26" y="5" width="16" height="10" rx="1.5" fill={fill} stroke={accent} strokeDasharray="2 1.5" strokeWidth="1" />
            <rect x="17" y="19" width="14" height="4" rx="1.5" fill={accent} />
          </>
        );
      case 3:
        return (
          <>
            <line x1="8" y1="8" x2="40" y2="8" stroke={accent} strokeWidth="1.5" />
            <rect x="12" y="11.5" width="24" height="5" rx="1" fill={line} />
            <line x1="8" y1="20" x2="40" y2="20" stroke={accent} strokeWidth="1.5" />
          </>
        );
      case 4:
        return (
          <>
            <circle cx="24" cy="14" r="10" fill="none" stroke={accent} strokeWidth="0.9" opacity="0.45" />
            <circle cx="24" cy="14" r="7" fill="none" stroke={accent} strokeWidth="1" opacity="0.7" />
            <circle cx="24" cy="14" r="4" fill={accent} />
          </>
        );
      case 5:
        return (
          <>
            <rect x="9" y="3" width="30" height="19" rx="2.5" fill={fill} />
            <rect x="9" y="3" width="30" height="3" fill={accent} />
            <rect x="16" y="16" width="16" height="3.5" rx="1" fill={accent} />
          </>
        );
      case 6:
        return (
          <>
            <rect x="6" y="8" width="18" height="3.5" rx="1" fill={line} />
            <rect x="6" y="15" width="12" height="4" rx="1.5" fill={accent} />
            <circle cx="35" cy="14" r="7" fill={accent} />
          </>
        );
      case 7:
        return (
          <>
            <rect x="2" y="9" width="44" height="10" fill={accent} opacity="0.25" />
            <rect x="11" y="6" width="26" height="16" rx="2.5" fill={fill} stroke={accent} strokeWidth="1" />
            <rect x="17" y="15" width="14" height="3.5" rx="1" fill={accent} />
          </>
        );
      case 8:
        return (
          <>
            <rect x="17" y="5" width="14" height="14" rx="3" fill="none" stroke={accent} strokeWidth="1.5" />
            <rect x="15" y="21" width="18" height="2.5" rx="1" fill={line} />
          </>
        );
      case 9:
        return (
          <>
            <rect x="6" y="4" width="36" height="20" fill="none" stroke={accent} strokeWidth="1.8" />
            <rect x="13" y="11" width="22" height="4" rx="1" fill={line} />
            <rect x="18" y="17" width="12" height="3.5" rx="1" fill={accent} />
          </>
        );
      default:
        return (
          <>
            <rect x="8" y="4" width="32" height="14" rx="4" fill={fill} stroke={accent} strokeWidth="1.3" />
            <polygon points="21,18 24,22 27,18" fill={accent} />
            <rect x="14" y="9.5" width="20" height="3.5" rx="1" fill={line} />
          </>
        );
    }
  };

  return (
    <svg
      viewBox="0 0 48 28"
      className="w-full h-9 rounded bg-[#0A0D12] border border-[#222834]"
      aria-hidden="true"
    >
      {renderShape()}
    </svg>
  );
}

export function TemplatePicker({ sceneType, selectedId, onSelect }: TemplatePickerProps) {
  const templates = TEMPLATE_CATALOG[sceneType];
  const current = templates.find((t) => t.id === selectedId) ?? templates[0];

  return (
    <div className="space-y-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium text-[#94A0B4]">
          Şablon Seçimi ({templates.length} tasarım)
        </span>
        <span className="text-[11px] font-mono tabular-nums text-[#60A5FA] whitespace-nowrap">
          #{current.id} · {current.name}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        {templates.map((tpl) => {
          const active = tpl.id === current.id;
          return (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onSelect(tpl.id)}
              title={tpl.shortDesc}
              className={`p-1.5 rounded-lg border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                active
                  ? 'bg-[#1A2436] border-[#3B82F6]'
                  : 'bg-[#0F1218] border-[#252B36] hover:border-[#3A4458]'
              }`}
            >
              <TemplateThumbnail type={sceneType} id={tpl.id} active={active} />
              <div className="mt-1.5 flex items-center gap-1 min-w-0">
                <span
                  className={`text-[10px] font-mono tabular-nums shrink-0 ${
                    active ? 'text-[#60A5FA]' : 'text-[#6B7689]'
                  }`}
                >
                  {String(tpl.id).padStart(2, '0')}
                </span>
                <span
                  className={`text-[11px] font-medium truncate ${
                    active ? 'text-[#F3F6FA]' : 'text-[#CBD5E1]'
                  }`}
                >
                  {tpl.name}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      <p className="text-[11px] text-[#8C98AB] leading-snug">{current.shortDesc}</p>
    </div>
  );
}
