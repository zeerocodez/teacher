// ── Unfeature-all — the 5 Dec 2026 re-registration purge ────────────────────
// (Emmanuel, 5 Dec 2026 — VERIFICATION_PROCESS_SPEC.md §4: "We have to
// remove everyone and ask them to register again." Zeero's approved
// form: UNFEATURE, never delete.)
//
// The CLI runner (scripts/unfeature-all-teachers.js) and the admin
// endpoint (POST /api/admin/teachers/unfeature-all) are thin shells
// over these two functions so the logic can be tested against an
// in-memory fake with no database access.
//
// What it does: every teacher who is featured in the public directory
// under the PRE-REDESIGN rule (admin-approved + the long-standing
// profile basics — name, bio, subjects, rate) is flipped to
// `featured: false` with an `unfeaturedAt` stamp. Nothing else on the
// record changes: accounts, bookings, escrow, wallets and classrooms
// are untouched, and completing the new staged application re-features
// the teacher automatically (the onboard/profile save paths clear the
// flag when the saved record is registration-complete).
//
// The plan targets the legacy-featured set DELIBERATELY: it is the set
// the public directory returned before the redesign, so the dry-run
// enumerates the same teachers whether it runs before or after the new
// featuring gate deploys. Planning changes nothing — only
// executeUnfeatureAll writes, and only the flag + stamp.

// The pre-redesign public-pool basics (server.js getPublicTeacherPool,
// as it stood before the 5 Dec 2026 gate): admin-approved status plus a
// minimally complete profile. Kept here verbatim so the purge set is
// defined by what WAS featured, not by the new model.
export function wasLegacyFeatured(teacher) {
  const t = teacher || {};
  const isApproved = (t.status === 'verified' || t.status === 'active' || t.verified === true) &&
    t.status !== 'pending_approval' &&
    t.status !== 'onboarding' &&
    t.status !== 'rejected' &&
    t.status !== 'needs_revision';
  if (!isApproved) return false;
  const hasName = t.name && t.name.trim().length >= 3;
  const hasBio = t.bio && t.bio.trim().length >= 25 && t.bio.trim().toLowerCase() !== 'move';
  const hasSubjects = Array.isArray(t.subjects) && t.subjects.length > 0;
  const hasRate = Number(t.rate) > 0;
  return Boolean(hasName && hasBio && hasSubjects && hasRate);
}

export function planUnfeatureAll(teachers, { sessions = [], wallets = [] } = {}) {
  const changes = [];
  const alreadyUnfeatured = [];
  const notFeatured = [];

  const sessionsOf = (t) => sessions.filter(s => s && (s.teacherId === t.uid || (t.id && s.teacherId === t.id)));
  const walletOf = (t) => wallets.find(w => w && (w.uid === t.uid || w.uid === t.id)) || null;

  for (const teacher of teachers || []) {
    const entry = {
      id: teacher.id || teacher.uid,
      uid: teacher.uid,
      username: teacher.username || '',
      name: teacher.name || '',
    };
    if (!wasLegacyFeatured(teacher)) {
      notFeatured.push(entry);
      continue;
    }
    const teacherSessions = sessionsOf(teacher);
    const wallet = walletOf(teacher);
    const facts = {
      sessionsCount: teacherSessions.length,
      completedSessionsCount: teacherSessions.filter(s => s.status === 'Completed').length,
      walletBalance: wallet ? (Number(wallet.balance) || 0) : null,
      walletEscrow: wallet ? (Number(wallet.escrow) || 0) : null,
    };
    if (teacher.featured === false) {
      alreadyUnfeatured.push({ ...entry, ...facts });
      continue;
    }
    changes.push({ ...entry, ...facts });
  }

  return { changes, alreadyUnfeatured, notFeatured };
}

export async function executeUnfeatureAll(plan, updateFn, nowIso = new Date().toISOString()) {
  const applied = [];
  for (const change of plan.changes) {
    await updateFn(change.id, { featured: false, unfeaturedAt: nowIso });
    applied.push(change);
  }
  return applied;
}
