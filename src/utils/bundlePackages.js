// ── Monthly bundle (retainer) packages — ONE canonical table ─────────────
// The BookingModal has always PRESENTED three monthly retainer tiers —
// Starter 8 sessions, Standard 12 at 5% off, Intensive 16 at 10% off —
// but until 8 Dec 2026 the server never heard about them: it priced
// every booking at the teacher's full rate × the number of slots, so
// the displayed bundle price was not the charged price, and the tier's
// session count was never enforced. This module is now the single
// source both sides price from: the server applies the tier when a
// booking carries one (and refuses a slot count that is not the
// tier's), and the client mirrors the server's exact arithmetic.
//
// Pricing rule (server-authoritative, mirrored by the client): the
// discounted PER-SESSION cost is round(baseCostPerSession ×
// multiplier); the booking total is that per-session cost × the
// session count. Per-session rounding keeps every session's own
// escrow hold equal, which the per-session release/refund machinery
// requires — a bundle is ordinary sessions, never a separate pot.
//
// The sibling discount is the same story in miniature: a 10% reduction
// of the per-session cost when a parent books concurrent classes for
// 2+ siblings, applied BEFORE the bundle multiplier (the order the
// modal has always displayed), rounded per session.

export const BUNDLE_TIERS = {
  starter: { id: 'starter', label: 'Starter Plan', sessions: 8, multiplier: 1.0 },
  standard: { id: 'standard', label: 'Standard Plan', sessions: 12, multiplier: 0.95 },
  intensive: { id: 'intensive', label: 'Intensive Prep', sessions: 16, multiplier: 0.90 },
};

export const SIBLING_DISCOUNT_MULTIPLIER = 0.9;

export function getBundleTier(tierId) {
  if (typeof tierId !== 'string') return null;
  return BUNDLE_TIERS[tierId] || null;
}

// The per-session cost after the sibling discount and the bundle
// multiplier, in the order the client has always displayed them.
// baseCostPerSession is the server's own per-session price for the
// parent's audience (₦ minor units, dual pricing already applied).
export function discountedSessionCost(baseCostPerSession, { siblingBundle = false, tier = null } = {}) {
  let cost = Number(baseCostPerSession);
  if (!Number.isFinite(cost) || cost <= 0) return null;
  if (siblingBundle) cost = Math.round(cost * SIBLING_DISCOUNT_MULTIPLIER);
  if (tier) cost = Math.round(cost * tier.multiplier);
  return cost;
}
