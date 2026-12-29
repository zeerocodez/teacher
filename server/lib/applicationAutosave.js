// Server-side application autosave + funnel instrumentation (22 Dec 2026).
// Pure helpers: merge only meaningful submitted values (never blank-wipe),
// and fold funnel events into a capped summary on the teacher record.
// 'username' belongs here: it is chosen on step 1, and without
// autosave a tutor who switched device (or whose submit failed)
// lost it and could find it taken on return (29 Dec 2026 audit).
// The endpoint still validates shape/uniqueness before storing it.
const TEXT_FIELDS = ['name','username','location','whatsapp','linkedin','timezone','classroomLink','recordingTool','bio','qualification','qualificationInstitution','interviewAnswer','introVideoYoutubeUrl','introVideoUploadUrl','avatar','currency'];
const ARRAY_FIELDS = ['subjects','curricula','gradeLevels','languages','lessonModes','cities','neighborhoods','examBodies'];
const OBJECT_FIELDS = ['socialLinks','availability','subjectQualifications','tutorQuestionAnswers'];
const EVENT_TYPES = new Set(['step_viewed','step_completed','validation_error','upload_failure','autosave','submitted']);

export function autosavePatch(body = {}) {
  const patch = {};
  for (const f of TEXT_FIELDS) if (typeof body[f] === 'string' && body[f].trim()) patch[f] = body[f].trim().slice(0, f === 'bio' || f === 'interviewAnswer' ? 4000 : 500);
  for (const f of ARRAY_FIELDS) if (Array.isArray(body[f]) && body[f].length) patch[f] = body[f].filter(x => typeof x === 'string' && x.trim()).slice(0, 60);
  for (const f of OBJECT_FIELDS) if (body[f] && typeof body[f] === 'object' && !Array.isArray(body[f]) && Object.keys(body[f]).length) patch[f] = body[f];
  if (Number.isFinite(body.rate) && body.rate > 0) patch.rate = body.rate;
  if (Number.isFinite(body.rateUsd) && body.rateUsd > 0) patch.rateUsd = body.rateUsd;
  if (Number.isInteger(body.yearsExperience) && body.yearsExperience >= 0 && body.yearsExperience <= 60) patch.yearsExperience = body.yearsExperience;
  if (typeof body.introVideoUploadDurationSeconds === 'number' && body.introVideoUploadDurationSeconds > 0) patch.introVideoUploadDurationSeconds = body.introVideoUploadDurationSeconds;
  if (body.videoStandardMet === true) patch.videoStandardMet = true;
  return patch;
}

export function applyFunnelEvent(existing, event, now = new Date().toISOString()) {
  const type = EVENT_TYPES.has(event?.type) ? event.type : 'autosave';
  const step = Number.isInteger(event?.step) && event.step >= 1 && event.step <= 7 ? event.step : null;
  const prev = (existing && typeof existing === 'object') ? existing : {};
  const events = Array.isArray(prev.events) ? prev.events.slice(-199) : [];
  events.push({ type, step, detail: typeof event?.detail === 'string' ? event.detail.slice(0, 200) : undefined, at: now });
  const stepReached = { ...(prev.stepReached || {}) };
  const stepCompleted = { ...(prev.stepCompleted || {}) };
  if (step && type === 'step_viewed') stepReached[step] = stepReached[step] || now;
  if (step && type === 'step_completed') stepCompleted[step] = stepCompleted[step] || now;
  return {
    startedAt: prev.startedAt || now,
    updatedAt: now,
    lastStep: step || prev.lastStep || null,
    lastEvent: type,
    stepReached, stepCompleted,
    validationErrors: (prev.validationErrors || 0) + (type === 'validation_error' ? 1 : 0),
    uploadFailures: (prev.uploadFailures || 0) + (type === 'upload_failure' ? 1 : 0),
    autosaves: (prev.autosaves || 0) + (type === 'autosave' ? 1 : 0),
    events,
  };
}
