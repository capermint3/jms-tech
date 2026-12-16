import React, { useEffect, useRef } from 'react';
import { Menu } from 'lucide-react';
import { HeaderActions } from './HeaderActions';
import type { ActiveTab } from './Sidebar';

interface NavbarProps {
  onToggleMobileSidebar: () => void;
  onNavigateTab?: (tab: ActiveTab) => void;
}

export const Navbar: React.FC<NavbarProps> = ({ onToggleMobileSidebar }) => {
  // Publish the navbar height so per-tab .page-header bars can stick right below it on mobile (0px on desktop).
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const root = document.documentElement;
    const update = () => root.style.setProperty('--navbar-h', `${el.offsetHeight}px`);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <header
      ref={headerRef}
      className="lg:hidden sticky top-0 z-30 bg-white/90 backdrop-blur-xl border-b border-slate-200/80 px-4 sm:px-6 py-2 shadow-xs"
    >
      <div className="flex items-center justify-between gap-3 sm:gap-4 w-full">
        <button
          onClick={onToggleMobileSidebar}
          className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition border border-slate-200 hover:border-slate-300 shadow-2xs shrink-0"
          aria-label="Open navigation"
        >
          <Menu className="w-5 h-5" />
        </button>

        <HeaderActions />
      </div>
    </header>
  );
};
