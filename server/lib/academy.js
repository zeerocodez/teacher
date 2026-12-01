// EduVistar Academy — server-side curriculum, grading and certification
// rules. Pure functions only — safe to import from routes and tests.
//
// History: the Academy used to be 6 quiz-only modules graded by the rule
// "option 0 is always correct" in BOTH client and server (F-07 fixed the
// grading: answers are verified server-side against SHA-256 hashes of the
// normalized correct-answer text, and certification requires verified
// completion records for every module).
//
// Part 1 of the curriculum integration (Emmanuel, 1 Dec 2026) replaces
// those 6 modules with the 12-module readiness curriculum he
// commissioned (see ~/workspace/academy-curriculum/CURRICULUM_BLUEPRINT.md):
// Professional Conduct → Child Safeguarding → Data Privacy → Lesson
// Preparation → Time Management → Digital Tools → Online Teaching Skills
// → Home Tutoring Professionalism → Classroom Management → Student
// Engagement → Communication with Parents → Assessment & Reporting.
// The old Pricing / Growing modules leave the certification path
// entirely (commercial skills are not readiness). Zero teachers held
// progress under the old catalogue, so there is nothing to migrate.
//
// The new completion model (Emmanuel's decisions):
//  - A module is complete only when BOTH its quiz is passed AND its
//    practical is marked Pass. Endpoints maintain that invariant: a
//    progress record's status becomes 'Completed' only at that moment.
//  - A module's quiz is its 5-question bank, graded server-side by hash
//    (bank answers are hashed at load from the content files and never
//    served). Pass standard: at least 4 of 5 correct. Retakes are
//    unlimited — the goal is teachers who reach the standard.
//  - Modules form a strict prerequisite chain: module N unlocks only
//    when module N−1 is complete (server-enforced at submit time).
//  - Practicals are submitted in the Academy and marked by an admin
//    against the module's published rubric (Pass / Not yet + feedback).
//  - Full completion of all 12 = Academy Certified (the Grade A Academy
//    criterion, unchanged in spirit).
//
// Legacy safety: a progress record whose moduleId is not in the current
// catalogue (e.g. 99, or a non-numeric id) is ignored by every counter
// below — it cannot inflate completion and cannot crash status. A bare
// {status:'Completed'} record for a current module id counts as a
// completion: that is the shape every pre-integration record has, and
// the new endpoints only ever write 'Completed' with both evidences
// attached, so the counter stays honest for anything the system writes.
import crypto from 'crypto';
import { ACADEMY_CURRICULUM } from './academyCurriculumData.js';

export const ACADEMY_MODULES = [...ACADEMY_CURRICULUM].sort((a, b) => a.id - b.id);
export const ACADEMY_MODULE_IDS = ACADEMY_MODULES.map(m => m.id);
export const ACADEMY_TOTAL_MODULES = ACADEMY_MODULE_IDS.length;

export function getAcademyModule(moduleId) {
  return ACADEMY_MODULES.find(m => m.id === Number(moduleId));
}

export function normalizeAnswerText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function hashAnswerText(text) {
  return crypto.createHash('sha256').update(normalizeAnswerText(text)).digest('hex');
}

function hashesEqual(presentedHex, wantedHex) {
  const presented = Buffer.from(presentedHex);
  const wanted = Buffer.from(wantedHex);
  return presented.length === wanted.length && crypto.timingSafeEqual(presented, wanted);
}

// Certifying-question key per module (the hash shipped in each content
// file). This remains the key behind isCorrectAcademyAnswer() — the
// F-07 unit surface — but it is no longer the pass path: the scored
// assessment is the quiz bank below (Blueprint §8.2's "fuller scored
// quiz", which the integration brief adopts as the assessment).
const CORRECT_ANSWER_HASHES = {};
for (const m of ACADEMY_MODULES) CORRECT_ANSWER_HASHES[m.id] = m.correctAnswerHash;

// A submission is correct ONLY when it carries the correct answer's text
// for a known module. Bare option indices (the old "answer: 0" contract)
// are never accepted — there is no uniformly-correct index any more.
export function isCorrectAcademyAnswer(moduleId, answerText) {
  const expected = CORRECT_ANSWER_HASHES[Number(moduleId)];
  if (!expected) return false;
  if (typeof answerText !== 'string' || !answerText.trim()) return false;
  return hashesEqual(hashAnswerText(answerText), expected);
}

// ---------------------------------------------------------------------------
// Quiz bank grading. Each module's assessment is its 5-question bank.
// The bank's correct answers exist in the content files as plaintext for
// the build; here they are hashed at load and only the hashes are kept —
// the served payload carries questions + shuffled options and NO
// correctness markers, exactly like the certifying question before it.
// ---------------------------------------------------------------------------
export const QUIZ_QUESTIONS_PER_MODULE = 5;
export const QUIZ_PASS_MIN_CORRECT = 4;

const QUIZ_BANK_HASHES = {};
for (const m of ACADEMY_MODULES) {
  QUIZ_BANK_HASHES[m.id] = (m.quizBank || []).map(q => hashAnswerText(q.correctAnswer));
}

export function getQuizBankHashes(moduleId) {
  return QUIZ_BANK_HASHES[Number(moduleId)] || null;
}

// Grade one full bank submission. `answers` is the array of selected
// answer TEXTS in served question order. Returns null for an unknown
// module or a malformed submission (wrong length / non-string entries);
// otherwise { total, correctCount, passed }. Per-question results are
// deliberately not returned: with unlimited retakes, per-question
// feedback would let a teacher brute-force the key by elimination.
export function gradeAcademyQuiz(moduleId, answers) {
  const hashes = getQuizBankHashes(moduleId);
  if (!hashes) return null;
  if (!Array.isArray(answers) || answers.length !== hashes.length) return null;
  if (answers.some(a => typeof a !== 'string' || !a.trim())) return null;
  let correctCount = 0;
  answers.forEach((answer, i) => {
    if (hashesEqual(hashAnswerText(answer), hashes[i])) correctCount += 1;
  });
  return { total: hashes.length, correctCount, passed: correctCount >= QUIZ_PASS_MIN_CORRECT };
}

function shuffleOptions(options) {
  const out = [...options];
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Client payload for GET /api/academy/modules: full learning content —
// lessons, the quiz bank (options shuffled per call, no correctness
// markers), and the practical with its published rubric and pass
// standard (teachers are entitled to know the standard before they
// submit — Blueprint §9). Bank correct answers and all hashes stay
// server-side; grading happens only in gradeAcademyQuiz().
export function getAcademyModulesForClient() {
  return ACADEMY_MODULES.map(m => ({
    id: m.id,
    title: m.title,
    tools: m.tools,
    desc: m.desc,
    track: m.track,
    prerequisite: m.prerequisite,
    estimatedMinutes: m.estimatedMinutes,
    lessons: (m.lessons || []).map(l => ({ id: l.id, title: l.title, body: l.body })),
    quiz: {
      totalQuestions: (m.quizBank || []).length,
      passRequired: QUIZ_PASS_MIN_CORRECT,
      questions: (m.quizBank || []).map(q => ({ question: q.question, options: shuffleOptions(q.options) })),
    },
    practical: {
      title: m.practical.title,
      task: m.practical.task,
      submission: m.practical.submission,
      verification: m.practical.verification,
      rubric: m.practical.rubric,
      passStandard: m.practical.passStandard,
    },
  }));
}

// ---------------------------------------------------------------------------
// Practical submission rules. Most practicals are typed submissions in
// the Academy. The exceptions, per the module files:
//  - M2 (safeguarding, "mixed"): typed scenario responses PLUS the
//    tick-box pledge — recorded as a checklist attestation at submit
//    time (the pledge items themselves are stated in the task text).
//  - M6 (digital tools, "mixed"): the set-up checklist attestation, the
//    typed backup plan, and photo/screenshot evidence via the existing
//    upload path (artifactUrl; spot-checked by the marking admin).
//  - M7 (online teaching): the practical IS a recorded video, uploaded
//    through the existing teacher media upload path — artifactUrl is
//    the submission; no typed text is required.
//  - M4 (lesson preparation): "type or upload" — text or an artifact.
// ---------------------------------------------------------------------------
export function getPracticalRule(moduleId) {
  switch (Number(moduleId)) {
    case 2: return { requiresText: true, requiresChecklist: true, requiresArtifact: false, textOrArtifact: false };
    case 6: return { requiresText: true, requiresChecklist: true, requiresArtifact: false, textOrArtifact: false };
    case 7: return { requiresText: false, requiresChecklist: false, requiresArtifact: true, textOrArtifact: false };
    case 4: return { requiresText: false, requiresChecklist: false, requiresArtifact: false, textOrArtifact: true };
    default: return { requiresText: true, requiresChecklist: false, requiresArtifact: false, textOrArtifact: false };
  }
}

// Returns a human-readable error string, or null when the submission
// satisfies the module's rule.
export function validatePracticalSubmission(moduleId, { text, artifactUrl, checklistAttested } = {}) {
  const rule = getPracticalRule(moduleId);
  const hasText = typeof text === 'string' && text.trim().length > 0;
  const hasArtifact = typeof artifactUrl === 'string' && artifactUrl.trim().length > 0;
  if (rule.requiresArtifact && !hasArtifact) {
    return 'This practical is an uploaded artifact (e.g. your recorded mock lesson). Upload it first, then submit.';
  }
  if (rule.textOrArtifact && !hasText && !hasArtifact) {
    return 'Type your work into the submission box, or upload it as a file and submit the uploaded link.';
  }
  if (rule.requiresText && !hasText) {
    return 'Type your practical work into the submission box before submitting.';
  }
  if (rule.requiresChecklist && checklistAttested !== true) {
    return 'Complete the checklist/pledge in this module’s task and tick the confirmation box before submitting.';
  }
  return null;
}

// ---------------------------------------------------------------------------
// Launch gate (Emmanuel, 1 Dec 2026): the Academy is NOT YET ACTIVE —
// classes and training launch only once he says so. Until then no teacher
// may enroll, advance progress, or earn certification. The Academy is
// active ONLY when ACADEMY_ACTIVE is exactly "true" in the environment;
// absent or anything else means inactive, so production is gated the
// moment this ships with no env change needed. Launch day is one
// deliberate act: set ACADEMY_ACTIVE=true in Vercel Production and
// redeploy. The gate is enforced server-side in server.js
// (academyLaunchGate) on every Academy mutation route; Admin requests
// bypass it so Emmanuel can test the full flow pre-launch.
// ---------------------------------------------------------------------------
export const ACADEMY_INACTIVE_CODE = 'ACADEMY_INACTIVE';

export function isAcademyActive(env = process.env) {
  return env.ACADEMY_ACTIVE === 'true';
}

// ---------------------------------------------------------------------------
// Completion, per-module state, and certification.
//
// A module's progress record carries the evidence: quizPassed (+
// quizPassedAt) and practicalStatus ('not-submitted' | 'pending-review'
// | 'passed' | 'not-yet'). The endpoints flip status to 'Completed'
// only when both evidences hold. The counters below read status — with
// the legacy rule from the header: bare Completed records from before
// this integration count, unknown module ids never do.
// ---------------------------------------------------------------------------
export function isVerifiedModuleComplete(record) {
  return !!record && record.status === 'Completed' && ACADEMY_MODULE_IDS.includes(Number(record.moduleId));
}

export function getCompletedModuleIds(progressRecords) {
  const done = new Set();
  for (const p of progressRecords || []) {
    if (isVerifiedModuleComplete(p)) done.add(Number(p.moduleId));
  }
  return [...done].sort((a, b) => a - b);
}

export function countVerifiedCompletedModules(progressRecords) {
  return getCompletedModuleIds(progressRecords).length;
}

export function isAcademyCertified(progressRecords) {
  return countVerifiedCompletedModules(progressRecords) >= ACADEMY_TOTAL_MODULES;
}

// Per-module display/eligibility state for one teacher. States (the
// status endpoint's contract): 'locked' (prerequisite incomplete),
// 'available' (unlocked, untouched), 'in-progress' (some evidence but
// neither complete nor awaiting marking), 'awaiting-review' (practical
// submitted, waiting for an admin), 'complete'.
export function getModuleState(record, prerequisiteComplete) {
  if (isVerifiedModuleComplete(record)) return 'complete';
  if (!prerequisiteComplete) return 'locked';
  if (record && record.practicalStatus === 'pending-review') return 'awaiting-review';
  if (record && (
    record.quizPassed ||
    (record.quizAttempts || 0) > 0 ||
    (Array.isArray(record.lessonsViewed) && record.lessonsViewed.length > 0) ||
    record.practicalStatus === 'not-yet' ||
    record.practicalStatus === 'passed' ||
    record.practicalSubmission
  )) return 'in-progress';
  return 'available';
}

export function computeModuleStates(progressRecords) {
  const byModule = new Map();
  for (const p of progressRecords || []) {
    const id = Number(p && p.moduleId);
    if (ACADEMY_MODULE_IDS.includes(id) && !byModule.has(id)) byModule.set(id, p);
  }
  const completed = new Set(getCompletedModuleIds(progressRecords));
  const states = {};
  for (const m of ACADEMY_MODULES) {
    const prerequisiteComplete = m.prerequisite == null || completed.has(Number(m.prerequisite));
    states[m.id] = getModuleState(byModule.get(m.id), prerequisiteComplete);
  }
  return states;
}

// Is this module unlocked for the teacher (prerequisite complete, or
// the module itself already complete)? Server-side prerequisite
// enforcement for quiz / practical / lesson-progress submissions.
export function isModuleUnlocked(progressRecords, moduleId) {
  const mod = getAcademyModule(moduleId);
  if (!mod) return false;
  if (mod.prerequisite == null) return true;
  return getCompletedModuleIds(progressRecords).includes(Number(mod.prerequisite));
}

// ---------------------------------------------------------------------------
// Readiness tracks (READINESS_MAP.md) — computed from the SET of
// completed module ids, never from "highest module reached". Part 2 of
// the integration calls getAcademyReadiness() from booking creation:
// a booking may proceed only when `core.complete` is true AND, for an
// online session, `online.complete`, or for an in-person session,
// `home.complete`. This function is pure: pass the teacher's
// academy_progress records (db.find('academy_progress', p => p.userId
// === uid)) and read the booleans. Grandfathering for already-approved
// teachers is a Part 2 policy layer on top of this, not part of the
// readiness computation itself.
// ---------------------------------------------------------------------------
export const CORE_MODULE_IDS = [1, 2, 3, 4, 5, 9, 10, 11, 12];
export const ONLINE_MODULE_IDS = [...CORE_MODULE_IDS, 6, 7];
export const HOME_MODULE_IDS = [...CORE_MODULE_IDS, 8];

export function getAcademyReadiness(progressRecords) {
  const completed = new Set(getCompletedModuleIds(progressRecords));
  const track = (ids) => {
    const missing = ids.filter(id => !completed.has(id));
    return { complete: missing.length === 0, missing };
  };
  return {
    completedModuleIds: [...completed].sort((a, b) => a - b),
    certified: completed.size >= ACADEMY_TOTAL_MODULES,
    core: track(CORE_MODULE_IDS),
    online: track(ONLINE_MODULE_IDS),
    home: track(HOME_MODULE_IDS),
  };
}
