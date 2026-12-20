import { Link, useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, BookOpen, Compass, LogOut, ShieldCheck, Upload, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ADMIN_EMAIL } from '../types/readspace';

const NAV_LINKS = [
  { to: '/browse', label: 'Browse', icon: Compass },
  { to: '/library', label: 'Library', icon: BookOpen },
  { to: '/import', label: 'Import', icon: Upload },
  { to: '/stats', label: 'Stats', icon: BarChart3 },
  { to: '/profile', label: 'Profile', icon: User },
] as const;

export function Navbar() {
  const { user, logOut } = useAuth();
  const { showToast } = useToast();
  const location = useLocation();
  const navigate = useNavigate();
  const isAdmin = Boolean(user?.emailVerified && user.email === ADMIN_EMAIL);

  const handleLogout = async () => {
    try {
      await logOut();
      showToast('Signed out.', 'info');
      navigate('/');
    } catch {
      showToast('Could not sign out. Please try again.', 'error');
    }
  };

  return (
    <>
      <header className="sticky top-0 z-40 h-14 md:h-16 bg-[#0A0A0F]/82 backdrop-blur-xl border-b border-[#7C3AED]/20">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line brand wordmark */}
          <Link
            to="/"
            className="text-lg font-semibold tracking-tight text-[#F5F5F7] hover:text-white transition-colors whitespace-nowrap shrink-0 rounded-md"
          >
            ReadSpace
          </Link>

          {/* Zone 2: Clean single-line navigation links */}
          <nav
            className="hidden md:flex items-center gap-7 text-sm font-medium"
            aria-label="Primary navigation"
          >
            {NAV_LINKS.map(({ to, label }) => {
              const active =
                location.pathname === to ||
                (to === '/browse' && location.pathname.startsWith('/titles/'));
              return (
                <Link
                  key={to}
                  to={to}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors rounded-md ${
                    active ? 'text-[#F5F5F7]' : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                  }`}
                >
                  {label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#7C3AED]"
                    />
                  )}
                </Link>
              );
            })}
            {isAdmin && (
              <Link
                to="/moderation"
                className={`relative py-1 inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors rounded-md ${
                  location.pathname === '/moderation'
                    ? 'text-[#F5F5F7]'
                    : 'text-[#9CA3AF] hover:text-[#F5F5F7]'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Mod
                {location.pathname === '/moderation' && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[19px] h-[2px] bg-[#7C3AED]"
                  />
                )}
              </Link>
            )}
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F5F5F7] bg-[#14141F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 text-[#9CA3AF]" />
                Log Out
              </button>
            ) : (
              <Link
                to="/login"
                className="inline-flex items-center justify-center px-4 py-2 text-xs font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                Sign In
              </Link>
            )}
          </div>
        </div>
      </header>

      {/* Mobile bottom tab navigation (compact 56px height) */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-[#0A0A0F]/90 backdrop-blur-xl border-t border-[#7C3AED]/20 grid grid-cols-5"
        aria-label="Mobile navigation"
      >
        {NAV_LINKS.map(({ to, label, icon: Icon }) => {
          const active =
            location.pathname === to ||
            (to === '/browse' && location.pathname.startsWith('/titles/'));
          return (
            <Link
              key={to}
              to={to}
              className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors min-h-[44px] whitespace-nowrap ${
                active ? 'text-[#8B5CF6]' : 'text-[#9CA3AF]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
