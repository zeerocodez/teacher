// Owner admin-role enforcement at boot.
//
// What existed: guaranteeInitialProfiles() only CREATED an admin record
// for an owner email when none existed — and the whole block sits behind
// the ALLOW_DEV_SEEDS gate, so in production it never ran at all. An
// owner email registered as a regular account (zeerocodes@gmail.com
// signed up as a Parent) therefore kept the wrong role forever, and
// fresh password login — which trusts the stored server role — landed
// the owner in the Parent portal instead of the admin dashboard.
//
// The fix, exercised here through the REAL boot path (ensureDb ->
// connectDb -> guaranteeInitialProfiles) against a fake Firestore:
//  (a) an existing Parent-role record with an owner email is promoted
//      to Admin at boot, with credentials and other fields untouched;
//  (b) non-owner records are untouched;
//  (c) duplicate records for the same owner email (including a
//      case-variant) are ALL promoted — login matches by email, so any
//      unpromoted duplicate could win the match;
//  (d) enforcement runs with ALLOW_DEV_SEEDS unset (the production
//      posture): the promotions below happen even though the seeds
//      gate is closed, and no accounts are created.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'admin-role-enforcement-test-secret';
process.env.DB_ENCRYPTION_KEY = 'admin-role-enforcement-test-key';
// Long background cycles so heal/refresh never interferes mid-assertion.
process.env.DB_HEAL_INTERVAL_MS = '600000';
process.env.DB_REFRESH_INTERVAL_MS = '600000';
delete process.env.ALLOW_DEV_SEEDS;
delete process.env.ADMIN_BOOTSTRAP_EMAIL;
delete process.env.ADMIN_BOOTSTRAP_PASSWORD;
delete process.env.FIREBASE_PROJECT_ID;
delete process.env.FIREBASE_CLIENT_EMAIL;
delete process.env.FIREBASE_PRIVATE_KEY;
delete process.env.MONGODB_URI;
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

// ── Fake Firestore ─────────────────────────────────────────────────────────
// Same minimal shape as tests/dbConsistency.test.js: get() snapshots the
// store at call time; doc(id).set/delete mutate it (persistDocument*
// stand-ins); batch() covers the writeCollection path.
class FakeFirestore {
  constructor() {
    this.store = new Map();
  }

  putDoc(col, id, data) {
    if (!this.store.has(col)) this.store.set(col, new Map());
    this.store.get(col).set(id, { ...data });
  }

  collection(name) {
    const self = this;
    return {
      get: async () => {
        const docsAtCall = [...(self.store.get(name) || new Map()).entries()];
        return {
          forEach(cb) {
            for (const [id, data] of docsAtCall) cb({ id, data: () => ({ ...data }) });
          },
        };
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
// The production situation: the owner registered zeerocodes@gmail.com
// as a regular Parent account. Credentials are staged so the tests can
// prove enforcement never touches them.
fake.putDoc('users', 'u_owner_parent', {
  uid: 'u_owner_parent', email: 'zeerocodes@gmail.com', role: 'Parent',
  displayName: 'Emmanuel Effiong', status: 'active',
  salt: 'salt-must-survive', passwordHash: 'hash-must-survive',
});
// Duplicates for the same owner email — one of them a case variant with
// yet another wrong role. Login's findOne could match any of them.
fake.putDoc('users', 'u_owner_dup_case', {
  uid: 'u_owner_dup_case', email: 'Zeerocodes@Gmail.com', role: 'Teacher',
  displayName: 'Owner Duplicate (case variant)', status: 'active',
});
fake.putDoc('users', 'u_owner_dup_two', {
  uid: 'u_owner_dup_two', email: 'zeerocodes@gmail.com', role: 'Parent',
  displayName: 'Owner Duplicate Two', status: 'active',
});
// The other owner addresses: one stuck at Parent, one already Admin.
fake.putDoc('users', 'u_owner_edet', {
  uid: 'u_owner_edet', email: 'edeteffiong20002@gmail.com', role: 'Parent',
  displayName: 'Effiong Edet', status: 'active',
});
fake.putDoc('users', 'u_owner_admin', {
  uid: 'u_owner_admin', email: 'admin@eduvista.com', role: 'Admin',
  displayName: 'System Admin', status: 'active',
});
// morichcare@gmail.com was added to OWNER_ADMIN_EMAILS on 4 Dec 2026
// (Emmanuel's instruction) — staged here as a regular Parent account so
// its boot promotion is pinned like every other owner email.
fake.putDoc('users', 'u_owner_morichcare', {
  uid: 'u_owner_morichcare', email: 'morichcare@gmail.com', role: 'Parent',
  displayName: 'Morichcare', status: 'active',
});
// Non-owner accounts that must not be touched.
fake.putDoc('users', 'u_regular_parent', {
  uid: 'u_regular_parent', email: 'regular@parent.test', role: 'Parent',
  displayName: 'Regular Parent', status: 'active',
});
fake.putDoc('users', 'u_regular_teacher', {
  uid: 'u_regular_teacher', email: 'regular@teacher.test', role: 'Teacher',
  displayName: 'Regular Teacher', status: 'active',
});
const STAGED_USER_COUNT = 8; // 7 original + u_owner_morichcare (added 4 Dec 2026)

const dbModule = await import('../server/db.js');
const { db } = dbModule;
dbModule.__setFirestoreForTests(fake);
const serverModule = await import('../server/server.js');

before(async () => {
  // The real boot path: connectDb() loads the staged users, then
  // guaranteeInitialProfiles() runs — enforcement first, seeds gate after.
  await serverModule.ensureDb();
});

after(() => {
  dbModule.__stopDbBackgroundSync();
});

const byUid = (uid) => db.findOne('users', (u) => u.uid === uid);

test('(a) an existing Parent-role owner record is promoted to Admin at boot, credentials untouched', () => {
  const rec = byUid('u_owner_parent');
  assert.equal(rec.role, 'Admin', 'owner record registered as Parent must be promoted at boot');
  assert.equal(rec.salt, 'salt-must-survive', 'enforcement must never touch credentials');
  assert.equal(rec.passwordHash, 'hash-must-survive', 'enforcement must never touch credentials');
  assert.equal(rec.displayName, 'Emmanuel Effiong', 'enforcement touches the role only');
});

test('(b) non-owner records are untouched', () => {
  assert.equal(byUid('u_regular_parent').role, 'Parent');
  assert.equal(byUid('u_regular_teacher').role, 'Teacher');
});

test('(c) duplicate owner-email records are ALL promoted (including case variants)', () => {
  assert.equal(byUid('u_owner_dup_case').role, 'Admin', 'case-variant duplicate must be promoted');
  assert.equal(byUid('u_owner_dup_two').role, 'Admin', 'second duplicate must be promoted');
  const ownerRecords = db.find('users', (u) => (u.email || '').toLowerCase() === 'zeerocodes@gmail.com');
  assert.equal(ownerRecords.length, 3, 'all three staged zeerocodes records must still exist');
  assert.ok(ownerRecords.every((u) => u.role === 'Admin'), 'no unpromoted duplicate may remain for login to match');
});

test('(d) enforcement runs with ALLOW_DEV_SEEDS unset, and creates no accounts', () => {
  assert.equal(process.env.ALLOW_DEV_SEEDS, undefined, 'this suite runs in the production posture: seeds gate closed');
  // edeteffiong20002's promotion could only come from the pre-gate
  // enforcement — its legacy enforcement branch sits BELOW the gate,
  // which returned before reaching it.
  assert.equal(byUid('u_owner_edet').role, 'Admin', 'enforcement must run before the ALLOW_DEV_SEEDS gate');
  assert.equal(byUid('u_owner_admin').role, 'Admin', 'an already-Admin owner record stays Admin');
  assert.equal(db.find('users').length, STAGED_USER_COUNT, 'enforcement promotes existing records only — it creates nothing');
});

test('(e) morichcare@gmail.com (owner list, added 4 Dec 2026) is promoted at boot like the other owner emails', () => {
  const rec = byUid('u_owner_morichcare');
  assert.equal(rec.role, 'Admin', 'morichcare record registered as Parent must be promoted at boot');
  assert.equal(rec.displayName, 'Morichcare', 'enforcement touches the role only');
});
