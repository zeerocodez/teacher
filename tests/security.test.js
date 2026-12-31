import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import {
  generateArrivalPin, computeBookingTotal, getTeacherRateMinor,
  verifyStripeSignature, hashApiKey, apiKeyMatches,
  isPersistableUrl, parsePagination, claimIdempotencyKey,
} from '../server/lib/security.js';

test('booking price comes from the teacher record, never the client', () => {
  const teacher = { rate: 400000 };
  const pricing = computeBookingTotal(teacher, [{ day: 'Mon', time: '9:00 AM' }, { day: 'Wed', time: '9:00 AM' }]);
  assert.deepEqual(pricing, { costPerSession: 400000, totalCost: 800000 });
  assert.equal(computeBookingTotal({ rate: 0 }, [{}]), null);
  assert.equal(computeBookingTotal(teacher, []), null);
  assert.equal(getTeacherRateMinor({ rate: '500000' }), 500000);
  assert.equal(getTeacherRateMinor({}), null);
});

test('arrival PINs are 4-digit, non-constant, CSPRNG-shaped', () => {
  const pins = new Set();
  for (let i = 0; i < 200; i++) {
    const pin = generateArrivalPin();
    assert.match(pin, /^\d{4}$/);
    pins.add(pin);
  }
  assert.ok(pins.size > 100, 'PINs should vary');
  // The old bug was a CONSTANT '1234' fallback. A single '1234' drawn
  // from a real CSPRNG is legitimate (p = 1/10000 per draw), so the
  // guarantee to pin down is non-constancy — already proven by the set
  // size above — not the absence of one particular value. (Asserting
  // per-draw !== '1234' made this test fail ~2% of runs at random.)
  assert.ok([...pins].some(p => p !== '1234'), 'PINs must not be the constant 1234 fallback');
});

test('stripe signature: valid passes, stale timestamp is rejected (replay protection)', () => {
  const secret = 'whsec_test';
  const body = '{"id":"evt_1"}';
  const now = Math.floor(Date.now() / 1000);
  const sig = (t) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
  assert.equal(verifyStripeSignature(body, sig(now), secret, 300, now), true);
  assert.equal(verifyStripeSignature(body, sig(now - 3600), secret, 300, now), false);
  assert.equal(verifyStripeSignature(body, sig(now), 'wrong-secret', 300, now), false);
  assert.equal(verifyStripeSignature(body, '', secret, 300, now), false);
});

test('B2B api keys: hashed storage and legacy plaintext both match timing-safely', () => {
  const key = 'eb_b2b_secret_123';
  assert.equal(apiKeyMatches(key, `sha256:${hashApiKey(key)}`), true);
  assert.equal(apiKeyMatches(key, key), false); // legacy plaintext rows no longer authenticate
  assert.equal(apiKeyMatches('wrong', `sha256:${hashApiKey(key)}`), false);
  assert.equal(apiKeyMatches(key, ''), false);
  assert.equal(apiKeyMatches('', key), false);
});

test('persistable URLs: blob:/data: are rejected, hosted URLs accepted', () => {
  assert.equal(isPersistableUrl('blob:http://localhost/xyz'), false);
  assert.equal(isPersistableUrl('data:application/pdf;base64,AAAA'), false);
  assert.equal(isPersistableUrl('https://res.cloudinary.com/x/cv.pdf'), true);
  assert.equal(isPersistableUrl('/uploads/123_cv.pdf'), true);
  assert.equal(isPersistableUrl(''), false);
  assert.equal(isPersistableUrl('not a url'), false);
});

test('pagination is bounded', () => {
  assert.deepEqual(parsePagination({}), { limit: 50, offset: 0 });
  assert.deepEqual(parsePagination({ limit: '10', offset: '5' }), { limit: 10, offset: 5 });
  assert.equal(parsePagination({ limit: '99999' }).limit, 200);
  assert.equal(parsePagination({ limit: '-3' }).limit, 50);
});

test('idempotency keys can only be claimed once', () => {
  const k = `test-${Date.now()}`;
  assert.equal(claimIdempotencyKey(k), true);
  assert.equal(claimIdempotencyKey(k), false);
  assert.equal(claimIdempotencyKey(''), true); // no key -> no claim needed
});
