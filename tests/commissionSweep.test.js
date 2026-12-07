// Daily Commission Sweep — unit coverage with Paystack mocked.
//
// The sweep totals released-but-unswept 15% lesson commission from the
// escrow_release ledger records (written by releaseSessionEscrow for BOTH
// the parent sign-off paths and the 24h cron path) and sends ONE batched
// Paystack transfer per day to the env-configured destination. These tests
// pin the money-grade contract: batching correctness, exactly-once,
// failed transfers leaving records unswept, stuck-run reconciliation by
// reference, unconfigured = clean skip, and the production test-key guard.
//
// 7 Dec 2026 (stuck-sweep fix): reconciliation and post-initiation
// confirmation now run through the hardened two-lookup verification
// (verify-by-reference with evidence preserved + transfers-list search).
// The double below therefore speaks the hardened client surface
// (fetchTransferRaw / listTransfersPage); verifyQueue entries are
// translated into raw verify results ({found:true,status} → outcome
// 'found'; {found:false} → Paystack's explicit not-found shape), and
// rawQueue entries are returned verbatim for the evidence-shaped cases.
// The behavioural expectations of the original tests are unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  runCommissionSweep,
  maybeRunCommissionSweep,
  readCommissionSweepConfig,
  paystackKeyLooksTest,
  collectUnsweptCommission,
  createCommissionSweepPaystackClient,
  verifySweepTransfer,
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

// Programmable Paystack double, speaking the hardened client surface.
// verifyQueue is consumed one entry per fetchTransferRaw call and
// translated as described in the file header; rawQueue entries are
// returned verbatim (for evidence-shaped responses); when both are
// empty, transfers verify as found + success. listTransfers is the
// transfers-list world (single page). verifyError models Paystack
// being unreachable: the raw verify throws and the list errors.
const makePaystack = ({ verifyQueue = [], rawQueue = [], initiateError = null, verifyError = null, listTransfers = [] } = {}) => {
  const calls = { resolve: 0, createRecipient: 0, transfers: [], verifies: [], listCalls: [] };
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
      // Legacy contract — retained on the client surface; the sweep
      // itself no longer calls it (see verifySweepTransfer).
      calls.verifies.push(reference);
      if (verifyQueue.length > 0) return verifyQueue.shift();
      return { found: true, status: 'success', reference };
    },
    fetchTransferRaw: async (reference) => {
      calls.verifies.push(reference);
      if (verifyError) throw verifyError;
      if (rawQueue.length > 0) return rawQueue.shift();
      if (verifyQueue.length > 0) {
        const entry = verifyQueue.shift();
        if (entry && entry.found) {
          return {
            outcome: 'found', httpStatus: 200, paystackStatus: true, message: 'Transfer retrieved',
            transferStatus: entry.status, reference: entry.reference || reference,
          };
        }
        return {
          outcome: 'not_found', httpStatus: 404, paystackStatus: false, message: 'Transfer not found',
          transferStatus: null, reference,
        };
      }
      return {
        outcome: 'found', httpStatus: 200, paystackStatus: true, message: 'Transfer retrieved',
        transferStatus: 'success', reference,
      };
    },
    listTransfersPage: async ({ page = 1 } = {}) => {
      calls.listCalls.push(page);
      if (verifyError) {
        return {
          outcome: 'error', httpStatus: 500, paystackStatus: false, message: verifyError.message,
          transfers: [], meta: { page, pageCount: page, total: 0 },
        };
      }
      return {
        outcome: 'ok', httpStatus: 200, paystackStatus: true, message: 'Transfers retrieved',
        transfers: page === 1 ? listTransfers : [],
        meta: { page, pageCount: 1, total: listTransfers.length },
      };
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

  // Dated note (7 Dec 2026, stuck-sweep fix): the hardened sweep now
  // verifies a THROWN initiation before deciding its state, so this
  // double also models verification being unreachable during the same
  // outage (verifyError) — the outcome is then genuinely 'unproven'
  // and the original expectation holds: the sweep is left non-final
  // for reconciliation, NOT marked failed. A thrown initiation whose
  // transfer is provably absent now settles as a failure instead —
  // pinned by the 'initiation refused' test below.
  const flaky = makePaystack({ initiateError: new Error('network timeout'), verifyError: new Error('network timeout') });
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

// ── Hardened verification (7 Dec 2026, stuck-sweep fix) ────────────────────
// The live incident: a ₦31.50 release looped on a byte-identical
// "in flight" answer while no transfer existed at Paystack — the
// initiation had been refused (below Paystack's NGN 50 minimum transfer
// amount), the refusal was swallowed, and reconciliation's only lookup
// collapsed Paystack's error body into a false "not found". These tests
// pin the hardened behaviour against that exact evidence shape: the
// single verify answering HTTP 400 "Transfer ID/code specified is
// invalid" for a merchant reference (the response this account's
// fetch-by-reference produces), with the transfers LIST as the decisive
// lookup.

const RAW_400_INVALID_REFERENCE = (reference) => ({
  outcome: 'error', httpStatus: 400, paystackStatus: false,
  message: 'Transfer ID/code specified is invalid', transferStatus: null, reference,
});

const stuckSweepFixture = (overrides = {}) => ({
  id: 'cmsweep_20261207_0badc0ffee00',
  reference: 'cmsweep_20261207_0badc0ffee00',
  status: 'initiated',
  transactionIds: ['tx_old'],
  totalMinor: 3150,
  bankCode: '058',
  accountNumber: '0123456789',
  recipientCode: 'RCP_sweep_test',
  createdAt: new Date().toISOString(),
  ...overrides,
});

test('hardened (a): stuck sweep definitively absent — the 7 Dec incident shape — is cleared and re-swept in the SAME run, evidence carried', async () => {
  const stuck = stuckSweepFixture();
  const collections = {
    transactions: [releaseTx({ id: 'tx_old', commission: 3150 })],
    commission_sweeps: [stuck],
  };
  const db = fakeDb(collections);
  // Reconcile leg: single verify → the ambiguous 400 (NOT an explicit
  // not-found); list → clean and empty, scanned to its end. Absence is
  // definitive on the list's evidence, so the stale sweep clears.
  const { client, calls } = makePaystack({ rawQueue: [RAW_400_INVALID_REFERENCE(stuck.id)], listTransfers: [] });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(result.status, 'success', 'the same run proceeds to a fresh sweep');
  assert.equal(result.totalMinor, 3150);
  assert.equal(calls.transfers.length, 1, 'exactly one fresh transfer attempted');
  const cleared = sweepsOf(collections).find((s) => s.id === stuck.id);
  assert.equal(cleared.status, 'failed');
  assert.equal(cleared.failureReason, 'transfer_not_found_at_paystack');
  assert.equal(result.reconciled.length, 1);
  assert.equal(result.reconciled[0].outcome, 'not_found');
  assert.equal(result.reconciled[0].paystackEvidence.byReference.httpStatus, 400, 'evidence: the 400 is preserved, not collapsed');
  assert.equal(result.reconciled[0].paystackEvidence.byReference.message, 'Transfer ID/code specified is invalid');
  assert.equal(result.reconciled[0].paystackEvidence.byList.exhausted, true);
  assert.equal(collections.transactions[0].commissionSweepId, result.sweepId, 'the freed commission is swept by the fresh sweep');
});

test('hardened (b): stuck sweep found NON-FINAL via the list — aborts with the TRUE Paystack status, no new transfer', async () => {
  const stuck = stuckSweepFixture({ status: 'pending' });
  const collections = {
    transactions: [releaseTx({ id: 'tx_old', commission: 3150 }), releaseTx({ id: 'tx_new', commission: 600 })],
    commission_sweeps: [stuck],
  };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack({
    rawQueue: [RAW_400_INVALID_REFERENCE(stuck.id)],
    listTransfers: [{
      reference: stuck.id, amount: 3150, status: 'otp',
      createdAt: new Date().toISOString(),
      recipient: { details: { account_number: '0123456789' } },
    }],
  });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(result.ran, false);
  assert.equal(result.reason, 'stuck_sweep_unresolved');
  assert.equal(result.stuckClassification, 'nonfinal');
  assert.equal(result.paystackStatus, 'otp', 'the TRUE Paystack status is reported, not a bare "in flight"');
  assert.equal(result.paystackEvidence.byList.matchedBy, 'reference');
  assert.equal(calls.transfers.length, 0, 'no second transfer while one is in flight');
  assert.equal(sweepsOf(collections).length, 1, 'no new sweep record');
  assert.equal(sweepsOf(collections)[0].status, 'pending', 'the stuck sweep is left exactly as it was');
  assert.equal(collections.transactions[1].commissionSweepId, undefined);
});

test('hardened (c): stuck sweep found SUCCESSFUL via the list — finalised by its original sweep, no new transfer', async () => {
  const stuck = stuckSweepFixture({ status: 'pending' });
  const collections = {
    transactions: [releaseTx({ id: 'tx_old', commission: 3150 })],
    commission_sweeps: [stuck],
  };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack({
    rawQueue: [RAW_400_INVALID_REFERENCE(stuck.id)],
    listTransfers: [{
      reference: stuck.id, amount: 3150, status: 'success',
      createdAt: new Date().toISOString(),
      recipient: { details: { account_number: '0123456789' } },
    }],
  });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(result.reason, 'nothing_to_sweep', 'the reconciled money leaves nothing further to sweep');
  assert.equal(result.reconciled[0].outcome, 'success');
  assert.equal(result.reconciled[0].matchedBy, 'reference');
  assert.equal(sweepsOf(collections)[0].status, 'success');
  assert.equal(collections.transactions[0].commissionSweepId, stuck.id, 'stamped by the ORIGINAL sweep');
  assert.equal(calls.transfers.length, 0, 'no new transfer for money already at the bank');
});

test('hardened (d): Paystack unreadable — zero state change, evidence surfaced', async () => {
  const stuck = stuckSweepFixture({ status: 'pending' });
  const collections = {
    transactions: [releaseTx({ id: 'tx_old', commission: 3150 }), releaseTx({ id: 'tx_new', commission: 600 })],
    commission_sweeps: [stuck],
  };
  const db = fakeDb(collections);
  const before = JSON.parse(JSON.stringify(stuck));
  const { client, calls } = makePaystack({ verifyError: new Error('Paystack 500: internal error') });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(result.ran, false);
  assert.equal(result.reason, 'stuck_sweep_unresolved');
  assert.equal(result.stuckClassification, 'unproven');
  assert.match(result.paystackEvidence.byList.message, /500/, 'the response surfaces what Paystack said');
  assert.deepEqual(sweepsOf(collections)[0], before, 'the stuck sweep record is byte-identical — nothing was written');
  assert.equal(sweepsOf(collections).length, 1, 'no new sweep record');
  assert.equal(calls.transfers.length, 0, 'no transfer attempted');
  assert.equal(collections.transactions[0].commissionSweepId, undefined);
  assert.equal(collections.transactions[1].commissionSweepId, undefined);
});

test('hardened (e): double-press after a reconcile-success moves the money exactly once across both presses', async () => {
  const stuck = stuckSweepFixture({ transactionIds: ['tx_old'], totalMinor: 1200 });
  const collections = {
    transactions: [releaseTx({ id: 'tx_old', commission: 1200 }), releaseTx({ id: 'tx_new', commission: 600 })],
    commission_sweeps: [stuck],
  };
  const db = fakeDb(collections);
  const { client, calls } = makePaystack({
    rawQueue: [RAW_400_INVALID_REFERENCE(stuck.id)],
    listTransfers: [{
      reference: stuck.id, amount: 1200, status: 'success',
      createdAt: new Date().toISOString(),
      recipient: { details: { account_number: '0123456789' } },
    }],
  });

  const first = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  assert.equal(first.status, 'success', 'the fresh commission sweeps after the reconcile');
  assert.equal(first.totalMinor, 600, 'only the NEW commission rides the new transfer');
  assert.equal(collections.transactions[0].commissionSweepId, stuck.id, 'old money settled by its original sweep');
  assert.equal(collections.transactions[1].commissionSweepId, first.sweepId);
  assert.equal(calls.transfers.length, 1, 'exactly one new transfer across the press');

  const second = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });
  assert.equal(second.reason, 'nothing_to_sweep');
  assert.equal(calls.transfers.length, 1, 'the second press transfers nothing — exactly once in total');
  assert.equal(sweepsOf(collections).length, 2, 'no further sweep records');
});

test('hardened (f): initiation refused and provably never booked — sweep failed with Paystack’s own message (the ₦31.50 shape)', async () => {
  const collections = { transactions: [releaseTx({ id: 'tx1', commission: 3150 })], commission_sweeps: [] };
  const db = fakeDb(collections);
  const refusal = 'Transfer amount is below the minimum transfer amount';
  const { client, calls } = makePaystack({
    initiateError: new Error(refusal),
    verifyQueue: [{ found: false, status: null }],
    listTransfers: [],
  });

  const result = await runCommissionSweep({ db, paystack: client, env: CONFIGURED_ENV });

  assert.equal(result.status, 'failed', 'a proven refusal is an honest failure, not "in flight"');
  assert.equal(result.reason, 'initiate_refused_no_transfer');
  assert.equal(result.error, refusal, 'the response carries Paystack’s own words');
  const sweep = sweepsOf(collections)[0];
  assert.equal(sweep.status, 'failed');
  assert.match(sweep.failureReason, /initiate_refused/);
  assert.match(sweep.failureReason, /below the minimum/);
  assert.equal(collections.transactions[0].commissionSweepId, undefined, 'records stay unswept for a later retry');
  assert.equal(calls.transfers.length, 1, 'the refused attempt is the only transfer call');
});

test('hardened (g): the real client preserves Paystack evidence — a 400 is an error, never a not-found', async () => {
  const env = { PAYSTACK_SECRET_KEY: 'sk_live_evidence', NODE_ENV: 'test' };
  const fetchReturning = (handler) => async (url) => {
    const { status, body } = handler(String(url));
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };

  const invalidRef = createCommissionSweepPaystackClient(env, fetchReturning(() => ({
    status: 400, body: { status: false, message: 'Transfer ID/code specified is invalid' },
  })));
  const rawInvalid = await invalidRef.fetchTransferRaw('cmsweep_20261207_x');
  assert.equal(rawInvalid.outcome, 'error', 'the 400 shape that fooled the old code is now an error, not a not-found');
  assert.equal(rawInvalid.httpStatus, 400);
  assert.equal(rawInvalid.message, 'Transfer ID/code specified is invalid');

  const missing = createCommissionSweepPaystackClient(env, fetchReturning(() => ({
    status: 404, body: { status: false, message: 'Transfer not found' },
  })));
  const rawMissing = await missing.fetchTransferRaw('cmsweep_20261207_x');
  assert.equal(rawMissing.outcome, 'not_found', 'only the explicit not-found shape counts as not-found');

  const found = createCommissionSweepPaystackClient(env, fetchReturning(() => ({
    status: 200, body: { status: true, message: 'Transfer retrieved', data: { status: 'otp', reference: 'cmsweep_20261207_x' } },
  })));
  const rawFound = await found.fetchTransferRaw('cmsweep_20261207_x');
  assert.equal(rawFound.outcome, 'found');
  assert.equal(rawFound.transferStatus, 'otp');

  const listOk = createCommissionSweepPaystackClient(env, fetchReturning(() => ({
    status: 200, body: { status: true, message: 'Transfers retrieved', data: [{ reference: 'a' }], meta: { page: 1, pageCount: 1, total: 1 } },
  })));
  const page = await listOk.listTransfersPage({ page: 1 });
  assert.equal(page.outcome, 'ok');
  assert.equal(page.transfers.length, 1);

  const listDown = createCommissionSweepPaystackClient(env, fetchReturning(() => ({
    status: 500, body: { status: false, message: 'Internal server error' },
  })));
  const pageDown = await listDown.listTransfersPage({ page: 1 });
  assert.equal(pageDown.outcome, 'error', 'a failed list call is an error, never an empty list dressed as absence');
  assert.equal(pageDown.transfers.length, 0);
});

test('hardened (h): verifySweepTransfer never treats the legacy contract’s not-found as proof of absence', async () => {
  const sweep = stuckSweepFixture();
  const legacyMissing = { fetchTransferByReference: async () => ({ found: false, status: null }) };
  const unproven = await verifySweepTransfer(legacyMissing, sweep);
  assert.equal(unproven.classification, 'unproven', 'legacy found:false collapses every status:false body — it cannot prove absence');

  const legacyFound = { fetchTransferByReference: async () => ({ found: true, status: 'success', reference: sweep.id }) };
  const proven = await verifySweepTransfer(legacyFound, sweep);
  assert.equal(proven.classification, 'success', 'the legacy contract can still prove presence');
});
