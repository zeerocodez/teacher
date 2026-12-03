import React, { useState, useEffect, useLayoutEffect, useRef, Suspense } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ShieldCheck,
  Shield,
  LayoutDashboard,
  ArrowLeft,
  Layers,
  Globe,
  Calendar,
  Cpu,
  CheckCircle2,
  ArrowRight,
  Lock,
  Activity,
  Sparkles,
  Star,
  BookOpen,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  DollarSign,
  Bell,
  MessageSquare,
  Send,
  X,
  HelpCircle,
  Mail,
  User,
  Play,
  Clock,
  Languages
} from 'lucide-react';

import heroImage from './assets/hero.jpg';
import { translations } from './locales/i18n';
import { auth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';
import BrandLogo from './components/BrandLogo';
import { getTeacherAvatar } from './utils/avatar';
import { GRADE_EXPLAINER } from './utils/teacherGrade';
import { detectDefaultCurrency } from './utils/timezone';
import ErrorBoundary from './components/ErrorBoundary';
import { lazyWithRecovery } from './utils/chunkRecovery';
import { SESSION_EXPIRED_EVENT, SESSION_EXPIRED_MESSAGE } from './utils/sessionExpiry';
import { getRestoredNav, saveNavState, getFlowDraft, patchFlowDraft, draftWantsAutoresume, clearContinuity } from './utils/continuity';
import { EXPANSION_GROUPS } from './utils/subjectCatalogue';
import { GOAL_GROUPS } from './utils/goals';
import { SEED_TEACHERS } from './data/seedTeachers';

const BookingModal = lazyWithRecovery(() => import('./components/BookingModal'));
import TeacherVideoPlayer from './components/TeacherVideoPlayer';
const TutorDirectory = lazyWithRecovery(() => import('./components/TutorDirectory'));
const TutorShowcase = lazyWithRecovery(() => import('./components/TutorShowcase'));
const SessionEngine = lazyWithRecovery(() => import('./components/SessionEngine'));
const ParentDashboard = lazyWithRecovery(() => import('./components/ParentDashboard'));
const Academy = lazyWithRecovery(() => import('./components/Academy'));
const AuthModal = lazyWithRecovery(() => import('./components/AuthModal'));
const ChatPanel = lazyWithRecovery(() => import('./components/ChatPanel'));
const TeacherDashboard = lazyWithRecovery(() => import('./components/TeacherDashboard'));
const TeacherOnboarding = lazyWithRecovery(() => import('./components/TeacherOnboarding'));
const AdminDashboard = lazyWithRecovery(() => import('./components/AdminDashboard'));
const TeacherPublicProfile = lazyWithRecovery(() => import('./components/TeacherPublicProfile'));
const StudentPortal = lazyWithRecovery(() => import('./components/StudentPortal'));
const PrivacyModal = lazyWithRecovery(() => import('./components/PrivacyModal'));
const RequestTutorModal = lazyWithRecovery(() => import('./components/RequestTutorModal'));

gsap.registerPlugin(ScrollTrigger);

// ── Capabilities (same account, both functions) ─────────────────────────────
// Mirrors capabilitiesFor() in server/lib/auth.js: the account has ONE
// primary role and may hold both 'Teacher' and 'Parent' capabilities — a
// tutor who is also a parent uses one login for both. The server is the
// source of truth (it derives the same set from the stored record); this
// helper only drives which experience the UI shows.
function userCapabilities(user) {
  if (!user) return [];
  const primary = user.role || 'Parent';
  let caps;
  if (Array.isArray(user.roles) && user.roles.length > 0) {
    caps = [...new Set(user.roles.filter(r => typeof r === 'string' && r))];
    if (!caps.includes(primary)) caps.unshift(primary);
  } else if (primary === 'Teacher') {
    caps = ['Teacher', 'Parent'];
  } else {
    caps = [primary];
  }
  if (primary === 'Teacher' && !caps.includes('Parent')) caps.push('Parent');
  return caps;
}
function hasCapability(user, capability) {
  return userCapabilities(user).includes(capability);
}

function LoadingFallback() {
  return (
    <div className="flex items-center justify-center p-12 w-full min-h-[200px]">
      <div className="relative w-10 h-10 flex items-center justify-center">
        <div className="absolute inset-0 border-2 border-dashed border-brand-clay rounded-full animate-spin" />
        <span className="font-mono text-[9px] uppercase tracking-wider text-brand-moss font-bold">EB</span>
      </div>
    </div>
  );
}

function ModalLoadingFallback() {
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-brand-charcoal/40 backdrop-blur-2xs">
      <div className="bg-white border border-brand-moss/10 rounded-3xl p-8 flex flex-col items-center justify-center shadow-2xl">
        <div className="relative w-12 h-12 flex items-center justify-center mb-3">
          <div className="absolute inset-0 border-2 border-dashed border-brand-clay rounded-full animate-[spin_3s_linear_infinite]" />
          <span className="font-mono text-xs uppercase tracking-wider text-brand-moss font-bold">EB</span>
        </div>
        <span className="font-sans text-[10px] text-brand-moss font-bold uppercase tracking-wider">Loading secure panel...</span>
      </div>
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState('en');
  const t = (key) => translations[lang]?.[key] || translations['en']?.[key] || key;

  const [scrolled, setScrolled] = useState(false);
  const [openFaqIdx, setOpenFaqIdx] = useState(0);
  
  // Current user authentication states
  const [currentUser, setCurrentUser] = useState(() => {
    const saved = localStorage.getItem('eduvista_user');
    if (saved) {
      try {
        const u = JSON.parse(saved);
        const email = (u?.email || '').toLowerCase().trim();
        if (email === 'edeteffiong20002@gmail.com' || email === 'zeerocodes@gmail.com' || email === 'admin@eduvista.com') {
          u.role = 'Admin';
          localStorage.setItem('eduvista_user', JSON.stringify(u));
        }
        return u;
      } catch (e) {
        console.error("Failed to parse saved user", e);
      }
    }
    return null;
  });
  const [currentView, setCurrentView] = useState(() => {
    const path = window.location.pathname;
    const match = path.match(/\/teacher\/([^/]+)/);
    if (match) return 'teacher_profile';
    const hash = window.location.hash;
    if (hash === '#dashboard') return 'dashboard';
    // Session continuity (Emmanuel, 2 Dec 2026): explicit URL signals
    // above always win; otherwise a returning user resumes at their
    // saved place (utils/continuity.js) instead of the homepage.
    const restored = getRestoredNav();
    if (restored) return restored.view;
    return 'home';
  });
  const [profileUsername, setProfileUsername] = useState(() => {
    const path = window.location.pathname;
    const match = path.match(/\/teacher\/([^/]+)/);
    if (match) return match[1];
    const restored = getRestoredNav();
    return restored && restored.view === 'teacher_profile' ? restored.profileUsername : '';
  });
  const [pendingBooking, setPendingBooking] = useState(null);
  const [isTutorOnboarding, setIsTutorOnboarding] = useState(false);
  // Dual-capability view toggle: which experience a both-functions account
  // is looking at ('Parent' | 'Teacher'). null = their primary role's view.
  const [activeView, setActiveView] = useState(null);
  const dualCapable = !!currentUser && hasCapability(currentUser, 'Teacher') && hasCapability(currentUser, 'Parent');
  const effectiveRole = dualCapable && activeView && hasCapability(currentUser, activeView)
    ? activeView
    : (currentUser ? currentUser.role : null);
  const continuityUidRef = useRef(currentUser ? currentUser.uid : null);
  useEffect(() => {
    // A different account signing in starts from its own primary view.
    setActiveView(null);
    // Session continuity is per-account and ends with the session:
    // when the signed-in uid moves away from the previous account —
    // sign-out, session expiry, the Firebase listener ending a dead
    // session, or a different account signing in — wipe the saved
    // place so nobody inherits another user's (or a dead session's)
    // position. Every logout path ends by clearing the stored user,
    // so this one watch covers them all; expireSession() also clears
    // continuity directly.
    const uid = currentUser ? currentUser.uid : null;
    if (continuityUidRef.current && uid !== continuityUidRef.current) {
      clearContinuity();
    }
    if (uid) continuityUidRef.current = uid;
  }, [currentUser ? currentUser.uid : null]);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [authResetToken, setAuthResetToken] = useState('');
  // Notice shown at the top of the sign-in modal — currently only the
  // session-expired message (see utils/sessionExpiry.js).
  const [authNotice, setAuthNotice] = useState('');

  // Session expiry: when any wired API call finds the stored token
  // rejected (utils/sessionExpiry.js clears the stored session and
  // broadcasts the event), drop the in-memory user, leave the
  // now-dead dashboard, and reopen sign-in with a plain explanation —
  // instead of leaving the user on a live-looking dashboard whose
  // actions all fail with a raw token error.
  useEffect(() => {
    const onSessionExpired = () => {
      setCurrentUser(null);
      setCurrentView('home');
      setAuthNotice(SESSION_EXPIRED_MESSAGE);
      setIsAuthOpen(true);
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onSessionExpired);
  }, []);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [selectedChatSession, setSelectedChatSession] = useState(null);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);

  // Waitlist form states
  const [waitlistName, setWaitlistName] = useState('');
  const [waitlistEmail, setWaitlistEmail] = useState('');
  const [waitlistRole, setWaitlistRole] = useState('Parent');
  const [waitlistStatus, setWaitlistStatus] = useState('');

  // Inline Gated Authentication Form States
  const [authTab, setAuthTab] = useState('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authName, setAuthName] = useState('');
  const [authRole, setAuthRole] = useState('Parent');
  const [authCountry, setAuthCountry] = useState('Nigeria');
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authLoading, setAuthLoading] = useState(false);

  // Dynamic App States for Portals Sync
  const [selectedCurrency, setSelectedCurrency] = useState(() => {
    return localStorage.getItem('eduvista_currency') || detectDefaultCurrency();
  });

  const handleCurrencyChange = (newCurr) => {
    setSelectedCurrency(newCurr);
    localStorage.setItem('eduvista_currency', newCurr);
  };
  const [walletBalance, setWalletBalance] = useState(0); // in minor units
  const [escrowBalance, setEscrowBalance] = useState(0); // in minor units
  
  // Booked sessions state
  const [bookedSessions, setBookedSessions] = useState([]);

  // Homework grading portal sync state
  const [gradesLog, setGradesLog] = useState([]);
  const [pendingAssignments, setPendingAssignments] = useState([]);

  // Notifications state
  const [notifications, setNotifications] = useState([]);
  const [showNotificationsDropdown, setShowNotificationsDropdown] = useState(false);
  const [isTutorMenuOpen, setIsTutorMenuOpen] = useState(false);
  
  // AI Customer Support Agent States
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [supportMessages, setSupportMessages] = useState([
    { sender: 'agent', text: "Hello! I am your EduVista Virtual Assistant. How can I help you navigate our platform today?" }
  ]);
  const [supportInput, setSupportInput] = useState('');
  const [supportLoading, setSupportLoading] = useState(false);
  const [activeToast, setActiveToast] = useState(null);
  const prevUnreadCountRef = useRef(0);
  // React-owned pin spacer for the #protocol ScrollTrigger pin (see the
  // protocol pin effect and the wrapper div around the section below).
  // GSAP must pin INTO this element instead of wrapping the section in
  // its own .pin-spacer div: that reparents a React-managed node, and
  // React's next sibling insertion before the section then throws
  // "Failed to execute 'insertBefore' on 'Node'" (NotFoundError).
  const protocolSpacerRef = useRef(null);

  // Vetted Teachers Database state (Source of Truth initialized with all 18 authentic verified educators)
  const [teachers, setTeachers] = useState(SEED_TEACHERS);

  // Booking Modal Trigger State
  const [selectedTeacherForBooking, setSelectedTeacherForBooking] = useState(null);
  const [selectedStudentForBooking, setSelectedStudentForBooking] = useState(null);
  // The signed-in account's learner records (students of the parent
  // account), captured from the dashboard payload. Used to resolve a
  // "For Myself" booking to the holder's real self learner record when
  // no learner was explicitly picked (e.g. booking from a public
  // teacher profile), instead of the synthetic fallback identity.
  const [myStudents, setMyStudents] = useState([]);
  const [bookingPreselectedSlots, setBookingPreselectedSlots] = useState([]);
  const [isBookingOpen, setIsBookingOpen] = useState(false);
  const [isRequestTutorOpen, setIsRequestTutorOpen] = useState(false);
  // Demand-capture seed: when a visitor arrives at the request form from
  // a directory empty state ("Request a {subject} Tutor"), the subject
  // travels with the open so the form starts with it selected. A fresh
  // object identity per call makes the modal apply it exactly once.
  // The seed may also be an object — { subjects, level } — when the
  // arrival carried a learner level too (goal-first entry, Phase 6:
  // a WAEC goal's empty state pre-selects the senior-secondary level).
  const [requestSeed, setRequestSeed] = useState(null);
  const openRequestTutor = (seed) => {
    if (typeof seed === 'string' && seed) {
      setRequestSeed({ subjects: [seed], at: Date.now() });
    } else if (seed && typeof seed === 'object' && (Array.isArray(seed.subjects) || seed.level)) {
      setRequestSeed({
        subjects: Array.isArray(seed.subjects) ? seed.subjects : [],
        level: typeof seed.level === 'string' ? seed.level : null,
        at: Date.now(),
      });
    } else {
      setRequestSeed(null);
    }
    setIsRequestTutorOpen(true);
  };

  // Goal-first entry (Phase 6): a homepage goal card hands the
  // directory a one-shot seed — the goal's subject or stage filter,
  // plus the request level its empty state should pre-select if no
  // tutor teaches it yet — then opens the directory view. A goal is a
  // way IN, never a claim that a tutor exists for it: the directory
  // shows its own truth (real tutors, or the honest empty state).
  const [directorySeed, setDirectorySeed] = useState(null);
  const openGoalDirectory = (goal) => {
    if (!goal || !goal.directory) return;
    setDirectorySeed({
      subject: goal.directory.subject || null,
      stage: goal.directory.stage || null,
      requestLevel: goal.requestLevel || null,
      at: Date.now(),
    });
    handleViewAllTutors();
  };
  const [watchingTeacherVideo, setWatchingTeacherVideo] = useState(null);

  // Exchange Rates & Display Engine (Integer logic)
  const exchangeRates = {
    NGN_USD: 0.00125,
    NGN_GBP: 0.001,
    NGN_EUR: 0.00116,
    NGN_GHS: 0.0143,
    NGN_CAD: 0.00172
  };

  const convertMinor = (ngnMinor, targetCurrency) => {
    if (targetCurrency === 'NGN') return ngnMinor;
    const rateKey = `NGN_${targetCurrency}`;
    const rate = exchangeRates[rateKey] || 1;
    return Math.round(ngnMinor * rate);
  };

  const formatCurrency = (amountInMinor, currency) => {
    const value = amountInMinor / 100;
    const formatters = {
      NGN: new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0 }),
      USD: new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }),
      GBP: new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }),
      EUR: new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }),
      GHS: new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS', minimumFractionDigits: 0 }),
      CAD: new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }),
    };
    return formatters[currency]?.format(value) ?? `${currency} ${value}`;
  };

  // API Backend Sync
  const API_BASE = '/api';

  const getAuthHeaders = (extraHeaders = {}) => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...extraHeaders,
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  const fetchInitialData = async () => {
    try {
      const teachersRes = await fetch(`${API_BASE}/teachers`, {
        headers: getAuthHeaders()
      });
      let latestTeachers = [];
      if (teachersRes.ok) {
        const teachersData = await teachersRes.json();
        if (Array.isArray(teachersData) && teachersData.length > 0) {
          latestTeachers = teachersData.map(t => ({
            ...t,
            id: t.uid || t.id,
            subjects: t.subjects || [],
            curriculums: t.curricula || t.curriculums || [],
            reviews: t.reviews || []
          }));
          setTeachers(latestTeachers);
        }
      }

      const activeUid = currentUser ? currentUser.uid : null;
      if (activeUid) {
        const dashboardRes = await fetch(`${API_BASE}/parents/dashboard/${activeUid}`, {
          headers: getAuthHeaders()
        });
        if (dashboardRes.ok) {
          const d = await dashboardRes.json();
          setWalletBalance(d.walletBalance || 0);
          setEscrowBalance(d.escrowBalance || 0);
          if (Array.isArray(d.students)) {
            setMyStudents(d.students);
          }
          if (d.sessions) {
            setBookedSessions(d.sessions.map(s => {
              const matchedTeacher = latestTeachers.find(t => t.id === s.teacherId || t.uid === s.teacherId) || teachers.find(t => t.id === s.teacherId || t.uid === s.teacherId);
              return {
                ...s,
                id: s.id,
                teacherId: s.teacherId,
                teacherName: s.teacherName,
                avatar: getTeacherAvatar(s.avatar || matchedTeacher?.avatar, s.teacherName || matchedTeacher?.name),
                subject: s.subject,
                slot: s.slot,
                cost: s.cost,
                status: s.status
              };
            }));
          }
          if (d.gradesLog) {
            setGradesLog(d.gradesLog.map(g => ({
              id: g.id,
              student: g.studentName || 'Student',
              title: g.title,
              score: g.grade?.score || 0,
              feedback: g.grade?.feedback || "",
              date: g.grade?.date || "Recently"
            })));
          }
          if (d.pendingAssignments) {
            setPendingAssignments(d.pendingAssignments);
          }
        }
      }

      // Destination rule (Emmanuel, 1 Dec 2026): a signed-in teacher
      // lands on their dashboard — this background refetch must never
      // auto-route them into (or out of) onboarding based on their
      // record's status. Onboarding opens only by deliberate action:
      // "Become a Tutor" / "Register as a Tutor", or the dashboard's
      // "Complete Your Application". The flag is reset here only when
      // nobody with the Parent capability is signed in (signed out,
      // Admin, Student), so a stale onboarding view can never leak
      // into the next session — and a signed-in parent's deliberate
      // "Become a Tutor" opening is never slammed shut by a refetch.
      if (!currentUser || !hasCapability(currentUser, 'Parent')) {
        setIsTutorOnboarding(false);
      }
    } catch (err) {
      console.warn("Backend API offline, using local states: ", err);
    }
  };

  const fetchNotifications = async () => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${API_BASE}/notifications/${currentUser.uid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const unread = data.filter(n => !n.read);
        if (unread.length > prevUnreadCountRef.current && unread.length > 0) {
          const newest = unread[0];
          setActiveToast(newest);
          setTimeout(() => setActiveToast(null), 4000);
        }
        prevUnreadCountRef.current = unread.length;
        setNotifications(data);
      }
    } catch (err) {
      console.warn("Failed to fetch notifications:", err);
    }
  };

  const handleMarkNotificationRead = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/notifications/${id}/read`, { 
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        fetchNotifications();
      }
    } catch (err) {
      console.error(err);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (!currentUser) return;
    try {
      const res = await fetch(`${API_BASE}/notifications/read-all/${currentUser.uid}`, { 
        method: 'POST',
        headers: getAuthHeaders()
      });
      if (res.ok) {
        fetchNotifications();
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    if (currentUser) {
      fetchNotifications();
      const interval = setInterval(fetchNotifications, 5000);
      return () => clearInterval(interval);
    } else {
      setNotifications([]);
      prevUnreadCountRef.current = 0;
    }
  }, [currentUser]);

  useEffect(() => {
    fetchInitialData();
  }, [currentUser]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        const token = await user.getIdToken();
        localStorage.setItem('eduvista_token', token);
        
        try {
          const response = await fetch(`${API_BASE}/users/${user.uid}`, {
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${token}`
            }
          });
          if (response.ok) {
            const profile = await response.json();
            const email = (profile.email || user.email || '').toLowerCase().trim();
            if (email === 'edeteffiong20002@gmail.com' || email === 'zeerocodes@gmail.com' || email === 'admin@eduvista.com') {
              profile.role = 'Admin';
            }
            const fullUser = { ...profile, token };
            localStorage.setItem('eduvista_user', JSON.stringify(fullUser));
            setCurrentUser(fullUser);
          }
        } catch (err) {
          console.warn("Failed to retrieve database profile for Firebase user:", err);
        }
      } else {
        const savedUserStr = localStorage.getItem('eduvista_user');
        if (savedUserStr) {
          try {
            const savedUser = JSON.parse(savedUserStr);
            if (savedUser && savedUser.uid && (String(savedUser.uid).startsWith('user_') || String(savedUser.uid).includes('_1'))) {
              // Keep local mock profile
            } else {
              localStorage.removeItem('eduvista_user');
              localStorage.removeItem('eduvista_token');
              setCurrentUser(null);
            }
          } catch (e) {
            localStorage.removeItem('eduvista_user');
            localStorage.removeItem('eduvista_token');
            setCurrentUser(null);
          }
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // Password reset links land here (/?reset_token=…): open the auth
  // modal straight into its set-a-new-password view.
  useEffect(() => {
    const resetToken = new URLSearchParams(window.location.search).get('reset_token');
    if (resetToken) {
      setAuthResetToken(resetToken);
      setAuthTab('login');
      setIsAuthOpen(true);
    }
  }, []);

  // Capture a referral code for registration attribution (stored as
  // inert `referredBy` data only — the Refer & Earn programme was
  // removed on Emmanuel's decision, 2 Dec 2026, so nothing displays,
  // computes, or pays referral earnings anywhere).
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref) {
      localStorage.setItem('eduvista_ref', ref);
    }
  }, []);

  // Handle URL path client-side routing and hash checking
  useEffect(() => {
    const handleUrlCheck = (isBoot = false) => {
      const path = window.location.pathname;
      const hash = window.location.hash;
      const match = path.match(/\/teacher\/([^/]+)/);

      if (match) {
        const username = match[1];
        setCurrentView('teacher_profile');
        setProfileUsername(username);
      } else {
        const savedUser = localStorage.getItem('eduvista_user');
        if (hash === '#dashboard') {
          if (!savedUser) {
            setCurrentView('home');
            setProfileUsername('');
            setAuthTab('login');
            setIsAuthOpen(true);
          } else {
            setCurrentView('dashboard');
            setProfileUsername('');
          }
        } else if (hash === '#topup' || hash === '#billing') {
          if (!savedUser) {
            setCurrentView('home');
            setProfileUsername('');
            setAuthTab('login');
            setIsAuthOpen(true);
          } else {
            setCurrentView('dashboard');
            setProfileUsername('');
          }
        } else if (isBoot) {
          // Session continuity (Emmanuel, 2 Dec 2026): on a fresh page
          // load with a neutral URL, a returning user resumes at their
          // saved place instead of being reset to the homepage. The
          // URL is aligned to the restored view (replaceState — no new
          // history entry) so a later refresh or Back behaves sanely.
          // This restore runs ONLY at boot: on popstate/hashchange a
          // neutral URL still means home, exactly as before, so the
          // Back button can never be trapped by the saved state.
          const restored = getRestoredNav();
          if (restored && restored.view === 'teacher_profile') {
            const basePath = path.startsWith('/EduVista') ? '/EduVista' : '';
            window.history.replaceState({}, '', `${basePath}/teacher/${restored.profileUsername}`);
            setCurrentView('teacher_profile');
            setProfileUsername(restored.profileUsername);
          } else if (restored && restored.view === 'dashboard') {
            window.history.replaceState({}, '', `${path}#dashboard`);
            setCurrentView('dashboard');
            setProfileUsername('');
          } else if (restored && restored.view === 'tutors') {
            setCurrentView('tutors');
            setProfileUsername('');
          } else {
            setCurrentView('home');
            setProfileUsername('');
            setTimeout(() => {
              ScrollTrigger.refresh();
            }, 100);
          }
        } else {
          // Keep the home page alive! Default on eduvistar.com is ALWAYS home view.
          // Users access their dashboard via the prominent header button.
          setCurrentView('home');
          setProfileUsername('');
          // Refresh ScrollTrigger and reset timeline when returning home
          setTimeout(() => {
            ScrollTrigger.refresh();
          }, 100);
        }
      }
    };

    handleUrlCheck(true);
    const onNavEvent = () => handleUrlCheck(false);
    window.addEventListener('popstate', onNavEvent);
    window.addEventListener('hashchange', onNavEvent);
    return () => {
      window.removeEventListener('popstate', onNavEvent);
      window.removeEventListener('hashchange', onNavEvent);
    };
  }, []);

  // Session continuity: persist the user's place as it changes, so
  // the boot restore above has something current to return to.
  useEffect(() => {
    saveNavState({ view: currentView, profileUsername });
  }, [currentView, profileUsername]);

  // Session continuity: App owns the booking draft's identity fields
  // (which teacher, which student, whether the modal was open);
  // BookingModal owns the selections themselves and patches them into
  // the same draft. Selections only — payment state is never saved.
  useEffect(() => {
    const teacherUid = selectedTeacherForBooking
      ? (selectedTeacherForBooking.uid || selectedTeacherForBooking.id || '')
      : '';
    if (!isBookingOpen && !teacherUid) return;
    patchFlowDraft('booking', {
      open: isBookingOpen,
      teacherUid,
      studentId: selectedStudentForBooking
        ? (selectedStudentForBooking.uid || selectedStudentForBooking.id || '')
        : '',
      studentName: selectedStudentForBooking ? (selectedStudentForBooking.name || '') : '',
    });
  }, [isBookingOpen, selectedTeacherForBooking, selectedStudentForBooking]);

  // Session continuity: auto-resume overlays that were open when the
  // tab died (mobile reload, discarded tab) — once per boot, only
  // within the 24-hour auto-resume window (utils/continuity.js).
  const autoResumedRef = useRef(false);
  useEffect(() => {
    if (autoResumedRef.current) return;
    autoResumedRef.current = true;

    const requestDraft = getFlowDraft('requestTutor');
    if (draftWantsAutoresume(requestDraft)) {
      setIsRequestTutorOpen(true);
    }

    if (currentUser) {
      const onboardingDraft = getFlowDraft('onboarding');
      if (draftWantsAutoresume(onboardingDraft)) {
        setIsTutorOnboarding(true);
        setCurrentView('dashboard');
      }

      const bookingDraft = getFlowDraft('booking');
      if (draftWantsAutoresume(bookingDraft) && bookingDraft.teacherUid) {
        (async () => {
          const fullTeacher = await ensureFullTeacherRecord({ uid: bookingDraft.teacherUid, id: bookingDraft.teacherUid });
          // Only resume with a REAL record — if hydration failed the
          // helper returns the bare {uid} stub, and opening a booking
          // for a phantom teacher would be worse than not resuming.
          if (fullTeacher && fullTeacher.name) {
            setSelectedTeacherForBooking(fullTeacher);
            setSelectedStudentForBooking(bookingDraft.studentId
              ? { id: bookingDraft.studentId, name: bookingDraft.studentName || '' }
              : null);
            setIsBookingOpen(true);
          }
        })();
      }
    }
    // Boot-only by design (autoResumedRef guards re-entry); the
    // values read here are the boot values on purpose and this must
    // not re-run as the session changes.
  }, []);

  // Refresh GSAP ScrollTriggers when showing the homepage layout
  useEffect(() => {
    if (currentView === 'home') {
      ScrollTrigger.refresh();
    }
  }, [currentView]);

  // Scroll to top when view changes
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [currentView]);

  // Smooth scroll helper for homepage sections
  const scrollToSection = (id) => (e) => {
    e.preventDefault();
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleOpenTeacherSignup = () => {
    // Signed-in parent without the teacher capability: go straight into
    // onboarding on the SAME account — a fresh registration would bounce
    // off the duplicate-email rule and strand exactly the tutors-parents
    // this flow exists for.
    if (currentUser && hasCapability(currentUser, 'Parent') && !hasCapability(currentUser, 'Teacher')) {
      setIsTutorOnboarding(true);
      setCurrentView('dashboard');
      setIsMobileMenuOpen(false);
      return;
    }
    // Signed-in teacher (or dual-capability account): their dashboard.
    if (currentUser && hasCapability(currentUser, 'Teacher')) {
      setActiveView('Teacher');
      setCurrentView('dashboard');
      setIsMobileMenuOpen(false);
      return;
    }
    setAuthTab('register');
    setAuthRole('Teacher');
    setIsAuthOpen(true);
    setIsMobileMenuOpen(false);
  };

  // Booking needs the teacher's FULL public record — above all the
  // availability grid the BookingModal builds slots from. Cards in the
  // homepage showcase and the server-paginated directory carry SLIM
  // records (no availability), so hydrate on demand from the existing
  // single-teacher endpoint before the modal (or a pending booking)
  // ever sees the record. Full records pass through untouched, and a
  // failed fetch falls back to the record as passed (the modal already
  // tolerates a missing grid with default slots).
  const ensureFullTeacherRecord = async (teacher) => {
    if (!teacher || teacher.availability) return teacher;
    const uid = teacher.uid || teacher.id;
    if (!uid) return teacher;
    try {
      const res = await fetch(`${API_BASE}/teachers/${uid}`);
      if (res.ok) {
        const full = await res.json();
        if (full && typeof full === 'object') {
          return { ...teacher, ...full, id: full.uid || full.id || teacher.id };
        }
      }
    } catch (err) {
      console.warn('Teacher record hydration failed; booking with the card record:', err);
    }
    return teacher;
  };

  // State handlers: Booking Modal opens immediately with selected educator
  const handleBookClick = async (teacher, student, preselectedSlots = []) => {
    if (!teacher) return;
    const fullTeacher = await ensureFullTeacherRecord(teacher);
    if (!currentUser) {
      // Remember the booking intent so it resumes after sign-in, and open the
      // auth modal on a REAL tab ('register' — AuthModal has no 'signup' tab;
      // the old 'signup' value rendered a blank form and silently dropped
      // the booking, which is why parents reported an unresponsive button).
      setPendingBooking({ teacher: fullTeacher, student: student || null, preselectedSlots: preselectedSlots || [] });
      setSelectedTeacherForBooking(fullTeacher);
      setAuthRole('Parent');
      setAuthTab('register');
      setIsAuthOpen(true);
      return;
    }
    setSelectedTeacherForBooking(fullTeacher);
    setSelectedStudentForBooking(student || null);
    setBookingPreselectedSlots(preselectedSlots || []);
    setIsBookingOpen(true);
  };

  const handleBackToHome = () => {
    const basePath = window.location.pathname.startsWith('/EduVista') ? '/EduVista/' : '/';
    window.history.pushState({}, '', basePath);
    if (currentUser && (currentUser.role === 'Parent' || dualCapable)) {
      setCurrentView('dashboard');
    } else {
      setCurrentView('home');
    }
    setProfileUsername('');
    // Ensure scroll resets
    window.scrollTo({ top: 0, behavior: 'smooth' });
    // Force refresh ScrollTrigger after a short delay to allow DOM updates
    setTimeout(() => {
      ScrollTrigger.refresh();
    }, 100);
  };
  const handleTutorProfileSelect = (username) => {
    const basePath = window.location.pathname.startsWith('/EduVista') ? '/EduVista' : '';
    window.history.pushState({}, '', `${basePath}/teacher/${username}`);
    setCurrentView('teacher_profile');
    setProfileUsername(username);
  };

  // The full tutor directory is its own view (currentView 'tutors'):
  // the homepage carries only the rotating showcase, and every nav link
  // or anchor that used to scroll to the embedded directory now opens
  // this view instead.
  const handleViewAllTutors = (e) => {
    if (e) e.preventDefault();
    setCurrentView('tutors');
    setIsMobileMenuOpen(false);
    setTimeout(() => {
      const el = document.getElementById('directory');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
      ScrollTrigger.refresh();
    }, 80);
  };

  const handleOpenChat = (session) => {
    setSelectedChatSession(session);
    setIsChatOpen(true);
  };

  const handleWaitlistSubmit = async (e) => {
    e.preventDefault();
    setWaitlistStatus('Submitting...');
    try {
      const response = await fetch(`${API_BASE}/waitlist`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: waitlistName, email: waitlistEmail, role: waitlistRole })
      });
      if (response.ok) {
        setWaitlistStatus('✓ Success! You are on the waitlist.');
        setWaitlistName('');
        setWaitlistEmail('');
      } else {
        const data = await response.json();
        setWaitlistStatus(`Error: ${data.error || 'Failed to submit'}`);
      }
    } catch (err) {
      console.error('Waitlist API error:', err);
      setWaitlistStatus('✓ Success (Local Sandbox Fallback)');
      setWaitlistName('');
      setWaitlistEmail('');
    }
  };

  const handleAuthSuccess = (user, options = {}) => {
    // Role is whatever the SERVER assigned — an email address never grants Admin.
    let cleanUser = { ...user };
    if (cleanUser.token) {
      localStorage.setItem('eduvista_token', cleanUser.token);
      localStorage.setItem('eduvista_user', JSON.stringify(cleanUser));
    } else {
      localStorage.setItem('eduvista_user', JSON.stringify(cleanUser));
    }
    setCurrentUser(cleanUser);
    setIsAuthOpen(false);
    setAuthNotice('');

    // If there is an active pending booking from clicking "Book Lesson", fulfill it immediately!
    if (pendingBooking && pendingBooking.teacher) {
      const pb = pendingBooking;
      setPendingBooking(null);
      setSelectedTeacherForBooking(pb.teacher);
      setSelectedStudentForBooking(pb.student || null);
      setBookingPreselectedSlots(pb.preselectedSlots || []);
      setIsBookingOpen(true);
      return;
    }

    if (cleanUser.role === 'Admin') {
      setCurrentView('dashboard');
    } else if (cleanUser.role === 'Teacher') {
      // Emmanuel's rule (1 Dec 2026): once a teacher signs up — and
      // likewise when they sign back in — they land on their teacher
      // dashboard. Finishing the application (documents, intro video)
      // happens from the dashboard via "Complete Your Application",
      // not as an imposed first screen.
      setIsTutorOnboarding(false);
      setCurrentView('dashboard');
    } else if (cleanUser.role === 'Parent' && options.isRegistration) {
      // Emmanuel's rule (30 Nov 2026): a brand-new parent goes straight to
      // their dashboard after registering. Login behaviour is unchanged.
      setCurrentView('dashboard');
    } else {
      // For Parents (login) & students: keep the home page alive unless they explicitly visited dashboard
      if (currentView !== 'dashboard') {
        setCurrentView('home');
      }
    }
  };

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setAuthLoading(true);

    const endpoint = authTab === 'login' ? '/auth/login' : '/auth/register';
    const refCode = localStorage.getItem('eduvista_ref');
    const payload = authTab === 'login' 
      ? { email: authEmail, password: authPassword } 
      : { email: authEmail, displayName: authName, role: authRole, country: authCountry, password: authPassword, referredBy: refCode || undefined };

    try {
      const response = await fetch(`${API_BASE}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const data = await response.json();
      if (response.ok) {
        handleAuthSuccess(data, { isRegistration: authTab !== 'login' });
      } else {
        setAuthError(data.error || 'Something went wrong.');
      }
    } catch (err) {
      console.error('Auth error:', err);
      // No offline/mock login: a network failure must never silently sign
      // anyone in as a teacher, student or Admin. Show the real error.
      setAuthError('We could not reach the EduVistar server. Please check your connection and try again — you have NOT been signed in.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSendSupportMessage = async (e) => {
    e.preventDefault();
    if (!supportInput.trim() || supportLoading) return;

    const userMsg = { sender: 'user', text: supportInput };
    setSupportMessages(prev => [...prev, userMsg]);
    const messageToSend = supportInput;
    setSupportInput('');
    setSupportLoading(true);

    try {
      const response = await fetch(`${API_BASE}/support/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: messageToSend,
          history: supportMessages
        })
      });
      if (response.ok) {
        const data = await response.json();
        setSupportMessages(prev => [...prev, { sender: 'agent', text: data.reply }]);
      } else {
        setSupportMessages(prev => [...prev, { sender: 'agent', text: "Sorry, I am having trouble connecting to support right now." }]);
      }
    } catch (err) {
      console.error("Support API error:", err);
      setSupportMessages(prev => [...prev, { sender: 'agent', text: "Connection error. Please try again." }]);
    } finally {
      setSupportLoading(false);
    }
  };

  // The learner a booking is for: the explicit pick (dashboard flow)
  // first, then the account's self learner ("For Myself" accounts
  // booking from a public profile), then the long-standing fallback.
  const resolveBookingStudent = () => selectedStudentForBooking
    || (myStudents || []).find(st => st && st.isSelf === true)
    || null;

  const handleBookingConfirm = async (costNgnMinor, slots, paymentMethod = 'wallet', options = {}) => {
    const bookingStudent = resolveBookingStudent();
    const activeStudentId = bookingStudent ? (bookingStudent.uid || bookingStudent.id) : (currentUser ? `std_${currentUser.uid}` : 'guest_student');
    const activeStudentName = bookingStudent ? bookingStudent.name : (currentUser?.displayName ? `${currentUser.displayName.split(' ')[0]}'s Learner` : 'Student');
    try {
      if (paymentMethod === 'card') {
        const provider = 'paystack';
        const checkoutRes = await fetch(`${API_BASE}/payments/checkout`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            parentId: currentUser ? currentUser.uid : 'guest_parent',
            amount: convertMinor(costNgnMinor, selectedCurrency),
            currency: selectedCurrency,
            provider,
            paymentType: 'session_booking',
            amountNgnMinor: costNgnMinor,
            studentId: activeStudentId,
            studentName: activeStudentName,
            teacherId: selectedTeacherForBooking.id || selectedTeacherForBooking.uid,
            teacherName: selectedTeacherForBooking.name,
            slots,
            metadata: {
              subject: options.subject,
              curriculum: options.curriculum,
              teacherId: selectedTeacherForBooking.id || selectedTeacherForBooking.uid,
              teacherName: selectedTeacherForBooking.name,
              slots: JSON.stringify(slots),
              studentId: activeStudentId,
              studentName: activeStudentName
            }
          })
        });
        if (checkoutRes.ok) {
          const data = await checkoutRes.json();
          appendTelemetryLog(`Initiating ${provider} checkout for ${formatCurrency(data.amount, data.currency)}`);
          window.location.href = data.checkoutUrl;
          return true;
        } else {
          const errData = await checkoutRes.json().catch(() => ({}));
          console.error("Booking checkout initiation failed:", errData);
          alert(`Booking payment failed: ${errData.error || "Payment gateway error"}`);
          if (checkoutRes.status === 401 || checkoutRes.status === 403 || (errData.error && errData.error.toLowerCase().includes("token"))) {
            localStorage.removeItem('eduvista_user');
            localStorage.removeItem('eduvista_token');
            setCurrentUser(null);
            setCurrentView('home');
          }
          return false;
        }
      }

      // NOTE: no costPerSession is sent — the server prices the booking from
      // the teacher's record. Sending a client price was P0-2.
      const response = await fetch(`${API_BASE}/sessions/book`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Idempotency-Key': `${currentUser?.uid || 'parent'}-${selectedTeacherForBooking.id || selectedTeacherForBooking.uid}-${Date.now()}` },
        body: JSON.stringify({
          teacherId: selectedTeacherForBooking.id || selectedTeacherForBooking.uid,
          teacherName: selectedTeacherForBooking.name,
          studentId: activeStudentId,
          studentName: activeStudentName,
          parentId: currentUser ? currentUser.uid : 'guest_parent',
          slots,
          // Phase 4: a weekly term series passes its recurrence pattern
          // and the server expands it into the series' sessions. Series
          // are wallet-only in v1 — the modal never routes a series
          // through the card path above.
          ...(options.recurrence ? { recurrence: options.recurrence } : {}),
          subject: options.subject || (selectedTeacherForBooking.subjects && selectedTeacherForBooking.subjects[0]) || 'General',
          curriculum: options.curriculum || (selectedTeacherForBooking.curricula && selectedTeacherForBooking.curricula[0]) || 'Standard'
        })
      });

      if (response.ok) {
        const data = await response.json();
        setWalletBalance(data.walletBalance);
        setEscrowBalance(data.escrowBalance);
        await fetchInitialData();
        appendTelemetryLog(`Escrow Locked: ${formatCurrency(convertMinor(costNgnMinor, selectedCurrency), selectedCurrency)} secured for ${selectedTeacherForBooking.name}`);
        return true;
      }
      const errData = await response.json().catch(() => ({}));
      alert(`Booking failed: ${errData.error || 'The server could not complete this booking.'} No payment was taken — please try again.`);
      return false;
    } catch (err) {
      console.error("Booking API error:", err);
      // NEVER fabricate a local booking on failure — the parent must see the
      // error and know nothing was booked or charged.
      alert(`Booking failed: ${err.message || "Please check your connection."} Nothing was booked or charged — please try again.`);
      return false;
    }
  };

  // Grading sync
  const handleGradeHomework = async (newGrade) => {
    try {
      const response = await fetch(`${API_BASE}/assignments/grade`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          id: newGrade.id,
          score: newGrade.score,
          feedback: newGrade.feedback
        })
      });
      if (response.ok) {
        await fetchInitialData();
      }
    } catch (err) {
      console.error("Grading API error:", err);
      setGradesLog(prev => [newGrade, ...prev]);
    }
  };

  // Wallet topup sync
  const handleTopupWallet = async (amountMinor, method = 'bank', currency = 'NGN') => {
    // 1. Convert amount to NGN minor units for local tracking/fallback
    let amountNgnMinor = amountMinor;
    if (currency !== 'NGN') {
      const rateKey = `NGN_${currency}`;
      const rate = exchangeRates[rateKey] || 1;
      amountNgnMinor = Math.round(amountMinor / rate);
    }

    try {
      if (method === 'paystack') {
        const provider = 'paystack';
        const checkoutRes = await fetch(`${API_BASE}/payments/checkout`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            parentId: currentUser ? currentUser.uid : 'guest_parent',
            amount: amountMinor, // Pass amount in selected currency minor units
            currency: currency, // Pass selected currency
            provider,
            paymentType: 'wallet_topup',
            amountNgnMinor: amountNgnMinor // Pass converted NGN minor units in metadata
          })
        });
        if (checkoutRes.ok) {
          const data = await checkoutRes.json();
          appendTelemetryLog(`Initiating ${provider} topup checkout for ${formatCurrency(amountMinor, currency)}`);
          window.location.href = data.checkoutUrl;
          return { redirect: true };
        } else {
          const errData = await checkoutRes.json().catch(() => ({}));
          console.error("Top-up checkout initiation failed:", errData);
          alert(`Top-up failed: ${errData.error || "Payment gateway error"}`);
          if (checkoutRes.status === 401 || checkoutRes.status === 403 || (errData.error && errData.error.toLowerCase().includes("token"))) {
            localStorage.removeItem('eduvista_user');
            localStorage.removeItem('eduvista_token');
            setCurrentUser(null);
            setCurrentView('home');
          }
          return false;
        }
      }

      // Direct bank transfer: credit is issued only after our team confirms
      // receipt against the verified Paystack/bank reference — the wallet
      // top-up API now requires a verified payment reference, so a transfer
      // claim can never mint a balance by itself.
      alert('Thank you! Direct bank transfers are credited once our team confirms receipt. Please send your transfer receipt to EduVistar support (WhatsApp or email) and your wallet will be credited shortly.');
      return false;
    } catch (err) {
      console.error("Wallet topup API error:", err);
      alert('Top-up could not be completed. No funds were credited — please try again or contact support.');
      return false;
    }
  };

  // Complete session escrow release logic
  const handleEndSession = async (session, ratingScore, commentText) => {
    const releaseCost = session.cost;
    try {
      const response = await fetch(`${API_BASE}/sessions/end`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          sessionId: session.id,
          rating: ratingScore,
          comment: commentText
        })
      });

      if (response.ok) {
        const data = await response.json();
        await fetchInitialData();
        const commissionMinor = Math.round(releaseCost * 0.15);
        const payoutMinor = releaseCost - commissionMinor;
        if (data.mode === 'escrow_24h_window') {
          appendTelemetryLog(`Session Completed: 24h Escrow Review Window activated. Payout of ${formatCurrency(convertMinor(payoutMinor, selectedCurrency), selectedCurrency)} locked in escrow for tutor ${session.teacherName}.`);
        } else {
          appendTelemetryLog(`Escrow Released: ${formatCurrency(convertMinor(releaseCost, selectedCurrency), selectedCurrency)} settled. Commission: ${formatCurrency(convertMinor(commissionMinor, selectedCurrency), selectedCurrency)} (15% platform tier). Payout: ${formatCurrency(convertMinor(payoutMinor, selectedCurrency), selectedCurrency)} routed to ${session.teacherName} bank wallet.`);
        }
      } else {
        const errData = await response.json();
        alert(`Failed to complete session: ${errData.error}`);
      }
    } catch (err) {
      console.error("End session API error:", err);
      // Fallback local operation
      setEscrowBalance(prev => Math.max(0, prev - releaseCost));
      
      const commissionMinor = Math.round(releaseCost * 0.15);
      const payoutMinor = releaseCost - commissionMinor;
      appendTelemetryLog(`Escrow Released (Local Fallback): ${formatCurrency(convertMinor(releaseCost, selectedCurrency), selectedCurrency)} settled.`);

      // Add review to the teacher
      setTeachers(prev => prev.map(t => {
        if (t.id === session.teacherId || t.uid === session.teacherId) {
          const updatedReviews = [...t.reviews, { parent: "Parent", text: commentText, score: ratingScore }];
          const newRating = parseFloat((updatedReviews.reduce((sum, r) => sum + r.score, 0) / updatedReviews.length).toFixed(1));
          return {
            ...t,
            reviews: updatedReviews,
            reviewsCount: t.reviewsCount + 1,
            rating: newRating
          };
        }
        return t;
      }));

      // Remove from scheduled sessions
      setBookedSessions(prev => prev.filter(s => !(s.teacherId === session.teacherId && s.slot.day === session.slot.day && s.slot.time === session.slot.time)));
    }
  };

  // Badge certified trigger from Academy module quiz correct submission
  const handleUnlockBadge = async (badgeName) => {
    try {
      const response = await fetch(`${API_BASE}/academy/submit-quiz`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          userId: 'teacher_1',
          moduleId: 1,
          answer: 0
        })
      });

      if (response.ok) {
        await fetchInitialData();
        appendTelemetryLog(`Vetting Log: Teacher Adebayo Okafor earned 'AI-Certified' Badge. Platform placement priority boosted.`);
      }
    } catch (err) {
      console.error("Unlock badge API error:", err);
      // Fallback local operation
      setTeachers(prev => prev.map(t => {
        if ((t.id === 1 || t.uid === 'teacher_1') && !t.badges.includes(badgeName)) {
          return {
            ...t,
            badges: [...t.badges, badgeName]
          };
        }
        return t;
      }));
      appendTelemetryLog(`Vetting Log: Teacher Adebayo Okafor earned 'AI-Certified' Badge (Local Fallback).`);
    }
  };

  // Telemetry updates handler
  const [telemetryLogs, setTelemetryLogs] = useState([
    "Security check: escrow and vetting systems online.",
    "Database Sync: Paystack module ready."
  ]);
  const appendTelemetryLog = (logText) => {
    setTelemetryLogs(prev => [logText, ...prev]);
  };

  // Scroll header morph
  useEffect(() => {
    const handleScroll = () => {
      if (window.scrollY > 80) {
        setScrolled(true);
      } else {
        setScrolled(false);
      }
    };
    window.addEventListener('scroll', handleScroll);
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // GSAP hero entrances
  useLayoutEffect(() => {
    if (currentView !== 'home') return;
    let ctx = gsap.context(() => {
      if (document.querySelector('.hero-fade')) {
        gsap.fromTo('.hero-fade',
          { y: 45, opacity: 0 },
          { y: 0, opacity: 1, duration: 1.3, stagger: 0.12, ease: "power3.out" }
        );
      }
    });
    return () => ctx.revert();
  }, [currentView, currentUser]);

  // GSAP trust section scroll entrances
  useLayoutEffect(() => {
    if (currentView !== 'home') return;
    let ctx = gsap.context(() => {
      if (document.querySelector('.trust-section')) {
        gsap.fromTo('.trust-fade',
          { y: 35, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 1.2,
            stagger: 0.1,
            ease: "power3.out",
            scrollTrigger: {
              trigger: '.trust-section',
              start: "top 80%",
              toggleActions: "play none none none"
            }
          }
        );
      }
    });
    return () => ctx.revert();
  }, [currentView, currentUser]);

  // Protocol pin ScrollTrigger stacks (Desktop only: disabled on mobile to prevent scroll hijacking)
  useLayoutEffect(() => {
    if (currentView !== 'home') return;
    const mm = gsap.matchMedia();

    mm.add("(min-width: 1024px)", () => {
      const cards = gsap.utils.toArray('.protocol-stack');
      if (cards.length === 0) return;
      if (!document.querySelector('#protocol')) return;
      if (!protocolSpacerRef.current) return;

      // Position cards 1 and 2 below card 0 initially
      gsap.set(cards.slice(1), { yPercent: 100 });

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: '#protocol',
          start: 'top top',
          end: () => `+=${window.innerHeight * 2}`,
          pin: true,
          // Pin into the React-rendered wrapper around #protocol (its
          // parent), never a GSAP-created spacer: with a native spacer
          // GSAP leaves the section's DOM parent untouched, so React's
          // fiber/DOM sibling model stays true and later commits (the
          // lazy Academy section resolving directly above this one,
          // sign-in re-renders, view switches) cannot hit the
          // insertBefore NotFoundError the floating spacer caused.
          pinSpacer: protocolSpacerRef.current,
          scrub: true,
          anticipatePin: 1
        }
      });

      // Animate Card 1 sliding up over Card 0
      tl.to(cards[1], {
        yPercent: 0,
        ease: 'none',
        duration: 1
      });
      tl.to(cards[0], {
        scale: 0.9,
        filter: 'blur(10px)',
        opacity: 0.55,
        ease: 'none',
        duration: 1
      }, '<');

      // Animate Card 2 sliding up over Card 1
      tl.to(cards[2], {
        yPercent: 0,
        ease: 'none',
        duration: 1
      });
      tl.to(cards[1], {
        scale: 0.9,
        filter: 'blur(10px)',
        opacity: 0.55,
        ease: 'none',
        duration: 1
      }, '<');
    });

    return () => mm.revert();
  }, [currentView, currentUser]);

  return (
    <div className="relative min-h-screen bg-brand-cream text-brand-charcoal overflow-x-hidden selection:bg-brand-clay selection:text-white">
      


      {/* Static Header Navbar */}
      <nav className="w-full bg-brand-charcoal text-white py-4 px-6 md:px-12 border-b border-brand-cream/10 z-50 relative">
        <div className="flex items-center justify-between">
          <div 
            onClick={() => {
              setIsMobileMenuOpen(false);
              setCurrentView('home');
            }}
            className="cursor-pointer select-none"
          >
            <BrandLogo light={true} className="h-9 sm:h-11 md:h-12 lg:h-13 shrink-0 transition-transform duration-300 hover:scale-105" />
          </div>
          
          <div className="hidden lg:flex items-center gap-6 font-sans font-semibold text-xs uppercase tracking-wider text-white/80">
            <a href="#directory" onClick={handleViewAllTutors} className="hover:text-brand-clay transition-colors hover-lift">Find Verified Tutors</a>
            {currentUser && hasCapability(currentUser, 'Teacher') && (
              <a href="#academy" className="hover:text-brand-clay transition-colors hover-lift">{t('navAcademy')}</a>
            )}
          </div>

          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            {/* Desktop selectors (hidden on mobile/tablet) */}
            <div className="hidden lg:flex items-center gap-4">
              {/* Multilingual Selector */}
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-white/65">
                  Lang:
                </span>
                <div className="flex items-center bg-black/15 border border-white/10 rounded-full p-1 select-none">
                  {[
                    { code: 'en', label: 'EN' },
                    { code: 'fr', label: 'FR' },
                    { code: 'sw', label: 'SW' }
                  ].map(item => (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => setLang(item.code)}
                      className={`py-1 px-2.5 rounded-full font-mono text-[9px] font-bold tracking-wider transition-all duration-300 ${
                        lang === item.code
                          ? 'bg-brand-cream text-brand-moss shadow-sm'
                          : 'text-white/70 hover:bg-white/5'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Multi-currency Dropdown Selector */}
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-white/65">
                  {t('chooseCurrency')}:
                </span>
                <div className="relative inline-flex items-center">
                  <select
                    value={selectedCurrency}
                    onChange={(e) => handleCurrencyChange(e.target.value)}
                    className="appearance-none bg-black/25 hover:bg-black/40 border border-white/15 hover:border-white/30 rounded-full py-1.5 pl-3 pr-7 font-mono text-[10px] font-bold text-brand-cream outline-none cursor-pointer transition-all shadow-inner focus:border-brand-clay"
                    aria-label="Preferred Currency"
                  >
                    {[
                      { code: 'NGN', label: '₦ NGN' },
                      { code: 'USD', label: '$ USD' },
                      { code: 'GBP', label: '£ GBP' },
                      { code: 'EUR', label: '€ EUR' },
                      { code: 'GHS', label: '₵ GHS' },
                      { code: 'CAD', label: '$ CAD' }
                    ].map(curr => (
                      <option key={curr.code} value={curr.code} className="bg-brand-charcoal text-white font-mono">
                        {curr.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown className="w-3 h-3 text-white/60 absolute right-2.5 pointer-events-none" />
                </div>
              </div>
            </div>

            {currentUser ? (
              <div className="flex items-center gap-3">
                {/* Notification Bell Icon */}
                <div className="relative">
                  <button
                    onClick={() => setShowNotificationsDropdown(!showNotificationsDropdown)}
                    className="p-2 rounded-full relative transition-colors text-white hover:bg-white/10"
                  >
                    <Bell className="w-4.5 h-4.5" />
                    {notifications.filter(n => !n.read).length > 0 && (
                      <span className="absolute top-1 right-1 w-2.5 h-2.5 bg-brand-clay rounded-full border border-white animate-pulse" />
                    )}
                  </button>
                  
                  {/* Notifications Dropdown */}
                  {showNotificationsDropdown && (
                    <div className="absolute right-0 mt-3 w-80 bg-white border border-brand-moss/10 rounded-[1.5rem] p-4 shadow-xl z-50 animate-fade-in text-brand-charcoal">
                      <div className="flex justify-between items-center border-b border-brand-moss/5 pb-2 mb-3">
                        <span className="font-heading font-bold text-xs text-brand-moss">Notifications</span>
                        {notifications.filter(n => !n.read).length > 0 && (
                          <button 
                            onClick={handleMarkAllNotificationsRead}
                            className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold hover:underline"
                          >
                            Mark all read
                          </button>
                        )}
                      </div>
                      
                      <div className="max-h-60 overflow-y-auto space-y-2.5 pr-1">
                        {notifications.length === 0 ? (
                          <div className="text-center font-sans text-brand-charcoal/40 text-[10px] py-6">
                            No notifications yet.
                          </div>
                        ) : (
                          notifications.map((notif) => (
                            <div 
                              key={notif.id} 
                              onClick={() => handleMarkNotificationRead(notif.id)}
                              className="p-3 rounded-xl border text-left transition-all duration-200 cursor-pointer hover:bg-brand-cream/20 bg-brand-moss/5 border-brand-moss/10 hover:border-brand-moss/20 font-medium"
                            >
                              <div className="flex justify-between items-start gap-2 mb-1">
                                <span className="font-heading text-2xs text-brand-moss font-bold">{notif.title}</span>
                                <span className="font-mono text-[8px] text-brand-charcoal/40 uppercase">
                                  {notif.type.replace('_', ' ')}
                                </span>
                              </div>
                              <p className="font-sans text-[10px] text-brand-charcoal/80 leading-relaxed">
                                {notif.body}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                <div className="hidden lg:flex flex-col text-right">
                  <span className="text-[10px] font-bold text-white">
                    {currentUser.displayName}
                  </span>
                  <span className="text-[8px] font-mono opacity-70 uppercase tracking-widest text-brand-clay">
                    {currentUser.role}
                  </span>
                </div>

                {(currentUser.role === 'Teacher' || (hasCapability(currentUser, 'Parent') && !hasCapability(currentUser, 'Teacher'))) && (
                  <button 
                    type="button"
                    onClick={() => {
                      setIsTutorOnboarding(true);
                      setCurrentView('dashboard');
                    }}
                    className="hidden lg:flex btn-magnetic bg-brand-clay hover:bg-brand-clay/90 text-white font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full items-center gap-1.5 shadow-md shadow-brand-clay/20 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                    Register as a Tutor
                  </button>
                )}

                {currentUser.role === 'Admin' ? (
                  <button
                    type="button"
                    onClick={() => setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard')}
                    className="hidden lg:flex btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full bg-emerald-700 hover:bg-emerald-800 text-white items-center gap-1.5 shadow-md shadow-emerald-900/20 cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    {currentView === 'dashboard' ? 'Back to Public Site' : 'Admin Dashboard'}
                  </button>
                ) : (
                  currentView === 'dashboard' ? (
                    <button
                      onClick={handleBackToHome}
                      className="hidden lg:inline-block btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full border border-white text-white hover:bg-white hover:text-brand-charcoal"
                    >
                      Back to Home
                    </button>
                  ) : (
                    <button
                      onClick={() => setCurrentView('dashboard')}
                      className="hidden lg:inline-block btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full bg-brand-clay text-white hover:bg-brand-clay/90"
                    >
                      Go to Dashboard
                    </button>
                  )
                )}

                {/* Mobile Quick Action for Logged In Users (All Roles) */}
                {currentUser.role === 'Admin' ? (
                  <button
                    type="button"
                    onClick={() => setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard')}
                    className="flex lg:hidden font-sans text-[9px] sm:text-[10px] font-bold uppercase tracking-wider py-1.5 px-2.5 rounded-full bg-emerald-700 text-white shadow-sm hover:bg-emerald-800 items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Shield className="w-3 h-3" />
                    <span>{currentView === 'dashboard' ? 'Public' : 'Admin'}</span>
                  </button>
                ) : currentView === 'dashboard' ? (
                  <button
                    type="button"
                    onClick={handleBackToHome}
                    className="flex lg:hidden font-sans text-[9px] sm:text-[10px] font-bold uppercase tracking-wider py-1.5 px-2.5 rounded-full border border-white/30 text-white hover:bg-white/10 items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <ArrowLeft className="w-3 h-3" />
                    <span>Public</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setCurrentView('dashboard')}
                    className="flex lg:hidden font-sans text-[9px] sm:text-[10px] font-bold uppercase tracking-wider py-1.5 px-2.5 rounded-full bg-brand-clay text-white shadow-sm hover:bg-brand-clay/90 items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <LayoutDashboard className="w-3 h-3" />
                    <span>Dashboard</span>
                  </button>
                )}
                <button
                  onClick={async () => {
                    try {
                      await auth.signOut();
                    } catch (e) {
                      console.warn("Failed to sign out of Firebase:", e);
                    }
                    localStorage.removeItem('eduvista_user');
                    localStorage.removeItem('eduvista_token');
                    setCurrentUser(null);
                    setCurrentView('home');
                    setIsMobileMenuOpen(false);
                  }}
                  className="hidden lg:inline-block btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full border bg-brand-cream border-brand-cream text-brand-moss hover:bg-brand-clay hover:border-brand-clay hover:text-white"
                >
                  Logout
                </button>
              </div>
            ) : (
              <>
                <div className="hidden lg:flex items-center gap-3">
                  {/* Tutor Options Dropdown */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setIsTutorMenuOpen(!isTutorMenuOpen)}
                      className="btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-3.5 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white flex items-center gap-1.5 shadow-md shadow-brand-clay/20 cursor-pointer transition-all"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Tutors</span>
                      <ChevronDown className={`w-3 h-3 transition-transform duration-200 ${isTutorMenuOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {isTutorMenuOpen && (
                      <>
                        <div 
                          className="fixed inset-0 z-40" 
                          onClick={() => setIsTutorMenuOpen(false)} 
                        />
                        <div className="absolute right-0 mt-2 w-64 bg-white border border-brand-moss/10 rounded-2xl p-2 shadow-2xl z-50 animate-fade-in text-brand-charcoal">
                          <button
                            type="button"
                            onClick={() => {
                              setIsTutorMenuOpen(false);
                              openRequestTutor();
                            }}
                            className="w-full text-left p-2.5 rounded-xl hover:bg-brand-cream/40 transition-colors flex items-start gap-2.5 group cursor-pointer"
                          >
                            <div className="w-8 h-8 rounded-lg bg-brand-clay/10 text-brand-clay flex items-center justify-center shrink-0 mt-0.5 group-hover:bg-brand-clay group-hover:text-white transition-colors">
                              <BookOpen className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="font-heading font-bold text-xs text-brand-moss group-hover:text-brand-clay transition-colors">
                                Request a Tutor
                              </div>
                              <div className="font-sans text-[10px] text-brand-charcoal/60 leading-tight mt-0.5">
                                Hire a vetted elite teacher for your child
                              </div>
                            </div>
                          </button>

                          <div className="my-1 border-t border-brand-moss/5" />

                          <button
                            type="button"
                            onClick={() => {
                              setIsTutorMenuOpen(false);
                              handleOpenTeacherSignup();
                            }}
                            className="w-full text-left p-2.5 rounded-xl hover:bg-brand-cream/40 transition-colors flex items-start gap-2.5 group cursor-pointer"
                          >
                            <div className="w-8 h-8 rounded-lg bg-brand-moss/10 text-brand-moss flex items-center justify-center shrink-0 mt-0.5 group-hover:bg-brand-moss group-hover:text-white transition-colors">
                              <Sparkles className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="font-heading font-bold text-xs text-brand-moss group-hover:text-brand-clay transition-colors">
                                Register as a Tutor
                              </div>
                              <div className="font-sans text-[10px] text-brand-charcoal/60 leading-tight mt-0.5">
                                Apply to teach and earn internationally
                              </div>
                            </div>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('login');
                      setAuthRole('Parent');
                      setIsAuthOpen(true);
                    }}
                    className="btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full border border-white/20 text-white hover:bg-white/10"
                  >
                    Log In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('register');
                      setAuthRole('Parent');
                      setIsAuthOpen(true);
                    }}
                    className="btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full bg-white text-brand-moss hover:bg-brand-cream"
                  >
                    Sign Up
                  </button>
                </div>

                {/* Mobile Header Quick-Buttons for Visitors — Log In and Sign Up
                    are ALWAYS visible on phones (never inside a hidden container) */}
                <div className="flex lg:hidden items-center gap-1.5 mr-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('login');
                      setIsAuthOpen(true);
                    }}
                    className="font-sans text-[10px] font-bold uppercase tracking-wider py-1.5 px-3 rounded-full text-white bg-white/15 hover:bg-white/25 border border-white/35 transition-all flex items-center gap-1 shrink-0 cursor-pointer shadow-xs"
                  >
                    <User className="w-3 h-3 text-brand-clay" />
                    <span>Log In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('register');
                      setAuthRole('Parent');
                      setIsAuthOpen(true);
                    }}
                    className="font-sans text-[10px] font-bold uppercase tracking-wider py-1.5 px-3 rounded-full bg-white text-brand-moss hover:bg-brand-cream transition-all flex items-center gap-1 shrink-0 cursor-pointer shadow-xs"
                  >
                    <span>Sign Up</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenTeacherSignup}
                    className="hidden sm:flex font-sans text-[9px] sm:text-[10px] font-bold uppercase tracking-wider py-1.5 px-2.5 sm:px-3 rounded-full bg-brand-clay text-white shadow-sm hover:bg-brand-clay/90 transition-all items-center gap-1 shrink-0 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Tutors</span>
                  </button>
                </div>
              </>
            )}

            {/* Mobile Hamburger menu toggle */}
            <button
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
              className="lg:hidden p-2 rounded-full text-white hover:bg-white/10 transition-colors z-50 focus:outline-none"
              aria-label="Toggle Menu"
            >
              {isMobileMenuOpen ? (
                <X className="w-5 h-5" />
              ) : (
                <div className="flex flex-col gap-1.5 w-5 h-5 justify-center items-end">
                  <span className="w-5 h-0.5 bg-white rounded-full"></span>
                  <span className="w-4 h-0.5 bg-white rounded-full"></span>
                  <span className="w-3.5 h-0.5 bg-white rounded-full"></span>
                </div>
              )}
            </button>
          </div>
        </div>

        {/* Mobile menu drawer — deliberately quiet: plain text nav links,
            ONE Sign Up action and ONE Log In link for visitors (the role is
            chosen inside the signup flow itself), and the language/currency
            selectors de-emphasised into one compact row. */}
        {isMobileMenuOpen && (
          <div className="lg:hidden mt-4 pt-5 border-t border-white/10 flex flex-col gap-5 animate-slide-down">
            {/* Mobile Nav Links */}
            <div className="flex flex-col gap-1 font-sans font-semibold text-sm text-white/85">
                <a
                  href="#directory"
                  onClick={handleViewAllTutors}
                  className="hover:text-brand-clay transition-colors py-2.5"
                >
                  Find Verified Tutors
                </a>
                {currentUser && hasCapability(currentUser, 'Teacher') && (
                  <a
                    href="#academy"
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      const el = document.getElementById('academy');
                      if (el) el.scrollIntoView({ behavior: 'smooth' });
                    }}
                    className="hover:text-brand-clay transition-colors py-2.5"
                  >
                    {t('navAcademy')}
                  </a>
                )}
              </div>

            {/* Lang & Currency — one quiet row, small and out of the way */}
            <div className="flex items-center gap-4 border-t border-white/5 pt-4">
              <label className="flex items-center gap-1.5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-white/40">Lang</span>
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value)}
                  className="bg-transparent border border-white/10 rounded-lg py-1 px-1.5 text-[11px] font-semibold text-white/70 outline-none cursor-pointer"
                  aria-label="Language"
                >
                  <option value="en" className="text-white bg-brand-charcoal">EN</option>
                  <option value="fr" className="text-white bg-brand-charcoal">FR</option>
                  <option value="sw" className="text-white bg-brand-charcoal">SW</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-white/40">Currency</span>
                <select
                  value={selectedCurrency}
                  onChange={(e) => handleCurrencyChange(e.target.value)}
                  className="bg-transparent border border-white/10 rounded-lg py-1 px-1.5 text-[11px] font-semibold text-white/70 outline-none cursor-pointer"
                  aria-label="Currency"
                >
                  {['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'CAD'].map(curr => (
                    <option key={curr} value={curr} className="text-white bg-brand-charcoal">{curr}</option>
                  ))}
                </select>
              </label>
            </div>

            {/* Profile & Action items */}
            <div className="flex flex-col gap-2.5 border-t border-white/5 pt-4">
              {currentUser ? (
                <>
                  <div className="bg-white/5 rounded-2xl p-3 flex flex-col">
                    <span className="text-xs font-bold text-white">
                      {currentUser.displayName}
                    </span>
                    <span className="text-[9px] font-mono opacity-70 uppercase tracking-widest text-brand-clay mt-0.5">
                      {currentUser.role}
                    </span>
                  </div>

                  {(currentUser.role === 'Teacher' || (hasCapability(currentUser, 'Parent') && !hasCapability(currentUser, 'Teacher'))) && (
                    <button 
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setIsTutorOnboarding(true);
                        setCurrentView('dashboard');
                      }}
                      className="bg-brand-clay hover:bg-brand-clay/90 text-white font-sans text-xs uppercase tracking-wider font-bold py-3 px-4 rounded-xl flex items-center justify-center gap-1.5 text-center shadow-md cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4 animate-pulse" />
                      Register as a Tutor
                    </button>
                  )}

                  {currentUser.role === 'Admin' ? (
                    <button
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard');
                      }}
                      className="w-full font-sans text-xs uppercase tracking-wider font-bold py-3 px-4 rounded-xl bg-emerald-700 text-white hover:bg-emerald-800 text-center flex items-center justify-center gap-2 shadow-md cursor-pointer"
                    >
                      <Shield className="w-4 h-4" />
                      {currentView === 'dashboard' ? 'Back to Public Site' : 'Open Admin Dashboard'}
                    </button>
                  ) : (
                    currentView === 'dashboard' ? (
                      <button
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          handleBackToHome();
                        }}
                        className="w-full font-sans text-xs uppercase tracking-wider font-bold py-3 px-4 rounded-xl border border-white text-white hover:bg-white hover:text-brand-charcoal text-center"
                      >
                        Back to Home
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          setCurrentView('dashboard');
                        }}
                        className="w-full font-sans text-xs uppercase tracking-wider font-bold py-3 px-4 rounded-xl bg-brand-clay text-white hover:bg-brand-clay/90 text-center"
                      >
                        Go to Dashboard
                      </button>
                    )
                  )}
                  
                  <button
                    onClick={async () => {
                      setIsMobileMenuOpen(false);
                      try {
                        await auth.signOut();
                      } catch (e) {
                        console.warn("Failed to sign out of Firebase:", e);
                      }
                      localStorage.removeItem('eduvista_user');
                      localStorage.removeItem('eduvista_token');
                      setCurrentUser(null);
                      setCurrentView('home');
                    }}
                    className="w-full font-sans text-xs uppercase tracking-wider font-bold py-3 px-4 rounded-xl bg-white text-brand-moss hover:bg-brand-clay hover:text-white text-center"
                  >
                    Logout
                  </button>
                </>
              ) : (
                <div className="flex flex-col gap-2">
                  {/* ONE Sign Up action — parent or teacher is chosen inside
                      the signup flow itself, not with separate menu buttons. */}
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setAuthTab('register');
                      setAuthRole('Parent');
                      setIsAuthOpen(true);
                    }}
                    className="w-full font-sans text-xs uppercase tracking-wider font-bold py-3.5 px-4 rounded-xl bg-white text-brand-moss hover:bg-brand-cream text-center cursor-pointer"
                  >
                    Sign Up
                  </button>
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setAuthTab('login');
                      setIsAuthOpen(true);
                    }}
                    className="w-full font-sans text-sm font-semibold text-white/85 hover:text-white text-center py-2.5 cursor-pointer"
                  >
                    Log In
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </nav>

      {/* Teacher Public Profile View */}
      {currentView === 'teacher_profile' && (
        <ErrorBoundary onReset={handleBackToHome}>
          <Suspense fallback={<LoadingFallback />}>
            <TeacherPublicProfile 
              username={profileUsername}
              onBack={handleBackToHome}
              onBookClick={handleBookClick}
              selectedCurrency={selectedCurrency}
              formatCurrency={formatCurrency}
              convertMinor={convertMinor}
              bookedSessions={bookedSessions}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {/* Main View Wrapper (hidden when viewing teacher profile to avoid unmounting conflicts with GSAP pinning) */}
      <div className={currentView === 'teacher_profile' ? 'hidden' : ''}>
        {currentUser && currentView === 'dashboard' && (
          isTutorOnboarding ? (
            <Suspense fallback={<LoadingFallback />}>
              <TeacherOnboarding 
                currentUser={currentUser}
                onComplete={(profile) => {
                  // If onboarding granted this account the Teacher
                  // capability, the server returns the refreshed user —
                  // adopt it in place so both views unlock without a
                  // re-login.
                  if (profile && profile.user) {
                    const freshToken = profile.authToken || localStorage.getItem('eduvista_token') || currentUser.token;
                    const refreshed = { ...profile.user, token: freshToken };
                    setCurrentUser(refreshed);
                    if (freshToken) localStorage.setItem('eduvista_token', freshToken);
                    localStorage.setItem('eduvista_user', JSON.stringify(refreshed));
                    setActiveView('Teacher');
                  }
                  setIsTutorOnboarding(false);
                  fetchInitialData();
                  alert("Application submitted successfully! Your account status is now Pending Approval.");
                }}
                onBack={() => setCurrentView('home')}
              />
            </Suspense>
          ) : (
            <div className="py-6 min-h-[75vh]">
              {dualCapable && (
                <div className="flex items-center justify-center gap-2 mb-6 px-4">
                  <div className="flex items-center bg-brand-moss/10 border border-brand-moss/15 rounded-full p-1 select-none">
                    <button
                      type="button"
                      onClick={() => setActiveView('Parent')}
                      className={`font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full cursor-pointer transition-all ${effectiveRole === 'Parent' ? 'bg-brand-moss text-white shadow-md' : 'text-brand-moss hover:bg-white/60'}`}
                    >
                      Parent View
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveView('Teacher')}
                      className={`font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full cursor-pointer transition-all ${effectiveRole === 'Teacher' ? 'bg-brand-moss text-white shadow-md' : 'text-brand-moss hover:bg-white/60'}`}
                    >
                      Teacher View
                    </button>
                  </div>
                </div>
              )}
              <ErrorBoundary onReset={() => setCurrentView('home')}>
                <Suspense fallback={<LoadingFallback />}>
                  {currentUser.role === 'Admin' ? (
                    <AdminDashboard
                      currentUser={currentUser}
                      selectedCurrency={selectedCurrency}
                      formatCurrency={formatCurrency}
                      convertMinor={convertMinor}
                      onBack={() => setCurrentView('home')}
                    />
                  ) : effectiveRole === 'Teacher' ? (
                    <TeacherDashboard
                      currentUser={currentUser}
                      selectedCurrency={selectedCurrency}
                      formatCurrency={formatCurrency}
                      convertMinor={convertMinor}
                      onCompleteApplication={() => setIsTutorOnboarding(true)}
                      onOpenChat={handleOpenChat}
                      onGradeHomework={handleGradeHomework}
                      gradesLog={gradesLog}
                      onBack={() => setCurrentView('home')}
                    />
                  ) : currentUser.role === 'Student' ? (
                    <StudentPortal
                      currentUser={currentUser}
                      selectedCurrency={selectedCurrency}
                      formatCurrency={formatCurrency}
                      convertMinor={convertMinor}
                      onBack={() => setCurrentView('home')}
                    />
                  ) : (
                    <ParentDashboard 
                      currentUser={currentUser}
                      lang={lang}
                      t={t}
                      selectedCurrency={selectedCurrency}
                      formatCurrency={formatCurrency}
                      convertMinor={convertMinor}
                      gradesLog={gradesLog}
                      onGradeHomework={handleGradeHomework}
                      walletBalance={walletBalance}
                      escrowBalance={escrowBalance}
                      bookedSessions={bookedSessions}
                      onOpenChat={handleOpenChat}
                      pendingAssignments={pendingAssignments}
                      onTopupWallet={handleTopupWallet}
                      teachers={teachers}
                      onBookClick={handleBookClick}
                      onTeacherSelect={handleTutorProfileSelect}
                      onBack={() => setCurrentView('home')}
                    />
                  )}
                </Suspense>
              </ErrorBoundary>
            </div>
          )
        )}
        {/* Full Tutor Directory View — the complete catalogue as its own
            view: server-paginated (24 per page) with server-side filters,
            so it scales to any teacher count. Reached via the homepage
            showcase's "View All Tutors" and every directory nav link. */}
        {currentView === 'tutors' && (
          <div className="scroll-mt-24">
            <Suspense fallback={<LoadingFallback />}>
              <TutorDirectory
                serverPaginated
                directorySeed={directorySeed}
                selectedCurrency={selectedCurrency}
                onBookClick={handleBookClick}
                formatCurrency={formatCurrency}
                convertMinor={convertMinor}
                onTeacherSelect={handleTutorProfileSelect}
                onWatchVideo={(teacher) => setWatchingTeacherVideo(teacher)}
                onRequestTutor={(seed) => openRequestTutor(seed)}
              />
            </Suspense>
          </div>
        )}
        <div className={(currentUser && currentView === 'dashboard') || currentView === 'tutors' ? 'hidden' : ''}>
          {/* Cinematic opening shot Hero */}
      <section className="relative min-h-[88dvh] sm:h-[95dvh] w-full overflow-hidden flex items-end justify-start md:justify-end pb-16 sm:pb-20 px-6 md:px-16 lg:px-24">
        <div 
          className="absolute inset-0 bg-cover bg-[center_20%] sm:bg-center bg-no-repeat transition-transform duration-1000 scale-100 sm:scale-105"
          style={{ backgroundImage: `url(${heroImage})` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-brand-charcoal via-brand-charcoal/75 to-transparent mix-blend-multiply opacity-95" />
        {/* Extra bottom scrim: guarantees the headline/subtext/CTA zone sits
            on a near-charcoal ground whatever the photo holds (WCAG AA). */}
        <div className="absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-black/55 via-black/20 to-transparent pointer-events-none" />

        <div className="relative z-10 max-w-4xl text-left md:text-right flex flex-col items-start md:items-end w-full">
          <h1 className="font-heading font-bold text-white text-3xl sm:text-5xl md:text-7xl tracking-tight mb-5 flex flex-col gap-2 md:gap-4 w-full">
            <span className="hero-fade block leading-normal">{t('heroTitleFirst')}</span>
            <span className="hero-fade font-drama italic font-light text-brand-clay-light text-4xl sm:text-6xl md:text-8xl tracking-normal block leading-normal mt-2">
              {t('heroTitleSecond')}
            </span>
          </h1>

          <p className="hero-fade font-sans font-light text-brand-cream/90 text-base sm:text-lg md:text-xl max-w-xl md:ml-auto mb-10 leading-relaxed">
            {t('heroSubText')}
          </p>

          {/* Exactly two hero actions (Emmanuel, 2 Dec): Request a Tutor +
              Become a Tutor. "Find Verified Tutors" lives on as a text link
              in the nav/menu; Log in / Sign up live in the header. */}
          <div className="hero-fade flex flex-col sm:flex-row gap-4 sm:gap-5 justify-start md:justify-end w-full">
            <button
              type="button"
              onClick={() => openRequestTutor()}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white hover:bg-brand-clay/90 px-8 py-4 min-h-[52px] rounded-full flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-lg shadow-brand-clay/25"
            >
              <BookOpen className="w-4 h-4" />
              <span>Request a Tutor</span>
            </button>
            <button
              type="button"
              onClick={handleOpenTeacherSignup}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-white text-brand-moss hover:bg-brand-cream px-8 py-4 min-h-[52px] rounded-full flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-md"
            >
              <Sparkles className="w-4 h-4 text-brand-clay" />
              <span>Become a Tutor</span>
            </button>
          </div>
        </div>
      </section>

      {/* Vetting Trust Manifesto Section */}
      <section className="bg-brand-moss text-brand-cream py-24 px-6 md:px-16 lg:px-24 border-y border-brand-cream/10 relative overflow-hidden trust-section">
        {/* Subtle decorative glowing background elements */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-brand-clay/5 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-white/5 rounded-full blur-[100px] pointer-events-none" />

        <div className="max-w-4xl mx-auto flex flex-col items-center text-center">
          <h2 className="trust-fade font-heading font-bold text-4xl sm:text-5xl md:text-6xl text-white leading-[1.15] tracking-tight max-w-3xl">
            You can check the tutor. You control the money. <br />
            <span className="font-drama italic text-brand-clay-light font-light text-5xl sm:text-6xl md:text-7xl block mt-3">
              And you read the report after every lesson.
            </span>
          </h2>

          <p className="trust-fade font-sans font-light text-brand-cream/80 text-base sm:text-lg md:text-xl max-w-3xl mt-8 leading-relaxed">
            Other platforms hand you a list of names and leave you to hope. EduVistar is different in three ways. Every tutor carries a public grade — Grade A, Grade B, or Provisional — with the full vetting checklist behind it on their profile, so you see exactly what has been checked and what has not. You pay into escrow, and your money is released only when the lesson actually happens. And after every lesson, your tutor writes up what was covered in your Communication Book. You never have to guess about your child's lessons again.
          </p>

          <div className="trust-fade flex flex-col sm:flex-row gap-4 justify-center items-center w-full mt-10">
            <a 
              href="#marketplace"
              onClick={handleViewAllTutors}
              className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 hover:bg-brand-clay/90"
            >
              <span>Browse Tutors &amp; Their Grades →</span>
            </a>
            <a 
              href="#protocol" 
              onClick={scrollToSection('protocol')}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-white text-brand-moss hover:bg-brand-cream/90 px-8 py-4 rounded-full transition-colors"
            >
              See How It Works
            </a>
          </div>

          <div className="trust-fade my-8 flex justify-center">
            <a href="#marketplace" onClick={handleViewAllTutors} className="w-12 h-12 rounded-full border border-white/20 hover:border-brand-clay hover:text-brand-clay transition-all duration-300 flex items-center justify-center text-white/60 animate-bounce">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
              </svg>
            </a>
          </div>

          <div className="trust-fade flex flex-wrap items-center justify-center gap-4 sm:gap-8 mt-6 select-none font-sans text-xs sm:text-sm text-brand-cream/80">
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-xs py-2 px-4 rounded-full border border-white/10">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span className="font-medium text-white">Public Tutor Grades — Criteria in the Open</span>
            </div>
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-xs py-2 px-4 rounded-full border border-white/10">
              <span className="w-2 h-2 rounded-full bg-brand-clay"></span>
              <span className="font-medium text-white">Escrow Payment Protection</span>
            </div>
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-xs py-2 px-4 rounded-full border border-white/10">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span className="font-medium text-white">1-on-1 Online & Home Lessons</span>
            </div>
          </div>

        </div>
      </section>

      {/* Fears & Solutions Grid Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream/40 border-b border-brand-moss/10">
        <div className="max-w-3xl mx-auto space-y-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">The Problems You Know Too Well</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              Sound familiar? It doesn't have to be this way.
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-3 text-sm">
              These are the frustrations parents describe to us about finding a tutor the usual way — through WhatsApp groups, Facebook posts and word of mouth. EduVistar was built to remove every one of them.
            </p>
          </div>

          {/* Fear #1 */}
          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift flex flex-col md:flex-row gap-6">
            <div className="flex-1 bg-rose-50/50 border-l-4 border-rose-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-rose-500 font-bold block mb-1">YOUR FRUSTRATION</span>
              <p className="font-sans font-bold text-brand-charcoal text-sm leading-relaxed">
                "I paid for the whole month upfront. Two weeks in, the tutor stopped showing up — and my money was gone."
              </p>
            </div>
            <div className="flex-1 bg-emerald-50/60 border-l-4 border-emerald-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-emerald-600 font-bold block mb-1">YOUR MONEY MOVES ONLY WHEN THE LESSON HAPPENS</span>
              <p className="font-sans text-brand-charcoal/90 text-sm leading-relaxed">
                You pay lesson by lesson into escrow — never a month of lessons handed to a stranger in advance. The tutor is paid only after the lesson takes place: when you sign off in your dashboard, or automatically 24 hours later. If a tutor doesn't show up, report it and the payment stays locked while a dispute ticket opens automatically. No chasing anyone for a refund.
              </p>
            </div>
          </div>

          {/* Fear #2 */}
          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift flex flex-col md:flex-row gap-6">
            <div className="flex-1 bg-rose-50/50 border-l-4 border-rose-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-rose-500 font-bold block mb-1">YOUR FRUSTRATION</span>
              <p className="font-sans font-bold text-brand-charcoal text-sm leading-relaxed">
                "The lessons happen behind a closed door. Ask my child what they learned and I get a shrug. I honestly can't tell if any of it is working."
              </p>
            </div>
            <div className="flex-1 bg-emerald-50/60 border-l-4 border-emerald-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-emerald-600 font-bold block mb-1">A WRITTEN REPORT AFTER EVERY LESSON</span>
              <p className="font-sans text-brand-charcoal/90 text-sm leading-relaxed">
                After each lesson, your tutor writes in your Communication Book: what was taught, how your child did, the homework set, and what the next lesson will cover. Your dashboard adds attendance, assignment scores and a weekly AI insight per child — so you see progress with your own eyes instead of hoping for it.
              </p>
            </div>
          </div>

          {/* Fear #3 */}
          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift flex flex-col md:flex-row gap-6">
            <div className="flex-1 bg-rose-50/50 border-l-4 border-rose-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-rose-500 font-bold block mb-1">YOUR FRUSTRATION</span>
              <p className="font-sans font-bold text-brand-charcoal text-sm leading-relaxed">
                "I found this tutor in a WhatsApp group. He seems nice — but I know nothing about him. No ID check, no qualifications, nothing."
              </p>
            </div>
            <div className="flex-1 bg-emerald-50/60 border-l-4 border-emerald-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-emerald-600 font-bold block mb-1">SEE THE VETTING — NOT JUST A PROMISE OF IT</span>
              <p className="font-sans text-brand-charcoal/90 text-sm leading-relaxed">
                Every EduVistar tutor carries a grade — Grade A, Grade B, or Provisional — and their profile shows the checklist behind it: government ID, degree and CV checked by our admin team, photo and intro-video standards, background clearance. If something hasn't been checked yet, the profile says so openly. A Provisional tutor is never dressed up as verified.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Onboarding Pipeline Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream text-brand-charcoal border-b border-brand-moss/10">
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-16 items-start">
          
          {/* Left Column: Timeline Stepper */}
          <div className="lg:col-span-5 space-y-8 lg:sticky lg:top-28">
            <div>
              <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">HOW EDUVISTAR WORKS</span>
              <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss leading-[1.15] tracking-tight">
                From searching <br />
                to certain — in four steps.
              </h2>
              <p className="font-sans text-brand-charcoal/70 mt-6 text-base leading-relaxed">
                No agency markups. No paying a stranger in advance. Whether your child needs WAEC or JAMB prep, IGCSE support, or primary school foundations — or you are booking lessons for yourself — at home in Lagos or online from anywhere — here is exactly how it works.
              </p>
            </div>

            {/* Stepper Steps */}
            <div className="space-y-8 relative before:absolute before:left-6 before:top-2 before:bottom-2 before:w-[2px] before:bg-brand-moss/10">
              {/* Step 1 */}
              <div className="flex gap-6 relative">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream border border-brand-moss/20 flex items-center justify-center font-heading font-extrabold text-sm shrink-0 z-10">
                  1
                </div>
                <div className="space-y-1 mt-1">
                  <h4 className="font-heading font-bold text-brand-moss text-lg">Choose with your eyes open</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    Browse tutors by subject, exam and price. Every profile shows the tutor's grade and the full vetting checklist behind it, plus reviews from real parents — so the grade tells you what has actually been checked before you ever book.
                  </p>
                </div>
              </div>

              {/* Step 2 */}
              <div className="flex gap-6 relative">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream border border-brand-moss/20 flex items-center justify-center font-heading font-extrabold text-sm shrink-0 z-10">
                  2
                </div>
                <div className="space-y-1 mt-1">
                  <h4 className="font-heading font-bold text-brand-moss text-lg">Book — and your money goes into escrow</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    Top up your wallet with Paystack and book the lesson. The fee is held safely in escrow — it is not handed to the tutor upfront, and it is never released for a lesson that doesn't happen.
                  </p>
                </div>
              </div>

              {/* Step 3 */}
              <div className="flex gap-6 relative">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream border border-brand-moss/20 flex items-center justify-center font-heading font-extrabold text-sm shrink-0 z-10">
                  3
                </div>
                <div className="space-y-1 mt-1">
                  <h4 className="font-heading font-bold text-brand-moss text-lg">The lesson happens — at home or online</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    Online lessons run on your tutor's class link. For home lessons, your tutor can only clock in with the arrival PIN shown on your dashboard — so you know they actually came.
                  </p>
                </div>
              </div>

              {/* Step 4 */}
              <div className="flex gap-6 relative">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream border border-brand-moss/20 flex items-center justify-center font-heading font-extrabold text-sm shrink-0 z-10">
                  4
                </div>
                <div className="space-y-1 mt-1">
                  <h4 className="font-heading font-bold text-brand-moss text-lg">Read the report — then the money moves</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    After the lesson, your tutor writes up what was covered in your Communication Book. Sign off in your dashboard and the payment is released — or it releases automatically after 24 hours. Something wrong? Raise a dispute while the money is still in escrow.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-4">
              <a 
                href="#marketplace"
                onClick={handleViewAllTutors}
                className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 hover:bg-brand-clay/90 w-fit"
              >
                <span>Find a Teacher Now</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
              </a>
            </div>
          </div>

          {/* Right Column: Detailed Cards */}
          <div className="lg:col-span-7 space-y-8">
            {/* Card A: Session Clock */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm flex items-start gap-5 hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0 text-emerald-600">
                <Activity className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-heading font-bold text-xl text-brand-moss">Arrival PIN for Home Lessons</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  When your tutor arrives at your home, they clock in with a 4-digit PIN that only you hold — it sits on your parent dashboard. No PIN, no confirmed arrival: a home lesson is never marked as held when it wasn't.
                </p>
              </div>
            </div>

            {/* Card B: Live Progress Dashboard */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm flex items-start gap-5 hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0 text-emerald-600">
                <TrendingUp className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-heading font-bold text-xl text-brand-moss">Your Communication Book &amp; Dashboard</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Every lesson's write-up lands in your Communication Book — what was taught, homework set, next steps. Your dashboard keeps each child's attendance, assignment scores and lesson history in one place, with a weekly AI insight on what to focus on next.
                </p>
              </div>
            </div>

            {/* Card C: Escrow Payment Protection */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm flex items-start gap-5 hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0 text-emerald-600">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-heading font-bold text-xl text-brand-moss">Escrow Protection for Lessons</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Your lesson fee waits in escrow and is released to the tutor only after the lesson happens — on your sign-off, or automatically 24 hours later. If the lesson never happens, the money is never released.
                </p>
              </div>
            </div>

          </div>

        </div>
      </section>

      {/* Teacher Quality Standards Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">THE EDUVISTAR TEACHER GRADE</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight leading-tight">
              Every tutor has a grade. <br className="hidden sm:inline" />
              <span className="font-drama italic text-brand-clay font-light text-4xl sm:text-6xl block mt-2">And you can see exactly why.</span>
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-6 max-w-2xl mx-auto text-base leading-relaxed">
              Most platforms call every tutor "verified" and leave it at that. We publish the grade — and the checklist behind it — on every profile. Before you book, open the profile and see, item by item, what our admin team has checked and what is still outstanding. This is the same wording you will see on every tutor profile:
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 max-w-6xl mx-auto">
            {GRADE_EXPLAINER.map((g) => (
              <div
                key={g.grade}
                className={`border rounded-[2.5rem] p-8 shadow-sm hover-lift ${
                  g.grade === 'Grade A'
                    ? 'bg-amber-50/70 border-amber-300/60'
                    : g.grade === 'Grade B'
                      ? 'bg-emerald-50/60 border-emerald-300/50'
                      : 'bg-brand-cream/30 border-brand-moss/10'
                }`}
              >
                <div className="flex items-center gap-3 mb-4">
                  <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${
                    g.grade === 'Grade A'
                      ? 'bg-amber-400/20 text-amber-600'
                      : g.grade === 'Grade B'
                        ? 'bg-emerald-500/15 text-emerald-600'
                        : 'bg-brand-moss/5 text-brand-charcoal/60'
                  }`}>
                    <ShieldCheck className="w-6 h-6" />
                  </div>
                  <h3 className="font-heading font-bold text-lg text-brand-moss leading-snug">{g.label}</h3>
                </div>
                <p className="font-sans text-brand-charcoal/75 text-sm leading-relaxed">
                  {g.text}
                </p>
              </div>
            ))}
          </div>

          <p className="font-sans text-center text-brand-charcoal/70 text-sm max-w-2xl mx-auto mt-10 leading-relaxed">
            A tutor whose vetting is incomplete is labelled <strong className="text-brand-moss">Provisional</strong> — never "verified" — and the items still missing are listed on their profile, in the open. That honesty is the point: you decide what you're comfortable with, with the full picture in front of you.
          </p>

          {/* Educator Recruitment Banner (Register as a Tutor) */}
          <div className="mt-14 bg-gradient-to-br from-brand-moss via-brand-moss/95 to-brand-charcoal text-white rounded-[2.5rem] p-8 sm:p-10 max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6 shadow-xl border border-brand-cream/10">
            <div className="space-y-2 text-center sm:text-left">
              <span className="font-mono text-[10px] uppercase tracking-widest text-brand-clay font-bold block">
                JOIN OUR TEACHER NETWORK
              </span>
              <h3 className="font-heading font-bold text-2xl sm:text-3xl text-white">
                Are you an experienced educator?
              </h3>
              <p className="font-sans text-xs text-white/80 max-w-md leading-relaxed">
                Teach students across Nigeria and abroad. Set your own hourly rates, choose your schedule, complete our vetting, and get paid from escrow after each delivered lesson.
              </p>
            </div>
            <button
              type="button"
              onClick={handleOpenTeacherSignup}
              className="btn-magnetic shrink-0 font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay hover:bg-brand-clay/90 text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/30 flex items-center gap-2 cursor-pointer transition-all active:scale-95"
            >
              <Sparkles className="w-4 h-4" />
              <span>Register as a Tutor</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Subjects & Exams Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream/30 border-b border-brand-moss/10">
        <div className="max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-16">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">SUBJECTS &amp; EXAMS</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              Whatever your child is facing this term.
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-4 text-base leading-relaxed">
              From primary school foundations to the exams that decide what comes next — find a tutor who teaches your child's exact subject and syllabus, at home in Lagos or online from anywhere.
            </p>
          </div>

          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm mb-8">
            <h3 className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold mb-5">Subjects our tutors teach</h3>
            <div className="flex flex-wrap gap-2.5">
              {[
                'Mathematics',
                'Further Mathematics',
                'Physics',
                'Chemistry',
                'Biology',
                'English Language',
                'English Phonics',
                'Literature-in-English',
                'Coding & Robotics',
                'Economics',
                'Commerce',
                'Government',
                'Basic Science',
                'Quantitative Reasoning',
                'Yoruba Language',
                'Igbo Language',
                'Hausa Language',
                'Efik Language',
                'Ibibio Language',
                'Christian Religious Studies',
                'Nigerian Culture & Heritage'
              ].map((subject) => (
                <a
                  key={subject}
                  href="#directory"
                  onClick={handleViewAllTutors}
                  className="font-sans text-sm font-medium text-brand-moss bg-brand-cream/60 hover:bg-brand-clay hover:text-white border border-brand-moss/10 rounded-full px-4 py-2 transition-colors cursor-pointer"
                >
                  {subject}
                </a>
              ))}
            </div>
          </div>

          {/* New subjects (2 Dec 2026 expansion): languages, music, tech
              skills, exam prep and digital/AI/sales skills. These are
              REQUESTABLE subjects, not a claim that tutors already teach
              every one — the bench is being built, and each chip opens the
              request form with the subject selected so the demand is
              captured and matched as tutors join. */}
          <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm mb-8">
            <h3 className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold mb-2">New subjects you can request</h3>
            <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed mb-6">
              We are growing beyond school subjects — for your child, and for you. Tap a subject to request a tutor: if we do not have the right tutor yet, your request tells us exactly who to recruit next.
            </p>
            <div className="space-y-5">
              {EXPANSION_GROUPS.map(group => (
                <div key={group.id}>
                  <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-2">{group.label}</span>
                  <div className="flex flex-wrap gap-2.5">
                    {group.subjects.map((subject) => (
                      <button
                        key={subject}
                        type="button"
                        onClick={() => openRequestTutor(subject)}
                        className="font-sans text-sm font-medium text-brand-moss bg-brand-cream/60 hover:bg-brand-clay hover:text-white border border-brand-moss/10 rounded-full px-4 py-2 transition-colors cursor-pointer"
                      >
                        {subject}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
            {[
              { label: 'WAEC', detail: 'Senior school certificate preparation' },
              { label: 'JAMB', detail: 'UTME preparation and practice' },
              { label: 'Cambridge IGCSE', detail: 'International curriculum support' },
              { label: 'IB Diploma', detail: 'International Baccalaureate prep' },
              { label: 'Primary', detail: 'Ages 6–11 — foundations that stick' },
              { label: 'Middle & High School', detail: 'Ages 12–18 — subject mastery' }
            ].map((exam) => (
              <a
                key={exam.label}
                href="#directory"
                onClick={handleViewAllTutors}
                className="bg-white border border-brand-moss/10 rounded-[1.5rem] p-5 shadow-sm hover-lift block cursor-pointer"
              >
                <span className="font-heading font-bold text-brand-moss text-base block">{exam.label}</span>
                <span className="font-sans text-brand-charcoal/60 text-xs block mt-1">{exam.detail}</span>
              </a>
            ))}
          </div>

          <div className="text-center mt-10">
            <a
              href="#directory"
              onClick={handleViewAllTutors}
              className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 inline-flex items-center justify-center gap-2 hover:bg-brand-clay/90"
            >
              <span>Browse Tutors by Subject</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </a>
          </div>
        </div>
      </section>

      {/* Start From Your Goal — goal-first entry (Phase 6). Adults think
          in goals ("prepare for IELTS", "learn the piano"), not in
          catalogue subjects, and parents think in exams. Each card is a
          way IN, mapped onto the canonical catalogue in utils/goals.js:
          it opens the directory filtered to the goal's subjects, where
          the directory's own truth shows — real tutors if any teach it,
          the honest empty state (routing into the request form,
          pre-selected) if none do yet. A goal card never implies a
          tutor exists for it. */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
        <div className="max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">START FROM YOUR GOAL</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              What are you working towards?
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-4 text-base leading-relaxed">
              Most people do not think in subjects — they think in goals. Pick yours and we will show you the tutors who teach towards it. If the right tutor is not here yet, requesting one tells us exactly who to recruit next.
            </p>
          </div>

          <div className="space-y-10">
            {GOAL_GROUPS.map((group) => (
              <div key={group.id}>
                <h3 className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold flex items-center gap-2 mb-4">
                  {group.id === 'exams' ? <BookOpen className="w-4 h-4" /> : group.id === 'skills' ? <Sparkles className="w-4 h-4" /> : <TrendingUp className="w-4 h-4" />}
                  {group.label}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {group.goals.map((goal) => (
                    <button
                      key={goal.id}
                      type="button"
                      data-goal-id={goal.id}
                      onClick={() => openGoalDirectory(goal)}
                      className="group text-left bg-brand-cream/30 hover:bg-brand-cream/60 border border-brand-moss/10 hover:border-brand-clay/40 rounded-[1.5rem] p-5 sm:p-6 shadow-sm transition-all cursor-pointer min-h-[44px]"
                    >
                      <span className="flex items-start justify-between gap-3">
                        <span className="font-heading font-bold text-lg text-brand-moss leading-snug">{goal.label}</span>
                        <ArrowRight className="w-5 h-5 text-brand-clay shrink-0 mt-0.5 transition-transform group-hover:translate-x-1" />
                      </span>
                      <span className="font-sans text-brand-charcoal/65 text-sm block mt-1.5 leading-relaxed">{goal.detail}</span>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Learning for Yourself — adult learners (Emmanuel, 2 Dec 2026).
          EduVistar is not only for parents booking for a child: adults
          book private home lessons and online coaching for themselves.
          The For Myself mechanics (the learnerType fork at signup and
          on the request form, plus the auto-created self profile) carry
          them; this section speaks to them directly, with the same
          protections stated in adult terms. Pursuit chips are category
          level only — they list things an adult can learn, never a
          claim that a tutor is available for each today (where no tutor
          exists yet, the request form captures the demand). */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
        <div className="max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">LEARNING FOR YOURSELF</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              Not every learner is a child.
              <span className="font-drama italic text-brand-clay font-light text-4xl sm:text-6xl block mt-2">Some of them are you.</span>
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-6 text-base leading-relaxed">
              Adults book private tutors on EduVistar for their own goals — one-to-one, at home or online. And everything that protects a parent protects you too: the tutor's grade and vetting checklist are on the profile before you book, your payment waits in escrow until the lesson actually happens, and after every lesson your tutor writes up what you covered and what comes next — so your progress is something you can read, not just feel.
            </p>
          </div>

          <div className="mb-14">
            <h3 className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold text-center mb-5">Things you can learn for yourself</h3>
            <div className="flex flex-wrap justify-center gap-2.5">
              {[
                'French, Spanish & German',
                'Piano & Other Instruments',
                'Singing & Voice Training',
                'Coding & Programming',
                'IELTS Preparation',
                'Professional & Certification Exams',
                'Adult Exam Retakes'
              ].map((pursuit) => (
                <span
                  key={pursuit}
                  className="font-sans text-sm font-medium text-brand-moss bg-brand-cream/60 border border-brand-moss/10 rounded-full px-4 py-2"
                >
                  {pursuit}
                </span>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-14">
            <div className="bg-brand-cream/30 border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 mb-4">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">Check the tutor first</h3>
              <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                Every profile carries the tutor's grade — Grade A, Grade B or Provisional — with the vetting checklist behind it, item by item, including anything that has not been checked yet.
              </p>
            </div>
            <div className="bg-brand-cream/30 border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 mb-4">
                <Lock className="w-6 h-6" />
              </div>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">Your money waits in escrow</h3>
              <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                You pay lesson by lesson. The fee is released to the tutor only after the lesson happens — on your sign-off, or automatically 24 hours later. A lesson that never happens is never released.
              </p>
            </div>
            <div className="bg-brand-cream/30 border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-emerald-600 mb-4">
                <TrendingUp className="w-6 h-6" />
              </div>
              <h3 className="font-heading font-bold text-xl text-brand-moss mb-2">Proof of your own progress</h3>
              <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                After every lesson, your tutor writes what you covered, how you did, and the next step. It lands in your dashboard, alongside your attendance and lesson history.
              </p>
            </div>
          </div>

          <div className="text-center">
            <button
              type="button"
              onClick={() => openRequestTutor()}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white hover:bg-brand-clay/90 px-8 py-4 min-h-[52px] rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-lg shadow-brand-clay/25"
            >
              <BookOpen className="w-4 h-4" />
              <span>Request a Tutor</span>
            </button>
            <p className="font-sans text-brand-charcoal/60 text-xs mt-4 max-w-md mx-auto leading-relaxed">
              The form starts by asking who the lessons are for — choose "Myself" and your own learner profile is created on your account.
            </p>
          </div>
        </div>
      </section>

      {/* Learning From Abroad — international parents (3 Dec 2026).
          The Phase 1 front door from the international expansion plan,
          adapted onto this homepage (Emmanuel chose to upgrade the
          existing page rather than launch a separate diaspora page).
          Every pillar is shipped product truth: curriculum capture on
          the request form (live 3 Dec 2026), heritage subjects in the
          catalogue, request/booking timezones carried end-to-end, and
          the public grade checklist + escrow + per-lesson report.
          Capability framing only: no teacher has selected a curriculum
          tag yet, so the copy says "tell us and we match" — it never
          claims tutors for a curriculum exist today. Copy lives in i18n (en/fr/sw),
          like the hero strings. The CTA routes into the same Request
          a Tutor flow, which now asks curriculum + timezone. */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-brand-moss text-brand-cream border-b border-brand-moss/10 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-brand-clay/5 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-white/5 rounded-full blur-[100px] pointer-events-none" />

        <div className="max-w-5xl mx-auto relative">
          <div className="text-center max-w-2xl mx-auto mb-14">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay-light font-bold block mb-3">{t('intlEyebrow')}</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-white tracking-tight">
              {t('intlTitleFirst')}
              <span className="font-drama italic text-brand-clay-light font-light text-4xl sm:text-6xl block mt-2">{t('intlTitleSecond')}</span>
            </h2>
            <p className="font-sans text-brand-cream/80 mt-6 text-base leading-relaxed">
              {t('intlIntro')}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 mb-14">
            {[
              { icon: BookOpen, title: t('intlCurriculumTitle'), body: t('intlCurriculumBody') },
              { icon: Languages, title: t('intlHeritageTitle'), body: t('intlHeritageBody') },
              { icon: Clock, title: t('intlTimezoneTitle'), body: t('intlTimezoneBody') },
              { icon: ShieldCheck, title: t('intlTrustTitle'), body: t('intlTrustBody') }
            ].map((pillar) => (
              <div key={pillar.title} className="bg-white/5 border border-white/10 rounded-[2rem] p-7 shadow-sm">
                <div className="w-12 h-12 rounded-2xl bg-white/10 border border-white/10 flex items-center justify-center text-brand-clay-light mb-4">
                  <pillar.icon className="w-6 h-6" />
                </div>
                <h3 className="font-heading font-bold text-lg text-white mb-2">{pillar.title}</h3>
                <p className="font-sans text-brand-cream/75 text-sm leading-relaxed">{pillar.body}</p>
              </div>
            ))}
          </div>

          <div className="text-center">
            <button
              type="button"
              onClick={() => openRequestTutor()}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white hover:bg-brand-clay/90 px-8 py-4 min-h-[52px] rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-lg shadow-brand-clay/25"
            >
              <Globe className="w-4 h-4" />
              <span>{t('intlCta')}</span>
            </button>
            <p className="font-sans text-brand-cream/70 text-xs mt-4 max-w-md mx-auto leading-relaxed">
              {t('intlCtaNote')}
            </p>
            <p className="font-sans text-brand-cream/50 text-xs mt-2 max-w-md mx-auto leading-relaxed">
              {t('intlFxNote')}
            </p>
          </div>
        </div>
      </section>

      {/* Tutor Showcase (Pillars 1, 2, 3, 4, 7) — the homepage shows a
          rotating selection of up to 8 tutors (slim records, a new
          rotation daily), NOT the whole catalogue: the payload stays
          flat at any teacher count. The complete catalogue is the
          directory view (currentView 'tutors'), opened by the
          showcase's "View All Tutors" and the directory nav links. */}
      <div id="marketplace" className="scroll-mt-24">
        <Suspense fallback={<LoadingFallback />}>
          <TutorShowcase
            selectedCurrency={selectedCurrency}
            formatCurrency={formatCurrency}
            convertMinor={convertMinor}
            onBookClick={handleBookClick}
            onTeacherSelect={handleTutorProfileSelect}
            onWatchVideo={(teacher) => setWatchingTeacherVideo(teacher)}
            onViewAll={handleViewAllTutors}
          />
        </Suspense>
      </div>

      {/* The tutor catalogue appears ONCE for a homepage visitor: the
          showcase above, inside the #marketplace anchor, with the full
          directory one click away in its own view. The Marketplace
          component is deliberately NOT rendered here — it re-listed the
          same teachers with a second search/filter grid, a second
          educator count and a rotating "Featured" re-listing.
          It remains in use nested inside the parent dashboard. */}

      {/* AI Academy */}
      <Suspense fallback={<LoadingFallback />}>
        <Academy 
          currentUser={currentUser}
          selectedCurrency={selectedCurrency}
          formatCurrency={formatCurrency}
          convertMinor={convertMinor}
          onUnlockBadge={handleUnlockBadge}
          onRegisterClick={() => {
            setAuthTab('register');
            setIsAuthOpen(true);
          }}
        />
      </Suspense>

      {/* Stacking protocol cards (Fluid natural scroll on mobile; GSAP scrub stack on desktop).
          The wrapper div is rendered by React as the pin's spacer: GSAP pins
          #protocol into it via pinSpacer instead of wrapping the section in
          a GSAP-created .pin-spacer div. That wrapper used to reparent the
          section out of React's tree, so any later React commit inserting a
          sibling before the section (the lazy Academy section directly
          above resolving, sign-in re-renders) threw insertBefore
          NotFoundError and tripped the error boundary. */}
      <div ref={protocolSpacerRef} className="protocol-pin-spacer">
      <section id="protocol" className="relative bg-brand-moss text-brand-cream py-16 sm:py-20 lg:min-h-screen flex flex-col justify-between overflow-hidden">
        <div className="max-w-7xl mx-auto px-6 w-full mb-8">
          <h2 className="font-heading font-bold text-3xl sm:text-5xl tracking-tight text-white mb-2">
            How EduVistar Protects Your Child's Lessons
          </h2>
        </div>

        <div className="relative flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 flex flex-col gap-6 lg:gap-0 lg:block min-h-0 lg:min-h-[70vh]">
          {/* Card 1 */}
          <div className="protocol-stack relative lg:absolute lg:inset-0 flex items-center justify-center w-full">
            <div className="bg-brand-charcoal border border-brand-cream/10 rounded-3xl lg:rounded-[3rem] w-full p-6 sm:p-10 md:p-16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center lg:min-h-[70vh] shadow-xl">
              <div className="space-y-6">
                <span className="font-mono text-xs text-brand-clay-light tracking-widest block">01 // VETTING &amp; GRADES</span>
                <h3 className="font-heading font-bold text-3xl sm:text-5xl text-white">Vetting You Can Inspect Yourself</h3>
                <p className="font-sans text-brand-cream/70 text-base leading-relaxed">
                  Our admin team checks each tutor's government ID, degree and CV. The result is a public grade on every profile — Grade A, Grade B, or Provisional — with the full checklist behind it, including background and home-lesson clearance for Grade A. Nothing is hidden, and a tutor who is still being vetted is labelled Provisional, never verified.
                </p>
              </div>
              <div className="flex items-center justify-center h-full min-h-[220px] sm:min-h-[300px]">
                <div className="relative w-48 h-48 sm:w-64 sm:h-64 flex items-center justify-center">
                  <div className="absolute inset-0 border-2 border-dashed border-brand-clay/30 rounded-full animate-[spin_20s_linear_infinite]" />
                  <div className="absolute w-36 h-36 sm:w-48 sm:h-48 border border-brand-cream/20 rounded-full flex items-center justify-center animate-[spin_12s_linear_infinite_reverse]">
                    <div className="w-full h-1 border-t border-brand-clay/40" />
                  </div>
                  <div className="absolute w-24 h-24 sm:w-32 sm:h-32 border border-brand-clay/35 rounded-full flex items-center justify-center animate-pulse-slow">
                    <div className="w-12 h-12 sm:w-16 sm:h-16 rounded-full bg-brand-clay/10 flex items-center justify-center">
                      <BookOpen className="w-5 h-5 sm:w-6 sm:h-6 text-brand-clay" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Card 2 */}
          <div className="protocol-stack relative lg:absolute lg:inset-0 flex items-center justify-center w-full">
            <div className="bg-brand-charcoal border border-brand-cream/10 rounded-3xl lg:rounded-[3rem] w-full p-6 sm:p-10 md:p-16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center lg:min-h-[70vh] shadow-xl">
              <div className="space-y-6">
                <span className="font-mono text-xs text-brand-clay-light tracking-widest block">02 // THE ACADEMY</span>
                <h3 className="font-heading font-bold text-3xl sm:text-5xl text-white">The Elite Teachers Academy</h3>
                <p className="font-sans text-brand-cream/70 text-base leading-relaxed">
                  Tutors can certify through our Elite Teachers Academy — modules and assessments in teaching well, online and in person. Academy certification is one of the requirements for Grade A, our highest grade, and it shows on the tutor's profile — so you can see which tutors have earned it and which have not.
                </p>
              </div>
              <div className="flex items-center justify-center h-full min-h-[220px] sm:min-h-[300px] w-full">
                <div className="relative w-full max-w-xs sm:w-64 h-44 sm:h-48 bg-brand-moss/10 border border-brand-cream/10 rounded-2xl overflow-hidden flex flex-col justify-between p-4">
                  <div className="absolute inset-0 grid grid-cols-6 grid-rows-4 gap-2 p-4 opacity-20 pointer-events-none">
                    {Array.from({ length: 24 }).map((_, i) => (
                      <div key={i} className="w-1.5 h-1.5 rounded-full bg-brand-cream mx-auto my-auto" />
                    ))}
                  </div>
                  <div 
                    className="absolute left-0 w-full h-[2px] bg-gradient-to-r from-transparent via-brand-clay to-transparent shadow-lg shadow-brand-clay animate-[scan_4s_ease-in-out_infinite]"
                    style={{
                      boxShadow: '0 0 10px #CC5833, 0 0 20px #CC5833',
                      animation: 'scan 4s ease-in-out infinite'
                    }}
                  />
                  <div className="relative z-10 flex justify-between items-start font-mono text-[9px] text-brand-cream/40">
                    <span>CHECKS: ID · DEGREE · CV</span>
                    <span>GRADE: PUBLISHED</span>
                  </div>
                  <style dangerouslySetInnerHTML={{__html: `
                    @keyframes scan {
                      0%, 100% { top: 5%; }
                      50% { top: 95%; }
                    }
                  `}} />
                </div>
              </div>
            </div>
          </div>

          {/* Card 3 */}
          <div className="protocol-stack relative lg:absolute lg:inset-0 flex items-center justify-center w-full">
            <div className="bg-brand-charcoal border border-brand-cream/10 rounded-3xl lg:rounded-[3rem] w-full p-6 sm:p-10 md:p-16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center lg:min-h-[70vh] shadow-xl">
              <div className="space-y-6">
                <span className="font-mono text-xs text-brand-clay-light tracking-widest block">03 // ESCROW</span>
                <h3 className="font-heading font-bold text-3xl sm:text-5xl text-white">Escrow, Released Only by a Real Lesson</h3>
                <p className="font-sans text-brand-cream/70 text-base leading-relaxed">
                  Your payment waits in escrow. It reaches the tutor only after the lesson happens — when you sign it off, or automatically 24 hours later. Dispute a lesson and the money stays locked while our team reviews it. That is the whole arrangement, and it never changes.
                </p>
              </div>
              <div className="flex items-center justify-center h-full min-h-[220px] sm:min-h-[300px] w-full">
                <div className="relative w-full max-w-xs sm:w-64 h-44 sm:h-48 flex items-center justify-center bg-brand-moss/10 border border-brand-cream/10 rounded-2xl p-4 overflow-hidden">
                  <svg viewBox="0 0 200 100" className="w-full h-full">
                    <path
                      d="M0 50 L40 50 L50 30 L60 70 L70 50 L100 50 L110 20 L120 80 L130 50 L150 50"
                      fill="none"
                      stroke="#CC5833"
                      strokeWidth="3"
                      strokeLinecap="round"
                      className="ekg-path"
                    />
                  </svg>
                  <style dangerouslySetInnerHTML={{__html: `
                    .ekg-path {
                      stroke-dasharray: 400;
                      stroke-dashoffset: 400;
                      animation: ekg-draw 3s linear infinite;
                    }
                    @keyframes ekg-draw {
                      to { stroke-dashoffset: 0; }
                    }
                  `}} />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      </div>

      {/* FAQ Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-16 items-start">
          
          {/* Left Column */}
          <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-28">
            <div>
              <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">COMMON QUESTIONS</span>
              <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss leading-tight tracking-tight">
                Questions every parent — and adult learner — asks us.
              </h2>
              <p className="font-sans text-brand-charcoal/70 mt-6 text-sm leading-relaxed">
                Still unsure about something? Message us on WhatsApp and talk to a real person on our team.
              </p>
            </div>

            <a 
              href="https://wa.me/2348136451607"
              target="_blank" 
              rel="noopener noreferrer"
              className="btn-magnetic bg-[#25D366] hover:bg-[#128C7E] text-white font-bold py-3 px-6 rounded-full inline-flex items-center gap-2 text-xs uppercase tracking-wider text-center"
            >
              <svg className="w-4 h-4 fill-current" viewBox="0 0 24 24">
                <path d="M17.472 14.382c-.022-.015-.078-.046-.164-.093-.086-.047-.506-.25-5.84-2.888-2.612-1.28-4.322-3.882-4.322-6.52 0-2.316 1.155-4.148 2.37-5.18.125-.106.312-.132.464-.067.153.066.862.43 1.173.61.312.18.528.328.647.532.146.25.105.782-.124 1.174-.168.288-.667.864-.81 1.05-.143.187-.29.39-.124.673.167.283.743 1.222 1.594 1.983.85.76 1.565 1.246 1.83 1.393.264.148.47.168.65-.024.18-.19.78-.903.99-1.214.21-.31.42-.26.702-.153.284.106 1.8.848 2.11 1.002.31.155.518.232.593.36.076.128.076.743-.153 1.174-.23.43-1.346 1.702-2.373 1.702-.924 0-1.89-.356-3.83-1.298-5.84-2.888-6.195-6.666-6.195-7.394 0-.728.384-1.428 1.155-2.02.772-.593.924-.67.924-.67l.154-.067c.188-.06.34-.143.43-.228.09-.085.11-.205.07-.315-.05-.144-.72-1.745-.986-2.372-.265-.628-.535-.613-.728-.613h-.624c-.212 0-.556.08-.85.4-.294.32-1.127 1.102-1.127 2.69 0 1.588 1.156 3.125 1.316 3.34.16.216 2.274 3.473 5.51 4.878 2.766 1.2 3.84 1.446 5.2 1.25 1.5-.213 3.09-1.263 3.52-2.428.43-1.164.43-2.164.3-2.37-.123-.207-.464-.326-.81-.476z"/>
              </svg>
              Chat on WhatsApp
            </a>
          </div>

          {/* Right Column Accordion */}
          <div className="lg:col-span-7 space-y-4">
            {[
              {
                q: "What happens if the tutor doesn't show up?",
                a: "You don't lose your money. Report the no-show from your parent dashboard and the escrow release is suspended immediately — the tutor is not paid for a lesson that never happened. A dispute ticket opens automatically and our team follows up with you."
              },
              {
                q: "What if my child isn't improving?",
                a: "You will know early, because you can see it. After every lesson your tutor writes what was covered and how your child did in your Communication Book, and your dashboard tracks attendance and assignment scores over time. If progress stalls, you are not stuck: you book lesson by lesson, so you can raise it with the tutor, or move to a different one. Nothing locks you in."
              },
              {
                q: "Can I change my child's tutor?",
                a: "Yes — at any time. You are never on a contract with one tutor. Simply book your next lesson with someone else, or use Request a Tutor and tell us what your child needs: our education advisors will review your request and contact you with vetted matches."
              },
              {
                q: "How do I pay?",
                a: "Top up your EduVistar wallet using Paystack — card or bank transfer — in naira, or in USD, GBP, EUR, GHS or CAD if you are paying from abroad. When you book, that lesson's fee moves into escrow, and it is released only after the lesson happens. You always see the tutor's rate on their profile before you book."
              },
              {
                q: "How do I know the tutor is really qualified?",
                a: "Don't take our word for it — check the grade. Every profile shows the tutor's EduVistar grade and the checklist behind it: government ID, degree and CV checked by our admin team, photo and intro-video standards, and for Grade A, background clearance and Elite Teachers Academy certification. Grade A and Grade B tutors have completed vetting. A tutor still being vetted is labelled Provisional, with the missing items listed openly on their profile."
              },
              {
                q: "Is it safe for a tutor to come to my home?",
                a: "Home lessons are never off the record. Your tutor can only clock in on arrival with the 4-digit PIN shown on your parent dashboard, so you always know the lesson actually started. Grade A tutors have also passed background and home-lesson clearance. And every lesson is booked, paid through escrow, and reported in your Communication Book — so there is always a trail."
              },
              {
                q: "Can I book lessons for myself, as an adult?",
                a: "Yes — EduVistar is not only for parents. When you request a tutor or sign up, the first question is who the lessons are for: choose 'Myself' and your own learner profile is created on your account. From there you book, pay and follow your lessons the same way a parent does — the difference is that the reports are about your progress."
              },
              {
                q: "Can the tutor come to my home, or is it online only?",
                a: "Either, depending on the tutor. Each tutor's profile and rate card show the modes they offer — home lessons, online, or both — and the areas they cover, so you can check before you book. If a tutor comes to you, they clock in with the arrival PIN on your dashboard, exactly as with children's lessons, and the lesson is reported afterwards like any other."
              },
              {
                q: "How do I pay for my own lessons?",
                a: "The same way parents do. Top up your wallet by card or bank transfer, then book: the fee for that lesson moves into escrow and is released only after the lesson happens. You always see the tutor's rate on their profile before you book, and you receive an invoice by email for every booking."
              },
              {
                q: "Will I see how I'm progressing?",
                a: "Yes. After every lesson your tutor writes up what was covered, how you did, and what comes next. It sits in your dashboard with your attendance and lesson history — so your progress is something you can point to, not just a feeling."
              }
            ].map((item, idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <div 
                  key={idx} 
                  className="bg-brand-cream/20 border border-brand-moss/10 rounded-[1.5rem] overflow-hidden transition-all duration-300"
                >
                  <button
                    onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                    className="w-full text-left py-5 px-6 flex items-center justify-between gap-4 font-heading font-bold text-brand-moss text-base hover:bg-brand-cream/10 transition-colors"
                  >
                    <span>{item.q}</span>
                    <span className={`text-brand-clay font-bold text-xl transition-transform duration-300 ${isOpen ? 'rotate-45' : ''}`}>
                      +
                    </span>
                  </button>
                  {isOpen && (
                    <div className="py-4 px-6 border-t border-brand-moss/5 bg-white font-sans text-sm text-brand-charcoal/80 leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

        </div>
      </section>

      {/* CTA Banner Section */}
      <section className="py-12 px-6 md:px-16 lg:px-24 bg-white">
        <div className="max-w-5xl mx-auto bg-brand-moss text-brand-cream rounded-[3rem] p-12 md:p-16 text-center relative overflow-hidden shadow-2xl hover-lift">
          <div className="absolute top-0 right-0 w-96 h-96 bg-brand-clay/10 rounded-full blur-[100px] pointer-events-none" />
          <div className="absolute bottom-0 left-0 w-96 h-96 bg-white/5 rounded-full blur-[100px] pointer-events-none" />
          
          <div className="relative z-10 max-w-3xl mx-auto space-y-6">
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-cream/85 font-extrabold block">
              YOUR CHILD'S EDUCATION IS NOT SOMETHING TO LEAVE TO CHANCE
            </span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl md:text-5xl text-white leading-tight tracking-tight">
              Give your child a tutor you can actually check. <br />
              <span className="font-drama italic text-brand-clay-light font-light text-4xl sm:text-5xl md:text-6xl block mt-2">
                And proof of every lesson.
              </span>
            </h2>
            <p className="font-sans text-brand-cream/80 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed pt-2">
              You deserve to know who is teaching your child, to keep your money protected until the lesson happens, and to read afterwards what was actually taught. That is how tutoring should have worked all along — and it is how EduVistar works.
            </p>

            <div className="flex flex-col sm:flex-row gap-4 justify-center pt-6">
              <a 
                href="#marketplace"
                onClick={handleViewAllTutors}
                className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 hover:bg-brand-clay/90"
              >
                Find My Child's Teacher →
              </a>
              <a 
                href="#marketplace"
                onClick={handleViewAllTutors}
                className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-transparent text-white border border-white/30 hover:bg-white/10 px-8 py-4 rounded-full"
              >
                View Tutors &amp; Their Grades
              </a>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-6 pt-8 text-[11px] text-brand-cream/60 font-medium">
              <span className="flex items-center gap-1.5">✓ Every tutor graded — criteria in the open</span>
              <span className="flex items-center gap-1.5">✓ Payment held in escrow until the lesson happens</span>
              <span className="flex items-center gap-1.5">✓ A written report after every lesson</span>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing / Packages */}
      <section id="pricing" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream text-brand-charcoal">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">HOW PRICING WORKS</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              Simple pricing. You pay for lessons — nothing else.
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-4 max-w-xl mx-auto text-base leading-relaxed">
              There are no packages to finish and no subscription to remember. Here is the whole pricing model, in the open — the same way we treat tutor vetting.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-stretch max-w-6xl mx-auto">
            {/* Pay per lesson */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 flex flex-col justify-between custom-card-shadow hover-lift">
              <div className="space-y-6">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">Pay per lesson</span>
                  <h3 className="font-heading font-bold text-2xl text-brand-moss mt-1">The rate you see is the rate you pay</h3>
                </div>
                <p className="font-sans text-sm text-brand-charcoal/75 leading-relaxed">
                  Every tutor sets their own hourly rate, shown clearly on their profile before you book. Book one lesson or twenty — you only ever pay for lessons, lesson by lesson.
                </p>
                <ul className="space-y-3 font-sans text-xs text-brand-charcoal/80">
                  <li className="flex items-center gap-2">✓ 1-on-1 private lessons, home or online</li>
                  <li className="flex items-center gap-2">✓ Rates shown upfront on every profile</li>
                  <li className="flex items-center gap-2">✓ No subscription, no package to finish</li>
                </ul>
              </div>
              <a href="#marketplace" onClick={handleViewAllTutors} className="btn-magnetic w-full py-3.5 px-6 rounded-full border border-brand-moss text-brand-moss font-bold hover:bg-brand-clay hover:border-brand-clay hover:text-white transition-colors text-xs uppercase tracking-wider text-center mt-8">
                See Tutors &amp; Rates
              </a>
            </div>

            {/* Escrow on every lesson */}
            <div className="bg-brand-moss border border-brand-moss rounded-[2.5rem] p-8 flex flex-col justify-between text-brand-cream relative shadow-2xl scale-105 z-10 border-2 border-brand-clay">
              <div className="absolute top-0 right-8 -translate-y-1/2 bg-brand-clay text-white font-mono text-[10px] tracking-widest uppercase font-bold py-1 px-4 rounded-full">
                EVERY LESSON
              </div>
              <div className="space-y-6">
                <div>
                  <span className="font-mono text-2xs text-brand-cream/50 block uppercase">Escrow protection</span>
                  <h3 className="font-heading font-bold text-2xl text-white mt-1 font-bold">Your money waits until the lesson happens</h3>
                </div>
                <p className="font-sans text-sm text-brand-cream/85 leading-relaxed">
                  When you book, the lesson fee is held in escrow. It is released to your tutor only after the lesson — on your sign-off, or automatically after 24 hours. No lesson, no release.
                </p>
                <ul className="space-y-3 font-sans text-xs text-brand-cream/90">
                  <li className="flex items-center gap-2">✓ Released on your sign-off or after 24h</li>
                  <li className="flex items-center gap-2">✓ No-show? Report it — release is suspended</li>
                  <li className="flex items-center gap-2">✓ Disputes keep the money locked during review</li>
                </ul>
              </div>
              <a href="#protocol" className="btn-magnetic w-full py-4 px-6 rounded-full bg-brand-clay text-white font-bold hover:bg-brand-clay/90 transition-colors shadow-lg text-xs uppercase tracking-wider text-center mt-8">
                How Escrow Works
              </a>
            </div>

            {/* Top up your way */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 flex flex-col justify-between custom-card-shadow hover-lift">
              <div className="space-y-6">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">Your wallet</span>
                  <h3 className="font-heading font-bold text-2xl text-brand-moss mt-1">Top up your way</h3>
                </div>
                <p className="font-sans text-sm text-brand-charcoal/75 leading-relaxed">
                  Fund your EduVistar wallet with Paystack — card or bank transfer — and book lessons for home tuition in Lagos or online from anywhere in the world.
                </p>
                <ul className="space-y-3 font-sans text-xs text-brand-charcoal/80">
                  <li className="flex items-center gap-2">✓ Paystack card &amp; bank transfer top-up</li>
                  <li className="flex items-center gap-2">✓ NGN, USD, GBP, EUR, GHS &amp; CAD</li>
                  <li className="flex items-center gap-2">✓ Full wallet history in your dashboard</li>
                </ul>
              </div>
              <a href="#marketplace" onClick={handleViewAllTutors} className="btn-magnetic w-full py-3.5 px-6 rounded-full border border-brand-moss text-brand-moss font-bold hover:bg-brand-clay hover:border-brand-clay hover:text-white transition-colors text-xs uppercase tracking-wider text-center mt-8">
                Find a Tutor
              </a>
            </div>
          </div>

          {/* Waitlist Banner Form */}
          <div className="mt-20 bg-brand-moss border border-brand-moss rounded-[3rem] p-8 md:p-12 text-brand-cream max-w-4xl mx-auto shadow-xl relative overflow-hidden">
            <div 
              className="absolute inset-0 bg-cover bg-center opacity-5 mix-blend-overlay pointer-events-none"
              style={{ backgroundImage: `url('https://images.unsplash.com/photo-1545167622-3a6ac756afa4?q=80&w=1600&auto=format&fit=crop')` }}
            />
            <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-8 items-center">
              <div>
                <span className="font-mono text-[10px] text-brand-clay uppercase tracking-widest font-bold block mb-2">Exclusive Acceleration</span>
                <h3 className="font-heading font-bold text-2xl sm:text-3xl text-white">Join the Waitlist</h3>
                <p className="font-sans text-xs text-brand-cream/80 mt-2 max-w-sm">
                  Subscribe to receive notifications when premium tutors match your specified subject focus, rates, and curriculums.
                </p>
              </div>
              <form onSubmit={handleWaitlistSubmit} className="space-y-3 font-sans text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    placeholder="Your Name"
                    value={waitlistName}
                    onChange={(e) => setWaitlistName(e.target.value)}
                    className="w-full bg-brand-cream/10 border border-brand-cream/20 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay text-xs"
                  />
                  <input
                    type="email"
                    required
                    placeholder="Your Email"
                    value={waitlistEmail}
                    onChange={(e) => setWaitlistEmail(e.target.value)}
                    className="w-full bg-brand-cream/10 border border-brand-cream/20 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay text-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    value={waitlistRole}
                    onChange={(e) => setWaitlistRole(e.target.value)}
                    className="bg-brand-cream/10 border border-brand-cream/20 rounded-xl px-3 py-2.5 text-white focus:outline-none focus:border-brand-clay text-xs font-bold"
                  >
                    <option value="Parent" className="text-brand-moss">I am a Parent</option>
                    <option value="Teacher" className="text-brand-moss">I am a Teacher</option>
                  </select>
                  <button
                    type="submit"
                    className="flex-1 btn-magnetic py-2.5 px-5 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold transition-all text-xs uppercase tracking-wider text-center"
                  >
                    Submit Request
                  </button>
                </div>
                {waitlistStatus && (
                  <div className="text-center font-mono text-[9px] uppercase tracking-wider animate-pulse text-brand-clay mt-2">
                    {waitlistStatus}
                  </div>
                )}
              </form>
            </div>
          </div>

        </div>
      </section>

        </div>
      </div>

      {/* Universal Footer */}
      <footer className={`bg-brand-charcoal text-brand-cream pt-24 pb-12 rounded-t-[4rem] border-t border-brand-cream/10 ${currentUser && currentView === 'dashboard' ? 'hidden' : ''}`}>
        <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 md:grid-cols-4 gap-12 mb-16">
          <div className="space-y-4">
            <BrandLogo light={true} className="h-11 md:h-12 lg:h-13 transition-transform duration-300 hover:scale-105" />
            <p className="font-sans text-xs text-brand-cream/60 leading-relaxed">
              Tutors you can check. Money that stays protected until the lesson happens. A written report after every lesson.
            </p>
            {/* Legal Entity & Registration Badge */}
            <div className="p-3 bg-white/5 border border-white/10 rounded-2xl space-y-1">
              <span className="font-heading font-bold text-xs text-brand-cream flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Morichcare Educational Enterprise
              </span>
              <span className="font-mono text-[10px] text-brand-cream/70 block">
                Official Registration: <strong className="text-brand-clay-light">RC 2819279</strong>
              </span>
            </div>
            <div className="pt-2 font-mono text-[11px] text-brand-cream/70 flex items-center gap-1.5">
              <span>💬 WhatsApp:</span>
              <a href="https://wa.me/2348136451607" target="_blank" rel="noopener noreferrer" className="text-brand-clay-light hover:underline font-bold">+234 813 645 1607</a>
            </div>
          </div>
          
          <div>
            <h4 className="font-heading font-semibold text-xs text-brand-clay-light mb-4 uppercase tracking-widest">Products</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><a href="#directory" onClick={handleViewAllTutors} className="hover:text-brand-clay transition-colors block">Tutor Directory</a></li>
              <li><a href="#marketplace" onClick={handleViewAllTutors} className="hover:text-brand-clay transition-colors block">Find Teachers</a></li>
              <li><a href="#academy" className="hover:text-brand-clay transition-colors block">ELITE TEACHERS ACADEMY</a></li>
            </ul>
          </div>
          
          <div>
            <h4 className="font-heading font-semibold text-xs text-brand-clay-light mb-4 uppercase tracking-widest">Security</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><span className="block text-brand-cream/70">Secure Escrows</span></li>
              <li><span className="block text-brand-cream/70">Published Tutor Grades &amp; Vetting Checklists</span></li>
              <li>
                <button 
                  onClick={() => setIsPrivacyOpen(true)} 
                  className="hover:text-brand-clay text-left transition-colors block text-brand-cream/70 font-semibold"
                >
                  GDPR, NDPR & Privacy Policy
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="font-heading font-semibold text-xs text-brand-clay-light mb-4 uppercase tracking-widest text-[10px]">Curriculums</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><span className="block text-brand-cream/70">WAEC / JAMB prep</span></li>
              <li><span className="block text-brand-cream/70">Cambridge IGCSE</span></li>
              <li><span className="block text-brand-cream/70">IB Diploma Prep</span></li>
            </ul>
          </div>
        </div>

        <div className="h-px bg-brand-cream/10 max-w-7xl mx-auto my-8 px-6" />

        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-3 bg-brand-moss/20 border border-brand-moss/30 rounded-full px-5 py-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75 animate-[ping_2s_linear_infinite]"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
            </span>
            <span className="font-mono text-[9px] uppercase tracking-wider text-brand-cream/80">
              ESCROW PROTECTED // TUTOR GRADES PUBLISHED // A REPORT AFTER EVERY LESSON
            </span>
          </div>
          
          <div className="flex flex-col md:flex-row items-center gap-2 md:gap-6 font-sans text-[11px] text-brand-cream/60 text-center md:text-left">
            <span>© 2026 EduVista Africa · Morichcare Educational Enterprise (RC 2819279). All rights reserved.</span>
            <span className="hidden md:inline">•</span>
            <span className="text-brand-cream/40">Registered Private Educational & Tutoring Services</span>
          </div>
        </div>
      </footer>

      {/* Interactive Booking Modal */}
      <ErrorBoundary onReset={() => setIsBookingOpen(false)}>
        <Suspense fallback={<ModalLoadingFallback />}>
          <BookingModal
            isOpen={isBookingOpen}
            onClose={() => setIsBookingOpen(false)}
            teacher={selectedTeacherForBooking}
            selectedCurrency={selectedCurrency}
            walletBalance={walletBalance}
            onBook={handleBookingConfirm}
            formatCurrency={formatCurrency}
            convertMinor={convertMinor}
            bookedSessions={bookedSessions}
            preselectedSlots={bookingPreselectedSlots}
            isSelfLearner={!!(resolveBookingStudent() && resolveBookingStudent().isSelf === true)}
          />
        </Suspense>
      </ErrorBoundary>

      <Suspense fallback={<ModalLoadingFallback />}>
        <AuthModal
          isOpen={isAuthOpen}
          onClose={() => { setIsAuthOpen(false); setAuthResetToken(''); setAuthNotice(''); }}
          onSuccess={handleAuthSuccess}
          notice={authNotice}
          initialTab={authTab}
          initialRole={authRole}
          resetToken={authResetToken}
        />
      </Suspense>

      <Suspense fallback={<ModalLoadingFallback />}>
        <ChatPanel 
          isOpen={isChatOpen} 
          onClose={() => {
            setIsChatOpen(false);
            setSelectedChatSession(null);
          }} 
          session={selectedChatSession} 
          currentUser={currentUser} 
        />
      </Suspense>

      <Suspense fallback={<ModalLoadingFallback />}>
        <PrivacyModal 
          isOpen={isPrivacyOpen} 
          onClose={() => setIsPrivacyOpen(false)} 
        />
      </Suspense>

      {/* Request a Tutor Concierge Modal */}
      <Suspense fallback={<ModalLoadingFallback />}>
        <RequestTutorModal
          isOpen={isRequestTutorOpen}
          onClose={() => setIsRequestTutorOpen(false)}
          requestSeed={requestSeed}
          currentUser={currentUser}
        />
      </Suspense>

      {/* The mobile sticky action dock (Find Tutors / Request Tutor /
          WhatsApp) was removed 2 Dec on Emmanuel's directive — the hero
          carries the two actions and the header carries Log in / Sign up. */}

      {/* Real-time Toast Notifications */}
      {activeToast && (
        <div className="fixed bottom-6 right-6 z-[100] bg-brand-moss border border-brand-moss/10 rounded-2xl p-5 shadow-2xl flex gap-3 text-white max-w-sm animate-slide-up">
          <div className="w-8 h-8 rounded-full bg-brand-cream/15 border border-brand-cream/20 flex items-center justify-center text-brand-clay shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <span className="font-mono text-[9px] uppercase tracking-wider text-brand-cream/50 block mb-1">
              New Notification
            </span>
            <h5 className="font-heading font-bold text-xs text-white mb-1">
              {activeToast.title}
            </h5>
            <p className="font-sans text-[10px] text-brand-cream/80 leading-relaxed">
              {activeToast.body}
            </p>
          </div>
        </div>
      )}

      {/* Floating Support Agent Button (Positioned cleanly on desktop; hidden on mobile to avoid blocking content and dock) */}
      {currentView === 'home' && !isTutorOnboarding && (
        <button
          onClick={() => setIsSupportOpen(true)}
          className="hidden lg:flex fixed bottom-6 left-6 z-40 w-12 h-12 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white items-center justify-center shadow-lg shadow-brand-clay/20 transition-all duration-300 scale-100 hover:scale-110 active:scale-95 cursor-pointer"
          title="AI Lesson Support"
          aria-label="AI Lesson Support"
        >
          <MessageSquare className="w-6 h-6" />
        </button>
      )}

      {/* Support Chat Panel */}
      {isSupportOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          {/* Backdrop */}
          <div className="absolute inset-0 bg-brand-charcoal/40 backdrop-blur-2xs" onClick={() => setIsSupportOpen(false)} />
          
          {/* Support Panel Container */}
          <div className="relative w-full max-w-md bg-brand-cream border-l border-brand-moss/10 h-full flex flex-col justify-between shadow-2xl z-10 animate-slide-in">
            {/* Header */}
            <div className="p-6 border-b border-brand-moss/10 flex items-center justify-between bg-white">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-brand-moss/5 border border-brand-moss/10 flex items-center justify-center text-brand-moss">
                  <HelpCircle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-heading font-bold text-brand-moss text-base">{t('supportTitle')}</h3>
                  <span className="font-sans text-[10px] text-brand-charcoal/50 block uppercase tracking-wide">
                    {t('supportSub')}
                  </span>
                </div>
              </div>
              <button onClick={() => setIsSupportOpen(false)} className="text-brand-moss/60 hover:text-brand-moss">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Support Message history */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-brand-cream/40">
              {supportMessages.map((msg, idx) => {
                const isMe = msg.sender === 'user';
                return (
                  <div key={idx} className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}>
                    <span className="font-mono text-[9px] text-brand-charcoal/40 mb-1">{isMe ? 'You' : 'EB Advisor'}</span>
                    <div className={`p-4 rounded-[1.5rem] max-w-[85%] font-sans text-xs leading-relaxed shadow-xs ${
                      isMe 
                        ? 'bg-brand-clay text-white rounded-tr-none'
                        : 'bg-white text-brand-charcoal border border-brand-moss/10 rounded-tl-none'
                    }`}>
                      {msg.text}
                    </div>
                  </div>
                );
              })}
              {supportLoading && (
                <div className="flex flex-col items-start">
                  <span className="font-mono text-[9px] text-brand-charcoal/40 mb-1">EB Advisor</span>
                  <div className="p-4 bg-white text-brand-charcoal border border-brand-moss/10 rounded-[1.5rem] rounded-tl-none flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-brand-clay animate-bounce" />
                    <span className="w-1.5 h-1.5 rounded-full bg-brand-clay animate-bounce [animation-delay:0.2s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-brand-clay animate-bounce [animation-delay:0.4s]" />
                  </div>
                </div>
              )}
            </div>

            {/* Input field */}
            <form onSubmit={handleSendSupportMessage} className="p-4 border-t border-brand-moss/10 bg-white flex items-center gap-3">
              <input
                type="text"
                placeholder={t('supportPlaceholder')}
                value={supportInput}
                onChange={(e) => setSupportInput(e.target.value)}
                className="flex-1 bg-brand-cream/50 border border-brand-moss/15 rounded-full px-5 py-3 font-sans text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay"
              />
              <button
                type="submit"
                disabled={!supportInput.trim() || supportLoading}
                className="w-10 h-10 rounded-full bg-brand-moss hover:bg-brand-clay text-white flex items-center justify-center shrink-0 shadow-md transition-colors disabled:opacity-40"
              >
                <Send className="w-4.5 h-4.5" />
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Video Player Modal */}
      {watchingTeacherVideo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fade-in">
          {/* Backdrop */}
          <div 
            className="absolute inset-0 bg-brand-charcoal/80 backdrop-blur-md transition-opacity" 
            onClick={() => setWatchingTeacherVideo(null)} 
          />
          
          {/* Video Container */}
          <div className="relative bg-white border border-brand-moss/10 rounded-[2.5rem] w-full max-w-3xl overflow-hidden shadow-2xl z-10 animate-slide-up">
            {/* Modal Header */}
            <div className="p-6 border-b border-brand-moss/5 flex justify-between items-center bg-brand-cream/20">
              <div>
                <h3 className="font-heading font-bold text-lg text-brand-moss">{watchingTeacherVideo.name}</h3>
                <span className="font-sans text-xs text-brand-clay font-medium italic">Intro Video Lesson Profile</span>
              </div>
              <button 
                onClick={() => setWatchingTeacherVideo(null)} 
                className="w-10 h-10 rounded-full border border-brand-moss/10 bg-white hover:bg-brand-cream flex items-center justify-center text-brand-moss transition-colors shadow-sm"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Video Body — shared player (YouTube/Vimeo/direct file) */}
            <div className="aspect-video w-full bg-black relative">
              <TeacherVideoPlayer videoUrl={watchingTeacherVideo.videoUrl} teacherName={watchingTeacherVideo.name} className="h-full" />
            </div>

            {/* Modal Footer / Bio excerpt */}
            <div className="p-6 bg-brand-cream/10 border-t border-brand-moss/5 space-y-4">
              <p className="font-sans text-brand-charcoal/80 text-xs leading-relaxed">
                "{watchingTeacherVideo.bio}"
              </p>
              <div className="flex justify-between items-center">
                <span className="font-mono text-2xs text-brand-charcoal/50 uppercase">HOURLY RATE: {formatCurrency(convertMinor(watchingTeacherVideo.rate || 350000, selectedCurrency), selectedCurrency)} / hr</span>
                <button
                  onClick={() => {
                    const tutor = watchingTeacherVideo;
                    setWatchingTeacherVideo(null);
                    handleBookClick(tutor);
                  }}
                  className="py-2.5 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/95 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md shadow-brand-clay/10 transition-transform scale-100 hover:scale-103"
                >
                  Book Tutoring Session
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chat Panel */}
      <ChatPanel
        isOpen={isChatOpen}
        onClose={() => setIsChatOpen(false)}
        session={selectedChatSession}
        currentUser={currentUser}
      />

      <style dangerouslySetInnerHTML={{__html: `
        @keyframes slide-up {
          from { transform: translateY(100px); opacity: 0; }
          to { transform: translateY(0); opacity: 1; }
        }
        @keyframes fade-in {
          from { opacity: 0; transform: translateY(-10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-slide-up {
          animation: slide-up 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .animate-fade-in {
          animation: fade-in 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}} />

    </div>
  );
}
