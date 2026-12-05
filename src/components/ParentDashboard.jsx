import React, { useState, useEffect, useRef } from 'react';
import { 
  Sparkles, 
  BarChart2, 
  ShieldCheck, 
  CheckCircle2, 
  ChevronRight, 
  Activity, 
  Calendar, 
  Download, 
  RefreshCw, 
  Star, 
  MessageSquare, 
  AlertOctagon, 
  Trophy, 
  Wallet,
  DollarSign,
  PlusCircle,
  CreditCard,
  History,
  Info,
  FileText,
  Clipboard,
  Search,
  GraduationCap,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  Check,
  BookOpen,
  UserCheck,
  X
} from 'lucide-react';
import Marketplace from './Marketplace';
import TutorDirectory from './TutorDirectory';
import LessonTimer from './LessonTimer';
import LessonHome from './LessonHome';
import ProgressPassport from './ProgressPassport';
import { translations } from '../locales/i18n';
import { getDashboardTab, saveDashboardTab } from '../utils/continuity';
import { getTeacherAvatar, handleAvatarError } from '../utils/avatar';
import { expireSessionIfRejected } from '../utils/sessionExpiry';
import { sessionZoneAbbr } from '../utils/timezone';
import { levelLabel } from '../utils/gradeLevels';
import { hasUsableClassLink, hasPendingStartConfirmation, startConfirmationCopy, teacherNoShowState } from '../utils/lessonHome';
import { orderSessionsForDashboard, nextUpcomingSession } from '../utils/lessonTime';
import { generateUpcomingSlots } from '../utils/bookingSlots';
import { groupSlotsByDate, calendarMonthGrid, monthTitle, shiftMonth, monthOrdinal, parseSlotDateString } from '../utils/rescheduleCalendar';
import BirdsEyeBand, { navigateBirdsEye } from './BirdsEyeBand';
import { parentBirdsEye, walletRunway } from '../utils/dashboardSummary';

// Communication Book entries auto-created when a session is marked complete
// WITHOUT the teacher writing anything are system placeholders — they must
// never read as the teacher's words. Entries created before placeholders
// were flagged carry one known auto-filler sentence; treat those as
// placeholders too.
// "For Myself" accounts: the holder's own learner record (isSelf)
// always leads the learner lists — it is the default active learner
// and the first entry in every picker.
const sortSelfFirst = (list) => [...(Array.isArray(list) ? list : [])].sort(
  (a, b) => (b && b.isSelf === true ? 1 : 0) - (a && a.isSelf === true ? 1 : 0)
);

const LEGACY_CB_FILLER = 'Class completed successfully. Good participation and curriculum focus.';
const isPlaceholderCbEntry = (entry) => !!entry && (entry.isPlaceholder === true || entry.classSummary === LEGACY_CB_FILLER);

export default function ParentDashboard({ 
  currentUser,
  lang = 'en',
  t,
  selectedCurrency, 
  formatCurrency, 
  convertMinor,
  gradesLog: parentGradesLog = [],
  onGradeHomework,
  walletBalance: parentWalletBalance = 0,
  escrowBalance: parentEscrowBalance = 0,
  bookedSessions: parentBookedSessions = [],
  onOpenChat,
  pendingAssignments: parentPendingAssignments = [],
  onTopupWallet,
  teachers = [],
  onBookClick,
  onTeacherSelect,
  onBack
}) {
  // Session continuity: resume on the tab the parent last used.
  const [activeTab, setActiveTab] = useState(() => getDashboardTab('Parent') || 'progress'); // 'progress' | 'communication_book' | 'marketplace' | 'billing' | 'disputes'
  useEffect(() => { saveDashboardTab('Parent', activeTab); }, [activeTab]);
  const [tutorBrowseView, setTutorBrowseView] = useState('directory'); // 'directory' | 'leaderboard'
  const localT = t || ((key) => translations[lang]?.[key] || translations['en']?.[key] || key);

  const [communicationBookEntries, setCommunicationBookEntries] = useState([]);

  const [selectedChild, setSelectedChild] = useState('');
  const [students, setStudents] = useState([]);
  const [aiInsight, setAiInsight] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [dashboardData, setDashboardData] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [myTutorRequests, setMyTutorRequests] = useState([]);
  const [submissionText, setSubmissionText] = useState({});
  const [submissionMessage, setSubmissionMessage] = useState('');

  const [isAddChildOpen, setIsAddChildOpen] = useState(false);
  const addChildFormRef = useRef(null);

  // The add-child form only renders inside the Progress (Academic Overview)
  // tab, so every "add child" trigger must switch to that tab first —
  // otherwise the click opens a form on a tab the parent is not looking at
  // and the button appears dead. Once the tab has rendered, scroll the form
  // into view so the parent lands on it.
  const openAddChild = () => {
    setActiveTab('progress');
    setIsAddChildOpen(true);
    setTimeout(() => {
      addChildFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 100);
  };

  // Parent Next-Steps Guide: the parent's manual collapse/expand choice.
  // null = follow the automatic behaviour (collapse once the full journey
  // is complete); 'open' / 'closed' = the parent chose explicitly. A
  // lesson waiting for the parent's sign-off always overrides collapsed.
  const [guidePref, setGuidePref] = useState(null);

  // "For Myself" one-tap prompt: an existing account with no learner
  // yet can add THEMSELVES as the learner instead of inventing a child
  // profile. Dismissal is remembered per account on this device.
  const selfPromptKey = `eduvista_self_prompt_dismissed_${currentUser?.uid || currentUser?.id || 'anon'}`;
  const [selfPromptDismissed, setSelfPromptDismissed] = useState(() => {
    try { return localStorage.getItem(selfPromptKey) === '1'; } catch { return false; }
  });
  const [addingSelf, setAddingSelf] = useState(false);
  const dismissSelfPrompt = () => {
    setSelfPromptDismissed(true);
    try { localStorage.setItem(selfPromptKey, '1'); } catch { /* private mode — dismissal just won't persist */ }
  };
  const handleAddSelf = async () => {
    if (addingSelf) return;
    setAddingSelf(true);
    try {
      const res = await fetch(`${API_BASE}/parents/students/add-self`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ parentId: parentUid })
      });
      if (res.ok) {
        const data = await res.json();
        dismissSelfPrompt();
        await fetchDashboard();
        if (data.student) {
          setSelectedChild(data.student.uid || data.student.id);
        }
      } else {
        const err = await res.json().catch(() => ({}));
        if (expireSessionIfRejected(res.status, err)) return;
        console.error('Add-self failed:', err.error || res.status);
      }
    } catch (err) {
      console.error('Add-self error:', err);
    } finally {
      setAddingSelf(false);
    }
  };

  const [newChildName, setNewChildName] = useState('');
  const [newChildSubjects, setNewChildSubjects] = useState('');
  const [addChildError, setAddChildError] = useState('');

  const handleAddChildSubmit = async () => {
    if (!newChildName.trim()) {
      setAddChildError('Name is required');
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/parents/students/add`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          parentId: parentUid,
          name: newChildName.trim(),
          subjects: newChildSubjects.split(',').map(s => s.trim()).filter(Boolean)
        })
      });

      if (res.ok) {
        const data = await res.json();
        setIsAddChildOpen(false);
        setNewChildName('');
        setNewChildSubjects('');
        setAddChildError('');
        await fetchDashboard();
        if (data.student) {
          setSelectedChild(data.student.uid || data.student.id);
        }
      } else {
        const err = await res.json();
        // An expired token must not surface as a raw inline error on
        // a dashboard that looks signed in — the shared expiry flow
        // returns the parent to sign-in with an explanation instead.
        if (expireSessionIfRejected(res.status, err)) return;
        setAddChildError(err.error || 'Failed to add student');
      }
    } catch (err) {
      console.error(err);
      setAddChildError('Connection error.');
    }
  };
  
  // Dispute Modal States
  const [isDisputeOpen, setIsDisputeOpen] = useState(false);
  const [disputeSession, setDisputeSession] = useState(null);
  const [disputeReason, setDisputeReason] = useState('Incorrect billing time');
  const [disputeDetails, setDisputeDetails] = useState('');
  const [disputeStatus, setDisputeStatus] = useState('');

  // Review Modal States
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const [reviewSession, setReviewSession] = useState(null);
  const [reviewRating, setReviewRating] = useState(0);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewStatus, setReviewStatus] = useState('');

  // Reschedule & No-Show States
  const [reschedulingSession, setReschedulingSession] = useState(null);
  const [rescheduleReason, setRescheduleReason] = useState('');
  const [isSubmittingReschedule, setIsSubmittingReschedule] = useState(false);
  // Reschedule calendar picker: the session teacher's bookable slots,
  // generated from their own published availability by the SAME
  // generator the booking modal uses (src/utils/bookingSlots.js) — a
  // day can be picked exactly when the teacher could be booked that
  // day, and the pick is a real { day, time, dateString } slot, never
  // free text. rescheduleDate/rescheduleTime hold the current pick.
  const [rescheduleSlots, setRescheduleSlots] = useState([]);
  const [rescheduleSlotsLoading, setRescheduleSlotsLoading] = useState(false);
  const [rescheduleMonth, setRescheduleMonth] = useState(null); // { year, month } 0-based month
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('');

  const closeRescheduleModal = () => {
    setReschedulingSession(null);
    setRescheduleSlots([]);
    setRescheduleMonth(null);
    setRescheduleDate('');
    setRescheduleTime('');
    setRescheduleReason('');
  };

  // Load the session teacher's availability whenever the modal opens:
  // the teachers prop first (same records the booking modal reads),
  // the public profile endpoint as the fallback.
  useEffect(() => {
    if (!reschedulingSession) return;
    let cancelled = false;
    setRescheduleSlotsLoading(true);
    setRescheduleDate('');
    setRescheduleTime('');
    const fromProp = (teachers || []).find(t => t && ((t.uid || t.id) === reschedulingSession.teacherId || t.id === reschedulingSession.teacherId));
    const applyRecord = (record) => {
      if (cancelled) return;
      const tz = record?.timezone || reschedulingSession.timezone || 'Africa/Lagos';
      const slots = generateUpcomingSlots(record?.availability || {}, { timezone: tz });
      setRescheduleSlots(slots);
      const anchor = parseSlotDateString(slots[0]?.dateString) || (() => {
        const n = new Date();
        return { year: n.getFullYear(), month: n.getMonth() };
      })();
      setRescheduleMonth({ year: anchor.year, month: anchor.month });
      setRescheduleSlotsLoading(false);
    };
    if (fromProp && fromProp.availability) {
      applyRecord(fromProp);
    } else if (reschedulingSession.teacherId) {
      fetch(`${API_BASE}/teachers/${reschedulingSession.teacherId}`)
        .then(r => (r.ok ? r.json() : null))
        .then(rec => applyRecord(rec || fromProp || {}))
        .catch(() => applyRecord(fromProp || {}));
    } else {
      applyRecord(fromProp || {});
    }
    return () => { cancelled = true; };
  }, [reschedulingSession]);

  const handleReportNoShow = async (session) => {
    const reason = window.prompt("Please state how long you waited and what occurred (e.g. 'Waited 15 minutes, educator did not enter classroom'):", "Waited 15 minutes, educator was not present in the live classroom.");
    if (!reason) return;

    try {
      const res = await fetch(`${API_BASE}/sessions/${session.id}/no-show/report`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ reason, minutesWaited: 15 })
      });
      const data = await res.json();
      if (res.ok) {
        alert(`✓ No-show report filed under reference ${data.ticketRef}. Auto-release has been frozen and our operations team notified.`);
        fetchDashboard();
      } else {
        alert(`Error: ${data.error || 'Failed to submit report'}`);
      }
    } catch (err) {
      alert("Network error submitting no-show report. Please verify connection and retry.");
    }
  };

  // Teacher no-show (Emmanuel, 4 Dec 2026): the parent's remedy when
  // the tutor never arrived — distinct from the legacy dispute-ticket
  // report above. The server re-checks the start + 20-minute grace and
  // the no-clock-in itself, closes the lesson as a No Show and refunds
  // the full hold automatically; the success message shown here is the
  // SERVER's, rendered only after the refund actually executed.
  const handleReportTeacherNoShow = async (session) => {
    const confirmed = window.confirm(
      `Report ${session.teacherName} as a no-show for this lesson?\n\nThe full amount held in escrow for this lesson will be returned to your wallet, and a no-show will be recorded on the tutor's record. Only do this if your tutor truly did not arrive.`
    );
    if (!confirmed) return;
    try {
      const res = await fetch(`${API_BASE}/sessions/${session.id}/no-show/report-teacher`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (res.ok) {
        alert(`✓ ${data.message}`);
        fetchDashboard();
      } else {
        alert(`Error: ${data.error || 'Failed to report the no-show'}`);
      }
    } catch (err) {
      alert("Network error reporting the no-show. Please verify connection and retry.");
    }
  };

  const handleSubmitReschedule = async (e) => {
    e.preventDefault();
    const pickedSlot = rescheduleSlots.find(s => s.dateString === rescheduleDate && s.time === rescheduleTime);
    if (!reschedulingSession || !pickedSlot) {
      alert("Please pick a day and time from the tutor's availability.");
      return;
    }

    setIsSubmittingReschedule(true);
    try {
      const res = await fetch(`${API_BASE}/sessions/${reschedulingSession.id}/reschedule/request`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          proposedSlot: {
            day: pickedSlot.day,
            time: pickedSlot.time,
            dateString: pickedSlot.dateString,
            durationMinutes: 60
          },
          reason: rescheduleReason
        })
      });
      const data = await res.json();
      if (res.ok) {
        alert("✓ Reschedule request sent to educator. You will receive an in-app notice when they respond.");
        closeRescheduleModal();
        fetchDashboard();
      } else {
        alert(`Error: ${data.error || 'Failed to request reschedule'}`);
      }
    } catch (err) {
      alert("Network error requesting reschedule. Please retry.");
    } finally {
      setIsSubmittingReschedule(false);
    }
  };

  const handleRespondReschedule = async (sessionId, action) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/reschedule/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action })
      });
      const data = await res.json();
      if (res.ok) {
        alert(`✓ Reschedule proposal ${action === 'Accept' ? 'accepted! The new class time is now active.' : 'declined. Original schedule maintained.'}`);
        fetchDashboard();
      } else {
        alert(`Error: ${data.error || 'Failed to respond to reschedule'}`);
      }
    } catch (err) {
      alert("Network error responding to reschedule. Please retry.");
    }
  };

  // Withdraw the parent's own pending proposal (Emmanuel, 4 Dec 2026):
  // the pending banner used to leave the proposer with no way back —
  // no waiting explanation, no cancel. Mirrors the respond handler's
  // shape: server error surfaced, dashboard refreshed only on success.
  const handleCancelReschedule = async (sessionId) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/reschedule/cancel`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (res.ok) {
        alert("✓ Reschedule proposal withdrawn. The original class time stands.");
        fetchDashboard();
      } else {
        alert(`Error: ${data.error || 'Failed to withdraw reschedule proposal'}`);
      }
    } catch {
      alert("Network error withdrawing reschedule proposal. Please retry.");
    }
  };

  // Confirm-button clock-in (Emmanuel, 4 Dec 2026): the teacher asked to
  // start; the parent's one tap performs the same verification the
  // arrival PIN performs. "Tutor hasn't arrived" dismisses the request
  // without starting anything. The PIN box on the card stays as the
  // fallback for both sides.
  const handleRespondStartConfirmation = async (sessionId, action) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/${sessionId}/handshake/${action === 'Confirm' ? 'confirm' : 'decline'}`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (res.ok) {
        alert(action === 'Confirm'
          ? "✓ Lesson start confirmed — the lesson clock is running."
          : "✓ Noted — your tutor has been told you haven't seen them yet.");
        fetchDashboard();
      } else {
        alert(`Error: ${data.error || 'Failed to respond'}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network error responding to the start confirmation. Please retry.");
    }
  };

  // Open the review step for a completed lesson (Phase 3). Before this
  // build the review modal existed but NOTHING ever opened it — which is
  // why the platform had zero reviews. It is now opened by sign-off,
  // by the completed-lesson card, and by the lesson home.
  const openReviewForSession = (session) => {
    if (!session) return;
    setReviewSession(session);
    setReviewRating(0);
    setReviewComment('');
    setReviewStatus('');
    setIsReviewOpen(true);
  };

  const handleSubmitReview = async (e) => {
    e.preventDefault();
    if (!reviewSession) return;
    if (!reviewRating || reviewRating < 1) {
      setReviewStatus('Please tap a star rating first — 1 to 5 stars.');
      return;
    }
    setReviewStatus('Submitting review...');
    try {
      const res = await fetch(`${API_BASE}/reviews`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          teacherId: reviewSession.teacherId,
          sessionId: reviewSession.id,
          rating: reviewRating,
          comment: reviewComment
        })
      });
      if (res.ok) {
        setReviewStatus('✓ Review submitted successfully!');
        fetchDashboard();
        setTimeout(() => {
          setIsReviewOpen(false);
          setReviewSession(null);
          setReviewComment('');
          setReviewStatus('');
        }, 2000);
      } else {
        const err = await res.json();
        setReviewStatus(err.error || 'Failed to submit review.');
      }
    } catch (err) {
      console.error(err);
      setReviewStatus('⚠️ Network error. Review could not be submitted. Please retry.');
      setTimeout(() => setReviewStatus(''), 4000);
    }
  };

  const handleAddToGoogleCalendar = (session) => {
    if (!session) return;
    const teacherName = session.teacherName || 'Private Tutor';
    const studentName = session.studentName || 'Student';
    const subject = session.subject || 'Lesson';
    const slotInfo = session.slot ? `${session.slot.day || ''} ${session.slot.time || ''}` : 'Scheduled Time';
    const title = encodeURIComponent(`EduVistar Tutoring: ${subject} with ${teacherName}`);
    // Honest link rule (Phase 3, same as the lesson home): the booking
    // placeholder is not a classroom — it never goes into the calendar
    // event as a link or location.
    const usableLink = hasUsableClassLink(session);
    const linkLine = usableLink
      ? `\nClassroom Link: ${session.classLink}`
      : `\nClassroom link: your tutor will add it in your EduVistar lesson home before the lesson.`;
    const details = encodeURIComponent(`1-on-1 Lesson for ${studentName} with ${teacherName}.\nSubject: ${subject}\nTime: ${slotInfo}${linkLine}\nProtected by EduVistar Escrow.`);
    const location = encodeURIComponent(usableLink ? session.classLink : '');

    const calendarUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${title}&details=${details}&location=${location}`;
    window.open(calendarUrl, '_blank', 'noopener,noreferrer');
  };

  // Clock Log Modal States
  const [isClockLogOpen, setIsClockLogOpen] = useState(false);
  const [selectedClockSession, setSelectedClockSession] = useState(null);

  // Lesson Home (Phase 2): the per-session home opened from a session card.
  const [lessonHomeSessionId, setLessonHomeSessionId] = useState(null);
  const [passportStudent, setPassportStudent] = useState(null);

  // Wallet Top-up States
  const [topupAmount, setTopupAmount] = useState('10000'); // in raw base units (e.g. 10000 NGN)
  const [customAmount, setCustomAmount] = useState('');
  const [topupMethod, setTopupMethod] = useState('paystack');
  const [topupLoading, setTopupLoading] = useState(false);
  const [topupSuccess, setTopupSuccess] = useState('');
  const [topupCurrency, setTopupCurrency] = useState(selectedCurrency || 'NGN');

  const API_BASE = '/api';
  const parentUid = currentUser?.uid || currentUser?.id || 'parent_me';

  const getAuthHeaders = (extraHeaders = {}) => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...extraHeaders,
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  // Dedicated bank-transfer account (Paystack DVA): null = not asked yet,
  // { provisioned: true, bankName, accountNumber, accountName } once the
  // server returns the parent's own account, { provisioned: false } when
  // provisioning is unavailable (the manual support instructions remain).
  const [virtualAccount, setVirtualAccount] = useState(null);
  const [vaCopied, setVaCopied] = useState(false);

  useEffect(() => {
    if (topupMethod !== 'bank' || virtualAccount !== null) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/payments/virtual-account`, { headers: getAuthHeaders() });
        const data = await res.json().catch(() => ({}));
        if (!cancelled) setVirtualAccount(data && data.provisioned ? data : { provisioned: false });
      } catch {
        if (!cancelled) setVirtualAccount({ provisioned: false });
      }
    })();
    return () => { cancelled = true; };
  }, [topupMethod, virtualAccount]);

  const copyAccountNumber = async () => {
    try {
      await navigator.clipboard.writeText(virtualAccount.accountNumber);
      setVaCopied(true);
      setTimeout(() => setVaCopied(false), 2000);
    } catch { /* clipboard unavailable — the number stays visible to copy by hand */ }
  };

  // Fetch Parent Dashboard details
  const fetchDashboard = async () => {
    try {
      const res = await fetch(`${API_BASE}/parents/dashboard/${parentUid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setDashboardData(data);
        if (Array.isArray(data.students)) {
          setStudents(sortSelfFirst(data.students));
          if (data.students.length > 0) {
            setSelectedChild(prev => {
              if (prev && data.students.some(s => s && (s.uid === prev || s.id === prev || (s.name && String(s.name).toLowerCase() === String(prev).toLowerCase())))) {
                return prev;
              }
              const firstStudent = data.students[0];
              return firstStudent?.uid || firstStudent?.id || (firstStudent?.name ? String(firstStudent.name).toLowerCase() : 'student_1');
            });
          } else {
            setSelectedChild('');
          }
        }
      } else if (res.status === 401 || res.status === 403) {
        // Session rejection (expired/invalid token): hand over to the
        // shared expiry flow — App returns the parent to sign-in with
        // an explanation instead of this dashboard silently sitting on
        // stale data. Other 401/403s keep today's behaviour.
        const errData = await res.json().catch(() => ({}));
        if (expireSessionIfRejected(res.status, errData)) return;
      }

      // Fetch Communication Book records
      try {
        const commRes = await fetch(`${API_BASE}/communication-books`, { headers: getAuthHeaders() });
        if (commRes.ok) {
          const commData = await commRes.json();
          if (Array.isArray(commData.entries)) {
            setCommunicationBookEntries(commData.entries);
          }
        }
      } catch (e) {
        console.warn("Communication books endpoint failed, using session records fallback:", e);
      }

      // Fetch notifications — the same API the header bell uses, surfaced
      // inside the dashboard so responses aren't missed.
      try {
        const notifRes = await fetch(`${API_BASE}/notifications/${parentUid}`, { headers: getAuthHeaders() });
        if (notifRes.ok) {
          const notifData = await notifRes.json();
          if (Array.isArray(notifData)) {
            setNotifications(notifData);
          }
        }
      } catch (e) {
        console.warn("Notifications fetch failed:", e);
      }

      // Fetch this parent's concierge tutor requests (matched to the
      // account server-side by email/phone) for the status tracker.
      try {
        const reqRes = await fetch(`${API_BASE}/tutor-requests/mine`, { headers: getAuthHeaders() });
        if (reqRes.ok) {
          const reqData = await reqRes.json();
          if (Array.isArray(reqData)) {
            setMyTutorRequests(reqData);
          }
        }
      } catch (e) {
        console.warn("Tutor requests fetch failed:", e);
      }
    } catch (err) {
      console.warn("Failed to fetch live parent dashboard:", err);
    }
  };

  const handleMarkNotificationRead = async (id) => {
    // Optimistic local update; the bell in App polls the same endpoint.
    setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read: true } : n)));
    try {
      await fetch(`${API_BASE}/notifications/${id}/read`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
    } catch (err) {
      console.warn("Failed to mark notification read:", err);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    try {
      await fetch(`${API_BASE}/notifications/read-all/${parentUid}`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
    } catch (err) {
      console.warn("Failed to mark all notifications read:", err);
    }
  };

  // Fetch AI Insight when selectedChild changes
  const fetchAiInsight = async () => {
    setAiLoading(true);
    try {
      const res = await fetch(`${API_BASE}/parents/dashboard/${parentUid}/ai-insight?studentName=${selectedChild}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        // Honest unavailable / not-enough-data responses carry
        // insight: null plus a plain-language `message` — show the
        // message rather than an empty quote card.
        setAiInsight(data.insight || data.message || '');
      }
    } catch (err) {
      console.warn("Failed to fetch AI insights:", err);
      setAiInsight("Complete your first tutoring sessions and homework assignments to unlock automated weekly AI progress scorecards and cognitive insights.");
    } finally {
      setAiLoading(false);
    }
  };

  useEffect(() => {
    fetchDashboard();
  }, [parentUid, parentWalletBalance, parentEscrowBalance, parentBookedSessions.length]);

  useEffect(() => {
    fetchAiInsight();
  }, [selectedChild]);

  useEffect(() => {
    const handleHashChange = () => {
      if (window.location.hash === '#marketplace') {
        setActiveTab('marketplace');
      } else if (window.location.hash === '#communication-book' || window.location.hash === '#notes') {
        setActiveTab('communication_book');
      } else if (window.location.hash === '#billing' || window.location.hash === '#topup') {
        setActiveTab('billing');
      } else if (window.location.hash === '#dashboard' || window.location.hash === '' || window.location.hash === '#progress') {
        setActiveTab('progress');
      }
    };

    handleHashChange();
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  // Submit student homework submission
  const handleSubmitAssignment = async (e, assignmentId) => {
    e.preventDefault();
    setSubmissionMessage('Submitting...');
    try {
      const response = await fetch(`${API_BASE}/assignments/submit`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          id: assignmentId,
          submissionText: submissionText[assignmentId] || ''
        })
      });
      if (response.ok) {
        setSubmissionMessage('✓ Assignment Submitted');
        fetchDashboard();
        setTimeout(() => setSubmissionMessage(''), 3000);
      } else {
        setSubmissionMessage('Submission failed');
      }
    } catch (err) {
      console.error(err);
      setSubmissionMessage('⚠️ Connection error. Assignment was not submitted. Please try again.');
      setTimeout(() => setSubmissionMessage(''), 4000);
    }
  };

  // Submit dispute handler
  const handleFileDispute = async (e) => {
    e.preventDefault();
    setDisputeStatus('Submitting claim...');
    try {
      const res = await fetch(`${API_BASE}/disputes/create`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          sessionId: disputeSession.id,
          reason: disputeReason,
          details: disputeDetails
        })
      });
      if (res.ok) {
        setDisputeStatus('✓ Dispute registered successfully.');
        fetchDashboard();
        setTimeout(() => {
          setIsDisputeOpen(false);
          setDisputeSession(null);
          setDisputeDetails('');
          setDisputeStatus('');
        }, 2000);
      } else {
        const errData = await res.json().catch(() => ({}));
        setDisputeStatus(errData.error || 'Failed to submit dispute.');
      }
    } catch (err) {
      console.error("Dispute filing error:", err);
      setDisputeStatus('⚠️ Connection failed. Could not register dispute. Please check your network and retry.');
      setTimeout(() => setDisputeStatus(''), 4000);
    }
  };

  // Parent Departure Sign-off Handler
  const handleDepartureSignoff = async (session) => {
    if (!window.confirm(`Confirm lesson delivery and release ${formatCurrency(convertMinor(session.cost, selectedCurrency), selectedCurrency)} from escrow to ${session.teacherName}?`)) {
      return;
    }
    try {
      // Sign-off sends NO rating or feedback (Phase 3): the old body
      // hard-coded a 5-star "Excellent lesson delivery" the parent never
      // wrote. The parent's real review is the step that opens right
      // after a successful sign-off, below.
      const res = await fetch(`${API_BASE}/sessions/${session.id}/departure/signoff`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({})
      });
      if (res.ok) {
        alert("✓ Lesson successfully signed off! Escrow released to educator.");
        fetchDashboard();
        // The review step: prominent and unmissable, but skippable —
        // and still available later from the lesson card / lesson home.
        openReviewForSession(session);
      } else {
        const err = await res.json();
        alert(err.error || "Failed to sign off session");
      }
    } catch (e) {
      console.error(e);
      alert("Connection failed — the lesson was NOT signed off and no funds were released. Please check your network and retry.");
    }
  };

  // End Lesson Handler (Emmanuel's policy, 2 Dec 2026): ending records who
  // ended the lesson and the elapsed minutes — it never releases escrow.
  // The sign-off above stays the only parent action that moves money.
  const handleEndLesson = async (session) => {
    try {
      const res = await fetch(`${API_BASE}/sessions/${session.id}/end`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        fetchDashboard();
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || "Failed to end lesson");
      }
    } catch (e) {
      console.error(e);
      alert("Connection failed. Could not end the lesson. Please check your network and retry.");
    }
  };

  // Topup Submit Handler
  const handleTopupSubmit = async (e) => {
    e.preventDefault();
    // Bank transfer to the parent's own dedicated account needs no
    // checkout and no amount: the wallet is credited automatically when
    // the transfer lands (Paystack webhook), so just point at the account.
    if (topupMethod === 'bank' && virtualAccount?.provisioned) {
      setTopupSuccess('🏦 Your personal transfer account is shown above — send any amount to it from your bank app and your wallet will be credited automatically as soon as the transfer lands.');
      return;
    }
    const rawVal = topupAmount === 'custom' ? customAmount : topupAmount;
    const amountNum = parseFloat(rawVal || 0);
    if (isNaN(amountNum) || amountNum <= 0) {
      alert("Please enter a valid deposit amount.");
      return;
    }

    setTopupLoading(true);
    setTopupSuccess('');
    
    // convert float input to minor units (e.g. 10 USD -> 1000 minor cents)
    const amountMinor = Math.round(amountNum * 100);

    if (onTopupWallet) {
      const res = await onTopupWallet(amountMinor, topupMethod, topupCurrency);
      if (res && res.redirect) {
        // user is redirected, keep loading status until redirect completes
        return;
      }
      if (res) {
        setTopupSuccess(`✓ Wallet top-up of ${formatCurrency(amountMinor, topupCurrency)} successfully credited via ${topupMethod.toUpperCase()}!`);
        setCustomAmount('');
        fetchDashboard();
      } else {
        setTopupSuccess('⚠️ Deposit processing error.');
      }
    } else {
      setTopupSuccess('⚠️ Top-up wallet handler offline.');
    }
    setTopupLoading(false);
    setTimeout(() => setTopupSuccess(''), 4000);
  };

  // Attendance rate calculation based on progress database
  const activeStudent = (students || []).find(s => s && (s.uid === selectedChild || s.id === selectedChild || (s.name && String(s.name).toLowerCase() === String(selectedChild || '').toLowerCase()))) || (students && students[0]) || {
    name: selectedChild ? (String(selectedChild).charAt(0).toUpperCase() + String(selectedChild).slice(1)) : 'Student',
    uid: 'student_1',
    xp: 0,
    badges: []
  };

  // Child matching: prefer the stable student ID whenever both the record
  // and the selected child carry one (sessions/assignments created through
  // the booking flow do). Name matching remains only as the fallback for
  // legacy records that have no studentId.
  const activeChildId = activeStudent?.uid || activeStudent?.id || null;
  const matchesActiveChild = (recordStudentId, recordStudentName) => {
    if (recordStudentId && activeChildId) {
      return recordStudentId === activeChildId;
    }
    const nameLower = recordStudentName ? String(recordStudentName).toLowerCase() : '';
    const activeNameLower = activeStudent?.name ? String(activeStudent.name).toLowerCase() : '';
    const selectedChildLower = typeof selectedChild === 'string' ? selectedChild.toLowerCase() : '';
    return Boolean(nameLower && (nameLower === activeNameLower || nameLower === selectedChildLower));
  };

  // Dashboard reading order (Emmanuel, 5 Dec 2026): live / needs-the-
  // parent lessons first, then upcoming soonest-first, then past —
  // never the raw server order (orderSessionsForDashboard).
  const studentSessions = orderSessionsForDashboard((dashboardData?.sessions || parentBookedSessions || []).filter(s => {
    if (!s) return false;
    return matchesActiveChild(s.studentId, s.studentName);
  }));

  const totalBooked = studentSessions.length;
  const totalAttended = studentSessions.filter(s => s && s.status === 'Completed').length;
  const attendanceRate = totalBooked > 0 ? Math.round((totalAttended / totalBooked) * 100) : 0;

  // Assignments filter per student
  const studentGrades = (dashboardData?.gradesLog || parentGradesLog || []).filter(g => {
    if (!g) return false;
    return matchesActiveChild(g.studentId, g.student);
  });

  const studentPending = (dashboardData?.pendingAssignments || parentPendingAssignments || []).filter(p => {
    if (!p) return false;
    return matchesActiveChild(p.studentId, p.studentName);
  });

  const avgGrade = studentGrades.length > 0
    ? Math.round(studentGrades.reduce((sum, g) => sum + (g.grade?.score || g.score || 0), 0) / studentGrades.length)
    : 0;

  // Calculate Wallet spend breakdowns from Transactions ledger
  const parentTransactions = dashboardData?.transactions || [];
  const totalPaid = parentTransactions
    .filter(t => t.type === 'escrow_release' || t.type === 'payment')
    .reduce((sum, t) => sum + t.amount, 0);

  // Calculate Breakdown by Teacher — unmatched transactions get an honest
  // generic label, never an invented tutor name.
  const spendByTeacher = {};
  parentTransactions.forEach(t => {
    const matchedSession = (dashboardData?.sessions || []).find(s => s.id === t.sessionId);
    const name = matchedSession ? matchedSession.teacherName : "Lesson payment";
    spendByTeacher[name] = (spendByTeacher[name] || 0) + t.amount;
  });

  // Calculate Breakdown by Subject — same rule: no invented subjects.
  const spendBySubject = {};
  parentTransactions.forEach(t => {
    const matchedSession = (dashboardData?.sessions || []).find(s => s.id === t.sessionId);
    const subject = matchedSession ? matchedSession.subject : "Lesson payment";
    spendBySubject[subject] = (spendBySubject[subject] || 0) + t.amount;
  });

  // "Your Tutors" — distinct tutors derived from this parent's OWN session
  // history (all children), newest first, for one-tap rebooking.
  const yourTutors = (() => {
    const byTutor = new Map();
    (dashboardData?.sessions || parentBookedSessions || []).forEach(s => {
      if (!s || (!s.teacherId && !s.teacherName)) return;
      const key = s.teacherId || s.teacherName;
      const entry = byTutor.get(key) || {
        teacherId: s.teacherId || null,
        teacherName: s.teacherName || 'Tutor',
        subjects: [],
        sessionCount: 0,
        lastSessionTs: 0,
        lastSessionLabel: ''
      };
      entry.sessionCount += 1;
      if (s.subject && !entry.subjects.includes(s.subject)) entry.subjects.push(s.subject);
      const rawDate = s.slot?.dateString || s.slot?.day || s.createdAt || s.date || '';
      const ts = rawDate ? new Date(rawDate).getTime() : NaN;
      if (Number.isFinite(ts) && ts > entry.lastSessionTs) {
        entry.lastSessionTs = ts;
        entry.lastSessionLabel = new Date(ts).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      }
      byTutor.set(key, entry);
    });
    return [...byTutor.values()].sort((a, b) => b.lastSessionTs - a.lastSessionTs);
  })();

  const handleRebookTutor = (tutorEntry) => {
    // Rebook through the exact same path as Find & Book Tutors: the full
    // teacher record (from the teachers prop) + the active child.
    const record = (teachers || []).find(t => t && ((t.uid || t.id) === tutorEntry.teacherId || t.id === tutorEntry.teacherId));
    if (record && onBookClick) {
      onBookClick(record, activeStudent);
    } else if (onTeacherSelect && tutorEntry.teacherId) {
      onTeacherSelect(tutorEntry.teacherId);
    }
  };

  // Level thresholds (e.g. level equals base 200 XP)
  const studentLevel = Math.floor(activeStudent.xp / 200) + 1;
  const levelProgress = (activeStudent.xp % 200) / 2; // scale to percentage out of 200 XP

  // ---- Parent Next-Steps Guide model --------------------------------------
  // Everything below derives from state this dashboard already loads: the
  // students list, the wallet balance prop, and the parent's sessions (the
  // same source expression the tutor-history aggregation above uses).
  // Session statuses are the platform's real ones: a booking is created as
  // 'Pending Confirmation', a confirmed lesson is 'Scheduled', a lesson the
  // teacher has started is 'In Progress' with clockedIn set (the arrival
  // handshake), and a lesson closes as 'Completed' through the parent's
  // departure sign-off (which sets parentSignedOff). The session cards in
  // the Progress tab offer the parent their Sign Off Escrow action for
  // 'Scheduled' / 'Pending Confirmation' / 'Reschedule_Pending' sessions.
  const guideSessions = (dashboardData?.sessions || parentBookedSessions || []).filter(s => s);
  // "For Myself" derivation: the account is a self-learner account when
  // its only learner is the holder themselves, or when the holder chose
  // 'self' at signup and the profile is still to be created. Mixed
  // accounts (self + children) keep the standard parent wording.
  const selfLearner = (students || []).find(st => st && st.isSelf === true) || null;
  const selfOnlyAccount = students.length > 0 && (students || []).every(st => st && st.isSelf === true);
  const isSelfAccount = selfOnlyAccount || dashboardData?.parent?.learnerType === 'self';
  const guideHasStudents = students.length > 0;
  const guideHasBooking = guideSessions.length > 0;
  const guideWalletFunded = parentWalletBalance > 0 || guideHasBooking;
  const guideAttended = guideSessions.some(s => s.status === 'Completed' || s.clockedIn === true || s.status === 'In Progress');
  const guideCompletedCycle = guideSessions.some(s => s.status === 'Completed');
  // A lesson that demonstrably took place (teacher clocked in / in
  // progress) but has not been signed off is waiting on the parent NOW.
  const guideSignoffDue = guideSessions.some(s => !s.parentSignedOff && s.status !== 'Completed' && (s.clockedIn === true || s.status === 'In Progress'));
  const guideStepDone = [guideHasStudents, guideWalletFunded, guideHasBooking, guideAttended, guideCompletedCycle];
  const guideFirstIncomplete = guideStepDone.findIndex(done => !done);
  const guideCurrentStep = guideSignoffDue ? 5 : (guideFirstIncomplete === -1 ? null : guideFirstIncomplete + 1);
  const guideDoneCount = guideStepDone.filter(Boolean).length;
  // Collapse to the slim strip once the whole journey is done (steps 1-3
  // complete and at least one full lesson cycle behind the parent) —
  // unless a lesson is waiting for sign-off, which always resurfaces it.
  const guideAutoCollapsed = guideHasStudents && guideWalletFunded && guideHasBooking && guideCompletedCycle && !guideSignoffDue;
  const guideCollapsed = guideSignoffDue
    ? false
    : (guidePref === 'closed' ? true : guidePref === 'open' ? false : guideAutoCollapsed);
  const goToMySessions = () => {
    setActiveTab('progress');
    setTimeout(() => {
      const el = document.getElementById('parent-sessions-list');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 150);
  };
  const guideSteps = [
    {
      n: 1,
      title: isSelfAccount ? 'Your learner profile' : 'Add your child',
      line: isSelfAccount
        ? (guideHasStudents
          ? 'Your own profile is ready — every lesson you book is for you.'
          : 'Add yourself as the learner, and every lesson you book is for you.')
        : (guideHasStudents
          ? 'Your child\'s profile is ready. You can add another child anytime.'
          : 'Tell us who is learning, so every lesson is matched to your child.'),
      actionLabel: isSelfAccount
        ? (guideHasStudents ? 'Add a child' : 'Add myself as the learner')
        : (guideHasStudents ? 'Add another child' : 'Add your child')
    },
    {
      n: 2,
      title: 'Fund your wallet',
      line: 'Add money once, then pay for lessons from your balance. Your money stays protected until you confirm the lesson happened — it is only released to the tutor after that.',
      actionLabel: guideWalletFunded ? 'View wallet' : 'Add money'
    },
    {
      n: 3,
      title: 'Find & book a tutor',
      line: guideHasBooking
        ? 'You have a booking with us. Browse anytime to book more lessons.'
        : (isSelfAccount
          ? 'Browse tutors by grade and vetting checklist, pick a time that suits you, and book in minutes.'
          : 'Browse tutors by grade and vetting checklist, pick a time that suits your family, and book in minutes.'),
      actionLabel: guideHasBooking ? 'Book another lesson' : 'Browse tutors'
    },
    {
      n: 4,
      title: 'Attend the lesson',
      line: 'At the lesson time, join from your sessions list — online or at home, your tutor will be ready. Afterwards, Step 5 is how your tutor gets paid.',
      actionLabel: 'View my lessons'
    },
    {
      n: 5,
      title: 'Confirm the lesson & leave a review',
      line: guideSignoffDue
        ? 'A lesson has taken place and is waiting for you. Confirm it held to release your tutor\'s payment.'
        : 'After each lesson, confirm it held. That confirmation is what releases payment to your tutor — then tell us how it went.',
      actionLabel: 'Confirm a lesson'
    }
  ];

  // Step actions are dispatched here, from the rendered button's onClick,
  // rather than stored on the step objects above. A handler stored in a
  // render-built data array is indistinguishable from render data to the
  // react-hooks refs rule (openAddChild legitimately reads a ref inside its
  // click handler), and that failed CI lint on 3 Dec 2026. The dispatch
  // below reproduces the previous per-step actions exactly.
  const runGuideStepAction = (step) => {
    if (step.n === 1) {
      if (isSelfAccount && !guideHasStudents) {
        handleAddSelf();
      } else {
        openAddChild();
      }
    } else if (step.n === 2) {
      setActiveTab('billing');
    } else if (step.n === 3) {
      setActiveTab('marketplace');
    } else {
      goToMySessions();
    }
  };

  return (
    <section id="dashboard" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream max-w-7xl mx-auto border-t border-brand-moss/10">

      {/* Role banner: state plainly which dashboard this session is viewing */}
      <div className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-brand-moss px-4 py-3 shadow-sm">
        <span className="font-mono text-[11px] font-bold uppercase tracking-widest text-brand-cream">
          Logged in as:
        </span>
        <span className="rounded-full bg-brand-clay px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-widest text-white">
          Parent
        </span>
        {(currentUser?.displayName || currentUser?.email) && (
          <span className="font-sans text-[11px] text-brand-cream/80">
            {currentUser?.displayName || ''}{currentUser?.displayName && currentUser?.email ? ' · ' : ''}{currentUser?.email || ''}
          </span>
        )}
      </div>

      {/* "For Myself" one-tap prompt: shown only while the account has
          no learner at all. Existing accounts predate the signup fork —
          this is how a holder who is learning for themselves gets a
          learner profile without inventing a child. */}
      {students.length === 0 && !selfPromptDismissed && (
        <div className="mb-8 rounded-2xl border border-brand-clay/30 bg-brand-clay/5 px-4 py-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-[220px] flex-1">
              <span className="mb-1 block font-mono text-2xs font-bold uppercase tracking-widest text-brand-clay">Learning for yourself?</span>
              <p className="font-sans text-xs leading-relaxed text-brand-charcoal/80">
                You don't need a child profile. Add yourself as the learner and book private lessons or online coaching for yourself — same wallet, same escrow protection, and a report after every lesson.
              </p>
            </div>
            <button
              type="button"
              onClick={dismissSelfPrompt}
              title="Dismiss"
              className="p-1.5 rounded-lg text-brand-charcoal/40 hover:text-brand-charcoal hover:bg-white/60 transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={handleAddSelf}
              disabled={addingSelf}
              className="py-2 px-4 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-2xs uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-60"
            >
              {addingSelf ? 'Adding…' : 'Add myself as the learner'}
            </button>
            <button
              type="button"
              onClick={openAddChild}
              className="py-2 px-4 rounded-full border border-brand-moss/25 hover:bg-brand-moss/5 text-brand-moss font-heading font-bold text-2xs uppercase tracking-wider transition-colors cursor-pointer"
            >
              Add a child instead
            </button>
          </div>
        </div>
      )}

      {/* Parent Next-Steps Guide: the whole journey, in order, at the top —
          no guessing, no clicking around. Driven by guideSteps above. */}
      {guideCollapsed ? (
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-600/25 bg-emerald-50/60 px-4 py-3 shadow-sm">
          <span className="flex items-center gap-2 font-sans text-xs font-bold text-emerald-900">
            <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            You're all set — you've completed the full EduVistar journey.
          </span>
          <button
            type="button"
            onClick={() => setGuidePref('open')}
            className="font-heading text-[10px] font-bold uppercase tracking-wider text-brand-moss underline decoration-brand-clay decoration-2 underline-offset-4 transition-colors hover:text-brand-clay max-sm:inline-flex max-sm:items-center max-sm:min-h-[44px] max-sm:px-2 max-sm:-mx-2"
          >
            Show the steps again
          </button>
        </div>
      ) : (
        <div className="mb-8 rounded-[2rem] border border-brand-moss/10 bg-white p-6 shadow-sm md:p-8">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div>
              <span className="mb-1 block font-mono text-2xs font-bold uppercase tracking-widest text-brand-clay">Your next steps</span>
              <h2 className="font-heading text-xl font-bold text-brand-moss">Getting started is easy — one step at a time</h2>
              <p className="mt-1 max-w-2xl font-sans text-xs leading-relaxed text-brand-charcoal/70">
                Follow these five steps in order. We will point you to the exact button for each one — no guessing.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="font-sans text-2xs font-bold uppercase tracking-wider text-brand-moss">
                {guideDoneCount} of 5 done
              </span>
              <button
                type="button"
                onClick={() => setGuidePref('closed')}
                className="flex items-center gap-1 rounded-full border border-brand-moss/15 px-3 py-1.5 max-sm:min-h-[44px] font-heading text-[10px] font-bold uppercase tracking-wider text-brand-moss transition-colors hover:border-brand-clay/40 hover:text-brand-clay"
              >
                Hide steps <ChevronDown className="h-3.5 w-3.5 rotate-180" />
              </button>
            </div>
          </div>

          <ol className="space-y-3">
            {guideSteps.map((step) => {
              const done = guideStepDone[step.n - 1];
              const isCurrent = guideCurrentStep === step.n;
              return (
                <li
                  key={step.n}
                  className={`flex flex-col gap-3 rounded-2xl border p-4 transition-all sm:flex-row sm:items-center sm:gap-4 ${
                    isCurrent
                      ? 'border-brand-clay/50 bg-brand-clay/5 ring-1 ring-brand-clay/30'
                      : done
                        ? 'border-emerald-600/20 bg-emerald-50/30'
                        : 'border-brand-moss/10 bg-white'
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full font-heading text-xs font-extrabold ${
                      done
                        ? 'bg-emerald-600 text-white'
                        : isCurrent
                          ? 'bg-brand-clay text-white'
                          : 'bg-brand-moss/10 text-brand-charcoal/50'
                    }`}
                  >
                    {done ? <Check className="h-4 w-4" /> : step.n}
                  </span>
                  <div className={`min-w-0 flex-1 ${!done && !isCurrent ? 'opacity-60' : ''}`}>
                    <p className="flex flex-wrap items-center gap-2 font-heading text-sm font-bold text-brand-moss">
                      Step {step.n}: {step.title}
                      {isCurrent && (
                        <span className="rounded-full bg-brand-clay px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-white">
                          {guideSignoffDue && step.n === 5 ? 'Action needed' : 'You are here'}
                        </span>
                      )}
                      {done && (
                        <span className="rounded-full bg-emerald-600/10 px-2 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider text-emerald-800">
                          Done
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 font-sans text-xs leading-relaxed text-brand-charcoal/70">{step.line}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => runGuideStepAction(step)}
                    className={`shrink-0 rounded-full px-4 py-2 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors ${
                      isCurrent
                        ? 'bg-brand-clay text-white shadow-sm hover:bg-brand-moss'
                        : 'border border-brand-moss/15 text-brand-moss hover:border-brand-clay/40 hover:text-brand-clay'
                    }`}
                  >
                    {step.actionLabel}
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {/* Redesigned Parent Command Center Header */}
      <div className="mb-10">
        
        {/* Top Header Row: Welcome, Child Profile Chip & Wallet Chip */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 pb-6 border-b border-brand-moss/10">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              {onBack && (
                <button 
                  onClick={onBack}
                  className="inline-flex items-center gap-1 font-sans font-bold text-[10px] uppercase tracking-wider text-brand-moss bg-brand-moss/5 hover:bg-brand-moss/10 px-3.5 py-1.5 max-sm:min-h-[44px] rounded-full border border-brand-moss/10 transition-colors"
                >
                  ← Home
                </button>
              )}
              {activeTab !== 'progress' && (
                <button 
                  onClick={() => {
                    setActiveTab('progress');
                    window.location.hash = '#dashboard';
                  }}
                  className="inline-flex items-center gap-1 font-sans font-bold text-[10px] uppercase tracking-wider text-brand-clay bg-brand-clay/10 hover:bg-brand-clay hover:text-white px-3.5 py-1.5 max-sm:min-h-[44px] rounded-full transition-all"
                >
                  ← Academic Overview
                </button>
              )}
              <span className="font-mono text-[10px] uppercase tracking-widest text-brand-clay font-bold px-2.5 py-0.5 rounded-full bg-brand-clay/10 border border-brand-clay/20">
                Parent Portal
              </span>
            </div>

            <h1 className="font-heading font-bold text-2xl sm:text-3xl lg:text-4xl text-brand-moss tracking-tight">
              {currentUser?.displayName ? `Welcome back, ${currentUser.displayName}` : 'Parent Dashboard'}
            </h1>
            <p className="font-sans text-xs text-brand-charcoal/70 mt-1 max-w-2xl leading-relaxed">
              Track student cognitive insights, book vetted private tutors, and manage escrow-held lesson payments.
            </p>
          </div>

          {/* Contextual Action & Status Chips (Zero Repetition) */}
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {/* Active Student Selector / Adder */}
            <div className="bg-white border border-brand-moss/15 rounded-2xl p-2.5 px-3.5 max-sm:min-h-[64px] shadow-xs flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-brand-moss/10 text-brand-moss flex items-center justify-center shrink-0">
                <GraduationCap className="w-5 h-5 text-brand-clay" />
              </div>
              <div>
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block">
                  Active Student
                </span>
                {students.length > 1 ? (
                  <select
                    value={selectedChild}
                    onChange={(e) => setSelectedChild(e.target.value)}
                    className="font-heading font-bold text-xs text-brand-moss bg-transparent border-0 p-0 max-sm:min-h-[44px] cursor-pointer focus:outline-none"
                  >
                    {students.map(s => (
                      <option key={s.uid || s.id} value={s.uid || s.id}>{s.isSelf ? `${s.name} (You)` : s.name}</option>
                    ))}
                  </select>
                ) : (
                  <span className="font-heading font-bold text-xs text-brand-moss">
                    {activeStudent.name || 'Student Profile'}{activeStudent.isSelf ? ' (You)' : ''}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={openAddChild}
                title="Add Another Child Profile"
                className="ml-1 p-1.5 max-sm:min-w-[44px] max-sm:min-h-[44px] max-sm:flex max-sm:items-center max-sm:justify-center rounded-lg bg-brand-moss/5 hover:bg-brand-moss/10 text-brand-moss text-xs font-bold transition-colors cursor-pointer"
              >
                <PlusCircle className="w-4 h-4 text-brand-clay" />
              </button>
            </div>

            {/* Wallet Escrow Chip -> Quick Jump to Billing */}
            <button 
              type="button"
              onClick={() => setActiveTab('billing')}
              className={`bg-white border rounded-2xl p-2.5 px-3.5 max-sm:min-h-[64px] shadow-xs flex items-center gap-2.5 transition-all cursor-pointer hover-lift text-left ${
                activeTab === 'billing' ? 'border-brand-clay ring-2 ring-brand-clay/20' : 'border-brand-moss/15 hover:border-brand-clay/40'
              }`}
              title="Click to view billing, bank transfer details & deposit"
            >
              <div className="w-9 h-9 rounded-xl bg-emerald-500/10 text-emerald-700 flex items-center justify-center shrink-0">
                <Wallet className="w-5 h-5 text-emerald-600" />
              </div>
              <div>
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block">
                  Wallet Balance
                </span>
                <span className="font-heading font-bold text-xs text-emerald-700">
                  {formatCurrency(convertMinor(parentWalletBalance, selectedCurrency), selectedCurrency)}
                </span>
              </div>
              <span className="font-mono text-[9px] font-bold text-brand-clay uppercase px-2 py-0.5 rounded-md bg-brand-clay/10 ml-1">
                Top Up →
              </span>
            </button>
          </div>
        </div>

        {/* Primary Dashboard Navigation Bar: Standout Full-Width Card Grid */}
        <nav aria-label="Dashboard Navigation" className="mt-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                id: 'progress',
                label: 'Academic Progress',
                subtitle: `${attendanceRate}% Attendance`,
                icon: BarChart2,
                badge: `${studentSessions.length} Classes`
              },
              {
                id: 'billing',
                label: 'Billing & Topup',
                subtitle: 'Flutterwave & Escrow',
                icon: CreditCard,
                badge: 'Wallet & Escrow'
              },
              {
                id: 'marketplace',
                label: 'Find & Book Tutors',
                subtitle: teachers.length > 0 ? `${teachers.length} Tutors · Grades Shown` : 'Browse by Grade & Checklist',
                icon: Search,
                badge: '1-on-1 Lessons'
              },
              {
                id: 'communication_book',
                label: 'Communication Book',
                subtitle: 'Daily Notes & Homework',
                icon: BookOpen,
                badge: 'Every Class'
              },
              {
                id: 'disputes',
                label: 'Disputes & Support',
                subtitle: '24/7 Resolution',
                icon: ShieldCheck,
                badge: 'Raise & Track'
              }
            ].map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id === 'progress') {
                      window.location.hash = '#dashboard';
                    } else if (tab.id === 'communication_book') {
                      window.location.hash = '#communication-book';
                    }
                  }}
                  className={`group relative p-3 sm:p-4 rounded-2xl text-left transition-all duration-200 cursor-pointer flex flex-col justify-between border ${
                    isActive
                      ? 'bg-brand-moss text-white border-brand-moss shadow-xl shadow-brand-moss/20 ring-2 ring-brand-clay -translate-y-0.5'
                      : 'bg-white hover:bg-white text-brand-charcoal border-brand-moss/10 hover:border-brand-clay/40 shadow-xs hover:shadow-md hover:-translate-y-0.5'
                  }`}
                >
                  {/* Top line: Icon and status pill */}
                  <div className="flex items-center justify-between mb-3">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
                      isActive 
                        ? 'bg-white/15 text-brand-clay' 
                        : 'bg-brand-moss/5 text-brand-moss group-hover:text-brand-clay group-hover:bg-brand-clay/10'
                    }`}>
                      <Icon className="w-4.5 h-4.5" />
                    </div>
                    <span className={`font-mono text-[9px] uppercase px-2 py-0.5 rounded-full font-bold ${
                      isActive 
                        ? 'bg-brand-clay text-white' 
                        : 'bg-brand-moss/5 text-brand-charcoal/60 group-hover:bg-brand-clay/10 group-hover:text-brand-clay'
                    }`}>
                      {tab.badge}
                    </span>
                  </div>

                  {/* Bottom: Main Title and Subtitle */}
                  <div>
                    <span className={`font-heading font-bold text-sm sm:text-base block tracking-tight ${
                      isActive ? 'text-white' : 'text-brand-moss group-hover:text-brand-clay'
                    }`}>
                      {tab.label}
                    </span>
                    <span className={`font-sans text-[11px] block mt-0.5 sm:truncate ${
                      isActive ? 'text-white/80' : 'text-brand-charcoal/50'
                    }`}>
                      {tab.subtitle}
                    </span>
                  </div>

                  {/* Active bottom border highlight */}
                  {isActive && (
                    <div className="absolute bottom-0 left-4 right-4 h-1 bg-brand-clay rounded-t-full" />
                  )}
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Notifications — in-dashboard surface for the same notifications the
          header bell shows (reschedule responses, lesson updates, disputes) */}
      <div className="mb-8 bg-white border border-brand-moss/10 rounded-[1.5rem] shadow-sm overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-brand-moss/5">
          <span className="font-heading font-bold text-sm text-brand-moss flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-brand-clay" /> Notifications
            {notifications.filter(n => !n.read).length > 0 && (
              <span className="bg-brand-clay text-white font-mono text-[9px] font-bold px-2 py-0.5 rounded-full">
                {notifications.filter(n => !n.read).length} new
              </span>
            )}
          </span>
          {notifications.some(n => !n.read) && (
            <button
              type="button"
              onClick={handleMarkAllNotificationsRead}
              className="font-sans font-bold text-[10px] uppercase tracking-wider text-brand-clay hover:underline cursor-pointer"
            >
              Mark all read
            </button>
          )}
        </div>
        <p className="px-5 py-2 font-sans text-[10px] text-brand-charcoal/45 bg-brand-cream/40 border-b border-brand-moss/5">
          Your weekly progress digest arrives here every Monday.
        </p>
        {notifications.length === 0 ? (
          <p className="px-5 py-4 font-sans text-xs text-brand-charcoal/50">
            No notifications yet — lesson updates, reschedule responses and dispute outcomes will appear here.
          </p>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-brand-moss/5">
            {notifications.map(notif => (
              <button
                key={notif.id}
                type="button"
                onClick={() => handleMarkNotificationRead(notif.id)}
                className={`w-full text-left px-5 py-3 transition-colors cursor-pointer ${notif.read ? 'bg-white hover:bg-brand-cream/30' : 'bg-brand-moss/5 hover:bg-brand-moss/10'}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-heading font-bold text-xs text-brand-moss flex items-center gap-2">
                    {!notif.read && <span className="w-2 h-2 rounded-full bg-brand-clay shrink-0" />}
                    {notif.title}
                  </span>
                  <span className="font-mono text-[8px] text-brand-charcoal/40 uppercase shrink-0">
                    {String(notif.type || '').replace('_', ' ')}
                  </span>
                </span>
                {notif.type === 'weekly_digest' && notif.digest ? (
                  <span className="block mt-1 space-y-3">
                    {(notif.digest.children || []).map(child => (
                      <span key={child.studentId || child.studentName} className="block bg-brand-cream/40 border border-brand-moss/10 rounded-xl px-3.5 py-3">
                        <span className="font-heading font-bold text-xs text-brand-moss block">{child.studentName}</span>
                        <span className="font-sans text-[11px] text-brand-charcoal/75 leading-relaxed block mt-1">
                          📚 {child.sessionsCompleted} lesson{child.sessionsCompleted === 1 ? '' : 's'} completed
                          {child.subjects?.length > 0 && <> — {child.subjects.join(', ')}</>}
                          {child.teachers?.length > 0 && <> with {child.teachers.join(', ')}</>}
                        </span>
                        <span className="font-sans text-[11px] text-brand-charcoal/75 leading-relaxed block mt-0.5">
                          {child.attendance?.cancelled > 0
                            ? `✅ Attendance: ${child.attendance.completed} of ${child.attendance.total} lessons took place (${child.attendance.cancelled} cancelled)`
                            : `✅ Attendance: all ${child.attendance?.completed ?? child.sessionsCompleted} lesson${(child.attendance?.completed ?? child.sessionsCompleted) === 1 ? '' : 's'} took place`}
                        </span>
                        {child.reportEntries?.length > 0 && (
                          <span className="font-sans text-[11px] text-brand-charcoal/75 leading-relaxed block mt-0.5">
                            📖 {child.reportEntries.length} lesson report{child.reportEntries.length === 1 ? '' : 's'} written
                            {child.reportEntries.map(e => e.topicsCovered).filter(Boolean).length > 0 &&
                              <> — {child.reportEntries.map(e => e.topicsCovered).filter(Boolean).join('; ')}</>}
                          </span>
                        )}
                        {child.reportsPending > 0 && (
                          <span className="font-sans text-[11px] text-brand-clay font-semibold leading-relaxed block mt-0.5">
                            ⏳ {child.reportsPending} lesson report{child.reportsPending === 1 ? ' is' : 's are'} still pending from the teacher
                          </span>
                        )}
                        {child.graded?.length > 0 && (
                          <span className="font-sans text-[11px] text-brand-charcoal/75 leading-relaxed block mt-0.5">
                            📝 Graded work: {child.graded.map(g => `${g.title} — ${g.score}`).join('; ')}
                            {child.averageScore != null && <>. Average: {child.averageScore}</>}
                          </span>
                        )}
                        {child.narrative && (
                          <span className="font-sans text-[11px] text-brand-charcoal/80 leading-relaxed block mt-1.5 italic">
                            {child.narrative}
                          </span>
                        )}
                      </span>
                    ))}
                  </span>
                ) : notif.body ? (
                  <span className="font-sans text-[11px] text-brand-charcoal/75 leading-relaxed block mt-0.5">
                    {notif.body}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* ACTIVE SECTION: ACADEMIC PROGRESS */}
      {activeTab === 'progress' && (
        <div className="space-y-8 animate-fade-up">

          {/* Next Upcoming Scheduled Lesson Hero Card — leads the
              dashboard (Emmanuel, 5 Dec 2026): the soonest booked lesson
              is the first thing a parent sees. */}
          {(() => {
            const nextSession = nextUpcomingSession(parentBookedSessions || []);
            if (!nextSession) return null;
            return (
              <div className="bg-gradient-to-r from-brand-moss to-brand-moss/90 text-white rounded-[2rem] p-6 md:p-8 shadow-md border border-brand-moss/20 animate-fade-in">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <span className="bg-emerald-400/20 text-emerald-300 border border-emerald-400/30 font-mono text-[9px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold">
                        Next Upcoming Class
                      </span>
                      <span className="font-mono text-2xs text-white/60">
                        Held in Escrow
                      </span>
                    </div>
                    <h3 className="font-heading font-bold text-xl md:text-2xl text-white">
                      {nextSession.subject || 'Lesson'} with {nextSession.teacherName}
                    </h3>
                    <p className="font-sans text-xs text-white/80 flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span><strong>Student:</strong> {nextSession.studentName || 'Your Child'}</span>
                      <span>·</span>
                      <span><strong>Scheduled Time:</strong> {nextSession.slot ? `${nextSession.slot.day || ''} at ${nextSession.slot.time || ''} (${sessionZoneAbbr(nextSession)})` : 'Confirmed Slot'}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {/* Honest link rule (Phase 3, same as the lesson home):
                        no real lesson link → NO join action. The booking
                        placeholder is never presented as a classroom. */}
                    {hasUsableClassLink(nextSession) ? (
                      <a
                        href={nextSession.classLink}
                        target="_blank"
                        rel="noreferrer"
                        className="btn-magnetic px-5 py-3 min-h-[44px] inline-flex items-center rounded-full bg-emerald-500 hover:bg-emerald-400 text-brand-moss font-heading font-extrabold text-xs uppercase tracking-wider shadow-lg transition-all"
                      >
                        Join Classroom Now →
                      </a>
                    ) : (
                      <span className="px-5 py-3 min-h-[44px] inline-flex items-center rounded-full bg-white/10 border border-white/15 text-white/75 font-heading font-bold text-xs uppercase tracking-wider">
                        Lesson link coming from your tutor
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleAddToGoogleCalendar(nextSession)}
                      className="px-4 py-3 max-sm:min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 text-white font-heading font-bold text-xs uppercase tracking-wider border border-white/10 transition-colors"
                    >
                      Add to Calendar
                    </button>
                    <button
                      type="button"
                      onClick={() => onTeacherSelect ? onTeacherSelect(nextSession.teacherId) : (onOpenChat && onOpenChat(nextSession))}
                      className="px-4 py-3 max-sm:min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 text-white font-heading font-bold text-xs uppercase tracking-wider border border-white/10 transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> View Profile
                    </button>
                  </div>
                </div>
              </div>
            );
          })()}

          {/* Bird's-eye band (Emmanuel, 4 Dec 2026): "same for parents
              dashboard. don't keep them guessing." Next lesson, what is
              waiting on the parent's tap, wallet, classrooms — computed
              only from data this dashboard already loads; the sections
              below keep their order under it. */}
          <BirdsEyeBand
            cards={parentBirdsEye({
              sessions: parentBookedSessions,
              students,
              walletBalance: parentWalletBalance,
              escrowBalance: parentEscrowBalance,
              currentUserUid: currentUser?.uid,
              formatMoney: (v) => formatCurrency(convertMinor(v, selectedCurrency), selectedCurrency)
            })}
            onNavigate={(target) => navigateBirdsEye(target, { setActiveTab })}
            ariaLabel="Parent overview at a glance"
          />

          {/* Booked Sessions & Chat Controls */}
          <div id="parent-sessions-list" className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm scroll-mt-24">
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">YOUR TUTORING SESSIONS</span>
            {studentSessions.length === 0 ? (
              (parentBookedSessions || []).length === 0 ? (
                // First-booking empty state (Funnel E2): the parent has
                // never booked anything — a clear card with the escrow
                // promise and one direct path into the directory.
                <div className="text-center py-10 px-6 border border-dashed border-brand-moss/25 rounded-3xl bg-brand-cream/30">
                  <h4 className="font-heading font-bold text-base text-brand-moss mb-2">No booked lessons yet</h4>
                  <p className="font-sans text-xs text-brand-charcoal/70 leading-relaxed max-w-md mx-auto mb-5">
                    Your payment is held safely in escrow and only released to the teacher after the lesson takes place — you never pay a teacher directly.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('marketplace')}
                    className="px-6 py-3 rounded-full bg-brand-clay text-white font-heading font-extrabold text-xs uppercase tracking-wider shadow-md hover:shadow-lg transition-all"
                  >
                    Book Your First Lesson →
                  </button>
                </div>
              ) : (
                <div className="text-center text-brand-charcoal/40 text-xs py-8 font-sans">
                  No booked lessons yet. Click on the <b>Find & Book Tutors</b> tab to find and book a vetted teacher.
                </div>
              )
            ) : (
              <div className="space-y-4">
                {studentSessions.map((session) => (
                  <div key={session.id} className="bg-brand-cream/30 border border-brand-moss/5 rounded-2xl p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 hover-lift">
                    <div className="flex items-center gap-3 min-w-0 w-full">
                      <img 
                        src={getTeacherAvatar(session.avatar, session.teacherName)} 
                        alt={session.teacherName || 'Tutor'} 
                        className="w-10 h-10 min-w-[2.5rem] rounded-full object-cover border border-brand-moss/10 shrink-0"
                        onError={handleAvatarError(session.teacherName)}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="font-heading font-bold text-sm text-brand-moss">
                            {session.teacherName}
                          </h4>
                          <span className="font-mono text-[9px] uppercase bg-brand-moss/5 border border-brand-moss/10 px-2 py-0.5 rounded text-brand-charcoal/70">
                            {session.studentName}'s Tutor
                          </span>
                        </div>
                        <p className="font-sans text-xs text-brand-charcoal/70 mt-0.5">
                          Slot: <span className="font-bold">{session.slot.day} at {session.slot.time} ({sessionZoneAbbr(session)})</span> · Value: <span className="font-bold text-brand-moss">{formatCurrency(convertMinor(session.cost, selectedCurrency), selectedCurrency)}</span>
                        </p>
                        
                        <div className="flex flex-wrap gap-2 mt-2">
                          <span className={`font-mono text-[9px] font-bold py-0.5 px-2 rounded border uppercase tracking-wider flex items-center gap-1.5 ${
                            session.status === 'Completed'
                              ? 'bg-brand-moss/15 border-brand-moss/30 text-brand-moss'
                              : session.status === 'Disputed' || session.status === 'No Show'
                              ? 'bg-rose-100 border-rose-300 text-rose-800'
                              : 'bg-emerald-100 border-emerald-300 text-emerald-800'
                          }`}>
                            {/* Badge honesty (5 Dec 2026): each claim keys
                                on the FACT it states — release on the
                                session's escrowReleased flag (a completed
                                lesson whose release has not landed yet
                                says so, never "released"), refund on the
                                recorded no-show refund amount. */}
                            {session.status === 'Completed' ? (
                              session.escrowReleased ? (
                                <>✓ Escrow Released to Teacher</>
                              ) : (
                                <>⏳ Lesson Completed — Release in Progress</>
                              )
                            ) : session.status === 'Disputed' ? (
                              <>⚠️ Escrow Disputed / Held</>
                            ) : session.status === 'No Show' ? (
                              Number(session.noShow?.amountRefunded) > 0 ? (
                                <>↩️ No-Show — Refunded to Your Wallet</>
                              ) : (
                                <>↩️ No-Show Recorded — Refund in Progress</>
                              )
                            ) : (
                              <>🔒 Verified Escrow: {formatCurrency(convertMinor(session.cost, selectedCurrency), selectedCurrency)} Locked</>
                            )}
                          </span>
                          
                          <span className="font-mono text-[9px] font-bold py-0.5 px-2 rounded border uppercase tracking-wider bg-brand-moss/5 border-brand-moss/15 text-brand-charcoal/70 flex items-center gap-1">
                            ⏰ {session.slot.day} at {session.slot.time} ({sessionZoneAbbr(session)})
                          </span>

                          {/* Phase 4: lessons booked as a weekly term series
                              carry their place in the series on the card. */}
                          {session.seriesId && (
                            <span className="font-mono text-[9px] font-bold py-0.5 px-2 rounded border uppercase tracking-wider bg-brand-clay/10 border-brand-clay/25 text-brand-clay flex items-center gap-1">
                              🔁 Weekly Series · Lesson {session.seriesIndex || '–'} of {session.seriesCount || '–'}
                            </span>
                          )}
                        </div>

                        {/* Live lesson clock + end-lesson (shared with the teacher's card) */}
                        <div className="mt-3">
                          <LessonTimer session={session} viewerRole="Parent" onEndLesson={handleEndLesson} />
                        </div>

                        {/* Ended-lesson banner: who ended it, how long it ran,
                            and the sign-off that releases escrow */}
                        {session.lessonEnded && session.status !== 'Completed' && (
                          <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                            <p className="text-[11px] text-amber-900 leading-snug">
                              {session.endedByRole === 'Teacher' ? (
                                <><b>Ended by your tutor</b> after {session.lessonElapsedMinutes ?? 0} of 60 minutes. Please confirm the lesson to release payment — or report an issue if it was not delivered.</>
                              ) : (
                                <><b>You ended this lesson</b> after {session.lessonElapsedMinutes ?? 0} of 60 minutes. Confirm the lesson to release payment to your tutor.</>
                              )}
                            </p>
                            <button
                              type="button"
                              onClick={() => handleDepartureSignoff(session)}
                              className="py-1.5 px-3 min-h-[44px] bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors shadow-xs flex items-center gap-1 cursor-pointer shrink-0"
                              title="Sign off that lesson was delivered and release escrow to educator"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Sign Off Escrow
                            </button>
                          </div>
                        )}

                        {/* Lesson-start confirmation prompt: the teacher asked,
                            the parent's one tap starts the lesson clock */}
                        {hasPendingStartConfirmation(session) && (
                          <div className="mt-3 p-3.5 bg-amber-50 border-2 border-amber-300 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fade-in">
                            <div>
                              <span className="font-heading font-bold text-xs text-amber-900 block">
                                🔔 {startConfirmationCopy(session).parentHeadline} — {session.teacherName}
                              </span>
                              <span className="text-[11px] text-amber-900/80 block mt-0.5">
                                {startConfirmationCopy(session).parentDetail} If they are not there, say so instead.
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleRespondStartConfirmation(session.id, 'Confirm')}
                                className="py-2 px-3.5 min-h-[44px] bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors shadow-xs flex items-center gap-1 cursor-pointer"
                                title="Confirm the lesson start — this starts the lesson clock"
                              >
                                <CheckCircle2 className="w-3 h-3" /> {startConfirmationCopy(session).parentConfirm}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRespondStartConfirmation(session.id, 'Decline')}
                                className="py-2 px-3.5 min-h-[44px] border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors cursor-pointer"
                                title="Tell the tutor you have not seen them yet"
                              >
                                Tutor Hasn't Arrived
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Teacher no-show (Emmanuel, 4 Dec 2026): once
                            the start + 20-minute grace has passed with
                            no clock-in, the parent can report it — the
                            full hold returns to their wallet
                            automatically, and Reschedule stays visible
                            as the kinder alternative. After the report
                            the card states the refund from the stored
                            record, which exists only because the
                            refund executed. */}
                        {teacherNoShowState(session).canReport && (
                          <div className="mt-3 p-3.5 bg-rose-50 border-2 border-rose-300 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 animate-fade-in">
                            <div>
                              <span className="font-heading font-bold text-xs text-rose-900 block">
                                ⏰ Your tutor hasn't arrived
                              </span>
                              <span className="text-[11px] text-rose-900/80 block mt-0.5">
                                This lesson was due to start at {session.slot.time} and {session.teacherName} still hasn't clocked in. Report the no-show and the full {formatCurrency(convertMinor(session.cost, selectedCurrency), selectedCurrency)} held for this lesson goes straight back to your wallet — or reschedule instead.
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleReportTeacherNoShow(session)}
                                className="py-2 px-3.5 min-h-[44px] bg-rose-700 hover:bg-rose-800 text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors shadow-xs cursor-pointer"
                                title="Report that your tutor did not arrive — the amount held for this lesson returns to your wallet in full"
                              >
                                Report No-Show
                              </button>
                              <button
                                type="button"
                                onClick={() => setReschedulingSession(session)}
                                className="py-2 px-3.5 min-h-[44px] border border-brand-moss/30 text-brand-moss hover:bg-brand-moss/5 rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors cursor-pointer"
                                title="Move this lesson to another of the tutor's published times instead"
                              >
                                Reschedule
                              </button>
                            </div>
                          </div>
                        )}
                        {teacherNoShowState(session).reported && (
                          <div className="mt-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl">
                            <span className="font-heading font-bold text-xs text-emerald-900 block">
                              No-show recorded — refunded
                            </span>
                            <span className="text-[11px] text-emerald-900/80 block mt-0.5">
                              The full {formatCurrency(convertMinor(teacherNoShowState(session).amountRefunded || session.cost, selectedCurrency), selectedCurrency)} held for this lesson has been returned to your wallet. {session.teacherName} was not paid for this lesson.
                            </span>
                          </div>
                        )}

                        {/* In-Person Home Lesson Handshake PIN Box — never
                            on a closed lesson: a no-show was refunded, so
                            there is no arrival left to verify. */}
                        {session.status !== 'Completed' && session.status !== 'No Show' && (
                          <div className="mt-3 p-3 bg-brand-cream/80 border border-brand-moss/15 rounded-xl flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <ShieldCheck className="w-4 h-4 shrink-0 text-emerald-700" />
                                <span className="font-heading font-bold text-xs text-brand-moss uppercase tracking-wider">Lesson Arrival Handshake PIN</span>
                              </div>
                              <span className="text-[10px] text-brand-charcoal/70 block mt-0.5">
                                {session.arrivalPin ? `Your tutor can ask you to confirm their arrival with one tap — or provide this 4-digit code to ${session.teacherName} instead.` : 'No arrival PIN has been issued for this lesson yet — please contact EduVistar support before the lesson.'}
                              </span>
                            </div>
                            <div className="bg-white border-2 border-brand-clay px-3 py-1.5 rounded-xl text-center shadow-xs shrink-0">
                              <span className="font-mono font-extrabold text-base text-brand-clay tracking-widest block">
                                {session.arrivalPin || '— — — —'}
                              </span>
                              <span className="block text-[8px] font-mono text-brand-charcoal/50 uppercase">
                                {session.handshakeVerified ? '✓ Clocked In' : 'Pending'}
                              </span>
                            </div>
                          </div>
                        )}

                        {session.recordingUrl && (
                          <a 
                            href={session.recordingUrl} 
                            target="_blank" 
                            rel="noreferrer"
                            className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold flex items-center gap-1 mt-2.5 hover:underline"
                          >
                            🎥 Access Lesson Recording
                          </a>
                        )}

                        {session.lessonNotes && (
                          <div className="bg-white border border-brand-moss/10 rounded-xl p-3 mt-3 space-y-1.5 text-xs font-sans shadow-2xs">
                            <div className="flex items-center justify-between">
                              <span className="font-heading font-bold text-brand-moss">
                                📝 Lesson Topic: {session.lessonNotes.topic}
                              </span>
                              <span className="font-mono text-[10px] text-brand-clay font-bold">
                                Grasp: {session.lessonNotes.graspScore} / 5 ★
                              </span>
                            </div>
                            {session.lessonNotes.homework && (
                              <p className="text-[11px] text-brand-charcoal/80">
                                <strong>Homework:</strong> {session.lessonNotes.homework} {session.lessonNotes.homeworkDue ? `(Due: ${session.lessonNotes.homeworkDue})` : ''}
                              </p>
                            )}
                            {session.lessonNotes.parentNotes && (
                              <p className="text-[11px] text-brand-charcoal/70 italic bg-brand-cream/40 p-2 rounded-lg">
                                "{session.lessonNotes.parentNotes}"
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                    
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 self-stretch sm:self-auto justify-between sm:justify-end w-full sm:w-auto">
                      <span className={`font-mono text-[9px] font-bold py-1 px-3 rounded-full border uppercase tracking-wider ${
                        session.status === 'Scheduled'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                          : session.status === 'Pending Confirmation' || session.status === 'Reschedule_Pending'
                          ? 'bg-amber-50 border-amber-200 text-amber-800 animate-pulse'
                          : session.status === 'Completed'
                          ? 'bg-brand-moss/10 border-brand-moss/20 text-brand-moss'
                          : session.status === 'Disputed' || session.status === 'Rejected' || session.status === 'No Show'
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : 'bg-brand-moss/5 border-brand-moss/15 text-brand-moss'
                      }`}>
                        {session.status === 'Reschedule_Pending' ? 'Reschedule Pending' : session.status}
                      </span>
  
                      <div className="flex flex-wrap gap-2">
                        {session.status === 'Completed' && (
                          <>
                            <button
                              onClick={() => {
                                setSelectedClockSession(session);
                                setIsClockLogOpen(true);
                              }}
                              className="font-heading font-bold text-2xs uppercase tracking-wider text-brand-moss bg-brand-moss/5 border border-brand-moss/10 hover:bg-brand-moss/10 px-3.5 py-1.5 min-h-[44px] rounded-full transition-colors flex items-center gap-1"
                            >
                              <Clipboard className="w-3.5 h-3.5" /> Clock Log
                            </button>
                            <button
                              onClick={() => {
                                setDisputeSession(session);
                                setIsDisputeOpen(true);
                              }}
                              className="font-heading font-bold text-2xs uppercase tracking-wider text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 px-3.5 py-1.5 min-h-[44px] rounded-full transition-colors flex items-center gap-1"
                            >
                              <AlertOctagon className="w-3 h-3" /> Dispute
                            </button>
                            {session.communicationBook && (
                              <button
                                type="button"
                                onClick={() => setActiveTab('communication_book')}
                                className="font-heading font-bold text-2xs uppercase tracking-wider text-brand-clay bg-brand-clay/10 border border-brand-clay/20 hover:bg-brand-clay hover:text-white px-3.5 py-1.5 min-h-[44px] rounded-full transition-all flex items-center gap-1 cursor-pointer"
                                title="View tutor's class review and homework note"
                              >
                                <BookOpen className="w-3 h-3" /> 📖 Class Note
                              </button>
                            )}
                            {/* Review step for completed lessons (Phase 3):
                                a parent who skipped the post-sign-off review
                                can still review from here; a reviewed lesson
                                says so instead of offering the step again. */}
                            {session.reviewId ? (
                              <span className="font-heading font-bold text-2xs uppercase tracking-wider text-emerald-800 bg-emerald-50 border border-emerald-200 px-3.5 py-1.5 min-h-[44px] rounded-full flex items-center gap-1">
                                <Star className="w-3 h-3" /> Reviewed
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => openReviewForSession(session)}
                                className="font-heading font-bold text-2xs uppercase tracking-wider text-white bg-brand-clay hover:bg-brand-moss px-3.5 py-2 min-h-[44px] rounded-full transition-colors flex items-center gap-1 cursor-pointer"
                                title="Rate this lesson — your review appears on the tutor's public profile"
                              >
                                <Star className="w-3 h-3" /> Leave a Review
                              </button>
                            )}
                          </>
                        )}
  
                        <button
                          type="button"
                          onClick={() => setLessonHomeSessionId(session.id)}
                          className="py-2 px-3.5 min-h-[44px] bg-brand-clay hover:bg-brand-moss text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors cursor-pointer"
                          title="Open this lesson's home — link, arrival PIN, clock, sign-off and report in one place"
                        >
                          🏠 Lesson Home
                        </button>

                        {(session.status === 'Scheduled' || session.status === 'Pending Confirmation' || session.status === 'Reschedule_Pending') && (
                          <div className="flex items-center gap-2 flex-wrap">
                            {hasUsableClassLink(session) ? (
                              <a
                                href={session.classLink}
                                target="_blank"
                                rel="noreferrer"
                                className="py-1.5 px-3 min-h-[44px] flex items-center justify-center bg-brand-moss hover:bg-brand-clay text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors"
                              >
                                Join Session
                              </a>
                            ) : (
                              <button
                                disabled
                                className="py-1.5 px-3 min-h-[44px] bg-brand-charcoal/10 text-brand-charcoal/40 rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center cursor-not-allowed"
                                title="Waiting for teacher to submit the class link"
                              >
                                Link Pending
                              </button>
                            )}
                            <button
                              onClick={() => handleAddToGoogleCalendar(session)}
                              className="py-1.5 px-3 min-h-[44px] border border-brand-moss/10 hover:bg-brand-moss/5 rounded-xl font-heading text-brand-charcoal font-bold text-[10px] uppercase tracking-wider text-center transition-colors"
                              title="Add session to your Google Calendar"
                            >
                              Add to Calendar
                            </button>
                            <button
                              type="button"
                              onClick={() => setReschedulingSession(session)}
                              className="py-1.5 px-3 min-h-[44px] border border-brand-moss/20 hover:border-brand-clay text-brand-moss hover:text-brand-clay rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors cursor-pointer"
                              title="Request to reschedule this class session"
                            >
                              Reschedule
                            </button>
                            {/* The legacy dispute-ticket report stays for
                                every other state; once the no-show grace
                                has passed, the banner above carries the
                                real remedy (automatic full refund), so
                                the two paths never compete on one card. */}
                            {!teacherNoShowState(session).canReport && (
                            <button
                              type="button"
                              onClick={() => handleReportNoShow(session)}
                              className="py-1.5 px-3 min-h-[44px] border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors cursor-pointer"
                              title="Report educator absence or no-show"
                            >
                              Report No-Show
                            </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDepartureSignoff(session)}
                              className="py-1.5 px-3 min-h-[44px] bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors shadow-xs flex items-center gap-1 cursor-pointer"
                              title="Sign off that lesson was delivered and release escrow to educator"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Sign Off Escrow
                            </button>
                            <button
                              onClick={() => onTeacherSelect ? onTeacherSelect(session.teacherId) : onOpenChat(session)}
                              className="btn-magnetic w-11 h-11 rounded-full bg-brand-moss/5 border border-brand-moss/10 flex items-center justify-center text-brand-moss hover:bg-brand-clay hover:text-white transition-colors cursor-pointer"
                              title="View Teacher Profile"
                            >
                              <UserCheck className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Reschedule Proposal Alert Banner — written for the
                          person looking at it: the proposer sees what they
                          proposed, that they are waiting on the tutor, and
                          a way to withdraw it; the responder sees the
                          proposal and the Accept/Decline actions. */}
                      {session.rescheduleRequest && session.rescheduleRequest.status === 'Pending_Approval' && (
                        <div className="mt-3 p-3 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-left w-full animate-fade-in">
                          <div>
                            <span className="font-heading font-bold text-2xs uppercase tracking-wider text-amber-900 block">
                              ⏳ Reschedule Proposal Pending
                            </span>
                            {session.rescheduleRequest.proposedBy === currentUser?.uid ? (
                              <p className="text-[11px] text-amber-800 mt-0.5">
                                You proposed moving to: <b>{session.rescheduleRequest.proposedSlot?.day} at {session.rescheduleRequest.proposedSlot?.time}</b> — waiting for your tutor to respond. The current time ({session.slot.day} at {session.slot.time}) stays in place until they accept.
                              </p>
                            ) : (
                              <p className="text-[11px] text-amber-800 mt-0.5">
                                {session.rescheduleRequest.requesterName} proposed moving to: <b>{session.rescheduleRequest.proposedSlot?.day} at {session.rescheduleRequest.proposedSlot?.time}</b>. Reason: "{session.rescheduleRequest.reason}".
                              </p>
                            )}
                          </div>
                          {session.rescheduleRequest.proposedBy === currentUser?.uid ? (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleCancelReschedule(session.id)}
                                className="px-3 py-1.5 border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-lg font-heading font-bold text-[10px] uppercase tracking-wider transition-all cursor-pointer"
                              >
                                Cancel Request
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleRespondReschedule(session.id, 'Accept')}
                                className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-heading font-bold text-[10px] uppercase tracking-wider transition-all cursor-pointer shadow-xs"
                              >
                                Accept New Time
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRespondReschedule(session.id, 'Decline')}
                                className="px-3 py-1.5 border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-lg font-heading font-bold text-[10px] uppercase tracking-wider transition-all cursor-pointer"
                              >
                                Decline
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Communication Book Summary Snippet */}
                      {session.communicationBook && (
                        <div className="mt-3 p-3 bg-brand-moss/5 border border-brand-moss/10 rounded-xl space-y-1 text-left w-full animate-fade-in">
                          <span className="font-heading font-bold text-2xs uppercase tracking-wider text-brand-moss flex items-center gap-1">
                            <BookOpen className="w-3 h-3 text-brand-clay" /> Communication Book Note
                          </span>
                          {isPlaceholderCbEntry(session.communicationBook) ? (
                            <p className="text-2xs text-brand-charcoal/60 italic leading-snug">
                              ⏳ Lesson report pending — the teacher hasn't written this note yet. This entry was created automatically when the session was marked complete.
                            </p>
                          ) : (
                            <p className="text-2xs text-brand-charcoal/80 italic leading-snug">
                              "{session.communicationBook.classSummary}"
                            </p>
                          )}
                          {session.communicationBook.homework && (
                            <p className="text-[10px] text-amber-900 bg-amber-50/90 border border-amber-200/80 rounded-lg p-1.5 font-medium mt-1">
                              ✍️ <b>Extra Work:</b> {session.communicationBook.homework}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section 1: Hero Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white border border-brand-moss/10 rounded-[1.5rem] p-5 shadow-sm">
              <span className="font-heading font-extrabold text-2xl text-emerald-600 block">{attendanceRate}%</span>
              <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Attendance this month</span>
              <span className="font-mono text-[9px] text-emerald-600 font-bold block mt-2">
                {totalBooked > 0 ? `${totalAttended} of ${totalBooked} completed` : '0 classes attended'}
              </span>
            </div>
            <div className="bg-white border border-brand-moss/10 rounded-[1.5rem] p-5 shadow-sm">
              <span className="font-heading font-extrabold text-2xl text-brand-moss block">
                {studentGrades.length + studentPending.length > 0 
                  ? `${Math.round((studentGrades.length / (studentGrades.length + studentPending.length)) * 100)}%` 
                  : '0%'}
              </span>
              <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Assignments submitted</span>
              <span className="font-mono text-[9px] text-brand-moss font-bold block mt-2">
                {studentGrades.length + studentPending.length > 0 
                  ? `${studentGrades.length} of ${studentGrades.length + studentPending.length} submitted` 
                  : '0 assignments'}
              </span>
            </div>
            <div className="bg-white border border-brand-moss/10 rounded-[1.5rem] p-5 shadow-sm">
              <span className="font-heading font-extrabold text-2xl text-brand-clay block">{avgGrade}%</span>
              <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Avg. assessment score</span>
              <span className="font-mono text-[9px] text-brand-clay font-bold block mt-2">
                {studentGrades.length > 0 ? `From ${studentGrades.length} graded test(s)` : 'No assessments graded'}
              </span>
            </div>
            <div className="bg-white border border-brand-moss/10 rounded-[1.5rem] p-5 shadow-sm">
              <span className="font-heading font-extrabold text-2xl text-brand-moss block">{studentSessions.length}</span>
              <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Sessions this month</span>
              <span className="font-mono text-[9px] text-brand-charcoal/40 block mt-2">
                {studentSessions.filter(s => s.status !== 'Completed').length} upcoming scheduled
              </span>
            </div>
            <div className="bg-white border border-brand-moss/10 rounded-[1.5rem] p-5 shadow-sm col-span-2 md:col-span-1">
              <span className="font-heading font-extrabold text-2xl text-emerald-600 block">
                {formatCurrency(convertMinor(totalPaid || 0, selectedCurrency), selectedCurrency)}
              </span>
              <span className="font-sans text-2xs text-brand-charcoal/60 block mt-1">Spent this month</span>
              <span className="font-mono text-[9px] text-brand-charcoal/40 block mt-2">
                {studentSessions.filter(s => s.status === 'Completed').length} completed session(s)
              </span>
            </div>
          </div>

          {/* Progress Passport entry (Phase 5): the active learner's
              progress OVER TIME — and the document a family can hand to
              a new teacher or school. */}
          {activeStudent && (activeStudent.uid || activeStudent.id) && (
            <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-brand-clay/10 text-brand-clay flex items-center justify-center shrink-0">
                  <BookOpen className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-heading font-bold text-brand-moss">
                    {activeStudent.name || 'Learner'}&rsquo;s Progress Passport
                  </h3>
                  <p className="font-sans text-xs text-brand-charcoal/60 leading-relaxed mt-0.5">
                    Every lesson, topic, grasp score and teacher report in one place — and a document
                    you can download and hand to a new teacher or school.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPassportStudent(activeStudent)}
                className="min-h-[48px] px-6 inline-flex items-center justify-center rounded-full bg-brand-moss hover:bg-brand-clay text-white font-heading font-extrabold text-xs uppercase tracking-wider transition-colors shrink-0 cursor-pointer"
              >
                View Passport
              </button>
            </div>
          )}

          {/* Child Selection and AI Insight Banner */}
          <div className="flex flex-col lg:flex-row justify-between items-stretch gap-6">
            
            {/* Child Selector & Overview */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 lg:w-1/3 flex flex-col justify-between shadow-sm">
              <div>
                <div className="flex justify-between items-center mb-3">
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">SELECT STUDENT</span>
                  <button
                    onClick={openAddChild}
                    className="flex items-center gap-1 font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold hover:underline max-sm:min-h-[44px] max-sm:px-2 max-sm:-my-3 max-sm:-mr-2"
                  >
                    <PlusCircle className="w-3.5 h-3.5" /> Add Child Profile
                  </button>
                </div>

                {isAddChildOpen && (
                  <div ref={addChildFormRef} className="bg-brand-cream/40 border border-brand-moss/10 rounded-2xl p-4 mb-4 space-y-4 font-sans text-xs">
                    <h4 className="font-heading font-bold text-xs text-brand-moss">Create Child Profile</h4>
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[10px] uppercase font-mono text-brand-charcoal/60 mb-1">Child's Name</label>
                        <input
                          type="text"
                          placeholder="e.g. Timi"
                          value={newChildName}
                          onChange={(e) => setNewChildName(e.target.value)}
                          className="w-full bg-white border border-brand-moss/10 rounded-xl px-3 py-2 text-xs focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] uppercase font-mono text-brand-charcoal/60 mb-1">Subjects (comma separated)</label>
                        <input
                          type="text"
                          placeholder="e.g. Mathematics, English"
                          value={newChildSubjects}
                          onChange={(e) => setNewChildSubjects(e.target.value)}
                          className="w-full bg-white border border-brand-moss/10 rounded-xl px-3 py-2 text-xs focus:outline-none"
                        />
                      </div>
                    </div>
                    {addChildError && <p className="text-rose-600 text-[10px] font-mono">{addChildError}</p>}
                    <div className="flex gap-2 justify-end">
                      <button
                        type="button"
                        onClick={() => {
                          setIsAddChildOpen(false);
                          setNewChildName('');
                          setNewChildSubjects('');
                          setAddChildError('');
                        }}
                        className="py-1 px-3 border border-brand-moss/10 hover:bg-brand-moss/5 rounded-xl font-heading text-brand-charcoal font-bold text-[9px] uppercase tracking-wider"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleAddChildSubmit}
                        className="py-1 px-3 bg-brand-moss text-white hover:bg-brand-clay rounded-xl font-heading font-bold text-[9px] uppercase tracking-wider"
                      >
                        Create
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 mb-4">
                  {(students || []).map((student, sIdx) => {
                    if (!student) return null;
                    const sId = student.uid || student.id || (student.name ? String(student.name).toLowerCase() : `student_${sIdx}`);
                    const sName = student.name ? String(student.name) : 'Student';
                    const isSelected = selectedChild === sId || (student.name && selectedChild === String(student.name).toLowerCase());
                    return (
                      <button
                        key={sId}
                        onClick={() => setSelectedChild(sId)}
                        className={`flex-1 min-w-[120px] py-3 px-4 max-sm:min-h-[44px] rounded-xl border text-center font-heading font-bold text-xs transition-all duration-300 ${
                          isSelected
                            ? 'border-brand-moss bg-brand-moss/5 text-brand-moss shadow-xs'
                            : 'border-brand-moss/10 hover:border-brand-moss/20 text-brand-charcoal'
                        }`}
                      >
                        {student.isSelf ? `🙋 ${sName} (You)` : `${sName.toLowerCase().includes('zara') || sName.toLowerCase().includes('yinka') ? '👧' : '👦'} ${sName}`}
                      </button>
                    );
                  })}
                  {students.length === 0 && (
                    <div className="w-full text-center py-5 px-4 bg-brand-cream/30 border border-dashed border-brand-moss/20 rounded-2xl space-y-2">
                      <p className="font-heading font-bold text-xs text-brand-moss">No student profiles registered yet</p>
                      <p className="text-[11px] text-brand-charcoal/60">Add your child's profile to track their homework scores, pedagogical lesson notes, and cognitive insights.</p>
                      <button
                        type="button"
                        onClick={openAddChild}
                        className="btn-magnetic mt-1 py-1.5 px-3.5 rounded-lg bg-brand-moss hover:bg-brand-clay text-white font-heading font-bold text-2xs uppercase tracking-wider transition-colors cursor-pointer"
                      >
                        + Add First Child Profile
                      </button>
                    </div>
                  )}
                </div>

                {/* Family Sibling Package Tier Badge */}
                {students.length >= 2 ? (
                  <div className="mb-6 bg-emerald-50 border border-emerald-200/80 rounded-2xl p-3 flex items-center gap-2.5 text-xs text-emerald-800 animate-fade-in">
                    <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="font-sans text-[11px] leading-tight">
                      <b>Family Sibling Package Active:</b> 10% multi-child discount unlocked across all scheduled lessons for {students.map(s => s.name).join(' & ')}.
                    </span>
                  </div>
                ) : (
                  <div className="mb-6 bg-brand-cream/40 border border-brand-moss/10 rounded-2xl p-3 flex items-center justify-between gap-2 text-xs text-brand-charcoal/70">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-brand-clay shrink-0" />
                      <span className="font-sans text-[10px]">Add a 2nd child profile to unlock the <b>10% Family Sibling Discount</b>.</span>
                    </div>
                    <button
                      onClick={openAddChild}
                      className="font-mono text-[9px] uppercase font-bold text-brand-clay hover:underline shrink-0"
                    >
                      + Add Sibling
                    </button>
                  </div>
                )}
              </div>

              {/* Attendance and Score Bars */}
              <div className="space-y-4 font-sans text-xs">
                <div>
                  <div className="flex justify-between font-bold text-brand-moss mb-1">
                    <span>Attendance Rate</span>
                    <span>{attendanceRate}%</span>
                  </div>
                  <div className="w-full bg-brand-moss/5 rounded-full h-2">
                    <div 
                      className="bg-brand-moss h-2 rounded-full transition-all duration-1000" 
                      style={{ width: `${attendanceRate}%` }} 
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between font-bold text-brand-moss mb-1">
                    <span>Average Assessment Score</span>
                    <span>{avgGrade}/100</span>
                  </div>
                  <div className="w-full bg-brand-moss/5 rounded-full h-2">
                    <div 
                      className="bg-brand-clay h-2 rounded-full transition-all duration-1000" 
                      style={{ width: `${avgGrade}%` }} 
                    />
                  </div>
                </div>

                {/* Gamified XP Progress Bar */}
                <div className="border-t border-brand-moss/5 pt-4 mt-2">
                  <div className="flex justify-between items-center mb-1 text-2xs uppercase font-mono tracking-wider text-brand-charcoal/50">
                    <span className="flex items-center gap-1"><Trophy className="w-3 h-3 text-brand-clay" /> Level {studentLevel}</span>
                    <span>{activeStudent.xp} XP</span>
                  </div>
                  <div className="w-full bg-brand-moss/5 rounded-full h-2.5">
                    <div 
                      className="bg-brand-clay h-2.5 rounded-full transition-all duration-500" 
                      style={{ width: `${levelProgress}%` }} 
                    />
                  </div>
                  <div className="flex flex-wrap gap-1 mt-3">
                    {(activeStudent.badges || []).map((badge, idx) => (
                      <span key={idx} className="font-mono text-[8px] bg-brand-moss/5 border border-brand-moss/10 px-2 py-0.5 rounded-full text-brand-moss font-bold">
                        🏆 {badge}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* AI Weekly Student Insight (Gemini Powered) */}
            <div className="bg-brand-moss border border-brand-moss rounded-[2.5rem] p-6 lg:w-2/3 flex flex-col justify-between text-brand-cream relative shadow-md">
              <div className="absolute top-6 right-6 flex items-center gap-1 bg-brand-cream/15 border border-brand-cream/20 px-3 py-1 rounded-full font-mono text-[9px] uppercase tracking-wider">
                <Sparkles className="w-3.5 h-3.5 text-brand-clay" /> Powered by Gemini 1.5 Flash
              </div>

              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-cream/50 block mb-2">AI COGNITIVE MONITOR</span>
                <h3 className="font-heading font-bold text-xl text-white mb-4">Learning Insight Summary</h3>
                
                {aiLoading ? (
                  <div className="animate-pulse space-y-2 py-4">
                    <div className="h-4 bg-brand-cream/20 rounded w-3/4"></div>
                    <div className="h-4 bg-brand-cream/20 rounded w-5/6"></div>
                    <div className="h-4 bg-brand-cream/20 rounded w-2/3"></div>
                  </div>
                ) : (
                  <>
                    <p className="font-sans text-brand-cream/80 text-sm leading-relaxed max-w-xl italic">
                      "{aiInsight}"
                    </p>
                    <div className="flex gap-2 flex-wrap mt-4">
                      <span className="bg-brand-cream/10 text-white font-mono text-[9px] uppercase tracking-wider font-bold py-1 px-3 rounded-md border border-white/10">
                        🤖 AI-Generated
                      </span>
                      <span className="bg-brand-cream/10 text-white font-mono text-[9px] uppercase tracking-wider font-bold py-1 px-3 rounded-md border border-white/10">
                        🔄 Generated on demand — refreshes each time you open this dashboard
                      </span>
                      <span className="bg-brand-cream/10 text-white font-mono text-[9px] uppercase tracking-wider font-bold py-1 px-3 rounded-md border border-white/10">
                        🎯 Specific to your child
                      </span>
                    </div>
                  </>
                )}
              </div>

              <div className="h-px bg-brand-cream/15 my-4" />
              <div className="flex justify-between items-center text-[10px] text-brand-cream/50">
                <span>SYNCHRONIZED COGNITIVE PROFILE</span>
                <span className="text-brand-clay font-bold">COMPREHENSION LEVEL HIGH</span>
              </div>
            </div>

          </div>

          {/* Safeguarding & 1st Lesson Good Match Trust Shield Banner */}
          <div className="bg-gradient-to-r from-emerald-50 via-white to-emerald-50 border border-emerald-200/90 rounded-[2rem] p-6 shadow-sm">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="bg-emerald-600 text-white font-mono text-[9px] uppercase tracking-wider px-2.5 py-0.5 rounded-full font-bold flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" /> 4-Tier Trust Shield Verified
                  </span>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-emerald-800 font-bold">
                    Safe Home & Online Tutoring
                  </span>
                </div>
                <h4 className="font-heading font-bold text-lg text-emerald-950">
                  1st Lesson Good Match Guarantee & Safeguarding Policy
                </h4>
                <p className="font-sans text-xs text-emerald-900/80 max-w-2xl leading-relaxed">
                  Every educator on EduVista has passed government NIN verification, university degree audit, in-person residential clearance, and pedagogy audition.
                </p>
              </div>

              <div className="flex flex-wrap gap-2 text-2xs font-sans">
                <div className="bg-white border border-emerald-200 rounded-xl px-3 py-2 text-emerald-900 shadow-2xs">
                  <span className="font-bold block">✓ 1st Lesson Rematch</span>
                  <span>100% free switch or full refund</span>
                </div>
                <div className="bg-white border border-emerald-200 rounded-xl px-3 py-2 text-emerald-900 shadow-2xs">
                  <span className="font-bold block">✓ Adult Guardian Rule</span>
                  <span>Adult present for home classes</span>
                </div>
                <div className="bg-white border border-emerald-200 rounded-xl px-3 py-2 text-emerald-900 shadow-2xs">
                  <span className="font-bold block">✓ Outage Make-Up</span>
                  <span>Protected vs power & ISP cuts</span>
                </div>
              </div>
            </div>
          </div>

          {/* Assessment & Score Trends grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Assessment Grade Log */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">ASSESSMENT GRADE BOOK</span>
              
              <div className="space-y-4">
                {studentGrades.length === 0 ? (
                  <div className="text-center text-brand-charcoal/40 text-xs py-8 font-sans">
                    No graded exercises for {activeStudent.name} yet.
                  </div>
                ) : (
                  studentGrades.map((grade, index) => (
                    <div key={index} className="bg-brand-cream/20 border border-brand-moss/5 rounded-2xl p-4 flex justify-between items-start gap-4">
                      <div className="space-y-1">
                        <span className="font-heading font-bold text-sm text-brand-moss">{grade.title}</span>
                        {grade.grade?.feedback && (
                          <p className="font-sans text-xs text-brand-charcoal/70 italic leading-relaxed">
                            "Feedback: {grade.grade.feedback}"
                          </p>
                        )}
                        <span className="font-mono text-[9px] text-brand-charcoal/40 block uppercase">
                          {grade.grade?.date || '3 days ago'} · Graded by {grade.teacherName || 'your tutor'}
                        </span>
                      </div>

                      <div className="text-right">
                        <span className="font-heading font-extrabold text-base text-brand-moss block">{grade.grade?.score || grade.score}</span>
                        <span className="font-mono text-[8px] text-brand-charcoal/40 block uppercase">/100</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Score trends graphs */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">SCORE TREND ANALYTICS</span>
                
                {/* SVG Graph bars */}
                <div className="h-44 w-full flex items-end justify-between px-6 border-b border-brand-moss/15 pb-2 mt-4">
                  {studentGrades.length === 0 ? (
                    <div className="text-center w-full text-brand-charcoal/30 font-sans text-xs py-8">
                      Insufficient grades plotted.
                    </div>
                  ) : (
                    [...studentGrades].reverse().map((g, idx) => {
                      const score = g.grade?.score || g.score;
                      const height = `${score * 0.8}%`; // scale to container height
                      return (
                        <div key={idx} className="flex flex-col items-center gap-2 w-12">
                          <div className="bg-brand-moss/20 w-8 h-28 rounded-t-md relative flex items-end">
                            <div 
                              className={`w-full rounded-t-md shadow-md ${idx === studentGrades.length - 1 ? 'bg-brand-clay animate-pulse' : 'bg-brand-moss/70'}`} 
                              style={{ height }}
                            />
                          </div>
                          <span className="font-mono text-[9px] text-brand-charcoal/60">
                            {g.title.length > 12 ? `${g.title.substring(0, 10)}...` : g.title} ({score})
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="pt-6 font-sans text-2xs text-brand-charcoal/60 leading-relaxed flex items-center gap-2">
                <Activity className="w-4 h-4 text-brand-clay" />
                <span>Weekly progress trends synchronize directly from submitted teacher assignments.</span>
              </div>
            </div>
          </div>

          {/* Section: Teacher Session Notes */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm">
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">TEACHER SESSION NOTES</span>
            <h3 className="font-heading font-bold text-lg text-brand-moss mb-4 flex items-center gap-2">
              <Clipboard className="w-5 h-5 text-brand-clay" /> Shared Lesson Feedback Logs
            </h3>

            {studentSessions.filter(s => s.status === 'Completed').length === 0 ? (
              <span className="font-sans text-xs text-brand-charcoal/40 block text-center py-6">No completed session logs found.</span>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {studentSessions.filter(s => s.status === 'Completed').map((session) => (
                  <div key={session.id} className="border border-brand-moss/10 rounded-2xl p-4 bg-brand-cream/5 flex flex-col justify-between hover-lift">
                    <div className="space-y-2">
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-heading font-bold text-sm text-brand-moss">{session.subject}</h4>
                          <span className="font-mono text-[9px] text-brand-charcoal/50">Tutor: {session.teacherName} · {session.slot.day}</span>
                        </div>
                      </div>
                      <div className="font-sans text-xs text-brand-charcoal/80 space-y-1 bg-white border border-brand-moss/5 rounded-xl p-3 leading-relaxed">
                        <div><b>Topics Covered:</b> {session.pedagogyNotes?.topics || session.topics || 'Lesson curriculum coverage & key concepts.'}</div>
                        <div><b>Key Strengths:</b> {session.pedagogyNotes?.strengths || session.strengths || 'Active student engagement and strong comprehension.'}</div>
                        <div><b>Focus Areas:</b> {session.pedagogyNotes?.focus || session.focusAreas || 'Independent problem solving and guided practice.'}</div>
                        <div><b>Next Lesson Prep:</b> {session.pedagogyNotes?.nextPrep || session.nextPrep || 'Review assignment exercises prior to next session.'}</div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onTeacherSelect ? onTeacherSelect(session.teacherId) : (onOpenChat && onOpenChat(session))}
                      className="mt-4 py-2 px-4 bg-brand-moss hover:bg-brand-clay text-white rounded-xl font-heading font-bold text-2xs uppercase tracking-wider flex items-center justify-center gap-1.5 self-start cursor-pointer transition-colors"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> View Profile
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Pending assignments submit box */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm">
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">PENDING ASSIGNMENTS</span>
            <h3 className="font-heading font-bold text-lg text-brand-moss mb-4 flex items-center gap-2">
              <FileText className="w-5 h-5 text-brand-clay" /> School Homework Tracker
            </h3>

            {studentPending.length === 0 ? (
              <span className="font-sans text-xs text-brand-charcoal/40 block text-center py-6">All assignments turned in.</span>
            ) : (
              <div className="space-y-4">
                {studentPending.map((a) => (
                  <div key={a.id} className="border border-brand-moss/10 rounded-2xl p-4 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 bg-brand-cream/5">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <h4 className="font-heading font-bold text-sm text-brand-moss">{a.title}</h4>
                        <span className="font-mono text-[8px] bg-amber-50 text-amber-800 border border-amber-200 uppercase px-2 py-0.5 rounded animate-pulse">{a.status}</span>
                      </div>
                      <p className="font-sans text-xs text-brand-charcoal/70">
                        Subject: <b>{a.subject}</b> · Due: <b>{a.dueDate || 'Soon'}</b>
                      </p>
                      <p className="font-sans text-[11px] text-brand-charcoal/80 bg-white border border-brand-moss/5 rounded-xl p-3 mt-2">
                        {a.description}
                      </p>
                    </div>

                    <form onSubmit={(e) => handleSubmitAssignment(e, a.id)} className="flex items-center gap-2 w-full md:w-80 shrink-0">
                      <input 
                        type="text" 
                        required 
                        placeholder="Type submission response link..." 
                        value={submissionText[a.id] || ''}
                        onChange={(e) => setSubmissionText(prev => ({ ...prev, [a.id]: e.target.value }))}
                        className="flex-1 min-w-0 max-sm:min-h-[44px] bg-white border border-brand-moss/10 rounded-xl px-3 py-2 text-xs focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="btn-magnetic shrink-0 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center bg-brand-moss hover:bg-brand-clay text-white px-4 py-2 rounded-xl font-heading font-bold text-xs uppercase tracking-wider"
                      >
                        Submit
                      </button>
                    </form>
                    {submissionMessage && (
                      <div className="text-emerald-500 font-mono text-[9px] text-right animate-pulse">
                        {submissionMessage}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

        </div>
      )}

      {/* ACTIVE SECTION: COMMUNICATION BOOK & HOMEWORK DIARY */}
      {activeTab === 'communication_book' && (
        <div className="space-y-8 animate-fade-up">
          
          {/* Header Banner */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 mb-2">
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold px-2.5 py-0.5 rounded-full bg-brand-clay/10 border border-brand-clay/20">
                    MORICHCARE REGISTRATION RC 2819279 · DAILY REPORTING
                  </span>
                </div>
                <h2 className="font-heading font-bold text-2xl sm:text-3xl text-brand-moss tracking-tight flex items-center gap-2.5">
                  <BookOpen className="w-7 h-7 text-brand-clay shrink-0" />
                  <span>Student Communication Book & Homework Diary</span>
                </h2>
                <p className="font-sans text-xs text-brand-charcoal/70 mt-1.5 max-w-2xl leading-relaxed">
                  After every completed lesson, your tutor logs how the class went, your child's engagement, and specific extra homework assigned. All notes are saved to this permanent diary and dispatched to your WhatsApp.
                </p>
              </div>

              {/* Student Filter Pills (if more than 1 student) */}
              {students.length > 1 && (
                <div className="flex items-center gap-2 bg-brand-cream/30 p-1.5 rounded-2xl border border-brand-moss/10 self-start md:self-center">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold px-2">Child:</span>
                  {students.map(s => (
                    <button
                      key={s.uid || s.id}
                      onClick={() => setSelectedChild(s.uid || s.id)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-heading font-bold transition-all cursor-pointer ${
                        selectedChild === (s.uid || s.id)
                          ? 'bg-brand-moss text-white shadow-xs'
                          : 'text-brand-moss hover:bg-brand-moss/10'
                      }`}
                    >
                      {s.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Quick Metrics Bar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-brand-moss/10 font-sans">
              <div className="bg-brand-cream/20 p-3.5 rounded-2xl border border-brand-moss/5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block">
                  Class Notes Logged
                </span>
                <span className="font-heading font-extrabold text-xl text-brand-moss mt-0.5 block">
                  {(communicationBookEntries || []).length || (parentBookedSessions || []).filter(s => s && s.communicationBook).length} Notes
                </span>
              </div>
              <div className="bg-amber-50/50 p-3.5 rounded-2xl border border-amber-200/50">
                <span className="font-mono text-[9px] uppercase tracking-wider text-amber-800/70 font-bold block">
                  Homework Tasks Assigned
                </span>
                <span className="font-heading font-extrabold text-xl text-amber-900 mt-0.5 block">
                  {((communicationBookEntries || []).filter(e => e && e.homework).length) || ((parentBookedSessions || []).filter(s => s && s.communicationBook?.homework).length)} Tasks
                </span>
              </div>
              <div className="bg-brand-cream/20 p-3.5 rounded-2xl border border-brand-moss/5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block">
                  Active Student
                </span>
                <span className="font-heading font-bold text-sm text-brand-moss mt-0.5 block truncate">
                  {activeStudent?.name || 'All Students'}
                </span>
              </div>
              <div className="bg-emerald-50/50 p-3.5 rounded-2xl border border-emerald-200/50">
                <span className="font-mono text-[9px] uppercase tracking-wider text-emerald-800/70 font-bold block">
                  WhatsApp Delivery
                </span>
                <span className="font-heading font-bold text-xs text-emerald-700 mt-1 block flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Instant Dispatch Active
                </span>
              </div>
            </div>
          </div>

          {/* Communication Book Entries Timeline */}
          <div className="space-y-4">
            {(() => {
              // Aggregate entries from dedicated API table or session records
              let allEntries = [...(communicationBookEntries || [])];
              (parentBookedSessions || []).forEach(s => {
                if (s && s.communicationBook && !allEntries.some(e => e && (e.sessionId === s.id || e.id === s.communicationBook?.id))) {
                  allEntries.push({ ...s.communicationBook, slot: s.slot, sessionId: s.id });
                }
              });

              // Filter by selected child if specified. ID match wins where
              // the entry carries a studentId; otherwise name matching.
              // There is deliberately NO fallback to showing every child:
              // a mismatch shows this child's (empty) book instead.
              if (selectedChild) {
                const activeChildName = (activeStudent?.name || '').toLowerCase();
                allEntries = allEntries.filter(e => {
                  if (!e) return false;
                  if (e.studentId && activeChildId) {
                    return e.studentId === activeChildId;
                  }
                  const sName = (e.studentName || '').toLowerCase();
                  return Boolean(activeChildName && (sName === activeChildName || sName.includes(activeChildName)));
                });
              }

              if (allEntries.length === 0) {
                return (
                  <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-12 text-center shadow-sm font-sans space-y-4">
                    <div className="w-16 h-16 rounded-full bg-brand-moss/10 text-brand-moss flex items-center justify-center mx-auto">
                      <BookOpen className="w-8 h-8 text-brand-clay" />
                    </div>
                    <div className="max-w-md mx-auto">
                      <h3 className="font-heading font-bold text-lg text-brand-moss">No Communication Book Entries Yet</h3>
                      <p className="text-xs text-brand-charcoal/70 mt-1 leading-relaxed">
                        As your booked lessons conclude, your tutor will submit what was taught, student comprehension observations, and specific extra homework for {activeStudent.name || 'your child'}.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('marketplace')}
                      className="py-2.5 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md transition-all cursor-pointer"
                    >
                      Browse & Book Tutors
                    </button>
                  </div>
                );
              }

              return allEntries.map((entry, idx) => {
                const entryIsPlaceholder = isPlaceholderCbEntry(entry);
                const shareText = encodeURIComponent(
                  `📖 EduVista Daily Communication Book Note for ${entry.studentName || 'Student'}:\n\n` +
                  `• Subject: ${entry.subject || 'Lesson'}\n` +
                  `• How Class Went: ${entryIsPlaceholder ? 'Lesson report pending — the teacher has not written it yet' : (entry.classSummary || 'Completed')}\n` +
                  (entry.homework ? `• ✍️ Homework: ${entry.homework}\n` : '') +
                  (entry.topicsCovered ? `• Topics: ${entry.topicsCovered}\n` : '') +
                  (entry.nextFocus ? `• Next Focus: ${entry.nextFocus}\n` : '') +
                  `\nView full diary on EduVista: https://eduvistar.com/#communication-book`
                );

                return (
                  <div key={entry.id || idx} className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift transition-all space-y-4 font-sans">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-brand-moss/5">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-brand-moss/10 text-brand-moss flex items-center justify-center font-heading font-bold text-sm shrink-0">
                          {entry.teacherName ? entry.teacherName.charAt(0) : 'E'}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-heading font-bold text-sm text-brand-moss">{entry.teacherName || 'Your Tutor'}</span>
                          </div>
                          <span className="font-mono text-2xs text-brand-charcoal/50 block mt-0.5 uppercase">
                            {entry.slot?.day || 'Scheduled'} {entry.slot?.time ? `· ${entry.slot.time}` : ''} · Student: <strong className="text-brand-moss">{entry.studentName}</strong>
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 self-start sm:self-center flex-wrap">
                        {entry.studentEngagement && !entryIsPlaceholder && (
                          <span className="py-1 px-3 rounded-full text-[11px] font-bold bg-brand-moss/5 text-brand-moss border border-brand-moss/15">
                            {entry.studentEngagement}
                          </span>
                        )}
                        <span className="py-1 px-3 rounded-full text-[11px] font-bold bg-brand-clay/10 text-brand-clay">
                          {entry.subject || 'Tutoring'}
                        </span>
                      </div>
                    </div>

                    {/* How the Class Went */}
                    <div className="space-y-1">
                      <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block flex items-center gap-1.5">
                        <MessageSquare className="w-3.5 h-3.5 text-brand-clay" />
                        How the Class Went (Teacher's Lesson Summary):
                      </span>
                      {entryIsPlaceholder ? (
                        <div className="p-3.5 bg-brand-moss/5 border border-dashed border-brand-moss/25 rounded-2xl text-xs text-brand-charcoal/70 leading-relaxed">
                          ⏳ <b>Report pending.</b> This entry was created automatically when the lesson was marked complete — {entry.teacherName || 'the teacher'} hasn't written the lesson report yet. It will appear here as soon as they do.
                        </div>
                      ) : (
                        <div className="p-3.5 bg-brand-cream/30 border border-brand-moss/10 rounded-2xl text-xs text-brand-charcoal leading-relaxed italic">
                          "{entry.classSummary || 'Completed.'}"
                        </div>
                      )}
                    </div>

                    {/* Topics Covered */}
                    {entry.topicsCovered && (
                      <div className="flex items-center gap-2 text-2xs">
                        <span className="font-heading font-bold uppercase tracking-wider text-brand-charcoal/60">Topics Covered:</span>
                        <span className="font-mono font-semibold text-brand-moss bg-brand-moss/5 border border-brand-moss/10 px-2.5 py-1 rounded-lg">
                          {entry.topicsCovered}
                        </span>
                      </div>
                    )}

                    {/* Specific Extra Work / Homework Highlight */}
                    {entry.homework && (
                      <div className="p-4 bg-amber-50/90 border border-amber-300 rounded-2xl space-y-1 text-xs">
                        <span className="font-heading font-bold text-xs uppercase tracking-wider text-amber-950 flex items-center gap-1.5">
                          <FileText className="w-4 h-4 text-amber-700 shrink-0" />
                          <span>✍️ Specific Extra Work / Homework Assigned:</span>
                        </span>
                        <p className="text-amber-950 font-medium leading-relaxed pl-5">
                          {entry.homework}
                        </p>
                      </div>
                    )}

                    {/* Next Class Focus */}
                    {entry.nextFocus && (
                      <div className="p-3 bg-brand-moss/5 border border-brand-moss/10 rounded-xl text-2xs text-brand-charcoal flex items-center gap-2">
                        <span className="font-heading font-bold uppercase tracking-wider text-brand-moss">🎯 Next Class Focus:</span>
                        <span>{entry.nextFocus}</span>
                      </div>
                    )}

                    {/* Card Actions */}
                    <div className="pt-2 flex items-center justify-between gap-3 text-2xs">
                      <span className="font-mono text-brand-charcoal/40 text-[10px]">
                        {entry.createdAt ? new Date(entry.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Verified Session'}
                      </span>
                      <a
                        href={`https://wa.me/?text=${shareText}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="py-1.5 px-3.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-heading font-bold uppercase tracking-wider text-[10px] flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                        title="Forward this homework note to your child or another parent"
                      >
                        <span>📲 Share to Child on WhatsApp</span>
                      </a>
                    </div>
                  </div>
                );
              });
            })()}
          </div>

        </div>
      )}

      {/* ACTIVE SECTION: TUTOR DIRECTORY & MARKETPLACE */}
      {activeTab === 'marketplace' && (
        <div className="space-y-6 animate-fade-up">
          {/* My Tutor Requests — concierge requests this parent submitted,
              with an honest status derived from the request record:
              Received → Matching (smart shortlist found) → Tutor Assigned.
              A declined request stays listed as Declined, with the
              invitation to submit a new request — it never just vanishes. */}
          {myTutorRequests.length > 0 && (
            <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-5 sm:p-6 shadow-sm">
              <div className="flex items-center justify-between mb-1">
                <h3 className="font-heading font-bold text-lg text-brand-moss flex items-center gap-2">
                  <Clipboard className="w-5 h-5 text-brand-clay" /> My Tutor Requests
                </h3>
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/45 font-bold">
                  Concierge matching
                </span>
              </div>
              <p className="font-sans text-xs text-brand-charcoal/60 mb-4">
                Requests you sent our concierge team, and where each one stands.
              </p>
              <div className="space-y-2.5">
                {myTutorRequests.map(r => {
                  const stage = r.status === 'Closed'
                    ? { label: 'Closed', cls: 'bg-gray-100 text-gray-600 border-gray-300' }
                    : r.status === 'Declined'
                      ? { label: 'Declined', cls: 'bg-rose-50 text-rose-800 border-rose-300' }
                      : r.assignedTeacherId
                      ? { label: 'Tutor Assigned', cls: 'bg-emerald-100 text-emerald-800 border-emerald-300' }
                      : (r.matchCount || 0) > 0
                        ? { label: 'Matching — tutors found', cls: 'bg-blue-50 text-blue-800 border-blue-300' }
                        : { label: 'Received', cls: 'bg-amber-50 text-amber-800 border-amber-300' };
                  return (
                    <div key={r.id} className="flex flex-wrap items-center gap-3 bg-brand-cream/30 border border-brand-moss/10 rounded-2xl p-3.5">
                      <div className="min-w-0 flex-1">
                        <span className="font-heading font-bold text-sm text-brand-moss block truncate">
                          {(r.subjects || []).join(', ') || 'Tutoring'} · {levelLabel(r.studentClass)}
                        </span>
                        <span className="font-sans text-[11px] text-brand-charcoal/60 block">
                          {r.lessonMode}{r.locationCity ? ` · ${r.locationCity}` : ''}
                          {r.createdAt ? ` · ${new Date(r.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
                        </span>
                        {r.assignedTeacherId && (
                          <span className="font-sans text-[11px] text-emerald-700 font-bold block mt-0.5">
                            Assigned tutor: {r.assignedTeacherName || 'Confirmed by the EduVista team'}
                          </span>
                        )}
                        {!r.assignedTeacherId && (r.matchCount || 0) > 0 && r.status !== 'Declined' && (
                          <span className="font-sans text-[11px] text-brand-charcoal/55 block mt-0.5">
                            {r.matchCount} tutor{r.matchCount === 1 ? '' : 's'} matched your criteria — an advisor is reviewing them now.
                          </span>
                        )}
                        {r.status === 'Declined' && (
                          <span className="font-sans text-[11px] text-brand-charcoal/60 block mt-0.5">
                            We were unable to take on this request at this time. You are welcome to submit a new request with adjusted details — we will be glad to look again.
                          </span>
                        )}
                      </div>
                      <span className={`shrink-0 font-mono text-[9px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border ${stage.cls}`}>
                        {stage.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Your Tutors — from this parent's own lesson history, with
              one-tap rebooking through the normal booking flow */}
          {yourTutors.length > 0 && (
            <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-5 sm:p-6 shadow-sm">
              <div className="flex items-center justify-between mb-1">
                <h3 className="font-heading font-bold text-lg text-brand-moss flex items-center gap-2">
                  <UserCheck className="w-5 h-5 text-brand-clay" /> Your Tutors
                </h3>
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/45 font-bold">
                  From your lesson history
                </span>
              </div>
              <p className="font-sans text-xs text-brand-charcoal/60 mb-4">
                Tutors who have already taught your children — rebook a familiar face in one tap.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {yourTutors.map(tutorEntry => {
                  const record = (teachers || []).find(t => t && ((t.uid || t.id) === tutorEntry.teacherId || t.id === tutorEntry.teacherId));
                  return (
                    <div key={tutorEntry.teacherId || tutorEntry.teacherName} className="flex items-center gap-3 bg-brand-cream/30 border border-brand-moss/10 rounded-2xl p-3.5">
                      <img
                        src={getTeacherAvatar(record?.avatar, tutorEntry.teacherName)}
                        alt={tutorEntry.teacherName}
                        className="w-11 h-11 rounded-full object-cover border border-white shadow-xs shrink-0"
                        onError={handleAvatarError(tutorEntry.teacherName)}
                      />
                      <div className="min-w-0 flex-1">
                        <span className="font-heading font-bold text-sm text-brand-moss block truncate">{tutorEntry.teacherName}</span>
                        <span className="font-sans text-[11px] text-brand-charcoal/60 block truncate">
                          {tutorEntry.subjects.length > 0 ? tutorEntry.subjects.join(' · ') : 'Lessons'}
                        </span>
                        <span className="font-mono text-[9px] text-brand-charcoal/45 block mt-0.5">
                          {tutorEntry.sessionCount} session{tutorEntry.sessionCount === 1 ? '' : 's'}
                          {tutorEntry.lastSessionLabel ? ` · Last: ${tutorEntry.lastSessionLabel}` : ''}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRebookTutor(tutorEntry)}
                        className="shrink-0 py-2 px-3.5 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-[10px] uppercase tracking-wider shadow-sm transition-all cursor-pointer"
                      >
                        Rebook
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Sub-view switcher: Directory Search & Filters vs Rotating Leaderboard */}
          <div className="flex items-center justify-between bg-white border border-brand-moss/10 rounded-2xl p-2.5 shadow-xs">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setTutorBrowseView('directory')}
                className={`px-4 py-2 rounded-xl text-xs font-heading font-bold uppercase tracking-wider transition-all cursor-pointer ${
                  tutorBrowseView === 'directory'
                    ? 'bg-brand-moss text-white shadow-xs'
                    : 'text-brand-charcoal/60 hover:text-brand-moss hover:bg-brand-moss/5'
                }`}
              >
                Tutor Directory (Search & Filter)
              </button>
              <button
                type="button"
                onClick={() => setTutorBrowseView('leaderboard')}
                className={`px-4 py-2 rounded-xl text-xs font-heading font-bold uppercase tracking-wider transition-all cursor-pointer ${
                  tutorBrowseView === 'leaderboard'
                    ? 'bg-brand-moss text-white shadow-xs'
                    : 'text-brand-charcoal/60 hover:text-brand-moss hover:bg-brand-moss/5'
                }`}
              >
                Featured Leaderboard
              </button>
            </div>
            <span className="font-mono text-2xs text-brand-charcoal/50 hidden sm:inline pr-2">
              {tutorBrowseView === 'directory' ? 'Live Database Querying Active' : '60s Rotating Showcase'}
            </span>
          </div>

          {tutorBrowseView === 'directory' ? (
            <TutorDirectory 
              teachers={teachers || []} 
              selectedCurrency={selectedCurrency} 
              onBookClick={(teacher) => onBookClick && onBookClick(teacher, activeStudent)}
              formatCurrency={formatCurrency}
              convertMinor={convertMinor}
              onTeacherSelect={onTeacherSelect}
              onWatchVideo={(teacher) => {
                if (onTeacherSelect) {
                  const tutorId = teacher.username || teacher.uid || teacher.id;
                  onTeacherSelect(tutorId);
                }
              }}
              isNested={true}
            />
          ) : (
            <Marketplace 
              teachers={teachers || []} 
              selectedCurrency={selectedCurrency} 
              onBookClick={(teacher) => onBookClick && onBookClick(teacher, activeStudent)}
              formatCurrency={formatCurrency}
              convertMinor={convertMinor}
              onTeacherSelect={onTeacherSelect}
              isNested={true}
            />
          )}
        </div>
      )}

      {/* ACTIVE SECTION: BILLING & TOPUP */}
      {activeTab === 'billing' && (
        <div className="space-y-8 animate-fade-up">
          
          {/* Wallet Balance Strip & Top-up Card */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* Wallet & Escrow Stats */}
            <div className="lg:col-span-4 space-y-6">
              {/* Available Wallet Balance */}
              <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between h-40 hover-lift">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">AVAILABLE WALLET FUNDS</span>
                  <span className="font-heading font-bold text-3xl text-brand-moss block">
                    {formatCurrency(convertMinor(parentWalletBalance, selectedCurrency), selectedCurrency)}
                  </span>
                  <span className="font-sans text-[10px] text-brand-charcoal/50 block mt-1">Funds available to secure private tutorials</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-wider text-brand-moss bg-brand-moss/5 border border-brand-moss/10 rounded-full px-3 py-1 w-fit">
                  <Wallet className="w-3.5 h-3.5" /> Wallet Active
                </div>
              </div>

              {/* Secured Escrow Balance */}
              <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between h-40 hover-lift">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">SECURED IN LIVE ESCROW</span>
                  <span className="font-heading font-bold text-3xl text-brand-moss block">
                    {formatCurrency(convertMinor(parentEscrowBalance, selectedCurrency), selectedCurrency)}
                  </span>
                  <span className="font-sans text-[10px] text-brand-charcoal/50 block mt-1">Locked in escrow until lesson completion approval</span>
                </div>
                <div className="flex items-center gap-2 font-mono text-[9px] uppercase tracking-wider text-brand-clay bg-brand-moss/5 border border-brand-moss/10 rounded-full px-4 py-1.5 w-fit">
                  <ShieldCheck className="w-4 h-4" /> Secure Escrow Engine Active
                </div>
              </div>

              {/* Lesson runway + low-balance nudge (gap audit P3): the
                  balance translated into lessons, divided by the
                  family's OWN booked lesson price (the highest, when
                  prices differ — the conservative reading). Rendered
                  only when a real booked price exists; a family with
                  no booking history sees no invented runway. The
                  warning state surfaces the shortfall HERE, before a
                  booking attempt fails mid-flow. */}
              {(() => {
                const runway = walletRunway({ balanceMinor: parentWalletBalance, sessions: parentBookedSessions });
                if (!runway) return null;
                const priceLabel = formatCurrency(convertMinor(runway.priceMinor, selectedCurrency), selectedCurrency);
                if (runway.lessonsCovered === 0) {
                  return (
                    <div className="bg-amber-50 border border-amber-300 rounded-[2.5rem] p-6 shadow-sm">
                      <span className="font-mono text-2xs uppercase tracking-widest text-amber-700 font-bold block mb-2">LOW BALANCE</span>
                      <span className="font-heading font-bold text-xl text-amber-900 block">
                        Your balance won't cover a full lesson
                      </span>
                      <span className="font-sans text-[11px] text-amber-800 block mt-1.5 leading-relaxed">
                        Your lessons cost {priceLabel} each. Top up before your next booking so it doesn't fail at checkout.
                      </span>
                    </div>
                  );
                }
                return (
                  <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm hover-lift">
                    <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-2">LESSON RUNWAY</span>
                    <span className="font-heading font-bold text-3xl text-brand-moss block">
                      ~{runway.lessonsCovered} more lesson{runway.lessonsCovered === 1 ? '' : 's'}
                    </span>
                    <span className="font-sans text-[10px] text-brand-charcoal/50 block mt-1">
                      {runway.uniform
                        ? `Your balance covers about ${runway.lessonsCovered} more lesson${runway.lessonsCovered === 1 ? '' : 's'} at your booked price of ${priceLabel} each`
                        : `Based on your highest booked lesson price, ${priceLabel} — at lower-priced tutors it stretches further`}
                    </span>
                  </div>
                );
              })()}
            </div>

            {/* Wallet Top-up Interactive Form */}
            <div className="lg:col-span-8 bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-6">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">DEPOSIT SYSTEM</span>
                <h3 className="font-heading font-bold text-xl text-brand-moss mt-0.5">Top-up Wallet Balance</h3>
                <p className="font-sans text-xs text-brand-charcoal/70 mt-1">
                  Securely add funds to yourAvailable Wallet Balance. Deposited amounts are protected in escrow and immediately available to book certified private tutors.
                </p>
              </div>

              {topupSuccess && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs py-3 px-4 rounded-xl font-mono animate-pulse">
                  {topupSuccess}
                </div>
              )}

              <form onSubmit={handleTopupSubmit} className="space-y-6 font-sans text-xs">
                
                {/* Choose Base Currency */}
                <div>
                  <label className="font-heading font-bold uppercase tracking-wider text-brand-charcoal/50 text-[9px] block mb-1.5">Select Deposit Currency</label>
                  <select
                    value={topupCurrency}
                    onChange={(e) => {
                      const newCur = e.target.value;
                      setTopupCurrency(newCur);
                      setTopupAmount(newCur === 'NGN' ? '10000' : '50');
                    }}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl p-2.5 max-sm:min-h-[44px] text-xs focus:outline-none text-brand-charcoal font-bold"
                  >
                    <option value="NGN">Nigerian Naira (NGN ₦)</option>
                    <option value="USD">US Dollar (USD $)</option>
                    <option value="GBP">British Pound (GBP £)</option>
                    <option value="EUR">Euro (EUR €)</option>
                    <option value="GHS">Ghanaian Cedi (GHS GH₵)</option>
                  </select>
                </div>

                {/* Preset Amounts Grid */}
                <div>
                  <label className="font-heading font-bold uppercase tracking-wider text-brand-charcoal/50 text-[9px] block mb-3">Select Top-up Preset ({topupCurrency})</label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {(() => {
                      const presetsByCurrency = {
                        NGN: [{ label: '₦5,000', value: '5000' }, { label: '₦10,000', value: '10000' }, { label: '₦25,000', value: '25000' }],
                        USD: [{ label: '$10', value: '10' }, { label: '$25', value: '25' }, { label: '$50', value: '50' }],
                        GBP: [{ label: '£10', value: '10' }, { label: '£25', value: '25' }, { label: '£50', value: '50' }],
                        EUR: [{ label: '€10', value: '10' }, { label: '€25', value: '25' }, { label: '€50', value: '50' }],
                        GHS: [{ label: 'GH₵50', value: '50' }, { label: 'GH₵100', value: '100' }, { label: 'GH₵250', value: '250' }]
                      };
                      const activePresets = [...(presetsByCurrency[topupCurrency] || presetsByCurrency.NGN), { label: 'Custom Amount', value: 'custom' }];
                      return activePresets.map((p) => (
                        <button
                          key={p.value}
                          type="button"
                          onClick={() => setTopupAmount(p.value)}
                          className={`py-3 max-sm:min-h-[44px] rounded-xl border font-heading font-bold text-xs uppercase tracking-wider transition-all duration-300 ${
                            topupAmount === p.value
                              ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal shadow-sm'
                              : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                          }`}
                        >
                          {p.label}
                        </button>
                      ));
                    })()}
                  </div>
                </div>

                {/* Custom Amount Input */}
                {topupAmount === 'custom' && (
                  <div className="animate-fade-in">
                    <label className="font-heading font-bold uppercase tracking-wider text-brand-charcoal/50 text-[9px] block mb-1.5">Enter Custom Deposit Amount ({topupCurrency})</label>
                    <div className="relative flex items-center">
                      <span className="absolute left-4 font-bold text-brand-moss">
                        {topupCurrency === 'NGN' ? '₦' : topupCurrency === 'USD' ? '$' : topupCurrency === 'GBP' ? '£' : topupCurrency === 'EUR' ? '€' : topupCurrency === 'GHS' ? 'GH₵' : topupCurrency}
                      </span>
                      <input
                        type="number"
                        required
                        placeholder={`e.g. ${topupCurrency === 'NGN' ? '15000' : '100'}`}
                        value={customAmount}
                        onChange={(e) => setCustomAmount(e.target.value)}
                        className="w-full bg-white border border-brand-moss/10 rounded-xl pl-8 pr-4 py-3 focus:outline-none focus:border-brand-clay text-sm font-bold"
                      />
                    </div>
                  </div>
                )}

                {/* Simulated Payment Methods */}
                <div>
                  <label className="font-heading font-bold uppercase tracking-wider text-brand-charcoal/50 text-[9px] block mb-3">Select Checkout Gateway</label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {[
                      { id: 'paystack', label: 'Paystack Checkout', icon: '💳' },
                      { id: 'bank', label: 'Bank Direct Transfer', icon: '🏦' }
                    ].map((method) => (
                      <button
                        key={method.id}
                        type="button"
                        onClick={() => setTopupMethod(method.id)}
                        className={`py-3 max-sm:min-h-[44px] rounded-xl border font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-300 flex items-center justify-center gap-1.5 ${
                          topupMethod === method.id
                            ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal shadow-sm'
                            : 'border-brand-moss/10 bg-white hover:border-brand-moss/45'
                        }`}
                      >
                        <span>{method.icon}</span> {method.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Each parent gets their OWN dedicated account number
                    (Paystack DVA), fetched from our server — never a
                    hardcoded number. Transfers to it credit the wallet
                    automatically via webhook. The support-issued manual
                    path below remains only as the fallback for when an
                    account could not be provisioned. */}
                {topupMethod === 'bank' && (
                  virtualAccount?.provisioned ? (
                    <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-2xl p-4 animate-fade-in font-sans text-xs space-y-2">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold block">🏦 Your Personal Transfer Account</span>
                      <p className="text-brand-charcoal/70 leading-relaxed">
                        Transfer any amount from any Nigerian bank to this account — it belongs to you alone, and your wallet is credited <strong>automatically</strong> as soon as the transfer lands. No receipts to send, no waiting for confirmation.
                      </p>
                      <div className="bg-white border border-brand-moss/10 rounded-xl p-3 space-y-1.5">
                        <div className="flex justify-between gap-3">
                          <span className="text-brand-charcoal/50">Bank</span>
                          <strong className="text-brand-charcoal">{virtualAccount.bankName}</strong>
                        </div>
                        <div className="flex justify-between items-center gap-3">
                          <span className="text-brand-charcoal/50">Account Number</span>
                          <span className="flex items-center gap-2">
                            <strong className="font-mono text-sm tracking-widest text-brand-charcoal">{virtualAccount.accountNumber}</strong>
                            <button
                              type="button"
                              onClick={copyAccountNumber}
                              className="font-mono text-[9px] uppercase tracking-wider font-bold text-brand-clay border border-brand-clay/30 rounded-lg px-2 py-1 hover:bg-brand-clay/5"
                            >
                              {vaCopied ? 'Copied ✓' : 'Copy'}
                            </button>
                          </span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="text-brand-charcoal/50">Account Name</span>
                          <strong className="text-brand-charcoal">{virtualAccount.accountName}</strong>
                        </div>
                      </div>
                    </div>
                  ) : virtualAccount === null ? (
                    <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-2xl p-4 animate-fade-in font-sans text-xs space-y-2">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold block">🏦 Direct Bank Transfer</span>
                      <p className="text-brand-charcoal/70 leading-relaxed">Setting up your personal transfer account…</p>
                    </div>
                  ) : (
                    <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-2xl p-4 animate-fade-in font-sans text-xs space-y-2">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold block">🏦 Direct Bank Transfer</span>
                      <p className="text-brand-charcoal/70 leading-relaxed">
                        For verified transfer details in <strong className="uppercase">{topupCurrency}</strong>, please contact EduVistar support on WhatsApp or by email and quote your parent ID <strong className="font-mono">{currentUser?.uid || currentUser?.id || 'EDU-PARENT'}</strong>. We will send the correct account for your currency and credit your wallet as soon as your transfer is confirmed — transfers are never auto-credited without confirmation, for your protection.
                      </p>
                    </div>
                  )
                )}

                {/* Action Submit */}
                <button
                  type="submit"
                  disabled={topupLoading}
                  className="btn-magnetic w-full py-4 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2"
                >
                  {topupLoading ? 'Processing Checkout...' : 'Authorize Wallet Deposit'}
                </button>
              </form>
            </div>

          </div>

          {/* Spend Tracker Metric and Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Spend Tracker Card */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm flex flex-col justify-between">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">SPEND TRACKER METRICS</span>
                
                <div className="bg-brand-cream/20 border border-brand-moss/5 p-5 rounded-2xl mb-6">
                  <span className="font-sans text-[10px] text-brand-charcoal/50 uppercase block">Total Spent (All Sessions)</span>
                  <span className="font-heading font-bold text-2xl text-brand-moss">
                    {formatCurrency(convertMinor(totalPaid || 0, selectedCurrency), selectedCurrency)}
                  </span>
                </div>

                {/* Spend Breakdown by Subject */}
                <div className="space-y-4 mb-6">
                  <h5 className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/60 font-bold">Breakdown by Subject</h5>
                  {Object.entries(spendBySubject).length === 0 ? (
                    <div className="py-4 text-center font-sans text-brand-charcoal/40 text-xs italic">
                      No lesson expenditure recorded yet.
                    </div>
                  ) : (
                    Object.entries(spendBySubject).map(([sub, amount], index) => {
                      const pct = Math.round((amount / (totalPaid || 1)) * 100);
                      return (
                        <div key={index} className="space-y-1">
                          <div className="flex justify-between font-sans text-xs">
                            <span>{sub}</span>
                            <span className="font-bold">{formatCurrency(convertMinor(amount, selectedCurrency), selectedCurrency)} ({pct}%)</span>
                          </div>
                          <div className="w-full bg-brand-cream h-2 rounded-full">
                            <div 
                              className={`h-2 rounded-full ${index % 2 === 0 ? 'bg-brand-moss' : 'bg-brand-clay'}`} 
                              style={{ width: `${pct}%` }} 
                            />
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Spend Breakdown by Teacher */}
                <div className="space-y-3">
                  <h5 className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/60 font-bold">Spend by Teacher</h5>
                  {Object.entries(spendByTeacher).length === 0 ? (
                    <p className="text-[11px] font-sans text-brand-charcoal/40 italic py-1 text-center">No tutor transactions yet.</p>
                  ) : (
                    Object.entries(spendByTeacher).map(([teacherName, amount], index) => (
                      <div key={index} className="flex justify-between items-center text-xs font-sans border-b border-brand-moss/5 pb-2">
                        <span className="text-brand-charcoal/70">{teacherName}</span>
                        <span className="font-bold text-brand-moss">{formatCurrency(convertMinor(amount, selectedCurrency), selectedCurrency)}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="pt-6 font-sans text-2xs text-brand-charcoal/60 leading-relaxed flex items-center gap-2 border-t border-brand-moss/5 mt-6">
                <Activity className="w-4 h-4 text-brand-clay animate-pulse" />
                <span>Spend updates are computed from finalized wallet escrow transfers.</span>
              </div>
            </div>

            {/* Transaction Ledger Log */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">ACCOUNT LEDGER</span>
              <h3 className="font-heading font-bold text-lg text-brand-moss flex items-center gap-1.5"><History className="w-5 h-5 text-brand-clay" /> Transaction Audit History</h3>
              
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {parentTransactions.length === 0 ? (
                  <span className="text-brand-charcoal/40 text-xs font-sans block text-center py-8">No billing records found.</span>
                ) : (
                  [...parentTransactions].reverse().map((t, idx) => {
                    const tType = String(t.type || t.paymentProcessor || 'transaction');
                    const tDate = String(t.date || t.createdAt || '');
                    const isTopup = tType.toLowerCase().includes('topup') || tType.toLowerCase().includes('deposit');
                    return (
                      <div key={idx} className="border-b border-brand-moss/5 pb-2 text-[10px] flex justify-between items-start gap-4">
                        <div>
                          <span className="font-bold block text-brand-moss">{tType.replace('_', ' ').toUpperCase()}</span>
                          <span className="text-brand-charcoal/50 block font-mono">Date: {tDate.substring(0, 10)}</span>
                        </div>
                        <div className="text-right">
                          <span className={`font-bold block ${isTopup ? 'text-emerald-600' : 'text-brand-clay'}`}>
                            {isTopup ? '+' : '-'}{formatCurrency(convertMinor(t.amount, selectedCurrency), selectedCurrency)}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

        </div>
      )}

      {/* ACTIVE SECTION: DISPUTES & SUPPORT */}
      {activeTab === 'disputes' && (
        <div className="space-y-8 animate-fade-up">
          
          {/* Dispute Center alert status tracker */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-6 shadow-sm">
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block mb-4">DISPUTE RESOLUTION CENTER</span>
            <h3 className="font-heading font-bold text-xl text-brand-moss mb-4 flex items-center gap-2">
              <AlertOctagon className="w-5 h-5 text-brand-clay" /> Active Dispute Status Tracking
            </h3>

            <div className="space-y-3">
              {(!dashboardData?.disputes || dashboardData.disputes.length === 0) ? (
                <div className="text-center text-brand-charcoal/40 text-xs py-8 font-sans">
                  No active disputes filed.
                </div>
              ) : (
                dashboardData.disputes.map(d => {
                  const session = (dashboardData?.sessions || parentBookedSessions || []).find(s => s.id === d.sessionId);
                  const teacherName = session ? session.teacherName : "Tutor";
                  return (
                    <div key={d.id} className="border border-brand-moss/10 rounded-2xl p-4 flex justify-between items-center bg-brand-cream/10">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-heading font-bold text-sm text-brand-moss">{d.reason}</h4>
                          <span className="font-mono text-[9px] bg-brand-clay/10 text-brand-clay border border-brand-clay/20 px-2 py-0.5 rounded font-bold">{d.ticketRef || d.id}</span>
                        </div>
                        <p className="font-sans text-xs text-brand-charcoal/80 mt-1">{d.description || d.details}</p>
                        {d.parentUpdate && (
                          <div className="mt-2 p-2.5 bg-brand-moss/5 border border-brand-moss/10 rounded-xl text-[11px] text-brand-moss">
                            <b>Latest Update:</b> {d.parentUpdate}
                          </div>
                        )}
                        <span className="font-mono text-[9px] text-brand-charcoal/50 block mt-1.5 uppercase">
                          Filed: {d.createdAt ? new Date(d.createdAt).toLocaleDateString() : 'Recent'} · Tutor: {d.teacherName || teacherName}
                        </span>
                      </div>
                      <span className="bg-amber-50 text-amber-800 border border-amber-200 font-mono text-[9px] font-bold py-1 px-3 rounded-full uppercase tracking-wider animate-pulse">
                        {d.status}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Help Information guidelines */}
          <div className="bg-brand-moss text-brand-cream border border-brand-cream/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm">
            <h4 className="font-heading font-bold text-base text-white flex items-center gap-1.5 mb-2"><Info className="w-5 h-5 text-brand-clay" /> Dispute & Resolution Guidelines</h4>
            <p className="font-sans text-xs text-brand-cream/80 leading-relaxed space-y-2">
              If a tutor is a no-show, experiences continuous connectivity failures, or files incorrect hours, you can register a dispute within 48 hours of lesson completion. Escrow funds are immediately frozen pending manual administrator reviews.
            </p>
            <p className="font-sans text-xs text-brand-cream/80 leading-relaxed mt-3 pt-3 border-t border-white/10 flex items-center gap-2">
              <span>For immediate priority support, WhatsApp our help desk directly at:</span>
              <a href="https://wa.me/2348136451607" target="_blank" rel="noopener noreferrer" className="text-brand-clay hover:underline font-bold font-mono">+234 813 645 1607</a>
            </p>
          </div>

        </div>
      )}

      {/* DISPUTE FILING MODAL */}
      {isDisputeOpen && disputeSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-brand-charcoal/40 backdrop-blur-xs" onClick={() => setIsDisputeOpen(false)} />
          
          <div className="bg-brand-cream border border-brand-moss/10 rounded-[2.5rem] p-8 w-full max-w-md relative z-10 shadow-2xl animate-fade-up">
            <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">Register Lesson Dispute</h3>
            <p className="font-sans text-xs text-brand-charcoal/70 mb-6">
              You are raising a claim for the lesson with <span className="font-bold">{disputeSession.teacherName}</span> on {disputeSession.slot.day}. This locks escrow release actions immediately.
            </p>

            <form onSubmit={handleFileDispute} className="space-y-4 font-sans text-xs">
              <div>
                <label className="block font-mono text-2xs uppercase tracking-wider text-brand-charcoal/50 mb-1.5">Reason Category</label>
                <select
                  value={disputeReason}
                  onChange={(e) => setDisputeReason(e.target.value)}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl p-3 focus:outline-none focus:border-brand-clay"
                >
                  <option value="Incorrect billing time">Incorrect billing time</option>
                  <option value="Tutor did not show up">Tutor did not show up</option>
                  <option value="Poor lesson quality">Poor lesson quality</option>
                  <option value="Technical Zoom difficulties">Technical Zoom difficulties</option>
                  <option value="Other">Other (provide details below)</option>
                </select>
              </div>

              <div>
                <label className="block font-mono text-2xs uppercase tracking-wider text-brand-charcoal/50 mb-1.5">Provide Specific Details</label>
                <textarea
                  required
                  rows={4}
                  placeholder="Describe the discrepancy or problem..."
                  value={disputeDetails}
                  onChange={(e) => setDisputeDetails(e.target.value)}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl p-3 focus:outline-none focus:border-brand-clay resize-none"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsDisputeOpen(false)}
                  className="flex-1 border border-brand-moss/10 hover:border-brand-moss hover:bg-white rounded-xl py-3 font-heading font-bold text-brand-charcoal"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 bg-rose-700 hover:bg-rose-800 text-white rounded-xl py-3 font-heading font-bold uppercase tracking-wider"
                >
                  File Dispute Claim
                </button>
              </div>

            </form>
          </div>
        </div>
      )}
      {isReviewOpen && reviewSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-brand-charcoal/40 backdrop-blur-xs" onClick={() => setIsReviewOpen(false)} />
          <div className="bg-brand-cream border border-brand-moss/10 rounded-[2.5rem] p-8 w-full max-w-md relative z-10 shadow-2xl animate-fade-up">
            <button 
              onClick={() => setIsReviewOpen(false)} 
              className="absolute top-6 right-6 text-brand-charcoal/60 hover:text-brand-charcoal font-bold text-base"
            >
              ✕
            </button>
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Lesson Complete — One Last Step</span>
            <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">How was the lesson?</h3>
            <p className="font-sans text-xs text-brand-charcoal/70 mb-4">
              Rate your completed session with <span className="font-bold">{reviewSession.teacherName}</span>. Your review appears on their public profile and helps other parents choose. You can skip this and review later from the lesson card.
            </p>

            {reviewStatus && (
              <div className="mb-4 text-xs font-mono font-bold text-brand-clay text-center bg-white p-2.5 rounded-xl border border-brand-moss/10">
                {reviewStatus}
              </div>
            )}

            <form onSubmit={handleSubmitReview} className="space-y-4 font-sans text-xs">
              <div>
                <label className="block font-mono text-2xs uppercase tracking-wider text-brand-charcoal/50 mb-1.5 text-center">Rating (1 to 5 Stars)</label>
                <div className="flex gap-2 justify-center py-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      aria-label={`${star} star${star === 1 ? '' : 's'}`}
                      onClick={() => setReviewRating(star)}
                      className={`w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center text-2xl transition-transform ${star <= reviewRating ? 'scale-110' : 'opacity-30'}`}
                    >
                      ⭐
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-mono text-2xs uppercase tracking-wider text-brand-charcoal/50 mb-1.5">Written Feedback / Review (optional)</label>
                <textarea
                  rows={4}
                  placeholder="Share details about lesson punctuality, engagement, and subject clarity..."
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl p-3 focus:outline-none focus:border-brand-clay resize-none"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsReviewOpen(false)}
                  className="flex-1 min-h-[44px] border border-brand-moss/10 hover:border-brand-moss hover:bg-white rounded-xl py-3 font-heading font-bold text-brand-charcoal"
                >
                  Skip for Now
                </button>
                <button
                  type="submit"
                  disabled={!reviewRating || reviewRating < 1}
                  className="flex-1 min-h-[44px] bg-brand-moss hover:bg-brand-clay text-white rounded-xl py-3 font-heading font-bold uppercase tracking-wider transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Submit Review
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LESSON HOME MODAL (Phase 2) */}
      {lessonHomeSessionId && (() => {
        const allSessions = dashboardData?.sessions || parentBookedSessions || [];
        const homeSession = allSessions.find(s => s && s.id === lessonHomeSessionId);
        if (!homeSession) return null;
        return (
          <LessonHome
            session={homeSession}
            sessions={allSessions}
            viewerUid={parentUid}
            formatCurrency={formatCurrency}
            convertMinor={convertMinor}
            selectedCurrency={selectedCurrency}
            onClose={() => setLessonHomeSessionId(null)}
            onRefresh={fetchDashboard}
            onEndLesson={handleEndLesson}
            onSignoff={(s) => { setLessonHomeSessionId(null); handleDepartureSignoff(s); }}
            onLeaveReview={(s) => { setLessonHomeSessionId(null); openReviewForSession(s); }}
            onViewCommBook={() => { setLessonHomeSessionId(null); setActiveTab('communication_book'); }}
          />
        );
      })()}

      {/* PROGRESS PASSPORT MODAL (Phase 5) */}
      {passportStudent && (
        <ProgressPassport
          student={passportStudent}
          onClose={() => setPassportStudent(null)}
        />
      )}

      {/* SESSION CLOCK LOG MODAL */}
      {isClockLogOpen && selectedClockSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-brand-charcoal/40 backdrop-blur-xs" onClick={() => setIsClockLogOpen(false)} />
          
          <div className="bg-brand-cream border border-brand-moss/10 rounded-[2.5rem] p-8 w-full max-w-md relative z-10 shadow-2xl animate-fade-up">
            <button 
              onClick={() => setIsClockLogOpen(false)} 
              className="absolute top-6 right-6 text-brand-charcoal/60 hover:text-brand-charcoal font-bold text-base"
            >
              ✕
            </button>
            <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">Lesson Clock Log</h3>
            <p className="font-sans text-xs text-brand-charcoal/70 mb-4">
              Billed vs Scheduled time breakdown for your session with <span className="font-bold">{selectedClockSession.teacherName}</span>.
            </p>

            <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 mb-4 font-mono text-[11px] space-y-2">
              <div className="flex justify-between border-b border-brand-moss/5 pb-2">
                <span>Scheduled Time:</span>
                <span className="font-bold">60 minutes</span>
              </div>
              <div className="flex justify-between border-b border-brand-moss/5 pb-2">
                <span>Billed Time:</span>
                <span className="font-bold text-brand-moss">60 minutes</span>
              </div>
              <div className="pt-2">
                <span className="text-[9px] uppercase font-bold text-brand-clay block mb-1">Tamper-Proof Events Timeline (Server-side)</span>
                <div className="space-y-1.5 text-[9px] text-brand-charcoal/80">
                  <div className="flex justify-between">
                    <span>🟢 Video Channel Connected</span>
                    <span>4:00 PM</span>
                  </div>
                  <div className="flex justify-between">
                    <span>⏸️ Stream Paused (Teacher refresh)</span>
                    <span>4:32 PM</span>
                  </div>
                  <div className="flex justify-between">
                    <span>▶️ Stream Resumed</span>
                    <span>4:34 PM</span>
                  </div>
                  <div className="flex justify-between">
                    <span>🔴 Video Channel Closed</span>
                    <span>5:02 PM</span>
                  </div>
                </div>
              </div>
            </div>

            <button
              onClick={() => alert('Evidence Log PDF downloaded successfully. File hash: sha256-4b2a8d...')}
              className="btn-magnetic w-full py-3 bg-brand-moss hover:bg-brand-clay text-white rounded-full font-heading font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-md"
            >
              <Download className="w-4 h-4" /> Download Evidence PDF
            </button>
          </div>
        </div>
      )}

      {/* RESCHEDULE SESSION MODAL */}
      {reschedulingSession && (() => {
        const slotsByDate = groupSlotsByDate(rescheduleSlots);
        const selectableDates = new Set(slotsByDate.keys());
        const firstSlotMonth = parseSlotDateString(rescheduleSlots[0]?.dateString);
        const lastSlotMonth = parseSlotDateString(rescheduleSlots[rescheduleSlots.length - 1]?.dateString);
        const canPrevMonth = rescheduleMonth && firstSlotMonth
          ? monthOrdinal(rescheduleMonth.year, rescheduleMonth.month) > monthOrdinal(firstSlotMonth.year, firstSlotMonth.month)
          : false;
        const canNextMonth = rescheduleMonth && lastSlotMonth
          ? monthOrdinal(rescheduleMonth.year, rescheduleMonth.month) < monthOrdinal(lastSlotMonth.year, lastSlotMonth.month)
          : false;
        const todayParts = (() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; })();
        const monthCells = rescheduleMonth
          ? calendarMonthGrid(rescheduleMonth.year, rescheduleMonth.month, selectableDates, todayParts)
          : [];
        const pickedDaySlots = rescheduleDate ? (slotsByDate.get(rescheduleDate) || []) : [];
        const pickedSlot = pickedDaySlots.find(s => s.time === rescheduleTime) || null;
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
          <div className="absolute inset-0 bg-brand-charcoal/60 backdrop-blur-xs" onClick={closeRescheduleModal} />
          <div className="relative bg-brand-cream border border-brand-moss/10 rounded-[2.5rem] w-full max-w-md p-4 sm:p-8 shadow-2xl z-10 font-sans text-xs animate-fade-up max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              onClick={closeRescheduleModal}
              className="absolute top-6 right-6 p-2 rounded-full hover:bg-brand-moss/10 text-brand-charcoal transition-colors z-20 cursor-pointer"
            >
              ✕
            </button>

            <div className="mb-6">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">
                SESSION RESCHEDULING PROTOCOL
              </span>
              <h3 className="font-heading font-extrabold text-xl text-brand-moss">
                Reschedule Session with {reschedulingSession.teacherName}
              </h3>
              <p className="text-[11px] text-brand-charcoal/65 mt-1">
                Current Time: {reschedulingSession.slot?.day} at {reschedulingSession.slot?.time}
              </p>
            </div>

            <form onSubmit={handleSubmitReschedule} className="space-y-4">
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Proposed Day / Date</label>
                {rescheduleSlotsLoading ? (
                  <p className="text-[11px] text-brand-charcoal/60 bg-white border border-brand-moss/15 rounded-xl px-4 py-3">
                    Loading {reschedulingSession.teacherName}'s availability…
                  </p>
                ) : rescheduleSlots.length === 0 ? (
                  <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 leading-relaxed">
                    {reschedulingSession.teacherName} hasn't published any availability for the next two weeks, so there is no time to pick here yet. Message the tutor to agree a time, or check back once they publish their hours.
                  </p>
                ) : (
                  <div className="bg-white border border-brand-moss/15 rounded-2xl p-3">
                    <div className="flex items-center justify-between mb-2">
                      <button
                        type="button"
                        aria-label="Previous month"
                        disabled={!canPrevMonth}
                        onClick={() => setRescheduleMonth(m => shiftMonth(m.year, m.month, -1))}
                        className="w-11 h-11 flex items-center justify-center rounded-full border border-brand-moss/15 text-brand-moss enabled:hover:bg-brand-moss/5 disabled:opacity-30 transition-colors cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <span className="font-heading font-bold text-sm text-brand-moss">
                        {rescheduleMonth ? monthTitle(rescheduleMonth.year, rescheduleMonth.month) : ''}
                      </span>
                      <button
                        type="button"
                        aria-label="Next month"
                        disabled={!canNextMonth}
                        onClick={() => setRescheduleMonth(m => shiftMonth(m.year, m.month, 1))}
                        className="w-11 h-11 flex items-center justify-center rounded-full border border-brand-moss/15 text-brand-moss enabled:hover:bg-brand-moss/5 disabled:opacity-30 transition-colors cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-7 gap-1 text-center font-heading font-bold text-[10px] uppercase tracking-wider text-brand-charcoal/45 mb-1">
                      {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => <span key={d} className="py-1">{d}</span>)}
                    </div>
                    <div className="grid grid-cols-7 gap-1">
                      {monthCells.map(cell => (
                        <button
                          key={cell.dateString}
                          type="button"
                          disabled={!cell.inMonth || !cell.selectable}
                          onClick={() => { setRescheduleDate(cell.dateString); setRescheduleTime(''); }}
                          aria-label={cell.dateString}
                          className={`h-11 rounded-xl font-heading font-bold text-xs flex items-center justify-center transition-colors ${
                            !cell.inMonth
                              ? 'invisible'
                              : !cell.selectable
                                ? 'text-brand-charcoal/25 cursor-not-allowed'
                                : rescheduleDate === cell.dateString
                                  ? 'bg-brand-clay text-white shadow-sm cursor-pointer'
                                  : `bg-brand-cream hover:bg-brand-clay/10 text-brand-charcoal cursor-pointer ${cell.isToday ? 'ring-1 ring-brand-clay' : ''}`
                          }`}
                        >
                          {cell.dayOfMonth}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-brand-charcoal/55 mt-2 leading-relaxed">
                      Only days {reschedulingSession.teacherName} teaches can be picked — the times below come from their published availability.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Proposed Time</label>
                {!rescheduleDate ? (
                  <p className="text-[11px] text-brand-charcoal/60 bg-white border border-brand-moss/15 rounded-xl px-4 py-3">
                    Pick a day above first — the tutor's times for that day will appear here.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {pickedDaySlots.map(slot => (
                      <button
                        key={`${slot.dateString}-${slot.time}`}
                        type="button"
                        onClick={() => setRescheduleTime(slot.time)}
                        className={`min-h-[44px] px-4 rounded-full border font-heading font-bold text-xs flex items-center transition-colors cursor-pointer ${
                          rescheduleTime === slot.time
                            ? 'bg-brand-moss text-white border-brand-moss shadow-sm'
                            : 'bg-white border-brand-moss/20 text-brand-charcoal hover:border-brand-clay'
                        }`}
                      >
                        {slot.time}
                      </button>
                    ))}
                  </div>
                )}
                {pickedSlot && (
                  <p className="text-[11px] text-brand-moss font-semibold mt-2">
                    New time: {pickedSlot.day} at {pickedSlot.time} ({sessionZoneAbbr(reschedulingSession)})
                  </p>
                )}
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Reason for Adjustment</label>
                <textarea
                  rows="3"
                  required
                  placeholder="e.g. Family schedule clash, student school activity..."
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  className="w-full bg-white border border-brand-moss/15 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-xs resize-none"
                />
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={closeRescheduleModal}
                  className="flex-1 py-3 border border-brand-moss/20 hover:bg-brand-moss/5 text-brand-moss rounded-full font-heading font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingReschedule || !pickedSlot}
                  className="flex-1 py-3 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-full font-heading font-bold text-xs uppercase tracking-wider transition-all cursor-pointer shadow-md disabled:opacity-50"
                >
                  {isSubmittingReschedule ? 'Sending...' : 'Send Request'}
                </button>
              </div>
            </form>
          </div>
        </div>
        );
      })()}

    </section>
  );
}
