'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Alert, Spinner } from '@/components/ui';
import { AuthCard } from '@/components/AuthCard';
import { useAuth } from '@/lib/auth';

export default function ForgotPasswordPage() {
  const { sendReset, configured } = useAuth();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await sendReset(email);
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reset email');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a secure reset link">
      {sent ? (
        <div className="space-y-4">
          <Alert kind="success">
            If an account exists for <strong>{email}</strong>, a password reset email is on its way. Check your inbox
            (and spam folder).
          </Alert>
          <Link href="/login" className="btn-secondary w-full">
            Back to sign in
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          {!configured && <Alert kind="warning">Firebase authentication is not configured on this deployment.</Alert>}
          {error && <Alert kind="error">{error}</Alert>}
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
          <button type="submit" disabled={busy || !configured} className="btn-primary w-full">
            {busy && <Spinner className="h-4 w-4" />}
            Send reset link
          </button>
          <p className="text-center text-sm text-slate-500">
            Remembered it?{' '}
            <Link href="/login" className="link">
              Sign in
            </Link>
          </p>
        </form>
      )}
    </AuthCard>
  );
}