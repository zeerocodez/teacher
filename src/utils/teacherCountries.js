/**
 * Teacher countries + ring classification (Emmanuel, 3 Dec 2026:
 * "build the country step in teacher registration that routes
 * non-Nigerians to the waitlist instead of the NIN/bank walls").
 *
 * One list, consumed by BOTH sides: the registration country
 * pickers on the client, and the waitlist endpoint on the server
 * (server/server.js imports this module directly, the same pattern
 * as curricula / gradeLevels).
 *
 * UPDATE (5 Dec 2026): Emmanuel OPENED non-Nigerian onboarding —
 * document verification had been retired and the application itself
 * is country-neutral — so the waitlist gate this module originally
 * powered was removed from registration (client and server). The
 * ring classifier remains only to stamp entries recorded by the
 * retained teacher-waitlist endpoint (the admin demand map); it
 * gates NOTHING. isNonNigerianCountry below drives the
 * payout-availability disclosure in onboarding and the dashboard
 * (payouts to bank accounts outside Nigeria are being set up and
 * are not live yet).
 *
 * The rings come from the teacher-rings policy in the international
 * expansion plan (~/workspace/growth/INTERNATIONAL_EXPANSION_PLAN.md,
 * "Addendum — Supply-Side Policy"):
 *   Ring 1 — Nigeria.
 *   Ring 2 — Other African countries.
 *   Ring 3 — Everywhere else.
 * (Registration is open in all three rings since 5 Dec 2026.)
 *
 * The ring is ALWAYS recomputed from the country by the server —
 * a client-sent ring is never trusted (the waitlist endpoint ignores
 * any ring in the request body).
 */

// Nigeria first (the default, and the only Ring 1 country), then the
// rest of Africa, then the rest of the world — each group alphabetical.
// The order is the display order in the country pickers.
export const TEACHER_COUNTRIES = [
  'Nigeria',
  // Africa (Ring 2)
  'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi',
  'Cabo Verde', 'Cameroon', 'Central African Republic', 'Chad', 'Comoros',
  'Congo', "Côte d'Ivoire", 'Democratic Republic of the Congo', 'Djibouti',
  'Egypt', 'Equatorial Guinea', 'Eritrea', 'Eswatini', 'Ethiopia', 'Gabon',
  'Gambia', 'Ghana', 'Guinea', 'Guinea-Bissau', 'Kenya', 'Lesotho',
  'Liberia', 'Libya', 'Madagascar', 'Malawi', 'Mali', 'Mauritania',
  'Mauritius', 'Morocco', 'Mozambique', 'Namibia', 'Niger', 'Rwanda',
  'São Tomé and Príncipe', 'Senegal', 'Seychelles', 'Sierra Leone',
  'Somalia', 'South Africa', 'South Sudan', 'Sudan', 'Tanzania', 'Togo',
  'Tunisia', 'Uganda', 'Zambia', 'Zimbabwe',
  // Rest of the world (Ring 3)
  'Afghanistan', 'Argentina', 'Australia', 'Austria', 'Bahamas',
  'Bangladesh', 'Barbados', 'Belgium', 'Belize', 'Bolivia', 'Brazil',
  'Bulgaria', 'Cambodia', 'Canada', 'Chile', 'China', 'Colombia',
  'Costa Rica', 'Croatia', 'Cuba', 'Cyprus', 'Czechia', 'Denmark',
  'Dominican Republic', 'Ecuador', 'El Salvador', 'Estonia', 'Fiji',
  'Finland', 'France', 'Georgia', 'Germany', 'Greece', 'Grenada',
  'Guatemala', 'Guyana', 'Haiti', 'Honduras', 'Hungary', 'Iceland',
  'India', 'Indonesia', 'Ireland', 'Israel', 'Italy', 'Jamaica',
  'Japan', 'Jordan', 'Kazakhstan', 'Kuwait', 'Latvia', 'Lebanon',
  'Lithuania', 'Luxembourg', 'Malaysia', 'Maldives', 'Malta', 'Mexico',
  'Nepal', 'Netherlands', 'New Zealand', 'Nicaragua', 'Norway', 'Oman',
  'Pakistan', 'Panama', 'Paraguay', 'Peru', 'Philippines', 'Poland',
  'Portugal', 'Qatar', 'Romania', 'Saudi Arabia', 'Singapore',
  'Slovakia', 'Slovenia', 'South Korea', 'Spain', 'Sri Lanka', 'Sweden',
  'Switzerland', 'Thailand', 'Trinidad and Tobago', 'Turkey', 'Ukraine',
  'United Arab Emirates', 'United Kingdom', 'United States', 'Uruguay',
  'Uzbekistan', 'Venezuela', 'Vietnam',
];

export const RING_1_COUNTRY = 'Nigeria';

// The African set (Ring 2 when it is not Nigeria itself). Membership
// is by canonical list spelling — see normalizeCountry.
export const AFRICAN_COUNTRIES = new Set([
  'Algeria', 'Angola', 'Benin', 'Botswana', 'Burkina Faso', 'Burundi',
  'Cabo Verde', 'Cameroon', 'Central African Republic', 'Chad', 'Comoros',
  'Congo', "Côte d'Ivoire", 'Democratic Republic of the Congo', 'Djibouti',
  'Egypt', 'Equatorial Guinea', 'Eritrea', 'Eswatini', 'Ethiopia', 'Gabon',
  'Gambia', 'Ghana', 'Guinea', 'Guinea-Bissau', 'Kenya', 'Lesotho',
  'Liberia', 'Libya', 'Madagascar', 'Malawi', 'Mali', 'Mauritania',
  'Mauritius', 'Morocco', 'Mozambique', 'Namibia', 'Niger', 'Nigeria',
  'Rwanda', 'São Tomé and Príncipe', 'Senegal', 'Seychelles', 'Sierra Leone',
  'Somalia', 'South Africa', 'South Sudan', 'Sudan', 'Tanzania', 'Togo',
  'Tunisia', 'Uganda', 'Zambia', 'Zimbabwe',
]);

// Common spellings a real applicant might send that are not the
// canonical list spelling. Keys are pre-normalised (trimmed,
// lowercased, single-spaced).
const COUNTRY_ALIASES = new Map([
  ['usa', 'United States'],
  ['u.s.a.', 'United States'],
  ['united states of america', 'United States'],
  ['uk', 'United Kingdom'],
  ['u.k.', 'United Kingdom'],
  ['great britain', 'United Kingdom'],
  ['england', 'United Kingdom'],
  ['ivory coast', "Côte d'Ivoire"],
  ['cote d’ivoire', "Côte d'Ivoire"],
  ['cape verde', 'Cabo Verde'],
  ['swaziland', 'Eswatini'],
  ['the gambia', 'Gambia'],
  ['congo', 'Congo'],
  ['drc', 'Democratic Republic of the Congo'],
  ['dr congo', 'Democratic Republic of the Congo'],
  ['congo, democratic republic of the', 'Democratic Republic of the Congo'],
  ['uae', 'United Arab Emirates'],
  ['korea, south', 'South Korea'],
  ['republic of south africa', 'South Africa'],
]);

const CANONICAL_BY_KEY = new Map(
  TEACHER_COUNTRIES.map((name) => [name.toLowerCase().replace(/\s+/g, ' '), name]),
);

function countryKey(value) {
  return typeof value === 'string' ? value.trim().toLowerCase().replace(/\s+/g, ' ') : '';
}

/**
 * Canonical list spelling for a submitted country, or null when the
 * value is blank or not a country the list knows. Aliases resolve to
 * their canonical spelling.
 */
export function normalizeCountry(value) {
  const key = countryKey(value);
  if (!key) return null;
  if (CANONICAL_BY_KEY.has(key)) return CANONICAL_BY_KEY.get(key);
  if (COUNTRY_ALIASES.has(key)) return COUNTRY_ALIASES.get(key);
  return null;
}

/** True when the value names Nigeria (any casing/spacing, or alias-free). */
export function isNigeria(value) {
  return normalizeCountry(value) === RING_1_COUNTRY;
}

/**
 * True only when the value names a KNOWN country that is not
 * Nigeria. Blank or unrecognised values answer false: a legacy
 * record with no country on file keeps the platform's standing
 * default (Nigeria) rather than being treated as foreign. Drives
 * the payout-availability disclosure for non-Nigerian teachers —
 * payouts to bank accounts outside Nigeria are being set up and are
 * not live yet, so those teachers are shown that factual state
 * instead of the Nigerian bank-account form.
 */
export function isNonNigerianCountry(value) {
  const canonical = normalizeCountry(value);
  return canonical !== null && canonical !== RING_1_COUNTRY;
}

/**
 * The teacher-rings classification for a country value:
 *   1 — Nigeria
 *   2 — another African country
 *   3 — everywhere else, including unrecognised values
 * Matching is exact after normalisation — 'Niger' is Ring 2, never
 * confused with 'Nigeria'. Retained for the waitlist demand map;
 * registration no longer consults it (opened to all countries,
 * 5 Dec 2026).
 */
export function ringForCountry(value) {
  const canonical = normalizeCountry(value);
  if (canonical === RING_1_COUNTRY) return 1;
  if (canonical && AFRICAN_COUNTRIES.has(canonical)) return 2;
  return 3;
}

/**
 * The country string to STORE for a waitlist entry: the canonical
 * spelling when the value is a known country; otherwise the trimmed
 * submission, capped — a Ring 3 free-text country is kept in the
 * applicant's own words rather than rejected or rewritten.
 */
export const WAITLIST_COUNTRY_MAX = 64;
export function cleanWaitlistCountry(value) {
  const canonical = normalizeCountry(value);
  if (canonical) return canonical;
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, WAITLIST_COUNTRY_MAX);
}
