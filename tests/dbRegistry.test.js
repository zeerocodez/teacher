import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Importing db.js has startup side effects (data dir, key warning) but no
// network access; it exports the registry we assert against.
const { collections, assertCollectionRegistered } = await import('../server/db.js');

test('all previously-missing collections are registered (P0-4)', () => {
  for (const name of ['messages', 'notifications', 'waitlist', 'payout_requests', 'academy_forum', 'communication_books']) {
    assert.ok(collections.includes(name), `${name} must be registered`);
    assert.equal(assertCollectionRegistered(name), true);
  }
});

test('every collection used in server code is registered', () => {
  const files = [
    'server/server.js', 'server/db.js', 'server/routes/payments.js', 'server/routes/b2b.js',
    'server/services/email.js', 'server/services/whatsapp.js',
  ];
  const used = new Set();
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of src.matchAll(/db\.(?:find|findOne|insert|update|delete)\(\s*'([a-z_]+)'/g)) used.add(m[1]);
    for (const m of src.matchAll(/readCollection\(\s*'([a-z_]+)'/g)) used.add(m[1]);
  }
  assert.ok(used.size > 10, `expected many collections in use, found ${used.size}`);
  for (const name of used) {
    assert.ok(collections.includes(name), `collection '${name}' is used in code but NOT registered in db.js`);
  }
});

test('assertCollectionRegistered throws for unknown collections', () => {
  assert.throws(() => assertCollectionRegistered('definitely_not_a_collection'), /not registered/);
});
