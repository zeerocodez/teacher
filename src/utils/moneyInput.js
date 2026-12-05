// Money as typed by a person vs money as the API counts it.
//
// People type NAIRA into money fields ("178.50", "200"); the API
// counts MINOR units (kobo). The teacher payout form once labelled
// its field "Request Amount (Minor Units)" and fed the raw typed
// number straight to the API as kobo — typing 178.50 requested ₦1.78,
// and a live request was mangled to ₦3.54 (Emmanuel, 5 Dec 2026).
// This converter is the single crossing point: naira text in, minor
// units out, null for anything that is not a usable positive amount
// (blank, non-numeric, zero, negative) so callers can refuse in words
// the user understands.
export function nairaInputToMinor(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cleaned = String(value).replace(/[,\s₦]/g, '');
  if (!cleaned) return null;
  const naira = Number(cleaned);
  if (!Number.isFinite(naira) || naira <= 0) return null;
  return Math.round(naira * 100);
}
