// L4-3 Communication Book draft assistant tests.
//
// Contract under test:
//   - Drafts are assembled from REAL records only (lesson notes, the
//     teacher's own prior entries, graded assignments).
//   - The no-key scaffold contains only supplied facts — no invented
//     engagement, praise, or next steps.
//   - Gemini output is used only when it parses; every failure degrades
//     to the honest scaffold, labelled aiGenerated:false.
//   - The endpoint is teacher-only + ownership-checked, and a draft is
//     NEVER saved by generation — only the existing save path persists,
//     and only saving clears the placeholder flag.
//   - Placeholder entries older than 24h nudge the teacher exactly once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'commbook-draft-l4-test-secret';
process.env.DB_ENCRYPTION_KEY = 'commbook-draft-l4-test-key';
// Default state for this file: NO Gemini key (scaffold path). The Gemini
// HTTP test sets the key + stubs fetch explicitly and cleans up.
delete process.env.GEMINI_API_KEY;

const {
  assembleDraftFacts,
  buildScaffoldDraft,
  buildDraftPrompt,
  generateCommBookDraft,
  findStalePlaceholders,
  isRealEntry,
} = await import('../server/lib/commbookDraft.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `cb${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

let server;
let base;
const api = async (method, url, { token, body } = {}) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, text };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { if (server) server.close(); });

// ── Unit fixtures ───────────────────────────────────────────────────────────
const T1 = 'unit_teacher_1';
const fakeDb = (collections) => ({
  find: (name, fn = () => true) => (collections[name] || []).filter(fn),
});

const unitSession = {
  id: 'sess_unit',
  teacherId: T1,
  teacherName: 'Unit Teacher',
  parentId: 'unit_parent',
  studentName: 'Ada Lovelace',
  subject: 'Mathematics',
  slot: { day: 'Monday', time: '4:00 PM' },
  lessonNotes: {
    topic: 'Simultaneous equations',
    graspScore: 7,
    homework: 'Exercise 7C, Q1-6',
    homeworkDue: 'Friday',
    parentNotes: '',
  },
  communicationBook: { isPlaceholder: true, classSummary: '', topicsCovered: '', homework: '', studentEngagement: '', nextFocus: '' },
};

const unitCollections = {
  communication_books: [
    { id: 'cb_old_real', sessionId: 'sess_old', teacherId: T1, studentName: 'Ada Lovelace', isPlaceholder: false, classSummary: 'Ada mastered elimination last week.', topicsCovered: 'Elimination method', nextFocus: 'Simultaneous equations', createdAt: '2026-11-20T10:00:00.000Z' },
    { id: 'cb_old_ph', sessionId: 'sess_old2', teacherId: T1, studentName: 'Ada Lovelace', isPlaceholder: true, classSummary: '', topicsCovered: '', nextFocus: '', createdAt: '2026-11-22T10:00:00.000Z' },
    { id: 'cb_old_filler', sessionId: 'sess_old3', teacherId: T1, studentName: 'Ada Lovelace', isPlaceholder: false, classSummary: 'Class completed successfully. Good participation and curriculum focus.', topicsCovered: 'Maths', nextFocus: 'Should not surface', createdAt: '2026-11-21T10:00:00.000Z' },
    { id: 'cb_other_teacher', sessionId: 'sess_old4', teacherId: 'someone_else', studentName: 'Ada Lovelace', isPlaceholder: false, classSummary: 'Not this teacher.', topicsCovered: 'X', nextFocus: 'Y', createdAt: '2026-11-23T10:00:00.000Z' },
    { id: 'cb_other_student', sessionId: 'sess_old5', teacherId: T1, studentName: 'Other Kid', isPlaceholder: false, classSummary: 'Different student.', topicsCovered: 'X', nextFocus: 'Z', createdAt: '2026-11-23T10:00:00.000Z' },
  ],
  assignments: [
    { id: 'a1', studentName: 'Ada Lovelace', teacherId: T1, title: 'Algebra worksheet', status: 'Graded', grade: { score: 82, feedback: 'Careful with signs.' }, createdAt: '2026-11-19T10:00:00.000Z' },
    { id: 'a2', studentName: 'Ada Lovelace', teacherId: T1, title: 'Pending quiz', status: 'Submitted', grade: null, createdAt: '2026-11-24T10:00:00.000Z' },
    { id: 'a3', studentName: 'Ada Lovelace', teacherId: 'someone_else', title: 'Other teacher graded', status: 'Graded', grade: { score: 40 }, createdAt: '2026-11-24T10:00:00.000Z' },
  ],
};

// ── Unit: fact assembly ─────────────────────────────────────────────────────
test('facts: only the teacher’s own REAL prior entries and graded work are assembled', () => {
  const facts = assembleDraftFacts(fakeDb(unitCollections), unitSession);
  assert.equal(facts.priorEntries.length, 1, 'placeholder, legacy-filler, other-teacher and other-student entries are excluded');
  assert.equal(facts.priorEntries[0].topicsCovered, 'Elimination method');
  assert.equal(facts.recentAssessments.length, 1);
  assert.equal(facts.recentAssessments[0].score, 82);
  assert.equal(facts.lessonNotes.topic, 'Simultaneous equations');
  assert.equal(facts.existing, null, 'a placeholder entry is not "existing content"');
});

test('facts: a real existing entry is carried as existing content', () => {
  const s = { ...unitSession, communicationBook: { isPlaceholder: false, classSummary: 'Teacher wrote this.', topicsCovered: 'Graphs', homework: 'Q1', studentEngagement: '', nextFocus: 'Intercepts' } };
  const facts = assembleDraftFacts(fakeDb(unitCollections), s);
  assert.equal(facts.existing.classSummary, 'Teacher wrote this.');
});

// ── Unit: scaffold honesty ──────────────────────────────────────────────────
test('scaffold: built only from supplied facts — no invented engagement or praise', () => {
  const facts = assembleDraftFacts(fakeDb(unitCollections), unitSession);
  const draft = buildScaffoldDraft(facts);
  assert.match(draft.classSummary, /Simultaneous equations/);
  assert.match(draft.classSummary, /grasp score of 7/);
  assert.match(draft.classSummary, /Algebra worksheet/);
  assert.equal(draft.topicsCovered, 'Simultaneous equations');
  assert.equal(draft.homework, 'Exercise 7C, Q1-6 (due Friday)');
  assert.equal(draft.studentEngagement, '', 'engagement is the teacher’s judgement — never scaffolded');
  assert.equal(draft.nextFocus, 'Simultaneous equations', 'next focus may only carry over from the teacher’s own prior entry');
  const banned = ['excellent', 'outstanding', 'attentive', 'great progress', 'well done', 'impressive'];
  for (const word of banned) {
    assert.ok(!draft.classSummary.toLowerCase().includes(word), `scaffold must not invent "${word}"`);
  }
});

test('scaffold: with no notes and no history it asserts almost nothing', () => {
  const bare = { id: 's2', teacherId: T1, studentName: 'New Kid', subject: 'Biology', communicationBook: { isPlaceholder: true, classSummary: '' } };
  const draft = buildScaffoldDraft(assembleDraftFacts(fakeDb({ communication_books: [], assignments: [] }), bare));
  assert.equal(draft.classSummary, 'Biology lesson with New Kid.');
  assert.equal(draft.homework, '');
  assert.equal(draft.nextFocus, '');
  assert.equal(draft.studentEngagement, '');
});

test('scaffold: an existing real entry is preserved verbatim, not rewritten', () => {
  const s = { ...unitSession, communicationBook: { isPlaceholder: false, classSummary: 'Teacher wrote this.', topicsCovered: 'Graphs', homework: 'Q1', studentEngagement: '👍 Attentive & Cooperative', nextFocus: 'Intercepts' } };
  const draft = buildScaffoldDraft(assembleDraftFacts(fakeDb(unitCollections), s));
  assert.equal(draft.classSummary, 'Teacher wrote this.');
  assert.equal(draft.homework, 'Q1');
  assert.equal(draft.nextFocus, 'Intercepts');
});

test('prompt: instructs the model to use only the supplied facts', () => {
  const prompt = buildDraftPrompt(assembleDraftFacts(fakeDb(unitCollections), unitSession));
  assert.match(prompt, /ONLY the facts/);
  assert.match(prompt, /Do not invent/);
  assert.match(prompt, /Simultaneous equations/);
});

// ── Unit: generation paths ──────────────────────────────────────────────────
const geminiResponse = (payload) => ({
  json: async () => ({ candidates: [{ content: { parts: [{ text: typeof payload === 'string' ? payload : JSON.stringify(payload) }] } }] }),
});

test('generate: no key → scaffold, aiGenerated false', async () => {
  const r = await generateCommBookDraft({ db: fakeDb(unitCollections), session: unitSession, apiKey: '' });
  assert.equal(r.aiGenerated, false);
  assert.equal(r.source, 'scaffold');
  assert.match(r.draft.classSummary, /Simultaneous equations/);
});

test('generate: valid Gemini JSON → AI draft used', async () => {
  const modelDraft = { classSummary: 'Ada worked through simultaneous equations today.', topicsCovered: 'Simultaneous equations', studentEngagement: '', homework: 'Exercise 7C, Q1-6', nextFocus: '' };
  const fetchImpl = async () => geminiResponse(modelDraft);
  const r = await generateCommBookDraft({ db: fakeDb(unitCollections), session: unitSession, apiKey: 'k', fetchImpl });
  assert.equal(r.aiGenerated, true);
  assert.equal(r.source, 'gemini');
  assert.equal(r.draft.classSummary, modelDraft.classSummary);
});

test('generate: unparseable Gemini output → honest scaffold fallback', async () => {
  const fetchImpl = async () => geminiResponse('I am a language model and here is some prose, not JSON.');
  const r = await generateCommBookDraft({ db: fakeDb(unitCollections), session: unitSession, apiKey: 'k', fetchImpl });
  assert.equal(r.aiGenerated, false);
  assert.equal(r.source, 'scaffold');
});

test('generate: Gemini network failure → honest scaffold fallback', async () => {
  const fetchImpl = async () => { throw new Error('network down'); };
  const r = await generateCommBookDraft({ db: fakeDb(unitCollections), session: unitSession, apiKey: 'k', fetchImpl });
  assert.equal(r.aiGenerated, false);
  assert.equal(r.source, 'scaffold');
});

// ── Unit: stale placeholders ────────────────────────────────────────────────
test('stale placeholders: only own, unstamped, >24h placeholders qualify', () => {
  const now = new Date('2026-11-29T12:00:00.000Z');
  const cols = {
    communication_books: [
      { id: 'p_old', teacherId: T1, isPlaceholder: true, createdAt: '2026-11-27T12:00:00.000Z' },
      { id: 'p_fresh', teacherId: T1, isPlaceholder: true, createdAt: '2026-11-29T06:00:00.000Z' },
      { id: 'p_stamped', teacherId: T1, isPlaceholder: true, createdAt: '2026-11-27T12:00:00.000Z', placeholderNudgedAt: '2026-11-28T12:00:00.000Z' },
      { id: 'p_real', teacherId: T1, isPlaceholder: false, createdAt: '2026-11-27T12:00:00.000Z' },
      { id: 'p_other', teacherId: 'someone_else', isPlaceholder: true, createdAt: '2026-11-27T12:00:00.000Z' },
    ],
  };
  const stale = findStalePlaceholders(fakeDb(cols), T1, now);
  assert.deepEqual(stale.map(e => e.id), ['p_old']);
});

test('isRealEntry: placeholders and legacy filler are not real', () => {
  assert.equal(isRealEntry({ isPlaceholder: true, classSummary: 'x' }), false);
  assert.equal(isRealEntry({ isPlaceholder: false, classSummary: 'Class completed successfully. Good participation and curriculum focus.' }), false);
  assert.equal(isRealEntry({ isPlaceholder: false, classSummary: 'Real words.' }), true);
});

// ── HTTP behaviour ──────────────────────────────────────────────────────────
const TEACHER = `${RUN}_teacher`;
const OTHER_TEACHER = `${RUN}_other_teacher`;
const PARENT = `${RUN}_parent`;
const STUDENT = 'Draft Kid';

async function seedSessionWithPlaceholder() {
  const sessionId = `${RUN}_sess_draft`;
  await db.insert('sessions', {
    id: sessionId, parentId: PARENT, teacherId: TEACHER, teacherName: 'Draft Teacher',
    studentName: STUDENT, subject: 'Mathematics', status: 'Completed', clockLog: [],
    lessonNotes: { topic: 'Quadratic factorisation', graspScore: 8, homework: 'Page 54, Q1-8', homeworkDue: '', parentNotes: '' },
    communicationBook: {
      id: `${RUN}_cb_draft`, sessionId, parentId: PARENT, teacherId: TEACHER, studentName: STUDENT,
      subject: 'Mathematics', isPlaceholder: true, classSummary: '', homework: '', topicsCovered: '', studentEngagement: '', nextFocus: '',
      createdAt: new Date().toISOString(),
    },
  });
  await db.insert('communication_books', {
    id: `${RUN}_cb_draft`, sessionId, parentId: PARENT, teacherId: TEACHER, studentName: STUDENT,
    subject: 'Mathematics', isPlaceholder: true, classSummary: '', homework: '', topicsCovered: '', studentEngagement: '', nextFocus: '',
  });
  return sessionId;
}

test('endpoint: teacher gets a scaffold draft from real notes; NOTHING is saved', async () => {
  const sessionId = await seedSessionWithPlaceholder();
  const res = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId } });
  assert.equal(res.status, 200);
  assert.equal(res.json.aiGenerated, false);
  assert.equal(res.json.source, 'scaffold');
  assert.match(res.json.draft.classSummary, /Quadratic factorisation/);
  assert.equal(res.json.draft.homework, 'Page 54, Q1-8');
  assert.match(res.json.note, /not AI/);

  const storedSession = db.findOne('sessions', s => s.id === sessionId);
  assert.equal(storedSession.communicationBook.isPlaceholder, true, 'generation must not clear the placeholder');
  assert.equal(storedSession.communicationBook.classSummary, '', 'generation must not write the entry');
  const storedEntry = db.findOne('communication_books', cb => cb.sessionId === sessionId);
  assert.equal(storedEntry.isPlaceholder, true);
});

test('endpoint: entryId resolves to its session', async () => {
  const res = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(TEACHER, 'Teacher'), body: { entryId: `${RUN}_cb_draft` } });
  assert.equal(res.status, 200);
  assert.equal(res.json.sessionId, `${RUN}_sess_draft`);
});

test('endpoint: ownership and role are enforced', async () => {
  const sessionId = `${RUN}_sess_draft`;
  const other = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(OTHER_TEACHER, 'Teacher'), body: { sessionId } });
  assert.equal(other.status, 403);
  const parent = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(PARENT, 'Parent'), body: { sessionId } });
  assert.equal(parent.status, 403);
  const missing = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId: `${RUN}_nope` } });
  assert.equal(missing.status, 404);
  const anon = await api('POST', '/api/ai/commbook-draft', { body: { sessionId } });
  assert.equal(anon.status, 401);
});

test('endpoint: with a key and a stubbed Gemini, the AI draft is returned and labelled', async () => {
  const sessionId = `${RUN}_sess_draft`;
  const realFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = 'test-key';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      return geminiResponse({ classSummary: 'Draft Kid tackled quadratic factorisation with growing confidence in method.', topicsCovered: 'Quadratic factorisation', studentEngagement: '', homework: 'Page 54, Q1-8', nextFocus: 'Completing the square' });
    }
    return realFetch(url, opts);
  };
  try {
    const res = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId } });
    assert.equal(res.status, 200);
    assert.equal(res.json.aiGenerated, true);
    assert.equal(res.json.source, 'gemini');
    assert.match(res.json.draft.classSummary, /quadratic factorisation/);
    assert.match(res.json.note, /AI draft — review/);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.GEMINI_API_KEY;
  }
});

test('integration: only the SAVE path clears the placeholder, using the drafted text', async () => {
  const sessionId = `${RUN}_sess_draft`;
  const draftRes = await api('POST', '/api/ai/commbook-draft', { token: tokenFor(TEACHER, 'Teacher'), body: { sessionId } });
  const save = await api('POST', `/api/sessions/${sessionId}/communication-book`, {
    token: tokenFor(TEACHER, 'Teacher'),
    body: {
      classSummary: draftRes.json.draft.classSummary,
      topicsCovered: draftRes.json.draft.topicsCovered,
      homework: draftRes.json.draft.homework,
      studentEngagement: '👍 Attentive & Cooperative',
      nextFocus: draftRes.json.draft.nextFocus,
    },
  });
  assert.equal(save.status, 200);
  assert.equal(save.json.communicationBook.isPlaceholder, false);
  assert.match(save.json.communicationBook.classSummary, /Quadratic factorisation/);
});

// ── HTTP: placeholder nudge ─────────────────────────────────────────────────
test('nudge: a >24h placeholder notifies the teacher exactly once', async () => {
  const nudgeTeacher = `${RUN}_nudge_teacher`;
  await db.insert('users', { uid: nudgeTeacher, role: 'Teacher', email: `${nudgeTeacher}@test.local`, displayName: 'Nudge Teacher' });
  const old = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
  await db.insert('communication_books', {
    id: `${RUN}_cb_stale`, sessionId: `${RUN}_sess_stale`, parentId: PARENT, teacherId: nudgeTeacher,
    studentName: 'Stale Kid', subject: 'Physics', isPlaceholder: true, classSummary: '', homework: '', topicsCovered: '', studentEngagement: '', nextFocus: '',
    createdAt: old,
  });
  await db.insert('communication_books', {
    id: `${RUN}_cb_fresh`, sessionId: `${RUN}_sess_fresh`, parentId: PARENT, teacherId: nudgeTeacher,
    studentName: 'Fresh Kid', subject: 'Physics', isPlaceholder: true, classSummary: '', homework: '', topicsCovered: '', studentEngagement: '', nextFocus: '',
    createdAt: new Date().toISOString(),
  });

  const token = tokenFor(nudgeTeacher, 'Teacher');
  const first = await api('GET', `/api/notifications/${nudgeTeacher}`, { token });
  assert.equal(first.status, 200);
  const nudges1 = first.json.filter(n => n.type === 'commbook_report_pending');
  assert.equal(nudges1.length, 1, 'exactly one nudge, for the stale entry only');
  assert.match(nudges1[0].body, /Stale Kid/);

  const second = await api('GET', `/api/notifications/${nudgeTeacher}`, { token });
  const nudges2 = second.json.filter(n => n.type === 'commbook_report_pending');
  assert.equal(nudges2.length, 1, 'repeat loads must not re-notify');

  const stamped = db.findOne('communication_books', cb => cb.id === `${RUN}_cb_stale`);
  assert.ok(stamped.placeholderNudgedAt, 'entry is stamped so the nudge fires once');
  const fresh = db.findOne('communication_books', cb => cb.id === `${RUN}_cb_fresh`);
  assert.ok(!fresh.placeholderNudgedAt, 'fresh placeholders are not nudged yet');
});

// ── Source scans: UI wiring stays honest ────────────────────────────────────
test('TeacherDashboard: Draft with AI is wired and labelled, never auto-saves', async () => {
  const fs = await import('fs');
  const src = fs.readFileSync('src/components/TeacherDashboard.jsx', 'utf8');
  assert.ok(src.includes('/ai/commbook-draft'), 'editor must call the draft endpoint');
  assert.ok(src.includes('Draft with AI'), 'button label present');
  assert.ok(src.includes('AI draft — review before saving') || src.includes('AI draft — review'), 'AI drafts carry a review note');
  assert.ok(src.includes('Template draft from session notes — not AI'), 'scaffold drafts are labelled as not AI');
});
