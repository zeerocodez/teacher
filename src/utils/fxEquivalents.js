/**
 * Indicative FX equivalents — a DISPLAY AID for parents abroad
 * (3 Dec 2026; international expansion plan §3.4, Option A).
 *
 * EduVistar charges in naira (₦) only; the parent's bank converts.
 * These constants translate a teacher's real ₦ rate into a rough
 * £ / $ figure shown BESIDE the ₦ rate on homepage showcase cards —
 * nothing is priced, charged or settled from them, and the line
 * itself says so ("charged in ₦"). They are deliberately NOT the
 * currency-selector rates in App.jsx (a separate, older display
 * engine that also feeds checkout display): the indicative figures
 * live in this one named constant so they can be corrected in
 * exactly one place.
 *
 * Constants set 3 Dec 2026 (Emmanuel: correct these as rates move):
 *   GBP — ₦1 ≈ £0.0005   (£1 ≈ ₦2,000)
 *   USD — ₦1 ≈ $0.00065  ($1 ≈ ₦1,538)
 */
export const INDICATIVE_FX_RATES = {
  GBP: 0.0005,
  USD: 0.00065
};

const gbpFormat = new Intl.NumberFormat('en-GB', {
  style: 'currency',
  currency: 'GBP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
const usdFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

/**
 * "≈ £2.00 · $2.60 · charged in ₦" for a rate held in ₦ minor units —
 * or null when there is no real rate to translate (absent, zero,
 * negative or non-numeric input). An equivalent is NEVER produced
 * from an invented figure: no real rate, no equivalent.
 */
export function formatIndicativeEquivalent(ngnMinor) {
  const rate = Number(ngnMinor);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const naira = rate / 100;
  const gbp = gbpFormat.format(naira * INDICATIVE_FX_RATES.GBP);
  const usd = usdFormat.format(naira * INDICATIVE_FX_RATES.USD);
  return `≈ ${gbp} · ${usd} · charged in ₦`;
}
