import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { MotionPage } from '../components/MotionPage';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { extractFriendlyError } from '../lib/firebase';

interface AuthPageProps {
  mode: 'login' | 'signup';
}

export function AuthPage({ mode }: AuthPageProps) {
  const isSignup = mode === 'signup';
  const { signInWithGoogle, signInWithEmail, signUpWithEmail } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const fromPath =
    (location.state as { from?: string } | null)?.from || '/library';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleGoogle = async () => {
    setError(null);
    setBusy(true);
    try {
      await signInWithGoogle();
      showToast(isSignup ? 'Account ready.' : 'Welcome back.');
      navigate(fromPath, { replace: true });
    } catch (err) {
      setError(extractFriendlyError(err, 'Google sign-in failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !trimmedEmail.includes('@')) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    setBusy(true);
    try {
      if (isSignup) {
        await signUpWithEmail(trimmedEmail, password);
        showToast('Account created. Check your inbox to verify your email.', 'info');
      } else {
        await signInWithEmail(trimmedEmail, password);
        showToast('Welcome back.');
      }
      navigate(fromPath, { replace: true });
    } catch (err) {
      setError(
        extractFriendlyError(
          err,
          isSignup ? 'Could not create account.' : 'Could not sign in.',
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <MotionPage className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12 relative overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 h-80 w-80 rounded-full bg-[#7C3AED]/18 blur-[120px] pointer-events-none"
      />

      <div className="relative z-10 w-full max-w-md rounded-2xl bg-[#14141F] border border-[#26263A] p-7 sm:p-8 shadow-2xl shadow-black/50">
        <div className="mb-7">
          <h1 className="text-2xl font-semibold tracking-tight text-[#F5F5F7]">
            {isSignup ? 'Create your account' : 'Sign in to Shelfspace'}
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-1.5">
            {isSignup
              ? 'Save your reading shelves and import your catalog.'
              : 'Pick up right where you left off.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleGoogle()}
          disabled={busy}
          className="w-full inline-flex items-center justify-center gap-3 px-4 py-2.5 text-sm font-medium text-[#F5F5F7] bg-[#0A0A0F] hover:bg-[#1B1B29] border border-[#26263A] rounded-xl transition-colors disabled:opacity-60 cursor-pointer"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#EA4335"
              d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.7-5.5 3.7-3.3 0-6-2.7-6-6.1s2.7-6.1 6-6.1c1.9 0 3.1.8 3.9 1.5l2.7-2.6C16.9 2.9 14.7 2 12 2 6.5 2 2 6.5 2 12s4.5 10 10 10c5.8 0 9.6-4.1 9.6-9.8 0-.7-.1-1.2-.2-1.7H12z"
            />
          </svg>
          Continue with Google
        </button>

        <div className="flex items-center gap-3 my-6">
          <div className="h-px flex-1 bg-[#26263A]" />
          <span className="text-xs text-[#6B7280]">or use email</span>
          <div className="h-px flex-1 bg-[#26263A]" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs sm:text-sm text-rose-200 leading-relaxed"
            >
              {error}
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/30 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="auth-password"
              className="block text-xs font-medium text-[#9CA3AF] mb-1.5"
            >
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 6 characters"
              className="w-full rounded-xl bg-[#0A0A0F] border border-[#26263A] px-3.5 py-2.5 text-sm text-[#F5F5F7] placeholder:text-[#6B7280] focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/30 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full px-4 py-2.5 text-sm font-medium text-white bg-[#7C3AED] hover:bg-[#8B5CF6] disabled:opacity-60 rounded-xl transition-colors cursor-pointer"
          >
            {busy
              ? isSignup
                ? 'Creating account...'
                : 'Signing in...'
              : isSignup
                ? 'Create Account'
                : 'Sign In'}
          </button>
        </form>

        <p className="mt-6 text-center text-xs text-[#9CA3AF]">
          {isSignup ? 'Already have an account?' : "Don't have an account?"}{' '}
          <Link
            to={isSignup ? '/login' : '/signup'}
            className="font-medium text-[#8B5CF6] hover:text-[#A78BFA] transition-colors"
          >
            {isSignup ? 'Sign in' : 'Sign up'}
          </Link>
        </p>
      </div>
    </MotionPage>
  );
}
