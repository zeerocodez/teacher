// Admin vetting dossier (Emmanuel, 16 Dec 2026): EVERY submitted
// application field, grouped by the 7 stages, so vetting never hides
// what a tutor submitted. Empty fields read "Not submitted" — absence
// is shown honestly, never omitted. Pure + tested; AdminDashboard
// only renders this.
import { TUTOR_QUESTIONS, INTERVIEW_QUESTION } from './teacherApplication.js';
import { normaliseSocialLinks } from './socialLinks.js';

const NOT = 'Not submitted';
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : (typeof v === 'number' && Number.isFinite(v) ? String(v) : NOT));
const list = (v) => (Array.isArray(v) && v.length ? v.join(', ') : NOT);
const yesNo = (v) => (v === true ? 'Yes' : 'No');

function availabilityText(a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return NOT;
  const days = Object.entries(a).filter(([, s]) => Array.isArray(s) && s.length)
    .map(([d, s]) => `${d}: ${s.join(', ')}`);
  return days.length ? days.join(' · ') : NOT;
}

export function buildAdminVettingSections(t) {
  const r = t || {};
  const socials = Object.entries(normaliseSocialLinks(r));
  const subjectQuals = (r.subjectQualifications && typeof r.subjectQualifications === 'object' && !Array.isArray(r.subjectQualifications))
    ? Object.entries(r.subjectQualifications).filter(([, v]) => typeof v === 'string' && v.trim())
    : [];
  const answers = (r.tutorQuestionAnswers && typeof r.tutorQuestionAnswers === 'object') ? r.tutorQuestionAnswers : {};
  return [
    { key: 'personal', title: '1 · Personal information', rows: [
      ['Full name', text(r.name)], ['Username', text(r.username)], ['Email', text(r.email)],
      ['WhatsApp / phone', text(r.whatsapp || r.phone)], ['Based in', text(r.location)],
      ['Languages', list(r.languages)], ['Timezone', text(r.timezone)],
      ['Profile photo', r.avatar || r.photoURL || r.photo ? 'On file' : NOT],
      ['Social / professional profiles', socials.length ? socials.map(([k, v]) => `${k}: ${v}`).join(' · ') : NOT],
    ]},
    { key: 'location', title: '2 · Tutoring location', rows: [
      ['Lesson modes', list(r.lessonModes)], ['Cities covered', list(r.cities)],
      ['Neighbourhoods', list(r.neighborhoods)],
    ]},
    { key: 'qualifications', title: '3 · Qualifications', rows: [
      ['Years of experience', text(r.yearsExperience ?? r.experience)],
      ['Highest qualification', text(r.qualification)],
      ['Institution', text(r.qualificationInstitution)],
      ['Exam bodies', list(r.examBodies)],
      ['Qualification per subject', subjectQuals.length ? subjectQuals.map(([s, b]) => `${s}: ${b}`).join(' · ') : NOT],
    ]},
    { key: 'profile', title: '4 · Tutoring profile', rows: [
      ['Bio', text(r.bio)],
      ['Hourly rate', Number(r.rate) > 0 ? `₦${(Number(r.rate) / 100).toLocaleString()}/hr` : NOT],
      ['International rate', Number(r.rateUsd) > 0 ? `$${(Number(r.rateUsd) / 100).toLocaleString()}/hr` : NOT],
      ['Grade levels', list(r.gradeLevels)], ['Availability', availabilityText(r.availability)],
      ['Classroom link', text(r.classroomLink)], ['Recording tool', text(r.recordingTool)],
      ['Payout bank account', r.bankDetails || r.bankAccount ? 'On file (details masked)' : NOT],
    ]},
    { key: 'subjects', title: '5 · Subjects', rows: [
      ['Subjects', list(r.subjects)], ['Curricula', list(r.curricula)],
    ]},
    { key: 'interview', title: '6 · Interview answer', rows: [
      [INTERVIEW_QUESTION, text(r.interviewAnswer)],
      ...TUTOR_QUESTIONS.map(({ key, question }) => [question, text(answers[key])]),
    ]},
    { key: 'video', title: '7 · Intro video', rows: [
      ['YouTube intro link', text(r.introVideoYoutubeUrl)],
      ['Uploaded intro video', r.introVideoUploadUrl ? `${r.introVideoUploadUrl}${r.introVideoUploadDurationSeconds ? ` (${r.introVideoUploadDurationSeconds}s)` : ''}` : NOT],
      ['Profile / legacy video', text(r.videoUrl)],
      ['Video standard declared', yesNo(r.videoStandardMet)],
    ]},
    { key: 'record', title: 'Record', rows: [
      ['Status', text(r.status)], ['Verified', yesNo(r.verified)],
      ['Academy completed', yesNo(r.academyCompleted)],
      ['Government ID (legacy)', r.govIdUrl || r.govId ? 'On file' : NOT],
      ['Degree document (legacy)', r.degreeUrl || r.degree ? 'On file' : NOT],
      ['CV (legacy)', r.cvUrl ? 'On file' : NOT],
      ['Submitted', text(r.createdAt)],
    ]},
  ];
}
