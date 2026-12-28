import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { ensureProfile } from '../lib/data';
import { applyAccentTheme } from '../lib/theme';
import type { ProfileRecord } from '../types/readspace';

interface AuthContextValue {
  user: User | null;
  profile: ProfileRecord | null;
  authReady: boolean;
  signInWithGoogle: () => Promise<User>;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  signUpWithEmail: (email: string, password: string) => Promise<User>;
  logOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setProfileLocal: (next: ProfileRecord) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function deriveUsername(user: User): string {
  if (user.displayName && user.displayName.trim()) {
    return user.displayName.trim();
  }
  if (user.email && user.email.includes('@')) {
    return user.email.split('@')[0];
  }
  return 'reader';
}

function buildFallbackProfile(activeUser: User): ProfileRecord {
  const username = deriveUsername(activeUser);
  return {
    id: activeUser.uid,
    username,
    usernameLower: username.toLowerCase(),
    avatar_url: activeUser.photoURL,
    bio: null,
    isPublic: true,
    followersCount: 0,
    followingCount: 0,
    favoriteTitleIds: [],
    created_at: null,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const loadOrCreateProfile = useCallback(async (activeUser: User) => {
    if (!activeUser.emailVerified) {
      setProfile(buildFallbackProfile(activeUser));
      return;
    }
    try {
      const loaded = await ensureProfile(
        activeUser.uid,
        deriveUsername(activeUser),
        activeUser.photoURL,
      );
      setProfile(loaded);
    } catch {
      // Fallback view model until verification or rules permit profile write
      setProfile(buildFallbackProfile(activeUser));
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await loadOrCreateProfile(nextUser);
      } else {
        setProfile(null);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [loadOrCreateProfile]);

  useEffect(() => {
    applyAccentTheme(profile?.accentColor ?? 'violet');
  }, [profile?.accentColor]);

  const signInWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    return cred.user;
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    return cred.user;
  }, []);

  const signUpWithEmail = useCallback(async (email: string, password: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
    try {
      await sendEmailVerification(cred.user);
    } catch {
      // Non-fatal if verification email is throttled
    }
    return cred.user;
  }, []);

  const logOut = useCallback(async () => {
    await signOut(auth);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadOrCreateProfile(auth.currentUser);
    }
  }, [loadOrCreateProfile]);

  const setProfileLocal = useCallback((next: ProfileRecord) => {
    setProfile(next);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        logOut,
        refreshProfile,
        setProfileLocal,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider.');
  return ctx;
}
