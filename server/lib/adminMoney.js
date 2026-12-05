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

export const MONEY_TIMEZONE = 'Africa/Lagos';
export const MONEY_COLLECTIONS = ['wallets', 'users', 'transactions', 'sessions', 'payout_requests', 'platform_config'];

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
  };
}
