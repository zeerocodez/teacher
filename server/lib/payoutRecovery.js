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
//
// ── HARDENED VERIFICATION (7 Dec 2026, later the same day) ─────────────────
// The recovery's first live apply mis-settled the very record it was
// built for: manny2's ₦178.50 payout, whose transfer HAD been
// OTP-finalised at Paystack (the bank was credited), was refunded as
// 'refunded_transfer_not_found'. The single-transfer fetch below
// (fetchTransferByReference) collapses ANY Paystack response with
// data.status === false — whatever the HTTP status, whatever the
// message — into { found: false }, and the recovery treated that as
// proof the money never moved. It is not proof: it discards the one
// piece of evidence (Paystack's message) that distinguishes a true
// "Transfer not found" from every other status:false response.
// verifyTransferForPayout (below) is the hardened replacement, shared
// by this recovery and the recovery-reconcile action
// (server/lib/payoutReconcile.js):
//   - fetch by reference, capturing HTTP status + Paystack message as
//     evidence; only Paystack's EXPLICIT not-found shape (HTTP 404 +
//     status:false + a "not found" message) counts as not-found;
//   - on any single-fetch miss, search the recent transfers LIST for
//     the reference — or for a transfer matching amount + recipient
//     account + creation date;
//   - 'not_found_definitive' requires BOTH lookups to miss AND the
//     explicit not-found shape from the single fetch. Anything else
//     unreadable or ambiguous classifies 'unproven' and NOTHING is
//     written and NOTHING refunded.
// fetchTransferByReference itself is unchanged: the payout re-check
// action still consumes its { found, status } contract.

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
      fetchTransferRaw: async (reference) => ({
        outcome: 'found', httpStatus: 200, paystackStatus: true, message: 'simulated',
        transferStatus: 'success', reference,
      }),
      listTransfersPage: async ({ page = 1 } = {}) => ({
        outcome: 'ok', httpStatus: 200, paystackStatus: true, message: 'simulated',
        transfers: [], meta: { page, pageCount: page, total: 0 },
      }),
    };
  }
  if (paystackKeyLooksTest(secretKey)) {
    const blockedError = async () => {
      throw new Error('Paystack live key is not configured in production; transfer state cannot be verified.');
    };
    return {
      simulated: false,
      blocked: true,
      fetchTransferByReference: blockedError,
      fetchTransferRaw: blockedError,
      listTransfersPage: blockedError,
    };
  }

  const getJson = async (path) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${PAYSTACK_BASE_URL}${path}`, {
        method: 'GET',
        headers: {
          'Authorization': 'Bearer ' + secretKey,
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      return { res, data };
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    simulated: false,
    blocked: false,
    // GET /transfer/:reference — distinguishes "transfer exists" (found
    // + its status) from "no such transfer" (found: false), which the
    // recovery needs: not-found PROVES the money never moved.
    async fetchTransferByReference(reference) {
      const { res, data } = await getJson(`/transfer/${encodeURIComponent(reference)}`);
      if (!res.ok || !data?.status || !data?.data) {
        if (res.status === 404 || (data && data.status === false)) return { found: false, status: null, reference };
        throw new Error(data?.message || 'Failed to fetch transfer from Paystack');
      }
      return { found: true, status: data.data.status, reference: data.data.reference || reference };
    },

    // GET /transfer/:reference with the EVIDENCE preserved (hardened
    // verification, 7 Dec 2026). Never collapses an ambiguous response
    // into not-found: the outcome is 'not_found' ONLY for Paystack's
    // explicit not-found shape — HTTP 404, status:false, and a "not
    // found" message. Every other non-success response is 'error'
    // (ambiguous), carrying the HTTP status and Paystack's message so
    // a human — and the reconcile's dry-run — can see exactly what
    // Paystack said. Network/timeout failures throw; the caller
    // records them as 'error' evidence too.
    async fetchTransferRaw(reference) {
      const { res, data } = await getJson(`/transfer/${encodeURIComponent(reference)}`);
      const base = {
        httpStatus: res.status,
        paystackStatus: typeof data?.status === 'boolean' ? data.status : null,
        message: data?.message || null,
      };
      if (res.ok && data?.status && data?.data) {
        return { ...base, outcome: 'found', transferStatus: data.data.status || null, reference: data.data.reference || reference };
      }
      if (res.status === 404 && data && data.status === false && /not found/i.test(data.message || '')) {
        return { ...base, outcome: 'not_found', transferStatus: null, reference };
      }
      return { ...base, outcome: 'error', transferStatus: null, reference };
    },

    // GET /transfer (one page of the transfers list). Same evidence
    // discipline: a non-success response is 'error', never an empty
    // list dressed up as "no transfers exist".
    async listTransfersPage({ perPage = 50, page = 1 } = {}) {
      const { res, data } = await getJson(`/transfer?perPage=${encodeURIComponent(perPage)}&page=${encodeURIComponent(page)}`);
      const base = {
        httpStatus: res.status,
        paystackStatus: typeof data?.status === 'boolean' ? data.status : null,
        message: data?.message || null,
      };
      if (res.ok && data?.status && Array.isArray(data?.data)) {
        return {
          ...base,
          outcome: 'ok',
          transfers: data.data,
          meta: {
            page: Number(data.meta?.page) || page,
            pageCount: Number(data.meta?.pageCount) || page,
            total: Number(data.meta?.total) || data.data.length,
          },
        };
      }
      return { ...base, outcome: 'error', transfers: [], meta: { page, pageCount: page, total: 0 } };
    },
  };
}

// ── Hardened verification (shared by the recovery and the reconcile) ───────
// Classifies ONE payout's transfer against Paystack with two lookups —
// fetch-by-reference, then a search of the recent transfers list — and
// returns the classification plus the evidence for both lookups.
// Classifications:
//   'success'              a matching transfer is successful at Paystack
//   'failed'               a matching transfer is failed/abandoned/reversed
//   'nonfinal'             a matching transfer exists but is not final
//   'not_found_definitive' BOTH lookups missed AND the single fetch
//                          returned Paystack's explicit not-found shape
//   'unproven'             anything unreadable or ambiguous — callers
//                          must write NOTHING on this classification
export function classifyTransferStatus(status) {
  if (status === 'success') return 'success';
  if (PAYSTACK_FAILED_STATUSES.has(status)) return 'failed';
  return 'nonfinal';
}

const LIST_SEARCH_PER_PAGE = 50;
const LIST_SEARCH_MAX_PAGES = 3;
const COMPOSITE_MATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

function transferRecipientAccount(transfer) {
  const details = transfer?.recipient?.details || transfer?.recipient || {};
  return details.account_number || details.accountNumber || null;
}

async function searchTransfersList(paystack, payout, reference) {
  const evidence = { outcome: 'error', httpStatus: null, message: null, pagesScanned: 0, transfersScanned: 0, matchedBy: null };
  const seen = [];
  let page = 1;
  for (;;) {
    let result;
    try {
      result = await paystack.listTransfersPage({ perPage: LIST_SEARCH_PER_PAGE, page });
    } catch (err) {
      return { match: null, error: err.message, evidence: { ...evidence, message: err.message } };
    }
    evidence.httpStatus = result.httpStatus ?? null;
    evidence.message = result.message ?? null;
    if (result.outcome !== 'ok') {
      return { match: null, error: result.message || `transfers list returned HTTP ${result.httpStatus}`, evidence: { ...evidence, outcome: 'error' } };
    }
    evidence.outcome = 'ok';
    evidence.pagesScanned += 1;
    evidence.transfersScanned += result.transfers.length;
    seen.push(...result.transfers);
    const pageCount = Number(result.meta?.pageCount) || page;
    if (page >= pageCount || page >= LIST_SEARCH_MAX_PAGES) break;
    page += 1;
  }

  const byReference = seen.find((t) => t && t.reference === reference);
  if (byReference) {
    return { match: { transfer: byReference, matchedBy: 'reference' }, error: null, evidence: { ...evidence, matchedBy: 'reference' } };
  }

  // Composite fallback: same amount, same recipient account, created
  // within a day of the payout's own processing stamp. All three must
  // hold — this exists for a stored reference that no longer resolves
  // (e.g. its bytes were damaged), never as a loose similarity.
  const account = payout?.bankDetails?.accountNumber || null;
  const anchorMs = Date.parse(payout?.processedAt || payout?.requestedAt || '');
  if (account && Number.isFinite(anchorMs)) {
    const byComposite = seen.find((t) => {
      if (!t || Number(t.amount) !== Number(payout.amount)) return false;
      if (transferRecipientAccount(t) !== account) return false;
      const createdMs = Date.parse(t.createdAt || '');
      return Number.isFinite(createdMs) && Math.abs(createdMs - anchorMs) <= COMPOSITE_MATCH_WINDOW_MS;
    });
    if (byComposite) {
      return { match: { transfer: byComposite, matchedBy: 'amount_recipient_date' }, error: null, evidence: { ...evidence, matchedBy: 'amount_recipient_date' } };
    }
  }
  return { match: null, error: null, evidence };
}

export async function verifyTransferForPayout(paystack, payout) {
  const reference = typeof payout?.transferReference === 'string' ? payout.transferReference.trim() : '';
  const evidence = { byReference: null, byList: null };

  let single;
  try {
    single = await paystack.fetchTransferRaw(reference);
  } catch (err) {
    single = { outcome: 'error', httpStatus: null, paystackStatus: null, message: err.message, transferStatus: null, reference: null };
  }
  evidence.byReference = {
    outcome: single.outcome,
    httpStatus: single.httpStatus ?? null,
    paystackStatus: single.paystackStatus ?? null,
    message: single.message ?? null,
    transferStatus: single.transferStatus ?? null,
  };
  if (single.outcome === 'found') {
    return {
      classification: classifyTransferStatus(single.transferStatus),
      transferStatus: single.transferStatus,
      matchedBy: 'reference',
      matchedReference: single.reference || reference,
      paystackEvidence: evidence,
    };
  }

  const list = await searchTransfersList(paystack, payout, reference);
  evidence.byList = list.evidence;
  if (list.match) {
    return {
      classification: classifyTransferStatus(list.match.transfer.status),
      transferStatus: list.match.transfer.status,
      matchedBy: list.match.matchedBy,
      matchedReference: list.match.transfer.reference || reference,
      paystackEvidence: evidence,
    };
  }
  if (list.error) {
    return {
      classification: 'unproven',
      transferStatus: null,
      matchedBy: null,
      matchedReference: null,
      reason: `transfers list search failed: ${list.error}`,
      paystackEvidence: evidence,
    };
  }
  if (single.outcome === 'not_found') {
    return {
      classification: 'not_found_definitive',
      transferStatus: null,
      matchedBy: null,
      matchedReference: null,
      paystackEvidence: evidence,
    };
  }
  return {
    classification: 'unproven',
    transferStatus: null,
    matchedBy: null,
    matchedReference: null,
    reason: `single-transfer fetch was inconclusive (outcome: ${single.outcome}${single.message ? `, Paystack said: ${single.message}` : ''}) and the transfers list search found no matching transfer`,
    paystackEvidence: evidence,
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

    // Hardened verification (7 Dec 2026): two lookups with the
    // evidence preserved. A refund may fire ONLY on a verified failed
    // transfer or a DEFINITIVE not-found (both lookups missed and the
    // single fetch returned Paystack's explicit not-found shape) —
    // never on a collapsed or ambiguous response.
    const verify = await verifyTransferForPayout(paystack, payout);
    const verifiedEntry = { ...entry, paystackEvidence: verify.paystackEvidence };

    if (verify.classification === 'success') {
      await db.update('payout_requests', payout.id, {
        transferStatus: 'success',
        recoveredAt,
        recoveryMarker: PAYOUT_RECOVERY_MARKER,
        recoveryOutcome: 'verified_success',
      });
      results.push({ ...verifiedEntry, outcome: 'verified_success', refundedAmount: 0, matchedBy: verify.matchedBy, matchedReference: verify.matchedReference });
    } else if (verify.classification === 'failed') {
      const result = await refundAndFail(
        payout, entry, 'refunded_transfer_failed',
        `Recovery (7 Dec 2026): Paystack reports the stored transfer as ${verify.transferStatus} — the money never reached the teacher's bank. The amount has been refunded to the teacher's wallet; the teacher may request a new payout.`,
      );
      results.push({ ...result, paystackEvidence: verify.paystackEvidence });
    } else if (verify.classification === 'not_found_definitive') {
      const result = await refundAndFail(
        payout, entry, 'refunded_transfer_not_found',
        'Recovery (7 Dec 2026): Paystack has no transfer under the reference stored for this payout — verified by both the single-transfer lookup and a search of the transfers list. The money never moved. The amount has been refunded to the teacher\'s wallet; the teacher may request a new payout.',
      );
      results.push({ ...result, paystackEvidence: verify.paystackEvidence });
    } else if (verify.classification === 'nonfinal') {
      // Exists but still in flight: hand it to the re-check action.
      await db.update('payout_requests', payout.id, {
        status: 'processing',
        transferStatus: verify.transferStatus,
        recoveredAt,
        recoveryMarker: PAYOUT_RECOVERY_MARKER,
        recoveryOutcome: 'still_processing',
      });
      results.push({ ...verifiedEntry, outcome: 'still_processing', refundedAmount: 0, matchedBy: verify.matchedBy, matchedReference: verify.matchedReference });
    } else {
      // 'unproven': Paystack's state could not be read reliably —
      // skip with NO writes and NO refund.
      results.push({ ...verifiedEntry, outcome: 'unproven', reason: verify.reason || 'Paystack verification was inconclusive' });
    }
  }
  return results;
}
