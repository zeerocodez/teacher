// Link-preview cards (Emmanuel, 12 Dec 2026): home, /tutors directory
// and public teacher profiles each carry a complete OG/Twitter card
// with the branded 1200x630 image; non-public teachers leak nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readRepo = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const { buildTeacherMeta, buildDirectoryMeta, injectPageMeta, DEFAULT_OG_IMAGE } =
  await import('../server/lib/teacherMeta.js');

test('og: homepage card is complete with 1200x630 branded image', () => {
  const html = readRepo('index.html');
  for (const tag of [
    'property="og:type" content="website"',
    'property="og:url" content="https://eduvistar.com/"',
    'property="og:site_name" content="EduVistar Africa"',
    'property="og:image" content="https://eduvistar.com/assets/og-card.jpg"',
    'property="og:image:width" content="1200"',
    'property="og:image:height" content="630"',
    'property="og:image:alt"',
    'name="twitter:card" content="summary_large_image"',
    'name="twitter:image" content="https://eduvistar.com/assets/og-card.jpg"',
    'name="twitter:image:alt"'
  ]) assert.ok(html.includes(tag), `index.html missing ${tag}`);
  assert.ok(!html.includes('og-image.jpg'), 'retired green/terracotta card must stay gone');
  assert.ok(!html.includes('Public tutor grades'), 'grades are not parent-facing (9 Dec gate)');
});

test('og: shipped card is a real 1200x630 JPEG', () => {
  const bytes = fs.readFileSync(path.join(root, 'public/assets/og-card.jpg'));
  assert.equal(bytes[0], 0xff); assert.equal(bytes[1], 0xd8);
  // Walk JPEG segments to the SOF0/SOF2 frame header for dimensions.
  let i = 2, dims = null;
  while (i < bytes.length - 9) {
    if (bytes[i] !== 0xff) break;
    const marker = bytes[i + 1];
    const len = bytes.readUInt16BE(i + 2);
    if (marker === 0xc0 || marker === 0xc2) {
      dims = { height: bytes.readUInt16BE(i + 5), width: bytes.readUInt16BE(i + 7) };
      break;
    }
    i += 2 + len;
  }
  assert.deepEqual(dims, { width: 1200, height: 630 });
});

test('og: directory meta injects its own title/description/url', () => {
  const meta = buildDirectoryMeta();
  assert.equal(meta.url, 'https://eduvistar.com/tutors');
  assert.ok(meta.description.length <= 160);
  const out = injectPageMeta(readRepo('index.html'), meta);
  assert.ok(out.includes(`<title>${meta.title}</title>`));
  assert.ok(out.includes('property="og:url" content="https://eduvistar.com/tutors"'));
  assert.ok(out.includes('rel="canonical" href="https://eduvistar.com/tutors"'));
  assert.ok(out.includes('property="og:image:width" content="1200"'), 'default card keeps dimensions');
});

test('og: teacher meta uses photo when hosted, branded card otherwise', () => {
  const base = { name: 'Adaeze Okafor', username: 'adaeze', subjects: ['Mathematics'], location: 'Lagos' };
  const noPhoto = buildTeacherMeta(base);
  assert.equal(noPhoto.image, DEFAULT_OG_IMAGE);
  assert.equal(noPhoto.type, 'profile');
  const withPhoto = buildTeacherMeta({ ...base, avatar: 'https://res.cloudinary.com/x/adaeze.jpg' });
  assert.equal(withPhoto.image, 'https://res.cloudinary.com/x/adaeze.jpg');
  assert.ok(withPhoto.imageAlt.includes('Adaeze Okafor'));
  const out = injectPageMeta(readRepo('index.html'), withPhoto);
  assert.ok(out.includes('property="og:type" content="profile"'));
  assert.ok(out.includes('name="twitter:image" content="https://res.cloudinary.com/x/adaeze.jpg"'));
  assert.ok(!out.includes('og:image:width'), 'photo dimensions are not the card dimensions');
});

test('og: teacher preview route enforces the full public gate with 404', () => {
  const server = readRepo('server/server.js');
  assert.ok(server.includes('function isPublicTeacher(t)'), 'public gate helper exists');
  assert.ok(server.includes('isApprovedTeacher(t) && isRegistrationComplete(t)'));
  assert.ok(server.includes('t.featured !== false && t.hiddenByAdmin !== true'));
  assert.ok(server.includes('if (!isPublicTeacher(teacher) || !teacher.username) {\n      return res.status(404).send(template);'),
    'non-public teacher answers 404, no meta leak');
  assert.ok(server.includes("app.get('/tutors'"), 'directory page route exists');
  const vercel = JSON.parse(readRepo('vercel.json'));
  assert.ok(vercel.rewrites.some(r => r.source === '/tutors' && r.destination === '/api/index.js'));
});
