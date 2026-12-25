'use client';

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
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import type { UserProfile, UserRole } from '@nautilus/shared';
import { firebaseAuth, isFirebaseConfigured, FIREBASE_SETUP_HINT } from './firebase';
import { api } from './api';

interface AuthContextValue {
  /** Firebase auth user (null when signed out). */
  user: User | null;
  /** Server-side profile including role (null until loaded). */
  profile: UserProfile | null;
  loading: boolean;
  configured: boolean;
  signUp: (email: string, password: string, displayName: string) => Promise<User>;
  signIn: (email: string, password: string) => Promise<User>;
  signInWithGoogle: () => Promise<User>;
  logOut: () => Promise<void>;
  verifyEmail: () => Promise<void>;
  sendReset: (email: string) => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async () => {
    if (!firebaseAuth?.currentUser) {
      setProfile(null);
      return;
    }
    try {
      const data = await api.get<{ user: UserProfile }>('/api/users/me');
      setProfile(data.user);
    } catch {
      setProfile(null);
    }
  }, []);

  useEffect(() => {
    if (!firebaseAuth) {
      setLoading(false);
      return;
    }
    const unsubscribe = onAuthStateChanged(firebaseAuth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        try {
          const data = await api.get<{ user: UserProfile }>('/api/users/me');
          setProfile(data.user);
        } catch {
          setProfile(null);
        }
      } else {
        setProfile(null);
      }
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  const requireAuth = () => {
    if (!firebaseAuth) throw new Error(FIREBASE_SETUP_HINT);
    return firebaseAuth;
  };

  const signUp = useCallback(async (email: string, password: string, displayName: string) => {
    const auth = requireAuth();
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    if (displayName) {
      await updateProfile(cred.user, { displayName });
    }
    // Firebase sends the verification email natively.
    await sendEmailVerification(cred.user).catch(() => undefined);
    // Trigger the backend welcome email (best effort).
    api.post('/api/users/welcome').catch(() => undefined);
    return cred.user;
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const auth = requireAuth();
    const cred = await signInWithEmailAndPassword(auth, email, password);
    return cred.user;
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const auth = requireAuth();
    const provider = new GoogleAuthProvider();
    const cred = await signInWithPopup(auth, provider);
    api.post('/api/users/welcome').catch(() => undefined);
    return cred.user;
  }, []);

  const logOut = useCallback(async () => {
    if (!firebaseAuth) return;
    await signOut(firebaseAuth);
    setProfile(null);
  }, []);

  const verifyEmail = useCallback(async () => {
    const auth = requireAuth();
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      await sendEmailVerification(auth.currentUser);
    }
  }, []);

  const sendReset = useCallback(async (email: string) => {
    const auth = requireAuth();
    await sendPasswordResetEmail(auth, email);
  }, []);

  const value: AuthContextValue = {
    user,
    profile,
    loading,
    // Env-based signal, not Boolean(firebaseAuth): firebaseAuth is only
    // initialized in the browser, so the auth-object check would render
    // "not configured" during SSR (and hydrate-mismatch). The env check is
    // identical server and client; on the client, configured=true implies
    // firebaseAuth is set (module init in lib/firebase.ts).
    configured: isFirebaseConfigured,
    signUp,
    signIn,
    signInWithGoogle,
    logOut,
    verifyEmail,
    sendReset,
    refreshProfile: loadProfile,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

export function useIsStaff(): boolean {
  const { profile } = useAuth();
  const role: UserRole | undefined = profile?.role;
  return role === 'administrator' || role === 'reviewer';
}