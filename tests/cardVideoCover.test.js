// Card video/cover regression tests (fix/card-video-cover).
// Emmanuel's screenshot showed every directory/marketplace teacher card
// wearing the SAME stock photo (apple on books) as its cover, with a bare
// unlabelled play icon for the intro video. Now:
//   - card covers come from the teacher's OWN media only — intro-video
//     first frame (or the video's own YouTube thumbnail), else their real
//     photo, else the branded gradient — via getTeacherCardCover();
//   - the play control is a labelled pill ("View teacher's intro video")
//     rendered ONLY for a real hosted intro video — since 4 Dec 2026 gated
//     on playability (hasPlayableIntroVideo), so a stored URL that cannot
//     play (entity-encoded, file-hosting page link) shows no button at all;
//   - the profile banner cover rejects a stock URL stored on the record.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const { getTeacherCardCover, isRealTeacherCover } = await import('../src/utils/avatar.js');

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const REAL_PHOTO = 'https://res.cloudinary.com/eduvistar/image/upload/teacher-photo.jpg';
const STOCK_PHOTO = 'https://images.unsplash.com/photo-1544717305-2782549b5136?q=80&w=600';

// ---------- cover priority: video first ----------

test('cover: a direct intro video file becomes the cover (first frame)', () => {
  const cover = getTeacherCardCover({ videoUrl: 'https://res.cloudinary.com/x/intro.mp4', avatar: REAL_PHOTO });
  assert.equal(cover.kind, 'video');
  assert.ok(cover.src.startsWith('https://res.cloudinary.com/x/intro.mp4'));
  assert.ok(cover.src.includes('#t=0.1'));
});

test('cover: a YouTube intro video uses the video\u2019s own thumbnail', () => {
  const cover = getTeacherCardCover({ videoUrl: 'https://www.youtube.com/watch?v=abc123XYZ', avatar: REAL_PHOTO });
  assert.equal(cover.kind, 'video-thumbnail');
  assert.equal(cover.src, 'https://i.ytimg.com/vi/abc123XYZ/hqdefault.jpg');
});

test('cover: Vimeo has no own still — falls through to the real photo', () => {
  const cover = getTeacherCardCover({ videoUrl: 'https://vimeo.com/12345', avatar: REAL_PHOTO });
  assert.deepEqual(cover, { kind: 'photo', src: REAL_PHOTO });
});

// ---------- cover priority: photo, then gradient ----------

test('cover: no video -> the teacher\u2019s real photo is the cover', () => {
  assert.deepEqual(getTeacherCardCover({ avatar: REAL_PHOTO }), { kind: 'photo', src: REAL_PHOTO });
  assert.deepEqual(getTeacherCardCover({ photoURL: REAL_PHOTO }), { kind: 'photo', src: REAL_PHOTO });
});

test('cover: a blob:/missing video never becomes a cover', () => {
  assert.deepEqual(getTeacherCardCover({ videoUrl: 'blob:https://eduvistar.com/xyz', avatar: REAL_PHOTO }), { kind: 'photo', src: REAL_PHOTO });
  assert.deepEqual(getTeacherCardCover({ videoUrl: 'data:video/mp4;base64,AAAA' }), { kind: 'gradient' });
  assert.deepEqual(getTeacherCardCover({ videoUrl: '' }), { kind: 'gradient' });
});

test('cover: stock/placeholder photos are rejected — gradient instead', () => {
  assert.deepEqual(getTeacherCardCover({ avatar: STOCK_PHOTO }), { kind: 'gradient' });
  assert.deepEqual(getTeacherCardCover({}), { kind: 'gradient' });
  assert.deepEqual(getTeacherCardCover(null), { kind: 'gradient' });
  assert.deepEqual(getTeacherCardCover(undefined), { kind: 'gradient' });
});

// ---------- profile banner cover authenticity ----------

test('isRealTeacherCover: own uploads pass, stock/blob do not', () => {
  assert.equal(isRealTeacherCover('https://res.cloudinary.com/x/cover.jpg'), true);
  assert.equal(isRealTeacherCover('/uploads/cover_123.jpg'), true);
  assert.equal(isRealTeacherCover(STOCK_PHOTO), false);
  assert.equal(isRealTeacherCover('https://images.unsplash.com/photo-1503676260728-1c00da094a0b'), false);
  assert.equal(isRealTeacherCover('blob:https://eduvistar.com/xyz'), false);
  assert.equal(isRealTeacherCover(''), false);
  assert.equal(isRealTeacherCover(undefined), false);
});

// ---------- source scans: cards ----------

test('marketplace cards: no stock cover, labelled play pill gated on a real video', () => {
  const src = readSrc('src/components/Marketplace.jsx');
  assert.ok(!src.includes('unsplash'), 'Marketplace must not reference stock photography');
  assert.ok(!src.includes('photo-1544717305'), 'the shared apple/books stock cover must be gone');
  assert.ok(!src.includes('teacher.coverImage ||'), 'no coverImage-with-stock-fallback on cards');
  assert.ok(src.includes('getTeacherCardCover(teacher)'), 'cover resolves through the own-media helper');
  // Gate re-pinned 4 Dec 2026 (intro-video entity fix): the play control is
  // now gated on PLAYABILITY (hasPlayableIntroVideo), not mere presence of a
  // hosted URL — an entity-encoded or page-link URL renders no dead button.
  assert.ok(src.includes('hasPlayableIntroVideo(teacher)'), 'play control gated on a playable video');
  assert.ok(src.includes("View teacher's intro video"), 'play control carries the visible label');
  assert.ok(src.includes('aria-label="View teacher\'s intro video"'), 'play control carries the aria-label');
});

test('directory cards: labelled play chip gated on a real video, no bare icon button', () => {
  const src = readSrc('src/components/TutorDirectory.jsx');
  assert.ok(!src.includes('unsplash'), 'TutorDirectory must not reference stock photography');
  // Gate re-pinned 4 Dec 2026 (intro-video entity fix): see the marketplace
  // pin above — playability gate, not presence.
  assert.ok(src.includes('hasPlayableIntroVideo(tutor)'), 'play control gated on a playable video');
  assert.ok(src.includes("View teacher's intro video"), 'play control carries the visible label');
  assert.ok(!src.includes('title="Watch Introduction Video"'), 'the old bare icon-only control is gone');
});

test('profile banner: a stored stock cover URL is rejected for the gradient', () => {
  const src = readSrc('src/components/TeacherPublicProfile.jsx');
  assert.ok(src.includes('isRealTeacherCover(teacher.coverImage)'), 'banner cover gated on authenticity');
});
