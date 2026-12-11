// ── Admin Money View (GET /api/admin/money) ─────────────────────────────
// Emmanuel, 3 Dec 2026: the admin must see total wallet balances and be
// able to select what they view by period (daily / weekly / monthly /
// custom range), with MRR visibility.
//
// AUDIT BASIS (traced in the codebase before building — every figure
// below names the stored records it is computed from; anything the
// stored data could not support honestly was left out):
//   - Wallets live in 'wallets' as { uid, balance, escrow } (minor
//     units) with NO role field: ownership is resolved through 'users'
//     (role === 'Parent'), the same definition GET /api/admin/stats
//     uses for registeredParents. The admin wallet is uid 'admin_1'.
//   - The 'transactions' ledger carries a business timestamp in `date`
//     (db.insert also stamps createdAt; `date` wins, createdAt is the
//     fallback). Types that represent money actually credited to a
//     wallet: 'wallet_topup' (card; a record whose status starts with
//     'flagged' is money that did NOT cleanly credit — excluded) and
//     'bank_transfer_topup' (Paystack DVA deposits; unmatched deposits
//     write no record at all). 'admin_balance_reset' rows are admin
//     corrections, never income, and are excluded by type.
//   - Every escrow release writes exactly ONE settled 'escrow_release'
//     record carrying the split { amount, commission, payout } (see
//     releaseSessionEscrow in server/server.js and the commissionSweep
//     header, which relies on the same contract). Commission earned is
//     therefore the stored `commission` sum — never re-derived from a
//     rate. Card-path 'commission' ledger rows are NOT used: they are
//     written at charge time, before any release exists.
//   - Sessions carry `cost` (minor units) and a db-stamped `createdAt`.
//     Booking value counts sessions whose CURRENT status is an active
//     booking status (security.js isActiveBookingStatus): declined,
//     expired, cancelled and refunded bookings have left that set, so a
//     refunded booking never inflates the figure.
//   - Payouts disbursed = 'payout_requests' with status 'approved',
//     stamped `processedAt` when the admin approved and the transfer
//     fired. Pending/rejected/failed requests never disbursed.
//   - A term series is ordinary sessions sharing a seriesId; the
//     unreleased remainder is sessions with escrowReleased !== true in
//     an active booking status.
//
// MRR HONESTY: EduVistar is a marketplace, not a subscription product —
// there is no subscription ledger to read MRR from. The figure labelled
// MRR is the trailing-30-day commission on released lessons, and the
// dashboard card states that basis in its subtitle (with the configured
// commission rate). Nothing here invents a subscription metric.
//
// PERIODS: all boundaries are Africa/Lagos calendar boundaries (Lagos
// has observed a constant UTC+1 offset throughout the platform's life;
// the conversion below is computed through Intl rather than a hardcoded
// offset, so it stays correct even if that ever changes). Windows are
// half-open [start, end): a record stamped exactly at `end` belongs to
// the next window. 'week' is the Monday-start week containing Lagos
// today. 'custom' takes from/to Lagos calendar dates (yyyy-mm-dd) and
// covers both dates in full.

import { isActiveBookingStatus } from './security.js';
import { isValidSeriesDateString } from './recurringSeries.js';
import { sumUnsweptCommission } from './commissionSweep.js';
import { classifyRecordTag, PAYMENT_PRODUCT, PAYMENT_ENTITY, PAYMENT_ENTITY_RC } from './paymentTags.js';

export const MONEY_TIMEZONE = 'Africa/Lagos';
export const MONEY_COLLECTIONS = ['wallets', 'users', 'transactions', 'sessions', 'payout_requests', 'platform_config', 'commission_sweeps'];

const DAY_MS = 86_400_000;

// ── Lagos calendar helpers ──────────────────────────────────────────────

const ymdFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: MONEY_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const fullFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: MONEY_TIMEZONE, hour12: false,
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function part(parts, type) {
  return Number(parts.find((p) => p.type === type).value);
}

// The Lagos calendar date (y/m/d) that a UTC instant falls on.
export function lagosYmd(date) {
  const parts = ymdFmt.formatToParts(date);
  return { y: part(parts, 'year'), m: part(parts, 'month'), d: part(parts, 'day') };
}

// Lagos's UTC offset (ms) at a given UTC instant, derived via Intl.
function lagosOffsetMs(utcMs) {
  const parts = fullFmt.formatToParts(new Date(utcMs));
  const asUtc = Date.UTC(
    part(parts, 'year'), part(parts, 'month') - 1, part(parts, 'day'),
    part(parts, 'hour') % 24, part(parts, 'minute'), part(parts, 'second'),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

// The UTC instant of Lagos midnight at the start of Lagos date (y, m, d).
export function lagosMidnightUtcMs(y, m, d) {
  const guess = Date.UTC(y, m - 1, d);
  return guess - lagosOffsetMs(guess);
}

// Shift a calendar date by whole days (pure calendar maths, UTC-based).
function shiftYmd({ y, m, d }, days) {
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

function midnightOf({ y, m, d }) {
  return lagosMidnightUtcMs(y, m, d);
}

// Resolve the requested period to a half-open UTC window [startMs, endMs).
// Returns { kind, startMs, endMs } or { error } for a bad request.
export function resolveMoneyPeriod({ period, from, to } = {}, now = new Date()) {
  const kind = String(period || 'month').toLowerCase();
  const today = lagosYmd(now);

  if (kind === 'today') {
    const startMs = midnightOf(today);
    return { kind, startMs, endMs: midnightOf(shiftYmd(today, 1)) };
  }
  if (kind === 'week') {
    // Monday-start: weekday of the Lagos calendar date (0 = Sunday).
    const dow = new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay();
    const monday = shiftYmd(today, -((dow + 6) % 7));
    return { kind, startMs: midnightOf(monday), endMs: midnightOf(shiftYmd(monday, 7)) };
  }
  if (kind === 'month') {
    const first = { y: today.y, m: today.m, d: 1 };
    const next = today.m === 12 ? { y: today.y + 1, m: 1, d: 1 } : { y: today.y, m: today.m + 1, d: 1 };
    return { kind, startMs: midnightOf(first), endMs: midnightOf(next) };
  }
  if (kind === 'custom') {
    if (!isValidSeriesDateString(from) || !isValidSeriesDateString(to)) {
      return { error: 'A custom range needs valid from and to dates (yyyy-mm-dd).' };
    }
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    const startMs = lagosMidnightUtcMs(fy, fm, fd);
    const endMs = midnightOf(shiftYmd({ y: ty, m: tm, d: td }, 1));
    if (endMs <= startMs) {
      return { error: 'The custom range end date must not be before its start date.' };
    }
    return { kind, startMs, endMs };
  }
  return { error: `Unknown period "${period}". Use today, week, month or custom.` };
}

// ── Aggregation ─────────────────────────────────────────────────────────

// A record's business timestamp: the ledger's own `date` stamp first,
// the db insert stamp as fallback. Unparseable/missing → null (the
// record belongs to no window — never silently counted).
function tsOf(rec, fields) {
  for (const f of fields) {
    const v = rec?.[f];
    if (v) {
      const t = Date.parse(v);
      if (!Number.isNaN(t)) return t;
    }
  }
  return null;
}

const inWindow = (t, startMs, endMs) => t !== null && t >= startMs && t < endMs;
const sumBy = (rows, pick) => rows.reduce((sum, r) => sum + (Number(pick(r)) || 0), 0);

// Money that actually credited a wallet: card top-ups that were not
// flagged (flagged = unresolved/cross-user money parked for manual
// reconciliation, not a clean credit) plus DVA bank-transfer top-ups.
function isCreditedTopup(t) {
  if (t.type === 'bank_transfer_topup') return true;
  if (t.type === 'wallet_topup') return !String(t.status || '').startsWith('flagged');
  return false;
}

export function computeAdminMoney(db, { startMs, endMs, nowMs, blindSet = new Set() }) {
  // A figure is null when ANY collection it is computed from is blind —
  // the same honesty contract as GET /api/admin/stats (never a zero
  // fabricated from an unreadable cache).
  const fig = (sources, value) => (sources.some((s) => blindSet.has(s)) ? null : value);

  const wallets = db.find('wallets') || [];
  const users = db.find('users') || [];
  const transactions = db.find('transactions') || [];
  const sessions = db.find('sessions') || [];
  const payoutRequests = db.find('payout_requests') || [];

  // ── Totals (always current) ──
  // Parent wallets only: ownership resolved through the users
  // collection's primary role — teacher earnings wallets and the admin
  // wallet are not parent money. (A dual-capability account's wallet is
  // classified by its primary role, the same rule stats applies.)
  const parentUids = new Set(users.filter((u) => u.role === 'Parent').map((u) => u.uid));
  const parentWalletBalances = sumBy(
    wallets.filter((w) => w.uid !== 'admin_1' && parentUids.has(w.uid)),
    (w) => w.balance,
  );
  // Held in escrow: the exact definition GET /api/admin/stats uses —
  // the escrow balance summed over every wallet.
  const heldInEscrow = sumBy(wallets, (w) => w.escrow);
  // Retained commission (5 Dec 2026, Emmanuel's directive): commission
  // is RETAINED on the platform until the admin releases it to the
  // owner's bank account with the Money view's "Release commission to
  // bank" button. The figure that must reconcile is therefore the
  // LEDGER's unswept settled commission (the exact sum the sweep will
  // move — server/lib/commissionSweep.js), not the admin wallet's
  // balance: the wallet is credited at release time, the ledger is
  // what has actually been earned and not yet swept.
  const commissionBalance = sumUnsweptCommission(transactions);

  // ── Period flows ──
  const topupsReceived = sumBy(
    transactions.filter((t) => isCreditedTopup(t) && inWindow(tsOf(t, ['date', 'createdAt']), startMs, endMs)),
    (t) => t.amount,
  );
  const bookingValue = sumBy(
    sessions.filter((s) => isActiveBookingStatus(s.status) && inWindow(tsOf(s, ['createdAt']), startMs, endMs)),
    (s) => s.cost,
  );
  const settledReleases = transactions.filter((t) => t.type === 'escrow_release' && t.status === 'settled');
  const releasesIn = (a, b) => settledReleases.filter((t) => inWindow(tsOf(t, ['date', 'createdAt']), a, b));
  const escrowReleased = sumBy(releasesIn(startMs, endMs), (t) => t.amount);
  const commissionEarned = sumBy(releasesIn(startMs, endMs), (t) => t.commission);
  const payoutsDisbursed = sumBy(
    payoutRequests.filter((p) => p.status === 'approved' && inWindow(tsOf(p, ['processedAt', 'updatedAt']), startMs, endMs)),
    (p) => p.amount,
  );

  // ── Revenue ──
  // MRR (stated basis: commission on released lessons, trailing 30
  // days) and commission month-to-date (Lagos calendar month).
  const mrr = sumBy(releasesIn(nowMs - 30 * DAY_MS, nowMs + 1), (t) => t.commission);
  const { y, m } = lagosYmd(new Date(nowMs));
  const monthStartMs = lagosMidnightUtcMs(y, m, 1);
  const commissionMonthToDate = sumBy(releasesIn(monthStartMs, nowMs + 1), (t) => t.commission);
  // Booked recurring value: the unreleased remainder of active term
  // series — real booked lessons the platform still holds.
  const remainingSeriesSessions = sessions.filter(
    (s) => s.seriesId && s.escrowReleased !== true && isActiveBookingStatus(s.status),
  );
  const activeSeriesCount = new Set(remainingSeriesSessions.map((s) => s.seriesId)).size;
  const bookedRecurringValue = sumBy(remainingSeriesSessions, (s) => s.cost);

  // ── Tagged purpose split (Emmanuel, 11 Dec 2026) ──
  // Every EduVistar payment tagged product/entity/purpose (see
  // server/lib/paymentTags.js); this split is the on-paper separation
  // of EduVistar (Morichcare) money inside the shared Zeerocodes
  // Paystack business. It reads ONLY this platform's own collections —
  // DSS/CloseCraft records live in a different system/database and
  // cannot enter these sums by construction. Legacy untagged records
  // are classified from their provable shape at read time; records
  // that prove nothing are counted as UNCLASSIFIED, never allocated.
  //
  // Definitions (period = the selected Lagos window; minor units):
  //   collected        credited wallet top-ups (card + DVA) + Academy
  //                    card payments completed. The Academy WALLET leg
  //                    is excluded: that money was already collected
  //                    when it entered the wallet.
  //   heldInEscrow     current escrow balance across wallets (a stock,
  //                    not a period flow — same figure as totals).
  //   escrowReleased   settled escrow_release amount in period, with
  //                    its teacher share (payout) alongside.
  //   commissionEarned settled commission in period.
  //   commissionRetained  unswept settled commission right now (stock).
  //   commissionSwept  successful commission sweeps in period.
  //   payouts          approved teacher payouts in period.
  //   refunds          booking refunds back to parent wallets in
  //                    period (internal: the money stays on-platform).
  //   fees             Paystack fees STAMPED on collected charges in
  //                    period (paystackFeeMinor, recorded from the
  //                    verified charge since tagging shipped). Older
  //                    charges carry no fee stamp: feesUnknownCount
  //                    says how many, and net is then an upper bound,
  //                    never presented as exact.
  //   netExternal      collected − known fees − payouts − swept: the
  //                    period's net movement against the Paystack
  //                    balance. Refunds do not leave that balance.
  const sweeps = db.find('commission_sweeps') || [];
  const txInPeriod = transactions.filter((t) => inWindow(tsOf(t, ['date', 'createdAt']), startMs, endMs));
  const academyCardCollected = txInPeriod.filter((t) =>
    t.type === 'academy_payment' && t.paymentProcessor === 'paystack' && t.status === 'completed');
  const collectedRows = [
    ...txInPeriod.filter((t) => isCreditedTopup(t)),
    ...academyCardCollected,
  ];
  const collected = sumBy(collectedRows, (t) => t.amount);
  const feesKnownRows = collectedRows.filter((t) => Number.isFinite(Number(t.paystackFeeMinor)) && t.paystackFeeMinor !== null && t.paystackFeeMinor !== undefined);
  const fees = sumBy(feesKnownRows, (t) => t.paystackFeeMinor);
  const feesUnknownCount = collectedRows.length - feesKnownRows.length;
  const commissionSwept = sumBy(
    sweeps.filter((s) => s.status === 'success' && inWindow(tsOf(s, ['createdAt', 'date']), startMs, endMs)),
    (s) => s.totalMinor,
  );
  const refunds = sumBy(
    txInPeriod.filter((t) => t.type === 'booking_refund' || t.type === 'Refund'),
    (t) => t.amount,
  );
  const teacherShareReleased = sumBy(releasesIn(startMs, endMs), (t) => t.payout);
  const classifiedTx = txInPeriod.map((t) => classifyRecordTag(t, 'transactions'));
  const unclassifiedRows = txInPeriod.filter((t, i) => classifiedTx[i].classification === 'unclassified');
  const taggedSplit = {
    product: PAYMENT_PRODUCT,
    entity: PAYMENT_ENTITY,
    entityRc: PAYMENT_ENTITY_RC,
    collected: fig(['transactions'], collected),
    heldInEscrow: fig(['wallets'], heldInEscrow),
    escrowReleased: fig(['transactions'], escrowReleased),
    teacherShareReleased: fig(['transactions'], teacherShareReleased),
    commissionEarned: fig(['transactions'], commissionEarned),
    commissionRetained: fig(['transactions'], commissionBalance),
    commissionSwept: fig(['commission_sweeps'], commissionSwept),
    payouts: fig(['payout_requests'], payoutsDisbursed),
    refunds: fig(['transactions'], refunds),
    fees: fig(['transactions'], fees),
    feesUnknownCount: fig(['transactions'], feesUnknownCount),
    feesComplete: feesUnknownCount === 0,
    netExternal: fig(['transactions', 'payout_requests', 'commission_sweeps'],
      collected - fees - payoutsDisbursed - commissionSwept),
    recordsInPeriod: fig(['transactions'], txInPeriod.length),
    taggedCount: fig(['transactions'], classifiedTx.filter((c) => c.classification === 'tagged').length),
    legacyClassifiedCount: fig(['transactions'], classifiedTx.filter((c) => c.classification === 'legacy_classified').length),
    unclassifiedCount: fig(['transactions'], unclassifiedRows.length),
    unclassifiedAmount: fig(['transactions'], sumBy(unclassifiedRows, (t) => Math.abs(Number(t.amount) || 0))),
  };

  return {
    totals: {
      parentWalletBalances: fig(['wallets', 'users'], parentWalletBalances),
      heldInEscrow: fig(['wallets'], heldInEscrow),
      commissionBalance: fig(['transactions'], commissionBalance),
    },
    flows: {
      topupsReceived: fig(['transactions'], topupsReceived),
      bookingValue: fig(['sessions'], bookingValue),
      escrowReleased: fig(['transactions'], escrowReleased),
      commissionEarned: fig(['transactions'], commissionEarned),
      payoutsDisbursed: fig(['payout_requests'], payoutsDisbursed),
    },
    revenue: {
      mrr: fig(['transactions'], mrr),
      commissionMonthToDate: fig(['transactions'], commissionMonthToDate),
      activeSeriesCount: fig(['sessions'], activeSeriesCount),
      bookedRecurringValue: fig(['sessions'], bookedRecurringValue),
    },
    taggedSplit,
  };
}

// ── Accounting CSV export ───────────────────────────────────────────────
// One row per money record in the period: every ledger transaction,
// every payout request and every commission sweep, each carrying its
// product/entity/purpose tag (stored tag, legacy classification, or
// UNCLASSIFIED — see paymentTags.js). This is the file accounting uses
// to separate Morichcare/EduVistar money inside the shared Paystack
// business. Read-only; amounts in minor units AND naira.
const CSV_COLUMNS = [
  'date', 'product', 'entity', 'entity_rc', 'purpose', 'classification',
  'reference', 'payer_ref', 'payee_ref', 'booking_ref',
  'amount_minor', 'amount_ngn', 'commission_minor', 'payout_minor',
  'paystack_fee_minor', 'status', 'record_type', 'processor', 'source_collection',
];

function csvCell(value) {
  if (value === null || value === undefined) return '';
  let s = String(value);
  // Spreadsheet formula injection: a cell starting = + - @ (or tab/CR
  // then one of those) executes as a formula when the export is opened.
  // References/ids in this export are partly attacker-influenced, so
  // neutralise with a leading apostrophe.
  if (/^[\t\r ]*[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildTaggedPaymentsCsv(db, { startMs, endMs }) {
  const rows = [];
  const push = (collection, rec, { dateFields, amount, reference, recordType, processor }) => {
    const ts = tsOf(rec, dateFields);
    if (!inWindow(ts, startMs, endMs)) return;
    const tag = classifyRecordTag(rec, collection);
    const amountMinor = Math.round(Number(amount) || 0);
    rows.push({
      ts,
      cells: [
        new Date(ts).toISOString(),
        tag.product,
        tag.entity,
        tag.entityRc || '',
        tag.purpose,
        tag.classification,
        reference || '',
        tag.payerRef || '',
        tag.payeeRef || '',
        tag.bookingRef || '',
        amountMinor,
        (amountMinor / 100).toFixed(2),
        rec.commission !== undefined && rec.commission !== null ? Math.round(Number(rec.commission) || 0) : '',
        rec.payout !== undefined && rec.payout !== null ? Math.round(Number(rec.payout) || 0) : '',
        rec.paystackFeeMinor !== undefined && rec.paystackFeeMinor !== null ? Math.round(Number(rec.paystackFeeMinor) || 0) : '',
        rec.status || '',
        recordType || '',
        processor || '',
        collection,
      ],
    });
  };

  for (const t of db.find('transactions') || []) {
    push('transactions', t, {
      dateFields: ['date', 'createdAt'],
      amount: t.amount,
      reference: t.paymentReference || t.id,
      recordType: t.type || '',
      processor: t.paymentProcessor || '',
    });
  }
  for (const p of db.find('payout_requests') || []) {
    push('payout_requests', p, {
      dateFields: ['processedAt', 'requestedAt', 'createdAt'],
      amount: p.amount,
      reference: p.transferReference || p.id,
      recordType: 'payout_request',
      processor: 'paystack',
    });
  }
  for (const s of db.find('commission_sweeps') || []) {
    push('commission_sweeps', s, {
      dateFields: ['createdAt', 'date'],
      amount: s.totalMinor,
      reference: s.reference || s.id,
      recordType: 'commission_sweep',
      processor: 'paystack',
    });
  }

  rows.sort((a, b) => a.ts - b.ts);
  const lines = [CSV_COLUMNS.join(',')];
  for (const row of rows) lines.push(row.cells.map(csvCell).join(','));
  return `${lines.join('\n')}\n`;
}
