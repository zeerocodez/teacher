// Admin moderation (Emmanuel, 13 Dec 2026): admin may delete/remove
// any teacher detail that does not meet standard — intro video, photo,
// bio, subjects, etc. Removal clears the underlying fields so the
// derived application stage reopens incomplete (public gate then
// hides the teacher automatically). Reason required; caller writes
// audit + notification.
export const MODERATABLE_FIELDS = {
  introVideo: { label: 'Intro video', stage: 'video', clear: { introVideoYoutubeUrl: '', introVideoUploadUrl: '', introVideoUploadDurationSeconds: null, videoUrl: '' } },
  photo: { label: 'Profile photo', stage: 'personal', clear: { avatar: '', photoURL: '', photo: '', photoStandardMet: false } },
  bio: { label: 'Bio', stage: 'profile', clear: { bio: '' } },
  subjects: { label: 'Subjects', stage: 'subjects', clear: { subjects: [], subjectQualifications: {} } },
  curricula: { label: 'Curricula', stage: 'subjects', clear: { curricula: [] } },
  interviewAnswer: { label: 'Interview answer', stage: 'interview', clear: { interviewAnswer: '' } },
  qualifications: { label: 'Qualifications', stage: 'qualifications', clear: { qualification: '', qualificationInstitution: '', subjectQualifications: {}, examBodies: [] } },
  languages: { label: 'Languages', stage: 'personal', clear: { languages: [] } },
  location: { label: 'Tutoring location', stage: 'location', clear: { cities: [], neighborhoods: [], lessonModes: [] } },
  availability: { label: 'Availability', stage: 'profile', clear: { availabilityDeclared: false, availability: {}, weeklyAvailability: null, availabilitySlots: [] } },
  rate: { label: 'Hourly rate', stage: 'profile', clear: { rate: 0, hourlyRate: 0, rateUsd: null } },
};
export function planModerationRemoval(field, reason) {
  const spec = MODERATABLE_FIELDS[field];
  if (!spec) return { ok: false, error: `Unknown detail "${field}". Choose one of: ${Object.keys(MODERATABLE_FIELDS).join(', ')}.` };
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length < 5) return { ok: false, error: 'A reason is required (at least 5 characters) — the teacher is told why.' };
  return { ok: true, field, label: spec.label, stage: spec.stage, reason: cleanReason.slice(0, 500), updates: { ...spec.clear } };
}
