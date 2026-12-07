// ── Payout verification + recovery (7 Dec 2026) ────────────────────────────
// The incident: an admin approval of a teacher's ₦178.50 payout was
// recorded status 'approved' and announced in the admin console as
// "SUCCESSFULLY DISBURSED VIA PAYSTACK TRANSFER", while Paystack's own
// balance/transfer history proved NO transfer ever ran (balance
// untouched, zero transfers that day). The teacher's wallet had been
// deducted at request time and was never refunded — the money sat in
// limbo in our own ledger.
//
// Root cause (server.js POST /api/admin/payouts/:id/respond): the
// approve branch called executePaystackTransfer and NEVER checked the
// returned object's status:
//   - the function RETURNS { status: 'failed', error } without throwing
//     when its production test-key guard fires — the caller recorded
//     'approved' anyway (with transferReference 'simulated' from its
//     `|| 'simulated'` fallback);
//   - a real Paystack initiation can return data.status 'pending' /
//     'otp' — the caller recorded 'approved' and announced money sent;
//   - a request whose stored bankDetails lacked bankCode took an else
//     branch that marked 'approved' with NO transfer attempted and no
//     reference/status fields stored at all.
// The respond endpoint now branches on the verified outcome (see
// server.js); THIS lib is the repair for records already mis-marked,
// plus the Paystack verify client the re-check action and the recovery
// share. It mirrors the relist pattern (server/lib/relistCohort.js):
// a pure plan (dry-run) + an execute step, with the admin endpoint
// (POST /api/admin/payouts/recover-unverified) and the CLI twin
// (scripts/recover-unverified-payouts.js) as thin shells.
//
// SCOPE: payout_requests with status 'approved' whose transfer is NOT
// verified successful — transferStatus !== 'success', or the stored
// reference missing / 'simulated'. Nothing else is ever touched:
// pending/failed/rejected records are already honest, and an approved
// record with transferStatus 'success' AND a real reference is the one
// shape the old code could only have written after a real Paystack
// 'success' response.
//
// APPLY SEMANTICS (per record, against Paystack truth):
//   - real reference + Paystack says 'success' → the transfer WAS real:
//     correct transferStatus to 'success'. No money moves.
//   - real reference + Paystack still non-final → status 'processing'
//     (the re-check action settles it later). No money moves.
//   - real reference + Paystack 'failed'/'abandoned'/'reversed', or no
//     transfer found under the reference, or NO real reference at all →
//     the money provably never reached the bank: refund the full amount
//     to the teacher's wallet (the existing wallet-update path, exactly
//     once) and mark the record 'failed' with errorDetails naming this
//     recovery.
//   - Paystack state UNPROVABLE (verify call errors, production key
//     guard) → the record is skipped with NO writes and NO refund. A
//     recovery must never refund on a guess: if the transfer had in
//     fact succeeded, refunding would pay the teacher twice.
// IDEMPOTENT: every written record leaves the scope (status flips, or
// transferStatus becomes 'success' with its real reference) and carries
// the recovery marker, so a re-run plans zero candidates.

import { paystackKeyLooksTest } from './commissionSweep.js';
import { maskAccountNumber } from './teacherBankAccount.js';

export const PAYOUT_RECOVERY_MARKER = 'payout_recovery_2026_12_07';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 20_000;
const PAYSTACK_FAILED_STATUSES = new Set(['failed', 'abandoned', 'reversed']);

// A reference is real only when a non-empty string that is not the old
// code's 'simulated' fallback (the sandbox path's `trsf_…` references
// are real strings from executePaystackTransfer's non-production
// simulation; they never exist in a production store).
export function hasRealTransferReference(payout) {
  const ref = typeof payout?.transferReference === 'string' ? payout.transferReference.trim() : '';
  return ref.length > 0 && ref !== 'simulated';
}

export function isUnverifiedApprovedPayout(payout) {
  if (!payout || payout.status !== 'approved') return false;
  return !(payout.transferStatus === 'success' && hasRealTransferReference(payout));
}

// Which defective path most likely marked this record "paid", read off
// its stored fields — the dry-run's diagnostic value. (The stored
// fields are the only evidence; this names the shape, not a certainty.)
export function suspectedPathFor(payout) {
  if (payout.transferStatus === 'failed') return 'returned_failure_object_recorded_as_paid';
  if (typeof payout.transferStatus === 'string' && payout.transferStatus.length > 0
    && payout.transferStatus !== 'success') return 'non_final_status_recorded_as_paid';
  if (!hasRealTransferReference(payout) && payout.transferReference) return 'simulated_reference_recorded_as_paid';
  if (payout.transferStatus === 'success' && !hasRealTransferReference(payout)) return 'success_without_verifiable_reference';
  if (!payout.transferReference && !payout.transferStatus) return 'silent_skip_no_transfer_attempted';
  return 'unknown_unverified_shape';
}

// The dry-run report entry for one in-scope record. Account numbers are
// MASKED (last four only) — the full number never leaves the store.
export function describePayoutForRecovery(payout, teacherName) {
  const bankDetails = payout.bankDetails || null;
  return {
    id: payout.id,
    teacherId: payout.teacherId,
    teacherName: teacherName || payout.teacherId,
    amount: payout.amount,
    amountNgn: Number(payout.amount || 0) / 100,
    requestedAt: payout.requestedAt || null,
    processedAt: payout.processedAt || null,
    transferReference: payout.transferReference || null,
    transferStatus: payout.transferStatus || null,
    hasBankCode: Boolean(bankDetails?.bankCode),
    hasBankAccountNumber: Boolean(bankDetails?.accountNumber),
    bankName: bankDetails?.bankName || null,
    accountMasked: bankDetails?.accountNumber ? maskAccountNumber(bankDetails.accountNumber) : null,
    suspectedPath: suspectedPathFor(payout),
  };
}

// Pure plan: the in-scope records, described. `nameFor(teacherId)`
// resolves a display name (the shells pass a users/teachers lookup).
export function planPayoutRecovery(payoutRequests, nameFor = () => null) {
  return (payoutRequests || [])
    .filter(isUnverifiedApprovedPayout)
    .map((p) => describePayoutForRecovery(p, nameFor(p.teacherId)));
}

// ── Paystack verify client (injectable for tests) ──────────────────────────
// Mirrors createCommissionSweepPaystackClient's contract: a test/mock
// key simulates only outside production; in production a test-looking
// key BLOCKS — fetchTransferByReference throws, which the recovery
// treats as "unprovable" (skip, never refund on a guess).
export function createPayoutPaystackClient(env = process.env, fetchImpl = fetch) {
  const secretKey = env.PAYSTACK_SECRET_KEY;

  if (paystackKeyLooksTest(secretKey) && env.NODE_ENV !== 'production') {
    return {
      simulated: true,
      blocked: false,
      fetchTransferByReference: async (reference) => ({ found: true, status: 'success', reference }),
    };
  }
  if (paystackKeyLooksTest(secretKey)) {
    return {
      simulated: false,
      blocked: true,
      fetchTransferByReference: async () => {
        throw new Error('Paystack live key is not configured in production; transfer state cannot be verified.');
      },
    };
  }

  return {
    simulated: false,
    blocked: false,
    // GET /transfer/:reference — distinguishes "transfer exists" (found
    // + its status) from "no such transfer" (found: false), which the
    // recovery needs: not-found PROVES the money never moved.
    async fetchTransferByReference(reference) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const res = await fetchImpl(`${PAYSTACK_BASE_URL}/transfer/${encodeURIComponent(reference)}`, {
          method: 'GET',
          headers: {
            'Authorization': 'Bearer ' + secretKey,
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.status || !data?.data) {
          if (res.status === 404 || (data && data.status === false)) return { found: false, status: null, reference };
          throw new Error(data?.message || 'Failed to fetch transfer from Paystack');
        }
        return { found: true, status: data.data.status, reference: data.data.reference || reference };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// ── Apply ──────────────────────────────────────────────────────────────────
// Settles every planned candidate against Paystack truth. `db` is the
// platform store (findOne/update — the same wallet-update path the
// payout failure branches use). Returns one result per candidate with
// its outcome; a candidate whose state cannot be proven is reported
// 'unproven' and left completely untouched.
export async function executePayoutRecovery({ db, paystack, candidates, now = new Date() }) {
  const recoveredAt = now.toISOString();
  const results = [];

  const refundAndFail = async (payout, entry, outcome, errorDetails) => {
    const wallet = db.findOne('wallets', (w) => w.uid === payout.teacherId);
    if (!wallet) {
      // No wallet to refund into: write NOTHING (the record stays in
      // scope and is reported loudly) rather than mark it failed with
      // the teacher's money unaccounted for.
      return { ...entry, outcome: 'wallet_missing', reason: 'teacher wallet not found — record left untouched, no refund written' };
    }
    await db.update('wallets', wallet.id, { balance: Number(wallet.balance) + Number(payout.amount) });
    await db.update('payout_requests', payout.id, {
      status: 'failed',
      errorDetails,
      recoveredAt,
      recoveryMarker: PAYOUT_RECOVERY_MARKER,
      recoveryOutcome: outcome,
    });
    return { ...entry, outcome, refundedAmount: payout.amount };
  };

  for (const entry of candidates || []) {
    // Re-read and re-check scope at write time: a record settled since
    // the plan (or by a previous recovery run) is skipped — this is
    // what makes apply idempotent and exactly-once.
    const payout = db.findOne('payout_requests', (r) => r.id === entry.id);
    if (!payout || !isUnverifiedApprovedPayout(payout) || payout.recoveredAt) {
      results.push({ ...entry, outcome: 'skipped', reason: 'no_longer_in_scope' });
      continue;
    }

    if (!hasRealTransferReference(payout)) {
      // No reference Paystack could be asked about: the approval wrote
      // nothing a transfer could hang from, so no transfer was made
      // from this record.
      results.push(await refundAndFail(
        payout, entry, 'refunded_no_reference',
        'Recovery (7 Dec 2026): this payout was recorded as paid without a verifiable Paystack transfer — no transfer reference was stored, and Paystack\'s history for the period shows no such transfer. The amount has been refunded to the teacher\'s wallet; the teacher may request a new payout.',
      ));
      continue;
    }

    let verify;
    try {
      verify = await paystack.fetchTransferByReference(payout.transferReference);
    } catch (err) {
      results.push({ ...entry, outcome: 'unproven', reason: err.message });
      continue;
    }

    if (verify.found && verify.status === 'success') {
      await db.update('payout_requests', payout.id, {
        transferStatus: 'success',
        recoveredAt,
        recoveryMarker: PAYOUT_RECOVERY_MARKER,
        recoveryOutcome: 'verified_success',
      });
      results.push({ ...entry, outcome: 'verified_success', refundedAmount: 0 });
    } else if (verify.found && PAYSTACK_FAILED_STATUSES.has(verify.status)) {
      results.push(await refundAndFail(
        payout, entry, 'refunded_transfer_failed',
        `Recovery (7 Dec 2026): Paystack reports the stored transfer as ${verify.status} — the money never reached the teacher's bank. The amount has been refunded to the teacher's wallet; the teacher may request a new payout.`,
      ));
    } else if (!verify.found) {
      results.push(await refundAndFail(
        payout, entry, 'refunded_transfer_not_found',
        'Recovery (7 Dec 2026): Paystack has no transfer under the reference stored for this payout — the money never moved. The amount has been refunded to the teacher\'s wallet; the teacher may request a new payout.',
      ));
    } else {
      // Exists but still in flight: hand it to the re-check action.
      await db.update('payout_requests', payout.id, {
        status: 'processing',
        transferStatus: verify.status,
        recoveredAt,
        recoveryMarker: PAYOUT_RECOVERY_MARKER,
        recoveryOutcome: 'still_processing',
      });
      results.push({ ...entry, outcome: 'still_processing', refundedAmount: 0 });
    }
  }
  return results;
}
