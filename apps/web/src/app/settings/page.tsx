'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Shell } from '@/components/Shell';
import { Alert, Spinner } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { api, ApiError } from '@/lib/api';
import { formatShortDate } from '@/lib/format';

export default function SettingsPage() {
  const { user, profile, loading, logOut, verifyEmail, refreshProfile } = useAuth();
  const router = useRouter();

  const [displayName, setDisplayName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !user) router.replace('/login');
  }, [user, loading, router]);

  useEffect(() => {
    if (profile) setDisplayName(profile.displayName);
  }, [profile]);

  if (loading || !user) {
    return (
      <Shell>
        <div className="container-page py-16">
          <Spinner className="mx-auto" />
        </div>
      </Shell>
    );
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    setProfileError(null);
    try {
      await api.patch('/api/users/me', { displayName: displayName.trim() });
      await refreshProfile();
      setProfileMsg('Profile updated.');
    } catch (err) {
      setProfileError(err instanceof ApiError ? err.message : 'Could not update your profile.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function deleteAccount() {
    if (confirmText !== 'DELETE') return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await api.del('/api/users/me');
      await logOut();
      router.replace('/');
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Account deletion failed. Please contact support.');
      setDeleting(false);
    }
  }

  return (
    <Shell>
      <div className="container-page max-w-2xl py-10">
        <h1 className="text-2xl font-bold text-navy-900">Account settings</h1>

        {/* Profile */}
        <section className="card mt-6 p-6">
          <h2 className="section-title">Profile</h2>
          <form onSubmit={saveProfile} className="mt-4 space-y-4">
            <div>
              <label className="label" htmlFor="displayName">
                Display name
              </label>
              <input
                id="displayName"
                className="input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={120}
              />
            </div>
            <div>
              <span className="label">Email</span>
              <p className="text-sm text-slate-700">{profile?.email ?? user.email}</p>
              {user.emailVerified ? (
                <p className="help text-green-700">✓ Verified</p>
              ) : (
                <button
                  type="button"
                  onClick={() => void verifyEmail()}
                  className="mt-1 text-xs font-medium text-blue-600 hover:underline"
                >
                  Unverified — resend verification email
                </button>
              )}
            </div>
            {profileMsg && <Alert kind="success">{profileMsg}</Alert>}
            {profileError && <Alert kind="error">{profileError}</Alert>}
            <button type="submit" disabled={savingProfile} className="btn-primary">
              {savingProfile && <Spinner className="h-4 w-4" />}
              Save profile
            </button>
          </form>
          {profile && (
            <p className="mt-4 text-xs text-slate-500">
              Role: <span className="badge bg-slate-100 text-slate-600">{profile.role}</span> · Member since{' '}
              {formatShortDate(profile.createdAt)}
            </p>
          )}
        </section>

        {/* Privacy */}
        <section className="card mt-6 p-6">
          <h2 className="section-title">Privacy &amp; data</h2>
          <p className="mt-2 text-sm text-slate-600">
            Your architecture diagrams and reports are stored privately and are only used to produce your assessments.
            They are never used for model training. Read the full{' '}
            <Link href="/privacy" className="link">
              privacy notice
            </Link>
            .
          </p>
        </section>

        {/* Danger zone */}
        <section className="card mt-6 border-red-200 p-6">
          <h2 className="section-title text-red-700">Danger zone</h2>
          <p className="mt-2 text-sm text-slate-600">
            Deleting your account permanently removes your profile, assessments, diagrams, reports and payments records.
            This cannot be undone.
          </p>
          {deleteError && (
            <div className="mt-3">
              <Alert kind="error">{deleteError}</Alert>
            </div>
          )}
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label className="label" htmlFor="confirm">
                Type <strong>DELETE</strong> to confirm
              </label>
              <input
                id="confirm"
                className="input"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                autoComplete="off"
              />
            </div>
            <button onClick={() => void deleteAccount()} disabled={deleting || confirmText !== 'DELETE'} className="btn-danger">
              {deleting && <Spinner className="h-4 w-4" />}
              Delete my account
            </button>
          </div>
        </section>
      </div>
    </Shell>
  );
}