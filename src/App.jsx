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
  Sparkles,
  Star,
  ChevronRight,
  ChevronDown,
  DollarSign,
  Bell,
  MessageSquare,
  Send,
  X,
  HelpCircle,
  Mail,
  User,
  Play,
  Search,
  Menu,
  LogOut,
  ArrowRight,
  Code2,
  Bot,
  PenLine,
  Mic,
  PiggyBank,
  Rocket,
  Palette,
  Languages
} from 'lucide-react';

import { translations } from './locales/i18n';
import { setSiteLanguage } from './locales/translateDom';
import { auth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';
import HomeReviews from './components/HomeReviews';
import HomeStatsBand from './components/HomeStatsBand';
import Reveal from './components/Reveal';
import HomePhoto from './components/HomePhoto';
import BrandLogo from './components/BrandLogo';
import { HOME_LEVELS, GRADE_LEVEL_OPTIONS } from './utils/homeLevels';
import { getTeacherAvatar } from './utils/avatar';
import { detectDefaultCurrency } from './utils/timezone';
import { isInternationalCountry } from './utils/dualPricing';
import ErrorBoundary from './components/ErrorBoundary';
import { lazyWithRecovery } from './utils/chunkRecovery';
import { fetchFreshTeacherRecord } from './utils/freshTeacherRecord';
import { SESSION_EXPIRED_EVENT, SESSION_EXPIRED_MESSAGE } from './utils/sessionExpiry';
import { getRestoredNav, saveNavState, getFlowDraft, patchFlowDraft, draftWantsAutoresume, clearContinuity } from './utils/continuity';
import { ALL_SUBJECTS, SUBJECT_GROUPS } from './utils/subjectCatalogue';
import { bioExcerpt } from './utils/bioText';
import { isRegistrationComplete } from './utils/teacherApplication';


const BookingModal = lazyWithRecovery(() => import('./components/BookingModal'));
const GroupBookingModal = lazyWithRecovery(() => import('./components/GroupLessons').then(m => ({ default: m.GroupBookingModal })));
import TeacherVideoPlayer from './components/TeacherVideoPlayer';
const TutorDirectory = lazyWithRecovery(() => import('./components/TutorDirectory'));
const HomeTutorGrid = lazyWithRecovery(() => import('./components/HomeTutorGrid'));
const SessionEngine = lazyWithRecovery(() => import('./components/SessionEngine'));
const ParentDashboard = lazyWithRecovery(() => import('./components/ParentDashboard'));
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

// ── Homepage browse grids (design replacement, 8 Dec 2026) ────────────────
// The reference concept's two card grids, driven by the canonical
// catalogue — never a hand-typed list. CENTRE ATTENTION (Emmanuel,
// 8 Dec 2026): the subjects grid leads with the youngest learners —
// the School group's level order (Pre-Primary → Primary →
// Post-Primary, catalogue expansion of the same morning) puts Early
// Literacy & Numeracy and English Phonics first, and the grid takes
// the school list in that order. Exam bodies are a separate axis
// (utils/teacherApplication EXAM_BODIES): the exam cards seed the
// directory's exam-body filter, they are not subjects. Display
// labels may shorten ("French"); the seeded filter value always
// stays the canonical catalogue string.
const SCHOOL_SUBJECT_CARDS = (SUBJECT_GROUPS.find(g => g.id === 'school')?.subjects ?? []).slice(0, 12);

// DNG Hub adoption (Emmanuel, 13 Dec 2026): patterns only — EduVistar
// palette (#33A8DC / #104760), never DNG purple/yellow. Language pill:
// native name + English gloss + where spoken, no flags, instant
// in-place switch, persisted, localized aria-label, Escape closes.
// Only languages with real translations in locales/i18n.js are listed.
const LANGUAGE_OPTIONS = [
  { code: 'en', label: 'EN', native: 'English', gloss: 'English', region: 'Nigeria, United Kingdom, United States', aria: 'Select site language' },
  { code: 'fr', label: 'FR', native: 'Français', gloss: 'French', region: 'Senegal, Côte d’Ivoire, Cameroon, DR Congo', aria: 'Choisir la langue du site' },
  { code: 'sw', label: 'SW', native: 'Kiswahili', gloss: 'Swahili', region: 'Kenya, Tanzania, Uganda', aria: 'Chagua lugha ya tovuti' },
];
const initialLang = () => {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('lang');
    if (LANGUAGE_OPTIONS.some(o => o.code === fromUrl)) return fromUrl;
    const saved = localStorage.getItem('eduvista_lang');
    if (LANGUAGE_OPTIONS.some(o => o.code === saved)) return saved;
  } catch { /* storage unavailable */ }
  return 'en';
};

// Exam boards grouped by region (DNG pattern), built ONLY from the
// real EXAM_BODIES teachers declare — no invented boards or coverage.
const EXAM_REGIONS = [
  { title: 'Nigeria & West Africa', bodies: ['WAEC', 'NECO', 'JAMB', 'BECE', 'NABTEB', 'Common Entrance'] },
  { title: 'International Boards', bodies: ['IGCSE', 'IB', 'Cambridge Checkpoint', '11+'] },
  { title: 'University & English Tests', bodies: ['SAT', 'IELTS', 'TOEFL'] },
];

function LanguageSwitcher({ lang, onChange, open, setOpen, onOpen }) {
  const current = LANGUAGE_OPTIONS.find(o => o.code === lang) || LANGUAGE_OPTIONS[0];
  return (
    <div className="relative" onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}>
      <button
        type="button"
        onClick={() => { setOpen(!open); onOpen?.(); }}
        className="min-h-[44px] px-3 sm:px-4 rounded-full bg-white hover:bg-concept-mist border border-black/15 hover:border-[#33A8DC] flex items-center gap-1.5 font-sans text-[13px] font-semibold text-brand-charcoal cursor-pointer transition-all"
        aria-label={current.aria}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Globe className="w-4 h-4 text-[#104760]" />
        <span className="hidden min-[640px]:inline">{current.native}</span>
        <span className="min-[640px]:hidden">{current.label}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-brand-charcoal/50 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-2 w-[min(20rem,calc(100vw-2rem))] max-h-[70vh] overflow-y-auto bg-white border border-black/10 rounded-2xl p-2 shadow-2xl z-50 animate-fade-in text-brand-charcoal" role="menu" aria-label={current.aria}>
            {LANGUAGE_OPTIONS.map(item => (
              <button
                key={item.code}
                type="button"
                role="menuitemradio"
                aria-checked={lang === item.code}
                onClick={() => { onChange(item.code); setOpen(false); }}
                className={`w-full text-left px-3 py-2.5 min-h-[52px] rounded-xl font-sans cursor-pointer flex items-start gap-2.5 ${lang === item.code ? 'bg-[#EAF6FC] text-[#104760]' : 'text-brand-charcoal hover:bg-concept-mist'}`}
              >
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-semibold leading-snug">{item.native} <span className="font-normal text-brand-charcoal/60">({item.gloss})</span></span>
                  <span className="block text-[11px] text-brand-charcoal/55 leading-snug mt-0.5">{item.region}</span>
                </span>
                {lang === item.code && <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#104760]" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
const SKILL_CARDS = [
  { label: 'Coding & Programming', subject: 'Coding & Programming', Icon: Code2 },
  { label: 'Robotics', subject: 'Robotics', Icon: Bot },
  { label: 'Creative Writing', subject: 'Creative Writing', Icon: PenLine },
  { label: 'Public Speaking', subject: 'Public Speaking & Communication', Icon: Mic },
  { label: 'Financial Literacy', subject: 'Financial Literacy', Icon: PiggyBank },
  { label: 'Entrepreneurship', subject: 'Entrepreneurship', Icon: Rocket },
  { label: 'Graphic Design', subject: 'Graphic Design', Icon: Palette },
  { label: 'French', subject: 'French Language', Icon: Languages },
];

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
        {/* Brand emblem in place of the old "EB" monogram (7 Dec 2026). */}
        <BrandLogo iconOnly className="h-6 w-6" />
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
          {/* Brand emblem in place of the old "EB" monogram (logo
              restored everywhere it belongs, 7 Dec 2026). */}
          <BrandLogo iconOnly className="h-8 w-8" />
        </div>
        <span className="font-sans text-[10px] text-brand-moss font-bold uppercase tracking-wider">Loading secure panel...</span>
      </div>
    </div>
  );
}

/**
 * Mobile "Find a tutor" bar (homepage premium polish, 4 Dec 2026).
 * Deliberately NOT the 2 Dec sticky dock: that dock carried three
 * actions (Find Tutors / Request Tutor / WhatsApp) and was removed
 * on Emmanuel's directive. This bar carries ONE action — the page's
 * primary one — appears only after the hero has scrolled away, is
 * dismissible for the session, and hides itself while the tutor
 * grid or the footer is on screen and whenever any modal is open
 * (the parent passes `suppressed`), so it never covers the footer
 * or a modal's actions. Mobile only (lg:hidden), 44px+ targets.
 */
function MobileFindTutorBar({ suppressed, onFind }) {
  const [pastHero, setPastHero] = useState(false);
  const [covering, setCovering] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem('eduvista_findbar_dismissed') === '1'; } catch { return false; }
  });

  useEffect(() => {
    const onScroll = () => setPastHero(window.scrollY > window.innerHeight * 0.9);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Hide while the grid or the footer is on screen: the bar's whole
  // job is to take you TO the grid, and it must never sit on the
  // footer. One observer over both elements, keyed by element id.
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const seen = new Set();
    const io = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) seen.add(entry.target); else seen.delete(entry.target);
      }
      setCovering(seen.size > 0);
    }, { threshold: 0.04 });
    const grid = document.getElementById('marketplace');
    const footer = document.querySelector('footer');
    if (grid) io.observe(grid);
    if (footer) io.observe(footer);
    return () => io.disconnect();
  }, []);

  if (suppressed || dismissed || !pastHero || covering) return null;

  const dismiss = () => {
    setDismissed(true);
    try { sessionStorage.setItem('eduvista_findbar_dismissed', '1'); } catch { /* private mode — dismissal lasts the render session */ }
  };

  return (
    <div
      className="find-tutor-bar fixed inset-x-4 z-40 lg:hidden"
      style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
    >
      <div className="flex items-center gap-2 bg-kid-violet text-white rounded-full pl-5 pr-1.5 py-1.5 shadow-2xl shadow-kid-violet/40 border border-white/10">
        <span className="font-sans text-sm font-semibold flex-1 leading-tight">Looking for a tutor?</span>
        <button
          type="button"
          onClick={onFind}
          className="min-h-[44px] shrink-0 font-sans font-bold text-xs uppercase tracking-wider bg-white text-kid-violet hover:bg-kid-cream px-5 rounded-full flex items-center justify-center cursor-pointer transition-colors active:scale-95"
        >
          Find a tutor
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="min-w-[44px] min-h-[44px] shrink-0 rounded-full flex items-center justify-center text-white/70 hover:text-white hover:bg-white/10 cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [lang, setLang] = useState(initialLang);
  const t = (key) => translations[lang]?.[key] || translations['en']?.[key] || key;
  const handleLangChange = (code) => {
    if (!LANGUAGE_OPTIONS.some(o => o.code === code)) return;
    setLang(code);
    try {
      localStorage.setItem('eduvista_lang', code);
      const url = new URL(window.location.href);
      if (code === 'en') url.searchParams.delete('lang'); else url.searchParams.set('lang', code);
      window.history.replaceState({}, '', url);
    } catch { /* storage unavailable */ }
  };
  useEffect(() => {
    document.documentElement.lang = lang;
    // Whole-content switch: every rendered string, every screen,
    // instant in place (Emmanuel, 13 Dec 2026).
    setSiteLanguage(lang);
  }, [lang]);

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
    if (path === '/tutors') return 'tutors';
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
  // Onboarding gate (Emmanuel, 13 Dec 2026): an incomplete teacher
  // application means NO teacher dashboard — the teacher is redirected
  // into application completion (all 7 stages, resumable) until the
  // derived registration is complete. Verdict is cached per uid so a
  // complete teacher never waits on a spinner re-entering, and is
  // revalidated in the background on every dashboard entry.
  const [teacherGate, setTeacherGate] = useState(null); // { uid, status: 'checking'|'complete'|'incomplete'|'error' }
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
  // Mobile account menu (logged-in avatar button in the slim header).
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  // Desktop header lang/currency dropdown menus — compact buttons
  // (Emmanuel, 4 Dec 2026: "language switcher and currency selector
  // collapse into a drop down"; the wide segmented switcher and the
  // long currency label pushed LOGOUT off the right edge of the bar).
  const [isLangMenuOpen, setIsLangMenuOpen] = useState(false);
  const [isCurrencyMenuOpen, setIsCurrencyMenuOpen] = useState(false);
  const [selectedChatSession, setSelectedChatSession] = useState(null);
  const [isPrivacyOpen, setIsPrivacyOpen] = useState(false);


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

  // Dual pricing audience (4 Dec 2026): a signed-in account is
  // international when its stated country is not Nigeria — the exact
  // rule the server prices bookings by, so what a parent sees is what
  // they are charged. A signed-out visitor's chosen display currency
  // is their audience signal (USD ⇒ international). An account with no
  // country on record is local — nobody is reclassified by default.
  const viewerInternational = currentUser
    ? isInternationalCountry(currentUser.country)
    : selectedCurrency === 'USD';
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
  // The one unread derivation every notification surface uses (the
  // bell badge today; any future surface reads this, never a fresh
  // inline filter with its own idea of "unread").
  const unreadCount = notifications.filter(n => !n.read).length;
  
  // AI Customer Support Agent States
  const [isSupportOpen, setIsSupportOpen] = useState(false);
  const [supportMessages, setSupportMessages] = useState([
    { sender: 'agent', text: "Hello! I am your EduVista Virtual Assistant. How can I help you navigate our platform today?" }
  ]);
  const [supportInput, setSupportInput] = useState('');
  const [supportLoading, setSupportLoading] = useState(false);
  const [activeToast, setActiveToast] = useState(null);
  const prevUnreadCountRef = useRef(0);

  // Vetted Teachers Database state — the API is the only source of
  // truth (Phase 7 audit, 5 Dec 2026). This state used to initialise
  // from the SEED_TEACHERS snapshot and was only replaced when the
  // API returned a non-empty list, so with the verification gate
  // live (directory intentionally empty until teachers re-register)
  // the homepage kept presenting the seed snapshot as the current
  // verified directory. It now starts empty and mirrors the API
  // exactly, including an empty result.
  const [teachers, setTeachers] = useState([]);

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
  // Group lessons (8 Dec 2026): the class a parent is booking a seat in.
  const [selectedGroupClass, setSelectedGroupClass] = useState(null);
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

  const teacherGateApplies = !!currentUser && currentUser.role !== 'Admin'
    && hasCapability(currentUser, 'Teacher') && effectiveRole === 'Teacher'
    && currentView === 'dashboard';

  const checkTeacherGate = async (uid) => {
    try {
      const res = await fetch(`${API_BASE}/teachers/dashboard/${uid}`, { headers: getAuthHeaders() });
      if (res.status === 404) {
        // No teacher record yet — application not started, so incomplete.
        setTeacherGate({ uid, status: 'incomplete' });
        return;
      }
      if (!res.ok) throw new Error(`gate check ${res.status}`);
      const data = await res.json();
      setTeacherGate({ uid, status: isRegistrationComplete(data.teacher) ? 'complete' : 'incomplete' });
    } catch {
      // Fail closed but never a dead end: the error panel offers retry,
      // home and sign-out. A cached verdict for this uid stands.
      setTeacherGate(prev => (prev && prev.uid === uid && prev.status !== 'checking' ? prev : { uid, status: 'error' }));
    }
  };

  useEffect(() => {
    if (!teacherGateApplies) return;
    const uid = currentUser.uid;
    setTeacherGate(prev => (prev && prev.uid === uid && prev.status !== 'error' ? prev : { uid, status: 'checking' }));
    checkTeacherGate(uid);
    // Revalidate on every entry to the teacher dashboard view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacherGateApplies, currentUser?.uid]);

  const handleOnboardingComplete = (profile) => {
    if (profile && profile.user) {
      const freshToken = profile.authToken || localStorage.getItem('eduvista_token') || currentUser.token;
      const refreshed = { ...profile.user, token: freshToken };
      setCurrentUser(refreshed);
      if (freshToken) localStorage.setItem('eduvista_token', freshToken);
      localStorage.setItem('eduvista_user', JSON.stringify(refreshed));
      setActiveView('Teacher');
      setTeacherGate({ uid: refreshed.uid, status: 'complete' });
    } else if (currentUser) {
      setTeacherGate({ uid: currentUser.uid, status: 'complete' });
    }
    setIsTutorOnboarding(false);
    fetchInitialData();
    alert("Application submitted successfully! Your account status is now Pending Approval.");
  };

  const fetchInitialData = async () => {
    try {
      const teachersRes = await fetch(`${API_BASE}/teachers`, {
        headers: getAuthHeaders()
      });
      let latestTeachers = [];
      if (teachersRes.ok) {
        const teachersData = await teachersRes.json();
        if (Array.isArray(teachersData)) {
          latestTeachers = teachersData.map(t => ({
            ...t,
            id: t.uid || t.id,
            subjects: t.subjects || [],
            curriculums: t.curricula || t.curriculums || [],
            reviews: t.reviews || []
          }));
          // An empty array is a real answer (the verification gate's
          // directory is empty until teachers re-register) — it
          // replaces state exactly like a non-empty one.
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

      // Destination rule (Emmanuel, 13 Dec 2026, superseding 1 Dec):
      // an incomplete application means no teacher dashboard — the
      // gate above redirects into application completion. This
      // background refetch still never toggles the deliberate
      // onboarding flag; the flag is reset here only when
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

  // ── Paystack return-path top-up crediting (5 Dec 2026) ────────────
  // A wallet top-up checkout returns the browser to
  // /?trxref=<reference>#dashboard. The charge.success webhook
  // normally credits the wallet, but its delivery is
  // Paystack-controlled and can sit "Pending" for a long time (a real
  // ₦203.05 top-up waited 35+ minutes on 5 Dec 2026 and only credited
  // when an admin reconciled it by hand). On load we therefore hand
  // the reference to POST /api/parents/wallet/topup — server-side
  // verify + credit using the VERIFIED Paystack amount, exactly-once
  // against the webhook via the shared paymentReference dedupe — and
  // report the outcome honestly, never as a silent no-op. The
  // reconciliation sweeper backstops the case where this return never
  // happens at all.
  const topupReturnAttemptRef = useRef('');
  // fetchInitialData is re-created on every render, so the effect
  // below reaches it through a ref (kept current by this sync effect)
  // instead of a dependency — the submission must fire once per
  // return, not once per render.
  const refreshDataRef = useRef(null);
  useEffect(() => { refreshDataRef.current = fetchInitialData; });
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('trxref') || params.get('reference');
    if (ref) {
      try { sessionStorage.setItem('eduvista_topup_return_ref', ref); } catch { /* storage unavailable */ }
      params.delete('trxref');
      params.delete('reference');
      const qs = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
    }
  }, []);

  useEffect(() => {
    if (!currentUser || !hasCapability(currentUser, 'Parent')) return;
    let ref = '';
    try { ref = sessionStorage.getItem('eduvista_topup_return_ref') || ''; } catch { /* storage unavailable */ }
    if (!ref || topupReturnAttemptRef.current === ref) return;
    topupReturnAttemptRef.current = ref;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/parents/wallet/topup`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ reference: ref })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          try { sessionStorage.removeItem('eduvista_topup_return_ref'); } catch { /* ignore */ }
          setActiveToast({
            title: 'Wallet Top-up Successful',
            body: data.duplicate
              ? 'Your top-up payment was already credited to your wallet.'
              : 'Your top-up payment was verified and credited to your wallet.'
          });
          setTimeout(() => setActiveToast(null), 6000);
          if (refreshDataRef.current) refreshDataRef.current();
        } else {
          // Honest surface, never a silent no-op. A definitive 4xx
          // answer ends the matter for this reference; a transient
          // failure (5xx / network) keeps the reference stashed so a
          // later load retries — and the sweeper backstops regardless.
          if (res.status >= 400 && res.status < 500) {
            try { sessionStorage.removeItem('eduvista_topup_return_ref'); } catch { /* ignore */ }
          } else {
            topupReturnAttemptRef.current = '';
          }
          setActiveToast({
            title: 'Wallet Top-up Not Credited',
            body: data.error || 'We could not verify your top-up payment yet. If the payment left your account, it will be reconciled automatically — please do not pay again.'
          });
          setTimeout(() => setActiveToast(null), 8000);
        }
      } catch (err) {
        console.error('Top-up return crediting failed:', err);
        topupReturnAttemptRef.current = '';
      }
    })();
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

  // NOTE (3 Dec 2026): the scrollToSection helper was removed with the
  // Trust Manifesto section — its "See How It Works" link was the
  // helper's last caller (Emmanuel's homepage-removals directive).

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

  // Booking needs the teacher's FULL, CURRENT public record — above
  // all the availability grid the BookingModal builds slots from.
  // Cards in the homepage showcase and the server-paginated directory
  // carry SLIM records (no availability), and a record hydrated
  // earlier in the session can be STALE (Commission 9, 5 Dec 2026:
  // a slot saved minutes ago must be offered). So the record is
  // always re-fetched from the single-teacher endpoint before the
  // modal (or a pending booking) sees it; a failed fetch falls back
  // to the record as passed (the modal tolerates a missing grid with
  // an honest empty state — no invented slots).
  const ensureFullTeacherRecord = async (teacher) => {
    if (!teacher) return teacher;
    const uid = teacher.uid || teacher.id;
    if (!uid) return teacher;
    const fresh = await fetchFreshTeacherRecord({ apiBase: API_BASE, teacherId: uid, fallbackRecord: teacher });
    if (fresh && fresh !== teacher) {
      return { ...fresh, id: fresh.uid || fresh.id || teacher.id };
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

  // Group lessons: booking a seat needs a signed-in parent (the seat is
  // paid from the wallet). A signed-out click opens the parent sign-up
  // exactly like a one-to-one booking click does.
  const handleBookGroupClass = (groupClass) => {
    if (!groupClass) return;
    if (!currentUser) {
      setAuthRole('Parent');
      setAuthTab('register');
      setIsAuthOpen(true);
      return;
    }
    setSelectedGroupClass(groupClass);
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
  // Sign out — ONE handler for every sign-out control (desktop header
  // button, mobile account menu, mobile drawer): Firebase signOut
  // first, then clear the stored session and return to the public
  // homepage. (Same behaviour the two inline copies had.)
  const handleLogout = async () => {
    setIsMobileMenuOpen(false);
    setIsAccountMenuOpen(false);
    try {
      await auth.signOut();
    } catch (e) {
      console.warn("Failed to sign out of Firebase:", e);
    }
    localStorage.removeItem('eduvista_user');
    localStorage.removeItem('eduvista_token');
    setCurrentUser(null);
    setCurrentView('home');
  };

  // Homepage anchor scrolling for the slim header: if another view is
  // showing, return home first, then scroll once the sections exist.
  const scrollToHomeSection = (elementId) => {
    setIsMobileMenuOpen(false);
    setIsAccountMenuOpen(false);
    if (currentView !== 'home') {
      setCurrentView('home');
    }
    setTimeout(() => {
      const el = document.getElementById(elementId);
      if (el) el.scrollIntoView({ behavior: 'smooth' });
      ScrollTrigger.refresh();
    }, 90);
  };

  // Hero search (italki pattern): subject + level + the child's
  // grade level, handed to the homepage tutor grid as a one-shot
  // seed, then scroll to the grid. (Grade Level added 7 Dec 2026 in
  // the reference-concept homepage redesign — the grid has filtered
  // server-side by class since 4 Dec; the hero now seeds it too.
  // Every field in the bar is a real filter, never decoration.)
  const [heroSubject, setHeroSubject] = useState('All');
  const [heroLevel, setHeroLevel] = useState('All');
  const [heroClass, setHeroClass] = useState('All');
  const [homeGridSeed, setHomeGridSeed] = useState(null);
  const handleHeroSearch = (e) => {
    if (e) e.preventDefault();
    setHomeGridSeed({ subject: heroSubject, level: heroLevel, class: heroClass, at: Date.now() });
    scrollToHomeSection('marketplace');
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
    // The directory has a real URL (/tutors) so its link carries its own
    // preview card; keep the address bar on it.
    if (window.location.pathname !== '/tutors') window.history.pushState({}, '', '/tutors');
    setCurrentView('tutors');
    setIsMobileMenuOpen(false);
    setTimeout(() => {
      const el = document.getElementById('directory');
      if (el) el.scrollIntoView({ behavior: 'smooth' });
      ScrollTrigger.refresh();
    }, 80);
  };

  // Browse-grid entry (8 Dec 2026, homepage design replacement): a
  // subjects / skills / exam card hands the full directory a one-shot
  // seed — { subject } or { examBody } — through the directory's own
  // seed machinery, then opens the directory view on it, the same
  // landing handleViewAllTutors performs. Each click carries a fresh
  // `at` identity so the seed applies exactly once per click.
  const [directorySeed, setDirectorySeed] = useState(null);
  // Subject tile counts (SabiTeach adoption, 9 Dec 2026): live counts
  // of publicly displayed teachers per subject, computed from the
  // same pool the directory shows — the teachers state is the
  // GET /api/teachers list, which returns only publicly displayed
  // teachers (complete + approved + not hidden) — using the
  // directory's own matching rule: exact subject name,
  // case-insensitive. A subject with no displayed teacher gets NO
  // count entry, so its tile renders no count — never a zero.
  const subjectTeacherCounts = {};
  for (const subject of SCHOOL_SUBJECT_CARDS) {
    const wanted = subject.toLowerCase();
    const n = teachers.filter(t => Array.isArray(t.subjects) && t.subjects.some(s => String(s).toLowerCase() === wanted)).length;
    if (n > 0) subjectTeacherCounts[subject] = n;
  }
  const handleBrowseDirectory = (seed) => {
    setDirectorySeed({ ...seed, at: Date.now() });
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

    if (cleanUser.role === 'Teacher') {
      // Emmanuel's rule (13 Dec 2026): signup/login lands on the
      // dashboard view, where the onboarding gate sends an incomplete
      // application straight into completion (all 7 stages) and a
      // complete teacher straight to their dashboard.
      setIsTutorOnboarding(false);
      setTeacherGate(null);
    }
    // Emmanuel's rule (4 Dec 2026): after ANY successful login or
    // registration — email or Google, every role (Admin, Teacher, Parent,
    // Student) — land directly on that role's dashboard. No homepage
    // stop, no "GO TO DASHBOARD" click. (This generalises the earlier
    // per-role rules: teachers 1 Dec, new parents 30 Nov.) Browsing the
    // public site afterwards stays one header toggle away, and a pending
    // booking intent still takes precedence (handled above).
    setCurrentView('dashboard');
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
      // Wallet-only booking (Emmanuel, 3 Dec 2026): every booking —
      // single lesson, package or term series — is confirmed against
      // the wallet via /sessions/book below. There is no card branch:
      // the old pay-by-card route initialized a session_booking charge
      // at /payments/checkout, which the server now refuses
      // (WALLET_ONLY_BOOKING). Card remains a way to FUND the wallet
      // (handleTopupWallet) and to pay for Academy certification.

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
          // are wallet-only — as is every booking since 3 Dec 2026.
          ...(options.recurrence ? { recurrence: options.recurrence } : {}),
          // Monthly bundle tier + sibling discount (8 Dec 2026): the
          // server prices these from the canonical table
          // (src/utils/bundlePackages.js) — until now the modal sent
          // neither, so the displayed bundle price was never the
          // charged price. Forwarded verbatim from the modal's options.
          ...(options.bookingType ? { bookingType: options.bookingType } : {}),
          ...(options.bookingType === 'package' && options.selectedPackage ? { selectedPackage: options.selectedPackage } : {}),
          ...(options.isSiblingBundle ? { isSiblingBundle: true } : {}),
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

  // NOTE (3 Dec 2026): the GSAP scroll entrances for the trust
  // manifesto were removed together with the Vetting Trust Manifesto
  // section itself (Emmanuel's homepage-removals directive, 3 Dec 2026).


  return (
    <div className="relative min-h-screen bg-brand-cream text-brand-charcoal overflow-x-hidden selection:bg-concept-green selection:text-white">
      


      {/* Header Navbar — concept visual match (7 Dec 2026): white
          bar, centred concept nav (Find Tutors · Beyond Classroom ·
          For Parents · For Teachers · Admin) and a dark-green Sign
          In pill. The concept's bold dark-green "Eduvistar" text
          wordmark was replaced the same day by the real EduVistar
          logo (BrandLogo lockup) on Emmanuel's instruction ("use our
          eduvistar logo") — see the wordmark mount below. The
          4 Dec mobile acceptance guarantees are unchanged: the
          hamburger and — for logged-in users — the avatar account
          button are ALWAYS rendered below lg (never hidden), with
          44px+ tap targets; Log out lives in the avatar menu AND in
          the drawer. Logged out, Sign In is visible in the bar
          itself on mobile; Sign Up lives in the drawer. The logged-in
          cluster (bell, dashboard, logout) keeps every control it
          had, restyled into the same white/green language. */}
      <nav className="w-full bg-white/95 backdrop-blur text-brand-charcoal border-b border-black/10 z-50 sticky top-0">
        <div className="max-w-7xl mx-auto px-4 max-[359px]:px-2 sm:px-6 lg:px-8 xl:px-12">
          <div className="relative flex items-center justify-between gap-3 max-[359px]:gap-1.5 min-h-[76px] py-3">
            <div
              onClick={() => {
                setIsMobileMenuOpen(false);
                setIsAccountMenuOpen(false);
                setCurrentView('home');
              }}
              className="cursor-pointer select-none shrink-0 max-[359px]:scale-[0.85] max-[359px]:origin-left max-[359px]:-mr-6"
            >
              {/* The real EduVistar logo (BrandLogo lockup: emblem +
                  EDUVISTA / AFRICA) restored in place of the concept
                  text wordmark (Emmanuel, 7 Dec 2026: "use our
                  eduvistar logo"). Two mounts, the same pattern as
                  the header's selector pairs: the full lockup from lg
                  up; below lg the compact lockup (same emblem and
                  stacked text, smaller) — the full lockup plus the
                  sign-in/account cluster and the hamburger provably
                  overflows small phones. Both mounts link home via
                  this wrapper's onClick, exactly as the wordmark
                  did. */}
              <span className="hidden 2xl:block">
                <BrandLogo className="h-11" />
              </span>
              <span className="block 2xl:hidden">
                <BrandLogo compact className="h-9" />
              </span>
            </div>

            {/* Desktop public nav links — concept header (visual
                match, 7 Dec 2026): centred text nav in the AI Studio
                concept's arrangement. Every item lands somewhere
                real: Find Tutors opens the full directory view;
                Beyond Classroom / For Parents / For Teachers scroll
                to the homepage sections that carry those audiences
                (the diaspora strip, the trust trio, the teacher
                pitch); Admin opens the admin dashboard for an admin
                user and the sign-in modal for everyone else (admins
                sign in there — never a dead link). */}
            <div className="hidden xl:flex flex-1 items-center justify-center gap-4 2xl:gap-9 min-w-0 overflow-hidden font-sans font-medium text-[13px] 2xl:text-[15px] text-brand-charcoal/85">
              <button
                type="button"
                onClick={handleViewAllTutors}
                className="hover:text-concept-green transition-colors cursor-pointer py-2 whitespace-nowrap"
              >
                Find Tutors
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('beyond-classroom')}
                className="hover:text-concept-green transition-colors cursor-pointer py-2 whitespace-nowrap"
              >
                Beyond Classroom
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('for-parents')}
                className="hover:text-concept-green transition-colors cursor-pointer py-2 whitespace-nowrap"
              >
                For Parents
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('for-teachers')}
                className="hover:text-concept-green transition-colors cursor-pointer py-2 whitespace-nowrap"
              >
                For Teachers
              </button>
              <button
                type="button"
                onClick={() => {
                  if (currentUser?.role === 'Admin') {
                    setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard');
                  } else {
                    setAuthTab('login');
                    setIsAuthOpen(true);
                  }
                }}
                className="hover:text-concept-green transition-colors cursor-pointer py-2 whitespace-nowrap"
              >
                Admin
              </button>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Desktop selectors (hidden on mobile/tablet) — compact
                dropdown buttons (Emmanuel, 4 Dec 2026: "language
                switcher and currency selector collapse into a drop
                down"). The segmented EN/FR/SW pill and the long
                "CHOOSE YOUR PREFERRED CURRENCY:" label were the two
                widest items in the bar; together they pushed LOGOUT
                past the right edge. Each is now one small button that
                opens a menu (same pattern as the account menu:
                overlay click-away + Esc to close, 44px targets).
                This pair is xl+ only; the same two dropdowns are
                mirrored for smaller screens further down (in the bar
                from 540px to lg, and on the slim header row under
                the bar below 540px) — 7 Dec 2026, so the selectors
                are never hidden behind a menu again. */}
            <div className="hidden xl:flex items-center gap-2">
              <LanguageSwitcher lang={lang} onChange={handleLangChange} open={isLangMenuOpen} setOpen={setIsLangMenuOpen} onOpen={() => setIsCurrencyMenuOpen(false)} />

              {/* Currency dropdown */}
              <div
                className="relative"
                onKeyDown={(e) => { if (e.key === 'Escape') setIsCurrencyMenuOpen(false); }}
              >
                <button
                  type="button"
                  onClick={() => { setIsCurrencyMenuOpen(!isCurrencyMenuOpen); setIsLangMenuOpen(false); }}
                  className="min-h-[44px] px-3 rounded-full bg-white hover:bg-concept-mist border border-black/15 hover:border-black/30 flex items-center gap-1.5 font-mono text-[11px] font-bold text-brand-charcoal cursor-pointer transition-all"
                  aria-label="Preferred Currency"
                  aria-haspopup="menu"
                  aria-expanded={isCurrencyMenuOpen}
                >
                  {[
                    { code: 'NGN', label: '₦ NGN' },
                    { code: 'USD', label: '$ USD' },
                    { code: 'GBP', label: '£ GBP' },
                    { code: 'EUR', label: '€ EUR' },
                    { code: 'GHS', label: '₵ GHS' },
                    { code: 'CAD', label: '$ CAD' }
                  ].find(curr => curr.code === selectedCurrency)?.label || selectedCurrency}
                  <ChevronDown className={`w-3.5 h-3.5 text-brand-charcoal/50 transition-transform duration-200 ${isCurrencyMenuOpen ? 'rotate-180' : ''}`} />
                </button>
                {isCurrencyMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsCurrencyMenuOpen(false)} />
                    <div className="absolute right-0 mt-2 w-48 bg-white border border-brand-moss/10 rounded-2xl p-2 shadow-2xl z-50 animate-fade-in text-brand-charcoal" role="menu" aria-label="Preferred Currency">
                      {[
                        { code: 'NGN', label: '₦ NGN' },
                        { code: 'USD', label: '$ USD' },
                        { code: 'GBP', label: '£ GBP' },
                        { code: 'EUR', label: '€ EUR' },
                        { code: 'GHS', label: '₵ GHS' },
                        { code: 'CAD', label: '$ CAD' }
                      ].map(curr => (
                        <button
                          key={curr.code}
                          type="button"
                          role="menuitem"
                          onClick={() => { handleCurrencyChange(curr.code); setIsCurrencyMenuOpen(false); }}
                          className={`w-full text-left px-3 min-h-[44px] rounded-xl font-sans text-sm font-semibold flex items-center gap-2.5 cursor-pointer ${selectedCurrency === curr.code ? 'bg-brand-cream/60 text-brand-moss' : 'text-brand-charcoal hover:bg-brand-cream/50'}`}
                        >
                          <span className="font-mono text-[12px] font-bold">{curr.label}</span>
                          {selectedCurrency === curr.code && <CheckCircle2 className="w-4 h-4 ml-auto text-concept-green" />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Mobile selector cluster — the same two dropdowns in
                the bar itself (Emmanuel, 7 Dec 2026: "can the
                currency selector not be hidden?"). They toggle the
                same menus and state as the desktop pair above; only
                the mount is new. In the bar from 540px to lg: below
                540px the bar has no room beside the wordmark, the
                sign-in pill and the hamburger, so the identical
                pair renders on the slim header row under the bar
                instead (next mount, after the bar). Desktop keeps
                the xl+ pair above; lg is deliberately unchanged. */}
            <div className="hidden min-[540px]:flex xl:hidden items-center gap-2">
              <LanguageSwitcher lang={lang} onChange={handleLangChange} open={isLangMenuOpen} setOpen={setIsLangMenuOpen} onOpen={() => setIsCurrencyMenuOpen(false)} />

              {/* Currency dropdown (mobile bar) */}
              <div
                className="relative"
                onKeyDown={(e) => { if (e.key === 'Escape') setIsCurrencyMenuOpen(false); }}
              >
                <button
                  type="button"
                  onClick={() => { setIsCurrencyMenuOpen(!isCurrencyMenuOpen); setIsLangMenuOpen(false); }}
                  className="min-h-[44px] px-3 rounded-full bg-white hover:bg-concept-mist border border-black/15 hover:border-black/30 flex items-center gap-1.5 font-mono text-[11px] font-bold text-brand-charcoal cursor-pointer transition-all"
                  aria-label="Preferred Currency"
                  aria-haspopup="menu"
                  aria-expanded={isCurrencyMenuOpen}
                >
                  {[
                    { code: 'NGN', label: '₦ NGN' },
                    { code: 'USD', label: '$ USD' },
                    { code: 'GBP', label: '£ GBP' },
                    { code: 'EUR', label: '€ EUR' },
                    { code: 'GHS', label: '₵ GHS' },
                    { code: 'CAD', label: '$ CAD' }
                  ].find(curr => curr.code === selectedCurrency)?.label || selectedCurrency}
                  <ChevronDown className={`w-3.5 h-3.5 text-brand-charcoal/50 transition-transform duration-200 ${isCurrencyMenuOpen ? 'rotate-180' : ''}`} />
                </button>
                {isCurrencyMenuOpen && (
                  <>
                    <div className="fixed inset-0 z-40" onClick={() => setIsCurrencyMenuOpen(false)} />
                    <div className="absolute right-0 mt-2 w-48 bg-white border border-brand-moss/10 rounded-2xl p-2 shadow-2xl z-50 animate-fade-in text-brand-charcoal" role="menu" aria-label="Preferred Currency">
                      {[
                        { code: 'NGN', label: '₦ NGN' },
                        { code: 'USD', label: '$ USD' },
                        { code: 'GBP', label: '£ GBP' },
                        { code: 'EUR', label: '€ EUR' },
                        { code: 'GHS', label: '₵ GHS' },
                        { code: 'CAD', label: '$ CAD' }
                      ].map(curr => (
                        <button
                          key={curr.code}
                          type="button"
                          role="menuitem"
                          onClick={() => { handleCurrencyChange(curr.code); setIsCurrencyMenuOpen(false); }}
                          className={`w-full text-left px-3 min-h-[44px] rounded-xl font-sans text-sm font-semibold flex items-center gap-2.5 cursor-pointer ${selectedCurrency === curr.code ? 'bg-brand-cream/60 text-brand-moss' : 'text-brand-charcoal hover:bg-brand-cream/50'}`}
                        >
                          <span className="font-mono text-[12px] font-bold">{curr.label}</span>
                          {selectedCurrency === curr.code && <CheckCircle2 className="w-4 h-4 ml-auto text-concept-green" />}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>

              {currentUser ? (
                <div className="flex items-center gap-2 sm:gap-3">
                {/* Notification Bell Icon */}
                <div className="relative">
                  <button
                    onClick={() => setShowNotificationsDropdown(!showNotificationsDropdown)}
                    className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full relative transition-colors text-brand-charcoal hover:bg-concept-mist"
                  >
                    <Bell className="w-4.5 h-4.5" />
                    {unreadCount > 0 && (
                      <span className="absolute top-0.5 right-0.5 min-w-[18px] h-[18px] px-1 bg-concept-green text-white font-sans text-[10px] font-bold leading-none rounded-full border border-white flex items-center justify-center">
                        {unreadCount > 9 ? '9+' : unreadCount}
                      </span>
                    )}
                  </button>
                  
                  {/* Notifications Dropdown — mobile-first (4 Dec
                      2026): at phone widths the bell sits ~150px from
                      the right edge, so a w-80 panel right-aligned to
                      it ran ~90px off the LEFT edge of a 360px screen
                      and was clipped. Below sm the panel pins to the
                      viewport instead — inset-x-4 under the header;
                      desktop keeps the anchored dropdown as settled. */}
                  {showNotificationsDropdown && (
                    <div className="absolute right-0 mt-3 w-80 max-sm:fixed max-sm:left-4 max-sm:right-4 max-sm:top-[6.5rem] max-sm:w-auto max-sm:mt-0 bg-white border border-brand-moss/10 rounded-[1.5rem] p-4 shadow-xl z-50 animate-fade-in text-brand-charcoal">
                      <div className="flex justify-between items-center border-b border-brand-moss/5 pb-2 mb-3">
                        <span className="font-heading font-bold text-xs text-brand-moss">Notifications</span>
                        {unreadCount > 0 && (
                          <button 
                            onClick={handleMarkAllNotificationsRead}
                            className="font-mono text-[9px] uppercase tracking-wider text-concept-green font-bold hover:underline"
                          >
                            Mark all read
                          </button>
                        )}
                      </div>
                      
                      <div className="max-h-60 overflow-y-auto space-y-2.5 pr-1">
                        {notifications.length === 0 ? (
                          <div className="text-center font-sans text-brand-charcoal/40 text-xs py-6">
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
                                <span className="font-mono text-[9px] text-brand-charcoal/40 uppercase">
                                  {notif.type.replace('_', ' ')}
                                </span>
                              </div>
                              <p className="font-sans text-xs text-brand-charcoal/80 leading-relaxed whitespace-pre-line">
                                {notif.body}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>

                  {/* Desktop user cluster (unchanged controls) */}
                  <div className="hidden xl:flex items-center gap-2 2xl:gap-3">
                <div className="hidden 2xl:flex flex-col text-right min-w-0">
                  <span className="text-[10px] font-bold text-brand-charcoal max-w-[150px] truncate">
                    {currentUser.displayName}
                  </span>
                  <span className="text-[8px] font-mono opacity-70 uppercase tracking-widest text-concept-green">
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
                    className="hidden xl:flex btn-magnetic bg-concept-green hover:bg-concept-deep text-white font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full items-center gap-1.5 shadow-md shadow-concept-green/20 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 animate-pulse" />
                    Register as a Tutor
                  </button>
                )}

                {currentUser.role === 'Admin' ? (
                  <button
                    type="button"
                    onClick={() => setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard')}
                    className="hidden xl:flex btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-3 2xl:px-4 rounded-full bg-concept-green hover:bg-concept-deep text-white items-center gap-1.5 whitespace-nowrap shadow-md shadow-concept-green/20 cursor-pointer"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    {currentView === 'dashboard' ? 'Back to Public Site' : 'Admin Dashboard'}
                  </button>
                ) : (
                  currentView === 'dashboard' ? (
                    <button
                      onClick={handleBackToHome}
                      className="hidden xl:inline-block btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full border border-concept-green text-concept-green hover:bg-concept-green hover:text-white"
                    >
                      Back to Home
                    </button>
                  ) : (
                    <button
                      onClick={() => setCurrentView('dashboard')}
                      className="hidden xl:inline-block btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full bg-concept-green text-white hover:bg-concept-deep"
                    >
                      Go to Dashboard
                    </button>
                  )
                )}

                <button
                  onClick={handleLogout}
                  className="hidden xl:inline-block btn-magnetic font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full border bg-white border-black/15 text-brand-charcoal hover:bg-concept-green hover:border-concept-green hover:text-white"
                >
                  Logout
                </button>
                  </div>

                  {/* Mobile account button — always rendered below lg:
                      avatar with the user's initials, opening a small
                      menu with Dashboard + Log out. */}
                  <div className="relative xl:hidden">
                    <button
                      type="button"
                      onClick={() => setIsAccountMenuOpen(!isAccountMenuOpen)}
                      className="min-w-[44px] min-h-[44px] px-2 rounded-full bg-concept-mist hover:bg-concept-green/10 border border-black/10 flex items-center justify-center gap-1 cursor-pointer"
                      aria-label="Account menu"
                      aria-expanded={isAccountMenuOpen}
                    >
                      <span className="w-7 h-7 rounded-full bg-concept-green text-white flex items-center justify-center font-heading font-bold text-[11px]">
                        {(currentUser.displayName || 'U').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}
                      </span>
                      <ChevronDown className={`w-3.5 h-3.5 max-[359px]:hidden transition-transform duration-200 ${isAccountMenuOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {isAccountMenuOpen && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setIsAccountMenuOpen(false)} />
                        <div className="absolute right-0 mt-2 w-60 bg-white border border-brand-moss/10 rounded-2xl p-2 shadow-2xl z-50 animate-fade-in text-brand-charcoal">
                          <div className="px-3 py-2.5 border-b border-brand-moss/5">
                            <span className="text-xs font-bold text-brand-charcoal block truncate">{currentUser.displayName}</span>
                            <span className="text-[9px] font-mono opacity-70 uppercase tracking-widest text-concept-green block mt-0.5">{currentUser.role}</span>
                          </div>
                          {currentUser.role === 'Admin' ? (
                            <button
                              type="button"
                              onClick={() => { setIsAccountMenuOpen(false); setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard'); }}
                              className="w-full text-left px-3 min-h-[44px] rounded-xl hover:bg-brand-cream/50 font-sans text-sm font-semibold text-brand-moss flex items-center gap-2 cursor-pointer"
                            >
                              <Shield className="w-4 h-4" />
                              {currentView === 'dashboard' ? 'Back to Public Site' : 'Admin Dashboard'}
                            </button>
                          ) : currentView === 'dashboard' ? (
                            <button
                              type="button"
                              onClick={() => { setIsAccountMenuOpen(false); handleBackToHome(); }}
                              className="w-full text-left px-3 min-h-[44px] rounded-xl hover:bg-brand-cream/50 font-sans text-sm font-semibold text-brand-moss flex items-center gap-2 cursor-pointer"
                            >
                              <ArrowLeft className="w-4 h-4" />
                              Back to Home
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => { setIsAccountMenuOpen(false); setCurrentView('dashboard'); }}
                              className="w-full text-left px-3 min-h-[44px] rounded-xl hover:bg-brand-cream/50 font-sans text-sm font-semibold text-brand-moss flex items-center gap-2 cursor-pointer"
                            >
                              <LayoutDashboard className="w-4 h-4" />
                              Go to Dashboard
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={handleLogout}
                            className="w-full text-left px-3 min-h-[44px] rounded-xl hover:bg-brand-cream/50 font-sans text-sm font-semibold text-brand-clay flex items-center gap-2 cursor-pointer"
                          >
                            <LogOut className="w-4 h-4" />
                            Log out
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <div className="hidden xl:flex items-center gap-2 2xl:gap-3">
                    {/* Concept header (visual match, 7 Dec 2026): one
                        dark-green pill — Sign In. Registration stays
                        one tap away inside the auth modal's tabs and
                        in the mobile drawer. */}
                    <button
                      type="button"
                      onClick={() => {
                      setAuthTab('login');
                      setAuthRole('Parent');
                      setIsAuthOpen(true);
                      }}
                      className="btn-magnetic font-sans text-xs uppercase tracking-wider font-bold py-2.5 px-6 rounded-full bg-concept-green text-white hover:bg-concept-deep shadow-md shadow-concept-green/20"
                    >
                      Sign In
                    </button>
                  </div>

                  {/* Mobile Log In — visible in the bar, no menu needed */}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthTab('login');
                      setIsAuthOpen(true);
                    }}
                    className="flex xl:hidden items-center gap-1.5 min-h-[44px] px-4 rounded-full font-sans text-[11px] font-bold uppercase tracking-wider text-white bg-concept-green hover:bg-concept-deep transition-all shrink-0 cursor-pointer"
                  >
                    <User className="w-3.5 h-3.5 text-white" />
                    <span>Sign In</span>
                  </button>
                </>
              )}

              {/* Mobile hamburger — always rendered below lg */}
              <button
                onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
                className="xl:hidden min-w-[44px] min-h-[44px] p-2 rounded-full text-brand-charcoal hover:bg-concept-mist transition-colors z-50 focus:outline-none flex items-center justify-center cursor-pointer"
                aria-label="Toggle Menu"
                aria-expanded={isMobileMenuOpen}
              >
                {isMobileMenuOpen ? <X className="w-6 h-6" /> : <Menu className="w-6 h-6" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile selector row — below 540px the bar itself has no
            room for the selector pair beside the wordmark, the
            sign-in pill and the hamburger, so the pair lives on
            this slim row inside the header instead: always visible,
            no menu to open first (Emmanuel, 7 Dec 2026). From
            540px the pair moves into the bar (mount above); the
            drawer keeps its own labelled selects as a third
            route. Same menus, same state as the desktop pair. */}
        <div className="min-[540px]:hidden border-t border-black/5">
          <div className="max-w-7xl mx-auto px-4 max-[359px]:px-2 flex items-center justify-end gap-2 py-1.5">
            <LanguageSwitcher lang={lang} onChange={handleLangChange} open={isLangMenuOpen} setOpen={setIsLangMenuOpen} onOpen={() => setIsCurrencyMenuOpen(false)} />

              {/* Currency dropdown (mobile selector row) */}
            <div
              className="relative"
              onKeyDown={(e) => { if (e.key === 'Escape') setIsCurrencyMenuOpen(false); }}
            >
              <button
                type="button"
                onClick={() => { setIsCurrencyMenuOpen(!isCurrencyMenuOpen); setIsLangMenuOpen(false); }}
                className="min-h-[44px] px-3 rounded-full bg-white hover:bg-concept-mist border border-black/15 hover:border-black/30 flex items-center gap-1.5 font-mono text-[11px] font-bold text-brand-charcoal cursor-pointer transition-all"
                aria-label="Preferred Currency"
                aria-haspopup="menu"
                aria-expanded={isCurrencyMenuOpen}
              >
                {[
                  { code: 'NGN', label: '₦ NGN' },
                  { code: 'USD', label: '$ USD' },
                  { code: 'GBP', label: '£ GBP' },
                  { code: 'EUR', label: '€ EUR' },
                  { code: 'GHS', label: '₵ GHS' },
                  { code: 'CAD', label: '$ CAD' }
                ].find(curr => curr.code === selectedCurrency)?.label || selectedCurrency}
                <ChevronDown className={`w-3.5 h-3.5 text-brand-charcoal/50 transition-transform duration-200 ${isCurrencyMenuOpen ? 'rotate-180' : ''}`} />
              </button>
              {isCurrencyMenuOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setIsCurrencyMenuOpen(false)} />
                  <div className="absolute right-0 mt-2 w-48 bg-white border border-brand-moss/10 rounded-2xl p-2 shadow-2xl z-50 animate-fade-in text-brand-charcoal" role="menu" aria-label="Preferred Currency">
                    {[
                      { code: 'NGN', label: '₦ NGN' },
                      { code: 'USD', label: '$ USD' },
                      { code: 'GBP', label: '£ GBP' },
                      { code: 'EUR', label: '€ EUR' },
                      { code: 'GHS', label: '₵ GHS' },
                      { code: 'CAD', label: '$ CAD' }
                    ].map(curr => (
                      <button
                        key={curr.code}
                        type="button"
                        role="menuitem"
                        onClick={() => { handleCurrencyChange(curr.code); setIsCurrencyMenuOpen(false); }}
                        className={`w-full text-left px-3 min-h-[44px] rounded-xl font-sans text-sm font-semibold flex items-center gap-2.5 cursor-pointer ${selectedCurrency === curr.code ? 'bg-brand-cream/60 text-brand-moss' : 'text-brand-charcoal hover:bg-brand-cream/50'}`}
                      >
                        <span className="font-mono text-[12px] font-bold">{curr.label}</span>
                        {selectedCurrency === curr.code && <CheckCircle2 className="w-4 h-4 ml-auto text-concept-green" />}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Mobile menu drawer — nav links, then the account actions
            (Dashboard + Log out when signed in; Sign Up + Log In when
            signed out), then the visibly labelled language/currency
            row. Every row is a 44px+ tap target. */}
        {isMobileMenuOpen && (
          <div className="xl:hidden border-t border-black/10 animate-slide-down bg-white">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col gap-1">
              <button
                type="button"
                onClick={() => scrollToHomeSection('marketplace')}
                className="min-h-[48px] flex items-center font-sans font-semibold text-sm text-brand-charcoal/90 hover:text-concept-green transition-colors text-left cursor-pointer"
              >
                Find a Tutor
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('how-it-works')}
                className="min-h-[48px] flex items-center font-sans font-semibold text-sm text-brand-charcoal/90 hover:text-concept-green transition-colors text-left cursor-pointer"
              >
                How It Works
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('beyond-classroom')}
                className="min-h-[48px] flex items-center font-sans font-semibold text-sm text-brand-charcoal/90 hover:text-concept-green transition-colors text-left cursor-pointer"
              >
                Beyond Classroom
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('for-parents')}
                className="min-h-[48px] flex items-center font-sans font-semibold text-sm text-brand-charcoal/90 hover:text-concept-green transition-colors text-left cursor-pointer"
              >
                For Parents
              </button>
              <button
                type="button"
                onClick={() => scrollToHomeSection('for-teachers')}
                className="min-h-[48px] flex items-center font-sans font-semibold text-sm text-brand-charcoal/90 hover:text-concept-green transition-colors text-left cursor-pointer"
              >
                For Teachers
              </button>
              {(!currentUser || !hasCapability(currentUser, 'Teacher')) && (
                <button
                  type="button"
                  onClick={() => { setIsMobileMenuOpen(false); handleOpenTeacherSignup(); }}
                  className="min-h-[48px] flex items-center font-sans font-semibold text-sm text-brand-charcoal/90 hover:text-concept-green transition-colors text-left cursor-pointer"
                >
                  Become a Tutor
                </button>
              )}

              <div className="flex flex-col gap-2.5 border-t border-black/10 pt-4 mt-2">
                {currentUser ? (
                  <>
                    <div className="bg-concept-mist rounded-2xl p-3 flex flex-col">
                      <span className="text-xs font-bold text-brand-charcoal">{currentUser.displayName}</span>
                      <span className="text-[9px] font-mono opacity-70 uppercase tracking-widest text-concept-green mt-0.5">{currentUser.role}</span>
                    </div>
                    {(currentUser.role === 'Teacher' || (hasCapability(currentUser, 'Parent') && !hasCapability(currentUser, 'Teacher'))) && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          setIsTutorOnboarding(true);
                          setCurrentView('dashboard');
                        }}
                        className="bg-concept-green hover:bg-concept-deep text-white font-sans text-xs uppercase tracking-wider font-bold min-h-[48px] py-3 px-4 rounded-xl flex items-center justify-center gap-1.5 text-center shadow-md cursor-pointer"
                      >
                        <Sparkles className="w-4 h-4" />
                        Register as a Tutor
                      </button>
                    )}
                    {currentUser.role === 'Admin' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          setCurrentView(currentView === 'dashboard' ? 'home' : 'dashboard');
                        }}
                        className="w-full font-sans text-xs uppercase tracking-wider font-bold min-h-[48px] py-3 px-4 rounded-xl bg-concept-green text-white hover:bg-concept-deep text-center flex items-center justify-center gap-2 shadow-md cursor-pointer"
                      >
                        <Shield className="w-4 h-4" />
                        {currentView === 'dashboard' ? 'Back to Public Site' : 'Open Admin Dashboard'}
                      </button>
                    ) : currentView === 'dashboard' ? (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          handleBackToHome();
                        }}
                        className="w-full font-sans text-xs uppercase tracking-wider font-bold min-h-[48px] py-3 px-4 rounded-xl border border-concept-green text-concept-green hover:bg-concept-green hover:text-white text-center cursor-pointer"
                      >
                        Back to Home
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setIsMobileMenuOpen(false);
                          setCurrentView('dashboard');
                        }}
                        className="w-full font-sans text-xs uppercase tracking-wider font-bold min-h-[48px] py-3 px-4 rounded-xl bg-concept-green text-white hover:bg-concept-deep text-center cursor-pointer"
                      >
                        Go to Dashboard
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="w-full font-sans text-xs uppercase tracking-wider font-bold min-h-[48px] py-3 px-4 rounded-xl bg-white border border-black/15 text-brand-charcoal hover:bg-concept-mist text-center flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      Log out
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setAuthTab('register');
                        setAuthRole('Parent');
                        setIsAuthOpen(true);
                      }}
                      className="w-full font-sans text-xs uppercase tracking-wider font-bold min-h-[48px] py-3.5 px-4 rounded-xl bg-concept-green text-white hover:bg-concept-deep text-center cursor-pointer"
                    >
                      Sign Up
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setAuthTab('login');
                        setIsAuthOpen(true);
                      }}
                      className="w-full font-sans text-sm font-semibold text-concept-green hover:text-concept-deep text-center min-h-[48px] py-2.5 cursor-pointer"
                    >
                      Log In
                    </button>
                  </div>
                )}
              </div>

            {/* Language & Currency — visibly labelled selects
                (7 Dec 2026: the old 9px micro-labels at 40% opacity
                were effectively invisible; the labels are now full
                words at a readable size and strength). */}
            <div className="flex items-center gap-4 border-t border-black/5 pt-4">
              <label className="flex items-center gap-1.5">
                <span className="font-sans text-[11px] font-semibold text-brand-charcoal/70">Language</span>
                <select
                  value={lang}
                  onChange={(e) => handleLangChange(e.target.value)}
                  className="bg-transparent border border-black/15 rounded-lg py-1 px-1.5 max-sm:min-h-[44px] text-[11px] font-semibold text-brand-charcoal/80 outline-none cursor-pointer"
                  aria-label="Language"
                >
                  <option value="en" className="text-brand-charcoal bg-white">English</option>
                  <option value="fr" className="text-brand-charcoal bg-white">Français</option>
                  <option value="sw" className="text-brand-charcoal bg-white">Kiswahili</option>
                </select>
              </label>
              <label className="flex items-center gap-1.5">
                <span className="font-sans text-[11px] font-semibold text-brand-charcoal/70">Currency</span>
                <select
                  value={selectedCurrency}
                  onChange={(e) => handleCurrencyChange(e.target.value)}
                  className="bg-transparent border border-black/15 rounded-lg py-1 px-1.5 max-sm:min-h-[44px] text-[11px] font-semibold text-brand-charcoal/80 outline-none cursor-pointer"
                  aria-label="Currency"
                >
                  {['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'CAD'].map(curr => (
                    <option key={curr} value={curr} className="text-brand-charcoal bg-white">{curr}</option>
                  ))}
                </select>
              </label>
            </div>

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
              onBookGroupClass={handleBookGroupClass}
              selectedCurrency={selectedCurrency}
              formatCurrency={formatCurrency}
              convertMinor={convertMinor}
              bookedSessions={bookedSessions}
              viewerInternational={viewerInternational}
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
                onComplete={handleOnboardingComplete}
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
                      className={`font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full cursor-pointer transition-all max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center max-sm:justify-center ${effectiveRole === 'Parent' ? 'bg-brand-moss text-white shadow-md' : 'text-brand-moss hover:bg-white/60'}`}
                    >
                      Parent View
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveView('Teacher')}
                      className={`font-sans text-[10px] uppercase tracking-wider font-bold py-2 px-4 rounded-full cursor-pointer transition-all max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center max-sm:justify-center ${effectiveRole === 'Teacher' ? 'bg-brand-moss text-white shadow-md' : 'text-brand-moss hover:bg-white/60'}`}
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
                    !teacherGate || teacherGate.uid !== currentUser.uid || teacherGate.status === 'checking' ? (
                      <LoadingFallback />
                    ) : teacherGate.status === 'error' ? (
                      <div className="max-w-md mx-auto text-center bg-white border border-concept-deep/10 rounded-3xl p-8 shadow-sm">
                        <h2 className="font-heading font-bold text-lg text-concept-deep mb-2">We could not check your application</h2>
                        <p className="font-sans text-sm text-concept-ink/70 mb-6">Your teacher dashboard opens once your application is complete. Check your connection and try again — your saved progress is safe.</p>
                        <div className="flex flex-wrap justify-center gap-3">
                          <button type="button" onClick={() => { setTeacherGate({ uid: currentUser.uid, status: 'checking' }); checkTeacherGate(currentUser.uid); }} className="min-h-[48px] px-6 rounded-full bg-[#104760] text-white font-sans font-bold text-sm cursor-pointer">Try again</button>
                          <button type="button" onClick={() => setCurrentView('home')} className="min-h-[48px] px-6 rounded-full bg-[#EEF4F8] text-concept-deep font-sans font-bold text-sm cursor-pointer">Back to Home</button>
                        </div>
                      </div>
                    ) : teacherGate.status === 'incomplete' ? (
                      <TeacherOnboarding
                        currentUser={currentUser}
                        onComplete={handleOnboardingComplete}
                        onBack={() => setCurrentView('home')}
                      />
                    ) : (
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
                    )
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
                onBookGroupClass={handleBookGroupClass}
                formatCurrency={formatCurrency}
                convertMinor={convertMinor}
                onTeacherSelect={handleTutorProfileSelect}
                onWatchVideo={(teacher) => setWatchingTeacherVideo(teacher)}
                onRequestTutor={(seed) => openRequestTutor(seed)}
                viewerInternational={viewerInternational}
              />
            </Suspense>
          </div>
        )}
        <div className={(currentUser && currentView === 'dashboard') || currentView === 'tutors' ? 'hidden' : ''}>
          {/* December holiday banner (homepage redesign, 7 Dec 2026,
              modelled on the reference concept's top strip): one line,
              one true offer — holiday bookings are open. The reference
              advertised invented "skills camp" packages with invented
              prices; this banner promotes only what is real (booking
              the live tutors below for the holiday weeks) and routes
              into the grid. Seasonal copy: retire it when the January
              term starts. */}
          <div className="bg-kid-plum text-white px-6 py-3.5">
            <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-center gap-1.5 sm:gap-4 text-center">
              <p className="font-sans text-xs sm:text-sm leading-relaxed flex items-center justify-center gap-2">
                <Calendar className="w-4 h-4 text-kid-gold shrink-0" />
                <span>
                  <strong className="font-heading font-bold text-kid-gold">December holiday bookings are open.</strong>{' '}
                  Schools break up this month — line up your child&apos;s holiday tutor now.
                </span>
              </p>
              <button
                type="button"
                onClick={() => scrollToHomeSection('marketplace')}
                className="shrink-0 font-sans font-bold text-xs sm:text-sm text-kid-sun underline underline-offset-4 hover:text-white transition-colors cursor-pointer py-1"
              >
                Find a tutor
              </button>
            </div>
          </div>

          {/* Hero — design replacement (Emmanuel, 8 Dec 2026: the new
          AI Studio concept's hero panel, re-skinned in his
          child-friendly palette): a bright violet panel — gold
          eyebrow, the headline in white, the sunny-yellow pill CTA,
          a "Learn how it works" link into the steps, the real
          search bar, and the hero photo as a rounded card at the
          panel's foot. EVERY line of copy is the homepage's own,
          unchanged: the headline is Emmanuel's sentence of 7 Dec
          2026 (i18n heroTitleFirst/Second), the pill CTA his
          wording ("Find an Extraordinary Online Tutor"), the photo
          the concept scene already in use (a parent learning with
          her children on laptops — generic scene imagery from his
          concept site, depicting no EduVistar tutor or family), and
          the search the real subject · level · grade level filters
          seeding the live grid. The concept's own eyebrow line is
          NOT carried over — it claimed a trust the platform has not
          earned in those words; the eyebrow here states only what
          the lessons are. The previous hero's copy history is in
          git and in the homepageClaims test notes. */}
      {/* Hero — DNG style adopted (Emmanuel, 13 Dec 2026): light/white
          canvas, bold dark headline left, pill CTA, rounded photo
          right, in EduVistar blue (#33A8DC/#104760) — no dark hero
          band, no DNG purple/yellow. Copy/search/photo unchanged. */}
      <section className="relative overflow-hidden bg-white text-[#1A1A1A] px-6 md:px-16 lg:px-24 pt-12 pb-14 sm:pt-16 sm:pb-20 border-b border-black/5">
        <div aria-hidden="true" className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#EAF6FC]" />
        <div className="relative max-w-7xl mx-auto">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 lg:gap-14 items-center">
            <div className="min-w-0">
              <span className="hero-fade font-sans text-xs sm:text-sm font-bold uppercase tracking-widest text-[#104760] block mb-5">Live one-to-one online lessons</span>
              <h1 className="font-heading font-extrabold tracking-tight flex flex-col gap-1">
                <span className="hero-fade block leading-tight text-[1.4375rem] min-[480px]:text-4xl sm:text-5xl md:text-6xl text-[#1A1A1A]">{t('heroTitleFirst')}</span>
                <span className="hero-fade block leading-tight text-[1.4375rem] min-[480px]:text-4xl sm:text-5xl md:text-6xl text-[#104760]">{t('heroTitleSecond')}</span>
              </h1>
              <div className="hero-fade mt-8 flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
                <button type="button" onClick={() => scrollToHomeSection('marketplace')} className="btn-magnetic min-h-[56px] font-sans font-bold text-sm uppercase tracking-wider bg-[#104760] text-white hover:bg-[#0B3141] px-9 py-4 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-lg shadow-[#104760]/20">
                  <span>Find an Extraordinary Online Tutor</span>
                </button>
                <button type="button" onClick={() => scrollToHomeSection('how-it-works')} className="min-h-[48px] font-sans font-bold text-sm text-[#1A1A1A] inline-flex items-center justify-center sm:justify-start gap-2.5 cursor-pointer py-2">
                  <span className="w-10 h-10 rounded-full border-2 border-[#33A8DC] text-[#104760] flex items-center justify-center shrink-0"><Play className="w-4 h-4 fill-current" /></span>
                  <span className="underline underline-offset-4">Learn how it works</span>
                </button>
              </div>
              <p className="hero-fade font-sans text-xs text-brand-charcoal/65 mt-6 leading-relaxed">
                Booking for yourself, not a child? Adults learn on EduVistar too —{' '}
                <button type="button" onClick={() => openRequestTutor()} className="font-semibold text-[#104760] underline underline-offset-2 cursor-pointer inline-block px-1 py-3 -my-3">request a tutor for yourself</button>
                {' '}and the form starts by asking who the lessons are for.
              </p>
            </div>
            <div className="hero-fade relative min-w-0">
              <div className="relative overflow-hidden rounded-[2rem] shadow-2xl shadow-[#104760]/15 ring-1 ring-black/5 aspect-[4/3]">
                <HomePhoto base="concept-hero-learning" widths={[800, 1376]} sizes="(max-width: 1024px) 100vw, 640px" eager alt="A parent and her children learning together at home, following an online lesson on their laptops" className="absolute inset-0 block h-full w-full" imgClassName="hero-photo-zoom h-full w-full object-cover" />
              </div>
            </div>
          </div>
          <form
            onSubmit={handleHeroSearch}
            className="hero-fade mt-10 bg-white border border-black/10 rounded-[1.5rem] sm:rounded-full p-2 flex flex-col sm:flex-row gap-2 shadow-lg shadow-[#104760]/10 text-left max-w-4xl mx-auto"
          >
            <label className="flex-1 flex flex-col justify-center px-4 py-1.5 min-h-[52px]">
              <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Subject</span>
              <select
                value={heroSubject}
                onChange={(e) => setHeroSubject(e.target.value)}
                className="bg-transparent font-sans font-semibold text-sm text-[#104760] outline-none cursor-pointer py-1 w-full"
                aria-label="Subject"
              >
                <option value="All">All subjects</option>
                {ALL_SUBJECTS.map(s => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="flex-1 flex flex-col justify-center px-4 py-1.5 min-h-[52px] border-t sm:border-t-0 sm:border-l border-black/10">
              <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Level</span>
              <select
                value={heroLevel}
                onChange={(e) => setHeroLevel(e.target.value)}
                className="bg-transparent font-sans font-semibold text-sm text-[#104760] outline-none cursor-pointer py-1 w-full"
                aria-label="Level"
              >
                {HOME_LEVELS.map(l => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </label>
            <label className="flex-1 flex flex-col justify-center px-4 py-1.5 min-h-[52px] border-t sm:border-t-0 sm:border-l border-black/10">
              <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/50 font-bold">Grade Level</span>
              <select
                value={heroClass}
                onChange={(e) => setHeroClass(e.target.value)}
                className="bg-transparent font-sans font-semibold text-sm text-[#104760] outline-none cursor-pointer py-1 w-full"
                aria-label="Grade Level"
              >
                {GRADE_LEVEL_OPTIONS.map(o => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="btn-magnetic min-h-[52px] shrink-0 font-sans font-bold text-xs uppercase tracking-wider bg-[#104760] text-white hover:bg-[#0B3141] px-7 rounded-full flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-md shadow-black/15"
            >
              <Search className="w-4 h-4" />
              <span>Find Tutors</span>
            </button>
          </form>
        </div>
      </section>

      {/* Stats band (design replacement, 8 Dec 2026): the concept's
          dark stats strip in the child-friendly plum — but every
          figure is computed live from the real teacher pool by
          HomeStatsBand; the concept's sample numbers are not
          carried over, and the band renders nothing until real
          data lands. */}
      <HomeStatsBand />

      {/* Subjects grid (design replacement, 8 Dec 2026): the
          concept's "What subject does your child need help with?"
          card grid. CENTRE ATTENTION (Emmanuel, same morning): the
          cards lead with the youngest learners — they take the
          School group in its level order (Pre-Primary first, then
          Primary), straight from the canonical catalogue. Below
          them, the exam-prep cards: exam bodies are a separate
          axis, so those cards seed the directory's exam-body
          filter rather than a subject. Every card opens the full
          directory on its own filtered result set — and its honest
          empty state, which routes into Request a Tutor, when
          nobody teaches it yet. */}
      <section className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-kid-cream border-b border-black/5">
        <div className="max-w-6xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <span className="font-mono text-xs uppercase tracking-widest text-kid-violet font-bold block mb-3">SCHOOL SUBJECTS</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              What subject does your child need help with?
            </h2>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            {SCHOOL_SUBJECT_CARDS.map((subject) => (
              <button
                key={subject}
                type="button"
                onClick={() => handleBrowseDirectory({ subject })}
                className="group min-h-[56px] bg-white border border-black/10 rounded-2xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left shadow-sm hover:border-kid-violet/50 hover:shadow-md transition-all cursor-pointer"
              >
                <span className="flex flex-col">
                  <span className="font-sans font-semibold text-sm sm:text-[15px] text-kid-ink leading-snug">{subject}</span>
                  {subjectTeacherCounts[subject] > 0 && (
                    <span className="font-sans text-[11px] font-medium text-kid-sky-deep mt-0.5">
                      {subjectTeacherCounts[subject]} tutor{subjectTeacherCounts[subject] === 1 ? '' : 's'}
                    </span>
                  )}
                </span>
                <ArrowRight className="w-4 h-4 text-kid-violet shrink-0 transition-transform group-hover:translate-x-1" />
              </button>
            ))}
          </div>
          <div className="mt-14">
            <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
              <div className="min-w-0">
                <p className="font-mono text-[10px] uppercase tracking-widest text-[#104760] font-bold mb-2">Exam preparation</p>
                <h3 className="font-heading font-bold text-2xl sm:text-3xl text-kid-ink tracking-tight">Prepare for examinations, board by board</h3>
                <p className="font-sans text-sm text-brand-charcoal/65 mt-2 max-w-xl">Choose your exact exam board — tutors declare the boards they prepare students for.</p>
              </div>
              <button type="button" onClick={handleViewAllTutors} className="min-h-[48px] shrink-0 rounded-full bg-[#104760] hover:bg-[#0B3141] text-white font-sans text-sm font-bold px-6 py-3 inline-flex items-center gap-2 cursor-pointer transition-colors">
                Find exam tutors <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 sm:gap-5">
              {EXAM_REGIONS.map((region) => (
                <div key={region.title} className="bg-white border border-black/10 rounded-3xl p-6 shadow-sm flex flex-col">
                  <h4 className="font-heading font-bold text-lg text-[#104760] tracking-tight">{region.title}</h4>
                  <div className="flex flex-wrap gap-2 mt-4">
                    {region.bodies.map((body) => (
                      <button key={body} type="button" onClick={() => handleBrowseDirectory({ examBody: body })} className="min-h-[44px] rounded-full border border-[#33A8DC]/50 bg-[#EAF6FC] hover:bg-[#33A8DC] hover:text-[#0B3141] text-[#104760] font-sans text-[13px] font-semibold px-4 py-2 cursor-pointer transition-colors">
                        {body}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={() => handleBrowseDirectory({ examBody: region.bodies[0] })} className="mt-auto pt-6 text-left font-sans text-sm font-bold text-[#104760] hover:text-[#0B3141] inline-flex items-center gap-1.5 cursor-pointer min-h-[44px]">
                    Find exam tutors <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Skills grid (design replacement, 8 Dec 2026): the
          concept's "What do you want your child to learn?" cards —
          the child skills first (centre attention applies here
          too), each one a canonical catalogue subject seeding the
          directory's subject filter. A skill nobody teaches yet
          lands on the directory's honest empty state and its
          Request a Tutor routing — presented as requestable,
          never as staffed availability. */}
      <section className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-white border-b border-black/5">
        <div className="max-w-6xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-10">
            <span className="font-mono text-xs uppercase tracking-widest text-kid-sky-deep font-bold block mb-3">PRACTICAL SKILLS</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              What do you want your child to learn?
            </h2>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {SKILL_CARDS.map(({ label, subject, Icon }) => (
              <button
                key={subject}
                type="button"
                onClick={() => handleBrowseDirectory({ subject })}
                className="group min-h-[56px] bg-kid-cream border border-black/10 rounded-2xl px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 text-left shadow-sm hover:border-kid-sky/60 hover:shadow-md transition-all cursor-pointer"
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-5 h-5 text-kid-sky-deep shrink-0" />
                  <span className="font-sans font-semibold text-sm sm:text-[15px] text-kid-ink leading-snug">{label}</span>
                </span>
                <ArrowRight className="w-4 h-4 text-kid-sky-deep shrink-0 transition-transform group-hover:translate-x-1" />
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Exam-prep pathway (design replacement, 8 Dec 2026): the
          concept's green pathway card, sitting after the primary
          centre as the post-primary route. Its copy is held to the
          platform's real model: the exam bodies are the ones the
          application actually collects, lessons are one hour, and
          the lesson report is stated as what it is — something
          your tutor can leave after the lesson. The concept's
          mock-drill feature claim, its four-curricula claim and
          its blanket verified-educators line are NOT carried over.
          The concept's photo strip was omitted in the first build
          (the only exam-adjacent scene on file already illustrated
          How It Works, and the same image never appears twice on
          one page); Emmanuel reversed that on 8 Dec 2026 ("Add an
          appropriate HD images here"), so the strip now runs a NEW
          licensed scene sourced for this card — students revising
          at their classroom desk (exam-prep-study, credited in
          public/images/home/CREDITS.md) — used nowhere else on the
          page. The button opens the directory on the WAEC
          exam-body filter —
          the first body named on the card — where every other body
          is one filter change away. */}
      <section className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-kid-cream border-b border-black/5">
        <div className="max-w-6xl mx-auto">
          <div className="max-w-2xl mb-10">
            <span className="font-mono text-xs uppercase tracking-widest text-kid-leaf font-bold block mb-3">Academic &amp; Exam Prep</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              Get top grades in tests &amp; exams
            </h2>
          </div>
          <div className="bg-gradient-to-br from-kid-leaf to-kid-leaf-deep text-white rounded-[2.5rem] p-8 sm:p-12 shadow-xl shadow-kid-leaf/20">
            <h3 className="font-heading font-bold text-2xl sm:text-3xl tracking-tight leading-tight max-w-2xl">
              Prepare for Entrance Exams, WAEC, Checkpoint &amp; IGCSE with Confidence
            </h3>
            {/* Same fixed-slot tick treatment as the featured-tutors
                checklist (alignment fix, Emmanuel, 8 Dec 2026): the
                slot matches the line height (h-5 at text-sm, h-6 at
                text-base) so the tick centres on the first line of
                each row instead of floating on an mt-0.5 fudge. */}
            <ul className="mt-7 space-y-3.5 font-sans text-sm sm:text-base text-white/90">
              <li className="flex items-start gap-3">
                <span className="flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center" aria-hidden="true">
                  <CheckCircle2 className="h-5 w-5 text-white" />
                </span>
                <span>Exam preparation across WAEC, NECO, JAMB, Common Entrance, IGCSE and Cambridge Checkpoint</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center" aria-hidden="true">
                  <CheckCircle2 className="h-5 w-5 text-white" />
                </span>
                <span>One-hour live lessons, one-to-one with a tutor you choose</span>
              </li>
              <li className="flex items-start gap-3">
                <span className="flex h-5 w-5 sm:h-6 sm:w-6 shrink-0 items-center justify-center" aria-hidden="true">
                  <CheckCircle2 className="h-5 w-5 text-white" />
                </span>
                <span>After the lesson, your tutor can leave a written report of what was covered</span>
              </li>
            </ul>
            <button
              type="button"
              onClick={() => handleBrowseDirectory({ examBody: 'WAEC' })}
              className="btn-magnetic min-h-[52px] mt-9 font-sans font-bold text-sm bg-white text-kid-leaf-deep hover:bg-kid-cream px-8 py-4 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-lg shadow-black/15"
            >
              <span>Find Academic Tutors</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            {/* Photo strip at the card's foot (Emmanuel, 8 Dec
                2026): a new licensed exam-preparation scene used
                nowhere else on this page — see the section comment
                above and public/images/home/CREDITS.md. */}
            <div className="mt-9 overflow-hidden rounded-3xl">
              <HomePhoto
                base="exam-prep-study"
                widths={[800, 1200]}
                alt="Students in school uniform revising together at their classroom desk, an open book in front of them"
                sizes="(min-width: 1152px) 1024px, 100vw"
                imgClassName="h-44 w-full object-cover sm:h-60"
              />
            </div>
          </div>
        </div>
      </section>

      {/* The tutor grid IS the homepage (italki pattern): the live
          catalogue, on the landing page itself, under the
          #marketplace anchor. The full directory view (currentView
          'tutors') remains one click away for deep filtering. */}
      <div id="marketplace" className="scroll-mt-24">
        <Suspense fallback={<LoadingFallback />}>
          <HomeTutorGrid
            selectedCurrency={selectedCurrency}
            formatCurrency={formatCurrency}
            convertMinor={convertMinor}
            onBookClick={handleBookClick}
            onTeacherSelect={handleTutorProfileSelect}
            onWatchVideo={(teacher) => setWatchingTeacherVideo(teacher)}
            onRequestTutor={(seed) => openRequestTutor(seed)}
            onViewAll={handleViewAllTutors}
            searchSeed={homeGridSeed}
            viewerInternational={viewerInternational}
          />
        </Suspense>
      </div>

      {/* Why families trust EduVistar (homepage redesign, 7 Dec 2026,
          modelled on the reference concept's trust trio): three
          assurances, each one provable on the platform today —
          (1) listing is earned through the full application and an
          approval, never automatic, and the two grades are stated
          exactly as the directory states them; (2) escrow is the
          real Paystack-funded hold-and-release mechanism, with the
          24-hour backstop and the no-lesson refund; (3) reviews
          exist only where a completed, paid lesson produced one.
          The reference's versions of these cards claimed Academy
          completion for every tutor, a "Communication Book" report
          product and Flutterwave/M-Pesa payments — none of that is
          carried over. Division of labour with the steps below
          (Emmanuel's no-repetitions rule): the steps say what the
          parent DOES; these cards say why it is safe — the escrow
          detail (24h backstop, no-lesson refund) lives here only. */}
      <section id="for-parents" className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-white border-b border-black/5 scroll-mt-24">
        <div className="max-w-6xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="font-mono text-xs uppercase tracking-widest text-kid-violet font-bold block mb-3">WHY FAMILIES TRUST EDUVISTAR</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              Checked tutors. Protected payments. Honest reviews.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Reveal className="h-full">
              <div className="h-full bg-kid-cream border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-kid-violet text-white flex items-center justify-center mb-5">
                  <CheckCircle2 className="w-6 h-6" />
                </div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Approved tutors, fully checked</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  No tutor appears in the directory automatically: every listed tutor is approved by EduVistar and has completed the full application — the staged questions, a written interview answer and a short intro video (a YouTube link or an uploaded video file). A tutor who has not finished the application is not listed at all.
                </p>
              </div>
            </Reveal>
            <Reveal delay={120} className="h-full">
              <div className="h-full bg-kid-cream border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-white flex items-center justify-center mb-5">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Your money is held in escrow</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  You pay by card or bank transfer through Paystack. When you book, that lesson&apos;s fee is held in escrow — it is released to the tutor only when you confirm the lesson happened, or automatically 24 hours later. If the lesson doesn&apos;t happen, the fee returns to your wallet.
                </p>
              </div>
            </Reveal>
            <Reveal delay={240} className="h-full">
              <div className="h-full bg-kid-cream border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-white flex items-center justify-center mb-5">
                  <Star className="w-6 h-6" />
                </div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Reviews come from real lessons</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  A review can only be written after a completed, paid lesson — nobody can buy one, and we don&apos;t write them ourselves. A tutor with no reviews yet says &ldquo;No reviews yet&rdquo; on their profile, plainly.
                </p>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* How It Works — exactly four steps */}
      <section id="how-it-works" className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-kid-cream border-b border-black/5 scroll-mt-24">
        <div className="max-w-6xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="font-mono text-xs uppercase tracking-widest text-kid-violet font-bold block mb-3">HOW EDUVISTAR WORKS</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              Four steps. No surprises.
            </h2>
          </div>

          {/* Supporting photo: the concept's Beyond Classroom scene
              (children building a robotics car and coding together),
              sourced from Emmanuel's concept site at his direction
              (7 Dec 2026) — generic scene imagery, depicting no
              EduVistar tutor or student. See CREDITS.md. */}
          <Reveal className="relative overflow-hidden rounded-[2rem] shadow-xl shadow-kid-violet/10 ring-1 ring-black/5 aspect-[16/10] sm:aspect-[21/9] mb-12">
            <HomePhoto
              base="concept-beyond-classroom"
              widths={[800, 1200]}
              sizes="(max-width: 768px) 100vw, 1152px"
              alt="Children building a robotics car and coding together in a hands-on learning session"
              className="absolute inset-0 block h-full w-full"
              imgClassName="h-full w-full object-cover object-[50%_28%]"
            />
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            <Reveal className="h-full">
              <div className="h-full bg-white border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-kid-violet text-white flex items-center justify-center font-heading font-extrabold text-sm mb-5">1</div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Pick a tutor</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Browse the tutors above by subject, level and price. Every profile shows the tutor&apos;s grade, subjects and intro video, so you can check who will teach your child before you book.
                </p>
              </div>
            </Reveal>
            <Reveal delay={120} className="h-full">
              <div className="h-full bg-white border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-white flex items-center justify-center font-heading font-extrabold text-sm mb-5">2</div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Pay into escrow</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Top up your wallet by card or bank transfer and book the lesson. That lesson&apos;s fee is held in escrow — it is not handed to the tutor upfront.
                </p>
              </div>
            </Reveal>
            <Reveal delay={240} className="h-full">
              <div className="h-full bg-white border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-kid-leaf text-white flex items-center justify-center font-heading font-extrabold text-sm mb-5">3</div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Learn live</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  The lesson happens live online — or at your home, where a tutor offers home lessons. Afterwards, your tutor writes up what was covered.
                </p>
              </div>
            </Reveal>
            <Reveal delay={360} className="h-full">
              <div className="h-full bg-white border border-black/5 rounded-[2rem] p-8 shadow-sm">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-white flex items-center justify-center font-heading font-extrabold text-sm mb-5">4</div>
                <h3 className="font-heading font-bold text-xl text-kid-ink mb-2">Confirm the lesson</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Sign off the lesson in your dashboard and the payment is released to the tutor. Then leave a review, so the next parent books with real information.
                </p>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Parent reviews — real reviews only, rendered by HomeReviews
          from the live teacher records; the section renders nothing
          at all until a parent has actually written one. */}
      <HomeReviews />

      {/* Learning From Abroad — slim banner (4 Dec 2026): the former
          full international section shrinks to one strip — eyebrow,
          one line, one link into the same Request a Tutor flow (which
          asks curriculum + timezone). The pillar copy stays in i18n
          for the surfaces that still use it. */}
      <section id="beyond-classroom" className="bg-kid-sky text-kid-ink px-6 md:px-16 lg:px-24 py-10 border-b border-black/5 scroll-mt-24">
        <Reveal>
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6">
          {/* Supporting photo (licensed, CREDITS.md): learning at a
              table with a laptop — the online end of the banner's
              promise. Hidden on the smallest screens so the strip
              stays slim there. */}
          <HomePhoto
            base="diaspora-online-lesson"
            widths={[480, 800]}
            sizes="(max-width: 1024px) 208px, 256px"
            alt="A young pupil at her desk in a video lesson, her tutor smiling on the laptop screen"
            className="hidden sm:block relative w-52 lg:w-64 shrink-0 overflow-hidden rounded-[1.5rem] ring-1 ring-white/15 aspect-[4/3]"
            imgClassName="absolute inset-0 h-full w-full object-cover"
          />
          <div className="text-center sm:text-left sm:flex-1">
            <span className="font-mono text-[10px] uppercase tracking-widest text-kid-ink/70 font-bold block mb-2">{t('intlEyebrow')}</span>
            <p className="font-heading font-bold text-xl sm:text-2xl text-kid-ink leading-snug">
              {t('intlTitleFirst')} {t('intlTitleSecond')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => openRequestTutor()}
            className="btn-magnetic shrink-0 min-h-[52px] font-sans font-bold text-xs uppercase tracking-wider bg-white text-kid-sky-deep hover:bg-kid-cream px-8 py-4 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-lg shadow-black/15"
          >
            <Globe className="w-4 h-4" />
            <span>{t('intlCta')}</span>
          </button>
        </div>
        </Reveal>
      </section>

      {/* FAQ — the six questions parents and adult learners ask most */}
      <section className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-white">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-10">
            <span className="font-mono text-xs uppercase tracking-widest text-kid-violet font-bold block mb-3">COMMON QUESTIONS</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              Questions, answered plainly
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-4 text-sm leading-relaxed">
              Still unsure about something?{' '}
              <a
                href="https://wa.me/2348136451607"
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-kid-violet underline underline-offset-2"
              >
                Message us on WhatsApp
              </a>
              {' '}and talk to a real person on our team.
            </p>
          </div>

          <div className="space-y-4">
            {[
              {
                q: "What happens if the tutor doesn't show up?",
                a: "You don't lose your money. If your tutor hasn't arrived 20 minutes after the lesson's start time, a \"Report no-show\" option appears on the lesson in your parent dashboard. Report it, and the full amount held for that lesson goes straight back to your wallet — automatically. The tutor is not paid for a lesson that never happened, and the no-show goes on their record."
              },
              {
                q: "How do I pay?",
                a: "Top up your EduVistar wallet using Paystack — card or bank transfer. You can view prices in your own currency and top up in naira or USD; lessons themselves are always charged in naira from your wallet. When you book, that lesson's fee moves into escrow, and it is released only after the lesson happens. You always see the tutor's rate on their profile before you book."
              },
              {
                q: "How do I know the tutor is really qualified?",
                a: "Don't take our word for it — check the grade. Every profile shows the tutor's EduVistar grade and the two facts behind it. Grade B means the tutor completed the full application — the staged questions, a written interview answer and an intro video — and was approved. Grade A means all of that, plus they completed the EduVistar Academy course. EduVistar does not vet by documents, which can be faked — the application and the video are the verification. A teacher whose application is not complete holds no grade yet — their profile says so openly, with the checklist of what is still outstanding, until they finish and are approved."
              },
              {
                q: "Can I change my child's tutor?",
                a: "Yes — at any time. You are never on a contract with one tutor. Simply book your next lesson with someone else, or use Request a Tutor and tell us what your child needs: our education advisors will review your request and contact you with vetted matches."
              },
              {
                q: "Are lessons online, or can the tutor come to my home?",
                a: "Live online, as standard — and some tutors also offer home lessons. Each tutor's profile and rate card show the modes they offer — online, home lessons, or both — and the areas they cover, so you can check before you book. If a tutor comes to you, they tap to say they have arrived, and you confirm the lesson start with one tap in your dashboard — the arrival PIN on your dashboard is there as the alternative. The lesson is reported afterwards like any other."
              },
              {
                q: "Can I book lessons for myself, as an adult?",
                a: "Yes — EduVistar is not only for parents. When you request a tutor or sign up, the first question is who the lessons are for: choose 'Myself' and your own learner profile is created on your account. From there you book, pay and follow your lessons the same way a parent does — the difference is that the reports are about your progress."
              }
            ].map((item, idx) => {
              const isOpen = openFaqIdx === idx;
              return (
                <Reveal key={idx} delay={idx * 60}>
                <div
                  className="bg-kid-cream border border-black/5 rounded-[1.5rem] overflow-hidden transition-all duration-300"
                >
                  <button
                    onClick={() => setOpenFaqIdx(isOpen ? null : idx)}
                    aria-expanded={isOpen}
                    className="w-full text-left py-5 px-6 min-h-[44px] flex items-center justify-between gap-4 font-heading font-bold text-kid-ink text-base hover:bg-kid-violet/5 transition-colors cursor-pointer"
                  >
                    <span>{item.q}</span>
                    <span className={`text-kid-violet font-bold text-xl transition-transform duration-300 ${isOpen ? 'rotate-45' : ''}`}>
                      +
                    </span>
                  </button>
                  {/* Smooth accordion (premium polish, 4 Dec 2026):
                      the answer stays mounted and animates on the
                      grid-rows axis (.faq-answer in index.css)
                      instead of snapping in and out of the DOM. */}
                  <div className={`faq-answer ${isOpen ? 'open' : ''}`} aria-hidden={!isOpen}>
                    <div>
                      <div className="py-4 px-6 border-t border-brand-moss/5 bg-white font-sans text-sm text-brand-charcoal/80 leading-relaxed">
                        {item.a}
                      </div>
                    </div>
                  </div>
                </div>
                </Reveal>
              );
            })}
          </div>
        </div>
      </section>

      {/* Parent testimonials — the reference concept's parent-voices
          section (added 7 Dec 2026 at Emmanuel's explicit direction:
          "add them as-is", 12:45 WAT, go-ahead confirmed 12:48).
          Eyebrow, headline and the three quotes are carried over
          exactly as the concept presents them, in the concept's
          position: ahead of the closing two-panel CTA section. This is fixed copy, deliberately separate from
          HomeReviews above — that component renders only real
          reviews pulled from live teacher records and remains the
          data-driven path; nothing here reads from or feeds into
          it. */}
      <section className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-kid-cream border-b border-black/5">
        <div className="max-w-6xl mx-auto">
          <div className="max-w-2xl mb-12">
            <span className="font-sans text-sm font-bold text-kid-violet block mb-3">Verified Parent Voices</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight">
              One Great Teacher Can Change a Child&rsquo;s Learning Journey
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                quote: 'Before Eduvistar, finding a reliable maths tutor who genuinely engaged Tobi felt impossible. After six lessons with Dr. Amina, his confidence soared—and her Communication Book report after every class lets me track every step.',
                name: 'Mrs. Folake Adeyemi',
                descriptor: 'Mother of Tobi (Age 11) & Zara (Age 8) · Lekki, Lagos',
              },
              {
                quote: "Watching Kwame's one-minute intro video convinced us immediately. Kwabena went from playing games to building his own Python quiz app in four weeks, with safe delayed-settlement payments.",
                name: 'Mr. Kojo Boateng',
                descriptor: 'Father of Kwabena (Age 13) · Cantonments, Accra',
              },
              {
                quote: "Our daughter used to dread reading aloud. Chidinma's gentle storytelling sessions helped her win second place in her school speech showcase within one term.",
                name: 'Dr. Ngozi Nwosu',
                descriptor: 'Mother of Chisom (Age 9) · Maitama, Abuja',
              },
            ].map((item, idx) => (
              <Reveal key={idx} delay={idx * 120} className="h-full">
                <figure className="h-full bg-white border border-black/5 rounded-[2rem] p-8 flex flex-col shadow-sm">
                  <blockquote className="font-sans text-[15px] text-brand-charcoal/85 leading-relaxed flex-1">
                    &ldquo;{item.quote}&rdquo;
                  </blockquote>
                  <figcaption className="mt-6">
                    <span className="font-heading font-bold text-kid-ink block">{item.name}</span>
                    <span className="font-sans text-xs text-brand-charcoal/55 block mt-1">{item.descriptor}</span>
                  </figcaption>
                </figure>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Closing CTA panels (Emmanuel, 7 Dec 2026: "add these as it
          is" — the reference concept's two-panel close): LEFT invites
          teachers, RIGHT invites parents. These panels REPLACE the
          earlier teacher-pitch section and final-CTA band, which did
          the same two jobs — one job, one home (no repetitions).
          The concept's copy survives with two honesty corrections:
          the earnings share is the platform's real 85/15, not the
          reference's 90%; and earnings land in the teacher's wallet
          once the parent confirms the lesson (escrow release, 24h
          backstop) — bank payout is a separate withdrawal step, so
          nothing here promises pay "directly after" a lesson.
          Buttons keep the destinations the replaced blocks used:
          the teacher signup flow and the tutor grid. */}
      <section id="for-teachers" className="py-16 sm:py-20 px-6 md:px-16 lg:px-24 bg-white scroll-mt-24">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-kid-sky text-kid-ink rounded-[2rem] p-8 sm:p-10 shadow-lg shadow-kid-sky/25">
            <span className="font-sans text-sm font-bold text-kid-ink/70 block mb-4">For Exceptional Educators</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-kid-ink tracking-tight leading-tight">
              Great Teachers Should Never Be Limited by Geography.
            </h2>
            <p className="font-sans text-kid-ink/80 mt-5 text-sm sm:text-base leading-relaxed">
              Complete Eduvistar Academy, showcase your 1-minute introduction video, set your own hourly rates, and teach children across Africa. Keep 85% of every lesson fee — EduVistar&apos;s commission is 15% — and your earnings land in your EduVistar wallet once the parent confirms the lesson.
            </p>
            <button
              type="button"
              onClick={handleOpenTeacherSignup}
              className="btn-magnetic min-h-[52px] mt-8 font-sans font-bold text-sm bg-white text-kid-sky-deep hover:bg-kid-cream px-7 py-3.5 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all shadow-lg shadow-black/15"
            >
              <span>Become an Eduvistar Tutor</span>
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          <div className="bg-kid-plum text-white rounded-[2rem] p-8 sm:p-10 shadow-lg shadow-kid-plum/25">
            <span className="font-sans text-sm font-bold text-kid-gold block mb-4">Start Learning Today</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl tracking-tight leading-tight text-white">
              Give Your Child the Learning Experience They Deserve.
            </h2>
            <p className="font-sans text-white/85 mt-5 text-sm sm:text-base leading-relaxed">
              Your child is not ordinary. Their learning experience shouldn&apos;t be either. Find the teacher who sees your child&apos;s potential today.
            </p>
            <button
              type="button"
              onClick={() => scrollToHomeSection('marketplace')}
              className="btn-magnetic min-h-[52px] mt-8 font-sans font-bold text-sm bg-kid-sun text-kid-ink hover:bg-white px-7 py-3.5 rounded-full inline-flex items-center justify-center gap-2 cursor-pointer transition-all shadow-lg shadow-black/15"
            >
              <Search className="w-4 h-4" />
              <span>Explore Extraordinary Tutors</span>
            </button>
          </div>
        </div>
      </section>

        </div>
      </div>

      {/* Universal Footer */}
      <footer className={`bg-concept-deep text-white pt-24 pb-12 rounded-t-[4rem] border-t border-white/10 ${currentUser && currentView === 'dashboard' ? 'hidden' : ''}`}>
        <div className="max-w-7xl mx-auto px-6 grid grid-cols-1 md:grid-cols-4 gap-12 mb-16">
          <div className="space-y-4">
            {/* Real logo, light variant on the dark footer (7 Dec
                2026) — replaces the concept text wordmark, matching
                the header restoration. */}
            <BrandLogo light className="h-11" />
            <p className="font-sans text-xs text-brand-cream/60 leading-relaxed">
              Tutors you can check. Money that stays protected until the lesson happens. Your tutor can leave a written lesson report after the lesson.
            </p>
            {/* Legal Entity & Registration Badge */}
            <div className="p-3 bg-white/5 border border-white/10 rounded-2xl space-y-1">
              <span className="font-heading font-bold text-xs text-brand-cream flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Morichcare Educational Enterprise
              </span>
              <span className="font-mono text-[10px] text-brand-cream/70 block">
                Official Registration: <strong className="text-concept-gold">RC 2819279</strong>
              </span>
            </div>
            <div className="pt-2 font-mono text-[11px] text-brand-cream/70 flex items-center gap-1.5">
              <span>💬 WhatsApp:</span>
              <a href="https://wa.me/2348136451607" target="_blank" rel="noopener noreferrer" className="text-concept-gold hover:underline font-bold inline-block py-2 -my-2">+234 813 645 1607</a>
            </div>
          </div>
          
          <div>
            <h4 className="font-heading font-semibold text-xs text-concept-gold mb-4 uppercase tracking-widest">Products</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><a href="#directory" onClick={handleViewAllTutors} className="hover:text-concept-gold transition-colors block py-2 -my-2">Tutor Directory</a></li>
            </ul>
          </div>
          
          <div>
            <h4 className="font-heading font-semibold text-xs text-concept-gold mb-4 uppercase tracking-widest">Security</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><span className="block text-brand-cream/70">Secure Escrows</span></li>
              <li><span className="block text-brand-cream/70">Published Tutor Grades &amp; Vetting Checklists</span></li>
              <li>
                <button
                  onClick={() => setIsPrivacyOpen(true)}
                  className="hover:text-concept-gold text-left transition-colors block text-brand-cream/70 font-semibold py-2 -my-2"
                >
                  GDPR, NDPR & Privacy Policy
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h4 className="font-heading font-semibold text-xs text-concept-gold mb-4 uppercase tracking-widest text-[10px]">Curriculums</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><span className="block text-brand-cream/70">WAEC / JAMB prep</span></li>
              <li><span className="block text-brand-cream/70">Cambridge IGCSE</span></li>
              <li><span className="block text-brand-cream/70">IB Diploma Prep</span></li>
            </ul>
          </div>
        </div>

        <div className="h-px bg-brand-cream/10 max-w-7xl mx-auto my-8 px-6" />

        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex flex-col md:flex-row items-center gap-2 md:gap-6 font-sans text-[11px] text-brand-cream/60 text-center md:text-left">
            <span>© 2026 EduVista Africa · Morichcare Educational Enterprise (RC 2819279). All rights reserved.</span>
            <span className="hidden md:inline">•</span>
            <span className="text-brand-cream/40">Registered Private Educational & Tutoring Services</span>
          </div>
        </div>
      </footer>

      {/* Group Lesson Seat Booking Modal */}
      {selectedGroupClass && (
        <ErrorBoundary onReset={() => setSelectedGroupClass(null)}>
          <Suspense fallback={<ModalLoadingFallback />}>
            <GroupBookingModal
              gc={selectedGroupClass}
              currentUser={currentUser}
              students={myStudents}
              defaultStudent={resolveBookingStudent()}
              walletBalance={walletBalance}
              onClose={() => setSelectedGroupClass(null)}
              onBooked={() => fetchInitialData()}
            />
          </Suspense>
        </ErrorBoundary>
      )}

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
            viewerInternational={viewerInternational}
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
          WhatsApp) was removed 2 Dec on Emmanuel's directive. Its
          replacement (premium polish, 4 Dec 2026, also Emmanuel's
          commission) is MobileFindTutorBar above: ONE action only,
          after the hero, dismissible, and hidden around the grid,
          the footer and every modal — nothing like the old dock's
          three always-on buttons. */}
      <MobileFindTutorBar
        suppressed={
          currentView !== 'home' ||
          isBookingOpen || isAuthOpen || isRequestTutorOpen || isChatOpen || isPrivacyOpen
        }
        onFind={() => scrollToHomeSection('marketplace')}
      />

      {/* Real-time Toast Notifications */}
      {activeToast && (
        <div className="fixed bottom-6 right-6 left-6 sm:left-auto z-[100] bg-brand-moss border border-brand-moss/10 rounded-2xl p-5 shadow-2xl flex gap-3 text-white max-w-sm animate-slide-up">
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

            {/* Modal Footer / Bio excerpt — an excerpt, never the whole
                bio: the full text lives on the teacher's profile. A
                multi-thousand-character bio once filled this modal as
                an unreadable wall (Emmanuel, 4 Dec 2026). */}
            <div className="p-6 bg-brand-cream/10 border-t border-brand-moss/5 space-y-4">
              <p className="font-sans text-brand-charcoal/80 text-xs leading-relaxed whitespace-pre-line">
                "{bioExcerpt(watchingTeacherVideo.bio)}"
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
