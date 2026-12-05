// ── Daily Commission Sweep ─────────────────────────────────────────────────
// Emmanuel's decision (2 Dec 2026): the platform's 15% lesson commission
// must automatically leave the main Paystack balance for his separate bank
// account, BATCHED ONCE A DAY (daily batching chosen over per-release
// sweeps to minimise Paystack transfer fees). Paystack charge-time splits
// were rejected: parent top-ups are refundable wallet money, and commission
// only truly exists once escrow releases.
//
// HOW COMMISSION IS RECORDED TODAY (traced in server/server.js):
// every escrow release — parent sign-off ('parent_immediate_release',
// 'parent_departure_signoff', 'parent_manual_approval'), the 24h cron
// ('auto_release_24h_cron') and dispute resolution — funnels through
// releaseSessionEscrow(), which inserts exactly ONE ledger record per
// release into 'transactions': { type: 'escrow_release', status: 'settled',
// commission: <kobo>, payout, sessionId, releaseReason, date }. The claim
// flag on the session (escrowReleased) makes a second record for the same
// session impossible, and a settled release is never reversed afterwards
// (refunds apply only to never-released 'Pending Confirmation' bookings
// and write commission: 0 'booking_refund' records). The admin wallet
// (uid 'admin_1') is credited the same commission figure on wallet-funded
// releases. THIS SWEEP OPERATES ON THOSE LEDGER RECORDS ONLY — it never
// touches release math, splits, wallet balances or the payout flow.
//
// MONEY-GRADE SAFETY CONTRACT:
//   - Destination comes ONLY from env: COMMISSION_SWEEP_BANK_CODE +
//     COMMISSION_SWEEP_ACCOUNT_NUMBER. Absent → log "not configured" and
//     skip cleanly. The sweep NEVER guesses a destination and ships DARK.
//   - A commission_sweeps record is created BEFORE any transfer, with the
//     exact transaction IDs locked in and the Paystack transfer reference
//     set to the sweep's own id — so any later run can reconcile by
//     reference before moving money again.
//   - Transactions are stamped swept (commissionSweepId) ONLY on a
//     Paystack-confirmed 'success'. A failed transfer leaves every record
//     unswept for tomorrow's retry.
//   - A previous sweep stuck in a non-final state ('initiated'/'pending')
//     is reconciled against Paystack by reference BEFORE a new sweep may
//     start; if its state cannot be proven, the run aborts — never
//     double-pay.
//   - Production + a test/mock-looking Paystack key BLOCKS the transfer,
//     mirroring executePaystackTransfer's guard exactly. (In non-production
//     a test key simulates success, exactly like teacher payouts do.)
//   - Zero unswept commission → no transfer, no sweep record, no noise.

import crypto from 'crypto';
import { withLock } from './security.js';

export const COMMISSION_SWEEPS_COLLECTION = 'commission_sweeps';
export const SWEEP_TRANSFER_REASON = 'EduVistar daily commission sweep';

const NON_FINAL_STATUSES = new Set(['initiated', 'pending']);
const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 20_000;

// ── Config / key guard ─────────────────────────────────────────────────────

export function readCommissionSweepConfig(env = process.env) {
  const bankCode = String(env.COMMISSION_SWEEP_BANK_CODE || '').trim();
  const accountNumber = String(env.COMMISSION_SWEEP_ACCOUNT_NUMBER || '').trim();
  if (!bankCode || !accountNumber) return null;
  return { bankCode, accountNumber };
}

// The exact test the payout path applies in executePaystackTransfer.
export function paystackKeyLooksTest(secretKey) {
  return !secretKey
    || secretKey.startsWith('pk_')
    || secretKey.includes('mock')
    || secretKey.startsWith('sk_test');
}

export function isSweepBlockedByKeyGuard(env = process.env) {
  return paystackKeyLooksTest(env.PAYSTACK_SECRET_KEY) && env.NODE_ENV === 'production';
}

// ── Ledger selection ───────────────────────────────────────────────────────

// Released-but-unswept commission: settled escrow_release ledger records
// carrying a positive commission that no successful sweep has stamped.
export function collectUnsweptCommission(db) {
  const records = db.find('transactions', (t) =>
    t.type === 'escrow_release'
    && t.status === 'settled'
    && Number(t.commission) > 0
    && !t.commissionSweepId);
  const totalMinor = records.reduce((sum, t) => sum + Math.round(Number(t.commission)), 0);
  return { records, totalMinor };
}

// The same unswept-commission sum over an already-loaded transactions
// array — the admin Money view's retained-commission figure reads
// exactly this, so the dashboard number and the sweep's own total can
// never drift apart (5 Dec 2026: the Money view's commission balance
// became the ledger's unswept settled commission — what the admin
// wallet retains until the manual "Release commission to bank" run).
export function sumUnsweptCommission(transactions) {
  return (transactions || []).reduce(
    (sum, t) => sum + (t && t.type === 'escrow_release' && t.status === 'settled' && !t.commissionSweepId && Number(t.commission) > 0
      ? Math.round(Number(t.commission))
      : 0),
    0,
  );
}

// ── Default Paystack client (injectable for tests) ─────────────────────────
// Mirrors paystackDva.js: Bearer auth, JSON, abort-timeout. In
// non-production with a test-looking key every call simulates success —
// the same sandbox contract executePaystackTransfer gives teacher payouts.

export function createCommissionSweepPaystackClient(env = process.env, fetchImpl = fetch) {
  const secretKey = env.PAYSTACK_SECRET_KEY;
  const simulated = paystackKeyLooksTest(secretKey) && env.NODE_ENV !== 'production';

  if (simulated) {
    return {
      simulated: true,
      resolveAccount: async () => ({ accountName: 'Simulated Commission Account' }),
      createRecipient: async () => ({ recipientCode: 'RCP_simulated_commission' }),
      initiateTransfer: async ({ reference }) => ({ status: 'success', reference }),
      fetchTransferByReference: async (reference) => ({ found: true, status: 'success', reference }),
    };
  }

  const request = async (path, { method = 'GET', body } = {}) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${PAYSTACK_BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/json',
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      return { httpOk: res.ok, statusCode: res.status, data };
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    simulated: false,

    // GET /bank/resolve — the account name on file at the bank, used as the
    // transfer recipient name (never a guessed name).
    async resolveAccount({ accountNumber, bankCode }) {
      const qs = `?account_number=${encodeURIComponent(accountNumber)}&bank_code=${encodeURIComponent(bankCode)}`;
      const { httpOk, data } = await request(`/bank/resolve${qs}`);
      if (!httpOk || !data?.status || !data?.data?.account_name) {
        throw new Error(data?.message || 'Failed to resolve commission sweep account on Paystack');
      }
      return { accountName: data.data.account_name };
    },

    async createRecipient({ name, accountNumber, bankCode }) {
      const { httpOk, data } = await request('/transferrecipient', {
        method: 'POST',
        body: { type: 'nuban', name, account_number: accountNumber, bank_code: bankCode, currency: 'NGN' },
      });
      if (!httpOk || !data?.status || !data?.data?.recipient_code) {
        throw new Error(data?.message || 'Failed to create commission sweep transfer recipient on Paystack');
      }
      return { recipientCode: data.data.recipient_code };
    },

    async initiateTransfer({ amountMinor, recipientCode, reference }) {
      const { httpOk, data } = await request('/transfer', {
        method: 'POST',
        body: {
          source: 'balance',
          amount: Math.round(amountMinor),
          recipient: recipientCode,
          reference,
          reason: SWEEP_TRANSFER_REASON,
        },
      });
      if (!httpOk || !data?.status || !data?.data) {
        throw new Error(data?.message || 'Failed to initiate commission sweep transfer on Paystack');
      }
      return { status: data.data.status, reference: data.data.reference || reference };
    },

    // GET /transfer/verify/:reference — distinguishes "transfer exists"
    // (found + its status) from "no such transfer" (found: false), which
    // reconciliation needs: not-found PROVES the money never moved.
    async fetchTransferByReference(reference) {
      const { httpOk, statusCode, data } = await request(`/transfer/verify/${encodeURIComponent(reference)}`);
      if (!httpOk || !data?.status || !data?.data) {
        if (statusCode === 404 || (data && data.status === false)) return { found: false, status: null };
        throw new Error(data?.message || 'Failed to verify commission sweep transfer on Paystack');
      }
      return { found: true, status: data.data.status, reference: data.data.reference || reference };
    },
  };
}

// ── Sweep finalisation ─────────────────────────────────────────────────────

// Stamp every ledger record locked into this sweep as swept, then close
// the sweep record as successful. Idempotent: safe to call from the live
// run and from a later reconciliation of the same sweep.
async function finalizeSweepSuccess(db, sweep, paystackStatus) {
  const sweptAt = new Date().toISOString();
  for (const txId of sweep.transactionIds || []) {
    const tx = db.findOne('transactions', (t) => t.id === txId);
    if (tx && !tx.commissionSweepId) {
      await db.update('transactions', tx.id, {
        commissionSweepId: sweep.id,
        commissionSweptAt: sweptAt,
      });
    }
  }
  await db.update(COMMISSION_SWEEPS_COLLECTION, sweep.id, {
    status: 'success',
    paystackStatus: paystackStatus || 'success',
    completedAt: sweptAt,
  });
}

async function markSweepFailed(db, sweep, reason) {
  await db.update(COMMISSION_SWEEPS_COLLECTION, sweep.id, {
    status: 'failed',
    failureReason: String(reason || 'unknown').slice(0, 500),
    completedAt: new Date().toISOString(),
  });
}

// Reconcile every non-final sweep against Paystack BEFORE any new money
// moves. Returns { ok: true, reconciled: [...] } when the way is clear, or
// { ok: false, stuckSweepId } when a previous transfer's state cannot be
// proven — the caller must then abort rather than risk a double payment.
async function reconcileStuckSweeps(db, paystack) {
  const stuck = db.find(COMMISSION_SWEEPS_COLLECTION, (s) => NON_FINAL_STATUSES.has(s.status));
  const reconciled = [];
  for (const sweep of stuck) {
    let verify;
    try {
      verify = await paystack.fetchTransferByReference(sweep.reference || sweep.id);
    } catch (err) {
      console.error(`[COMMISSION SWEEP] Reconciliation check failed for ${sweep.id}:`, err.message);
      return { ok: false, stuckSweepId: sweep.id };
    }
    if (verify.found && verify.status === 'success') {
      await finalizeSweepSuccess(db, sweep, verify.status);
      reconciled.push({ sweepId: sweep.id, outcome: 'success' });
    } else if (verify.found && ['failed', 'abandoned', 'reversed'].includes(verify.status)) {
      await markSweepFailed(db, sweep, `paystack_status_${verify.status}`);
      reconciled.push({ sweepId: sweep.id, outcome: 'failed' });
    } else if (!verify.found) {
      // Paystack has no transfer under this reference: the money provably
      // never moved, so the run is failed and its records stay unswept.
      await markSweepFailed(db, sweep, 'transfer_not_found_at_paystack');
      reconciled.push({ sweepId: sweep.id, outcome: 'not_found' });
    } else {
      // Exists but still in flight (pending/processing/otp/…): wait for a
      // later run to reconcile it. Never start a second transfer.
      return { ok: false, stuckSweepId: sweep.id };
    }
  }
  return { ok: true, reconciled };
}

// ── The sweep ──────────────────────────────────────────────────────────────

export async function runCommissionSweep({ db, paystack, env = process.env, now = new Date() } = {}) {
  const config = readCommissionSweepConfig(env);
  if (!config) {
    console.log('[COMMISSION SWEEP] Not configured: COMMISSION_SWEEP_BANK_CODE / COMMISSION_SWEEP_ACCOUNT_NUMBER are unset — skipping.');
    return { ran: false, configured: false, reason: 'not_configured' };
  }
  const client = paystack || createCommissionSweepPaystackClient(env);

  return withLock('commission-sweep', async () => {
    // 1. A previous run's transfer may still be in flight — prove its
    //    state before moving any new money.
    const reconciliation = await reconcileStuckSweeps(db, client);
    if (!reconciliation.ok) {
      console.error(`[COMMISSION SWEEP] Aborting: previous sweep ${reconciliation.stuckSweepId} is in an unproven state.`);
      return { ran: false, configured: true, reason: 'stuck_sweep_unresolved', stuckSweepId: reconciliation.stuckSweepId };
    }

    // 2. Production safety, mirroring executePaystackTransfer: a test or
    //    mock key in production BLOCKS the transfer — never simulated.
    if (isSweepBlockedByKeyGuard(env)) {
      console.error('[COMMISSION SWEEP] BLOCKED: a test/mock Paystack key is configured in production. Sweep NOT simulated as success.');
      return { ran: false, configured: true, reason: 'blocked_test_key_in_production', reconciled: reconciliation.reconciled };
    }

    // 3. Total the released-but-unswept commission.
    const { records, totalMinor } = collectUnsweptCommission(db);
    if (records.length === 0 || totalMinor <= 0) {
      return { ran: true, configured: true, sweptCount: 0, totalMinor: 0, reason: 'nothing_to_sweep', reconciled: reconciliation.reconciled };
    }

    // 4. Lock the batch into a sweep record BEFORE transferring. The
    //    Paystack transfer reference IS this record's id.
    const dateKey = now.toISOString().slice(0, 10);
    const sweepId = `cmsweep_${dateKey.replace(/-/g, '')}_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const sweep = await db.insert(COMMISSION_SWEEPS_COLLECTION, {
      id: sweepId,
      reference: sweepId,
      date: dateKey,
      transactionIds: records.map((t) => t.id),
      sessionIds: records.map((t) => t.sessionId).filter(Boolean),
      totalMinor,
      currency: 'NGN',
      bankCode: config.bankCode,
      accountNumber: config.accountNumber,
      status: 'initiated',
      simulated: client.simulated === true,
    });

    // 5. Transfer recipient: created once for this destination and cached
    //    on the sweep records; a destination change creates a fresh one.
    let recipientCode = null;
    let accountName = null;
    const cached = db.findOne(COMMISSION_SWEEPS_COLLECTION, (s) =>
      s.id !== sweepId && s.recipientCode && s.bankCode === config.bankCode && s.accountNumber === config.accountNumber);
    if (cached) {
      recipientCode = cached.recipientCode;
      accountName = cached.accountName || null;
    } else {
      try {
        const resolved = await client.resolveAccount(config);
        accountName = resolved.accountName;
        const created = await client.createRecipient({ name: accountName, ...config });
        recipientCode = created.recipientCode;
      } catch (err) {
        await markSweepFailed(db, sweep, err.message);
        return { ran: true, configured: true, status: 'failed', sweepId, totalMinor, error: err.message, reconciled: reconciliation.reconciled };
      }
    }
    await db.update(COMMISSION_SWEEPS_COLLECTION, sweepId, { recipientCode, accountName });

    // 6. Initiate the ONE batched transfer for the day. If the call itself
    //    throws, the outcome is unknowable from here — leave the sweep
    //    'initiated' so the next run reconciles it by reference instead of
    //    blindly retrying and risking a double payment.
    try {
      await client.initiateTransfer({ amountMinor: totalMinor, recipientCode, reference: sweepId });
    } catch (err) {
      console.error(`[COMMISSION SWEEP] Transfer initiation outcome unknown for ${sweepId}:`, err.message);
      return { ran: true, configured: true, status: 'initiated', sweepId, totalMinor, reason: 'initiate_outcome_unknown', reconciled: reconciliation.reconciled };
    }

    // 7. Confirm against Paystack before stamping anything swept.
    let verify = null;
    try {
      verify = await client.fetchTransferByReference(sweepId);
    } catch (err) {
      console.error(`[COMMISSION SWEEP] Post-transfer verification failed for ${sweepId}:`, err.message);
    }
    if (verify && verify.found && verify.status === 'success') {
      await finalizeSweepSuccess(db, { ...sweep, transactionIds: sweep.transactionIds }, verify.status);
      return { ran: true, configured: true, status: 'success', sweepId, sweptCount: records.length, totalMinor, reconciled: reconciliation.reconciled };
    }
    if (verify && verify.found && ['failed', 'abandoned', 'reversed'].includes(verify.status)) {
      await markSweepFailed(db, sweep, `paystack_status_${verify.status}`);
      return { ran: true, configured: true, status: 'failed', sweepId, totalMinor, error: `paystack_status_${verify.status}`, reconciled: reconciliation.reconciled };
    }
    // Still in flight (or unverifiable right now): leave the sweep
    // non-final; the next run reconciles it before sweeping anew.
    await db.update(COMMISSION_SWEEPS_COLLECTION, sweepId, { status: 'pending' });
    return { ran: true, configured: true, status: 'pending', sweepId, totalMinor, reconciled: reconciliation.reconciled };
  });
}

// Cron-safe wrapper, mirroring maybeRunParentActivation: never throws, so
// the daily cron route can isolate it exactly like the other sweeps.
export async function maybeRunCommissionSweep({ db, paystack, env = process.env, now } = {}) {
  try {
    return await runCommissionSweep({ db, paystack, env, now });
  } catch (err) {
    console.error('[COMMISSION SWEEP] Sweep failed (cron result unaffected):', err);
    return { ran: false, error: 'commission_sweep_failed' };
  }
}
