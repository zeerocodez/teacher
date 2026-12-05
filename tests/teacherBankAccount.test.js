// Build 4 — teacher payout bank account at onboarding + dashboard:
//   - the account name is verified LIVE via Paystack /bank/resolve before
//     anything is saved; the stored name is always the bank's resolved
//     name, never a client-supplied one;
//   - a failed resolution saves nothing and answers honestly;
//   - clients only ever see the masked view (bank + last four + name) —
//     the full account number appears in NO response (settings, dashboard
//     payload, onboard response, public directory);
//   - payout requests use the stored account automatically: a teacher
//     with no account on file is refused BEFORE any wallet deduction,
//     and bank details typed into a payout request are ignored;
//   - the admin payout path (per-request details for the admin's own
//     commission withdrawals) is unchanged;
//   - onboarding accepts optional bankDetails: verified ones are stored
//     with the application; unverifiable ones fail the submit before
//     any record is written; omitting them keeps the account on record.
//
// Boots the real Express app (autoBankTransfer harness pattern); Paystack
// is stubbed at global fetch with a LIVE-looking key so the real resolve
// path runs; unit tests cover the lib's guard modes with injected env.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'teacher-bank-account-test-secret';
process.env.DB_ENCRYPTION_KEY = 'teacher-bank-account-test-key';
process.env.CRON_SECRET = 'teacher-bank-account-cron-secret';
process.env.PAYSTACK_SECRET_KEY = 'sk_live_bank_account_test_key';

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;
const lib = await import('../server/lib/teacherBankAccount.js');

const SECRET = process.env.JWT_SECRET;
const RUN = `bank${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const ACCT = '0123456789';
const BANK_CODE = '058';
const RESOLVED_NAME = 'Adaeze Bank Holder';

// ── Paystack stub ─────────────────────────────────────────────────────────
const realFetch = globalThis.fetch;
let resolveMode = 'success'; // 'success' | 'fail'
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.paystack.co/')) {
    if (u.includes('/bank/resolve')) {
      if (resolveMode === 'fail') {
        return new Response(JSON.stringify({ status: false, message: 'Could not resolve account name' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({ status: true, message: 'Account resolved', data: { account_number: ACCT, account_name: RESOLVED_NAME, bank_id: 9 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/bank?')) {
      return new Response(JSON.stringify({ status: true, data: [{ name: 'Guaranty Trust Bank', code: '058' }, { name: 'Zenith Bank', code: '057' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({ status: false, message: 'Not stubbed' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }
  return realFetch(url, options);
};

// ── HTTP helpers ──────────────────────────────────────────────────────────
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

const TEACHER = `${RUN}_teacher`;
const TEACHER_NO_ACCT = `${RUN}_teacher_noacct`;
const ADMIN = `${RUN}_admin`;
const PARENT_OK = `${RUN}_parent_ok`;
const PARENT_FAIL = `${RUN}_parent_fail`;
const teacherOf = (uid) => db.findOne('teachers', t => t.uid === uid);
const walletOf = (uid) => db.findOne('wallets', w => w.uid === uid);

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  // Fixture completion (5 Dec 2026 verification redesign): the public
  // pool features only teachers whose staged application is complete,
  // and the public-directory test below reads this teacher's public
  // profile — so both seeded teachers carry every application field.
  const applicationFields = (subject, basis) => ({
    whatsapp: '+2348000000000',
    cities: ['Lagos'], lessonModes: ['online'],
    photoStandardMet: true,
    qualification: 'B.Ed', qualificationInstitution: 'University of Lagos',
    subjectQualifications: { [subject]: basis },
    availability: { Monday: ['9:00 AM'] },
    interviewAnswer: 'One of my students arrived convinced the subject was beyond her. I started each lesson with a question she could answer, then built carefully from there until she was volunteering answers in front of the class. That is the patience and structure I bring to every struggling student I teach.',
    examBodies: ['WAEC'],
    introVideoYoutubeUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  });

  await db.insert('users', { uid: TEACHER, email: `${TEACHER}@test.local`, displayName: 'Bank Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', {
    uid: TEACHER, id: TEACHER, name: 'Bank Teacher', username: `${RUN}-teacher`,
    location: 'Lagos, Nigeria', rate: 400000, subjects: ['Mathematics'], curricula: ['WAEC'],
    languages: ['English'], bio: 'A thorough mathematics teacher for WAEC candidates.',
    status: 'verified', verified: true, yearsExperience: 7,
    ...applicationFields('Mathematics', 'B.Ed in Mathematics, seven years teaching it'),
  });
  await db.insert('wallets', { uid: TEACHER, balance: 100000, escrow: 0 });

  await db.insert('users', { uid: TEACHER_NO_ACCT, email: `${TEACHER_NO_ACCT}@test.local`, displayName: 'No Account Teacher', role: 'Teacher', status: 'active' });
  await db.insert('teachers', {
    uid: TEACHER_NO_ACCT, id: TEACHER_NO_ACCT, name: 'No Account Teacher', username: `${RUN}-noacct`,
    location: 'Lagos, Nigeria', rate: 400000, subjects: ['English'], curricula: ['WAEC'],
    languages: ['English'], bio: 'An English teacher with no payout account yet.',
    status: 'verified', verified: true, yearsExperience: 7,
    ...applicationFields('English', 'B.Ed in English, seven years teaching it'),
  });
  await db.insert('wallets', { uid: TEACHER_NO_ACCT, balance: 50000, escrow: 0 });

  await db.insert('users', { uid: ADMIN, email: `${ADMIN}@test.local`, displayName: 'Admin User', role: 'Admin', status: 'active' });
  await db.insert('wallets', { uid: ADMIN, balance: 200000, escrow: 0 });

  for (const p of [PARENT_OK, PARENT_FAIL]) {
    await db.insert('users', { uid: p, email: `${p}@test.local`, displayName: 'Aspiring Tutor', role: 'Parent', status: 'active' });
  }
});

after(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise(r => server.close(r));
});

// ── Lib unit tests ────────────────────────────────────────────────────────

test('lib: input validation requires a 10-digit number and a bank code', () => {
  assert.equal(lib.validateBankAccountInput({ accountNumber: ACCT, bankCode: BANK_CODE }), null);
  assert.match(lib.validateBankAccountInput({ accountNumber: '012345678', bankCode: BANK_CODE }), /10-digit/);
  assert.match(lib.validateBankAccountInput({ accountNumber: ACCT, bankCode: '' }), /bank/i);
  assert.match(lib.validateBankAccountInput({}), /10-digit/);
});

test('lib: masked view exposes bank + last four + name, never the full number', () => {
  const teacher = { bankDetails: { accountNumber: ACCT, bankCode: BANK_CODE, bankName: 'GTBank', accountName: RESOLVED_NAME, verifiedAt: '2026-12-03T00:00:00.000Z' } };
  const view = lib.bankAccountView(teacher);
  assert.equal(view.last4, '6789');
  assert.equal(view.accountNumberMasked, '••••••6789');
  assert.equal(view.accountName, RESOLVED_NAME);
  assert.ok(!JSON.stringify(view).includes(ACCT), 'masked view must not contain the full account number');
  assert.equal(lib.bankAccountView({}), null);
  assert.equal(lib.bankAccountView({ bankDetails: { accountNumber: ACCT, bankCode: BANK_CODE } }), null, 'incomplete details count as no account');
});

test('lib: verifyAndBuildBankDetails stores the RESOLVED name, not any client-supplied one', async () => {
  const client = { resolveAccount: async () => ({ accountName: RESOLVED_NAME }) };
  const built = await lib.verifyAndBuildBankDetails(client, { accountNumber: ACCT, bankCode: BANK_CODE, bankName: 'Wrong Bank Name' });
  assert.equal(built.accountName, RESOLVED_NAME);
  assert.equal(built.accountNumber, ACCT);
  assert.ok(built.verifiedAt);
});

test('lib: verifyAndBuildBankDetails throws (saving nothing) when resolution fails', async () => {
  const client = { resolveAccount: async () => { const e = new Error('nope'); e.code = lib.BANK_ERROR_CODES.RESOLUTION_FAILED; throw e; } };
  await assert.rejects(() => lib.verifyAndBuildBankDetails(client, { accountNumber: ACCT, bankCode: BANK_CODE }), /nope/);
});

test('lib: production + test key BLOCKS resolution; non-production simulates; missing key is a config error', async () => {
  const prodClient = lib.createBankAccountClient({ PAYSTACK_SECRET_KEY: 'sk_test_abc', NODE_ENV: 'production' }, realFetch);
  await assert.rejects(() => prodClient.resolveAccount({ accountNumber: ACCT, bankCode: BANK_CODE }), (err) => err.code === lib.BANK_ERROR_CODES.BLOCKED_IN_PRODUCTION);

  const devClient = lib.createBankAccountClient({ PAYSTACK_SECRET_KEY: 'sk_test_abc', NODE_ENV: 'test' }, realFetch);
  assert.equal(devClient.simulated, true);
  const sim = await devClient.resolveAccount({ accountNumber: ACCT, bankCode: BANK_CODE });
  assert.ok(sim.accountName.length > 0);

  const noKeyClient = lib.createBankAccountClient({ NODE_ENV: 'test' }, realFetch);
  await assert.rejects(() => noKeyClient.resolveAccount({ accountNumber: ACCT, bankCode: BANK_CODE }), (err) => err.code === lib.BANK_ERROR_CODES.NOT_CONFIGURED);
});

// ── API: resolve + save ───────────────────────────────────────────────────

test('api: bank list comes from Paystack via the endpoint', async () => {
  const res = await api('GET', '/api/teachers/banks', { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(res.status, 200, res.text);
  assert.ok(res.json.banks.some(b => b.code === '058'));
});

test('api: no account on file reads as an honest empty view', async () => {
  const res = await api('GET', '/api/teachers/bank-account', { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.hasBankAccount, false);
  assert.equal(res.json.bankAccount, null);
});

test('api: resolve returns the bank-held name and saves NOTHING', async () => {
  resolveMode = 'success';
  const res = await api('POST', '/api/teachers/bank-account/resolve', { token: tokenFor(TEACHER, 'Teacher'), body: { accountNumber: ACCT, bankCode: BANK_CODE } });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.accountName, RESOLVED_NAME);
  assert.ok(!res.text.includes(ACCT), 'resolve response must not echo the full account number');
  assert.equal(lib.getStoredBankDetails(teacherOf(TEACHER)), null, 'resolve must not persist anything');
});

test('api: a failed resolution answers honestly and saves nothing', async () => {
  resolveMode = 'fail';
  const res = await api('POST', '/api/teachers/bank-account/resolve', { token: tokenFor(TEACHER, 'Teacher'), body: { accountNumber: ACCT, bankCode: BANK_CODE } });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /resolve|verify/i);
  assert.equal(lib.getStoredBankDetails(teacherOf(TEACHER)), null);
  resolveMode = 'success';
});

test('api: save stores the server-resolved name (client-sent name ignored) and answers masked', async () => {
  const res = await api('POST', '/api/teachers/bank-account', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { accountNumber: ACCT, bankCode: BANK_CODE, bankName: 'Guaranty Trust Bank', accountName: 'Forged Client Name' },
  });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.hasBankAccount, true);
  assert.equal(res.json.bankAccount.accountName, RESOLVED_NAME);
  assert.equal(res.json.bankAccount.last4, '6789');
  assert.ok(!res.text.includes(ACCT), 'save response must not contain the full account number');

  const stored = lib.getStoredBankDetails(teacherOf(TEACHER));
  assert.equal(stored.accountName, RESOLVED_NAME, 'stored name is the bank-resolved name, not the client-sent one');
  assert.equal(stored.accountNumber, ACCT);
  assert.ok(stored.verifiedAt);
});

test('api: a failed save stores nothing (previous state untouched)', async () => {
  resolveMode = 'fail';
  const res = await api('POST', '/api/teachers/bank-account', {
    token: tokenFor(TEACHER_NO_ACCT, 'Teacher'),
    body: { accountNumber: ACCT, bankCode: BANK_CODE },
  });
  assert.equal(res.status, 400, res.text);
  assert.equal(lib.getStoredBankDetails(teacherOf(TEACHER_NO_ACCT)), null, 'failed verification must leave no account behind');
  resolveMode = 'success';
});

test('api: dashboard payload carries only the masked view', async () => {
  const res = await api('GET', `/api/teachers/dashboard/${TEACHER}`, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(res.status, 200, res.text);
  assert.equal(res.json.teacher.bankAccount.accountName, RESOLVED_NAME);
  assert.equal(res.json.teacher.bankAccount.accountNumberMasked, '••••••6789');
  assert.equal(res.json.teacher.bankDetails, undefined, 'raw bankDetails must be stripped from the dashboard payload');
  assert.ok(!res.text.includes(ACCT), 'dashboard payload must not contain the full account number');
});

test('api: the public directory never leaks the account number', async () => {
  const res = await api('GET', '/api/teachers');
  assert.equal(res.status, 200, res.text);
  assert.ok(!res.text.includes(ACCT), 'public teacher list must not contain a payout account number');
  const byName = await api('GET', `/api/teachers/by-username/${RUN}-teacher`);
  assert.equal(byName.status, 200, byName.text);
  assert.ok(!byName.text.includes(ACCT), 'public profile must not contain a payout account number');
});

// ── API: payout requests ──────────────────────────────────────────────────

test('api: payout without an account on file is refused BEFORE any deduction', async () => {
  const before = walletOf(TEACHER_NO_ACCT).balance;
  const res = await api('POST', '/api/payout/request', { token: tokenFor(TEACHER_NO_ACCT, 'Teacher'), body: { amount: 10000 } });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /bank account/i);
  assert.equal(walletOf(TEACHER_NO_ACCT).balance, before, 'wallet must not be deducted when the payout is refused');
  const rows = db.find('payout_requests', p => p.teacherId === TEACHER_NO_ACCT);
  assert.equal(rows.length, 0, 'no payout request row may be created');
});

test('api: payout uses the stored account — request-typed bank details are ignored', async () => {
  const res = await api('POST', '/api/payout/request', {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { amount: 10000, payoutMethod: 'Wise Bank Direct', bankDetails: { accountNumber: '9999999999', accountName: 'Forged', bankCode: '057', bankName: 'Zenith Bank' } },
  });
  assert.equal(res.status, 200, res.text);
  const rows = db.find('payout_requests', p => p.teacherId === TEACHER);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].payoutMethod, 'Paystack Bank Account');
  assert.equal(rows[0].bankDetails.accountNumber, ACCT, 'the payout must target the verified account on file');
  assert.equal(rows[0].bankDetails.accountName, RESOLVED_NAME);
  assert.equal(walletOf(TEACHER).balance, 90000, 'wallet deducted exactly once by the requested amount');
});

test('api: admin payout requests keep the historical per-request details', async () => {
  const res = await api('POST', '/api/payout/request', {
    token: tokenFor(ADMIN, 'Admin'),
    body: { amount: 5000, payoutMethod: 'Paystack Bank Account', bankDetails: { accountNumber: '5555555555', accountName: 'Admin Name', bankCode: '044', bankName: 'Access Bank' } },
  });
  assert.equal(res.status, 200, res.text);
  const rows = db.find('payout_requests', p => p.teacherId === ADMIN);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].bankDetails.accountNumber, '5555555555', 'admin flow is unchanged: client-supplied details stand');
});

// ── API: onboarding ───────────────────────────────────────────────────────

const onboardBody = (uid, extra = {}) => ({
  uid,
  name: 'Aspiring Tutor',
  bio: 'I teach mathematics to secondary school students preparing for WAEC and JAMB.',
  subjects: ['Mathematics'],
  curricula: ['WAEC'],
  languages: ['English'],
  rate: 400000,
  timezone: 'Africa/Lagos',
  availability: { Monday: ['9:00 AM'] },
  yearsExperience: 6, // compulsory at onboarding since item 10 (4 Dec 2026)
  ...extra,
});

test('api: onboarding with verified bank details stores them with the application', async () => {
  resolveMode = 'success';
  const res = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(PARENT_OK, 'Parent'),
    body: onboardBody(PARENT_OK, { bankDetails: { accountNumber: ACCT, bankCode: BANK_CODE, bankName: 'Guaranty Trust Bank', accountName: 'Forged Client Name' } }),
  });
  assert.equal(res.status, 200, res.text);
  assert.ok(!res.text.includes(ACCT), 'onboard response must not contain the full account number');
  const stored = lib.getStoredBankDetails(teacherOf(PARENT_OK));
  assert.ok(stored, 'verified bank details are stored by onboarding');
  assert.equal(stored.accountName, RESOLVED_NAME);
  assert.equal(res.json.bankAccount.accountName, RESOLVED_NAME, 'onboard response carries the masked view');
});

test('api: onboarding with UNVERIFIABLE bank details fails before writing anything', async () => {
  resolveMode = 'fail';
  const res = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(PARENT_FAIL, 'Parent'),
    body: onboardBody(PARENT_FAIL, { bankDetails: { accountNumber: ACCT, bankCode: BANK_CODE } }),
  });
  assert.equal(res.status, 400, res.text);
  assert.match(res.json.error, /could not resolve|verif/i);
  assert.equal(teacherOf(PARENT_FAIL), null, 'no teacher record may be created when bank verification fails');
  resolveMode = 'success';
});

test('api: re-onboarding without bank details keeps the account already on file', async () => {
  const res = await api('POST', '/api/teachers/onboard', {
    token: tokenFor(PARENT_OK, 'Parent'),
    body: onboardBody(PARENT_OK),
  });
  assert.equal(res.status, 200, res.text);
  const stored = lib.getStoredBankDetails(teacherOf(PARENT_OK));
  assert.ok(stored, 'the verified account survives a re-onboard that omits bank details');
  assert.equal(stored.accountNumber, ACCT);
});
