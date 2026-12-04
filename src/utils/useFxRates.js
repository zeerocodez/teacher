// ── Live FX rates — client plumbing (Emmanuel, 4 Dec 2026) ────────────
// Every display that converts ₦ reads the rate the SERVER's FX
// service resolved (server/lib/fxRates.js), fetched once per page
// session from GET /api/fx. The client never calls the FX provider
// directly: the server's snapshot is the same one bookings convert
// and stamp by, so a card's "≈ $" line and the charged conversion
// cannot disagree.
//
// The hook returns null until the rates land (and forever, if the
// fetch fails): every consumer treats null as "use the platform
// constant" — the helpers in utils/dualPricing.js and
// utils/fxEquivalents.js default to it — so a price is never blank
// while rates load, and the fallback on both sides of the wire is
// the same number.
import { useEffect, useState } from 'react';

let fxPromise = null;

export function loadFxRates() {
  if (!fxPromise) {
    fxPromise = fetch('/api/fx')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const rate = Number(data?.usdPerNgn);
        return data && Number.isFinite(rate) && rate > 0 ? data : null;
      })
      .catch(() => null);
  }
  return fxPromise;
}

export function useFxRates() {
  const [fx, setFx] = useState(null);
  useEffect(() => {
    let alive = true;
    loadFxRates().then((data) => { if (alive) setFx(data); });
    return () => { alive = false; };
  }, []);
  return fx;
}
