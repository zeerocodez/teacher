// Landing page offers (Phase A, 1 Jan 2027): the diaspora lesson packs
// and the JAMB/WAEC 2027 exam cohort. One source for prices, offer ids
// and payment link env keys so the pages, the intent form payload and
// the tests can never drift apart.
//
// Checkout rule: these pages capture intent first. A payment link is
// only ever shown when Emmanuel has set the matching env var to a real
// https checkout URL. With no env var set, the page promises only what
// happens today: we confirm the details with the parent or student
// first, then send the payment step. No invented checkout.

export const DIASPORA_PACKS = [
  {
    id: 'diaspora-pack-4',
    label: '4 lessons',
    priceUsd: 120,
    perLessonUsd: 30,
    envKey: 'VITE_DIASPORA_PACK4_PAYMENT_URL',
  },
  {
    id: 'diaspora-pack-8',
    label: '8 lessons',
    priceUsd: 220,
    perLessonUsd: 27.5,
    envKey: 'VITE_DIASPORA_PACK8_PAYMENT_URL',
  },
];

export const EXAM_COHORT = {
  id: 'exam-cohort-2027',
  label: 'JAMB and WAEC 2027 cohort',
  priceNgn: 20000,
  envKey: 'VITE_EXAM_COHORT_PAYMENT_URL',
};

// Sources the tutor-request intake accepts from landing pages. The
// server keeps its own copy of this list and stores only these values.
export const LANDING_SOURCES = ['diaspora', 'exam-cohort'];

// A payment link counts only when it is a real https URL. Anything
// else (unset, blank, placeholder text, http) means no link is shown
// and the confirm-first path stands.
export function paymentLinkFor(env, envKey) {
  const raw = env && typeof env[envKey] === 'string' ? env[envKey].trim() : '';
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

export function formatUsd(amount) {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

export function formatNgn(amount) {
  return `₦${Number(amount).toLocaleString('en-NG')}`;
}
