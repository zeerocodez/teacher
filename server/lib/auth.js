// ONE shared authenticateToken implementation for server.js, payments.js and
// b2b-adjacent routes. Role comes from the stored user record / JWT only —
// an email address NEVER grants Admin (admin is a server-assigned role;
// the only exception is the one-time env bootstrap admin created at startup).
import jwt from 'jsonwebtoken';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { db } from '../db.js';
import { resolveUserRecord } from './userResolution.js';
import { isAccountBlocked, ACCOUNT_NOT_ACTIVE_ERROR } from './httpGuards.js';

// ── Capabilities (same account, both functions) ─────────────────────────────
// A user record has ONE primary `role` ('Teacher' | 'Parent' | 'Student' |
// 'Admin') and may hold additional capabilities in a `roles` array. Tutors
// are often parents too: a Teacher-primary account ALWAYS holds the Parent
// capability (it may register children and book lessons), and a Parent gains
// the Teacher capability by completing teacher onboarding (the grant is
// persisted into `roles` at that moment — see POST /api/teachers/onboard).
// Records created before capabilities existed have no `roles` array; their
// capabilities are derived from the primary role, so nothing needs a data
// migration. Every authorization check must consult capabilitiesFor() —
// never the raw `role` alone — so single-capability users behave exactly
// as they did when `role` was the only signal.
export function capabilitiesFor(user) {
  if (!user) return [];
  const primary = user.role || 'Parent';
  let caps;
  if (Array.isArray(user.roles) && user.roles.length > 0) {
    caps = [...new Set(user.roles.filter(r => typeof r === 'string' && r))];
    if (!caps.includes(primary)) caps.unshift(primary);
  } else if (primary === 'Teacher') {
    caps = ['Teacher', 'Parent'];
  } else {
    caps = [primary];
  }
  // The Teacher→Parent rule holds even for a stored roles array written
  // before the rule existed.
  if (primary === 'Teacher' && !caps.includes('Parent')) caps.push('Parent');
  return caps;
}

export function hasCapability(user, capability) {
  return capabilitiesFor(user).includes(capability);
}

export function createAuthenticateToken(jwtSecret) {
  return function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: "Access token required." });

    const finishWithJwt = () => {
      // Pin the algorithm: our tokens are HS256 only. Accepting whatever
      // alg a presented token claims invites alg-confusion attacks.
      jwt.verify(token, jwtSecret, { algorithms: ['HS256'] }, (err, user) => {
        if (err) return res.status(403).json({ error: "Invalid or expired token." });
        // A JWT lives 7 days; the account behind it may not. When the
        // record still resolves, ITS role/capabilities/status govern —
        // a demoted or suspended account must not keep yesterday's
        // powers until token expiry. (A token whose record does not
        // resolve is the pre-registration completion token; it keeps
        // its payload, which never carries Admin.)
        if (user.scope === 'register') {
          return res.status(403).json({ error: "Please complete registration to continue." });
        }
        const record = resolveUserRecord(db, { uid: user.uid, email: user.email });
        if (record) {
          if (isAccountBlocked(record)) {
            return res.status(403).json({ error: ACCOUNT_NOT_ACTIVE_ERROR });
          }
          // Session revocation: password reset and suspension bump the
          // record tokenVersion; tokens minted before the bump die here.
          if (user.tv !== undefined && Number(user.tv) !== Number(record.tokenVersion || 0)) {
            return res.status(403).json({ error: "Invalid or expired token." });
          }
          req.user = { uid: record.uid, role: record.role, roles: capabilitiesFor(record), email: record.email, displayName: record.displayName, status: record.status };
          return next();
        }
        // A token carrying a tokenVersion whose record no longer
        // resolves belongs to a deleted account: reject it. Legacy
        // tokens without tv keep payload access until their 7-day
        // expiry, after which every live token carries tv.
        if (user.tv !== undefined) {
          return res.status(403).json({ error: "Invalid or expired token." });
        }
        // Normalise capabilities onto the payload: tokens signed before
        // capabilities existed carry only `role`, and capabilitiesFor
        // derives the set from it — old sessions keep working unchanged.
        req.user = { ...user, roles: capabilitiesFor(user) };
        next();
      });
    };

    if (getApps().length > 0) {
      getAuth().verifyIdToken(token)
        .then((decodedToken) => {
          // Resolve by ANY identifier form (uid, then record id, then the
          // token's verified email): accounts whose record uid is a
          // server-generated id differ from their Firebase uid, and keying
          // req.user to the raw Firebase uid made every downstream
          // uid-keyed lookup (wallets, checkout, ownership checks) miss
          // the record. When the record resolves, req.user carries the
          // record's canonical uid, exactly like the JWT path below.
          // The email fallback is ONLY for a VERIFIED email. A Firebase
          // email/password account can carry anyone's address unverified;
          // resolving by it would hand the victim's record (role, wallet,
          // children) to whoever registered that address first.
          const verifiedEmail = decodedToken.email_verified === true ? decodedToken.email : null;
          const user = resolveUserRecord(db, { uid: decodedToken.uid, email: verifiedEmail });
          if (user && isAccountBlocked(user)) {
            return res.status(403).json({ error: ACCOUNT_NOT_ACTIVE_ERROR });
          }
          if (user) {
            req.user = { uid: user.uid, role: user.role, roles: capabilitiesFor(user), email: user.email, displayName: user.displayName, status: user.status };
          } else {
            req.user = { uid: decodedToken.uid, role: 'Parent', email: verifiedEmail || undefined };
          }
          next();
        })
        .catch(() => finishWithJwt());
    } else {
      finishWithJwt();
    }
  };
}
export default createAuthenticateToken;
