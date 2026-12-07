// ── Single Reconciliation Point (GET /api/admin/reconcile) ─────────────
// Commissioned by Emmanuel, 7 Dec 2026 ("Let's have a single point to
// reconcile accounts") after the day's two money incidents: a payout
// recorded 'approved' while Paystack's transfer still sat at 'otp', and
// a refund issued against a transfer that had in fact succeeded. Both
// happened because platform records and Paystack's records were never
// lined up on one screen. This module is that screen's engine.
//
// READ-ONLY BY DESIGN: it never moves money, never edits a record,
// never approves anything. Fixes stay in the existing tools (payout
// recheck / recover / reconcile, commission release). This module only
// SEES and VERIFIES.
//
// HONESTY CONTRACT (the Money view's): a figure fed by an unreadable
// collection comes back null with the source named in
// unavailableCollections; a check that depends on Paystack data reads
// 'unverified' when Paystack cannot be read — never zero, never pass.
//
// PAYSTACK VERIFICATION (hard rule, learned 7 Dec 2026): transfers are
// verified through the transfers LIST only — exact reference match,
// else the composite (amount + recipient account + creation within
// ±24h) — the decisive lookup in the hardened verifiers
// (searchTransfersList in payoutRecovery.js, verifySweepTransfer in
// commissionSweep.js), whose matching rules this module mirrors over
// the full fetched list. The single-transfer fetch
// (GET /transfer/:reference with a merchant reference) is NEVER used:
// it answers HTTP 400 "Transfer ID/code specified is invalid", which
// the old recovery code misread as "not found" and refunded against.
// The list pages themselves come from createPayoutPaystackClient — the
// hardened client, with its evidence discipline (a non-success
// response is 'error', never an empty list dressed up as "no
// transfers exist") and its key guard (a test-looking key BLOCKS in
// production; outside production it simulates).
//
// CONSERVATION: the components are the stored-data definitions the
// Money view already audits (credited top-ups; wallet balances by
// owner role; escrow summed over wallets; verified payouts out). The
// residual is stated plainly with the components shown — the equation
// is never forced. Known legitimate residual sources that CAN be
// computed from stored data (admin balance resets, flagged top-ups)
// are listed alongside so a gap is inspectable, not mysterious.

import { computeAdminMoney } from './adminMoney.js';
import {
  sumUnsweptCommission,
  readCommissionSweepConfig,
  paystackKeyLooksTest,
  COMMISSION_SWEEPS_COLLECTION,
} from './commissionSweep.js';
import {
  createPayoutPaystackClient,
  hasRealTransferReference,
  isUnverifiedApprovedPayout,
} from './payoutRecovery.js';
import { maskAccountNumber } from './teacherBankAccount.js';

export const RECONCILE_COLLECTIONS = ['wallets', 'users', 'transactions', 'sessions', 'payout_requests', COMMISSION_SWEEPS_COLLECTION];

const PAYSTACK_BASE_URL = 'https://api.paystack.co';
const REQUEST_TIMEOUT_MS = 20_000;
const TRANSFERS_PER_PAGE = 50;
const TRANSFERS_MAX_PAGES = 10;
const SETTLEMENTS_PER_PAGE = 25;
const SETTLEMENTS_MAX_PAGES = 2;
const COMPOSITE_MATCH_WINDOW_MS = 24 * 60 * 60 * 1000;
const NON_FINAL_SWEEP_STATUSES = new Set(['initiated', 'pending']);

// ── Reconcile Paystack client (injectable for tests) ───────────────────
// Transfers list: the hardened payout client, reused as-is. Balance
// and settlements: the same Bearer/timeout/evidence discipline and the
// same key guard — a test-looking key simulates outside production and
// BLOCKS in production (every external read throws, which the compute
// layer records as Unverified, never as a figure).

export function createReconcilePaystackClient(env = process.env, fetchImpl = fetch) {
  const payoutClient = createPayoutPaystackClient(env, fetchImpl);
  const secretKey = env.PAYSTACK_SECRET_KEY;
  const simulated = paystackKeyLooksTest(secretKey) && env.NODE_ENV !== 'production';
  const blocked = paystackKeyLooksTest(secretKey) && env.NODE_ENV === 'production';

  const getJson = async (path) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${PAYSTACK_BASE_URL}${path}`, {
        method: 'GET',
        headers: {
          Authorization: 'Bearer ' + secretKey,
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
    simulated,
    blocked,
    listTransfersPage: (args) => payoutClient.listTransfersPage(args),

    // GET /balance — the transfer-available balance (NGN entry).
    async fetchBalance() {
      if (blocked) throw new Error('Paystack live key is not configured in production; balance cannot be verified.');
      if (simulated) return { outcome: 'simulated', availableMinor: 0, currency: 'NGN' };
      const { res, data } = await getJson('/balance');
      if (!res.ok || !data?.status || !Array.isArray(data?.data)) {
        throw new Error(data?.message || 'Failed to fetch Paystack balance');
      }
      const ngn = data.data.find((b) => b?.currency === 'NGN') || data.data[0];
      if (!ngn) throw new Error('Paystack returned no balance entries');
      return { outcome: 'ok', availableMinor: Number(ngn.balance) || 0, currency: ngn.currency || 'NGN' };
    },

    // GET /settlement — what Paystack has actually paid out to the
    // settlement bank account. Same evidence discipline as the
    // transfers list: a non-success response is 'error', never an
    // empty list dressed up as "no settlements exist".
    async fetchSettlementsPage({ perPage = SETTLEMENTS_PER_PAGE, page = 1 } = {}) {
      if (blocked) throw new Error('Paystack live key is not configured in production; settlements cannot be verified.');
      if (simulated) {
        return {
          outcome: 'ok', httpStatus: 200, paystackStatus: true, message: 'simulated',
          settlements: [], meta: { page, pageCount: page, total: 0 },
        };
      }
      const { res, data } = await getJson(`/settlement?perPage=${encodeURIComponent(perPage)}&page=${encodeURIComponent(page)}`);
      const base = {
        httpStatus: res.status,
        paystackStatus: typeof data?.status === 'boolean' ? data.status : null,
        message: data?.message || null,
      };
      if (res.ok && data?.status && Array.isArray(data?.data)) {
        return {
          ...base,
          outcome: 'ok',
          settlements: data.data,
          meta: {
            page: Number(data.meta?.page) || page,
            pageCount: Number(data.meta?.pageCount) || page,
            total: Number(data.meta?.total) || data.data.length,
          },
        };
      }
      return { ...base, outcome: 'error', settlements: [], meta: { page, pageCount: page, total: 0 } };
    },
  };
}

// ── Transfers list: fetch every page up to the cap ─────────────────────
// A page error makes the whole fetch 'error' with the partial scan
// discarded for absence purposes: absence may only be asserted from a
// list scanned to its end ('exhausted').

async function fetchAllTransfers(paystack) {
  const transfers = [];
  let pagesScanned = 0;
  let exhausted = false;
  let page = 1;
  for (;;) {
    let result;
    try {
      result = await paystack.listTransfersPage({ perPage: TRANSFERS_PER_PAGE, page });
    } catch (err) {
      return { ok: false, error: err.message, transfers, pagesScanned, exhausted: false };
    }
    if (result.outcome !== 'ok') {
      return { ok: false, error: result.message || `transfers list returned HTTP ${result.httpStatus}`, transfers, pagesScanned, exhausted: false };
    }
    pagesScanned += 1;
    transfers.push(...result.transfers);
    const pageCount = Number(result.meta?.pageCount) || page;
    if (page >= pageCount) { exhausted = true; break; }
    if (page >= TRANSFERS_MAX_PAGES) break;
    page += 1;
  }
  return { ok: true, error: null, transfers, pagesScanned, exhausted };
}

async function fetchAllSettlements(paystack) {
  const settlements = [];
  let pagesScanned = 0;
  let page = 1;
  for (;;) {
    let result;
    try {
      result = await paystack.fetchSettlementsPage({ perPage: SETTLEMENTS_PER_PAGE, page });
    } catch (err) {
      return { ok: false, error: err.message, settlements, pagesScanned };
    }
    if (result.outcome !== 'ok') {
      return { ok: false, error: result.message || `settlements list returned HTTP ${result.httpStatus}`, settlements, pagesScanned };
    }
    pagesScanned += 1;
    settlements.push(...result.settlements);
    const pageCount = Number(result.meta?.pageCount) || page;
    if (page >= pageCount || page >= SETTLEMENTS_MAX_PAGES) break;
    page += 1;
  }
  return { ok: true, error: null, settlements, pagesScanned };
}

// ── Matching (mirrors the hardened verifiers' rules) ──────────────────

function transferRecipientAccount(transfer) {
  const details = transfer?.recipient?.details || transfer?.recipient || {};
  return details.account_number || details.accountNumber || null;
}

function buildTransferIndex(transfers) {
  const byReference = new Map();
  for (const t of transfers) {
    if (t && typeof t.reference === 'string' && t.reference && !byReference.has(t.reference)) {
      byReference.set(t.reference, t);
    }
  }
  return { byReference, all: transfers };
}

// Classify one internal record (payout or sweep) against the fetched
// list. Returns:
//   { state: 'verified_success' }  matching transfer, status success
//   { state: 'found', transferStatus }  matching transfer, other status
//   { state: 'absent' }            no match in a list scanned to its end
//   { state: 'unknown' }           no match and the list is partial, or
//                                  the list could not be read at all
function classifyAgainstList(index, listFetch, { reference, amountMinor, accountNumber, anchorMs }) {
  if (!listFetch.ok) return { state: 'unknown', transferStatus: null, matchedBy: null };
  if (reference) {
    const byRef = index.byReference.get(reference);
    if (byRef) {
      return {
        state: byRef.status === 'success' ? 'verified_success' : 'found',
        transferStatus: byRef.status ?? null,
        matchedBy: 'reference',
        transfer: byRef,
      };
    }
  }
  if (accountNumber && Number.isFinite(anchorMs)) {
    const byComposite = index.all.find((t) => {
      if (!t || Number(t.amount) !== Number(amountMinor)) return false;
      if (transferRecipientAccount(t) !== accountNumber) return false;
      const createdMs = Date.parse(t.createdAt || '');
      return Number.isFinite(createdMs) && Math.abs(createdMs - anchorMs) <= COMPOSITE_MATCH_WINDOW_MS;
    });
    if (byComposite) {
      return {
        state: byComposite.status === 'success' ? 'verified_success' : 'found',
        transferStatus: byComposite.status ?? null,
        matchedBy: 'amount_recipient_date',
        transfer: byComposite,
      };
    }
  }
  return listFetch.exhausted
    ? { state: 'absent', transferStatus: null, matchedBy: null }
    : { state: 'unknown', transferStatus: null, matchedBy: null };
}

const tsMs = (...values) => {
  for (const v of values) {
    if (v) {
      const t = Date.parse(v);
      if (Number.isFinite(t)) return t;
    }
  }
  return null;
};

const groupByState = (rows, amountOf) => {
  const map = new Map();
  for (const r of rows) {
    const key = r.status || 'unknown';
    const entry = map.get(key) || { status: key, count: 0, amountMinor: 0 };
    entry.count += 1;
    entry.amountMinor += Number(amountOf(r)) || 0;
    map.set(key, entry);
  }
  return [...map.values()].sort((a, b) => a.status.localeCompare(b.status));
};

// ── The reconciliation ─────────────────────────────────────────────────

export async function computeAdminReconciliation({ db, paystack, env = process.env, now = new Date(), blindSet = new Set() }) {
  const nowMs = now.getTime();
  const fig = (sources, value) => (sources.some((s) => blindSet.has(s)) ? null : value);

  const wallets = db.find('wallets') || [];
  const users = db.find('users') || [];
  const transactions = db.find('transactions') || [];
  const payoutRequests = db.find('payout_requests') || [];
  const sweeps = db.find(COMMISSION_SWEEPS_COLLECTION) || [];

  // Internal totals — the Money view's audited definitions, all-time.
  const money = computeAdminMoney(db, { startMs: 0, endMs: nowMs + 1, nowMs, blindSet });
  const teacherUids = new Set(users.filter((u) => u.role === 'Teacher').map((u) => u.uid));
  const teacherWalletBalances = wallets
    .filter((w) => w.uid !== 'admin_1' && teacherUids.has(w.uid))
    .reduce((sum, w) => sum + (Number(w.balance) || 0), 0);
  const adminWallet = wallets.find((w) => w.uid === 'admin_1') || null;
  const adminWalletBalance = adminWallet ? (Number(adminWallet.balance) || 0) : 0;

  const nameFor = (uid) => {
    const u = users.find((x) => x.uid === uid);
    return u?.name || u?.fullName || u?.email || uid;
  };

  // ── External reads (each isolated: one failure never poisons another)
  const fetchedAt = new Date().toISOString();
  const errors = {};

  let balance = null;
  try {
    const b = await paystack.fetchBalance();
    balance = { availableMinor: b.availableMinor, currency: b.currency || 'NGN' };
  } catch (err) {
    errors.balance = err.message;
  }

  const listFetch = await fetchAllTransfers(paystack);
  if (!listFetch.ok) errors.transfers = listFetch.error;
  const transferIndex = buildTransferIndex(listFetch.transfers);

  const settlementsFetch = await fetchAllSettlements(paystack);
  if (!settlementsFetch.ok) errors.settlements = settlementsFetch.error;
  const settlements = settlementsFetch.ok
    ? settlementsFetch.settlements.slice(0, 10).map((s) => ({
      id: s.id ?? null,
      status: s.status || null,
      totalAmountMinor: s.total_amount != null ? Number(s.total_amount) : (s.amount != null ? Number(s.amount) : null),
      settlementDate: s.settlement_date || s.createdAt || s.created_at || null,
    }))
    : null;

  const external = {
    fetchedAt,
    simulated: paystack.simulated === true,
    blocked: paystack.blocked === true,
    paystackBalance: balance,
    transfers: listFetch.ok
      ? { scanned: listFetch.transfers.length, pagesScanned: listFetch.pagesScanned, exhausted: listFetch.exhausted }
      : null,
    settlements,
    errors,
  };

  // ── Check 1: paid means paid ─────────────────────────────────────────
  const paidDiscrepancies = [];
  const paidUnverified = [];
  let paidVerifiedCount = 0;
  const payoutsBlind = blindSet.has('payout_requests');
  for (const p of payoutRequests) {
    if (p.status !== 'approved') continue;
    const entry = {
      id: p.id,
      teacherId: p.teacherId,
      teacherName: nameFor(p.teacherId),
      amountMinor: Number(p.amount) || 0,
      reference: p.transferReference || null,
      accountMasked: p.bankDetails?.accountNumber ? maskAccountNumber(p.bankDetails.accountNumber) : null,
    };
    if (isUnverifiedApprovedPayout(p)) {
      // The 7 Dec shape: recorded as paid without a verified success
      // behind it. An internal inconsistency — no Paystack read needed
      // to name it, and none could excuse it.
      paidDiscrepancies.push({
        ...entry,
        kind: 'approved_without_verified_success',
        detail: `Recorded as paid with transferStatus ${p.transferStatus ? `'${p.transferStatus}'` : 'missing'}${hasRealTransferReference(p) ? '' : ' and no verifiable transfer reference'} — the stored record does not show a Paystack-confirmed success.`,
      });
      continue;
    }
    const cls = classifyAgainstList(transferIndex, listFetch, {
      reference: p.transferReference.trim(),
      amountMinor: p.amount,
      accountNumber: p.bankDetails?.accountNumber || null,
      anchorMs: tsMs(p.processedAt, p.requestedAt),
    });
    if (cls.state === 'verified_success') {
      paidVerifiedCount += 1;
    } else if (cls.state === 'found') {
      paidDiscrepancies.push({
        ...entry, kind: 'paystack_status_not_success',
        detail: `Recorded as paid, but Paystack reports the transfer as '${cls.transferStatus}'.`,
      });
    } else if (cls.state === 'absent') {
      paidDiscrepancies.push({
        ...entry, kind: 'no_transfer_at_paystack',
        detail: 'Recorded as paid, but the transfers list — scanned to its end — holds no matching transfer. The money is not evidenced as having moved.',
      });
    } else {
      paidUnverified.push({
        ...entry, kind: 'verification_unavailable',
        detail: listFetch.ok
          ? 'No matching transfer in the fetched window, and the list was not scanned to its end — absence cannot be asserted.'
          : 'Paystack transfers could not be read, so this record’s payment cannot be verified right now.',
      });
    }
  }
  const paidMeansPaid = {
    id: 'paid_means_paid',
    label: 'Paid means paid',
    status: payoutsBlind ? 'unverified' : (paidDiscrepancies.length > 0 ? 'fail' : (paidUnverified.length > 0 ? 'unverified' : 'pass')),
    summary: payoutsBlind
      ? 'The payout_requests collection could not be read, so paid records cannot be verified.'
      : `${paidVerifiedCount} paid payout(s) verified against Paystack; ${paidDiscrepancies.length} discrepancy(ies); ${paidUnverified.length} unverifiable right now.`,
    discrepancies: paidDiscrepancies,
    unverifiedItems: paidUnverified,
  };

  // ── Check 2: no orphans ──────────────────────────────────────────────
  const accountedRefs = new Set();
  for (const p of payoutRequests) {
    if (typeof p.transferReference === 'string' && p.transferReference.trim()) accountedRefs.add(p.transferReference.trim());
  }
  for (const s of sweeps) {
    if (s.reference) accountedRefs.add(s.reference);
    if (s.id) accountedRefs.add(s.id);
  }
  // Transfers consumed by a composite match to a record are accounted
  // for even though their reference differs from the stored one.
  const consumedTransfers = new Set();
  const markCompositeConsumed = ({ amountMinor, accountNumber, anchorMs }) => {
    if (!accountNumber || !Number.isFinite(anchorMs)) return;
    const t = listFetch.transfers.find((x) => x
      && Number(x.amount) === Number(amountMinor)
      && transferRecipientAccount(x) === accountNumber
      && Number.isFinite(Date.parse(x.createdAt || ''))
      && Math.abs(Date.parse(x.createdAt) - anchorMs) <= COMPOSITE_MATCH_WINDOW_MS);
    if (t) consumedTransfers.add(t);
  };
  for (const p of payoutRequests) {
    if (p.status === 'approved' || p.status === 'processing') {
      markCompositeConsumed({ amountMinor: p.amount, accountNumber: p.bankDetails?.accountNumber || null, anchorMs: tsMs(p.processedAt, p.requestedAt) });
    }
  }
  for (const s of sweeps) {
    markCompositeConsumed({ amountMinor: s.totalMinor, accountNumber: s.accountNumber || null, anchorMs: tsMs(s.createdAt, s.date) });
  }
  const orphans = listFetch.ok
    ? listFetch.transfers
      .filter((t) => t && t.status === 'success' && !accountedRefs.has(t.reference) && !consumedTransfers.has(t))
      .map((t) => ({
        reference: t.reference || null,
        amountMinor: Number(t.amount) || 0,
        recipientAccountMasked: transferRecipientAccount(t) ? maskAccountNumber(transferRecipientAccount(t)) : null,
        createdAt: t.createdAt || null,
        detail: 'A successful Paystack transfer with no matching payout or sweep record on the platform.',
      }))
    : [];
  const noOrphans = {
    id: 'no_orphans',
    label: 'No orphan transfers',
    status: !listFetch.ok ? 'unverified' : (orphans.length > 0 ? 'fail' : 'pass'),
    summary: !listFetch.ok
      ? 'Paystack transfers could not be read, so orphan transfers cannot be ruled out.'
      : `${orphans.length} successful transfer(s) without a platform record, out of ${listFetch.transfers.length} scanned${listFetch.exhausted ? ' (list scanned to its end)' : ' (list NOT scanned to its end — older transfers were not seen)'}.`,
    discrepancies: orphans,
    unverifiedItems: [],
  };

  // ── Check 3: processing is fresh ─────────────────────────────────────
  const processingItems = [];
  let processingUnknown = 0;
  const pushProcessing = (item) => {
    if (item.paystackPresence === 'unknown') processingUnknown += 1;
    processingItems.push(item);
  };
  for (const p of payoutRequests) {
    if (p.status !== 'processing') continue;
    const cls = classifyAgainstList(transferIndex, listFetch, {
      reference: typeof p.transferReference === 'string' ? p.transferReference.trim() : '',
      amountMinor: p.amount,
      accountNumber: p.bankDetails?.accountNumber || null,
      anchorMs: tsMs(p.processedAt, p.requestedAt),
    });
    const anchor = tsMs(p.processedAt, p.requestedAt);
    pushProcessing({
      kind: 'payout',
      id: p.id,
      name: nameFor(p.teacherId),
      amountMinor: Number(p.amount) || 0,
      internalStatus: p.status,
      transferStatus: p.transferStatus || null,
      reference: p.transferReference || null,
      paystackStatus: cls.transferStatus ?? null,
      paystackPresence: cls.state === 'verified_success' || cls.state === 'found' ? 'found' : (cls.state === 'absent' ? 'absent' : 'unknown'),
      ageHours: anchor ? Math.max(0, Math.round(((nowMs - anchor) / 3_600_000) * 10) / 10) : null,
    });
  }
  for (const s of sweeps) {
    if (!NON_FINAL_SWEEP_STATUSES.has(s.status)) continue;
    const cls = classifyAgainstList(transferIndex, listFetch, {
      reference: s.reference || s.id || '',
      amountMinor: s.totalMinor,
      accountNumber: s.accountNumber || null,
      anchorMs: tsMs(s.createdAt, s.date),
    });
    const anchor = tsMs(s.createdAt, s.date);
    pushProcessing({
      kind: 'sweep',
      id: s.id,
      name: 'Commission sweep',
      amountMinor: Number(s.totalMinor) || 0,
      internalStatus: s.status,
      transferStatus: s.paystackStatus || null,
      reference: s.reference || s.id || null,
      paystackStatus: cls.transferStatus ?? null,
      paystackPresence: cls.state === 'verified_success' || cls.state === 'found' ? 'found' : (cls.state === 'absent' ? 'absent' : 'unknown'),
      ageHours: anchor ? Math.max(0, Math.round(((nowMs - anchor) / 3_600_000) * 10) / 10) : null,
      recordedError: s.initiateError || s.failureReason || null,
    });
  }
  const processingFresh = {
    id: 'processing_fresh',
    label: 'Non-final items, with their real Paystack state',
    status: processingUnknown > 0 ? 'unverified' : 'pass',
    summary: processingItems.length === 0
      ? 'Nothing is sitting in a non-final state.'
      : `${processingItems.length} item(s) in a non-final state${processingUnknown > 0 ? `, ${processingUnknown} whose Paystack state could not be read` : ''}.`,
    items: processingItems,
    discrepancies: [],
    unverifiedItems: [],
  };

  // ── Check 4: conservation ────────────────────────────────────────────
  // payoutsOut uses VERIFIED payouts where Paystack could be read; if
  // it could not, the platform's approved sum stands in and the check
  // is unverified — the substitution is stated, never silent.
  const approvedPayouts = payoutRequests.filter((p) => p.status === 'approved');
  const verifiedPayoutsOut = approvedPayouts
    .filter((p) => !isUnverifiedApprovedPayout(p))
    .filter((p) => classifyAgainstList(transferIndex, listFetch, {
      reference: p.transferReference.trim(),
      amountMinor: p.amount,
      accountNumber: p.bankDetails?.accountNumber || null,
      anchorMs: tsMs(p.processedAt, p.requestedAt),
    }).state === 'verified_success')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const payoutsOutVerified = listFetch.ok;
  const payoutsOut = payoutsOutVerified ? verifiedPayoutsOut : (money.flows.payoutsDisbursed ?? 0);
  const balanceResets = transactions
    .filter((t) => t.type === 'admin_balance_reset')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const flaggedTopups = transactions
    .filter((t) => t.type === 'wallet_topup' && String(t.status || '').startsWith('flagged'))
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const comp = {
    topupsIn: money.flows.topupsReceived,
    parentBalances: money.totals.parentWalletBalances,
    escrowHeld: money.totals.heldInEscrow,
    teacherBalances: fig(['wallets', 'users'], teacherWalletBalances),
    adminBalance: fig(['wallets'], adminWalletBalance),
    payoutsOut: fig(['payout_requests'], payoutsOut),
  };
  const compValues = Object.values(comp);
  const residual = compValues.some((v) => v === null)
    ? null
    : comp.topupsIn - (comp.parentBalances + comp.escrowHeld + comp.teacherBalances + comp.adminBalance + comp.payoutsOut);
  const conservationNotes = [
    'Top-ups in = credited wallet top-ups (card, not flagged) + DVA bank-transfer top-ups, all time.',
    'Accounted = current parent balances + escrow held across all wallets + current teacher balances + admin wallet balance + payouts out.',
    payoutsOutVerified
      ? 'Payouts out counts only payouts whose transfer Paystack verifies as successful.'
      : 'Paystack could not be read: payouts out is the platform’s approved-payout sum, NOT verified — treat this check as provisional.',
    `Admin balance resets total ₦${(balanceResets / 100).toFixed(2)} (corrections that move balances without a top-up record) and flagged top-ups total ₦${(flaggedTopups / 100).toFixed(2)} (excluded from top-ups in) — either can legitimately explain part of a residual.`,
  ];
  const conservation = {
    id: 'conservation',
    label: 'Conservation of funds',
    status: residual === null ? 'unverified' : (residual === 0 ? (payoutsOutVerified ? 'pass' : 'unverified') : 'fail'),
    summary: residual === null
      ? 'A source collection could not be read, so the conservation equation cannot be computed.'
      : residual === 0
        ? 'Every kobo of credited top-ups is accounted for in current balances, escrow and verified payouts out.'
        : `Residual of ₦${(residual / 100).toFixed(2)} is not accounted for by current balances, escrow and payouts out — see the components and notes; the gap is inspectable, not hidden.`,
    components: comp,
    residualMinor: residual,
    notes: conservationNotes,
    discrepancies: [],
    unverifiedItems: [],
  };

  // ── Check 5: commission truth ────────────────────────────────────────
  const settledReleases = transactions.filter((t) => t.type === 'escrow_release' && t.status === 'settled');
  const earned = settledReleases.reduce((sum, t) => sum + (Number(t.commission) > 0 ? Math.round(Number(t.commission)) : 0), 0);
  const stampedRows = settledReleases.filter((t) => t.commissionSweepId);
  const stamped = stampedRows.reduce((sum, t) => sum + (Number(t.commission) > 0 ? Math.round(Number(t.commission)) : 0), 0);
  const retained = sumUnsweptCommission(transactions);
  const sweepById = new Map(sweeps.map((s) => [s.id, s]));
  const commissionDiscrepancies = [];
  const commissionUnverified = [];
  if (earned - stamped !== retained) {
    commissionDiscrepancies.push({
      kind: 'retained_arithmetic_mismatch',
      detail: `Earned ₦${(earned / 100).toFixed(2)} − swept-stamped ₦${(stamped / 100).toFixed(2)} = ₦${((earned - stamped) / 100).toFixed(2)}, but the unswept sum reads ₦${(retained / 100).toFixed(2)}.`,
    });
  }
  for (const t of stampedRows) {
    const sweep = sweepById.get(t.commissionSweepId);
    if (!sweep) {
      commissionDiscrepancies.push({
        kind: 'stamped_to_missing_sweep',
        detail: `Ledger record ${t.id} is stamped swept by ${t.commissionSweepId}, but no such sweep record exists.`,
      });
    } else if (sweep.status !== 'success') {
      commissionDiscrepancies.push({
        kind: 'stamped_to_unsuccessful_sweep',
        detail: `Ledger record ${t.id} is stamped swept by sweep ${sweep.id}, whose status is '${sweep.status}', not 'success'.`,
      });
    }
  }
  const successSweeps = sweeps.filter((s) => s.status === 'success');
  for (const s of successSweeps) {
    const stampedSum = stampedRows
      .filter((t) => t.commissionSweepId === s.id)
      .reduce((sum, t) => sum + (Number(t.commission) > 0 ? Math.round(Number(t.commission)) : 0), 0);
    if (stampedSum !== Number(s.totalMinor)) {
      commissionDiscrepancies.push({
        kind: 'sweep_total_mismatch',
        detail: `Sweep ${s.id} closed at ₦${(Number(s.totalMinor) / 100).toFixed(2)} but its stamped ledger records sum to ₦${(stampedSum / 100).toFixed(2)}.`,
      });
    }
    const cls = classifyAgainstList(transferIndex, listFetch, {
      reference: s.reference || s.id || '',
      amountMinor: s.totalMinor,
      accountNumber: s.accountNumber || null,
      anchorMs: tsMs(s.createdAt, s.date),
    });
    if (cls.state === 'found') {
      commissionDiscrepancies.push({
        kind: 'sweep_transfer_not_successful',
        detail: `Sweep ${s.id} is marked successful, but Paystack reports its transfer as '${cls.transferStatus}'.`,
      });
    } else if (cls.state === 'absent') {
      commissionDiscrepancies.push({
        kind: 'sweep_transfer_missing',
        detail: `Sweep ${s.id} is marked successful, but the transfers list — scanned to its end — holds no matching transfer.`,
      });
    } else if (cls.state === 'unknown') {
      commissionUnverified.push({
        kind: 'sweep_verification_unavailable',
        detail: `Sweep ${s.id}'s transfer could not be verified against Paystack right now.`,
      });
    }
  }
  const commissionTruth = {
    id: 'commission_truth',
    label: 'Commission truth',
    status: blindSet.has('transactions') || blindSet.has(COMMISSION_SWEEPS_COLLECTION)
      ? 'unverified'
      : (commissionDiscrepancies.length > 0 ? 'fail' : (commissionUnverified.length > 0 ? 'unverified' : 'pass')),
    summary: `Earned ₦${(earned / 100).toFixed(2)}; swept (stamped to successful sweeps) ₦${(stamped / 100).toFixed(2)}; retained ₦${(retained / 100).toFixed(2)}.`,
    earnedMinor: fig(['transactions'], earned),
    sweptMinor: fig(['transactions'], stamped),
    retainedMinor: money.totals.commissionBalance,
    discrepancies: commissionDiscrepancies,
    unverifiedItems: commissionUnverified,
  };

  // ── Accounts block ───────────────────────────────────────────────────
  const sweepConfig = readCommissionSweepConfig(env);
  const flutterwaveSweptTotal = successSweeps.reduce((sum, s) => sum + (Number(s.totalMinor) || 0), 0);
  const accounts = {
    parentWalletBalances: money.totals.parentWalletBalances,
    heldInEscrow: money.totals.heldInEscrow,
    teacherWalletBalances: fig(['wallets', 'users'], teacherWalletBalances),
    adminWalletBalance: fig(['wallets'], adminWalletBalance),
    retainedCommission: money.totals.commissionBalance,
    payoutsByState: fig(['payout_requests'], groupByState(payoutRequests, (p) => p.amount)),
    sweepsByState: fig([COMMISSION_SWEEPS_COLLECTION], groupByState(sweeps, (s) => s.totalMinor)),
    nonFinalSweeps: fig([COMMISSION_SWEEPS_COLLECTION], sweeps
      .filter((s) => NON_FINAL_SWEEP_STATUSES.has(s.status))
      .map((s) => ({
        id: s.id,
        status: s.status,
        amountMinor: Number(s.totalMinor) || 0,
        reference: s.reference || s.id || null,
        recordedError: s.initiateError || s.failureReason || null,
        createdAt: s.createdAt || null,
      }))),
    flutterwaveCommissionAccount: {
      configured: Boolean(sweepConfig),
      bankCode: sweepConfig?.bankCode || null,
      accountNumber: sweepConfig?.accountNumber || null,
      sweptTotalMinor: fig([COMMISSION_SWEEPS_COLLECTION], flutterwaveSweptTotal),
      successfulSweeps: fig([COMMISSION_SWEEPS_COLLECTION], successSweeps.length),
      note: 'Platform-side totals only: this is what the platform’s records say was swept to the Flutterwave MFB commission account. Bank-side receipt is confirmed manually by Emmanuel — there is no API access to this account.',
    },
  };

  const checks = [paidMeansPaid, noOrphans, processingFresh, conservation, commissionTruth];
  const overall = checks.some((c) => c.status === 'fail')
    ? 'fail'
    : (checks.some((c) => c.status === 'unverified') ? 'unverified' : 'pass');

  return {
    generatedAt: fetchedAt,
    overall,
    accounts,
    external,
    checks,
    degraded: blindSet.size > 0,
    unavailableCollections: [...blindSet],
  };
}
