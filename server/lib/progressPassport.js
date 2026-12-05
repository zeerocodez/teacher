// ── Progress Passport (Phase 5) ─────────────────────────────────────────────
// A per-learner, over-time view assembled ONLY from records the platform
// already holds: completed sessions, the teacher's Communication Book
// entries, structured lesson notes (topic + grasp score) and assignments.
// Per-lesson reports are snapshots; the passport is what they add up to —
// and it is portable: the same aggregation renders the parent-facing view
// and the downloadable document a family can hand to a new teacher or a
// new school.
//
// Honesty contract (same as parentDigest / commbookDraft):
//   - Every number is counted from stored records. Nothing is smoothed,
//     estimated or defaulted: a learner with no completed lessons gets an
//     honestly empty passport, and a missing average stays null — never a
//     made-up figure (the legacy /api/reports/download route's invented
//     "80" average and "100%" attendance are exactly what this replaces).
//   - Placeholder Communication Book entries (the system stand-ins a
//     teacher has not written yet) never appear as reports; they count as
//     reports still pending.
//   - This module READS and aggregates only. It writes nothing and never
//     touches escrow, booking or the Communication Book writers.

import { isRealEntry } from './commbookDraft.js';
import { escapeHtml } from './security.js';

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const clip = (v, n = 1200) => str(v).slice(0, n);
const uniqByLower = (items) => {
  const seen = new Set();
  const out = [];
  for (const item of items) {
    const key = String(item || '').toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
};
const timeOf = (v) => {
  const t = new Date(v || 0).getTime();
  return Number.isFinite(t) ? t : 0;
};

// Sessions that belong to this learner. Modern records carry studentId;
// older ones are matched the way the rest of the codebase matches them —
// same parent account + the learner's name. The parentId scope is a hard
// boundary either way: another family's records can never leak in here.
export function learnerSessions(db, student) {
  const parentUid = student.parentUid;
  const ids = new Set([student.uid, student.id].filter(Boolean).map(String));
  const nameKey = str(student.name).toLowerCase();
  return db.find('sessions', (s) => {
    if (!s || s.parentId !== parentUid) return false;
    if (s.studentId != null && String(s.studentId) !== '') return ids.has(String(s.studentId));
    return nameKey !== '' && str(s.studentName).toLowerCase() === nameKey;
  });
}

// Communication Book entries for a set of sessions, merged from the
// standalone collection and the copy embedded on the session record —
// the same two-source merge GET /api/communication-books performs.
// Standalone rows win when both exist.
function entriesForSessions(db, sessions) {
  const sessionIds = new Set(sessions.map((s) => s.id));
  const bySession = new Map();
  for (const cb of db.find('communication_books', (e) => e && sessionIds.has(e.sessionId))) {
    if (!bySession.has(cb.sessionId)) bySession.set(cb.sessionId, cb);
  }
  for (const s of sessions) {
    if (s.communicationBook && !bySession.has(s.id)) bySession.set(s.id, s.communicationBook);
  }
  return bySession;
}

// ── The full aggregation ────────────────────────────────────────────────────
// `student` is a record from the students collection. Returns the passport
// model the parent view and the downloadable document both render from.
export function buildLearnerPassport(db, student) {
  const sessions = learnerSessions(db, student);
  const byCompletion = (a, b) =>
    (timeOf(a.completedAt) || timeOf(a.createdAt)) - (timeOf(b.completedAt) || timeOf(b.createdAt));
  const completed = sessions.filter((s) => s.status === 'Completed').slice().sort(byCompletion);
  const cancelled = sessions.filter((s) => s.status === 'Cancelled');

  const entryBySession = entriesForSessions(db, completed);
  const realEntries = [];
  let reportsPending = 0;
  for (const s of completed) {
    const entry = entryBySession.get(s.id);
    if (entry && isRealEntry(entry)) realEntries.push({ session: s, entry });
    else reportsPending += 1;
  }
  realEntries.sort((a, b) =>
    (timeOf(a.entry.createdAt) || timeOf(a.session.completedAt)) -
    (timeOf(b.entry.createdAt) || timeOf(b.session.completedAt)));

  // Topics in the order they were actually covered: the structured lesson
  // note's topic and the teacher's own topicsCovered text, lesson by
  // lesson. Recorded strings are kept as recorded — never split or
  // paraphrased.
  const topics = [];
  for (const s of completed) {
    const noteTopic = str(s.lessonNotes?.topic);
    if (noteTopic) topics.push(noteTopic);
    const entry = entryBySession.get(s.id);
    if (entry && isRealEntry(entry)) {
      const covered = str(entry.topicsCovered);
      if (covered) topics.push(covered);
    }
  }

  // Grasp trend: the /5 scores teachers recorded in lesson notes, in
  // chronological order. The raw series is the trend — no smoothing. The
  // average is the plain mean of those recorded scores, or null when no
  // score was ever recorded.
  const graspTrend = completed
    .filter((s) => typeof s.lessonNotes?.graspScore === 'number')
    .map((s) => ({
      at: s.completedAt || s.createdAt || null,
      score: s.lessonNotes.graspScore,
      subject: str(s.subject),
      topic: str(s.lessonNotes?.topic),
    }));
  const graspAverage = graspTrend.length > 0
    ? Math.round((graspTrend.reduce((sum, g) => sum + g.score, 0) / graspTrend.length) * 10) / 10
    : null;

  // Attendance, grounded the parentDigest way: of the lessons that reached
  // an outcome (completed or cancelled), how many took place. Sessions
  // still pending have no outcome and are counted neither way.
  const attendanceTotal = completed.length + cancelled.length;
  const arrivalVerified = completed.filter((s) => s.clockedIn === true || s.handshakeVerified === true).length;

  // Homework: assignments are matched inside this learner's own
  // linkage (Phase 6, 5 Dec 2026) — the parentId/studentId stamps when
  // present, otherwise the learner's name confirmed by one of the
  // learner's OWN teachers (from the sessions above). The old rule
  // matched by name across the whole platform, so a same-named
  // stranger's graded homework (titles and scores) could land in this
  // child's downloadable passport.
  const nameKey = str(student.name).toLowerCase();
  const learnerTeacherIds = new Set(sessions.map((s) => s.teacherId).filter(Boolean));
  const assignments = nameKey
    ? db.find('assignments', (a) => {
      if (!a) return false;
      if (a.parentId && a.parentId !== student.parentUid) return false;
      if (a.studentId) return String(a.studentId) === String(student.uid) || String(a.studentId) === String(student.id);
      if (a.parentId) return str(a.studentName).toLowerCase() === nameKey;
      return learnerTeacherIds.has(a.teacherId) && str(a.studentName).toLowerCase() === nameKey;
    })
    : [];
  const gradedWork = assignments
    .filter((a) => a.status === 'Graded' && typeof a.grade?.score === 'number')
    .slice()
    .sort((a, b) => timeOf(b.updatedAt || b.createdAt) - timeOf(a.updatedAt || a.createdAt))
    .map((a) => ({
      title: str(a.title) || 'Assignment',
      score: a.grade.score,
      feedback: clip(a.grade?.feedback, 300),
      teacherName: str(a.teacherName),
      at: a.updatedAt || a.createdAt || null,
    }));
  const homework = {
    set: assignments.length,
    submitted: assignments.filter((a) => a.status === 'Submitted' || a.status === 'Graded').length,
    graded: assignments.filter((a) => a.status === 'Graded').length,
    awaitingSubmission: assignments.filter((a) => a.status === 'Pending').length,
    gradedWork,
  };

  // Teachers this learner has actually had lessons booked with, most
  // recent activity first.
  const teacherMap = new Map();
  for (const s of sessions) {
    const key = String(s.teacherId || s.teacherName || '');
    if (!key) continue;
    if (!teacherMap.has(key)) {
      teacherMap.set(key, {
        teacherId: s.teacherId || null,
        teacherName: str(s.teacherName) || 'Teacher',
        lessonsCompleted: 0,
        lastLessonAt: null,
      });
    }
    const t = teacherMap.get(key);
    if (s.status === 'Completed') {
      t.lessonsCompleted += 1;
      const at = s.completedAt || s.createdAt || null;
      if (!t.lastLessonAt || timeOf(at) > timeOf(t.lastLessonAt)) t.lastLessonAt = at;
    }
  }
  const teachers = [...teacherMap.values()].sort((a, b) => timeOf(b.lastLessonAt) - timeOf(a.lastLessonAt));

  const subjects = uniqByLower([
    ...(Array.isArray(student.subjects) ? student.subjects.map(str) : []),
    ...completed.map((s) => str(s.subject)),
  ]);

  const firstLessonAt = completed.length ? (completed[0].completedAt || completed[0].createdAt || null) : null;
  const lastLessonAt = completed.length
    ? (completed[completed.length - 1].completedAt || completed[completed.length - 1].createdAt || null)
    : null;

  return {
    learner: {
      id: student.uid || student.id,
      name: str(student.name) || 'Learner',
      isSelf: student.isSelf === true,
      subjects: Array.isArray(student.subjects) ? student.subjects.map(str).filter(Boolean) : [],
    },
    generatedAt: new Date().toISOString(),
    hasActivity: completed.length > 0,
    period: { firstLessonAt, lastLessonAt },
    totals: {
      lessonsCompleted: completed.length,
      lessonsCancelled: cancelled.length,
      reportsWritten: realEntries.length,
      reportsPending,
    },
    subjects,
    teachers,
    topicsCovered: uniqByLower(topics),
    grasp: { trend: graspTrend, average: graspAverage },
    attendance: {
      completed: completed.length,
      cancelled: cancelled.length,
      total: attendanceTotal,
      rate: attendanceTotal > 0 ? Math.round((completed.length / attendanceTotal) * 100) : null,
      arrivalVerified,
    },
    homework,
    timeline: completed.map((s) => ({
      sessionId: s.id,
      at: s.completedAt || s.createdAt || null,
      subject: str(s.subject),
      teacherName: str(s.teacherName),
      topic: str(s.lessonNotes?.topic),
      graspScore: typeof s.lessonNotes?.graspScore === 'number' ? s.lessonNotes.graspScore : null,
      hasReport: Boolean(entryBySession.get(s.id) && isRealEntry(entryBySession.get(s.id))),
    })),
    reports: realEntries.map(({ entry }) => ({
      at: entry.createdAt || null,
      subject: str(entry.subject),
      teacherName: str(entry.teacherName),
      topicsCovered: str(entry.topicsCovered),
      classSummary: clip(entry.classSummary),
      homework: str(entry.homework),
      nextFocus: str(entry.nextFocus),
      studentEngagement: str(entry.studentEngagement),
    })),
  };
}

// ── The rematching summary ──────────────────────────────────────────────────
// The compact context a parent may share with a NEW teacher via a tutor
// request: where the learner currently is — level facts, subjects, topics
// so far, current focus. Derived from the same aggregation; it is a
// summary, never a copy of the raw history (no report texts, no scores
// list, no homework detail).
export function buildPassportSummary(db, student) {
  const passport = buildLearnerPassport(db, student);
  const latestReport = passport.reports.length ? passport.reports[passport.reports.length - 1] : null;
  return {
    studentId: passport.learner.id,
    learnerName: passport.learner.name,
    isSelf: passport.learner.isSelf,
    lessonsCompleted: passport.totals.lessonsCompleted,
    subjects: passport.subjects.slice(0, 6),
    topicsSoFar: passport.topicsCovered.slice(-8),
    currentFocus: latestReport ? str(latestReport.nextFocus) || null : null,
    lastLessonAt: passport.period.lastLessonAt,
    generatedAt: passport.generatedAt,
  };
}

// One-line rendering of the summary for notifications/messages to the
// assigned teacher — exactly what the new teacher is told, nothing more.
export function passportSummaryLine(summary) {
  if (!summary) return '';
  const parts = [
    `${summary.lessonsCompleted} lesson${summary.lessonsCompleted === 1 ? '' : 's'} completed so far`,
  ];
  if (summary.subjects?.length) parts.push(`subjects: ${summary.subjects.join(', ')}`);
  if (summary.topicsSoFar?.length) parts.push(`topics covered: ${summary.topicsSoFar.join('; ')}`);
  if (summary.currentFocus) parts.push(`current focus: ${summary.currentFocus}`);
  return parts.join(' · ');
}

// ── The downloadable document ───────────────────────────────────────────────
// A self-contained, print-friendly HTML document rendered from the SAME
// passport model as the in-app view, so the two can never disagree. HTML
// is the right artefact here (rather than the rate card's canvas PNG): a
// passport is a multi-section text document, and the codebase's document
// downloads are server-rendered HTML the parent can save or print to PDF
// from any phone browser.
const fmtDate = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export function renderPassportHtml(passport) {
  const p = passport;
  const period = p.period.firstLessonAt
    ? `${fmtDate(p.period.firstLessonAt)} – ${fmtDate(p.period.lastLessonAt)}`
    : 'No completed lessons yet';
  const stat = (value, label) => `
          <div class="stat-card">
            <div class="stat-val">${escapeHtml(value)}</div>
            <div class="stat-lbl">${escapeHtml(label)}</div>
          </div>`;
  const attendanceValue = p.attendance.rate === null ? '—' : `${p.attendance.rate}%`;
  const graspValue = p.grasp.average === null ? '—' : `${p.grasp.average} / 5`;

  const topicsHtml = p.topicsCovered.length
    ? `<ul class="topics">${p.topicsCovered.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
    : '<p class="empty">No topics recorded yet.</p>';

  const graspHtml = p.grasp.trend.length
    ? `<table class="rows">${p.grasp.trend.map((g) => `
            <tr><td>${escapeHtml(fmtDate(g.at))}</td><td>${escapeHtml(g.subject || 'Lesson')}</td><td>${escapeHtml(g.topic || '')}</td><td class="score">${escapeHtml(g.score)} / 5</td></tr>`).join('')}
          </table>`
    : '<p class="empty">No grasp scores recorded yet.</p>';

  const timelineHtml = p.timeline.length
    ? `<table class="rows">${p.timeline.slice().reverse().map((t) => `
            <tr><td>${escapeHtml(fmtDate(t.at))}</td><td>${escapeHtml(t.subject || 'Lesson')}</td><td>${escapeHtml(t.teacherName)}</td><td>${t.hasReport ? 'Report written' : 'Report pending'}</td></tr>`).join('')}
          </table>`
    : '<p class="empty">No completed lessons yet.</p>';

  const reportsHtml = p.reports.length
    ? p.reports.slice().reverse().map((r) => `
          <div class="report">
            <div class="report-head"><strong>${escapeHtml(r.subject || 'Lesson')}</strong> · ${escapeHtml(r.teacherName)} · ${escapeHtml(fmtDate(r.at))}</div>
            ${r.topicsCovered ? `<div class="report-row"><span>Topics covered</span>${escapeHtml(r.topicsCovered)}</div>` : ''}
            <p>${escapeHtml(r.classSummary)}</p>
            ${r.nextFocus ? `<div class="report-row"><span>Next focus</span>${escapeHtml(r.nextFocus)}</div>` : ''}
            ${r.homework ? `<div class="report-row"><span>Homework</span>${escapeHtml(r.homework)}</div>` : ''}
          </div>`).join('')
    : '<p class="empty">No teacher reports written yet.</p>';

  const gradedHtml = p.homework.gradedWork.length
    ? `<table class="rows">${p.homework.gradedWork.map((g) => `
            <tr><td>${escapeHtml(fmtDate(g.at))}</td><td>${escapeHtml(g.title)}</td><td>${escapeHtml(g.teacherName)}</td><td class="score">${escapeHtml(g.score)} / 100</td></tr>`).join('')}
          </table>`
    : '<p class="empty">No graded homework yet.</p>';

  const teachersHtml = p.teachers.length
    ? p.teachers.map((t) => `${escapeHtml(t.teacherName)} (${t.lessonsCompleted} lesson${t.lessonsCompleted === 1 ? '' : 's'})`).join(' · ')
    : 'None yet';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>EduVistar Progress Passport - ${escapeHtml(p.learner.name)}</title>
  <style>
    body { font-family: 'Poppins', system-ui, sans-serif; background: #F2F0E9; color: #1A1A1A; padding: 32px 16px; margin: 0; }
    .card { max-width: 800px; margin: 0 auto; background: #FFF; border: 1px solid #2E4036; border-radius: 24px; padding: 40px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #2E4036; padding-bottom: 20px; gap: 16px; }
    .logo { font-size: 24px; font-weight: 800; color: #2E4036; text-transform: uppercase; font-family: 'Poppins', system-ui, sans-serif; }
    .title { font-size: 18px; color: #B84A26; font-weight: bold; text-align: right; }
    .meta-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin: 28px 0; }
    .meta-item { background: #F2F0E9; padding: 14px 18px; border-radius: 12px; }
    .meta-label { font-size: 10px; text-transform: uppercase; color: #666; font-weight: bold; margin-bottom: 4px; }
    .meta-value { font-size: 16px; font-weight: bold; color: #2E4036; }
    .stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 36px; }
    .stat-card { text-align: center; border: 1px solid #E2E8F0; border-radius: 16px; padding: 18px 8px; }
    .stat-val { font-size: 26px; font-weight: 800; color: #B84A26; }
    .stat-lbl { font-size: 10px; text-transform: uppercase; color: #666; margin-top: 4px; }
    .section-title { font-size: 15px; font-weight: bold; color: #2E4036; border-bottom: 1px solid #E2E8F0; padding-bottom: 8px; margin: 32px 0 16px; text-transform: uppercase; }
    table.rows { width: 100%; border-collapse: collapse; font-size: 13px; }
    table.rows td { padding: 9px 8px; border-bottom: 1px solid #F2F0E9; vertical-align: top; }
    table.rows td.score { font-weight: bold; color: #2E4036; white-space: nowrap; text-align: right; }
    ul.topics { margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.7; }
    .report { border: 1px solid #F2F0E9; border-radius: 12px; padding: 16px; margin-bottom: 12px; font-size: 13px; }
    .report-head { color: #2E4036; margin-bottom: 6px; }
    .report p { margin: 6px 0; line-height: 1.6; }
    .report-row { margin-top: 6px; }
    .report-row span { font-weight: bold; color: #2E4036; margin-right: 8px; }
    .empty { font-size: 13px; color: #666; font-style: italic; }
    .footer { text-align: center; margin-top: 36px; border-top: 1px solid #E2E8F0; padding-top: 18px; font-size: 10px; color: #666; line-height: 1.6; }
    @media print { body { background: #FFF; padding: 0; } .card { border: none; padding: 0; } }
    @media (max-width: 560px) { .stats-grid { grid-template-columns: 1fr 1fr; } .meta-grid { grid-template-columns: 1fr; } .card { padding: 24px; } }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div class="logo">EduVistar</div>
      <div class="title">Progress Passport</div>
    </div>

    <div class="meta-grid">
      <div class="meta-item">
        <div class="meta-label">Learner</div>
        <div class="meta-value">${escapeHtml(p.learner.name)}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">Period covered</div>
        <div class="meta-value">${escapeHtml(period)}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">Subjects</div>
        <div class="meta-value">${escapeHtml(p.subjects.join(', ') || '—')}</div>
      </div>
      <div class="meta-item">
        <div class="meta-label">Teachers</div>
        <div class="meta-value" style="font-size:13px">${teachersHtml}</div>
      </div>
    </div>

    <div class="stats-grid">
      ${stat(p.totals.lessonsCompleted, 'Lessons completed')}
      ${stat(attendanceValue, 'Attendance')}
      ${stat(graspValue, 'Avg. grasp score')}
      ${stat(p.homework.graded, 'Homework graded')}
    </div>

    <div class="section-title">Topics Covered</div>
    ${topicsHtml}

    <div class="section-title">Grasp Scores (teacher-recorded, per lesson)</div>
    ${graspHtml}

    <div class="section-title">Lesson Timeline</div>
    ${timelineHtml}

    <div class="section-title">Teacher Reports</div>
    ${reportsHtml}

    <div class="section-title">Graded Homework</div>
    ${gradedHtml}

    <div class="footer">
      Generated ${escapeHtml(fmtDate(p.generatedAt))} from ${escapeHtml(p.learner.name)}'s actual EduVistar lesson records — sessions, teacher reports, lesson notes and homework.<br>
      EduVistar · Operated by Morichcare Educational Enterprise · eduvistar.com
    </div>
  </div>
</body>
</html>`;
}
