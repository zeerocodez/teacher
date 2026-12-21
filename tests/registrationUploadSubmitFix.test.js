// 21 Dec 2026 registrant feedback: "not submitting, photo not uploading".
// Pins: photo always compressed before upload; Cloudinary failure falls
// back to server; oversize/session errors are actionable; submit has a
// timeout, safe JSON parsing and a visible disabled-reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
const media = read('../src/utils/mediaStandards.js');
const upload = read('../src/utils/upload.js');
const onboarding = read('../src/components/TeacherOnboarding.jsx');
const server = read('../server/server.js');

test('photo is always re-encoded capped (phone photos fit the upload ceiling)', () => {
  assert.match(media, /PHOTO_UPLOAD_MAX_SIDE = 1200/);
  assert.match(media, /Math\.min\(cropSide, PHOTO_UPLOAD_MAX_SIDE\)/);
  assert.doesNotMatch(media, /zoom <= 1 && rot === 0/);
  assert.match(onboarding, /compressed automatically/);
  assert.match(onboarding, /image\/heic/);
});

test('cloudinary failure falls back to server upload; errors are actionable', () => {
  assert.match(upload, /return await serverUpload\(file, \{ type, purpose \}\)/);
  assert.match(upload, /SERVER_UPLOAD_MAX_BYTES/);
  assert.match(upload, /res\.status === 413/);
  assert.match(upload, /session has expired/);
  assert.match(upload, /AbortSignal\.timeout\(90000\)/);
});

test('submit cannot hang or fail silently', () => {
  assert.match(onboarding, /AbortSignal\.timeout\(60000\)/);
  assert.match(onboarding, /response\.json\(\)\.catch/);
  assert.match(onboarding, /tick the agreement box/);
  assert.match(server, /entity\.too\.large/);
});
