import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MENTOR_TRACKS, MENTOR_PLANS, validateMenteeRegistration,
  validateMentorApplication, publicMentorView, bookingEligibility, ageFromDob,
} from '../src/utils/mentorship.js';

const dobForAge = (age) => {
  const d = new Date(); d.setFullYear(d.getFullYear() - age);
  return d.toISOString().slice(0, 10);
};
const baseMentee = {
  firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', phone: '08030000000',
  trackId: 'career', goals: 'I want help choosing between medicine and computer science.',
  planId: 'growth', safeguardingAck: true,
};

test('six tracks and three priced plans', () => {
  assert.deepEqual(MENTOR_TRACKS.map(t => t.name), ['Career', 'Business', 'Academic', 'Life Skills', 'Boys', 'Girls']);
  assert.equal(MENTOR_PLANS.length, 3);
  assert.ok(MENTOR_PLANS.every(p => p.priceNgn > 0 && p.priceUsd > 0 && p.sessionsPerMonth >= 1));
});

test('under-18 mentee requires guardian details and consent', () => {
  const r = validateMenteeRegistration({ ...baseMentee, dateOfBirth: dobForAge(16) });
  assert.equal(r.ok, false);
  assert.ok(r.errors.guardianName && r.errors.guardianConsent);
  const ok = validateMenteeRegistration({ ...baseMentee, dateOfBirth: dobForAge(16),
    guardianName: 'Mrs Obi', guardianRelationship: 'Mother',
    guardianEmail: 'mum@example.com', guardianPhone: '08031111111', guardianConsent: true });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.isMinor, true);
});

test('18-19 mentee registers independently; outside 15-19 rejected', () => {
  assert.equal(validateMenteeRegistration({ ...baseMentee, dateOfBirth: dobForAge(18) }).ok, true);
  assert.equal(validateMenteeRegistration({ ...baseMentee, dateOfBirth: dobForAge(14) }).ok, false);
  assert.equal(validateMenteeRegistration({ ...baseMentee, dateOfBirth: dobForAge(20) }).ok, false);
  assert.equal(ageFromDob(dobForAge(17)), 17);
});

test('mentor application requires experience, track, bio, referee, safeguarding', () => {
  const bad = validateMentorApplication({ firstName: 'T', lastName: 'A', email: 't@a.com', phone: '1' });
  assert.equal(bad.ok, false);
  const ok = validateMentorApplication({
    firstName: 'Tunde', lastName: 'Ade', email: 't@a.com', phone: '0803',
    headline: 'Engineer', profession: 'Software Engineer', yearsExperience: 8,
    trackIds: ['business'], bio: 'x'.repeat(150),
    referenceName: 'Ref', referenceContact: 'ref@a.com',
    codeOfConductAck: true, safeguardingAck: true,
  });
  assert.equal(ok.ok, true);
});

test('public mentor view never leaks contact or vetting internals', () => {
  const v = publicMentorView({ id: 'm1', firstName: 'A', lastName: 'B', email: 'secret@a.com', phone: '0803', referenceContact: 'x', vetting: {} });
  assert.equal(v.email, undefined);
  assert.equal(v.phone, undefined);
  assert.equal(v.referenceContact, undefined);
});

test('booking requires consent on file, approved mentor, future slot', () => {
  const future = new Date(Date.now() + 86400000).toISOString();
  const minor = { isMinor: true, guardianConsent: false };
  const mentor = { status: 'approved' };
  assert.equal(bookingEligibility({ mentee: minor, mentor, startsAt: future }).ok, false);
  assert.equal(bookingEligibility({ mentee: { isMinor: false }, mentor: { status: 'pending' }, startsAt: future }).ok, false);
  assert.equal(bookingEligibility({ mentee: { isMinor: false }, mentor, startsAt: new Date(Date.now() - 1000).toISOString() }).ok, false);
  assert.equal(bookingEligibility({ mentee: { isMinor: false }, mentor, startsAt: future }).ok, true);
});

test('collections registered and routes mounted; admin approval gated on vetting', () => {
  const db = fs.readFileSync(new URL('../server/db.js', import.meta.url), 'utf8');
  for (const c of ['mentors', 'mentees', 'mentorship_bookings']) assert.ok(db.includes(`'${c}'`), c);
  const server = fs.readFileSync(new URL('../server/server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("/api/mentorship"));
  const routes = fs.readFileSync(new URL('../server/routes/mentorship.js', import.meta.url), 'utf8');
  assert.ok(routes.includes('Complete vetting before approval'));
  assert.ok(routes.includes("m.status === 'approved'"));
  assert.ok(routes.includes('consentVerifiedAt'));
});

test('surfaces are findable: nav, homepage band, routes, admin tab', () => {
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(app.includes('Mentors Connect'));
  assert.ok(app.includes("'/mentors'") || app.includes('"/mentors"') || app.includes('/mentors'));
  assert.ok(app.includes('mentors-connect'));
  const admin = fs.readFileSync(new URL('../src/components/AdminDashboard.jsx', import.meta.url), 'utf8');
  assert.ok(admin.includes('AdminMentorship'));
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  for (const s of ['Register as Mentee (15–19)', 'Apply as Mentor — Free', 'Featured Mentors', 'Mentee Registration', 'Mandatory youth safeguarding', 'Subscription plans', 'bg-[#DC6733]', 'Browse all tracks', 'Connecting you to wisdom', 'Mandatory Youth Safeguarding', 'View Subscription Plans']) {
    assert.ok(page.includes(s), s);
  }
  assert.ok(!page.includes('#7c1de0'), 'DNG purple must not remain on Mentors Connect');
});

test('admin mentor CRUD + photo upload; visual fixes locked in', () => {
  const routes = fs.readFileSync(new URL('../server/routes/mentorship.js', import.meta.url), 'utf8');
  assert.ok(routes.includes("router.post('/admin/mentors'"));
  assert.ok(routes.includes("router.delete('/admin/mentors/:id'"));
  assert.ok(routes.includes('profileKeys'));
  assert.ok(routes.includes('createdByAdmin'));
  const admin = fs.readFileSync(new URL('../src/components/AdminMentorship.jsx', import.meta.url), 'utf8');
  for (const s of ['+ Add mentor', 'Edit info / photo', 'Remove mentor', 'Upload photo', '/api/upload', 'createImageBitmap']) {
    assert.ok(admin.includes(s), s);
  }
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  assert.ok(page.includes('max-w-[360px]'), 'equal-width CTA stack');
  assert.ok(page.includes('aspect-square sm:aspect-[4/5]'), 'cards reach fold on phones');
  assert.ok(page.includes('text-white/90'), 'hero body contrast');
  assert.ok(page.includes('absolute inset-0 h-full w-full object-cover'), 'hero image full on phones (Modesayo 27 Dec)');
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(app.includes('min-[560px]:block xl:hidden'), 'globe yields on small phones');
});
