// EduVistar Mentors Connect routes (25 Dec 2026).
// Public: tracks/plans, approved mentor directory, mentee registration,
// mentor application, session booking request.
// Admin: vetting queues (mentors, mentees, bookings) with full records.
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { db } from '../db.js';
import {
  MENTOR_TRACKS, MENTOR_PLANS, validateMenteeRegistration,
  validateMentorApplication, publicMentorView, bookingEligibility,
  planById, MENTOR_STATUSES, MENTEE_STATUSES, BOOKING_STATUSES,
  validateMentorRecommendation, MENTOR_RECOMMENDATION_STATUSES,
} from '../../src/utils/mentorship.js';

const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 30,
  message: { error: 'Too many requests, please try again later.' },
  standardHeaders: true, legacyHeaders: false,
});

const uid = (prefix) => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

export function createMentorshipRoutes({ authenticateToken, requireRole, storeMentorCv, handleMentorMediaUpload }) {
  const router = express.Router();
  const adminOnly = [authenticateToken, requireRole(['Admin'])];

  router.get('/tracks', (req, res) => res.json({ tracks: MENTOR_TRACKS, plans: MENTOR_PLANS }));

  // Approved mentors only: pending/rejected/suspended never display.
  router.get('/mentors', (req, res) => {
    const track = typeof req.query.track === 'string' ? req.query.track : '';
    let mentors = db.find('mentors', m => m.status === 'approved');
    if (track) mentors = mentors.filter(m => (m.trackIds || []).includes(track));
    mentors.sort((a, b) => (b.featured === true) - (a.featured === true));
    res.json({ mentors: mentors.map(publicMentorView) });
  });

  router.post('/mentees', publicLimiter, async (req, res) => {
    const { errors, value, ok } = validateMenteeRegistration(req.body || {});
    if (!ok) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
    const existing = db.findOne('mentees', m => m.email === value.email);
    if (existing) {
      return res.status(409).json({ error: 'This email is already registered as a mentee. Use your registration ID to book, or contact EduVistar to update your details.', menteeId: existing.id });
    }
    const now = new Date().toISOString();
    const record = {
      id: uid('mentee'), ...value,
      status: value.isMinor ? 'consent_pending' : 'registered',
      consentVerifiedAt: null, matchedMentorId: null,
      createdAt: now, updatedAt: now,
    };
    await db.insert('mentees', record);
    res.status(201).json({
      menteeId: record.id, status: record.status,
      message: value.isMinor
        ? 'Registration received. We will verify parent/guardian consent by email/phone before matching and booking.'
        : 'Registration received. Choose a mentor and book your first session.',
    });
  });

  // C.V. upload for mentor applicants (29 Dec 2026). Public but
  // rate-limited; PDF/DOC/DOCX only, 5MB cap, magic bytes checked in
  // the injected store; stored as a protected document (admin-only
  // serving), never a public URL.
  router.post('/mentors/cv-upload', publicLimiter, async (req, res) => {
    if (!storeMentorCv) return res.status(503).json({ error: 'C.V. upload is not available right now. Please try again shortly.' });
    try {
      const out = await storeMentorCv(req.body || {});
      if (out.error) return res.status(out.status || 400).json({ error: out.error });
      res.json(out);
    } catch { res.status(500).json({ error: 'C.V. upload failed. Please try again.' }); }
  });

  // Intro-video / profile-photo upload for mentor applicants (29 Dec
  // 2026 fix). Public + rate-limited; mints a scoped Vercel Blob
  // client token so the browser uploads directly to Blob: no
  // account needed and large phone videos are not squeezed through
  // our function. Validation lives in lib/mentorMediaUpload.js.
  const mediaLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, max: 20,
    message: { error: 'Too many upload attempts, please wait a few minutes and try again.' },
    standardHeaders: true, legacyHeaders: false,
  });
  router.post('/mentors/media-upload', mediaLimiter, async (req, res) => {
    if (!handleMentorMediaUpload) return res.status(503).json({ error: 'Video upload is not available right now. Please try again shortly.' });
    try {
      const out = await handleMentorMediaUpload(req);
      res.json(out);
    } catch (e) {
      res.status(400).json({ error: e.message || 'Upload could not start. Please try again.' });
    }
  });

  router.post('/mentors/apply', publicLimiter, async (req, res) => {
    const recommendationId = typeof req.body?.recommendationId === 'string' ? req.body.recommendationId.trim() : '';
    if (!recommendationId) {
      return res.status(403).json({ error: 'Mentors join by recommendation and invitation only. Direct mentor registration is closed. Please ask someone who knows your work to recommend you, or contact EduVistar.' });
    }
    const recommendation = db.findOne('mentor_recommendations', r => r.id === recommendationId);
    if (!recommendation) {
      return res.status(400).json({ error: 'This recommendation invite is not valid. Please use the personal invite link EduVistar sent you, or contact EduVistar.' });
    }
    if (recommendation.status !== 'invited') {
      return res.status(403).json({ error: 'This mentor application opens only after EduVistar reviews the recommendation and sends an invitation. Please wait for your invite link, or contact EduVistar.' });
    }
    const { errors, value, ok } = validateMentorApplication(req.body || {});
    if (!ok) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
    const existing = db.findOne('mentors', m => m.email === value.email);
    if (existing) return res.status(409).json({ error: 'This email has already applied as a mentor. EduVistar will be in touch about vetting.' });
    if (recommendation.nomineeEmail !== value.email) {
      return res.status(400).json({ error: 'This recommendation invite does not match the application email. Apply with the email that was recommended, or contact EduVistar.' });
    }
    const now = new Date().toISOString();
    const record = {
      id: uid('mentor'), ...value, status: 'pending', featured: false,
      safeguardingDeclaration: {
        ...value.safeguardingDeclaration,
        acceptedAt: now,
        source: 'applicant_submission',
      },
      source: 'recommendation',
      recommendationId: recommendation.id,
      vetting: { idChecked: false, referenceChecked: false, interviewDone: false, safeguardingSigned: false },
      createdAt: now, updatedAt: now,
    };
    await db.insert('mentors', record);
    await db.update('mentor_recommendations', recommendation.id, {
      status: 'converted', convertedMentorId: record.id, convertedAt: now, updatedAt: now,
    });
    res.status(201).json({ mentorId: record.id, message: 'Application received: free to apply. Vetting: ID check, referee check, interview and safeguarding code before any mentee contact.' });
  });

  // Mentor recommendation / nomination. This creates an admin queue
  // item only: it never creates or approves a mentor profile. The
  // nominee is invited to complete the same full application and
  // vetting as a direct applicant.
  router.post('/mentors/recommend', publicLimiter, async (req, res) => {
    const { errors, value, ok } = validateMentorRecommendation(req.body || {});
    if (!ok) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
    const existingMentor = db.findOne('mentors', m => m.email === value.nomineeEmail);
    if (existingMentor) return res.status(409).json({ error: 'This person has already applied as a mentor. EduVistar will continue with their vetting.' });
    const open = db.findOne('mentor_recommendations', r => r.nomineeEmail === value.nomineeEmail && ['new', 'contacted', 'invited'].includes(r.status));
    if (open) return res.status(409).json({ error: 'This person has already been recommended and is in the EduVistar review queue. Thank you.' });
    const now = new Date().toISOString();
    const record = {
      id: uid('mrec'), ...value, status: 'new', adminNotes: '',
      invitedAt: null, convertedMentorId: null, convertedAt: null,
      createdAt: now, updatedAt: now,
    };
    await db.insert('mentor_recommendations', record);
    res.status(201).json({
      recommendationId: record.id,
      message: 'Recommendation received. EduVistar will review it and invite the nominee to complete the full mentor application and safeguarding vetting. Recommendation alone does not approve a mentor.',
    });
  });

  // Monthly 1:1 booking request. Identity = menteeId + registered email
  // (guardian email also accepted for minors). Payment is confirmed by
  // EduVistar before the session link is issued: no fake checkout.
  router.post('/bookings', publicLimiter, async (req, res) => {
    const { menteeId, email, mentorId, startsAt, notes } = req.body || {};
    const mentee = db.findOne('mentees', m => m.id === menteeId);
    const emailNorm = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (mentee && emailNorm !== mentee.email && emailNorm !== (mentee.guardianEmail || '')) {
      return res.status(403).json({ error: 'Email does not match this mentee registration.' });
    }
    const mentor = db.findOne('mentors', m => m.id === mentorId);
    const check = bookingEligibility({ mentee, mentor, startsAt });
    if (!check.ok) return res.status(400).json({ error: check.error });
    if (mentee.isMinor && !mentee.consentVerifiedAt) {
      return res.status(403).json({ error: 'Guardian consent is recorded but not yet verified by EduVistar. We will confirm by email once verified, then booking opens.' });
    }
    const plan = planById(mentee.planId) || MENTOR_PLANS[0];
    const clash = db.findOne('mentorship_bookings', b =>
      b.mentorId === mentorId && b.startsAt === new Date(startsAt).toISOString() &&
      ['pending_confirmation', 'confirmed'].includes(b.status));
    if (clash) return res.status(409).json({ error: 'That mentor already has a session at this time. Choose another time.' });
    const now = new Date().toISOString();
    const booking = {
      id: uid('mbook'), menteeId, mentorId,
      menteeName: `${mentee.firstName} ${mentee.lastName}`,
      mentorName: `${mentor.firstName} ${mentor.lastName}`,
      trackId: mentee.trackId, planId: plan.id,
      priceNgn: plan.priceNgn, priceUsd: plan.priceUsd,
      startsAt: new Date(startsAt).toISOString(), durationMinutes: 60,
      notes: typeof notes === 'string' ? notes.trim().slice(0, 1000) : '',
      status: 'pending_confirmation', meetingLink: '',
      guardianNotified: false, sessionSummary: '',
      createdAt: now, updatedAt: now,
    };
    await db.insert('mentorship_bookings', booking);
    res.status(201).json({ bookingId: booking.id, status: booking.status,
      message: 'Session requested. EduVistar confirms payment and sends the scheduled session link to the mentee and parent/guardian.' });
  });

  // ── Admin vetting ──────────────────────────────────────────────────
  router.get('/admin/overview', ...adminOnly, (req, res) => {
    res.json({
      mentors: db.find('mentors'),
      mentees: db.find('mentees'),
      bookings: db.find('mentorship_bookings'),
      recommendations: db.find('mentor_recommendations'),
    });
  });


  // Admin CRUD: add a mentor directly (same validation as public apply),
  // edit every profile field, or remove the record. Approval still
  // requires all four vetting checks: admin creation is not a bypass.
  router.post('/admin/mentors', ...adminOnly, async (req, res) => {
    const { errors, value, ok } = validateMentorApplication(req.body || {}, {
      declarationSource: 'admin_recorded', maxDeclarationAgeDays: 3650,
    });
    if (!ok) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: errors });
    const existing = db.findOne('mentors', m => m.email === value.email);
    if (existing) return res.status(409).json({ error: 'A mentor with this email already exists. Edit that record instead.' });
    const status = req.body.status || 'pending';
    if (!MENTOR_STATUSES.includes(status)) return res.status(400).json({ error: 'Invalid mentor status.' });
    const vetting = {
      idChecked: req.body.vetting?.idChecked === true,
      referenceChecked: req.body.vetting?.referenceChecked === true,
      interviewDone: req.body.vetting?.interviewDone === true,
      safeguardingSigned: req.body.vetting?.safeguardingSigned === true,
    };
    if (status === 'approved') {
      const missing = Object.entries(vetting).filter(([, v]) => v !== true).map(([k]) => k);
      if (!value.safeguardingDeclaration?.acknowledged) missing.push('safeguardingDeclaration');
      if (missing.length) return res.status(400).json({ error: `Complete vetting before approval: missing: ${missing.join(', ')}.` });
    }
    const now = new Date().toISOString();
    const record = {
      id: uid('mentor'), ...value, status,
      safeguardingDeclaration: {
        ...value.safeguardingDeclaration,
        acceptedAt: value.safeguardingDeclaration.acceptedAt || now,
        source: 'admin_recorded',
      },
      featured: req.body.featured === true,
      vetting, createdAt: now, updatedAt: now, createdByAdmin: true,
    };
    await db.insert('mentors', record);
    res.status(201).json({ ok: true, mentor: record });
  });

  router.delete('/admin/mentors/:id', ...adminOnly, async (req, res) => {
    const mentor = db.findOne('mentors', m => m.id === req.params.id);
    if (!mentor) return res.status(404).json({ error: 'Mentor not found.' });
    await db.delete('mentors', mentor.id);
    res.json({ ok: true, removedMentorId: mentor.id });
  });

  router.patch('/admin/mentors/:id', ...adminOnly, async (req, res) => {
    const mentor = db.findOne('mentors', m => m.id === req.params.id);
    if (!mentor) return res.status(404).json({ error: 'Mentor not found.' });
    const updates = { updatedAt: new Date().toISOString() };
    if (req.body.status !== undefined) {
      if (!MENTOR_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid mentor status.' });
      if (req.body.status === 'approved') {
        const v = { ...(mentor.vetting || {}), ...(req.body.vetting || {}) };
        const missing = ['idChecked', 'referenceChecked', 'interviewDone', 'safeguardingSigned'].filter(k => v[k] !== true);
        const declarationAcknowledged = req.body.safeguardingDeclarationAck === true
          || mentor.safeguardingDeclaration?.acknowledged === true;
        if (!declarationAcknowledged) missing.push('safeguardingDeclaration');
        if (missing.length) return res.status(400).json({ error: `Complete vetting before approval: missing: ${missing.join(', ')}.` });
        updates.vetting = v;
      }
      updates.status = req.body.status;
    }
    if (req.body.vetting) updates.vetting = { ...(mentor.vetting || {}), ...req.body.vetting };
    if (typeof req.body.featured === 'boolean') updates.featured = req.body.featured;
    // Full profile edit: any submitted profile field revalidates the
    // merged record with the same rules as a public application.
    const profileKeys = ['firstName','lastName','email','phone','age','photoUrl','country','city','headline','profession','organisation','yearsExperience','trackId','trackIds','expertise','bio','qualifications','portfolioUrl','portfolioWorks','socialLinks','linkedin','languages','availabilityCalendar','availability','timezone','bankName','accountNumber','interviewAnswers','introVideoUrl','introVideoDurationSeconds','maxMentees','referenceName','referenceContact','references','identityDocumentType','identityDocumentRef','cvUrl','cvFileName','codeOfConductAck','safeguardingAck','safeguardingDeclarationAck','safeguardingDeclarationSignatureName','safeguardingDeclarationDate','safeguardingDeclaration'];
    if (profileKeys.some(k => req.body[k] !== undefined)) {
      const merged = { ...mentor, ...Object.fromEntries(profileKeys.filter(k => req.body[k] !== undefined).map(k => [k, req.body[k]])) };
      // A single-track edit must not fight the stored legacy array
      // (and vice versa); same for calendar vs its derived summary.
      if (req.body.trackId !== undefined && req.body.trackIds === undefined) delete merged.trackIds;
      if (req.body.trackIds !== undefined && req.body.trackId === undefined) delete merged.trackId;
      if (req.body.availabilityCalendar !== undefined && req.body.availability === undefined) delete merged.availability;
      if (req.body.socialLinks !== undefined && req.body.linkedin === undefined) delete merged.linkedin;
      const check = validateMentorApplication(merged, {
        declarationSource: mentor.safeguardingDeclaration?.source || 'admin_recorded',
        maxDeclarationAgeDays: 3650,
      });
      if (!check.ok) return res.status(400).json({ error: 'Please fix the highlighted fields.', fields: check.errors });
      const duplicate = db.findOne('mentors', m => m.email === check.value.email && m.id !== mentor.id);
      if (duplicate) return res.status(409).json({ error: 'Another mentor already uses this email.' });
      Object.assign(updates, check.value);
      updates.safeguardingDeclaration = {
        ...check.value.safeguardingDeclaration,
        acceptedAt: mentor.safeguardingDeclaration?.acceptedAt
          || check.value.safeguardingDeclaration.acceptedAt || updates.updatedAt,
        source: mentor.safeguardingDeclaration?.source
          || check.value.safeguardingDeclaration.source,
        representative: mentor.safeguardingDeclaration?.representative
          || check.value.safeguardingDeclaration.representative,
      };
    }
    if (req.body.safeguardingDeclarationRepresentativeName !== undefined) {
      const representativeName = typeof req.body.safeguardingDeclarationRepresentativeName === 'string'
        ? req.body.safeguardingDeclarationRepresentativeName.trim().slice(0, 160) : '';
      const declaration = updates.safeguardingDeclaration || mentor.safeguardingDeclaration;
      const resultingStatus = updates.status || mentor.status;
      if (!representativeName) {
        return res.status(400).json({ error: 'Enter the Mentors Connect representative name to countersign.' });
      }
      if (!declaration?.acknowledged) {
        return res.status(400).json({ error: 'The mentor declaration must be accepted before representative countersignature.' });
      }
      if (resultingStatus !== 'approved') {
        return res.status(400).json({ error: 'Representative countersignature is completed after mentor approval.' });
      }
      updates.safeguardingDeclaration = {
        ...declaration,
        representative: {
          status: 'signed',
          name: representativeName,
          signedAt: updates.updatedAt,
        },
      };
    }
    await db.update('mentors', mentor.id, updates);
    res.json({ ok: true, mentor: db.findOne('mentors', m => m.id === mentor.id) });
  });

  router.patch('/admin/recommendations/:id', ...adminOnly, async (req, res) => {
    const recommendation = db.findOne('mentor_recommendations', r => r.id === req.params.id);
    if (!recommendation) return res.status(404).json({ error: 'Recommendation not found.' });
    const updates = { updatedAt: new Date().toISOString() };
    if (req.body.status !== undefined) {
      if (!MENTOR_RECOMMENDATION_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid recommendation status.' });
      if (req.body.status === 'converted' && !recommendation.convertedMentorId) {
        return res.status(400).json({ error: 'A recommendation converts only when the nominee submits the full mentor application.' });
      }
      updates.status = req.body.status;
      if (req.body.status === 'invited') updates.invitedAt = updates.updatedAt;
    }
    if (typeof req.body.adminNotes === 'string') updates.adminNotes = req.body.adminNotes.trim().slice(0, 2000);
    await db.update('mentor_recommendations', recommendation.id, updates);
    res.json({ ok: true, recommendation: db.findOne('mentor_recommendations', r => r.id === recommendation.id) });
  });

  router.patch('/admin/mentees/:id', ...adminOnly, async (req, res) => {
    const mentee = db.findOne('mentees', m => m.id === req.params.id);
    if (!mentee) return res.status(404).json({ error: 'Mentee not found.' });
    const updates = { updatedAt: new Date().toISOString() };
    if (req.body.status !== undefined) {
      if (!MENTEE_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid mentee status.' });
      updates.status = req.body.status;
    }
    if (req.body.verifyConsent === true) {
      updates.consentVerifiedAt = new Date().toISOString();
      if (mentee.status === 'consent_pending') updates.status = 'registered';
    }
    if (typeof req.body.matchedMentorId === 'string') updates.matchedMentorId = req.body.matchedMentorId || null;
    await db.update('mentees', mentee.id, updates);
    res.json({ ok: true, mentee: db.findOne('mentees', m => m.id === mentee.id) });
  });

  router.patch('/admin/bookings/:id', ...adminOnly, async (req, res) => {
    const booking = db.findOne('mentorship_bookings', b => b.id === req.params.id);
    if (!booking) return res.status(404).json({ error: 'Booking not found.' });
    const updates = { updatedAt: new Date().toISOString() };
    if (req.body.status !== undefined) {
      if (!BOOKING_STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid booking status.' });
      updates.status = req.body.status;
    }
    if (typeof req.body.meetingLink === 'string') updates.meetingLink = req.body.meetingLink.trim().slice(0, 500);
    if (typeof req.body.sessionSummary === 'string') updates.sessionSummary = req.body.sessionSummary.trim().slice(0, 4000);
    if (typeof req.body.guardianNotified === 'boolean') updates.guardianNotified = req.body.guardianNotified;
    if ((updates.status === 'confirmed') && !(updates.meetingLink || booking.meetingLink)) {
      return res.status(400).json({ error: 'Add the scheduled session link before confirming: sessions happen only on EduVistar-issued links.' });
    }
    await db.update('mentorship_bookings', booking.id, updates);
    res.json({ ok: true, booking: db.findOne('mentorship_bookings', b => b.id === booking.id) });
  });

  return router;
}
