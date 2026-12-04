// Auth custom domain (4 Dec 2026, Emmanuel: "set it up") — Google sign-in
// loads Firebase's handler from the authDomain host; Emmanuel's Nigerian
// networks refuse/break edubridgez.firebaseapp.com (ERR_CONNECTION_REFUSED /
// ERR_QUIC_PROTOCOL_ERROR on Brave + Chrome, desktop + phone) while the
// endpoint is healthy from outside. The fix serves the handler from
// auth.eduvistar.com (Vercel edge) via host-scoped proxy rewrites, and the
// client config's authDomain default points at that host. These pins keep
// both halves from silently regressing:
//   - the /__/auth and /__/firebase rewrites exist, are scoped to the
//     auth.eduvistar.com host ONLY, proxy to the firebaseapp.com origin,
//     and run before the SPA fallback (a rewrite miss serves index.html
//     with a misleading 200 and sign-in dies quietly)
//   - no other rewrite is host-scoped, so eduvistar.com is unaffected
//   - src/firebase.js keeps auth.eduvistar.com as the authDomain default
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');

const vercel = JSON.parse(readRepo('vercel.json'));
const rewrites = vercel.rewrites;

const hostScoped = rewrites.filter(r => Array.isArray(r.has) && r.has.some(h => h.type === 'host'));

test('auth-domain: exactly two host-scoped rewrites, both for auth.eduvistar.com', () => {
  assert.equal(hostScoped.length, 2);
  for (const rule of hostScoped) {
    assert.deepEqual(rule.has, [{ type: 'host', value: 'auth.eduvistar.com' }]);
  }
});

test('auth-domain: /__/auth proxies to the firebaseapp.com auth handler path', () => {
  const rule = rewrites.find(r => r.source === '/__/auth/:path*');
  assert.ok(rule, 'missing /__/auth rewrite');
  assert.equal(rule.destination, 'https://edubridgez.firebaseapp.com/__/auth/:path*');
});

test('auth-domain: /__/firebase proxies to the firebaseapp.com firebase path', () => {
  const rule = rewrites.find(r => r.source === '/__/firebase/:path*');
  assert.ok(rule, 'missing /__/firebase rewrite');
  assert.equal(rule.destination, 'https://edubridgez.firebaseapp.com/__/firebase/:path*');
});

test('auth-domain: proxy rewrites run before the SPA fallback', () => {
  const fallbackIdx = rewrites.findIndex(r => r.source === '/(.*)');
  assert.ok(fallbackIdx > -1, 'SPA fallback missing');
  for (const source of ['/__/auth/:path*', '/__/firebase/:path*']) {
    const idx = rewrites.findIndex(r => r.source === source);
    assert.ok(idx > -1 && idx < fallbackIdx, `${source} must precede the SPA fallback`);
  }
});

test('auth-domain: client config defaults authDomain to auth.eduvistar.com', () => {
  const firebaseSrc = readRepo('src/firebase.js');
  assert.match(
    firebaseSrc,
    /authDomain:\s*import\.meta\.env\.VITE_FIREBASE_AUTH_DOMAIN\s*\|\|\s*"auth\.eduvistar\.com"/
  );
});

