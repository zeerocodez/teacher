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
