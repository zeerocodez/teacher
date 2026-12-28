import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isTransientGateStatus, gateStatusFromPayload, communicationBookSummary,
  classroomRoom, nextClassroomSession, templateLessonDraft, bioQualityTips, onboardingQuality,
} from '../src/utils/dngGaps.js';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

test('teacher gate: transient statuses retry, auth does not, server verdict wins', () => {
  assert.equal(isTransientGateStatus(503), true);
  assert.equal(isTransientGateStatus(429), true);
  assert.equal(isTransientGateStatus(401), false);
  assert.equal(isTransientGateStatus(403), false);
  assert.equal(gateStatusFromPayload({ teacher: { registrationComplete: true } }), 'complete');
  assert.equal(gateStatusFromPayload({ teacher: {} }), null);
  const app = read('../src/App.jsx');
  assert.match(app, /isTransientGateStatus/);
  assert.match(app, /attempt < 3/);
  assert.match(app, /Continue to my application/);
});

test('communication book summary dedupes and counts pending reports', () => {
  const sessions = [
    { id: 's1', status: 'Completed', subject: 'Maths', communicationBook: { classSummary: 'Fractions', homework: 'p.4' } },
    { id: 's2', status: 'Completed', subject: 'English' },
    { id: 's3', status: 'Scheduled' },
  ];
  const s = communicationBookSummary(sessions, [{ sessionId: 's1', classSummary: 'Fractions', homework: 'p.4' }]);
  assert.equal(s.noteCount, 1);
  assert.equal(s.homeworkCount, 1);
  assert.equal(s.pendingCount, 1);
  assert.equal(s.pendingReports[0].id, 's2');
});

test('classroom room: join link, start window, whiteboard fallback', () => {
  const now = Date.parse('2026-12-28T10:00:00Z');
  const soon = { id: 'a', status: 'Scheduled', slot: { startAt: '2026-12-28T10:10:00Z' }, classLink: 'https://meet.example/x' };
  assert.equal(classroomRoom(soon, {}, now).canStart, true);
  assert.equal(classroomRoom(soon, {}, now).label, 'Start classroom room');
  const noLink = classroomRoom({ ...soon, classLink: '' }, {}, now);
  assert.equal(noLink.hasJoinUrl, false);
  assert.match(noLink.label, /whiteboard/);
  assert.equal(nextClassroomSession([{ id: 'done', status: 'Completed' }, soon], now).id, 'a');
});

test('AI lesson/bio graceful: template labelled, never AI', () => {
  const d = templateLessonDraft({ subject: 'Maths', topic: 'Fractions', level: 'Primary 5' });
  assert.equal(d.aiAvailable, false);
  assert.match(d.draft.notes, /Not AI-generated/);
  assert.match(d.draft.objectives, /Fractions/);
  assert.ok(bioQualityTips('I teach.').length >= 3);
  const server = read('../server/server.js');
  assert.match(server, /\/api\/teachers\/lesson-draft/);
  assert.match(server, /aiAvailable: false/);
  assert.doesNotMatch(server.slice(server.indexOf("optimize-bio"), server.indexOf("optimize-bio") + 2600), /status\(500\)\.json\(\{ error: "Failed to optimize bio/);
});

test('onboarding quality meter gives one next action', () => {
  const q = onboardingQuality({ avatar: 'https://x/y.jpg', bio: 'x'.repeat(200), subjects: ['Maths'] });
  assert.equal(q.done, 3);
  assert.equal(q.next.key, 'levels');
  const dash = read('../src/components/TeacherDashboard.jsx');
  assert.match(dash, /Communication Book/);
  assert.match(dash, /Start classroom room|classroomRoom/);
  assert.match(dash, /onboardingQuality/);
  assert.match(dash, /optimize-bio/);
});
