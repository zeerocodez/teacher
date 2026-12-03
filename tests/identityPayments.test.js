// Identity seam — token-derived payer identity + canonical webhook credit.
//
// Production symptoms pinned here (2 Dec 2026):
//   1. POST /api/payments/checkout 403'd "User identity mismatch" when the
//      client-supplied parentId differed in FORM from req.user.uid for the
//      same person (record uid vs record id vs Firebase uid), and fell back
//      to the placeholder email 'customer@eduvista.com'.
//   2. A real ₦101.53 card top-up (Paystack ref T829336365805594) settled
//      but never appeared: the webhook credited a wallet keyed by the raw
//      metadata identifier — an orphan no reader joins on — answered 200,
//      and the blanket dedupe then treated the payment as processed
//      forever.
//
// The rules under test:
//   - Checkout derives the payer from the authenticated token, never from
//     body.parentId; the Paystack metadata always carries the canonical
//     record uid and the record's real email.
//   - The webhook resolves the payer by ANY identifier form (uid, record
//     id, or the signature-verified event's customer email) and credits
//     the canonical wallet.
//   - A re-delivered webhook reconciles a credit stranded under a
//     non-canonical identifier onto the canonical wallet exactly once —
//     unless that identifier is a DIFFERENT user's canonical uid, which
//     is flagged for a human and never auto-moved.
//   - An unresolvable successful payment is recorded as
//     flagged_unresolved_parent (never silently dropped) and repeat
//     deliveries stay idempotent.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['identity', 'test', 'secret'].join('-');
process.env.PAYSTACK_SECRET_KEY = 'sk_test_identity';
delete process.env.PAYSTACK_WEBHOOK_SECRET;
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `idp${Date.now().toString(36)}`;

// PAYER's record deliberately carries DIFFERENT uid and id values — the
// exact shape the old single-field lookups missed.
const PAYER = { uid: `${RUN}_payer_uid`, docId: `${RUN}_payer_docid`, email: `${RUN}_payer@example.com` };
const OTHER = { uid: `${RUN}_other_uid`, email: `${RUN}_other@example.com` };
const FIREBASE_UID = `${RUN}_firebase_uid`; // no record owns this identifier

const tokenFor = (uid, email, role = 'Parent') => jwt.sign({ uid, role, email }, SECRET, { expiresIn: '1h' });
const payerToken = tokenFor(PAYER.uid, PAYER.email);

// ── Paystack stub: capture initialize calls, answer success ────────────
const realFetch = global.fetch;
const initializeCalls = [];
global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('api.paystack.co/transaction/initialize')) {
    const body = JSON.parse(opts.body || '{}');
    initializeCalls.push(body);
    return {
      ok: true, status: 200,
      json: async () => ({ status: true, data: { authorization_url: 'https://checkout.paystack.test/abc', reference: body.reference || `${RUN}_init_ref` } }),
      text: async () => '',
    };
  }
  if (u.includes('api.paystack.co')) {
    return { ok: false, status: 404, json: async () => ({ status: false, message: 'not stubbed' }), text: async () => '' };
  }
  // Anything else (email providers etc.) fails soft, like the DVA suite.
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

let server;
let base;
const api = async (method, url, { token, body, headers } = {}) => {
  const res = await realFetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const sign = (bodyObj) => crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(JSON.stringify(bodyObj)).digest('hex');
const paystackTopupEvent = ({ reference, amount, metadataParentId, customerEmail }) => ({
  event: 'charge.success',
  data: {
    status: 'success', reference, amount, currency: 'NGN',
    customer: { email: customerEmail },
    metadata: { parentId: metadataParentId, paymentType: 'wallet_topup' },
  },
});
const fireWebhook = (bodyObj) => api('POST', '/api/payments/webhook', {
  body: bodyObj,
  headers: { 'x-paystack-signature': sign(bodyObj) },
});
const walletBalance = (uid) => {
  const w = db.findOne('wallets', x => x.uid === uid);
  return w ? Number(w.balance) : null;
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.insert('users', { id: PAYER.docId, uid: PAYER.uid, email: PAYER.email, displayName: 'Payer Parent', role: 'Parent', roles: ['Parent'] });
  await db.insert('users', { uid: OTHER.uid, email: OTHER.email, displayName: 'Other Parent', role: 'Parent', roles: ['Parent'] });
});

after(() => { global.fetch = realFetch; if (server) server.close(); });

// ---------- (a)+(d): checkout binds to the TOKEN user ----------
test('checkout succeeds when body parentId names a DIFFERENT user, and binds to the token user', async () => {
  initializeCalls.length = 0;
  const res = await api('POST', '/api/payments/checkout', {
    token: payerToken,
    body: { parentId: OTHER.uid, amount: 5000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  assert.equal(initializeCalls.length, 1);
  const init = initializeCalls[0];
  // The charge is initialized for the TOKEN user — another user's id in
  // the body can never charge or credit them.
  assert.equal(init.metadata.parentId, PAYER.uid);
  assert.equal(init.email, PAYER.email);
});

test('checkout succeeds with parentId omitted entirely', async () => {
  initializeCalls.length = 0;
  const res = await api('POST', '/api/payments/checkout', {
    token: payerToken,
    body: { amount: 5000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(initializeCalls.length, 1);
  assert.equal(initializeCalls[0].metadata.parentId, PAYER.uid);
  assert.equal(initializeCalls[0].email, PAYER.email);
});

test('checkout resolves the payer record when the token carries a secondary identifier (record id)', async () => {
  initializeCalls.length = 0;
  // Token minted with the record's doc id as uid (the Firebase-token
  // shape): under the old code this 403'd against the real parentId and
  // missed the email lookup. Resolution must find the record by id and
  // still write the CANONICAL uid into the metadata.
  const docIdToken = tokenFor(PAYER.docId, PAYER.email);
  const res = await api('POST', '/api/payments/checkout', {
    token: docIdToken,
    body: { parentId: PAYER.uid, amount: 5000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(initializeCalls.length, 1);
  assert.equal(initializeCalls[0].metadata.parentId, PAYER.uid);
  assert.equal(initializeCalls[0].email, PAYER.email);
});

test('checkout protections survive: a booking charge is refused before any initialize call', async () => {
  await db.insert('teachers', { uid: PAYER.uid, name: 'Dual Role', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'] });
  initializeCalls.length = 0;
  const res = await api('POST', '/api/payments/checkout', {
    token: payerToken,
    body: {
      parentId: OTHER.uid, paymentType: 'session_booking', teacherId: PAYER.uid,
      slots: [{ day: 'Monday', time: '4:00 PM', dateString: '2026-01-05' }],
      amount: 500000, currency: 'NGN', provider: 'paystack',
    },
  });
  // Wallet-only booking (Emmanuel, 3 Dec 2026): this payload used to be
  // refused by the self-booking guard specifically; the uniform
  // WALLET_ONLY_BOOKING gate now refuses every session_booking first —
  // the property this test exists to pin (refused BEFORE any charge is
  // initialized) holds, strengthened. The self-booking guard itself
  // remains pinned on /sessions/book (sameAccount) and at the webhook.
  assert.equal(res.status, 403, res.text);
  assert.equal(res.json.code, 'WALLET_ONLY_BOOKING');
  assert.equal(initializeCalls.length, 0, 'no charge may be initialized for a booking');
});

// ---------- (b): webhook resolution by any identifier ----------
test('webhook credits the canonical wallet when metadata carries only the record id', async () => {
  const beforeBal = walletBalance(PAYER.uid) || 0;
  const res = await fireWebhook(paystackTopupEvent({
    reference: `${RUN}_ref_docid`, amount: 7000, metadataParentId: PAYER.docId, customerEmail: PAYER.email,
  }));
  assert.equal(res.status, 200, res.text);
  assert.equal(walletBalance(PAYER.uid), beforeBal + 7000);
  assert.equal(db.findOne('wallets', w => w.uid === PAYER.docId), null, 'no wallet may be keyed by the record id');
  const tx = db.findOne('transactions', t => t.paymentReference === `${RUN}_ref_docid`);
  assert.equal(tx.toUserId, PAYER.uid);
});

test('webhook credits the canonical wallet when the parent is found only via the verified customer email', async () => {
  const beforeBal = walletBalance(PAYER.uid) || 0;
  const res = await fireWebhook(paystackTopupEvent({
    reference: `${RUN}_ref_email`, amount: 3000, metadataParentId: FIREBASE_UID, customerEmail: PAYER.email,
  }));
  assert.equal(res.status, 200, res.text);
  assert.equal(walletBalance(PAYER.uid), beforeBal + 3000);
  assert.equal(db.findOne('wallets', w => w.uid === FIREBASE_UID), null, 'no orphan wallet under the foreign identifier');
});

// ---------- T829 replay: reconcile a stranded credit ----------
test('re-delivered webhook reconciles a credit stranded under a foreign identifier, exactly once', async () => {
  const reference = `${RUN}_ref_stranded`;
  // The old code's output for the stranded payment: money parked in a
  // wallet keyed by an identifier the parent record does not carry as
  // uid, with a plain (unflagged) ledger row.
  await db.insert('wallets', { uid: FIREBASE_UID, balance: 10153, escrow: 0 });
  await db.insert('transactions', {
    fromUserId: 'system', toUserId: FIREBASE_UID, amount: 10153, type: 'wallet_topup',
    paymentProcessor: 'paystack', paymentReference: reference, date: new Date().toISOString(),
  });
  const beforeBal = walletBalance(PAYER.uid) || 0;
  const event = paystackTopupEvent({ reference, amount: 10153, metadataParentId: FIREBASE_UID, customerEmail: PAYER.email });

  const first = await fireWebhook(event);
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.reconciled, true);
  assert.equal(walletBalance(PAYER.uid), beforeBal + 10153, 'canonical wallet receives the stranded amount');
  assert.equal(walletBalance(FIREBASE_UID), 0, 'orphan wallet is debited');
  const recon = db.findOne('transactions', t => t.paymentReference === reference && t.toUserId === PAYER.uid);
  assert.equal(recon.status, 'reconciled');
  assert.equal(recon.reconciledFrom, FIREBASE_UID);

  const second = await fireWebhook(event);
  assert.equal(second.status, 200);
  assert.equal(second.json.message, 'Webhook already processed.');
  assert.equal(walletBalance(PAYER.uid), beforeBal + 10153, 'a third delivery changes nothing');
  assert.equal(walletBalance(FIREBASE_UID), 0);
});

test('a prior credit to a DIFFERENT user is flagged for manual reconciliation, never auto-moved', async () => {
  const reference = `${RUN}_ref_cross`;
  await db.insert('wallets', { uid: OTHER.uid, balance: 2000, escrow: 0 });
  await db.insert('transactions', {
    fromUserId: 'system', toUserId: OTHER.uid, amount: 2000, type: 'wallet_topup',
    paymentProcessor: 'paystack', paymentReference: reference, date: new Date().toISOString(),
  });
  const payerBefore = walletBalance(PAYER.uid) || 0;
  const res = await fireWebhook(paystackTopupEvent({
    reference, amount: 2000, metadataParentId: PAYER.docId, customerEmail: PAYER.email,
  }));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.flagged, true);
  assert.equal(walletBalance(PAYER.uid), payerBefore, 'payer is not credited over another user\'s credit');
  assert.equal(walletBalance(OTHER.uid), 2000, 'the other user\'s money is untouched');
  const flag = db.findOne('transactions', t => t.paymentReference === reference && t.status === 'flagged_cross_user_credit');
  assert.ok(flag, 'a flagged_cross_user_credit row is recorded');
  assert.equal(flag.toUserId, PAYER.uid);
});

// ---------- session_booking: session rows carry the canonical parentId ----------
test('session_booking webhook stores the canonical parentId on the session (decline/refund flows key off it)', async () => {
  const TCHR = `${RUN}_book_teacher`;
  await db.insert('teachers', { uid: TCHR, name: 'Book Teacher', status: 'verified', verified: true, rate: 500000, subjects: ['Mathematics'] });
  const event = {
    event: 'charge.success',
    data: {
      status: 'success', reference: `${RUN}_ref_booking`, amount: 500000, currency: 'NGN',
      customer: { email: PAYER.email },
      metadata: {
        parentId: PAYER.docId, paymentType: 'session_booking', teacherId: TCHR, teacherName: 'Book Teacher',
        studentName: 'Kid', slots: [{ day: 'Wednesday', time: '3:00 PM', dateString: '2026-01-07' }],
      },
    },
  };
  const res = await fireWebhook(event);
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  const session = db.findOne('sessions', s => s.teacherId === TCHR && s.slot && s.slot.dateString === '2026-01-07');
  assert.ok(session, 'session created');
  assert.equal(session.parentId, PAYER.uid, 'session.parentId is the canonical uid, not the metadata identifier form');
});

// ---------- (c): unresolvable payer → flagged, idempotent ----------
test('unresolvable-parent webhook writes a flagged record and stays idempotent', async () => {
  const ghost = `${RUN}_ghost`;
  const reference = `${RUN}_ref_ghost`;
  const event = paystackTopupEvent({ reference, amount: 4000, metadataParentId: ghost, customerEmail: `${RUN}_ghost@example.com` });

  const first = await fireWebhook(event);
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.flagged, true);
  const flag = db.findOne('transactions', t => t.paymentReference === reference);
  assert.equal(flag.status, 'flagged_unresolved_parent');
  assert.equal(flag.toUserId, ghost);
  assert.equal(flag.amount, 4000);
  // No resolved account is credited; the amount is parked under the raw
  // identifier (the codebase's historical behaviour for record-less
  // payers) so the reconciliation path above can move it later.
  assert.equal(walletBalance(ghost), 4000);
  assert.equal(db.findOne('transactions', t => t.paymentReference === reference && t.toUserId === PAYER.uid), null);

  const second = await fireWebhook(event);
  assert.equal(second.status, 200);
  assert.equal(walletBalance(ghost), 4000, 'repeat delivery must not double the parked amount');
  assert.equal(db.find('transactions', t => t.paymentReference === reference).length, 1, 'exactly one ledger row for the reference');
});

// ---------- /api/parents/wallet/topup: the twin 403 is gone ----------
test('wallet topup endpoint credits the token user when body parentId disagrees (sandbox verify bypass)', async () => {
  process.env.ALLOW_SANDBOX_TOPUP = 'true';
  try {
    const reference = `${RUN}_ref_direct_topup`;
    const beforeBal = walletBalance(PAYER.uid) || 0;
    const res = await api('POST', '/api/parents/wallet/topup', {
      token: payerToken,
      body: { parentId: OTHER.uid, amount: 2500, paymentReference: reference },
    });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.success, true);
    assert.equal(walletBalance(PAYER.uid), beforeBal + 2500);
    const otherBal = walletBalance(OTHER.uid) || 0;
    assert.equal(otherBal, 2000, 'the other user named in the body is never credited');
  } finally {
    delete process.env.ALLOW_SANDBOX_TOPUP;
  }
});
