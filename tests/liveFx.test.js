// Live FX tests (Emmanuel, 4 Dec 2026: "Can we use live FX rates?").
// Dual pricing shipped on the fxEquivalents constant ($1 ≈ ₦1,538.46);
// the live reference rate the same day was $1 ≈ ₦1,366.17 — an ~11%
// drift mispricing every converted figure. server/lib/fxRates.js is
// now the one FX source: open.er-api.com (keyless, serves NGN),
// cached server-side, with a fallback ladder — fresh cache → fresh
// fetch → last-good (stale, stamped honestly) → the constant — so an
// FX outage never blocks a booking or blanks a price.
//
// The provider is stubbed throughout (the service's test seams, the
// __setMongoForTests pattern): no test in this file touches the
// network, and while a stub is installed the service is hermetic — it
// neither reads nor writes the persisted snapshot — so parallel
// suites sharing one data dir cannot leak rates into each other.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'live-fx-test-secret';
process.env.DB_ENCRYPTION_KEY = 'live-fx-test-key';
process.env.CRON_SECRET = 'live-fx-test-cron';

const fxRates = await import('../server/lib/fxRates.js');
const {
  getFxRates, constantFxSnapshot,
  FX_SOURCE_LIVE, FX_SOURCE_CONSTANT, FX_CACHE_TTL_MS, FX_RETRY_BACKOFF_MS,
  __setFxProviderForTests, __setFxNowForTests, __resetFxForTests,
} = fxRates;
const { computeBookingPricing, bookingPriceStamp } = await import('../server/lib/dualPricing.js');
const { formatIndicativeEquivalent } = await import('../src/utils/fxEquivalents.js');
const clientDual = await import('../src/utils/dualPricing.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const LIVE_NGN = 1400;                       // stubbed provider: $1 = ₦1,400
const LIVE_USD_PER_NGN = 1 / LIVE_NGN;
const USD_RATE = 2000;                       // $20.00/hr
const LIVE_COST = 2800000;                   // round(2000 × 1400) kobo = ₦28,000
const CONSTANT_COST = 3076923;               // round(2000 / 0.00065) kobo
const FALLBACK_NGN_RATE = 2100000;           // ₦21,000/hr → 1500¢ at live, 1365¢ at constant
const T0 = Date.parse('2026-12-04T12:00:00.000Z');

const livePayload = (ngn = LIVE_NGN) => ({
  result: 'success',
  base_code: 'USD',
  time_last_update_utc: 'Fri, 04 Dec 2026 00:02:32 +0000',
  rates: { USD: 1, NGN: ngn, GBP: 0.770898, EUR: 0.924132, GHS: 11.892557, CAD: 1.426579 },
});

function fakeDb() {
  const collections = new Map();
  return {
    collections,
    findOne(collection, pred) {
      return (collections.get(collection) || []).find(pred) || null;
    },
    async insert(collection, rec) {
      const arr = collections.get(collection) || [];
      arr.push(rec);
      collections.set(collection, arr);
      return rec;
    },
    async update(collection, id, fields) {
      const rec = (collections.get(collection) || []).find(r => r.id === id);
      if (rec) Object.assign(rec, fields);
      return rec;
    },
  };
}

// Install a provider stub + a controllable clock; returns the counters.
// Persistence-ladder tests pass { hermetic: false } with their own fake
// db; everything else runs hermetic (the shared store is never touched).
function stubService(providerImpl, opts) {
  __resetFxForTests();
  const state = { calls: 0, now: T0 };
  __setFxProviderForTests(async () => { state.calls += 1; return providerImpl(); }, opts);
  __setFxNowForTests(() => state.now);
  return state;
}

// ---------- unit: the fallback ladder ----------

test('fx service: fresh fetch resolves live rates and persists the snapshot', async () => {
  const state = stubService(() => livePayload(), { hermetic: false });
  const db = fakeDb();
  const snap = await getFxRates(db);
  assert.equal(snap.source, FX_SOURCE_LIVE);
  assert.equal(snap.rates.NGN, LIVE_NGN);
  assert.equal(snap.usdPerNgn, LIVE_USD_PER_NGN);
  assert.equal(snap.perNgn.GBP, 0.770898 / LIVE_NGN);
  assert.equal(snap.fetchedAt, new Date(T0).toISOString());
  assert.equal(snap.providerUpdatedAt, 'Fri, 04 Dec 2026 00:02:32 +0000');
  assert.equal(snap.stale, false);
  assert.equal(state.calls, 1);
  const persisted = (db.collections.get('fx_rates') || [])[0];
  assert.ok(persisted, 'snapshot persisted for other instances');
  assert.equal(persisted.rates.NGN, LIVE_NGN);
  // Within the TTL the cache serves — no second fetch.
  const again = await getFxRates(db);
  assert.equal(again.usdPerNgn, LIVE_USD_PER_NGN);
  assert.equal(state.calls, 1);
});

test('fx service: provider down past the TTL serves the last-good rate, marked stale', async () => {
  let down = false;
  const state = stubService(() => { if (down) throw new Error('provider down'); return livePayload(); }, { hermetic: false });
  const db = fakeDb();
  const fresh = await getFxRates(db);
  assert.equal(fresh.stale, false);
  state.now = T0 + FX_CACHE_TTL_MS + 60000;
  down = true;
  const stale = await getFxRates(db);
  assert.equal(stale.source, FX_SOURCE_LIVE);
  assert.equal(stale.usdPerNgn, LIVE_USD_PER_NGN, 'the last-good rate, not a fallback guess');
  assert.equal(stale.stale, true);
  assert.equal(stale.fetchedAt, new Date(T0).toISOString(), 'its age is visible, never hidden');
});

test('fx service: provider down with nothing cached lands on the constant', async () => {
  stubService(() => { throw new Error('provider down'); });
  const snap = await getFxRates(fakeDb());
  assert.equal(snap.source, FX_SOURCE_CONSTANT);
  assert.equal(snap.usdPerNgn, 0.00065);
  assert.equal(snap.fetchedAt, null);
  assert.equal(snap.stale, false);
  assert.deepEqual(snap, constantFxSnapshot());
});

test('fx service: a garbage provider payload is a failed fetch, not a rate', async () => {
  stubService(() => ({ result: 'success', rates: { USD: 1, GBP: 0.77 } })); // no NGN at all
  assert.equal((await getFxRates(fakeDb())).source, FX_SOURCE_CONSTANT);
  stubService(() => livePayload(5)); // NGN present but absurd (below the sane band)
  assert.equal((await getFxRates(fakeDb())).source, FX_SOURCE_CONSTANT);
  stubService(() => ({ result: 'error', 'error-type': 'unsupported-code' }));
  assert.equal((await getFxRates(fakeDb())).source, FX_SOURCE_CONSTANT);
});

test('fx service: a fresh persisted snapshot serves without fetching; a stale one is marked', async () => {
  const db = fakeDb();
  await db.insert('fx_rates', {
    id: 'usd-latest',
    rates: { NGN: 1500, GBP: 0.75, EUR: 0.9, GHS: 12, CAD: 1.4 },
    usdPerNgn: 1 / 1500,
    perNgn: { USD: 1 / 1500, GBP: 0.0005, EUR: 0.0006, GHS: 0.008, CAD: 0.00094 },
    source: FX_SOURCE_LIVE,
    fetchedAt: new Date(T0).toISOString(),
    providerUpdatedAt: 'Fri, 04 Dec 2026 00:02:32 +0000',
  });
  const state = stubService(() => { throw new Error('provider down'); }, { hermetic: false });
  state.now = T0 + 60 * 60 * 1000; // 1h old — inside the TTL
  const fresh = await getFxRates(db);
  assert.equal(fresh.usdPerNgn, 1 / 1500);
  assert.equal(fresh.stale, false);
  assert.equal(state.calls, 0, 'a fresh persisted snapshot needs no fetch');
  state.now = T0 + FX_CACHE_TTL_MS + 1000; // past the TTL, provider still down
  const stale = await getFxRates(db);
  assert.equal(stale.usdPerNgn, 1 / 1500);
  assert.equal(stale.stale, true);
});

test('fx service: a failed fetch backs off instead of taxing every read', async () => {
  const state = stubService(() => { throw new Error('provider down'); });
  const db = fakeDb();
  await getFxRates(db);
  await getFxRates(db);
  assert.equal(state.calls, 1, 'second read inside the backoff window does not re-fetch');
  state.now = T0 + FX_RETRY_BACKOFF_MS + 1000;
  await getFxRates(db);
  assert.equal(state.calls, 2, 'after the backoff the provider is retried');
});

// ---------- unit: booking pricing + stamp at a resolved rate ----------

test('fx pricing: a USD booking converts at the resolved live rate and stamps its provenance', () => {
  const fx = {
    usdPerNgn: LIVE_USD_PER_NGN,
    source: FX_SOURCE_LIVE,
    fetchedAt: new Date(T0).toISOString(),
    stale: false,
  };
  const teacher = { rate: 350000, rateUsd: USD_RATE };
  const pricing = computeBookingPricing(teacher, [{ day: 'Some Day', time: '9:00 AM' }], { international: true, fx });
  assert.equal(pricing.costPerSession, LIVE_COST);
  assert.equal(pricing.fxUsdPerNgn, LIVE_USD_PER_NGN);
  assert.deepEqual(bookingPriceStamp(pricing), {
    priceCurrency: 'USD',
    rateUsdMinor: USD_RATE,
    fxUsdPerNgn: LIVE_USD_PER_NGN,
    fxSource: FX_SOURCE_LIVE,
    fxFetchedAt: new Date(T0).toISOString(),
  });
  const staleStamp = bookingPriceStamp(computeBookingPricing(teacher, [{ day: 'Some Day', time: '9:00 AM' }], {
    international: true, fx: { ...fx, stale: true },
  }));
  assert.equal(staleStamp.fxStale, true, 'a stale rate stamps its staleness');
});

test('fx pricing: client helpers convert at an explicit rate and default to the constant', () => {
  assert.equal(clientDual.usdMinorToNgnMinor(USD_RATE, LIVE_USD_PER_NGN), LIVE_COST);
  assert.equal(clientDual.ngnMinorToUsdMinor(FALLBACK_NGN_RATE, LIVE_USD_PER_NGN), 1500);
  assert.equal(clientDual.effectiveRateUsdMinor({ rate: FALLBACK_NGN_RATE }, LIVE_USD_PER_NGN), 1500);
  assert.equal(clientDual.usdMinorToNgnMinor(USD_RATE), CONSTANT_COST, 'no rate supplied ⇒ the constant');
  assert.equal(
    formatIndicativeEquivalent(400000, { GBP: 0.0004, USD: 0.0008 }),
    '≈ £1.60 · $3.20 · charged in ₦',
    'card equivalents derive from the live per-₦ rates when supplied',
  );
  assert.equal(
    formatIndicativeEquivalent(400000, { USD: 0.0008 }),
    '≈ £2.00 · $3.20 · charged in ₦',
    'a currency the live map lacks falls back to the constant, never to nothing',
  );
});

// ---------- integration: the real app on a stubbed provider ----------

const SECRET = process.env.JWT_SECRET;
const RUN = `fx${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });
const PARENT_INTL = `${RUN}_parent_intl`;
const TEACHER_USD = `${RUN}_teacher_usd`;
const TEACHER_FALLBACK = `${RUN}_teacher_fallback`;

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
const sessionOf = (id) => db.findOne('sessions', s => s.id === id);

// Point the service at the live stub with the real clock — the state
// the API tests below run against (unit tests above installed their
// own stubs and clocks).
function useLiveStub() {
  __resetFxForTests();
  __setFxProviderForTests(async () => livePayload());
}

before(async () => {
  useLiveStub();
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  const bio = 'Experienced tutor with a long record of excellent lessons.';
  await db.insert('users', { uid: PARENT_INTL, email: `${PARENT_INTL}@test.local`, displayName: 'Pat Parent', role: 'Parent', status: 'active', country: 'United States' });
  await db.insert('parents', { uid: PARENT_INTL, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'United States', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT_INTL, balance: 100000000, escrow: 0 });
  for (const [uid, name, rates] of [
    [TEACHER_USD, 'Uma Usd', { rate: 350000, rateUsd: USD_RATE }],
    [TEACHER_FALLBACK, 'Funmi Fallback', { rate: FALLBACK_NGN_RATE }],
  ]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Teacher', status: 'active', country: 'Nigeria' });
    // Complete staged application (5 Dec 2026 verification redesign) —
    // the public directory features only registration-complete teachers.
    await db.insert('teachers', {
      uid, name, status: 'verified', verified: true, subjects: ['Mathematics'], curricula: ['WAEC'], bio, yearsExperience: 6,
      whatsapp: '08030000000', languages: ['English'], location: 'Lagos, Nigeria', cities: ['Lagos'], lessonModes: ['online'],
      qualification: 'B.Sc Mathematics', qualificationInstitution: 'University of Lagos',
      subjectQualifications: { Mathematics: 'Degree in Mathematics and years teaching it' },
      availability: { Monday: ['9:00 AM'] },
      interviewAnswer: 'I started tutoring after helping a struggling student find confidence in mathematics through patient, story-based lessons. That experience taught me to meet every learner where they are, build from what interests them, and keep going until the idea truly clicks for them.',
      examBodies: ['WAEC'],
      introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      photoStandardMet: true,
      ...rates,
    });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
});

after(async () => {
  __resetFxForTests();
  if (server) await new Promise(r => server.close(r));
});

test('api: GET /api/fx serves the resolved live rate with its provenance', async () => {
  useLiveStub(); // unit tests above leave their own stubs/clocks behind
  const res = await api('GET', '/api/fx');
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.source, FX_SOURCE_LIVE);
  assert.equal(res.json.rates.NGN, LIVE_NGN);
  assert.ok(Math.abs(res.json.usdPerNgn - LIVE_USD_PER_NGN) < 1e-12);
  assert.ok(res.json.fetchedAt, 'fetchedAt is served, not hidden');
  assert.equal(res.json.stale, false);
});

test('api: an international booking converts at the live rate and stamps source + fetched-at', async () => {
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: { teacherId: TEACHER_USD, teacherName: 'Teacher', parentId: PARENT_INTL, studentName: 'Kid', slots: [{ day: 'Some Day', dateString: '2026-04-06', time: '9:00 AM' }] },
  });
  assert.equal(res.status, 200, res.text);
  const s = sessionOf(res.json.sessions[0].id);
  assert.equal(s.cost, LIVE_COST, 'held ₦ is the USD rate at the LIVE rate, not the constant');
  assert.equal(s.priceCurrency, 'USD');
  assert.ok(Math.abs(s.fxUsdPerNgn - LIVE_USD_PER_NGN) < 1e-12);
  assert.equal(s.fxSource, FX_SOURCE_LIVE);
  assert.ok(s.fxFetchedAt, 'the stamp records when the rate was fetched');
  assert.equal(s.fxStale, undefined, 'a fresh rate stamps no staleness');
});

test('api: USD directory bands compare fallback ₦ rates at the live rate', async () => {
  // ₦21,000/hr converts to 1500¢ at the live rate (inside 1400–1500)
  // but 1365¢ at the constant (outside it): inclusion here is only
  // possible if the directory converted at the live rate.
  const res = await api('GET', '/api/teachers?page=1&pageSize=50&rateCurrency=USD&rateMin=1400&rateMax=1500');
  assert.equal(res.status, 200, res.text);
  const uids = (res.json.teachers || []).map(t => t.uid);
  assert.ok(uids.includes(TEACHER_FALLBACK), `fallback teacher must appear in the live-rate band (got ${uids.join(',')})`);
});

test('api: with the provider down a booking still lands — at the constant, stamped as such', async () => {
  __resetFxForTests();
  __setFxProviderForTests(async () => { throw new Error('provider down'); });
  const res = await api('POST', '/api/sessions/book', {
    token: tokenFor(PARENT_INTL, 'Parent'),
    body: { teacherId: TEACHER_USD, teacherName: 'Teacher', parentId: PARENT_INTL, studentName: 'Kid', slots: [{ day: 'Some Day', dateString: '2026-04-07', time: '9:00 AM' }] },
  });
  assert.equal(res.status, 200, res.text, 'an FX outage never blocks a booking');
  const s = sessionOf(res.json.sessions[0].id);
  assert.equal(s.cost, CONSTANT_COST);
  assert.equal(s.fxSource, FX_SOURCE_CONSTANT, 'the stamp admits the rate is the constant');
  assert.equal(s.fxFetchedAt, null);
  const fxRes = await api('GET', '/api/fx');
  assert.equal(fxRes.json.source, FX_SOURCE_CONSTANT, 'the public read is honest about the fallback too');
  useLiveStub();
});
