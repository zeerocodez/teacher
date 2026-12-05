// Dual pricing tests (Emmanuel, 4 Dec 2026): a teacher has a ₦/hr rate
// and may set a USD/hr international rate. Parents outside Nigeria (by
// the country on their account) are charged the USD rate, converted to
// ₦ ONCE at booking at the platform FX; every money path downstream —
// escrow, 85/15 split, refunds — moves on the stamped ₦ amount and
// never re-converts. Local parents, and any parent booking a teacher
// with no USD rate, pay the ₦ rate exactly as before. Existing
// accounts with no country on record classify LOCAL by default.
//
// Boots the real Express app against a throwaway data dir, same
// harness as tests/bookingIntegrity.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['dual-pricing', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'dual-pricing-test-key';
process.env.CRON_SECRET = ['dual-pricing', 'cron', 'secret'].join('-');

const { db } = await import('../server/db.js');
const {
  USD_PER_NGN, usdMinorToNgnMinor, ngnMinorToUsdMinor, getTeacherRateUsdMinor,
  effectiveRateUsdMinor, isInternationalCountry, parentIsInternational,
  computeBookingPricing, bookingPriceStamp,
  normalizeRateUsdMinorInput, normalizeRateUsdMajorInput,
} = await import('../server/lib/dualPricing.js');
const { filterDirectoryTeachers, sortDirectoryTeachers, toSlimTeacherRecord } = await import('../server/lib/teacherDirectory.js');
const { buildOnboardPayload } = await import('../src/utils/onboardingPrefill.js');
const { USD_RATE_BENCHMARK_HINT } = await import('../src/utils/dualPricing.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

// Live FX (4 Dec 2026): bookings and USD directory bands resolve their
// rate through server/lib/fxRates.js. This file pins the CONSTANT-rate
// behaviour, so the provider is forced down for the whole file — the
// service's fallback ladder then lands on the fxEquivalents constant,
// which doubles as evidence that an FX outage never changes a booking.
const { __setFxProviderForTests } = await import('../server/lib/fxRates.js');
__setFxProviderForTests(async () => { throw new Error('FX provider disabled in dualPricing tests'); });

const SECRET = process.env.JWT_SECRET;
const RUN = `dp${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const PARENT_NG = `${RUN}_parent_ng`;
const PARENT_INTL = `${RUN}_parent_intl`;
const PARENT_NOCOUNTRY = `${RUN}_parent_none`;
const TEACHER_USD = `${RUN}_teacher_usd`;
const TEACHER_NGN = `${RUN}_teacher_ngn`;
const TEACHER_FALLBACK = `${RUN}_teacher_fallback`;
const NGN_RATE = 350000;          // ₦3,500/hr
const USD_RATE = 2000;            // $20.00/hr
const USD_COST = 3076923;         // round(2000 / 0.00065) kobo — the ₦ a $20 booking holds
const FALLBACK_RATE = 3500000;    // ₦35,000/hr → converts to $22.75 (2275 cents)
const WALLET_START = 100000000;   // ₦1,000,000

const slot = (dateString, time) => ({ day: 'Some Day', dateString, time });
const bookBody = (teacherId, parentId, slots) => ({
  teacherId, teacherName: 'Teacher', parentId, studentName: 'Kid', slots,
});
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const bio = 'Experienced tutor with a long record of excellent lessons.';
  for (const [uid, country] of [[PARENT_NG, 'Nigeria'], [PARENT_INTL, 'United States'], [PARENT_NOCOUNTRY, undefined]]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active', ...(country ? { country } : {}) });
    await db.insert('parents', { uid, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: country || 'Nigeria', referralHits: 0 });
    await db.insert('wallets', { uid, balance: WALLET_START, escrow: 0 });
  }
  const teachers = [
    [TEACHER_USD, 'Uma Usd', { rate: NGN_RATE, rateUsd: USD_RATE }],
    [TEACHER_NGN, 'Ngozi Ngn', { rate: 500000 }],
    [TEACHER_FALLBACK, 'Funmi Fallback', { rate: FALLBACK_RATE }],
  ];
  for (const [uid, name, rates] of teachers) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active', country: 'Nigeria' });
    // Completed application (5 Dec 2026 verification redesign): the
    // directory features only registration-complete teachers, so the
    // fixtures carry every application field; their rates — the fields
    // under test — are spread last and win.
    await db.insert('teachers', {
      uid, name, status: 'verified', verified: true, subjects: ['Mathematics'], curricula: ['WAEC'], bio, yearsExperience: 6,
      whatsapp: '08030001122',
      languages: ['English'],
      location: 'Lagos, Nigeria',
      cities: ['Lagos'],
      lessonModes: ['online'],
      avatar: 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg',
      photoStandardMet: true,
      qualification: 'B.Ed Mathematics',
      qualificationInstitution: 'University of Lagos',
      subjectQualifications: { Mathematics: 'Degree and classroom experience teaching Mathematics' },
      availability: { Monday: ['9:00 AM'] },
      interviewAnswer: 'When I was in secondary school a teacher stayed after class to help me understand mathematics using examples from everyday life, and that patience changed how I saw learning. I have carried that lesson into my own tutoring: when a student loses interest, I connect the topic to their world, break it into small wins, and build confidence step by step until curiosity returns.',
      examBodies: ['WAEC'],
      introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      ...rates,
    });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

// ---------- unit: conversion + classification + pricing ----------

test('unit: FX conversion is the platform constant, minor-to-minor', () => {
  assert.equal(USD_PER_NGN, 0.00065);
  assert.equal(usdMinorToNgnMinor(USD_RATE), USD_COST);
  assert.equal(ngnMinorToUsdMinor(FALLBACK_RATE), 2275);
  assert.equal(usdMinorToNgnMinor(0), null);
  assert.equal(usdMinorToNgnMinor(-5), null);
  assert.equal(ngnMinorToUsdMinor('x'), null);
});

test('unit: classification — stated non-Nigeria only; absent stays local', () => {
  assert.equal(isInternationalCountry('Nigeria'), false);
  assert.equal(isInternationalCountry('nigeria'), false);
  assert.equal(isInternationalCountry('United States'), true);
  assert.equal(isInternationalCountry('United Kingdom'), true);
  assert.equal(isInternationalCountry('Ghana'), true);
  assert.equal(isInternationalCountry('Niger'), true, 'Niger is not Nigeria');
  assert.equal(isInternationalCountry(undefined), false);
  assert.equal(isInternationalCountry(''), false);
  assert.equal(isInternationalCountry(null), false);
  assert.equal(parentIsInternational({ country: 'Canada' }), true);
  assert.equal(parentIsInternational({}), false);
  assert.equal(parentIsInternational(null), false);
});

test('unit: pricing — USD rate only for international parents of USD-rate teachers', () => {
  const slots = [slot('2026-04-01', '9:00 AM'), slot('2026-04-01', '11:00 AM')];
  const usdTeacher = { rate: NGN_RATE, rateUsd: USD_RATE };
  const intl = computeBookingPricing(usdTeacher, slots, { international: true });
  assert.equal(intl.priceCurrency, 'USD');
  assert.equal(intl.costPerSession, USD_COST);
  assert.equal(intl.totalCost, USD_COST * 2);
  assert.equal(intl.rateUsdMinor, USD_RATE);
  assert.equal(intl.fxUsdPerNgn, 0.00065);

  const local = computeBookingPricing(usdTeacher, slots, { international: false });
  assert.equal(local.priceCurrency, 'NGN');
  assert.equal(local.costPerSession, NGN_RATE);
  assert.equal(local.totalCost, NGN_RATE * 2);

  const fallback = computeBookingPricing({ rate: 500000 }, slots, { international: true });
  assert.equal(fallback.priceCurrency, 'NGN');
  assert.equal(fallback.costPerSession, 500000);

  assert.equal(computeBookingPricing({ rate: 0 }, slots, { international: true }), null);
  assert.equal(computeBookingPricing(usdTeacher, [], { international: true }), null);

  assert.deepEqual(bookingPriceStamp(intl), { priceCurrency: 'USD', rateUsdMinor: USD_RATE, fxUsdPerNgn: 0.00065 });
  assert.deepEqual(bookingPriceStamp(local), {});
});

test('unit: effective USD rate — own rate wins, else converted ₦ rate', () => {
  assert.equal(getTeacherRateUsdMinor({ rateUsd: USD_RATE }), USD_RATE);
  assert.equal(getTeacherRateUsdMinor({ rateUsd: 0 }), null);
  assert.equal(getTeacherRateUsdMinor({}), null);
  assert.equal(effectiveRateUsdMinor({ rate: NGN_RATE, rateUsd: USD_RATE }), USD_RATE);
  assert.equal(effectiveRateUsdMinor({ rate: FALLBACK_RATE }), 2275);
  assert.equal(effectiveRateUsdMinor({ rate: 0 }), null);
});

test('unit: rate input normalisation — absent keeps, 0 clears, junk refused', () => {
  assert.deepEqual(normalizeRateUsdMinorInput(undefined), { provided: false, value: null, error: null });
  assert.equal(normalizeRateUsdMinorInput(2000).value, 2000);
  assert.equal(normalizeRateUsdMinorInput(0).value, 0);
  assert.equal(normalizeRateUsdMinorInput('').value, 0);
  assert.ok(normalizeRateUsdMinorInput(-1).error);
  assert.ok(normalizeRateUsdMinorInput('abc').error);
  assert.ok(normalizeRateUsdMinorInput(10000100).error, 'over the sane ceiling');
  assert.equal(normalizeRateUsdMajorInput(20).value, 2000);
  assert.equal(normalizeRateUsdMajorInput('25.50').value, 2550);
  assert.ok(normalizeRateUsdMajorInput(-3).error);
});

// ---------- integration: booking pricing ----------

let usdBookingId;
test('booking: international parent pays the USD rate, converted once, stamped', async () => {
  const balBefore = walletOf(PARENT_INTL).balance;
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: bookBody(TEACHER_USD, PARENT_INTL, [slot('2026-04-06', '9:00 AM')]),
  });
  assert.equal(res.status, 200, res.text);
  usdBookingId = res.json.sessions[0].id;
  const s = sessionOf(usdBookingId);
  assert.equal(s.cost, USD_COST, 'session cost is the converted ₦ amount');
  assert.equal(s.priceCurrency, 'USD');
  assert.equal(s.rateUsdMinor, USD_RATE);
  assert.equal(s.fxUsdPerNgn, 0.00065);
  assert.equal(walletOf(PARENT_INTL).balance, balBefore - USD_COST);
  assert.equal(walletOf(PARENT_INTL).escrow, USD_COST);
});

test('booking: local parent pays the ₦ rate on the same teacher, unstamped', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_NG, 'Parent'),
    body: bookBody(TEACHER_USD, PARENT_NG, [slot('2026-04-06', '11:00 AM')]),
  });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(res.json.sessions[0].id);
  assert.equal(s.cost, NGN_RATE);
  assert.equal(s.priceCurrency, undefined);
  assert.equal(s.rateUsdMinor, undefined);
});

test('booking: a parent with NO country on record defaults to local pricing', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_NOCOUNTRY, 'Parent'),
    body: bookBody(TEACHER_USD, PARENT_NOCOUNTRY, [slot('2026-04-06', '1:00 PM')]),
  });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(res.json.sessions[0].id);
  assert.equal(s.cost, NGN_RATE, 'never retroactively reclassified into the USD price');
  assert.equal(s.priceCurrency, undefined);
});

test('booking: international parent of a no-USD-rate teacher pays the ₦ rate (fallback)', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: bookBody(TEACHER_NGN, PARENT_INTL, [slot('2026-04-07', '9:00 AM')]),
  });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(res.json.sessions[0].id);
  assert.equal(s.cost, 500000);
  assert.equal(s.priceCurrency, undefined);
});

test('booking: multi-slot USD booking totals the converted rate per lesson', async () => {
  const balBefore = walletOf(PARENT_INTL).balance;
  const escBefore = walletOf(PARENT_INTL).escrow;
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: bookBody(TEACHER_USD, PARENT_INTL, [slot('2026-04-08', '9:00 AM'), slot('2026-04-08', '11:00 AM')]),
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.sessions.length, 2);
  for (const s of res.json.sessions) assert.equal(sessionOf(s.id).cost, USD_COST);
  assert.equal(walletOf(PARENT_INTL).balance, balBefore - USD_COST * 2);
  assert.equal(walletOf(PARENT_INTL).escrow, escBefore + USD_COST * 2);
});

test('refund: declining a USD-priced booking returns exactly the ₦ held', async () => {
  const balBefore = walletOf(PARENT_INTL).balance;
  const escBefore = walletOf(PARENT_INTL).escrow;
  const res = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_USD, 'Teacher'),
    body: { sessionId: usdBookingId, action: 'Reject' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(walletOf(PARENT_INTL).balance, balBefore + USD_COST, 'full held ₦ back — no re-conversion, no commission kept');
  assert.equal(walletOf(PARENT_INTL).escrow, escBefore - USD_COST);
});

test('commission: release of a USD-priced lesson splits the converted ₦ 85/15', async () => {
  const book = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: bookBody(TEACHER_USD, PARENT_INTL, [slot('2026-04-09', '9:00 AM')]),
  });
  assert.equal(book.status, 200, book.text);
  const sid = book.json.sessions[0].id;
  const confirm = await api('POST', '/api/sessions/respond', {
    token: tokenFor(TEACHER_USD, 'Teacher'),
    body: { sessionId: sid, action: 'Confirm' },
  });
  assert.equal(confirm.status, 200, confirm.text);

  const teacherBalBefore = walletOf(TEACHER_USD).balance;
  const end = await api('POST', '/api/sessions/end', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: { sessionId: sid, rating: 5, comment: 'Great lesson.', immediateRelease: true },
  });
  assert.equal(end.status, 200, end.text);
  const commission = Math.round(USD_COST * 0.15);
  assert.equal(walletOf(TEACHER_USD).balance, teacherBalBefore + (USD_COST - commission), 'teacher receives 85% of the converted ₦');
  const adminWallet = db.findOne('wallets', w => w.uid === 'admin_1');
  assert.ok(adminWallet && adminWallet.balance >= commission, 'platform keeps 15% of the converted ₦');
});

// ---------- write paths ----------

test('write path: profile save sets, keeps and clears the USD rate; junk is refused', async () => {
  const t = tokenFor(TEACHER_NGN, 'Teacher');
  const save = (body) => api('POST', '/api/teachers/profile', { token: t, body: { uid: TEACHER_NGN, yearsExperience: 6, ...body } });

  const setRes = await save({ rateUsd: 2500 });
  assert.equal(setRes.status, 200, setRes.text);
  assert.equal(db.findOne('teachers', x => x.uid === TEACHER_NGN).rateUsd, 2500);

  const keepRes = await save({ bio: 'Experienced tutor with a long record of excellent lessons.' });
  assert.equal(keepRes.status, 200, keepRes.text);
  assert.equal(db.findOne('teachers', x => x.uid === TEACHER_NGN).rateUsd, 2500, 'absent field keeps the stored rate');

  const badRes = await save({ rateUsd: -50 });
  assert.equal(badRes.status, 400, badRes.text);
  assert.equal(db.findOne('teachers', x => x.uid === TEACHER_NGN).rateUsd, 2500, 'refused value never stored');

  const clearRes = await save({ rateUsd: 0 });
  assert.equal(clearRes.status, 200, clearRes.text);
  assert.equal(db.findOne('teachers', x => x.uid === TEACHER_NGN).rateUsd, 0, 'explicit 0 clears the rate');
});

test('write path: onboard payload builder converts dollars to cents, blank keeps persisted', () => {
  const form = { rate: 4000, rateUsd: '20', subjects: [], curricula: [], availability: {} };
  assert.equal(buildOnboardPayload(form, {}).rateUsd, 2000);
  assert.equal(buildOnboardPayload({ ...form, rateUsd: '' }, { rateUsd: 2500 }).rateUsd, 2500);
  assert.equal(buildOnboardPayload({ ...form, rateUsd: '30' }, { rateUsd: 2500 }).rateUsd, 3000);
  assert.equal(buildOnboardPayload({ ...form, rateUsd: '' }, {}).rateUsd, 0);
});

// ---------- directory: USD filter + slim record ----------

test('directory: USD range filter compares effective rates across mixed rate types', () => {
  const pool = [
    { uid: 'a', rate: NGN_RATE, rateUsd: USD_RATE },       // own USD rate: 2000
    { uid: 'b', rate: 500000 },                            // converted: 325
    { uid: 'c', rate: FALLBACK_RATE },                     // converted: 2275
    { uid: 'd', rate: 0 },                                // no usable rate
  ];
  const inBand = filterDirectoryTeachers(pool, { rateCurrency: 'USD', rateMin: '1501', rateMax: '3000' }).map(t => t.uid);
  assert.deepEqual(inBand.sort(), ['a', 'c'], 'own USD rate and converted fallback both filter by the price actually charged');
  const under = filterDirectoryTeachers(pool, { rateCurrency: 'USD', rateMax: '1500' }).map(t => t.uid);
  assert.deepEqual(under, ['b']);
  const ngnMode = filterDirectoryTeachers(pool, { rateMin: '400000', rateMax: '600000' }).map(t => t.uid);
  assert.deepEqual(ngnMode, ['b'], '₦ mode unchanged without rateCurrency');

  const sorted = sortDirectoryTeachers(
    [{ rate: NGN_RATE, rateUsd: USD_RATE }, { rate: FALLBACK_RATE }, { rate: 500000 }],
    'rate_asc', { rateCurrency: 'USD' });
  assert.deepEqual(sorted.map(t => effectiveRateUsdMinor(t)), [325, 2000, 2275]);

  const slim = toSlimTeacherRecord({ uid: 'a', rate: NGN_RATE, rateUsd: USD_RATE });
  assert.equal(slim.rateUsd, USD_RATE, 'slim card records carry the USD rate');
});

test('directory API: USD band returns the USD-rate and fallback teachers, not the cheap ₦ one', async () => {
  const res = await api('GET', '/api/teachers?page=1&pageSize=50&rateCurrency=USD&rateMin=1501&rateMax=3000');
  assert.equal(res.status, 200, res.text);
  const uids = res.json.teachers.map(t => t.uid);
  assert.ok(uids.includes(TEACHER_USD), 'teacher with a $20 rate is in the $15–$30 band');
  assert.ok(uids.includes(TEACHER_FALLBACK), 'fallback teacher converts into the band');
  assert.ok(!uids.includes(TEACHER_NGN), '₦5,000 teacher (≈$3.25) is not in the band');
  const usdCard = res.json.teachers.find(t => t.uid === TEACHER_USD);
  assert.equal(usdCard.rateUsd, USD_RATE, 'the card payload carries rateUsd');
});

// ---------- copy pins ----------

test('copy pins: the benchmark hint is exact, and both rate forms carry it', () => {
  assert.equal(
    USD_RATE_BENCHMARK_HINT,
    'Tutors on global platforms average $17–$25 per hour. Price for the value you deliver — international parents compare you with tutors worldwide, not with local rates.'
  );
  const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
  for (const rel of ['src/components/TeacherOnboarding.jsx', 'src/components/TeacherDashboard.jsx']) {
    const src = read(rel);
    assert.ok(src.includes('USD_RATE_BENCHMARK_HINT'), `${rel} renders the benchmark hint beside the USD field`);
    assert.ok(src.includes('International Rate (USD)'), `${rel} labels the USD rate field`);
    assert.ok(src.includes('formatNgnRateInUsd'), `${rel} shows the ₦ rate expressed in USD`);
  }
  const directory = read('src/components/TutorDirectory.jsx');
  assert.ok(directory.includes('international rate') && directory.includes('charged in ₦'),
    'cards headline the USD rate with the charged-in-₦ honesty line');
  const modal = read('src/components/BookingModal.jsx');
  assert.ok(modal.includes('teacherRateUsdMinor') && modal.includes('usdMinorToNgnMinor'),
    'the booking modal prices international parents at the converted USD rate, mirroring the server');
});
