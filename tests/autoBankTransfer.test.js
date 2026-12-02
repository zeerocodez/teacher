// Automatic bank-transfer crediting (Paystack Dedicated Virtual Accounts):
//  - lazy provisioning: GET /api/payments/virtual-account creates the
//    parent's Paystack customer + dedicated account once, stores the five
//    fields on the user record, and returns the stored account afterwards
//    (Paystack is never called twice);
//  - provisioning failure fails SOFT ({ provisioned: false }, HTTP 200)
//    so the wallet UI keeps its manual-contact fallback — never a dead end;
//  - a signature-verified charge.success webhook with authorization
//    channel 'dedicated_nuban' credits the resolved parent's wallet,
//    exactly once per Paystack reference (replays do not double-credit);
//  - deposits for unknown dedicated accounts are acknowledged (200) but
//    credit nobody; bad signatures are rejected 401 and credit nobody;
//  - the wallet UI renders the dedicated account when provisioned and
//    keeps the manual instructions as the unprovisioned fallback.
//
// Boots the real Express app against the shared test harness pattern;
// Paystack's API is stubbed at global fetch (the app and the tests share
// one process), everything else passes through to the real fetch.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import fs from 'node:fs';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'auto-bank-transfer-test-secret';
process.env.DB_ENCRYPTION_KEY = 'auto-bank-transfer-test-key';
process.env.CRON_SECRET = 'auto-bank-transfer-cron-secret';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_dva_unit_secret';

const PAYSTACK_SECRET = process.env.PAYSTACK_SECRET_KEY;
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `dva${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

// ── Paystack API stub ──────────────────────────────────────────────────
const realFetch = globalThis.fetch;
let dvaMode = 'success'; // 'success' | 'failDva'
const paystackCalls = { customer: 0, dedicatedAccount: 0 };
const customerCodeByEmail = new Map();
const accountByCustomer = new Map();
let customerSeq = 0;
let accountSeq = 0;

globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.paystack.co/')) {
    const parsedBody = options.body ? JSON.parse(options.body) : {};
    if (u.endsWith('/customer') && (options.method || 'GET') === 'POST') {
      paystackCalls.customer += 1;
      const email = parsedBody.email;
      if (!customerCodeByEmail.has(email)) {
        customerSeq += 1;
        customerCodeByEmail.set(email, `CUS_${RUN}_${customerSeq}`);
      }
      return new Response(JSON.stringify({
        status: true,
        message: 'Customer created',
        data: { customer_code: customerCodeByEmail.get(email), id: 1000 + customerSeq, email },
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith('/dedicated_account') && (options.method || 'GET') === 'POST') {
      paystackCalls.dedicatedAccount += 1;
      if (dvaMode === 'failDva') {
        return new Response(JSON.stringify({
          status: false,
          message: 'Dedicated account could not be created.',
        }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      const code = parsedBody.customer;
      if (!accountByCustomer.has(code)) {
        accountSeq += 1;
        accountByCustomer.set(code, {
          bank: { name: 'Paystack-Titan', id: 103, slug: 'titan-paystack' },
          account_name: 'EduVista Africa / Dva Parent',
          account_number: `96040000${String(accountSeq).padStart(2, '0')}`,
          assigned: true,
          id: 5000 + accountSeq,
          customer: { customer_code: code },
        });
      }
      return new Response(JSON.stringify({
        status: true,
        message: 'Dedicated account created',
        data: accountByCustomer.get(code),
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status: false, message: 'Not stubbed' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, options);
};

// ── HTTP helpers ───────────────────────────────────────────────────────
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

const sign = (raw) => crypto.createHmac('sha512', PAYSTACK_SECRET).update(raw).digest('hex');
const postWebhookRaw = async (rawBody, signature) => {
  const res = await realFetch(`${base}/api/payments/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(signature ? { 'x-paystack-signature': signature } : {}),
    },
    body: rawBody,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

const PARENT = `${RUN}_parent`;
const PARENT2 = `${RUN}_parent2`;
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);
const userOf = (uid) => db.findOne('users', u => u.uid === uid);

const dvaPayload = ({ reference, amount, customerCode, accountNumber }) => ({
  event: 'charge.success',
  data: {
    status: 'success',
    reference,
    amount,
    currency: 'NGN',
    customer: { customer_code: customerCode, email: 'someone@test.local' },
    authorization: {
      channel: 'dedicated_nuban',
      card_type: 'transfer',
      receiver_bank_account_number: accountNumber,
      receiver_bank: 'Paystack-Titan',
      sender_name: 'Dva Parent',
      sender_bank: 'GTBank',
      sender_bank_account_number: '0123456789',
    },
  },
});

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  for (const [uid, name] of [[PARENT, 'Dva Parent'], [PARENT2, 'Second Parent']]) {
    await db.insert('users', { uid, email: `${uid}@test.local`, displayName: name, role: 'Parent', status: 'active', phone: '+2348012345678' });
    await db.insert('parents', { uid, children: [], paymentMethods: [], preferredCurrency: 'NGN', country: 'Nigeria', referralHits: 0 });
    await db.insert('wallets', { uid, balance: 0, escrow: 0 });
  }
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise(r => server.close(r));
});

test('provisioning: first ask creates the dedicated account and stores all five fields', async () => {
  const res = await api('GET', '/api/payments/virtual-account', { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.provisioned, true);
  assert.equal(res.json.bankName, 'Paystack-Titan');
  assert.match(res.json.accountNumber, /^96040000\d{2}$/);
  assert.equal(res.json.accountName, 'EduVista Africa / Dva Parent');

  const stored = userOf(PARENT).virtualAccount;
  assert.ok(stored, 'virtualAccount stored on the user record');
  assert.equal(stored.bankName, 'Paystack-Titan');
  assert.equal(stored.accountNumber, res.json.accountNumber);
  assert.equal(stored.accountName, 'EduVista Africa / Dva Parent');
  assert.equal(stored.paystackCustomerCode, customerCodeByEmail.get(`${PARENT}@test.local`));
  assert.ok(stored.dedicatedAccountId, 'dedicatedAccountId stored');
  assert.equal(paystackCalls.customer, 1);
  assert.equal(paystackCalls.dedicatedAccount, 1);
});

test('provisioning: second ask returns the stored account without calling Paystack again', async () => {
  const first = userOf(PARENT).virtualAccount;
  const res = await api('GET', '/api/payments/virtual-account', { token: tokenFor(PARENT, 'Parent') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.provisioned, true);
  assert.equal(res.json.accountNumber, first.accountNumber);
  assert.equal(paystackCalls.customer, 1, 'no second customer creation');
  assert.equal(paystackCalls.dedicatedAccount, 1, 'no second dedicated account creation');
});

test('provisioning: a Paystack failure fails soft — 200, provisioned false, nothing stored', async () => {
  dvaMode = 'failDva';
  try {
    const res = await api('GET', '/api/payments/virtual-account', { token: tokenFor(PARENT2, 'Parent') });
    assert.equal(res.status, 200, res.text);
    assert.equal(res.json.provisioned, false);
    assert.ok(!userOf(PARENT2).virtualAccount?.accountNumber, 'no half-provisioned account stored');
  } finally {
    dvaMode = 'success';
  }
});

test('webhook: a DVA deposit credits the resolved parent, ledger typed as bank transfer', async () => {
  const va = userOf(PARENT).virtualAccount;
  const payload = dvaPayload({
    reference: `${RUN}_dva_ref_1`,
    amount: 500000,
    customerCode: va.paystackCustomerCode,
    accountNumber: va.accountNumber,
  });
  const raw = JSON.stringify(payload);
  const res = await postWebhookRaw(raw, sign(raw));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.success, true);
  assert.equal(walletOf(PARENT).balance, 500000);

  const tx = db.findOne('transactions', t => t.paymentReference === `${RUN}_dva_ref_1`);
  assert.ok(tx, 'ledger entry written');
  assert.equal(tx.type, 'bank_transfer_topup');
  assert.equal(tx.toUserId, PARENT);
  assert.equal(tx.amount, 500000);
  assert.equal(tx.paymentProcessor, 'paystack');
});

test('webhook: replaying the same DVA deposit does not double-credit', async () => {
  const va = userOf(PARENT).virtualAccount;
  const payload = dvaPayload({
    reference: `${RUN}_dva_ref_1`,
    amount: 500000,
    customerCode: va.paystackCustomerCode,
    accountNumber: va.accountNumber,
  });
  const raw = JSON.stringify(payload);
  const res = await postWebhookRaw(raw, sign(raw));
  assert.equal(res.status, 200, res.text);
  assert.equal(walletOf(PARENT).balance, 500000, 'balance unchanged on replay');
  assert.equal(db.find('transactions', t => t.paymentReference === `${RUN}_dva_ref_1`).length, 1, 'still exactly one ledger entry');
});

test('webhook: a deposit for an unknown dedicated account is acknowledged but credits nobody', async () => {
  const payload = dvaPayload({
    reference: `${RUN}_dva_ref_unknown`,
    amount: 250000,
    customerCode: 'CUS_nobody',
    accountNumber: '9999999999',
  });
  const raw = JSON.stringify(payload);
  const res = await postWebhookRaw(raw, sign(raw));
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.ignored, true);
  assert.equal(walletOf(PARENT).balance, 500000);
  assert.equal(walletOf(PARENT2).balance, 0);
  assert.ok(!db.findOne('transactions', t => t.paymentReference === `${RUN}_dva_ref_unknown`), 'no ledger entry for an unmatched deposit');
});

test('webhook: a bad signature is rejected and credits nobody', async () => {
  const va = userOf(PARENT).virtualAccount;
  const payload = dvaPayload({
    reference: `${RUN}_dva_ref_badsig`,
    amount: 700000,
    customerCode: va.paystackCustomerCode,
    accountNumber: va.accountNumber,
  });
  const raw = JSON.stringify(payload);
  const res = await postWebhookRaw(raw, 'deadbeef'.repeat(16));
  assert.equal(res.status, 401, res.text);
  assert.equal(walletOf(PARENT).balance, 500000, 'balance unchanged');
  assert.ok(!db.findOne('transactions', t => t.paymentReference === `${RUN}_dva_ref_badsig`), 'no ledger entry');
});

test('UI: dashboard renders the dedicated account when provisioned and keeps the manual fallback', () => {
  const src = fs.readFileSync(new URL('../src/components/ParentDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(src.includes('/payments/virtual-account'), 'dashboard fetches the dedicated account endpoint');
  assert.ok(src.includes('Your Personal Transfer Account'), 'provisioned panel heading exists');
  assert.ok(src.includes('virtualAccount.accountNumber'), 'provisioned panel renders the account number');
  assert.ok(src.includes('credited <strong>automatically</strong>'), 'provisioned panel carries the auto-credit copy');
  assert.ok(src.includes('transfers are never auto-credited without confirmation'), 'manual instructions remain as the unprovisioned fallback');
});
