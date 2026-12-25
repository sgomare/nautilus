'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Spinner } from '@/components/ui';
import { AuthCard, AuthDivider, GoogleButton } from '@/components/AuthCard';
import { useAuth } from '@/lib/auth';
import { FIREBASE_SETUP_HINT } from '@/lib/firebase';

export default function LoginPage() {
  const { signIn, signInWithGoogle, configured } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email, password);
      router.push('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
      setBusy(false);
    }
  }

  async function onGoogle() {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
      router.push('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed');
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Welcome back" subtitle="Sign in to your Nautilus account">
      {!configured && (
        <div className="mb-4">
          <Alert kind="warning">{FIREBASE_SETUP_HINT}</Alert>
        </div>
      )}
      {error && (
        <div className="mb-4">
          <Alert kind="error">{error}</Alert>
        </div>
      )}
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            className="input"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label className="label" htmlFor="password">
              Password
            </label>
            <Link href="/forgot-password" className="text-xs font-medium text-blue-600 hover:underline">
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button type="submit" disabled={busy || !configured} className="btn-primary w-full">
          {busy && <Spinner className="h-4 w-4" />}
          Sign in
        </button>
      </form>
      <AuthDivider />
      <GoogleButton onClick={() => void onGoogle()} busy={busy} />
      <p className="mt-6 text-center text-sm text-slate-500">
        No account yet?{' '}
        <Link href="/register" className="link">
          Create one
        </Link>
      </p>
    </AuthCard>
  );
}