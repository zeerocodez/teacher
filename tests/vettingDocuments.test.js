// Regression tests for the admin vetting document bug: the Vetting
// Dossier's View/Download links existed, but clicking one bounced the
// admin back to the home page. Root cause: vercel.json rewrote only
// /api/* and /auth/* to the Express function — /uploads/* fell into the
// SPA catch-all (/(.*) -> /index.html), so the request never reached
// the authenticated uploadsGuard in server/server.js at all.
//
// These tests pin:
//  1. vercel.json routes /uploads/* to the API function, BEFORE the
//     SPA catch-all.
//  2. The server guard itself: protected documents (owner-bound
//     `doc-<uid>-...` names, and files referenced from a teacher's
//     vetting fields) are served ONLY to the owner or an Admin —
//     unauthenticated and stranger requests are rejected; public media
//     stays public.
//  3. No token-in-URL document links anywhere in the admin UI. (The
//     dossier document viewer itself was retired 5 Dec 2026 — the new
//     application collects no document uploads — but stored documents
//     remain behind the guard pinned in 1–2.)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import path from 'node:path';

process.env.VERCEL = '1';
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = '<redacted>';
process.env.DB_ENCRYPTION_KEY = 'vetting-documents-test-key';
delete process.env.GEMINI_API_KEY;

const { db } = await import('../server/db.js');
const serverModule = await import('../server/server.js');
const app = serverModule.default;

const SECRET = process.env.JWT_SECRET;
const RUN = `vd${Date.now().toString(36)}`;
const tokenFor = (uid, role) => jwt.sign({ uid, role, email: `${uid}@test.local` }, SECRET, { expiresIn: '1h' });

const ADMIN = `${RUN}admin`;
const OWNER = `${RUN}owner`;
const OWNER2 = `${RUN}owner2`;
const STRANGER = `${RUN}stranger`;

// With VERCEL=1 the server serves uploads from /tmp/uploads.
const UPLOADS_DIR = path.join('/tmp', 'uploads');
const DOC_FILE = `doc-${OWNER}-1700000000000-cv.pdf`;           // owner-bound document name
const DEGREE_FILE = `${RUN}_1700000000000_degree.pdf`;          // referenced from a teacher record
const PUBLIC_FILE = `${RUN}_1700000000000_avatar.png`;          // ordinary public media
const DOC_BODY = '%PDF-1.4 vetting-documents-test cv';
const DEGREE_BODY = '%PDF-1.4 vetting-documents-test degree';

let server;
let base;
const get = async (url, { token, queryToken } = {}) => {
  const full = queryToken ? `${url}?token=${encodeURIComponent(queryToken)}` : url;
  const res = await fetch(`${base}${full}`, {
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  return { status: res.status, text: await res.text() };
};

before(async () => {
  await serverModule.ensureDb();
  server = app.listen(0);
  await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  fs.writeFileSync(path.join(UPLOADS_DIR, DOC_FILE), DOC_BODY);
  fs.writeFileSync(path.join(UPLOADS_DIR, DEGREE_FILE), DEGREE_BODY);
  fs.writeFileSync(path.join(UPLOADS_DIR, PUBLIC_FILE), 'png-bytes');

  await db.insert('teachers', {
    uid: OWNER2, id: OWNER2, name: 'Degree Owner', role: 'Teacher',
    degreeUrl: `/uploads/${DEGREE_FILE}`,
  });
});

after(async () => {
  if (server) await new Promise(r => server.close(r));
  for (const f of [DOC_FILE, DEGREE_FILE, PUBLIC_FILE]) {
    try { fs.unlinkSync(path.join(UPLOADS_DIR, f)); } catch { /* already gone */ }
  }
});

test('owner-bound document: unauthenticated request is rejected (401)', async () => {
  const r = await get(`/uploads/${DOC_FILE}`);
  assert.equal(r.status, 401);
});

test('owner-bound document: a stranger teacher is rejected (403)', async () => {
  const r = await get(`/uploads/${DOC_FILE}`, { token: tokenFor(STRANGER, 'Teacher') });
  assert.equal(r.status, 403);
});

test('owner-bound document: a parent is rejected (403)', async () => {
  const r = await get(`/uploads/${DOC_FILE}`, { token: tokenFor(`${RUN}parent`, 'Parent') });
  assert.equal(r.status, 403);
});

test('owner-bound document: the owning teacher can fetch it', async () => {
  const r = await get(`/uploads/${DOC_FILE}`, { token: tokenFor(OWNER, 'Teacher') });
  assert.equal(r.status, 200);
  assert.equal(r.text, DOC_BODY);
});

test('owner-bound document: an Admin can fetch it (the vetting path)', async () => {
  const r = await get(`/uploads/${DOC_FILE}`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(r.status, 200);
  assert.equal(r.text, DOC_BODY);
});

test('owner-bound document: session token in ?token= no longer works', async () => {
  const r = await get(`/uploads/${DOC_FILE}`, { queryToken: tokenFor(ADMIN, 'Admin') });
  assert.equal(r.status, 401, 'the 7-day session JWT must never be accepted in a URL');
});

test('record-referenced document: protected even without a doc- name', async () => {
  const anon = await get(`/uploads/${DEGREE_FILE}`);
  assert.equal(anon.status, 401);
  const stranger = await get(`/uploads/${DEGREE_FILE}`, { token: tokenFor(STRANGER, 'Teacher') });
  assert.equal(stranger.status, 403);
  const owner = await get(`/uploads/${DEGREE_FILE}`, { token: tokenFor(OWNER2, 'Teacher') });
  assert.equal(owner.status, 200);
  assert.equal(owner.text, DEGREE_BODY);
  const admin = await get(`/uploads/${DEGREE_FILE}`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(admin.status, 200);
});

test('public media stays public (avatars/photos are not locked down)', async () => {
  const r = await get(`/uploads/${PUBLIC_FILE}`);
  assert.equal(r.status, 200);
});

test('missing protected-name file does not fall through to the SPA', async () => {
  const r = await get(`/uploads/doc-${OWNER}-1700000000000-missing.pdf`, { token: tokenFor(ADMIN, 'Admin') });
  assert.equal(r.status, 404);
  assert.ok(!r.text.includes('<div id="root">'), 'must not serve index.html');
});

// --- Source-level pins -------------------------------------------------

test('vercel.json routes /uploads/* to the API function before the SPA catch-all', () => {
  const vercel = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  const sources = vercel.rewrites.map(r => r.source);
  const uploadsIdx = sources.indexOf('/uploads/:path*');
  const catchAllIdx = sources.indexOf('/(.*)');
  assert.ok(uploadsIdx !== -1, 'vercel.json must rewrite /uploads/:path*');
  assert.equal(vercel.rewrites[uploadsIdx].destination, '/api/index.js');
  assert.ok(catchAllIdx !== -1 && uploadsIdx < catchAllIdx, 'the /uploads rewrite must precede the SPA catch-all');
});

test('the dossier document viewer is retired; no token-in-URL links anywhere', () => {
  // 5 Dec 2026: the admin dossier's uploaded-documents card — the only
  // consumer of openVettingDocument — was removed on Emmanuel's
  // instruction, because the new application collects no document
  // uploads. This pin replaces the former "vetting UI opens documents
  // via authenticated fetch" pin. The /uploads guard tests above still
  // stand in full: documents already stored on teacher records remain
  // behind the authenticated guard.
  const src = fs.readFileSync(new URL('../src/components/AdminDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(!src.includes('openVettingDocument'), 'the retired dossier document viewer must stay gone');
  assert.ok(!src.includes('docHref'), 'the old token-in-URL href construction must be gone');
  assert.ok(!src.includes('?token='), 'the session token must not be placed in a URL');
});
