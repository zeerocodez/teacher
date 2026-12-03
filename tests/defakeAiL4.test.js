// L4-1 de-fake regression tests.
// Nothing in the product may present canned, random or phantom output as
// AI. Covers the eight items from the AI/automation audit §8 that the
// de-fake pass addresses:
//   1. TeacherDashboard fake "Generate Gemini Report" button -> real path
//   2. Bio optimizer no-key fallback re-badging the teacher's own bio
//   3. "Gemini Suggest" random assignment picker -> honest templates
//   4. Real report's error path inserting canned text as the report
//   5. Admin vetting phantom pre-check fields -> real computed checks
//   6. Credential modal fabricated Gemini attribution + hard-coded date
//   7. Communication Book auto-filler -> flagged system placeholders
//   8. Email "SECURED BY GEMINI AI" footer + parent card "Every Monday"
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = ['defake', 'l4', 'test', 'secret'].join('-');
process.env.DB_ENCRYPTION_KEY = 'defake-l4-test-key';
// The de-fake paths under test are precisely the NO-KEY behaviours.
delete process.env.GEMINI_API_KEY;

const { computeVettingPrechecks } = await import('../src/utils/vettingPrechecks.js');
const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `df${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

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

const TEACHER = `${RUN}_teacher`;
const PARENT = `${RUN}_parent`;

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { if (server) server.close(); });

// ---------- unit: real vetting pre-checks ----------
test('prechecks: document presence counts only real hosted URLs', () => {
  const t = {
    uid: 't1', name: 'Adaeze Obi', email: 'adaeze@test.local', bio: 'x'.repeat(40),
    govIdUrl: 'https://files.example/id.pdf', degreeUrl: 'blob:http://local/123', cvUrl: '',
  };
  const r = computeVettingPrechecks(t, []);
  assert.equal(r.documents.id, true);
  assert.equal(r.documents.degree, false, 'blob: URL must never count as an uploaded document');
  assert.equal(r.documents.cv, false);
  assert.equal(r.documents.uploaded, 1);
  assert.deepEqual(r.documents.missing, ['Degree / qualification', 'CV']);
});

test('prechecks: bio is measured against the shared minimum', () => {
  const short = computeVettingPrechecks({ uid: 't2', bio: 'Too short' }, []);
  assert.equal(short.bio.meetsMinimum, false);
  assert.equal(short.bio.minChars, 25);
  const ok = computeVettingPrechecks({ uid: 't3', bio: 'A proper teaching bio with real detail.' }, []);
  assert.equal(ok.bio.meetsMinimum, true);
});

test('prechecks: duplicate signals come from real pool data, self excluded', () => {
  const t = { uid: 't4', id: 't4', name: 'Bala Musa', email: 'bala@test.local', whatsapp: '+234 801 234 5678', bio: '' };
  const pool = [
    t, // self — must be excluded
    { uid: 'u9', name: 'Someone Else', email: 'bala@test.local' },
    { uid: 'u10', displayName: 'Other Person', phone: '2348012345678' },
    { uid: 'u11', name: 'Bala Musa', email: 'different@test.local' },
    { uid: 'u12', name: 'Unrelated', email: 'none@test.local', phone: '999' },
  ];
  const r = computeVettingPrechecks(t, pool);
  const types = r.duplicates.map(d => d.type).sort();
  assert.deepEqual(types, ['email', 'name', 'phone']);
});

// ---------- behaviour: bio optimizer without a key is honest ----------
test('optimize-bio without GEMINI_API_KEY returns the bio unchanged, flagged unavailable', async () => {
  const bio = 'I teach mathematics in Lagos with ten years of WAEC experience.';
  const res = await api('POST', '/api/teachers/optimize-bio', { token: tokenFor(TEACHER, 'Teacher'), body: { bio } });
  assert.equal(res.status, 200);
  assert.equal(res.json.aiAvailable, false);
  assert.equal(res.json.optimized, bio, 'bio must come back byte-identical');
  assert.ok(!res.text.includes('[AI Optimized]'), 'response must not carry AI branding');
  assert.ok(!res.text.includes('Key Strengths'), 'response must not invent strengths');
});

// ---------- behaviour: Communication Book placeholders ----------
test('completing a session with no teacher note creates a flagged placeholder, not filler', async () => {
  const sessionId = `${RUN}_sess_blank`;
  await db.insert('sessions', { id: sessionId, parentId: PARENT, teacherId: TEACHER, studentName: 'Kid A', subject: 'Mathematics', status: 'Scheduled', clockLog: [] });
  const res = await api('POST', `/api/sessions/${sessionId}/complete`, { token: tokenFor(TEACHER, 'Teacher'), body: {} });
  assert.equal(res.status, 200);
  const book = res.json.communicationBook;
  assert.equal(book.isPlaceholder, true);
  assert.equal(book.classSummary, '');
  assert.equal(book.studentEngagement, '');
  assert.ok(!JSON.stringify(book).includes('Good participation and curriculum focus'));
  const stored = db.findOne('communication_books', cb => cb.sessionId === sessionId);
  assert.equal(stored.isPlaceholder, true);
});

test('completing a session WITH a teacher note keeps the real words and clears the flag', async () => {
  const sessionId = `${RUN}_sess_real`;
  await db.insert('sessions', { id: sessionId, parentId: PARENT, teacherId: TEACHER, studentName: 'Kid B', subject: 'Physics', status: 'Scheduled', clockLog: [] });
  const res = await api('POST', `/api/sessions/${sessionId}/complete`, {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { classSummary: 'We finished quadratic equations; Kid B solved the hard set unaided.', topicsCovered: 'Quadratics', homework: 'Page 54, Q1-8' },
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.communicationBook.isPlaceholder, false);
  assert.match(res.json.communicationBook.classSummary, /quadratic equations/);
});

test('writing a real note over a placeholder replaces it and clears the flag', async () => {
  const sessionId = `${RUN}_sess_upgrade`;
  await db.insert('sessions', { id: sessionId, parentId: PARENT, teacherId: TEACHER, studentName: 'Kid C', subject: 'Chemistry', status: 'Scheduled', clockLog: [] });
  const done = await api('POST', `/api/sessions/${sessionId}/complete`, { token: tokenFor(TEACHER, 'Teacher'), body: {} });
  assert.equal(done.json.communicationBook.isPlaceholder, true);
  const upd = await api('POST', `/api/sessions/${sessionId}/communication-book`, {
    token: tokenFor(TEACHER, 'Teacher'),
    body: { classSummary: 'Balanced the first redox equations today.', topicsCovered: 'Redox', homework: '', nextFocus: 'Electrolysis' },
  });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.communicationBook.isPlaceholder, false);
  assert.match(upd.json.communicationBook.classSummary, /redox equations/);
});

// ---------- source scans: the fake patterns stay banned ----------
test('TeacherDashboard: no fake report, no canned error report, no Gemini-branded random picker', () => {
  const src = readSrc('src/components/TeacherDashboard.jsx');
  assert.ok(!src.includes('[AI Generated Report'), 'canned fake report text must not return');
  assert.ok(!src.includes('Initial curriculum diagnosis'), 'canned fake report body must not return');
  assert.ok(!src.includes('Excellent comprehension'), 'error path must not fabricate a report');
  assert.ok(!src.includes('handleGenerateReport'), 'fake report handler must stay deleted');
  assert.ok(!src.includes('Gemini Suggestion') && !src.includes('handleGeminiSuggest'), 'random picker must not carry Gemini branding');
  assert.ok(src.includes('Suggested Template'), 'templates must be labelled as templates');
  assert.ok(src.includes('handleGenerateAiReport(roster[0]'), 'roster report button must call the real report path');
});

test('server: bio optimizer never re-badges, session completion has no filler defaults', () => {
  const src = readSrc('server/server.js');
  assert.ok(!src.includes('[AI Optimized]'), 'no-key bio path must not brand output as AI');
  assert.ok(!src.includes('Elite Pedagogical Instructor'), 'invented bio template must not return');
  assert.ok(!src.includes("'Class conducted successfully.'"), 'comm-book update route filler default must not return');
  assert.ok(!src.includes("|| 'Attentive & Engaged'"), 'invented engagement assessment must not return');
  assert.ok(src.includes('aiAvailable: false'), 'no-key bio path must signal AI unavailability');
  assert.ok(src.includes('isPlaceholder: !teacherWroteNote'), 'placeholder flagging must stay in the complete route');
});

test('AdminDashboard: phantom pre-check reads and fabricated credential claims stay banned', () => {
  const src = readSrc('src/components/AdminDashboard.jsx');
  assert.ok(!src.includes('selectedApp.geminiBioScore'), 'phantom bio score read must not return');
  assert.ok(!src.includes('selectedApp.idMatch'), 'phantom ID match read must not return');
  assert.ok(!src.includes('selectedApp.duplicateCheck'), 'phantom duplicate read must not return');
  assert.ok(!src.includes('app.geminiBioScore') && !src.includes('app.idMatch') && !src.includes('app.duplicateCheck'), 'phantom mapping plumbing must not return');
  assert.ok(!src.includes('Pedagogy Check Core'), 'fabricated Gemini verification attribution must not return');
  assert.ok(!src.includes('2026-06-10 Verified'), 'hard-coded verification date must not return');
  assert.ok(src.includes('computeVettingPrechecks'), 'panel must use the real computed checks');
  // RE-PINNED 3 Dec 2026 (admin simplification Phase 3): the credential
  // viewer modal — whose honest "Verification details not recorded"
  // fallback this assertion pinned — was removed with the fake/dead
  // panels: no caller anywhere ever set a credential, so the modal
  // could never open. The honesty requirement survives as a ban.
  assert.ok(!src.includes('viewingCredential'), 'the caller-less credential viewer modal must not return');
  const server = readSrc('server/server.js');
  assert.ok(!server.includes('t.geminiBioScore') && !server.includes('t.idMatch') && !server.includes('t.duplicateCheck'), 'server must not re-emit phantom fields');
});

test('email footer and parent AI card make no undeliverable claims', () => {
  const email = readSrc('server/services/email.js');
  assert.ok(!email.includes('SECURED BY GEMINI AI'), 'email footer must not claim Gemini security');
  const parent = readSrc('src/components/ParentDashboard.jsx');
  assert.ok(!parent.includes('Every Monday Morning'), 'no Monday delivery exists — the claim must not return');
  assert.ok(parent.includes('Generated on demand'), 'card must describe the real on-demand behaviour');
  assert.ok(parent.includes('isPlaceholderCbEntry'), 'parent view must distinguish placeholders from teacher-written entries');
  assert.ok(parent.includes('Report pending'), 'placeholder entries must render as pending, not as teacher words');
});
