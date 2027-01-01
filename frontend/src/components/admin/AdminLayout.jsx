import { useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Dumbbell,
  Gavel,
  Hash,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Trophy,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useAdminInactivity } from '../../hooks/useAdminInactivity.js';
import { AdminSessionWarningModal } from './AdminSessionWarningModal.jsx';
import { AdminHeaderContext } from './AdminUi.jsx';

const NAV_ITEMS = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true },
  {
    to: '/admin/competitions',
    label: 'Competitions',
    icon: Trophy,
    end: false,
  },
  { to: '/admin/payment-verification', label: 'Payment Verification', icon: BadgeCheck, end: true },
  { to: '/admin/trunk-numbers', label: 'Assign Trunk Number', icon: Hash, end: true },
  {
    to: '/admin/history',
    label: 'History',
    icon: History,
    end: false,
  },
  { to: '/admin/judge', label: 'Judging Control Room', icon: Gavel, end: false },
  { to: '/admin/judging', label: 'Judging Control Room 1', icon: Gavel, end: false },
  {
    to: '/admin/profile',
    label: 'Admin Profile',
    icon: UserCheck,
    end: false,
  },
];

const ROUTE_TITLES = {
  '/admin': 'Dashboard',
  '/admin/competitions': 'Competitions',
  '/admin/payment-verification': 'Payment Verification',
  '/admin/trunk-numbers': 'Assign Trunk Number',
  '/admin/history': 'Competition History',
  '/admin/judge': 'Judging Control Room',
  '/admin/judging': 'Judging Control Room 1',
  '/admin/profile': 'Admin Profile',
};

const ROUTE_DESCRIPTIONS = {
  '/admin': "Today's overview.",
  '/admin/competitions': 'Completed competitions move to History.',
  '/admin/payment-verification': 'Verified paid participants.',
  '/admin/trunk-numbers': 'Set number ranges and assign trunk numbers.',
  '/admin/history': 'Competitions marked as completed.',
  '/admin/judge': 'Manage check-in, judges and scoring.',
  '/admin/judging': 'Manage check-in, judges and scoring.',
  '/admin/profile': 'Your account details and password.',
};

const SIDEBAR_STORAGE_KEY = 'gbz_sidebar_collapsed';

function readInitialSidebarCollapsed() {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    if (saved === 'true') return true;
    if (saved === 'false') return false;
  } catch {
    // Ignore storage access errors.
  }
  return typeof window !== 'undefined' && window.innerWidth >= 1024 && window.innerWidth < 1440;
}

export function AdminLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readInitialSidebarCollapsed);
  const [headerDescription, setHeaderDescription] = useState('');
  const [actionsSlot, setActionsSlot] = useState(null);
  const { signOut } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const headerContextValue = useMemo(
    () => ({ setHeaderDescription, actionsSlot }),
    [actionsSlot]
  );

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      } catch {
        // Ignore storage access errors.
      }
      return next;
    });
  };

  const { isWarningOpen, secondsRemaining, extendSession, performLogout } =
    useAdminInactivity();

  const pageTitle = location.pathname.startsWith('/admin/competitions/')
    ? 'Competitions'
    : location.pathname.startsWith('/admin/judging')
      ? 'Judging Control Room 1'
      : ROUTE_TITLES[location.pathname] || 'Admin Dashboard';

  const fallbackDescription = location.pathname.startsWith('/admin/competitions/')
    ? 'Manage competition details, registrations and payments.'
    : location.pathname.startsWith('/admin/judging')
      ? 'Manage check-in, judges and scoring.'
      : ROUTE_DESCRIPTIONS[location.pathname] || '';
  const displayedDescription = headerDescription || fallbackDescription;

  const handleLogout = async () => {
    await signOut();
    navigate('/admin/login', { replace: true });
  };

  return (
    <div className="admin-shell min-h-screen bg-[#101010] text-white lg:flex">
      <AdminSessionWarningModal
        isOpen={isWarningOpen}
        secondsRemaining={secondsRemaining}
        onExtend={extendSession}
        onLogout={performLogout}
      />
      {mobileOpen && (
        <div
          className="fixed inset-0 z-[35] bg-black/75 backdrop-blur-xs lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex h-screen w-72 shrink-0 flex-col border-r border-white/[0.08] bg-[#171717] transition-all duration-200 lg:sticky lg:top-0 lg:translate-x-0 ${
          sidebarCollapsed ? 'lg:w-[76px]' : 'lg:w-72'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full'}`}
      >
        {/* Brand Header (exact same h-[84px] as top page header so bottom borders align) */}
        <div
          className={`flex h-[84px] shrink-0 items-center border-b border-white/[0.08] ${
            sidebarCollapsed ? 'justify-between px-4 lg:flex-col lg:justify-center lg:gap-1.5 lg:px-2' : 'justify-between px-5'
          }`}
        >
          <div className={`flex items-center gap-3 ${sidebarCollapsed ? 'lg:justify-center' : ''}`}>
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#F15A24] to-[#E94B16] shadow-lg shadow-[#F15A24]/25">
              <Dumbbell className="h-5 w-5 text-white" />
            </div>
            <div className={sidebarCollapsed ? 'lg:hidden' : ''}>
              <p className="font-display text-xl font-extrabold tracking-wider text-white uppercase">
                GOLD BODY ZONE
              </p>
              <p className="text-[11px] font-semibold tracking-widest text-[#F15A24] uppercase">
                Admin Panel
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-300 transition-colors hover:border-[#F15A24]/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F15A24]/70 lg:flex"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-[#A1A1AA] hover:bg-white/5 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav
          className={`min-h-0 flex-1 space-y-1.5 overflow-y-auto py-4 ${sidebarCollapsed ? 'px-4 lg:px-2.5' : 'px-4'}`}
          aria-label="Admin Navigation"
        >
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={sidebarCollapsed ? item.label : undefined}
                aria-label={item.label}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `relative flex min-h-[44px] w-full items-center gap-3 rounded-xl py-2.5 text-sm font-semibold transition-all duration-150 ${
                    sidebarCollapsed ? 'px-4 lg:justify-center lg:px-0' : 'px-4'
                  } ${
                    isActive
                      ? 'bg-[#F15A24]/15 text-white ring-1 ring-[#F15A24]/50'
                      : 'text-[#A1A1AA] hover:bg-[#222222] hover:text-white'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-[#F15A24]"
                      />
                    )}
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        isActive ? 'text-[#F15A24]' : 'text-[#A1A1AA]'
                      }`}
                    />
                    <span className={sidebarCollapsed ? 'lg:hidden' : ''}>{item.label}</span>
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className={`border-t border-white/[0.08] ${sidebarCollapsed ? 'p-4 lg:p-2.5' : 'p-4'}`}>
          <button
            type="button"
            onClick={handleLogout}
            title={sidebarCollapsed ? 'Logout' : undefined}
            aria-label="Logout"
            className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E94B16]/40 bg-[#E94B16]/10 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#E94B16]/25 ${
              sidebarCollapsed ? 'px-4 lg:px-0' : 'px-4'
            }`}
          >
            <LogOut className="h-4 w-4 shrink-0 text-[#F15A24]" />
            <span className={sidebarCollapsed ? 'lg:hidden' : ''}>Logout</span>
          </button>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-[84px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#101010]/90 px-4 py-3 backdrop-blur-md lg:h-[84px] lg:flex-nowrap lg:px-6 min-[1440px]:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#222222] text-white lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate font-display text-2xl leading-tight font-extrabold tracking-wide text-white uppercase sm:text-3xl">
                {pageTitle}
              </h1>
              <p className="mt-0.5 min-h-4 truncate text-xs leading-4 text-zinc-400">
                {displayedDescription}
              </p>
            </div>
          </div>
          <div ref={setActionsSlot} className="flex shrink-0 flex-wrap items-center gap-2 empty:hidden" />
        </header>

        <AdminHeaderContext.Provider value={headerContextValue}>
          <main className="flex-1 p-4 lg:p-6 min-[1440px]:p-8">
            <div className="mx-auto w-full max-w-[90rem]">
              <Outlet />
            </div>
          </main>
        </AdminHeaderContext.Provider>
      </div>
    </div>
  );
}
