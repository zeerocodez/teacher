// ── Student level snapshot for bookings (gap audit T2) ─────────────────
// A booked session carried no trace of the child's level, so the
// teacher's card could not say who, at what level, they were about to
// teach. This resolver captures the level AT BOOKING TIME from data
// that already exists — a snapshot, so a later intake edit can never
// rewrite the level of a lesson already booked:
//
//   1. The student record's own level fields, when a record carries
//      them (ownership verified against the booking parent — another
//      family's record is never read).
//   2. The family's concierge intake: tutor_requests always record
//      `studentClass` (the level the parent stated when asking for a
//      tutor). Requests are anonymous at intake, so the family match
//      uses the same identity signals the intake itself uses to find
//      the requester's account — the account email, else its phone
//      digits. The most recent matching request wins.
//
// Nothing matches → null, and the caller stores NO level on the
// session: the card omits it. A level is never derived from the
// child's age, name, or subjects — if the platform was never told,
// the snapshot says so by its absence.
export function resolveStudentLevelSnapshot(db, { parentId, studentId } = {}) {
  if (!db || !parentId) return null;

  if (studentId) {
    const student = db.findOne('students', s =>
      s && (s.uid === studentId || s.id === studentId) && s.parentUid === parentId);
    const own = student && (student.studentClass || student.level || student.yearGroupLabel);
    if (typeof own === 'string' && own.trim()) return own.trim();
  }

  const parentUser = db.findOne('users', u => u && u.uid === parentId);
  const email = String(parentUser?.email || '').toLowerCase();
  const phoneDigits = String(parentUser?.phone || '').replace(/\D/g, '');
  if (!email && !phoneDigits) return null;

  const matches = db.find('tutor_requests', r => {
    if (!r || typeof r.studentClass !== 'string' || !r.studentClass.trim()) return false;
    if (email && String(r.email || '').toLowerCase() === email) return true;
    if (phoneDigits && String(r.phone || '').replace(/\D/g, '') === phoneDigits) return true;
    return false;
  });
  if (!matches || matches.length === 0) return null;
  const byRecency = [...matches].sort((a, b) =>
    String(b.createdAt || b.submittedAt || '').localeCompare(String(a.createdAt || a.submittedAt || '')));
  return byRecency[0].studentClass.trim();
}
