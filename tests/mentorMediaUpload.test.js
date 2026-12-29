// Mentor application video/photo upload fix (29 Dec 2026): public
// form must upload directly to Blob with a scoped token — never the
// authenticated /api/upload fallback that stranded applicants.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mentorMediaTokenOptions, MENTOR_VIDEO_MAX_BYTES } from '../server/lib/mentorMediaUpload.js';

test('video token is scoped to video types, 100MB, mentorvideo pathname', () => {
  const o = mentorMediaTokenOptions('mentorvideo-1234567890-abcd1234-intro.mp4', JSON.stringify({ kind: 'video' }));
  assert.deepEqual(o.allowedContentTypes, ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v']);
  assert.equal(o.maximumSizeInBytes, MENTOR_VIDEO_MAX_BYTES);
  assert.equal(o.addRandomSuffix, false);
});

test('photo token is scoped to images and 2MB', () => {
  const o = mentorMediaTokenOptions('mentorphoto-1234567890-abcd1234-me.jpg', JSON.stringify({ kind: 'photo' }));
  assert.ok(o.allowedContentTypes.includes('image/jpeg'));
  assert.equal(o.maximumSizeInBytes, 2 * 1024 * 1024);
});

test('rejects wrong kind, traversal, doc names and bad extensions', () => {
  assert.throws(() => mentorMediaTokenOptions('mentorvideo-1-abcd1234-x.mp4', JSON.stringify({ kind: 'cv' })));
  assert.throws(() => mentorMediaTokenOptions('../mentorvideo-1234567890-abcd1234-x.mp4', JSON.stringify({ kind: 'video' })));
  assert.throws(() => mentorMediaTokenOptions('doc-mentorcv-123-x.pdf', JSON.stringify({ kind: 'video' })));
  assert.throws(() => mentorMediaTokenOptions('mentorvideo-1234567890-abcd1234-x.html', JSON.stringify({ kind: 'video' })));
  assert.throws(() => mentorMediaTokenOptions('mentorphoto-1234567890-abcd1234-x.mp4', JSON.stringify({ kind: 'photo' })));
});

test('public mentor form uses direct Blob upload, not authenticated helper', () => {
  const form = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  assert.ok(form.includes('uploadMentorMedia'));
  assert.ok(!form.includes('uploadFileHosted'));
  assert.ok(form.includes('up to 100MB'));
  const client = fs.readFileSync(new URL('../src/utils/mentorMediaUpload.js', import.meta.url), 'utf8');
  assert.ok(client.includes("handleUploadUrl: '/api/mentorship/mentors/media-upload'"));
  assert.ok(client.includes('multipart'));
  const routes = fs.readFileSync(new URL('../server/routes/mentorship.js', import.meta.url), 'utf8');
  assert.ok(routes.includes("'/mentors/media-upload'"));
});
