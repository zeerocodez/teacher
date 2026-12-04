// ── Dual pricing — client helpers ────────────────────────────────────────
// The display/form sibling of server/lib/dualPricing.js. Teachers carry
// a ₦ hourly rate (`rate`, kobo) and may set a USD international rate
// (`rateUsd`, US cents): parents outside Nigeria are charged the USD
// rate, converted to ₦ once at booking time at the platform FX.
// Live FX (4 Dec 2026): the platform FX is the rate the server's FX
// service resolves (GET /api/fx, via useFxRates); the conversion
// helpers below take it as an optional argument and default to the
// indicative constant in fxEquivalents.js (₦1 ≈ $0.00065; minor-to-
// minor the ratio is identical) — the same fallback the server uses,
// so a display can never quote a different fallback than the booking
// would. Local parents always pay the ₦ rate.
import { INDICATIVE_FX_RATES } from './fxEquivalents.js';
import { isNigeria } from './teacherCountries.js';

export const USD_PER_NGN = INDICATIVE_FX_RATES.USD;

// The comparative benchmark shown where a teacher sets their USD rate
// (Emmanuel, 4 Dec 2026: "We want our teachers to get fair earning
// comparatively"). Researched 4 Dec 2026 from platform-published data:
// cross-platform median ≈ $17/hr across 16 platforms; Preply's own
// published average $18.30/hr, English natives $25; South African
// tutors average ≈ $18/hr on Preply and Kenyan maths tutors ≈ $20.
// Guidance only — no floor, no cap, no pre-filled default: the teacher
// chooses freely. This copy is claims-sensitive and pinned in tests
// (tests/dualPricing.test.js) like the platform's other public claims.
export const USD_RATE_BENCHMARK_HINT = 'Tutors on global platforms average $17–$25 per hour. Price for the value you deliver — international parents compare you with tutors worldwide, not with local rates.';

// The teacher's USD hourly rate in cents, or null when unset/unusable.
export function teacherRateUsdMinor(teacher) {
  const rate = Number(teacher?.rateUsd);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(rate);
}

export function usdMinorToNgnMinor(usdMinor, usdPerNgn = USD_PER_NGN) {
  const usd = Number(usdMinor);
  const rate = Number(usdPerNgn);
  if (!Number.isFinite(usd) || usd <= 0) return null;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(usd / rate);
}

export function ngnMinorToUsdMinor(ngnMinor, usdPerNgn = USD_PER_NGN) {
  const ngn = Number(ngnMinor);
  const rate = Number(usdPerNgn);
  if (!Number.isFinite(ngn) || ngn <= 0) return null;
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(ngn * rate);
}

const usdFormat = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// "$20.00" for a USD minor-unit amount, or null when unusable.
export function formatUsdMinor(usdMinor) {
  const cents = Number(usdMinor);
  if (!Number.isFinite(cents) || cents <= 0) return null;
  return usdFormat.format(cents / 100);
}

// The rate an international parent effectively pays, in USD cents:
// the teacher's own USD rate when set, otherwise their ₦ rate
// converted at the platform FX (the resolved live rate when the
// caller supplies one). Mirrors the server's
// effectiveRateUsdMinor (server/lib/dualPricing.js) — the directory's
// USD price filter compares against exactly this, on both sides.
export function effectiveRateUsdMinor(teacher, usdPerNgn = USD_PER_NGN) {
  const usd = teacherRateUsdMinor(teacher);
  if (usd !== null) return usd;
  return ngnMinorToUsdMinor(Number(teacher?.rate), usdPerNgn);
}

// "≈ $2.28" — a teacher's ₦ rate (kobo) expressed in USD at the
// platform FX, so the gap between a local rate and global rates is
// visible where the ₦ rate is set. Null when there is no real rate.
export function formatNgnRateInUsd(ngnMinor, usdPerNgn = USD_PER_NGN) {
  const cents = ngnMinorToUsdMinor(ngnMinor, usdPerNgn);
  if (cents === null) return null;
  return `≈ ${usdFormat.format(cents / 100)}`;
}

// Audience classification for DISPLAY, mirroring the server's booking
// rule: a signed-in account whose stated country is not Nigeria is
// international. Absent country ⇒ local (never reclassify anyone into
// the higher price by default).
export function isInternationalCountry(country) {
  if (typeof country !== 'string' || !country.trim()) return false;
  return !isNigeria(country);
}
