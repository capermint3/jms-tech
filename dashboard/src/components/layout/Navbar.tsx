import React, { useEffect, useRef, useState } from 'react';
import {
  Menu,
  Bell,
  Clock,
  PlusCircle,
  ChevronDown,
  LogOut,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Tags,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useShowroom } from '../../context/ShowroomContext';
import type { DateFilterOption } from '../../types';
import type { ActiveTab } from './Sidebar';

interface NavbarProps {
  onToggleMobileSidebar: () => void;
  onOpenQuickAddVisitor: () => void;
  onNavigateTab: (tab: ActiveTab) => void;
}

const PERIOD_LABEL: Record<DateFilterOption, string> = {
  today: 'today',
  yesterday: 'yesterday',
  last7: 'in the last 7 days',
  last30: 'in the last 30 days',
  custom: 'in the selected dates',
};

type Attention = {
  key: string; tone: 'red' | 'amber' | 'blue'; icon: React.ElementType;
  count: number; title: string; detail: string; action: string; tab: ActiveTab;
};

const TONE_STYLE = {
  red: { icon: 'bg-red-50 text-red-700', count: 'text-red-700' },
  amber: { icon: 'bg-amber-50 text-amber-700', count: 'text-amber-700' },
  blue: { icon: 'bg-blue-50 text-blue-700', count: 'text-slate-900' },
};

export const Navbar: React.FC<NavbarProps> = ({ onToggleMobileSidebar, onOpenQuickAddVisitor, onNavigateTab }) => {
  const { user, logout } = useAuth();
  const {
    storeHours,
    isStoreCurrentlyOpen,
    metrics,
    lastSimulatedEvent,
    waitingConfig,
    dateFilter,
  } = useShowroom();

  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showNotificationMenu, setShowNotificationMenu] = useState(false);

  // Close the notification popover on outside click / Escape.
  const notifRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!showNotificationMenu) return;
    const onDown = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) setShowNotificationMenu(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowNotificationMenu(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [showNotificationMenu]);

  const slaMinutes = waitingConfig?.slaCutoffMinutes || 15;
  const periodText = PERIOD_LABEL[dateFilter];
  const longestWait = metrics.currentlyWaitingVisitors[0]?.waitingFormatted;
  const attention = [
    metrics.unattendedWaitingCount > 0 && {
      key: 'waiting',
      tone: metrics.activeBreachCount > 0 ? 'red' : 'amber',
      icon: Clock,
      count: metrics.unattendedWaitingCount,
      title: metrics.unattendedWaitingCount === 1 ? 'visitor waiting for staff' : 'visitors waiting for staff',
      detail: metrics.activeBreachCount > 0
        ? `${metrics.activeBreachCount} over ${slaMinutes} min. Longest ${longestWait}.`
        : `Longest wait so far ${longestWait}.`,
      action: 'Send someone',
      tab: 'visitors',
    },
    metrics.untaggedCount > 0 && {
      key: 'untagged',
      tone: 'blue',
      icon: Tags,
      count: metrics.untaggedCount,
      title: metrics.untaggedCount === 1 ? 'visit without a purpose' : 'visits without a purpose',
      detail: `Only ${metrics.conversion.taggingCoveragePct}% tagged ${periodText}, so reports are incomplete.`,
      action: 'Tag visits',
      tab: 'visit-purpose',
    },
    metrics.conversion.outcomeMissing > 0 && {
      key: 'outcome',
      tone: 'blue',
      icon: ClipboardCheck,
      count: metrics.conversion.outcomeMissing,
      title: metrics.conversion.outcomeMissing === 1 ? 'sales visit without an outcome' : 'sales visits without an outcome',
      detail: 'Mark each as booked, follow-up or not interested.',
      action: 'Add outcomes',
      tab: 'visitors',
    },
  ].filter(Boolean) as Attention[];
  const hasUrgent = metrics.activeBreachCount > 0;

  // Publish the navbar height so per-tab .page-header bars can stick right below it.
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
    <header ref={headerRef} className="sticky top-0 z-30 bg-white/90 backdrop-blur-xl border-b border-slate-200/80 px-4 sm:px-6 lg:px-8 py-3.5 shadow-xs">
      <div className="flex items-center justify-between gap-3 sm:gap-4 w-full">
        {/* Left Section: Mobile Toggle & Store Status */}
        <div className="flex items-center gap-3">
          <button
            onClick={onToggleMobileSidebar}
            className="lg:hidden p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition border border-slate-200 hover:border-slate-300 shadow-2xs shrink-0"
            aria-label="Open navigation"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Store Hours & Dynamic Open/Closed Status */}
          <div className="flex items-center gap-2.5">
            <div
              className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold border transition shadow-2xs ${
                isStoreCurrentlyOpen
                  ? 'bg-emerald-50/90 text-emerald-800 border-emerald-300/80'
                  : 'bg-rose-50/90 text-rose-800 border-rose-300/80'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isStoreCurrentlyOpen ? 'bg-emerald-500 animate-pulse shadow-xs shadow-emerald-500/80' : 'bg-rose-500'
                }`}
              />
              <span className="font-['Outfit'] tracking-tight font-bold">
                {isStoreCurrentlyOpen ? 'Showroom OPEN' : 'Showroom CLOSED'}
              </span>
            </div>

            <div className="hidden lg:flex items-center gap-1.5 text-xs text-slate-500 font-medium pl-1">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>
                Operating Hours: <span className="font-bold text-slate-700">{storeHours.openingTime} - {storeHours.closingTime}</span>
              </span>
            </div>
          </div>
        </div>

        {/* Right Section: Quick Entry, Notifications, Profile */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* Quick Record Walk-in / Entry */}
          <button
            onClick={onOpenQuickAddVisitor}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-700 hover:to-blue-800 text-white rounded-xl text-xs font-semibold border border-blue-500/30 shadow-sm shadow-blue-600/25 transition active:scale-[0.98] shrink-0"
          >
            <PlusCircle className="w-4 h-4" />
            <span className="hidden sm:inline">Log Walk-in</span>
          </button>

          {/* Notifications Bell */}
          <div className="relative" ref={notifRef}>
            <button
              onClick={() => setShowNotificationMenu(!showNotificationMenu)}
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition relative border border-slate-200 hover:border-slate-300 shadow-2xs"
              title="Notifications"
              aria-label={attention.length > 0 ? `Notifications, ${attention.length} need attention` : 'Notifications'}
              aria-expanded={showNotificationMenu}
            >
              <Bell className="w-4 h-4" />
              {attention.length > 0 && (
                <span
                  className={`absolute -top-1.5 -right-1.5 min-w-4.5 h-4.5 px-1 rounded-full ring-2 ring-white text-[10px] font-bold leading-4.5 text-center text-white tabular-nums ${
                    hasUrgent ? 'bg-red-600 animate-pulse' : 'bg-blue-600'
                  }`}
                >
                  {attention.length}
                </span>
              )}
            </button>

            {/* Notification Popover */}
            {showNotificationMenu && (
              <div className="absolute right-0 mt-2 w-88 max-w-[calc(100vw-2rem)] bg-white rounded-2xl shadow-xl border border-slate-200/90 p-3 z-50 animate-fadeIn">
                <div className="flex items-center justify-between px-1 pb-2 border-b border-slate-100 mb-2">
                  <h4 className="text-sm font-semibold text-slate-900">Needs attention</h4>
                  {attention.length > 0 && (
                    <span className="text-xs font-semibold tabular-nums px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700">
                      {attention.length}
                    </span>
                  )}
                </div>

                <div className="space-y-1">
                  {attention.length === 0 && !lastSimulatedEvent && (
                    <p className="px-2 py-4 text-center text-xs text-slate-500">All caught up. Nothing needs attention.</p>
                  )}

                  {attention.map((a) => {
                    const t = TONE_STYLE[a.tone];
                    const Icon = a.icon;
                    return (
                      <button
                        key={a.key}
                        type="button"
                        onClick={() => { setShowNotificationMenu(false); onNavigateTab(a.tab); }}
                        className="group w-full text-left rounded-xl px-2 py-2.5 flex items-start gap-3 transition-colors duration-200 hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${t.icon}`}>
                          <Icon className="w-4 h-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-1.5">
                            <span className={`text-base font-bold font-['Outfit'] tabular-nums leading-none ${t.count}`}>{a.count}</span>
                            <span className="text-sm font-medium text-slate-800">{a.title}</span>
                          </span>
                          <span className="block text-xs text-slate-500 mt-0.5">{a.detail}</span>
                          <span className="mt-1 inline-flex items-center gap-0.5 text-xs font-medium text-blue-700">
                            {a.action}
                            <ChevronRight className="w-3.5 h-3.5 transition-transform duration-200 group-hover:translate-x-0.5" />
                          </span>
                        </span>
                      </button>
                    );
                  })}

                  {lastSimulatedEvent && (
                    <div className="p-2.5 bg-blue-50 border border-blue-200 rounded-xl flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold text-blue-900">Footfall Event</p>
                        <p className="text-[11px] text-blue-700 mt-0.5">{lastSimulatedEvent}</p>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* User Profile & Logout */}
          <div className="relative">
            <button
              onClick={() => setShowProfileMenu(!showProfileMenu)}
              className="flex items-center gap-2 p-1.5 rounded-xl hover:bg-slate-100 transition border border-slate-200 hover:border-slate-300 shadow-2xs"
            >
              <img
                src={user?.avatarUrl || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120'}
                alt={user?.name}
                className="w-7 h-7 rounded-full object-cover border border-slate-300"
              />
              <div className="hidden md:block text-left">
                <span className="text-xs font-bold text-slate-800 block leading-tight">{user?.name}</span>
                <span className="text-[10px] text-slate-500 font-semibold">Administrator</span>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {/* Profile Dropdown */}
            {showProfileMenu && (
              <div className="absolute right-0 mt-2 w-56 bg-white rounded-2xl shadow-xl border border-slate-200/90 p-3 z-50 animate-fadeIn">
                <div className="p-2 border-b border-slate-100 mb-2">
                  <p className="text-xs font-bold text-slate-900">{user?.name}</p>
                  <p className="text-[11px] text-slate-500 truncate">{user?.email}</p>
                  <span className="inline-block text-[10px] bg-blue-100 text-blue-800 font-bold px-1.5 py-0.5 rounded mt-1">
                    Capermint Administrator
                  </span>
                </div>

                <button
                  onClick={logout}
                  className="w-full flex items-center gap-2 p-2 text-xs font-semibold text-red-600 hover:bg-red-50 rounded-xl transition border border-transparent hover:border-red-200"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>

                <div
                  className="mt-2 pt-2 border-t border-slate-100 px-2 text-[11px] text-black font-semibold font-mono"
                  title={`Built ${new Date(__BUILD_TIME__).toLocaleString()}`}
                >
                  v{__APP_VERSION__} · {__GIT_SHA__} · {new Date(__BUILD_TIME__).toLocaleDateString()}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
