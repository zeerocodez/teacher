// ── Payout recovery reconciliation (7 Dec 2026) ────────────────────────────
// The repair for the repair. The payout recovery's first live apply
// (POST /api/admin/payouts/recover-unverified, server/lib/
// payoutRecovery.js) settled manny2's ₦178.50 payout as
// 'refunded_transfer_not_found' — but the transfer WAS real: it had
// been OTP-finalised at Paystack, Paystack showed it successful, and
// the teacher's GTBank account was credited. The recovery's
// single-transfer lookup collapsed Paystack's response into
// "not found" (any data.status === false became found:false, message
// discarded), so it refunded ₦178.50 to the teacher's wallet on top
// of the bank credit: the teacher held the money twice.
//
// THIS lib reconciles exactly the records that recovery mis-settled
// that way — payout_requests it stamped recoveryOutcome
// 'refunded_transfer_not_found' under recoveryMarker
// 'payout_recovery_2026_12_07'. Verification is the HARDENED shared
// verify (verifyTransferForPayout in payoutRecovery.js: fetch by
// reference + transfers-list search, evidence preserved, definitive
// not-found only when both lookups miss on an explicit Paystack
// not-found). Apply, per record:
//   - transfer verified 'success' at Paystack → the refund was
//     erroneous: reverse it exactly once (debit the teacher's wallet
//     by the refunded amount — REFUSED, with no writes, when the
//     wallet cannot cover it), restore the record to 'approved' /
//     transferStatus 'success', and stamp the reconciliation marker
//     + a note naming this action and its date.
//   - transfer definitively not found → the refund was right: the
//     record is left EXACTLY as the recovery left it.
//   - transfer verified failed → the money never reached the bank
//     either way: refund stands, record untouched.
//   - transfer still non-final, or state unprovable → untouched, and
//     the result says so with the Paystack evidence attached.
// IDEMPOTENT: a reconciled record carries reconciledAt + the
// reconcile marker and drops out of scope; a second apply changes
// nothing. Verification is GET-only — this lib never asks Paystack
// to move money; the only money movement is the wallet reversal
// above, through the same wallet-update path everything else uses.

import {
  PAYOUT_RECOVERY_MARKER,
  hasRealTransferReference,
  verifyTransferForPayout,
} from './payoutRecovery.js';
import { maskAccountNumber } from './teacherBankAccount.js';

export const PAYOUT_RECONCILE_MARKER = 'payout_reconcile_2026_12_07';
export const RECOVERY_NOT_FOUND_OUTCOME = 'refunded_transfer_not_found';

// Scope: ONLY records the 7 Dec 2026 recovery itself settled as
// refunded_transfer_not_found (its structured stamps — recoveryMarker
// + recoveryOutcome — are the key; the recovery also wrote an
// errorDetails beginning "Recovery (7 Dec 2026): Paystack has no
// transfer under the reference stored for this payout"), and that no
// reconcile run has settled yet.
export function isRecoveryRefundNotFound(payout) {
  return Boolean(payout)
    && payout.recoveryMarker === PAYOUT_RECOVERY_MARKER
    && payout.recoveryOutcome === RECOVERY_NOT_FOUND_OUTCOME
    && !payout.reconciledAt;
}

// Diagnostics for the stored transfer reference, so the dry-run can
// settle from live data whether the reference the recovery looked up
// was byte-complete: its length, whether every character sits inside
// the set Paystack references use ([A-Za-z0-9_-]), and whether it
// carries a literal ellipsis (a truncated render stored as data).
// Nothing in the chain truncates the reference —
// describePayoutForRecovery passes it raw and the respond endpoint
// stored Paystack's data.reference raw — so a clean diagnostic here
// points at the response-classification defect, not damaged bytes.
export function referenceDiagnostics(reference) {
  const ref = typeof reference === 'string' ? reference : '';
  const charsetOk = ref.length > 0 && /^[A-Za-z0-9_-]+$/.test(ref);
  return {
    length: ref.length,
    charsetOk,
    hasCharactersOutsideCharset: !charsetOk,
    containsEllipsis: ref.includes('...') || ref.includes('…'),
  };
}

// The dry-run report entry for one in-scope record: the recovery's own
// stamps, the stored reference's diagnostics, and the planned action.
// Account numbers are MASKED, as everywhere else.
export function describePayoutForReconcile(payout, teacherName) {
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
    referenceDiagnostics: referenceDiagnostics(payout.transferReference),
    recoveryOutcome: payout.recoveryOutcome || null,
    recoveredAt: payout.recoveredAt || null,
    bankName: bankDetails?.bankName || null,
    accountMasked: bankDetails?.accountNumber ? maskAccountNumber(bankDetails.accountNumber) : null,
    plannedAction: 'verify the transfer with the hardened two-lookup check; ONLY if Paystack verifies it successful, reverse the recovery refund exactly once and restore this record to approved/success — otherwise leave the record exactly as the recovery left it',
  };
}

// Pure plan: the in-scope records, described. `nameFor(teacherId)`
// resolves a display name (the shells pass a users/teachers lookup).
export function planPayoutReconcile(payoutRequests, nameFor = () => null) {
  return (payoutRequests || [])
    .filter(isRecoveryRefundNotFound)
    .map((p) => describePayoutForReconcile(p, nameFor(p.teacherId)));
}

// ── Apply ──────────────────────────────────────────────────────────────────
// Settles every planned candidate against hardened Paystack truth.
// Returns one result per candidate; a candidate whose transfer does
// not verify 'success' is left completely untouched (the refund the
// recovery wrote stands unless success is PROVEN).
export async function executePayoutReconcile({ db, paystack, candidates, now = new Date() }) {
  const reconciledAt = now.toISOString();
  const results = [];

  for (const entry of candidates || []) {
    // Re-read and re-check scope at write time: a record settled
    // since the plan (or by a previous reconcile run) is skipped —
    // this is what makes apply idempotent and exactly-once.
    const payout = db.findOne('payout_requests', (r) => r.id === entry.id);
    if (!payout || !isRecoveryRefundNotFound(payout)) {
      results.push({ ...entry, outcome: 'skipped', reason: 'no_longer_in_scope' });
      continue;
    }

    if (!hasRealTransferReference(payout)) {
      // In-scope records were refunded by the not-found branch, which
      // only runs on a real reference — a record without one is not
      // verifiable and must not be guessed at.
      results.push({ ...entry, outcome: 'unproven', reason: 'no real transfer reference stored — nothing to verify against Paystack' });
      continue;
    }

    const verify = await verifyTransferForPayout(paystack, payout);
    const verifiedEntry = { ...entry, paystackEvidence: verify.paystackEvidence };

    if (verify.classification === 'success') {
      const wallet = db.findOne('wallets', (w) => w.uid === payout.teacherId);
      if (!wallet) {
        results.push({ ...verifiedEntry, outcome: 'wallet_missing', reason: 'teacher wallet not found — record left untouched, no reversal written' });
        continue;
      }
      const amount = Number(payout.amount);
      const balance = Number(wallet.balance);
      if (!Number.isFinite(balance) || balance < amount) {
        // The teacher has already spent (or moved) part of the
        // erroneous refund: reversing would drive the wallet negative
        // on a guess about where the money went. Refuse and report —
        // a human settles this one.
        results.push({
          ...verifiedEntry,
          outcome: 'reversal_refused_insufficient_balance',
          reason: `teacher wallet balance (${balance}) cannot cover the reversal of the erroneous refund (${amount}) — record left untouched`,
          walletBalance: balance,
          requiredAmount: amount,
        });
        continue;
      }
      const note = `Reconciliation (7 Dec 2026): the payout recovery of 7 Dec 2026 refunded this payout after its single-transfer lookup reported the transfer not found, but the transfer (reference ${verify.matchedReference || payout.transferReference}) is verified SUCCESSFUL at Paystack — the teacher's bank was credited. The erroneous wallet refund has been reversed exactly once by the recovery reconciliation, and this record is restored to paid.`;
      await db.update('wallets', wallet.id, { balance: balance - amount });
      await db.update('payout_requests', payout.id, {
        status: 'approved',
        transferStatus: 'success',
        errorDetails: note,
        reconciledAt,
        reconcileMarker: PAYOUT_RECONCILE_MARKER,
        reconcileOutcome: 'reconciled_refund_reversed',
        reconcileNote: note,
      });
      results.push({
        ...verifiedEntry,
        outcome: 'reconciled_refund_reversed',
        reversedAmount: amount,
        matchedBy: verify.matchedBy,
        matchedReference: verify.matchedReference,
      });
    } else if (verify.classification === 'not_found_definitive') {
      // Both lookups missed on an explicit Paystack not-found: the
      // recovery's refund was right. Leave the record EXACTLY as the
      // recovery left it.
      results.push({ ...verifiedEntry, outcome: 'refund_stands_not_found', reversedAmount: 0 });
    } else if (verify.classification === 'failed') {
      // The transfer exists but failed/abandoned/reversed — the money
      // never reached the bank, so the refund stands here too.
      results.push({ ...verifiedEntry, outcome: 'refund_stands_transfer_failed', reversedAmount: 0, transferStatus: verify.transferStatus });
    } else if (verify.classification === 'nonfinal') {
      // A live, unfinished transfer: the bank may yet be credited,
      // which would then need its own reconciliation. Write nothing.
      results.push({ ...verifiedEntry, outcome: 'transfer_still_nonfinal', reversedAmount: 0, transferStatus: verify.transferStatus, matchedBy: verify.matchedBy, matchedReference: verify.matchedReference });
    } else {
      results.push({ ...verifiedEntry, outcome: 'unproven', reason: verify.reason || 'Paystack verification was inconclusive' });
    }
  }
  return results;
}
