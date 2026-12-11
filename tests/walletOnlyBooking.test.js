// Wallet-only booking (Emmanuel, 3 Dec 2026): a lesson booking —
// single or term series — is paid from the parent's wallet balance
// only. POST /api/payments/checkout refuses to initialize a
// session_booking charge (403, code WALLET_ONLY_BOOKING) before any
// Paystack call; card remains a way to FUND the wallet (wallet_topup
// initializes normally) and to pay for Academy certification (its own
// payment type / routes, untouched by the gate). The webhook's
// session_booking fulfilment branch is deliberately kept for charges
// initialized before the gate — that chain is pinned in
// tests/cardCheckoutMetadata.test.js (tests 2–5 there).
//
// Client side, pinned by source scan: BookingModal exposes no
// pay-by-card affordance (no card option, no card form / OTP screens)
// and App.jsx no longer routes any booking to checkout.
//
// Boots the real Express app against a throwaway data dir, same
// harness as tests/cardCheckoutMetadata.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { readFileSync } from 'node:fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'wallet-only-booking-test-secret';
process.env.DB_ENCRYPTION_KEY = 'wallet-only-booking-test-key';
// A non-mock secret puts /checkout on the live-Paystack branch; the
// fetch stub below intercepts the initialize call, so nothing leaves
// the process.
process.env.PAYSTACK_SECRET_KEY = 'sk_test_wallet_only_booking_stub';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

// ---- Paystack initialize stub -------------------------------------------
const realFetch = globalThis.fetch;
const initializeCalls = [];
globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith('https://api.paystack.co/transaction/initialize')) {
    const body = JSON.parse(options.body);
    initializeCalls.push(body);
    return new Response(JSON.stringify({
      status: true,
      message: 'Authorization URL created',
      data: {
        authorization_url: 'https://checkout.paystack.test/stub',
        access_code: 'stub_access',
        reference: `stub_ref_${initializeCalls.length}`,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, options);
};

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `wob${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await realFetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const RATE = 500000; // ₦5,000.00 per lesson, minor units
const parentToken = tokenFor(PARENT, 'Parent');

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: PARENT, email: `${PARENT}@test.local`, displayName: 'Wallet Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: 10000000, escrow: 0 });

  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Ada Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', { uid: TEACHER, name: 'Ada Teacher', status: 'verified', verified: true, rate: RATE, subjects: ['Mathematics'], curricula: ['British (Cambridge)'] });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
});

// ---------- the gate: single lesson ----------
test('checkout refuses a single-lesson session_booking before any Paystack call', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: {
      parentId: PARENT, amount: RATE, currency: 'NGN', provider: 'paystack',
      paymentType: 'session_booking', amountNgnMinor: RATE,
      studentId: `${RUN}_student`, studentName: 'Tunde',
      teacherId: TEACHER, teacherName: 'Ada Teacher',
      slots: [{ day: 'Monday', dateString: '2026-03-02', time: '9:00 AM' }],
    },
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
  assert.match(res.json.error, /booked from your EduVista wallet/i);
  assert.equal(initializeCalls.length, 0, 'no initialize call for a booking');
  assert.equal(db.find('sessions', s => s.teacherId === TEACHER).length, 0, 'no session created');
});

// ---------- the gate: term series payload ----------
test('checkout refuses a term-series session_booking payload the same way', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: {
      parentId: PARENT, amount: RATE * 10, currency: 'NGN', provider: 'paystack',
      paymentType: 'session_booking', amountNgnMinor: RATE * 10,
      studentId: `${RUN}_student`, studentName: 'Tunde',
      teacherId: TEACHER, teacherName: 'Ada Teacher',
      slots: [{ day: 'Monday', dateString: '2026-03-02', time: '9:00 AM' }],
      recurrence: { startDate: '2026-03-02', time: '9:00 AM', lessons: 10 },
      metadata: { bookingType: 'series', seriesLessons: 10, subject: 'Mathematics' },
    },
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
  assert.equal(initializeCalls.length, 0, 'no initialize call for a series booking');
  assert.equal(db.find('sessions', s => s.teacherId === TEACHER).length, 0, 'no session created');
});

// ---------- funding the wallet by card still works ----------
test('card wallet top-up checkout still initializes normally', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: { parentId: PARENT, amount: 200000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.checkoutUrl, 'https://checkout.paystack.test/stub');
  assert.equal(initializeCalls.length, 1);
  assert.equal(initializeCalls[0].metadata.paymentType, 'wallet_topup');
});

// ---------- the gate is an allowlist: only wallet top-ups initialize here ----------
test('a non-booking payment type (academy_enrollment) is refused by the gate', async () => {
  // Academy certification has its own initialize routes. Since the
  // 11 Dec 2026 hardening, /checkout initializes wallet top-ups ONLY:
  // a client-chosen paymentType previously rode into Paystack metadata
  // verbatim, letting a payer mint charges labelled as other products.
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: { parentId: PARENT, amount: 5000000, currency: 'NGN', provider: 'paystack', paymentType: 'academy_enrollment' },
  });
  assert.equal(res.status, 400, res.text);
  assert.equal(initializeCalls.length, 1, 'no charge was initialized');
});

// ---------- client pins: no card-booking affordance ----------
const readSrc = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('BookingModal exposes no pay-by-card route and carries the fund-first wallet copy', () => {
  const modal = readSrc('src/components/BookingModal.jsx');
  assert.ok(!modal.includes('Credit / Debit Card'), 'no card payment option');
  assert.ok(!modal.includes('with Card'), 'no pay-with-card label');
  assert.ok(!modal.includes('showCardForm'), 'no card form screen state');
  assert.ok(!modal.includes('showOtpForm'), 'no OTP screen state');
  assert.ok(!modal.includes('handleCardPaymentSubmit'), 'no card submit handler');
  assert.ok(!modal.includes('handleOtpVerifySubmit'), 'no OTP submit handler');
  assert.ok(!modal.includes('setPaymentMethod'), 'no payment-method selector remains');
  assert.ok(!modal.includes("onBook(totalRateMinor, slotsData, 'card'"), 'bookings are never submitted as card');
  // Wallet-only framing + the fund-first path (top up, selections kept).
  assert.ok(modal.includes('Pay From Your Wallet'), 'wallet-only payment section');
  // Re-pinned 7 Dec 2026: the fund-first panel's direct-transfer top-up
  // block (the commission account 9811117173 displayed to parents as a
  // top-up destination) was removed on Emmanuel's direct instruction
  // ("Yes. Remove that block", 7 Dec 2026 17:12 WAT). The agreed model
  // is dashboard-only top-up: Paystack checkout into the wallet, lessons
  // paid from balance. The block must not come back.
  assert.ok(!modal.includes('Top Up by Bank Transfer'), 'direct-transfer top-up block removed (Emmanuel, 7 Dec 2026)');
  assert.ok(!modal.includes('9811117173'), 'commission account number is never displayed to parents');
  assert.ok(modal.includes('your selected lessons are saved'), 'fund-first copy promises selections are kept');
  assert.ok(modal.includes("onBook(totalRateMinor, [firstSlot], 'wallet'"), 'series still books from the wallet');
});

test('App.jsx routes no booking to checkout; card top-up remains', () => {
  const appSrc = readSrc('src/App.jsx');
  assert.ok(!appSrc.includes("paymentType: 'session_booking'"), 'no session_booking checkout call remains');
  assert.ok(appSrc.includes("paymentType: 'wallet_topup'"), 'card wallet top-up still routes to checkout');
});
