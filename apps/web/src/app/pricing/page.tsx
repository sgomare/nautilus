'use client';

import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { PricingCards } from '@/components/PricingCards';
import { useAuth } from '@/lib/auth';

const FAQ = [
  {
    q: 'What is included in the free preliminary assessment?',
    a: 'An AI-powered reading of your architecture diagram: architecture summary, technical feasibility rating, ROI potential, top risks and three concrete improvement opportunities. No payment required.',
  },
  {
    q: 'What happens after I buy the detailed report?',
    a: 'Our AI generates a full technical & financial assessment (component analysis, target architecture, cost estimates, ROI scenarios, roadmap), and then a human expert reviews and edits it. You receive the final PDF by email only after approval.',
  },
  {
    q: 'Why does a human review the report?',
    a: 'So you never receive unreviewed AI output. A reviewer validates the findings against your diagram, tightens the language and checks that financial figures are clearly labeled as estimates or verified inputs.',
  },
  {
    q: 'Do you invent financial figures?',
    a: 'No. If your diagram and context don\'t contain enough data for a cost or ROI estimate, the report says so explicitly. Only figures you provide are marked as verified inputs.',
  },
  {
    q: 'How long is my data retained?',
    a: 'Diagrams and reports are stored privately in your account. You can delete your account and all associated data at any time from Account Settings. See the privacy notice for details.',
  },
  {
    q: 'Which payment methods do you support?',
    a: 'Checkout is handled securely by Stripe (cards and other local payment methods depending on your region).',
  },
];

export default function PricingPage() {
  const { user } = useAuth();
  const ctaHref = user ? '/new-assessment' : '/register';

  return (
    <Shell>
      {/* Hero + pricing cards fill exactly the first screen (100vh minus the
          sticky h-16 nav), so the FAQ always starts below the fold regardless
          of viewport width/height. On short viewports the block simply grows
          and the page scrolls a little. */}
      <div className="flex min-h-[calc(100vh-4rem)] flex-col">
        <section className="bg-gradient-to-b from-navy-950 to-navy-900 py-5 text-center text-white sm:py-10">
          <div className="container-page">
            <h1 className="text-3xl font-bold sm:text-4xl">Simple, transparent pricing</h1>
            <p className="mx-auto mt-2 max-w-2xl text-navy-100">
              Start with a free AI assessment. Upgrade only if it convinces you - and every paid report is validated by
              a human expert before delivery.
            </p>
          </div>
        </section>

        <section className="flex flex-1 items-center py-4 sm:py-8">
          <div className="container-page w-full">
            <PricingCards ctaHref={ctaHref} />
          </div>
        </section>
      </div>

      <section className="bg-white py-16">
        <div className="container-page max-w-3xl">
          <h2 className="text-center text-2xl font-bold text-navy-900">Frequently asked questions</h2>
          <div className="mt-8 space-y-4">
            {FAQ.map((item) => (
              <details key={item.q} className="card p-5">
                <summary className="cursor-pointer text-sm font-semibold text-navy-900">{item.q}</summary>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">{item.a}</p>
              </details>
            ))}
          </div>
          <div className="mt-10 text-center">
            <Link href={ctaHref} className="btn-primary px-8 py-3">
              Analyze My Architecture
            </Link>
          </div>
        </div>
      </section>
    </Shell>
  );
}