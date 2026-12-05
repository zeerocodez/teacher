// Admin Money View — GET /api/admin/money (Emmanuel, 3 Dec 2026).
//
// Contract under test:
//   - Admin-only (401 anonymous, 403 non-admin).
//   - Totals are CURRENT snapshots: parent wallet balances sum the
//     available balance of PARENT wallets only (teacher and admin
//     wallets in the fixture must not inflate it); held in escrow sums
//     escrow over every wallet (the /api/admin/stats definition);
//     retained commission balance is the LEDGER's unswept settled
//     commission (5 Dec 2026 contract change: commission is retained
//     until the manual release; the admin wallet balance — credited
//     at release time by other paths — is no longer the source).
//   - Period flows are Africa/Lagos calendar windows, half-open
//     [start, end): top-ups count only money that actually credited
//     (flagged wallet_topup records excluded, DVA deposits included);
//     booking value counts sessions created in the window whose status
//     is an active booking status; commission earned sums the STORED
//     commission on settled escrow_release records; payouts disbursed
//     sums approved payout_requests by processedAt.
//   - MRR is trailing-30-day commission on released lessons — exact.
//   - A blind source collection nulls exactly the figures it feeds and
//     is named in unavailableCollections — never a fabricated zero.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'admin-money-view-test-key';
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
process.env.DB_WRITE_QUIET_MS = '1';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;

// ── Fake Firestore (same shape as tests/collectionIntegrity.test.js) ──
class FakeFirestore {
  constructor() {
    this.store = new Map();
    this.failGet = new Set();
    this.getDelayMs = new Map();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  collection(name) {
    const self = this;
    return {
      get: async () => {
        const docsAtCall = [...(self.store.get(name) || new Map()).entries()];
        const delay = self.getDelayMs.get(name) || 0;
        if (delay) await new Promise((r) => setTimeout(r, delay));
        if (self.failGet.has(name)) throw new Error(`fake firestore: get('${name}') unavailable`);
        return {
          forEach(cb) {
            for (const [id, data] of docsAtCall) cb({ id, data: () => ({ ...data }) });
          },
        };
      },
      doc: (id) => ({
        set: async (doc) => { self.putDoc(name, id, doc); },
        delete: async () => { self.store.get(name)?.delete(id); },
      }),
    };
  }

  batch() {
    const ops = [];
    return {
      set: (ref, data) => ops.push(() => ref.set(data)),
      delete: (ref) => ops.push(() => ref.delete()),
      commit: async () => { for (const op of ops) await op(); },
    };
  }
}

const fake = new FakeFirestore();

// ── Fixture clockwork (all boundaries derived from the lib's own Lagos
// helpers, so the fixtures are correct on any run date) ───────────────
const { lagosYmd, lagosMidnightUtcMs, resolveMoneyPeriod } = await import('../server/lib/adminMoney.js');

const DAY = 86_400_000;
const nowMs = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const oneHourAgo = iso(nowMs - 3_600_000);
const twoDaysAgo = iso(nowMs - 2 * DAY);
const today = lagosYmd(new Date(nowMs));
const todayStartMs = lagosMidnightUtcMs(today.y, today.m, today.d);
const monthStartMs = lagosMidnightUtcMs(today.y, today.m, 1);
const weekStartMs = resolveMoneyPeriod({ period: 'week' }, new Date(nowMs)).startMs;
// A Lagos day ~40 days before this month began: outside the current
// month and outside the trailing-30-day MRR window on every run date.
const customDayMs = monthStartMs - 40 * DAY;
const customDay = lagosYmd(new Date(customDayMs));
const pad = (n) => String(n).padStart(2, '0');
const customDateStr = `${customDay.y}-${pad(customDay.m)}-${pad(customDay.d)}`;

// ── Staged cloud truth ────────────────────────────────────────────────
fake.putDoc('users', 'mv_admin', { uid: 'mv_admin', email: 'mv-admin@test.local', role: 'Admin', displayName: 'MV Admin', status: 'active' });
fake.putDoc('users', 'mv_parent_a', { uid: 'mv_parent_a', email: 'mv-pa@test.local', role: 'Parent', displayName: 'MV Parent A', status: 'active' });
fake.putDoc('users', 'mv_parent_b', { uid: 'mv_parent_b', email: 'mv-pb@test.local', role: 'Parent', displayName: 'MV Parent B', status: 'active' });
fake.putDoc('users', 'mv_teacher', { uid: 'mv_teacher', email: 'mv-t@test.local', role: 'Teacher', displayName: 'MV Teacher', status: 'active' });

fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });

// Wallets: two parents (800000 total balance), one teacher and the
// admin wallet (must NOT inflate parent balances), one orphan wallet
// with no user record at all (also excluded).
fake.putDoc('wallets', 'w_pa', { id: 'w_pa', uid: 'mv_parent_a', balance: 500000, escrow: 100000 });
fake.putDoc('wallets', 'w_pb', { id: 'w_pb', uid: 'mv_parent_b', balance: 300000, escrow: 0 });
fake.putDoc('wallets', 'w_t', { id: 'w_t', uid: 'mv_teacher', balance: 999999, escrow: 555 });
fake.putDoc('wallets', 'w_admin', { id: 'w_admin', uid: 'admin_1', balance: 777000, escrow: 0 });
fake.putDoc('wallets', 'w_ghost', { id: 'w_ghost', uid: 'mv_ghost', balance: 424242, escrow: 0 });

const TX = [
  // Credited top-ups one hour ago: card 200000 (no status), DVA 150000,
  // reconciled card 50000. Flagged 900000 did NOT cleanly credit.
  { id: 'tx_t1', type: 'wallet_topup', amount: 200000, fromUserId: 'system', toUserId: 'mv_parent_a', date: oneHourAgo },
  { id: 'tx_t2', type: 'bank_transfer_topup', amount: 150000, fromUserId: 'system', toUserId: 'mv_parent_a', date: oneHourAgo },
  { id: 'tx_t3', type: 'wallet_topup', amount: 900000, status: 'flagged_unresolved_parent', fromUserId: 'system', toUserId: 'mv_parent_a', date: oneHourAgo },
  { id: 'tx_t4', type: 'wallet_topup', amount: 50000, status: 'reconciled', fromUserId: 'system', toUserId: 'mv_parent_b', date: oneHourAgo },
  // Yesterday (Lagos): in trailing windows, never in "today".
  { id: 'tx_t5', type: 'wallet_topup', amount: 111000, fromUserId: 'system', toUserId: 'mv_parent_a', date: iso(todayStartMs - 3_600_000) },
  // Custom-day boundary probes: exactly at start (in), exactly at end
  // (out — half-open), 1ms before start (out).
  { id: 'tx_t6', type: 'wallet_topup', amount: 1000, fromUserId: 'system', toUserId: 'mv_parent_a', date: iso(customDayMs) },
  { id: 'tx_t7', type: 'wallet_topup', amount: 2000, fromUserId: 'system', toUserId: 'mv_parent_a', date: iso(customDayMs + DAY) },
  { id: 'tx_t8', type: 'wallet_topup', amount: 4000, fromUserId: 'system', toUserId: 'mv_parent_a', date: iso(customDayMs - 1) },
  // An admin correction is not income.
  { id: 'tx_reset', type: 'admin_balance_reset', amount: -500000, fromUserId: 'mv_parent_a', toUserId: 'system', date: oneHourAgo },
  // Escrow releases: settled ones carry the split; r5 is not settled.
  { id: 'tx_r1', type: 'escrow_release', status: 'settled', amount: 100000, commission: 15000, payout: 85000, date: oneHourAgo },
  { id: 'tx_r2', type: 'escrow_release', status: 'settled', amount: 200000, commission: 30000, payout: 170000, date: twoDaysAgo, commissionSweepId: 'cmsweep_fixture_swept' },
  { id: 'tx_r3', type: 'escrow_release', status: 'settled', amount: 40000, commission: 5000, payout: 35000, date: iso(nowMs - 29 * DAY) },
  { id: 'tx_r4', type: 'escrow_release', status: 'settled', amount: 999000, commission: 99900, payout: 899100, date: iso(nowMs - 31 * DAY) },
  { id: 'tx_r5', type: 'escrow_release', status: 'pending', amount: 777000, commission: 77700, payout: 699300, date: oneHourAgo },
];
for (const t of TX) fake.putDoc('transactions', t.id, t);

const SESSIONS = [
  { id: 's_1', parentId: 'mv_parent_a', teacherId: 'mv_teacher', cost: 120000, status: 'Pending Confirmation', createdAt: oneHourAgo },
  { id: 's_2', parentId: 'mv_parent_a', teacherId: 'mv_teacher', cost: 80000, status: 'Rejected', createdAt: oneHourAgo },
  { id: 's_3', parentId: 'mv_parent_b', teacherId: 'mv_teacher', cost: 60000, status: 'Scheduled', createdAt: iso(nowMs - 3 * DAY) },
  // Series A: three unreleased lessons + one already released.
  { id: 'sa_1', seriesId: 'series_A', parentId: 'mv_parent_a', teacherId: 'mv_teacher', cost: 10000, status: 'Scheduled', createdAt: twoDaysAgo },
  { id: 'sa_2', seriesId: 'series_A', parentId: 'mv_parent_a', teacherId: 'mv_teacher', cost: 10000, status: 'Scheduled', createdAt: twoDaysAgo },
  { id: 'sa_3', seriesId: 'series_A', parentId: 'mv_parent_a', teacherId: 'mv_teacher', cost: 10000, status: 'Confirmed', createdAt: twoDaysAgo },
  { id: 'sa_4', seriesId: 'series_A', parentId: 'mv_parent_a', teacherId: 'mv_teacher', cost: 10000, status: 'Completed', escrowReleased: true, createdAt: twoDaysAgo },
  // Series B: its only remaining lesson was refunded — not active.
  { id: 'sb_1', seriesId: 'series_B', parentId: 'mv_parent_b', teacherId: 'mv_teacher', cost: 7000, status: 'Refunded', createdAt: twoDaysAgo },
];
for (const s of SESSIONS) fake.putDoc('sessions', s.id, s);

const PAYOUTS = [
  { id: 'pr_1', teacherId: 'mv_teacher', amount: 45000, status: 'approved', requestedAt: twoDaysAgo, processedAt: oneHourAgo },
  { id: 'pr_2', teacherId: 'mv_teacher', amount: 7001, status: 'approved', requestedAt: twoDaysAgo, processedAt: iso(weekStartMs + 3_600_000) },
  { id: 'pr_3', teacherId: 'mv_teacher', amount: 999000, status: 'pending', requestedAt: oneHourAgo },
  { id: 'pr_4', teacherId: 'mv_teacher', amount: 123000, status: 'rejected', requestedAt: twoDaysAgo, processedAt: oneHourAgo },
  { id: 'pr_5', teacherId: 'mv_teacher', amount: 31000, status: 'approved', requestedAt: iso(customDayMs), processedAt: iso(customDayMs + 2 * 3_600_000) },
];
for (const p of PAYOUTS) fake.putDoc('payout_requests', p.id, p);

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const adminToken = jwt.sign({ uid: 'mv_admin', role: 'Admin', email: 'mv-admin@test.local' }, SECRET, { expiresIn: '1h' });
const teacherToken = jwt.sign({ uid: 'mv_teacher', role: 'Teacher', email: 'mv-t@test.local' }, SECRET, { expiresIn: '1h' });
const parentToken = jwt.sign({ uid: 'mv_parent_a', role: 'Parent', email: 'mv-pa@test.local' }, SECRET, { expiresIn: '1h' });

let server;
let base;

before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  dbModule.__stopDbBackgroundSync();
  server?.close();
});

const getMoney = async (query, token) => {
  const res = await fetch(`${base}/api/admin/money${query}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  return { status: res.status, json: await res.json().catch(() => null) };
};

// Independent expectation builder: the fixture-side filter, written
// against the fixture arrays (not the endpoint's internals).
const INACTIVE = new Set(['Cancelled', 'Rejected', 'Refunded', 'Expired']);
const inWin = (isoStr, { startMs, endMs }) => {
  const t = Date.parse(isoStr);
  return t >= startMs && t < endMs;
};
const expectedFlows = (win) => ({
  topupsReceived: TX.filter((t) => (t.type === 'bank_transfer_topup' || (t.type === 'wallet_topup' && !String(t.status || '').startsWith('flagged'))) && inWin(t.date, win)).reduce((s, t) => s + t.amount, 0),
  bookingValue: SESSIONS.filter((s) => !INACTIVE.has(s.status) && inWin(s.createdAt, win)).reduce((s, x) => s + x.cost, 0),
  escrowReleased: TX.filter((t) => t.type === 'escrow_release' && t.status === 'settled' && inWin(t.date, win)).reduce((s, t) => s + t.amount, 0),
  commissionEarned: TX.filter((t) => t.type === 'escrow_release' && t.status === 'settled' && inWin(t.date, win)).reduce((s, t) => s + t.commission, 0),
  payoutsDisbursed: PAYOUTS.filter((p) => p.status === 'approved' && inWin(p.processedAt, win)).reduce((s, p) => s + p.amount, 0),
});

test('auth: anonymous is 401, teacher and parent are 403', async () => {
  const anon = await getMoney('?period=today', null);
  assert.equal(anon.status, 401, JSON.stringify(anon.json));
  const asTeacher = await getMoney('?period=today', teacherToken);
  assert.equal(asTeacher.status, 403, JSON.stringify(asTeacher.json));
  const asParent = await getMoney('?period=today', parentToken);
  assert.equal(asParent.status, 403, JSON.stringify(asParent.json));
});

test('bad periods are 400, never silently reinterpreted', async () => {
  const bad = await getMoney('?period=year', adminToken);
  assert.equal(bad.status, 400, JSON.stringify(bad.json));
  const noDates = await getMoney('?period=custom', adminToken);
  assert.equal(noDates.status, 400, JSON.stringify(noDates.json));
  const reversed = await getMoney(`?period=custom&from=${customDateStr}&to=2020-01-01`, adminToken);
  assert.equal(reversed.status, 400, JSON.stringify(reversed.json));
});

test('totals: parent balances exclude teacher, admin and orphan wallets', async () => {
  const { status, json } = await getMoney('?period=today', adminToken);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.degraded, false);
  assert.deepEqual(json.unavailableCollections, []);
  assert.equal(json.totals.parentWalletBalances, 800000, 'two parent wallets only');
  assert.equal(json.totals.heldInEscrow, 100555, 'escrow summed over every wallet (stats definition)');
  assert.equal(json.totals.commissionBalance, 119900, 'unswept settled commission from the ledger: 15000 + 5000 + 99900 (tx_r2 already swept, pending tx_r5 excluded; the ₦7,770 admin wallet balance is NOT the source)');
  assert.equal(json.commissionRate, 15);
});

test('today (Africa/Lagos): flows are exact, hand-computed', async () => {
  const { status, json } = await getMoney('?period=today', adminToken);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.period.kind, 'today');
  assert.equal(json.period.start, iso(todayStartMs));
  assert.equal(json.flows.topupsReceived, 400000, 'card 200000 + DVA 150000 + reconciled 50000; flagged 900000 and the reset excluded');
  assert.equal(json.flows.bookingValue, 120000, 'only the active booking created today');
  assert.equal(json.flows.escrowReleased, 100000);
  assert.equal(json.flows.commissionEarned, 15000);
  // pr_2 sits at week-start +1h: on a Monday that is inside today too.
  const pr2InToday = inWin(PAYOUTS[1].processedAt, { startMs: todayStartMs, endMs: todayStartMs + DAY });
  assert.equal(json.flows.payoutsDisbursed, 45000 + (pr2InToday ? 7001 : 0));
});

test('week and month flows match the fixture-side expectation', async () => {
  for (const kind of ['week', 'month']) {
    const win = resolveMoneyPeriod({ period: kind }, new Date());
    const { status, json } = await getMoney(`?period=${kind}`, adminToken);
    assert.equal(status, 200, JSON.stringify(json));
    assert.equal(json.period.start, iso(win.startMs), `${kind} start is the Lagos boundary`);
    assert.equal(json.period.end, iso(win.endMs), `${kind} end is the Lagos boundary`);
    assert.deepEqual(json.flows, expectedFlows(win), `${kind} flows`);
  }
});

test('revenue: MRR is exactly the trailing-30-day settled commission', async () => {
  const { status, json } = await getMoney('?period=today', adminToken);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.revenue.mrr, 50000, '15000 (today) + 30000 (−2d) + 5000 (−29d); −31d and unsettled excluded');
  const monthWin = { startMs: monthStartMs, endMs: nowMs + 1 };
  const expectedMtd = TX
    .filter((t) => t.type === 'escrow_release' && t.status === 'settled' && inWin(t.date, monthWin))
    .reduce((s, t) => s + t.commission, 0);
  assert.equal(json.revenue.commissionMonthToDate, expectedMtd);
  assert.equal(json.revenue.activeSeriesCount, 1, 'series A only — series B refunded out');
  assert.equal(json.revenue.bookedRecurringValue, 30000, 'three unreleased series-A lessons; the released one excluded');
});

test('custom range: half-open boundaries are honoured to the millisecond', async () => {
  const { status, json } = await getMoney(`?period=custom&from=${customDateStr}&to=${customDateStr}`, adminToken);
  assert.equal(status, 200, JSON.stringify(json));
  assert.equal(json.period.start, iso(customDayMs));
  assert.equal(json.period.end, iso(customDayMs + DAY));
  assert.equal(json.flows.topupsReceived, 1000, 'the record at exactly start counts; at end and 1ms before start do not');
  assert.equal(json.flows.payoutsDisbursed, 31000);
  assert.equal(json.flows.bookingValue, 0);
  assert.equal(json.flows.escrowReleased, 0);
  assert.equal(json.flows.commissionEarned, 0);
});

test('degraded: a blind transactions collection nulls only its own figures', async () => {
  fake.failGet.add('transactions');
  dbModule.__setCollectionLoadStateForTests('transactions', 'failed');
  try {
    const { status, json } = await getMoney('?period=today', adminToken);
    assert.equal(status, 200, 'the view still answers, flagged degraded');
    assert.equal(json.degraded, true);
    assert.ok(json.unavailableCollections.includes('transactions'));
    assert.equal(json.flows.topupsReceived, null);
    assert.equal(json.flows.escrowReleased, null);
    assert.equal(json.flows.commissionEarned, null);
    assert.equal(json.totals.commissionBalance, null, 'retained commission is ledger-fed: blind transactions nulls it too');
    assert.equal(json.revenue.mrr, null);
    assert.equal(json.revenue.commissionMonthToDate, null);
    // Figures fed by healthy collections stay real — never zeroed.
    assert.equal(json.totals.parentWalletBalances, 800000);
    assert.equal(json.flows.bookingValue, 120000);
    const pr2InToday = inWin(PAYOUTS[1].processedAt, { startMs: todayStartMs, endMs: todayStartMs + DAY });
    assert.equal(json.flows.payoutsDisbursed, 45000 + (pr2InToday ? 7001 : 0));
  } finally {
    fake.failGet.delete('transactions');
    dbModule.__setCollectionLoadStateForTests('transactions', 'failed');
  }
  const healed = await getMoney('?period=today', adminToken);
  assert.equal(healed.json.degraded, false, 'the guard reload heals the view on the next pass');
  assert.equal(healed.json.flows.topupsReceived, 400000);
});
