// Payout amount field — naira in, minor units to the API (Emmanuel,
// 5 Dec 2026, elevated to a standalone money-UX fix: "MINOR UNITS —
// it wants kobo, not naira fix this to accept proper payout").
//
// The teacher payout form labelled its amount field "Request Amount
// (Minor Units)" and sent the typed number to the API as kobo:
// typing 178.50 requested ₦1.78, and a live request was mangled to
// ₦3.54 instead of ₦178.50. The field now accepts NAIRA like a
// normal money input (₦ prefix, decimals allowed, the naira amount
// it will request displayed) and converts to minor units internally
// via utils/moneyInput.js. The API contract is unchanged (minor
// units) — these tests pin the crossing point end to end: the exact
// amount the form sends for a typed "178.50" lands on the payout
// request as ₦178.50, and "200" lands as ₦200.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['payoutnaira', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'payoutnaira-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.PAYSTACK_SECRET_KEY;

const { nairaInputToMinor } = await import('../src/utils/moneyInput.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const dash = fs.readFileSync(path.join(ROOT, 'src/components/TeacherDashboard.jsx'), 'utf8');

const SECRET = process.env.JWT_SECRET;
const RUN = `pn${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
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

const TEACHER = `${RUN}_teacher`;
const teacherToken = tokenFor(TEACHER, 'Teacher');

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Naira Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', {
    uid: TEACHER, id: TEACHER, name: 'Naira Teacher', username: `${RUN}-teacher`,
    status: 'verified', verified: true,
    bankDetails: { accountNumber: '0123456789', bankCode: '058', bankName: 'Guaranty Trust Bank', accountName: 'Naira Teacher', verifiedAt: '2026-12-05T00:00:00.000Z' },
  });
  await db.insert('wallets', { uid: TEACHER, balance: 50000, escrow: 0 }); // ₦500.00 settled
});

after(() => { if (server) server.close(); });

// ── The converter ─────────────────────────────────────────────────────
test('converter: "178.50" becomes 17850 minor units (₦178.50)', () => {
  assert.equal(nairaInputToMinor('178.50'), 17850);
});

test('converter: a whole-naira entry "200" becomes 20000 minor units (₦200)', () => {
  assert.equal(nairaInputToMinor('200'), 20000);
});

test('converter: kobo precision and grouped input survive; unusable input is null', () => {
  assert.equal(nairaInputToMinor('0.01'), 1);
  assert.equal(nairaInputToMinor('1,250.75'), 125075);
  assert.equal(nairaInputToMinor(''), null);
  assert.equal(nairaInputToMinor('   '), null);
  assert.equal(nairaInputToMinor('abc'), null);
  assert.equal(nairaInputToMinor('0'), null);
  assert.equal(nairaInputToMinor('-50'), null);
  assert.equal(nairaInputToMinor(null), null);
  assert.equal(nairaInputToMinor(undefined), null);
});

// ── The form wiring ───────────────────────────────────────────────────
test('form: the field is labelled in naira, never "Minor Units"', () => {
  assert.ok(dash.includes('Request Amount (₦)'), 'the payout label must speak naira');
  assert.ok(!dash.includes('Request Amount (Minor Units)'), 'the developer-language label must be gone');
});

test('form: the input binds the naira text and is never parseInt-ed as minor units', () => {
  assert.match(dash, /value=\{payoutRequestNaira\}/);
  assert.ok(!/setPayoutRequestAmount\(parseInt/.test(dash), 'the old raw-minor-units binding must be gone');
  assert.ok(!dash.includes('payoutRequestAmount'), 'the minor-units state must be gone entirely');
});

test('form: the request body sends the converted minor amount, and the teacher sees the naira amount it will request', () => {
  assert.match(dash, /body: JSON\.stringify\(\{ amount: payoutAmountMinor \}\)/);
  assert.match(dash, /You will request/);
});

// ── The chain, over HTTP ──────────────────────────────────────────────
test('chain: entering 178.50 requests ₦178.50 (17850 minor) and deducts exactly that', async () => {
  const amount = nairaInputToMinor('178.50'); // what the form sends for a typed "178.50"
  const res = await api('POST', '/api/payout/request', { token: teacherToken, body: { amount } });
  assert.equal(res.status, 200, res.text);
  const rows = db.find('payout_requests', p => p.teacherId === TEACHER);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].amount, 17850, 'the payout request must carry ₦178.50 in minor units');
  assert.equal(db.findOne('wallets', w => w.uid === TEACHER).balance, 50000 - 17850);
});

test('chain: entering 200 requests ₦200 (20000 minor)', async () => {
  const amount = nairaInputToMinor('200');
  const res = await api('POST', '/api/payout/request', { token: teacherToken, body: { amount } });
  assert.equal(res.status, 200, res.text);
  const rows = db.find('payout_requests', p => p.teacherId === TEACHER);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].amount, 20000, 'the payout request must carry ₦200 in minor units');
  assert.equal(db.findOne('wallets', w => w.uid === TEACHER).balance, 50000 - 17850 - 20000);
});
