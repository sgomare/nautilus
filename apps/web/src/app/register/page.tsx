'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Alert, Spinner } from '@/components/ui';
import { AuthCard, AuthDivider, GoogleButton } from '@/components/AuthCard';
import { useAuth } from '@/lib/auth';
import { FIREBASE_SETUP_HINT } from '@/lib/firebase';

export default function RegisterPage() {
  const { signUp, signInWithGoogle, configured } = useAuth();
  const router = useRouter();
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await signUp(email, password, displayName);
      router.push('/dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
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
      setError(err instanceof Error ? err.message : 'Google sign-up failed');
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Create your account" subtitle="Free preliminary assessment — no credit card required">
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
          <label className="label" htmlFor="name">
            Full name
          </label>
          <input
            id="name"
            type="text"
            required
            autoComplete="name"
            className="input"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="email">
            Work email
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
          <label className="label" htmlFor="password">
            Password
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="new-password"
            className="input"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <p className="help">At least 8 characters. A verification email will be sent to your address.</p>
        </div>
        <button type="submit" disabled={busy || !configured} className="btn-primary w-full">
          {busy && <Spinner className="h-4 w-4" />}
          Create account
        </button>
        <p className="text-center text-xs text-slate-500">
          By registering you agree to our{' '}
          <Link href="/privacy" className="link">
            privacy notice &amp; data retention policy
          </Link>
          .
        </p>
      </form>
      <AuthDivider />
      <GoogleButton onClick={() => void onGoogle()} busy={busy} />
      <p className="mt-6 text-center text-sm text-slate-500">
        Already have an account?{' '}
        <Link href="/login" className="link">
          Sign in
        </Link>
      </p>
    </AuthCard>
  );
}