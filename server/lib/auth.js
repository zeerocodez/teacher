// ONE shared authenticateToken implementation for server.js, payments.js and
// b2b-adjacent routes. Role comes from the stored user record / JWT only —
// an email address NEVER grants Admin (admin is a server-assigned role;
// the only exception is the one-time env bootstrap admin created at startup).
import jwt from 'jsonwebtoken';
import { getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { db } from '../db.js';

export function createAuthenticateToken(jwtSecret) {
  return function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: "Access token required." });

    const finishWithJwt = () => {
      jwt.verify(token, jwtSecret, (err, user) => {
        if (err) return res.status(403).json({ error: "Invalid or expired token." });
        req.user = user;
        next();
      });
    };

    if (getApps().length > 0) {
      getAuth().verifyIdToken(token)
        .then((decodedToken) => {
          const user = db.findOne('users', u => u.uid === decodedToken.uid);
          if (user) {
            req.user = { uid: user.uid, role: user.role, email: user.email, displayName: user.displayName };
          } else {
            req.user = { uid: decodedToken.uid, role: decodedToken.role || 'Parent', email: decodedToken.email };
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
