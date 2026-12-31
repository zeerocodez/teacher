import React, { useState, useEffect, useRef } from 'react';
import { getFlowDraft, saveFlowDraft, patchFlowDraft, clearFlowDraft, takeOnboardingRecovery } from '../utils/continuity';
import { expireSession, isSessionRejectedResponse } from '../utils/sessionExpiry';
import { auth } from '../firebase';
import { ArrowRight, ArrowLeft, CheckCircle, ShieldCheck, GraduationCap, Lock } from 'lucide-react';
import TutorAgreementModal from './TutorAgreementModal';
import { getTeacherAvatar, handleAvatarError, isRealTeacherAvatar } from '../utils/avatar';
import { uploadFileHosted } from '../utils/upload';
import { checkPhotoDimensions, probeImageDimensions, applyPhotoEdit, probeVideoDuration, INTRO_VIDEO_UPLOAD_MAX_BYTES } from '../utils/mediaStandards';
import PhotoConfirmModal from './PhotoConfirmModal';
import { SOCIAL_NETWORKS, validateSocialLinks } from '../utils/socialLinks';
import { MIN_BIO_CHARS, MAX_BIO_CHARS, bioLength, isBioValid, isBioWithinMax, bioErrorMessage, bioTooLongMessage, isPlatformBioBoilerplate, bioBoilerplateMessage } from '../utils/bioRule';
import { normalizeYearsExperience, MAX_YEARS_EXPERIENCE } from '../utils/yearsExperience';
import { onboardingStateFromTeacher, buildOnboardPayload, draftStrValue, draftArrValue, hasAnySlot } from '../utils/onboardingPrefill';
import { USD_RATE_BENCHMARK_HINT, formatNgnRateInUsd, usdMinorToNgnMinor } from '../utils/dualPricing';
import { useFxRates } from '../utils/useFxRates';
import BankAccountForm from './BankAccountForm';
import { ALL_SUBJECTS } from '../utils/subjectCatalogue';
import SubjectGroupPicker from './SubjectGroupPicker';
import { CURRICULA } from '../utils/curricula';
import { DECLARABLE_GRADE_LEVELS } from '../utils/homeLevels';
import { INTERVIEW_QUESTION, INTRO_VIDEO_BRIEF, EXAM_BODIES, APPLICATION_LANGUAGES, MIN_INTERVIEW_ANSWER_CHARS, MAX_INTERVIEW_ANSWER_CHARS, TUTOR_QUESTIONS, MIN_TUTOR_QUESTION_ANSWER_CHARS, MAX_TUTOR_QUESTION_ANSWER_CHARS, tutorQuestionAnswersComplete, validateYouTubeIntroUrl, validateIntroVideoUpload, validateIntroVideoDuration, getApplicationProgress } from '../utils/teacherApplication';
import { TOTAL_APPLICATION_STEPS, getApplicationStepGating, isStepReachable, lockedStepReason } from '../utils/applicationSteps';
import TeacherVideoPlayer from './TeacherVideoPlayer';
import { isNonNigerianCountry } from '../utils/teacherCountries';
import { onboardingQuality } from '../utils/dngGaps';

// ── The application (Emmanuel, 5 Dec 2026 — the Tuteria-type process) ───────
// Seven sections in three stages, mirroring Tuteria's tutor application:
//   Stage 1 — Personal information · Tutoring location · Your
//             qualifications · Tutoring profile · Add your subjects
//   Stage 2 — Interview: the written answer + the intro video
//             (YouTube link, or a direct upload — 7 Dec 2026)
//   Stage 3 — The Academy course option (Grade A) + review & submit
// There are NO document uploads: documents can be faked, so the
// questions and the video are the verification. Completion is derived
// server-side from the stored stage data (utils/teacherApplication.js)
// — the progress shown here is computed with the very same derivation,
// from the form's current values, so what the teacher sees is what the
// server will derive on save.
// The steps are SEQUENTIAL (Emmanuel, 10 Dec 2026): a step opens
// only when every step before it is complete — utils/applicationSteps.js
// is the one place that decides completeness, reachability and where
// a returning teacher lands. Saved progress is never wiped by the
// gating: an out-of-order completed step keeps its data and passes
// once the earlier gaps are filled.
const TOTAL_STEPS = TOTAL_APPLICATION_STEPS;

const parseList = (text) => String(text || '').split(',').map(s => s.trim()).filter(Boolean);

// "1 min 23 sec" / "45 sec" for the uploaded video's verified length.
const formatVideoLength = (seconds) => {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const r = total % 60;
  return m > 0 ? `${m} min ${r} sec` : `${r} sec`;
};

export default function TeacherOnboarding({ currentUser, onComplete, onBack }) {
  // Live FX: the rate-form ₦↔$ hints convert at the server's resolved
  // rate when it has landed (the constant inside the helpers until then).
  const fx = useFxRates();
  // Payout availability by country (5 Dec 2026): a teacher whose
  // account country is a known non-Nigeria country gets the factual
  // payout disclosure where the bank form would stand — payouts to
  // bank accounts outside Nigeria are being set up and are not live
  // yet, and the Nigerian bank-resolution form can never serve them.
  const nonNigerianTeacher = isNonNigerianCountry(currentUser?.country);
  // Session continuity: a wizard interrupted by a tab reload resumes
  // at the same step with the same entries (utils/continuity.js). The
  // draft holds the teacher's newest UNSAVED edits, so it is applied
  // after — and wins over — the persisted-record prefill below. The
  // agreement checkbox is deliberately NOT part of the draft: the
  // Tutor Agreement attestation is re-ticked every session.
  const [draft] = useState(() => getFlowDraft('onboarding') || takeOnboardingRecovery(currentUser?.uid, currentUser?.email));
  const draftRef = useRef(draft);
  // Draft overlay rule (see draftStrValue in onboardingPrefill.js): a
  // draft field wins only when it carries something — a blank draft
  // field is the ABSENCE of an edit (the draft is saved continuously,
  // even from a wizard that was merely opened), never an instruction
  // to erase the value the persisted record just supplied.
  const draftStr = draftStrValue;
  const draftArr = draftArrValue;
  const draftStep = draft && Number.isInteger(draft.step) ? Math.min(Math.max(draft.step, 1), TOTAL_STEPS) : 1;
  const [step, setStep] = useState(draftStep);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Point-of-action save feedback (5 Dec 2026): a successful submit
  // shows its saved state at the button itself before the wizard hands
  // over, so the teacher is never left staring at a button that simply
  // stopped spinning, unsure whether anything was saved.
  const [submitSaved, setSubmitSaved] = useState(false);
  const savedTimerRef = useRef(null);
  useEffect(() => () => { if (savedTimerRef.current) clearTimeout(savedTimerRef.current); }, []);
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [autosaveState, setAutosaveState] = useState('');
  const [isAgreementOpen, setIsAgreementOpen] = useState(false);

  // Section 1: Personal Info
  const [name, setName] = useState(() => draftStr(draft?.name, currentUser?.displayName || ''));
  const [username, setUsername] = useState(() => draftStr(draft?.username, ''));
  const [location, setLocation] = useState(() => draftStr(draft?.location, 'Lagos, Nigeria'));
  const [whatsapp, setWhatsapp] = useState(() => draftStr(draft?.whatsapp, ''));
  const [linkedin, setLinkedin] = useState(() => draftStr(draft?.linkedin, ''));
  const [socialLinks, setSocialLinks] = useState(() => (draft?.socialLinks && typeof draft.socialLinks === 'object' && !Array.isArray(draft.socialLinks) ? draft.socialLinks : { instagram: '', x: '', facebook: '', tiktok: '', youtube: '' }));
  const [languages, setLanguages] = useState(() => draftArr(draft?.languages, ['English']));
  const [avatar, setAvatar] = useState(() => draftStr(draft?.avatar, currentUser?.avatar || ''));

  // Section 2: Tutoring location
  const [lessonModes, setLessonModes] = useState(() => draftArr(draft?.lessonModes, ['online']));
  const [citiesText, setCitiesText] = useState(() => draftStr(draft?.citiesText, ''));
  const [neighborhoodsText, setNeighborhoodsText] = useState(() => draftStr(draft?.neighborhoodsText, ''));
  const [timezone, setTimezone] = useState(() => draftStr(draft?.timezone, 'Africa/Lagos'));

  // Section 3: Qualifications
  const [yearsExperience, setYearsExperience] = useState(() => draft?.yearsExperience ?? '');
  const [qualification, setQualification] = useState(() => draftStr(draft?.qualification, ''));
  const [qualificationInstitution, setQualificationInstitution] = useState(() => draftStr(draft?.qualificationInstitution, ''));
  const [examBodies, setExamBodies] = useState(() => draftArr(draft?.examBodies, []));

  // Section 4: Tutoring profile (bio, rates, availability, classes)
  const [bio, setBio] = useState(() => draftStr(draft?.bio, ''));
  const [currency, setCurrency] = useState(() => draftStr(draft?.currency, 'NGN'));
  const [rate, setRate] = useState(() => (Number.isFinite(draft?.rate) ? draft.rate : 4000)); // ₦4,000 hourly default
  // Dual pricing: the optional USD international rate, in dollars as
  // typed. Blank = not set — deliberately NO default: the teacher
  // chooses freely (guidance sits beside the field, nothing is
  // pre-filled for them).
  const [rateUsd, setRateUsd] = useState(() => draftStr(draft?.rateUsd, ''));
  const [selectedGradeLevels, setSelectedGradeLevels] = useState(() => draftArr(draft?.selectedGradeLevels, []));
  const [classroomLink, setClassroomLink] = useState(() => draftStr(draft?.classroomLink, ''));
  const [recordingTool, setRecordingTool] = useState(() => draftStr(draft?.recordingTool, ''));
  const [availability, setAvailability] = useState(() => (draft?.availability && typeof draft.availability === 'object' && !Array.isArray(draft.availability) ? draft.availability : {
    Monday: [],
    Tuesday: [],
    Wednesday: [],
    Thursday: [],
    Friday: [],
    Saturday: [],
    Sunday: []
  }));
  // Payout bank account (Build 4): verified in-place by BankAccountForm.
  // Deliberately NOT part of the continuity draft — an account number
  // is a sensitive field and is never persisted to local storage; a
  // resumed wizard simply asks for it again (or shows the account
  // already on file from the persisted record).
  const [bankFormState, setBankFormState] = useState({ status: 'empty', details: null });

  // Section 5: Subjects & curricula + the per-subject qualification basis
  const [selectedSubjects, setSelectedSubjects] = useState(() => draftArr(draft?.selectedSubjects, []));
  const [customSubjectInput, setCustomSubjectInput] = useState(() => draftStr(draft?.customSubjectInput, ''));
  const [selectedCurricula, setSelectedCurricula] = useState(() => draftArr(draft?.selectedCurricula, []));
  const [subjectQualifications, setSubjectQualifications] = useState(() => (draft?.subjectQualifications && typeof draft.subjectQualifications === 'object' && !Array.isArray(draft.subjectQualifications) ? draft.subjectQualifications : {}));

  // Section 6: Interview — written answer + intro video (YouTube
  // link or direct upload; the upload's duration is the value probed
  // from the file at capture, stored alongside its hosted URL).
  const [interviewAnswer, setInterviewAnswer] = useState(() => draftStr(draft?.interviewAnswer, ''));
  const [tutorQuestionAnswers, setTutorQuestionAnswers] = useState(() => (draft?.tutorQuestionAnswers && typeof draft.tutorQuestionAnswers === 'object' && !Array.isArray(draft.tutorQuestionAnswers) ? draft.tutorQuestionAnswers : {}));
  const [introVideoYoutubeUrl, setIntroVideoYoutubeUrl] = useState(() => draftStr(draft?.introVideoYoutubeUrl, ''));
  const [introVideoUploadUrl, setIntroVideoUploadUrl] = useState(() => draftStr(draft?.introVideoUploadUrl, ''));
  const [introVideoUploadDurationSeconds, setIntroVideoUploadDurationSeconds] = useState(() => (typeof draft?.introVideoUploadDurationSeconds === 'number' ? draft.introVideoUploadDurationSeconds : null));
  const [videoStandardDeclared, setVideoStandardDeclared] = useState(() => draft?.videoStandardDeclared ?? false);

  const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  // Quick-pick start times, on the hour and the half hour (Emmanuel,
  // 5 Dec 2026): lessons are always 60 minutes; a :30 start is a
  // normal start the interval-based clash logic already handles.
  const quickSlots = ['9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '12:00 PM', '12:30 PM', '1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM', '3:00 PM', '3:30 PM', '4:00 PM', '4:30 PM', '5:00 PM', '5:30 PM', '6:00 PM', '6:30 PM'];

  const toggleSlot = (day, hour) => {
    setAvailability(prev => {
      const daySlots = prev[day] || [];
      const updatedSlots = daySlots.includes(hour)
        ? daySlots.filter(h => h !== hour)
        : [...daySlots, hour];
      return { ...prev, [day]: updatedSlots };
    });
  };

  const toggleFromList = (setter) => (value) => {
    setter(prev => prev.includes(value) ? prev.filter(x => x !== value) : [...prev, value]);
  };
  const toggleLanguage = toggleFromList(setLanguages);
  const toggleExamBody = toggleFromList(setExamBodies);
  const toggleGradeLevel = toggleFromList(setSelectedGradeLevels);
  const toggleSubject = toggleFromList(setSelectedSubjects);
  const toggleCurriculum = toggleFromList(setSelectedCurricula);

  // Session continuity: persist the wizard's step + entries as they
  // change, and stamp the draft closed on a deliberate unmount (Back,
  // completion) — a tab death runs no cleanup, leaving open:true,
  // which is exactly what App's boot auto-resume looks for.
  useEffect(() => {
    saveFlowDraft('onboarding', {
      open: true, step, name, username, location, whatsapp, linkedin,
      socialLinks, languages, avatar,
      lessonModes, citiesText, neighborhoodsText, timezone,
      yearsExperience, qualification, qualificationInstitution, examBodies,
      bio, currency, rate, rateUsd, selectedGradeLevels,
      classroomLink, recordingTool, availability,
      selectedSubjects, customSubjectInput, selectedCurricula, subjectQualifications,
      interviewAnswer, tutorQuestionAnswers, introVideoYoutubeUrl, introVideoUploadUrl, introVideoUploadDurationSeconds, videoStandardDeclared,
    });
  }, [step, name, username, location, whatsapp, linkedin, socialLinks, languages, avatar,
      lessonModes, citiesText, neighborhoodsText, timezone,
      yearsExperience, qualification, qualificationInstitution, examBodies,
      bio, currency, rate, rateUsd, selectedGradeLevels,
      classroomLink, recordingTool, availability,
      selectedSubjects, customSubjectInput, selectedCurricula, subjectQualifications,
      interviewAnswer, tutorQuestionAnswers, introVideoYoutubeUrl, introVideoUploadUrl, introVideoUploadDurationSeconds, videoStandardDeclared]);

  useEffect(() => {
    return () => {
      if (getFlowDraft('onboarding')) {
        patchFlowDraft('onboarding', { open: false });
      }
    };
  }, []);

  const [uploadingState, setUploadingState] = useState({ type: null, progress: 0 });
  // Profile photo awaiting the teacher's best-photo confirmation (modal).
  const [pendingPhoto, setPendingPhoto] = useState(null);

  // The teacher's persisted record, loaded on mount (see
  // loadPersistedRecord below): the form PREFILLS from it — nothing
  // saved at sign-up is asked for again — and the submit payload falls
  // back to it for any field left blank, because /api/teachers/onboard
  // overwrites blank fields destructively. Until the load resolves,
  // the final submit stays disabled so a blank form can never be sent
  // over a saved record by accident.
  const [persistedRecord, setPersistedRecord] = useState(null);
  const [recordLoaded, setRecordLoaded] = useState(false);
  const [recordLoadError, setRecordLoadError] = useState(false);

  const handleFileUpload = async (e, type, setter) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      if (type === 'image') {
        // Existing validation runs FIRST, on the original file.
        const dims = await probeImageDimensions(file);
        const check = checkPhotoDimensions(dims.width, dims.height);
        if (!check.ok) { alert(check.message); e.target.value = ''; return; }
        // Added step: the teacher confirms this is their best photo
        // (zoom/rotate + three checks) before anything is uploaded.
        setPendingPhoto({ file, setter });
        e.target.value = '';
        return;
      }
      setUploadingState({ type, progress: 10 });
      const url = await uploadFileHosted(file, { type, onProgress: (pct) => setUploadingState({ type, progress: pct }) });
      setter(url); // hosted URL only — never blob:/data:
      setUploadingState({ type: null, progress: 0 });
    } catch (err) {
      setUploadingState({ type: null, progress: 0 });
      sendAutosave({ type: 'upload_failure', step, detail: err.message }); alert(`Upload failed — nothing was saved. ${err.message}`);
      e.target.value = '';
    }
  };

  const confirmPhotoUpload = async ({ zoom, rotation }) => {
    if (!pendingPhoto) return;
    const { file, setter } = pendingPhoto;
    setPendingPhoto(null);
    try {
      const edited = await applyPhotoEdit(file, { zoom, rotation });
      // The edited crop must still meet the standard — re-check before upload.
      const dims = await probeImageDimensions(edited);
      const check = checkPhotoDimensions(dims.width, dims.height);
      if (!check.ok) { alert(check.message); return; }
      setUploadingState({ type: 'image', progress: 10 });
      const url = await uploadFileHosted(edited, { type: 'image', purpose: 'public-media', onProgress: (pct) => setUploadingState({ type: 'image', progress: pct }) });
      setter(url); // hosted URL only — never blob:/data:
      setUploadingState({ type: null, progress: 0 });
    } catch (err) {
      setUploadingState({ type: null, progress: 0 });
      sendAutosave({ type: 'upload_failure', step, detail: err.message }); alert(`Upload failed — nothing was saved. ${err.message}`);
    }
  };

  // The direct intro-video upload (7 Dec 2026): the file's length is
  // probed from its own metadata and checked against the 2-minute
  // cap BEFORE anything is uploaded — an unreadable or over-long
  // file is refused here and never reaches storage. On success the
  // hosted URL and the measured duration are stored as a pair; the
  // derivation counts the pair, never the URL alone.
  const handleIntroVideoFile = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reset = () => { e.target.value = ''; };
    if (!/^video\//.test(file.type || '') && !/\.(mp4|webm|mov|m4v)$/i.test(file.name || '')) {
      setError('Please choose a video file (MP4, WebM or MOV) for your intro video.');
      reset();
      return;
    }
    if (file.size > INTRO_VIDEO_UPLOAD_MAX_BYTES) {
      setError(`That file is ${Math.round(file.size / (1024 * 1024))}MB — the upload limit is 20MB. Please compress the video, or paste a YouTube link instead.`);
      reset();
      return;
    }
    const seconds = await probeVideoDuration(file);
    const verdict = validateIntroVideoDuration(seconds);
    if (!verdict.ok) {
      setError(verdict.error);
      reset();
      return;
    }
    setUploadingState({ type: 'video', progress: 10 });
    try {
      const url = await uploadFileHosted(file, { type: 'video', purpose: 'public-media', onProgress: (pct) => setUploadingState({ type: 'video', progress: pct }) });
      setIntroVideoUploadUrl(url); // hosted URL only — never blob:/data:
      setIntroVideoUploadDurationSeconds(Math.round(seconds * 10) / 10);
      setError('');
    } catch (err) {
      sendAutosave({ type: 'upload_failure', step, detail: err.message }); alert(`Video upload failed — nothing was saved. ${err.message}`);
    } finally {
      setUploadingState({ type: null, progress: 0 });
      reset();
    }
  };

  const API_BASE = '/api';

  const getAuthHeaders = (extraHeaders = {}) => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...extraHeaders,
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  // Firebase ID tokens live one hour; a long application session
  // outlives the stored copy. Force-refresh from the live Firebase
  // session (same account only) before declaring the session dead.
  const refreshFirebaseToken = async () => {
    try {
      const fbUser = auth?.currentUser;
      if (!fbUser) return false;
      const myEmail = String(currentUser?.email || '').trim().toLowerCase();
      const fbEmail = String(fbUser.email || '').trim().toLowerCase();
      if (myEmail && fbEmail && myEmail !== fbEmail) return false;
      const fresh = await fbUser.getIdToken(true);
      if (!fresh) return false;
      localStorage.setItem('eduvista_token', fresh);
      return true;
    } catch { return false; }
  };

  // Re-apply the continuity draft over a record prefill: the draft
  // holds edits the teacher made but never submitted, which are
  // strictly newer than anything the record can hold.
  const applyDraft = (d, persistedTeacher, recordState) => {
    const r = recordState || {};
    if (!d) return;
    setName(draftStr(d.name, r.name));
    setUsername(draftStr(d.username, r.username));
    setLocation(draftStr(d.location, r.location));
    setWhatsapp(draftStr(d.whatsapp, r.whatsapp));
    setLinkedin(draftStr(d.linkedin, r.linkedin));
    if (d.socialLinks && typeof d.socialLinks === 'object' && !Array.isArray(d.socialLinks)) setSocialLinks(Object.fromEntries(Object.entries(r.socialLinks || {}).map(([k, v]) => [k, draftStr(d.socialLinks[k], v)])));
    setLanguages(draftArr(d.languages, r.languages));
    setAvatar(draftStr(d.avatar, r.avatar));
    setLessonModes(draftArr(d.lessonModes, r.lessonModes));
    setCitiesText(draftStr(d.citiesText, (r.cities || []).join(', ')));
    setNeighborhoodsText(draftStr(d.neighborhoodsText, (r.neighborhoods || []).join(', ')));
    setTimezone(draftStr(d.timezone, r.timezone));
    if (d.yearsExperience !== undefined && String(d.yearsExperience).trim()) setYearsExperience(d.yearsExperience);
    setQualification(draftStr(d.qualification, r.qualification));
    setQualificationInstitution(draftStr(d.qualificationInstitution, r.qualificationInstitution));
    setExamBodies(draftArr(d.examBodies, r.examBodies));
    setBio(draftStr(d.bio, r.bio));
    setCurrency(draftStr(d.currency, r.currency));
    // The draft rate is the form's ₦4,000 default whenever the wizard
    // was merely opened — it may only win when the persisted record
    // has no rate of its own, never over the teacher's real rate.
    if (Number.isFinite(d.rate) && !(Number(persistedTeacher?.rate) > 0)) setRate(d.rate);
    // The USD rate follows the same rule in spirit: a draft value wins
    // only when it carries something (draftStrValue semantics).
    if (typeof d.rateUsd === 'string' && d.rateUsd.trim()) setRateUsd(d.rateUsd);
    setSelectedGradeLevels(draftArr(d.selectedGradeLevels, r.gradeLevels));
    setClassroomLink(draftStr(d.classroomLink, r.classroomLink));
    setRecordingTool(draftStr(d.recordingTool, r.recordingTool));
    if (d.availability && typeof d.availability === 'object' && !Array.isArray(d.availability) && hasAnySlot(d.availability)) setAvailability(d.availability);
    setSelectedSubjects(draftArr(d.selectedSubjects, r.subjects));
    setSelectedCurricula(draftArr(d.selectedCurricula, r.curricula));
    if (d.subjectQualifications && typeof d.subjectQualifications === 'object' && !Array.isArray(d.subjectQualifications)) setSubjectQualifications(d.subjectQualifications);
    setInterviewAnswer(draftStr(d.interviewAnswer, r.interviewAnswer));
    if (d.tutorQuestionAnswers && typeof d.tutorQuestionAnswers === 'object' && !Array.isArray(d.tutorQuestionAnswers)) setTutorQuestionAnswers(prev => ({ ...prev, ...d.tutorQuestionAnswers }));
    setIntroVideoYoutubeUrl(draftStr(d.introVideoYoutubeUrl, r.introVideoYoutubeUrl));
    setIntroVideoUploadUrl(draftStr(d.introVideoUploadUrl, r.introVideoUploadUrl));
    if (typeof d.introVideoUploadUrl === 'string' && d.introVideoUploadUrl.trim()) {
      setIntroVideoUploadDurationSeconds(typeof d.introVideoUploadDurationSeconds === 'number' ? d.introVideoUploadDurationSeconds : null);
    }
    if (typeof d.videoStandardDeclared === 'boolean') setVideoStandardDeclared(d.videoStandardDeclared);
    if (Number.isInteger(d.step)) setStep(Math.min(Math.max(d.step, 1), TOTAL_STEPS));
  };

  // Load the teacher's own persisted record and prefill every field
  // from it. The dashboard endpoint is owner-only and returns the full
  // record (no approval gate), unlike the public by-uid route.
  const applyPersistedRecord = (teacher) => {
    const s = onboardingStateFromTeacher(teacher, currentUser);
    setName(s.name);
    setUsername(s.username);
    setLocation(s.location);
    setWhatsapp(s.whatsapp);
    setLinkedin(s.linkedin);
    setSocialLinks(s.socialLinks);
    setLanguages(s.languages);
    setAvatar(s.avatar);
    setLessonModes(s.lessonModes);
    setCitiesText(s.cities.join(', '));
    setNeighborhoodsText(s.neighborhoods.join(', '));
    setTimezone(s.timezone);
    setYearsExperience(s.yearsExperience);
    setQualification(s.qualification);
    setQualificationInstitution(s.qualificationInstitution);
    setExamBodies(s.examBodies);
    setBio(s.bio);
    setCurrency(s.currency);
    setRate(s.rate);
    setRateUsd(s.rateUsd);
    setSelectedGradeLevels(s.gradeLevels);
    setClassroomLink(s.classroomLink);
    setRecordingTool(s.recordingTool);
    setAvailability(s.availability);
    setSelectedSubjects(s.subjects);
    setSelectedCurricula(s.curricula);
    setSubjectQualifications(s.subjectQualifications);
    setInterviewAnswer(s.interviewAnswer);
    setTutorQuestionAnswers(s.tutorQuestionAnswers || {});
    setIntroVideoYoutubeUrl(s.introVideoYoutubeUrl);
    setIntroVideoUploadUrl(s.introVideoUploadUrl);
    setIntroVideoUploadDurationSeconds(s.introVideoUploadDurationSeconds);
    if (s.videoStandardMet) setVideoStandardDeclared(true);
    // The continuity draft (unsaved edits) is newer than the record —
    // it wins wherever it actually carries an edit (see the overlay
    // rule at draftStrValue); the record is passed so the draft's
    // default rate cannot shadow the teacher's real one.
    applyDraft(draftRef.current, teacher, s);
  };

  const loadPersistedRecord = async () => {
    if (!currentUser?.uid) {
      setRecordLoaded(true);
      return;
    }
    // Token-resolved record (no client uid): identity variants
    // cannot lock submit. Transient failures retry 3x.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetch(`${API_BASE}/teachers/application-record`, {
          headers: getAuthHeaders(),
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(30000) : undefined
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.teacher) {
            setPersistedRecord(data.teacher);
            applyPersistedRecord(data.teacher);
          }
          setRecordLoaded(true);
          setRecordLoadError(false);
          return;
        }
        if (res.status === 404) {
          setRecordLoaded(true);
          setRecordLoadError(false);
          return;
        }
        if (res.status === 401 || res.status === 403) {
          const body = await res.json().catch(() => ({}));
          if (isSessionRejectedResponse(res.status, body)) {
            // One silent token refresh + retry; only a still-dead
            // session clears the stale login and opens sign-in,
            // with the application draft preserved for resume.
            if (attempt === 0 && await refreshFirebaseToken()) continue;
            setRecordLoadError('session');
            expireSession();
            return;
          }
          setRecordLoadError(true);
          return;
        }
        if (![408, 429, 500, 502, 503, 504].includes(res.status) || attempt === 2) {
          setRecordLoadError(true);
          return;
        }
      } catch {
        if (attempt === 2) { setRecordLoadError(true); return; }
      }
      await new Promise(r => setTimeout(r, 700 * (attempt + 1)));
    }
  };

  useEffect(() => {
    loadPersistedRecord();
    // Runs once per signed-in teacher; the Retry button re-runs it.
  }, [currentUser?.uid]);

  // The offered subjects are the canonical catalogue (utils/subjectCatalogue.js) —
  // school subjects plus the 2 Dec 2026 expansion groups. Rendered grouped below.
  const availableSubjects = ALL_SUBJECTS;
  // The offered curricula are the canonical list (utils/curricula.js).
  const availableCurricula = CURRICULA;
  // Languages offered in the application, plus any already on the
  // teacher's record (their own words render even if unlisted).
  const availableLanguages = [...new Set([...APPLICATION_LANGUAGES, ...languages])];

  // Live application progress, computed with the SAME derivation the
  // server applies to the saved record (utils/teacherApplication.js),
  // over the form's current values — the Tuteria-style "% complete".
  // The same values feed the sequential step gating
  // (utils/applicationSteps.js), plus the form-only fields the
  // derivation does not read (username, social links, the USD rate
  // as typed, the video-guidelines declaration).
  const formRecord = {
    name,
    username,
    whatsapp,
    linkedin,
    socialLinks,
    languages,
    location,
    cities: parseList(citiesText),
    neighborhoods: parseList(neighborhoodsText),
    avatar,
    lessonModes,
    yearsExperience: normalizeYearsExperience(yearsExperience),
    qualification,
    qualificationInstitution,
    examBodies,
    subjectQualifications,
    bio,
    rate: Math.round((Number(rate) || 0) * 100),
    rateUsd,
    availability,
    subjects: selectedSubjects,
    curricula: selectedCurricula,
    interviewAnswer,
    tutorQuestionAnswers,
    createdAt: persistedRecord?.createdAt,
    introVideoYoutubeUrl,
    introVideoUploadUrl,
    introVideoUploadDurationSeconds,
    videoStandardDeclared,
  };
  const formProgress = getApplicationProgress(formRecord);
  const quality = onboardingQuality({ avatar, bio, subjects: selectedSubjects, gradeLevels: selectedGradeLevels, availability, rate: Math.round((Number(rate)||0)*100), introVideoYoutubeUrl, introVideoUploadUrl, yearsExperience, qualification, classroomLink });
  const stepGating = getApplicationStepGating(formRecord);

  // Server autosave + funnel instrumentation (22 Dec 2026): debounced
  // save of meaningful values to the teacher record; events name the
  // step reached/completed and where validation/upload failed.
  const sendAutosave = async (event) => {
    if (!currentUser?.uid || !recordLoaded) return;
    try {
      setAutosaveState('Saving…');
      const payload = buildOnboardPayload({
        uid: currentUser.uid, name, username, location, whatsapp, linkedin, socialLinks,
        videoStandardMet: videoStandardDeclared, currency, rate, rateUsd,
        yearsExperience: normalizeYearsExperience(yearsExperience), timezone, classroomLink,
        recordingTool, bio, subjects: selectedSubjects, curricula: selectedCurricula,
        gradeLevels: selectedGradeLevels, availability, lessonModes, languages,
        cities: parseList(citiesText), neighborhoods: parseList(neighborhoodsText),
        qualification, qualificationInstitution, subjectQualifications, examBodies,
        interviewAnswer, tutorQuestionAnswers, introVideoYoutubeUrl,
        introVideoUploadUrl, introVideoUploadDurationSeconds, avatar,
      }, persistedRecord);
      const postAutosave = () => fetch(`${API_BASE}/teachers/application-autosave`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ ...payload, event: event || { type: 'autosave', step } }),
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(20000) : undefined,
      });
      let res = await postAutosave();
      if (res.status === 401 || res.status === 403) {
        const peek = await res.clone().json().catch(() => ({}));
        if (isSessionRejectedResponse(res.status, peek) && await refreshFirebaseToken()) {
          res = await postAutosave();
        }
      }
      setAutosaveState(res.ok ? 'Saved ✓ — continue on any device' : 'Save failed — kept on this device, will retry');
    } catch { setAutosaveState('Save failed — kept on this device, will retry'); }
  };
  const autosaveTimerRef = useRef(null);
  useEffect(() => {
    if (!recordLoaded) return;
    clearTimeout(autosaveTimerRef.current);
    autosaveTimerRef.current = setTimeout(() => sendAutosave({ type: 'autosave', step }), 1500);
    return () => clearTimeout(autosaveTimerRef.current);
   
  }, [recordLoaded, step, name, username, location, whatsapp, socialLinks, languages, avatar, lessonModes, citiesText, neighborhoodsText, yearsExperience, qualification, qualificationInstitution, examBodies, bio, rate, rateUsd, selectedGradeLevels, availability, selectedSubjects, selectedCurricula, subjectQualifications, interviewAnswer, tutorQuestionAnswers, introVideoYoutubeUrl, introVideoUploadUrl, videoStandardDeclared]);
  useEffect(() => { if (recordLoaded) sendAutosave({ type: 'step_viewed', step }); }, [step]);
  const lastErrorRef = useRef('');
  useEffect(() => {
    if (error && error !== lastErrorRef.current) { lastErrorRef.current = error; sendAutosave({ type: 'validation_error', step, detail: error }); }
  }, [error]);

  // Landing position (Emmanuel, 10 Dec 2026): once the saved record
  // and the continuity draft have both been applied, a returning
  // teacher lands on their FIRST INCOMPLETE step — never ahead of a
  // gap, wherever an earlier session left them. Runs once, when the
  // record load settles; it only moves the position, it never
  // touches a single saved or drafted value.
  const landedRef = useRef(false);
  const firstIncompleteStep = stepGating.firstIncompleteStep;
  useEffect(() => {
    if (!recordLoaded || landedRef.current) return;
    landedRef.current = true;
    setStep(firstIncompleteStep);
  }, [recordLoaded, firstIncompleteStep]);

  // A new step starts at the top of the card: on a phone the card
  // scrolls internally, and without this the teacher taps Next at
  // the footer and the next section opens already scrolled past
  // its heading.
  const cardRef = useRef(null);
  useEffect(() => {
    cardRef.current?.scrollTo({ top: 0 });
  }, [step]);

  // Step-indicator navigation under the sequential rule: a reachable
  // step opens; a locked step explains itself instead of opening.
  const goToStep = (target) => {
    if (target === step) return;
    if (isStepReachable(stepGating, target)) {
      setError('');
      setStep(target);
    } else {
      setError(lockedStepReason(stepGating, target));
    }
  };

  const youtubeVerdict = introVideoYoutubeUrl.trim() ? validateYouTubeIntroUrl(introVideoYoutubeUrl) : null;
  const youtubeInvalid = Boolean(youtubeVerdict && !youtubeVerdict.ok);
  // The video stage is satisfied by EITHER source (7 Dec 2026): a
  // valid YouTube link, or the uploaded file with its verified length.
  const uploadVerdict = introVideoUploadUrl.trim() ? validateIntroVideoUpload(introVideoUploadUrl, introVideoUploadDurationSeconds) : null;
  const uploadValid = Boolean(uploadVerdict && uploadVerdict.ok);
  const videoSatisfied = Boolean(youtubeVerdict && youtubeVerdict.ok) || uploadValid;
  const interviewTooShort = interviewAnswer.trim().length < MIN_INTERVIEW_ANSWER_CHARS;

  const handleNext = () => {
    setError('');
    if (step === 1) {
      // The same facts the derivation's personal stage reads, so
      // Continue and the step gating can never disagree: a name of
      // at least 3 characters, a real profile photo, and where the
      // teacher is based (or the cities they cover).
      if (String(name).trim().length < 3) {
        setError('Please fill out your full display name.');
        return;
      }
      if (!username) {
        setError('Please choose a unique public username.');
        return;
      }
      if (!/^[a-z0-9-]+$/.test(username)) {
        setError('Username can only contain lowercase letters, numbers, and hyphens.');
        return;
      }
      if (!whatsapp) {
        setError('Please provide your WhatsApp number.');
        return;
      }
      if (languages.length === 0) {
        setError('Please select at least one language you teach in.');
        return;
      }
      if (!location.trim() && parseList(citiesText).length === 0) {
        setError('Please tell us where you are based — your city and country.');
        return;
      }
      if (!isRealTeacherAvatar(avatar)) {
        setError('Please add a clear profile photo of yourself — parents see it on your profile.');
        return;
      }
      const socialCheck = validateSocialLinks({ ...socialLinks, ...(linkedin ? { linkedin } : {}) });
      if (!socialCheck.valid) {
        setError(socialCheck.error);
        return;
      }
    }
    if (step === 2) {
      if (lessonModes.length === 0) {
        setError('Please choose how you deliver lessons — online, home tutoring, or both.');
        return;
      }
      if (lessonModes.includes('home') && parseList(citiesText).length === 0) {
        setError('You offer home lessons — please list the cities you cover.');
        return;
      }
      if (lessonModes.includes('home') && parseList(neighborhoodsText).length === 0) {
        setError('You offer home lessons — please list the neighbourhoods you cover so parents near you can find you.');
        return;
      }
    }
    if (step === 3) {
      // Years of experience is teacher-declared and required: the
      // application cannot go forward without it. The field is
      // prefilled from the teacher's record when a value exists, so
      // this only stops teachers who have never stated one.
      if (normalizeYearsExperience(yearsExperience) === null) {
        setError(String(yearsExperience).trim()
          ? `Years of teaching experience must be a whole number between 0 and ${MAX_YEARS_EXPERIENCE}.`
          : 'Please enter your years of teaching experience.');
        return;
      }
      if (!qualification.trim()) {
        setError('Please state your highest qualification (e.g. B.Ed, B.Sc, NCE, M.Ed).');
        return;
      }
      if (!qualificationInstitution.trim()) {
        setError('Please state the institution that awarded your highest qualification.');
        return;
      }
    }
    if (step === 4) {
      if (!isBioValid(bio)) {
        setError(bioErrorMessage(bio));
        return;
      }
      if (!isBioWithinMax(bio)) {
        setError(bioTooLongMessage(bio));
        return;
      }
      if (isPlatformBioBoilerplate(bio)) {
        setError(bioBoilerplateMessage());
        return;
      }
      if (!rate || rate <= 0) {
        setError('Please enter a valid hourly rate.');
        return;
      }
      // The USD international rate is optional; when given it must be
      // a sane figure — blank simply means "not set".
      if (String(rateUsd).trim() !== '') {
        const usd = Number(rateUsd);
        if (!Number.isFinite(usd) || usd <= 0 || usd > 100000) {
          setError('The international (USD) rate must be a number of dollars per hour — or leave it blank to charge everyone your ₦ rate.');
          return;
        }
      }
    }
    if (step === 5) {
      if (selectedSubjects.length === 0) {
        setError('Please select at least one subject to proceed.');
        return;
      }
      const missingBasis = selectedSubjects.find(s => !String(subjectQualifications[s] || '').trim());
      if (missingBasis) {
        setError(`Please say how you are qualified to teach ${missingBasis} — a degree, a certification, or your years teaching it.`);
        return;
      }
    }
    if (step === 6) {
      if (!tutorQuestionAnswersComplete(tutorQuestionAnswers)) {
        setError(`Please answer all five tutor questions (at least ${MIN_TUTOR_QUESTION_ANSWER_CHARS} characters each) — our team reads every answer when vetting your application.`);
        return;
      }
      if (interviewTooShort) {
        setError(`Please write a fuller answer to the interview question (at least ${MIN_INTERVIEW_ANSWER_CHARS} characters) — your story is part of how parents and our team get to know you.`);
        return;
      }
      if (!videoSatisfied) {
        // A typed-but-invalid link gets its own specific guidance;
        // no video at all gets the either/or instruction.
        if (introVideoYoutubeUrl.trim()) {
          setError(validateYouTubeIntroUrl(introVideoYoutubeUrl).error);
        } else if (introVideoUploadUrl.trim() && uploadVerdict) {
          setError(uploadVerdict.error);
        } else {
          setError('Add your intro video — paste a YouTube link, or upload the video file directly. Either way, it must be within 2 minutes.');
        }
        return;
      }
      if (!videoStandardDeclared) {
        setError('Please confirm your video follows the recording guidelines in the brief.');
        return;
      }
    }
    sendAutosave({ type: 'step_completed', step });
    setStep(prev => prev + 1);
  };

  const handlePrev = () => {
    setError('');
    setStep(prev => prev - 1);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    // Bank details typed but not name-verified must not be silently
    // dropped by the submit — the teacher either verifies them or
    // clears the bank fields and continues without a payout account.
    if (bankFormState.status === 'editing') {
      setError('You started entering bank details — verify the account name, or clear the bank fields to continue without a payout account for now.');
      return;
    }
    // The interview stage gates the submit: the written answer and
    // an intro video are required from everyone — the video as a
    // YouTube link or as a direct upload (7 Dec 2026).
    if (!tutorQuestionAnswersComplete(tutorQuestionAnswers)) {
      setError(`Please answer all five tutor questions (at least ${MIN_TUTOR_QUESTION_ANSWER_CHARS} characters each) before submitting.`);
      setStep(6);
      return;
    }
    if (interviewTooShort) {
      setError(`Please complete your interview answer (at least ${MIN_INTERVIEW_ANSWER_CHARS} characters) before submitting.`);
      setStep(6);
      return;
    }
    if (!videoSatisfied) {
      setError(introVideoYoutubeUrl.trim()
        ? validateYouTubeIntroUrl(introVideoYoutubeUrl).error
        : 'Add your intro video — paste a YouTube link, or upload the video file directly — before submitting.');
      setStep(6);
      return;
    }
    // Bio maximum: refuse here with the exact overage rather than
    // letting the submit fail at the server.
    if (!isBioWithinMax(bio)) {
      setError(bioTooLongMessage(bio));
      setStep(4);
      return;
    }
    // Platform boilerplate is never a bio (5 Dec 2026): see bioRule.js.
    if (isPlatformBioBoilerplate(bio)) {
      setError(bioBoilerplateMessage());
      setStep(4);
      return;
    }
    // Every field is required (Emmanuel, 5 Dec 2026): the submit is
    // gated on the SAME derivation the server applies to the saved
    // record — an application with any stage outstanding does not go
    // in. The teacher is routed to the first incomplete section.
    if (!stepGating.allComplete) {
      const first = stepGating.steps[stepGating.incompleteSteps[0] - 1];
      setError(`"${first.label}" is still outstanding — complete it before submitting. Availability and curricula can be added after approval.`);
      setStep(first.step);
      return;
    }
    setLoading(true);

    // The payload builder falls back to the persisted record for any
    // field still blank here, so submitting can never erase data the
    // teacher saved at sign-up (the endpoint overwrites blanks).
    const payload = buildOnboardPayload({
      uid: currentUser.uid,
      agreedToTerms,
      name,
      username,
      location,
      whatsapp,
      linkedin,
      socialLinks,
      videoStandardMet: videoStandardDeclared,
      currency,
      rate, // major units — the builder converts to minor units
      rateUsd, // dollars as typed — the builder converts to cents
      yearsExperience: normalizeYearsExperience(yearsExperience),
      timezone,
      classroomLink,
      recordingTool,
      bio,
      subjects: selectedSubjects,
      curricula: selectedCurricula,
      gradeLevels: selectedGradeLevels,
      availability,
      lessonModes,
      languages,
      cities: parseList(citiesText),
      neighborhoods: parseList(neighborhoodsText),
      qualification,
      qualificationInstitution,
      subjectQualifications,
      examBodies,
      interviewAnswer,
      tutorQuestionAnswers,
      introVideoYoutubeUrl,
      introVideoUploadUrl,
      introVideoUploadDurationSeconds,
      avatar,
      // Only present when the bank form verified an account in this
      // session; the server re-verifies before storing. Absent = keep
      // whatever account is already on record (possibly none).
      bankDetails: bankFormState.status === 'verified' ? bankFormState.details : undefined
    }, persistedRecord);

    const postOnboard = () => fetch(`${API_BASE}/teachers/onboard`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(payload),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined
    });
    try {
      let response = await postOnboard();
      if (response.status === 401 || response.status === 403) {
        const peek = await response.clone().json().catch(() => ({}));
        if (isSessionRejectedResponse(response.status, peek) && await refreshFirebaseToken()) {
          response = await postOnboard();
        }
      }

      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        // Onboarding is finished — the continuity draft has served
        // its purpose and must not resume a completed wizard.
        clearFlowDraft('onboarding');
        // Show the saved state at the point of action first (the
        // footer confirmation + the button itself), then hand over.
        // Without this pause the wizard vanished the instant the save
        // landed and the teacher could not tell it had saved at all.
        setSubmitSaved(true);
        savedTimerRef.current = setTimeout(() => onComplete(data), 1200);
      } else {
        const err = await response.json().catch(() => ({}));
        if (isSessionRejectedResponse(response.status, err)) {
          // Truly dead session: clear the stale login so refresh
          // cannot loop, preserve the application for this account,
          // and open sign-in. After signing in, reopen the tutor
          // application and submit; nothing needs refilling.
          setError('Your session has expired. Please sign in again — your filled application is kept on this device — then submit.');
          expireSession();
        } else {
          // Ownership/role/other 403s are NOT expiry; show the real
          // reason instead of sending the tutor in refresh circles.
          setError(err.error || `Submitting failed (${response.status}). Please try again.`);
        }
      }
    } catch (err) {
      console.error('Onboarding API error:', err);
      setError(err && (err.name === 'TimeoutError' || err.name === 'AbortError')
        ? 'Submitting timed out — your connection may be slow. Your application is kept; please tap Submit again on a stronger connection.'
        : 'Network error occurred while submitting your application. Please verify your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  // Form pattern (Emmanuel, 9 Dec 2026 — the fintech reference form,
  // inside the two-colour system): soft-filled inputs on the pale
  // blue-grey fill with no harsh border, bold black labels, and
  // choice pills whose SELECTED state is a solid black fill with
  // white text and the logo-blue indicator dot (.pill-dot-on).
  const chipClass = (active) => `min-h-[44px] py-2.5 px-4 rounded-xl border font-sans text-xs inline-flex items-center transition-all duration-300 ${
    active
      ? 'border-[#111418] bg-[#111418] text-white font-bold pill-dot-on'
      : 'border-transparent bg-[#EEF4F8] text-concept-ink/70 hover:bg-[#DFEBF3]'
  }`;
  const inputClass = "w-full bg-[#EEF4F8] border border-transparent rounded-xl px-4 py-3.5 min-h-[52px] text-concept-ink focus:outline-none focus:border-[#104760] focus:bg-white text-sm";
  const labelClass = "font-heading font-bold text-sm text-[#111418] block mb-1.5";

  return (
    <section className="relative py-28 px-6 md:px-16 lg:px-24 bg-concept-mist min-h-screen flex items-center justify-center">
      {onBack && (
        <button
          onClick={onBack}
          className="absolute top-6 left-6 sm:left-12 py-2.5 px-5 bg-white/90 hover:bg-white backdrop-blur-md text-concept-deep font-sans font-bold text-xs uppercase tracking-wider rounded-full flex items-center gap-2 border border-concept-deep/10 shadow-md transition-all"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Home
        </button>
      )}
      <div ref={cardRef} className="bg-white border border-concept-deep/10 rounded-[2.5rem] w-full max-w-2xl p-8 md:p-12 shadow-2xl relative overflow-y-auto max-h-[85vh]">

        {/* Application progress — the Tuteria shape: stages + % complete,
            computed with the server's own derivation. */}
        <div className="mb-8 border-b border-concept-deep/5 pb-6">
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="font-heading font-bold text-sm text-concept-deep">Your application progress</span>
            <span className="font-mono text-xs font-bold text-concept-green">{formProgress.percent}% complete</span>
          </div>
          <div className="w-full bg-concept-green/10 rounded-full h-2 overflow-hidden">
            <div className="bg-concept-green h-2 rounded-full transition-all duration-500" style={{ width: `${formProgress.percent}%` }} />
          </div>
          {/* Sequential steps (Emmanuel, 10 Dec 2026): a step opens
              only when every step before it is complete. Completed
              steps carry a tick, the first incomplete step is where
              the teacher is working, and later steps show a lock —
              tapping one explains why instead of opening it. */}
          <div className="flex justify-between items-start mt-5">
            {stepGating.steps.map(({ step: s, label, complete, locked }) => {
              const isCurrent = step === s;
              return (
                <div key={label} className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => goToStep(s)}
                    aria-current={isCurrent ? 'step' : undefined}
                    aria-disabled={locked || undefined}
                    aria-label={locked
                      ? `Step ${s}: ${label} — opens when every step is complete.`
                      : `Step ${s}: ${label}${complete ? ' — complete' : ''}`}
                    title={locked ? 'Opens when every step is complete' : label}
                    className={`w-9 h-9 min-w-[36px] rounded-full flex items-center justify-center font-heading font-bold text-xs transition-all duration-300 ${
                      isCurrent
                        ? 'bg-concept-green text-white shadow-md'
                        : locked
                        ? 'bg-concept-green/5 border border-concept-deep/10 text-concept-deep/30 cursor-not-allowed'
                        : complete
                        ? 'bg-concept-deep text-white hover:bg-concept-green'
                        : 'bg-concept-green/5 border border-concept-deep/20 text-concept-deep/60 hover:border-concept-green hover:text-concept-deep'
                    }`}
                  >
                    {locked
                      ? <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      : complete && !isCurrent
                      ? <span aria-hidden="true">✓</span>
                      : s}
                  </button>
                  <span className={`hidden lg:inline font-mono text-[9px] uppercase tracking-wider ${isCurrent ? 'text-concept-deep font-bold' : locked ? 'text-concept-deep/30' : 'text-concept-deep/45'}`}>
                    {label}
                  </span>
                  {s < TOTAL_STEPS && <div className="hidden lg:block w-4 h-px bg-concept-green/10" />}
                </div>
              );
            })}
          </div>
        </div>

        {/* Required-fields note (form pattern, 9 Dec 2026): every
            field in this application is required unless its label
            says optional — stated once here rather than asterisked
            per field, with the pattern's blue asterisk as the mark. */}
        <div className="bg-concept-green/5 border border-concept-deep/10 rounded-2xl px-4 py-3 mb-6">
          <p className="font-heading font-bold text-sm text-concept-deep">7 steps, about 10 minutes — do them in any order.</p>
          <p className="font-sans text-xs text-concept-ink/70 mt-1">You will need a clear photo, your qualification, and a 1–2 minute intro video. Your progress saves to your account as you go — use “Save &amp; continue later” anytime and finish when ready. You only appear publicly after every step is complete and approved.</p>
          {autosaveState && <p className="font-sans text-[11px] text-concept-ink/60 mt-2" aria-live="polite">{autosaveState}</p>}
          <div className="mt-3">
            <div className="flex items-center justify-between font-sans text-[11px] font-bold text-concept-deep"><span>Profile quality</span><span>{quality.percent}%</span></div>
            <div className="w-full bg-white rounded-full h-2 overflow-hidden mt-1"><div className="bg-[#DC6733] h-2 rounded-full transition-all" style={{ width: `${quality.percent}%` }} /></div>
            <p className="font-sans text-[11px] text-concept-ink/65 mt-1">{quality.next ? `Next quality win: ${quality.next.label}.` : 'Profile quality complete — strong first impression for parents.'}</p>
          </div>
          {stepGating.incompleteSteps?.length === 1 && (
            <p className="font-sans text-xs font-bold text-concept-deep mt-2">Only your {stepGating.steps[stepGating.incompleteSteps[0] - 1].label} step is left.</p>
          )}
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs py-3 px-4 rounded-xl mb-6 font-mono">
            ⚠️ {error}
          </div>
        )}

        {!recordLoaded && !recordLoadError && (
          <div className="bg-concept-green/5 border border-concept-deep/10 text-concept-deep text-xs py-3 px-4 rounded-xl mb-6 font-sans">
            Loading the details you saved at sign-up…
          </div>
        )}

        {recordLoadError && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs py-3 px-4 rounded-xl mb-6 font-sans flex items-center justify-between gap-3">
            <span>{recordLoadError === 'session' ? 'Your session has expired. Sign out and sign in again, then reopen your tutor application. Your saved details are safe.' : 'We could not load the details you saved at sign-up. To protect them, submitting is paused until they load.'}</span>
            <button
              type="button"
              onClick={() => { setRecordLoadError(false); loadPersistedRecord(); }}
              className="shrink-0 py-1.5 px-4 rounded-full bg-concept-green text-white font-heading font-bold text-[10px] uppercase tracking-wider"
            >
              Retry
            </button>
          </div>
        )}

        {/* Section 1: Personal information */}
        {step === 1 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 1 · Section 1 of 5 · ~2 mins</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">Personal information</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">Tell us about yourself. This information will be displayed publicly on your tutor profile page.</p>
            </div>

            <div className="space-y-4 font-sans text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Display Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputClass}
                    placeholder="e.g. Dr. Chidi Johnson"
                  />
                </div>
                <div>
                  <label className={labelClass}>Public Username</label>
                  <div className="relative flex items-center">
                    <span className="absolute left-4 font-mono text-concept-ink/40">@</span>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-8 pr-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm font-mono"
                      placeholder="adebayo-maths"
                    />
                  </div>
                  <span className="text-[10px] text-concept-ink/40 mt-1 block px-1">Your profile URL: eduvistar.com/teacher/{username || 'username'}</span>
                </div>
              </div>

              <div>
                <label className={labelClass}>Where are you from? (City, Country)</label>
                <input
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className={inputClass}
                  placeholder="e.g. Lagos, Nigeria"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>WhatsApp Number</label>
                  <input
                    type="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className={inputClass}
                    placeholder="+234 800 000 0000"
                  />
                </div>
                <div>
                  <label className={labelClass}>Social Media — any platform, at least ONE handle</label>
                  <p className="text-[10px] text-concept-ink/50 mb-2">Any platform counts. Paste a profile link (facebook.com/yourname works, no https needed) or just your @handle.</p>
                  <div className="space-y-2">
                    <input
                      type="text" inputMode="url" autoCapitalize="none" autoCorrect="off"
                      value={linkedin}
                      onChange={(e) => setLinkedin(e.target.value)}
                      className={inputClass}
                      placeholder="LinkedIn — linkedin.com/in/username or @username (optional)"
                    />
                    {SOCIAL_NETWORKS.filter(n => n.key !== 'linkedin').map(n => (
                      <input
                        key={n.key}
                        type="text" inputMode="url" autoCapitalize="none" autoCorrect="off"
                        value={socialLinks[n.key] || ''}
                        onChange={(e) => setSocialLinks(prev => ({ ...prev, [n.key]: e.target.value }))}
                        className={inputClass}
                        placeholder={n.key === 'other' ? 'Any other platform — e.g. Snapchat @yourname or profile link (optional)' : `${n.label} — profile link or @handle (optional)`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className={labelClass}>Languages you teach in</label>
                <div className="flex flex-wrap gap-2">
                  {availableLanguages.map(lang => {
                    const active = languages.includes(lang);
                    return (
                      <button key={lang} type="button" onClick={() => toggleLanguage(lang)} aria-pressed={active} className={chipClass(active)}>
                        {active ? '✓ ' : ''}{lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className={labelClass}>Profile Photo — a clear headshot, good light</label>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-full overflow-hidden border border-concept-deep/20 shrink-0">
                    <img
                      src={getTeacherAvatar(avatar, name || currentUser?.displayName)}
                      alt="Avatar Preview"
                      className="w-full h-full object-cover object-top"
                      onError={handleAvatarError(name || currentUser?.displayName)}
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
                      onChange={(e) => handleFileUpload(e, 'image', setAvatar)}
                      disabled={uploadingState.type === 'image'}
                      className="w-full max-w-full max-sm:min-h-[44px] text-xs text-concept-ink/70 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-concept-green/5 file:text-concept-deep hover:file:bg-concept-green/10"
                    />
                    {uploadingState.type === 'image' && <span className="text-xs text-concept-green ml-2">Uploading... {uploadingState.progress}%</span>}
                    <span className="text-[10px] text-concept-ink/45 mt-1 block">JPG, PNG, WebP or HEIC, at least 800×800. Large phone photos are compressed automatically — just choose the photo and confirm.</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Section 2: Tutoring location */}
        {step === 2 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 1 · Section 2 of 5 · ~1 min</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">Tutoring location</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">Where you teach from, and how you deliver lessons.</p>
            </div>

            <div className="space-y-6 font-sans text-xs">
              <div>
                <label className={labelClass}>Lesson Delivery Modes</label>
                <p className="font-sans text-[11px] text-concept-ink/60 mb-3">
                  Choose how you wish to deliver lessons. If you do not choose in-person home tutoring, you will not be matched for home visits.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${lessonModes.includes('online') ? 'bg-[#111418] border-[#111418]' : 'bg-[#EEF4F8] border-transparent'}`}>
                    <input
                      type="checkbox"
                      checked={lessonModes.includes('online')}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setLessonModes(prev => [...new Set([...prev, 'online'])]);
                        } else if (lessonModes.length > 1) {
                          setLessonModes(prev => prev.filter(m => m !== 'online'));
                        }
                      }}
                      className="mt-0.5 accent-[#33A8DC]"
                    />
                    <div>
                      <span className={`font-heading font-bold text-xs block ${lessonModes.includes('online') ? 'text-white' : 'text-concept-deep'}`}>💻 Online Virtual Classes</span>
                      <span className={`text-[10px] block mt-0.5 ${lessonModes.includes('online') ? 'text-white/70' : 'text-concept-ink/65'}`}>Live 1-on-1 video lessons via EduVistar Classroom / Zoom for students globally.</span>
                    </div>
                  </label>

                  <label className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${lessonModes.includes('home') ? 'bg-[#111418] border-[#111418]' : 'bg-[#EEF4F8] border-transparent'}`}>
                    <input
                      type="checkbox"
                      checked={lessonModes.includes('home')}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setLessonModes(prev => [...new Set([...prev, 'home'])]);
                        } else if (lessonModes.length > 1) {
                          setLessonModes(prev => prev.filter(m => m !== 'home'));
                        }
                      }}
                      className="mt-0.5 accent-[#33A8DC]"
                    />
                    <div>
                      <span className={`font-heading font-bold text-xs block ${lessonModes.includes('home') ? 'text-white' : 'text-concept-deep'}`}>🏡 In-Person Home Tutoring</span>
                      <span className={`text-[10px] block mt-0.5 ${lessonModes.includes('home') ? 'text-white/70' : 'text-concept-ink/65'}`}>Physical visits to student residences in your local city.</span>
                    </div>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Cities you cover {lessonModes.includes('home') ? '' : '(optional for online-only)'}</label>
                  <input
                    type="text"
                    value={citiesText}
                    onChange={(e) => setCitiesText(e.target.value)}
                    className={inputClass}
                    placeholder="e.g. Lagos, Abuja"
                  />
                  <span className="text-[10px] text-concept-ink/40 mt-1 block px-1">Separate cities with commas.</span>
                </div>
                <div>
                  <label className={labelClass}>Neighbourhoods (for home lessons)</label>
                  <input
                    type="text"
                    value={neighborhoodsText}
                    onChange={(e) => setNeighborhoodsText(e.target.value)}
                    className={inputClass}
                    placeholder="e.g. Lekki, Ikoyi, Ikeja"
                  />
                  <span className="text-[10px] text-concept-ink/40 mt-1 block px-1">Separate neighbourhoods with commas.</span>
                </div>
              </div>

              <div>
                <label className={labelClass}>Timezone</label>
                <select
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className={inputClass}
                >
                  <option value="Africa/Lagos">West Africa Time (WAT)</option>
                  <option value="Africa/Nairobi">East Africa Time (EAT)</option>
                  <option value="Africa/Johannesburg">South Africa Standard Time (SAST)</option>
                  <option value="Europe/London">Greenwich Mean Time (GMT)</option>
                  <option value="America/New_York">Eastern Standard Time (EST)</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Section 3: Your qualifications */}
        {step === 3 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 1 · Section 3 of 5 · ~3 mins</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">Your qualifications</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">Answer in your own words — we verify tutors by their answers and their video, never by uploaded documents, which can be faked.</p>
            </div>

            <div className="space-y-4 font-sans text-xs">
              <div>
                <label className={labelClass}>Years of Teaching Experience</label>
                <input
                  type="number"
                  required
                  min="0"
                  max={MAX_YEARS_EXPERIENCE}
                  step="1"
                  value={yearsExperience}
                  onChange={(e) => setYearsExperience(e.target.value)}
                  placeholder="e.g. 7"
                  className={inputClass}
                />
                <p className="font-sans text-[11px] text-concept-ink/60 mt-2">
                  Your total years of teaching experience. This is required — your application cannot be completed without it.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Highest Qualification</label>
                  <input
                    type="text"
                    required
                    value={qualification}
                    onChange={(e) => setQualification(e.target.value)}
                    className={inputClass}
                    placeholder="e.g. B.Ed Mathematics, M.Sc Physics, NCE"
                  />
                </div>
                <div>
                  <label className={labelClass}>Awarding Institution</label>
                  <input
                    type="text"
                    required
                    value={qualificationInstitution}
                    onChange={(e) => setQualificationInstitution(e.target.value)}
                    className={inputClass}
                    placeholder="e.g. University of Lagos"
                  />
                </div>
              </div>

              <div>
                <label className={labelClass}>Exam bodies you prepare students for (optional)</label>
                <div className="flex flex-wrap gap-2">
                  {EXAM_BODIES.map(body => {
                    const active = examBodies.includes(body);
                    return (
                      <button key={body} type="button" onClick={() => toggleExamBody(body)} aria-pressed={active} className={chipClass(active)}>
                        {active ? '✓ ' : ''}{body}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 font-sans text-[11px] text-concept-ink/55">
                  Optional — pick any exams you prepare students for; skip this if you teach younger classes. In the next sections you will also say, for each subject you teach, how you are qualified to teach it.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Section 4: Tutoring profile */}
        {step === 4 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 1 · Section 4 of 5 · ~2 mins</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">Tutoring profile</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">Your bio, your rates and when you teach — the profile parents book from.</p>
            </div>

            <div className="space-y-6 font-sans text-xs">
              <div>
                <label className={labelClass}>Tutor Biography (Bio) — About You</label>
                <textarea
                  required
                  minLength={MIN_BIO_CHARS}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Describe your qualifications, teaching methodology, and tutoring experiences..."
                  className="w-full bg-[#EEF4F8] border border-transparent rounded-xl p-4 text-concept-ink focus:outline-none focus:border-concept-green h-28 resize-none text-sm leading-relaxed"
                />
                <div className="flex items-center justify-between mt-1.5">
                  <span className="font-sans text-[11px] text-concept-ink/55">
                    Parents read this on your public profile. Bios under {MIN_BIO_CHARS} characters are not listed in the marketplace; the maximum is {MAX_BIO_CHARS} characters.
                  </span>
                  <span className={`font-mono text-[11px] font-bold ${isBioValid(bio) && isBioWithinMax(bio) ? 'text-emerald-700' : 'text-concept-green'}`}>
                    {bioLength(bio)} / {MAX_BIO_CHARS}
                  </span>
                </div>
                {!isBioWithinMax(bio) && (
                  <p className="font-sans text-[11px] text-concept-green mt-1">{bioTooLongMessage(bio)}</p>
                )}
              </div>

              <div>
                <label className={labelClass}>Hourly Rate</label>
                <div className="relative flex items-center">
                  <select
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="absolute left-0 bg-transparent text-concept-deep font-heading font-bold pl-3 pr-2 py-3 focus:outline-none border-r border-concept-deep/10"
                  >
                    <option value="NGN">₦ NGN</option>
                    <option value="USD">$ USD</option>
                    <option value="GBP">£ GBP</option>
                  </select>
                  <input
                    type="number"
                    required
                    value={rate}
                    onChange={(e) => setRate(e.target.value)}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-[5.5rem] pr-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm font-bold"
                  />
                  <span className="absolute right-4 font-sans text-2xs text-concept-ink/50">/ hour</span>
                </div>
                {Number(rate) > 0 && formatNgnRateInUsd(Math.round(Number(rate) * 100), fx?.usdPerNgn) && (
                  <p className="font-sans text-[11px] text-concept-ink/60 mt-2">
                    Your ₦ rate is {formatNgnRateInUsd(Math.round(Number(rate) * 100), fx?.usdPerNgn)} per hour at the platform rate.
                  </p>
                )}
              </div>

              <div>
                <label className={labelClass}>International Rate (USD) — Optional</label>
                <div className="relative flex items-center">
                  <span className="absolute left-0 text-concept-deep font-heading font-bold pl-3 pr-2 py-3 border-r border-concept-deep/10">$ USD</span>
                  <input
                    type="number"
                    min="0"
                    step="0.50"
                    value={rateUsd}
                    onChange={(e) => setRateUsd(e.target.value)}
                    placeholder="e.g. 20"
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-xl pl-[5.5rem] pr-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm font-bold"
                  />
                  <span className="absolute right-4 font-sans text-2xs text-concept-ink/50">/ hour</span>
                </div>
                <p className="font-sans text-[11px] text-concept-ink/60 mt-2 leading-relaxed">
                  Parents outside Nigeria see and are charged this rate. You are still paid in ₦ — the rate is converted at booking at the platform rate{Number(rateUsd) > 0 && usdMinorToNgnMinor(Math.round(Number(rateUsd) * 100), fx?.usdPerNgn) ? <> (your rate above is ≈ ₦{Math.round(usdMinorToNgnMinor(Math.round(Number(rateUsd) * 100), fx?.usdPerNgn) / 100).toLocaleString('en-US')}/hr)</> : ''}. Leave it blank to charge every parent your ₦ rate.
                </p>
                <p className="font-sans text-[11px] text-concept-deep bg-concept-green/5 border border-concept-deep/10 rounded-xl px-3 py-2 mt-2 leading-relaxed">
                  {USD_RATE_BENCHMARK_HINT}
                </p>
              </div>

              <div>
                <label className={labelClass}>Weekly Booking Hours Calendar (can add after approval)</label>
                <p className="font-sans text-[11px] text-concept-ink/60 mb-4">
                  Optional for now — select times if you know them, or add availability after approval before parents book you. Every lesson lasts one hour.
                </p>
                <div className="space-y-4 max-h-[350px] overflow-y-auto pr-2 border border-concept-deep/10 rounded-2xl p-4 bg-concept-mist/10">
                  {daysOfWeek.map(day => {
                    const selectedHours = availability[day] || [];
                    return (
                      <div key={day} className="border-b border-concept-deep/5 pb-3 last:border-b-0 last:pb-0">
                        <span className="font-heading font-bold text-xs text-concept-deep block mb-2">{day}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {quickSlots.map(hour => {
                            const isSelected = selectedHours.includes(hour);
                            return (
                              <button
                                key={hour}
                                type="button"
                                onClick={() => toggleSlot(day, hour)}
                                className={`py-1.5 px-3 rounded-lg border text-[10px] font-mono tracking-tight transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] ${
                                  isSelected
                                    ? 'bg-[#111418] text-white border-[#111418] font-bold shadow-sm'
                                    : 'bg-[#EEF4F8] border-transparent text-concept-ink/70 hover:border-[#111418]/30'
                                }`}
                              >
                                {hour}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className={labelClass}>Classes You Teach</label>
                <div className="flex flex-wrap gap-2">
                  {DECLARABLE_GRADE_LEVELS.map(g => {
                    const active = selectedGradeLevels.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => toggleGradeLevel(g.id)}
                        aria-pressed={active}
                        className={chipClass(active)}
                      >
                        {active ? '✓ ' : ''}{g.label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 font-sans text-[11px] text-concept-ink/55">
                  Optional — pick the exact classes you teach. Parents searching by a child's class find you by these; leave blank and your stages still apply.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelClass}>Preferred Classroom Link</label>
                  <input
                    type="url"
                    value={classroomLink}
                    onChange={(e) => setClassroomLink(e.target.value)}
                    className={inputClass}
                    placeholder="https://zoom.us/j/..."
                  />
                </div>
                <div>
                  <label className={labelClass}>Recording Tool Preference</label>
                  <input
                    type="text"
                    value={recordingTool}
                    onChange={(e) => setRecordingTool(e.target.value)}
                    className={inputClass}
                    placeholder="e.g. Recordly.site, Zoom Cloud"
                  />
                </div>
              </div>

              {/* Payout bank account (Build 4): optional here — payouts
                  stay paused until a verified account is on file, here
                  or later from the dashboard's Payout Settings. For a
                  non-Nigerian teacher the bank form is replaced by the
                  payout disclosure (5 Dec 2026): there is no Nigerian
                  account to resolve, and no payout details exist for
                  their country yet — nothing about the application
                  itself turns on it. */}
              <div>
                <label className={labelClass}>Payout Bank Account <span className="font-sans normal-case tracking-normal text-concept-ink/50">(optional — or add it later from your dashboard)</span></label>
                {nonNigerianTeacher ? (
                  <p className="font-sans text-[11px] text-concept-ink/70 leading-relaxed bg-concept-green/5 border border-concept-deep/10 rounded-xl px-3.5 py-3">
                    Payouts to bank accounts outside Nigeria are being set up and are not live yet, so there are no payout details to add for your country today. Teachers in Nigeria are paid to a Nigerian bank account. You can complete your application as normal — payouts for your country begin once they are live.
                  </p>
                ) : (
                  <>
                    <p className="font-sans text-[11px] text-concept-ink/60 mb-3">
                      The bank account your lesson payouts are sent to. We confirm the account name with your bank before saving it.
                    </p>
                    <BankAccountForm
                      mode="collect"
                      getAuthHeaders={getAuthHeaders}
                      savedAccount={persistedRecord?.bankAccount || null}
                      onStateChange={setBankFormState}
                    />
                  </>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Section 5: Add your subjects */}
        {step === 5 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 1 · Section 5 of 5 · ~3 mins</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">Add your subjects</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">Select the disciplines and academic levels you specialize in instructing — and say how you are qualified for each subject.</p>
            </div>

            <div className="space-y-6 font-sans text-xs">
              <div>
                <label className={labelClass}>Taught Subjects</label>
                {/* One dropdown per category + removable chips
                    (SubjectGroupPicker) — replaces the ~47-pill wall
                    (Emmanuel, 5 Dec 2026). Stored values unchanged. */}
                <SubjectGroupPicker selected={selectedSubjects} onToggle={toggleSubject} idPrefix="onboarding-subjects" />
                <div className="mt-3 flex gap-2 max-w-sm">
                  <input
                    type="text"
                    placeholder="Other subject (e.g. Tech Skills)"
                    value={customSubjectInput}
                    onChange={(e) => setCustomSubjectInput(e.target.value)}
                    className="flex-1 bg-[#EEF4F8] border border-transparent rounded-xl px-3 py-2 text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const val = customSubjectInput.trim();
                      if (val) {
                        if (!selectedSubjects.includes(val)) {
                          setSelectedSubjects(prev => [...prev, val]);
                        }
                        setCustomSubjectInput('');
                      }
                    }}
                    className="py-2 px-4 bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all"
                  >
                    Add
                  </button>
                </div>
              </div>

              {selectedSubjects.length > 0 && (
                <div>
                  <label className={labelClass}>How are you qualified to teach each subject?</label>
                  <p className="font-sans text-[11px] text-concept-ink/60 mb-3">
                    For each subject: a degree, a certification, or your years teaching it. These answers are part of your verification.
                  </p>
                  <div className="space-y-3">
                    {selectedSubjects.map(s => (
                      <div key={s}>
                        <span className="font-heading font-bold text-[11px] text-concept-deep block mb-1">{s}</span>
                        <select
                          value={subjectQualifications[s] || ''}
                          onChange={(e) => setSubjectQualifications(prev => ({ ...prev, [s]: e.target.value }))}
                          className={inputClass}
                          aria-label={`How you are qualified to teach ${s}`}
                        >
                          <option value="">Choose one…</option>
                          <option value="Degree in this subject">Degree in this subject</option>
                          <option value="Certification in this subject">Certification in this subject</option>
                          <option value="Years teaching this subject">Years teaching this subject</option>
                          <option value="Professional experience in this subject">Professional experience in this subject</option>
                          {subjectQualifications[s] && !['Degree in this subject','Certification in this subject','Years teaching this subject','Professional experience in this subject'].includes(subjectQualifications[s]) && (
                            <option value={subjectQualifications[s]}>{subjectQualifications[s]}</option>
                          )}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className={labelClass}>Supported Curriculums (can add after approval)</label>
                <div className="flex flex-wrap gap-2">
                  {availableCurricula.map(c => {
                    const active = selectedCurricula.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleCurriculum(c)}
                        className={chipClass(active)}
                      >
                        {active ? '✓ ' : ''}{c}
                      </button>
                    );
                  })}
                  {selectedCurricula.filter(c => !availableCurricula.includes(c)).map(c => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => toggleCurriculum(c)}
                      className={chipClass(true)}
                    >
                      ✓ {c}
                    </button>
                  ))}
                </div>
                <p className="mt-3 font-sans text-[11px] text-concept-ink/55">
                  Optional for now — pick any school systems you can teach, or add curricula after approval.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Section 6: Interview — written answer + intro video (link or upload) */}
        {step === 6 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 2 · Interview Process · ~3 mins</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">The interview</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">Well done — you are almost there. Answer one question in writing and submit your intro video to complete your application.</p>
            </div>

            <div className="space-y-6 font-sans text-xs">
              <div>
                <label className={labelClass}>Interview Question</label>
                <p className="font-sans text-sm text-concept-ink/85 leading-relaxed bg-concept-mist/50 border border-concept-deep/10 rounded-xl px-4 py-3">
                  {INTERVIEW_QUESTION}
                </p>
                <textarea
                  required
                  value={interviewAnswer}
                  onChange={(e) => setInterviewAnswer(e.target.value.slice(0, MAX_INTERVIEW_ANSWER_CHARS))}
                  placeholder="Write your answer here — your story, in your own words…"
                  className="w-full bg-[#EEF4F8] border border-transparent rounded-xl p-4 text-concept-ink focus:outline-none focus:border-concept-green h-36 resize-none text-sm leading-relaxed mt-3"
                />
                <div className="flex items-center justify-between mt-1.5">
                  <span className="font-sans text-[11px] text-concept-ink/55">
                    At least {MIN_INTERVIEW_ANSWER_CHARS} characters — a real story, not a sentence.
                  </span>
                  <span className={`font-mono text-[11px] font-bold ${!interviewTooShort ? 'text-emerald-700' : 'text-concept-green'}`}>
                    {interviewAnswer.trim().length} / {MIN_INTERVIEW_ANSWER_CHARS}+
                  </span>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <label className={labelClass}>Five questions about you</label>
                  <p className="font-sans text-[11px] text-concept-ink/60">Answer each in your own words — at least {MIN_TUTOR_QUESTION_ANSWER_CHARS} characters each. Our team reads these when vetting your application.</p>
                </div>
                {TUTOR_QUESTIONS.map(({ key, question }, i) => (
                  <div key={key}>
                    <label className={labelClass}>{i + 1}. {question}</label>
                    <textarea
                      required
                      value={tutorQuestionAnswers[key] || ''}
                      onChange={(e) => setTutorQuestionAnswers(prev => ({ ...prev, [key]: e.target.value.slice(0, MAX_TUTOR_QUESTION_ANSWER_CHARS) }))}
                      placeholder="Your answer…"
                      className="w-full bg-[#EEF4F8] border border-transparent rounded-xl p-4 text-concept-ink focus:outline-none focus:border-concept-green h-24 resize-none text-sm leading-relaxed"
                    />
                    <span className={`font-mono text-[11px] font-bold ${(tutorQuestionAnswers[key] || '').trim().length >= MIN_TUTOR_QUESTION_ANSWER_CHARS ? 'text-emerald-700' : 'text-concept-green'}`}>
                      {(tutorQuestionAnswers[key] || '').trim().length} / {MIN_TUTOR_QUESTION_ANSWER_CHARS}+
                    </span>
                  </div>
                ))}
              </div>

              <div>
                <label className={labelClass}>Intro Video — YouTube link or upload</label>
                <div className="mb-3 rounded-xl bg-concept-mist/50 border border-concept-deep/10 px-4 py-3 text-[12px] leading-relaxed text-concept-ink/80">
                  {INTRO_VIDEO_BRIEF}
                </div>
                <p className="font-sans text-[11px] text-concept-ink/60 mb-2">
                  Record your video, then either upload it to YouTube and paste the link, or upload the video file directly here — whichever is easier. Either way, it must be within 2 minutes.
                </p>
                <div className="relative flex items-center">
                  <span className="font-sans font-bold text-[10px] uppercase text-concept-ink/40 bg-[#EEF4F8] border border-transparent px-3 py-3 rounded-l-xl border-r-0">YouTube</span>
                  <input
                    type="url"
                    placeholder="https://www.youtube.com/watch?v=…"
                    value={introVideoYoutubeUrl}
                    onChange={(e) => setIntroVideoYoutubeUrl(e.target.value)}
                    aria-invalid={youtubeInvalid}
                    className="w-full bg-[#EEF4F8] border border-transparent rounded-r-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                  />
                </div>
                {youtubeInvalid && (
                  <p role="alert" className="text-xs font-sans text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 leading-relaxed mt-2">
                    {youtubeVerdict.error}
                  </p>
                )}
                <div className="flex items-center gap-3 mt-4 mb-3" aria-hidden="true">
                  <div className="h-px flex-1 bg-concept-deep/10" />
                  <span className="font-mono text-[10px] uppercase tracking-wider text-concept-ink/45">or upload the file</span>
                  <div className="h-px flex-1 bg-concept-deep/10" />
                </div>
                {introVideoUploadUrl.trim() ? (
                  <div className="space-y-3">
                    <p className="text-xs font-sans text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 leading-relaxed">
                      ✓ Video uploaded{formatVideoLength(introVideoUploadDurationSeconds) ? ` — ${formatVideoLength(introVideoUploadDurationSeconds)}` : ''}{uploadValid ? ', within the 2-minute limit. This is the video parents will see on your profile.' : '.'} To use a different file, upload it below and it will replace this one.
                    </p>
                    <TeacherVideoPlayer videoUrl={introVideoUploadUrl} teacherName={name || 'You'} />
                  </div>
                ) : (
                  <p className="font-sans text-[11px] text-concept-ink/60">
                    No video file uploaded yet. Choose your recording below — its length is checked automatically before it uploads.
                  </p>
                )}
                {introVideoUploadUrl.trim() && !uploadValid && uploadVerdict && (
                  <p role="alert" className="text-xs font-sans text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 leading-relaxed mt-2">
                    {uploadVerdict.error}
                  </p>
                )}
                <div className="flex items-center gap-3 mt-3">
                  <input
                    type="file"
                    accept="video/mp4,video/webm,video/quicktime,video/*"
                    onChange={handleIntroVideoFile}
                    disabled={uploadingState.type === 'video'}
                    className="w-full max-w-full max-sm:min-h-[44px] text-xs text-concept-ink/70 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-concept-green/5 file:text-concept-deep hover:file:bg-concept-green/10"
                  />
                  {uploadingState.type === 'video' && <span className="text-xs text-concept-green shrink-0">Uploading... {uploadingState.progress}%</span>}
                </div>
                <p className="font-sans text-[10px] text-concept-ink/45 mt-1.5">MP4, WebM or MOV, up to 20MB and 2 minutes. There are no document uploads in this application — the video file is the only upload.</p>
                <label className="flex items-start gap-2 text-[11px] text-concept-ink/75 cursor-pointer mt-3">
                  <input type="checkbox" checked={videoStandardDeclared} onChange={(e) => setVideoStandardDeclared(e.target.checked)} className="mt-0.5" />
                  <span>I confirm my video follows the brief: within 2 minutes, camera on a tripod or stable support (not hand-held), and it introduces me — my name, experience, where I am from, what makes me unique, and how I will create an extraordinary learning experience.</span>
                </label>
              </div>
            </div>
          </div>
        )}

        {/* Section 7: The Academy option + review & submit */}
        {step === 7 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Stage 3 · The Course Option</span>
              <h2 className="font-heading font-bold text-2xl text-concept-deep">Review & submit</h2>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">One last look — then your application goes in for approval.</p>
            </div>

            <div className="space-y-4 font-sans text-xs">
              {/* The Academy option: the ONLY difference between the grades. */}
              <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5">
                <div className="flex items-center gap-2">
                  <GraduationCap className="w-5 h-5 text-amber-600" />
                  <span className="font-heading font-bold text-sm text-concept-deep">Become a Grade A tutor — the Academy course</span>
                </div>
                <p className="font-sans text-xs text-concept-ink/75 leading-relaxed mt-2">
                  Submitting this application makes you a <b>Grade B</b> tutor once approved. The only step up is the
                  EduVistar Academy course (₦50,000 certification): complete it and you become <b>Grade A</b> — the
                  highest grade. It is optional, it never blocks your bookings as Grade B, and you can take it any
                  time from your dashboard's AI Academy tab.
                </p>
                {persistedRecord?.academyCompleted === true && (
                  <p className="font-sans text-xs font-bold text-emerald-700 mt-2">✓ You have completed the Academy course — you qualify for Grade A once this application is approved.</p>
                )}
              </div>

              {/* Review summary — the application's own stages, honestly stated. */}
              <div className="bg-concept-green/5 border border-concept-deep/10 rounded-2xl p-5 space-y-3 text-concept-deep leading-relaxed">
                <div className="flex items-center gap-2 border-b border-concept-deep/5 pb-2">
                  <ShieldCheck className="w-5 h-5 text-concept-green" />
                  <span className="font-heading font-bold text-sm">Application Summary — {formProgress.percent}% complete</span>
                </div>
                <ul className="space-y-1.5">
                  {formProgress.stages.map(s => (
                    <li key={s.key} className="flex items-start gap-2 text-xs">
                      <span aria-hidden="true" className={s.met ? 'text-emerald-600 font-bold' : 'text-concept-green font-bold'}>{s.met ? '✓' : '○'}</span>
                      <span className="text-concept-ink/85"><b>{s.label}</b> — {s.met ? 'complete' : 'still outstanding'}</span>
                    </li>
                  ))}
                </ul>
                <div className="text-[11px] grid grid-cols-2 gap-y-2 gap-x-4 pt-2 border-t border-concept-deep/5">
                  <div>Tutor Name: <b>{name}</b></div>
                  <div>Hourly rate: <b>₦{rate}/hr</b></div>
                  <div>International rate: <b>{Number(rateUsd) > 0 ? `$${Number(rateUsd).toLocaleString('en-US')}/hr` : 'Not set — ₦ rate applies to everyone'}</b></div>
                  <div>Subjects count: <b>{selectedSubjects.length} selected</b></div>
                </div>
              </div>

              {/* Legal Terms Checkbox */}
              <div className="flex items-start gap-3 bg-concept-mist/10 border border-concept-deep/10 rounded-2xl p-4 mt-4 font-sans text-xs">
                <input
                  type="checkbox"
                  id="agreeToTerms"
                  checked={agreedToTerms}
                  onChange={(e) => setAgreedToTerms(e.target.checked)}
                  className="mt-0.5 cursor-pointer accent-concept-gold w-4 h-4 shrink-0"
                />
                <label htmlFor="agreeToTerms" className="cursor-pointer text-concept-ink/80 select-none">
                  I agree to the{" "}
                  <button
                    type="button"
                    onClick={() => setIsAgreementOpen(true)}
                    className="text-concept-green font-bold underline hover:text-concept-deep transition-colors"
                  >
                    Tutor Independent Contractor Agreement
                  </button>
                  , including the 15% platform service commission fee on earnings and missed scheduled class penalties.
                </label>
              </div>

            </div>
          </div>
        )}

        {/* Point-of-action feedback (5 Dec 2026): the save verdict —
            the verbatim server error, or the saved confirmation —
            renders HERE, beside the buttons the teacher is actually
            looking at. The banner under the progress header stays as
            the persistent record, but on its own it sat off-screen
            above a scrolled form: a failed submit looked like nothing
            had happened at all. */}
        {error && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-700 text-xs py-3 px-4 rounded-xl mt-8 font-sans font-bold">
            ⚠️ {error}
          </div>
        )}
        {submitSaved && (
          <div role="status" className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs py-3 px-4 rounded-xl mt-8 font-sans font-bold">
            ✓ Application saved — submitted for review. Your dashboard is opening…
          </div>
        )}

        {step === TOTAL_STEPS && !loading && !submitSaved && (!recordLoaded || !agreedToTerms || youtubeInvalid || interviewTooShort) && (
          <p role="status" className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mt-6">
            {!recordLoaded
              ? 'Submit unlocks once your saved details finish loading above — tap Retry there if it stalls.'
              : !agreedToTerms
              ? 'To submit, tick the agreement box above.'
              : youtubeInvalid
              ? 'To submit, fix the intro-video link on the previous step.'
              : 'To submit, complete the interview answer on the previous step.'}
          </p>
        )}

        {/* Footer Navigation Buttons */}
        <div className="flex gap-4 mt-8 pt-6 border-t border-concept-deep/5">
          {step > 1 && (
            <button
              onClick={handlePrev}
              type="button"
              className="py-3 px-6 rounded-full border border-concept-deep/10 text-concept-deep hover:bg-concept-green/5 font-sans font-bold text-xs uppercase tracking-wider flex items-center gap-2 transition-all"
            >
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
          )}

          <button type="button" onClick={() => { setError(''); if (onBack) onBack(); else setError('Progress saved on this device — you can close this page and continue later.'); }}
            className="py-3 px-5 rounded-full border border-concept-deep/15 text-concept-deep font-sans font-bold text-xs uppercase tracking-wider">
            Save &amp; continue later
          </button>
          {step < TOTAL_STEPS ? (
            <button
              onClick={handleNext}
              type="button"
              className="flex-1 py-3 px-6 max-sm:min-h-[44px] rounded-full bg-concept-green hover:bg-concept-deep/95 text-white font-sans font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-md transition-all"
            >
              Next Step <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={loading || submitSaved || !recordLoaded || !agreedToTerms || youtubeInvalid || interviewTooShort}
              className="flex-1 py-3 px-6 rounded-full bg-concept-green hover:bg-concept-deep/95 text-white font-sans font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-concept-green/10 transition-all disabled:opacity-40"
            >
              {loading ? 'Submitting Application...' : submitSaved ? '✓ Application Saved' : 'Submit Tutor Application'} <CheckCircle className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Tutor Service Legal Agreement Modal */}
        <TutorAgreementModal
          isOpen={isAgreementOpen}
          onClose={() => setIsAgreementOpen(false)}
        />

        {/* Profile photo best-photo confirmation (added step before upload) */}
        {pendingPhoto && (
          <PhotoConfirmModal
            file={pendingPhoto.file}
            onCancel={() => setPendingPhoto(null)}
            onConfirm={confirmPhotoUpload}
          />
        )}

      </div>
    </section>
  );
}
