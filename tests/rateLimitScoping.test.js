// Rate-limit scoping — auth limits are per ACCOUNT, not per IP alone.
//
// Why: Nigerian mobile ISPs use carrier-grade NAT (CGNAT), so thousands
// of real subscribers share one public IP. When the auth limiter was
// keyed on IP alone, one person's repeated failed logins / reset
// attempts burned the shared budget and locked every other user on
// that IP out of login (production, 2 Dec 2026 — Emmanuel's directive:
// "one users invalid credentials should not restrict other users").
//
// The fix, pinned here:
//   (a) exhausting account A's auth budget does not touch account B's
//       budget from the same IP;
//   (b) the per-account budget (10 / 15 min, shared across the auth
//       endpoints) still trips for the same account + IP, with a
//       message that names the account scope;
//   (c) requests with no usable email in the body fall back to an
//       IP-only key, are still limited, and never crash the limiter;
//   (d) the global per-IP ceiling is configured far above the old 150
//       (which sat below one ordinary user's polling load: notifications
//       every 5s = 180/15min/tab, chat every 3s = 300/15min), and the
//       per-IP auth backstop is configured at 300 — both asserted at
//       the config level rather than by firing hundreds of requests.
//
// All requests in this file come from 127.0.0.1, i.e. one "IP" — exactly
// the shared-IP situation under test. Failed logins for unknown accounts
// return 401 without any password hashing, so burning a budget is cheap.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'rate-limit-test-secret';
process.env.DB_ENCRYPTION_KEY = 'rate-limit-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.APP_URL;
delete process.env.CLIENT_ORIGIN;

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `rl${Date.now().toString(36)}`;
const EMAIL_A = `${RUN}_a@test.local`;
const EMAIL_B = `${RUN}_b@test.local`;
const EMAIL_C = `${RUN}_c@test.local`;

let server;
let base;

const post = async (url, body, rawBody) => {
  const res = await fetch(`${base}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawBody !== undefined ? rawBody : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
});

test('(b) per-account budget trips after 10 attempts for the same account + IP', async () => {
  for (let i = 1; i <= 10; i++) {
    const r = await post('/api/auth/login', { email: EMAIL_A, password: 'wrong-password' });
    assert.equal(r.status, 401, `attempt ${i} should reach the handler (401), got ${r.status}: ${r.text}`);
  }
  const tripped = await post('/api/auth/login', { email: EMAIL_A, password: 'wrong-password' });
  assert.equal(tripped.status, 429, `11th attempt should be rate-limited, got ${tripped.status}: ${tripped.text}`);
  assert.match(tripped.json.error, /for this account/i);
});

test('(a) exhausting account A does not consume account B budget from the same IP', async () => {
  // A different account from the same IP still reaches the handler.
  const loginB = await post('/api/auth/login', { email: EMAIL_B, password: 'wrong-password' });
  assert.equal(loginB.status, 401, `account B login should not be limited, got ${loginB.status}: ${loginB.text}`);

  const forgotB = await post('/api/auth/forgot-password', { email: EMAIL_B });
  assert.equal(forgotB.status, 200, `account B forgot-password should not be limited, got ${forgotB.status}: ${forgotB.text}`);

  // The budget is shared across auth endpoints: account A is still
  // limited on forgot-password too, not just on login.
  const forgotA = await post('/api/auth/forgot-password', { email: EMAIL_A });
  assert.equal(forgotA.status, 429, `account A should still be limited on another auth endpoint, got ${forgotA.status}: ${forgotA.text}`);

  // Keying is case-insensitive: the same account in upper case is the
  // same budget, not a fresh one.
  const upperA = await post('/api/auth/login', { email: EMAIL_A.toUpperCase(), password: 'wrong-password' });
  assert.equal(upperA.status, 429, `upper-cased account A should share the budget, got ${upperA.status}: ${upperA.text}`);
});

test('(c) no-email and malformed-email requests use the IP fallback, still limited, never crash the limiter', async () => {
  // Malformed emails on forgot-password: the limiter must not throw on
  // a non-string email; the handler's own validation answers 400.
  for (const bad of [12345, { x: 1 }, null]) {
    const r = await post('/api/auth/forgot-password', { email: bad });
    assert.equal(r.status, 400, `email=${JSON.stringify(bad)} should be a handler 400, got ${r.status}: ${r.text}`);
  }
  // No body at all: body-parser leaves an empty body; the key generator
  // must survive it and the handler answers 400.
  const noBody = await post('/api/auth/login', undefined, '');
  assert.equal(noBody.status, 400, `empty body should be a handler 400, got ${noBody.status}: ${noBody.text}`);

  // IP-fallback budget so far: 4 (3 malformed + 1 empty). Six more
  // no-email logins reach the fallback limit of 10...
  for (let i = 5; i <= 10; i++) {
    const r = await post('/api/auth/login', {});
    assert.equal(r.status, 400, `fallback attempt ${i} should reach the handler (400), got ${r.status}: ${r.text}`);
  }
  // ...and the 11th no-email request from this IP is limited.
  const tripped = await post('/api/auth/login', {});
  assert.equal(tripped.status, 429, `11th no-email attempt should be rate-limited, got ${tripped.status}: ${tripped.text}`);

  // The fallback trip does not leak into account-keyed budgets.
  const fresh = await post('/api/auth/login', { email: EMAIL_C, password: 'wrong-password' });
  assert.equal(fresh.status, 401, `fresh account should not be limited, got ${fresh.status}: ${fresh.text}`);
});

test('(d) limiter configuration: global ceiling and auth backstop are set with headroom', () => {
  const src = readSrc('server/server.js');

  const configMax = (blockStart) => {
    const start = src.indexOf(blockStart);
    assert.notEqual(start, -1, `${blockStart} not found in server.js`);
    const block = src.slice(start, src.indexOf('});', start));
    const m = block.match(/max:\s*(\d[\d_]*)/);
    assert.ok(m, `no max: found in the ${blockStart} block`);
    return parseInt(m[1].replace(/_/g, ''), 10);
  };

  // Global ceiling: 3,000 per 15 min — ~3x the ~1,000 requests a heavy
  // single user (multi-tab + chat polling) legitimately makes, and 20x
  // the old 150 that locked real users out mid-session.
  assert.equal(configMax('const globalRateLimiter'), 3000);
  // Per-IP auth backstop: 300 per 15 min across all accounts.
  assert.equal(configMax('const authIpBackstopLimiter'), 300);
  // Per-account auth budget stays at the original 10 per 15 min.
  assert.equal(configMax('const authRateLimiter'), 10);

  // The per-account limiter is actually keyed by the account key
  // generator, which lowercases the email and normalizes the IP.
  const authBlock = src.slice(src.indexOf('const authRateLimiter'), src.indexOf('});', src.indexOf('const authRateLimiter')));
  assert.match(authBlock, /keyGenerator:\s*authAccountKey/);
  const keyFn = src.slice(src.indexOf('const authAccountKey'), src.indexOf('const authRateLimiter'));
  assert.match(keyFn, /ipKeyGenerator\(req\.ip\)/);
  assert.match(keyFn, /toLowerCase\(\)/);
});
