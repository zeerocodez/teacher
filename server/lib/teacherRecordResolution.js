// Resolve the signed-in tutor's own teacher record across identity
// variants: canonical uid, storage id, and (only with a verified
// token email) the email stored on the teacher record. Client uid
// forms (Firebase vs server-generated) must never strand a tutor.
//
// Duplicate records are a real production shape (Joy Akhaze, 29 Dec
// 2026): the same person can hold two user records under one email,
// and/or two teacher records. Resolution must therefore be
// DETERMINISTIC — the same set of records always yields the same
// record on every instance, regardless of cache order — and must
// prefer the record the tutor actually completed over an empty
// duplicate, or the form shows a complete application while submit
// writes to (or is refused against) the other one.

const normEmail = (v) => String(v || '').trim().toLowerCase();

// How much of an application a record carries. Used only to break
// ties between duplicate records for the same person: the completed
// application must win over a blank duplicate every time.
function completenessScore(t) {
  if (!t) return -1;
  let score = 0;
  const text = (v) => typeof v === 'string' && v.trim().length > 0;
  if (text(t.name)) score += 1;
  if (text(t.username)) score += 1;
  if (text(t.whatsapp) || text(t.phone)) score += 1;
  if (text(t.bio) && t.bio.trim().length >= 50) score += 2;
  if (Number(t.rate) > 0) score += 1;
  if (Array.isArray(t.subjects) && t.subjects.length) score += 2;
  if (text(t.qualification)) score += 1;
  if (text(t.interviewAnswer)) score += 2;
  if (t.tutorQuestionAnswers && typeof t.tutorQuestionAnswers === 'object'
    && Object.values(t.tutorQuestionAnswers).some(v => text(v))) score += 1;
  if (text(t.introVideoYoutubeUrl) || text(t.introVideoUploadUrl) || text(t.videoUrl)) score += 2;
  if (text(t.avatar)) score += 1;
  if (['pending_approval', 'verified', 'active', 'needs_revision', 'info_requested'].includes(String(t.status || ''))) score += 2;
  return score;
}

function pickTeacherRecord(matches) {
  // matches: [{ teacher, rank }] — lower rank = stronger identity
  // evidence (0 uid, 1 storage id, 2 verified email). Within a rank,
  // the most complete record wins; remaining ties break on the
  // latest update, then the lowest id, so the pick is total-ordered.
  return [...matches].sort((a, b) =>
    (a.rank - b.rank)
    || (completenessScore(b.teacher) - completenessScore(a.teacher))
    || (String(b.teacher.updatedAt || '') < String(a.teacher.updatedAt || '') ? -1
      : String(b.teacher.updatedAt || '') > String(a.teacher.updatedAt || '') ? 1 : 0)
    || (String(a.teacher.id || a.teacher.uid || '') < String(b.teacher.id || b.teacher.uid || '') ? -1 : 1)
  )[0]?.teacher || null;
}

export function resolveOwnTeacherRecord(db, user) {
  if (!user?.uid && !user?.email) return null;
  const all = typeof db.find === 'function' ? db.find('teachers') : [];
  const email = normEmail(user.email);
  const matches = [];
  for (const t of all) {
    if (user.uid && t.uid === user.uid) matches.push({ teacher: t, rank: 0 });
    else if (user.uid && t.id === user.uid) matches.push({ teacher: t, rank: 1 });
    else if (email && normEmail(t.email) === email) matches.push({ teacher: t, rank: 2 });
  }
  if (matches.length) return pickTeacherRecord(matches);
  // Fallback for db doubles without find(): the historical lookups.
  const byId = user.uid
    ? db.findOne('teachers', t => t.uid === user.uid || t.id === user.uid)
    : null;
  if (byId) return byId;
  if (!email) return null;
  return db.findOne('teachers', t => normEmail(t.email) === email) || null;
}

// Ownership decision for a client-presented uid: allow when it is the
// caller's canonical uid, when it resolves to NO other user (an
// alternate identifier form of the caller, e.g. Firebase uid vs
// server-generated uid), when it is a DUPLICATE user record carrying
// the caller's own verified email (Joy Akhaze: token resolved to one
// duplicate, the client presented the other, and submit died with
// "Resource ownership mismatch" on a complete application), or when
// it names the caller's own teacher record (its uid or storage id).
// In every allow case canonicalise to the caller's uid. Deny only
// when it provably belongs to someone else: a different user record
// with a different email, or another tutor's teacher record.
export function canonicaliseRequestedUid(db, caller, requestedUid, resolveUser) {
  if (!requestedUid || !caller?.uid) return { ok: false };
  if (requestedUid === caller.uid) return { ok: true, uid: caller.uid };
  const callerEmail = normEmail(caller.email);
  const target = resolveUser(db, { uid: requestedUid });
  if (target) {
    if ((target.uid || target.id) === caller.uid) return { ok: true, uid: caller.uid };
    if (callerEmail && normEmail(target.email) === callerEmail) return { ok: true, uid: caller.uid };
    return { ok: false };
  }
  // No user record owns the presented id. It may still be the storage
  // id / uid variant of the caller's own teacher record — allow and
  // canonicalise. If it names a teacher record that is provably
  // someone else's (different uid AND different email), deny.
  const teacher = db.findOne('teachers', t => t.uid === requestedUid || t.id === requestedUid);
  if (teacher) {
    const own = resolveOwnTeacherRecord(db, caller);
    if (own && own.id === teacher.id) return { ok: true, uid: caller.uid };
    if (callerEmail && normEmail(teacher.email) === callerEmail) return { ok: true, uid: caller.uid };
    return { ok: false };
  }
  return { ok: true, uid: caller.uid };
}
