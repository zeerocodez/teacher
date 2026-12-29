// ── Uniform user-record resolution ─────────────────────────────────────────
// A user record carries several identifiers that are NOT interchangeable:
//   - `uid`  — the canonical key. Wallets, sessions, parents and teachers
//              records are all keyed by it, and server-minted JWTs carry it.
//   - `id`   — the storage document id. db.insert defaults it to the uid,
//              but records written by older writers / imports can carry a
//              different value, and several lookups historically accepted
//              either (uid OR id).
//   - the Firebase Auth uid — the same value as `uid` ONLY when the record
//              was created from a Firebase-proven registration or Google
//              sign-in. Accounts created through the backend fallback path
//              hold a server-generated uid (`user_<ts>_<hex>`) while their
//              Firebase account has an unrelated uid.
// Client code and provider metadata have, at different times, presented ANY
// of these as "the parent id". Resolving an actor or a payment's owner by
// exactly one of them is what produced the production identity seam:
// checkout 403s ("User identity mismatch"), placeholder customer emails,
// and webhook credits parked in wallets keyed by an identifier no reader
// joins on. Every identity-sensitive lookup must go through here instead:
// try each identifier form, and treat the record's `uid` as canonical for
// everything downstream (wallet keys, transaction parties, metadata).
//
// The email fallback is ONLY safe with an email the caller did not choose:
// a cryptographically verified Firebase ID token's email, our own signed
// JWT's email claim, or the customer email inside a signature-verified
// provider webhook event. Never resolve by a client-supplied email.

export function resolveUserByIdentifier(db, identifier) {
  if (!identifier || typeof identifier !== 'string') return null;
  return db.findOne('users', u => u.uid === identifier)
    || db.findOne('users', u => u.id === identifier)
    || null;
}

export function resolveUserByVerifiedEmail(db, email) {
  if (!email || typeof email !== 'string') return null;
  const needle = email.trim().toLowerCase();
  if (!needle) return null;
  const matches = typeof db.find === 'function'
    ? db.find('users', u => (u.email || '').trim().toLowerCase() === needle)
    : [db.findOne('users', u => (u.email || '').toLowerCase() === needle)].filter(Boolean);
  if (matches.length <= 1) return matches[0] || null;
  // Duplicate records under one email (Joy Akhaze, 29 Dec 2026): a
  // bare findOne picks whichever the instance cache orders first, so
  // auth, application-record and submit can each resolve to a
  // different duplicate and strand the tutor. Pick deterministically,
  // mirroring the login path's canonical order: a record that can
  // actually sign in (password credential) first, then a Teacher
  // record (the live tutor account over a disposable duplicate),
  // then the earliest registration, then the lowest uid.
  const credentialRank = (u) => (u.passwordHash && u.salt) ? 0 : 1;
  const teacherRank = (u) => (u.role === 'Teacher'
    || (Array.isArray(u.roles) && u.roles.includes('Teacher'))) ? 0 : 1;
  const createdKey = (u) => (typeof u.createdAt === 'string' && u.createdAt) ? u.createdAt : '9999';
  const uidKey = (u) => String(u.uid || u.id || '');
  return [...matches].sort((a, b) =>
    (credentialRank(a) - credentialRank(b))
    || (teacherRank(a) - teacherRank(b))
    || (createdKey(a) < createdKey(b) ? -1 : createdKey(a) > createdKey(b) ? 1 : 0)
    || (uidKey(a) < uidKey(b) ? -1 : uidKey(a) > uidKey(b) ? 1 : 0)
  )[0];
}

// Resolve from any subset of { uid, email }: identifier forms first (uid,
// then id), then the verified email. Returns the record or null.
export function resolveUserRecord(db, { uid, email } = {}) {
  return resolveUserByIdentifier(db, uid)
    || resolveUserByVerifiedEmail(db, email)
    || null;
}

// The one key every wallet / session / ledger row for this user hangs off.
export function canonicalUid(user) {
  return user ? (user.uid || user.id || null) : null;
}
