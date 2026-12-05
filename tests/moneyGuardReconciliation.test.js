// Money-path repair — unit coverage (5 Dec 2026).
//
//   - moneyGuard: refusal on a JSON-fallback instance, refusal when a
//     money collection's load state is not 'ok', pass when healthy.
//   - Canonical wallet resolution: first record wins, duplicates are
//     surfaced, never merged.
//   - Escrow reconciliation: the manny2 pattern (release never landed
//     in the real store) repairs to exactly one clean release;
//     idempotent second run; dry-run writes nothing; ambiguous states
//     refuse without writing.
//   - Demo purge: manifest categories, hard exclusions (Emmanuel's
//     real test family + the real booking), money-in-motion refusal,
//     idempotent apply with an audit record.
//   - sumUnsweptCommission parity with collectUnsweptCommission.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  assertMoneyPathSafe,
  isMoneyGuardError,
  findWalletForUid,
  duplicateWalletUids,
} from '../server/lib/moneyGuard.js';
import { reconcileSessionEscrow } from '../server/lib/escrowReconciliation.js';
import { buildDemoPurgeManifest, applyDemoPurge } from '../server/lib/demoPurge.js';
import { collectUnsweptCommission, sumUnsweptCommission } from '../server/lib/commissionSweep.js';
import { SEED_TEACHERS } from '../src/data/seedTeachers.js';

// ── In-memory fake db (same surface the libs consume) ────────────────
function makeFakeDb(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let seq = 0;
  return {
    store,
    find: (col, fn = () => true) => (store.get(col) || []).filter(fn),
    findOne: (col, fn) => (store.get(col) || []).find(fn) || null,
    insert: async (col, doc) => {
      const rec = { id: doc.id || doc.uid || `rec_${++seq}`, createdAt: new Date().toISOString(), ...doc };
      if (!store.has(col)) store.set(col, []);
      store.get(col).push(rec);
      return rec;
    },
    update: async (col, id, updates) => {
      const arr = store.get(col) || [];
      const i = arr.findIndex((r) => r.id === id || r.uid === id);
      if (i === -1) return null;
      arr[i] = { ...arr[i], ...updates };
      return arr[i];
    },
    delete: async (col, id) => {
      const arr = store.get(col) || [];
      const i = arr.findIndex((r) => r.id === id || r.uid === id);
      if (i === -1) return false;
      arr.splice(i, 1);
      return true;
    },
  };
}

// ── moneyGuard ────────────────────────────────────────────────────────
const OK_STATE = {
  wallets: { status: 'ok' }, transactions: { status: 'ok' },
  sessions: { status: 'ok' }, users: { status: 'ok' },
};

test('guard: fallback instance refuses with a 503 MoneyGuardError', () => {
  assert.throws(
    () => assertMoneyPathSafe({ fellBack: true, loadState: OK_STATE }, 'escrow release'),
    (err) => isMoneyGuardError(err) && err.status === 503 && err.code === 'MONEY_PATH_UNAVAILABLE',
  );
});

test('guard: a money collection that failed to load refuses', () => {
  const blind = { ...OK_STATE, wallets: { status: 'failed' } };
  assert.throws(() => assertMoneyPathSafe({ fellBack: false, loadState: blind }, 'booking wallet debit'), /wallets/);
});

test('guard: healthy state passes; absent bookkeeping is not enforced', () => {
  assert.doesNotThrow(() => assertMoneyPathSafe({ fellBack: false, loadState: OK_STATE }, 'payout request'));
  assert.doesNotThrow(() => assertMoneyPathSafe({ fellBack: false, loadState: {} }, 'payout request'));
  assert.doesNotThrow(() => assertMoneyPathSafe({ fellBack: false, loadState: { reviews: { status: 'failed' } } }, 'payout request'));
});

// ── canonical wallet resolution ──────────────────────────────────────
test('wallets: canonical record is the first; duplicates are surfaced, not merged', () => {
  const db = makeFakeDb({
    wallets: [
      { id: 'w1', uid: 't1', balance: 100, escrow: 0 },
      { id: 'w2', uid: 't1', balance: 850, escrow: 0 },
      { id: 'w3', uid: 't2', balance: 5, escrow: 0 },
    ],
  });
  const { wallet, duplicates } = findWalletForUid(db, 't1');
  assert.equal(wallet.id, 'w1');
  assert.equal(duplicates.length, 1);
  assert.equal(duplicates[0].id, 'w2');
  assert.deepEqual(duplicateWalletUids(db).map((d) => d.uid), ['t1']);
});

// ── reconciliation: the manny2 pattern ───────────────────────────────
function manny2Db() {
  return makeFakeDb({
    platform_config: [{ id: 'default', commissionRate: 15 }],
    sessions: [{
      id: 'sess_manny2', parentId: 'parent_real', teacherId: 'teacher_manny2',
      studentName: 'Tunde', cost: 1000, status: 'Completed',
      fundingSource: 'wallet', escrowReleased: false,
    }],
    wallets: [
      { id: 'w_parent', uid: 'parent_real', balance: 9153, escrow: 1000 },
      { id: 'w_teacher', uid: 'teacher_manny2', balance: 0, escrow: 0 },
      { id: 'w_admin', uid: 'admin_1', balance: 0, escrow: 0 },
    ],
    transactions: [],
    admin_audit: [],
  });
}

test('reconciliation: dry-run plans all five legs and writes nothing', async () => {
  const db = manny2Db();
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x', dryRun: true });
  assert.equal(res.ok, true);
  assert.equal(res.dryRun, true);
  assert.deepEqual(res.plannedLegs.map((l) => l.leg), ['parent_escrow', 'teacher_payout', 'admin_commission', 'ledger_record', 'session_flag']);
  assert.deepEqual(res.expected, { cost: 1000, commission: 150, payout: 850 });
  assert.equal(db.findOne('wallets', (w) => w.uid === 'parent_real').escrow, 1000, 'dry-run moved nothing');
  assert.equal(db.find('transactions').length, 0);
});

test('reconciliation: apply produces exactly one clean release (₦10 → ₦8.50 + ₦1.50)', async () => {
  const db = manny2Db();
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  assert.equal(res.ok, true);
  assert.equal(res.applied.length, 5);
  assert.equal(db.findOne('wallets', (w) => w.uid === 'parent_real').escrow, 0, 'parent escrow ₦10 → ₦0');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'parent_real').balance, 9153, 'parent balance untouched');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'teacher_manny2').balance, 850, 'teacher canonical wallet ₦0 → ₦8.50');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'admin_1').balance, 150, 'admin commission ₦1.50 retained');
  assert.equal(db.findOne('sessions', (s) => s.id === 'sess_manny2').escrowReleased, true);
  const settled = db.find('transactions', (t) => t.type === 'escrow_release' && t.status === 'settled');
  assert.equal(settled.length, 1, 'exactly one settled release record');
  assert.equal(settled[0].commission, 150);
  assert.equal(db.find('transactions', (t) => t.type === 'escrow_reconciliation').length, 3, 'one auditable correction per money leg');
  assert.equal(db.find('admin_audit', (a) => a.action === 'escrow_reconciliation').length, 1, 'audit record written');
});

test('reconciliation: second run is a no-op (idempotent)', async () => {
  const db = manny2Db();
  await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  const txCount = db.find('transactions').length;
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.applied, []);
  assert.equal(db.find('transactions').length, txCount, 'no new records');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'teacher_manny2').balance, 850, 'no double credit');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'parent_real').escrow, 0, 'no double debit');
});

test('reconciliation: a healthy release is a clean nothing-to-do', async () => {
  const db = manny2Db();
  await db.update('sessions', 'sess_manny2', { escrowReleased: true });
  await db.update('wallets', 'w_parent', { escrow: 0 });
  await db.update('wallets', 'w_teacher', { balance: 850 });
  await db.insert('transactions', { type: 'escrow_release', status: 'settled', sessionId: 'sess_manny2', amount: 1000, commission: 150, payout: 850 });
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  assert.equal(res.ok, true);
  assert.equal(res.nothingToDo, true);
  assert.equal(db.findOne('wallets', (w) => w.uid === 'teacher_manny2').balance, 850);
});

test('reconciliation: flag claimed with no ledger refuses and writes nothing', async () => {
  const db = manny2Db();
  await db.update('sessions', 'sess_manny2', { escrowReleased: true });
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  assert.equal(res.ok, false);
  assert.equal(res.ambiguous, true);
  assert.equal(db.find('transactions').length, 0, 'nothing written');
  assert.equal(db.findOne('wallets', (w) => w.uid === 'teacher_manny2').balance, 0);
});

test('reconciliation: a funded duplicate teacher wallet refuses (no automatic merge)', async () => {
  const db = manny2Db();
  await db.insert('wallets', { uid: 'teacher_manny2', balance: 850, escrow: 0 });
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  assert.equal(res.ok, false);
  assert.equal(res.ambiguous, true);
  assert.match(res.message, /duplicate/i);
});

test('reconciliation: settled split that disagrees with the session cost refuses', async () => {
  const db = manny2Db();
  await db.insert('transactions', { type: 'escrow_release', status: 'settled', sessionId: 'sess_manny2', amount: 1000, commission: 100, payout: 900 });
  const res = await reconcileSessionEscrow(db, { sessionId: 'sess_manny2', adminUid: 'admin_x' });
  assert.equal(res.ok, false);
  assert.equal(res.ambiguous, true);
});

test('reconciliation: missing session is a clean 404-shaped refusal', async () => {
  const db = manny2Db();
  const res = await reconcileSessionEscrow(db, { sessionId: 'nope', adminUid: 'admin_x' });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'session_not_found');
});

// ── demo purge ────────────────────────────────────────────────────────
function purgeDb() {
  const [seedA, seedB] = SEED_TEACHERS;
  return makeFakeDb({
    users: [
      { uid: 'teacher_1', email: 'teacher@eduvista.com', role: 'Teacher' },
      { uid: 'parent_1', email: 'parent@eduvista.com', role: 'Parent' },
      { uid: 'student_1', email: 'student@eduvista.com', role: 'Student' },
      { uid: 'owner_admin', email: 'zeerocodes@gmail.com', role: 'Admin' },
      { uid: 'parent_real', email: 'solutionboxx1@gmail.com', role: 'Parent' },
      { uid: 'user_1796374620179_c65f8964', email: 'effiong.nuel@gmail.com', role: 'Teacher' },
      { uid: seedB.uid, email: 'real-teacher@test.local', role: 'Teacher' },
    ],
    teachers: [
      { uid: 'teacher_1', name: 'Mr. Adebayo Okafor' },
      { uid: seedA.uid, name: seedA.name },
      { uid: seedB.uid, name: seedB.name },
    ],
    parents: [{ uid: 'parent_1' }],
    students: [{ uid: 'student_1', parentUid: 'parent_1', name: 'Tunde Okafor' }],
    wallets: [{ id: 'w_t1', uid: 'teacher_1', balance: 8500000, escrow: 0 }],
    sessions: [
      { id: 'demo_sess_old', parentId: 'parent_1', teacherId: 'teacher_1', studentId: 'student_1', status: 'Cancelled', cost: 5000, escrowReleased: false },
      { id: 'real_booking', parentId: 'parent_real', teacherId: 'user_1796374620179_c65f8964', studentName: 'Tunde', status: 'Completed', cost: 1000, escrowReleased: false },
    ],
    assignments: [
      { id: 'demo_asg', teacherId: 'teacher_1', studentName: 'Tunde Okafor', status: 'Pending' },
      { id: 'real_asg', teacherId: 'user_1796374620179_c65f8964', studentName: 'Tunde', status: 'Pending' },
    ],
    notifications: [{ id: 'n1', userId: 'teacher_1' }],
    admin_audit: [],
  });
}

test('purge manifest: demo footprint in, real family + real booking hard-excluded', () => {
  const db = purgeDb();
  const m = buildDemoPurgeManifest(db);
  assert.deepEqual(m.sessions.purgeable.map((s) => s.id), ['demo_sess_old']);
  assert.deepEqual(m.sessions.blocked, []);
  assert.deepEqual(m.assignments.purgeable.map((a) => a.id), ['demo_asg']);
  assert.ok(m.userSideFootprint.teacher_1.wallets[0].balance === 8500000, 'seeded demo wallet inventoried, not deleted by the purge');
  const ghostUids = m.seedTeacherGhosts.map((g) => g.uid);
  const [seedA, seedB] = SEED_TEACHERS;
  assert.ok(ghostUids.includes(seedA.uid), 'seed-listed record with no user/session is a ghost');
  assert.ok(!ghostUids.includes(seedB.uid), 'seed-listed record WITH a real user account is never a ghost');
});

test('purge apply: removes only sessions/assignments, audits, and is idempotent', async () => {
  const db = purgeDb();
  const res = await applyDemoPurge(db, { adminUid: 'owner_admin' });
  assert.equal(res.ok, true);
  assert.deepEqual(res.removed, { sessions: 1, assignments: 1 });
  assert.equal(db.findOne('sessions', (s) => s.id === 'demo_sess_old'), null);
  assert.ok(db.findOne('sessions', (s) => s.id === 'real_booking'), 'the real ₦10 booking is untouched');
  assert.ok(db.findOne('users', (u) => u.uid === 'teacher_1'), 'user records are NOT the purge\'s job (guarded endpoint cascade)');
  assert.equal(db.find('admin_audit', (a) => a.action === 'demo_purge').length, 1);
  const again = await applyDemoPurge(db, { adminUid: 'owner_admin' });
  assert.deepEqual(again.removed, { sessions: 0, assignments: 0 }, 'second run removes nothing');
});

test('purge apply: refuses outright while a targeted session has money in motion', async () => {
  const db = purgeDb();
  await db.insert('sessions', { id: 'demo_sess_live', parentId: 'parent_1', teacherId: 'teacher_1', status: 'Scheduled', cost: 5000, escrowReleased: false });
  const m = buildDemoPurgeManifest(db);
  assert.deepEqual(m.sessions.blocked.map((s) => s.id), ['demo_sess_live']);
  const res = await applyDemoPurge(db, { adminUid: 'owner_admin' });
  assert.equal(res.ok, false);
  assert.equal(res.refused, true);
  assert.ok(db.findOne('sessions', (s) => s.id === 'demo_sess_old'), 'nothing was deleted by the refused run');
});

// ── unswept commission parity ────────────────────────────────────────
test('sumUnsweptCommission matches collectUnsweptCommission on the same records', () => {
  const tx = [
    { id: 'a', type: 'escrow_release', status: 'settled', commission: 150 },
    { id: 'b', type: 'escrow_release', status: 'settled', commission: 300, commissionSweepId: 'cmsweep_1' },
    { id: 'c', type: 'escrow_release', status: 'pending', commission: 999 },
    { id: 'd', type: 'escrow_release', status: 'settled', commission: 0 },
    { id: 'e', type: 'wallet_topup', status: 'settled', commission: 500 },
  ];
  const db = makeFakeDb({ transactions: tx });
  assert.equal(sumUnsweptCommission(tx), 150);
  assert.equal(collectUnsweptCommission(db).totalMinor, 150);
});
