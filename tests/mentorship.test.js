import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MENTOR_TRACKS, MENTOR_PLANS, MENTOR_MIN_AGE, MENTOR_INTERVIEW_QUESTIONS,
  validateMenteeRegistration, validateMentorApplication, publicMentorView,
  bookingEligibility, ageFromDob, sanitizeAvailabilityCalendar, validateMentorRecommendation,
  MENTOR_RECOMMENDATION_DECLARATION, MENTOR_MANDATORY_BOUNDARIES,
  MENTOR_SAFEGUARDING_DECLARATION_COMMITMENTS, MENTOR_SAFEGUARDING_DECLARATION_TEXT,
  MENTOR_SAFEGUARDING_DECLARATION_VERSION, lagosToday,
} from '../src/utils/mentorship.js';
import { TUTOR_QUESTIONS } from '../src/utils/teacherApplication.js';

const dobForAge = (age) => {
  const d = new Date(); d.setFullYear(d.getFullYear() - age);
  return d.toISOString().slice(0, 10);
};
const baseMentee = {
  firstName: 'Ada', lastName: 'Obi', email: 'ada@example.com', phone: '08030000000',
  trackId: 'career', goals: 'I want help choosing between medicine and computer science.',
  planId: 'growth', safeguardingAck: true,
};

test('six tracks and three priced plans: $30=3, $60=5, $90=9 sessions/month', () => {
  assert.deepEqual(MENTOR_TRACKS.map(t => t.name), ['Career', 'Business', 'Academic', 'Life Skills', 'Boys', 'Girls']);
  assert.deepEqual(
    MENTOR_PLANS.map(p => [p.id, p.priceUsd, p.sessionsPerMonth]),
    [['starter', 30, 3], ['growth', 60, 5], ['intensive', 90, 9]]);
  for (const p of MENTOR_PLANS) {
    assert.ok(p.features[0].startsWith(`${p.sessionsPerMonth} × 60-minute`), p.features[0]);
    assert.ok(p.features.includes('Written goals plan + progress tracker'), `${p.id} must include the written goals plan + progress tracker`);
  }
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  assert.ok(page.includes('flex h-full flex-col rounded-[14px] p-6'), 'plan cards are equal-height flex columns');
  assert.ok(page.includes('className="mt-auto w-full min-h-[50px]'), 'plan buttons pin to the card bottom so they align on one line');
  assert.ok(page.includes('($30 / $60 / $90)'));
  assert.ok(!page.includes('$50'), 'old Growth price must not remain on Mentors Connect');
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

const baseMentor = {
  firstName: 'Tunde', lastName: 'Ade', email: 't@a.com', phone: '0803', age: 34,
  photoUrl: 'https://res.cloudinary.com/eduvistar/image/upload/mentor.jpg',
  headline: 'Engineer', profession: 'Software Engineer', yearsExperience: 8,
  trackId: 'business', bio: 'x'.repeat(150),
  portfolioUrl: 'example.com/work',
  socialLinks: { linkedin: 'linkedin.com/in/tunde' },
  availabilityCalendar: { Saturday: ['10:00 AM', '11:00 AM'], Tuesday: ['6:00 PM'] },
  bankName: 'Guaranty Trust Bank (GTBank)', accountNumber: '0123 456-789',
  interviewAnswers: Object.fromEntries(
    MENTOR_INTERVIEW_QUESTIONS.map(q => [q.key, 'A real answer with enough detail to pass.'])),
  introVideoUrl: 'https://res.cloudinary.com/eduvistar/video/upload/intro.mp4',
  introVideoDurationSeconds: 60,
  referenceName: 'Ref', referenceContact: 'ref@a.com',
  references: [
    { name: 'Ref One', relationship: 'Principal', contact: 'one@a.com' },
    { name: 'Ref Two', relationship: 'Manager', contact: 'two@a.com' },
  ],
  identityDocumentType: 'National ID / Passport', identityDocumentRef: 'NGN-123',
  cvUrl: '/uploads/doc-mentorcv-1-cv.pdf', cvFileName: 'cv.pdf',
  codeOfConductAck: true, safeguardingAck: true,
  safeguardingDeclarationAck: true,
  safeguardingDeclarationSignatureName: 'Tunde Ade',
  safeguardingDeclarationDate: lagosToday(),
};

test('mentor application requires experience, track, bio, referee, safeguarding', () => {
  const bad = validateMentorApplication({ firstName: 'T', lastName: 'A', email: 't@a.com', phone: '1' });
  assert.equal(bad.ok, false);
  const ok = validateMentorApplication(baseMentor);
  assert.equal(ok.ok, true, JSON.stringify(ok.errors));
  assert.deepEqual(ok.value.trackIds, ['business']);
  assert.equal(ok.value.accountNumber, '0123456789');
  assert.equal(ok.value.linkedin, 'https://linkedin.com/in/tunde');
  assert.equal(ok.value.availability, 'Tuesday 6:00 PM · Saturday 10:00 AM, 11:00 AM');
});

test('mentor safeguarding declaration and mandatory boundaries are exact, required and audited', () => {
  assert.equal(MENTOR_SAFEGUARDING_DECLARATION_VERSION, '2026-12-31');
  assert.deepEqual(MENTOR_MANDATORY_BOUNDARIES, [
    { area: 'Communication', standard: 'Use only approved and monitored communication channels.' },
    { area: 'Privacy', standard: 'Do not request unnecessary personal or intimate information from mentees.' },
    { area: 'Personal contact', standard: 'Do not initiate secret or unauthorised private communication.' },
    { area: 'Meetings', standard: 'No unauthorised physical meetings or private visits.' },
    { area: 'Gifts and money', standard: 'No personal financial transactions, loans or expensive gifts to mentees.' },
    { area: 'Social media', standard: 'No inappropriate personal relationships or secret social media interactions.' },
    { area: 'Confidentiality', standard: 'Never promise absolute secrecy when a safeguarding concern is disclosed.' },
    { area: 'Photography', standard: 'No unauthorised photography, recording or publication of mentees.' },
    { area: 'Relationships', standard: 'No romantic, sexual or exploitative relationships under any circumstances.' },
  ]);
  assert.equal(MENTOR_SAFEGUARDING_DECLARATION_COMMITMENTS.length, 10);
  for (const line of [
    'MENTORS CONNECT',
    'Mentor Commitment and Safeguarding Declaration',
    'I understand that becoming a mentor through Mentors Connect is a position of trust and responsibility.',
    'I hereby commit to:',
    '1. Upholding the dignity, safety and wellbeing of every teenager assigned to me.',
    '10. Complying with all Mentors Connect policies and institutional directives.',
    'I understand that any breach of these commitments may result in suspension, investigation or termination of my membership.',
    'I confirm that the information I have provided is accurate and complete and that I am willing to undergo appropriate identity, professional and safeguarding verification.',
  ]) assert.ok(MENTOR_SAFEGUARDING_DECLARATION_TEXT.includes(line), line);

  for (const [patch, field] of [
    [{ safeguardingDeclarationAck: false }, 'safeguardingDeclarationAck'],
    [{ safeguardingDeclarationAck: undefined }, 'safeguardingDeclarationAck'],
    [{ safeguardingDeclarationSignatureName: '' }, 'safeguardingDeclarationSignatureName'],
    [{ safeguardingDeclarationSignatureName: 'Someone Else' }, 'safeguardingDeclarationSignatureName'],
    [{ safeguardingDeclarationDate: '' }, 'safeguardingDeclarationDate'],
    [{ safeguardingDeclarationDate: '2999-01-01' }, 'safeguardingDeclarationDate'],
    [{ safeguardingDeclarationDate: '2020-01-01' }, 'safeguardingDeclarationDate'],
  ]) {
    const r = validateMentorApplication({ ...baseMentor, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.ok(r.errors[field], field);
  }

  const accepted = validateMentorApplication({
    ...baseMentor,
    safeguardingDeclarationSignatureName: 'Tunde Middle Ade',
  });
  assert.equal(accepted.ok, true, JSON.stringify(accepted.errors));
  assert.equal(accepted.value.safeguardingDeclaration.version, '2026-12-31');
  assert.equal(accepted.value.safeguardingDeclaration.acknowledged, true);
  assert.equal(accepted.value.safeguardingDeclaration.boundariesAcknowledged, true);
  assert.equal(accepted.value.safeguardingDeclaration.declarationText, MENTOR_SAFEGUARDING_DECLARATION_TEXT);
  assert.deepEqual(accepted.value.safeguardingDeclaration.boundaries, MENTOR_MANDATORY_BOUNDARIES);
  assert.equal(accepted.value.safeguardingDeclaration.signatureName, 'Tunde Middle Ade');
  assert.equal(accepted.value.safeguardingDeclaration.date, lagosToday());
  assert.deepEqual(accepted.value.safeguardingDeclaration.representative,
    { status: 'pending', name: '', signedAt: null });

  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  for (const text of ['Mandatory mentor boundaries', 'Mentor Commitment and Safeguarding Declaration',
    'MENTOR_MANDATORY_BOUNDARIES', 'MENTOR_SAFEGUARDING_DECLARATION_COMMITMENTS',
    'Full Name (electronic signature)', 'Pending countersignature after approval',
    'I have read, understand and agree to the mandatory mentor boundaries',
    'grid grid-cols-1 sm:grid-cols-[190px_minmax(0,1fr)]']) {
    assert.ok(page.includes(text), text);
  }
  const admin = fs.readFileSync(new URL('../src/components/AdminMentorship.jsx', import.meta.url), 'utf8');
  for (const text of ['Declaration accepted:', 'Mandatory boundaries acknowledged:',
    'Typed full name:', 'Declaration date:', 'Pending countersignature after approval',
    'Countersign declaration', 'safeguardingDeclarationRepresentativeName']) {
    assert.ok(admin.includes(text), text);
  }
  const routes = fs.readFileSync(new URL('../server/routes/mentorship.js', import.meta.url), 'utf8');
  for (const text of ["source: 'applicant_submission'", "status: 'signed'",
    'Representative countersignature is completed after mentor approval.',
    "'safeguardingDeclarationAck'", "'safeguardingDeclarationSignatureName'",
    "'safeguardingDeclarationDate'"]) {
    assert.ok(routes.includes(text), text);
  }
  const pub = publicMentorView({ ...baseMentor, safeguardingDeclaration: accepted.value.safeguardingDeclaration });
  assert.equal(pub.safeguardingDeclaration, undefined);
  assert.equal(pub.safeguardingDeclarationSignatureName, undefined);
});

test('mentor age must be at least 25 (client + server share the validator)', () => {
  assert.equal(MENTOR_MIN_AGE, 25);
  assert.equal(validateMentorApplication({ ...baseMentor, age: 25 }).ok, true);
  for (const age of [24, 18, '', 'abc', 25.5]) {
    const r = validateMentorApplication({ ...baseMentor, age });
    assert.equal(r.ok, false, String(age));
    assert.ok(r.errors.age, String(age));
  }
});

test('mentor chooses ONE track only', () => {
  assert.ok(validateMentorApplication({ ...baseMentor, trackId: '', trackIds: ['career', 'boys'] }).errors.trackIds);
  assert.ok(validateMentorApplication({ ...baseMentor, trackIds: ['career'] }).errors.trackIds);
  assert.ok(validateMentorApplication({ ...baseMentor, trackId: '' }).errors.trackIds);
  assert.equal(validateMentorApplication({ ...baseMentor, trackId: '', trackIds: ['girls'] }).ok, true);
});

test('mentor application: photo, calendar, bank, portfolio, social all required', () => {
  const cases = [
    [{ photoUrl: '' }, 'photoUrl'],
    [{ photoUrl: 'blob:http://localhost/abc' }, 'photoUrl'],
    [{ availabilityCalendar: {} }, 'availabilityCalendar'],
    [{ availabilityCalendar: { Saturday: ['25:00 PM'] } }, 'availabilityCalendar'],
    [{ bankName: '' }, 'bankName'],
    [{ accountNumber: '' }, 'accountNumber'],
    [{ accountNumber: 'abc123' }, 'accountNumber'],
    [{ portfolioUrl: '', portfolioWorks: '' }, 'portfolioUrl'],
    [{ portfolioUrl: 'not a url' }, 'portfolioUrl'],
    [{ socialLinks: {}, linkedin: '' }, 'socialLinks'],
  ];
  for (const [patch, field] of cases) {
    const r = validateMentorApplication({ ...baseMentor, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.ok(r.errors[field], `${field}: ${JSON.stringify(r.errors)}`);
  }
  // Portfolio works alone (no link) and a non-LinkedIn social both count.
  assert.equal(validateMentorApplication({ ...baseMentor, portfolioUrl: '', portfolioWorks: 'Built three youth coding clubs.' }).ok, true);
  assert.equal(validateMentorApplication({ ...baseMentor, socialLinks: { instagram: '@tunde' } }).ok, true);
  assert.deepEqual(sanitizeAvailabilityCalendar({ Monday: ['6:30 PM', '9:00 AM', 'bogus'], Funday: ['9:00 AM'] }),
    { Monday: ['9:00 AM', '6:30 PM'] });
});

test('four interview questions reused from the teacher application, all answered', () => {
  assert.equal(MENTOR_INTERVIEW_QUESTIONS.length, 4);
  assert.deepEqual(MENTOR_INTERVIEW_QUESTIONS, TUTOR_QUESTIONS.slice(0, 4));
  const missing = validateMentorApplication({ ...baseMentor, interviewAnswers: {} });
  assert.equal(missing.ok, false);
  assert.ok(missing.errors.interviewAnswers);
  for (const q of MENTOR_INTERVIEW_QUESTIONS) assert.ok(missing.errors[`interviewAnswers.${q.key}`], q.key);
  const short = validateMentorApplication({ ...baseMentor,
    interviewAnswers: { ...baseMentor.interviewAnswers, misconception: 'too short' } });
  assert.ok(short.errors['interviewAnswers.misconception']);
});

test('1-minute intro video upload required, measured 45-75s', () => {
  assert.ok(validateMentorApplication({ ...baseMentor, introVideoUrl: '' }).errors.introVideoUrl);
  assert.ok(validateMentorApplication({ ...baseMentor, introVideoUrl: 'https://youtube.com/watch?v=abcdefghijk' }).errors.introVideoUrl);
  assert.ok(validateMentorApplication({ ...baseMentor, introVideoDurationSeconds: 90 }).errors.introVideoUrl);
  assert.ok(validateMentorApplication({ ...baseMentor, introVideoDurationSeconds: 20 }).errors.introVideoUrl);
  assert.ok(validateMentorApplication({ ...baseMentor, introVideoDurationSeconds: null }).errors.introVideoUrl);
  assert.equal(validateMentorApplication({ ...baseMentor, introVideoDurationSeconds: 45 }).ok, true);
  assert.equal(validateMentorApplication({ ...baseMentor, introVideoDurationSeconds: 75 }).ok, true);
});

test('public mentor view never leaks contact or vetting internals', () => {
  const v = publicMentorView({ id: 'm1', firstName: 'A', lastName: 'B', email: 'secret@a.com', phone: '0803', referenceContact: 'x', vetting: {}, age: 34, bankName: 'GTBank', accountNumber: '0123456789', socialLinks: { linkedin: 'x' }, linkedin: 'x', portfolioUrl: 'x', interviewAnswers: {}, introVideoUrl: 'x' });
  for (const k of ['email', 'phone', 'referenceContact', 'age', 'bankName', 'accountNumber', 'socialLinks', 'linkedin', 'portfolioUrl', 'interviewAnswers', 'introVideoUrl']) {
    assert.equal(v[k], undefined, k);
  }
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
  for (const c of ['mentors', 'mentees', 'mentorship_bookings', 'mentor_recommendations']) assert.ok(db.includes(`'${c}'`), c);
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
  for (const s of ['Register as Mentee (15–19)', 'Recommend a Mentor', 'Featured Mentors', 'Mentee Registration', 'Mandatory youth safeguarding', 'Subscription plans', 'bg-[#DC6733]', 'Browse all tracks', 'Connecting you to wisdom', 'Mandatory Youth Safeguarding', 'View Subscription Plans']) {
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

test('mentor application surface: new fields, one track, removed sentence', () => {
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  assert.ok(!page.includes('Share your experience with a young person aged 15–19 in one monthly online session. Every mentor is vetted — ID, referee, interview, safeguarding code — before any mentee contact.'));
  for (const s of ['Upload profile picture', 'uploadMentorMedia', 'Weekly Availability Calendar',
    'MENTOR_AVAILABILITY_DAYS', 'Bank name', 'Account number', 'Portfolio link', 'Your works',
    'Social / LinkedIn Profile', 'Interview Questions', 'MENTOR_INTERVIEW_QUESTIONS',
    'Upload 1-minute intro video', 'probeVideoDuration', 'Area of Mentorship',
    'role="radio"']) {
    assert.ok(page.includes(s), s);
  }
  const admin = fs.readFileSync(new URL('../src/components/AdminMentorship.jsx', import.meta.url), 'utf8');
  for (const s of ['Pathway: choose ONE', 'Weekly availability calendar', 'Interview questions', 'Account number', 'Upload 1-minute intro video']) {
    assert.ok(admin.includes(s), s);
  }
  const routes = fs.readFileSync(new URL('../server/routes/mentorship.js', import.meta.url), 'utf8');
  for (const s of ["'age'", "'availabilityCalendar'", "'bankName'", "'accountNumber'", "'interviewAnswers'", "'introVideoUrl'", "'socialLinks'", "'portfolioUrl'"]) {
    assert.ok(routes.includes(s), s);
  }
});

test('mentor application requires C.V. upload, two references and ID (DNG exact, 29 Dec 2026)', () => {
  const noCv = validateMentorApplication({ ...baseMentor, cvUrl: '' });
  assert.equal(noCv.ok, false); assert.ok(noCv.errors.cvUrl);
  const badCv = validateMentorApplication({ ...baseMentor, cvUrl: 'blob:http://x/cv.pdf' });
  assert.equal(badCv.ok, false);
  const oneRef = validateMentorApplication({ ...baseMentor, references: [baseMentor.references[0]] });
  assert.equal(oneRef.ok, false); assert.ok(oneRef.errors.references);
  const noId = validateMentorApplication({ ...baseMentor, identityDocumentRef: '' });
  assert.equal(noId.ok, false); assert.ok(noId.errors.identityDocumentRef);
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  for (const t of ['Free Mentor Application ($0) · Minimum 90% Assessment Score Required',
    'Apply to Become an EduVistar Mentor', 'Upload Your C.V.', 'Upload C.V.',
    'References (minimum 2 required)', 'Identity Document Type',
    'Submit Free Mentor Application', 'bg-[#141414]', 'max-w-4xl mx-auto', '#33A8DC']) {
    assert.ok(page.includes(t), t);
  }
  const pub = publicMentorView({ ...baseMentor, status: 'approved' });
  assert.equal(pub.cvUrl, undefined, 'C.V. never in public view');
  assert.equal(pub.identityDocumentRef, undefined);
});


test('Modesayo 29 Dec: EduVistar blue on black, no em dashes, any-device upload', () => {
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  assert.ok(!page.includes('#7e22ce') && !page.includes('#6b21a8'), 'DNG purple gone');
  assert.ok(page.includes('bg-[#33A8DC]'), 'EduVistar sky blue buttons');
  assert.ok(page.includes('bg-[#141414]') || page.includes('bg-[#0b0b0b]'), 'black card kept');
  assert.ok(!page.includes('—'), 'no em dashes on mentors pages');
  assert.ok(page.includes('You can upload from your phone or computer.'));
  assert.ok(!page.includes('Uploads directly from your phone'));
  for (const f of ['../src/utils/mentorship.js','../server/routes/mentorship.js','../src/components/AdminMentorship.jsx']) {
    assert.ok(!fs.readFileSync(new URL(f, import.meta.url),'utf8').includes('—'), f);
  }
});


test('mentor recommendation requires recommender, nominee consent and safeguarding acknowledgement', () => {
  const base = {
    recommenderName: 'Modesayo Okeniyi', recommenderEmail: 'modesayo@example.com',
    recommenderPhone: '08030000000', recommenderRelationship: 'Former manager',
    nomineeName: 'Ada Mentor', nomineeEmail: 'ada.mentor@example.com',
    nomineeProfession: 'Engineer', trackId: 'career', yearsExperience: 8,
    whyRecommend: 'She has guided young graduates for years with patience, character and practical career wisdom.',
    nomineeConsent: true, declarationConsent: true, safeguardingAck: true,
  };
  assert.equal(MENTOR_RECOMMENDATION_DECLARATION, "I hereby confirm that the information provided in this recommendation is true, accurate and complete to the best of my knowledge. I understand that submitting this recommendation does not guarantee the candidate's acceptance into Mentors Connect. I acknowledge that all recommended individuals are subject to independent review, verification, screening and final approval by the Mentors Connect team before admission. I also consent to being contacted for further clarification or verification of the information provided.");
  const accepted = validateMentorRecommendation(base);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.value.declarationText, MENTOR_RECOMMENDATION_DECLARATION);
  for (const [patch, field] of [
    [{ recommenderName: '' }, 'recommenderName'],
    [{ nomineeEmail: 'modesayo@example.com' }, 'nomineeEmail'],
    [{ nomineeConsent: false }, 'nomineeConsent'],
    [{ declarationConsent: false }, 'declarationConsent'],
    [{ declarationConsent: undefined }, 'declarationConsent'],
    [{ safeguardingAck: false }, 'safeguardingAck'],
    [{ whyRecommend: 'Good person.' }, 'whyRecommend'],
    [{ yearsExperience: 1 }, 'yearsExperience'],
  ]) {
    const r = validateMentorRecommendation({ ...base, ...patch });
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.ok(r.errors[field], field);
  }
});

test('mentor recommendation flow: public form, admin queue, invited application, no vetting bypass', () => {
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  for (const text of ['Recommend a Mentor', 'About you, the recommender', 'About the mentor nominee',
    'nominee knows about this recommendation', 'Submit Mentor Recommendation',
    'MENTOR_RECOMMENDATION_DECLARATION', 'declarationConsent',
    '/api/mentorship/mentors/recommend', 'Recommendation does not bypass']) {
    assert.ok(page.includes(text), text);
  }
  const routes = fs.readFileSync(new URL('../server/routes/mentorship.js', import.meta.url), 'utf8');
  for (const text of ["router.post('/mentors/recommend'", "router.patch('/admin/recommendations/:id'",
    "status: 'converted'", "source: 'recommendation'",
    'A recommendation converts only when the nominee submits the full mentor application']) {
    assert.ok(routes.includes(text), text);
  }
  const admin = fs.readFileSync(new URL('../src/components/AdminMentorship.jsx', import.meta.url), 'utf8');
  for (const text of ['Recommendations (', 'Copy invite link', 'Mark invited',
    'full mentor application; ID, reference, interview and safeguarding vetting still apply']) {
    assert.ok(admin.includes(text), text);
  }
  const app = fs.readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.ok(app.includes("'/mentors/recommend'"));
  assert.ok(app.includes('Digital Natives future-ready skills marketplace'));
  assert.ok(app.includes('Explore Skills Marketplace →'));
});

test('Mentors Connect FAQ: exact questions, vetting, sessions and safety (29 Dec 2026)', () => {
  const page = fs.readFileSync(new URL('../src/components/MentorsConnect.jsx', import.meta.url), 'utf8');
  for (const text of [
    'Frequently asked questions',
    'Who can join Mentors Connect as a mentee?',
    'Mentors Connect is built exclusively for young people aged 15 to 19. Mentees aged 18–19 can register independently, while mentees under 18 require verified parent or guardian consent before booking sessions.',
    'How are Eduvistar mentors vetted before going live?',
    'Mentors join by recommendation and invitation only.',
    'at least two references',
    'Only mentors approved by the Mentors Connect team go live',
    'How do monthly mentorship sessions work?',
    'Starter is $30 for 3 sessions a month, Growth is $60 for 5 sessions a month, and Intensive is $90 for 9 sessions a month.',
    'written goals plan and progress tracker',
    'How are young people kept safe during mentorship?',
    'Private unrestricted messaging and personal contact exchange with minors are strictly prohibited.',
    'id="mentors-faq"',
  ]) assert.ok(page.includes(text), text);
  assert.ok(!page.includes('—'), 'no em dashes on mentors pages');
});
