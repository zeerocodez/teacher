// Exactly-once top-up notifications (Emmanuel, 5 Dec 2026, live):
// a parent's ₦203.05 top-up credited exactly once — the ledger
// dedupes on paymentReference — but the "Wallet Top-up Successful"
// notification arrived TWICE, because the webhook, the browser
// return path, the pending-topups sweeper and admin reconcile can
// all record the same charge and each created its own notification.
//
// The fix is notification-layer only: every top-up credit path now
// creates its success notification through insertNotificationOnce
// with dedupeKey = 'wallet_topup:<payment reference>'. These tests
// pin the helper's semantics (two simulated credit paths for one
// reference → one notification; a second reference → a second) and
// scan the three credit sites so no raw top-up insert can return.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { insertNotificationOnce, dedupeKeyFor } = await import('../server/lib/notificationDedupe.js');

// Minimal in-memory db with the findOne/insert surface the helper uses.
function fakeDb() {
  const rows = [];
  return {
    rows,
    findOne(col, pred) { return rows.find(r => pred(r)) || null; },
    async insert(col, doc) { const stored = { id: `id_${rows.length + 1}`, ...doc }; rows.push(stored); return stored; },
  };
}

const topupArgs = (userId, reference) => ({
  userId,
  type: 'wallet_topup',
  title: 'Wallet Top-up Successful',
  body: 'Successfully added funds to your wallet.',
  dedupeKey: dedupeKeyFor('wallet_topup', reference),
});

test('dedupeKeyFor keys on the payment reference, and refuses an empty one', () => {
  assert.equal(dedupeKeyFor('wallet_topup', 'T946527272948913'), 'wallet_topup:T946527272948913');
  assert.equal(dedupeKeyFor('wallet_topup', '  ref_2  '), 'wallet_topup:ref_2');
  assert.equal(dedupeKeyFor('wallet_topup', ''), null);
  assert.equal(dedupeKeyFor('wallet_topup', null), null);
  assert.equal(dedupeKeyFor('wallet_topup', undefined), null);
});

test('two credit paths for one reference create exactly one notification', async () => {
  const db = fakeDb();
  // Path 1: the browser return verifies and notifies.
  const first = await insertNotificationOnce(db, topupArgs('parent_1', 'REF_A'));
  // Path 2: the sweeper records the same charge and tries to notify.
  const second = await insertNotificationOnce(db, topupArgs('parent_1', 'REF_A'));
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.notification.id, first.notification.id);
  assert.equal(db.rows.length, 1);
  assert.equal(db.rows[0].dedupeKey, 'wallet_topup:REF_A', 'the reference is stored on the record');
});

test('a second reference earns a second notification; the same reference for another parent is separate', async () => {
  const db = fakeDb();
  await insertNotificationOnce(db, topupArgs('parent_1', 'REF_A'));
  const other = await insertNotificationOnce(db, topupArgs('parent_1', 'REF_B'));
  assert.equal(other.created, true);
  const otherParent = await insertNotificationOnce(db, topupArgs('parent_2', 'REF_A'));
  assert.equal(otherParent.created, true, 'dedupe is per user + reference, never global');
  assert.equal(db.rows.length, 3);
});

test('an unkeyed notification always creates (pre-existing behaviour preserved)', async () => {
  const db = fakeDb();
  const a = await insertNotificationOnce(db, { userId: 'u1', type: 'system', title: 'Hi', body: 'x' });
  const b = await insertNotificationOnce(db, { userId: 'u1', type: 'system', title: 'Hi', body: 'x' });
  assert.equal(a.created, true);
  assert.equal(b.created, true);
  assert.equal(db.rows.length, 2);
  assert.equal('dedupeKey' in db.rows[0], false);
});

test('all three top-up credit sites notify through the dedupe helper', () => {
  const payments = readSrc('server/routes/payments.js');
  const server = readSrc('server/server.js');
  const keyed = /insertNotificationOnce\(db, \{[\s\S]{0,400}?dedupeKey: dedupeKeyFor\('wallet_topup',/g;
  assert.equal((payments.match(keyed) || []).length, 2,
    'webhook/charge path + DVA path in routes/payments.js');
  assert.equal((server.match(keyed) || []).length, 1,
    'browser-return path in server.js');
});

test('no raw insert creates a Wallet Top-up Successful notification anymore', () => {
  for (const rel of ['server/routes/payments.js', 'server/server.js']) {
    const src = readSrc(rel);
    let idx = src.indexOf("db.insert('notifications'");
    while (idx !== -1) {
      const block = src.slice(idx, idx + 500);
      assert.equal(block.includes('Wallet Top-up Successful'), false,
        `${rel} must not raw-insert a top-up notification`);
      idx = src.indexOf("db.insert('notifications'", idx + 1);
    }
  }
});
