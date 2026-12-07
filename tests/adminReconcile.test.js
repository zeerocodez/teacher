// Single Reconciliation Point — engine coverage (7 Dec 2026).
//
// GET /api/admin/reconcile lines the platform's money records up
// against live Paystack data and reports discrepancy-first. These
// tests pin the contract with Paystack doubled:
//   1. a fully consistent world reconciles green (overall 'pass');
//   2. a payout recorded paid whose transfer is ABSENT from a
//      fully-scanned transfers list is a 'no_transfer_at_paystack'
//      discrepancy — the false-"paid" shape;
//   3. a payout recorded 'approved' with a non-final transferStatus
//      (the exact 7 Dec 'otp' incident shape) is a discrepancy from
//      the record alone, no Paystack read needed;
//   4. Paystack unreachable → the affected checks read 'unverified',
//      NEVER a pass and NEVER a fabricated discrepancy;
//   5. a successful Paystack transfer with no platform record is an
//      orphan discrepancy;
//   6. a sweep marked successful with stamped ledger records but no
//      transfer at Paystack is a commission-truth discrepancy, and
//      the Flutterwave manual-confirmation line carries the
//      platform-side totals;
//   7. a non-final payout is listed by Processing-is-fresh with its
//      real Paystack presence and age.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { computeAdminReconciliation } = await import('../server/lib/adminReconcile.js');

// ── Fakes (the commissionSweep.test.js in-memory db pattern) ──────────

const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
  findOne: (name, fn) => (collections[name] || []).find(fn) || null,
  insert: async (name, doc) => {
    const row = { createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...doc };
    (collections[name] ||= []).push(row);
    return row;
  },
  update: async (name, id, updates) => {
    const rows = collections[name] || [];
    const idx = rows.findIndex((r) => r.id === id || r.uid === id);
    if (idx === -1) return null;
    rows[idx] = { ...rows[idx], ...updates, updatedAt: new Date().toISOString() };
    return rows[idx];
  },
});

const NOW = new Date();
const iso = (msAgo = 3_600_000) => new Date(NOW.getTime() - msAgo).toISOString();

// Programmable reconcile-Paystack double. The transfers list is a
// single page scanned to its end (pageCount === page) unless an error
// is programmed, mirroring the hardened client's outcome contract.
const makePaystack = ({ transfers = [], balanceMinor = 11150, settlements = [], transfersError = null, balanceError = null, settlementsError = null } = {}) => ({
  simulated: false,
  blocked: false,
  fetchBalance: async () => {
    if (balanceError) throw balanceError;
    return { outcome: 'ok', availableMinor: balanceMinor, currency: 'NGN' };
  },
  listTransfersPage: async ({ page = 1 } = {}) => {
    if (transfersError) {
      return { outcome: 'error', httpStatus: 500, paystackStatus: false, message: transfersError, transfers: [], meta: { page, pageCount: page, total: 0 } };
    }
    return { outcome: 'ok', httpStatus: 200, paystackStatus: true, message: 'Transfers retrieved', transfers, meta: { page, pageCount: page, total: transfers.length } };
  },
  fetchSettlementsPage: async ({ page = 1 } = {}) => {
    if (settlementsError) {
      return { outcome: 'error', httpStatus: 500, paystackStatus: false, message: settlementsError, settlements: [], meta: { page, pageCount: page, total: 0 } };
    }
    return { outcome: 'ok', httpStatus: 200, paystackStatus: true, message: 'Settlements retrieved', settlements, meta: { page, pageCount: page, total: settlements.length } };
  },
});

// The consistent world: ₦1,000 topped up; ₦300 in the parent's
// balance, ₦100 in escrow, ₦200 in the teacher's wallet, ₦100 of
// commission retained in the admin wallet, ₦300 paid out to the
// teacher's bank with a verified successful transfer. Conservation
// balances exactly: 100000 = 30000 + 10000 + 20000 + 10000 + 30000.
const baseCollections = () => ({
  users: [
    { uid: 'parent1', role: 'Parent', name: 'Parent One' },
    { uid: 'teacher1', role: 'Teacher', name: 'Teacher One' },
    { uid: 'admin_1', role: 'Admin', name: 'Admin' },
  ],
  wallets: [
    { id: 'w_parent', uid: 'parent1', balance: 30000, escrow: 10000 },
    { id: 'w_teacher', uid: 'teacher1', balance: 20000, escrow: 0 },
    { id: 'w_admin', uid: 'admin_1', balance: 10000, escrow: 0 },
  ],
  transactions: [
    { id: 'tx_topup', type: 'wallet_topup', amount: 100000, status: 'completed', date: iso() },
    { id: 'tx_release', type: 'escrow_release', status: 'settled', amount: 30000, commission: 10000, payout: 20000, date: iso() },
  ],
  sessions: [],
  payout_requests: [
    {
      id: 'po_1', teacherId: 'teacher1', amount: 30000, status: 'approved',
      transferStatus: 'success', transferReference: 'ref_po_1',
      requestedAt: iso(), processedAt: iso(),
      bankDetails: { accountNumber: '0123456789', bankCode: '058', bankName: 'GTBank' },
    },
  ],
  commission_sweeps: [],
});

const goodTransfer = {
  reference: 'ref_po_1', amount: 30000, status: 'success', createdAt: iso(),
  recipient: { details: { account_number: '0123456789' } },
};

const checkById = (report, id) => report.checks.find((c) => c.id === id);

test('1. a fully consistent world reconciles green', async () => {
  const db = fakeDb(baseCollections());
  const report = await computeAdminReconciliation({
    db, paystack: makePaystack({ transfers: [goodTransfer] }), env: {}, now: NOW,
  });
  assert.equal(report.overall, 'pass');
  for (const check of report.checks) {
    assert.equal(check.status, 'pass', `${check.id} should pass: ${check.summary}`);
  }
  assert.equal(report.accounts.parentWalletBalances, 30000);
  assert.equal(report.accounts.heldInEscrow, 10000);
  assert.equal(report.accounts.teacherWalletBalances, 20000);
  assert.equal(report.accounts.retainedCommission, 10000);
  assert.equal(report.external.paystackBalance.availableMinor, 11150);
  assert.equal(report.external.transfers.exhausted, true);
  const conservation = checkById(report, 'conservation');
  assert.equal(conservation.residualMinor, 0);
  assert.equal(conservation.components.payoutsOut, 30000);
});

test('2. paid payout with NO transfer in a fully-scanned list is a discrepancy', async () => {
  const db = fakeDb(baseCollections());
  const report = await computeAdminReconciliation({
    db, paystack: makePaystack({ transfers: [] }), env: {}, now: NOW,
  });
  const paid = checkById(report, 'paid_means_paid');
  assert.equal(paid.status, 'fail');
  assert.equal(paid.discrepancies.length, 1);
  assert.equal(paid.discrepancies[0].kind, 'no_transfer_at_paystack');
  assert.equal(paid.discrepancies[0].id, 'po_1');
  assert.equal(report.overall, 'fail');
});

test('3. approved with a non-final transferStatus is a discrepancy from the record alone', async () => {
  const collections = baseCollections();
  collections.payout_requests[0].transferStatus = 'otp';
  const db = fakeDb(collections);
  // Even with Paystack perfectly readable and the transfer present and
  // successful, the stored record does not show a verified success —
  // the exact shape of the 7 Dec incident.
  const report = await computeAdminReconciliation({
    db, paystack: makePaystack({ transfers: [goodTransfer] }), env: {}, now: NOW,
  });
  const paid = checkById(report, 'paid_means_paid');
  assert.equal(paid.status, 'fail');
  assert.equal(paid.discrepancies.length, 1);
  assert.equal(paid.discrepancies[0].kind, 'approved_without_verified_success');
});

test('4. Paystack unreachable → unverified, never pass, never a fabricated discrepancy', async () => {
  const db = fakeDb(baseCollections());
  const report = await computeAdminReconciliation({
    db,
    paystack: makePaystack({
      transfersError: 'Transfers retrieved failed',
      balanceError: new Error('network down'),
      settlementsError: 'settlements down',
    }),
    env: {}, now: NOW,
  });
  assert.equal(report.overall, 'unverified');
  const paid = checkById(report, 'paid_means_paid');
  assert.equal(paid.status, 'unverified');
  assert.equal(paid.discrepancies.length, 0);
  assert.equal(paid.unverifiedItems.length, 1);
  assert.equal(checkById(report, 'no_orphans').status, 'unverified');
  assert.equal(checkById(report, 'conservation').status, 'unverified');
  assert.equal(report.external.paystackBalance, null);
  assert.equal(report.external.transfers, null);
  assert.ok(report.external.errors.balance);
  assert.ok(report.external.errors.transfers);
  // Internal figures still read — unverified is not zero.
  assert.equal(report.accounts.parentWalletBalances, 30000);
});

test('5. a successful Paystack transfer with no platform record is an orphan', async () => {
  const db = fakeDb(baseCollections());
  const orphan = {
    reference: 'ref_orphan', amount: 5000, status: 'success', createdAt: iso(),
    recipient: { details: { account_number: '9999999999' } },
  };
  const report = await computeAdminReconciliation({
    db, paystack: makePaystack({ transfers: [goodTransfer, orphan] }), env: {}, now: NOW,
  });
  const orphans = checkById(report, 'no_orphans');
  assert.equal(orphans.status, 'fail');
  assert.equal(orphans.discrepancies.length, 1);
  assert.equal(orphans.discrepancies[0].reference, 'ref_orphan');
  assert.equal(orphans.discrepancies[0].recipientAccountMasked, '••••••9999');
});

test('6. sweep marked successful without a Paystack transfer is a commission discrepancy', async () => {
  const collections = baseCollections();
  collections.transactions[1].commissionSweepId = 'cmsweep_1';
  collections.commission_sweeps = [{
    id: 'cmsweep_1', reference: 'cmsweep_1', status: 'success', totalMinor: 10000,
    bankCode: '090567', accountNumber: '9811117173', createdAt: iso(), transactionIds: ['tx_release'],
  }];
  const db = fakeDb(collections);
  const env = { COMMISSION_SWEEP_BANK_CODE: '090567', COMMISSION_SWEEP_ACCOUNT_NUMBER: '9811117173' };
  const report = await computeAdminReconciliation({
    db, paystack: makePaystack({ transfers: [goodTransfer] }), env, now: NOW,
  });
  const commission = checkById(report, 'commission_truth');
  assert.equal(commission.status, 'fail');
  assert.ok(commission.discrepancies.some((d) => d.kind === 'sweep_transfer_missing'));
  assert.equal(commission.earnedMinor, 10000);
  assert.equal(commission.sweptMinor, 10000);
  assert.equal(commission.retainedMinor, 0);
  // The Flutterwave line: platform-side totals, labelled manual.
  const fw = report.accounts.flutterwaveCommissionAccount;
  assert.equal(fw.configured, true);
  assert.equal(fw.accountNumber, '9811117173');
  assert.equal(fw.sweptTotalMinor, 10000);
  assert.match(fw.note, /manual/i);
});

test('7. a non-final payout is listed with its Paystack presence and age', async () => {
  const collections = baseCollections();
  collections.payout_requests.push({
    id: 'po_2', teacherId: 'teacher1', amount: 7000, status: 'processing',
    transferStatus: 'otp', transferReference: 'ref_po_2',
    requestedAt: iso(2 * 3_600_000), processedAt: iso(2 * 3_600_000),
    bankDetails: { accountNumber: '0123456789', bankCode: '058' },
  });
  const db = fakeDb(collections);
  const report = await computeAdminReconciliation({
    db, paystack: makePaystack({ transfers: [goodTransfer] }), env: {}, now: NOW,
  });
  const fresh = checkById(report, 'processing_fresh');
  assert.equal(fresh.items.length, 1);
  assert.equal(fresh.items[0].id, 'po_2');
  assert.equal(fresh.items[0].paystackPresence, 'absent');
  assert.equal(fresh.items[0].ageHours, 2);
});
