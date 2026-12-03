// Card-checkout metadata forwarding (fixed 3 Dec 2026):
// POST /api/payments/checkout validated a session booking's teacherId /
// slots / studentId for its own pre-charge gates, but wrote only
// { parentId, paymentType, amountNgnMinor } into the Paystack charge
// metadata. The webhook fulfils a session_booking FROM that metadata,
// so every card-paid booking arrived with no teacherId and was flagged
// (flagged_unapproved_teacher) — paid, but never booked. The wallet
// path was never affected.
//
// These tests pin the repaired chain end to end:
//   1. checkout forwards the server-validated booking fields into the
//      Paystack initialize metadata (captured by stubbing the Paystack
//      call — no real money, no real gateway);
//   2. a charge.success webhook carrying EXACTLY that metadata books
//      the lessons identically to the wallet path: sessions created in
//      'Pending Confirmation', escrow split 85/15, ONE invoice issued;
//   3. a re-delivered webhook changes nothing (exactly-once);
//   4. a LEGACY charge (pre-fix metadata: no booking fields) is still
//      flagged, never guessed into a booking;
//   5. a slot taken between checkout and webhook is still flagged
//      (flagged_slot_conflict) — the fulfilment re-check stays armed;
//   6. wallet top-ups carry no booking fields.
//
// WALLET-ONLY BOOKING (Emmanuel, 3 Dec 2026, later the same day):
// /payments/checkout no longer initializes session_booking charges at
// all — bookings are paid from the wallet only. Test 1 therefore now
// pins the WALLET_ONLY_BOOKING refusal (and that no initialize call is
// made), and the metadata tests 2–3 exercise is the exact shape the
// pre-gate checkout wrote, constructed literally: a charge initialized
// from a checkout page opened before the gate deployed must STILL
// fulfil through the webhook branch, which is unchanged. Tests 4–6
// are untouched.
//
// Boots the real Express app against a throwaway data dir, same harness
// as tests/bookingInvoice.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'card-checkout-metadata-test-secret';
process.env.DB_ENCRYPTION_KEY = 'card-checkout-metadata-test-key';
// A non-mock secret puts /checkout on the live-Paystack branch; the
// fetch stub below intercepts the initialize call, so nothing leaves
// the process.
process.env.PAYSTACK_SECRET_KEY = 'sk_test_card_checkout_metadata_stub';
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
const { readSentEmails } = await import('../server/services/email.js');
const { BOOKING_INVOICE_TEMPLATE } = await import('../server/lib/bookingInvoice.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ccm${Date.now().toString(36)}`;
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

const waitFor = async (fn, timeoutMs = 3000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return fn();
};

const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const PARENT_EMAIL = `${PARENT}@test.local`;
const TEACHER = `${RUN}_teacher`;
const STUDENT = `${RUN}_student`;
const RATE = 500000; // ₦5,000.00 per 60-minute lesson, minor units
const SLOTS = [
  { day: 'Monday', dateString: '2026-03-02', time: '9:00 AM' },
  { day: 'Wednesday', dateString: '2026-03-04', time: '10:00 AM' },
];
const TOTAL = RATE * SLOTS.length;

const parentToken = tokenFor(PARENT, 'Parent');
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const teacherSessions = () => db.find('sessions', s => s.teacherId === TEACHER);
const invoiceEmails = () => readSentEmails().filter((e) => e.template === BOOKING_INVOICE_TEMPLATE && e.to === PARENT_EMAIL);

let forwardedMetadata = null;
let forwardedReference = null;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  await db.insert('wallets', { uid: ADMIN, balance: 0, escrow: 0 });

  await db.insert('users', { uid: PARENT, email: PARENT_EMAIL, displayName: 'Card Parent', role: 'Parent', status: 'active' });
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

// ---------- 1. checkout refuses session_booking (wallet-only) ----------
test('checkout refuses a session_booking initialization and makes no Paystack call', async () => {
  // The exact body shape the pre-gate client card branch sent.
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: {
      parentId: PARENT,
      amount: TOTAL,
      currency: 'NGN',
      provider: 'paystack',
      paymentType: 'session_booking',
      amountNgnMinor: TOTAL,
      studentId: STUDENT,
      studentName: 'Tunde',
      teacherId: TEACHER,
      teacherName: 'Ada Teacher',
      slots: SLOTS,
      metadata: {
        subject: 'Mathematics',
        curriculum: 'British (Cambridge)',
        teacherId: TEACHER,
        teacherName: 'Ada Teacher',
        slots: JSON.stringify(SLOTS),
        studentId: STUDENT,
        studentName: 'Tunde',
      },
    },
  });
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
  assert.match(res.json.error, /wallet/i);
  assert.equal(initializeCalls.length, 0, 'no Paystack initialize call may be made for a booking');

  // The metadata a charge initialized BEFORE the gate carries — the
  // exact shape the forwarding checkout wrote (server-validated
  // fields, slots as a JSON string). Tests 2–3 prove the webhook
  // still fulfils such a charge identically to the wallet path.
  forwardedReference = `${RUN}_pre_gate_ref`;
  forwardedMetadata = {
    parentId: PARENT,
    paymentType: 'session_booking',
    amountNgnMinor: TOTAL,
    teacherId: TEACHER,
    teacherName: 'Ada Teacher',
    studentId: STUDENT,
    studentName: 'Tunde',
    subject: 'Mathematics',
    curriculum: 'British (Cambridge)',
    slots: JSON.stringify(SLOTS),
  };
});

// ---------- 2. the webhook books from exactly that metadata ----------
test('webhook with the forwarded metadata books the lessons and issues one invoice', async () => {
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference: forwardedReference, amount: TOTAL, currency: 'NGN',
        customer: { email: PARENT_EMAIL },
        metadata: forwardedMetadata,
      },
    },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true, res.text);

  const sessions = teacherSessions();
  assert.equal(sessions.length, SLOTS.length, 'one session per slot');
  for (const s of sessions) {
    assert.equal(s.parentId, PARENT);
    assert.equal(s.studentId, STUDENT, 'the real learner, not the legacy student_1 default');
    assert.equal(s.studentName, 'Tunde', 'the real learner name, not the legacy default');
    assert.equal(s.subject, 'Mathematics');
    assert.equal(s.curriculum, 'British (Cambridge)');
    assert.equal(s.fundingSource, 'card');
    assert.equal(s.status, 'Pending Confirmation', 'same teacher accept/decline flow as the wallet path');
    assert.match(s.invoiceNumber || '', /^EV-INV-/, 'invoice number stamped');
  }
  assert.equal(new Set(sessions.map((s) => s.invoiceNumber)).size, 1, 'one invoice number for the whole booking');

  assert.equal(walletOf(TEACHER).escrow, Math.round(TOTAL * 0.85), 'teacher escrow holds the 85% payout');
  assert.equal(walletOf(ADMIN).balance, Math.round(TOTAL * 0.15), 'admin wallet holds the 15% commission');
  assert.equal(walletOf(PARENT).balance, 10000000, 'card path never touches the parent wallet');

  assert.ok(await waitFor(() => invoiceEmails().length >= 1), 'invoice email sent');
  assert.equal(invoiceEmails().length, 1, 'exactly one invoice email');
  assert.ok(invoiceEmails()[0].subject.includes(sessions[0].invoiceNumber));
});

// ---------- 3. re-delivery is a no-op ----------
test('re-delivered webhook: already processed, no second booking or invoice', async () => {
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference: forwardedReference, amount: TOTAL, currency: 'NGN',
        customer: { email: PARENT_EMAIL },
        metadata: forwardedMetadata,
      },
    },
  });
  assert.equal(res.status, 200);
  assert.match(res.json.message || '', /already processed/i);
  assert.equal(teacherSessions().length, SLOTS.length, 'no duplicate sessions');
  assert.equal(walletOf(TEACHER).escrow, Math.round(TOTAL * 0.85), 'escrow not double-credited');
  assert.equal(invoiceEmails().length, 1, 'still exactly one invoice email');
});

// ---------- 4. legacy metadata (no booking fields) stays flagged ----------
test('legacy charge without booking metadata is still flagged, never guessed into a booking', async () => {
  const reference = `${RUN}_legacy_ref`;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference, amount: RATE, currency: 'NGN',
        customer: { email: PARENT_EMAIL },
        // Exactly what the pre-fix checkout wrote.
        metadata: { parentId: PARENT, paymentType: 'session_booking', amountNgnMinor: RATE },
      },
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.flagged, true);
  const flagged = db.findOne('transactions', t => t.paymentReference === reference);
  assert.equal(flagged.status, 'flagged_unapproved_teacher');
  assert.equal(teacherSessions().length, SLOTS.length, 'no session created from a metadata-less charge');
});

// ---------- 5. slot taken after checkout: fulfilment re-check flags ----------
test('slot conflict at fulfilment time is still flagged on the card path', async () => {
  const reference = `${RUN}_conflict_ref`;
  const res = await api('POST', '/api/payments/webhook', {
    body: {
      event: 'charge.success',
      data: {
        status: 'success', reference, amount: RATE, currency: 'NGN',
        customer: { email: PARENT_EMAIL },
        metadata: {
          parentId: PARENT, paymentType: 'session_booking',
          teacherId: TEACHER, teacherName: 'Ada Teacher',
          studentId: STUDENT, studentName: 'Tunde',
          subject: 'Mathematics', curriculum: 'British (Cambridge)',
          slots: JSON.stringify([SLOTS[0]]), // booked by test 2's charge
        },
      },
    },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.flagged, true);
  const flagged = db.findOne('transactions', t => t.paymentReference === reference);
  assert.equal(flagged.status, 'flagged_slot_conflict');
  assert.equal(teacherSessions().length, SLOTS.length, 'the filled slot was not sold twice');
});

// ---------- 6. top-ups stay clean ----------
test('wallet top-up initialize metadata carries no booking fields', async () => {
  const before = initializeCalls.length;
  const res = await api('POST', '/api/payments/checkout', {
    token: parentToken,
    body: { parentId: PARENT, amount: 200000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(initializeCalls.length, before + 1);
  const md = initializeCalls[initializeCalls.length - 1].metadata;
  assert.equal(md.paymentType, 'wallet_topup');
  assert.ok(!('teacherId' in md) && !('slots' in md) && !('studentId' in md), 'no booking fields leak into a top-up');
});
