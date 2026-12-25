'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { useAuth, useIsStaff } from '@/lib/auth';

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy-900 text-lg text-white">
        🐚
      </span>
      <span className="text-lg font-bold tracking-tight text-navy-900">Nautilus</span>
    </Link>
  );
}

export function Shell({ children, bare = false }: { children: ReactNode; bare?: boolean }) {
  const { user, profile, loading, logOut } = useAuth();
  const isStaff = useIsStaff();
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const navLink = (href: string, label: string) => (
    <Link
      href={href}
      className={`rounded-md px-3 py-2 text-sm font-medium transition ${
        pathname?.startsWith(href) && href !== '/'
          ? 'bg-navy-50 text-navy-900'
          : 'text-slate-600 hover:bg-slate-100 hover:text-navy-900'
      }`}
    >
      {label}
    </Link>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="container-page flex h-16 items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            <Logo />
            {!bare && (
              <nav className="hidden items-center gap-1 md:flex">
                {user && navLink('/dashboard', 'Dashboard')}
                {navLink('/pricing', 'Pricing')}
                {isStaff && navLink('/admin', 'Admin')}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-3">
            {loading ? (
              <div className="h-8 w-24 animate-pulse rounded-md bg-slate-100" />
            ) : user ? (
              <div className="relative">
                <button
                  onClick={() => setMenuOpen((v) => !v)}
                  className="flex items-center gap-2 rounded-full border border-slate-200 bg-white py-1.5 pl-2 pr-3 text-sm hover:bg-slate-50"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-navy-900 text-xs font-bold text-white">
                    {(profile?.displayName ?? user.email ?? '?').charAt(0).toUpperCase()}
                  </span>
                  <span className="hidden max-w-[140px] truncate font-medium text-slate-700 sm:block">
                    {profile?.displayName ?? user.email}
                  </span>
                  {profile?.role && profile.role !== 'customer' && (
                    <span className="badge bg-navy-50 text-navy-700">{profile.role}</span>
                  )}
                </button>
                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-xl border border-slate-200 bg-white py-2 shadow-card-lg">
                    <div className="border-b border-slate-100 px-4 py-2">
                      <p className="truncate text-sm font-medium text-slate-800">{profile?.displayName ?? 'User'}</p>
                      <p className="truncate text-xs text-slate-500">{user.email}</p>
                    </div>
                    <Link href="/dashboard" className="block px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      Dashboard
                    </Link>
                    <Link href="/settings" className="block px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                      Account settings
                    </Link>
                    {isStaff && (
                      <Link href="/admin" className="block px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                        Admin dashboard
                      </Link>
                    )}
                    <button
                      onClick={() => void logOut()}
                      className="block w-full px-4 py-2 text-left text-sm text-red-600 hover:bg-red-50"
                    >
                      Sign out
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <Link href="/login" className="btn-secondary btn-sm">
                  Sign in
                </Link>
                <Link href="/register" className="btn-primary btn-sm">
                  Get started
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="container-page flex flex-col items-center justify-between gap-4 py-8 sm:flex-row">
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <span className="flex h-6 w-6 items-center justify-center rounded bg-navy-900 text-xs text-white">🐚</span>
            <span>© {new Date().getFullYear()} Nautilus — AI Architecture &amp; ROI Assessment</span>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <Link href="/pricing" className="text-slate-500 hover:text-navy-900">
              Pricing
            </Link>
            <Link href="/privacy" className="text-slate-500 hover:text-navy-900">
              Privacy &amp; data retention
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}