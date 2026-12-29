import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveOwnTeacherRecord, canonicaliseRequestedUid } from '../server/lib/teacherRecordResolution.js';
import { resolveUserRecord } from '../server/lib/userResolution.js';
import fs from 'node:fs';

const mkDb = (data) => ({ findOne: (col, fn) => (data[col] || []).find(fn) || null });

test('own record resolves by canonical uid, storage id, verified email', () => {
  const db = mkDb({ teachers: [{ uid: 'user_123', id: 'doc9', email: 'Joy@Example.com' }] });
  assert.equal(resolveOwnTeacherRecord(db, { uid: 'user_123' }).id, 'doc9');
  assert.equal(resolveOwnTeacherRecord(db, { uid: 'doc9' }).uid, 'user_123');
  assert.equal(resolveOwnTeacherRecord(db, { uid: 'firebaseXYZ', email: 'joy@example.com' }).uid, 'user_123');
  assert.equal(resolveOwnTeacherRecord(db, { uid: 'firebaseXYZ', email: 'other@example.com' }), null);
});

test('presented uid canonicalises unless it belongs to another user', () => {
  const db = mkDb({ users: [{ uid: 'user_123', email: 'joy@example.com' }, { uid: 'user_999', email: 'x@example.com' }] });
  const caller = { uid: 'user_123', email: 'joy@example.com' };
  assert.deepEqual(canonicaliseRequestedUid(db, caller, 'user_123', resolveUserRecord), { ok: true, uid: 'user_123' });
  assert.deepEqual(canonicaliseRequestedUid(db, caller, 'firebaseXYZ', resolveUserRecord), { ok: true, uid: 'user_123' });
  assert.equal(canonicaliseRequestedUid(db, caller, 'user_999', resolveUserRecord).ok, false);
});

test('onboarding loads token-resolved record, server exposes it', () => {
  const jsx = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /teachers\/application-record/);
  assert.doesNotMatch(jsx, /teachers\/dashboard\/\$\{currentUser\.uid\}/);
  const server = fs.readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  assert.match(server, /\/api\/teachers\/application-record/);
  assert.match(server, /canonicaliseRequestedUid/);
});

test('autosave and submit resolve same own record as application-record (Glory)', () => {
  const server = fs.readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  const autosave = server.slice(server.indexOf("/api/teachers/application-autosave"), server.indexOf("/api/teachers/onboard"));
  assert.match(autosave, /resolveOwnTeacherRecord\(db, req\.user\)/);
  const onboard = server.slice(server.indexOf("/api/teachers/onboard"), server.indexOf("/api/teachers/onboard") + 12000);
  assert.match(onboard, /resolveOwnTeacherRecord\(db, req\.user\)/);
  assert.match(onboard, /t\.id !== teacher\.id/);
  const jsx = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /session has expired/);
});

test('duplicate user records under one email canonicalise (Joy submit)', () => {
  const db = { findOne: (col, fn) => ({ users: [
    { uid: 'user_A', id: 'user_A', email: 'joy@example.com', role: 'Teacher' },
    { uid: 'user_B', id: 'user_B', email: 'Joy@Example.com', role: 'Teacher' },
    { uid: 'user_X', id: 'user_X', email: 'other@example.com' },
  ], teachers: [] }[col] || []).find(fn) || null,
  find: (col, fn) => ({ users: [], teachers: [] }[col] || []).filter(fn || (() => true)) };
  const caller = { uid: 'user_A', email: 'joy@example.com' };
  assert.deepEqual(canonicaliseRequestedUid(db, caller, 'user_B', resolveUserRecord), { ok: true, uid: 'user_A' });
  assert.equal(canonicaliseRequestedUid(db, caller, 'user_X', resolveUserRecord).ok, false);
});

test('own teacher storage id canonicalises, another tutor record denied', () => {
  const teachers = [
    { uid: 'user_A', id: 'docJoy', email: 'joy@example.com', name: 'Joy' },
    { uid: 'user_X', id: 'docX', email: 'other@example.com', name: 'X' },
  ];
  const db = { findOne: (col, fn) => (col === 'teachers' ? teachers : []).find(fn) || null,
    find: (col, fn) => (col === 'teachers' ? teachers : []).filter(fn || (() => true)) };
  const caller = { uid: 'user_A', email: 'joy@example.com' };
  assert.deepEqual(canonicaliseRequestedUid(db, caller, 'docJoy', resolveUserRecord), { ok: true, uid: 'user_A' });
  assert.equal(canonicaliseRequestedUid(db, caller, 'docX', resolveUserRecord).ok, false);
});

test('duplicate teacher records resolve deterministically to the completed one', () => {
  const blank = { uid: 'user_B', id: 'docBlank', email: 'joy@example.com', status: 'onboarding' };
  const complete = { uid: 'user_A', id: 'docFull', email: 'joy@example.com', name: 'Akhaze Joy', username: 'joy', whatsapp: '0803', bio: 'x'.repeat(80), rate: 400000, subjects: ['Maths'], qualification: 'B.Ed', interviewAnswer: 'y'.repeat(80), introVideoUploadUrl: 'https://x/v.mp4', avatar: 'https://x/a.jpg', status: 'pending_approval' };
  for (const order of [[blank, complete], [complete, blank]]) {
    const db = { find: (col, fn) => (col === 'teachers' ? order : []).filter(fn || (() => true)),
      findOne: (col, fn) => (col === 'teachers' ? order : []).find(fn) || null };
    assert.equal(resolveOwnTeacherRecord(db, { uid: 'firebaseXYZ', email: 'joy@example.com' }).id, 'docFull');
  }
});

test('submit/autosave/profile trust token identity, agreement recorded', () => {
  const server = fs.readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  for (const route of ['/api/teachers/profile', '/api/teachers/application-autosave', '/api/teachers/onboard']) {
    const line = server.split('\n').find(l => l.includes(`'${route}'`));
    assert.ok(line && line.includes('requireOwnerOrAdmin'), `${route} keeps ownership guard`);
  }
  assert.match(server, /const uid = req\.user\.role === 'Admin' \? req\.body\?\.uid : req\.user\.uid/);
  assert.match(server, /agreedToTerms === false/);
  assert.match(server, /agreementAcceptedAt/);
  const jsx = fs.readFileSync(new URL('../src/components/TeacherOnboarding.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /agreedToTerms,\n/);
});
