import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSocialLinks, validateSocialUrl, hasAtLeastOneSocialLink, normaliseSocialLinks } from '../src/utils/socialLinks.js';
import { checkVideoDuration, checkPhotoDimensions } from '../src/utils/mediaStandards.js';
import { isRealTeacherVideo, getPlayableVideoSource } from '../src/utils/avatar.js';

test('social: at least one active profile is required — LinkedIn is not mandatory', () => {
  assert.equal(validateSocialLinks({}).valid, false);
  assert.equal(validateSocialLinks({ instagram: 'https://instagram.com/teacher.ada' }).valid, true);
  assert.equal(validateSocialLinks({ linkedin: 'https://www.linkedin.com/in/ada' }).valid, true);
  assert.equal(validateSocialLinks({ x: 'https://example.com/not-x' }).valid, false);
  assert.equal(validateSocialUrl('tiktok', 'https://www.tiktok.com/@ada').valid, true);
  assert.equal(validateSocialUrl('youtube', 'notaurl').valid, false);
});

test('social: legacy linkedin field is picked up and synced', () => {
  const links = normaliseSocialLinks({ linkedin: 'https://linkedin.com/in/ada' });
  assert.equal(links.linkedin, 'https://linkedin.com/in/ada');
  assert.equal(hasAtLeastOneSocialLink({ linkedin: 'https://linkedin.com/in/ada' }), true);
  assert.equal(hasAtLeastOneSocialLink({}), false);
});

test('video standard: 45-75 seconds only', () => {
  assert.equal(checkVideoDuration(60).ok, true);
  assert.equal(checkVideoDuration(45).ok, true);
  assert.equal(checkVideoDuration(75).ok, true);
  assert.equal(checkVideoDuration(20).ok, false);
  assert.equal(checkVideoDuration(180).ok, false);
  assert.equal(checkVideoDuration(NaN).ok, false);
});

test('photo standard: minimum 800x800', () => {
  assert.equal(checkPhotoDimensions(1200, 900).ok, true);
  assert.equal(checkPhotoDimensions(800, 800).ok, true);
  assert.equal(checkPhotoDimensions(480, 480).ok, false);
  assert.equal(checkPhotoDimensions(0, 0).ok, false);
});

test('video URLs: YouTube/Vimeo/direct files play; blob/data/placeholders do not', () => {
  assert.equal(isRealTeacherVideo('https://www.youtube.com/watch?v=abc123'), true);
  assert.equal(isRealTeacherVideo('https://youtu.be/abc123'), true);
  assert.equal(isRealTeacherVideo('https://vimeo.com/12345'), true);
  assert.equal(isRealTeacherVideo('https://res.cloudinary.com/x/intro.mp4'), true);
  assert.equal(isRealTeacherVideo('blob:http://localhost/xyz'), false);
  assert.equal(isRealTeacherVideo('data:video/mp4;base64,AAAA'), false);
  assert.equal(isRealTeacherVideo(''), false);
  assert.deepEqual(getPlayableVideoSource('https://www.youtube.com/watch?v=abc123XYZ'), { kind: 'youtube', src: 'https://www.youtube.com/embed/abc123XYZ' });
  assert.equal(getPlayableVideoSource('https://vimeo.com/98765').kind, 'vimeo');
  assert.equal(getPlayableVideoSource('blob:x'), null);
});
