import express from 'express';
import { makeRateLimiter, cleanString } from '../lib/httpGuards.js';
import { db } from '../db.js';
import { apiKeyMatches, isApprovedTeacherRecord } from '../lib/security.js';
import { isRegistrationComplete } from '../../src/utils/teacherApplication.js';

const b2bRateLimiter = makeRateLimiter({ max: 60, message: 'Too many B2B requests, please try again later.' });

const router = express.Router();

// Middleware: Authenticate B2B School API Key
function authenticateB2BSchool(req, res, next) {
  const apiKey = req.headers['x-b2b-api-key'];
  if (!apiKey) {
    return res.status(401).json({ error: "B2B API authentication key is required in 'x-b2b-api-key' header." });
  }

  // Keys are stored as sha256 hashes only; legacy plaintext rows must
  // be rotated and no longer authenticate.
  const school = db.find('b2b_schools').find(sch => apiKeyMatches(apiKey, sch.apiKey));
  if (!school) {
    return res.status(403).json({ error: "Invalid B2B school API key." });
  }

  // Ensure key is active and not revoked
  if (school.status !== 'active') {
    return res.status(403).json({ error: "B2B school API key is inactive or has been revoked." });
  }

  req.school = school;
  next();
}

/**
 * GET list of vetted teachers matching school B2B filters (Subject, Rate limits)
 * URL: http://localhost:5000/api/b2b/schools/tutors
 */
router.get('/tutors', b2bRateLimiter, authenticateB2BSchool, (req, res) => {
  const subject = typeof req.query.subject === 'string' ? req.query.subject : '';
  const maxRate = req.query.maxRate;
  // The SAME public-display gate as the directory (9 Dec 2026): complete
  // application + approved + not admin-hidden. A B2B key must not become
  // a side door around the gate.
  let teachers = db.find('teachers', t =>
    isApprovedTeacherRecord(t) && isRegistrationComplete(t) && t.featured !== false && t.hiddenByAdmin !== true);

  if (subject) {
    teachers = teachers.filter(t => Array.isArray(t.subjects) && t.subjects.some(s => typeof s === 'string' && s.toLowerCase() === subject.toLowerCase()));
  }
  if (maxRate) {
    const rateLimit = parseInt(maxRate, 10);
    teachers = teachers.filter(t => t.rate <= rateLimit);
  }

  res.json({
    school: req.school.name,
    tutorsFoundCount: teachers.length,
    tutors: teachers.map(t => ({
      uid: t.uid,
      name: t.name,
      location: t.location,
      subjects: t.subjects,
      ratePerHour: t.rate,
      rating: t.rating,
      languages: t.languages
    }))
  });
});

/**
 * POST register a batch of students programmatically
 * URL: http://localhost:5000/api/b2b/schools/register-bulk-students
 */
router.post('/register-bulk-students', b2bRateLimiter, authenticateB2BSchool, async (req, res) => {
  const { students } = req.body; // Array of { name, dob, subjects }
  if (!students || !Array.isArray(students)) {
    return res.status(400).json({ error: "Missing or invalid students list batch array in request body." });
  }

  if (students.length === 0) return res.status(400).json({ error: "Students list is empty." });
  if (students.length > 200) return res.status(400).json({ error: "Bulk registration is capped at 200 students per request." });
  for (const s of students) {
    if (!s || typeof s.name !== 'string' || !s.name.trim()) {
      return res.status(400).json({ error: "Every student must have a name." });
    }
    if (s.subjects !== undefined && !Array.isArray(s.subjects)) {
      return res.status(400).json({ error: "Student subjects must be an array." });
    }
    // Date of birth is safeguarding data: never fabricate one.
    if (typeof s.dob !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.dob)
      || Number.isNaN(Date.parse(s.dob)) || Date.parse(s.dob) > Date.now()) {
      return res.status(400).json({ error: "Every student must have a valid date of birth (YYYY-MM-DD)." });
    }
  }
  // School records are created with `id` (older code read `.uid` and stored
  // undefined). Resolve the stable school id either way.
  const schoolId = req.school.id || req.school.uid;
  const createdStudents = [];
  for (const s of students) {
    const studentRecord = await db.insert('students', {
      parentUid: schoolId,
      schoolId,
      name: cleanString(s.name, 120),
      dob: s.dob,
      subjects: (s.subjects || []).filter(x => typeof x === 'string').slice(0, 20).map(x => x.slice(0, 80)),
      xp: 0,
      badges: ["B2B Enrolled"],
      schoolB2B: req.school.name
    });
    createdStudents.push(studentRecord);
  }

  res.json({
    school: req.school.name,
    bulkCountRegistered: createdStudents.length,
    registeredStudents: createdStudents
  });
});

/**
 * GET compliance sessions and escrow timesheets
 * URL: http://localhost:5000/api/b2b/schools/compliance
 */
router.get('/compliance', b2bRateLimiter, authenticateB2BSchool, (req, res) => {
  // Match sessions by STUDENT ID, never by name — two schools can both have
  // a student with the same name and must never see each other's sessions.
  const schoolId = req.school.id || req.school.uid;
  const students = db.find('students', s => s.parentUid === schoolId || s.schoolId === schoolId);
  const studentIds = new Set(students.map(s => s.id || s.uid).filter(Boolean));

  const sessions = db.find('sessions', s => s.studentId && studentIds.has(s.studentId));

  res.json({
    school: req.school.name,
    totalSessionsAudited: sessions.length,
    audits: sessions.map(s => ({
      sessionId: s.id,
      studentName: s.studentName,
      teacherName: s.teacherName,
      subject: s.subject || "General Tutoring",
      costNgnMinor: s.cost,
      status: s.status,
      slot: s.slot,
      clockedSeconds: (() => {
        const log = Array.isArray(s.clockLog) ? s.clockLog : [];
        const ended = [...log].reverse().find(e => e && e.event === 'lesson_ended' && Number.isFinite(Number(e.elapsedMinutes)));
        if (ended) return Math.round(Number(ended.elapsedMinutes) * 60);
        const times = log.map(e => Date.parse(e?.timestamp || '')).filter(Number.isFinite);
        return times.length >= 2 ? Math.round((Math.max(...times) - Math.min(...times)) / 1000) : null;
      })()
    }))
  });
});

export default router;
