// Paystack available balance beside the payout queue — coverage
// (Emmanuel, 5 Dec 2026, live evidence 18:38).
//
// The first real payout approval (₦178.50) reached Paystack and was
// refused — "Your balance is not enough to fulfil this request" —
// because disbursement draws on the rail's AVAILABLE (settled)
// balance and the day's ₦203.05 top-up had not settled (Saturday;
// Paystack settles on business days). The admin console must show
// that balance beside the queue, honestly null when it cannot be
// read, and the queue's failed state must surface the rail's error
// (errorDetails — verified rendered below).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const SECRET = ['paystack', 'balance', 'test', 'key'].join('-');
process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = SECRET;
process.env.DB_ENCRYPTION_KEY = 'paystack-balance-test-key';
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY; // no live key in tests: the honest answer is null

class FakeFirestore {
  constructor() { this.store = new Map(); }
  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }
  collection(name) {
    const self = this;
    return {
      get: async () => {
        const docs = [...(self.store.get(name) || new Map()).entries()];
        return { forEach(cb) { for (const [id, data] of docs) cb({ id, data: () => ({ ...data }) }); } };
      },
      doc: (id) => ({
        set: async (doc) => { self.putDoc(name, id, doc); },
        delete: async () => { self.store.get(name)?.delete(id); },
      }),
    };
  }
  batch() {
    const ops = [];
    return {
      set: (ref, data) => ops.push(() => ref.set(data)),
      delete: (ref) => ops.push(() => ref.delete()),
      commit: async () => { for (const op of ops) await op(); },
    };
  }
}

const fake = new FakeFirestore();
const RUN = `pb${Date.now().toString(36)}`;
const ADMIN = `${RUN}_admin`;
const TEACHER = `${RUN}_teacher`;
fake.putDoc('users', ADMIN, { uid: ADMIN, email: `${ADMIN}@test.local`, role: 'Admin', displayName: 'Balance Admin', status: 'active' });
fake.putDoc('users', TEACHER, { uid: TEACHER, email: `${TEACHER}@test.local`, role: 'Teacher', displayName: 'Balance Teacher', status: 'active' });
fake.putDoc('platform_config', 'default', { id: 'default', commissionRate: 15 });

const dbModule = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const adminToken = jwt.sign({ uid: ADMIN, role: 'Admin', email: `${ADMIN}@test.local` }, SECRET, { expiresIn: '1h' });
const teacherToken = jwt.sign({ uid: TEACHER, role: 'Teacher', email: `${TEACHER}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
before(async () => {
  dbModule.__setFirestoreForTests(fake);
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  dbModule.__stopDbBackgroundSync();
  server?.close();
});

test('the balance endpoint answers an admin with an honest null when no live rail key is configured', async () => {
  const res = await fetch(`${base}/api/admin/paystack-balance`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.ok('availableBalanceMinor' in json);
  assert.equal(json.availableBalanceMinor, null, 'no live key → null, never a fabricated balance');
});

test('the balance endpoint is admin-only', async () => {
  const res = await fetch(`${base}/api/admin/paystack-balance`, { headers: { Authorization: `Bearer ${teacherToken}` } });
  assert.equal(res.status, 403);
});

test('the queue renders the balance beside it, with the two settlements kept apart in the copy', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  const queueAt = src.indexOf('Payout Queue Log');
  const balanceAt = src.indexOf('Paystack balance available for payouts');
  assert.ok(queueAt > -1 && balanceAt > queueAt, 'the balance renders inside the payout queue card');
  assert.ok(balanceAt < src.indexOf('Payout Queue Filters'), 'and above the queue filters/entries');
  assert.match(src, /settle into it on business days — separately from lesson money released to teacher wallets/);
  assert.match(src, /\/admin\/paystack-balance/);
});

test('the failed-payout sub-ledger surfaces the rail error (errorDetails)', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.match(src, /error: p\.errorDetails \|\| null/, 'the payouts mapping carries errorDetails through');
  assert.match(src, /\{p\.error\}/, 'and the failed sub-ledger renders it');
  assert.match(src, /Failed Transfers \(Action Required\)/);
});
