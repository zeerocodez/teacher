// Resolve the signed-in tutor's own teacher record across identity
// variants: canonical uid, storage id, and (only with a verified
// token email) the email stored on the teacher record. Client uid
// forms (Firebase vs server-generated) must never strand a tutor.
export function resolveOwnTeacherRecord(db, user) {
  if (!user?.uid && !user?.email) return null;
  const byId = user.uid
    ? db.findOne('teachers', t => t.uid === user.uid || t.id === user.uid)
    : null;
  if (byId) return byId;
  const email = String(user.email || '').trim().toLowerCase();
  if (!email) return null;
  return db.findOne('teachers', t => String(t.email || '').trim().toLowerCase() === email) || null;
}

// Ownership decision for a client-presented uid: allow when it is the
// caller's canonical uid, or when it resolves to NO other user (an
// alternate identifier form of the caller, e.g. Firebase uid vs
// server-generated uid) — in that case canonicalise it. Deny only
// when it provably belongs to someone else.
export function canonicaliseRequestedUid(db, caller, requestedUid, resolveUser) {
  if (!requestedUid || !caller?.uid) return { ok: false };
  if (requestedUid === caller.uid) return { ok: true, uid: caller.uid };
  const target = resolveUser(db, { uid: requestedUid });
  if (target && (target.uid || target.id) !== caller.uid) return { ok: false };
  return { ok: true, uid: caller.uid };
}
