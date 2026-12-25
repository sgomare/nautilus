'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Shell } from '@/components/Shell';
import { PricingCards } from '@/components/PricingCards';
import { useAuth } from '@/lib/auth';

const STEPS = [
  {
    title: 'Upload your architecture',
    body: 'Attach your existing AI or cloud architecture diagram (PNG, JPG or PDF) and describe your business context in a guided wizard.',
  },
  {
    title: 'Get AI-powered analysis',
    body: 'Our Gemini-powered engine interprets the diagram and your goals to produce a preliminary feasibility and ROI assessment — free.',
  },
  {
    title: 'Decide with confidence',
    body: 'Upgrade to the detailed report for cost estimates, ROI scenarios and a roadmap — reviewed by a human expert before delivery.',
  },
];

const FEATURES = [
  {
    icon: '📐',
    title: 'Technical feasibility',
    body: 'Understand whether your current architecture can realistically support your AI ambitions.',
  },
  {
    icon: '💡',
    title: 'AI adoption opportunities',
    body: 'Concrete places where AI could create value in your stack, with feasibility and complexity ratings.',
  },
  {
    icon: '🧩',
    title: 'Gaps & bottlenecks',
    body: 'Identify weaknesses — resiliency, observability, security posture — before they become expensive.',
  },
  {
    icon: '📊',
    title: 'Infrastructure optimization',
    body: 'See where spend can be reduced and where investment pays for itself.',
  },
  {
    icon: '💰',
    title: 'Estimated implementation costs',
    body: 'Transparent cost ranges with clearly stated assumptions — never invented numbers.',
  },
  {
    icon: '🎯',
    title: 'Business value & ROI',
    body: 'Conservative, moderate and optimistic ROI scenarios with estimated payback periods.',
  },
];

export default function LandingPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.replace('/dashboard');
  }, [user, loading, router]);

  return (
    <Shell>
      {/* Hero */}
      <section className="bg-gradient-to-b from-navy-950 to-navy-900 text-white">
        <div className="container-page flex flex-col items-center gap-6 py-24 text-center">
          <span className="badge bg-white/10 text-navy-100">AI Architecture &amp; ROI Assessment Platform</span>
          <h1 className="max-w-3xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
            Know If Your AI Architecture Makes Business Sense.
          </h1>
          <p className="max-w-2xl text-lg text-navy-100">
            Upload your architecture diagram. Get an AI-powered technical feasibility assessment and understand the
            potential business value before investing in implementation.
          </p>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-4">
            <Link href="/register" className="btn-primary px-6 py-3 text-base">
              Analyze My Architecture
            </Link>
            <a
              href="#how-it-works"
              className="inline-flex items-center justify-center rounded-lg border border-white/30 px-6 py-3 text-base font-semibold text-white transition hover:bg-white/10"
            >
              See How It Works
            </a>
          </div>
          <p className="text-xs text-navy-200">Free preliminary assessment · No credit card required</p>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="container-page py-20">
        <h2 className="text-center text-3xl font-bold text-navy-900">How it works</h2>
        <div className="mt-12 grid gap-6 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <div key={step.title} className="card p-6">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-lg font-bold text-white">
                {i + 1}
              </span>
              <h3 className="mt-4 text-base font-bold text-navy-900">{step.title}</h3>
              <p className="mt-2 text-sm text-slate-600">{step.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Features */}
      <section className="bg-white py-20">
        <div className="container-page">
          <h2 className="text-center text-3xl font-bold text-navy-900">What the assessment covers</h2>
          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <div key={f.title} className="rounded-xl border border-slate-200 p-6">
                <div className="text-2xl">{f.icon}</div>
                <h3 className="mt-3 text-base font-bold text-navy-900">{f.title}</h3>
                <p className="mt-2 text-sm text-slate-600">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Trust / honesty note */}
      <section className="container-page py-20">
        <div className="card mx-auto max-w-3xl p-8 text-center">
          <h2 className="text-2xl font-bold text-navy-900">Honest analysis, not hype</h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Nautilus distinguishes between what is visible in your diagram and what is assumed. It never invents
            business costs or financial figures, flags insufficient information instead of manufacturing estimates,
            and every paid report is validated by a human expert before delivery. Your architecture diagrams are
            stored privately and never used for model training.
          </p>
        </div>
      </section>

      {/* Pricing teaser */}
      <section className="bg-white py-20">
        <div className="container-page">
          <h2 className="text-center text-3xl font-bold text-navy-900">Simple, transparent pricing</h2>
          <p className="mt-2 text-center text-sm text-slate-500">
            Start free. Upgrade only if the preliminary assessment convinces you.
          </p>
          <div className="mt-12">
            <PricingCards ctaHref="/register" />
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="container-page py-20 text-center">
        <h2 className="text-3xl font-bold text-navy-900">Ready to assess your architecture?</h2>
        <Link href="/register" className="btn-primary mt-6 px-8 py-3 text-base">
          Analyze My Architecture
        </Link>
      </section>
    </Shell>
  );
}