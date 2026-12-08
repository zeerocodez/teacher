// ── Goal-first entry (Phase 6) ──────────────────────────────────────────────
// Adults — and plenty of parents — think in GOALS ("prepare for IELTS",
// "learn the piano", "get WAEC-ready"), not in catalogue subjects. This
// module is the honest bridge between the two: every goal names the
// CANONICAL catalogue subjects it is about (utils/subjectCatalogue.js)
// and exactly ONE directory landing — either a single subject filter or
// an existing stage pill — so a goal click lands the visitor on the
// directory filtered to the goal's subjects, where the directory's own
// truth shows: real tutors if any teach it, the honest empty state
// (which routes into the request-a-tutor flow, pre-selected) if none do
// yet. A goal NEVER implies a tutor exists for it.
//
// Copy discipline: goal labels are the LEARNER's aim, phrased as
// preparation and learning ("Prepare for IELTS", "Learn the piano") —
// never an outcome the platform promises. No goal may carry a
// guarantee; tests/p6GoalsAvailability.test.js sweeps this module and
// the rendered homepage section against the claim bans.
import { ADULT_LEVEL_VALUE } from './gradeLevels.js';

// The request-form level a goal pre-selects when the visitor ends up
// requesting a tutor for it (directory empty state). Only goals with an
// unambiguous learner level carry one; the rest leave the form's own
// fork to ask.
const SENIOR_SECONDARY_LEVEL = 'Senior Secondary (SSS 1–3 / WAEC / JAMB)';

export const GOALS = [
  // ── Exam goals ──────────────────────────────────────────────────────
  {
    id: 'waec',
    group: 'exams',
    label: 'Get WAEC-ready',
    detail: 'Senior secondary subjects with WAEC and NECO preparation built into the lessons.',
    subjects: ['Mathematics', 'English Language', 'Physics', 'Chemistry', 'Biology'],
    directory: { stage: 'WAEC_JAMB' },
    requestLevel: SENIOR_SECONDARY_LEVEL,
  },
  {
    id: 'jamb',
    group: 'exams',
    label: 'Prepare for JAMB',
    detail: 'UTME subjects and practice, one-to-one, in the months before the exam.',
    subjects: ['Mathematics', 'English Language', 'Physics', 'Chemistry', 'Biology'],
    directory: { stage: 'WAEC_JAMB' },
    requestLevel: SENIOR_SECONDARY_LEVEL,
  },
  {
    id: 'ielts',
    group: 'exams',
    label: 'Prepare for IELTS',
    detail: 'Reading, writing, listening and speaking practice with a tutor, at your pace.',
    subjects: ['IELTS Preparation'],
    directory: { subject: 'IELTS Preparation' },
    requestLevel: ADULT_LEVEL_VALUE,
  },
  {
    id: 'sat',
    group: 'exams',
    label: 'Prepare for the SAT',
    detail: 'SAT maths and evidence-based reading and writing, worked through one-to-one.',
    subjects: ['SAT Preparation'],
    directory: { subject: 'SAT Preparation' },
    requestLevel: SENIOR_SECONDARY_LEVEL,
  },
  // ── Skill goals ─────────────────────────────────────────────────────
  {
    id: 'piano',
    group: 'skills',
    label: 'Learn the piano',
    detail: 'Piano and keyboard lessons for children and adults, from first notes onwards.',
    subjects: ['Piano & Keyboard'],
    directory: { subject: 'Piano & Keyboard' },
    requestLevel: null,
  },
  {
    id: 'guitar',
    group: 'skills',
    label: 'Learn the guitar',
    detail: 'Chords, technique and the songs you actually want to play, one lesson at a time.',
    subjects: ['Guitar'],
    directory: { subject: 'Guitar' },
    requestLevel: null,
  },
  {
    id: 'french',
    group: 'skills',
    label: 'Speak French',
    detail: 'Conversation-first French lessons — speaking, listening and the grammar underneath.',
    subjects: ['French Language'],
    directory: { subject: 'French Language' },
    requestLevel: null,
  },
  {
    id: 'coding',
    group: 'skills',
    label: 'Learn to code',
    detail: 'Coding and robotics for kids and teens, and programming foundations for adults.',
    subjects: ['Coding & Programming', 'Robotics', 'Python Programming', 'Web Development'],
    directory: { subject: 'Coding & Programming' },
    requestLevel: null,
  },
  // ── Career goals (the Digital, AI & Sales catalogue) ────────────────
  {
    id: 'ai-automation',
    group: 'career',
    label: 'Learn AI automation',
    detail: 'Practical AI tools and workflow automation, taught on real tasks.',
    subjects: ['AI Automation', 'Artificial Intelligence (AI)'],
    directory: { subject: 'AI Automation' },
    requestLevel: ADULT_LEVEL_VALUE,
  },
  {
    id: 'digital-marketing',
    group: 'career',
    label: 'Learn digital marketing',
    detail: 'Campaigns, content and analytics — the working skills, taught one-to-one.',
    subjects: ['Digital Marketing', 'Social Media Marketing & Management'],
    directory: { subject: 'Digital Marketing' },
    requestLevel: ADULT_LEVEL_VALUE,
  },
  {
    id: 'remote-sales',
    group: 'career',
    label: 'Learn remote sales',
    detail: 'Prospecting, calls and closing for remote sales roles, practised live.',
    subjects: ['Remote Sales', 'Tech Sales'],
    directory: { subject: 'Remote Sales' },
    requestLevel: ADULT_LEVEL_VALUE,
  },
  {
    id: 'data-analysis',
    group: 'career',
    label: 'Learn data analysis',
    detail: 'Spreadsheets, dashboards and the thinking behind them, on real datasets.',
    subjects: ['Data Analysis'],
    directory: { subject: 'Data Analysis' },
    requestLevel: ADULT_LEVEL_VALUE,
  },
];

export const GOAL_GROUPS = [
  { id: 'exams', label: 'Exam Goals', goals: GOALS.filter((g) => g.group === 'exams') },
  { id: 'skills', label: 'Skill Goals', goals: GOALS.filter((g) => g.group === 'skills') },
  { id: 'career', label: 'Career Goals', goals: GOALS.filter((g) => g.group === 'career') },
];

export function goalById(id) {
  return GOALS.find((g) => g.id === id) || null;
}

// The request-form level the directory's empty state pre-selects when a
// visitor arrived via a stage pill rather than a single subject (the
// WAEC & JAMB stage is the one stage with an unambiguous level).
const STAGE_REQUEST_LEVELS = {
  WAEC_JAMB: SENIOR_SECONDARY_LEVEL,
};

export function requestLevelForStage(stage) {
  return STAGE_REQUEST_LEVELS[stage] || null;
}
