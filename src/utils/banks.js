// ── Nigerian bank list (Paystack NUBAN codes) ─────────────────────────────
// The canonical list comes from Paystack itself at runtime
// (GET /api/teachers/banks proxies Paystack's /bank list, so codes are
// always the ones Paystack will accept for account resolution and
// transfers). This static fallback is ONLY for when that fetch is
// unavailable (offline, unconfigured environment): it is the same seven
// major banks the teacher dashboard historically offered inline, with
// the same codes, so the fallback never changes existing behaviour.
export const FALLBACK_BANKS = [
  { code: '058', name: 'Guaranty Trust Bank (GTBank)' },
  { code: '057', name: 'Zenith Bank' },
  { code: '044', name: 'Access Bank' },
  { code: '033', name: 'United Bank for Africa (UBA)' },
  { code: '011', name: 'First Bank of Nigeria' },
  { code: '050', name: 'Sterling Bank' },
  { code: '219', name: 'Stanbic IBTC Bank' },
];

export function bankNameForCode(banks, code) {
  if (!Array.isArray(banks)) return '';
  const hit = banks.find((b) => b && String(b.code) === String(code));
  return hit ? hit.name : '';
}
