// Admin user deletion tests.
//
// Contract under test (DELETE /api/admin/users/:uid, Admin only):
//   - Purpose: removing test accounts / erasure — the cascade removes the
//     user's OWN footprint (users, teachers, parents, students, wallets,
//     notifications, academy_progress) and reports real per-collection
//     counts.
//   - Guards refuse (4xx) whenever money or authority is attached:
//     admin accounts, the caller's own account, a wallet with balance or
//     escrow > 0, a session with money still in motion (Scheduled /
//     Pending Confirmation / Disputed / Completed-not-yet-released), and
//     a pending payout request.
//   - Other users' records are never touched.
//   - Unknown uid → 404; non-admin → 403; anonymous → 401.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['admin','delete','users','test','key'].join('-');
process.env.DB_ENCRYPTION_KEY = 'admin-delete-test-key';
delete process.env.GEMINI_API_KEY;
delete process.env.ZEPTOMAIL_API_KEY;
delete process.env.SMTP_PASS;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const RUN = `admindel_${Date.now()}`;
const ADMIN = `${RUN}_admin`;
const ADMIN2 = `${RUN}_admin2`;
const PARENT = `${RUN}_parent`;
const TEACHER = `${RUN}_teacher`;
const RICH_PARENT = `${RUN}_rich_parent`;
const BUSY_PARENT = `${RUN}_busy_parent`;
const PAYOUT_TEACHER = `${RUN}_payout_teacher`;
const OTHER_PARENT = `${RUN}_other_parent`;
const OTHER_TEACHER = `${RUN}_other_teacher`;

const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, process.env.JWT_SECRET);
const adminToken = tokenFor(ADMIN, 'Admin');

let server;
let base;
const del = async (uid, { token } = {}) => {
  const res = await fetch(`${base}/api/admin/users/${uid}`, {
    method: 'DELETE',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

before(async () => {
  await serverModule.ensureDb();

  // The acting admin and a second admin (deletion target that must refuse).
  await db.insert('users', { uid: ADMIN, role: 'Admin', email: `${ADMIN}@test.local`, displayName: 'Acting Admin' });
  await db.insert('users', { uid: ADMIN2, role: 'Admin', email: `${ADMIN2}@test.local`, displayName: 'Other Admin' });

  // Plain parent with a full footprint: parent profile, two children,
  // an empty wallet and a notification.
  await db.insert('users', { uid: PARENT, role: 'Parent', email: `${PARENT}@test.local`, displayName: 'Plain Parent' });
  await db.insert('parents', { uid: PARENT, name: 'Plain Parent', email: `${PARENT}@test.local` });
  await db.insert('students', { id: `${RUN}_student1`, parentUid: PARENT, name: 'Kid One' });
  await db.insert('students', { id: `${RUN}_student2`, parentUid: PARENT, name: 'Kid Two' });
  await db.insert('wallets', { uid: PARENT, balance: 0, escrow: 0 });
  await db.insert('notifications', { id: `${RUN}_notif_parent`, userId: PARENT, type: 'system', title: 'Hi', body: 'Hello' });

  // Teacher with a full footprint: teacher profile, empty wallet,
  // a notification and two Academy progress rows.
  await db.insert('users', { uid: TEACHER, role: 'Teacher', email: `${TEACHER}@test.local`, displayName: 'Plain Teacher' });
  await db.insert('teachers', { uid: TEACHER, name: 'Plain Teacher', status: 'verified', verified: true });
  await db.insert('wallets', { uid: TEACHER, balance: 0, escrow: 0 });
  await db.insert('notifications', { id: `${RUN}_notif_teacher`, userId: TEACHER, type: 'system', title: 'Hi', body: 'Hello' });
  await db.insert('academy_progress', { id: `${RUN}_prog1`, userId: TEACHER, moduleId: 'mod1', status: 'Completed' });
  await db.insert('academy_progress', { id: `${RUN}_prog2`, userId: TEACHER, moduleId: 'mod2', status: 'Completed' });

  // Parent whose wallet still holds money.
  await db.insert('users', { uid: RICH_PARENT, role: 'Parent', email: `${RICH_PARENT}@test.local`, displayName: 'Rich Parent' });
  await db.insert('wallets', { uid: RICH_PARENT, balance: 50000, escrow: 0 });

  // Parent with a session whose escrow is still in motion.
  await db.insert('users', { uid: BUSY_PARENT, role: 'Parent', email: `${BUSY_PARENT}@test.local`, displayName: 'Busy Parent' });
  await db.insert('wallets', { uid: BUSY_PARENT, balance: 0, escrow: 0 });
  await db.insert('sessions', { id: `${RUN}_session_busy`, parentId: BUSY_PARENT, teacherId: OTHER_TEACHER, cost: 100000, status: 'Pending Confirmation' });

  // Teacher with a payout still pending.
  await db.insert('users', { uid: PAYOUT_TEACHER, role: 'Teacher', email: `${PAYOUT_TEACHER}@test.local`, displayName: 'Payout Teacher' });
  await db.insert('teachers', { uid: PAYOUT_TEACHER, name: 'Payout Teacher', status: 'verified', verified: true });
  await db.insert('wallets', { uid: PAYOUT_TEACHER, balance: 0, escrow: 0 });
  await db.insert('payout_requests', { id: `${RUN}_payout1`, teacherId: PAYOUT_TEACHER, amount: 100000, status: 'pending' });

  // Unrelated users whose records must survive every deletion above.
  await db.insert('users', { uid: OTHER_PARENT, role: 'Parent', email: `${OTHER_PARENT}@test.local`, displayName: 'Other Parent' });
  await db.insert('students', { id: `${RUN}_student_other`, parentUid: OTHER_PARENT, name: 'Other Kid' });
  await db.insert('sessions', { id: `${RUN}_session_done`, parentId: OTHER_PARENT, teacherId: OTHER_TEACHER, cost: 100000, status: 'Completed', escrowReleased: true });

  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((r) => server.close(r));
});

test('endpoint: anonymous callers get 401 and non-admins get 403', async () => {
  const anon = await del(PARENT);
  assert.equal(anon.status, 401, anon.text);

  const asParent = await del(PARENT, { token: tokenFor(PARENT, 'Parent') });
  assert.equal(asParent.status, 403, asParent.text);

  const asTeacher = await del(PARENT, { token: tokenFor(TEACHER, 'Teacher') });
  assert.equal(asTeacher.status, 403, asTeacher.text);
});

test('endpoint: unknown uid returns 404', async () => {
  const r = await del(`${RUN}_does_not_exist`, { token: adminToken });
  assert.equal(r.status, 404, r.text);
  assert.match(r.json.error, /not found/i);
});

test('endpoint: an admin cannot delete their own account', async () => {
  const r = await del(ADMIN, { token: adminToken });
  assert.equal(r.status, 400, r.text);
  assert.match(r.json.error, /your own/i);
  assert.ok(db.findOne('users', u => u.uid === ADMIN), 'admin record must survive');
});

test('endpoint: admin accounts cannot be deleted', async () => {
  const r = await del(ADMIN2, { token: adminToken });
  assert.equal(r.status, 403, r.text);
  assert.match(r.json.error, /admin accounts cannot be deleted/i);
  assert.ok(db.findOne('users', u => u.uid === ADMIN2), 'admin record must survive');
});

test('endpoint: a wallet with a balance refuses deletion', async () => {
  const r = await del(RICH_PARENT, { token: adminToken });
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.error, /wallet funds/i);
  assert.ok(db.findOne('users', u => u.uid === RICH_PARENT), 'user must survive a refused deletion');
});

test('endpoint: a session with money in motion refuses deletion', async () => {
  const r = await del(BUSY_PARENT, { token: adminToken });
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.error, /money still in motion/i);
  assert.ok(db.findOne('users', u => u.uid === BUSY_PARENT), 'user must survive a refused deletion');
});

test('endpoint: a pending payout refuses deletion', async () => {
  const r = await del(PAYOUT_TEACHER, { token: adminToken });
  assert.equal(r.status, 409, r.text);
  assert.match(r.json.error, /payout request still pending/i);
  assert.ok(db.findOne('users', u => u.uid === PAYOUT_TEACHER), 'user must survive a refused deletion');
});

test('endpoint: deleting a plain parent cascades with exact counts', async () => {
  const r = await del(PARENT, { token: adminToken });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.deleted, true);
  assert.equal(r.json.uid, PARENT);
  assert.deepEqual(r.json.removed, {
    users: 1, teachers: 0, parents: 1, students: 2, wallets: 1, notifications: 1, academy_progress: 0,
  });

  assert.equal(db.findOne('users', u => u.uid === PARENT), null);
  assert.equal(db.findOne('parents', p => p.uid === PARENT), null);
  assert.equal(db.find('students', s => s.parentUid === PARENT).length, 0);
  assert.equal(db.findOne('wallets', w => w.uid === PARENT), null);
  assert.equal(db.find('notifications', n => n.userId === PARENT).length, 0);
});

test('endpoint: deleting a teacher removes the teacher record and footprint', async () => {
  const r = await del(TEACHER, { token: adminToken });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.removed, {
    users: 1, teachers: 1, parents: 0, students: 0, wallets: 1, notifications: 1, academy_progress: 2,
  });
  assert.equal(db.findOne('teachers', t => t.uid === TEACHER), null);
  assert.equal(db.findOne('users', u => u.uid === TEACHER), null);
});

test('endpoint: other users and their history are untouched', async () => {
  assert.ok(db.findOne('users', u => u.uid === OTHER_PARENT), 'unrelated user must survive');
  assert.ok(db.findOne('students', s => s.id === `${RUN}_student_other`), 'unrelated student must survive');
  const done = db.findOne('sessions', s => s.id === `${RUN}_session_done`);
  assert.ok(done, 'a completed session belonging to another parent must survive');
  assert.ok(db.findOne('sessions', s => s.id === `${RUN}_session_busy`), 'the refused user\u2019s session must survive');
});
