// SEO/GEO pass (30 Nov 2026) — pins the applied fix list:
//   public/llms.txt ships and states the factual entity summary
//   public/sitemap.xml has no fragment URLs and lists every live teacher
//   index.html OG/Twitter description no longer overclaims vetting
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

const HONEST_DESCRIPTION = 'Every tutor is publicly graded — Grade A Elite Verified, Grade B Verified Professional, or Provisional — with the vetting checklist in the open. Pay per lesson into escrow, released only when the lesson happens, and read a written Communication Book report after every lesson.';

test('seo: public/llms.txt exists and states the factual summary', () => {
  const llms = readRepo('public/llms.txt');
  for (const fact of ['EduVistar', 'Grade A Elite Verified', 'Grade B Verified Professional', 'Freemium Provisional', 'escrow', 'Morichcare Educational Enterprise', 'RC 2819279', 'Founded 2026', 'nuel@closecrafthq.com']) {
    assert.ok(llms.includes(fact), `llms.txt must state: ${fact}`);
  }
});

test('seo: sitemap has no fragment URLs and lists all 20 live teacher profiles', () => {
  const sitemap = readRepo('public/sitemap.xml');
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.ok(locs.length >= 21, `expected homepage + 20 teachers, got ${locs.length} URLs`);
  for (const loc of locs) {
    assert.ok(!loc.includes('#'), `sitemap URL must not contain a fragment: ${loc}`);
  }
  assert.ok(locs.includes('https://eduvistar.com/'), 'homepage must be listed');
  // Profiles the old sitemap missed (verified against the live
  // /api/teachers list on 2026-11-30).
  for (const u of ['oluko', 'ezekiel', 'james', 'oye2smile', 'praise-eng', 'mukura-maths', 'blessingakpansunday01gmailcom', 'nuzz']) {
    assert.ok(locs.includes(`https://eduvistar.com/teacher/${u}`), `sitemap must list /teacher/${u}`);
  }
  // Usernames the old sitemap listed that no longer resolve.
  for (const u of ['desayo', 'daniel-government', 'teachermckendra']) {
    assert.ok(!locs.includes(`https://eduvistar.com/teacher/${u}`), `sitemap must not list dead profile /teacher/${u}`);
  }
  const teacherUrls = locs.filter(l => l.includes('/teacher/'));
  assert.equal(teacherUrls.length, 20, 'exactly the 20 live teacher profiles');
  assert.ok(!sitemap.includes('2026-11-11'), 'stale lastmod must be gone');
});

test('seo: OG/Twitter description is the honest grade wording, overclaim removed', () => {
  const html = readRepo('index.html');
  assert.ok(!html.includes('certified, background-checked'), 'the all-educators overclaim must be gone');
  assert.ok(html.includes(`property="og:description" content="${HONEST_DESCRIPTION}"`), 'og:description must be the honest wording');
  assert.ok(html.includes(`property="twitter:description" content="${HONEST_DESCRIPTION}"`), 'twitter:description must be the honest wording');
});

test('seo: og:image resolves to a real JPEG shipped in public/assets', () => {
  const html = readRepo('index.html');
  assert.ok(html.includes('property="og:image" content="https://eduvistar.com/assets/og-image.jpg"'));
  const imgPath = path.join(root, 'public/assets/og-image.jpg');
  assert.ok(fs.existsSync(imgPath), 'public/assets/og-image.jpg must exist');
  const bytes = fs.readFileSync(imgPath);
  assert.equal(bytes[0], 0xff, 'og-image must be a JPEG (0xFFD8 magic)');
  assert.equal(bytes[1], 0xd8, 'og-image must be a JPEG (0xFFD8 magic)');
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

test('seo: buildTeacherMeta is factual — grade and subjects, never ratings', () => {
  const meta = buildTeacherMeta(sampleTeacher);
  assert.equal(meta.url, 'https://eduvistar.com/teacher/adaeze');
  assert.ok(meta.title.includes('Adaeze Okafor'));
  assert.ok(meta.title.includes('Grade B — Verified Professional'), `grade label in title, got: ${meta.title}`);
  assert.ok(meta.description.includes('Mathematics'));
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
  assert.ok(out.includes('<title>Adaeze Okafor | Grade B — Verified Professional | EduVistar</title>'));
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
