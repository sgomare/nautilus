'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { uploadBytesResumable, ref as storageRef } from 'firebase/storage';
import { CLOUD_PROVIDERS, INDUSTRIES, type Assessment, type CloudProvider } from '@nautilus/shared';
import { Shell } from '@/components/Shell';
import { Alert, Spinner } from '@/components/ui';
import { FileDropzone } from '@/components/FileDropzone';
import { useAuth } from '@/lib/auth';
import { firebaseStorage, FIREBASE_SETUP_HINT } from '@/lib/firebase';
import { api, ApiError } from '@/lib/api';
import { getAppConfig } from '@/lib/config';
import { formatBytes } from '@/lib/format';

type Step = 1 | 2 | 3 | 4;

interface ContextForm {
  companyName: string;
  industry: string;
  businessObjective: string;
  architectureDescription: string;
  cloudProvider: CloudProvider | '';
  infrastructureCost: string;
  expectedWorkload: string;
  challenges: string;
  expectedOutcomes: string;
}

const EMPTY_CONTEXT: ContextForm = {
  companyName: '',
  industry: '',
  businessObjective: '',
  architectureDescription: '',
  cloudProvider: '',
  infrastructureCost: '',
  expectedWorkload: '',
  challenges: '',
  expectedOutcomes: '',
};

const STEP_LABELS: Record<Step, string> = {
  1: 'Upload diagram',
  2: 'Business context',
  3: 'Review',
  4: 'Submit',
};

export default function NewAssessmentPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  const [step, setStep] = useState<Step>(1);
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [context, setContext] = useState<ContextForm>(EMPTY_CONTEXT);
  const [assessmentId, setAssessmentId] = useState<string | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (loading) return null;
  if (!user) {
    if (typeof window !== 'undefined') router.replace('/login');
    return null;
  }
  // Captured at component scope so closures see a non-null user.
  const uid = user.uid;

  function setField<K extends keyof ContextForm>(key: K, value: ContextForm[K]) {
    setContext((c) => ({ ...c, [key]: value }));
  }

  /** Step 1 → 2: create the draft assessment and upload the diagram. */
  async function createAndUpload() {
    if (!title.trim()) {
      setError('Please give your assessment a name.');
      return;
    }
    if (!file) {
      setError('Please upload your architecture diagram.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Ask the API which storage driver it uses. On failure this falls back
      // to 'firebase' so behaviour degrades to the existing flow.
      const { storageDriver } = await getAppConfig();

      const created = await api.post<{ assessment: Assessment }>('/api/assessments', { title: title.trim() });
      const id = created.assessment.id;
      setAssessmentId(id);

      if (storageDriver === 'local') {
        // Local driver: POST the raw bytes to the API, which validates,
        // stores and attaches the file in one step. Raw fetch has no upload
        // progress events - the button's "Uploading…" state covers the UX.
        const uploaded = await api.uploadRaw<{ assessment: Assessment }>(`/api/assessments/${id}/file/upload`, file);
        setAssessment(uploaded.assessment);
      } else {
        if (!firebaseStorage) {
          setError(FIREBASE_SETUP_HINT);
          return;
        }
        // Firebase driver: upload directly to Firebase Storage (private
        // folder for this user), then tell the backend to verify & attach it.
        const ext = file.name.split('.').pop()?.toLowerCase() ?? 'png';
        const path = `assessments/${uid}/${id}/diagram_${Date.now()}.${ext}`;
        const task = uploadBytesResumable(storageRef(firebaseStorage, path), file, {
          contentType: file.type,
          customMetadata: { originalName: file.name },
        });

        await new Promise<void>((resolve, reject) => {
          task.on(
            'state_changed',
            (snap) => setUploadProgress((snap.bytesTransferred / snap.totalBytes) * 100),
            (err) => reject(err),
            () => resolve()
          );
        });

        const attached = await api.patch<{ assessment: Assessment }>(`/api/assessments/${id}/file`, {
          path,
          fileName: file.name,
          originalName: file.name,
          contentType: file.type,
          sizeBytes: file.size,
        });
        setAssessment(attached.assessment);
      }

      setUploadProgress(null);
      setStep(2);
    } catch (e) {
      setUploadProgress(null);
      setError(e instanceof ApiError ? e.message : 'Upload failed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  /** Step 2 → 3: persist business context. */
  async function saveContext() {
    if (!assessmentId) return;
    if (!context.industry) {
      setError('Please select your industry (required).');
      return;
    }
    if (!context.businessObjective.trim()) {
      setError('Please describe your business objective (required).');
      return;
    }
    if (!context.cloudProvider) {
      setError('Please select your cloud provider (required).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        companyName: context.companyName.trim() || undefined,
        industry: context.industry,
        businessObjective: context.businessObjective.trim(),
        architectureDescription: context.architectureDescription.trim() || undefined,
        cloudProvider: context.cloudProvider,
        infrastructureCost: context.infrastructureCost.trim() ? Number(context.infrastructureCost) : null,
        expectedWorkload: context.expectedWorkload.trim() || undefined,
        challenges: context.challenges.trim() || undefined,
        expectedOutcomes: context.expectedOutcomes.trim() || undefined,
      };
      const updated = await api.patch<{ assessment: Assessment }>(`/api/assessments/${assessmentId}/context`, payload);
      setAssessment(updated.assessment);
      setStep(3);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save your context.');
    } finally {
      setBusy(false);
    }
  }

  /** Step 4: submit for AI analysis. */
  async function submit() {
    if (!assessmentId) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/assessments/${assessmentId}/submit`);
      router.push(`/assessment?id=${assessmentId}&submitted=1`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Submission failed. Please try again.');
      setBusy(false);
    }
  }

  const canContinueStep2 = context.industry && context.businessObjective.trim() && context.cloudProvider;

  return (
    <Shell>
      <div className="container-page max-w-3xl py-10">
        <h1 className="text-2xl font-bold text-navy-900">New assessment</h1>
        <p className="mt-1 text-sm text-slate-500">
          Upload your architecture diagram and tell us about your goals. The preliminary analysis is free.
        </p>

        {/* Step indicator */}
        <ol className="mt-8 flex items-center gap-2">
          {([1, 2, 3, 4] as Step[]).map((s, i) => (
            <li key={s} className="flex flex-1 items-center gap-2">
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
                  s < step ? 'bg-green-600 text-white' : s === step ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-500'
                }`}
              >
                {s < step ? '✓' : s}
              </span>
              <span className={`hidden text-xs font-medium sm:block ${s === step ? 'text-navy-900' : 'text-slate-500'}`}>
                {STEP_LABELS[s]}
              </span>
              {i < 3 && <span className={`h-px flex-1 ${s < step ? 'bg-green-500' : 'bg-slate-200'}`} />}
            </li>
          ))}
        </ol>

        {error && (
          <div className="mt-6">
            <Alert kind="error">{error}</Alert>
          </div>
        )}

        <div className="card mt-6 p-6">
          {/* ---------------- STEP 1: UPLOAD ---------------- */}
          {step === 1 && (
            <div className="space-y-5">
              <div>
                <h2 className="section-title">Step 1 - Upload your architecture diagram</h2>
                <p className="mt-1 text-sm text-slate-500">
                  PNG, JPG/JPEG or PDF up to {formatBytes(20 * 1024 * 1024)}. Your diagram is stored privately and never
                  used for model training.
                </p>
              </div>
              <div>
                <label className="label" htmlFor="title">
                  Assessment name *
                </label>
                <input
                  id="title"
                  className="input"
                  placeholder="e.g. E-commerce platform AI readiness"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={200}
                />
              </div>
              <FileDropzone
                onFile={setFile}
                disabled={busy}
                progress={uploadProgress}
                error={null}
              />
              {file && uploadProgress == null && !busy && (
                <p className="text-sm text-slate-600">
                  Selected: <strong>{file.name}</strong> ({formatBytes(file.size)})
                </p>
              )}
              <div className="flex justify-between">
                <Link href="/dashboard" className="btn-secondary">
                  Cancel
                </Link>
                <button onClick={() => void createAndUpload()} disabled={busy || !file || !title.trim()} className="btn-primary">
                  {busy && <Spinner className="h-4 w-4" />}
                  {busy ? 'Uploading…' : 'Continue'}
                </button>
              </div>
            </div>
          )}

          {/* ---------------- STEP 2: BUSINESS CONTEXT ---------------- */}
          {step === 2 && (
            <div className="space-y-5">
              <div>
                <h2 className="section-title">Step 2 - Business context</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Fields marked * are required. Everything else can be skipped - the more context you share, the more
                  accurate the assessment.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="name2">
                    Assessment name *
                  </label>
                  <input id="name2" className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
                </div>
                <div>
                  <label className="label" htmlFor="company">
                    Company name <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input id="company" className="input" value={context.companyName} onChange={(e) => setField('companyName', e.target.value)} maxLength={200} />
                </div>
                <div>
                  <label className="label" htmlFor="industry">
                    Industry *
                  </label>
                  <select id="industry" className="input" value={context.industry} onChange={(e) => setField('industry', e.target.value)}>
                    <option value="">Select an industry…</option>
                    {INDUSTRIES.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="cloud">
                    Cloud provider *
                  </label>
                  <select id="cloud" className="input" value={context.cloudProvider} onChange={(e) => setField('cloudProvider', e.target.value as CloudProvider)}>
                    <option value="">Select a provider…</option>
                    {CLOUD_PROVIDERS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="label" htmlFor="objective">
                  Business objective *
                </label>
                <textarea
                  id="objective"
                  className="input min-h-[90px]"
                  placeholder="What do you want to achieve with AI? e.g. 'Automate document processing to cut manual review time by 40%.'"
                  value={context.businessObjective}
                  onChange={(e) => setField('businessObjective', e.target.value)}
                  maxLength={4000}
                />
              </div>

              <div>
                <label className="label" htmlFor="archdesc">
                  Current architecture description <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  id="archdesc"
                  className="input min-h-[90px]"
                  placeholder="Any context the diagram doesn't show: teams, constraints, legacy systems…"
                  value={context.architectureDescription}
                  onChange={(e) => setField('architectureDescription', e.target.value)}
                  maxLength={8000}
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="cost">
                    Current monthly infrastructure cost, USD <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="cost"
                    type="number"
                    min={0}
                    className="input"
                    placeholder="e.g. 4200"
                    value={context.infrastructureCost}
                    onChange={(e) => setField('infrastructureCost', e.target.value)}
                  />
                  <p className="help">Shared costs are treated as verified inputs for ROI math. Never share what you&apos;d rather keep private.</p>
                </div>
                <div>
                  <label className="label" htmlFor="workload">
                    Expected monthly workload / users <span className="font-normal text-slate-400">(optional)</span>
                  </label>
                  <input
                    id="workload"
                    className="input"
                    placeholder="e.g. ~50k requests/month, 12k documents"
                    value={context.expectedWorkload}
                    onChange={(e) => setField('expectedWorkload', e.target.value)}
                    maxLength={500}
                  />
                </div>
              </div>

              <div>
                <label className="label" htmlFor="challenges">
                  Main technical challenges <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  id="challenges"
                  className="input min-h-[70px]"
                  placeholder="e.g. scaling pain, latency, compliance requirements…"
                  value={context.challenges}
                  onChange={(e) => setField('challenges', e.target.value)}
                  maxLength={4000}
                />
              </div>

              <div>
                <label className="label" htmlFor="outcomes">
                  Expected business outcomes <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  id="outcomes"
                  className="input min-h-[70px]"
                  placeholder="e.g. reduce processing cost per document, faster time-to-market…"
                  value={context.expectedOutcomes}
                  onChange={(e) => setField('expectedOutcomes', e.target.value)}
                  maxLength={4000}
                />
              </div>

              <div className="flex justify-between">
                <button onClick={() => setStep(1)} disabled={busy} className="btn-secondary">
                  Back
                </button>
                <button onClick={() => void saveContext()} disabled={busy || !canContinueStep2} className="btn-primary">
                  {busy && <Spinner className="h-4 w-4" />}
                  Continue
                </button>
              </div>
            </div>
          )}

          {/* ---------------- STEP 3: REVIEW ---------------- */}
          {step === 3 && (
            <div className="space-y-5">
              <div>
                <h2 className="section-title">Step 3 - Review your submission</h2>
                <p className="mt-1 text-sm text-slate-500">Check everything looks right before continuing.</p>
              </div>

              <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {[
                  ['Assessment name', title],
                  ['Diagram', file ? `${file.name} (${formatBytes(file.size)})` : '-'],
                  ['Company', context.companyName || '-'],
                  ['Industry', context.industry],
                  ['Cloud provider', context.cloudProvider],
                  ['Business objective', context.businessObjective],
                  ['Architecture description', context.architectureDescription || '-'],
                  ['Infrastructure cost (monthly)', context.infrastructureCost ? `$${Number(context.infrastructureCost).toLocaleString()}` : 'Not provided'],
                  ['Workload / users', context.expectedWorkload || 'Not provided'],
                  ['Challenges', context.challenges || '-'],
                  ['Expected outcomes', context.expectedOutcomes || '-'],
                ].map(([label, value]) => (
                  <div key={label as string} className="grid gap-1 px-4 py-3 sm:grid-cols-3">
                    <dt className="text-sm font-medium text-slate-500">{label}</dt>
                    <dd className="text-sm text-slate-800 sm:col-span-2 whitespace-pre-wrap">{value || '-'}</dd>
                  </div>
                ))}
              </dl>

              <div className="flex justify-between">
                <button onClick={() => setStep(2)} disabled={busy} className="btn-secondary">
                  Back
                </button>
                <button onClick={() => setStep(4)} className="btn-primary">
                  Continue
                </button>
              </div>
            </div>
          )}

          {/* ---------------- STEP 4: SUBMIT ---------------- */}
          {step === 4 && (
            <div className="space-y-5">
              <div>
                <h2 className="section-title">Step 4 - Submit for AI analysis</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Our AI engine will analyze your diagram and business context. This usually takes under two minutes.
                  You&apos;ll get a free preliminary assessment: architecture summary, feasibility rating, ROI
                  potential, top risks and improvement opportunities.
                </p>
              </div>
              <Alert kind="info">
                By submitting you confirm you have the right to share this architecture diagram. Uploaded diagrams are
                stored privately, used only for your assessment, and never used for model training. See our{' '}
                <Link href="/privacy" className="link">
                  privacy notice
                </Link>
                .
              </Alert>
              <div className="flex justify-between">
                <button onClick={() => setStep(3)} disabled={busy} className="btn-secondary">
                  Back
                </button>
                <button onClick={() => void submit()} disabled={busy} className="btn-primary px-6">
                  {busy && <Spinner className="h-4 w-4" />}
                  {busy ? 'Submitting…' : 'Submit for AI analysis'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </Shell>
  );
}