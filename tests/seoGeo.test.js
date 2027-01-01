// SEO/GEO pass (30 Nov 2026) — pins the applied fix list:
//   public/llms.txt ships and states the factual entity summary
//   public/sitemap.xml has no fragment URLs and lists every live teacher
//   index.html OG/Twitter description no longer overclaims vetting
// SEO fix pass (1 Dec 2026) — updated pins:
//   homepage meta/OG/Twitter descriptions are the single ≤160-char site
//   description (was 188 / 276 chars)
//   teacher title/description come from the shared teacherSeo template
//   ({Name} — {Subject} Tutor in {City} | EduVistar; no grade — a stale
//   grade snapshot in a title overstated a teacher live)
//   sitemap withholds the email-mashed username from indexing (the
//   profile stays reachable; the rename path is the share-kit username
//   flow, whose alias 301-redirect keeps the old URL working)
//   og:image points at a real JPEG that ships in public/assets
//   per-teacher meta injection rewrites head tags but never touches the
//   CSP-pinned JSON-LD block bytes
//   vercel.json routes /teacher/:username through the Express app
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const { buildTeacherMeta, injectTeacherMeta, isRealHostedPhoto, DEFAULT_OG_IMAGE } =
  await import('../server/lib/teacherMeta.js');

// UPDATED 4 Dec 2026 (global positioning pass): the site
// description is online-first — live online lessons lead, home
// lessons are "where offered" — and the Nigeria-default framing
// ("tutors in Nigeria") is gone. Still the single ≤160-char
// description shared by index.html and teacherSeo.js.
// RE-PINNED 7 Dec 2026 (FAQ JSON-LD fix): the old ending claimed
// "a report after every lesson" — the Communication Book report is
// not a live feature, so the description now ends on the escrow
// fact instead ("released after the lesson").
// RE-PINNED 12 Dec 2026 (link-preview cards): "Public tutor grades" was
// retired with the 9 Dec display gate — grades are not parent-facing.
const SITE_DESCRIPTION = 'Private tutors for 1-on-1 live online lessons — home lessons where offered. Pay per lesson; the fee is released only after the lesson happens.';

// A username mashed out of an email address (local part + provider +
// TLD with the separators stripped) must never be listed for indexing.
const EMAIL_MASHED_SLUG = /(gmail|yahoo|hotmail|outlook|icloud|protonmail|aol)(com|net|org)$/i;

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('seo: public/llms.txt exists and states the factual summary', () => {
  const llms = readRepo('public/llms.txt');
  // Contact email corrected 4 Dec 2026 (Emmanuel's ruling): llms.txt
  // listed nuel@closecrafthq.com — a CloseCraft address — as
  // EduVistar's contact; EduVistar's contact is support@eduvistar.com.
  // Re-pinned 7 Dec 2026: Emmanuel's gate override relisted the 22
  // re-registration-cohort teachers while they complete, so the old
  // "not complete ⇒ not featured" fact is no longer true; llms.txt now
  // states the standing that holds for everyone — no grade until the
  // application is complete and approved.
  for (const fact of ['EduVistar', 'Grade A — Academy Certified', 'Grade B — Verified Teacher', 'A teacher whose application is not complete holds no grade', 'escrow', 'Morichcare Educational Enterprise', 'RC 2819279', 'Founded 2026', 'support@eduvistar.com']) {
    assert.ok(llms.includes(fact), `llms.txt must state: ${fact}`);
  }
  assert.ok(!llms.includes('nuel@closecrafthq.com'), 'llms.txt must not list the CloseCraft address as EduVistar contact');
  assert.ok(!llms.includes('Freemium'), 'llms.txt must not state the retired Freemium tier');
  assert.ok(!llms.includes('Provisional'), 'llms.txt must not state the retired Provisional tier');
});

// llms.txt factual corrections (4 Dec 2026, Emmanuel-commissioned rider):
//   - top-ups are NGN/USD only via Paystack; lessons are charged NGN-only
//     from the wallet; GBP/EUR/GHS/CAD are display-only (the file claimed
//     six-currency top-ups, which the rails do not support);
//   - a reported no-show triggers an automatic FULL REFUND to the parent's
//     wallet (the shipped flow, 14b47f3) — the file's "suspends release
//     and opens a dispute automatically" described a flow that never ran;
//   - clock-in is teacher-requests → parent taps Confirm Lesson Start,
//     with the arrival PIN as the fallback (the file presented the PIN
//     as the flow itself).
test('seo: llms.txt states the corrected payment, no-show and clock-in facts', () => {
  const llms = readRepo('public/llms.txt');
  for (const fact of [
    'Wallet top-ups via Paystack are in NGN or USD only',
    'lessons are charged in NGN from the wallet',
    'display-only',
    'a reported no-show triggers an automatic full refund to the parent\'s wallet',
    'the parent confirms the lesson start with one tap in their dashboard',
    'an arrival PIN shown only on the parent\'s dashboard is the fallback',
  ]) {
    assert.ok(llms.includes(fact), `llms.txt must state: ${fact}`);
  }
  for (const stale of [
    'NGN, USD, GBP, EUR, GHS and CAD top-ups',
    'suspends release and opens a dispute',
    'the tutor clocks in with an arrival PIN shown only on the parent\'s dashboard.',
  ]) {
    assert.ok(!llms.includes(stale), `llms.txt must no longer state: ${stale}`);
  }
});

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('seo: sitemap has no fragment URLs and lists homepage + directory', () => {
  const sitemap = readRepo('public/sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  // Under the new model only registration-complete teachers are
  // featured, and no current teacher has completed the new staged
  // application yet — every teacher URL would 404, so the sitemap
  // lists the homepage alone until teachers re-register. The /tutors
  // directory joined 12 Dec 2026 when it became a real URL with its
  // own preview card.
  // Phase A landing pages joined 1 Jan 2027: /diaspora and
  // /exam-cohort are real URLs with their own preview cards, listed
  // for the same reason /tutors was.
  assert.equal(locs.length, 4, `expected homepage + /tutors + /diaspora + /exam-cohort, got ${locs.length} URLs`);
  assert.ok(locs.includes('https://eduvistar.com/tutors'), 'directory must be listed');
  assert.ok(locs.includes('https://eduvistar.com/diaspora'), 'diaspora landing page must be listed');
  assert.ok(locs.includes('https://eduvistar.com/exam-cohort'), 'exam cohort landing page must be listed');
  for (const loc of locs) {
    assert.ok(!loc.includes('#'), `sitemap URL must not contain a fragment: ${loc}`);
  }
  assert.ok(locs.includes('https://eduvistar.com/'), 'homepage must be listed');
  const teacherUrls = locs.filter(l => l.includes('/teacher/'));
  assert.equal(teacherUrls.length, 0, 'no teacher profiles are listed while none are registration-complete');
  assert.ok(!sitemap.includes('2026-11-11'), 'stale lastmod must be gone');
});

test('seo: sitemap withholds email-mashed usernames from indexing', () => {
  const sitemap = readRepo('public/sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  // The known case: an email address mashed into a slug before teachers
  // could choose usernames. The profile itself stays reachable — only
  // its sitemap listing is withheld until the teacher picks a proper
  // username (the old slug then 301-redirects via the alias system).
  assert.ok(!locs.includes('https://eduvistar.com/teacher/blessingakpansunday01gmailcom'),
    'the email-mashed slug must not be listed for indexing');
  // Standing guard: no listed teacher slug may look like a mashed email.
  for (const loc of locs) {
    const slug = loc.split('/teacher/')[1];
    if (!slug) continue;
    assert.ok(!slug.includes('@'), `sitemap slug must not contain @: ${slug}`);
    assert.ok(!EMAIL_MASHED_SLUG.test(slug), `sitemap slug looks like a mashed email: ${slug}`);
  }
});

test('seo: meta, OG and Twitter descriptions are the one ≤160-char site description', () => {
  const html = readRepo('index.html');
  assert.ok(!html.includes('certified, background-checked'), 'the all-educators overclaim must stay gone');
  assert.ok(SITE_DESCRIPTION.length <= 160, `site description must fit 160 chars, got ${SITE_DESCRIPTION.length}`);
  assert.ok(html.includes(`name="description" content="${SITE_DESCRIPTION}"`), 'meta description must be the site description');
  assert.ok(html.includes(`property="og:description" content="${SITE_DESCRIPTION}"`), 'og:description must be the site description');
  assert.ok(html.includes(`name="twitter:description" content="${SITE_DESCRIPTION}"`), 'twitter:description must be the site description');
});

test('seo: og:image resolves to a real JPEG shipped in public/assets', () => {
  const html = readRepo('index.html');
  assert.ok(html.includes('property="og:image" content="https://eduvistar.com/assets/og-card.jpg"'));
  const imgPath = path.join(root, 'public/assets/og-card.jpg');
  assert.ok(fs.existsSync(imgPath), 'public/assets/og-card.jpg must exist');
  const bytes = fs.readFileSync(imgPath);
  assert.equal(bytes[0], 0xff, 'og-card must be a JPEG (0xFFD8 magic)');
  assert.equal(bytes[1], 0xd8, 'og-card must be a JPEG (0xFFD8 magic)');
  assert.ok(html.includes('property="og:image:type" content="image/jpeg"'));
});

test('seo: JSON-LD block contains the FAQPage node', () => {
  const html = readRepo('index.html');
  const block = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
  assert.ok(block, 'JSON-LD block must exist');
  const parsed = JSON.parse(block[1]);
  const types = parsed['@graph'].map(n => n['@type']);
  assert.ok(types.includes('EducationalOrganization'), 'organization node kept');
  assert.ok(types.includes('WebSite'), 'website node kept');
  assert.ok(types.includes('FAQPage'), 'FAQPage node added');
  const faq = parsed['@graph'].find(n => n['@type'] === 'FAQPage');
  assert.equal(faq.mainEntity.length, 6, 'six FAQ entries from the homepage copy');
});

const sampleTeacher = {
  name: 'Adaeze Okafor',
  username: 'adaeze',
  subjects: ['Mathematics', 'Further Mathematics', 'Physics', 'Chemistry'],
  location: 'Lagos, Nigeria',
  status: 'verified',
  verified: true,
  rating: 5,
  reviewsCount: 0,
  bio: 'A patient and thorough mathematics teacher with classroom experience.',
  rate: 500000,
  avatar: 'https://res.cloudinary.com/demo/image/upload/ada.jpg',
  trustShield: { identityVerified: true, credentialsVerified: false, homeLessonCleared: true, interviewPassed: false }
};

test('seo: buildTeacherMeta follows the teacherSeo template — subject and city, never grade or ratings', () => {
  const meta = buildTeacherMeta(sampleTeacher);
  assert.equal(meta.url, 'https://eduvistar.com/teacher/adaeze');
  assert.equal(meta.title, 'Adaeze Okafor — Mathematics Tutor in Lagos | EduVistar');
  assert.ok(!meta.title.includes('Grade'), `no grade in the title (stale snapshots overstate), got: ${meta.title}`);
  assert.ok(meta.title.length <= 60, `title must fit 60 chars, got ${meta.title.length}`);
  assert.ok(meta.description.includes('Mathematics'));
  assert.ok(meta.description.length <= 160, `description must fit 160 chars, got ${meta.description.length}`);
  assert.ok(!/rating|review/i.test(meta.description), 'no rating/review claims in the description');
  // A real hosted photo becomes the og:image…
  assert.equal(meta.image, 'https://res.cloudinary.com/demo/image/upload/ada.jpg');
  // …but a data: placeholder avatar is not a real hosted photo → default image.
  const placeholderMeta = buildTeacherMeta({ ...sampleTeacher, avatar: 'data:image/svg+xml;utf8,<svg></svg>' });
  assert.equal(placeholderMeta.image, DEFAULT_OG_IMAGE);
  assert.ok(!isRealHostedPhoto('data:image/png;base64,xx'));
  assert.ok(!isRealHostedPhoto('https://images.unsplash.com/photo-123'));
  assert.ok(isRealHostedPhoto('https://res.cloudinary.com/demo/image/upload/ada.jpg'));
});

test('seo: injectTeacherMeta rewrites head tags and leaves the JSON-LD bytes untouched', () => {
  const html = readRepo('index.html');
  const hashBefore = crypto.createHash('sha256')
    .update(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]).digest('base64');
  const out = injectTeacherMeta(html, buildTeacherMeta(sampleTeacher));
  assert.ok(out.includes('<title>Adaeze Okafor — Mathematics Tutor in Lagos | EduVistar</title>'));
  assert.ok(out.includes('<link rel="canonical" href="https://eduvistar.com/teacher/adaeze" />'));
  assert.ok(out.includes('property="og:url" content="https://eduvistar.com/teacher/adaeze"'));
  assert.ok(out.includes('property="og:type" content="profile"'));
  assert.ok(!out.includes('<link rel="canonical" href="https://eduvistar.com/" />'), 'homepage canonical must be replaced');
  const hashAfter = crypto.createHash('sha256')
    .update(out.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]).digest('base64');
  assert.equal(hashAfter, hashBefore, 'JSON-LD block bytes must not change (CSP hash pin)');
});

test('seo: injected values are HTML-escaped', () => {
  const evil = { ...sampleTeacher, name: 'Adaeze <script>alert(1)</script>', username: 'adaeze' };
  const out = injectTeacherMeta(readRepo('index.html'), buildTeacherMeta(evil));
  assert.ok(!out.includes('<title>Adaeze <script>alert(1)</script>'), 'name must be escaped in the title');
  assert.ok(out.includes('&lt;script&gt;'), 'escaped form present');
});

test('seo: Vercel path normalization exempts /teacher/ and the page route is registered', () => {
  const serverSrc = readRepo('server/server.js');
  // Without this exemption the Vercel-only middleware rewrites
  // /teacher/:username to /api/teacher/:username and the page route
  // never matches (verified by smoke test under VERCEL=1).
  assert.ok(serverSrc.includes("!req.url.startsWith('/teacher/')"), 'path normalization must exempt /teacher/');
  assert.ok(serverSrc.includes("app.get('/teacher/:username'"), 'teacher page route must be registered');
  assert.ok(serverSrc.includes("from './lib/teacherMeta.js'"), 'route must use the teacherMeta helper');
});

test('seo: vercel.json routes teacher pages through the Express app with the template included', () => {
  const vercel = JSON.parse(readRepo('vercel.json'));
  const teacherRewrite = vercel.rewrites.find(r => r.source === '/teacher/:username');
  assert.ok(teacherRewrite, 'teacher rewrite must exist');
  assert.equal(teacherRewrite.destination, '/api/index.js');
  assert.equal(vercel.functions['api/index.js'].includeFiles, 'dist/index.html');
  // The catch-all still serves the SPA for everything else.
  const catchAll = vercel.rewrites[vercel.rewrites.length - 1];
  assert.equal(catchAll.destination, '/index.html');
});
