// ── Dual pricing: ₦ rate + optional USD international rate ─────────────────
// (Emmanuel, 4 Dec 2026: "They have a naira/hr rate and a USD/hr rate.")
//
// Every teacher record carries the canonical ₦ hourly rate in `rate`
// (minor units / kobo — bookings have always priced from it). A teacher
// may ALSO set `rateUsd` (USD minor units / cents): the rate parents
// OUTSIDE Nigeria are charged. The audience split is the parent's
// account country (users.country, captured at registration, default
// "Nigeria"): a stated non-Nigerian country is international; an absent
// country is LOCAL — existing accounts are never retroactively
// reclassified into the higher price.
//
// Money stays ₦ inside, always. A USD-priced booking converts ONCE, at
// booking time, at the platform FX constant — the same indicative rate
// the tutor cards' "≈ $" display uses (src/utils/fxEquivalents.js:
// ₦1 ≈ $0.00065, i.e. $1 ≈ ₦1,538.46). Minor-to-minor the ratio is
// identical: 1 kobo = 0.00065 US cents. The converted ₦ amount is what
// enters escrow, takes the 85/15 commission split, lands in the teacher
// wallet and pays out — every downstream path (release, decline/no-show
// refunds) reads the stamped session `cost` in ₦ and never re-converts,
// so a refund returns exactly the ₦ that was held. The booking record
// is stamped with the USD rate and the FX used (see the booking routes)
// so the conversion is auditable after the fact.
//
// A teacher with NO USD rate set is bookable internationally at their
// ₦ rate — the fallback keeps every teacher in the global audience.
import { INDICATIVE_FX_RATES } from '../../src/utils/fxEquivalents.js';
import { isNigeria } from '../../src/utils/teacherCountries.js';
import { getTeacherRateMinor } from './security.js';

// US dollars per ₦1 — the platform FX constant (fxEquivalents.js).
export const USD_PER_NGN = INDICATIVE_FX_RATES.USD;

// Sane ceiling for a teacher-set USD rate: $100,000/hr. The ₦ rate has
// no server cap today; this bound exists only to refuse absurd or
// mistyped values (an extra zero is a keystroke, not a price).
export const MAX_RATE_USD_MINOR = 100_000 * 100;

export function usdMinorToNgnMinor(usdMinor) {
  const usd = Number(usdMinor);
  if (!Number.isFinite(usd) || usd <= 0) return null;
  return Math.round(usd / USD_PER_NGN);
}

export function ngnMinorToUsdMinor(ngnMinor) {
  const ngn = Number(ngnMinor);
  if (!Number.isFinite(ngn) || ngn <= 0) return null;
  return Math.round(ngn * USD_PER_NGN);
}

// The teacher's USD hourly rate in cents, or null when unset/unusable —
// the exact mirror of getTeacherRateMinor for the ₦ rate.
export function getTeacherRateUsdMinor(teacher) {
  const rate = Number(teacher?.rateUsd);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(rate);
}

// The rate an international parent effectively pays, in USD cents: the
// teacher's own USD rate when set, otherwise their ₦ rate converted at
// the platform FX. Null when the teacher has no usable rate at all.
// Directory USD price filters compare against this, so a fallback
// teacher filters by the price an international parent would actually
// be charged for them — never by a number nobody pays.
export function effectiveRateUsdMinor(teacher) {
  const usd = getTeacherRateUsdMinor(teacher);
  if (usd !== null) return usd;
  const ngn = getTeacherRateMinor(teacher);
  if (ngn === null) return null;
  return ngnMinorToUsdMinor(ngn);
}

// Audience classification. A country is international only when it is
// PRESENT and names somewhere other than Nigeria (teacherCountries'
// normaliser handles casing/aliases; 'Niger' is not Nigeria). Absent,
// blank or non-string ⇒ local: the default never raises anyone's price.
export function isInternationalCountry(country) {
  if (typeof country !== 'string' || !country.trim()) return false;
  return !isNigeria(country);
}

export function parentIsInternational(parentUser) {
  return isInternationalCountry(parentUser?.country);
}

// Booking pricing for one parent audience. Returns the same shape as
// computeBookingTotal (security.js) plus, for a USD-priced booking, the
// stamp fields the booking routes persist on the session. A local
// parent — or any parent booking a teacher with no USD rate — gets the
// ₦ computation byte-for-byte (priceCurrency 'NGN', no stamp fields).
export function computeBookingPricing(teacher, slots, { international = false } = {}) {
  if (!Array.isArray(slots) || slots.length === 0) return null;
  if (international) {
    const rateUsdMinor = getTeacherRateUsdMinor(teacher);
    if (rateUsdMinor !== null) {
      const costPerSession = usdMinorToNgnMinor(rateUsdMinor);
      if (costPerSession !== null) {
        return {
          costPerSession,
          totalCost: costPerSession * slots.length,
          priceCurrency: 'USD',
          rateUsdMinor,
          fxUsdPerNgn: USD_PER_NGN,
        };
      }
    }
  }
  const rate = getTeacherRateMinor(teacher);
  if (rate === null) return null;
  return { costPerSession: rate, totalCost: rate * slots.length, priceCurrency: 'NGN' };
}

// The session stamp for a USD-priced booking (spread into the insert);
// a ₦ booking stamps nothing — its record is exactly today's shape.
export function bookingPriceStamp(pricing) {
  if (!pricing || pricing.priceCurrency !== 'USD') return {};
  return {
    priceCurrency: 'USD',
    rateUsdMinor: pricing.rateUsdMinor,
    fxUsdPerNgn: pricing.fxUsdPerNgn,
  };
}

// Normalise a teacher-submitted USD rate (MINOR units / cents, the
// convention the profile + onboard endpoints use for `rate`).
// Returns { provided, value, error }:
//   provided false — field absent; caller keeps the stored value.
//   value cents    — a usable rate (0 = the teacher cleared it).
//   error string   — an explicit but unusable value; caller refuses.
export function normalizeRateUsdMinorInput(value) {
  if (value === undefined) return { provided: false, value: null, error: null };
  if (value === null || value === '') return { provided: true, value: 0, error: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    return { provided: true, value: null, error: 'The international (USD) rate must be a number of dollars per hour, or left blank.' };
  }
  const cents = Math.round(n);
  if (cents > MAX_RATE_USD_MINOR) {
    return { provided: true, value: null, error: 'That international (USD) rate is too high — please check the figure and try again.' };
  }
  return { provided: true, value: cents, error: null };
}

// Same normalisation for the surfaces that collect MAJOR units
// (registration takes the ₦ rate in whole naira; its USD sibling takes
// whole dollars).
export function normalizeRateUsdMajorInput(value) {
  if (value === undefined) return { provided: false, value: null, error: null };
  if (value === null || value === '') return { provided: true, value: 0, error: null };
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    return { provided: true, value: null, error: 'The international (USD) rate must be a number of dollars per hour, or left blank.' };
  }
  const cents = Math.round(n * 100);
  if (cents > MAX_RATE_USD_MINOR) {
    return { provided: true, value: null, error: 'That international (USD) rate is too high — please check the figure and try again.' };
  }
  return { provided: true, value: cents, error: null };
}
