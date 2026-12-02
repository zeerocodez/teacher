// Daily Commission Sweep — unit coverage with Paystack mocked.
//
// The sweep totals released-but-unswept 15% lesson commission from the
// escrow_release ledger records (written by releaseSessionEscrow for BOTH
// the parent sign-off paths and the 24h cron path) and sends ONE batched
// Paystack transfer per day to the env-configured destination. These tests
// pin the money-grade contract: batching correctness, exactly-once,
// failed transfers leaving records unswept, stuck-run reconciliation by
// reference, unconfigured = clean skip, and the production test-key guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  runCommissionSweep,
  maybeRunCommissionSweep,
  readCommissionSweepConfig,
  paystackKeyLooksTest,
  collectUnsweptCommission,
  COMMISSION_SWEEPS_COLLECTION,
} = await import('../server/lib/commissionSweep.js');

// ── Fakes ──────────────────────────────────────────────────────────────────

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

// Programmable Paystack double. verifyQueue is consumed one response per
// fetchTransferByReference call; when empty, transfers verify as success.
const makePaystack = ({ verifyQueue = [], initiateError = null } = {}) => {
  const calls = { resolve: 0, createRecipient: 0, transfers: [], verifies: [] };
  const client = {
    simulated: false,
    resolveAccount: async () => { calls.resolve += 1; return { accountName: 'Zeerocodes Automation Ltd' }; },
    createRecipient: async () => { calls.createRecipient += 1; return { recipientCode: 'RCP_sweep_test' }; },
    initiateTransfer: async (args) => {
      calls.transfers.push(args);
      if (initiateError) throw initiateError;
      return { status: 'success', reference: args.reference };
    },
    fetchTransferByReference: async (reference) => {
      calls.verifies.push(reference);
      if (verifyQueue.length > 0) return verifyQueue.shift();
      return { found: true, status: 'success', reference };
    },
  };
  return { client, calls };
};

const CONFIGURED_ENV = {
  COMMISSION_SWEEP_BANK_CODE: '058',
  COMMISSION_SWEEP_ACCOUNT_NUMBER: '0123456789',
  PAYSTACK_SECRET_KEY: 'sk_live_doubledispatch',
  NODE_ENV: 'test',
};

const releaseTx = (overrides = {}) => ({
  id: `tx_${Math.random().toString(36).slice(2, 9)}`,
  type: 'escrow_release',
  status: 'settled',
  commission: 1500,
  payout: 8500,
  sessionId: 'sess_1',
  releaseReason: 'parent_immediate_release',
  date: new Date().toISOString(),
  ...overrides,
});

const sweepsOf = (collections) => collections[COMMISSION_SWEEPS_COLLECTION] || [];

// ── Pure helpers ───────────────────────────────────────────────────────────

test('config: both env vars required, blanks count as unset', () => {
  assert.equal(readCommissionSweepConfig({}), null);
  assert.equal(readCommissionSweepConfig({ COMMISSION_SWEEP_BANK_CODE: '058' }), null);
  assert.equal(readCommissionSweepConfig({ COMMISSION_SWEEP_ACCOUNT_NUMBER: '0123456789' }), null);
  assert.equal(readCommissionSweepConfig({ COMMISSION_SWEEP_BANK_CODE: '  ', COMMISSION_SWEEP_ACCOUNT_NUMBER: '0123456789' }), null);
  assert.deepEqual(
    readCommissionSweepConfig({ COMMISSION_SWEEP_BANK_CODE: '058', COMMISSION_SWEEP_ACCOUNT_NUMBER: '0123456789' }),
    { bankCode: '058', accountNumber: '0123456789' },
  );
});

test('key guard mirrors executePaystackTransfer: pk_/mock/sk_test/missing look test, sk_live does not', () => {
  assert.equal(paystackKeyLooksTest(undefined), true);
  assert.equal(paystackKeyLooksTest(''), true);
  assert.equal(paystackKeyLooksTest('pk_live_abc'), true);
  assert.equal(paystackKeyLooksTest('sk_test_abc'), true);
  assert.equal(paystackKeyLooksTest('mock_paystack_secret_key'), true);
  assert.equal(paystackKeyLooksTest('sk_live_abc'), false);
});

test('collectUnsweptCommission: only settled, positive, unstamped escrow_release records count', () => {
  const collections = {
    transactions: [
      releaseTx({ id: 'a', commission: 1500 }),
      releaseTx({ id: 'b', commission: 850, releaseReason: 'auto_release_24h_cron' }),
      releaseTx({ id: 'c', commission: 500, status: 'pending' }),
      releaseTx({ id: 'd', commission: 700, commissionSweepId: 'cmsweep_old' }),
      releaseTx({ id: 'e', commission: 0 }),
      releaseTx({ id: 'f', type: 'booking_refund', commission: 900 }),
    ],
  };
  const { records, totalMinor } = collectUnsweptCommission(fakeDb(collections));
  assert.deepEqual(records.map((r) => r.id), ['a', 'b']);
  assert.equal(totalMinor, 2350);
});

// ── The sweep ──────────────────────────────────────────────────────────────

test('batching: sign-off-path and cron-path releases total into ONE transfer; records stamped', async () => {
  const collections = {
    transactions: [
      releaseTx({ id: 'tx_signoff', commission: 1500, sessionId: 's1', releaseReason: 'parent_immediate_release' }),
      releaseTx({ id: 'tx_cron', commission: 850, sessionId: 's2', releaseReason: 'auto_release_24h_cron' }),
      releaseTx({ id: 'tx_refund', type: 'booking_refund', commission: 0 }),
    ],
    commission_sweeps: [],
  };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack();

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(result.status, 'success');
  assert.equal(result.totalMinor, 2350);
  assert.equal(result.sweptCount, 2);
  assert.equal(calls.transfers.length, 1, 'exactly one batched transfer');
  assert.equal(calls.transfers[0].amountMinor, 2350);
  assert.equal(calls.transfers[0].reference, result.sweepId, 'transfer reference is the sweep id');
  assert.equal(calls.createRecipient, 1);

  const sweep = sweepsOf(collections).find((s) => s.id === result.sweepId);
  assert.equal(sweep.status, 'success');
  assert.deepEqual([...sweep.transactionIds].sort(), ['tx_cron', 'tx_signoff']);
  assert.equal(sweep.reference, sweep.id);

  const byId = Object.fromEntries(collections.transactions.map((t) => [t.id, t]));
  assert.equal(byId.tx_signoff.commissionSweepId, result.sweepId);
  assert.equal(byId.tx_cron.commissionSweepId, result.sweepId);
  assert.ok(byId.tx_signoff.commissionSweptAt);
  assert.equal(byId.tx_refund.commissionSweepId, undefined);
});

test('exactly-once: a second run the same day sweeps nothing and transfers nothing', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 1000 })], commission_sweeps: [] };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack();

  const first = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  assert.equal(first.status, 'success');

  const second = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  assert.equal(second.reason, 'nothing_to_sweep');
  assert.equal(second.sweptCount, 0);
  assert.equal(calls.transfers.length, 1, 'still exactly one transfer across both runs');
  assert.equal(sweepsOf(collections).length, 1, 'no second sweep record for a zero run');
});

test('zero unswept commission: no transfer, no sweep record, no noise', async () => {
  const collections = { transactions: [], commission_sweeps: [] };
  const { client, calls } = makePaystack();
  const result = await runCommissionSweep({ db: fakeDb(collections), paystack: client, env: CONFIGURED_ENV });
  assert.equal(result.reason, 'nothing_to_sweep');
  assert.equal(calls.transfers.length, 0);
  assert.equal(sweepsOf(collections).length, 0);
});

test('failed transfer: sweep marked failed, every record left unswept, next run retries and succeeds', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 2000 })], commission_sweeps: [] };
  const db = fakeDb(collections);

  const failing = makePaystack({ verifyQueue: [{ found: true, status: 'failed', reference: 'x' }] });
  const first = await runCommissionSweep({ db, paystack: failing.client, env: CONFIGURED_ENV });
  assert.equal(first.status, 'failed');
  assert.equal(collections.transactions[0].commissionSweepId, undefined, 'record stays unswept after failure');
  assert.equal(sweepsOf(collections)[0].status, 'failed');

  const healthy = makePaystack();
  const second = await runCommissionSweep({ db, paystack: healthy.client, env: CONFIGURED_ENV });
  assert.equal(second.status, 'success');
  assert.equal(second.totalMinor, 2000);
  assert.equal(collections.transactions[0].commissionSweepId, second.sweepId);
});

test('unconfigured: clean skip — no writes, no Paystack calls (also via the cron wrapper)', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1' })], commission_sweeps: [] };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack();

  const direct = await runCommissionSweep({ db, paystack: client, env: { NODE_ENV: 'production' } });
  assert.deepEqual({ ran: direct.ran, configured: direct.configured, reason: direct.reason },
    { ran: false, configured: false, reason: 'not_configured' });

  const wrapped = await maybeRunCommissionSweep({ db, paystack: client, env: {} });
  assert.equal(wrapped.reason, 'not_configured');

  assert.equal(calls.transfers.length, 0);
  assert.equal(calls.verifies.length, 0);
  assert.equal(sweepsOf(collections).length, 0);
  assert.equal(collections.transactions[0].commissionSweepId, undefined);
});

test('production test-key guard: blocked before any transfer, no sweep record, records unswept', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 3000 })], commission_sweeps: [] };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack();
  const env = { ...CONFIGURED_ENV, NODE_ENV: 'production', PAYSTACK_SECRET_KEY: 'sk_test_abc123' };

  const result = await runCommissionSweep({ db, paystack: client, env });
  assert.equal(result.ran, false);
  assert.equal(result.reason, 'blocked_test_key_in_production');
  assert.equal(calls.transfers.length, 0);
  assert.equal(sweepsOf(collections).length, 0);
  assert.equal(collections.transactions[0].commissionSweepId, undefined);
});

test('stuck run reconciliation (success): yesterday\'s pending sweep is finalised, only new commission sweeps today', async () => {
  const stuckId = 'cmsweep_20261201_abc123';
  const collections = {
    transactions: [
      releaseTx({ id: 'tx_old', commission: 1200 }),
      releaseTx({ id: 'tx_new', commission: 600 }),
    ],
    commission_sweeps: [{
      id: stuckId, reference: stuckId, status: 'pending',
      transactionIds: ['tx_old'], totalMinor: 1200,
      bankCode: '058', accountNumber: '0123456789', recipientCode: 'RCP_sweep_test',
    }],
  };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack();

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(calls.verifies[0], stuckId, 'stuck sweep reconciled by reference first');
  const stuck = sweepsOf(collections).find((s) => s.id === stuckId);
  assert.equal(stuck.status, 'success');
  const byId = Object.fromEntries(collections.transactions.map((t) => [t.id, t]));
  assert.equal(byId.tx_old.commissionSweepId, stuckId, 'old record swept by its original sweep');
  assert.equal(result.status, 'success');
  assert.equal(result.totalMinor, 600, 'new sweep carries only the new commission');
  assert.equal(byId.tx_new.commissionSweepId, result.sweepId);
  assert.equal(calls.transfers.length, 1, 'no second transfer for the reconciled money');
});

test('stuck run reconciliation (still in flight): run aborts, no new transfer, no new sweep record', async () => {
  const stuckId = 'cmsweep_20261201_def456';
  const collections = {
    transactions: [releaseTx({ id: 'tx_new', commission: 600 })],
    commission_sweeps: [{
      id: stuckId, reference: stuckId, status: 'pending',
      transactionIds: ['tx_old'], totalMinor: 1200, bankCode: '058', accountNumber: '0123456789',
    }],
  };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack({ verifyQueue: [{ found: true, status: 'pending', reference: stuckId }] });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  assert.equal(result.ran, false);
  assert.equal(result.reason, 'stuck_sweep_unresolved');
  assert.equal(result.stuckSweepId, stuckId);
  assert.equal(calls.transfers.length, 0);
  assert.equal(sweepsOf(collections).length, 1, 'no new sweep record created');
  assert.equal(collections.transactions[0].commissionSweepId, undefined);
});

test('stuck run reconciliation (not found at Paystack): marked failed, its records stay unswept and are swept by the new run', async () => {
  const stuckId = 'cmsweep_20261201_ghi789';
  const collections = {
    transactions: [releaseTx({ id: 'tx_old', commission: 1200 })],
    commission_sweeps: [{
      id: stuckId, reference: stuckId, status: 'initiated',
      transactionIds: ['tx_old'], totalMinor: 1200, bankCode: '058', accountNumber: '0123456789',
    }],
  };
  const db = fakeDb(collections);
  // First verify (reconcile) → not found; second verify (new transfer) → success.
  const { client, calls } = makePaystack({ verifyQueue: [{ found: false, status: null }] });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  const stuck = sweepsOf(collections).find((s) => s.id === stuckId);
  assert.equal(stuck.status, 'failed');
  assert.match(stuck.failureReason, /not_found/);
  assert.equal(result.status, 'success');
  assert.equal(result.totalMinor, 1200, 'the never-moved commission is swept by the new run');
  assert.equal(collections.transactions[0].commissionSweepId, result.sweepId);
  assert.equal(calls.transfers.length, 1);
});

test('initiate outcome unknown: sweep left non-final; next run reconciles (not found → failed) and re-sweeps', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 4000 })], commission_sweeps: [] };
  const db = fakeDb(collections);

  const flaky = makePaystack({ initiateError: new Error('network timeout') });
  const first = await runCommissionSweep({ db, paystack: flaky.client, env: CONFIGURED_ENV });
  assert.equal(first.status, 'initiated');
  assert.equal(sweepsOf(collections)[0].status, 'initiated', 'left non-final for reconciliation, NOT marked failed');
  assert.equal(collections.transactions[0].commissionSweepId, undefined);

  const healthy = makePaystack({ verifyQueue: [{ found: false, status: null }] });
  const second = await runCommissionSweep({ db, paystack: healthy.client, env: CONFIGURED_ENV });
  assert.equal(second.status, 'success');
  assert.equal(sweepsOf(collections).find((s) => s.id === first.sweepId).status, 'failed');
  assert.equal(collections.transactions[0].commissionSweepId, second.sweepId);
  assert.equal(healthy.calls.transfers.length, 1, 'exactly one real transfer for the money');
});

test('recipient is created once per destination and reused by later sweeps', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 1000 })], commission_sweeps: [] };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack();

  await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  collections.transactions.push(releaseTx({ id: 'tx2', commission: 500 }));
  const second = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(second.status, 'success');
  assert.equal(calls.resolve, 1, 'account resolved once');
  assert.equal(calls.createRecipient, 1, 'recipient created once, then cached');
  assert.equal(calls.transfers.length, 2);
  assert.equal(calls.transfers[1].recipientCode, 'RCP_sweep_test');
});

test('transfer still pending after initiation: sweep stays non-final and records stay unswept', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 2500 })], commission_sweeps: [] };
  const db = fakeDb(collections);
  const { client } = makePaystack({ verifyQueue: [{ found: true, status: 'pending', reference: 'x' }] });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  assert.equal(result.status, 'pending');
  assert.equal(sweepsOf(collections)[0].status, 'pending');
  assert.equal(collections.transactions[0].commissionSweepId, undefined, 'not swept until Paystack confirms success');
});
