# EduVistar (EduVista Africa) — Tutoring Marketplace

EduVistar connects parents with **verified** Nigerian tutors for 1-to-1 lessons:
parents discover teachers, watch a ~1-minute teaching intro video, book sessions
paid into **escrow** (released to the teacher after the lesson), and follow every
lesson through the **Communication Book**. Teachers are graded transparently —
**Grade A (Elite Verified)**, **Grade B (Verified Professional)** or
**Freemium (Provisional)** — with the criteria behind every grade shown openly to
parents, teachers and admin (see `src/utils/teacherGrade.js`).

Operated by **Morichcare Educational Enterprise** (RC 2819279), Lagos, Nigeria.
Live at [eduvistar.com](https://www.eduvistar.com).

---

## Tech stack

- **Frontend**: React 19 + Vite, Tailwind CSS, lucide-react icons
- **Backend**: Node.js + Express 5 (`server/server.js`), JWT + optional Firebase Auth
- **Database**: custom layer (`server/db.js`) with three modes — Cloud Firestore,
  MongoDB, or encrypted local JSON files (`server/data/`, git-ignored)
- **Payments**: Paystack (primary) + Stripe webhooks; 15% platform commission; escrow
- **Email**: SMTP / Resend / ZeptoMail (`server/services/email.js`)
- **Mobile**: `mobile/` is a **prototype Expo scaffold only** — not the production app

## Quick start

```bash
npm install
cp .env.example .env   # fill in real values; never commit .env
```

**Production** (what Vercel runs):

```bash
npm run build          # builds the frontend into dist/
npm start              # node server.js — serves app + API on $PORT (default 3000)
```

**Development**: run the API and the Vite dev server separately. Both default to
port 3000, so give one of them a different port, e.g.:

```bash
PORT=5000 npm run dev:server     # API on :5000 (nodemon)
npx vite --port 5173             # frontend on :5173
```

## Quality gates

```bash
npm run lint   # ESLint — must have 0 errors
npm test       # node:test suite in tests/ (money paths, db registry, grades, PINs, B2B keys)
npm run build  # must pass
```

GitHub Actions (`.github/workflows/ci.yml`) runs all three on push/PR.

## Key product systems

- **Teacher Grades** — one shared module (`src/utils/teacherGrade.js`) drives the
  badges in the directory, marketplace, public profiles, teacher dashboard and
  admin vetting. Grade A/B require admin-verified ID, degree and CV, a video and
  photo that meet the published standards; Freemium is provisional and is never
  labelled verified.
- **Media standards** — intro video ≈ 1 minute (45–75s) of the teacher actually
  teaching, clean background, landscape; profile photo minimum 800×800. Enforced
  at upload; documents/videos are stored as hosted URLs only (never temporary
  `blob:` links, which admin could not open).
- **Money safety** — prices are always computed server-side from the teacher's
  rate; wallet top-ups credit only after a verified Paystack payment; bookings
  support idempotency keys; escrow auto-release runs via Vercel Cron
  (`/api/cron/escrow-release`, protected by `CRON_SECRET`) and, when self-hosted,
  an in-process interval.
- **B2B schools API** — API keys are stored hashed (SHA-256) and compared in
  constant time; see `server/routes/b2b.js`.

## Language

The product UI is **English**. A partial i18n scaffolding exists in the codebase
but full French/Swahili translations are **not** shipped — do not market the
platform as multilingual until they are.

## Licence

MIT — see `LICENSE`.
