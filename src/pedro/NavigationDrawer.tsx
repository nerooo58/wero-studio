import { useEffect } from 'react';
import { AudioLines, Settings, Video } from 'lucide-react';

export type PedroShellView = 'pedro' | 'wero' | 'settings';

interface NavigationDrawerProps {
  open: boolean;
  activeView: PedroShellView;
  onClose: () => void;
  onSelectView: (view: PedroShellView) => void;
}

/**
 * Shared slide-in navigation drawer matching the matte carbon + warm amber reference design.
 * Default closed; closes automatically on outside tap, item selection, or Escape.
 */
export function NavigationDrawer({
  open,
  activeView,
  onClose,
  onSelectView,
}: NavigationDrawerProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleSelect = (view: PedroShellView) => {
    onSelectView(view);
    onClose();
  };

  return (
    <div
      className={`fixed inset-0 z-[120] transition-opacity duration-250 ${
        open ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
      }`}
      aria-hidden={!open}
    >
      {/* Dimmed blurred backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-black/62 backdrop-blur-md"
      />

      {/* Drawer Panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Ana Menü"
        className={`relative z-10 flex h-full w-[272px] max-w-[82vw] sm:w-[296px] flex-col bg-[#0B0C10]/95 border-r border-white/[0.08] backdrop-blur-2xl shadow-[20px_0_60px_rgba(0,0,0,0.75)] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Top Brand Header */}
        <div className="flex items-start justify-between gap-3 px-5 pt-6 pb-5 border-b border-white/[0.07]">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <span className="font-display text-[19px] font-semibold tracking-[0.22em] text-[#F8FAFC]">
                PEDRO
              </span>
              <span
                className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_10px_rgba(245,158,11,0.9)]"
                aria-hidden="true"
              />
            </div>
            <p className="mt-1.5 text-[10px] font-medium tracking-[0.2em] text-[#94A3B8] uppercase">
              Personal AI Assistant
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Menüyü kapat"
            className="w-9 h-9 rounded-full bg-[#14161D]/90 border border-white/[0.1] hover:border-[#F59E0B]/40 flex flex-col items-center justify-center gap-[4px] active:scale-[0.95] transition-all cursor-pointer shrink-0"
          >
            <span className="block h-[1.5px] w-3.5 rounded-full bg-[#E2E8F0]" />
            <span className="block h-[1.5px] w-3.5 rounded-full bg-[#E2E8F0]" />
          </button>
        </div>

        {/* Middle Primary Destinations */}
        <nav className="flex-1 px-4 py-5 space-y-1.5" aria-label="Bölümler">
          <button
            type="button"
            onClick={() => handleSelect('pedro')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border text-sm font-medium transition-all duration-150 active:scale-[0.98] cursor-pointer ${
              activeView === 'pedro'
                ? 'border-[#F59E0B]/50 bg-[#F59E0B]/12 text-[#FEF3C7] shadow-[inset_0_0_18px_rgba(245,158,11,0.08),0_0_20px_rgba(245,158,11,0.12)]'
                : 'border-transparent text-[#CBD5E1] hover:bg-white/[0.04] hover:text-[#F8FAFC]'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <AudioLines
                className={`w-4.5 h-4.5 shrink-0 ${
                  activeView === 'pedro' ? 'text-[#F59E0B]' : 'text-[#94A3B8]'
                }`}
              />
              <span className="truncate tracking-wide">Pedro</span>
            </span>
            {activeView === 'pedro' && (
              <span
                className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_10px_rgba(245,158,11,0.9)] shrink-0"
                aria-hidden="true"
              />
            )}
          </button>

          <button
            type="button"
            onClick={() => handleSelect('wero')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border text-sm font-medium transition-all duration-150 active:scale-[0.98] cursor-pointer ${
              activeView === 'wero'
                ? 'border-[#F59E0B]/50 bg-[#F59E0B]/12 text-[#FEF3C7] shadow-[inset_0_0_18px_rgba(245,158,11,0.08),0_0_20px_rgba(245,158,11,0.12)]'
                : 'border-transparent text-[#CBD5E1] hover:bg-white/[0.04] hover:text-[#F8FAFC]'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Video
                className={`w-4.5 h-4.5 shrink-0 ${
                  activeView === 'wero' ? 'text-[#F59E0B]' : 'text-[#94A3B8]'
                }`}
              />
              <span className="truncate tracking-wide">Wero Studio</span>
            </span>
            {activeView === 'wero' && (
              <span
                className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_10px_rgba(245,158,11,0.9)] shrink-0"
                aria-hidden="true"
              />
            )}
          </button>

          <div className="pt-3 mt-2 border-t border-white/[0.06]" />
        </nav>

        {/* Pinned Bottom Settings Entry */}
        <div className="px-4 py-4 border-t border-white/[0.07]">
          <button
            type="button"
            onClick={() => handleSelect('settings')}
            className={`w-full flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl border text-sm font-medium transition-all duration-150 active:scale-[0.98] cursor-pointer ${
              activeView === 'settings'
                ? 'border-[#F59E0B]/50 bg-[#F59E0B]/12 text-[#FEF3C7] shadow-[0_0_18px_rgba(245,158,11,0.1)]'
                : 'border-transparent text-[#CBD5E1] hover:bg-white/[0.04] hover:text-[#F8FAFC]'
            }`}
          >
            <span className="flex items-center gap-3 min-w-0">
              <Settings
                className={`w-4.5 h-4.5 shrink-0 ${
                  activeView === 'settings' ? 'text-[#F59E0B]' : 'text-[#94A3B8]'
                }`}
              />
              <span className="truncate tracking-wide">Ayarlar</span>
            </span>
            {activeView === 'settings' && (
              <span
                className="h-2 w-2 rounded-full bg-[#F59E0B] shadow-[0_0_10px_rgba(245,158,11,0.9)] shrink-0"
                aria-hidden="true"
              />
            )}
          </button>
        </div>
      </aside>
    </div>
  );
}
