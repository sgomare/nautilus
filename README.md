# Nautilus: AI Architecture & ROI Assessment Platform

Nautilus is a full-stack B2B SaaS MVP that turns uploaded architecture diagrams into assessed, human-reviewed reports. Customers upload a diagram, instantly receive a free AI-generated preliminary assessment, and can upgrade to a paid report - a **$39 Detailed report** (full technical and financial assessment for architects, with a refined Mermaid target-architecture diagram), a **$149 Expert-Reviewed report** (the detailed assessment plus hands-on expert validation), or the flagship **$199 Executive report**: a one-page go/no-go verdict for decision makers, with human expert review included - an experienced architect stands behind the verdict, which is why it is the top tier. Paid reports pass through a human review queue before delivery, and the final PDF is delivered by email with a secure, tokenized download link. All AI output is deliberately concise: executives see a few weight cards and a status, architects get scannable sections with hard word caps.

**Features**

- **Free preliminary AI assessment**: multimodal analysis of the diagram via the Google Gemini REST API, returned instantly.
- **Paid detailed report**: Stripe Checkout for the $39 Detailed / $149 Expert-Reviewed tiers, with webhook-driven state transitions.
- **Human review workflow**: every detailed report goes through an admin/reviewer queue (approve, request changes, resend) before customers see it.
- **PDF delivery**: approved reports are rendered to PDF with PDFKit and emailed via Resend, with a tokenized 72-hour download link.
- **Admin dashboard**: overview metrics, assessment drill-down, review queue, pricing configuration, and user role management.

---

## Architecture overview

```
                 ┌────────────────────────────────────────────────┐
                 │  Next.js 14 frontend (static export)           │
                 │  Firebase Hosting  ·  apps/web/out             │
                 │  Firebase Auth SDK (login) · read-only Firestore│
                 └───────────────┬────────────────────────────────┘
                                 │ HTTPS + Firebase ID token
                                 ▼
                 ┌────────────────────────────────────────────────┐
                 │  Express API (Node.js, independently            │
                 │  deployable)  ·  apps/api                      │
                 │  All business logic, all writes, all secrets   │
                 └──┬────────┬─────────┬─────────┬─────────┬──────┘
                    │        │         │         │         │
                    ▼        ▼         ▼         ▼         ▼
              ┌─────────┐ ┌────────┐ ┌────────┐ ┌────────┐ ┌────────┐
              │Firebase │ │ Gemini │ │Stripe  │ │ Resend │ │ PDFKit │
              │ Auth /  │ │ REST   │ │Checkout│ │ email  │ │ PDF    │
              │Firestore│ │ API    │ │+webhook│ │        │ │render  │
              │/Storage │ │(server │ │        │ │        │ │        │
              │(Admin   │ │ only)  │ │        │ │        │ │        │
              │ SDK)    │ └────────┘ └────────┘ └────────┘ └────────┘
              └─────────┘
```

Key design decisions:

- **All writes go through the backend.** The API uses the Firebase Admin SDK (server-only privileged credentials) for every Firestore mutation, and a pluggable **file-storage driver** for diagrams/PDFs. Clients never get privileged access: in `firebase` mode browsers upload diagrams into their own Storage folder and read report PDFs only via the backend; in `local` mode every file goes through authenticated API endpoints.
- **AI calls are server-only.** The Gemini API key never reaches the client; analysis runs inside the API process.
- **Works on the Firebase Spark plan - no Cloud Functions.** Long-running work (AI analysis, PDF generation, email delivery) runs in-process via a sequential job queue in `apps/api/src/services/jobs.ts`, which serializes jobs to avoid hammering the AI provider.
- **File storage is driver-based (`STORAGE_DRIVER`).** Since February 2026 Cloud Storage for Firebase requires the paid **Blaze** plan, so Nautilus supports two drivers: `firebase` (Cloud Storage for Firebase, default - requires Blaze) and `local` (files on the API host's disk under `LOCAL_UPLOAD_DIR`, served via authenticated endpoints - keeps the whole platform on the free Spark plan). See "Known limitations" for the persistence caveat.

---

## Folder structure

```
nautilus/
├── package.json              # npm workspaces root - dev/build/test/init:db scripts
├── .env.example              # template: backend vars → apps/api/.env, web vars → apps/web/.env.local
├── firebase.json             # Hosting (public: apps/web/out), Firestore rules/indexes, Storage rules
├── firestore.rules           # Security rules: clients read-only; staff-scoped reads
├── firestore.indexes.json    # Composite Firestore indexes
├── storage.rules             # Storage rules: owner-scoped diagram writes; private reports/
├── tsconfig.base.json        # Shared TypeScript configuration
├── .firebaserc               # Firebase project alias
│
├── packages/
│   └── shared/               # @nautilus/shared - code shared by API and web
│       └── src/
│           ├── types.ts      # Domain types (UserRole, AssessmentStatus, PaymentStatus, …)
│           ├── schemas.ts    # Zod request/validation schemas
│           ├── constants.ts  # STATUS_TRANSITIONS state machine, pricing defaults, labels
│           └── ai-types.ts   # Typed shapes for Gemini analysis output
│
└── apps/
    ├── api/                  # @nautilus/api - Express + TypeScript backend
    │   ├── src/
    │   │   ├── index.ts      # Entry point (dist/index.js after build)
    │   │   ├── app.ts        # Express app factory (helmet, cors, routes, error handling)
    │   │   ├── config/       # env.ts - zod-validated env + production safety guards
    │   │   ├── lib/          # firebase.ts - Admin SDK initialization
    │   │   ├── middleware/   # auth.ts (ID token + RBAC), rateLimit.ts, validate.ts
    │   │   ├── routes/       # public, users, assessments, reports, payments, admin
    │   │   ├── services/     # assessments lifecycle, audit log, jobs queue, pdf,
    │   │   │                 # pricing, storage; ai/ (gemini, mock, prompts),
    │   │   │                 # email/ (Resend), payments/ (Stripe)
    │   │   ├── types/        # request-scoped type augmentations
    │   │   └── utils/        # asyncHandler, errors, helpers
    │   ├── scripts/init-db.ts  # Seeds pricing config + admin/reviewer roles
    │   └── tests/            # vitest + supertest suites with in-memory Firebase fakes
    │
    └── web/                  # @nautilus/web - Next.js 14 (App Router, static export)
        ├── next.config.mjs   # output: 'export' → Firebase Hosting (Spark-compatible)
        └── src/
            ├── app/          # Pages: /, /pricing, /login, /register, /forgot-password,
            │                 # /dashboard, /new-assessment, /assessment, /report,
            │                 # /settings, /privacy, /admin, /admin/review
            ├── components/   # UI components
            └── lib/          # Firebase client init, API client
```

---

## The 5 build phases

| Phase | Delivered |
|---|---|
| **1. Foundations** | npm workspaces monorepo (`packages/shared`, `apps/api`, `apps/web`); shared domain types and zod schemas; Firebase project configuration (Auth, Firestore, Storage, Admin SDK); `firestore.rules` / `storage.rules` / composite indexes. Verified by `typecheck` across all workspaces. |
| **2. Backend core** | Auth middleware (Firebase ID token verification) and RBAC (`customer` / `administrator` / `reviewer`); full assessment lifecycle API with a 12-status state machine (`Draft → Submitted → Analyzing → Preliminary Ready → Awaiting Payment → Paid → Generating Detailed Report → Pending Human Review → Changes Requested → Approved → Delivered → Failed`); audit log entry for every status change. |
| **3. AI workflows** | Multimodal analysis returning structured JSON - via the Gemini API or any OpenAI-compatible endpoint (including a local LLM server, `AI_PROVIDER=openai` + `AI_BASE_URL`) - validated against zod schemas before persistence; deterministic mock mode (`AI_MOCK=true`) so the whole pipeline runs without any AI endpoint. |
| **4. Payments + human review** | Stripe Checkout sessions and webhook handling with server-side amount/currency verification and idempotent event processing; admin review queue (approve / request changes / resume / resend); approval triggers PDFKit rendering and Resend email with a tokenized 72-hour download link. |
| **5. Frontend + hardening** | Customer wizard (upload → context → track → report), admin review UI, vitest test suites, global + stricter rate limiting for AI/checkout endpoints, and account deletion with cascade cleanup. |

**Verification:** 47 vitest tests pass, covering auth/RBAC, assessment lifecycle transitions, payment webhook verification and idempotency, report access control, and the approval workflow.

---

## Prerequisites

- **Node.js ≥ 20** (on this machine, Node lives at `~/.tools/node/bin` - make sure it is on your `PATH`).
- A **Firebase project** (Auth + Firestore; Cloud Storage only if `STORAGE_DRIVER=firebase`) - required.
- **Cloud Storage for Firebase**: only needed for the `firebase` storage driver (the default). Note: since **February 2026** this service requires the paid **Blaze** plan (no-cost usage tiers still apply). Setting `STORAGE_DRIVER=local` keeps the platform entirely on the free Spark plan.
- A **Stripe account** - optional in development (`SIMULATE_PAYMENTS=true` covers the paid workflow without keys).
- A **Resend account** - optional in development (email delivery is skipped without `RESEND_API_KEY`).
- An **AI provider** - optional. Either a **Gemini API key** (`AI_PROVIDER=gemini`, the default), any **OpenAI-compatible endpoint** such as a local LLM server (`AI_PROVIDER=openai` plus `AI_BASE_URL=http://host:port/v1`), or `AI_MOCK=true` to run the full pipeline on deterministic fixtures without any endpoint.

---

## Setup instructions

1. **Clone and install**

   ```bash
   git clone <repo-url> && cd nautilus
   npm install
   ```

2. **Configure environment files**

   Copy the root template to the backend:

   ```bash
   cp .env.example apps/api/.env
   ```

   Then create `apps/web/.env.local` with the browser-safe frontend variables (exact names from `.env.example`):

   ```
   NEXT_PUBLIC_API_URL=http://localhost:8080
   NEXT_PUBLIC_FIREBASE_API_KEY=...
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-firebase-project-id.firebaseapp.com
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-firebase-project-id
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your-firebase-project-id.appspot.com
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=...
   NEXT_PUBLIC_FIREBASE_APP_ID=...
   ```

   Fill in `apps/api/.env` (never commit secrets): Firebase service-account credentials (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET`, or `GOOGLE_APPLICATION_CREDENTIALS` locally), `ADMIN_EMAILS` / `REVIEWER_EMAILS`, `GEMINI_API_KEY` (or `AI_MOCK=true`), Stripe keys, `RESEND_API_KEY`, and `CORS_ORIGINS`.

3. **Create the Firebase project**

   In the Firebase console: enable **Email/Password** and **Google** sign-in providers and create a **Firestore** database. A **Cloud Storage** bucket is only needed for `STORAGE_DRIVER=firebase` (which requires the paid Blaze plan since Feb 2026); the `local` driver (`STORAGE_DRIVER=local`) needs no bucket.

4. **Deploy security rules and indexes**

   ```bash
   firebase deploy --only firestore
   # only if using STORAGE_DRIVER=firebase (requires Blaze):
   # firebase deploy --only storage
   ```

5. **Seed the database** (pricing config + staff roles)

   ```bash
   npm run init:db -w @nautilus/api
   ```

   This seeds `config/pricing` with the default tier prices (if unset) and grants the `administrator` / `reviewer` roles to the emails in `ADMIN_EMAILS` / `REVIEWER_EMAILS` (roles are also auto-granted on first API login for accounts that did not exist yet).

6. **Configure the Stripe webhook**

   Point a Stripe webhook endpoint at `POST /api/payments/webhook` on your deployed API (for local testing use the Stripe CLI: `stripe listen --forward-to localhost:8080/api/payments/webhook`), and set `STRIPE_WEBHOOK_SECRET` in `apps/api/.env`.

---

## Local development

Run the two servers in separate terminals:

```bash
npm run dev:api   # Express API with tsx watch on http://localhost:8080
npm run dev:web   # Next.js dev server on http://localhost:3000
```

Two dev-only flags make the whole product flow testable without third-party accounts:

- `AI_MOCK=true` - serves deterministic AI fixtures instead of calling any AI provider.

To run real analysis in dev, set `AI_PROVIDER=openai` with `AI_BASE_URL` pointing at any OpenAI-compatible endpoint (vLLM, Ollama's OpenAI shim, LM Studio, a local LLM server, ...) or `AI_PROVIDER=gemini` with a `GEMINI_API_KEY`. `AI_MODEL` is optional and auto-detected from `GET /models` when empty.
- `SIMULATE_PAYMENTS=true` - serves a "Simulate payment" endpoint so the checkout → report → review workflow runs without Stripe keys.

Both flags are **hard-refused in production**: with `NODE_ENV=production`, `apps/api` exits at startup if either is `true`.

---

## Testing & build

```bash
npm test        # vitest + supertest against the API, using in-memory Firebase fakes
npm run build   # builds shared → api → web (static export to apps/web/out)
```

The test suite (47 tests) covers auth/RBAC middleware, the assessment lifecycle and status state machine, payment webhook signature verification / amount validation / idempotency, report access control, and the approval workflow.

Useful per-workspace commands: `npm run build:shared`, `npm run build:api`, `npm run build:web`, `npm run typecheck`, `npm run lint`.

---

## Deployment

**Web (Firebase Hosting - static export):**

```bash
npm run build:web          # outputs a fully static site to apps/web/out
firebase deploy --only hosting
```

`firebase.json` already points Hosting at `apps/web/out`.

**API (any Node.js host - Render, Railway, Fly.io, or a VM):**

```bash
npm run build -w @nautilus/api
node apps/api/dist/index.js     # entry point per apps/api package.json (main/start)
```

Deploy checklist:

- Set all backend environment variables on the host (Firebase service-account credentials, an AI provider - `GEMINI_API_KEY` or `AI_PROVIDER=openai` + `AI_BASE_URL` - Stripe keys, `RESEND_API_KEY`, etc.). Do **not** set `AI_MOCK` or `SIMULATE_PAYMENTS` - production refuses to start with them.
- Set `CORS_ORIGINS` to your Hosting domain(s) (e.g. `https://your-site.web.app`).
- Set `PUBLIC_APP_URL` to your Hosting domain (used in emails and Stripe redirects).
- Point the Stripe webhook at `POST https://<your-api>/api/payments/webhook` and set `STRIPE_WEBHOOK_SECRET`.

---

## Security model

- **Firebase ID token verification on every API route**: the API verifies the caller's token with the Admin SDK; no trusted identity is ever taken from request bodies.
- **RBAC**: three roles (`customer`, `administrator`, `reviewer`); admin routes require the `administrator` role, review actions allow `reviewer`.
- **Firestore rules: client read-only**: all writes happen through the backend (Admin SDK bypasses rules); browsers read only their own documents, with owner/scoped reads for staff.
- **Private file storage**: report PDFs are never directly readable/writable from the browser. With `STORAGE_DRIVER=firebase`, diagram viewing goes through short-lived signed URLs (10 minutes) issued by the API; with `STORAGE_DRIVER=local`, every file read goes through authenticated API endpoints (owner/staff checks enforced server-side).
- **Server-side payment verification**: webhook handlers re-check amount and currency against the stored order before marking a payment paid.
- **Webhook signature verification**: Stripe events are rejected unless the signature validates against `STRIPE_WEBHOOK_SECRET`.
- **Rate limiting**: global limiter plus stricter limiters for AI analysis and checkout endpoints.
- **Input validation with zod**: every request body/query is validated against shared schemas before processing.
- **Audit log**: every assessment status change writes an audit entry (actor, role, previous/new status, timestamp).
- **Tokenized expiring download links**: delivered PDFs use single-purpose tokens rotated on approval, expiring after `DOWNLOAD_TOKEN_TTL_HOURS` (default 72).
- **Account deletion cascade**: deleting an account removes its user data, assessments, files, and report artifacts.
- **Privacy notice**: a `/privacy` page documents data handling.

---

## Known limitations / Spark-plan notes

- **The job queue is in-process and not restart-safe.** AI analysis, PDF generation, and email delivery run as jobs in the API process's memory. If the API restarts, queued-but-unprocessed jobs are **lost** (the assessment is left in its pre-job status; failed jobs are recorded on the assessment and can be retried where supported). For production scale, move the queue to a durable provider (e.g. a worker process backed by Firestore) without changing the service layer.
- **Single-instance requirement.** Because jobs run in-process, run exactly one API instance (or accept duplicate/lost work with multiple replicas).
- **No email delivery without `RESEND_API_KEY`.** Approval and delivery steps complete, but outbound email is skipped when Resend is not configured.
- **Simulated payments are dev-only.** `SIMULATE_PAYMENTS=true` is rejected at startup in production; real revenue requires Stripe keys and a configured webhook.
- **Cloud Storage for Firebase requires Blaze (since Feb 2026).** The `local` storage driver (`STORAGE_DRIVER=local`) keeps the platform on the free Spark plan, but it stores diagrams/PDFs on the API host's disk under `LOCAL_UPLOAD_DIR`. **On hosted platforms you must attach a persistent volume** (Render/Rail/Fly disks, a VM directory, etc.) - ephemeral containers lose uploads on restart/redeploy. Back up that directory or migrate to the `firebase` driver for multi-instance deployments.
- **Static frontend.** The web app is a static export (no server-side rendering), so page-level personalization is handled client-side via Firebase Auth and API calls.

---

## API reference

All endpoints are served under the `/api` prefix. Authenticated routes require a `Authorization: Bearer <firebase-id-token>` header.

### Public

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | Liveness probe and service metadata. |
| GET | `/api/pricing` | Current tier pricing (public marketing page). |
| GET | `/api/config` | Public app configuration (app URL, `storageDriver`). |
| GET | `/api/public/reports/:id/download` | Download a report PDF via tokenized email link. |

### Users

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/users/me` | Current user's profile and role. |
| PATCH | `/api/users/me` | Update own profile. |
| POST | `/api/users/welcome` | Send the welcome email after registration. |
| DELETE | `/api/users/me` | Delete own account (cascades data cleanup). |

### Assessments

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/assessments` | List the caller's assessments (admins see all). |
| POST | `/api/assessments` | Create a draft assessment. |
| GET | `/api/assessments/:id` | Assessment detail with status and reports. |
| PATCH | `/api/assessments/:id/file` | Attach the architecture diagram file (Firebase-driver flow: client already uploaded to Storage). |
| POST | `/api/assessments/:id/file/upload` | Upload the diagram through the API (raw body; `local` storage driver only). |
| GET | `/api/assessments/:id/file` | Stream the attached diagram (owner/staff; both drivers). |
| PATCH | `/api/assessments/:id/context` | Save questionnaire context answers. |
| POST | `/api/assessments/:id/submit` | Submit for AI analysis. |
| POST | `/api/assessments/:id/analyze/retry` | Retry a failed analysis. |
| GET | `/api/assessments/:id/timeline` | Audit timeline of status changes. |
| DELETE | `/api/assessments/:id` | Delete an assessment and its artifacts. |

### Reports

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/assessments/:id/reports` | List reports for an assessment (owner/scoped access). |
| GET | `/api/reports/:id/pdf` | Stream an accessible report's PDF. |

### Payments

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/assessments/:id/checkout` | Create a Stripe Checkout session for a tier. |
| POST | `/api/payments/webhook` | Stripe webhook receiver (signature-verified, idempotent). |
| POST | `/api/payments/:id/simulate` | Dev-only payment simulation (rejected in production). |
| GET | `/api/payments/mine` | List the caller's payments. |

### Admin

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/admin/overview` | Dashboard metrics. |
| GET | `/api/admin/assessments` | List/filter all assessments. |
| GET | `/api/admin/assessments/:id` | Full assessment detail for review. |
| GET | `/api/admin/assessments/:id/file-url` | Signed URL to view the uploaded diagram (`url: null` with the `local` driver - use `/api/assessments/:id/file`). |
| PATCH | `/api/admin/reports/:id` | Update report content/notes. |
| POST | `/api/admin/reports/:id/approve` | Approve → generate PDF → deliver. |
| POST | `/api/admin/reports/:id/request-changes` | Send report back for changes. |
| POST | `/api/admin/reports/:id/resume` | Move a changes-requested report back into the review queue. |
| POST | `/api/admin/reports/:id/send` | (Re)send the delivery email. |
| GET | `/api/admin/reports/:id/pdf/preview` | Preview the generated PDF. |
| POST | `/api/admin/assessments/:id/regenerate` | Re-run analysis/report generation. |
| GET / PUT | `/api/admin/pricing` | Read/update tier pricing configuration. |
| GET | `/api/admin/users` | List users and roles. |
| PATCH | `/api/admin/users/:uid/role` | Change a user's role. |
