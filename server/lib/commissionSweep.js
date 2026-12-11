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
//
// ── THE STUCK SWEEP (diagnosed 7 Dec 2026, 15:30–15:52 WAT) ───────────────
// Emmanuel pressed "Release Commission to Bank" for ₦31.50 of retained
// commission. The release answered "in flight at Paystack" — twice, byte-
// identical — while Paystack's UNFILTERED transfers list contained NO
// ₦31.50 transfer, the Paystack balance never moved (₦111.50 throughout)
// and no OTP ever arrived. The mechanism, from this module's own code:
//
//   1. The sweep record is created 'initiated' with the transfer
//      reference set to the sweep id, then POST /transfer is attempted.
//      ₦31.50 is BELOW Paystack's published minimum transfer amount for
//      Nigeria (NGN 50 — Paystack Support, "Transfers: minimum and
//      maximum transfer amounts"; the NGN transaction minimum is also
//      ₦50.00), so Paystack refuses the initiation: the POST returns an
//      error body, initiateTransfer() throws, and the run catches it as
//      'initiate_outcome_unknown', leaving the sweep 'initiated'. The
//      thrown Paystack message was only console.error'd — the result
//      carried no error text, and the dashboard's 'initiated' branch
//      printed the bare "in flight" sentence. No transfer ever existed.
//   2. The second press ran reconcileStuckSweeps, whose only lookup was
//      fetchTransferByReference → GET /transfer/verify/:reference. For a
//      transfer that was never created, Paystack answers a non-200
//      status:false body, and the old client collapsed ANY such body
//      (any HTTP status, any message — the message was discarded) into
//      { found: false }. Reconcile read that as PROOF of absence, marked
//      sweep 1 failed ('transfer_not_found_at_paystack'), freed its
//      ledger records, and the SAME press created sweep 2 — whose
//      initiation was refused identically, producing a byte-identical
//      "in flight" answer. Every further press would burn one sweep
//      record and repeat the loop, never moving money and never
//      surfacing Paystack's actual refusal.
//
// THE FIX (this build): verification is the hardened two-lookup standard
// the payout reconcile proved the same day (verifySweepTransfer below,
// mirroring verifyTransferForPayout in server/lib/payoutRecovery.js —
// mirrored rather than imported because payoutRecovery imports
// paystackKeyLooksTest from THIS module):
//   - verify-by-reference with the evidence preserved (HTTP status +
//     Paystack's verbatim message); "not found" counts ONLY for
//     Paystack's explicit not-found shape (404 + status:false + a
//     "not found" message);
//   - a transfers-LIST search (by reference, then by amount + recipient
//     account + creation window) is the decisive absence test: absence
//     is definitive only when the single verify gave the explicit
//     not-found OR the list was scanned to its end with no match;
//   - anything unreadable or ambiguous classifies 'unproven' and NO
//     state changes — a sweep is never cleared, and money never moves,
//     on a guess;
//   - a thrown initiation is verified the same way before its state is
//     decided: provably-absent → the sweep is marked FAILED with
//     Paystack's refusal carried in the result (error), so the admin
//     sees the real reason instead of "in flight"; genuinely unknowable
//     → left non-final for reconciliation, with the error attached;
//   - every result (and therefore the release endpoint's response and
//     the dashboard message) carries the recorded reference, Paystack's
//     actual status/message and the resulting state as evidence.

import crypto from 'crypto';
import { withLock } from './security.js';
import { paymentTag, transferReason } from './paymentTags.js';

export const COMMISSION_SWEEPS_COLLECTION = 'commission_sweeps';
export const SWEEP_TRANSFER_REASON = transferReason('commission_sweep');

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
      // Hardened-verification surface (mirrors payoutRecovery's
      // simulated client): the single verify reports the transfer found
      // and successful; the list search is a clean empty list.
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
    // NOTE (7 Dec 2026): this legacy contract collapses ANY status:false
    // body into found:false and discards Paystack's message — the exact
    // evidence destruction behind the stuck sweep. It is retained only
    // as the safety-net fallback inside verifySweepTransfer; the sweep
    // itself verifies through fetchTransferRaw + listTransfersPage.
    async fetchTransferByReference(reference) {
      const { httpOk, statusCode, data } = await request(`/transfer/verify/${encodeURIComponent(reference)}`);
      if (!httpOk || !data?.status || !data?.data) {
        if (statusCode === 404 || (data && data.status === false)) return { found: false, status: null };
        throw new Error(data?.message || 'Failed to verify commission sweep transfer on Paystack');
      }
      return { found: true, status: data.data.status, reference: data.data.reference || reference };
    },

    // GET /transfer/verify/:reference with the EVIDENCE preserved
    // (hardened verification, 7 Dec 2026 — same discipline as
    // payoutRecovery's fetchTransferRaw). The outcome is 'not_found'
    // ONLY for Paystack's explicit not-found shape: HTTP 404,
    // status:false, and a "not found" message. Every other non-success
    // response is 'error' (ambiguous), carrying the HTTP status and
    // Paystack's verbatim message. Network/timeout failures throw; the
    // caller records them as 'error' evidence too.
    async fetchTransferRaw(reference) {
      const { httpOk, statusCode, data } = await request(`/transfer/verify/${encodeURIComponent(reference)}`);
      const base = {
        httpStatus: statusCode,
        paystackStatus: typeof data?.status === 'boolean' ? data.status : null,
        message: data?.message || null,
      };
      if (httpOk && data?.status && data?.data) {
        return { ...base, outcome: 'found', transferStatus: data.data.status || null, reference: data.data.reference || reference };
      }
      if (statusCode === 404 && data && data.status === false && /not found/i.test(data.message || '')) {
        return { ...base, outcome: 'not_found', transferStatus: null, reference };
      }
      return { ...base, outcome: 'error', transferStatus: null, reference };
    },

    // GET /transfer (one page of the transfers list). Same evidence
    // discipline: a non-success response is 'error', never an empty
    // list dressed up as "no transfers exist".
    async listTransfersPage({ perPage = 50, page = 1 } = {}) {
      const { httpOk, statusCode, data } = await request(`/transfer?perPage=${encodeURIComponent(perPage)}&page=${encodeURIComponent(page)}`);
      const base = {
        httpStatus: statusCode,
        paystackStatus: typeof data?.status === 'boolean' ? data.status : null,
        message: data?.message || null,
      };
      if (httpOk && data?.status && Array.isArray(data?.data)) {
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

// ── Hardened transfer verification (7 Dec 2026) ────────────────────────────
// Mirrors verifyTransferForPayout in server/lib/payoutRecovery.js (the
// verifier the payout reconcile proved live the same day), adapted to a
// sweep record. Two lookups — verify-by-reference, then a search of the
// recent transfers list — returning a classification plus the evidence
// for both lookups:
//   'success'              a matching transfer is successful at Paystack
//   'failed'               a matching transfer is failed/abandoned/reversed
//   'nonfinal'             a matching transfer exists but is not final
//   'not_found_definitive' the transfer is provably absent: the single
//                          verify returned Paystack's explicit not-found
//                          shape, OR the transfers list was scanned to
//                          its end with no reference/composite match
//   'unproven'             anything unreadable or ambiguous — callers
//                          must write NOTHING on this classification
// The one deliberate difference from the payout verifier: absence here
// may rest on the list alone (scanned to exhaustion), because the
// sweep's verify-by-reference leg answers merchant references with an
// ambiguous error shape on this account — the list is the decisive
// lookup, exactly as it was for the payout reconcile.

const SWEEP_FAILED_STATUSES = new Set(['failed', 'abandoned', 'reversed']);
const LIST_SEARCH_PER_PAGE = 50;
const LIST_SEARCH_MAX_PAGES = 3;
const COMPOSITE_MATCH_WINDOW_MS = 24 * 60 * 60 * 1000;

function classifySweepTransferStatus(status) {
  if (status === 'success') return 'success';
  if (SWEEP_FAILED_STATUSES.has(status)) return 'failed';
  return 'nonfinal';
}

function sweepTransferRecipientAccount(transfer) {
  const details = transfer?.recipient?.details || transfer?.recipient || {};
  return details.account_number || details.accountNumber || null;
}

export async function verifySweepTransfer(paystack, sweep) {
  const reference = sweep?.reference || sweep?.id || '';
  const evidence = { byReference: null, byList: null };

  // Safety net for a client without the hardened surface (an injected
  // double, a future refactor): the legacy { found, status } contract
  // can prove PRESENCE but never ABSENCE — its found:false collapses
  // every status:false body, message discarded — so a legacy not-found
  // classifies 'unproven', never definitive.
  if (typeof paystack?.fetchTransferRaw !== 'function' || typeof paystack?.listTransfersPage !== 'function') {
    if (typeof paystack?.fetchTransferByReference === 'function') {
      try {
        const legacy = await paystack.fetchTransferByReference(reference);
        evidence.byReference = {
          outcome: legacy?.found ? 'found' : 'inconclusive_legacy_contract',
          httpStatus: null, paystackStatus: null, message: null,
          transferStatus: legacy?.status ?? null,
        };
        if (legacy?.found) {
          return {
            classification: classifySweepTransferStatus(legacy.status),
            transferStatus: legacy.status ?? null,
            matchedBy: 'reference',
            matchedReference: legacy.reference || reference,
            paystackEvidence: evidence,
          };
        }
        return {
          classification: 'unproven', transferStatus: null, matchedBy: null, matchedReference: null,
          reason: 'legacy verify contract reported not-found, which the hardened standard cannot treat as proof of absence',
          paystackEvidence: evidence,
        };
      } catch (err) {
        return {
          classification: 'unproven', transferStatus: null, matchedBy: null, matchedReference: null,
          reason: err.message, paystackEvidence: evidence,
        };
      }
    }
    return {
      classification: 'unproven', transferStatus: null, matchedBy: null, matchedReference: null,
      reason: 'paystack client offers no transfer verification', paystackEvidence: evidence,
    };
  }

  // Leg 1 — verify by reference, evidence preserved.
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
      classification: classifySweepTransferStatus(single.transferStatus),
      transferStatus: single.transferStatus,
      matchedBy: 'reference',
      matchedReference: single.reference || reference,
      paystackEvidence: evidence,
    };
  }

  // Leg 2 — search the transfers list. A match settles the state; a
  // miss proves absence ONLY when the list was scanned to its end.
  const listEvidence = {
    outcome: 'error', httpStatus: null, message: null,
    pagesScanned: 0, transfersScanned: 0, matchedBy: null, exhausted: false,
  };
  const seen = [];
  let listError = null;
  let page = 1;
  for (;;) {
    let result;
    try {
      result = await paystack.listTransfersPage({ perPage: LIST_SEARCH_PER_PAGE, page });
    } catch (err) {
      listError = err.message;
      break;
    }
    listEvidence.httpStatus = result.httpStatus ?? null;
    listEvidence.message = result.message ?? null;
    if (result.outcome !== 'ok') {
      listError = result.message || `transfers list returned HTTP ${result.httpStatus}`;
      break;
    }
    listEvidence.outcome = 'ok';
    listEvidence.pagesScanned += 1;
    listEvidence.transfersScanned += result.transfers.length;
    seen.push(...result.transfers);
    const pageCount = Number(result.meta?.pageCount) || page;
    if (page >= pageCount) { listEvidence.exhausted = true; break; }
    if (page >= LIST_SEARCH_MAX_PAGES) break;
    page += 1;
  }
  evidence.byList = listEvidence;

  if (listError && listEvidence.pagesScanned === 0) {
    return {
      classification: 'unproven', transferStatus: null, matchedBy: null, matchedReference: null,
      reason: `transfers list search failed: ${listError}`, paystackEvidence: evidence,
    };
  }

  const byReference = seen.find((t) => t && t.reference === reference);
  if (byReference) {
    listEvidence.matchedBy = 'reference';
    return {
      classification: classifySweepTransferStatus(byReference.status),
      transferStatus: byReference.status ?? null,
      matchedBy: 'reference',
      matchedReference: byReference.reference || reference,
      paystackEvidence: evidence,
    };
  }

  // Composite fallback: same amount, same recipient account, created
  // within a day of the sweep's own stamp. All three must hold.
  const account = sweep?.accountNumber || null;
  const anchorMs = Date.parse(sweep?.createdAt || sweep?.date || '');
  if (account && Number.isFinite(anchorMs)) {
    const byComposite = seen.find((t) => {
      if (!t || Number(t.amount) !== Number(sweep?.totalMinor)) return false;
      if (sweepTransferRecipientAccount(t) !== account) return false;
      const createdMs = Date.parse(t.createdAt || '');
      return Number.isFinite(createdMs) && Math.abs(createdMs - anchorMs) <= COMPOSITE_MATCH_WINDOW_MS;
    });
    if (byComposite) {
      listEvidence.matchedBy = 'amount_recipient_date';
      return {
        classification: classifySweepTransferStatus(byComposite.status),
        transferStatus: byComposite.status ?? null,
        matchedBy: 'amount_recipient_date',
        matchedReference: byComposite.reference || reference,
        paystackEvidence: evidence,
      };
    }
  }

  if (listError) {
    // A partial scan with no match proves nothing about absence.
    return {
      classification: 'unproven', transferStatus: null, matchedBy: null, matchedReference: null,
      reason: `transfers list search incomplete: ${listError}`, paystackEvidence: evidence,
    };
  }
  if (single.outcome === 'not_found' || listEvidence.exhausted) {
    return {
      classification: 'not_found_definitive', transferStatus: null, matchedBy: null, matchedReference: null,
      paystackEvidence: evidence,
    };
  }
  return {
    classification: 'unproven', transferStatus: null, matchedBy: null, matchedReference: null,
    reason: 'single-transfer verify was inconclusive and the transfers list could not be scanned to its end',
    paystackEvidence: evidence,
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
// moves, using the hardened two-lookup verification. Returns
// { ok: true, reconciled: [...] } when the way is clear — each entry
// carrying its Paystack evidence — or { ok: false, stuckSweepId, ... }
// when a previous transfer is genuinely still in flight ('nonfinal':
// abort, reporting its TRUE Paystack status) or its state cannot be
// proven ('unproven': abort, NO state changed, evidence attached). The
// caller must abort in both cases rather than risk a double payment.
// A sweep clears only on proof: verified success (finalised), verified
// failure (marked failed), or definitive absence (marked failed — its
// records were never stamped, so the same run may sweep them afresh).
async function reconcileStuckSweeps(db, paystack) {
  const stuck = db.find(COMMISSION_SWEEPS_COLLECTION, (s) => NON_FINAL_STATUSES.has(s.status));
  const reconciled = [];
  for (const sweep of stuck) {
    let verify;
    try {
      verify = await verifySweepTransfer(paystack, sweep);
    } catch (err) {
      // verifySweepTransfer is built not to throw; if it ever does, the
      // state is by definition unproven — abort with nothing written.
      console.error(`[COMMISSION SWEEP] Reconciliation check failed for ${sweep.id}:`, err.message);
      return {
        ok: false, stuckSweepId: sweep.id, stuckClassification: 'unproven',
        paystackStatus: null, paystackEvidence: null, verifyReason: err.message,
      };
    }
    if (verify.classification === 'success') {
      await finalizeSweepSuccess(db, sweep, verify.transferStatus);
      reconciled.push({
        sweepId: sweep.id, outcome: 'success',
        transferStatus: verify.transferStatus, matchedBy: verify.matchedBy,
        paystackEvidence: verify.paystackEvidence,
      });
    } else if (verify.classification === 'failed') {
      await markSweepFailed(db, sweep, `paystack_status_${verify.transferStatus}`);
      reconciled.push({
        sweepId: sweep.id, outcome: 'failed',
        transferStatus: verify.transferStatus, matchedBy: verify.matchedBy,
        paystackEvidence: verify.paystackEvidence,
      });
    } else if (verify.classification === 'not_found_definitive') {
      // Paystack provably has no transfer for this sweep: the money
      // never moved, so the run is failed and its records stay unswept.
      await markSweepFailed(db, sweep, 'transfer_not_found_at_paystack');
      reconciled.push({
        sweepId: sweep.id, outcome: 'not_found',
        matchedBy: null, paystackEvidence: verify.paystackEvidence,
      });
    } else {
      // 'nonfinal' — the transfer exists and is still moving: wait for a
      // later run; never start a second transfer. 'unproven' — Paystack's
      // state could not be read reliably: change NOTHING and surface the
      // evidence. Either way the run aborts here.
      return {
        ok: false,
        stuckSweepId: sweep.id,
        stuckClassification: verify.classification,
        paystackStatus: verify.transferStatus ?? null,
        paystackEvidence: verify.paystackEvidence,
        verifyReason: verify.reason || null,
      };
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
      console.error(`[COMMISSION SWEEP] Aborting: previous sweep ${reconciliation.stuckSweepId} is ${reconciliation.stuckClassification || 'unresolved'} at Paystack.`);
      return {
        ran: false, configured: true, reason: 'stuck_sweep_unresolved',
        stuckSweepId: reconciliation.stuckSweepId,
        stuckClassification: reconciliation.stuckClassification || null,
        paystackStatus: reconciliation.paystackStatus ?? null,
        paystackEvidence: reconciliation.paystackEvidence ?? null,
        verifyReason: reconciliation.verifyReason ?? null,
      };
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
    const sweepId = `EV-SWEEP-${dateKey.replace(/-/g, '')}-${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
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
      paymentTag: paymentTag('commission_sweep', {
        payerRef: 'platform_commission',
        payeeRef: `bank:${config.bankCode}:****${String(config.accountNumber).slice(-4)}`,
      }),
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

    // Settle the fresh sweep from a hardened verification result. Used
    // after a RETURNED initiation and after a THROWN one alike: the
    // thrown case is verified BEFORE its state is decided, so a refusal
    // Paystack provably never booked becomes an honest failure carrying
    // Paystack's own message — not an "in flight" mystery (7 Dec 2026).
    const settleFreshSweep = async (verify, { initiateError = null } = {}) => {
      const base = {
        ran: true, configured: true, sweepId, totalMinor,
        reconciled: reconciliation.reconciled,
        paystackEvidence: verify?.paystackEvidence ?? null,
        ...(initiateError ? { initiateError } : {}),
      };
      if (verify && verify.classification === 'success') {
        await finalizeSweepSuccess(db, { ...sweep, transactionIds: sweep.transactionIds }, verify.transferStatus);
        return { ...base, status: 'success', sweptCount: records.length, paystackStatus: verify.transferStatus };
      }
      if (verify && verify.classification === 'failed') {
        await markSweepFailed(db, sweep, `paystack_status_${verify.transferStatus}`);
        return { ...base, status: 'failed', error: `paystack_status_${verify.transferStatus}`, paystackStatus: verify.transferStatus };
      }
      if (verify && verify.classification === 'not_found_definitive' && initiateError) {
        // The initiation threw AND Paystack provably holds no transfer
        // for this reference: the refusal is real (e.g. the amount is
        // below Paystack's minimum transfer amount). Mark the sweep
        // failed with Paystack's own words; the records stay unswept
        // and the reason is visible in the response, never hidden.
        await markSweepFailed(db, sweep, `initiate_refused: ${initiateError}`);
        return { ...base, status: 'failed', error: initiateError, reason: 'initiate_refused_no_transfer' };
      }
      if (verify && verify.classification === 'nonfinal') {
        await db.update(COMMISSION_SWEEPS_COLLECTION, sweepId, { status: 'pending' });
        return { ...base, status: 'pending', paystackStatus: verify.transferStatus ?? null };
      }
      // not_found_definitive after a RETURNED initiation (Paystack said
      // the POST landed yet no transfer exists anywhere — contradictory;
      // list lag is possible) or 'unproven': leave the sweep non-final
      // with the evidence attached; the next run reconciles it first.
      if (!initiateError) {
        await db.update(COMMISSION_SWEEPS_COLLECTION, sweepId, { status: 'pending' });
        return { ...base, status: 'pending', paystackStatus: verify?.transferStatus ?? null, verifyReason: verify?.reason || 'initiate_unverified_no_transfer' };
      }
      // Thrown initiation + genuinely unknowable outcome: the original
      // safety contract — leave the sweep 'initiated' so the next run
      // reconciles it instead of blindly retrying a double payment.
      return { ...base, status: 'initiated', reason: 'initiate_outcome_unknown', verifyReason: verify?.reason || null };
    };

    // 6. Initiate the ONE batched transfer for the day. A throw no longer
    //    ends the story: the sweep is verified (step 7) before its state
    //    is decided, and the error text travels with the result and is
    //    stamped on the sweep record.
    let initiateError = null;
    try {
      await client.initiateTransfer({ amountMinor: totalMinor, recipientCode, reference: sweepId });
    } catch (err) {
      initiateError = err.message;
      console.error(`[COMMISSION SWEEP] Transfer initiation threw for ${sweepId}:`, err.message);
      await db.update(COMMISSION_SWEEPS_COLLECTION, sweepId, { initiateError: String(err.message).slice(0, 500) });
    }

    // 7. Confirm against Paystack (hardened, evidence-carrying) before
    //    stamping anything swept — whether the initiation returned or
    //    threw.
    let verify = null;
    try {
      verify = await verifySweepTransfer(client, { ...sweep, reference: sweepId });
    } catch (err) {
      console.error(`[COMMISSION SWEEP] Post-transfer verification failed for ${sweepId}:`, err.message);
    }
    return settleFreshSweep(verify, { initiateError });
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
