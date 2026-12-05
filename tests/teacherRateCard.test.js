// Teacher Rate Card — portrait 1080×1920 PNG card (share kit sibling).
//
// Covers the pure composition model (src/utils/teacherRateCard.js):
//  - the rate is read from the record's stored `rate` in MINOR units
//    (kobo) — the unit every write path uses (dashboard ÷100 display /
//    ×100 save, admin editor ₦×100, bookings priced minor in
//    server/lib/security.js) — and formatted as whole ₦;
//  - grade honesty: Grade A/B badges carry "verified" wording, a
//    Freemium/Provisional teacher's card carries NONE anywhere;
//  - "why parents choose" points are emitted ONLY from signals true on
//    the record (exam curricula, the Trust Shield the server derives in
//    buildPublicTeacherRecord, Academy certification), capped at 4, with
//    the platform progress-report point last;
//  - photo detection (https yes; data:/blob:/stock no), subject cap,
//    hook decoding/trimming, not-ready states;
//  - dashboard wiring + the canvas export size, by source inspection
//    (same pattern as tests/teacherShareKit.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const {
  buildRateCardModel, buildWhyPoints, buildHookLine, rateNairaOf, formatRateText,
  deriveTrustShield, examSpecialisms, buildRateCardMessage, rateCardWhatsappShareUrl,
  drawRateCard, PLATFORM_WHY_POINT, RATE_CARD_WIDTH, RATE_CARD_HEIGHT,
} = await import('../src/utils/teacherRateCard.js');

// Complete-application fields (5 Dec 2026 verification redesign): a
// grade is derived only from a complete staged application, so the
// Grade A/B fixtures below carry every stage — subjectQualifications
// for every subject, a ≥100-char interview answer, a YouTube intro
// link, declared availability and a met photo standard.
const COMPLETE_APPLICATION = {
  whatsapp: '08030000000',
  languages: ['English'],
  cities: ['Lagos'],
  curricula: ['Nigerian (NERDC)'],
  lessonModes: ['online'],
  yearsExperience: 7,
  qualification: 'B.Ed',
  qualificationInstitution: 'University of Lagos',
  availability: { Monday: ['9:00 AM'] },
  interviewAnswer: 'I started tutoring after helping a struggling student find confidence through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
  examBodies: ['WAEC'],
  introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  photoStandardMet: true,
};

const GRADE_B = {
  ...COMPLETE_APPLICATION,
  name: 'Funmi Ade', username: 'FunmiAde', subjects: ['Mathematics', 'Physics', 'Chemistry', 'Biology'],
  subjectQualifications: { Mathematics: 'Degree in Mathematics', Physics: 'Degree in Physics', Chemistry: 'Degree in Chemistry', Biology: 'Degree in Biology' },
  location: 'Lagos, Nigeria', status: 'verified', verified: true, rate: 500000,
  bio: 'Experienced educator with a complete professional biography for parents to read.',
  avatar: 'https://res.cloudinary.com/demo/image/upload/funmi.jpg',
};

const DORCAS = {
  ...COMPLETE_APPLICATION,
  name: 'Dorcas Adenigba', username: 'dorcas-english',
  subjects: ['English Language', 'Literature-in-English', 'Grammar & Composition'],
  subjectQualifications: { 'English Language': 'Degree in English', 'Literature-in-English': 'Degree in English Literature', 'Grammar & Composition': 'Degree in English' },
  curricula: ['WAEC', 'JAMB', 'Middle School (Ages 12-14)', 'High School (Ages 15-18)'],
  location: 'Lagos, Nigeria', cities: ['Lagos'], neighborhoods: ['Lekki'], lessonModes: ['home', 'online'],
  status: 'verified', verified: true, tier: 'Grade B', rate: 500000,
  bio: 'Secondary English and Literature tutor focusing on grammar mastery and rigorous preparation for WAEC and JAMB examinations.',
  avatar: 'https://res.cloudinary.com/demo/image/upload/dorcas.jpg',
};

// ---------- rate: stored minor units (kobo) → ₦ ----------
test('rate card: rate is read from the stored minor-unit `rate` and formatted as ₦', () => {
  assert.equal(rateNairaOf({ rate: 400000 }), 4000);
  assert.equal(rateNairaOf({ rate: 500000 }), 5000);
  assert.equal(rateNairaOf({ rate: 123456789 }), 1234568, 'kobo are rounded to whole naira');
  assert.equal(formatRateText(5000), '₦5,000');
  assert.equal(formatRateText(1234568), '₦1,234,568');
  const m = buildRateCardModel(DORCAS);
  assert.equal(m.rateNaira, 5000);
  assert.equal(m.rateText, '₦5,000');
});

test('rate card: hourlyRate is the fallback mirror; no usable rate is a missing essential', () => {
  assert.equal(rateNairaOf({ hourlyRate: 350000 }), 3500);
  assert.equal(rateNairaOf({ rate: 0 }), null);
  assert.equal(rateNairaOf({}), null);
  assert.equal(rateNairaOf({ rate: 'not-a-number' }), null);
  const m = buildRateCardModel({ name: 'Ada', username: 'ada' });
  assert.equal(m.ready, false);
  assert.deepEqual(m.missing, ['rate']);
});

// ---------- not-ready states ----------
test('rate card: missing username and/or rate produce the not-ready model', () => {
  const empty = buildRateCardModel({});
  assert.equal(empty.ready, false);
  assert.deepEqual(empty.missing, ['username', 'rate']);
  const noName = buildRateCardModel({ rate: 400000 });
  assert.equal(noName.ready, false);
  assert.deepEqual(noName.missing, ['username']);
  const ready = buildRateCardModel(DORCAS);
  assert.equal(ready.ready, true);
  assert.deepEqual(ready.missing, []);
  assert.equal(ready.url, 'https://eduvistar.com/teacher/dorcas-english');
  assert.equal(ready.displayUrl, 'eduvistar.com/teacher/dorcas-english');
});

// ---------- grade honesty ----------
// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('rate card: Grade B and Grade A badges carry the verified wording', () => {
  const b = buildRateCardModel(GRADE_B);
  assert.equal(b.grade, 'Grade B');
  assert.equal(b.badgeText, '✓ VERIFIED TEACHER · GRADE B');
  assert.equal(b.badgeKind, 'emerald');

  const a = buildRateCardModel({
    ...GRADE_B,
    academyCompleted: true,
    badges: ['badge-academy-grad'],
    yearsExperience: 7,
  });
  assert.equal(a.grade, 'Grade A');
  assert.equal(a.badgeText, '✓ ACADEMY CERTIFIED · GRADE A');
  assert.equal(a.badgeKind, 'gold');
});

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('rate card: a teacher with no grade (application incomplete) gets NO verified wording anywhere on the card', () => {
  const m = buildRateCardModel({
    name: 'New Tutor', username: 'newtutor', subjects: ['English'], rate: 400000,
    status: 'onboarding', verified: false,
  });
  assert.equal(m.grade, null);
  assert.equal(m.badgeText, 'EDUVISTAR TUTOR');
  assert.ok(!/verified/i.test(m.badgeText));
  assert.deepEqual(m.whyPoints, [PLATFORM_WHY_POINT]);
  for (const point of m.whyPoints) assert.ok(!/verified/i.test(point), point);
  // The model never carries rating/review metrics at all.
  for (const k of Object.keys(m)) assert.ok(!/rating|review/i.test(k), `model must not carry ${k}`);
});

// ---------- why-choose points: strictly from true signals ----------
// Re-pinned 5 Dec 2026: superseded by the verification redesign (two
// grades, application-based) — see VERIFICATION_PROCESS_SPEC.md. The
// shield flags now mean application completion, and the points say
// exactly that; the old document-check wordings are gone.
test('rate card: why points follow the approved priority and cap at 4', () => {
  assert.deepEqual(buildWhyPoints(DORCAS), [
    'WAEC & JAMB exam-prep specialist',
    'Completed the full EduVistar application',
    'Written interview & intro video on file',
    'Offers home lessons',
  ]);
  // Everything true at once: the Academy point is the one pushed out.
  const all = buildWhyPoints({ ...DORCAS, badges: ['badge-academy-grad'] });
  assert.equal(all.length, 4);
  assert.equal(all[3], 'Offers home lessons');
  assert.ok(!all.includes('EduVistar Academy Certified'));
});

test('rate card: why points — all signals false leaves only the platform point', () => {
  const points = buildWhyPoints({
    name: 'Pat', username: 'pat', rate: 400000, status: 'onboarding', verified: false,
    curricula: ['Primary (Ages 6-11)'], lessonModes: ['online'],
  });
  assert.deepEqual(points, [PLATFORM_WHY_POINT]);
});

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two
// grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('rate card: trust shield derivation mirrors the server (flags follow application completion)', () => {
  // buildPublicTeacherRecord derives every shield flag from
  // registration completeness — a verified flag or a stored tier on an
  // incomplete record earns NO shield point.
  const shield = deriveTrustShield({ verified: true, tier: 'Premium', lessonModes: ['online'] });
  assert.deepEqual(shield, {
    identityVerified: false, credentialsVerified: false,
    homeLessonCleared: false, interviewPassed: false,
  });
  const points = buildWhyPoints({ verified: true, status: 'verified', tier: 'Premium', lessonModes: ['online'], curricula: [] });
  assert.deepEqual(points, [PLATFORM_WHY_POINT]);
  const home = deriveTrustShield(DORCAS);
  assert.equal(home.identityVerified, true);
  assert.equal(home.credentialsVerified, true);
  assert.equal(home.interviewPassed, true);
  assert.equal(home.homeLessonCleared, true);
});

test('rate card: a trustShield already on the record is used as-is', () => {
  const points = buildWhyPoints({
    verified: false,
    trustShield: { identityVerified: true, credentialsVerified: true, homeLessonCleared: false, interviewPassed: false },
    curricula: [],
  });
  assert.deepEqual(points, [
    'Completed the full EduVistar application',
    'Written interview & intro video on file',
    PLATFORM_WHY_POINT,
  ]);
});

// Re-pinned 5 Dec 2026: superseded by the verification redesign (two grades, application-based) — see VERIFICATION_PROCESS_SPEC.md.
test('rate card: academy point appears only with an academy certification signal', () => {
  const points = buildWhyPoints({ badges: ['badge-academy-grad'], curricula: [] });
  assert.deepEqual(points, ['EduVistar Academy Certified', PLATFORM_WHY_POINT]);
  const none = buildWhyPoints({ badges: ['badge-verified'], curricula: [] });
  assert.ok(!none.includes('EduVistar Academy Certified'));
});

test('rate card: exam specialisms are matched from curricula in canonical order', () => {
  assert.deepEqual(examSpecialisms(['WAEC', 'JAMB', 'Middle School (Ages 12-14)']), ['WAEC', 'JAMB']);
  assert.deepEqual(examSpecialisms(['JAMB', 'NECO', 'WAEC']), ['WAEC', 'NECO', 'JAMB']);
  assert.deepEqual(examSpecialisms(['Common Entrance', 'Primary (Ages 6-11)']), ['Common Entrance']);
  assert.deepEqual(examSpecialisms(['British & Nigerian Curriculum']), []);
  assert.deepEqual(examSpecialisms(undefined), []);
  const three = buildWhyPoints({ curricula: ['NECO', 'WAEC', 'JAMB'], verified: false });
  assert.equal(three[0], 'WAEC, NECO & JAMB exam-prep specialist');
});

// ---------- photo detection ----------
test('rate card: only a real hosted photo is used — data, blob and stock are not photos', () => {
  assert.equal(buildRateCardModel(DORCAS).hasRealPhoto, true);
  assert.equal(buildRateCardModel({ ...DORCAS, avatar: 'data:image/svg+xml;utf8,<svg/>' }).hasRealPhoto, false);
  assert.equal(buildRateCardModel({ ...DORCAS, avatar: 'blob:https://eduvistar.com/abc-123' }).hasRealPhoto, false);
  assert.equal(buildRateCardModel({ ...DORCAS, avatar: 'https://images.unsplash.com/photo-123456' }).hasRealPhoto, false);
  const noAvatar = { ...DORCAS };
  delete noAvatar.avatar;
  assert.equal(buildRateCardModel(noAvatar).hasRealPhoto, false);
  const googlePhoto = buildRateCardModel({ ...noAvatar, photoURL: 'https://lh3.googleusercontent.com/a/abc123' });
  assert.equal(googlePhoto.hasRealPhoto, true);
  assert.equal(googlePhoto.photoSrc, 'https://lh3.googleusercontent.com/a/abc123');
});

// ---------- subjects, meta, hook ----------
test('rate card: subjects are capped at 3 and the meta line follows the lesson modes', () => {
  assert.deepEqual(buildRateCardModel(GRADE_B).subjects, ['Mathematics', 'Physics', 'Chemistry']);
  assert.equal(buildRateCardModel(DORCAS).metaLine, 'LAGOS · ONLINE & HOME LESSONS');
  const homeOnly = buildRateCardModel({ ...DORCAS, lessonModes: ['home'], location: 'Abuja, Nigeria', cities: ['Abuja'] });
  assert.equal(homeOnly.metaLine, 'ABUJA · HOME LESSONS');
  const noModes = buildRateCardModel({ ...DORCAS, lessonModes: undefined });
  assert.equal(noModes.metaLine, 'LAGOS · ONLINE LESSONS');
});

test('rate card: hook is the bio first sentence, entity-decoded and capped', () => {
  assert.equal(
    buildHookLine({ bio: 'I&#x27;m a patient maths tutor. I also teach physics and chemistry.' }),
    "I'm a patient maths tutor."
  );
  assert.equal(
    buildHookLine({ bio: 'Maths &amp; Physics made simple. Second sentence here.' }),
    'Maths & Physics made simple.'
  );
  const long = buildHookLine({ bio: `${'Word '.repeat(60).trim()}.` });
  assert.ok(long.endsWith('…'), long);
  assert.ok(long.length <= 118, `hook length ${long.length}`);
  assert.equal(
    buildHookLine({ bio: '', name: 'Ada Lovelace', subjects: ['Mathematics'] }),
    'Book a 1-on-1 Mathematics lesson with Ada on EduVistar.'
  );
  assert.equal(buildRateCardModel(DORCAS).whyTitle, 'WHY PARENTS CHOOSE DORCAS');
});

// ---------- share message ----------
test('rate card: WhatsApp share message carries the real rate and canonical link', () => {
  const msg = buildRateCardMessage(DORCAS);
  assert.ok(msg.includes("I'm Dorcas"), msg);
  assert.ok(msg.includes('English Language tutor'), msg);
  assert.ok(msg.includes('My rate is ₦5,000 per hour.'), msg);
  assert.ok(msg.endsWith('https://eduvistar.com/teacher/dorcas-english'), msg);
  assert.ok(rateCardWhatsappShareUrl(DORCAS).startsWith('https://wa.me/?text='));
});

// ---------- renderer smoke (stub 2d context) ----------
function stubCtx() {
  const gradient = { addColorStop() {} };
  const base = {
    measureText: t => ({ width: String(t).length * 17 }),
    createLinearGradient: () => gradient,
    fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, arcTo() {},
    closePath() {}, fill() {}, stroke() {}, save() {}, restore() {},
    clip() {}, rect() {}, arc() {}, drawImage() {}, fillText() {},
  };
  return new Proxy(base, { get: (o, k) => (k in o ? o[k] : o), set: () => true });
}

test('rate card: renderer completes for photo, monogram and worst-case content', () => {
  const photo = { width: 900, height: 1200 };
  const worst = buildRateCardModel({
    name: 'Alexandrina Featherstonehaugh-Umoren', username: 'alex',
    subjects: ['Christian Religious Studies', 'Nigerian Culture & Heritage', 'Quantitative Reasoning'],
    curricula: ['WAEC', 'JAMB', 'NECO', 'Common Entrance'],
    location: 'Lagos, Nigeria', lessonModes: ['home', 'online'],
    status: 'verified', verified: true, tier: 'Grade B', rate: 500000,
    bio: 'A very long single sentence biography that keeps going with more and more detail about teaching experience, methods, results and philosophy without ever reaching a full stop',
    avatar: 'https://res.cloudinary.com/demo/image/upload/x.jpg',
  });
  assert.doesNotThrow(() => drawRateCard(stubCtx(), worst, photo));
  assert.doesNotThrow(() => drawRateCard(stubCtx(), worst, null), 'monogram hero variant');
  const minimal = buildRateCardModel({ name: 'New Tutor', username: 'newtutor', subjects: ['English'], rate: 400000, status: 'onboarding' });
  assert.doesNotThrow(() => drawRateCard(stubCtx(), minimal, null));
});

// ---------- source: renderer + dashboard wiring ----------
test('rate card source: canvas export is the approved 1080×1920 portrait', () => {
  assert.equal(RATE_CARD_WIDTH, 1080);
  assert.equal(RATE_CARD_HEIGHT, 1920);
  const comp = readRepo('src/components/TeacherRateCard.jsx');
  assert.ok(comp.includes('canvas.width = 1080') && comp.includes('canvas.height = 1920'));
  assert.ok(comp.includes('drawRateCard'), 'download renders through the shared renderer');
  assert.ok(comp.includes('rate-card.png'), 'download filename names the rate card');
  const util = readRepo('src/utils/teacherRateCard.js');
  assert.ok(util.includes('drawRateCard'));
  assert.ok(!util.includes('tutorTiers'), 'rate card does not touch the tiers util');
});

test('rate card source: dashboard mounts the card in the profile tab beside the share card', () => {
  const dash = readRepo('src/components/TeacherDashboard.jsx');
  assert.ok(dash.includes("import TeacherRateCard from './TeacherRateCard';"));
  assert.ok(dash.includes('<TeacherRateCard teacher={teacherProfile} />'));
  assert.ok(dash.includes('<TeacherShareCard teacher={teacherProfile} />'), 'share card mount is unchanged');
  const shareUtil = readRepo('src/utils/shareCard.js');
  assert.ok(shareUtil.includes('export function drawShareCard'), 'the square share card renderer is untouched');
});
