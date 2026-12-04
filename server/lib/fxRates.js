// ── Live FX rates (Emmanuel, 4 Dec 2026: "Can we use live FX rates?") ──
// Dual pricing shipped with the indicative constant in
// src/utils/fxEquivalents.js ($1 ≈ ₦1,538.46). Within a day the live
// reference rate was $1 ≈ ₦1,366.17 — the constant was already ~11%
// off, mispricing every converted figure. This service is now the ONE
// source every FX consumer reads through — the booking conversion,
// the directory's USD bands, and (via GET /api/fx) every client
// display — so the rate a parent sees is the rate a booking stamps.
//
// Provider: open.er-api.com (keyless; verified 4 Dec 2026 to serve NGN
// and every display currency — Frankfurter was ruled out: it does not
// serve NGN or GHS). The provider publishes DAILY reference rates, so
// "live" means current-as-of-today; the cache TTL is hours, not
// minutes, and a fetch is never on a hot path more than once per TTL.
//
// Fallback ladder (an FX outage never blocks a booking or blanks a
// price):
//   1. fresh cache (in-memory, then the persisted snapshot other
//      instances wrote — 'fx_rates' collection, one record);
//   2. a fresh fetch from the provider (persisted on success);
//   3. the last-good snapshot, marked stale — its fetchedAt is what a
//      booking stamps, so the age of the rate behind a held ₦ amount
//      is always auditable after the fact;
//   4. the fxEquivalents.js constant (source 'constant', fetchedAt
//      null) — the pre-live-FX behaviour, kept as the floor.
// A failed fetch backs off for FX_RETRY_BACKOFF_MS so an outage does
// not put a provider timeout in front of every booking.
//
// Snapshot shape (all rates derived from one fetch, never mixed):
//   { base: 'USD',
//     rates:  { NGN, GBP, EUR, GHS, CAD },  // units per 1 USD (null = unknown)
//     usdPerNgn,                            // USD per ₦1 — the booking conversion rate
//     perNgn: { USD, GBP, EUR, GHS, CAD },  // units per ₦1 — the display rates
//     source, fetchedAt, providerUpdatedAt, stale }
import { INDICATIVE_FX_RATES } from '../../src/utils/fxEquivalents.js';

export const FX_SOURCE_LIVE = 'open.er-api.com';
export const FX_SOURCE_CONSTANT = 'constant';
export const FX_PROVIDER_URL = 'https://open.er-api.com/v6/latest/USD';
export const FX_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6h — the provider updates daily
export const FX_RETRY_BACKOFF_MS = 5 * 60 * 1000;
export const FX_FETCH_TIMEOUT_MS = 5000;
export const FX_COLLECTION = 'fx_rates';
export const FX_RECORD_ID = 'usd-latest';
export const FX_CURRENCIES = ['NGN', 'GBP', 'EUR', 'GHS', 'CAD'];

// Sane band for USD→NGN: outside it the payload is garbage, not a rate
// (a decimal slip at the provider must never reprice bookings 10×).
const NGN_PER_USD_MIN = 100;
const NGN_PER_USD_MAX = 10000;

let memorySnapshot = null;
let lastFetchFailedAt = 0;
let inflightFetch = null;

// Test-only seams (the __setMongoForTests pattern in server/db.js):
// production code never sets these. While a provider override is
// installed the service is HERMETIC by default — it neither reads nor
// writes the persisted snapshot — so parallel test processes sharing
// one data dir can never leak stub rates into each other. A test may
// opt out of hermetic mode ({ hermetic: false }) when it drives the
// service against its own fake db to exercise the persistence ladder.
let providerOverride = null;
let nowOverride = null;
let hermeticTests = false;

export function __setFxProviderForTests(fn, { hermetic = true } = {}) {
  providerOverride = typeof fn === 'function' ? fn : null;
  hermeticTests = !!fn && hermetic;
}

export function __setFxNowForTests(fn) {
  nowOverride = typeof fn === 'function' ? fn : null;
}

export function __resetFxForTests() {
  providerOverride = null;
  nowOverride = null;
  hermeticTests = false;
  memorySnapshot = null;
  lastFetchFailedAt = 0;
  inflightFetch = null;
}

function fxNow() {
  return nowOverride ? nowOverride() : Date.now();
}

function fxAgeMs(snapshot, nowMs) {
  const fetched = Date.parse(snapshot?.fetchedAt || '');
  if (!Number.isFinite(fetched)) return Infinity;
  return nowMs - fetched;
}

// The floor of the ladder: the shipped indicative constant, expressed
// in the snapshot shape. It only knows USD and GBP (the two constants
// fxEquivalents.js carries); the other display currencies are null —
// unknown, never invented.
export function constantFxSnapshot() {
  const usdPerNgn = INDICATIVE_FX_RATES.USD;
  const gbpPerNgn = INDICATIVE_FX_RATES.GBP;
  return {
    base: 'USD',
    rates: {
      NGN: 1 / usdPerNgn,
      GBP: gbpPerNgn / usdPerNgn,
      EUR: null,
      GHS: null,
      CAD: null,
    },
    usdPerNgn,
    perNgn: { USD: usdPerNgn, GBP: gbpPerNgn, EUR: null, GHS: null, CAD: null },
    source: FX_SOURCE_CONSTANT,
    fetchedAt: null,
    providerUpdatedAt: null,
    stale: false,
  };
}

function snapshotFromProvider(payload, fetchedAtIso) {
  if (!payload || payload.result !== 'success' || !payload.rates) return null;
  const rates = {};
  for (const code of FX_CURRENCIES) {
    const v = Number(payload.rates[code]);
    rates[code] = Number.isFinite(v) && v > 0 ? v : null;
  }
  if (rates.NGN === null || rates.NGN < NGN_PER_USD_MIN || rates.NGN > NGN_PER_USD_MAX) {
    return null; // NGN is the one rate money moves on — no NGN, no snapshot
  }
  const perNgn = { USD: 1 / rates.NGN };
  for (const code of FX_CURRENCIES) {
    if (code !== 'NGN') perNgn[code] = rates[code] === null ? null : rates[code] / rates.NGN;
  }
  return {
    base: 'USD',
    rates,
    usdPerNgn: 1 / rates.NGN,
    perNgn,
    source: FX_SOURCE_LIVE,
    fetchedAt: fetchedAtIso,
    providerUpdatedAt: typeof payload.time_last_update_utc === 'string' ? payload.time_last_update_utc : null,
    stale: false,
  };
}

async function fetchProviderPayload() {
  if (providerOverride) return providerOverride();
  const res = await fetch(FX_PROVIDER_URL, {
    signal: AbortSignal.timeout(FX_FETCH_TIMEOUT_MS),
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`FX provider HTTP ${res.status}`);
  return res.json();
}

function validPersistedSnapshot(rec) {
  if (!rec || rec.source !== FX_SOURCE_LIVE) return null;
  const usdPerNgn = Number(rec.usdPerNgn);
  const ngn = Number(rec.rates?.NGN);
  if (!Number.isFinite(usdPerNgn) || usdPerNgn <= 0) return null;
  if (!Number.isFinite(ngn) || ngn < NGN_PER_USD_MIN || ngn > NGN_PER_USD_MAX) return null;
  if (!Number.isFinite(Date.parse(rec.fetchedAt || ''))) return null;
  const rates = {};
  const perNgn = { USD: usdPerNgn };
  for (const code of FX_CURRENCIES) {
    const v = Number(rec.rates?.[code]);
    rates[code] = Number.isFinite(v) && v > 0 ? v : null;
    if (code !== 'NGN') {
      const p = Number(rec.perNgn?.[code]);
      perNgn[code] = Number.isFinite(p) && p > 0 ? p : null;
    }
  }
  rates.NGN = ngn;
  return {
    base: 'USD',
    rates,
    usdPerNgn,
    perNgn,
    source: FX_SOURCE_LIVE,
    fetchedAt: rec.fetchedAt,
    providerUpdatedAt: typeof rec.providerUpdatedAt === 'string' ? rec.providerUpdatedAt : null,
    stale: false,
  };
}

async function readPersistedFxSnapshot(db) {
  try {
    const rec = await db.findOne(FX_COLLECTION, r => r && r.id === FX_RECORD_ID);
    return validPersistedSnapshot(rec);
  } catch {
    return null; // a broken store must never break pricing — the ladder continues
  }
}

async function persistFxSnapshot(db, snapshot) {
  const fields = {
    rates: snapshot.rates,
    usdPerNgn: snapshot.usdPerNgn,
    perNgn: snapshot.perNgn,
    source: snapshot.source,
    fetchedAt: snapshot.fetchedAt,
    providerUpdatedAt: snapshot.providerUpdatedAt,
  };
  try {
    const existing = await db.findOne(FX_COLLECTION, r => r && r.id === FX_RECORD_ID);
    if (existing) return await db.update(FX_COLLECTION, existing.id, fields);
    return await db.insert(FX_COLLECTION, { id: FX_RECORD_ID, ...fields });
  } catch {
    return null; // best-effort: the in-memory snapshot still serves this instance
  }
}

async function tryFetchAndStore(db, nowMs) {
  if (lastFetchFailedAt && nowMs - lastFetchFailedAt < FX_RETRY_BACKOFF_MS) return null;
  if (inflightFetch) return inflightFetch;
  inflightFetch = (async () => {
    try {
      const payload = await fetchProviderPayload();
      const snapshot = snapshotFromProvider(payload, new Date(fxNow()).toISOString());
      if (!snapshot) throw new Error('FX provider payload failed validation');
      memorySnapshot = snapshot;
      lastFetchFailedAt = 0;
      if (db && !hermeticTests) await persistFxSnapshot(db, snapshot);
      return snapshot;
    } catch {
      lastFetchFailedAt = fxNow();
      return null;
    } finally {
      inflightFetch = null;
    }
  })();
  return inflightFetch;
}

// The one read every FX consumer uses. `db` may be null (unit
// contexts); persistence is then skipped and the ladder shortens to
// memory → fetch → constant.
export async function getFxRates(db) {
  const nowMs = fxNow();
  if (memorySnapshot && fxAgeMs(memorySnapshot, nowMs) <= FX_CACHE_TTL_MS) {
    return memorySnapshot;
  }
  let persisted = null;
  if (db && !hermeticTests) {
    persisted = await readPersistedFxSnapshot(db);
    if (persisted && fxAgeMs(persisted, nowMs) <= FX_CACHE_TTL_MS) {
      memorySnapshot = persisted;
      return persisted;
    }
  }
  const fetched = await tryFetchAndStore(db, nowMs);
  if (fetched) return fetched;
  if (memorySnapshot) return { ...memorySnapshot, stale: true };
  if (persisted) {
    memorySnapshot = persisted;
    return { ...persisted, stale: true };
  }
  return constantFxSnapshot();
}
