// DNG-gap helpers (28 Dec 2026): pure, testable logic shared by the
// teacher gate, Communication Book, classroom room, AI fallbacks and
// onboarding quality meter. No invented claims: template drafts are
// labelled templates, never AI.

export function isTransientGateStatus(status) {
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

export function gateStatusFromPayload(data) {
  if (!data || typeof data !== 'object') return 'error';
  if (typeof data.teacher?.registrationComplete === 'boolean') {
    return data.teacher.registrationComplete ? 'complete' : 'incomplete';
  }
  return null; // caller falls back to local derivation
}

export function communicationBookSummary(sessions = [], entries = []) {
  const bySession = new Map();
  for (const e of entries || []) {
    if (e && e.sessionId && !e.isPlaceholder && String(e.classSummary || '').trim()) bySession.set(e.sessionId, e);
  }
  for (const s of sessions || []) {
    const e = s?.communicationBook;
    if (s && e && !e.isPlaceholder && String(e.classSummary || '').trim() && !bySession.has(s.id)) {
      bySession.set(s.id, { ...e, sessionId: s.id, slot: s.slot, subject: e.subject || s.subject, studentName: e.studentName || s.studentName });
    }
  }
  const notes = [...bySession.values()].sort((a, b) =>
    new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
  const delivered = (sessions || []).filter(s => s && (s.status === 'Completed' || s.lessonEnded));
  const pending = delivered.filter(s => !bySession.has(s.id) && !s.lessonReport);
  return {
    notes,
    noteCount: notes.length,
    homeworkCount: notes.filter(n => String(n.homework || '').trim()).length,
    pendingReports: pending,
    pendingCount: pending.length,
    latest: notes[0] || null,
  };
}

function slotStartMs(session) {
  const raw = session?.slot?.startAt || session?.slot?.dateTime || session?.startAt || session?.scheduledAt;
  const ms = raw ? new Date(raw).getTime() : NaN;
  return Number.isFinite(ms) ? ms : null;
}

export function classroomRoom(session, teacher = {}, now = Date.now()) {
  const joinUrl = [session?.classLink, session?.classroomLink, teacher?.classroomLink]
    .find(v => typeof v === 'string' && /^https?:\/\//i.test(v.trim()))?.trim() || '';
  const startMs = slotStartMs(session);
  const minutesToStart = startMs === null ? null : Math.round((startMs - now) / 60000);
  const status = String(session?.status || '');
  const ended = status === 'Completed' || session?.lessonEnded === true;
  const canStart = !ended && status !== 'Cancelled' && status !== 'Rejected'
    && (minutesToStart === null || (minutesToStart <= 15 && minutesToStart >= -75));
  return {
    joinUrl,
    hasJoinUrl: Boolean(joinUrl),
    canStart,
    minutesToStart,
    label: ended ? 'Lesson ended — write the Communication Book note'
      : !joinUrl ? 'Add a classroom link, or start on the whiteboard'
      : canStart ? 'Start classroom room'
      : minutesToStart !== null && minutesToStart > 15 ? `Room opens 15 minutes before (${minutesToStart} min to go)`
      : 'Open classroom room',
    whiteboardHash: '#lesson-tools-whiteboard',
  };
}

export function nextClassroomSession(sessions = []) {
  const upcoming = (sessions || []).filter(s => s && !['Completed', 'Cancelled', 'Rejected', 'Pending Confirmation'].includes(s.status) && !s.lessonEnded);
  return upcoming.sort((a, b) => (slotStartMs(a) ?? Infinity) - (slotStartMs(b) ?? Infinity))[0] || null;
}

const clean = (v, max = 300) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

export function templateLessonDraft({ subject = '', topic = '', level = '', kind = 'plan' } = {}) {
  const s = clean(subject, 80) || 'the subject';
  const t = clean(topic, 120) || 'today’s topic';
  const l = clean(level, 60);
  return {
    aiAvailable: false,
    source: 'template',
    draft: {
      title: `${s}: ${t}`,
      subject: s === 'the subject' ? '' : s,
      classLevel: l,
      objectives: `By the end of the lesson, the learner can explain ${t}, work through guided examples, and answer practice questions independently.`,
      activities: kind === 'note'
        ? `Key ideas on ${t}; worked example; common mistakes to watch for; quick-check questions.`
        : `Starter (5 min): recall question. Teach (20 min): explain ${t} with one worked example. Guided practice (15 min). Independent practice (15 min). Wrap-up (5 min): learner teaches it back.`,
      assessment: 'Quick check: 3 questions — one recall, one guided, one independent. Note what to revisit next lesson.',
      notes: 'Template draft — edit it to match your learner before saving. Not AI-generated.',
    },
  };
}

export function bioQualityTips(bio = '', profile = {}) {
  const text = clean(bio, 2000);
  const tips = [];
  if (text.length < 180) tips.push('Add detail: who you teach, subjects/exams, and how your lessons run.');
  if (!/\d/.test(text) && !profile.yearsExperience) tips.push('Mention your years of teaching experience.');
  if (!(profile.subjects || []).length) tips.push('Name your strongest subjects.');
  if (!/(waec|neco|jamb|igcse|ib|sat|ielts|bece|exam)/i.test(text)) tips.push('Name any exam boards you prepare learners for.');
  if (!/(lesson|practice|feedback|homework|report)/i.test(text)) tips.push('Say what happens in a lesson and how parents hear progress.');
  return tips.slice(0, 4);
}

export function onboardingQuality(profile = {}) {
  const checks = [
    { key: 'photo', label: 'Clear profile photo', ok: Boolean(profile.avatar && !String(profile.avatar).startsWith('data:')) },
    { key: 'bio', label: 'Specific bio (180+ characters)', ok: clean(profile.bio, 5000).length >= 180 },
    { key: 'subjects', label: 'Subjects chosen', ok: (profile.subjects || []).length > 0 },
    { key: 'levels', label: 'Levels taught chosen', ok: (profile.gradeLevels || profile.levels || []).length > 0 },
    { key: 'availability', label: 'Weekly availability set', ok: Object.values(profile.availability || {}).some(v => Array.isArray(v) && v.length) },
    { key: 'rate', label: 'Hourly rate set', ok: Number(profile.rate) > 0 },
    { key: 'video', label: 'Intro video added', ok: Boolean(profile.videoUrl || profile.introVideoUploadUrl || profile.introVideoYoutubeUrl) },
    { key: 'experience', label: 'Years of experience', ok: profile.yearsExperience !== null && profile.yearsExperience !== undefined && profile.yearsExperience !== '' },
    { key: 'qualification', label: 'Qualification named', ok: Boolean(clean(profile.qualification)) },
    { key: 'classroom', label: 'Classroom link ready', ok: /^https?:\/\//i.test(String(profile.classroomLink || '')) },
  ];
  const done = checks.filter(c => c.ok).length;
  return {
    checks,
    done,
    total: checks.length,
    percent: Math.round((done / checks.length) * 100),
    next: checks.find(c => !c.ok) || null,
  };
}
