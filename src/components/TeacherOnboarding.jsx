import React, { useState, useEffect, useRef } from 'react';
import { getFlowDraft, saveFlowDraft, patchFlowDraft, clearFlowDraft } from '../utils/continuity';
import { Sparkles, ArrowRight, ArrowLeft, CheckCircle, ShieldCheck, Video, Calendar, BookOpen, User, ExternalLink } from 'lucide-react';
import TutorAgreementModal from './TutorAgreementModal';
import { getTeacherAvatar, handleAvatarError, validateIntroVideoUrl } from '../utils/avatar';
import { uploadFileHosted } from '../utils/upload';
import { VIDEO_STANDARD, PHOTO_STANDARD, checkVideoDuration, checkPhotoDimensions, probeVideoDuration, probeImageDimensions, applyPhotoEdit } from '../utils/mediaStandards';
import IntroVideoScript from './IntroVideoScript';
import PhotoConfirmModal from './PhotoConfirmModal';
import { SOCIAL_NETWORKS, validateSocialLinks } from '../utils/socialLinks';
import { MIN_BIO_CHARS, MAX_BIO_CHARS, bioLength, isBioValid, isBioWithinMax, bioErrorMessage, bioTooLongMessage } from '../utils/bioRule';
import { normalizeYearsExperience, MAX_YEARS_EXPERIENCE } from '../utils/yearsExperience';
import { onboardingStateFromTeacher, buildOnboardPayload, draftStrValue, draftArrValue, hasAnySlot } from '../utils/onboardingPrefill';
import { USD_RATE_BENCHMARK_HINT, formatNgnRateInUsd, usdMinorToNgnMinor } from '../utils/dualPricing';
import { useFxRates } from '../utils/useFxRates';
import BankAccountForm from './BankAccountForm';
import { SUBJECT_GROUPS, ALL_SUBJECTS } from '../utils/subjectCatalogue';
import { CURRICULA } from '../utils/curricula';
import { DECLARABLE_GRADE_LEVELS } from '../utils/homeLevels';

export default function TeacherOnboarding({ currentUser, onComplete, onBack }) {
  // Live FX: the rate-form ₦↔$ hints convert at the server's resolved
  // rate when it has landed (the constant inside the helpers until then).
  const fx = useFxRates();
  // Session continuity: a wizard interrupted by a tab reload resumes
  // at the same step with the same entries (utils/continuity.js). The
  // draft holds the teacher's newest UNSAVED edits, so it is applied
  // after — and wins over — the persisted-record prefill below. The
  // agreement checkbox is deliberately NOT part of the draft: the
  // Tutor Agreement attestation is re-ticked every session.
  const [draft] = useState(() => getFlowDraft('onboarding'));
  const draftRef = useRef(draft);
  // Draft overlay rule (see draftStrValue in onboardingPrefill.js): a
  // draft field wins only when it carries something — a blank draft
  // field is the ABSENCE of an edit (the draft is saved continuously,
  // even from a wizard that was merely opened), never an instruction
  // to erase the value the persisted record just supplied.
  const draftStr = draftStrValue;
  const draftArr = draftArrValue;
  const draftStep = draft && Number.isInteger(draft.step) ? Math.min(Math.max(draft.step, 1), 4) : 1;
  const [step, setStep] = useState(draftStep);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [isAgreementOpen, setIsAgreementOpen] = useState(false);

  // Step 1: Personal Info
  const [name, setName] = useState(() => draftStr(draft?.name, currentUser?.displayName || ''));
  const [username, setUsername] = useState(() => draftStr(draft?.username, ''));
  const [location, setLocation] = useState(() => draftStr(draft?.location, 'Lagos, Nigeria'));
  const [whatsapp, setWhatsapp] = useState(() => draftStr(draft?.whatsapp, ''));
  const [linkedin, setLinkedin] = useState(() => draftStr(draft?.linkedin, ''));
  const [socialLinks, setSocialLinks] = useState(() => (draft?.socialLinks && typeof draft.socialLinks === 'object' && !Array.isArray(draft.socialLinks) ? draft.socialLinks : { instagram: '', x: '', facebook: '', tiktok: '', youtube: '' }));
  const [videoStandardDeclared, setVideoStandardDeclared] = useState(() => draft?.videoStandardDeclared ?? false);
  const [videoDurationOk, setVideoDurationOk] = useState(() => draft?.videoDurationOk ?? false);
  const [bio, setBio] = useState(() => draftStr(draft?.bio, ''));
  const [avatar, setAvatar] = useState(() => draftStr(draft?.avatar, currentUser?.avatar || ''));

  // Step 2: Subjects & Curriculums
  const [selectedSubjects, setSelectedSubjects] = useState(() => draftArr(draft?.selectedSubjects, []));
  const [customSubjectInput, setCustomSubjectInput] = useState(() => draftStr(draft?.customSubjectInput, ''));
  const [selectedCurricula, setSelectedCurricula] = useState(() => draftArr(draft?.selectedCurricula, []));
  const [selectedGradeLevels, setSelectedGradeLevels] = useState(() => draftArr(draft?.selectedGradeLevels, []));

  // Step 3: Rates, Lesson Modes & Availability
  const [currency, setCurrency] = useState(() => draftStr(draft?.currency, 'NGN'));
  const [lessonModes, setLessonModes] = useState(() => draftArr(draft?.lessonModes, ['online']));
  const [timezone, setTimezone] = useState(() => draftStr(draft?.timezone, 'Africa/Lagos'));
  const [classroomLink, setClassroomLink] = useState(() => draftStr(draft?.classroomLink, ''));
  const [recordingTool, setRecordingTool] = useState(() => draftStr(draft?.recordingTool, ''));
  const [rate, setRate] = useState(() => (Number.isFinite(draft?.rate) ? draft.rate : 4000)); // ₦4,000 hourly default
  // Dual pricing: the optional USD international rate, in dollars as
  // typed. Blank = not set — deliberately NO default: the teacher
  // chooses freely (guidance sits beside the field, nothing is
  // pre-filled for them).
  const [rateUsd, setRateUsd] = useState(() => draftStr(draft?.rateUsd, ''));
  const [yearsExperience, setYearsExperience] = useState(() => draft?.yearsExperience ?? '');
  // Payout bank account (Build 4): verified in-place by BankAccountForm.
  // Deliberately NOT part of the continuity draft above — an account
  // number is a sensitive field and is never persisted to local storage;
  // a resumed wizard simply asks for it again (or shows the account
  // already on file from the persisted record).
  const [bankFormState, setBankFormState] = useState({ status: 'empty', details: null });
  const [availability, setAvailability] = useState(() => (draft?.availability && typeof draft.availability === 'object' && !Array.isArray(draft.availability) ? draft.availability : {
    Monday: [],
    Tuesday: [],
    Wednesday: [],
    Thursday: [],
    Friday: [],
    Saturday: [],
    Sunday: []
  }));

  const daysOfWeek = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const hourlySlots = ['9:00 AM', '10:00 AM', '11:00 AM', '12:00 PM', '1:00 PM', '2:00 PM', '3:00 PM', '4:00 PM', '5:00 PM', '6:00 PM'];

  const toggleSlot = (day, hour) => {
    setAvailability(prev => {
      const daySlots = prev[day] || [];
      const updatedSlots = daySlots.includes(hour)
        ? daySlots.filter(h => h !== hour)
        : [...daySlots, hour];
      return { ...prev, [day]: updatedSlots };
    });
  };

  // Step 4: Uploads (hosted URLs only — never file objects)
  const [videoUrl, setVideoUrl] = useState(() => draftStr(draft?.videoUrl, ''));
  const [govIdUrl, setGovIdUrl] = useState(() => draftStr(draft?.govIdUrl, ''));
  const [degreeUrl, setDegreeUrl] = useState(() => draftStr(draft?.degreeUrl, ''));
  const [cvUrl, setCvUrl] = useState(() => draftStr(draft?.cvUrl, ''));

  // Session continuity: persist the wizard's step + entries as they
  // change, and stamp the draft closed on a deliberate unmount (Back,
  // completion) — a tab death runs no cleanup, leaving open:true,
  // which is exactly what App's boot auto-resume looks for.
  useEffect(() => {
    saveFlowDraft('onboarding', {
      open: true, step, name, username, location, whatsapp, linkedin,
      socialLinks, videoStandardDeclared, videoDurationOk, bio, avatar,
      selectedSubjects, customSubjectInput, selectedCurricula, selectedGradeLevels,
      currency, lessonModes, timezone,
      classroomLink, recordingTool, rate, rateUsd, yearsExperience, availability,
      videoUrl, govIdUrl, degreeUrl, cvUrl,
    });
  }, [step, name, username, location, whatsapp, linkedin, socialLinks,
      videoStandardDeclared, videoDurationOk, bio, avatar,
      selectedSubjects, customSubjectInput, selectedCurricula, selectedGradeLevels,
      currency, lessonModes, timezone,
      classroomLink, recordingTool, rate, rateUsd, yearsExperience, availability,
      videoUrl, govIdUrl, degreeUrl, cvUrl]);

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
      if (type === 'video') {
        const duration = await probeVideoDuration(file);
        const check = checkVideoDuration(duration);
        if (!check.ok) { alert(check.message); e.target.value = ''; return; }
        setVideoDurationOk(true);
      }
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
      alert(`Upload failed — nothing was saved. ${err.message}`);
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
      const url = await uploadFileHosted(edited, { type: 'image', onProgress: (pct) => setUploadingState({ type: 'image', progress: pct }) });
      setter(url); // hosted URL only — never blob:/data:
      setUploadingState({ type: null, progress: 0 });
    } catch (err) {
      setUploadingState({ type: null, progress: 0 });
      alert(`Upload failed — nothing was saved. ${err.message}`);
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

  // Re-apply the continuity draft over a record prefill: the draft
  // holds edits the teacher made but never submitted, which are
  // strictly newer than anything the record can hold.
  const applyDraft = (d, persistedTeacher) => {
    if (!d) return;
    setName(draftStr(d.name, name));
    setUsername(draftStr(d.username, username));
    setLocation(draftStr(d.location, location));
    setWhatsapp(draftStr(d.whatsapp, whatsapp));
    setLinkedin(draftStr(d.linkedin, linkedin));
    if (d.socialLinks && typeof d.socialLinks === 'object' && !Array.isArray(d.socialLinks)) setSocialLinks(d.socialLinks);
    if (typeof d.videoStandardDeclared === 'boolean') setVideoStandardDeclared(d.videoStandardDeclared);
    if (typeof d.videoDurationOk === 'boolean') setVideoDurationOk(d.videoDurationOk);
    setBio(draftStr(d.bio, bio));
    setAvatar(draftStr(d.avatar, avatar));
    setSelectedSubjects(draftArr(d.selectedSubjects, selectedSubjects));
    setSelectedCurricula(draftArr(d.selectedCurricula, selectedCurricula));
    setSelectedGradeLevels(draftArr(d.selectedGradeLevels, selectedGradeLevels));
    setCurrency(draftStr(d.currency, currency));
    setLessonModes(draftArr(d.lessonModes, lessonModes));
    setTimezone(draftStr(d.timezone, timezone));
    setClassroomLink(draftStr(d.classroomLink, classroomLink));
    setRecordingTool(draftStr(d.recordingTool, recordingTool));
    // The draft rate is the form's ₦4,000 default whenever the wizard
    // was merely opened — it may only win when the persisted record
    // has no rate of its own, never over the teacher's real rate.
    if (Number.isFinite(d.rate) && !(Number(persistedTeacher?.rate) > 0)) setRate(d.rate);
    // The USD rate follows the same rule in spirit: a draft value wins
    // only when it carries something (draftStrValue semantics).
    if (typeof d.rateUsd === 'string' && d.rateUsd.trim()) setRateUsd(d.rateUsd);
    if (d.yearsExperience !== undefined && String(d.yearsExperience).trim()) setYearsExperience(d.yearsExperience);
    if (d.availability && typeof d.availability === 'object' && !Array.isArray(d.availability) && hasAnySlot(d.availability)) setAvailability(d.availability);
    setVideoUrl(draftStr(d.videoUrl, videoUrl));
    setGovIdUrl(draftStr(d.govIdUrl, govIdUrl));
    setDegreeUrl(draftStr(d.degreeUrl, degreeUrl));
    setCvUrl(draftStr(d.cvUrl, cvUrl));
    if (Number.isInteger(d.step)) setStep(Math.min(Math.max(d.step, 1), 4));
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
    setBio(s.bio);
    setAvatar(s.avatar);
    setSelectedSubjects(s.subjects);
    setSelectedCurricula(s.curricula);
    setSelectedGradeLevels(s.gradeLevels);
    setCurrency(s.currency);
    setLessonModes(s.lessonModes);
    setTimezone(s.timezone);
    setClassroomLink(s.classroomLink);
    setRecordingTool(s.recordingTool);
    setRate(s.rate);
    setRateUsd(s.rateUsd);
    setYearsExperience(s.yearsExperience);
    setAvailability(s.availability);
    setVideoUrl(s.videoUrl);
    setGovIdUrl(s.govIdUrl);
    setDegreeUrl(s.degreeUrl);
    setCvUrl(s.cvUrl);
    if (s.videoStandardMet) setVideoStandardDeclared(true);
    // The continuity draft (unsaved edits) is newer than the record —
    // it wins wherever it actually carries an edit (see the overlay
    // rule at draftStrValue); the record is passed so the draft's
    // default rate cannot shadow the teacher's real one.
    applyDraft(draftRef.current, teacher);
  };

  const loadPersistedRecord = async () => {
    if (!currentUser?.uid) {
      setRecordLoaded(true);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/teachers/dashboard/${currentUser.uid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.teacher) {
          setPersistedRecord(data.teacher);
          applyPersistedRecord(data.teacher);
        }
        setRecordLoaded(true);
        setRecordLoadError(false);
      } else if (res.status === 404) {
        // No teacher record yet (e.g. a parent becoming a tutor): the
        // blank form is correct — submitting onboarding creates it.
        setRecordLoaded(true);
        setRecordLoadError(false);
      } else {
        setRecordLoadError(true);
      }
    } catch {
      setRecordLoadError(true);
    }
  };

  useEffect(() => {
    loadPersistedRecord();
    // Runs once per signed-in teacher; the Retry button re-runs it.
  }, [currentUser?.uid]);

  // The offered subjects are the canonical catalogue (utils/subjectCatalogue.js) —
  // school subjects plus the 2 Dec 2026 expansion groups. Rendered grouped below.
  const availableSubjects = ALL_SUBJECTS;
  // The offered curricula are the canonical list (utils/curricula.js) —
  // the school systems a teacher can declare, shared with the request
  // flow and enforced by the server on save. The old chip list mixed
  // exam boards (WAEC, JAMB) and age bands in as "curricula"; values
  // like those already on a record still render below as removable
  // chips (they are the record's own words), but only canonical values
  // are stored from this save on.
  const availableCurricula = CURRICULA;

  const toggleSubject = (s) => {
    setSelectedSubjects(prev =>
      prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]
    );
  };

  const toggleCurriculum = (c) => {
    setSelectedCurricula(prev =>
      prev.includes(c) ? prev.filter(x => x !== c) : [...prev, c]
    );
  };

  const toggleGradeLevel = (g) => {
    setSelectedGradeLevels(prev =>
      prev.includes(g) ? prev.filter(x => x !== g) : [...prev, g]
    );
  };

  const handleNext = () => {
    setError('');
    if (step === 1) {
      if (!name) {
        setError('Please fill out your display name.');
        return;
      }
      if (!isBioValid(bio)) {
        setError(bioErrorMessage(bio));
        return;
      }
      if (!isBioWithinMax(bio)) {
        setError(bioTooLongMessage(bio));
        return;
      }
      if (!whatsapp) {
        setError('Please provide your WhatsApp number.');
        return;
      }
      const socialCheck = validateSocialLinks({ ...socialLinks, ...(linkedin ? { linkedin } : {}) });
      if (!socialCheck.valid) {
        setError(socialCheck.error);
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
    }
    if (step === 2 && selectedSubjects.length === 0) {
      setError('Please select at least one subject to proceed.');
      return;
    }
    if (step === 3) {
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
      // Years of experience is teacher-declared and required: the
      // application cannot go forward for approval without it. The
      // field is prefilled from the teacher's record when a value
      // exists, so this only stops teachers who have never stated
      // one — it never asks anyone to re-enter a saved value.
      if (normalizeYearsExperience(yearsExperience) === null) {
        setError(String(yearsExperience).trim()
          ? `Years of teaching experience must be a whole number between 0 and ${MAX_YEARS_EXPERIENCE}.`
          : 'Please enter your years of teaching experience.');
        return;
      }
      const hasSlots = Object.values(availability).some(slots => slots.length > 0);
      if (!hasSlots) {
        setError('Please select at least one available hour slot on the booking calendar.');
        return;
      }
    }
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
    // Vetting Phase 1 (playability at capture): a pasted video link that
    // cannot actually play — e.g. a file-hosting page link — must never be
    // stored as the intro video. It is refused here, at capture, with
    // guidance, instead of failing later in front of a parent.
    const videoVerdict = validateIntroVideoUrl(videoUrl);
    if (!videoVerdict.ok) {
      setError(videoVerdict.error);
      return;
    }
    // Bio maximum: refuse here with the exact overage rather than
    // letting the submit fail at the server.
    if (!isBioWithinMax(bio)) {
      setError(bioTooLongMessage(bio));
      return;
    }
    setLoading(true);

    // The payload builder falls back to the persisted record for any
    // field still blank here, so submitting can never erase data the
    // teacher saved at sign-up (the endpoint overwrites blanks).
    const payload = buildOnboardPayload({
      uid: currentUser.uid,
      name,
      username,
      location,
      whatsapp,
      linkedin,
      socialLinks,
      videoStandardMet: videoDurationOk || videoStandardDeclared,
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
      videoUrl,
      avatar,
      govIdUrl,
      degreeUrl,
      cvUrl,
      // Only present when the bank form verified an account in this
      // session; the server re-verifies before storing. Absent = keep
      // whatever account is already on record (possibly none).
      bankDetails: bankFormState.status === 'verified' ? bankFormState.details : undefined
    }, persistedRecord);

    try {
      const response = await fetch(`${API_BASE}/teachers/onboard`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const data = await response.json();
        // Onboarding is finished — the continuity draft has served
        // its purpose and must not resume a completed wizard.
        clearFlowDraft('onboarding');
        onComplete(data);
      } else {
        const err = await response.json();
        setError(err.error || 'Failed to complete onboarding.');
      }
    } catch (err) {
      console.error('Onboarding API error:', err);
      setError('Network error occurred while submitting your application. Please verify your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  // Live capture validation for the pasted video link (Vetting Phase 1):
  // shown under the URL field and gates the Submit button below.
  const videoUrlVerdict = videoUrl.trim() ? validateIntroVideoUrl(videoUrl) : null;
  const videoUrlInvalid = Boolean(videoUrlVerdict && !videoUrlVerdict.ok);

  return (
    <section className="relative py-28 px-6 md:px-16 lg:px-24 bg-brand-cream min-h-screen flex items-center justify-center">
      {onBack && (
        <button 
          onClick={onBack} 
          className="absolute top-6 left-6 sm:left-12 py-2.5 px-5 bg-white/90 hover:bg-white backdrop-blur-md text-brand-moss font-sans font-bold text-xs uppercase tracking-wider rounded-full flex items-center gap-2 border border-brand-moss/10 shadow-md transition-all"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Home
        </button>
      )}
      <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] w-full max-w-2xl p-8 md:p-12 shadow-2xl relative overflow-y-auto max-h-[85vh]">
        
        {/* Step Progress Indicators */}
        <div className="flex justify-between items-center mb-8 border-b border-brand-moss/5 pb-6">
          {[1, 2, 3, 4].map(s => (
            <div key={s} className="flex items-center gap-2">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center font-heading font-bold text-xs transition-all duration-300 ${
                step === s 
                  ? 'bg-brand-moss text-white shadow-md' 
                  : step > s 
                  ? 'bg-brand-clay text-white' 
                  : 'bg-brand-moss/5 border border-brand-moss/10 text-brand-moss/40'
              }`}>
                {s}
              </div>
              <span className={`hidden sm:inline font-mono text-[9px] uppercase tracking-wider ${step === s ? 'text-brand-moss font-bold' : 'text-brand-moss/45'}`}>
                {s === 1 ? 'Personal' : s === 2 ? 'Subjects' : s === 3 ? 'Pricing' : 'Video & Review'}
              </span>
              {s < 4 && <div className="hidden sm:block w-8 h-px bg-brand-moss/10" />}
            </div>
          ))}
        </div>

        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-xs py-3 px-4 rounded-xl mb-6 font-mono">
            ⚠️ {error}
          </div>
        )}

        {!recordLoaded && !recordLoadError && (
          <div className="bg-brand-moss/5 border border-brand-moss/10 text-brand-moss text-xs py-3 px-4 rounded-xl mb-6 font-sans">
            Loading the details you saved at sign-up…
          </div>
        )}

        {recordLoadError && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs py-3 px-4 rounded-xl mb-6 font-sans flex items-center justify-between gap-3">
            <span>We could not load the details you saved at sign-up. To protect them, submitting is paused until they load.</span>
            <button
              type="button"
              onClick={() => { setRecordLoadError(false); loadPersistedRecord(); }}
              className="shrink-0 py-1.5 px-4 rounded-full bg-brand-moss text-white font-heading font-bold text-[10px] uppercase tracking-wider"
            >
              Retry
            </button>
          </div>
        )}

        {/* Step 1: Personal Info */}
        {step === 1 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Step 1 // Profile Info</span>
              <h2 className="font-heading font-bold text-2xl text-brand-moss">Tell us about yourself</h2>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">This information will be displayed publicly on your teacher profile page.</p>
            </div>

            <div className="space-y-4 font-sans text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Display Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                    placeholder="e.g. Dr. Chidi Johnson"
                  />
                </div>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Public Username</label>
                  <div className="relative flex items-center">
                    <span className="absolute left-4 font-mono text-brand-charcoal/40">@</span>
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                      className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl pl-8 pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-mono"
                      placeholder="adebayo-maths"
                    />
                  </div>
                  <span className="text-[10px] text-brand-charcoal/40 mt-1 block px-1">Your profile URL: eduvista.africa/teacher/{username || 'username'}</span>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Physical Location</label>
                <input
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  placeholder="e.g. Lagos, Nigeria"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">WhatsApp Number</label>
                  <input
                    type="tel"
                    required
                    value={whatsapp}
                    onChange={(e) => setWhatsapp(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                    placeholder="+234 800 000 0000"
                  />
                </div>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Social / Professional Profiles — at least ONE required</label>
                  <p className="text-[10px] text-brand-charcoal/50 mb-2">LinkedIn, Instagram, X, Facebook, TikTok or YouTube — any one active profile counts.</p>
                  <div className="space-y-2">
                    <input
                      type="url"
                      value={linkedin}
                      onChange={(e) => setLinkedin(e.target.value)}
                      className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                      placeholder="LinkedIn — https://linkedin.com/in/username (optional)"
                    />
                    {SOCIAL_NETWORKS.filter(n => n.key !== 'linkedin').map(n => (
                      <input
                        key={n.key}
                        type="url"
                        value={socialLinks[n.key] || ''}
                        onChange={(e) => setSocialLinks(prev => ({ ...prev, [n.key]: e.target.value }))}
                        className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                        placeholder={`${n.label} profile URL (optional)`}
                      />
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Profile Avatar</label>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 rounded-full overflow-hidden border border-brand-moss/20 shrink-0">
                    <img 
                      src={getTeacherAvatar(avatar, name || currentUser?.displayName)} 
                      alt="Avatar Preview" 
                      className="w-full h-full object-cover" 
                      onError={handleAvatarError(name || currentUser?.displayName)}
                    />
                  </div>
                  <div className="flex-1">
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => handleFileUpload(e, 'image', setAvatar)}
                      disabled={uploadingState.type === 'image'}
                      className="text-xs text-brand-charcoal/70 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-brand-moss/5 file:text-brand-moss hover:file:bg-brand-moss/10"
                    />
                    {uploadingState.type === 'image' && <span className="text-xs text-brand-clay ml-2">Uploading... {uploadingState.progress}%</span>}
                  </div>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Tutor Biography (Bio) — About You</label>
                <textarea
                  required
                  minLength={MIN_BIO_CHARS}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Describe your qualifications, teaching methodology, and tutoring experiences..."
                  className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl p-4 text-brand-charcoal focus:outline-none focus:border-brand-clay h-28 resize-none text-sm leading-relaxed"
                />
                <div className="flex items-center justify-between mt-1.5">
                  <span className="font-sans text-[11px] text-brand-charcoal/55">
                    Parents read this on your public profile. Bios under {MIN_BIO_CHARS} characters are not listed in the marketplace; the maximum is {MAX_BIO_CHARS} characters.
                  </span>
                  <span className={`font-mono text-[11px] font-bold ${isBioValid(bio) && isBioWithinMax(bio) ? 'text-emerald-700' : 'text-brand-clay'}`}>
                    {bioLength(bio)} / {MAX_BIO_CHARS}
                  </span>
                </div>
                {!isBioWithinMax(bio) && (
                  <p className="font-sans text-[11px] text-brand-clay mt-1">{bioTooLongMessage(bio)}</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Step 2: Subjects & Curricula */}
        {step === 2 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Step 2 // Mastery</span>
              <h2 className="font-heading font-bold text-2xl text-brand-moss">Select Taught Subjects & Curriculums</h2>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">Select the disciplines and academic levels you specialize in instructing.</p>
            </div>

            <div className="space-y-6 font-sans text-xs">
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">Taught Subjects</label>
                <div className="space-y-4">
                  {SUBJECT_GROUPS.map(group => (
                    <div key={group.id}>
                      <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-2">{group.label}</span>
                      <div className="flex flex-wrap gap-2">
                        {group.subjects.map(s => {
                          const active = selectedSubjects.includes(s);
                          return (
                            <button
                              key={s}
                              type="button"
                              onClick={() => toggleSubject(s)}
                              className={`py-2.5 px-4 rounded-xl border font-sans text-xs transition-all duration-300 ${
                                active
                                  ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal font-bold'
                                  : 'border-brand-moss/10 bg-white text-brand-charcoal/70 hover:border-brand-moss/20'
                              }`}
                            >
                              {active ? '✓ ' : ''}{s}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {selectedSubjects.filter(s => !availableSubjects.includes(s)).length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {selectedSubjects.filter(s => !availableSubjects.includes(s)).map(s => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => toggleSubject(s)}
                          className="py-2.5 px-4 rounded-xl border font-sans text-xs transition-all duration-300 border-brand-clay bg-brand-clay/5 text-brand-charcoal font-bold"
                        >
                          ✓ {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-3 flex gap-2 max-w-sm">
                  <input
                    type="text"
                    placeholder="Other subject (e.g. Tech Skills)"
                    value={customSubjectInput}
                    onChange={(e) => setCustomSubjectInput(e.target.value)}
                    className="flex-1 bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-3 py-2 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay"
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
                    className="py-2 px-4 bg-brand-moss hover:bg-brand-clay text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all"
                  >
                    Add
                  </button>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">Supported Curriculums</label>
                <div className="flex flex-wrap gap-2">
                  {availableCurricula.map(c => {
                    const active = selectedCurricula.includes(c);
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => toggleCurriculum(c)}
                        className={`py-2.5 px-4 rounded-xl border font-sans text-xs transition-all duration-300 ${
                          active
                            ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal font-bold'
                            : 'border-brand-moss/10 bg-white text-brand-charcoal/70 hover:border-brand-moss/20'
                        }`}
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
                      className="py-2.5 px-4 rounded-xl border font-sans text-xs transition-all duration-300 border-brand-clay bg-brand-clay/5 text-brand-charcoal font-bold"
                    >
                      ✓ {c}
                    </button>
                  ))}
                </div>
                {/* No free-text adder: curricula come from the canonical
                    list only ("Other" covers anything unlisted) — the
                    server stores canonical values and nothing else. */}
                <p className="mt-3 font-sans text-[11px] text-brand-charcoal/55">
                  Pick every school system you can teach. If yours is not listed, choose "Other".
                </p>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">Classes You Teach</label>
                <div className="flex flex-wrap gap-2">
                  {DECLARABLE_GRADE_LEVELS.map(g => {
                    const active = selectedGradeLevels.includes(g.id);
                    return (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => toggleGradeLevel(g.id)}
                        aria-pressed={active}
                        className={`min-h-[44px] py-2.5 px-4 rounded-xl border font-sans text-xs inline-flex items-center transition-all duration-300 ${
                          active
                            ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal font-bold'
                            : 'border-brand-moss/10 bg-white text-brand-charcoal/70 hover:border-brand-moss/20'
                        }`}
                      >
                        {active ? '✓ ' : ''}{g.label}
                      </button>
                    );
                  })}
                </div>
                {/* Optional, never a gate: a teacher may complete
                    onboarding without declaring. Until they do, the
                    directory's class filter reads their stages above;
                    once they declare, the declaration is what parents
                    filtering by class match — exactly, class by class. */}
                <p className="mt-3 font-sans text-[11px] text-brand-charcoal/55">
                  Optional — pick the exact classes you teach. Parents searching by a child's class find you by these; leave blank and your stages still apply.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Step 3: Rates & Availability */}
        {step === 3 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Step 3 // Logistics</span>
              <h2 className="font-heading font-bold text-2xl text-brand-moss">Rates & Availability Slots</h2>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">Set your hourly tuition fee and configure initial booking window times.</p>
            </div>

            <div className="space-y-6 font-sans text-xs">
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Lesson Delivery Modes</label>
                <p className="font-sans text-[11px] text-brand-charcoal/60 mb-3">
                  Choose how you wish to deliver lessons. If you do not choose in-person home tutoring, you will not be matched for home visits.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${lessonModes.includes('online') ? 'bg-brand-clay/5 border-brand-clay' : 'bg-white border-brand-moss/10'}`}>
                    <input
                      type="checkbox"
                      checked={lessonModes.includes('online')}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setLessonModes(prev => [...new Set([...prev, 'online'])]);
                        } else {
                          if (lessonModes.length > 1) {
                            setLessonModes(prev => prev.filter(m => m !== 'online'));
                          }
                        }
                      }}
                      className="mt-0.5 accent-brand-clay"
                    />
                    <div>
                      <span className="font-heading font-bold text-xs text-brand-moss block">💻 Online Virtual Classes</span>
                      <span className="text-[10px] text-brand-charcoal/65 block mt-0.5">Live 1-on-1 video lessons via EduVista Classroom / Zoom for students globally.</span>
                    </div>
                  </label>

                  <label className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-all ${lessonModes.includes('home') ? 'bg-brand-clay/5 border-brand-clay' : 'bg-white border-brand-moss/10'}`}>
                    <input
                      type="checkbox"
                      checked={lessonModes.includes('home')}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setLessonModes(prev => [...new Set([...prev, 'home'])]);
                        } else {
                          if (lessonModes.length > 1) {
                            setLessonModes(prev => prev.filter(m => m !== 'home'));
                          }
                        }
                      }}
                      className="mt-0.5 accent-brand-clay"
                    />
                    <div>
                      <span className="font-heading font-bold text-xs text-brand-moss block">🏡 In-Person Home Tutoring</span>
                      <span className="text-[10px] text-brand-charcoal/65 block mt-0.5">Physical visits to student residences in your local city. Requires address & guarantor clearance.</span>
                    </div>
                  </label>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Hourly Rate</label>
                <div className="relative flex items-center">
                  <select 
                    value={currency} 
                    onChange={(e) => setCurrency(e.target.value)} 
                    className="absolute left-0 bg-transparent text-brand-moss font-heading font-bold pl-3 pr-2 py-3 focus:outline-none border-r border-brand-moss/10"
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
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl pl-[5.5rem] pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-bold"
                  />
                  <span className="absolute right-4 font-sans text-2xs text-brand-charcoal/50">/ hour</span>
                </div>
                {/* The ₦ rate in USD at the platform rate — the gap
                    between a local rate and global rates, made visible
                    where the teacher sets their price. */}
                {Number(rate) > 0 && formatNgnRateInUsd(Math.round(Number(rate) * 100), fx?.usdPerNgn) && (
                  <p className="font-sans text-[11px] text-brand-charcoal/60 mt-2">
                    Your ₦ rate is {formatNgnRateInUsd(Math.round(Number(rate) * 100), fx?.usdPerNgn)} per hour at the platform rate.
                  </p>
                )}
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">International Rate (USD) — Optional</label>
                <div className="relative flex items-center">
                  <span className="absolute left-0 text-brand-moss font-heading font-bold pl-3 pr-2 py-3 border-r border-brand-moss/10">$ USD</span>
                  <input
                    type="number"
                    min="0"
                    step="0.50"
                    value={rateUsd}
                    onChange={(e) => setRateUsd(e.target.value)}
                    placeholder="e.g. 20"
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl pl-[5.5rem] pr-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm font-bold"
                  />
                  <span className="absolute right-4 font-sans text-2xs text-brand-charcoal/50">/ hour</span>
                </div>
                <p className="font-sans text-[11px] text-brand-charcoal/60 mt-2 leading-relaxed">
                  Parents outside Nigeria see and are charged this rate. You are still paid in ₦ — the rate is converted at booking at the platform rate{Number(rateUsd) > 0 && usdMinorToNgnMinor(Math.round(Number(rateUsd) * 100), fx?.usdPerNgn) ? <> (your rate above is ≈ ₦{Math.round(usdMinorToNgnMinor(Math.round(Number(rateUsd) * 100), fx?.usdPerNgn) / 100).toLocaleString('en-US')}/hr)</> : ''}. Leave it blank to charge every parent your ₦ rate.
                </p>
                <p className="font-sans text-[11px] text-brand-moss bg-brand-moss/5 border border-brand-moss/10 rounded-xl px-3 py-2 mt-2 leading-relaxed">
                  {USD_RATE_BENCHMARK_HINT}
                </p>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Years of Teaching Experience</label>
                <input
                  type="number"
                  required
                  min="0"
                  max={MAX_YEARS_EXPERIENCE}
                  step="1"
                  value={yearsExperience}
                  onChange={(e) => setYearsExperience(e.target.value)}
                  placeholder="e.g. 7"
                  className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                />
                <p className="font-sans text-[11px] text-brand-charcoal/60 mt-2">
                  Your total years of teaching experience. Our vetting team checks this against your CV during approval, and 5+ years counts toward Grade A — Elite Verified.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Timezone</label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  >
                    <option value="Africa/Lagos">West Africa Time (WAT)</option>
                    <option value="Africa/Nairobi">East Africa Time (EAT)</option>
                    <option value="Africa/Johannesburg">South Africa Standard Time (SAST)</option>
                    <option value="Europe/London">Greenwich Mean Time (GMT)</option>
                    <option value="America/New_York">Eastern Standard Time (EST)</option>
                  </select>
                </div>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Preferred Classroom Link</label>
                  <input
                    type="url"
                    value={classroomLink}
                    onChange={(e) => setClassroomLink(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                    placeholder="https://zoom.us/j/..."
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Recording Tool Preference</label>
                  <input
                    type="text"
                    value={recordingTool}
                    onChange={(e) => setRecordingTool(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                    placeholder="e.g. Recordly.site, Zoom Cloud"
                  />
                </div>
              </div>

              {/* Payout bank account (Build 4): optional here — payouts
                  stay paused until a verified account is on file, here
                  or later from the dashboard's Payout Settings. */}
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Payout Bank Account <span className="font-sans normal-case tracking-normal text-brand-charcoal/50">(optional — or add it later from your dashboard)</span></label>
                <p className="font-sans text-[11px] text-brand-charcoal/60 mb-3">
                  The bank account your lesson payouts are sent to. We confirm the account name with your bank before saving it.
                </p>
                <BankAccountForm
                  mode="collect"
                  getAuthHeaders={getAuthHeaders}
                  savedAccount={persistedRecord?.bankAccount || null}
                  onStateChange={setBankFormState}
                />
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">Weekly Booking Hours Calendar</label>
                <p className="font-sans text-[11px] text-brand-charcoal/60 mb-4">
                  Select the hours you are available to teach for each day of the week.
                </p>
                <div className="space-y-4 max-h-[350px] overflow-y-auto pr-2 border border-brand-moss/10 rounded-2xl p-4 bg-brand-cream/10">
                  {daysOfWeek.map(day => {
                    const selectedHours = availability[day] || [];
                    return (
                      <div key={day} className="border-b border-brand-moss/5 pb-3 last:border-b-0 last:pb-0">
                        <span className="font-heading font-bold text-xs text-brand-moss block mb-2">{day}</span>
                        <div className="flex flex-wrap gap-1.5">
                          {hourlySlots.map(hour => {
                            const isSelected = selectedHours.includes(hour);
                            return (
                              <button
                                key={hour}
                                type="button"
                                onClick={() => toggleSlot(day, hour)}
                                className={`py-1.5 px-3 rounded-lg border text-[10px] font-mono tracking-tight transition-all duration-200 hover:scale-[1.02] active:scale-[0.98] ${
                                  isSelected
                                    ? 'bg-brand-clay text-white border-brand-clay font-bold shadow-sm'
                                    : 'bg-white border-brand-moss/10 text-brand-charcoal/70 hover:border-brand-moss/30'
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
            </div>
          </div>
        )}

        {/* Step 4: Video Upload & Final Review */}
        {step === 4 && (
          <div className="space-y-6 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Step 4 // Certification</span>
              <h2 className="font-heading font-bold text-2xl text-brand-moss">Video Intro & Verification Review</h2>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">Provide your intro video (about 1 minute, to the standard below) and vetting credentials to complete your application.</p>
            </div>

            <div className="space-y-4 font-sans text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Government ID (NIN/Passport)</label>
                  <div className="relative border border-dashed border-brand-moss/30 rounded-xl p-3 text-center bg-brand-cream/10">
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      onChange={(e) => handleFileUpload(e, 'raw', setGovIdUrl)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                    <div className="text-xs text-brand-moss font-bold">
                      {govIdUrl ? 'ID Uploaded ✓' : (uploadingState.type === 'raw' ? `Uploading ${uploadingState.progress}%` : 'Upload ID Document')}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">CV / Resume</label>
                  <div className="relative border border-dashed border-brand-moss/30 rounded-xl p-3 text-center bg-brand-cream/10">
                    <input
                      type="file"
                      accept=".pdf,image/*"
                      onChange={(e) => handleFileUpload(e, 'raw', setCvUrl)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                    <div className="text-xs text-brand-moss font-bold">
                      {cvUrl ? 'CV Uploaded ✓' : (uploadingState.type === 'raw' ? `Uploading ${uploadingState.progress}%` : 'Upload Resume')}
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">University Degree / Qualifications</label>
                <div className="relative border border-dashed border-brand-moss/30 rounded-xl p-3 text-center bg-brand-cream/10">
                  <input
                    type="file"
                    accept=".pdf,image/*"
                    onChange={(e) => handleFileUpload(e, 'raw', setDegreeUrl)}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                  />
                  <div className="text-xs text-brand-moss font-bold">
                    {degreeUrl ? 'Qualifications Uploaded ✓' : (uploadingState.type === 'raw' ? `Uploading ${uploadingState.progress}%` : 'Upload Credentials')}
                  </div>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Video Introduction (Upload or URL)</label>
                <div className="mb-3 rounded-xl bg-brand-cream/50 border border-brand-moss/10 px-4 py-3 text-[11px] text-brand-charcoal/75">
                  <strong className="text-brand-moss">The EduVistar video standard:</strong>
                  <ul className="list-disc pl-4 mt-1 space-y-0.5">
                    {VIDEO_STANDARD.checklist.map((item, i) => <li key={i}>{item}</li>)}
                  </ul>
                  <div className="mt-2 pt-2 border-t border-brand-moss/10">
                    <IntroVideoScript />
                  </div>
                  <div className="mt-2 pt-2 border-t border-brand-moss/10 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span>No video yet? Recordly is a free screen recorder that runs in your browser — record your intro with it, then upload the file below.</span>
                    <a
                      href="https://recordly.site"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[44px] font-bold text-brand-clay underline decoration-brand-clay/40 underline-offset-2"
                    >
                      Open Recordly <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <span className="block mt-1">File uploads are length-checked automatically (45–75 seconds). Photo standard: {PHOTO_STANDARD.checklist.join(' ')}</span>
                </div>
                <div className="space-y-3">
                  {/* Cloudinary File Upload Box */}
                  <div className="border border-dashed border-brand-moss/30 hover:border-brand-clay/50 rounded-2xl p-5 bg-brand-cream/10 transition-colors text-center relative">
                    <input
                      type="file"
                      accept="video/*"
                      onChange={(e) => handleFileUpload(e, 'video', setVideoUrl)}
                      disabled={uploadingState.type === 'video'}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    />
                    <div className="flex flex-col items-center justify-center gap-2">
                      <Video className="w-8 h-8 text-brand-clay" />
                      <span className="font-heading font-bold text-xs text-brand-moss">
                        {uploadingState.type === 'video' ? `Uploading to Cloudinary: ${uploadingState.progress}%` : "Drag & Drop or Click to Upload Intro Video"}
                      </span>
                      <span className="font-sans text-[10px] text-brand-charcoal/50">MP4, WebM up to 50MB</span>
                    </div>
                    
                    {/* Progress Bar */}
                    {uploadingState.type === 'video' && (
                      <div className="w-full bg-brand-moss/10 rounded-full h-1.5 mt-3 overflow-hidden">
                        <div className="bg-brand-clay h-1.5 rounded-full transition-all duration-300" style={{ width: `${uploadingState.progress}%` }} />
                      </div>
                    )}
                  </div>

                  <label className="flex items-start gap-2 text-[11px] text-brand-charcoal/75 cursor-pointer">
                    <input type="checkbox" checked={videoStandardDeclared} onChange={(e) => setVideoStandardDeclared(e.target.checked)} className="mt-0.5" />
                    <span>I confirm my intro video follows the standard above: 1 minute — I introduce myself, then teach — camera steady with no shake, clean background, good light and clear audio.</span>
                  </label>

                  {/* Manual URL input fallback */}
                  <div className="relative flex items-center">
                    <span className="font-sans font-bold text-[10px] uppercase text-brand-charcoal/40 bg-brand-cream/30 border border-brand-moss/10 px-3 py-3 rounded-l-xl border-r-0">URL</span>
                    <input
                      type="url"
                      placeholder="Or paste video URL (e.g. YouTube, Cloudinary, etc.)"
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      aria-invalid={videoUrlInvalid}
                      className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-r-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                    />
                  </div>
                  {videoUrlInvalid && (
                    <p role="alert" className="text-xs font-sans text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 leading-relaxed">
                      {videoUrlVerdict.error}
                    </p>
                  )}
                </div>
              </div>

              {/* Review summary cards */}
              <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-2xl p-5 space-y-3 text-brand-moss leading-relaxed">
                <div className="flex items-center gap-2 border-b border-brand-moss/5 pb-2">
                  <ShieldCheck className="w-5 h-5 text-brand-clay" />
                  <span className="font-heading font-bold text-sm">Application Summary Review</span>
                </div>
                <div className="text-[11px] grid grid-cols-2 gap-y-2 gap-x-4">
                  <div>Tutor Name: <b>{name}</b></div>
                  <div>Hourly rate: <b>₦{rate}/hr</b></div>
                  <div>International rate: <b>{Number(rateUsd) > 0 ? `$${Number(rateUsd).toLocaleString('en-US')}/hr` : 'Not set — ₦ rate applies to everyone'}</b></div>
                  <div>Subjects count: <b>{selectedSubjects.length} selected</b></div>
                  <div>Curriculums: <b>{selectedCurricula.length} selected</b></div>
                  <div className="col-span-2">Government ID: <b className="truncate block max-w-xs">{govIdUrl ? 'Uploaded' : 'Missing'}</b></div>
                  <div className="col-span-2">University Degree: <b className="truncate block max-w-xs">{degreeUrl ? 'Uploaded' : 'Missing'}</b></div>
                  <div className="col-span-2">CV / Resume: <b className="truncate block max-w-xs">{cvUrl ? 'Uploaded' : 'Missing'}</b></div>
                </div>
              </div>

              {/* Legal Terms Checkbox */}
              <div className="flex items-start gap-3 bg-brand-cream/10 border border-brand-moss/10 rounded-2xl p-4 mt-4 font-sans text-xs">
                <input
                  type="checkbox"
                  id="agreeToTerms"
                  checked={agreedToTerms}
                  onChange={(e) => setAgreedToTerms(e.target.checked)}
                  className="mt-0.5 cursor-pointer accent-brand-clay w-4 h-4 shrink-0"
                />
                <label htmlFor="agreeToTerms" className="cursor-pointer text-brand-charcoal/80 select-none">
                  I agree to the{" "}
                  <button 
                    type="button"
                    onClick={() => setIsAgreementOpen(true)}
                    className="text-brand-clay font-bold underline hover:text-brand-moss transition-colors"
                  >
                    Tutor Independent Contractor Agreement
                  </button>
                  , including the 15% platform service commission fee on earnings and missed scheduled class penalties.
                </label>
              </div>

            </div>
          </div>
        )}

        {/* Footer Navigation Buttons */}
        <div className="flex gap-4 mt-8 pt-6 border-t border-brand-moss/5">
          {step > 1 && (
            <button
              onClick={handlePrev}
              type="button"
              className="py-3 px-6 rounded-full border border-brand-moss/10 text-brand-moss hover:bg-brand-moss/5 font-sans font-bold text-xs uppercase tracking-wider flex items-center gap-2 transition-all"
            >
              <ArrowLeft className="w-4 h-4" /> Back
            </button>
          )}

          {step < 4 ? (
            <button
              onClick={handleNext}
              type="button"
              className="flex-1 py-3 px-6 rounded-full bg-brand-moss hover:bg-brand-moss/95 text-white font-sans font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-md transition-all"
            >
              Next Step <ArrowRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={handleSubmit}
              disabled={loading || !recordLoaded || !videoUrl || videoUrlInvalid || !govIdUrl || !degreeUrl || !cvUrl || !agreedToTerms}
              className="flex-1 py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/95 text-white font-sans font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-brand-clay/10 transition-all disabled:opacity-40"
            >
              {loading ? 'Submitting Application...' : 'Submit Teacher Application'} <CheckCircle className="w-4 h-4" />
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
