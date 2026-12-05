// ── Demo-data purge tool (5 Dec 2026, Emmanuel: "Remove all demo data") ──
// The seeded demo family (teacher_1 "Mr. Adebayo Okafor", parent_1
// "Ngozi Adeleke", student_1 "Tunde Okafor") and the guaranteed test
// accounts (teacher_test_pay, teacher_fresh) leave a footprint the
// guarded DELETE /api/admin/users/:uid cannot reach: SESSIONS and
// ASSIGNMENTS keyed by the demo uids survive the user deletion as
// orphans (and, until the Phase 6 ownership fix, demo sessions leaked
// into a real parent's dashboard through a shared first name).
//
// This tool is the audited broom for that footprint:
//   - buildDemoPurgeManifest(db) is a pure read: the exact inventory
//     (counts + ids) an admin sees on dry-run, split into categories,
//     with money-in-motion items separated as BLOCKED.
//   - applyDemoPurge(db, { adminUid }) deletes ONLY the sessions and
//     assignments in the manifest (the orphan footprint). User-side
//     records (users / teachers / parents / students / wallets /
//     notifications) are inventoried in the manifest but deleted
//     through the existing guarded user-delete endpoint, whose cascade
//     owns them. The purge is safe to run before or after those user
//     deletions and is idempotent (a second run finds nothing).
//   - Apply REFUSES outright while any targeted session has money in
//     motion (the same escrow vocabulary as the user-delete guard:
//     Scheduled / Pending Confirmation hold escrow, Completed without
//     escrowReleased is inside the release window, Disputed freezes
//     funds) — demo records never carry real money, so a blocked item
//     means the record is NOT what it appears to be and a human looks
//     first.
//   - Every apply writes an 'admin_audit' record carrying the full
//     manifest of what was removed.
//
// HARD EXCLUSIONS (never in the manifest, by construction):
//   - Emmanuel's own test family — parent solutionboxx1@gmail.com,
//     teacher manny2 (uid below), their child and the real ₦10
//     booking the money-loop reconciliation runs on;
//   - owner / bootstrap admin accounts (any user with role 'Admin',
//     plus the named owner emails);
//   - any record with real money in motion (blocked, never deleted).

import { SEED_TEACHERS } from '../../src/data/seedTeachers.js';

export const DEMO_FAMILY_UIDS = ['teacher_1', 'parent_1', 'student_1'];
export const TEST_ACCOUNT_UIDS = ['teacher_test_pay', 'teacher_fresh'];
export const DEMO_UIDS = [...DEMO_FAMILY_UIDS, ...TEST_ACCOUNT_UIDS];

const PROTECTED_EMAILS = new Set([
  'solutionboxx1@gmail.com', // Emmanuel's real test parent (Nuel Effiong)
  'zeerocodes@gmail.com',
  'edeteffiong20002@gmail.com',
  'morichcare@gmail.com',
  'admin@eduvista.com',
]);
const PROTECTED_UIDS = new Set([
  'user_1796374620179_c65f8964', // manny2 — the working test teacher
  'admin_1',
]);

const MONEY_IN_MOTION = (s) =>
  s.status === 'Scheduled' || s.status === 'Pending Confirmation' || s.status === 'Disputed'
  || (s.status === 'Completed' && !s.escrowReleased);

function protectedUidSet(db) {
  const uids = new Set(PROTECTED_UIDS);
  for (const u of db.find('users') || []) {
    if (!u) continue;
    if (u.role === 'Admin') uids.add(u.uid);
    if (u.email && PROTECTED_EMAILS.has(String(u.email).toLowerCase())) uids.add(u.uid);
  }
  // Everyone on the other side of a protected account's bookings is
  // protected too (the real parent across from manny2, and vice versa).
  for (const s of db.find('sessions') || []) {
    if (uids.has(s.teacherId) || uids.has(s.parentId)) {
      if (s.teacherId) uids.add(s.teacherId);
      if (s.parentId) uids.add(s.parentId);
      if (s.studentId) uids.add(s.studentId);
    }
  }
  return uids;
}

export function buildDemoPurgeManifest(db) {
  const protectedUids = protectedUidSet(db);
  const demoUids = DEMO_UIDS.filter((uid) => !protectedUids.has(uid));
  const demoSet = new Set(demoUids);

  const sessions = (db.find('sessions') || []).filter(
    (s) => (demoSet.has(s.parentId) || demoSet.has(s.teacherId)) && !protectedUids.has(s.parentId) && !protectedUids.has(s.teacherId),
  );
  const blockedSessions = sessions.filter(MONEY_IN_MOTION);
  const purgeableSessions = sessions.filter((s) => !MONEY_IN_MOTION(s));

  const assignments = (db.find('assignments') || []).filter(
    (a) => (demoSet.has(a.teacherId) || demoSet.has(a.studentId)) && !protectedUids.has(a.teacherId),
  );

  // User-side footprint — inventoried for the guarded user-delete
  // endpoint (its cascade removes these); the purge never deletes them.
  const userSide = {};
  for (const uid of demoUids) {
    userSide[uid] = {
      users: (db.find('users', (u) => u.uid === uid) || []).map((r) => r.id || r.uid),
      teachers: (db.find('teachers', (t) => t.uid === uid) || []).map((r) => r.id || r.uid),
      parents: (db.find('parents', (p) => p.uid === uid) || []).map((r) => r.id || r.uid),
      students: (db.find('students', (s) => s.uid === uid || s.parentUid === uid) || []).map((r) => r.id || r.uid),
      wallets: (db.find('wallets', (w) => w.uid === uid) || []).map((r) => ({ id: r.id || r.uid, balance: Number(r.balance) || 0, escrow: Number(r.escrow) || 0 })),
      notifications: (db.find('notifications', (n) => n.userId === uid) || []).length,
    };
  }

  // Seed-catalogue ghosts: teachers-collection records whose uid also
  // appears in src/data/seedTeachers.js. Most seed-listed uids are REAL
  // registered teachers (the seed file is a snapshot of real records)
  // — those are excluded and counted separately. A "ghost" is a
  // seed-listed record with no user account and no sessions: catalogue
  // residue, inventoried here for Emmanuel's decision.
  const seedUids = new Set((SEED_TEACHERS || []).map((t) => t.uid || t.id).filter(Boolean));
  const allTeachers = db.find('teachers') || [];
  const userUids = new Set((db.find('users') || []).map((u) => u.uid));
  const sessionTeacherIds = new Set((db.find('sessions') || []).map((s) => s.teacherId));
  const seedListed = allTeachers.filter((t) => seedUids.has(t.uid));
  const seedGhosts = seedListed.filter(
    (t) => !userUids.has(t.uid) && !sessionTeacherIds.has(t.uid) && !protectedUids.has(t.uid) && !demoSet.has(t.uid),
  );

  return {
    demoUids,
    sessions: {
      purgeable: purgeableSessions.map((s) => ({ id: s.id, parentId: s.parentId, teacherId: s.teacherId, status: s.status, cost: Number(s.cost) || 0 })),
      blocked: blockedSessions.map((s) => ({ id: s.id, parentId: s.parentId, teacherId: s.teacherId, status: s.status, escrowReleased: Boolean(s.escrowReleased), cost: Number(s.cost) || 0, reason: 'money in motion — settle before purging' })),
    },
    assignments: {
      purgeable: assignments.map((a) => ({ id: a.id, teacherId: a.teacherId, studentId: a.studentId || null, studentName: a.studentName || null })),
    },
    userSideFootprint: userSide,
    seedTeacherGhosts: seedGhosts.map((t) => ({ id: t.id || t.uid, uid: t.uid, name: t.name || null, username: t.username || null })),
    seedListedButReal: seedListed.length - seedGhosts.length - seedListed.filter((t) => demoSet.has(t.uid)).length,
    protectedUidCount: protectedUids.size,
  };
}

export async function applyDemoPurge(db, { adminUid = null, now = new Date() } = {}) {
  const nowIso = (now instanceof Date ? now : new Date(now)).toISOString();
  const manifest = buildDemoPurgeManifest(db);
  if (manifest.sessions.blocked.length > 0) {
    return {
      ok: false,
      refused: true,
      message: `${manifest.sessions.blocked.length} targeted session(s) have money in motion. The purge refuses to run until they are settled — a demo record should never carry live money, so a human must look first.`,
      manifest,
    };
  }
  const removed = { sessions: 0, assignments: 0 };
  for (const s of manifest.sessions.purgeable) {
    if (await db.delete('sessions', s.id)) removed.sessions++;
  }
  for (const a of manifest.assignments.purgeable) {
    if (await db.delete('assignments', a.id)) removed.assignments++;
  }
  await db.insert('admin_audit', {
    action: 'demo_purge',
    adminUid,
    removed,
    manifest,
    date: nowIso,
  });
  return { ok: true, removed, manifest };
}
