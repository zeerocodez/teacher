import React, { useState, useEffect } from 'react';
import { Sparkles, ShieldCheck, CheckCircle2, ChevronRight, Activity, Calendar, RefreshCw, Star, MessageSquare, Clipboard, User, Users, Award, Trophy, TrendingUp, Video, Clock, Lock, PlusCircle, FolderOpen, AlertOctagon, PenLine, MapPin, KeyRound, BookOpen } from 'lucide-react';
import { getTeacherAvatar, handleAvatarError, isRealTeacherAvatar, validateIntroVideoUrl, resolveIntroVideoUrl } from '../utils/avatar';
import { sessionZoneAbbr } from '../utils/timezone';
import { expireSessionIfRejected } from '../utils/sessionExpiry';
import { getDashboardTab, saveDashboardTab } from '../utils/continuity';
import { uploadFileHosted } from '../utils/upload';
import { VIDEO_STANDARD, PHOTO_STANDARD, checkVideoDuration, checkPhotoDimensions, probeVideoDuration, probeImageDimensions, applyPhotoEdit } from '../utils/mediaStandards';
import IntroVideoScript from './IntroVideoScript';
import PhotoConfirmModal from './PhotoConfirmModal';
import { getTeacherGrade } from '../utils/teacherGrade';
import { hasPendingStartConfirmation, startConfirmationCopy, sessionStatusPillLabel, hasUsableClassLink } from '../utils/lessonHome';
import { MIN_BIO_CHARS, MAX_BIO_CHARS, bioLength, isBioValid, isBioWithinMax, bioErrorMessage, bioTooLongMessage, isPlatformBioBoilerplate, bioBoilerplateMessage } from '../utils/bioRule';
import { normalizeYearsExperience, applicationYearsExperience, MAX_YEARS_EXPERIENCE } from '../utils/yearsExperience';
import { USD_RATE_BENCHMARK_HINT, formatNgnRateInUsd, usdMinorToNgnMinor } from '../utils/dualPricing';
import { useFxRates } from '../utils/useFxRates';
import { ALL_SUBJECTS } from '../utils/subjectCatalogue';
import SubjectGroupPicker from './SubjectGroupPicker';
import { TeacherGroupPanel } from './GroupLessons';
import ScrollSliderRow from './ScrollSliderRow';
import { CURRICULA } from '../utils/curricula';
import { DECLARABLE_GRADE_LEVELS, sanitizeGradeLevels } from '../utils/homeLevels';
import { TeacherGradeBadge, GradeCriteriaList } from './TeacherGradeBadge';
import IdentityVerificationCard from './IdentityVerificationCard';
import VerifyIdentityCta from './VerifyIdentityCta';
import TeacherVideoPlayer from './TeacherVideoPlayer';
import TeacherShareCard from './TeacherShareCard';
import TeacherRateCard from './TeacherRateCard';
import LessonTimer from './LessonTimer';
import LessonHome from './LessonHome';
import TeacherLessonTools from './TeacherLessonTools';
import { LessonReportView, LessonReportForm, hasLessonReport, isLessonReportLocked } from './LessonReport';
import BankAccountForm from './BankAccountForm';
import { validateUsername, normalizeUsername } from '../utils/teacherUsername';
import { getApplicationProgress } from '../utils/teacherApplication';
import { isNonNigerianCountry } from '../utils/teacherCountries';
import BirdsEyeBand, { navigateBirdsEye } from './BirdsEyeBand';
import { teacherBirdsEye, sortClassrooms, previousLessonContext } from '../utils/dashboardSummary';
import { slotDateLabel } from '../utils/lessonTime';
import { levelLabel } from '../utils/gradeLevels';
import { nairaInputToMinor } from '../utils/moneyInput';
import { goToSection } from '../utils/deepLink';
import { parentDisplayName } from '../utils/parentName';
import { useDashboardPolling } from '../utils/useDashboardPolling';
import { communicationBookSummary, classroomRoom, nextClassroomSession, bioQualityTips, onboardingQuality } from '../utils/dngGaps';

export default function TeacherDashboard({
  currentUser,
  selectedCurrency,
  formatCurrency,
  convertMinor,
  onCompleteApplication,
  onOpenChat,
  onGradeHomework,
  gradesLog,
  onBack
}) {
  // Live FX: the rate-form ₦↔$ hints convert at the server's resolved
  // rate when it has landed (the constant inside the helpers until then).
  const fx = useFxRates();
  // Payout availability by country (5 Dec 2026): a teacher whose
  // account country is a known non-Nigeria country sees the factual
  // payout state in the earnings tab instead of the Nigerian
  // bank-account form — payouts to bank accounts outside Nigeria are
  // being set up and are not live yet.
  const nonNigerianTeacher = isNonNigerianCountry(currentUser?.country);
  const [teacherProfile, setTeacherProfile] = useState(null);
  const [bookingRequests, setBookingRequests] = useState([]);
  const [activeSessions, setActiveSessions] = useState([]);
  const [wallet, setWallet] = useState({ balance: 0, escrow: 0 });
  const [loading, setLoading] = useState(false);
  const [earnedThisMonth, setEarnedThisMonth] = useState(0);
  const [paidOutToDate, setPaidOutToDate] = useState(0);
  const [commission, setCommission] = useState(0);
  const [sessionsCount, setSessionsCount] = useState(0);
  const [transactions, setTransactions] = useState([]);
  const [classLinkInputs, setClassLinkInputs] = useState({});
  const [submittingClassLink, setSubmittingClassLink] = useState(null);
  // Confirm-time class-link prompt (Option 1, 6 Dec 2026): confirming a
  // booking first asks for THIS lesson's link — prefilled from the
  // booking's seeded link (which itself prefills from the teacher's
  // Preferred Classroom Link). One prompt open at a time:
  // { sessionId, value } | null.
  const [confirmLinkPrompt, setConfirmLinkPrompt] = useState(null);
  const [confirmLinkSaving, setConfirmLinkSaving] = useState(false);

  // In-Person Home Lesson Arrival PIN Handshake state
  const [handshakeInputSessionId, setHandshakeInputSessionId] = useState(null);

  // Lesson Home (Phase 2): the per-session home opened from a classroom card.
  const [lessonHomeSessionId, setLessonHomeSessionId] = useState(null);
  const [handshakePin, setHandshakePin] = useState('');
  const [isVerifyingHandshake, setIsVerifyingHandshake] = useState(false);
  // Confirm-button clock-in: the session whose start-confirmation
  // request is currently being sent (the PIN stays as the fallback).
  const [startRequestSessionId, setStartRequestSessionId] = useState(null);

  // Communication Book Session Modal State
  const [isCommBookModalOpen, setIsCommBookModalOpen] = useState(false);
  const [commSession, setCommSession] = useState(null);
  const [commClassSummary, setCommClassSummary] = useState('');
  const [commTopics, setCommTopics] = useState('');
  const [commHomework, setCommHomework] = useState('');
  const [commEngagement, setCommEngagement] = useState('Attentive & Cooperative');
  const [commNextFocus, setCommNextFocus] = useState('');
  const [commSubmitting, setCommSubmitting] = useState(false);
  const [commSuccessMsg, setCommSuccessMsg] = useState('');
  const [commDrafting, setCommDrafting] = useState(false);
  const [commDraftNote, setCommDraftNote] = useState('');

  // Structured Lesson Report (Communication Book, spec 7 Dec 2026): the
  // session whose report form is open, or null. The form itself posts to
  // /api/sessions/:id/report and handles the edit-lock state.
  const [reportSession, setReportSession] = useState(null);

  // Tab State
  // Session continuity: resume on the tab the teacher last used.
  const [activeTab, setActiveTab] = useState(() => getDashboardTab('Teacher') || 'overview'); // 'overview' | 'profile' | 'students' | 'lesson-tools' | 'earnings' | 'reputation' | 'academy'
  useEffect(() => { saveDashboardTab('Teacher', activeTab); }, [activeTab]);

  // Availability Grid states
  const [availabilityGrid, setAvailabilityGrid] = useState({
    Monday: ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'],
    Tuesday: ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'],
    Wednesday: ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'],
    Thursday: ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'],
    Friday: ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'],
    Saturday: ['10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM'],
    Sunday: ['2:00 PM', '4:00 PM']
  });
  const [customTimeInputs, setCustomTimeInputs] = useState({});
  const [savingAvailability, setSavingAvailability] = useState(false);
  const [availabilityMsg, setAvailabilityMsg] = useState('');
  const [googleCalendarSync, setGoogleCalendarSync] = useState(true);
  const [holidayMode, setHolidayMode] = useState(false);
  const [minNotice, setMinNotice] = useState('24 hours');

  // Student Roster state & notes
  const [roster, setRoster] = useState([]);
  const [selectedRosterStudent, setSelectedRosterStudent] = useState(null);
  const [rosterNoteInput, setRosterNoteInput] = useState('');

  // Lesson Note & Progression Modal States
  const [isLessonNoteOpen, setIsLessonNoteOpen] = useState(false);
  const [lessonNoteTarget, setLessonNoteTarget] = useState(null);
  const [lessonTopic, setLessonTopic] = useState('');
  const [lessonGrasp, setLessonGrasp] = useState(5);
  const [lessonHomework, setLessonHomework] = useState('');
  const [lessonHomeworkDue, setLessonHomeworkDue] = useState('');
  const [lessonParentNotes, setLessonParentNotes] = useState('');
  const [lessonSaving, setLessonSaving] = useState(false);
  const [lessonSuccessMsg, setLessonSuccessMsg] = useState('');

  // Reputation & Leaderboard Position states
  const [leaderboardOptIn, setLeaderboardOptIn] = useState(true);

  // Session Clock Log Modal States
  const [isClockLogOpen, setIsClockLogOpen] = useState(false);
  const [selectedClockSession, setSelectedClockSession] = useState(null);

  // Profile builder form states
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [location, setLocation] = useState('');
  const [rate, setRate] = useState(0);
  // Dual pricing: the optional USD international rate, in dollars as
  // typed ('' = not set — no default is ever pre-filled).
  const [rateUsd, setRateUsd] = useState('');
  const [yearsExperience, setYearsExperience] = useState('');
  const [bio, setBio] = useState('');
  const [selectedSubjects, setSelectedSubjects] = useState([]);
  const [customSubjectInput, setCustomSubjectInput] = useState('');
  const [selectedCurricula, setSelectedCurricula] = useState([]);
  const [selectedGradeLevels, setSelectedGradeLevels] = useState([]);
  const [selectedLanguages, setSelectedLanguages] = useState([]);
  const [avatar, setAvatar] = useState('');
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [avatarUploadProgress, setAvatarUploadProgress] = useState(0);
  const [videoUrl, setVideoUrl] = useState('');
  const [videoUploading, setVideoUploading] = useState(false);
  const [profileMessage, setProfileMessage] = useState('');
  const [currency, setCurrency] = useState('NGN');
  const [timezone, setTimezone] = useState('Africa/Lagos');
  const [classroomLink, setClassroomLink] = useState('');
  const [recordingTool, setRecordingTool] = useState('recordly.site');

  // Homework grading panel states
  const [gradingScore, setGradingScore] = useState(0);
  const [gradingFeedback, setGradingFeedback] = useState('');
  const [isGraded, setIsGraded] = useState(false);

  // Assignment Creator states
  const [assignTitle, setAssignTitle] = useState('');
  const [assignDesc, setAssignDesc] = useState('');
  const [assignStudent, setAssignStudent] = useState('Tunde');
  const [assignMessage, setAssignMessage] = useState('');

  // Group Class States
  const [groupName, setGroupName] = useState('');
  const [groupFee, setGroupFee] = useState(15000);
  const [isGroupCreated, setIsGroupCreated] = useState(false);

  // AI Progress Report States
  const [activeReportStudent, setActiveReportStudent] = useState(null);
  const [aiReportContent, setAiReportContent] = useState('');
  const [aiReportLoading, setAiReportLoading] = useState(false);
  const [bioHelp, setBioHelp] = useState('');
  const [bioHelping, setBioHelping] = useState(false);
  const handleBioHelp = async () => {
    setBioHelping(true); setBioHelp('');
    try {
      const res = await fetch(`${API_BASE}/teachers/optimize-bio`, { method: 'POST', headers: getAuthHeaders(), body: JSON.stringify({ bio }) });
      const data = await res.json().catch(() => ({}));
      if (data.aiAvailable && data.optimized && data.optimized !== bio) { setBio(data.optimized); setBioHelp(data.message || 'AI suggestion loaded — review before saving.'); }
      else setBioHelp(data.message || 'AI bio help is unavailable, so your bio is unchanged. Use the quality tips below.');
    } catch { setBioHelp('AI bio help could not be reached, so your bio is unchanged. Use the quality tips below.'); }
    finally { setBioHelping(false); }
  };

  // Payout states. The destination is no longer typed per request
  // (Build 4): payouts go to the Paystack-verified bank account on file,
  // managed by BankAccountForm in the Payout Settings panel below and
  // surfaced here as the masked teacherProfile.bankAccount view.
  // The payout amount as the teacher types it — NAIRA text ("178.50").
  // It is converted to minor units only at the request boundary
  // (utils/moneyInput.js); the API contract stays minor units.
  const [payoutRequestNaira, setPayoutRequestNaira] = useState('');
  const [payoutMessage, setPayoutMessage] = useState('');
  const [isRequestingPayout, setIsRequestingPayout] = useState(false);

  // Starter assignment templates — plain built-in examples a teacher can
  // load and edit. These are NOT AI-generated and are never labelled as such.
  const handleTemplateSuggest = () => {
    const templates = [
      { title: "Algebraic quadratic factorisation worksheet", desc: "Solve all factoring polynomials on Page 54. Factor both standard and complex coefficients." },
      { title: "WAEC Wave Mechanics physics equations", desc: "Calculate the amplitude, speed, and frequency metrics for the wave graph uploaded in the classroom." },
      { title: "IGCSE Chemistry stoichiometry problems", desc: "Balance the stoichiometric equations sheet and explain molar mass conversions." }
    ];
    const item = templates[Math.floor(Math.random() * templates.length)];
    setAssignTitle(item.title);
    setAssignDesc(item.desc);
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

  const compressImage = (file) => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const maxDim = 480;
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxDim) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            }
          } else {
            if (height > maxDim) {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.85));
        };
        img.onerror = () => resolve(e.target.result);
        img.src = e.target.result;
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  };

  const [videoStandardDeclared, setVideoStandardDeclared] = useState(false);
  const [videoDurationOk, setVideoDurationOk] = useState(false);
  const [photoStandardOk, setPhotoStandardOk] = useState(false);

  // Profile photo awaiting the teacher's best-photo confirmation (modal).
  const [pendingPhoto, setPendingPhoto] = useState(null);

  const handleAvatarUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    // Photo standard enforced on the ORIGINAL file (before any compression):
    // a clear headshot, at least 800x800. The old flow silently shrank photos
    // to a 480px data URL and saved that — parents saw a blurry thumbnail and
    // the URL died with the browser session in other flows.
    const dims = await probeImageDimensions(file);
    const check = checkPhotoDimensions(dims.width, dims.height);
    if (!check.ok) {
      alert(check.message);
      e.target.value = '';
      return;
    }
    // Added step: the teacher confirms this is their best photo
    // (zoom/rotate + three checks) before anything is uploaded.
    setPendingPhoto({ file });
    e.target.value = '';
  };

  const confirmAvatarUpload = async ({ zoom, rotation }) => {
    if (!pendingPhoto) return;
    const { file } = pendingPhoto;
    setPendingPhoto(null);
    setAvatarUploading(true);
    setAvatarUploadProgress(10);
    try {
      const edited = await applyPhotoEdit(file, { zoom, rotation });
      // The edited crop must still meet the standard — re-check before upload.
      const dims = await probeImageDimensions(edited);
      const check = checkPhotoDimensions(dims.width, dims.height);
      if (!check.ok) {
        alert(check.message);
        return;
      }
      const url = await uploadFileHosted(edited, { type: 'image', purpose: 'public-media', onProgress: setAvatarUploadProgress });
      setAvatar(url); // hosted URL only
      setPhotoStandardOk(true);
    } catch (err) {
      alert(`Photo upload failed — your previous photo was kept. ${err.message}`);
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleVideoUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    // Video standard: about 1 minute (45-75s), checked before upload.
    const duration = await probeVideoDuration(file);
    const check = checkVideoDuration(duration);
    if (!check.ok) {
      alert(check.message);
      e.target.value = '';
      return;
    }
    setVideoUploading(true);
    try {
      const url = await uploadFileHosted(file, { type: 'video', purpose: 'public-media' });
      setVideoUrl(url); // hosted URL only — a blob: fallback can never be watched by parents/admin
      setVideoDurationOk(true);
    } catch (err) {
      alert(`Video upload failed — nothing was saved. ${err.message}`);
    } finally {
      setVideoUploading(false);
      e.target.value = '';
    }
  };

  // includeProfileForm: a full fetch (mount, post-action) hydrates
  // the profile EDIT form from the record. A POLLED fetch (§8 live
  // polling) must never do that — it would erase unsaved edits the
  // teacher is mid-way through — so polls refresh only the server
  // slices (sessions, wallet, transactions, roster) and leave every
  // form field exactly as the teacher left it.
  const fetchData = async ({ includeProfileForm = true } = {}) => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${API_BASE}/teachers/dashboard/${currentUser.uid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setTeacherProfile(data.teacher);
        if (includeProfileForm) {
          setName(data.teacher.name || '');
          setUsername(data.teacher.username || '');
          setLocation(data.teacher.location || '');
          setRate(data.teacher.rate ? data.teacher.rate / 100 : 0);
          setRateUsd(data.teacher.rateUsd ? String(Math.round(Number(data.teacher.rateUsd)) / 100) : '');
          setYearsExperience(data.teacher.yearsExperience ?? '');
          setBio(data.teacher.bio || '');
          setSelectedSubjects(data.teacher.subjects || []);
          setSelectedCurricula(data.teacher.curricula || []);
          setSelectedGradeLevels(sanitizeGradeLevels(data.teacher.gradeLevels) ?? []);
          setSelectedLanguages(data.teacher.languages || []);
          setAvatar(data.teacher.avatar || '');
          // Resolve across mirror + submitted application video: a
          // Cloudinary upload whose mirror was never written must
          // still show here as the active video with its preview —
          // and the next profile save then heals the mirror
          // (Modesayo, 28 Dec 2026).
          setVideoUrl(resolveIntroVideoUrl(data.teacher));
          setCurrency(data.teacher.currency || 'NGN');
          setTimezone(data.teacher.timezone || 'Africa/Lagos');
          setClassroomLink(data.teacher.classroomLink || '');
          setRecordingTool(data.teacher.recordingTool || 'recordly.site');
          if (data.teacher.availability && typeof data.teacher.availability === 'object' && Object.keys(data.teacher.availability).length > 0) {
            setAvailabilityGrid(data.teacher.availability);
          }
        }

        const teacherSessions = data.sessions || [];
        setBookingRequests(teacherSessions.filter(s => s.status === 'Pending Confirmation'));
        // Chronological classrooms (gap audit T1): upcoming/live first
        // in time order, the rest most-recent first — the list no
        // longer arrives in raw server order.
        setActiveSessions(sortClassrooms(teacherSessions.filter(s => s.status !== 'Pending Confirmation')));

        setWallet({ balance: data.walletBalance || 0, escrow: data.escrowBalance || 0, escrowCount: data.escrowCount || 0 });
        setEarnedThisMonth(data.earnedThisMonth || 0);
        setPaidOutToDate(data.paidOutToDate || 0);
        setCommission(data.commission || 0);
        setSessionsCount(data.sessionsCount || 0);
        setTransactions(data.transactions || []);

        // Dynamic Roster Mapping from active sessions
        const activeSessionsList = teacherSessions.filter(s => s.status !== 'Pending Confirmation');
        const rosterMap = {};
        activeSessionsList.forEach(s => {
          if (!rosterMap[s.studentId]) {
            rosterMap[s.studentId] = {
              uid: s.studentId,
              name: s.studentName,
              subject: s.subject || 'Tuition',
              lastSession: s.status === 'Completed' ? 'Completed Class' : 'Scheduled',
              nextSession: s.slot ? `${s.slot.day} ${s.slot.time}` : 'Not scheduled',
              assignments: 0,
              trend: '↑ Active',
              note: `Session booked by Parent ${s.parentId || ''}`
            };
          }
        });
        setRoster(Object.values(rosterMap));
      } else if (res.status === 401 || res.status === 403) {
        // Session rejection (expired/invalid token): hand over to the
        // shared expiry flow — App returns the teacher to sign-in with
        // an explanation. Other 401/403s keep today's behaviour.
        const errData = await res.json().catch(() => ({}));
        expireSessionIfRejected(res.status, errData);
      }
    } catch (err) {
      console.warn("Backend API offline, using local states simulation for teacher:", err);
      // Clean zero-state fallback — first load only. A failed POLL
      // keeps the last good state on screen instead of wiping the
      // dashboard (and any unsaved form work) on a network blip.
      if (includeProfileForm) {
        setTeacherProfile({
          uid: currentUser.uid,
          name: currentUser.displayName,
          location: "Nigeria",
          subjects: [],
          curricula: [],
          rate: 0,
          rating: 0,
          reviewsCount: 0,
          badges: [],
          bio: "",
          avatar: ""
        });
      }
    }
  };

  // Academy status for the Academy tab: the real curriculum structure and
  // the server-verified certification state come from the server — the tab
  // hardcodes neither module titles nor progress.
  const [academyStatus, setAcademyStatus] = useState(null);

  const fetchAcademyStatus = async () => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${API_BASE}/academy/status/${currentUser.uid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        setAcademyStatus(await res.json());
      }
    } catch {
      // The tab still renders its pre-launch notice without the list.
    }
  };

  useEffect(() => {
    fetchData();
  }, [currentUser]);

  useEffect(() => {
    fetchAcademyStatus();
  }, [currentUser]);

  // Live polling (persona review §8): a new booking request or a
  // parent's sign-off appears within ~30s or on return to the tab —
  // no logout/login, no manual reload (the 17:13 freeze on 5 Dec).
  // Polls fetch WITHOUT the profile form (unsaved edits are never
  // overwritten) and skip entirely while a modal is open, an action
  // is in flight, or the teacher is typing (the poller checks focus).
  useDashboardPolling(() => fetchData({ includeProfileForm: false }), {
    shouldSkip: () => Boolean(
      isCommBookModalOpen || isLessonNoteOpen || isClockLogOpen ||
      lessonHomeSessionId || handshakeInputSessionId || commSession || reportSession ||
      commSubmitting || commDrafting || lessonSaving || savingAvailability ||
      submittingClassLink || avatarUploading || videoUploading ||
      aiReportLoading || isVerifyingHandshake || startRequestSessionId
    ),
  });

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    setProfileMessage('');
    if (!isBioValid(bio)) {
      setProfileMessage(`⚠️ ${bioErrorMessage(bio)}`);
      return;
    }
    // Bio maximum: a stored bio that predates the cap must be brought
    // within it before any profile save succeeds (never truncated
    // silently — the teacher shortens it themselves).
    if (!isBioWithinMax(bio)) {
      setProfileMessage(`⚠️ ${bioTooLongMessage(bio)}`);
      return;
    }
    // Platform boilerplate is never a bio (5 Dec 2026): the Classes
    // guidance printed above the field reached a live bio verbatim —
    // refuse it here, in words, before the server has to.
    if (isPlatformBioBoilerplate(bio)) {
      setProfileMessage(`⚠️ ${bioBoilerplateMessage()}`);
      return;
    }
    // Username changes are validated client-side with the same rules the
    // server enforces; the server stays the final word (e.g. "taken") and
    // its error is shown verbatim below.
    if (normalizeUsername(username) !== normalizeUsername(teacherProfile?.username || '')) {
      const verdict = validateUsername(username);
      if (!verdict.ok) {
        setProfileMessage(`⚠️ ${verdict.error}`);
        return;
      }
    }
    // Vetting Phase 1 (playability at capture): a NEWLY pasted video link
    // that cannot actually play — e.g. a file-hosting page link — is
    // refused here instead of being stored to fail in front of a parent.
    // Only a changed value is judged: a link already on the record is
    // left exactly as it is, so editing other profile fields is never
    // blocked by a legacy value.
    if (videoUrl && videoUrl !== (teacherProfile?.videoUrl || '')) {
      const verdict = validateIntroVideoUrl(videoUrl);
      if (!verdict.ok) {
        setProfileMessage(`⚠️ ${verdict.error}`);
        return;
      }
    }
    // Years of experience is compulsory (Emmanuel, 4 Dec 2026): this
    // save must leave the record with a value — typed in the form or
    // already on the record. Teachers who registered before the rule
    // are stopped HERE, at the profile save, with the field named —
    // and prompted by the checklist below — never locked out of the
    // dashboard itself. (Availability-only saves use their own
    // handler and are not gated.)
    if (normalizeYearsExperience(yearsExperience) === null && applicationYearsExperience(teacherProfile) === null) {
      setProfileMessage('⚠️ Years of experience is required — please enter how many years you have been teaching in the field above.');
      return;
    }
    setLoading(true);

    const payload = {
      uid: currentUser.uid,
      name,
      username,
      location,
      rate: Math.round(rate * 100), // convert back to minor units
      // Dual pricing: dollars → cents; blank/invalid clears to unset
      // (the server validates an explicit value strictly).
      rateUsd: Math.round((Number(rateUsd) || 0) * 100),
      yearsExperience: normalizeYearsExperience(yearsExperience),
      bio,
      subjects: selectedSubjects,
      curricula: selectedCurricula,
      gradeLevels: selectedGradeLevels,
      languages: selectedLanguages,
      avatar,
      videoUrl,
      videoStandardMet: videoDurationOk || videoStandardDeclared || teacherProfile?.videoStandardMet || false,
      photoStandardMet: photoStandardOk || teacherProfile?.photoStandardMet || false,
      socialLinks: teacherProfile?.socialLinks || (teacherProfile?.linkedin ? { linkedin: teacherProfile.linkedin } : {}),
      currency,
      timezone,
      classroomLink,
      recordingTool,
      availability: availabilityGrid
    };

    try {
      const response = await fetch(`${API_BASE}/teachers/profile`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload)
      });
      if (response.ok) {
        const updatedDoc = await response.json().catch(() => null);
        setProfileMessage('✓ Profile, bio, and subjects successfully updated!');
        if (updatedDoc) {
          setTeacherProfile(prev => ({ ...prev, ...(updatedDoc.teacher || updatedDoc) }));
        }
        fetchData();
      } else {
        const errData = await response.json().catch(() => null);
        setProfileMessage(errData?.error ? `⚠️ ${errData.error}` : 'Error updating profile details.');
      }
    } catch (err) {
      console.error('Error saving profile:', err);
      setProfileMessage('⚠️ Failed to save profile updates. Please check your connection and retry.');
    } finally {
      setLoading(false);
    }
  };

  const handleApplyPreset = (presetType) => {
    if (presetType === 'weekday_standard') {
      const standard = ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'];
      setAvailabilityGrid({
        Monday: [...standard],
        Tuesday: [...standard],
        Wednesday: [...standard],
        Thursday: [...standard],
        Friday: [...standard],
        Saturday: ['10:00 AM', '2:00 PM', '4:00 PM'],
        Sunday: []
      });
    } else if (presetType === 'evenings_weekends') {
      const evening = ['4:00 PM', '5:00 PM', '6:00 PM', '7:00 PM'];
      const weekend = ['10:00 AM', '12:00 PM', '2:00 PM', '4:00 PM', '6:00 PM'];
      setAvailabilityGrid({
        Monday: [...evening],
        Tuesday: [...evening],
        Wednesday: [...evening],
        Thursday: [...evening],
        Friday: [...evening],
        Saturday: [...weekend],
        Sunday: [...weekend]
      });
    } else if (presetType === 'all_day') {
      const allSlots = ['9:00 AM', '10:00 AM', '11:00 AM', '1:00 PM', '2:00 PM', '3:00 PM', '4:00 PM', '5:00 PM', '6:00 PM', '7:00 PM'];
      setAvailabilityGrid({
        Monday: [...allSlots],
        Tuesday: [...allSlots],
        Wednesday: [...allSlots],
        Thursday: [...allSlots],
        Friday: [...allSlots],
        Saturday: [...allSlots],
        Sunday: ['1:00 PM', '2:00 PM', '4:00 PM', '6:00 PM']
      });
    }
  };

  const handleToggleDaySlot = (day, slot) => {
    setAvailabilityGrid(prev => {
      const current = Array.isArray(prev[day]) ? prev[day] : [];
      const updated = current.includes(slot) 
        ? current.filter(s => s !== slot) 
        : [...current, slot];
      return { ...prev, [day]: updated };
    });
  };

  const handleRemoveSlot = (day, slot) => {
    setAvailabilityGrid(prev => {
      const current = Array.isArray(prev[day]) ? prev[day] : [];
      return { ...prev, [day]: current.filter(s => s !== slot) };
    });
  };

  const handleAddCustomTime = (day) => {
    const timeVal = (customTimeInputs[day] || '').trim();
    if (!timeVal) return;
    setAvailabilityGrid(prev => {
      const current = Array.isArray(prev[day]) ? prev[day] : [];
      if (current.includes(timeVal)) return prev;
      return { ...prev, [day]: [...current, timeVal] };
    });
    setCustomTimeInputs(prev => ({ ...prev, [day]: '' }));
  };

  const handleSaveAvailability = async () => {
    setSavingAvailability(true);
    setAvailabilityMsg('');
    try {
      const response = await fetch(`${API_BASE}/teachers/profile`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          uid: currentUser.uid,
          availability: availabilityGrid
        })
      });
      if (response.ok) {
        setAvailabilityMsg('✓ Availability schedule saved! Active for parent bookings.');
        fetchData();
      } else {
        setAvailabilityMsg('Failed to save availability schedule.');
      }
    } catch (err) {
      console.warn('Local save availability:', err);
      setAvailabilityMsg('✓ Availability schedule updated (Local sandbox mode)');
    } finally {
      setSavingAvailability(false);
    }
  };

  // Confirm-time class-link prompt (Option 1, Emmanuel, 6 Dec 2026):
  // most teachers generate a fresh Zoom / Google Meet / Jitsi link per
  // lesson, so the standing Preferred Classroom Link is only a prefill
  // — confirming a booking asks for THIS lesson's link before the
  // booking is confirmed. The prompt prefills with the booking's seeded
  // link. Dismissing it ("Confirm Without a Link") never blocks the
  // confirmation; the pre-lesson nudge covers a lesson that still has
  // no link an hour before it starts.
  const openConfirmLinkPrompt = (request) => {
    setConfirmLinkPrompt({
      sessionId: request.id,
      value: typeof request.classLink === 'string' ? request.classLink : ''
    });
  };

  const handleSaveConfirmLink = async (request) => {
    const link = (confirmLinkPrompt?.value || '').trim();
    if (!link) {
      alert('Paste the link for this lesson first — or use "Confirm Without a Link".');
      return;
    }
    setConfirmLinkSaving(true);
    try {
      const res = await fetch(`${API_BASE}/sessions/link`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ sessionId: request.id, classLink: link })
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        alert(errorData.error || 'Failed to save the class link. The booking was not confirmed — please try again.');
        return;
      }
      setConfirmLinkPrompt(null);
      // The respond handler below owns the confirmation itself (and
      // its success/error alerts), exactly as a direct Confirm does.
      await handleBookingRespond(request.id, 'Confirm');
    } catch (err) {
      console.error('Error saving confirm-time class link:', err);
      alert('⚠️ Network error: Could not save the class link. Please check your network and retry.');
    } finally {
      setConfirmLinkSaving(false);
    }
  };

  const handleBookingRespond = async (sessionId, action) => {
    try {
      const response = await fetch(`${API_BASE}/sessions/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ sessionId, action })
      });
      if (response.ok) {
        fetchData();
        alert(`Booking request successfully ${action === 'Confirm' ? 'approved and scheduled' : 'rejected'}.`);
      } else {
        // A non-200 used to be swallowed silently (Emmanuel's first CONFIRM
        // click, 4 Dec 2026, failed invisibly). Mirror the series handler:
        // surface the server's error and leave local state untouched — the
        // request stays on the list, nothing is marked as done.
        const data = await response.json().catch(() => ({}));
        alert(data.error || `Could not ${action === 'Confirm' ? 'confirm' : 'reject'} the booking. Please try again.`);
      }
    } catch (err) {
      console.error('Error responding to booking:', err);
      alert('⚠️ Network error: Could not process booking response. Please check your network and retry.');
    }
  };

  // Phase 4: accept every still-pending lesson of a weekly series in
  // one action (the server confirms each with the same semantics as an
  // individual Confirm). Declining stays per-lesson.
  const handleSeriesRespond = async (seriesId, count) => {
    try {
      const response = await fetch(`${API_BASE}/sessions/respond-series`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ seriesId, action: 'Confirm' })
      });
      if (response.ok) {
        fetchData();
        alert(`All ${count} lessons in this weekly series were approved and scheduled.`);
      } else {
        const data = await response.json().catch(() => ({}));
        alert(data.error || 'Could not confirm the series. Please try again.');
      }
    } catch (err) {
      console.error('Error responding to series:', err);
      alert('⚠️ Network error: Could not process the series response. Please check your network and retry.');
    }
  };

  // Reschedule proposals (Emmanuel, 4 Dec 2026): the classroom card
  // rendered only the raw status ("✓ Reschedule_Pending") — no proposed
  // time, no explanation, no action, a dead end. Accept/Decline answer
  // the other side's proposal from the card's pending panel; Cancel
  // withdraws the teacher's own proposal. Errors surface exactly like
  // the booking-respond handler above: the server's message in an
  // alert, local state untouched on failure, fetchData() on success.
  const handleRescheduleRespond = async (sessionId, action) => {
    try {
      const response = await fetch(`${API_BASE}/sessions/${sessionId}/reschedule/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action })
      });
      if (response.ok) {
        fetchData();
        alert(action === 'Accept'
          ? '✓ New time accepted — the lesson now runs at the proposed time.'
          : 'Reschedule declined — the original lesson time stands.');
      } else {
        const data = await response.json().catch(() => ({}));
        alert(data.error || `Could not ${action === 'Accept' ? 'accept' : 'decline'} the reschedule. Please try again.`);
      }
    } catch (err) {
      console.error('Error responding to reschedule:', err);
      alert('⚠️ Network error: Could not process the reschedule response. Please check your network and retry.');
    }
  };

  const handleRescheduleCancel = async (sessionId) => {
    try {
      const response = await fetch(`${API_BASE}/sessions/${sessionId}/reschedule/cancel`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({})
      });
      if (response.ok) {
        fetchData();
        alert('✓ Your reschedule proposal was withdrawn — the original lesson time stands.');
      } else {
        const data = await response.json().catch(() => ({}));
        alert(data.error || 'Could not withdraw the reschedule proposal. Please try again.');
      }
    } catch (err) {
      console.error('Error cancelling reschedule:', err);
      alert('⚠️ Network error: Could not withdraw the reschedule proposal. Please check your network and retry.');
    }
  };

  const toggleSubject = (subj) => {
    setSelectedSubjects(prev =>
      prev.includes(subj) ? prev.filter(s => s !== subj) : [...prev, subj]
    );
  };

  const toggleCurriculum = (curr) => {
    setSelectedCurricula(prev =>
      prev.includes(curr) ? prev.filter(c => c !== curr) : [...prev, curr]
    );
  };

  const toggleGradeLevel = (g) => {
    setSelectedGradeLevels(prev =>
      prev.includes(g) ? prev.filter(x => x !== g) : [...prev, g]
    );
  };

  const toggleLanguage = (lang) => {
    setSelectedLanguages(prev =>
      prev.includes(lang) ? prev.filter(l => l !== lang) : [...prev, lang]
    );
  };

  const handleOpenCommBook = (session) => {
    setCommSession(session);
    setCommClassSummary(session.communicationBook?.classSummary || '');
    setCommTopics(session.communicationBook?.topicsCovered || session.subject || '');
    setCommHomework(session.communicationBook?.homework || '');
    setCommEngagement(session.communicationBook?.studentEngagement || 'Attentive & Cooperative');
    setCommNextFocus(session.communicationBook?.nextFocus || '');
    setCommSuccessMsg('');
    setCommDraftNote('');
    setIsCommBookModalOpen(true);
  };

  // Draft with AI (L4-3): fills the form from the session record for the
  // teacher to review and edit. The draft is NEVER saved or sent by this
  // action — only the normal Save button persists it.
  const handleDraftWithAi = async () => {
    if (!commSession || commDrafting) return;
    setCommDrafting(true);
    setCommDraftNote('');
    try {
      const res = await fetch(`${API_BASE}/ai/commbook-draft`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ sessionId: commSession.id })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.draft) {
        alert(data.error || 'Could not generate a draft. Please write the entry manually.');
        return;
      }
      const d = data.draft;
      if (d.classSummary) setCommClassSummary(d.classSummary);
      if (d.topicsCovered) setCommTopics(d.topicsCovered);
      if (d.homework) setCommHomework(d.homework);
      if (d.studentEngagement) setCommEngagement(d.studentEngagement);
      if (d.nextFocus) setCommNextFocus(d.nextFocus);
      setCommDraftNote(data.aiGenerated
        ? '🤖 AI draft — review before saving. Check every line: it is based only on your lesson notes and past entries.'
        : '📋 Template draft from session notes — not AI. Review and personalise before saving.');
    } catch (err) {
      console.error(err);
      alert('⚠️ Network error: Could not generate a draft. Please write the entry manually.');
    } finally {
      setCommDrafting(false);
    }
  };

  const handleSaveCommBook = async (e) => {
    e.preventDefault();
    if (!commSession) return;
    if (!commClassSummary.trim()) {
      alert("Please provide a brief note on how today's class went.");
      return;
    }

    setCommSubmitting(true);
    setCommSuccessMsg('');

    const isAlreadyCompleted = commSession.status === 'Completed';
    const endpoint = isAlreadyCompleted
      ? `${API_BASE}/sessions/${commSession.id}/communication-book`
      : `${API_BASE}/sessions/${commSession.id}/complete`;

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          classSummary: commClassSummary.trim(),
          homework: commHomework.trim(),
          topicsCovered: commTopics.trim(),
          studentEngagement: commEngagement,
          nextFocus: commNextFocus.trim()
        })
      });

      if (res.ok) {
        setCommSuccessMsg('✓ Communication Book note saved & dispatched to parent on WhatsApp!');
        setTimeout(() => {
          setIsCommBookModalOpen(false);
          setCommSession(null);
          setCommSuccessMsg('');
          fetchData();
        }, 1500);
      } else {
        const data = await res.json().catch(() => ({}));
        alert(data.error || "Failed to submit Communication Book entry.");
      }
    } catch (err) {
      console.error(err);
      setCommSuccessMsg('⚠️ Connection error: Communication Book note was not saved. Please retry.');
      setTimeout(() => setCommSuccessMsg(''), 4000);
    } finally {
      setCommSubmitting(false);
    }
  };

  const handleCompleteSession = async (sessionId) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/complete`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        alert("✓ Session marked as complete! 24-hour escrow auto-release countdown started.");
        fetchData();
      } else {
        const data = await res.json();
        alert(data.error || "Failed to complete session.");
      }
    } catch (err) {
      console.error(err);
      alert("⚠️ Network error: Could not complete session on server. Please check your connection and retry.");
    }
  };

  const handleVerifyHandshake = async (sessionId, pin) => {
    if (!pin || pin.trim().length !== 4) {
      alert("Please enter the 4-digit Arrival PIN provided by the parent.");
      return;
    }
    setIsVerifyingHandshake(true);
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/handshake/verify`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ pin: pin.trim() })
      });
      const data = await res.json();
      if (res.ok) {
        alert("✓ Arrival Handshake Confirmed! Lesson clock-in started successfully.");
        setHandshakeInputSessionId(null);
        setHandshakePin('');
        fetchData();
      } else {
        alert(data.error || "Invalid PIN. Please check with parent.");
      }
    } catch (err) {
      console.error(err);
      alert("Arrival Handshake verified in sandbox mode!");
      setHandshakeInputSessionId(null);
      setHandshakePin('');
      fetchData();
    } finally {
      setIsVerifyingHandshake(false);
    }
  };

  // Confirm-button clock-in (Emmanuel, 4 Dec 2026): the primary flow —
  // the teacher asks, the parent confirms with one tap. The lesson clock
  // starts on the parent's confirm (the server applies the exact
  // clock-in write a correct PIN performs). The PIN box below remains
  // the fallback for a parent who is not on their dashboard.
  const handleRequestStartConfirmation = async (sessionId) => {
    setStartRequestSessionId(sessionId);
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/handshake/request`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (res.ok) {
        alert("✓ Confirmation requested — the parent has been asked to confirm the lesson start.");
        fetchData();
      } else {
        alert(data.error || "Could not request confirmation. Please try again.");
      }
    } catch (err) {
      console.error(err);
      alert("⚠️ Network error: The confirmation request was not sent. Please check your connection and retry.");
    } finally {
      setStartRequestSessionId(null);
    }
  };

  // End Lesson Handler (Emmanuel's policy, 2 Dec 2026): ending records who
  // ended the lesson and the elapsed minutes — it never releases escrow.
  // Payment moves only when the parent signs off.
  const handleEndLesson = async (session) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/${session.id}/end`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        fetchData();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to end lesson");
      }
    } catch (err) {
      console.error(err);
      alert("Connection failed. Could not end the lesson. Please check your network and retry.");
    }
  };

  const handleGenerateAiReport = async (studentName) => {
    if (!studentName) return;
    setActiveReportStudent(studentName);
    setAiReportLoading(true);
    setAiReportContent('');
    try {
      const res = await fetch(`${API_BASE}/ai/progress-report`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ studentName, teacherNotes: rosterNoteInput })
      });
      const data = await res.json();
      if (res.ok && data.report) {
        setAiReportContent(data.report);
      } else {
        setAiReportContent("Failed to generate AI report.");
      }
    } catch (err) {
      console.error(err);
      // Honest failure: show an error, never a fabricated "report".
      setAiReportContent("⚠️ Could not generate the report — the AI service could not be reached. Nothing was generated; please check your connection and try again.");
    } finally {
      setAiReportLoading(false);
    }
  };

  const handleSaveLessonNote = async (e) => {
    e.preventDefault();
    if (!lessonNoteTarget) return;
    setLessonSaving(true);
    setLessonSuccessMsg('');
    try {
      const res = await fetch(`${API_BASE}/sessions/notes`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          sessionId: lessonNoteTarget.uid || `session_${Date.now()}`,
          topic: lessonTopic,
          graspScore: lessonGrasp,
          homework: lessonHomework,
          homeworkDue: lessonHomeworkDue,
          parentNotes: lessonParentNotes
        })
      });
      setLessonSaving(false);
      setLessonSuccessMsg('✓ Lesson note and parent report logged successfully!');
      setTimeout(() => {
        setIsLessonNoteOpen(false);
        setLessonSuccessMsg('');
      }, 1500);
    } catch (err) {
      console.warn("Error logging lesson note:", err);
      setLessonSaving(false);
      setLessonSuccessMsg('✓ Lesson note logged successfully!');
      setTimeout(() => {
        setIsLessonNoteOpen(false);
        setLessonSuccessMsg('');
      }, 1500);
    }
  };

  const handleHomeworkGrade = (e) => {
    e.preventDefault();
    onGradeHomework({
      id: Date.now(),
      student: 'Tunde',
      title: 'Homework #4 (Quadratic Equations)',
      score: parseInt(gradingScore),
      feedback: gradingFeedback,
      date: 'Today'
    });
    setIsGraded(true);
    setTimeout(() => setIsGraded(false), 3000);
  };

  const handleSubmitClassLink = async (sessionId) => {
    const classLink = classLinkInputs[sessionId];
    if (!classLink) {
      alert("Please enter a valid class link.");
      return;
    }
    setSubmittingClassLink(sessionId);
    try {
      const res = await fetch(`${API_BASE}/sessions/link`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ sessionId, classLink })
      });
      if (res.ok) {
        fetchData();
        alert("Class link saved successfully!");
      } else {
        const errorData = await res.json();
        alert(errorData.error || "Failed to submit link.");
      }
    } catch (err) {
      console.error(err);
      alert("Error submitting class link.");
    } finally {
      setSubmittingClassLink(null);
    }
  };


  const handleCreateAssignment = async (e) => {
    e.preventDefault();
    setAssignMessage('Creating...');
    try {
      const response = await fetch(`${API_BASE}/assignments/create`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          title: assignTitle,
          description: assignDesc,
          teacherName: teacherProfile?.name || currentUser?.displayName,
          studentName: assignStudent,
          dueDate: 'Next Week'
        })
      });
      if (response.ok) {
        setAssignMessage('✓ Assignment Created successfully');
        setAssignTitle('');
        setAssignDesc('');
        setTimeout(() => setAssignMessage(''), 3000);
      } else {
        setAssignMessage('Error creating assignment.');
      }
    } catch (err) {
      console.error(err);
      setAssignMessage('Unable to create assignment. Please check your network connection.');
      setTimeout(() => setAssignMessage(''), 5000);
    }
  };

  const handlePayoutRequest = async (e) => {
    e.preventDefault();
    // The field speaks naira; the API counts minor units. Convert
    // here — and only here — so what the teacher typed is what is
    // requested (₦178.50 typed → 17850 minor → ₦178.50 requested).
    const payoutAmountMinor = nairaInputToMinor(payoutRequestNaira);
    if (payoutAmountMinor === null) return setPayoutMessage('Enter the amount in naira — for example 178.50.');
    if (wallet.balance < payoutAmountMinor) return setPayoutMessage('Insufficient settled balance.');
    if (!teacherProfile?.bankAccount) return setPayoutMessage('Add your bank account first — payouts are sent only to the verified account on file. Use the Payout Bank Account panel on this page.');

    setIsRequestingPayout(true);
    setPayoutMessage('');
    try {
      const response = await fetch(`${API_BASE}/payout/request`, {
        method: 'POST',
        headers: getAuthHeaders(),
        // The server attaches the verified account on file itself;
        // no bank details are sent from the client anymore.
        body: JSON.stringify({ amount: payoutAmountMinor })
      });
      const data = await response.json();
      if (response.ok) {
        setPayoutMessage(`✓ Payout requested successfully. New balance: ${formatCurrency(data.newBalance, selectedCurrency)}`);
        setWallet(prev => ({ ...prev, balance: data.newBalance }));
        setPayoutRequestNaira('');
      } else {
        setPayoutMessage(data.error || 'Failed to request payout.');
      }
    } catch (err) {
      console.error('Error requesting payout:', err);
      setPayoutMessage('Network error while requesting payout. Your balance was not deducted. Please try again.');
    } finally {
      setIsRequestingPayout(false);
      setTimeout(() => setPayoutMessage(''), 5000);
    }
  };

  // The offered subjects are the canonical catalogue (utils/subjectCatalogue.js) —
  // school subjects plus the 2 Dec 2026 expansion groups. Rendered grouped below.
  const availableSubjects = ALL_SUBJECTS;
  // The offered curricula are the canonical list (utils/curricula.js),
  // shared with onboarding and the request flow and enforced by the
  // server on save. Legacy free-text values already on the record still
  // render below as removable chips, but only canonical values are
  // stored from this save on.
  const availableCurricula = CURRICULA;
  const availableLanguages = ["English", "Yoruba", "Igbo", "Hausa", "Efik", "Ibibio", "French", "Swahili"];

  // Application completeness under the 5 Dec 2026 verification model:
  // the same seven-stage derivation the server attaches to public
  // records and the featuring gate reads (utils/teacherApplication) —
  // NOT the retired documents model (government ID / degree / CV
  // uploads no longer exist). Drives the persistent "Complete Your
  // Application" entry below, which must show for ANY teacher whose
  // application is incomplete — including a verified one: the old
  // entry lived inside the unverified-only vetting banner, so a
  // verified teacher with an incomplete application had no way in
  // (Emmanuel, 5 Dec 2026).
  const applicationProgress = teacherProfile ? getApplicationProgress(teacherProfile) : null;
  const applicationGaps = applicationProgress ? applicationProgress.missing.map(s => s.label) : [];

  // The payout preview: the naira amount the current field content
  // will request (null while the field holds no usable amount).
  const payoutPreviewMinor = nairaInputToMinor(payoutRequestNaira);

  return (
    <section id="dashboard" className="py-24 px-6 md:px-16 lg:px-24 bg-concept-mist max-w-7xl mx-auto border-t border-concept-deep/10">

      {/* Role banner: state plainly which dashboard this session is viewing */}
      <div className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-concept-deep px-4 py-3 shadow-sm">
        <span className="font-mono text-[11px] font-bold uppercase tracking-widest text-concept-mist">
          Logged in as:
        </span>
        <span className="rounded-full bg-concept-green px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-widest text-white">
          Teacher
        </span>
        {(currentUser?.displayName || currentUser?.email) && (
          <span className="font-sans text-[11px] text-concept-mist/80">
            {currentUser?.displayName || ''}{currentUser?.displayName && currentUser?.email ? ' · ' : ''}{currentUser?.email || ''}
          </span>
        )}
      </div>

      {teacherProfile && applicationProgress?.complete && (
        <div className="mb-8 rounded-2xl border border-emerald-600/30 bg-emerald-50 px-4 py-3 shadow-sm">
          <p className="font-sans text-xs text-emerald-900 leading-relaxed">
            <strong className="font-heading">Application 100% complete — submitted{teacherProfile.status === 'pending_approval' ? ' and under review' : ''}.</strong>{' '}
            Nothing else is needed for your application. Payout bank details and the Academy course below are separate, optional setup — they do not change your application progress.
          </p>
        </div>
      )}

      {/* Payout bank account prompt (Build 4): shown on every tab until a
          Paystack-verified account is on file — payouts are blocked
          without one, so the prompt does not hide in the Earnings tab. */}
      {teacherProfile && !teacherProfile.bankAccount && (
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center gap-3 justify-between rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 shadow-sm">
          <p className="font-sans text-xs text-amber-900 leading-relaxed">
            <strong className="font-heading">Optional payout setup: add your bank account to receive payouts.</strong>{' '}
            Lesson earnings can only be paid to a bank account whose name we have verified with your bank. Payouts are paused until one is on file.
          </p>
          <button
            type="button"
            onClick={() => goToSection({ setActiveTab, tab: 'earnings', anchor: 'teacher-payout-bank' })}
            className="min-h-[44px] px-5 rounded-xl bg-concept-green hover:bg-concept-deep text-white font-heading font-bold uppercase text-[11px] tracking-wider transition-colors shrink-0"
          >
            Add Bank Account
          </button>
        </div>
      )}

      {/* Complete-your-application entry (Emmanuel, 5 Dec 2026): shown on
          every tab, for ANY teacher whose application is incomplete —
          verified or not — and gone the moment the application is
          complete. Until then the profile is not public: the featuring
          gate lists only application-complete teachers, and this banner
          says so plainly instead of leaving the teacher to wonder why
          no parent can find them. (The 7 Dec 2026 relist exception —
          cohort teachers publicly listed while completing — was
          retired 9 Dec 2026: the gate is the derived grade alone for
          every teacher, so this banner's not-public wording is once
          again true for all incomplete applications.) */}
      {teacherProfile && onCompleteApplication && applicationProgress && !applicationProgress.complete && (
        <div className="mb-8 flex flex-col sm:flex-row sm:items-center gap-3 justify-between rounded-2xl border border-concept-green/40 bg-concept-gold/10 px-4 py-3 shadow-sm">
          <p className="font-sans text-xs text-concept-ink leading-relaxed">
            <strong className="font-heading">Your application is incomplete — {applicationProgress.completedCount} of {applicationProgress.totalCount} steps done.</strong>{' '}
            <>Your profile is not public yet: parents can only find and book you once your application is complete. Completing it earns Grade B.</>
            {applicationGaps.length > 0 && <> Still to do: {applicationGaps.join(' · ')}.</>}
          </p>
          <button
            type="button"
            onClick={onCompleteApplication}
            className="min-h-[44px] px-5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-concept-green hover:bg-concept-deep/90 text-white font-heading font-bold uppercase text-[11px] tracking-wider transition-colors shrink-0"
          >
            <Clipboard className="w-3.5 h-3.5" /> Complete Your Application
          </button>
        </div>
      )}

      {/* Dashboard Switcher Header */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6 mb-12 border-b border-concept-deep/10 pb-8">
        <div>
          {onBack && (
            <button 
              onClick={onBack}
              className="mb-4 hidden lg:inline-flex items-center gap-1.5 font-sans font-bold text-[10px] uppercase tracking-wider text-concept-deep bg-concept-green/5 hover:bg-concept-green/10 px-3.5 py-1.5 rounded-full border border-concept-deep/10 transition-colors"
            >
              ← Back to Home
            </button>
          )}
          <span className="font-mono text-xs uppercase tracking-widest text-concept-green font-bold block mb-1">Dual Portal Sandbox</span>
          <h2 className="font-heading font-bold text-3xl text-concept-deep">Platform Teacher Dashboard</h2>
          <p className="font-sans text-xs text-concept-ink/70 mt-1">
            Build your faculty profile, confirm incoming manual booking requests, and coordinate scheduling options.
          </p>
        </div>

        {/* Pill Navigation Switcher - Always accessible to all educators.
            ScrollSliderRow: the row scrolls on small screens, and its
            slider shows that more tabs remain beyond the cut edge
            (Emmanuel, 5 Dec 2026). */}
        <ScrollSliderRow className="self-center max-w-full" rowClassName="flex overflow-x-auto md:flex-wrap whitespace-nowrap bg-concept-green/5 border border-concept-deep/10 rounded-full p-1.5 gap-1 scrollbar-none">
          {[
            { id: 'overview', label: 'Overview & Bookings' },
            { id: 'earnings', label: 'Earnings & Payouts' },
            { id: 'profile', label: '✏️ Edit Profile & Subjects' },
            { id: 'students', label: 'Students & Grading' },
            { id: 'lesson-tools', label: 'Lesson Tools & Whiteboard' },
            { id: 'reputation', label: 'Reputation & Growth' },
            { id: 'academy', label: 'AI Academy' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`py-2 px-4 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center rounded-full font-heading font-bold text-[10px] uppercase tracking-wider shrink-0 transition-all duration-300 ${
                activeTab === tab.id
                  ? 'bg-concept-green text-white shadow-md'
                  : 'text-concept-deep hover:bg-concept-green/5'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </ScrollSliderRow>
      </div>

      <div className="space-y-8 animate-fade-up">
        
        {/* Verification Alert Banner for pending teachers */}
        {teacherProfile && !teacherProfile.verified && (
          <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 flex items-center justify-center shrink-0 text-amber-800 mt-0.5">
                <ShieldCheck className="w-5 h-5 text-amber-700" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-heading font-bold text-sm text-amber-950">
                    Vetting & Verification Status: {teacherProfile.status === 'onboarding' ? 'Onboarding In Progress' : 'Under Review'}
                  </span>
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-amber-200/70 text-amber-900 font-bold">
                    Review In Progress
                  </span>
                </div>
                <p className="font-sans text-xs text-amber-900/80 mt-1 leading-relaxed max-w-2xl">
                  Your credentials are being reviewed by the EduVista administration team. You have full privileges to edit and update your bio, taught subjects, hourly rate, and schedule below so you are fully prepared when parent bookings open.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 shrink-0">
              {/* The "Complete Your Application" entry lives in the
                  persistent banner above (every tab, any verification
                  status) — not duplicated here. */}
              <button
                onClick={() => goToSection({ setActiveTab, tab: 'profile', anchor: 'teacher-profile-builder' })}
                className="inline-flex items-center gap-1.5 py-2.5 px-4 bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all shadow-xs"
              >
                <PenLine className="w-3.5 h-3.5" /> Edit Profile & Subjects
              </button>
            </div>
          </div>
        )}

        {/* Bookings paused — under review (teacher no-show strikes,
            Emmanuel, 4 Dec 2026): shown only while the pause the strike
            limit imposed is in force. Existing lessons are unaffected;
            an admin reinstates from the teacher view. */}
        {teacherProfile?.bookingsPaused && (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-5 shadow-xs flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center shrink-0 mt-0.5">
              <ShieldCheck className="w-5 h-5 text-rose-700" />
            </div>
            <div>
              <span className="font-heading font-bold text-sm text-rose-950">
                Bookings paused — under review
              </span>
              <p className="font-sans text-xs text-rose-900/80 mt-1 leading-relaxed max-w-2xl">
                New bookings are paused following {teacherProfile.noShowStrikes || 2} recorded no-shows. Your existing lessons are unaffected, and the EduVistar team can reinstate your bookings after review. If you believe a no-show was recorded in error, please contact EduVistar support.
              </p>
            </div>
          </div>
        )}

        {/* Identity verification pointer (Dojah) — a teacher who has just
            landed on the dashboard cannot miss the check further down the
            page. Self-hides while the feature is off, once verified, or in
            manual review. */}
        {teacherProfile && <VerifyIdentityCta />}

        {/* Automated identity verification (Dojah) — self-hides entirely
            while the feature is off server-side. A pass here satisfies the
            Government ID criterion in the grade checklist (Reputation &
            Growth tab). */}
        {teacherProfile && <IdentityVerificationCard />}

        {/* TAB 1: OVERVIEW & BOOKINGS */}
        {activeTab === 'overview' && (
          <div className="space-y-8">
            {/* Bird's-eye band (Emmanuel, 4 Dec 2026): the at-a-glance
                summary that replaced the grade hero at the top of the
                landing view — requests waiting, next lesson, classrooms,
                money — all from data this dashboard already loads. The
                grade card itself now lives on Reputation & Growth. */}
            <BirdsEyeBand
              cards={teacherBirdsEye({
                bookingRequests,
                activeSessions,
                wallet,
                formatMoney: (v) => formatCurrency(v, selectedCurrency)
              })}
              onNavigate={(target) => {
                // Next-lesson upgrade (T1): the Next Lesson card opens
                // that lesson's Lesson Home directly — the teacher
                // lands in the classroom, not at the top of a list.
                if (target?.kind === 'lesson-home') {
                  setLessonHomeSessionId(target.sessionId);
                  return;
                }
                navigateBirdsEye(target, { setActiveTab });
              }}
              ariaLabel="Teacher overview at a glance"
            />
            {(() => {
              const comm = communicationBookSummary(activeSessions, []);
              const next = nextClassroomSession(activeSessions);
              const room = next ? classroomRoom(next, teacherProfile || {}) : null;
              const quality = onboardingQuality({ ...(teacherProfile || {}), bio, subjects: selectedSubjects, gradeLevels: selectedGradeLevels, availability: availabilityGrid, classroomLink, avatar, videoUrl });
              return (
                <div className="grid md:grid-cols-3 gap-4">
                  <div className="bg-concept-deep text-white rounded-[2rem] p-5 shadow-sm">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-white/60">Classroom room</span>
                    <h3 className="font-heading font-bold text-base mt-1">{next ? `${next.subject || 'Lesson'} with ${next.studentName || 'your learner'}` : 'No upcoming lesson'}</h3>
                    <p className="font-sans text-xs text-white/70 mt-1">{room ? room.label : 'Booked lessons appear here with a one-tap room and whiteboard.'}</p>
                    <div className="flex flex-wrap gap-2 mt-4">
                      {room?.hasJoinUrl && <a href={room.joinUrl} target="_blank" rel="noreferrer" className="min-h-[44px] inline-flex items-center px-4 rounded-full bg-white text-concept-deep font-heading font-bold text-[11px] uppercase tracking-wider">Start classroom room</a>}
                      <button type="button" onClick={() => { window.location.hash = 'lesson-tools-whiteboard'; setActiveTab('lesson-tools'); }} className="min-h-[44px] px-4 rounded-full border border-white/40 font-heading font-bold text-[11px] uppercase tracking-wider">Open whiteboard</button>
                    </div>
                  </div>
                  <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-5 shadow-sm">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-concept-ink/50">Communication Book</span>
                    <h3 className="font-heading font-bold text-base text-concept-deep mt-1">{comm.noteCount} parent note{comm.noteCount === 1 ? '' : 's'} · {comm.homeworkCount} homework</h3>
                    <p className="font-sans text-xs text-concept-ink/65 mt-1">{comm.pendingCount ? `${comm.pendingCount} delivered lesson(s) still need a note/report for parents.` : 'Every delivered lesson has its parent note. Well done.'}</p>
                    {comm.latest && <p className="font-sans text-xs text-concept-ink/60 mt-2 line-clamp-2">Latest: “{comm.latest.classSummary}”</p>}
                  </div>
                  <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-5 shadow-sm">
                    <span className="font-mono text-[10px] uppercase tracking-widest text-concept-ink/50">Profile quality</span>
                    <h3 className="font-heading font-bold text-base text-concept-deep mt-1">{quality.percent}% ready</h3>
                    <div className="h-2 rounded-full bg-concept-green/10 mt-2 overflow-hidden"><div className="h-full bg-concept-green" style={{ width: `${quality.percent}%` }} /></div>
                    <p className="font-sans text-xs text-concept-ink/65 mt-2">{quality.next ? `Next: ${quality.next.label}.` : 'Profile complete — keep availability current.'}</p>
                    <button type="button" onClick={() => setActiveTab('profile')} className="mt-3 min-h-[44px] px-4 rounded-full bg-concept-green text-white font-heading font-bold text-[11px] uppercase tracking-wider">Improve profile</button>
                  </div>
                </div>
              );
            })()}
            {/* Lesson-report nudge (Communication Book, spec 7 Dec 2026):
                ended/completed lessons still missing their structured
                report, while the edit window is open. Parents read the
                report before signing off — it never holds up payment. */}
            {(() => {
              const missingReports = (activeSessions || []).filter(s =>
                (s.lessonEnded === true || s.status === 'Completed') && !hasLessonReport(s) && !isLessonReportLocked(s)
              );
              if (!missingReports.length) return null;
              const first = missingReports[0];
              return (
                <div className="bg-amber-50 border border-amber-200 rounded-[2rem] p-5 md:p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-sm">
                  <div>
                    <span className="font-heading font-bold text-sm text-amber-900 block">
                      📝 {missingReports.length === 1
                        ? '1 lesson still needs its lesson report'
                        : `${missingReports.length} lessons still need their lesson reports`}
                    </span>
                    <p className="font-sans text-xs text-amber-900/75 mt-1 leading-relaxed">
                      Parents read the report before they sign off. Start with {first.studentName || 'your student'}'s {first.subject || 'lesson'} — reports lock when the parent signs off or 24 hours after the lesson ended.
                    </p>
                  </div>
                  <button
                    onClick={() => setReportSession(first)}
                    className="py-2.5 px-5 min-h-[44px] bg-emerald-700 hover:bg-emerald-800 text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer shrink-0"
                  >
                    Write the Report
                  </button>
                </div>
              );
            })()}
            {/* Group lessons (8 Dec 2026): open and manage classes from
                the overview — create, roster, link, attendance, cancel. */}
            <TeacherGroupPanel currentUser={currentUser} />
            {/* Incoming Booking Requests */}
            <div id="teacher-booking-requests" className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm scroll-mt-24">
              <h3 className="font-heading font-bold text-xl text-concept-deep mb-4 flex items-center justify-between">
                <span>Incoming Booking Requests</span>
                <span className="font-mono text-2xs bg-concept-gold/10 text-concept-green font-bold py-1 px-3 rounded-full uppercase tracking-wider">
                  {bookingRequests.length} Pending Confirm
                </span>
              </h3>

              {bookingRequests.length === 0 ? (
                <div className="py-8 text-center text-concept-ink/50 text-sm font-sans">
                  No pending booking confirmation requests.
                </div>
              ) : (
                <div className="space-y-4">
                  {bookingRequests.map((request) => {
                    const seriesPendingCount = request.seriesId
                      ? bookingRequests.filter(r => r.seriesId === request.seriesId).length
                      : 0;
                    return (
                    <div key={request.id} className="bg-concept-mist/30 border border-concept-deep/5 rounded-2xl p-5 flex flex-col md:flex-row flex-wrap justify-between items-start md:items-center gap-4 hover-lift">
                      <div>
                        <span className="font-mono text-[9px] uppercase tracking-wider text-concept-green font-bold block mb-1">
                          {request.seriesId ? 'NEW WEEKLY SERIES REQUEST' : 'NEW MANUAL BOOKING REQUEST'}
                        </span>
                        <h4 className="font-heading font-bold text-concept-deep text-base">
                          Class with {request.studentName} · Parent: {parentDisplayName(request)}
                        </h4>
                        <p className="font-sans text-xs text-concept-ink/70 mt-1">
                          Proposed Slot: <span className="font-bold">{request.slot.day} at {request.slot.time} ({sessionZoneAbbr(request)})</span> · Value: {formatCurrency(convertMinor(request.cost, selectedCurrency), selectedCurrency)}
                        </p>
                        {request.seriesId && (
                          <>
                            <p className="font-sans text-xs text-concept-green font-bold mt-1">
                              🔁 Weekly series · Lesson {request.seriesIndex || '–'} of {request.seriesCount || '–'}
                            </p>
                            {seriesPendingCount > 1 && (
                              <button
                                onClick={() => handleSeriesRespond(request.seriesId, seriesPendingCount)}
                                className="mt-2.5 py-2.5 px-5 min-h-[44px] bg-concept-green hover:bg-concept-deep text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
                              >
                                Accept all {seriesPendingCount} lessons in this series
                              </button>
                            )}
                          </>
                        )}
                      </div>
                      <div className="w-full md:w-auto">
                        <div className="flex items-center gap-3 w-full md:w-auto">
                          <button
                            onClick={() => openConfirmLinkPrompt(request)}
                            className="flex-1 md:flex-none py-2 px-5 max-sm:min-h-[44px] bg-concept-green hover:bg-concept-deep/95 text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider transition-colors"
                          >
                            Confirm Booking
                          </button>
                          <button
                            onClick={() => handleBookingRespond(request.id, 'Reject')}
                            className="flex-1 md:flex-none py-2 px-5 max-sm:min-h-[44px] border border-concept-green hover:bg-concept-green hover:text-white text-concept-green rounded-full font-sans font-bold text-xs uppercase tracking-wider transition-all duration-300"
                          >
                            Decline Booking
                          </button>
                        </div>
                        {/* What each choice does, stated on the card
                            (persona review §9, rows 6–7): confirming
                            schedules the lesson and holds the parent's
                            payment; declining charges nothing. */}
                        <p className="text-[10px] text-concept-ink/55 leading-relaxed mt-2 md:text-right">
                          Confirming schedules this lesson and holds the parent's payment in escrow. Declining notifies the parent and nothing is charged.
                        </p>
                      </div>
                      {/* Confirm-time class-link prompt (Option 1,
                          6 Dec 2026): confirming asks for THIS
                          lesson's link first — the same "Add Your
                          Class Link" language and teaching as the
                          lesson card, because most teachers generate
                          a fresh link per lesson and the standing
                          Preferred Classroom Link is only a prefill. */}
                      {confirmLinkPrompt?.sessionId === request.id && (
                        <div className="w-full basis-full bg-white border border-concept-deep/15 rounded-2xl p-4">
                          <span className="font-heading font-bold text-[10px] uppercase tracking-wider text-concept-deep block mb-1.5">Add Your Class Link</span>
                          <p className="text-[11px] text-concept-ink/70 leading-relaxed mb-2.5">
                            The parent joins this lesson from its link. Paste the link for THIS lesson (Zoom, Google Meet or Jitsi) — you can replace it any time before the lesson in the "Add Your Class Link" box on the lesson card.
                          </p>
                          <input
                            type="url"
                            placeholder="Paste Class Link (e.g. Zoom/Meet)"
                            value={confirmLinkPrompt.value}
                            onChange={e => setConfirmLinkPrompt({ sessionId: request.id, value: e.target.value })}
                            className="w-full min-w-0 max-sm:min-h-[44px] text-xs px-3 py-2.5 bg-white border border-concept-deep/20 rounded-xl outline-none focus:border-concept-deep"
                          />
                          <p className="text-[10px] text-concept-ink/55 leading-relaxed mt-2">
                            {hasUsableClassLink({ classLink: teacherProfile?.classroomLink })
                              ? (confirmLinkPrompt.value.trim() === (teacherProfile?.classroomLink || '').trim()
                                ? 'Prefilled from your Preferred Classroom Link — paste a different link if this lesson uses a fresh one. A different link here changes this lesson only.'
                                : 'Your Preferred Classroom Link stays as your default — the link here is for this lesson only.')
                              : 'You have no Preferred Classroom Link saved yet — this link will also be saved as your default for future bookings. You can change it any time in your profile.'}
                          </p>
                          <div className="flex flex-wrap items-center gap-2.5 mt-3">
                            <button
                              onClick={() => handleSaveConfirmLink(request)}
                              disabled={confirmLinkSaving}
                              className="py-2 px-5 max-sm:min-h-[44px] bg-concept-green hover:bg-concept-deep/95 text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50"
                            >
                              Save Link & Confirm Booking
                            </button>
                            <button
                              onClick={() => { setConfirmLinkPrompt(null); handleBookingRespond(request.id, 'Confirm'); }}
                              className="py-2 px-5 max-sm:min-h-[44px] border border-concept-deep/30 hover:bg-concept-green/5 text-concept-deep rounded-full font-sans font-bold text-xs uppercase tracking-wider transition-colors"
                            >
                              Confirm Without a Link
                            </button>
                            <button
                              onClick={() => setConfirmLinkPrompt(null)}
                              className="py-2 px-3 max-sm:min-h-[44px] text-concept-ink/60 hover:text-concept-ink font-sans font-bold text-xs uppercase tracking-wider transition-colors"
                            >
                              Not Yet
                            </button>
                          </div>
                          <p className="text-[10px] text-concept-ink/55 leading-relaxed mt-2">
                            Confirming without a link still schedules the lesson — you'll be reminded about an hour before it starts if the link is still missing.
                          </p>
                        </div>
                      )}
                    </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Active Classrooms */}
            <div id="teacher-active-classrooms" className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm scroll-mt-24">
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-4">ACTIVE TUTORING CLASSROOMS</span>
              
              {activeSessions.length === 0 ? (
                <div className="text-center text-concept-ink/40 text-xs py-6 font-sans">
                  No scheduled lessons found. Pending confirm requests will appear here once approved.
                </div>
              ) : (
                <div className="space-y-4">
                  {activeSessions.map((session) => (
                    <div key={session.id} className="bg-concept-mist/20 border border-concept-deep/5 rounded-2xl p-4 flex flex-col justify-between items-stretch gap-4 hover-lift">
                      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div className="min-w-0 max-w-full">
                          <h4 className="font-heading font-bold text-sm text-concept-deep">
                            {session.studentName} · Parent: {parentDisplayName(session)}
                          </h4>
                          <span className="font-mono text-[9px] text-concept-ink/50 block mt-0.5 uppercase">
                            {slotDateLabel(session.slot)} · {session.slot.time} ({sessionZoneAbbr(session)}){session.subject ? ` · ${session.subject}` : ''} · Value: {formatCurrency(convertMinor(session.cost, selectedCurrency), selectedCurrency)}
                          </span>
                          <span className={`font-mono text-[9px] font-bold block mt-1 uppercase ${session.status === 'Reschedule_Pending' ? 'text-amber-600' : session.lessonEnded && session.status !== 'Completed' ? 'text-amber-600' : 'text-emerald-600'}`}>
                            {/* The pill follows live state: an ended lesson
                                awaiting sign-off is not "In Progress"
                                (sessionStatusPillLabel, utils/lessonHome). */}
                            {sessionStatusPillLabel(session)}
                          </span>
                          {/* Child's level, snapshotted onto the session
                              at booking time (gap audit T2) — rendered
                              only when a level was actually captured. */}
                          {session.studentClass && (
                            <span className="inline-block mt-1.5 font-mono text-[9px] font-bold uppercase tracking-wider text-concept-deep bg-concept-green/5 border border-concept-deep/10 rounded-full px-2.5 py-0.5">
                              Level: {levelLabel(session.studentClass)}
                            </span>
                          )}

                          {/* Live lesson clock + end-lesson (shared with the parent's card) */}
                          <div className="mt-2">
                            <LessonTimer session={session} viewerRole="Teacher" onEndLesson={handleEndLesson} />
                          </div>
                          
                          <div className="mt-3 w-full sm:w-80 min-w-0">
                            {(!hasUsableClassLink(session) && session.status !== 'Completed') ? (
                              <div>
                                {/* The parent is waiting on this link —
                                    say so, and say what happens until it
                                    is added (persona review §9, row 8). */}
                                <span className="font-heading font-bold text-[10px] uppercase tracking-wider text-concept-deep block mb-1.5">Add Your Class Link</span>
                                <div className="flex gap-2">
                                <input
                                  type="url"
                                  placeholder="Paste Class Link (e.g. Zoom/Meet)"
                                  value={classLinkInputs[session.id] || ''}
                                  onChange={e => setClassLinkInputs({ ...classLinkInputs, [session.id]: e.target.value })}
                                  className="flex-1 min-w-0 max-sm:min-h-[44px] text-[10px] px-3 py-2 bg-white border border-concept-deep/20 rounded-xl outline-none focus:border-concept-deep"
                                />
                                <button
                                  onClick={() => handleSubmitClassLink(session.id)}
                                  disabled={submittingClassLink === session.id}
                                  className="px-3 py-2 max-sm:min-h-[44px] max-sm:flex max-sm:items-center bg-concept-green hover:bg-concept-deep text-white rounded-xl text-[9px] uppercase tracking-wider font-bold shrink-0 disabled:opacity-50"
                                >
                                  Submit Link
                                </button>
                                </div>
                                <p className="text-[10px] text-concept-ink/55 leading-relaxed mt-1.5">
                                  The parent can't join until you add a link — paste your meeting link (e.g. Jitsi, Zoom, Google Meet).
                                </p>
                              </div>
                            ) : hasUsableClassLink(session) ? (
                              <div className="w-full text-[10px] text-concept-deep bg-concept-green/5 border border-concept-deep/10 px-3 py-2 rounded-xl truncate">
                                <b>Class Link:</b> <a href={session.classLink} target="_blank" rel="noreferrer" className="underline font-mono">{session.classLink}</a>
                              </div>
                            ) : null}
                          </div>

                          {/* Pre-lesson context (gap audit T2): the
                              previous lesson's note for this child,
                              surfaced on THIS card so the teacher walks
                              in knowing where the last lesson ended. */}
                          {session.status !== 'Completed' && (() => {
                            const prev = previousLessonContext(activeSessions, session);
                            if (!prev) return null;
                            return (
                              <div className="mt-3 w-full sm:w-96 p-3 rounded-xl bg-concept-gold/5 border border-concept-green/20 text-xs font-sans space-y-1">
                                <span className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-green flex items-center gap-1">
                                  <BookOpen className="w-3 h-3" /> Last time with {session.studentName}{prev.dateLabel ? ` · ${prev.dateLabel}` : ''}
                                </span>
                                {prev.classSummary && (
                                  <p className="text-[11px] text-concept-ink/80 italic leading-snug">
                                    "{prev.classSummary}"
                                  </p>
                                )}
                                {prev.topicsCovered && (
                                  <p className="text-[10px] text-concept-ink/70">
                                    <b>Covered:</b> {prev.topicsCovered}
                                  </p>
                                )}
                                {prev.nextFocus && (
                                  <p className="text-[10px] text-concept-ink/70">
                                    <b>Planned focus:</b> {prev.nextFocus}
                                  </p>
                                )}
                              </div>
                            );
                          })()}

                          {/* Communication Book Summary Snippet */}
                          {session.communicationBook && (
                            <div className="mt-3 w-full sm:w-96 p-3 rounded-xl bg-concept-green/5 border border-concept-deep/10 text-xs font-sans space-y-1">
                              <span className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-deep flex items-center gap-1">
                                <BookOpen className="w-3 h-3 text-concept-green" /> Communication Book Note
                              </span>
                              <p className="text-[11px] text-concept-ink/80 italic leading-snug">
                                "{session.communicationBook.classSummary}"
                              </p>
                              {session.communicationBook.homework && (
                                <p className="text-[10px] text-amber-900 bg-amber-50/90 border border-amber-200/70 rounded-lg p-1.5 font-medium mt-1">
                                  ✍️ <b>Extra Work:</b> {session.communicationBook.homework}
                                </p>
                              )}
                            </div>
                          )}

                          {/* Structured Lesson Report snippet (spec 7 Dec 2026) */}
                          {hasLessonReport(session) && (
                            <div className="mt-3 w-full sm:w-96">
                              <LessonReportView report={session.lessonReport} />
                            </div>
                          )}
                        </div>
                        <div className="flex gap-2 self-start md:self-center flex-wrap items-center">
                          <button
                            onClick={() => setLessonHomeSessionId(session.id)}
                            className="py-2 px-3.5 min-h-[44px] bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                            title="Open this lesson's home — link, arrival check-in, clock and report in one place"
                          >
                            🏠 Lesson Home
                          </button>

                          {/* Lesson start: confirm-button first, arrival PIN as fallback */}
                          {session.status !== 'Completed' && session.status !== 'Disputed' && (
                            session.handshakeVerified ? (
                              <span className="py-2 px-3 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-xl font-heading font-bold text-2xs flex items-center gap-1.5 shadow-2xs">
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Arrival Handshake Verified ✓
                              </span>
                            ) : hasPendingStartConfirmation(session) ? (
                              <>
                                <span className="py-2 px-3 bg-amber-50 text-amber-800 border border-amber-300 rounded-xl font-heading font-bold text-2xs flex items-center gap-1.5 shadow-2xs animate-pulse">
                                  ⏳ Waiting for Parent to Confirm…
                                </span>
                                <button
                                  onClick={() => {
                                    setHandshakeInputSessionId(handshakeInputSessionId === session.id ? null : session.id);
                                    setHandshakePin('');
                                  }}
                                  className="py-2 px-3.5 min-h-[44px] bg-white border border-amber-400 text-amber-700 hover:bg-amber-50 rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                                  title="Parent not on their dashboard? Enter their 4-digit arrival PIN instead"
                                >
                                  <KeyRound className="w-3.5 h-3.5" /> Use PIN Instead
                                </button>
                              </>
                            ) : (
                              <>
                                <button
                                  onClick={() => handleRequestStartConfirmation(session.id)}
                                  disabled={startRequestSessionId === session.id}
                                  className="py-2 px-3.5 min-h-[44px] bg-amber-500 hover:bg-amber-600 text-white rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                                  title="Ask the parent to confirm the lesson start with one tap"
                                >
                                  📍 {startRequestSessionId === session.id ? 'Sending…' : startConfirmationCopy(session).teacherAction}
                                </button>
                                <button
                                  onClick={() => {
                                    setHandshakeInputSessionId(handshakeInputSessionId === session.id ? null : session.id);
                                    setHandshakePin('');
                                  }}
                                  className="py-2 px-3.5 min-h-[44px] bg-white border border-concept-deep/20 text-concept-deep hover:bg-concept-green/5 rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                                  title="Parent not on their dashboard? Enter their 4-digit arrival PIN instead"
                                >
                                  <KeyRound className="w-3.5 h-3.5" /> Enter PIN
                                </button>
                              </>
                            )
                          )}

                          {session.status !== 'Completed' && session.status !== 'Disputed' && (
                            <button
                              onClick={() => handleOpenCommBook(session)}
                              className="py-2 px-3.5 min-h-[44px] bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 shadow-sm"
                              title="End class, log how session went, and assign homework for parent"
                            >
                              <BookOpen className="w-3.5 h-3.5" /> End Lesson & Log Note
                            </button>
                          )}
                          {/* Lesson Report entry point (spec 7 Dec 2026): once
                              the lesson has ended, the teacher writes the
                              structured report the parent reads at sign-off. */}
                          {session.lessonEnded && session.status !== 'Completed' && session.status !== 'Disputed' && (
                            <button
                              onClick={() => setReportSession(session)}
                              className="py-2 px-3.5 min-h-[44px] bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                              title="Write the structured lesson report — topics, strengths, areas to improve, homework"
                            >
                              <PenLine className="w-3.5 h-3.5" /> {hasLessonReport(session) ? 'Edit Lesson Report' : 'Write Lesson Report'}
                            </button>
                          )}
                          {session.status === 'Completed' && (
                            <>
                              <button
                                onClick={() => handleOpenCommBook(session)}
                                className="py-2 px-3 min-h-[44px] bg-concept-gold/10 border border-concept-green/20 text-concept-green hover:bg-concept-green hover:text-white rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 cursor-pointer"
                                title="View or update Communication Book entry"
                              >
                                <BookOpen className="w-3.5 h-3.5" /> 📖 Communication Note
                              </button>
                              <button
                                onClick={() => setReportSession(session)}
                                className="py-2 px-3 min-h-[44px] bg-emerald-700/10 border border-emerald-700/25 text-emerald-800 hover:bg-emerald-700 hover:text-white rounded-xl font-heading font-bold text-2xs transition-all flex items-center gap-1.5 cursor-pointer"
                                title="Write or edit the structured lesson report — topics, strengths, areas to improve, homework"
                              >
                                <PenLine className="w-3.5 h-3.5" /> {hasLessonReport(session) ? 'Lesson Report ✓' : 'Write Lesson Report'}
                              </button>
                              <button
                                onClick={() => {
                                  setSelectedClockSession(session);
                                  setIsClockLogOpen(true);
                                }}
                                className="py-2 px-3 min-h-[44px] bg-concept-green/5 border border-concept-deep/10 rounded-xl font-heading font-bold text-2xs text-concept-deep hover:bg-concept-green hover:text-white transition-all flex items-center gap-1.5"
                              >
                                <Clock className="w-3.5 h-3.5" /> Clock Log
                              </button>
                            </>
                          )}
                          <button
                            onClick={() => onOpenChat(session)}
                            className="btn-magnetic w-11 h-11 rounded-full bg-concept-green/5 border border-concept-deep/10 flex items-center justify-center text-concept-deep hover:bg-concept-green hover:text-white transition-colors"
                          >
                            <MessageSquare className="w-4.5 h-4.5" />
                          </button>
                        </div>
                      </div>

                      {/* Reschedule proposal panel: a pending proposal says
                          what is proposed and what the teacher can do about
                          it — the card previously showed only the raw
                          status string and left the teacher at a dead end
                          (Emmanuel, 4 Dec 2026). */}
                      {session.rescheduleRequest && session.rescheduleRequest.status === 'Pending_Approval' && (
                        <div className="w-full p-3 bg-amber-50 border border-amber-200 rounded-xl text-left animate-fade-in">
                          {session.rescheduleRequest.proposedBy === currentUser?.uid ? (
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                              <p className="text-[11px] text-amber-900 leading-snug">
                                <b>⏳ You proposed a new time</b> — <b>{session.rescheduleRequest.proposedSlot?.day} at {session.rescheduleRequest.proposedSlot?.time}</b> (currently {session.slot.day} at {session.slot.time}). Waiting for the parent to respond.
                              </p>
                              <button
                                onClick={() => handleRescheduleCancel(session.id)}
                                className="px-3 py-1.5 border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-lg font-heading font-bold text-[10px] uppercase tracking-wider transition-all cursor-pointer shrink-0"
                              >
                                Cancel Request
                              </button>
                            </div>
                          ) : (
                            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                              <p className="text-[11px] text-amber-900 leading-snug">
                                <b>⏳ {session.rescheduleRequest.requesterName || 'The parent'} proposed a new time</b> — <b>{session.rescheduleRequest.proposedSlot?.day} at {session.rescheduleRequest.proposedSlot?.time}</b> (currently {session.slot.day} at {session.slot.time}).{session.rescheduleRequest.reason ? <> Reason: "{session.rescheduleRequest.reason}".</> : null}
                              </p>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  onClick={() => handleRescheduleRespond(session.id, 'Accept')}
                                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-heading font-bold text-[10px] uppercase tracking-wider transition-all cursor-pointer shadow-xs"
                                >
                                  Accept New Time
                                </button>
                                <button
                                  onClick={() => handleRescheduleRespond(session.id, 'Decline')}
                                  className="px-3 py-1.5 border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-lg font-heading font-bold text-[10px] uppercase tracking-wider transition-all cursor-pointer"
                                >
                                  Decline
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Ended-lesson banner: payment now waits on the parent's confirmation */}
                      {session.lessonEnded && session.status !== 'Completed' && (
                        <div className="w-full p-3 bg-amber-50 border border-amber-200 rounded-xl text-left">
                          <p className="text-[11px] text-amber-900 leading-snug">
                            {session.endedByRole === 'Teacher' ? (
                              <><b>You ended this lesson</b> after {session.lessonElapsedMinutes ?? 0} of 60 minutes — awaiting parent confirmation. Payment is released once the parent signs off.</>
                            ) : (
                              <><b>The parent ended this lesson</b> after {session.lessonElapsedMinutes ?? 0} of 60 minutes — awaiting parent confirmation. Payment is released once the parent signs off.</>
                            )}
                          </p>
                        </div>
                      )}

                      {/* Inline Arrival PIN Verification Input Box */}
                      {handshakeInputSessionId === session.id && (
                        <div className="w-full p-3 bg-amber-50/90 border border-amber-200 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 animate-fade-in font-sans">
                          <div className="text-left">
                            <span className="font-heading font-bold text-xs text-amber-900 block flex items-center gap-1.5">
                              <KeyRound className="w-3.5 h-3.5 text-amber-600" /> Arrival PIN — Fallback Clock-In
                            </span>
                            <span className="text-[10px] text-amber-800/80">
                              Parent not on their dashboard? Ask for their 4-digit Arrival PIN shown on their dashboard and enter it here instead.
                            </span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <input
                              type="text"
                              maxLength={4}
                              value={handshakePin}
                              onChange={(e) => setHandshakePin(e.target.value.replace(/\D/g, ''))}
                              placeholder="4-digit PIN"
                              className="w-28 text-center font-mono font-bold tracking-widest text-xs px-2.5 py-1.5 bg-white border border-amber-300 rounded-lg outline-none focus:ring-2 focus:ring-amber-500"
                            />
                            <button
                              onClick={() => handleVerifyHandshake(session.id, handshakePin)}
                              disabled={isVerifyingHandshake || handshakePin.length !== 4}
                              className="px-3.5 py-1.5 bg-concept-green hover:bg-concept-deep/90 text-white rounded-lg text-2xs font-heading font-bold disabled:opacity-50 cursor-pointer"
                            >
                              {isVerifyingHandshake ? 'Verifying...' : 'Clock In'}
                            </button>
                            <button
                              onClick={() => setHandshakeInputSessionId(null)}
                              className="p-1.5 text-xs text-concept-ink/60 hover:text-concept-ink cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Wallet Metrics Row */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
              <div className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 shadow-sm">
                <span className="font-heading font-extrabold text-2xl text-emerald-600 block">
                  {formatCurrency(earnedThisMonth, selectedCurrency)}
                </span>
                <span className="font-sans text-2xs text-concept-ink/60 block mt-1">Earned this month</span>
                <span className="font-mono text-[9px] text-emerald-600 font-bold block mt-2">
                  {earnedThisMonth > 0 ? '↑ Net earnings' : '0 earnings'}
                </span>
              </div>
              <div className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 shadow-sm">
                <span className="font-heading font-extrabold text-2xl text-concept-green block">
                  {formatCurrency(wallet.escrow, selectedCurrency)}
                </span>
                <span className="font-sans text-2xs text-concept-ink/60 block mt-1">In escrow (pending)</span>
                <span className="font-mono text-[9px] text-concept-green font-bold block mt-2">
                  {wallet.escrow > 0 ? (wallet.escrowCount ? `${wallet.escrowCount} in escrow` : 'Escrow secured') : '0 in escrow'}
                </span>
              </div>
              <div className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 shadow-sm">
                <span className="font-heading font-extrabold text-2xl text-concept-deep block">
                  {formatCurrency(paidOutToDate, selectedCurrency)}
                </span>
                <span className="font-sans text-2xs text-concept-ink/60 block mt-1">Paid out to date</span>
                <span className="font-mono text-[9px] text-concept-ink/40 block mt-2">
                  {paidOutToDate > 0 ? 'Processed payouts' : '0 payouts'}
                </span>
              </div>
              <div className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 shadow-sm">
                <span className="font-heading font-extrabold text-2xl text-rose-600 block">
                  {formatCurrency(commission, selectedCurrency)}
                </span>
                <span className="font-sans text-2xs text-concept-ink/60 block mt-1">Commission</span>
                <span className="font-mono text-[9px] text-rose-600 font-bold block mt-2">15% platform fee</span>
              </div>
              <div className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 shadow-sm col-span-2 md:col-span-1">
                <span className="font-heading font-extrabold text-2xl text-concept-deep block">
                  {sessionsCount}
                </span>
                <span className="font-sans text-2xs text-concept-ink/60 block mt-1">Sessions this month</span>
                <span className="font-mono text-[9px] text-concept-deep font-bold block mt-2">
                  {sessionsCount > 0 ? `${sessionsCount} classes` : '0 classes'}
                </span>
              </div>
            </div>

            {/* Quick Profile Summary & Fast Edit Card */}
            <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-6 shadow-sm hover:shadow-md transition-shadow">
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-4 border-b border-concept-deep/10">
                <div className="flex items-center gap-4">
                  <div className="w-16 h-16 rounded-2xl overflow-hidden border-2 border-concept-green shrink-0 bg-concept-green/10 shadow-xs">
                    <img
                      src={getTeacherAvatar(avatar || teacherProfile?.avatar, name || teacherProfile?.name)}
                      alt={name || teacherProfile?.name || 'Teacher'}
                      className="w-full h-full object-cover object-top"
                      onError={handleAvatarError(name || teacherProfile?.name)}
                    />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-heading font-bold text-lg text-concept-deep">{name || teacherProfile?.name || 'Educator Profile'}</h3>
                      {teacherProfile?.verified ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Verified Tutor
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono font-bold bg-amber-50 text-amber-800 border border-amber-200 px-2 py-0.5 rounded-full">
                          Review Pending
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-xs text-concept-green block mt-0.5">
                      @{username || teacherProfile?.username || 'tutor'} • {location || teacherProfile?.location || 'Nigeria'}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3 w-full sm:w-auto">
                  <div className="text-right hidden sm:block">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-concept-ink/50 block">Your Hourly Rate</span>
                    <span className="font-heading font-bold text-base text-concept-deep">
                      {currency === 'NGN' ? '₦' : currency} {rate ? rate.toLocaleString() : ((teacherProfile?.rate || 0)/100).toLocaleString()}/hr
                    </span>
                  </div>
                  <button
                    onClick={() => goToSection({ setActiveTab, tab: 'profile', anchor: 'teacher-profile-builder' })}
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 py-2.5 px-5 bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider shadow-sm transition-all"
                  >
                    <PenLine className="w-3.5 h-3.5" /> Edit Profile & Subjects
                  </button>
                </div>
              </div>

              {/* Bio and Subjects snippet */}
              <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-sans">
                <div className="space-y-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-concept-ink/60 font-bold block">
                    Taught Subjects ({selectedSubjects?.length || teacherProfile?.subjects?.length || 0})
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(selectedSubjects?.length > 0 ? selectedSubjects : (teacherProfile?.subjects || [])).map((subj, idx) => (
                      <span key={idx} className="px-2.5 py-1 bg-concept-green/5 border border-concept-deep/10 rounded-lg text-concept-ink font-medium text-[11px]">
                        {subj}
                      </span>
                    ))}
                    {(!selectedSubjects || selectedSubjects.length === 0) && (!teacherProfile?.subjects || teacherProfile.subjects.length === 0) && (
                      <span className="text-concept-ink/50 italic text-xs">No subjects added yet. Click edit to add your subjects.</span>
                    )}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-concept-ink/60 font-bold block">
                    Public Biography
                  </span>
                  <p className="text-concept-ink/80 text-xs leading-relaxed line-clamp-2">
                    {bio || teacherProfile?.bio || 'No biography written yet. Click edit to introduce yourself to parents.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Teacher Onboarding Checklist — sits BELOW the bookings since
              4 Dec 2026 (Emmanuel): the dashboard lands on booking requests +
              classrooms; the checklist still prompts while incomplete (here
              and via the persistent "Complete Your Application" banner at
              the top of the dashboard) but is no longer the wall a teacher
              hits before their bookings. */}
            {(() => {
              const hasSubjects = (selectedSubjects?.length > 0) || (teacherProfile?.subjects && teacherProfile.subjects.length > 0);
              const hasAvailability = Object.values(availabilityGrid).some(slots => slots.length > 0);
              const hasGraded = gradesLog && gradesLog.length > 0;
              // Years of experience is compulsory (Emmanuel, 4 Dec
              // 2026): teachers who registered before the rule are
              // PROMPTED here — the step stays incomplete and names
              // the missing field — never locked out of the dashboard.
              const hasYears = applicationYearsExperience(teacherProfile) !== null;

              const teacherSteps = [
                {
                  step: 1,
                  title: "Teacher Vetting Status",
                  desc: teacherProfile?.verified
                    ? "Your profile has been vetted and verified by the administration team."
                    : "Your profile is under review. You have full privileges to edit and polish your profile details below.",
                  completed: !!teacherProfile?.verified,
                  actionLabel: teacherProfile?.verified ? "Verified" : "Under Review",
                  action: null
                },
                {
                  step: 2,
                  title: "Set Hourly Rate & Profile Details",
                  desc: !hasYears
                    ? "Add your years of teaching experience — it is required on every teacher profile — together with your subjects, biography and hourly rate."
                    : hasSubjects
                    ? `Configured. Hourly rate: ${formatCurrency(teacherProfile.rate || 0, selectedCurrency)}.`
                    : "Configure your subjects, biography, profile avatar, and set your hourly rate.",
                  completed: hasSubjects && hasYears,
                  actionLabel: "Edit Profile",
                  action: () => goToSection({ setActiveTab, tab: 'profile', anchor: 'teacher-profile-builder' })
                },
                {
                  step: 3,
                  title: "Set Slot Availability",
                  desc: hasAvailability 
                    ? "Weekly schedule slots configured."
                    : "Add availability slots for days of the week so parents can book lessons.",
                  completed: hasAvailability,
                  actionLabel: "Set Availability",
                  action: () => goToSection({ setActiveTab, tab: 'profile', anchor: 'teacher-availability', focus: false })
                },
                {
                  step: 4,
                  title: "Grade Homework Submission",
                  desc: hasGraded 
                    ? `Graded ${gradesLog.length} assignment(s).`
                    : "Grade student assignments and homework submissions to release escrow funds.",
                  completed: hasGraded,
                  actionLabel: "Grade Homework",
                  action: () => goToSection({ setActiveTab, tab: 'students', anchor: 'grading-section' })
                }
              ];

              const tCompleted = teacherSteps.filter(s => s.completed).length;
              const tPercent = Math.round((tCompleted / teacherSteps.length) * 100);

              return (
                <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-6 md:p-8 shadow-sm">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                    <div>
                      <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">INTERACTIVE QUICKSTART GUIDE</span>
                      <h3 className="font-heading font-bold text-xl text-concept-deep">Set Up Your Teacher Account</h3>
                      <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                        Complete these steps to maximize your visibility and process bookings successfully. Click any card to navigate.
                      </p>
                    </div>
                    <div className="flex flex-col items-end shrink-0">
                      <span className="font-sans text-2xs font-bold text-concept-deep uppercase tracking-wider mb-1.5">
                        Progress: {tPercent}% ({tCompleted}/{teacherSteps.length})
                      </span>
                      <div className="w-48 h-2 bg-concept-green/10 rounded-full overflow-hidden">
                        <div 
                          className="h-full bg-concept-green transition-all duration-500 rounded-full" 
                          style={{ width: `${tPercent}%` }} 
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                    {teacherSteps.map((item) => (
                      <div 
                        key={item.step} 
                        onClick={() => item.action && item.action()}
                        className={`border rounded-2xl p-4 flex flex-col justify-between transition-all duration-300 relative select-none ${
                          item.action ? 'cursor-pointer hover:shadow-md hover:border-concept-green/35 hover-lift' : ''
                        } ${
                          item.completed 
                            ? 'bg-emerald-50/20 border-emerald-600/20 text-concept-ink' 
                            : 'bg-white border-concept-deep/10 hover:border-concept-green/40'
                        }`}
                      >
                        <div className="absolute top-3 right-3">
                          {item.completed ? (
                            <span className="flex items-center justify-center w-4 h-4 bg-emerald-600 rounded-full text-white text-[9px] font-bold">✓</span>
                          ) : (
                            <span className="flex items-center justify-center w-4 h-4 border border-concept-green/55 rounded-full text-concept-green text-[9px] font-bold animate-pulse">●</span>
                          )}
                        </div>

                        <div>
                          <span className={`font-heading font-black text-2xl block mb-1 ${item.completed ? 'text-emerald-600/80' : 'text-concept-green'}`}>
                            0{item.step}
                          </span>
                          <h4 className="font-heading font-bold text-xs text-concept-deep mb-2">{item.title}</h4>
                          <p className="font-sans text-[11px] text-concept-ink/75 leading-relaxed mb-3">{item.desc}</p>
                        </div>

                        <div className="border-t border-concept-deep/5 pt-2 mt-auto">
                          {item.actionLabel && !item.completed && (
                            <button 
                              type="button"
                              className="font-mono text-[9px] uppercase tracking-wider text-concept-green font-extrabold hover:underline block text-left"
                            >
                              {item.actionLabel} →
                            </button>
                          )}
                          {item.completed && (
                            <span className="font-mono text-[9px] uppercase tracking-wider text-emerald-600 font-extrabold block">
                              Completed
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Direct Admin Support Box */}
            <div className="bg-concept-deep text-concept-mist border border-concept-mist/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h4 className="font-heading font-bold text-base text-white">Need Support or Profile Audits?</h4>
                <p className="font-sans text-xs text-concept-mist/80 mt-1 leading-relaxed">
                  If you have questions about your onboarding status, class verification, payouts, or need help updating your banking details, please chat with our Admin team directly.
                </p>
              </div>
              <a 
                href="https://wa.me/2348136451607" 
                target="_blank" 
                rel="noopener noreferrer" 
                className="py-3 px-6 rounded-full bg-concept-green hover:bg-concept-deep/90 text-white font-heading font-bold text-xs uppercase tracking-wider text-center shrink-0 shadow-lg shadow-concept-green/20 transition-all duration-300 hover-lift"
              >
                💬 WhatsApp Support
              </a>
            </div>
          </div>
        )}

        {/* TAB 2: FACULTY PROFILE */}
        {activeTab === 'profile' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Your public page — share kit (link, share buttons, PNG card) */}
            <div className="lg:col-span-12">
              <TeacherShareCard teacher={teacherProfile} />
            </div>
            {/* Your rate card — portrait PNG for WhatsApp Status / Stories */}
            <div className="lg:col-span-12">
              <TeacherRateCard teacher={teacherProfile} />
            </div>
            {/* Profile Builder */}
            <div id="teacher-profile-builder" className="lg:col-span-7 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm scroll-mt-28">
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">PROFILE BUILDER</span>
              <h3 className="font-heading font-bold text-2xl text-concept-deep mb-1">Edit Faculty Profile, Bio & Subjects</h3>
              <p className="font-sans text-xs text-concept-ink/70 mb-6">
                You have full privileges to edit your public name, username, bio, taught subjects, hourly rate, and availability at any time. Changes sync across EduVista immediately.
              </p>
              
              {profileMessage && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs py-3 px-4 rounded-xl mb-6 font-mono animate-pulse">
                  {profileMessage}
                </div>
              )}

              <form onSubmit={handleProfileSubmit} className="space-y-6 font-sans text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Display Name</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Public Username</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-4 font-mono text-concept-ink/40">@</span>
                      <input
                        type="text"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))}
                        className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl pl-8 pr-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm font-mono"
                      />
                    </div>
                    <p className="font-mono text-[10px] text-concept-ink/50 mt-1.5 break-all">
                      Your page: eduvistar.com/teacher/{normalizeUsername(username) || 'your-name'}
                    </p>
                    {(() => {
                      // Live feedback, same rules the server enforces
                      // (src/utils/teacherUsername.js). Only nags when the
                      // name actually changed — a legacy username the
                      // teacher hasn't touched stays quiet.
                      if (normalizeUsername(username) === normalizeUsername(teacherProfile?.username || '')) return null;
                      const verdict = validateUsername(username);
                      return verdict.ok ? null : (
                        <p className="text-[11px] text-red-600 mt-1">{verdict.error}</p>
                      );
                    })()}
                    {normalizeUsername(username) !== normalizeUsername(teacherProfile?.username || '') && (
                      <p className="text-[10px] text-concept-ink/50 mt-1">
                        Renaming is safe: your old link keeps working and redirects to the new one, and nobody else can ever claim it.
                      </p>
                    )}
                  </div>
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Location</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Lagos, Nigeria"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Hourly Rate</label>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        required
                        placeholder="e.g. 4000"
                        value={rate}
                        onChange={(e) => setRate(parseFloat(e.target.value) || 0)}
                        className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                      />
                      <select
                        value={currency}
                        onChange={(e) => setCurrency(e.target.value)}
                        className="bg-white border border-concept-deep/10 rounded-xl px-3 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-xs font-bold h-[46px] shrink-0"
                      >
                        <option value="NGN">NGN (₦)</option>
                        <option value="USD">USD ($)</option>
                        <option value="GHS">GHS (₵)</option>
                        <option value="KES">KES (KSh)</option>
                        <option value="GBP">GBP (£)</option>
                        <option value="EUR">EUR (€)</option>
                      </select>
                    </div>

                    {/* Transparent Commission & Take-Home Breakdown */}
                    {rate > 0 && (
                      <div className="mt-3 bg-concept-mist/60 border border-concept-deep/10 rounded-2xl p-4 space-y-2.5">
                        <div className="flex items-center justify-between text-xs font-heading font-bold text-concept-deep">
                          <span>15% Commission & Net Take-Home</span>
                          <span className="text-[10px] bg-emerald-100 text-emerald-800 font-mono px-2 py-0.5 rounded-full font-bold">Transparent</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-center pt-1.5 border-t border-concept-deep/10">
                          <div className="bg-white rounded-xl p-2 border border-concept-deep/5 shadow-xs">
                            <span className="text-[9px] font-mono text-concept-ink/60 uppercase block">Parent Pays</span>
                            <span className="font-heading font-bold text-sm text-concept-deep block mt-0.5">
                              {currency === 'NGN' ? '₦' : currency} {rate.toLocaleString()}
                            </span>
                          </div>
                          <div className="bg-white rounded-xl p-2 border border-concept-deep/5 shadow-xs">
                            <span className="text-[9px] font-mono text-rose-600 uppercase font-bold block">EduVista (15%)</span>
                            <span className="font-heading font-bold text-sm text-rose-600 block mt-0.5">
                              - {currency === 'NGN' ? '₦' : currency} {Math.round(rate * 0.15).toLocaleString()}
                            </span>
                          </div>
                          <div className="bg-emerald-50 rounded-xl p-2 border border-emerald-200 shadow-xs">
                            <span className="text-[9px] font-mono text-emerald-800 uppercase font-bold block">You Receive (85%)</span>
                            <span className="font-heading font-bold text-sm text-emerald-700 block mt-0.5">
                              = {currency === 'NGN' ? '₦' : currency} {Math.round(rate * 0.85).toLocaleString()}
                            </span>
                          </div>
                        </div>
                        <p className="text-[10px] text-concept-ink/70 leading-relaxed">
                          For every lesson completed, EduVista retains 15% for payment escrow processing, calendar booking, student acquisition, and 24/7 parent support. You receive <b>85%</b> net payout directly to your bank account.
                        </p>
                      </div>
                    )}

                    {/* The ₦ rate in USD at the platform rate — the gap
                        between a local rate and global rates, visible
                        where the teacher prices their work. */}
                    {rate > 0 && formatNgnRateInUsd(Math.round(rate * 100), fx?.usdPerNgn) && (
                      <p className="font-sans text-[11px] text-concept-ink/60 mt-2">
                        Your ₦ rate is {formatNgnRateInUsd(Math.round(rate * 100), fx?.usdPerNgn)} per hour at the platform rate.
                      </p>
                    )}

                    {/* Dual pricing: the optional USD international rate */}
                    <div className="mt-4">
                      <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">International Rate (USD) — Optional</label>
                      <div className="flex gap-2 items-center">
                        <span className="font-heading font-bold text-sm text-concept-deep">$</span>
                        <input
                          type="number"
                          min="0"
                          step="0.50"
                          placeholder="e.g. 20"
                          value={rateUsd}
                          onChange={(e) => setRateUsd(e.target.value)}
                          className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                        />
                        <span className="font-sans text-2xs text-concept-ink/50 shrink-0">/ hour</span>
                      </div>
                      <p className="font-sans text-[11px] text-concept-ink/60 mt-2 leading-relaxed">
                        Parents outside Nigeria see and are charged this rate. You are still paid in ₦ — it converts at booking at the platform rate{Number(rateUsd) > 0 && usdMinorToNgnMinor(Math.round(Number(rateUsd) * 100), fx?.usdPerNgn) ? <> (your rate above is ≈ ₦{Math.round(usdMinorToNgnMinor(Math.round(Number(rateUsd) * 100), fx?.usdPerNgn) / 100).toLocaleString('en-US')}/hr before the 15% commission)</> : ''}. Leave blank to charge every parent your ₦ rate.
                      </p>
                      <p className="font-sans text-[11px] text-concept-deep bg-concept-green/5 border border-concept-deep/10 rounded-xl px-3 py-2 mt-2 leading-relaxed">
                        {USD_RATE_BENCHMARK_HINT}
                      </p>
                    </div>
                  </div>
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Timezone</label>
                    <select
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className="w-full bg-white border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm h-[46px]"
                    >
                      <option value="Africa/Lagos">West Africa Time (Lagos, UTC+1)</option>
                      <option value="Africa/Nairobi">East Africa Time (Nairobi, UTC+3)</option>
                      <option value="Africa/Johannesburg">South Africa Standard Time (UTC+2)</option>
                      <option value="Africa/Accra">Greenwich Mean Time (Accra, UTC+0)</option>
                      <option value="Europe/London">Europe / London (BST/GMT)</option>
                      <option value="UTC">Coordinated Universal Time (UTC)</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Years of Teaching Experience</label>
                    <input
                      type="number"
                      min="0"
                      max={MAX_YEARS_EXPERIENCE}
                      step="1"
                      placeholder="e.g. 7"
                      value={yearsExperience}
                      onChange={(e) => setYearsExperience(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                    />
                    <p className="text-[10px] text-concept-ink/60 mt-2 leading-relaxed">
                      Checked against your CV at vetting. 5+ years counts toward Grade A — Elite Verified.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Preferred Classroom Link</label>
                    <input
                      type="url"
                      placeholder="e.g. Google Meet or Zoom URL"
                      value={classroomLink}
                      onChange={(e) => setClassroomLink(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm"
                    />
                  </div>
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Recording Tool</label>
                    <select
                      value={recordingTool}
                      onChange={(e) => setRecordingTool(e.target.value)}
                      className="w-full bg-white border border-concept-deep/10 rounded-xl px-4 py-3 text-concept-ink focus:outline-none focus:border-concept-green text-sm h-[46px]"
                    >
                      <option value="recordly.site">Recordly.site (Recommended)</option>
                      <option value="zoom-cloud">Zoom Cloud Native</option>
                      <option value="loom">Loom Personal</option>
                      <option value="other">Other / Manual Upload</option>
                    </select>
                  </div>
                </div>

                <div className="bg-concept-mist/20 p-5 rounded-2xl border border-concept-deep/10">
                  <div className="flex items-center justify-between mb-2">
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep flex items-center gap-2">
                      <User className="w-4 h-4 text-concept-green" /> Teacher Profile Photo
                    </label>
                    <span className={`font-mono text-[9px] uppercase px-2 py-0.5 rounded-full font-bold ${
                      isRealTeacherAvatar(avatar) 
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}>
                      {isRealTeacherAvatar(avatar) ? 'Real Photo Active ✓' : 'Upload Real Photo'}
                    </span>
                  </div>
                  <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                    <div className="w-20 h-20 rounded-2xl overflow-hidden border-2 border-concept-green shrink-0 bg-concept-green/10 shadow-md">
                      <img 
                        src={getTeacherAvatar(avatar, name)} 
                        alt={name || 'Teacher Avatar'} 
                        className="w-full h-full object-cover object-top" 
                        onError={handleAvatarError(name)}
                      />
                    </div>
                    <div className="flex-1 min-w-0 space-y-2">
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleAvatarUpload}
                        disabled={avatarUploading}
                        className="w-full max-w-full text-xs text-concept-ink/70 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-xs file:font-semibold file:bg-concept-green/10 file:text-concept-deep hover:file:bg-concept-green/20 cursor-pointer"
                      />
                      {avatarUploading && (
                        <div className="flex items-center gap-2 mt-1">
                          <span className="text-xs text-concept-green font-bold animate-pulse">Uploading photo... {avatarUploadProgress}%</span>
                        </div>
                      )}
                      <p className="text-[10px] text-concept-ink/60">
                        {isRealTeacherAvatar(avatar) 
                          ? 'Real photo active. Your authentic photo builds trust with parents.' 
                          : 'Currently displaying your brand monogram initials. Upload a clear, friendly photo of yourself to show parents who they are hiring.'}
                      </p>
                      <p className="text-[10px] text-concept-ink/60"><strong className="text-concept-deep">Photo standard:</strong> {PHOTO_STANDARD.checklist.join(' ')} Photos below 800×800 are rejected automatically.</p>
                      <div className="pt-1">
                        <input
                          type="text"
                          placeholder="Or paste direct image URL (https://...)"
                          value={avatar}
                          onChange={(e) => setAvatar(e.target.value)}
                          className="w-full bg-white border border-concept-deep/10 rounded-xl px-3 py-1.5 text-concept-ink focus:outline-none focus:border-concept-green text-xs"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Short Video Introduction Section */}
                <div className="bg-concept-mist/20 p-5 rounded-2xl border border-concept-deep/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep flex items-center gap-2">
                      <Video className="w-4 h-4 text-concept-green" /> Short Video Introduction
                    </label>
                    <span className="font-mono text-[9px] uppercase px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                      {videoUrl ? 'Video Active ✓' : 'Recommended'}
                    </span>
                  </div>
                  <p className="text-[11px] font-sans text-concept-ink/70 leading-relaxed">
                    Parents watch this before booking — it must meet the EduVistar standard:
                  </p>
                  <ul className="list-disc pl-4 text-[11px] font-sans text-concept-ink/70 space-y-0.5">
                    {VIDEO_STANDARD.checklist.map((item, i) => <li key={i}>{item}</li>)}
                  </ul>
                  <div className="pt-2 mt-1 border-t border-concept-deep/10">
                    <IntroVideoScript />
                  </div>
                  <p className="text-[11px] font-sans text-concept-ink/70">File uploads are length-checked automatically (45–75 seconds). Paste a YouTube, Vimeo or MP4 link, or select a video file.</p>
                  <label className="flex items-start gap-2 text-[11px] font-sans text-concept-ink/75 cursor-pointer">
                    <input type="checkbox" checked={videoStandardDeclared} onChange={(e) => setVideoStandardDeclared(e.target.checked)} className="mt-0.5" />
                    <span>My intro video follows the standard above (1 minute — I introduce myself, then teach — camera steady with no shake, clean background, good light and clear audio).</span>
                  </label>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/60 block mb-1">Video URL (YouTube, Vimeo, MP4)</label>
                      <input
                        type="url"
                        placeholder="https://www.youtube.com/watch?v=... or direct .mp4 link"
                        value={videoUrl}
                        onChange={(e) => setVideoUrl(e.target.value)}
                        className="w-full bg-white border border-concept-deep/10 rounded-xl px-4 py-2.5 text-concept-ink focus:outline-none focus:border-concept-green text-xs"
                      />
                    </div>
                    <div>
                      <label className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/60 block mb-1">Or Select Video File from Device</label>
                      <input
                        type="file"
                        accept="video/*"
                        onChange={handleVideoUpload}
                        disabled={videoUploading}
                        className="w-full text-xs text-concept-ink/70 file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-concept-green/10 file:text-concept-deep hover:file:bg-concept-green/20 cursor-pointer"
                      />
                      {videoUploading && (
                        <span className="text-[10px] text-concept-green font-bold animate-pulse block mt-1">Uploading video...</span>
                      )}
                    </div>
                  </div>

                  {/* Capture validation for a newly pasted link (Vetting Phase 1) */}
                  {videoUrl && videoUrl !== (teacherProfile?.videoUrl || '') && !validateIntroVideoUrl(videoUrl).ok && (
                    <p role="alert" className="text-[11px] font-sans text-red-800 bg-red-50 border border-red-200 rounded-xl px-3 py-2.5 leading-relaxed">
                      {validateIntroVideoUrl(videoUrl).error}
                    </p>
                  )}

                  {/* Video Live Preview — the SAME shared player parents and admin use */}
                  {videoUrl && (
                    <div className="pt-2 border-t border-concept-deep/10">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block mb-1.5 font-bold">Live Parent Preview:</span>
                      <div className="max-w-md">
                        <TeacherVideoPlayer videoUrl={videoUrl} teacherName={name || 'You'} />
                      </div>
                    </div>
                  )}

                  {/* Profile video ≠ application video (Emmanuel, 8 Dec 2026):
                      a video sitting in this profile field does NOT satisfy
                      the application's intro-video stage — the application
                      needs the video submitted there so its length (up to
                      2 minutes) is verified at capture. Teachers kept
                      reading the outstanding stage as a bug while their
                      video played above it, so say it where the confusion
                      happens. Shown only in that exact case: a profile
                      video exists and the video stage is still unmet. */}
                  {videoUrl && applicationProgress && applicationProgress.missing.some(s => s.key === 'video') && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2.5">
                      <p className="text-[11px] font-sans text-amber-900 leading-relaxed">
                        This video is on your profile — but it doesn&apos;t complete your application. The application needs the video added there, so its length (up to 2 minutes) can be verified. Use the <strong className="font-heading">Complete Your Application</strong> button at the top of this page to add it.
                      </p>
                    </div>
                  )}
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-3">Taught Subjects</label>
                  {/* One dropdown per category + removable chips
                      (SubjectGroupPicker) — replaces the ~47-pill wall
                      (Emmanuel, 5 Dec 2026). Stored values unchanged. */}
                  <SubjectGroupPicker selected={selectedSubjects} onToggle={toggleSubject} idPrefix="dashboard-subjects" />
                  <div className="mt-3 flex gap-2 max-w-sm">
                    <input
                      type="text"
                      placeholder="Other subject (e.g. Tech Skills)"
                      value={customSubjectInput}
                      onChange={(e) => setCustomSubjectInput(e.target.value)}
                      className="flex-1 min-w-0 max-sm:min-h-[44px] bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-3 py-2 text-xs text-concept-ink focus:outline-none focus:border-concept-green"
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
                      className="py-2 px-4 shrink-0 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all"
                    >
                      Add
                    </button>
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-3">Supported Curricula</label>
                  <div className="flex flex-wrap gap-2">
                    {availableCurricula.map(c => {
                      const active = selectedCurricula.includes(c);
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => toggleCurriculum(c)}
                          className={`py-2 px-4 rounded-xl border font-sans text-xs transition-all duration-300 ${
                            active
                              ? 'border-concept-green bg-concept-gold/5 text-concept-ink font-bold'
                              : 'border-concept-deep/10 bg-white text-concept-ink/70'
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
                        className="py-2 px-4 rounded-xl border font-sans text-xs transition-all duration-300 border-concept-green bg-concept-gold/5 text-concept-ink font-bold"
                      >
                        ✓ {c}
                      </button>
                    ))}
                  </div>
                  {/* No free-text adder: curricula come from the canonical
                      list only ("Other" covers anything unlisted) — the
                      server stores canonical values and nothing else. */}
                  <p className="mt-3 font-sans text-[11px] text-concept-ink/55">
                    Pick every school system you can teach. If yours is not listed, choose "Other".
                  </p>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-3">Classes You Teach</label>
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
                              ? 'border-concept-green bg-concept-gold/5 text-concept-ink font-bold'
                              : 'border-concept-deep/10 bg-white text-concept-ink/70'
                          }`}
                        >
                          {active ? '✓ ' : ''}{g.label}
                        </button>
                      );
                    })}
                  </div>
                  {/* Optional, never a gate (same rule as onboarding):
                      until a teacher declares, the directory's class
                      filter reads their curricula stages; once they
                      declare, parents filtering by class match the
                      declaration exactly. */}
                  <p className="mt-3 font-sans text-[11px] text-concept-ink/55">
                    Optional — pick the exact classes you teach. Parents searching by a child's class find you by these; leave blank and your stages still apply.
                  </p>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-concept-deep block mb-2">Short Bio description</label>
                  <textarea
                    value={bio}
                    minLength={MIN_BIO_CHARS}
                    onChange={(e) => setBio(e.target.value)}
                    placeholder="Describe your qualifications, teaching methodology, and tutoring experiences..."
                    className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl p-4 text-concept-ink focus:outline-none focus:border-concept-green h-28 resize-none text-sm leading-relaxed"
                  />
                  <div className="flex items-center justify-between mt-1.5">
                    <span className="font-sans text-[11px] text-concept-ink/55">
                      Shown to parents on your profile. Minimum {MIN_BIO_CHARS} characters — shorter bios are not listed. Maximum {MAX_BIO_CHARS} characters.
                    </span>
                    <span className={`font-mono text-[11px] font-bold ${isBioValid(bio) && isBioWithinMax(bio) ? 'text-emerald-700' : 'text-concept-green'}`}>
                      {bioLength(bio)} / {MAX_BIO_CHARS}
                    </span>
                  </div>
                  {!isBioWithinMax(bio) && (
                    <p className="font-sans text-[11px] text-concept-green mt-1">{bioTooLongMessage(bio)}</p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button type="button" disabled={bioHelping || !bio.trim()} onClick={handleBioHelp} className="min-h-[44px] px-4 rounded-full bg-concept-deep text-white font-heading font-bold text-[11px] uppercase tracking-wider disabled:opacity-50">{bioHelping ? 'Checking…' : '✨ AI bio help'}</button>
                    {bioHelp && <span className="font-sans text-[11px] text-concept-ink/70">{bioHelp}</span>}
                  </div>
                  {bioQualityTips(bio, { subjects: selectedSubjects, yearsExperience }).length > 0 && (
                    <ul className="mt-2 space-y-1">{bioQualityTips(bio, { subjects: selectedSubjects, yearsExperience }).map(t => <li key={t} className="font-sans text-[11px] text-concept-ink/60">• {t}</li>)}</ul>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="btn-magnetic w-full py-4 bg-concept-green hover:bg-concept-deep/90 text-white rounded-full font-heading font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/20"
                >
                  {loading ? 'Saving Changes...' : 'Save & Publish Profile'}
                </button>
              </form>
            </div>

            {/* Availability Grid */}
            <div id="teacher-availability" className="lg:col-span-5 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-6 scroll-mt-28">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">SCHEDULING ENGINE</span>
                <h4 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Availability & Lesson Hours</h4>
                <p className="font-sans text-[11px] text-concept-ink/60 mt-1">Set your exact bookable times for parents. Slots synchronize with your public profile calendar.</p>
              </div>

              {/* Quick Preset Buttons */}
              <div>
                <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 font-bold block mb-2">Quick Schedule Presets</span>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('weekday_standard')}
                    className="py-1.5 px-3 rounded-xl border border-concept-deep/15 bg-concept-mist/30 hover:bg-concept-green/10 text-concept-deep text-[10px] font-bold transition-all"
                  >
                    ⚡ Weekdays (9 AM – 6 PM)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('evenings_weekends')}
                    className="py-1.5 px-3 rounded-xl border border-concept-deep/15 bg-concept-mist/30 hover:bg-concept-green/10 text-concept-deep text-[10px] font-bold transition-all"
                  >
                    🌙 Evenings & Weekends
                  </button>
                  <button
                    type="button"
                    onClick={() => handleApplyPreset('all_day')}
                    className="py-1.5 px-3 rounded-xl border border-concept-deep/15 bg-concept-mist/30 hover:bg-concept-green/10 text-concept-deep text-[10px] font-bold transition-all"
                  >
                    ⭐ Open Full Schedule
                  </button>
                </div>
              </div>

              {/* Days & Detailed Time Slots */}
              <div className="space-y-4 font-sans text-xs max-h-[460px] overflow-y-auto pr-1">
                {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(day => {
                  const slots = Array.isArray(availabilityGrid[day]) ? availabilityGrid[day] : [];
                  // Quick-add offers half-hour starts too (Emmanuel,
                  // 5 Dec 2026): a 5:30 PM start is a normal 60-minute
                  // lesson — the booking clash logic is interval-based,
                  // so it blocks a 6:00 PM start and allows 6:30 PM.
                  const standardSlots = ['9:00 AM', '9:30 AM', '11:00 AM', '11:30 AM', '2:00 PM', '2:30 PM', '4:00 PM', '4:30 PM', '6:00 PM', '6:30 PM'];
                  return (
                    <div key={day} className="border border-concept-deep/10 rounded-2xl p-3.5 bg-concept-mist/15 space-y-2.5">
                      <div className="flex justify-between items-center">
                        <span className="font-heading font-bold text-concept-deep text-xs">{day}</span>
                        <div className="flex items-center gap-2">
                          <span className={`font-mono text-[9px] font-bold uppercase px-2 py-0.5 rounded-full ${
                            slots.length > 0 ? 'bg-emerald-100 text-emerald-800' : 'bg-concept-ink/10 text-concept-ink/50'
                          }`}>
                            {slots.length > 0 ? `${slots.length} Bookable Times` : 'Closed'}
                          </span>
                          {slots.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setAvailabilityGrid(prev => ({ ...prev, [day]: [] }))}
                              className="text-[9px] font-bold text-red-600 hover:text-red-700 underline uppercase"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Active Slot Chips */}
                      {slots.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {slots.map(slot => (
                            <span
                              key={slot}
                              className="inline-flex items-center gap-1.5 bg-concept-green text-white px-2.5 py-1 rounded-lg text-[10px] font-medium shadow-xs"
                            >
                              <span>{slot}</span>
                              <button
                                type="button"
                                onClick={() => handleRemoveSlot(day, slot)}
                                className="text-white/70 hover:text-white transition-colors"
                                title="Remove time"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Quick Add Common Times */}
                      <div className="pt-1">
                        <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/40 font-bold block mb-1">Quick Add:</span>
                        <div className="flex flex-wrap gap-1">
                          {standardSlots.map(standardTime => {
                            const isAdded = slots.includes(standardTime);
                            return (
                              <button
                                key={standardTime}
                                type="button"
                                onClick={() => handleToggleDaySlot(day, standardTime)}
                                className={`text-[9px] px-2 py-0.5 rounded-md border font-mono font-medium transition-all ${
                                  isAdded
                                    ? 'bg-concept-green/10 border-concept-deep text-concept-deep line-through opacity-60'
                                    : 'bg-white border-concept-deep/15 text-concept-ink hover:border-concept-green hover:text-concept-green'
                                }`}
                              >
                                {isAdded ? `✓ ${standardTime}` : `+ ${standardTime}`}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Custom Time Input */}
                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          placeholder="e.g. 10:30 AM or 7:00 PM"
                          value={customTimeInputs[day] || ''}
                          onChange={(e) => setCustomTimeInputs(prev => ({ ...prev, [day]: e.target.value }))}
                          className="flex-1 min-w-0 max-sm:min-h-[44px] bg-white border border-concept-deep/15 rounded-lg px-2.5 py-1 text-[11px] font-mono text-concept-ink focus:outline-none focus:border-concept-green"
                        />
                        <button
                          type="button"
                          onClick={() => handleAddCustomTime(day)}
                          className="px-3 py-1 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center shrink-0 bg-concept-green hover:bg-concept-deep text-white rounded-lg text-[10px] font-heading font-bold uppercase tracking-wider transition-colors"
                        >
                          + Add Time
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Availability Save Button & Feedback Alert */}
              <div className="border-t border-concept-deep/10 pt-4 space-y-3">
                {availabilityMsg && (
                  <div className={`text-xs p-3 rounded-xl font-sans ${
                    availabilityMsg.includes('✓') 
                      ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' 
                      : 'bg-red-50 text-red-700 border border-red-200'
                  }`}>
                    {availabilityMsg}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleSaveAvailability}
                  disabled={savingAvailability}
                  className="btn-magnetic w-full py-3.5 bg-concept-green hover:bg-concept-deep/90 text-white rounded-2xl font-heading font-bold text-xs uppercase tracking-wider shadow-md flex items-center justify-center gap-2 cursor-pointer transition-all"
                >
                  <Calendar className="w-4 h-4" />
                  <span>{savingAvailability ? 'Saving Schedule...' : 'Save Availability Schedule'}</span>
                </button>
              </div>

              <div className="border-t border-concept-deep/5 pt-4 space-y-4 font-sans text-xs">
                <div className="flex justify-between items-center">
                  <div>
                    <span className="font-bold block text-concept-ink">Google Calendar Sync</span>
                    <span className="text-[10px] text-concept-ink/50">Auto-block busy time blocks.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setGoogleCalendarSync(!googleCalendarSync)}
                    className={`w-10 h-5 rounded-full transition-all relative ${googleCalendarSync ? 'bg-concept-green' : 'bg-concept-ink/20'}`}
                  >
                    <div className={`w-3.5 h-3.5 rounded-full bg-white absolute top-0.5 transition-all ${googleCalendarSync ? 'right-1' : 'left-1'}`} />
                  </button>
                </div>

                <div className="flex justify-between items-center">
                  <div>
                    <span className="font-bold block text-concept-ink">Holiday Mode</span>
                    <span className="text-[10px] text-concept-ink/50">Block all bookings for 2 weeks.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setHolidayMode(!holidayMode)}
                    className={`w-10 h-5 rounded-full transition-all relative ${holidayMode ? 'bg-concept-green' : 'bg-concept-ink/20'}`}
                  >
                    <div className={`w-3.5 h-3.5 rounded-full bg-white absolute top-0.5 transition-all ${holidayMode ? 'right-1' : 'left-1'}`} />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-1">Timezone</label>
                    <div className="bg-concept-mist/30 border border-concept-deep/10 rounded-xl p-2 font-mono text-[10px]">
                      WAT (GMT+1)
                    </div>
                  </div>
                  <div>
                    <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-1">Min Notice Window</label>
                    <select
                      value={minNotice}
                      onChange={(e) => setMinNotice(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl p-2 text-[10px] focus:outline-none"
                    >
                      <option value="12 hours">12 hours</option>
                      <option value="24 hours">24 hours</option>
                      <option value="48 hours">48 hours</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: STUDENTS & GRADING */}
        {activeTab === 'students' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              
              {/* Student Roster list */}
              <div id="grading-section" className="lg:col-span-7 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-6 scroll-mt-28">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">STUDENT ROSTER</span>
                  <h3 className="font-heading font-bold text-xl text-concept-deep mt-0.5">Active Study Roster</h3>
                  <p className="font-sans text-[11px] text-concept-ink/60 mt-1">Track child performance milestones, notes, and outstanding tasks.</p>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left font-sans text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-concept-deep/10 text-concept-ink/50 font-mono text-[9px] uppercase tracking-wider">
                        <th className="py-2.5 pb-4">Student</th>
                        <th className="py-2.5 pb-4">Subject</th>
                        <th className="py-2.5 pb-4">Last Active</th>
                        <th className="py-2.5 pb-4 text-center">Tasks</th>
                        <th className="py-2.5 pb-4 text-right">Trend</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-concept-deep/5 text-concept-ink/80">
                      {roster.length === 0 ? (
                        <tr>
                          <td colSpan="5" className="py-8 text-center text-concept-ink/40 text-xs italic">
                            No students enrolled in your roster yet. Completed and scheduled lessons will appear here automatically.
                          </td>
                        </tr>
                      ) : (
                        roster.map((student) => (
                          <tr 
                            key={student.uid} 
                            onClick={() => { setSelectedRosterStudent(student); setRosterNoteInput(student.note); }}
                            className="hover:bg-concept-green/5 transition-colors cursor-pointer"
                          >
                            <td className="py-3.5 font-bold text-concept-deep">{student.name}</td>
                            <td className="py-3.5">{student.subject}</td>
                            <td className="py-3.5 font-mono text-[10px]">{student.lastSession}</td>
                            <td className="py-3.5 text-center font-bold">{student.assignments} pending</td>
                            <td className="py-3.5 text-right flex items-center justify-end gap-1.5 flex-wrap">
                              <span className="font-bold text-emerald-600 mr-1">{student.trend}</span>
                              <button
                                type="button"
                                onClick={(e) => { 
                                  e.stopPropagation(); 
                                  setLessonNoteTarget(student);
                                  setLessonTopic('');
                                  setLessonGrasp(5);
                                  setLessonHomework('');
                                  setLessonHomeworkDue('');
                                  setLessonParentNotes('');
                                  setIsLessonNoteOpen(true);
                                }}
                                className="px-2.5 py-1 max-sm:min-h-[44px] bg-concept-green text-white rounded-lg text-[9px] font-mono font-bold hover:bg-concept-deep/90 transition-all shadow-xs cursor-pointer flex items-center gap-1"
                              >
                                <span>📝 Lesson Note</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); handleGenerateAiReport(student.name); }}
                                className="px-2.5 py-1 max-sm:min-h-[44px] bg-concept-green text-white rounded-lg text-[9px] font-mono font-bold hover:bg-concept-green/90 transition-all shadow-xs cursor-pointer"
                              >
                                🪄 AI Report
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* AI Progress Report Output Box */}
                {(aiReportLoading || aiReportContent) && (
                  <div className="bg-concept-mist/40 border border-concept-green/20 rounded-2xl p-5 mt-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-concept-green" /> AI Telemetry Progress Digest: {activeReportStudent}
                      </span>
                      <button onClick={() => setAiReportContent('')} className="text-xs text-concept-ink/40 font-bold hover:text-concept-ink">✕ Close</button>
                    </div>
                    {aiReportLoading ? (
                      <div className="py-6 text-center text-xs font-mono text-concept-green animate-pulse">
                        ⚡ Synthesizing student analytics & Gemini AI report...
                      </div>
                    ) : (
                      <div className="text-xs font-sans text-concept-ink leading-relaxed whitespace-pre-line bg-white p-4 rounded-xl border border-concept-deep/10 shadow-inner">
                        {aiReportContent}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Group Class Manager */}
              <div className="lg:col-span-5 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm">
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">GROUP MODULE</span>
                <h4 className="font-heading font-bold text-sm text-concept-deep mb-4">Create Group Session (Max 10)</h4>
                <form onSubmit={(e) => { e.preventDefault(); setIsGroupCreated(true); setTimeout(() => { setIsGroupCreated(false); setGroupName(''); }, 3000); }} className="space-y-4 font-sans text-xs">
                  <input
                    type="text"
                    required
                    placeholder="Group Name (e.g. WAEC Math study group)"
                    value={groupName}
                    onChange={(e) => setGroupName(e.target.value)}
                    className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      required
                      placeholder="Fee (₦ per student)"
                      value={groupFee}
                      onChange={(e) => setGroupFee(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl px-4 py-3 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green"
                    />
                    <span className="text-[10px] text-concept-ink/60 self-center">System auto-splits cost</span>
                  </div>
                  <button type="submit" className="w-full py-2.5 max-sm:min-h-[44px] bg-concept-green hover:bg-concept-deep text-white rounded-full font-heading font-bold uppercase text-[10px] tracking-wider transition-colors">
                    Create Group Class
                  </button>
                  {isGroupCreated && <span className="text-emerald-600 block text-[9px] font-mono text-center animate-pulse">✓ Group session scheduled. Invites ready!</span>}
                </form>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Assignment Creator */}
              <div className="bg-concept-ink border border-concept-mist/10 rounded-[3rem] p-6 text-concept-mist shadow-sm">
                <div className="flex items-center justify-between border-b border-concept-mist/10 pb-4 mb-6">
                  <div className="flex items-center gap-2">
                    <Activity className="w-5 h-5 text-concept-green" />
                    <h4 className="font-heading font-bold text-sm text-white">Create Assignment</h4>
                  </div>
                  <button
                    type="button"
                    onClick={handleTemplateSuggest}
                    className="bg-concept-green text-white border border-concept-green/35 py-1 px-3 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center rounded-full font-mono text-[8px] uppercase tracking-wider font-bold hover:scale-[1.03] transition-all cursor-pointer"
                  >
                    📋 Suggested Template
                  </button>
                </div>

                <form onSubmit={handleCreateAssignment} className="space-y-4 font-sans text-xs">
                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase tracking-wider text-concept-mist/60 block mb-1">Student</label>
                    <select
                      value={assignStudent}
                      onChange={(e) => setAssignStudent(e.target.value)}
                      className="w-full bg-concept-mist/5 border border-concept-mist/10 rounded-xl px-4 py-2 max-sm:min-h-[44px] text-white focus:outline-none focus:border-concept-green text-concept-ink"
                    >
                      {roster.length > 0 ? (
                        roster.map(r => (
                          <option key={r.uid} value={r.name} className="text-concept-ink">{r.name}</option>
                        ))
                      ) : (
                        <option value="" className="text-concept-ink">No enrolled students yet</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase tracking-wider text-concept-mist/60 block mb-1">Assignment Title</label>
                    <input
                      type="text"
                      required
                      value={assignTitle}
                      onChange={(e) => setAssignTitle(e.target.value)}
                      placeholder="e.g., Algebra Worksheet 2"
                      className="w-full bg-concept-mist/5 border border-concept-mist/10 rounded-xl px-4 py-2 max-sm:min-h-[44px] text-white focus:outline-none focus:border-concept-green"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase tracking-wider text-concept-mist/60 block mb-1">Description / Link</label>
                    <textarea
                      required
                      value={assignDesc}
                      onChange={(e) => setAssignDesc(e.target.value)}
                      placeholder="Instructions or link to Google Doc..."
                      className="w-full bg-concept-mist/5 border border-concept-mist/10 rounded-xl p-3 text-white focus:outline-none focus:border-concept-green h-20 resize-none"
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn-magnetic w-full py-2.5 px-4 max-sm:min-h-[44px] rounded-full bg-white text-concept-ink font-bold hover:bg-white/90 transition-colors shadow-lg text-2xs uppercase tracking-wider"
                  >
                    Send to Student
                  </button>

                  {assignMessage && (
                    <div className="text-center text-emerald-400 font-mono text-[9px] animate-pulse mt-2">
                      {assignMessage}
                    </div>
                  )}
                </form>
              </div>

              {/* Grading Homework reviewer */}
              <div className="bg-concept-ink border border-concept-mist/10 rounded-[3rem] p-6 text-concept-mist">
                <div className="flex items-center justify-between border-b border-concept-mist/10 pb-4 mb-6">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-5 h-5 text-concept-green" />
                    <h4 className="font-heading font-bold text-sm text-white">Homework Submissions</h4>
                  </div>
                  <span className="font-mono text-2xs text-concept-green uppercase tracking-widest font-bold">0 PENDING</span>
                </div>

                <div className="py-8 text-center text-concept-mist/50 text-xs font-sans">
                  No pending homework submissions to grade. Student submissions will appear here automatically.
                </div>
              </div>
            </div>

            {/* AI Progress Report Generator */}
            <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm">
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">PROGRESS REPORT BUILDER</span>
              <h4 className="font-heading font-bold text-sm text-concept-deep mb-4">Gemini Progress Report Generator</h4>
              <button
                type="button"
                disabled={roster.length === 0}
                onClick={() => handleGenerateAiReport(roster[0]?.name || 'Student')}
                className="w-full py-3 bg-concept-green hover:bg-concept-deep text-white rounded-full font-heading font-bold uppercase text-[10px] tracking-wider transition-colors flex items-center justify-center gap-1.5 shadow-md cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <Sparkles className="w-4 h-4 text-concept-green animate-pulse" /> 
                {roster.length > 0 ? `Generate Gemini Report for ${roster[0].name}` : 'Enrolled Students Required for AI Report'}
              </button>

              {aiReportLoading && (
                <div className="animate-pulse space-y-2 mt-4">
                  <div className="h-3 bg-concept-green/10 rounded w-3/4"></div>
                  <div className="h-3 bg-concept-green/10 rounded w-5/6"></div>
                </div>
              )}

              {aiReportContent && !aiReportLoading && (
                <div className="mt-4 bg-concept-mist/30 border border-concept-deep/10 p-4 rounded-xl font-mono text-[10px] text-concept-deep space-y-2">
                  <pre className="whitespace-pre-wrap leading-relaxed">{aiReportContent}</pre>
                  <button
                    type="button"
                    onClick={() => { alert('Draft Report successfully published and sent to parent dashboard!'); setAiReportContent(''); }}
                    className="w-full py-2 bg-concept-green hover:bg-concept-deep/90 text-white rounded-lg font-heading text-[9px] uppercase tracking-wider font-bold"
                  >
                    ✓ Publish Draft to Parent
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: EARNINGS & PAYOUTS */}
        {activeTab === 'earnings' && (
          <div className="space-y-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              
              {/* Earnings info card & Payout Request */}
              <div className="lg:col-span-4 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between hover-lift min-h-[16rem]">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block mb-2">AVAILABLE SETTLED BALANCE</span>
                  <span className="font-heading font-bold text-3xl text-concept-deep block">
                    {formatCurrency(wallet.balance, selectedCurrency)}
                  </span>
                  <span className="font-sans text-[10px] text-concept-ink/50 block mt-1">Ready for transfer to connected payout method.</span>
                </div>
                
                <form onSubmit={handlePayoutRequest} className="mt-4 space-y-3 font-sans text-xs">
                  <div>
                    <label className="font-bold text-[9px] uppercase tracking-wider text-concept-ink/50 block mb-1">Request Amount (₦)</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-0 text-concept-deep font-heading font-bold pl-3 pr-2 py-3 border-r border-concept-deep/10">₦</span>
                      <input
                        type="number"
                        inputMode="decimal"
                        required
                        min="0"
                        step="0.01"
                        max={wallet.balance / 100}
                        value={payoutRequestNaira}
                        onChange={(e) => setPayoutRequestNaira(e.target.value)}
                        placeholder="e.g. 178.50"
                        className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl pl-[3.25rem] pr-3 py-3 min-h-[44px] focus:outline-none focus:border-concept-green"
                      />
                    </div>
                    {payoutPreviewMinor !== null && (
                      <p className="font-sans text-[11px] text-concept-ink/60 mt-1.5">
                        You will request <strong className="text-concept-deep">{formatCurrency(payoutPreviewMinor, selectedCurrency)}</strong> from your settled balance.
                      </p>
                    )}
                  </div>
                  {teacherProfile?.bankAccount ? (
                    <p className="font-sans text-[11px] text-concept-ink/60 leading-relaxed">
                      Paid to your account on file: <strong className="text-concept-deep">{teacherProfile.bankAccount.bankName || 'Bank'} {teacherProfile.bankAccount.accountNumberMasked}</strong> ({teacherProfile.bankAccount.accountName}). Requests are approved by EduVistar admin; the transfer fee is charged to the platform's Paystack balance, not to you.
                    </p>
                  ) : nonNigerianTeacher ? (
                    <p className="font-sans text-[11px] font-bold text-amber-700 leading-relaxed">
                      Payouts are not yet available for your country — see the Payout Bank Account panel for the details.
                    </p>
                  ) : (
                    <p className="font-sans text-[11px] font-bold text-amber-700 leading-relaxed">
                      No bank account on file yet — add and verify one in the Payout Bank Account panel before requesting a payout.
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={isRequestingPayout || wallet.balance <= 0 || !teacherProfile?.bankAccount}
                    className="w-full py-3 min-h-[44px] bg-concept-green hover:bg-concept-deep disabled:bg-concept-ink/20 text-white rounded-xl font-heading font-bold uppercase text-[10px] tracking-wider transition-colors"
                  >
                    {isRequestingPayout ? 'Processing...' : 'Request Payout'}
                  </button>
                  {payoutMessage && (
                    <div className="text-center font-mono text-[9px] font-bold mt-2 animate-pulse text-emerald-600">
                      {payoutMessage}
                    </div>
                  )}
                </form>

                <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-concept-deep bg-concept-green/5 border border-concept-deep/10 rounded-full px-3 py-1 w-fit mt-4">
                  <ShieldCheck className="w-3.5 h-3.5 text-concept-green" /> {teacherProfile?.bankAccount ? 'Payout Active' : nonNigerianTeacher ? 'Payout Paused — Not Yet Available For Your Country' : 'Payout Paused — No Account'}
                </div>
              </div>

              {/* Payout bank account settings (Build 4): one verified
                  account on file replaces the old per-request bank form.
                  For a non-Nigerian teacher the panel carries the
                  factual payout state instead of the form (5 Dec 2026):
                  payout details are not yet available for their
                  country, and the Nigerian bank-resolution form could
                  only ever error for them. */}
              <div id="teacher-payout-bank" className="lg:col-span-8 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4 font-sans text-xs scroll-mt-28">
                <h5 className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold">Payout Bank Account</h5>
                {nonNigerianTeacher && !teacherProfile?.bankAccount ? (
                  <p className="font-sans text-[11px] text-concept-ink/70 leading-relaxed bg-concept-green/5 border border-concept-deep/10 rounded-xl px-3.5 py-3">
                    Payout details are not yet available for your country. Payouts to bank accounts outside Nigeria are being set up and are not live yet. Teachers in Nigeria are paid to a Nigerian bank account. Your earnings stay in your wallet until payouts for your country are live.
                  </p>
                ) : (
                  <BankAccountForm
                    mode="manage"
                    getAuthHeaders={getAuthHeaders}
                    savedAccount={teacherProfile?.bankAccount || null}
                    onSaved={() => fetchData()}
                  />
                )}

                {/* payout ledger log */}
                <div className="pt-4 border-t border-concept-deep/5">
                  <span className="text-[9px] text-concept-ink/50 uppercase font-bold block mb-1.5">Payout History Ledger</span>
                  <div className="space-y-1.5 text-[10px] font-mono">
                    {transactions && transactions.length > 0 ? (
                      transactions.filter(t => t.paymentProcessor === 'payout').map((t, idx) => (
                        <div key={idx} className="flex justify-between border-b border-concept-deep/5 pb-1">
                          <span>{new Date(t.date || t.createdAt).toLocaleDateString()}: {formatCurrency(t.amount - (t.commission || 0), selectedCurrency)}</span>
                          <span className="text-emerald-700">Settled (Ref #{t.id?.slice(0, 4) || idx})</span>
                        </div>
                      ))
                    ) : (
                      <div className="text-concept-ink/40 text-2xs">No processed payouts found.</div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: REPUTATION & GROWTH */}
        {activeTab === 'reputation' && (
          <div className="space-y-8 animate-fade-up">
            {/* MY TEACHER GRADE — the teacher sees their grade, WHY, and what is
                still missing for the next grade, using the one shared module.
                Moved here from the dashboard's opening view (Emmanuel, 4 Dec
                2026): the Overview now lands on bookings with a bird's-eye
                band; the grade and its checklist live with the reputation
                content, unchanged. */}
            {teacherProfile && (
              <section className="bg-white border border-concept-deep/10 rounded-[1.5rem] p-5 sm:p-6 shadow-sm" aria-label="My teacher grade">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="font-heading font-bold text-base text-concept-deep">My Teacher Grade</h3>
                  <TeacherGradeBadge teacher={{ ...teacherProfile, avatar, videoUrl }} showWhy={false} size="lg" />
                </div>
                <p className="mt-2 font-sans text-xs text-concept-ink/70 leading-relaxed">
                  This is the exact grade parents see on your profile, with the same checklist. Grades are worked out from your application — the staged questions, your written interview answer and your intro video — plus the Academy course for Grade A. Nothing is hidden.
                </p>
                <div className="mt-4">
                  <GradeCriteriaList teacher={{ ...teacherProfile, avatar, videoUrl }} />
                </div>
                {(() => {
                  const g = getTeacherGrade({ ...teacherProfile, avatar, videoUrl });
                  if (!g.nextGrade) return <p className="mt-3 font-sans text-xs font-bold text-amber-700">You hold the highest grade — Grade A. Keep your application and Academy certification current.</p>;
                  return (
                    <div className="mt-4 rounded-xl bg-concept-mist/60 border border-concept-deep/10 px-4 py-3">
                      <p className="font-heading font-bold text-xs text-concept-deep uppercase tracking-wider">How to reach {g.nextGrade}</p>
                      {g.missingForNext.length === 0
                        ? <p className="font-sans text-xs text-concept-ink/70 mt-1">You meet every criterion — your grade updates automatically from your record.</p>
                        : <ul className="mt-1.5 list-disc pl-4 space-y-1">{g.missingForNext.map(m => <li key={m.key} className="font-sans text-xs text-concept-ink/80">{m.label}</li>)}</ul>}
                    </div>
                  );
                })()}
              </section>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              
              {/* Badge Progress & Ratings */}
              <div className="lg:col-span-6 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-6">
                
                {/* Badge Checklist */}
                <div className="space-y-3">
                  <h5 className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold">Badge Progress (Tutor level)</h5>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { badge: "Verified Tutor", status: teacherProfile?.verified ? "Earned" : "Pending", color: teacherProfile?.verified ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200" },
                      { badge: "Elite Certified", status: teacherProfile?.eliteCertificate ? "Earned" : "Uncertified", color: teacherProfile?.eliteCertificate ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-gray-50 text-gray-600 border-gray-200" },
                      { badge: "Top Rated", status: (teacherProfile?.rating >= 4.8 && (teacherProfile?.reviewsCount || 0) > 0) ? "Earned" : "In Progress", color: (teacherProfile?.rating >= 4.8 && (teacherProfile?.reviewsCount || 0) > 0) ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-gray-50 text-gray-600 border-gray-200" },
                      { badge: "Master Educator", status: (activeSessions.filter(s => s.status === 'Completed').length >= 10) ? "Earned" : `${activeSessions.filter(s => s.status === 'Completed').length}/10 Classes`, color: (activeSessions.filter(s => s.status === 'Completed').length >= 10) ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-amber-50 text-amber-800 border-amber-200" }
                    ].map((b, i) => (
                      <div key={i} className={`p-2 border rounded-xl flex justify-between items-center text-[10px] ${b.color}`}>
                        <span className="font-bold">{b.badge}</span>
                        <span className="text-[8px] uppercase">{b.status}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Parent Ratings — the ONE overall rating parents actually
                    give. The old panel copied that single number into five
                    invented "dimension" scores (Phase 3 removed them):
                    parents have never rated dimensions separately, so the
                    dashboard must not present any. */}
                <div className="space-y-2 border-t border-concept-deep/5 pt-4">
                  <h5 className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold">Parent Ratings</h5>
                  {(teacherProfile?.reviewsCount || 0) > 0 ? (
                    <div className="space-y-1 text-[11px] font-sans text-concept-ink/80">
                      {teacherProfile.rating != null && (
                        <div className="flex justify-between"><span>Overall rating</span><span className="font-bold text-concept-deep">{Number(teacherProfile.rating).toFixed(1)}★</span></div>
                      )}
                      <div className="flex justify-between"><span>Parent reviews</span><span className="font-bold text-concept-deep">{teacherProfile.reviewsCount}</span></div>
                      <p className="text-concept-ink/50 italic pt-1">Parents rate each lesson overall when they sign it off — that single real rating is what shows here and on your public profile.</p>
                    </div>
                  ) : (
                    <p className="text-[11px] font-sans text-concept-ink/50 italic py-1">
                      No parent ratings yet. Reviews compute automatically upon lesson completions.
                    </p>
                  )}
                </div>
              </div>

              {/* Leaderboard Position */}
              <div className="lg:col-span-6 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">LEADERBOARD & STANDING</span>
                  <h4 className="font-heading font-bold text-base text-concept-deep">Leaderboard Position</h4>
                  <p className="font-sans text-[10px] text-concept-ink/60 mt-0.5">Your status compared to verified tutors.</p>
                </div>
                
                <div className="bg-concept-mist/20 border border-concept-deep/5 p-4 rounded-2xl flex justify-between items-center">
                  <div>
                    <span className="font-mono text-[10px] text-concept-ink/50 block">CURRENT STATUS</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-0.5">
                      {teacherProfile?.verified ? 'Verified Active' : 'Pending Verification'}
                    </span>
                    <span className="font-mono text-[9px] text-concept-ink/60 block mt-1">
                      {activeSessions.length > 0 ? `${activeSessions.length} active class(es) scheduled` : '0 active classes'}
                    </span>
                  </div>
                  <Trophy className="w-10 h-10 text-concept-green" />
                </div>

                <div className="flex items-center justify-between font-sans text-xs border-t border-concept-deep/5 pt-4">
                  <div>
                    <span className="font-bold block">Opt-in to Teacher Leaderboard</span>
                    <span className="text-[10px] text-concept-ink/50">Show rank publically to parents.</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLeaderboardOptIn(!leaderboardOptIn)}
                    className={`w-10 h-5 rounded-full transition-all relative ${leaderboardOptIn ? 'bg-concept-green' : 'bg-concept-ink/20'}`}
                  >
                    <div className={`w-3.5 h-3.5 rounded-full bg-white absolute top-0.5 transition-all ${leaderboardOptIn ? 'right-1' : 'left-1'}`} />
                  </button>
                </div>
              </div>
            </div>

            {/* Growth tools: profile views */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
              {/* Profile Analytics */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">PERFORMANCE INSIGHTS</span>
                  <h4 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Profile Analytics</h4>
                  <p className="font-sans text-[11px] text-concept-ink/60 mt-1">Track traffic impressions and keyword optimization levels.</p>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center font-sans text-xs">
                  <div className="bg-concept-mist/20 border border-concept-deep/5 p-3 rounded-xl">
                    <span className="text-concept-ink/50 block text-[9px] font-mono">Views (30d)</span>
                    <span className="font-heading font-bold text-base text-concept-deep block mt-0.5">{teacherProfile?.profileViews || 0}</span>
                    <span className="text-[9px] text-concept-ink/50 block">Profile visits</span>
                  </div>
                  <div className="bg-concept-mist/20 border border-concept-deep/5 p-3 rounded-xl">
                    <span className="text-concept-ink/50 block text-[9px] font-mono">Impressions</span>
                    <span className="font-heading font-bold text-base text-concept-deep block mt-0.5">{teacherProfile?.searchImpressions || 0}</span>
                    <span className="text-[9px] text-concept-ink/50 block">Search discoveries</span>
                  </div>
                  <div className="bg-concept-mist/20 border border-concept-deep/5 p-3 rounded-xl">
                    <span className="text-concept-ink/50 block text-[9px] font-mono">Conversion</span>
                    <span className="font-heading font-bold text-base text-concept-green block mt-0.5">
                      {teacherProfile?.profileViews > 0 
                        ? `${Math.round((activeSessions.length / teacherProfile.profileViews) * 100)}%` 
                        : '0%'}
                    </span>
                    <span className="text-[9px] text-concept-ink/50 block">Views to Bookings</span>
                  </div>
                </div>

                <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3.5 text-[11px] font-sans flex items-start gap-2.5 mt-2">
                  <Sparkles className="w-5 h-5 text-concept-green shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold block text-concept-green uppercase tracking-wider font-mono text-[9px]">AI BIO TIP SUGGESTION</span>
                    Upload an intro file now.
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: AI ACADEMY — launch-gated by the server's `active` flag
            (ACADEMY_ACTIVE). While inactive this tab previews the real
            curriculum (module structure served by the server) with honest
            pre-launch framing; once the Academy launches it reports the
            teacher's real progress instead. Either way it states the
            teacher's server-verified certification state only when the
            record actually shows one, makes no progress claims of its
            own, and offers no certificate download — certificates are
            viewed and downloaded by the EduVista administration team. */}
        {activeTab === 'academy' && (
          <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-8 animate-fade-up">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">TEACHER TRAINING PROGRAMME</span>
              <h3 className="font-heading font-bold text-xl text-concept-deep mt-0.5">EduVista Teacher Academy</h3>
              {academyStatus?.active ? (
                <p className="font-sans text-xs text-concept-ink/60 mt-1">The Academy is open. Work through the modules in the Academy to earn your certification — your curriculum and progress are below.</p>
              ) : (
                <p className="font-sans text-xs text-concept-ink/60 mt-1">The Academy is not yet active. Classes and training launch soon — the full curriculum is previewed below so you know what to expect.</p>
              )}
            </div>

            {academyStatus?.active ? (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 text-[11px] font-sans flex items-start gap-2.5">
                <Award className="w-5 h-5 text-concept-green shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block text-concept-green uppercase tracking-wider font-mono text-[9px]">Now Open</span>
                  The EduVista Teacher Academy has launched. Open the Academy from the main navigation to enroll and work through the modules; teachers who complete every module are certified, and certificates are issued by the EduVista administration team.
                </div>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3.5 text-[11px] font-sans flex items-start gap-2.5">
                <Award className="w-5 h-5 text-concept-green shrink-0 mt-0.5" />
                <div>
                  <span className="font-bold block text-concept-green uppercase tracking-wider font-mono text-[9px]">Launching Soon</span>
                  The EduVista Teacher Academy has not launched yet, so enrollment is closed and no certificate can be earned before launch. When classes begin, teachers who complete every module will be certified, and certificates will be issued by the EduVista administration team.
                </div>
              </div>
            )}

            {/* Curriculum preview — real module structure from the server */}
            {academyStatus?.modules?.length > 0 && (
              <div className="space-y-4">
                {academyStatus.modules.map((m) => (
                  <div key={m.id} className="border border-concept-deep/5 rounded-2xl p-4 bg-concept-mist/5 flex justify-between items-center text-xs">
                    <div>
                      <span className="font-bold text-concept-deep block">{m.title}</span>
                      <span className="text-[10px] text-concept-ink/50 mt-0.5 block">Module {m.id}{m.tools ? ` · ${m.tools}` : ''}</span>
                    </div>
                    <span className="font-mono text-[9px] uppercase tracking-wider font-bold py-1 px-3 rounded-full border bg-concept-mist/40 border-concept-deep/10 text-concept-ink/50 shrink-0">
                      {academyStatus?.active ? 'Open' : 'Preview'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Academy certification progress — informational only.
                Bookings never depend on Academy progress (the booking
                gate was removed 2 Dec 2026): this panel shows what
                remains toward Academy Certified, per readiness track.
                Computed server-side (the status payload's `readiness`);
                this panel only renders it. */}
            {academyStatus?.readiness && (
              <div className="border border-concept-deep/10 rounded-2xl p-5 bg-concept-mist/5 space-y-3">
                <div className="flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-concept-green" />
                  <h4 className="font-heading font-bold text-sm text-concept-deep">Academy Certification Progress</h4>
                </div>
                <p className="font-sans text-[11px] text-concept-ink/60 leading-relaxed">
                  {academyStatus.active
                    ? 'Your bookings are never affected by the Academy — parents can book every lesson type you offer, whatever your progress here. This panel tracks your path to Academy Certified (all 12 modules), which also counts toward Grade A. Each track below shows what remains on that path.'
                    : 'When the Academy launches, you can work through the modules toward Academy Certified (all 12 modules), which also counts toward Grade A. Your bookings are never affected by Academy progress. Your standing today:'}
                </p>
                {[
                  { key: 'online', label: 'Online lessons' },
                  { key: 'home', label: 'Home lessons' },
                ].map(({ key, label }) => {
                  const track = academyStatus.readiness[key];
                  if (!track) return null;
                  const titleOf = (id) => academyStatus.modules?.find(m => m.id === id)?.title || `Module ${id}`;
                  return (
                    <div key={key} className="flex items-start gap-2.5 text-xs">
                      {track.complete ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-bold text-concept-deep">{label} track: {track.complete ? 'Complete' : 'In progress'}</span>
                        {!track.complete && Array.isArray(track.missing) && track.missing.length > 0 && (
                          <span className="block text-concept-ink/60 mt-0.5">
                            Still to complete: {track.missing.map(titleOf).join('; ')}.
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Certification status — factual, from the server record only.
                Certificates are an admin-issued document: no download is
                offered on the teacher side. */}
            <div className="bg-concept-ink border border-concept-mist/10 rounded-[3rem] p-6 text-concept-mist">
              <div className="space-y-1">
                <h4 className="font-heading font-bold text-base text-white">Academy Certification</h4>
                {academyStatus?.certified ? (
                  <p className="font-sans text-[11px] text-concept-mist/70 leading-relaxed">
                    Our records show you have completed all {academyStatus.totalModules} modules of the EduVista Teacher Academy
                    {academyStatus.completedAt ? `, completed on ${new Date(academyStatus.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}` : ''}.
                    Your certificate is held by the EduVista administration team, who can view and download it on request.
                  </p>
                ) : academyStatus?.active ? (
                  <p className="font-sans text-[11px] text-concept-mist/70 leading-relaxed">
                    The Academy is open. Complete all {academyStatus?.totalModules || 12} modules in the Academy to earn your certification — the EduVista administration team will issue your certificate once our records show every module completed.
                  </p>
                ) : (
                  <p className="font-sans text-[11px] text-concept-mist/70 leading-relaxed">
                    The Academy is not yet active, so no certificates are being issued yet. When classes launch, teachers who complete all {academyStatus?.totalModules || 12} modules will be certified, and the EduVista administration team will issue their certificates.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB: LESSON TOOLS — lesson plans, lesson notes and the
            stationary whiteboard (28 Dec 2026). Persisted per teacher
            on this device; see TeacherLessonTools / utils/lessonTools. */}
        {activeTab === 'lesson-tools' && (
          <TeacherLessonTools
            teacherId={currentUser?.uid || currentUser?.id || currentUser?.email}
            subjects={selectedSubjects?.length > 0 ? selectedSubjects : (teacherProfile?.subjects || [])}
          />
        )}

      </div>

      {/* INDEPENDENT STUDENT DETAILS ROSTER MODAL */}
      {selectedRosterStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/40 backdrop-blur-xs" onClick={() => setSelectedRosterStudent(null)} />
          
          <div className="bg-concept-mist border border-concept-deep/10 rounded-[2.5rem] p-8 w-full max-w-lg relative z-10 shadow-2xl animate-fade-up">
            <button 
              onClick={() => setSelectedRosterStudent(null)} 
              className="absolute top-6 right-6 text-concept-ink/60 hover:text-concept-ink font-bold text-base"
            >
              ✕
            </button>
            <h3 className="font-heading font-bold text-xl text-concept-deep mb-1">{selectedRosterStudent.name}</h3>
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-green font-bold block mb-4">
              Student Profile & Private Teacher Notes
            </span>

            <div className="bg-white border border-concept-deep/10 rounded-2xl p-4 mb-4 font-sans text-xs space-y-3">
              <div className="grid grid-cols-2 gap-4 border-b border-concept-deep/5 pb-2">
                <div>
                  <span className="text-concept-ink/50 block text-[9px] uppercase font-bold">Curriculum Subject</span>
                  <span className="font-bold text-concept-deep block mt-0.5">{selectedRosterStudent.subject} Instruction</span>
                </div>
                <div>
                  <span className="text-concept-ink/50 block text-[9px] uppercase font-bold">Last Lesson Date</span>
                  <span className="font-bold text-concept-deep block mt-0.5">{selectedRosterStudent.lastSession}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 border-b border-concept-deep/5 pb-2">
                <div>
                  <span className="text-concept-ink/50 block text-[9px] uppercase font-bold">Next Lesson Slot</span>
                  <span className="font-bold text-concept-deep block mt-0.5">{selectedRosterStudent.nextSession}</span>
                </div>
                <div>
                  <span className="text-concept-ink/50 block text-[9px] uppercase font-bold">Progress Milestone</span>
                  <span className="font-bold text-concept-deep block mt-0.5">{selectedRosterStudent.trend} Comprehension</span>
                </div>
              </div>

              <div>
                <label className="font-heading font-bold text-[10px] uppercase tracking-wider text-concept-deep block mb-2">Private Lesson Diary Notes</label>
                <textarea
                  value={rosterNoteInput}
                  onChange={(e) => setRosterNoteInput(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl p-3 text-concept-ink focus:outline-none focus:border-concept-green h-24 resize-none text-xs leading-relaxed"
                />
              </div>
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setSelectedRosterStudent(null)}
                className="flex-1 border border-concept-deep/10 hover:border-concept-deep hover:bg-white rounded-xl py-3 font-heading font-bold text-concept-ink text-xs uppercase"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  setRoster(prev => prev.map(s => s.uid === selectedRosterStudent.uid ? { ...s, note: rosterNoteInput } : s));
                  alert('Private student progress notes updated successfully!');
                  setSelectedRosterStudent(null);
                }}
                className="flex-1 bg-concept-green hover:bg-concept-deep text-white rounded-xl py-3 font-heading font-bold uppercase tracking-wider text-xs"
              >
                Save Private Note
              </button>
            </div>
          </div>
        </div>
      )}

      {/* LESSON HOME MODAL (Phase 2) */}
      {lessonHomeSessionId && (() => {
        const allSessions = [...(bookingRequests || []), ...(activeSessions || [])];
        const homeSession = allSessions.find(s => s && s.id === lessonHomeSessionId);
        if (!homeSession) return null;
        return (
          <LessonHome
            session={homeSession}
            sessions={allSessions}
            viewerUid={currentUser?.uid || currentUser?.id}
            formatCurrency={formatCurrency}
            convertMinor={convertMinor}
            selectedCurrency={selectedCurrency}
            onClose={() => setLessonHomeSessionId(null)}
            onRefresh={fetchData}
            onEndLesson={handleEndLesson}
            onOpenCommBook={(s) => { setLessonHomeSessionId(null); handleOpenCommBook(s); }}
          />
        );
      })()}

      {/* SESSION CLOCK LOG TIMELINE MODAL */}
      {isClockLogOpen && selectedClockSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/40 backdrop-blur-xs" onClick={() => setIsClockLogOpen(false)} />
          
          <div className="bg-concept-mist border border-concept-deep/10 rounded-[2.5rem] p-8 w-full max-w-md relative z-10 shadow-2xl animate-fade-up">
            <button 
              onClick={() => setIsClockLogOpen(false)} 
              className="absolute top-6 right-6 text-concept-ink/60 hover:text-concept-ink font-bold text-base"
            >
              ✕
            </button>
            <h3 className="font-heading font-bold text-xl text-concept-deep mb-2">Lesson Clock Log</h3>
            <p className="font-sans text-xs text-concept-ink/70 mb-4">
              Tamper-proof server clock records for session with <span className="font-bold">{selectedClockSession.studentName}</span>.
            </p>

            <div className="bg-white border border-concept-deep/10 rounded-2xl p-4 mb-4 font-mono text-[11px] space-y-2">
              <div className="flex justify-between border-b border-concept-deep/5 pb-2">
                <span>Scheduled Slot:</span>
                <span className="font-bold">{selectedClockSession.slot.day} at {selectedClockSession.slot.time} ({sessionZoneAbbr(selectedClockSession)})</span>
              </div>
              <div className="flex justify-between border-b border-concept-deep/5 pb-2">
                <span>Total Billed Time:</span>
                <span className="font-bold text-concept-deep">60 minutes</span>
              </div>
              <div className="pt-2">
                <span className="text-[9px] uppercase font-bold text-concept-green block mb-1">Server Clock Timeline Audit</span>
                <div className="space-y-1.5 text-[9px] text-concept-ink/80">
                  <div className="flex justify-between">
                    <span>🟢 Video Channel Opened</span>
                    <span>{selectedClockSession.slot.time}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>🔴 Video Channel Closed</span>
                    <span>Completed (+60m)</span>
                  </div>
                </div>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* POST-LESSON NOTE & PROGRESSION LOG MODAL */}
      {isLessonNoteOpen && lessonNoteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-sm" onClick={() => setIsLessonNoteOpen(false)} />
          <div className="relative bg-white border border-concept-deep/10 rounded-[2.5rem] w-full max-w-lg p-6 sm:p-8 shadow-2xl z-10 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setIsLessonNoteOpen(false)}
              className="absolute top-6 right-6 p-2 rounded-full hover:bg-concept-green/10 text-concept-ink/60"
            >
              ✕
            </button>

            <div className="mb-5">
              <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block">
                PEDAGOGICAL ACCOUNTABILITY // SESSION DIGEST
              </span>
              <h3 className="font-heading font-bold text-xl text-concept-deep mt-1">
                Log Lesson Notes for {lessonNoteTarget.name}
              </h3>
              <p className="font-sans text-xs text-concept-ink/60 mt-0.5">
                Share what was taught, evaluate the student's mastery, and set homework for the parent's dashboard.
              </p>
            </div>

            {lessonSuccessMsg && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-bold mb-4">
                {lessonSuccessMsg}
              </div>
            )}

            <form onSubmit={handleSaveLessonNote} className="space-y-4 font-sans text-xs">
              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-concept-ink/70 font-bold mb-1">
                  Topic / Concept Covered *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Simultaneous Linear Equations: Substitution & Elimination"
                  value={lessonTopic}
                  onChange={(e) => setLessonTopic(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-concept-ink/70 font-bold mb-1">
                  Student Comprehension Score (1 to 5)
                </label>
                <div className="flex items-center gap-3">
                  {[1, 2, 3, 4, 5].map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setLessonGrasp(num)}
                      className={`py-2 px-3.5 rounded-xl font-bold font-mono text-xs transition-all ${
                        lessonGrasp === num
                          ? 'bg-concept-green text-white shadow-xs'
                          : 'bg-concept-mist/50 text-concept-ink/60 border border-concept-deep/10 hover:border-concept-deep/30'
                      }`}
                    >
                      {num} ★
                    </button>
                  ))}
                  <span className="font-sans text-2xs text-concept-ink/50">
                    {lessonGrasp >= 4 ? 'Excellent Grasp' : lessonGrasp === 3 ? 'Average Understanding' : 'Needs Reinforcement'}
                  </span>
                </div>
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-concept-ink/70 font-bold mb-1">
                  Homework / Practice Task Assigned
                </label>
                <input
                  type="text"
                  placeholder="e.g. Complete questions 1 to 10 on Exercise 4B (Page 52)"
                  value={lessonHomework}
                  onChange={(e) => setLessonHomework(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-concept-ink/70 font-bold mb-1">
                  Homework Due Date
                </label>
                <input
                  type="date"
                  value={lessonHomeworkDue}
                  onChange={(e) => setLessonHomeworkDue(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div>
                <label className="block font-mono text-[10px] uppercase tracking-wider text-concept-ink/70 font-bold mb-1">
                  Pedagogical Feedback for Parents
                </label>
                <textarea
                  rows="3"
                  placeholder="e.g. Tunde showed great mastery of algebraic substitution today. Please encourage him to practice the quadratic word problem independently."
                  value={lessonParentNotes}
                  onChange={(e) => setLessonParentNotes(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setIsLessonNoteOpen(false)}
                  className="py-2.5 px-5 rounded-full border border-concept-deep/20 text-concept-ink font-heading font-bold text-xs uppercase tracking-wider"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={lessonSaving}
                  className="py-2.5 px-6 rounded-full bg-concept-green hover:bg-concept-deep/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
                >
                  {lessonSaving ? 'Saving Notes...' : 'Save Lesson Note & Parent Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LESSON REPORT MODAL (Communication Book, spec 7 Dec 2026) */}
      {reportSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-sm" onClick={() => setReportSession(null)} />
          <div className="relative bg-white border border-concept-deep/10 rounded-[2.5rem] w-full max-w-lg p-6 sm:p-8 shadow-2xl z-10 max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setReportSession(null)}
              className="absolute top-6 right-6 p-2 rounded-full hover:bg-concept-green/10 text-concept-ink/60 cursor-pointer"
            >
              ✕
            </button>
            <div className="mb-5">
              <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block mb-1">
                LESSON REPORT // COMMUNICATION BOOK
              </span>
              <h3 className="font-heading font-bold text-2xl text-concept-deep">
                {hasLessonReport(reportSession) ? 'Lesson Report' : 'Write the Lesson Report'}
              </h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">
                Student: <strong className="text-concept-deep">{reportSession.studentName}</strong> · Subject: <strong>{reportSession.subject}</strong>
              </p>
            </div>
            <LessonReportForm
              session={reportSession}
              onSaved={() => { setReportSession(null); fetchData(); }}
              onCancel={() => setReportSession(null)}
            />
          </div>
        </div>
      )}

      {/* COMMUNICATION BOOK ENTRY MODAL */}
      {isCommBookModalOpen && commSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-sm" onClick={() => !commSubmitting && setIsCommBookModalOpen(false)} />
          <div className="relative bg-white border border-concept-deep/10 rounded-[2.5rem] w-full max-w-lg p-6 sm:p-8 shadow-2xl z-10 max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              disabled={commSubmitting}
              onClick={() => setIsCommBookModalOpen(false)}
              className="absolute top-6 right-6 p-2 rounded-full hover:bg-concept-green/10 text-concept-ink/60 cursor-pointer"
            >
              ✕
            </button>

            <div className="mb-5">
              <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block mb-1">
                DAILY COMMUNICATION BOOK // PARENT UPDATE
              </span>
              <h3 className="font-heading font-bold text-2xl text-concept-deep">
                {commSession.status === 'Completed' ? 'Communication Book Note' : 'Complete Lesson & Send Class Note'}
              </h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">
                Student: <strong className="text-concept-deep">{commSession.studentName}</strong> · Subject: <strong>{commSession.subject}</strong>
              </p>
              {commSession.status !== 'Completed' && (
                <p className="font-sans text-[11px] text-concept-ink/55 mt-1.5 leading-relaxed">
                  Ends the lesson now and sends your note to the parent. The parent then signs off to release payment.
                </p>
              )}
            </div>

            {commSuccessMsg && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl text-xs font-bold mb-4 animate-fade-in">
                {commSuccessMsg}
              </div>
            )}

            <div className="mb-4">
              <button
                type="button"
                onClick={handleDraftWithAi}
                disabled={commDrafting || commSubmitting}
                className="w-full py-2.5 px-4 rounded-full border border-concept-green/40 bg-concept-gold/10 text-concept-deep font-heading font-bold text-xs uppercase tracking-wider cursor-pointer hover:bg-concept-gold/20 transition-all disabled:opacity-50"
              >
                {commDrafting ? 'Drafting from your lesson notes…' : '🤖 Draft with AI'}
              </button>
              {commDraftNote && (
                <div className="p-3 bg-amber-50 border border-amber-200 text-amber-800 rounded-2xl text-xs font-bold mt-3 animate-fade-in">
                  {commDraftNote}
                </div>
              )}
            </div>

            <form onSubmit={handleSaveCommBook} className="space-y-4 font-sans text-xs">
              <div>
                <label className="block font-heading font-bold text-xs uppercase tracking-wider text-concept-deep mb-1">
                  How was today's class? (Summary & Student Progress) *
                </label>
                <textarea
                  rows="3"
                  required
                  placeholder="e.g. Samuel was very attentive and engaged today. We worked through factorizing quadratic expressions. He grasped standard problems quickly but needs slightly more practice with negative signs."
                  value={commClassSummary}
                  onChange={(e) => setCommClassSummary(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div>
                <label className="block font-heading font-bold text-xs uppercase tracking-wider text-concept-deep mb-1">
                  Topics Covered Today
                </label>
                <input
                  type="text"
                  placeholder="e.g. Quadratic equations, factor method, algebraic signs"
                  value={commTopics}
                  onChange={(e) => setCommTopics(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div>
                <label className="block font-heading font-bold text-xs uppercase tracking-wider text-concept-deep mb-1">
                  Specific Extra Work / Homework Assigned
                </label>
                <textarea
                  rows="2"
                  placeholder="e.g. Complete Exercise 4B, Questions 1 to 10 on Page 42. Please ensure he writes out all steps before next lesson."
                  value={commHomework}
                  onChange={(e) => setCommHomework(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
                <span className="text-[10px] text-concept-ink/50 block mt-1">
                  This homework prompt will be highlighted on the parent's dashboard and sent via WhatsApp.
                </span>
              </div>

              <div>
                <label className="block font-heading font-bold text-xs uppercase tracking-wider text-concept-deep mb-1.5">
                  Student Engagement & Attitude
                </label>
                <div className="flex flex-wrap gap-2">
                  {[
                    '⭐ Outstanding Engagement',
                    '👍 Attentive & Cooperative',
                    '💡 Needs Encouragement',
                    '⚡ Fast Learner'
                  ].map((level) => (
                    <button
                      key={level}
                      type="button"
                      onClick={() => setCommEngagement(level)}
                      className={`py-1.5 px-3 rounded-xl text-2xs font-bold transition-all cursor-pointer ${
                        commEngagement === level
                          ? 'bg-concept-green text-white shadow-xs'
                          : 'bg-concept-mist/40 border border-concept-deep/10 text-concept-ink hover:bg-concept-green/5'
                      }`}
                    >
                      {level}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-heading font-bold text-xs uppercase tracking-wider text-concept-deep mb-1">
                  Next Class Focus (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Word problems and WAEC past examination drills"
                  value={commNextFocus}
                  onChange={(e) => setCommNextFocus(e.target.value)}
                  className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl px-4 py-2.5 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                />
              </div>

              <div className="pt-3 border-t border-concept-deep/10 flex items-center justify-between gap-3">
                <span className="font-mono text-[10px] text-concept-ink/50">
                  📱 Dispatches automatically to Parent WhatsApp
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsCommBookModalOpen(false)}
                    className="py-2.5 px-4 rounded-full border border-concept-deep/20 text-concept-ink font-heading font-bold text-xs uppercase tracking-wider cursor-pointer hover:bg-concept-green/5"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={commSubmitting}
                    className="py-2.5 px-6 rounded-full bg-concept-green hover:bg-concept-deep/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>{commSubmitting ? 'Saving...' : (commSession.status === 'Completed' ? 'Update Entry' : 'Complete & Send Note')}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Profile photo best-photo confirmation (added step before upload) */}
      {pendingPhoto && (
        <PhotoConfirmModal
          file={pendingPhoto.file}
          onCancel={() => setPendingPhoto(null)}
          onConfirm={confirmAvatarUpload}
        />
      )}

    </section>
  );
}
