import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSocialLinks, validateSocialUrl, hasAtLeastOneSocialLink, normaliseSocialLinks, normalizeSocialUrl, normalizeSocialLinks, socialLinkHref } from '../src/utils/socialLinks.js';
import { checkVideoDuration, checkPhotoDimensions } from '../src/utils/mediaStandards.js';
import { isRealTeacherVideo, getPlayableVideoSource } from '../src/utils/avatar.js';

test('social: at least one active profile is required — LinkedIn is not mandatory', () => {
  assert.equal(validateSocialLinks({}).valid, false);
  assert.equal(validateSocialLinks({ instagram: 'https://instagram.com/teacher.ada' }).valid, true);
  assert.equal(validateSocialLinks({ linkedin: 'https://www.linkedin.com/in/ada' }).valid, true);
  assert.equal(validateSocialLinks({ x: 'https://example.com/not-x' }).valid, true, 'any platform/link counts');
  assert.equal(validateSocialUrl('tiktok', 'https://www.tiktok.com/@ada').valid, true);
  assert.equal(validateSocialUrl('youtube', '@notaurl').valid, true, 'plain handle counts');
});

test('social: scheme-less URLs are normalised to canonical https:// URLs', () => {
  assert.equal(normalizeSocialUrl('www.linkedin.com/in/name'), 'https://www.linkedin.com/in/name');
  assert.equal(normalizeSocialUrl('linkedin.com/in/name'), 'https://linkedin.com/in/name');
  assert.equal(normalizeSocialUrl('  instagram.com/ada  '), 'https://instagram.com/ada', 'surrounding whitespace is trimmed');
  assert.equal(normalizeSocialUrl('https://www.linkedin.com/in/name'), 'https://www.linkedin.com/in/name', 'full URLs pass through byte-identical');
  assert.equal(normalizeSocialUrl('http://x.com/ada'), 'http://x.com/ada', 'an existing http:// scheme is preserved');
  assert.equal(normalizeSocialUrl(''), '');
  assert.equal(normalizeSocialUrl('   '), '');
  assert.equal(normalizeSocialUrl(undefined), '');
  assert.deepEqual(
    normalizeSocialLinks({ linkedin: 'www.linkedin.com/in/a', instagram: '', x: 'x.com/a' }),
    { linkedin: 'https://www.linkedin.com/in/a', instagram: '', x: 'https://x.com/a' }
  );
});

test('social: scheme-less input validates; wrong-platform and junk input still rejected', () => {
  assert.equal(validateSocialLinks({ linkedin: 'www.linkedin.com/in/ada' }).valid, true);
  assert.equal(validateSocialLinks({ instagram: 'instagram.com/teacher.ada' }).valid, true);
  assert.equal(validateSocialUrl('tiktok', 'www.tiktok.com/@ada').valid, true);
  assert.equal(validateSocialUrl('youtube', 'youtu.be/abc123').valid, true);
  assert.equal(validateSocialLinks({ linkedin: 'www.instagram.com/not-linkedin' }).valid, true, 'any platform counts, no host whitelist');
  assert.equal(validateSocialLinks({ x: 'example.com/not-x' }).valid, true);
  assert.equal(validateSocialUrl('other', 'Snapchat @ada').valid, true, 'free-text platform + handle counts');
  assert.equal(validateSocialUrl('instagram', 'ftp://instagram.com/ada').valid, false, 'non-http(s) schemes are still rejected');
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

test('social: Facebook every format + any handle accepted (15 Dec 2026)', () => {
  for (const v of ['facebook.com/ada','www.facebook.com/ada','m.facebook.com/ada','https://facebook.com/profile.php?id=123','fb.com/ada','http://facebook.com/ada','@ada.teacher','Snapchat @ada']) {
    assert.equal(validateSocialLinks({ facebook: v }).valid, true, v);
  }
  assert.equal(normalizeSocialUrl('facebook.com/ada'), 'https://facebook.com/ada');
  assert.equal(normalizeSocialUrl('@ada'), '@ada', 'handle stays a handle');
  assert.equal(socialLinkHref('facebook.com/ada'), 'https://facebook.com/ada');
  assert.equal(socialLinkHref('@ada'), null, 'handle renders as text, not a broken link');
  assert.equal(validateSocialLinks({ other: 'javascript:alert(1)' }).valid, false);
  assert.equal(validateSocialLinks({ snapchat: '@ada' }).valid, true, 'unlisted platform key counts');
  assert.deepEqual(normaliseSocialLinks({ socialLinks: { snapchat: '@ada', facebook: 'facebook.com/ada' } }),
    { snapchat: '@ada', facebook: 'https://facebook.com/ada' });
});
