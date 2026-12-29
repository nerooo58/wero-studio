import { ReactNode, useEffect, useId, useState } from 'react';
import { Check, ChevronDown, X } from 'lucide-react';

export interface StudioSelectOption {
  value: string;
  label: string;
  description?: string;
  badge?: string;
  icon?: ReactNode;
  group?: string;
}

interface StudioSelectProps {
  id?: string;
  title: string;
  subtitle?: string;
  value: string;
  options: StudioSelectOption[];
  onChange: (value: string) => void;
  columns?: 1 | 2;
  placeholder?: string;
  triggerIcon?: ReactNode;
  disabled?: boolean;
}

export function StudioSelect({
  id,
  title,
  subtitle,
  value,
  options,
  onChange,
  columns = 1,
  placeholder = 'Seçin...',
  triggerIcon,
  disabled = false,
}: StudioSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeGroup, setActiveGroup] = useState<string>('all');
  const headingId = useId();

  const selectedOption = options.find((o) => o.value === value);
  const groups = Array.from(
    new Set(options.map((o) => o.group).filter((g): g is string => Boolean(g)))
  );
  const hasGroups = groups.length > 1;
  const visibleOptions =
    hasGroups && activeGroup !== 'all'
      ? options.filter((o) => o.group === activeGroup)
      : options;

  useEffect(() => {
    if (!open) return;
    setActiveGroup('all');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  return (
    <>
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="w-full min-h-[44px] rounded-xl bg-[#0B0E15] border border-white/[0.08] hover:border-white/[0.18] hover:bg-[#151A26] disabled:opacity-45 disabled:cursor-not-allowed px-3 py-2 flex items-center justify-between gap-2.5 text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6]"
      >
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {(selectedOption?.icon || triggerIcon) && (
            <span className="w-7 h-7 rounded-lg bg-[#151A26] border border-white/[0.08] flex items-center justify-center text-[#60A5FA] shrink-0">
              {selectedOption?.icon || triggerIcon}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-[#F4F6FA] truncate">
              {selectedOption?.label ?? placeholder}
            </div>
            {selectedOption?.description && (
              <div className="text-[11px] text-[#8792A8] truncate">
                {selectedOption.description}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {selectedOption?.badge && (
            <span className="px-2 py-0.5 rounded-md bg-[#151A26] border border-white/[0.06] text-[10px] font-mono text-[#9AA5BA]">
              {selectedOption.badge}
            </span>
          )}
          <ChevronDown className="w-4 h-4 text-[#8792A8]" />
        </div>
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 p-0 sm:p-5"
          role="dialog"
          aria-modal="true"
          aria-labelledby={headingId}
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[82dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#0F131C] border border-white/[0.08] shadow-[0_32px_88px_rgba(0,0,0,0.8)] overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Header */}
            <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <h2
                  id={headingId}
                  className="font-display text-base font-bold text-[#F4F6FA] truncate"
                >
                  {title}
                </h2>
                {subtitle && (
                  <p className="mt-0.5 text-xs text-[#8792A8] truncate">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Kapat"
                className="w-11 h-11 inline-flex items-center justify-center rounded-xl text-[#8792A8] hover:text-white hover:bg-[#1D2536] shrink-0 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Optional Group Filter Bar */}
            {hasGroups && (
              <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0 bg-[#0B0E15]">
                <button
                  type="button"
                  onClick={() => setActiveGroup('all')}
                  className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    activeGroup === 'all'
                      ? 'bg-[#3B82F6] text-white'
                      : 'bg-[#151A26] text-[#9AA5BA] hover:text-white border border-white/[0.07]'
                  }`}
                >
                  Tümü ({options.length})
                </button>
                {groups.map((grp) => {
                  const count = options.filter((o) => o.group === grp).length;
                  const isAct = activeGroup === grp;
                  return (
                    <button
                      key={grp}
                      type="button"
                      onClick={() => setActiveGroup(grp)}
                      className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        isAct
                          ? 'bg-[#3B82F6] text-white'
                          : 'bg-[#151A26] text-[#9AA5BA] hover:text-white border border-white/[0.07]'
                      }`}
                    >
                      {grp} ({count})
                    </button>
                  );
                })}
              </div>
            )}

            {/* Options Grid / List */}
            <div className="p-4 overflow-y-auto flex-1 min-h-0">
              {hasGroups && activeGroup === 'all' ? (
                <div className="space-y-5">
                  {groups.map((grp) => {
                    const groupItems = options.filter((o) => o.group === grp);
                    return (
                      <div key={grp} className="space-y-2">
                        <div className="flex items-center justify-between px-1">
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#78839B]">
                            {grp}
                          </span>
                          <span className="text-[10px] font-mono text-[#5F6A80]">
                            {groupItems.length}
                          </span>
                        </div>
                        <div
                          className={
                            columns === 2
                              ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'
                              : 'space-y-2'
                          }
                        >
                          {groupItems.map((opt) => {
                            const active = opt.value === value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                onClick={() => {
                                  onChange(opt.value);
                                  setOpen(false);
                                }}
                                className={`w-full min-h-[52px] px-3.5 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                                  active
                                    ? 'bg-[#162338] border-[#3B82F6] ring-1 ring-[#3B82F6]/35'
                                    : 'bg-[#151A26] border-white/[0.08] hover:border-white/[0.18] hover:bg-[#1D2536]'
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0 flex-1">
                                  {opt.icon && (
                                    <span
                                      className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                                        active
                                          ? 'bg-[#3B82F6]/20 border-[#3B82F6]/40 text-[#93C5FD]'
                                          : 'bg-[#0B0E15] border-white/[0.08] text-[#8792A8]'
                                      }`}
                                    >
                                      {opt.icon}
                                    </span>
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`text-xs sm:text-sm font-semibold truncate ${
                                          active ? 'text-[#F4F6FA]' : 'text-[#DCE2EE]'
                                        }`}
                                      >
                                        {opt.label}
                                      </span>
                                      {opt.badge && (
                                        <span className="px-1.5 py-0.5 rounded bg-[#0B0E15] text-[10px] font-mono text-[#8792A8] shrink-0">
                                          {opt.badge}
                                        </span>
                                      )}
                                    </div>
                                    {opt.description && (
                                      <div className="mt-0.5 text-[11px] text-[#78839B] leading-snug">
                                        {opt.description}
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {active && (
                                  <span className="w-5 h-5 rounded-full bg-[#3B82F6] inline-flex items-center justify-center shrink-0">
                                    <Check className="w-3 h-3 text-white" />
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div
                  className={
                    columns === 2
                      ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'
                      : 'space-y-2'
                  }
                >
                  {visibleOptions.map((opt) => {
                    const active = opt.value === value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          onChange(opt.value);
                          setOpen(false);
                        }}
                        className={`w-full min-h-[52px] px-3.5 py-3 rounded-xl border text-left flex items-center justify-between gap-3 transition-all cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#3B82F6] ${
                          active
                            ? 'bg-[#162338] border-[#3B82F6] ring-1 ring-[#3B82F6]/35'
                            : 'bg-[#151A26] border-white/[0.08] hover:border-white/[0.18] hover:bg-[#1D2536]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          {opt.icon && (
                            <span
                              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                                active
                                  ? 'bg-[#3B82F6]/20 border-[#3B82F6]/40 text-[#93C5FD]'
                                  : 'bg-[#0B0E15] border-white/[0.08] text-[#8792A8]'
                              }`}
                            >
                              {opt.icon}
                            </span>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`text-xs sm:text-sm font-semibold truncate ${
                                  active ? 'text-[#F4F6FA]' : 'text-[#DCE2EE]'
                                }`}
                              >
                                {opt.label}
                              </span>
                              {opt.badge && (
                                <span className="px-1.5 py-0.5 rounded bg-[#0B0E15] text-[10px] font-mono text-[#8792A8] shrink-0">
                                  {opt.badge}
                                </span>
                              )}
                            </div>
                            {opt.description && (
                              <div className="mt-0.5 text-[11px] text-[#78839B] leading-snug">
                                {opt.description}
                              </div>
                            )}
                          </div>
                        </div>

                        {active && (
                          <span className="w-5 h-5 rounded-full bg-[#3B82F6] inline-flex items-center justify-center shrink-0">
                            <Check className="w-3 h-3 text-white" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
