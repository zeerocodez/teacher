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

// Full module content — the single source of truth, held server-side.
// Until now this array (question + options, correct answer first) was
// hardcoded in the client bundle (src/components/Academy.jsx), so the
// answer key effectively shipped to every visitor even though grading
// had moved server-side. The client now receives question + options
// from GET /api/academy/modules with the options shuffled and NO
// correctness markers; the correct option in each list below is the
// one whose normalized text hashes to CORRECT_ANSWER_HASHES above.
export const ACADEMY_MODULES = [
  {
    id: 1,
    title: "Digital Classroom Setup",
    tools: "Google Classroom, Zoom, Notion",
    desc: "Master layout setups to orchestrate your workspace cleanly. Synchronize class documents, schedule live sessions, and structure curriculum dashboards for parent accountability.",
    question: "What is the primary benefit of linking Notion databases directly with Google Classroom assignments?",
    options: [
      "Ensures parents and students have a single source of truth for syllabi, live lesson links, and grades.",
      "Speeds up internet latency during live Zoom video conferencing sessions.",
      "Automatically deletes old student messages from public servers after 24 hours."
    ]
  },
  {
    id: 2,
    title: "AI-Powered Lesson Planning",
    tools: "Gemini, ChatGPT, Canva AI",
    desc: "Write optimized system prompt frameworks to generate detailed 10-week syllabus matrices. Learn to build customized slide decks and automated exercise worksheets.",
    question: "Which technique yields the best lesson planning templates using ChatGPT or Gemini?",
    options: [
      "Supplying specific curriculum criteria (like WAEC codes), student grade levels, and structured grading rubrics.",
      "Asking the AI to generate a random 10-week schedule without subject details.",
      "Injecting multiple unrelated questions in a single prompt to save processing time."
    ]
  },
  {
    id: 3,
    title: "Video Content for Teachers",
    tools: "Loom, CapCut, HeyGen",
    desc: "Produce bite-sized educational video bytes. Learn screen-recording, digital pacing, basic transitions, and AI avatars to drive student engagement outside standard hours.",
    question: "When record-syncing classroom lessons via Loom or HeyGen, what is the best pedagogical setup?",
    options: [
      "Keeping lectures under 5 minutes, focusing on single core concepts, and attaching interactive pre-tests.",
      "Recording uninterrupted 2-hour long lectures to increase video views.",
      "Using dynamic filters and background noise to look informal."
    ]
  },
  {
    id: 4,
    title: "Online Communication & Professionalism",
    tools: "Email etiquette, video presence",
    desc: "Ensure elite positioning by formatting transactional email updates correctly. Master lighting, audio clarity, micro-expressions, and resolving delicate disputes.",
    question: "To maintain professional online communication with parents, what standard is recommended?",
    options: [
      "Sending structured weekly summaries, maintaining good video lighting/eye-contact, and resolving disputes calmly.",
      "Discussing student performance issues on public social media groups.",
      "Ignoring emails for more than 5 business days to establish demand limits."
    ]
  },
  {
    id: 5,
    title: "Pricing & Positioning Globally",
    tools: "Rate setting, profile optimization",
    desc: "Price your skills competitively on the global stage. Structure your hourly billing against verified certifications, specialities, and review trust marks.",
    question: "Which factor is most critical when positioning your tutoring rates globally?",
    options: [
      "Aligning rates with high-status certifications, highlighting specialized curriculum expertise, and displaying verified parent reviews.",
      "Undercutting every other educator to trigger a price war.",
      "Refusing to list rates publicly and negotiating custom pricing with each client."
    ]
  },
  {
    id: 6,
    title: "Growing Your Student Base",
    tools: "SEO profiles, referrals, social proof",
    desc: "Leverage marketplace search algorithms to maximize page views. Implement programmatic referral code structures and translate feedback into social proof assets.",
    question: "What is the most sustainable way to grow your student base on the platform?",
    options: [
      "Optimising profile SEO keywords, sharing copyable parent referral links, and building high-trust verified reviews.",
      "Creating multiple fake accounts to post self-reviews.",
      "Placing large advertising banners on unrelated websites."
    ]
  }
];

// Client payload for GET /api/academy/modules: module content with the
// options shuffled per call and NO field that reveals which option is
// correct. Grading stays exclusively in isCorrectAcademyAnswer().
export function getAcademyModulesForClient() {
  return ACADEMY_MODULES.map(m => {
    const options = [...m.options];
    for (let i = options.length - 1; i > 0; i--) {
      const j = crypto.randomInt(i + 1);
      [options[i], options[j]] = [options[j], options[i]];
    }
    return { id: m.id, title: m.title, tools: m.tools, desc: m.desc, question: m.question, options };
  });
}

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
