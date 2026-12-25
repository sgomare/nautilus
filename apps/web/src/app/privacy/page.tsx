import Link from 'next/link';
import { Shell } from '@/components/Shell';

export default function PrivacyPage() {
  return (
    <Shell>
      <div className="container-page max-w-3xl py-12">
        <h1 className="text-3xl font-bold text-navy-900">Privacy &amp; data retention</h1>
        <p className="mt-2 text-sm text-slate-500">Last updated: December 2026</p>

        <div className="prose mt-8 space-y-8 text-sm leading-relaxed text-slate-700">
          <section>
            <h2 className="text-lg font-bold text-navy-900">What we collect</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>Account information: email address, display name, and authentication data managed by Firebase Authentication.</li>
              <li>Submissions: the architecture diagrams you upload (PNG/JPG/PDF) and the business context you provide.</li>
              <li>Generated reports: preliminary and detailed assessment outputs produced from your submissions.</li>
              <li>Payment records: transaction identifiers and amounts via Stripe. We never see or store your card details.</li>
            </ul>
          </section>

          <section>
            <h2 className="text-lg font-bold text-navy-900">How we use it</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5">
              <li>To run the AI analyses you request and produce your reports.</li>
              <li>To route paid reports through human review before delivery.</li>
              <li>To send transactional emails (confirmation, review notifications, delivery links).</li>
            </ul>
            <p className="mt-2">
              <strong>Your diagrams and reports are never used to train AI models</strong>, and they are not shared with
              third parties except as required to provide the service (Firebase for storage/auth, Stripe for payments,
              Google Gemini for AI analysis, Resend for email delivery).
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-navy-900">Storage &amp; access</h2>
            <p className="mt-2">
              Diagrams are stored in private cloud storage, accessible only to you and to Nautilus staff performing
              human review of your paid report. Report delivery links are tokenized and expire automatically (default 72
              hours). All access is authenticated and logged in an audit trail.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-navy-900">Retention &amp; deletion</h2>
            <p className="mt-2">
              Data is retained while your account is active. You can delete your account at any time from{' '}
              <Link href="/settings" className="link">
                Account settings
              </Link>
              , which permanently removes your profile, assessments, diagrams, reports, and payment records. Payment
              records required for accounting/tax compliance may be retained in anonymized or aggregated form where
              legally required.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-bold text-navy-900">Contact</h2>
            <p className="mt-2">
              Questions about this notice or your data? Contact us through the email address on your account
              confirmation messages.
            </p>
          </section>
        </div>
      </div>
    </Shell>
  );
}