// Payment tagging, end to end (Emmanuel, 11 Dec 2026): a wallet
// top-up checkout initializes with an EV-TOPUP merchant reference and
// product/entity/purpose metadata; the charge.success webhook persists
// the tag (and Paystack's fee) on the ledger row; a re-delivered
// webhook changes nothing; the admin Money view's tagged split and the
// accounting CSV both carry the record. Boots the real app with the
// Paystack initialize call stubbed — no real gateway, no real money.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'payment-tagging-webhook-test-secret';
process.env.DB_ENCRYPTION_KEY = 'payment-tagging-webhook-test-key';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_payment_tagging_stub';
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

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
        // Paystack echoes the merchant reference we supplied.
        reference: body.reference,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, options);
};

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `ptag${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const PARENT = `${RUN}_parent`;
const PARENT_EMAIL = `${PARENT}@test.local`;
const tokenFor = (uid, role, email) => jwt.sign({ uid, role, email }, SECRET, { expiresIn: '1h' });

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
  try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, json, text, headers: res.headers };
};

let reference = null;
let metadata = null;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin', role: 'Admin', status: 'active' });
  await db.insert('users', { uid: PARENT, email: PARENT_EMAIL, displayName: 'Tag Parent', role: 'Parent', status: 'active' });
  await db.insert('parents', { uid: PARENT, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: 0 });
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((r) => server.close(r));
});

test('checkout initializes with EV-TOPUP reference and product/entity/purpose metadata', async () => {
  const res = await api('POST', '/api/payments/checkout', {
    token: tokenFor(PARENT, 'Parent', PARENT_EMAIL),
    body: { amount: 250000, currency: 'NGN', provider: 'paystack', paymentType: 'wallet_topup' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(initializeCalls.length, 1);
  const call = initializeCalls[0];
  assert.match(call.reference, /^EV-TOPUP-/);
  assert.equal(res.json.reference, call.reference);
  assert.equal(call.metadata.product, 'EDUVISTAR');
  assert.equal(call.metadata.entity, 'Morichcare Educational Enterprise');
  assert.equal(call.metadata.entityRc, '2819279');
  assert.equal(call.metadata.purpose, 'wallet_topup');
  assert.equal(call.metadata.payerRef, PARENT);
  assert.equal(call.metadata.parentId, PARENT);
  reference = call.reference;
  metadata = call.metadata;
  // The pending top-up record carries the tag too.
  const pending = db.findOne('pending_topups', (t) => t.reference === reference);
  assert.ok(pending, 'pending top-up recorded');
  assert.equal(pending.paymentTag.product, 'EDUVISTAR');
  assert.equal(pending.paymentTag.purpose, 'wallet_topup');
});

test('webhook persists the tag and the Paystack fee on the ledger row, exactly once', async () => {
  const payload = {
    event: 'charge.success',
    data: {
      reference,
      amount: 250000,
      fees: 3750,
      currency: 'NGN',
      status: 'success',
      customer: { email: PARENT_EMAIL },
      metadata,
    },
  };
  const first = await api('POST', '/api/payments/webhook', { body: payload });
  assert.equal(first.status, 200, first.text);
  const rows = db.find('transactions', (t) => t.paymentReference === reference && t.type === 'wallet_topup');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].paymentTag.product, 'EDUVISTAR');
  assert.equal(rows[0].paymentTag.entity, 'Morichcare Educational Enterprise');
  assert.equal(rows[0].paymentTag.purpose, 'wallet_topup');
  assert.equal(rows[0].paymentTag.payerRef, PARENT);
  assert.equal(rows[0].paystackFeeMinor, 3750);
  assert.equal(db.findOne('wallets', (w) => w.uid === PARENT).balance, 250000);

  // Re-delivery: no second credit, no second row.
  const again = await api('POST', '/api/payments/webhook', { body: payload });
  assert.equal(again.status, 200, again.text);
  assert.equal(db.find('transactions', (t) => t.paymentReference === reference && t.type === 'wallet_topup').length, 1);
  assert.equal(db.findOne('wallets', (w) => w.uid === PARENT).balance, 250000);
});

test('admin Money view tagged split and CSV carry the tagged top-up', async () => {
  const adminToken = tokenFor(ADMIN, 'Admin', `${ADMIN}@test.local`);
  const money = await api('GET', '/api/admin/money?period=month', { token: adminToken });
  assert.equal(money.status, 200, money.text);
  assert.equal(money.json.taggedSplit.product, 'EDUVISTAR');
  assert.equal(money.json.taggedSplit.entity, 'Morichcare Educational Enterprise');
  assert.ok(money.json.taggedSplit.collected >= 250000);
  assert.ok(money.json.taggedSplit.fees >= 3750);
  assert.ok(money.json.taggedSplit.taggedCount >= 1);

  const csv = await api('GET', '/api/admin/money/export.csv?period=month', { token: adminToken });
  assert.equal(csv.status, 200, csv.text);
  assert.match(csv.headers.get('content-type') || '', /text\/csv/);
  assert.match(csv.text, new RegExp(`EDUVISTAR,Morichcare Educational Enterprise,2819279,wallet_topup,tagged,${reference}`));

  // Non-admins get neither.
  const parentToken = tokenFor(PARENT, 'Parent', PARENT_EMAIL);
  assert.equal((await api('GET', '/api/admin/money/export.csv?period=month', { token: parentToken })).status, 403);
});
