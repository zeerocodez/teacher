// Phase A landing pages (1 Jan 2027): /diaspora and /exam-cohort.
// Pins the offer facts Emmanuel set, the copy rules (tutor not teacher,
// no long dashes, honest proof only, no pass guarantee), the routing
// and preview meta, and the intent-first checkout rule: a payment link
// exists only when its env var holds a real https URL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const pages = readRepo('src/components/LandingPages.jsx');
const app = readRepo('src/App.jsx');
const server = readRepo('server/server.js');
const vercel = readRepo('vercel.json');
const sitemap = readRepo('public/sitemap.xml');

const { DIASPORA_PACKS, EXAM_COHORT, paymentLinkFor, formatUsd, formatNgn } =
  await import('../src/utils/landingOffers.js');
const { buildDiasporaMeta, buildExamCohortMeta, injectPageMeta } =
  await import('../server/lib/teacherMeta.js');

test('landing: diaspora pack prices are the set prices', () => {
  assert.deepEqual(
    DIASPORA_PACKS.map(p => [p.id, p.priceUsd]),
    [['diaspora-pack-4', 120], ['diaspora-pack-8', 220]],
  );
  for (const pack of DIASPORA_PACKS) {
    const lessons = Number(pack.id.split('-').pop());
    assert.equal(pack.perLessonUsd * lessons, pack.priceUsd);
  }
  assert.equal(formatUsd(120), '$120');
  assert.equal(formatUsd(27.5), '$27.50');
});

test('landing: exam cohort price sits in the set test range', () => {
  assert.equal(EXAM_COHORT.priceNgn, 20000);
  assert.ok(EXAM_COHORT.priceNgn >= 15000 && EXAM_COHORT.priceNgn <= 25000);
  assert.equal(formatNgn(20000), '₦20,000');
});

test('landing: payment link exists only for a real https env URL', () => {
  const key = 'VITE_DIASPORA_PACK4_PAYMENT_URL';
  assert.equal(paymentLinkFor({}, key), null);
  assert.equal(paymentLinkFor({ [key]: '' }, key), null);
  assert.equal(paymentLinkFor({ [key]: 'not a url' }, key), null);
  assert.equal(paymentLinkFor({ [key]: 'http://example.com/pay' }, key), null);
  assert.equal(
    paymentLinkFor({ [key]: 'https://checkout.example.com/pack4' }, key),
    'https://checkout.example.com/pack4',
  );
  // Every offer names its env key, so links can be switched on per offer.
  for (const offer of [...DIASPORA_PACKS, EXAM_COHORT]) {
    assert.match(offer.envKey, /^VITE_[A-Z0-9_]+_PAYMENT_URL$/);
    assert.ok(pages.includes(offer.envKey) || pages.includes('envKey'));
  }
});

test('landing: copy rules hold on both pages', () => {
  // No long dashes anywhere in the new copy.
  assert.doesNotMatch(pages, /[—–]/);
  // Parent facing word is tutor, never teacher.
  assert.doesNotMatch(pages, /\bteacher/i);
  assert.match(pages, /Nigerian tutor/);
  // Honest proof: no invented counts, results, reviews or guarantees.
  assert.doesNotMatch(pages, /guaranteed pass|pass guarantee|100%|thousands of|join \d|\brated\b|\bstars\b/i);
  assert.match(pages, /We will not promise you a pass/);
  assert.match(pages, /judge us on that lesson/);
  // The internal enrolment gate is never public copy.
  assert.doesNotMatch(pages, /kill gate|minimum enrol|minimum enroll/i);
});

test('landing: diaspora page carries the full offer', () => {
  for (const line of [
    'UK, US and Canada',
    'Book a trial lesson',
    'WhatsApp report to you after every lesson',
    'Safeguarding and trust',
    'curated Nigerian tutor',
    'No payment on this page',
  ]) assert.ok(pages.includes(line), `diaspora page missing: ${line}`);
});

test('landing: exam cohort page carries the full offer', () => {
  for (const line of [
    'JAMB and WAEC 2027 cohort',
    'WhatsApp classes',
    'CBT practice',
    'past question drills',
    'Enrol for the 2027 cohort',
    'No payment on this page',
  ]) assert.ok(pages.includes(line), `exam cohort page missing: ${line}`);
});

test('landing: both pages capture intent through the tutor request intake', () => {
  assert.match(pages, /fetch\('\/api\/tutor-requests'/);
  assert.match(pages, /source: 'diaspora'/);
  assert.match(pages, /source: 'exam-cohort'/);
  // Server whitelists the landing source and offer values.
  assert.match(server, /\['diaspora', 'exam-cohort'\]\.includes\(source\)/);
  assert.match(server, /'exam-cohort-2027'/);
});

test('landing: routes wired in the app, server, vercel and sitemap', () => {
  assert.match(app, /path\.startsWith\('\/diaspora'\)/);
  assert.match(app, /path\.startsWith\('\/exam-cohort'\)/);
  assert.match(app, /<DiasporaPage \/>/);
  assert.match(app, /<ExamCohortPage \/>/);
  assert.match(server, /app\.get\('\/diaspora'/);
  assert.match(server, /app\.get\('\/exam-cohort'/);
  assert.ok(vercel.includes('"source": "/diaspora"'));
  assert.ok(vercel.includes('"source": "/exam-cohort"'));
  assert.ok(sitemap.includes('https://eduvistar.com/diaspora'));
  assert.ok(sitemap.includes('https://eduvistar.com/exam-cohort'));
});

test('landing: preview meta is page specific and honest', () => {
  const diaspora = buildDiasporaMeta();
  assert.equal(diaspora.url, 'https://eduvistar.com/diaspora');
  assert.match(diaspora.description, /\$120/);
  assert.match(diaspora.description, /\$220/);
  assert.doesNotMatch(diaspora.title + diaspora.description, /[—–]/);
  const out = injectPageMeta(readRepo('index.html'), diaspora);
  assert.ok(out.includes('property="og:url" content="https://eduvistar.com/diaspora"'));
  assert.ok(out.includes('rel="canonical" href="https://eduvistar.com/diaspora"'));

  const cohort = buildExamCohortMeta();
  assert.equal(cohort.url, 'https://eduvistar.com/exam-cohort');
  assert.match(cohort.description, /₦20,000/);
  assert.doesNotMatch(cohort.title + cohort.description, /[—–]/);
  const out2 = injectPageMeta(readRepo('index.html'), cohort);
  assert.ok(out2.includes('property="og:url" content="https://eduvistar.com/exam-cohort"'));
});

test('landing: brand palette and mobile first targets', () => {
  assert.ok(pages.includes('#33A8DC'));
  assert.ok(pages.includes('#104760'));
  assert.match(pages, /min-h-\[56px\]/);
  assert.match(pages, /min-h-\[52px\]/);
});
