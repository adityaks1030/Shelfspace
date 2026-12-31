import { useEffect, useRef, useState, type ComponentType } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Activity,
  BarChart3,
  BookOpen,
  BookText,
  CalendarDays,
  ChevronDown,
  Clapperboard,
  Compass,
  LogOut,
  Menu,
  MoreHorizontal,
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

interface NavLinkItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  description?: string;
}

const PRIMARY_LINKS: NavLinkItem[] = [
  { to: '/browse', label: 'Browse', icon: Compass },
  { to: '/library', label: 'Library', icon: BookOpen },
];

const SOCIAL_LINKS: NavLinkItem[] = [
  { to: '/activity', label: 'Activity', icon: Activity },
  { to: '/challenges', label: 'Challenges', icon: Trophy },
  { to: '/adaptations', label: 'Adaptations', icon: Clapperboard },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
];

const PERSONAL_LINKS: NavLinkItem[] = [
  { to: '/diary', label: 'Diary', icon: BookText, description: 'Reading log & notes' },
  { to: '/stats', label: 'Stats', icon: BarChart3, description: 'Reading insights' },
  { to: '/profile', label: 'Profile', icon: User, description: 'Account & favorites' },
];

export function Navbar() {
  const { user, profile, logOut } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const reducedMotion = useReducedMotion();

  const [scrolled, setScrolled] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const moreRef = useRef<HTMLDivElement | null>(null);
  const accountRef = useRef<HTMLDivElement | null>(null);

  const isAdmin = isOwnerAccount(user);
  const displayName =
    profile?.username?.trim() ||
    user?.displayName?.trim() ||
    (user?.email ? user.email.split('@')[0] : 'Reader');
  const avatarUrl = profile?.avatar_url ?? user?.photoURL ?? null;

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

  // Subtle glow & border shift when scrolled
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close menus on route change
  useEffect(() => {
    setMoreOpen(false);
    setAccountOpen(false);
    setDrawerOpen(false);
  }, [location.pathname, location.search]);

  // Outside click & Escape handling for dropdowns and mobile drawer
  useEffect(() => {
    if (!moreOpen && !accountOpen && !drawerOpen) return;
    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (moreOpen && moreRef.current && !moreRef.current.contains(target)) {
        setMoreOpen(false);
      }
      if (accountOpen && accountRef.current && !accountRef.current.contains(target)) {
        setAccountOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreOpen(false);
        setAccountOpen(false);
        setDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [moreOpen, accountOpen, drawerOpen]);

  // Lock page scroll when mobile drawer is open
  useEffect(() => {
    if (!drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [drawerOpen]);

  const handleSearchJump = () => {
    setDrawerOpen(false);
    navigate('/browse', { state: { focusSearch: Date.now() } });
  };

  const handleLogout = async () => {
    setAccountOpen(false);
    setDrawerOpen(false);
    try {
      await logOut();
      showToast('Signed out.', 'info');
      navigate('/');
    } catch {
      showToast('Could not sign out. Please try again.', 'error');
    }
  };

  // Highlight "More" trigger when a secondary/tool route is active
  const moreMenuActive =
    isActivePath('/diary') ||
    (isAdmin && (isActivePath('/import') || isActivePath('/moderation')));

  const tabletMoreActive =
    moreMenuActive ||
    isActivePath('/adaptations') ||
    isActivePath('/calendar') ||
    isActivePath('/stats');

  const renderNavLink = (item: NavLinkItem, extraClass = '') => {
    const active = isActivePath(item.to);
    return (
      <Link
        key={item.to}
        to={item.to}
        className={`relative inline-flex items-center px-2.5 xl:px-3 py-1.5 rounded-xl text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors ${
          active ? 'text-white' : 'text-[#A6AAB8] hover:text-[#F5F5F7]'
        } ${extraClass}`}
      >
        {active && (
          <motion.span
            layoutId="nav-active-pill"
            aria-hidden="true"
            transition={
              reducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 420, damping: 34 }
            }
            className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#7C3AED]/30 via-[#8B5CF6]/25 to-indigo-500/25 border border-[#A78BFA]/45 shadow-[0_0_20px_-6px_rgba(139,92,246,0.8)]"
          />
        )}
        <span className="relative z-10">{item.label}</span>
        {active && (
          <motion.span
            layoutId="nav-active-underline"
            aria-hidden="true"
            transition={
              reducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 420, damping: 34 }
            }
            className="absolute left-3 right-3 -bottom-[1px] h-[2px] rounded-full bg-gradient-to-r from-[#C4B5FD] via-[#8B5CF6] to-indigo-400"
          />
        )}
      </Link>
    );
  };

  return (
    <>
      <header
        className={`sticky top-0 z-40 h-14 md:h-16 backdrop-blur-xl transition-all duration-300 ${
          scrolled
            ? 'bg-[#0B0A14]/86 border-b border-[#8B5CF6]/30 shadow-[0_12px_36px_-14px_rgba(124,58,237,0.42)]'
            : 'bg-[#0A0A0F]/68 border-b border-white/[0.07]'
        }`}
      >
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2.5 lg:gap-4">
          {/* Brand Wordmark */}
          <Link
            to="/"
            className="group inline-flex items-center gap-2 shrink-0 whitespace-nowrap rounded-lg py-1 focus-visible:ring-2 focus-visible:ring-[#8B5CF6]"
          >
            <span
              aria-hidden="true"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#7C3AED] to-indigo-600 border border-[#C4B5FD]/35 shadow-[0_4px_14px_-4px_rgba(124,58,237,0.75)] transition-transform duration-200 group-hover:scale-105"
            >
              <Sparkles className="w-3.5 h-3.5 text-white" />
            </span>
            <span className="text-lg font-bold tracking-tight bg-gradient-to-r from-[#F5F5F7] via-[#DDD6FE] to-[#FDE68A] bg-clip-text text-transparent transition-all duration-200 group-hover:brightness-110">
              Shelfspace
            </span>
          </Link>

          {/* Desktop Grouped Navigation */}
          <nav
            className="hidden md:flex items-center gap-1 p-1 rounded-2xl bg-[#13121F]/70 border border-white/[0.07] backdrop-blur-md"
            aria-label="Primary navigation"
          >
            {/* Group A: Primary */}
            <div className="flex items-center gap-0.5">
              {PRIMARY_LINKS.map((item) => renderNavLink(item))}
            </div>

            <span aria-hidden="true" className="mx-1 h-4 w-px bg-white/[0.09] shrink-0" />

            {/* Group B: Discover & Social */}
            <div className="flex items-center gap-0.5">
              {SOCIAL_LINKS.slice(0, 2).map((item) => renderNavLink(item))}
              {SOCIAL_LINKS.slice(2).map((item) => renderNavLink(item, 'hidden lg:inline-flex'))}
            </div>

            <span
              aria-hidden="true"
              className="hidden lg:block mx-1 h-4 w-px bg-white/[0.09] shrink-0"
            />

            {/* Group C: Personal (Stats directly visible on lg+, Profile chip on right) */}
            <div className="hidden lg:flex items-center gap-0.5">
              {renderNavLink({ to: '/stats', label: 'Stats', icon: BarChart3 })}
            </div>

            {/* Compact "More" Dropdown (Diary, Import, Mod + folded tablet links on md) */}
            <div ref={moreRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen((v) => !v);
                  setAccountOpen(false);
                }}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                className={`relative inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[13px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  moreOpen || moreMenuActive
                    ? 'bg-[#7C3AED]/20 text-white border border-[#8B5CF6]/40'
                    : tabletMoreActive
                      ? 'lg:text-[#A6AAB8] text-white lg:bg-transparent bg-[#7C3AED]/20 lg:border-transparent border border-[#8B5CF6]/40'
                      : 'text-[#A6AAB8] hover:text-[#F5F5F7] border border-transparent'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
                <span>More</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    moreOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence>
                {moreOpen && (
                  <motion.div
                    role="menu"
                    initial={reducedMotion ? false : { opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={reducedMotion ? undefined : { opacity: 0, y: 4, scale: 0.98 }}
                    transition={reducedMotion ? { duration: 0 } : { duration: 0.16, ease: 'easeOut' }}
                    className="absolute right-0 mt-2.5 w-60 rounded-2xl bg-[#12111E]/95 backdrop-blur-xl border border-[#8B5CF6]/30 shadow-2xl shadow-black/70 p-2 z-50"
                  >
                    {/* Tablet-only folded Discover/Social links */}
                    <div className="lg:hidden pb-2 mb-2 border-b border-white/[0.08] space-y-0.5">
                      <p className="px-2.5 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#7B7F94]">
                        Discover &amp; Social
                      </p>
                      {SOCIAL_LINKS.slice(2).map(({ to, label, icon: Icon }) => {
                        const active = isActivePath(to);
                        return (
                          <Link
                            key={to}
                            role="menuitem"
                            to={to}
                            className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                              active
                                ? 'bg-[#7C3AED]/25 text-white border border-[#8B5CF6]/40'
                                : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06] border border-transparent'
                            }`}
                          >
                            <Icon className="w-4 h-4 text-[#A78BFA] shrink-0" />
                            <span>{label}</span>
                          </Link>
                        );
                      })}
                    </div>

                    {/* Personal group */}
                    <div className="space-y-0.5">
                      <p className="px-2.5 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#7B7F94]">
                        Personal
                      </p>
                      <Link
                        role="menuitem"
                        to="/diary"
                        className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                          isActivePath('/diary')
                            ? 'bg-[#7C3AED]/25 text-white border border-[#8B5CF6]/40'
                            : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06] border border-transparent'
                        }`}
                      >
                        <BookText className="w-4 h-4 text-[#A78BFA] shrink-0" />
                        <div className="min-w-0">
                          <div className="leading-tight">Diary</div>
                          <div className="text-[10px] text-[#7B7F94]">Reading log &amp; notes</div>
                        </div>
                      </Link>
                      <Link
                        role="menuitem"
                        to="/stats"
                        className={`lg:hidden flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                          isActivePath('/stats')
                            ? 'bg-[#7C3AED]/25 text-white border border-[#8B5CF6]/40'
                            : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06] border border-transparent'
                        }`}
                      >
                        <BarChart3 className="w-4 h-4 text-[#A78BFA] shrink-0" />
                        <div className="min-w-0">
                          <div className="leading-tight">Stats</div>
                          <div className="text-[10px] text-[#7B7F94]">Reading insights</div>
                        </div>
                      </Link>
                    </div>

                    {/* Admin & Tools group (owner/mod only) */}
                    {isAdmin && (
                      <div className="pt-2 mt-2 border-t border-white/[0.08] space-y-0.5">
                        <p className="px-2.5 pt-0.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#7B7F94]">
                          Admin &amp; Tools
                        </p>
                        <Link
                          role="menuitem"
                          to="/import"
                          className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                            isActivePath('/import')
                              ? 'bg-[#7C3AED]/25 text-white border border-[#8B5CF6]/40'
                              : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06] border border-transparent'
                          }`}
                        >
                          <Upload className="w-4 h-4 text-[#A78BFA] shrink-0" />
                          <div className="min-w-0">
                            <div className="leading-tight">Import</div>
                            <div className="text-[10px] text-[#7B7F94]">CSV catalog upload</div>
                          </div>
                        </Link>
                        <Link
                          role="menuitem"
                          to="/moderation"
                          className={`flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium transition-colors ${
                            isActivePath('/moderation')
                              ? 'bg-[#7C3AED]/25 text-white border border-[#8B5CF6]/40'
                              : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06] border border-transparent'
                          }`}
                        >
                          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="leading-tight">Mod</div>
                            <div className="text-[10px] text-[#7B7F94]">Catalog &amp; covers</div>
                          </div>
                        </Link>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </nav>

          {/* Right Quick Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Search quick-jump */}
            <button
              type="button"
              onClick={handleSearchJump}
              aria-label="Search titles in Browse"
              title="Search catalog"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#14141F]/80 hover:bg-[#1E1A36] border border-white/[0.08] hover:border-[#8B5CF6]/45 text-[#D1D5DB] hover:text-white transition-colors cursor-pointer shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>

            <NotificationBell />

            {user ? (
              <div ref={accountRef} className="relative flex items-center">
                <div
                  className={`inline-flex items-center rounded-xl border transition-colors ${
                    isActivePath('/profile') || accountOpen
                      ? 'bg-[#7C3AED]/20 border-[#8B5CF6]/55 shadow-[0_0_16px_-6px_rgba(139,92,246,0.7)]'
                      : 'bg-[#14141F]/80 border-white/[0.08] hover:border-[#8B5CF6]/45'
                  }`}
                >
                  <Link
                    to="/profile"
                    aria-label="Your profile"
                    className="inline-flex items-center gap-2 pl-1 pr-1 xl:pr-2 py-1 rounded-l-xl text-xs font-medium text-[#F5F5F7] hover:text-white transition-colors whitespace-nowrap"
                  >
                    <UserAvatar
                      name={displayName}
                      avatarUrl={avatarUrl}
                      size="xs"
                      className="h-7 w-7 text-[11px]"
                    />
                    <span className="hidden xl:inline max-w-[96px] truncate">
                      {displayName}
                    </span>
                  </Link>
                  <button
                    type="button"
                    onClick={() => {
                      setAccountOpen((v) => !v);
                      setMoreOpen(false);
                    }}
                    aria-label="Account menu"
                    aria-expanded={accountOpen}
                    aria-haspopup="menu"
                    className="hidden md:inline-flex items-center justify-center h-9 w-7 rounded-r-xl border-l border-white/[0.07] text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
                  >
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        accountOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                </div>

                <AnimatePresence>
                  {accountOpen && (
                    <motion.div
                      role="menu"
                      initial={reducedMotion ? false : { opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={reducedMotion ? undefined : { opacity: 0, y: 4, scale: 0.98 }}
                      transition={reducedMotion ? { duration: 0 } : { duration: 0.16, ease: 'easeOut' }}
                      className="hidden md:block absolute right-0 top-full mt-2.5 w-60 rounded-2xl bg-[#12111E]/95 backdrop-blur-xl border border-[#8B5CF6]/30 shadow-2xl shadow-black/70 overflow-hidden z-50"
                    >
                      <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-2.5 bg-white/[0.02]">
                        <UserAvatar name={displayName} avatarUrl={avatarUrl} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#F5F5F7] truncate">
                            {displayName}
                          </p>
                          {user.email && (
                            <p className="text-[11px] text-[#7B7F94] truncate">{user.email}</p>
                          )}
                        </div>
                      </div>

                      <div className="p-1.5 space-y-0.5">
                        {PERSONAL_LINKS.map(({ to, label, icon: Icon }) => (
                          <Link
                            key={to}
                            role="menuitem"
                            to={to}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                              isActivePath(to)
                                ? 'bg-[#7C3AED]/25 text-white'
                                : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06]'
                            }`}
                          >
                            <Icon className="w-4 h-4 text-[#A78BFA] shrink-0" />
                            <span>{label}</span>
                          </Link>
                        ))}
                        {isAdmin && (
                          <Link
                            role="menuitem"
                            to="/moderation"
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${
                              isActivePath('/moderation')
                                ? 'bg-[#7C3AED]/25 text-white'
                                : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.06]'
                            }`}
                          >
                            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                            <span>Mod Panel</span>
                          </Link>
                        )}
                      </div>

                      <div className="p-1.5 border-t border-white/[0.08]">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={handleLogout}
                          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-rose-300 hover:text-rose-200 hover:bg-rose-500/12 transition-colors cursor-pointer"
                        >
                          <LogOut className="w-4 h-4 shrink-0" />
                          <span>Log Out</span>
                        </button>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <Link
                to="/login"
                className="hidden md:inline-flex items-center justify-center px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-[#7C3AED] to-indigo-600 hover:from-[#8B5CF6] hover:to-indigo-500 rounded-xl transition-all whitespace-nowrap shrink-0 shadow-md shadow-[#7C3AED]/30"
              >
                Sign In
              </Link>
            )}

            {/* Mobile Hamburger Menu Button */}
            <button
              type="button"
              onClick={() => setDrawerOpen((v) => !v)}
              aria-label={drawerOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={drawerOpen}
              aria-controls="mobile-nav-drawer"
              className={`md:hidden inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer shrink-0 ${
                drawerOpen
                  ? 'bg-[#7C3AED]/25 border-[#8B5CF6]/55 text-white'
                  : 'bg-[#14141F]/80 hover:bg-[#1E1A36] border-white/[0.08] text-[#D1D5DB] hover:text-white'
              }`}
            >
              {drawerOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Over Navigation Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              aria-hidden="true"
              initial={reducedMotion ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reducedMotion ? undefined : { opacity: 0 }}
              transition={reducedMotion ? { duration: 0 } : { duration: 0.2 }}
              onClick={() => setDrawerOpen(false)}
              className="md:hidden fixed inset-0 z-50 bg-black/65 backdrop-blur-sm"
            />
            <motion.aside
              id="mobile-nav-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Navigation menu"
              initial={reducedMotion ? false : { x: '100%' }}
              animate={{ x: 0 }}
              exit={reducedMotion ? undefined : { x: '100%' }}
              transition={
                reducedMotion
                  ? { duration: 0 }
                  : { type: 'spring', stiffness: 360, damping: 34 }
              }
              className="md:hidden fixed inset-y-0 right-0 z-50 w-[min(320px,86vw)] bg-[#0E0D18]/96 backdrop-blur-2xl border-l border-[#8B5CF6]/25 shadow-2xl shadow-black/80 flex flex-col overflow-hidden"
            >
              {/* Drawer Header */}
              <div className="h-14 px-4 border-b border-white/[0.08] flex items-center justify-between shrink-0">
                <Link
                  to="/"
                  onClick={() => setDrawerOpen(false)}
                  className="inline-flex items-center gap-2"
                >
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-[#7C3AED] to-indigo-600 border border-[#C4B5FD]/35">
                    <Sparkles className="w-3.5 h-3.5 text-white" />
                  </span>
                  <span className="text-base font-bold bg-gradient-to-r from-[#F5F5F7] via-[#DDD6FE] to-[#FDE68A] bg-clip-text text-transparent">
                    Shelfspace
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-[#D1D5DB] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Drawer Scrollable Groups */}
              <div className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
                {user && (
                  <Link
                    to="/profile"
                    onClick={() => setDrawerOpen(false)}
                    className="flex items-center gap-3 p-3 rounded-2xl bg-[#161426]/80 border border-[#8B5CF6]/25 hover:border-[#8B5CF6]/50 transition-colors"
                  >
                    <UserAvatar name={displayName} avatarUrl={avatarUrl} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#F5F5F7] truncate">
                        {displayName}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF] truncate">View profile</p>
                    </div>
                  </Link>
                )}

                <button
                  type="button"
                  onClick={handleSearchJump}
                  className="w-full flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#0A0A0F]/80 border border-white/[0.08] text-xs font-medium text-[#9CA3AF] hover:text-white hover:border-[#8B5CF6]/45 transition-colors cursor-pointer"
                >
                  <Search className="w-4 h-4 text-[#A78BFA]" />
                  <span>Search titles, authors, genres...</span>
                </button>

                {[
                  { heading: 'Primary', links: PRIMARY_LINKS },
                  { heading: 'Discover & Social', links: SOCIAL_LINKS },
                  { heading: 'Personal', links: PERSONAL_LINKS },
                ].map((group) => (
                  <div key={group.heading} className="space-y-1">
                    <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-[#7B7F94]">
                      {group.heading}
                    </p>
                    <div className="space-y-0.5">
                      {group.links.map(({ to, label, icon: Icon }) => {
                        const active = isActivePath(to);
                        return (
                          <Link
                            key={to}
                            to={to}
                            className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                              active
                                ? 'bg-gradient-to-r from-[#7C3AED]/30 to-indigo-500/20 border border-[#A78BFA]/45 text-white shadow-[0_0_16px_-6px_rgba(139,92,246,0.65)]'
                                : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.05] border border-transparent'
                            }`}
                          >
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                active ? 'text-[#DDD6FE]' : 'text-[#8B8FA3]'
                              }`}
                            />
                            <span>{label}</span>
                          </Link>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {isAdmin && (
                  <div className="space-y-1">
                    <p className="px-3 text-[10px] font-semibold uppercase tracking-wider text-[#7B7F94]">
                      Admin &amp; Tools
                    </p>
                    <div className="space-y-0.5">
                      <Link
                        to="/import"
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                          isActivePath('/import')
                            ? 'bg-gradient-to-r from-[#7C3AED]/30 to-indigo-500/20 border border-[#A78BFA]/45 text-white'
                            : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.05] border border-transparent'
                        }`}
                      >
                        <Upload className="w-4 h-4 shrink-0 text-[#A78BFA]" />
                        <span>Import CSV</span>
                      </Link>
                      <Link
                        to="/moderation"
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                          isActivePath('/moderation')
                            ? 'bg-gradient-to-r from-[#7C3AED]/30 to-indigo-500/20 border border-[#A78BFA]/45 text-white'
                            : 'text-[#C4C7D4] hover:text-white hover:bg-white/[0.05] border border-transparent'
                        }`}
                      >
                        <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-400" />
                        <span>Mod Panel</span>
                      </Link>
                    </div>
                  </div>
                )}
              </div>

              {/* Drawer Footer */}
              <div className="p-3 border-t border-white/[0.08] bg-[#0A0A12]/80 shrink-0">
                {user ? (
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium text-rose-200 bg-rose-500/12 hover:bg-rose-500/20 border border-rose-400/25 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>Log Out</span>
                  </button>
                ) : (
                  <Link
                    to="/login"
                    className="w-full inline-flex items-center justify-center px-4 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-[#7C3AED] to-indigo-600 hover:from-[#8B5CF6] hover:to-indigo-500 transition-all shadow-md shadow-[#7C3AED]/30"
                  >
                    Sign In
                  </Link>
                )}
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
