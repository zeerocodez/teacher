// Elite Teachers Academy — server-side quiz answer key and certification
// rules (F-07). Pure functions only — safe to import from routes and tests.
//
// Why this exists: the quiz used to be graded by the rule "option 0 is
// always correct" in BOTH the client and the server, so anyone could pass
// all 6 modules blind and self-mint the `badge-ai-cert` certification
// badge (which feeds Grade A). Now:
//  - The client shuffles the displayed options and submits the selected
//    answer's TEXT.
//  - The server verifies the submitted text against this key (stored as
//    SHA-256 hashes of the normalized correct-answer text).
//  - The badge is awarded only when the server holds verified completion
//    records for ALL academy modules for that teacher.
import crypto from 'crypto';

export const ACADEMY_MODULE_IDS = [1, 2, 3, 4, 5, 6];
export const ACADEMY_TOTAL_MODULES = ACADEMY_MODULE_IDS.length;

// SHA-256 of the normalized correct answer text per module. Normalization:
// trim, collapse internal whitespace, lowercase (see normalizeAnswerText).
const CORRECT_ANSWER_HASHES = {
  1: '54281fff899c25529ef91ea0dbcf9a5fa5aa3d6735539b400840997c78ace63d',
  2: '15c903fd40d866487c4102c5b9decf38a925f467f7da497ac033823e5e10c5b4',
  3: 'f24eec8a1adf33662a8c6dc8f72ad33756299533607d95beb476eb88542731f5',
  4: '5ba99e35658c268b19f1f314cf232dbd6dbffd5f3fe0b7de5dcd0f18971bc74d',
  5: 'fcf8dcd528205e9d3e83bbf1f2b6de68c809b839a892f0c49310efc96913da11',
  6: 'f03c2463276ac98cedab5cc9801a6d9fbddf218f516b5cf3d566411b87d3a8c1',
};

export function normalizeAnswerText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hashAnswerText(text) {
  return crypto.createHash('sha256').update(normalizeAnswerText(text)).digest('hex');
}

// A submission is correct ONLY when it carries the correct answer's text
// for a known module. Bare option indices (the old "answer: 0" contract)
// are never accepted — there is no uniformly-correct index any more.
export function isCorrectAcademyAnswer(moduleId, answerText) {
  const expected = CORRECT_ANSWER_HASHES[Number(moduleId)];
  if (!expected) return false;
  if (typeof answerText !== 'string' || !answerText.trim()) return false;
  const presented = Buffer.from(hashAnswerText(answerText));
  const wanted = Buffer.from(expected);
  return presented.length === wanted.length && crypto.timingSafeEqual(presented, wanted);
}

// Certification requires server-verified completion records for every
// academy module — nothing the client claims counts toward this.
export function countVerifiedCompletedModules(progressRecords) {
  const done = new Set();
  for (const p of progressRecords || []) {
    if (p && p.status === 'Completed' && ACADEMY_MODULE_IDS.includes(Number(p.moduleId))) {
      done.add(Number(p.moduleId));
    }
  }
  return done.size;
}

export function isAcademyCertified(progressRecords) {
  return countVerifiedCompletedModules(progressRecords) >= ACADEMY_TOTAL_MODULES;
}
