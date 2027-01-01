import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  BarChart3,
  BookOpen,
  BookText,
  CalendarDays,
  Clapperboard,
  Compass,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  Sparkles,
  Trophy,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { NotificationBell } from './NotificationBell';
import { UserAvatar } from './UserAvatar';
import { isOwnerAccount } from '../types/readspace';

interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

interface NavGroup {
  heading: string;
  items: NavItem[];
}

const SIDEBAR_GROUPS: NavGroup[] = [
  {
    heading: 'Primary',
    items: [
      { to: '/browse', label: 'Browse', icon: Compass },
      { to: '/library', label: 'Library', icon: BookOpen },
    ],
  },
  {
    heading: 'Social',
    items: [
      { to: '/activity', label: 'Activity', icon: Activity },
      { to: '/challenges', label: 'Challenges', icon: Trophy },
      { to: '/adaptations', label: 'Adaptations', icon: Clapperboard },
      { to: '/calendar', label: 'Calendar', icon: CalendarDays },
    ],
  },
  {
    heading: 'Personal',
    items: [
      { to: '/diary', label: 'Diary', icon: BookText },
      { to: '/stats', label: 'Stats', icon: BarChart3 },
      { to: '/profile', label: 'Profile', icon: User },
    ],
  },
];

const OWNER_GROUP: NavGroup = {
  heading: 'Owner',
  items: [
    { to: '/import', label: 'Import', icon: Upload },
    { to: '/moderation', label: 'Mod', icon: ShieldCheck },
  ],
};

const COLLAPSE_STORAGE_KEY = 'shelfspace_sidebar_collapsed';

export function AppShell({ children }: { children: ReactNode }) {
  const { user, profile, logOut } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return window.localStorage.getItem(COLLAPSE_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);

  const isAdmin = isOwnerAccount(user);
  const displayName =
    profile?.username?.trim() ||
    user?.displayName?.trim() ||
    (user?.email ? user.email.split('@')[0] : 'Reader');
  const avatarUrl = profile?.avatar_url ?? user?.photoURL ?? null;

  const groups = isAdmin ? [...SIDEBAR_GROUPS, OWNER_GROUP] : SIDEBAR_GROUPS;

  const isActivePath = (to: string) =>
    location.pathname === to ||
    (to === '/browse' && location.pathname.startsWith('/titles/')) ||
    (to === '/challenges' &&
      (location.pathname.startsWith('/challenges/') ||
        location.pathname === '/leaderboards')) ||
    (to === '/profile' &&
      (location.pathname.startsWith('/profile/') ||
        location.pathname.startsWith('/u/'))) ||
    (to === '/moderation' &&
      (location.pathname === '/moderation' || location.pathname === '/mod'));

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(COLLAPSE_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Close mobile drawer on route change
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname, location.search]);

  // Lock body scroll & close on Escape when mobile drawer is open
  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [drawerOpen]);

  const handleSearchJump = () => {
    setDrawerOpen(false);
    navigate('/browse', { state: { focusSearch: Date.now() } });
  };

  const handleLogout = async () => {
    setDrawerOpen(false);
    try {
      await logOut();
      showToast('Signed out.', 'info');
      navigate('/');
    } catch {
      showToast('Could not sign out. Please try again.', 'error');
    }
  };

  const renderSidebarContent = (isMobileDrawer = false) => {
    const isIconOnly = !isMobileDrawer && collapsed;

    return (
      <div className="flex h-full flex-col">
        {/* Top Brand + Collapse Control */}
        <div
          className={`flex items-center border-b border-white/[0.07] shrink-0 ${
            isIconOnly ? 'justify-center px-2 py-4' : 'justify-between px-4 py-4'
          }`}
        >
          <Link
            to="/"
            onClick={() => setDrawerOpen(false)}
            className="group inline-flex items-center gap-2.5 min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-[#8B5CF6]"
            title="Shelfspace Home"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#7C3AED] via-[#8B5CF6] to-[#D97706] border border-[#FDE68A]/35 shadow-[0_6px_18px_-6px_rgba(124,58,237,0.85)] transition-transform duration-200 group-hover:scale-105"
            >
              <Sparkles className="w-4 h-4 text-white" />
            </span>
            {!isIconOnly && (
              <span className="text-lg font-bold tracking-tight bg-gradient-to-r from-[#F5F5F7] via-[#DDD6FE] to-[#FDE68A] bg-clip-text text-transparent truncate">
                Shelfspace
              </span>
            )}
          </Link>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close navigation drawer"
              className="inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[#D1D5DB] hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : !isIconOnly ? (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[#9CA3AF] hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          ) : null}
        </div>

        {/* Expand button when collapsed on desktop */}
        {isIconOnly && (
          <div className="flex justify-center pt-3">
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Navigation Groups */}
        <nav
          aria-label="App navigation"
          className={`flex-1 overflow-y-auto no-scrollbar py-4 space-y-5 ${
            isIconOnly ? 'px-2.5' : 'px-3'
          }`}
        >
          {groups.map((group) => (
            <div key={group.heading} className="space-y-1">
              {!isIconOnly && (
                <p className="px-3 pb-1 text-[11px] font-medium tracking-wide text-[#7B7F94]">
                  {group.heading}
                </p>
              )}
              <div className="space-y-1">
                {group.items.map(({ to, label, icon: Icon }) => {
                  const active = isActivePath(to);
                  return (
                    <Link
                      key={to}
                      to={to}
                      title={isIconOnly ? label : undefined}
                      onClick={() => {
                        if (isMobileDrawer) setDrawerOpen(false);
                      }}
                      className={`group relative flex items-center rounded-2xl text-[13px] font-medium transition-colors ${
                        isIconOnly
                          ? 'justify-center h-11 w-11 mx-auto'
                          : isMobileDrawer
                            ? 'gap-3 px-3.5 min-h-[44px] py-2.5'
                            : 'gap-3 px-3.5 py-2.5'
                      } ${
                        active ? 'text-white' : 'text-[#A6AAB8] hover:text-[#F5F5F7]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId={isMobileDrawer ? 'drawer-active-pill' : 'sidebar-active-pill'}
                          aria-hidden="true"
                          transition={
                            reducedMotion
                              ? { duration: 0 }
                              : { type: 'spring', stiffness: 400, damping: 32 }
                          }
                          className="absolute inset-0 rounded-2xl bg-gradient-to-r from-[#7C3AED]/38 via-[#8B5CF6]/28 to-[#D97706]/18 border border-[#A78BFA]/50 shadow-[0_6px_22px_-8px_rgba(124,58,237,0.85),inset_0_1px_0_rgba(255,255,255,0.14)]"
                        />
                      )}
                      {!active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-0 rounded-2xl bg-white/0 group-hover:bg-white/[0.05] transition-colors"
                        />
                      )}
                      <Icon
                        className={`relative z-10 w-[18px] h-[18px] shrink-0 transition-colors ${
                          active
                            ? 'text-[#FDE68A]'
                            : to === '/moderation'
                              ? 'text-emerald-400/90 group-hover:text-emerald-300'
                              : 'text-[#8B8FA3] group-hover:text-[#DDD6FE]'
                        }`}
                      />
                      {!isIconOnly && (
                        <span className="relative z-10 truncate">{label}</span>
                      )}
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Bottom Account Section */}
        <div
          className={`shrink-0 border-t border-white/[0.07] ${
            isIconOnly
              ? 'p-2.5 space-y-2'
              : isMobileDrawer
                ? 'px-3.5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] space-y-2.5'
                : 'p-3.5 space-y-2.5'
          }`}
        >
          {user ? (
            <>
              <Link
                to="/profile"
                onClick={() => setDrawerOpen(false)}
                title={isIconOnly ? displayName : undefined}
                className={`flex items-center rounded-2xl bg-[#161426]/80 hover:bg-[#1E1A33] border border-white/[0.08] hover:border-[#8B5CF6]/45 transition-colors ${
                  isIconOnly ? 'justify-center p-1.5 w-11 h-11 mx-auto' : 'gap-2.5 p-2.5'
                }`}
              >
                <UserAvatar name={displayName} avatarUrl={avatarUrl} size="sm" />
                {!isIconOnly && (
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[#F5F5F7] truncate">
                      {displayName}
                    </p>
                    <p className="text-[11px] text-[#9CA3AF] truncate">
                      {isAdmin ? 'Owner' : 'Reader'}
                    </p>
                  </div>
                )}
              </Link>

              <button
                type="button"
                onClick={() => void handleLogout()}
                title={isIconOnly ? 'Log Out' : undefined}
                aria-label="Log Out"
                className={`inline-flex items-center justify-center rounded-2xl text-xs font-medium text-rose-200 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 transition-colors cursor-pointer ${
                  isIconOnly
                    ? 'w-11 h-10 mx-auto flex'
                    : isMobileDrawer
                      ? 'w-full min-h-[44px] gap-2 px-3.5 py-2.5'
                      : 'w-full gap-2 px-3.5 py-2'
                }`}
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                {!isIconOnly && <span>Log Out</span>}
              </button>
            </>
          ) : (
            <Link
              to="/login"
              title={isIconOnly ? 'Sign In' : undefined}
              className={`inline-flex items-center justify-center rounded-2xl text-xs font-semibold text-white bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#D97706] hover:brightness-110 transition-all shadow-md shadow-[#7C3AED]/30 ${
                isIconOnly ? 'w-11 h-11 mx-auto flex' : 'w-full px-4 py-2.5'
              }`}
            >
              {isIconOnly ? <User className="w-4 h-4" /> : 'Sign In'}
            </Link>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="relative min-h-screen bg-[#08070E] text-[#F5F5F7] flex overflow-x-clip">
      {/* Subtle Ambient Violet & Warm Gold Backdrop Glow */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-40 left-[12%] h-[420px] w-[520px] rounded-full bg-[#6D28D9]/18 blur-[130px]" />
        <div className="absolute top-[22%] right-[-6%] h-[380px] w-[420px] rounded-full bg-[#F59E0B]/10 blur-[140px]" />
        <div className="absolute bottom-[-12%] left-[42%] h-[360px] w-[540px] rounded-full bg-[#312E81]/18 blur-[140px]" />
      </div>

      {/* Desktop & Tablet Floating Glass Sidebar (>= 768px) */}
      <aside
        className={`relative z-30 hidden md:flex flex-col sticky top-4 h-[calc(100vh-2rem)] ml-3 lg:ml-4 my-4 shrink-0 rounded-3xl bg-[#100F1C]/82 backdrop-blur-2xl border border-white/[0.09] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.08)] transition-[width] duration-250 ease-out ${
          collapsed ? 'w-[78px]' : 'w-[224px] lg:w-[248px]'
        }`}
      >
        {renderSidebarContent(false)}
      </aside>

      {/* Main Column */}
      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        {/* Top Utility Bar */}
        <header className="sticky top-2.5 md:top-3 z-30 mx-3 md:mx-4 lg:mx-6 mt-2.5 md:mt-3 rounded-2xl bg-[#100F1C]/85 backdrop-blur-xl border border-white/[0.09] shadow-[0_14px_38px_-16px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex h-14 items-center justify-between gap-2 md:gap-3 px-2.5 sm:px-4">
            {/* Left: Mobile Brand Wordmark | Desktop Quick Search */}
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <Link
                to="/"
                className="md:hidden inline-flex items-center gap-2 min-h-[44px] pr-1 shrink-0"
              >
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#7C3AED] via-[#8B5CF6] to-[#D97706] border border-[#FDE68A]/35 shadow-[0_4px_14px_-4px_rgba(124,58,237,0.8)]">
                  <Sparkles className="w-4 h-4 text-white" />
                </span>
                <span className="text-[15px] font-bold tracking-tight bg-gradient-to-r from-[#F5F5F7] via-[#DDD6FE] to-[#FDE68A] bg-clip-text text-transparent">
                  Shelfspace
                </span>
              </Link>

              <button
                type="button"
                onClick={handleSearchJump}
                className="hidden md:flex flex-1 max-w-md items-center gap-2.5 rounded-full bg-[#0A0A12]/75 hover:bg-[#131222] border border-white/[0.08] hover:border-[#8B5CF6]/45 px-3.5 py-2 text-xs text-[#9CA3AF] hover:text-[#E5E7EB] transition-colors cursor-pointer min-w-0"
              >
                <Search className="w-3.5 h-3.5 text-[#A78BFA] shrink-0" />
                <span className="truncate">Search titles, authors, genres...</span>
              </button>
            </div>

            {/* Right: Mobile Icon Actions + Desktop Contextual Actions + Notifications + Profile Chip */}
            <div className="flex items-center gap-1.5 md:gap-2 shrink-0">
              <button
                type="button"
                onClick={handleSearchJump}
                aria-label="Search titles"
                className="md:hidden inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[#E5E7EB] cursor-pointer"
              >
                <Search className="w-4 h-4 text-[#A78BFA]" />
              </button>

              {isAdmin && location.pathname === '/browse' && (
                <>
                  <Link
                    to="/import"
                    className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
                    <span>Import</span>
                  </Link>
                  <Link
                    to="/moderation"
                    className="hidden lg:inline-flex items-center gap-1.5 rounded-full bg-[#7C3AED]/18 hover:bg-[#7C3AED]/30 border border-[#8B5CF6]/40 px-3 py-1.5 text-xs font-medium text-[#E9D5FF] transition-colors whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Mod</span>
                  </Link>
                </>
              )}

              {isAdmin && (location.pathname === '/moderation' || location.pathname === '/mod') && (
                <Link
                  to="/import"
                  className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] px-3 py-1.5 text-xs font-medium text-[#E5E7EB] transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-[#A78BFA]" />
                  <span>Import CSV</span>
                </Link>
              )}

              {user ? (
                <>
                  <NotificationBell />
                  <Link
                    to="/profile"
                    className="hidden md:inline-flex items-center gap-2 rounded-full bg-[#161426]/85 hover:bg-[#1E1A33] border border-white/[0.09] hover:border-[#8B5CF6]/45 pl-1 pr-3 py-1 transition-colors"
                  >
                    <UserAvatar name={displayName} avatarUrl={avatarUrl} size="sm" />
                    <span className="text-xs font-medium text-[#F5F5F7] max-w-[110px] truncate">
                      {displayName}
                    </span>
                  </Link>
                </>
              ) : (
                <Link
                  to="/login"
                  className="hidden md:inline-flex items-center px-3.5 py-1.5 rounded-full text-xs font-semibold text-white bg-gradient-to-r from-[#7C3AED] via-[#8B5CF6] to-[#D97706] hover:brightness-110 transition-all whitespace-nowrap"
                >
                  Sign In
                </Link>
              )}

              {/* Mobile Avatar / Menu button opens slide-over drawer */}
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open navigation menu"
                className="md:hidden inline-flex h-11 w-11 items-center justify-center rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.09] text-[#E5E7EB] cursor-pointer overflow-hidden"
              >
                {user ? (
                  <UserAvatar name={displayName} avatarUrl={avatarUrl} size="sm" />
                ) : (
                  <Menu className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 min-w-0 px-0 sm:px-1 md:px-2 lg:px-3 pt-2 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:pb-0">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (< 768px) */}
      <nav
        aria-label="Mobile quick navigation"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-[#0D0C17]/92 backdrop-blur-2xl border-t border-white/[0.1] pb-[env(safe-area-inset-bottom)] shadow-[0_-12px_36px_-12px_rgba(0,0,0,0.85)]"
      >
        <div className="grid grid-cols-5 items-stretch px-1.5 pt-1.5 pb-1">
          {(
            [
              { to: '/browse', label: 'Browse', icon: Compass },
              { to: '/library', label: 'Library', icon: BookOpen },
              { to: '/activity', label: 'Activity', icon: Activity },
              { to: '/profile', label: 'Profile', icon: User },
            ] as const
          ).map(({ to, label, icon: Icon }) => {
            const active = isActivePath(to);
            return (
              <Link
                key={to}
                to={to}
                aria-current={active ? 'page' : undefined}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-2xl px-1 transition-colors ${
                  active ? 'text-white' : 'text-[#8F94A8]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-bottom-active-pill"
                    aria-hidden="true"
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 420, damping: 34 }
                    }
                    className="absolute inset-x-1 inset-y-0.5 rounded-2xl bg-gradient-to-b from-[#7C3AED]/38 to-[#8B5CF6]/20 border border-[#A78BFA]/45"
                  />
                )}
                <Icon
                  className={`relative z-10 w-[19px] h-[19px] ${
                    active ? 'text-[#FDE68A]' : ''
                  }`}
                />
                <span className="relative z-10 text-[10px] font-medium leading-tight">
                  {label}
                </span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open full navigation menu"
            aria-expanded={drawerOpen}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-2xl px-1 transition-colors cursor-pointer ${
              drawerOpen ||
              ['/challenges', '/adaptations', '/calendar', '/diary', '/stats', '/import', '/moderation', '/mod'].some(
                (p) => location.pathname === p || location.pathname.startsWith(`${p}/`),
              )
                ? 'text-[#E9D5FF]'
                : 'text-[#8F94A8]'
            }`}
          >
            <Menu className="w-[19px] h-[19px]" />
            <span className="text-[10px] font-medium leading-tight">More</span>
          </button>
        </div>
      </nav>

      {/* Mobile Slide-Over Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.2 }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm md:hidden"
              aria-hidden="true"
            />
            <motion.aside
              initial={reducedMotion ? { opacity: 0 } : { x: '100%' }}
              animate={reducedMotion ? { opacity: 1 } : { x: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { x: '100%' }}
              transition={
                reducedMotion
                  ? { duration: 0.1 }
                  : { type: 'spring', stiffness: 360, damping: 36 }
              }
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              className="fixed inset-y-0 right-0 z-50 w-[290px] max-w-[86vw] rounded-l-3xl bg-[#0F0E1B]/95 backdrop-blur-2xl border-l border-white/[0.1] shadow-[-24px_0_60px_-10px_rgba(0,0,0,0.92)] md:hidden"
            >
              {renderSidebarContent(true)}
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </div>
  );
}
