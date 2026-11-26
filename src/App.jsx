import React, { useState, useEffect, useLayoutEffect, useRef, lazy, Suspense } from 'react';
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
  Search
} from 'lucide-react';

import heroImage from './assets/hero.jpg';
import { translations } from './locales/i18n';
import { auth } from './firebase';
import { onAuthStateChanged } from 'firebase/auth';
import BrandLogo from './components/BrandLogo';
import { getTeacherAvatar } from './utils/avatar';
import { detectDefaultCurrency } from './utils/timezone';
import ErrorBoundary from './components/ErrorBoundary';
import { SEED_TEACHERS } from './data/seedTeachers';

const BookingModal = lazy(() => import('./components/BookingModal'));
const Marketplace = lazy(() => import('./components/Marketplace'));
const TutorDirectory = lazy(() => import('./components/TutorDirectory'));
const SessionEngine = lazy(() => import('./components/SessionEngine'));
const ParentDashboard = lazy(() => import('./components/ParentDashboard'));
const Academy = lazy(() => import('./components/Academy'));
const AuthModal = lazy(() => import('./components/AuthModal'));
const ChatPanel = lazy(() => import('./components/ChatPanel'));
const TeacherDashboard = lazy(() => import('./components/TeacherDashboard'));
const TeacherOnboarding = lazy(() => import('./components/TeacherOnboarding'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const TeacherPublicProfile = lazy(() => import('./components/TeacherPublicProfile'));
const StudentPortal = lazy(() => import('./components/StudentPortal'));
const PrivacyModal = lazy(() => import('./components/PrivacyModal'));
const RequestTutorModal = lazy(() => import('./components/RequestTutorModal'));

gsap.registerPlugin(ScrollTrigger);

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
    return 'home';
  });
  const [profileUsername, setProfileUsername] = useState(() => {
    const path = window.location.pathname;
    const match = path.match(/\/teacher\/([^/]+)/);
    return match ? match[1] : '';
  });
  const [pendingBooking, setPendingBooking] = useState(null);
  const [isTutorOnboarding, setIsTutorOnboarding] = useState(false);
  const [isAuthOpen, setIsAuthOpen] = useState(false);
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

  // Vetted Teachers Database state (Source of Truth initialized with all 18 authentic verified educators)
  const [teachers, setTeachers] = useState(SEED_TEACHERS);

  // Booking Modal Trigger State
  const [selectedTeacherForBooking, setSelectedTeacherForBooking] = useState(null);
  const [selectedStudentForBooking, setSelectedStudentForBooking] = useState(null);
  const [bookingPreselectedSlots, setBookingPreselectedSlots] = useState([]);
  const [isBookingOpen, setIsBookingOpen] = useState(false);
  const [isRequestTutorOpen, setIsRequestTutorOpen] = useState(false);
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

      // Check onboarding status if user is a teacher
      if (currentUser && currentUser.role === 'Teacher') {
        try {
          const profileRes = await fetch(`${API_BASE}/teachers/${currentUser.uid}`, {
            headers: getAuthHeaders()
          });
          if (profileRes.ok) {
            const data = await profileRes.json();
            if (data.status === 'onboarding') {
              setIsTutorOnboarding(true);
            } else {
              setIsTutorOnboarding(false);
            }
          }
        } catch (e) {
          console.warn("Failed to check onboarding status from API");
        }
      } else {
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

  // Check for referral code and register hit
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref');
    if (ref) {
      localStorage.setItem('eduvista_ref', ref);
      fetch(`${API_BASE}/parents/referral/hit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref })
      })
      .then(res => res.json())
      .then(data => console.log("Referral hit registered:", data))
      .catch(err => console.warn("Failed to register referral hit:", err));
    }
  }, []);

  // Handle URL path client-side routing and hash checking
  useEffect(() => {
    const handleUrlCheck = () => {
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

    handleUrlCheck();
    window.addEventListener('popstate', handleUrlCheck);
    window.addEventListener('hashchange', handleUrlCheck);
    return () => {
      window.removeEventListener('popstate', handleUrlCheck);
      window.removeEventListener('hashchange', handleUrlCheck);
    };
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
    setAuthTab('register');
    setAuthRole('Teacher');
    setIsAuthOpen(true);
    setIsMobileMenuOpen(false);
  };

  // State handlers: Booking Modal opens immediately with selected educator
  const handleBookClick = (teacher, student, preselectedSlots = []) => {
    if (!teacher) return;
    if (!currentUser) {
      setSelectedTeacherForBooking(teacher);
      setAuthRole('Parent');
      setAuthTab('signup');
      setIsAuthOpen(true);
      return;
    }
    setSelectedTeacherForBooking(teacher);
    setSelectedStudentForBooking(student || null);
    setBookingPreselectedSlots(preselectedSlots || []);
    setIsBookingOpen(true);
  };

  const handleBackToHome = () => {
    const basePath = window.location.pathname.startsWith('/EduVista') ? '/EduVista/' : '/';
    window.history.pushState({}, '', basePath);
    if (currentUser && currentUser.role === 'Parent') {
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

  const handleAuthSuccess = (user) => {
    let cleanUser = { ...user };
    const email = (cleanUser.email || '').toLowerCase().trim();
    if (email === 'edeteffiong20002@gmail.com' || email === 'zeerocodes@gmail.com' || email === 'admin@eduvista.com') {
      cleanUser.role = 'Admin';
    }
    if (cleanUser.token) {
      localStorage.setItem('eduvista_token', cleanUser.token);
      localStorage.setItem('eduvista_user', JSON.stringify(cleanUser));
    } else {
      localStorage.setItem('eduvista_user', JSON.stringify(cleanUser));
    }
    setCurrentUser(cleanUser);
    setIsAuthOpen(false);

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
      if (cleanUser.status === 'onboarding' || (!cleanUser.subjects?.length && !cleanUser.subject)) {
        setIsTutorOnboarding(true);
      }
      setCurrentView('dashboard');
    } else {
      // For Parents & students: keep the home page alive unless they explicitly visited dashboard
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
        handleAuthSuccess(data);
      } else {
        setAuthError(data.error || 'Something went wrong.');
      }
    } catch (err) {
      console.error('Auth error:', err);
      // Fallback local simulation if backend offline
      if (authTab === 'login') {
        const lowerEmail = authEmail.toLowerCase();
        if (lowerEmail.includes('parent')) {
          const u = { uid: `parent_${Date.now()}`, displayName: authEmail.split('@')[0], role: 'Parent', email: authEmail, country: 'Nigeria' };
          handleAuthSuccess(u);
        } else if (lowerEmail.includes('teacher')) {
          const u = { uid: 'teacher_1', displayName: 'Mr. Adebayo Okafor', role: 'Teacher', email: authEmail, country: 'Nigeria' };
          handleAuthSuccess(u);
        } else if (lowerEmail.includes('student')) {
          const u = { uid: 'student_1', displayName: 'Tunde Okafor', role: 'Student', email: authEmail };
          handleAuthSuccess(u);
        } else if (lowerEmail === 'zeerocodes@gmail.com' || lowerEmail === 'edeteffiong20002@gmail.com' || lowerEmail.includes('admin')) {
          const u = { uid: 'OISrPhi4zDTxhhvkMUSNBzO5bl02', displayName: 'Effiong Edet (Admin)', role: 'Admin', email: authEmail };
          handleAuthSuccess(u);
        } else {
          setAuthError('Invalid email or password. Please verify your credentials or register for an account.');
        }
      } else {
        const mockUid = `user_${Date.now()}`;
        const finalRole = (authEmail.toLowerCase() === 'zeerocodes@gmail.com' || authEmail.toLowerCase() === 'edeteffiong20002@gmail.com') ? 'Admin' : authRole;
        const u = { uid: mockUid, displayName: authName, role: finalRole, email: authEmail, country: authCountry };
        handleAuthSuccess(u);
      }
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

  const handleBookingConfirm = async (costNgnMinor, slots, paymentMethod = 'wallet', options = {}) => {
    const activeStudentId = selectedStudentForBooking ? (selectedStudentForBooking.uid || selectedStudentForBooking.id) : (currentUser ? `std_${currentUser.uid}` : 'guest_student');
    const activeStudentName = selectedStudentForBooking ? selectedStudentForBooking.name : (currentUser?.displayName ? `${currentUser.displayName.split(' ')[0]}'s Learner` : 'Student');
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
          return;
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
          return;
        }
      }

      const response = await fetch(`${API_BASE}/sessions/book`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          teacherId: selectedTeacherForBooking.id || selectedTeacherForBooking.uid,
          teacherName: selectedTeacherForBooking.name,
          studentId: activeStudentId,
          studentName: activeStudentName,
          parentId: currentUser ? currentUser.uid : 'guest_parent',
          costPerSession: Math.floor(costNgnMinor / slots.length),
          slots,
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
      } else {
        const errData = await response.json();
        alert(`Booking failed: ${errData.error}`);
      }
    } catch (err) {
      console.error("Booking API error:", err);
      if (paymentMethod === 'card') {
        alert(`Payment initialization failed: ${err.message || "Please check your connection."}`);
        return;
      }
      // Fallback local operation
      setWalletBalance(prev => prev - costNgnMinor);
      setEscrowBalance(prev => prev + costNgnMinor);
      
      const newSessions = slots.map(slot => ({
        teacherId: selectedTeacherForBooking.id,
        teacherName: selectedTeacherForBooking.name,
        avatar: selectedTeacherForBooking.avatar,
        subject: `${options.subject || selectedTeacherForBooking.subjects[0] || 'General'} Class (${options.curriculum || 'Standard'})`,
        studentName: activeStudentName,
        studentId: activeStudentId,
        slot: slot,
        cost: Math.floor(costNgnMinor / slots.length),
        status: "Scheduled"
      }));
      setBookedSessions(prev => [...prev, ...newSessions]);
      appendTelemetryLog(`Escrow Locked (Local Fallback): ${formatCurrency(convertMinor(costNgnMinor, selectedCurrency), selectedCurrency)} secured for ${selectedTeacherForBooking.name} (${slots.length} sessions)`);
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

      const response = await fetch(`${API_BASE}/parents/wallet/topup`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          parentId: currentUser ? currentUser.uid : 'guest_parent',
          amount: amountNgnMinor
        })
      });
      if (response.ok) {
        const data = await response.json();
        setWalletBalance(data.walletBalance);
        setEscrowBalance(data.escrowBalance);
        await fetchInitialData();
        appendTelemetryLog(`Wallet Topup: Success adding ${formatCurrency(amountMinor, currency)} (${formatCurrency(amountNgnMinor, 'NGN')}) to parent wallet.`);
        return true;
      }
      return false;
    } catch (err) {
      console.error("Wallet topup API error:", err);
      if (method === 'paystack') {
        return false;
      }
      setWalletBalance(prev => prev + amountNgnMinor);
      appendTelemetryLog(`Wallet Topup (Local Fallback): Success adding ${formatCurrency(amountMinor, currency)} (${formatCurrency(amountNgnMinor, 'NGN')}).`);
      return true;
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
    "Security check: standard biometric verification systems online.",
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

      // Position cards 1 and 2 below card 0 initially
      gsap.set(cards.slice(1), { yPercent: 100 });

      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: '#protocol',
          start: 'top top',
          end: () => `+=${window.innerHeight * 2}`,
          pin: true,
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
            <BrandLogo light={true} className="h-11 md:h-12 lg:h-13 transition-transform duration-300 hover:scale-105" />
          </div>
          
          <div className="hidden lg:flex items-center gap-6 font-sans font-semibold text-xs uppercase tracking-wider text-white/80">
            <a href="#directory" className="hover:text-brand-clay transition-colors hover-lift">Tutor Directory</a>
            {currentUser && currentUser.role === 'Teacher' && (
              <a href="#academy" className="hover:text-brand-clay transition-colors hover-lift">{t('navAcademy')}</a>
            )}
          </div>

          <div className="flex items-center gap-4">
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

                {currentUser.role === 'Teacher' && (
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
                              setIsRequestTutorOpen(true);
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

                {/* Mobile Header Quick-Buttons for Visitors (Prominent Log In & Tutor Signup) */}
                <div className="flex lg:hidden items-center gap-1.5 mr-1">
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
                    onClick={handleOpenTeacherSignup}
                    className="font-sans text-[9px] sm:text-[10px] font-bold uppercase tracking-wider py-1.5 px-2.5 sm:px-3 rounded-full bg-brand-clay text-white shadow-sm hover:bg-brand-clay/90 transition-all flex items-center gap-1 shrink-0 cursor-pointer"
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

        {/* Mobile menu drawer */}
        {isMobileMenuOpen && (
          <div className="lg:hidden mt-4 pt-4 border-t border-white/10 flex flex-col gap-4 animate-slide-down">
            {/* Lang & Currency selectors */}
            <div className="grid grid-cols-2 gap-4">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-white/50">Language</span>
                <select
                  value={lang}
                  onChange={(e) => setLang(e.target.value)}
                  className="w-full bg-brand-charcoal border border-white/15 rounded-xl py-2 px-3 text-xs font-bold text-white outline-none cursor-pointer"
                >
                  <option value="en" className="text-white bg-brand-charcoal">EN (English)</option>
                  <option value="fr" className="text-white bg-brand-charcoal">FR (French)</option>
                  <option value="sw" className="text-white bg-brand-charcoal">SW (Swahili)</option>
                </select>
              </div>

              <div className="flex flex-col gap-1">
                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-white/50">Currency</span>
                <select
                  value={selectedCurrency}
                  onChange={(e) => handleCurrencyChange(e.target.value)}
                  className="w-full bg-brand-charcoal border border-white/15 rounded-xl py-2 px-3 text-xs font-bold text-white outline-none cursor-pointer"
                >
                  {['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'CAD'].map(curr => (
                    <option key={curr} value={curr} className="text-white bg-brand-charcoal">{curr}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Mobile Nav Links */}
            <div className="flex flex-col gap-2.5 font-sans font-bold text-xs uppercase tracking-wider text-white/80 border-t border-white/5 pt-3">
                <a 
                  href="#directory" 
                  onClick={() => {
                    setIsMobileMenuOpen(false);
                    const el = document.getElementById('directory');
                    if (el) el.scrollIntoView({ behavior: 'smooth' });
                  }} 
                  className="hover:text-brand-clay transition-colors py-1"
                >
                  Tutor Directory
                </a>
                {currentUser && currentUser.role === 'Teacher' && (
                  <a 
                    href="#academy" 
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      const el = document.getElementById('academy');
                      if (el) el.scrollIntoView({ behavior: 'smooth' });
                    }} 
                    className="hover:text-brand-clay transition-colors py-1"
                  >
                    {t('navAcademy')}
                  </a>
                )}
              </div>

            {/* Profile & Action items */}
            <div className="flex flex-col gap-2.5 border-t border-white/5 pt-3">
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

                  {currentUser.role === 'Teacher' && (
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
                <div className="flex flex-col gap-2.5">
                  <button
                    onClick={() => {
                      setIsMobileMenuOpen(false);
                      setAuthTab('login');
                      setIsAuthOpen(true);
                    }}
                    className="w-full font-sans text-xs uppercase tracking-wider font-bold py-3 px-4 rounded-xl border border-white/25 text-white hover:bg-white/10 text-center flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <User className="w-4 h-4 text-brand-clay" />
                    <span>Log In to Dashboard</span>
                  </button>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        setAuthTab('register');
                        setAuthRole('Parent');
                        setIsAuthOpen(true);
                      }}
                      className="font-sans text-[11px] uppercase tracking-wider font-bold py-2.5 px-3 rounded-xl bg-white text-brand-moss hover:bg-brand-cream text-center cursor-pointer"
                    >
                      Parent Signup
                    </button>
                    <button
                      onClick={() => {
                        setIsMobileMenuOpen(false);
                        handleOpenTeacherSignup();
                      }}
                      className="font-sans text-[11px] uppercase tracking-wider font-bold py-2.5 px-3 rounded-xl bg-brand-clay text-white hover:bg-brand-clay/90 text-center flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Tutor Signup</span>
                    </button>
                  </div>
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
                  setIsTutorOnboarding(false);
                  fetchInitialData();
                  alert("Application submitted successfully! Your account status is now Pending Approval.");
                }}
                onBack={() => setCurrentView('home')}
              />
            </Suspense>
          ) : (
            <div className="py-6 min-h-[75vh]">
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
                  ) : currentUser.role === 'Teacher' ? (
                    <TeacherDashboard
                      currentUser={currentUser}
                      selectedCurrency={selectedCurrency}
                      formatCurrency={formatCurrency}
                      convertMinor={convertMinor}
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
        <div className={currentUser && currentView === 'dashboard' ? 'hidden' : ''}>
          {/* Cinematic opening shot Hero */}
      <section className="relative min-h-[88dvh] sm:h-[95dvh] w-full overflow-hidden flex items-end justify-start md:justify-end pb-16 sm:pb-20 px-6 md:px-16 lg:px-24">
        <div 
          className="absolute inset-0 bg-cover bg-[center_20%] sm:bg-center bg-no-repeat transition-transform duration-1000 scale-100 sm:scale-105"
          style={{ backgroundImage: `url(${heroImage})` }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-brand-charcoal via-brand-moss/80 to-transparent mix-blend-multiply opacity-85 sm:opacity-95" />

        <div className="relative z-10 max-w-4xl text-left md:text-right flex flex-col items-start md:items-end w-full">
          <h1 className="font-heading font-bold text-white text-3xl sm:text-5xl md:text-7xl tracking-tight mb-4 flex flex-col gap-2 md:gap-4 w-full">
            <span className="hero-fade block leading-normal">{t('heroTitleFirst')}</span>
            <span className="hero-fade font-drama italic font-light text-brand-clay text-4xl sm:text-6xl md:text-8xl tracking-normal block leading-normal mt-2">
              {t('heroTitleSecond')}
            </span>
          </h1>

          <p className="hero-fade font-sans font-light text-brand-cream/80 text-base sm:text-lg md:text-xl max-w-xl md:ml-auto mb-8 leading-relaxed">
            {t('heroSubText')}
          </p>

          <div className="hero-fade flex flex-col sm:flex-row gap-3.5 justify-start md:justify-end w-full">
            <a 
              href="#directory"
              onClick={scrollToSection('directory')}
              className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-7 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>Find Verified Tutors</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </a>
            <button
              type="button"
              onClick={() => setIsRequestTutorOpen(true)}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-white text-brand-moss hover:bg-brand-cream px-7 py-4 rounded-full flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-md"
            >
              <BookOpen className="w-4 h-4 text-brand-clay" />
              <span>Request a Tutor (Matched in 4h)</span>
            </button>
            <button 
              type="button"
              onClick={handleOpenTeacherSignup}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-brand-cream/10 backdrop-blur-sm text-brand-cream border border-brand-cream/30 hover:bg-brand-cream hover:text-brand-charcoal px-6 py-4 rounded-full flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-95 shadow-md"
            >
              <Sparkles className="w-4 h-4 text-brand-clay" />
              <span>Become a Tutor</span>
            </button>
          </div>

          {/* Mobile Hero Direct Auth Buttons (Never Hidden Behind Hamburger) */}
          {!currentUser && (
            <div className="flex sm:hidden items-center gap-3 w-full mt-4 pt-4 border-t border-white/20">
              <button
                type="button"
                onClick={() => {
                  setAuthTab('login');
                  setIsAuthOpen(true);
                }}
                className="flex-1 py-3 px-4 rounded-full border border-white/40 bg-white/10 backdrop-blur-md text-white font-heading font-bold text-xs uppercase tracking-wider text-center active:scale-95 transition-all shadow-md"
              >
                Log In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthTab('register');
                  setIsAuthOpen(true);
                }}
                className="flex-1 py-3 px-4 rounded-full bg-brand-clay text-white font-heading font-bold text-xs uppercase tracking-wider text-center active:scale-95 transition-all shadow-lg shadow-brand-clay/30"
              >
                Sign Up Free
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Vetting Trust Manifesto Section */}
      <section className="bg-brand-moss text-brand-cream py-24 px-6 md:px-16 lg:px-24 border-y border-brand-cream/10 relative overflow-hidden trust-section">
        {/* Subtle decorative glowing background elements */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-brand-clay/5 rounded-full blur-[100px] pointer-events-none" />
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-white/5 rounded-full blur-[100px] pointer-events-none" />

        <div className="max-w-4xl mx-auto flex flex-col items-center text-center">
          <h2 className="trust-fade font-heading font-bold text-4xl sm:text-5xl md:text-6xl text-white leading-[1.15] tracking-tight max-w-3xl">
            Premium private lessons & tutoring <br />
            <span className="font-drama italic text-brand-clay font-light text-5xl sm:text-6xl md:text-7xl block mt-3">
              you can trust completely.
            </span>
          </h2>
          
          <p className="trust-fade font-sans font-light text-brand-cream/80 text-base sm:text-lg md:text-xl max-w-3xl mt-8 leading-relaxed">
            EduVista Africa connects you with certified, background-checked private tutors for online home tutoring and lessons. Every study session is server-timed, escrow-protected, and parent-monitored so you can see exactly how your child grows.
          </p>

          <div className="trust-fade flex flex-col sm:flex-row gap-4 justify-center items-center w-full mt-10">
            <a 
              href="#marketplace"
              onClick={scrollToSection('marketplace')}
              className="btn-magnetic group font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 hover:bg-brand-clay/90"
            >
              <span>Find a Private Tutor Now →</span>
            </a>
            <a 
              href="#protocol" 
              onClick={scrollToSection('protocol')}
              className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-white text-brand-moss hover:bg-brand-cream/90 px-8 py-4 rounded-full transition-colors"
            >
              How Online Tutoring Works
            </a>
          </div>

          <div className="trust-fade my-8 flex justify-center">
            <a href="#marketplace" onClick={scrollToSection('marketplace')} className="w-12 h-12 rounded-full border border-white/20 hover:border-brand-clay hover:text-brand-clay transition-all duration-300 flex items-center justify-center text-white/60 animate-bounce">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 14l-7 7m0 0l-7-7m7 7V3" />
              </svg>
            </a>
          </div>

          <div className="trust-fade flex flex-wrap items-center justify-center gap-4 sm:gap-8 mt-6 select-none font-sans text-xs sm:text-sm text-brand-cream/80">
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-xs py-2 px-4 rounded-full border border-white/10">
              <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
              <span className="font-medium text-white">100% Vetted Instructors</span>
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

          {/* Parent Testimonials Section */}
          <div className="trust-fade mt-16 grid grid-cols-1 md:grid-cols-2 gap-8 text-left w-full max-w-5xl mx-auto">
            {/* Testimonial 1 */}
            <div className="bg-white text-brand-charcoal rounded-[2.5rem] p-8 shadow-sm flex flex-col justify-between hover-lift">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream flex items-center justify-center font-heading font-extrabold text-sm shrink-0">
                    NG
                  </div>
                  <div>
                    <h4 className="font-heading font-bold text-brand-moss text-base leading-snug">Ngozi A. — Lagos, Nigeria</h4>
                    <div className="flex gap-0.5 text-brand-clay mt-0.5">
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                    </div>
                  </div>
                </div>
                <p className="font-sans italic text-sm text-brand-charcoal/80 leading-relaxed">
                  "Within two weeks I could see Timi’s algebra scores improving. For the first time I actually have proof of what’s being taught — the clock log, the assignments, the AI reports. Nothing like any other tutor I’ve used."
                </p>
              </div>
            </div>

            {/* Testimonial 2 */}
            <div className="bg-white text-brand-charcoal rounded-[2.5rem] p-8 shadow-sm flex flex-col justify-between hover-lift">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full bg-blue-800 text-white flex items-center justify-center font-heading font-extrabold text-sm shrink-0">
                    DS
                  </div>
                  <div>
                    <h4 className="font-heading font-bold text-brand-moss text-base leading-snug">Damilola S. — London, UK</h4>
                    <div className="flex gap-0.5 text-brand-clay mt-0.5">
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                      <Star className="w-3.5 h-3.5 fill-current" />
                    </div>
                  </div>
                </div>
                <p className="font-sans italic text-sm text-brand-charcoal/80 leading-relaxed">
                  "I pay in GBP from London. Zara’s teacher is in Lagos. Every session I can see the clock log — exactly how long they taught, what was covered. No other platform gives diaspora parents this level of control."
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Fears & Solutions Grid Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream/40 border-b border-brand-moss/10">
        <div className="max-w-3xl mx-auto space-y-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">Trust & Verification</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              Ensuring Quality in Online Home Tutoring
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-3 text-sm">
              Here is how our custom platform eliminates the risks of hiring private lesson tutors online.
            </p>
          </div>

          {/* Fear #1 */}
          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift flex flex-col md:flex-row gap-6">
            <div className="flex-1 bg-rose-50/50 border-l-4 border-rose-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-rose-500 font-bold block mb-1">COMMON CONCERN</span>
              <p className="font-sans font-bold text-brand-charcoal text-sm leading-relaxed">
                "The online tutor disappeared after a few sessions — I had already paid in advance."
              </p>
            </div>
            <div className="flex-1 bg-emerald-50/60 border-l-4 border-emerald-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-emerald-600 font-bold block mb-1">EDUVISTA ESCROW SECURITY</span>
              <p className="font-sans text-brand-charcoal/90 text-sm leading-relaxed">
                Payments are held in secure escrow and released to the tutor only after you confirm that the session is complete. You never pay for unheld lessons upfront.
              </p>
            </div>
          </div>

          {/* Fear #2 */}
          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift flex flex-col md:flex-row gap-6">
            <div className="flex-1 bg-rose-50/50 border-l-4 border-rose-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-rose-500 font-bold block mb-1">COMMON CONCERN</span>
              <p className="font-sans font-bold text-brand-charcoal text-sm leading-relaxed">
                "I have no idea if my child is actually learning anything between tutoring sessions."
              </p>
            </div>
            <div className="flex-1 bg-emerald-50/60 border-l-4 border-emerald-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-emerald-600 font-bold block mb-1">PARENT LESSON TRACKING</span>
              <p className="font-sans text-brand-charcoal/90 text-sm leading-relaxed">
                Your parent portal tracks attendance rate, graded school assignments, and lesson score trends. Get weekly student progress summaries generated by AI.
              </p>
            </div>
          </div>

          {/* Fear #3 */}
          <div className="bg-white border border-brand-moss/10 rounded-[2rem] p-6 shadow-sm hover-lift flex flex-col md:flex-row gap-6">
            <div className="flex-1 bg-rose-50/50 border-l-4 border-rose-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-rose-500 font-bold block mb-1">COMMON CONCERN</span>
              <p className="font-sans font-bold text-brand-charcoal text-sm leading-relaxed">
                "How do I know this lesson teacher is actually qualified and safe to instruct my child?"
              </p>
            </div>
            <div className="flex-1 bg-emerald-50/60 border-l-4 border-emerald-500 p-5 rounded-r-[1.5rem]">
              <span className="font-mono text-xs uppercase tracking-wider text-emerald-600 font-bold block mb-1">VETTED PRIVATE TUTORS</span>
              <p className="font-sans text-brand-charcoal/90 text-sm leading-relaxed">
                Every teacher undergoes academic degree checks, ID verification, and a mandatory 4-week pedagogical instruction training before scheduling classes.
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
              <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">FOR PARENTS</span>
              <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss leading-[1.15] tracking-tight">
                Get started with online <br />
                home tutoring in under 10 minutes.
              </h2>
              <p className="font-sans text-brand-charcoal/70 mt-6 text-base leading-relaxed">
                No agency markups. No deposits. Select certified private lesson teachers for school curriculum support, WAEC/JAMB prep, or international exam lessons.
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
                  <h4 className="font-heading font-bold text-brand-moss text-lg">Select Certified Tutors</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    Browse our directory of top-tier tutors. Filter by subject, level, and specific syllabus (Cambridge IGCSE, WAEC/JAMB, IB). Compare rates and read verified parent reviews.
                  </p>
                </div>
              </div>

              {/* Step 2 */}
              <div className="flex gap-6 relative">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream border border-brand-moss/20 flex items-center justify-center font-heading font-extrabold text-sm shrink-0 z-10">
                  2
                </div>
                <div className="space-y-1 mt-1">
                  <h4 className="font-heading font-bold text-brand-moss text-lg">Schedule 1-on-1 Tutoring Session</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    Book lessons with absolute safety. Payments are processed securely and held in escrow until the lesson concludes. All sessions are 100% protected by our escrow guarantee.
                  </p>
                </div>
              </div>

              {/* Step 3 */}
              <div className="flex gap-6 relative">
                <div className="w-12 h-12 rounded-full bg-brand-moss text-brand-cream border border-brand-moss/20 flex items-center justify-center font-heading font-extrabold text-sm shrink-0 z-10">
                  3
                </div>
                <div className="space-y-1 mt-1">
                  <h4 className="font-heading font-bold text-brand-moss text-lg">Track Academic Lessons</h4>
                  <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                    Access your parent dashboard to view the lesson clock log, grade assignments, review teacher syllabus notes, and read weekly student reports generated by AI.
                  </p>
                </div>
              </div>
            </div>

            <div className="pt-4">
              <a 
                href="#marketplace"
                onClick={scrollToSection('marketplace')}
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
                <h3 className="font-heading font-bold text-xl text-brand-moss">Automated Lesson Clock</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Our built-in classroom clock logs lessons to the exact second. You pay only for time spent tutoring, preventing billing manipulation or dispute issues.
                </p>
              </div>
            </div>

            {/* Card B: Live Progress Dashboard */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 shadow-sm flex items-start gap-5 hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-100 flex items-center justify-center shrink-0 text-emerald-600">
                <TrendingUp className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-heading font-bold text-xl text-brand-moss">Parent Progress Portals</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Track attendance, school tests, assignment grades, and tutor lesson notes inside a single portal. Get clear visual performance analysis and AI-curated updates weekly.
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
                  Funds are held in secure escrow and released to educators only after the tutoring session is finished. Your investment in your child's lessons is fully protected.
                </p>
              </div>
            </div>

            {/* Money-Back Guarantee highlighted card */}
            <div className="bg-brand-moss text-brand-cream border border-brand-cream/10 rounded-[2.5rem] p-8 relative overflow-hidden shadow-lg">
              <div className="absolute top-0 right-0 w-48 h-48 bg-brand-clay/10 rounded-full blur-2xl pointer-events-none" />
              <div className="flex items-center gap-3 mb-3 text-brand-clay">
                <Sparkles className="w-5 h-5 animate-pulse" />
                <span className="font-mono text-2xs uppercase tracking-widest font-extrabold">EduVista Guarantee</span>
              </div>
              <h3 className="font-heading font-bold text-2xl text-white mb-2 uppercase tracking-tight">
                Money-Back Guarantee
              </h3>
              <p className="font-sans text-brand-cream/80 text-sm leading-relaxed">
                Not satisfied after your first online home tutoring session? Full refund, no questions asked. Your risk is zero.
              </p>
            </div>

          </div>

        </div>
      </section>

      {/* Teacher Quality Standards Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">THE EDUVISTA STANDARD</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight leading-tight">
              Vetted Private Tutors for <br className="hidden sm:inline" />
              <span className="font-drama italic text-brand-clay font-light text-4xl sm:text-6xl block mt-2">Online & Home Lessons.</span>
            </h2>
            <p className="font-sans text-brand-charcoal/70 mt-6 max-w-xl mx-auto text-base leading-relaxed">
              We screen and onboard only the top 20% of tutor applicants. Rest easy knowing your child is learning from a verified professional.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 max-w-4xl mx-auto">
            {/* Identity Verified */}
            <div className="bg-brand-cream/30 border border-brand-moss/5 rounded-[2.5rem] p-8 shadow-sm flex items-start gap-5 hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-brand-moss/5 border border-brand-moss/10 flex items-center justify-center shrink-0 text-brand-moss">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-heading font-bold text-xl text-brand-moss">Vetted Private Tutors</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Government-issued ID and background clearance confirmed before any tutor listing goes live.
                </p>
              </div>
            </div>

            {/* Credentials Checked */}
            <div className="bg-brand-cream/30 border border-brand-moss/5 rounded-[2.5rem] p-8 shadow-sm flex items-start gap-5 hover-lift">
              <div className="w-12 h-12 rounded-2xl bg-brand-moss/5 border border-brand-moss/10 flex items-center justify-center shrink-0 text-brand-moss">
                <BookOpen className="w-6 h-6" />
              </div>
              <div className="space-y-2">
                <h3 className="font-heading font-bold text-xl text-brand-moss">Academic Board Verified</h3>
                <p className="font-sans text-brand-charcoal/70 text-sm leading-relaxed">
                  Degree certificates, qualifications, and curriculum instruction capabilities verified manually.
                </p>
              </div>
            </div>
          </div>

          {/* Educator Recruitment Banner (Register as a Tutor) */}
          <div className="mt-14 bg-gradient-to-br from-brand-moss via-brand-moss/95 to-brand-charcoal text-white rounded-[2.5rem] p-8 sm:p-10 max-w-4xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6 shadow-xl border border-brand-cream/10">
            <div className="space-y-2 text-center sm:text-left">
              <span className="font-mono text-[10px] uppercase tracking-widest text-brand-clay font-bold block">
                JOIN OUR VERIFIED TEACHER NETWORK
              </span>
              <h3 className="font-heading font-bold text-2xl sm:text-3xl text-white">
                Are you an experienced educator?
              </h3>
              <p className="font-sans text-xs text-white/80 max-w-md leading-relaxed">
                Teach students across Nigeria and abroad. Set your own hourly rates, choose your schedule, and receive guaranteed 100% escrow payouts.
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

      {/* Parent Stories Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream/30 border-b border-brand-moss/10">
        <div className="max-w-5xl mx-auto">
          <div className="text-center max-w-2xl mx-auto mb-16">
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">PARENT STORIES</span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              What parents say after the first month.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
            {/* Story 1 */}
            <div className="bg-white border border-emerald-500/20 rounded-[2.5rem] p-8 shadow-sm flex flex-col justify-between hover-lift relative overflow-hidden">
              {/* Giant quote mark icon in background */}
              <div className="absolute top-4 right-6 text-brand-moss/5 font-serif text-9xl leading-none pointer-events-none select-none">“</div>
              <div className="space-y-6 relative z-10">
                <div className="flex gap-0.5 text-brand-clay">
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                </div>
                <p className="font-sans italic text-sm sm:text-base text-brand-charcoal/85 leading-relaxed">
                  "I have tried two other platforms and three Facebook tutors. EduVista is the only one where I actually feel in control. The dashboard shows me everything. I do not have to chase the teacher for updates."
                </p>
                <div className="flex items-center gap-3 pt-4 border-t border-brand-moss/5">
                  <div className="w-10 h-10 rounded-full bg-brand-moss text-brand-cream flex items-center justify-center font-heading font-extrabold text-xs">
                    NA
                  </div>
                  <div>
                    <h4 className="font-heading font-bold text-brand-moss text-sm">Ngozi A.</h4>
                    <p className="font-sans text-brand-charcoal/55 text-xs">Lagos - JSS3 Maths</p>
                  </div>
                </div>
              </div>
            </div>

            {/* Story 2 */}
            <div className="bg-white border border-emerald-500/20 rounded-[2.5rem] p-8 shadow-sm flex flex-col justify-between hover-lift relative overflow-hidden">
              <div className="absolute top-4 right-6 text-brand-moss/5 font-serif text-9xl leading-none pointer-events-none select-none">“</div>
              <div className="space-y-6 relative z-10">
                <div className="flex gap-0.5 text-brand-clay">
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                  <Star className="w-4 h-4 fill-current" />
                </div>
                <p className="font-sans italic text-sm sm:text-base text-brand-charcoal/85 leading-relaxed">
                  "My daughter moved from D to B in IGCSE Chemistry in 8 weeks. But what I value most is the trust. I know who is teaching her, I see how long, I see the homework. EduVista gave me that transparency."
                </p>
                <div className="flex items-center gap-3 pt-4 border-t border-brand-moss/5">
                  <div className="w-10 h-10 rounded-full bg-brand-moss text-brand-cream flex items-center justify-center font-heading font-extrabold text-xs">
                    DS
                  </div>
                  <div>
                    <h4 className="font-heading font-bold text-brand-moss text-sm">Damilola S.</h4>
                    <p className="font-sans text-brand-charcoal/55 text-xs">London - IGCSE Chemistry</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Tutor Directory Discovery Engine (Pillars 1, 2, 3, 4, 7) */}
      <div id="marketplace" className="scroll-mt-24">
        <Suspense fallback={<LoadingFallback />}>
          <TutorDirectory 
            teachers={teachers} 
            selectedCurrency={selectedCurrency} 
            onBookClick={handleBookClick}
            formatCurrency={formatCurrency}
            convertMinor={convertMinor}
            onTeacherSelect={handleTutorProfileSelect}
            onWatchVideo={(teacher) => setWatchingTeacherVideo(teacher)}
            onRequestTutor={() => setIsRequestTutorOpen(true)}
          />
        </Suspense>
      </div>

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

      {/* Manifesto */}
      <section id="manifesto" className="relative py-16 sm:py-24 md:py-32 bg-brand-charcoal text-brand-cream overflow-hidden">
        <div 
          className="absolute inset-0 bg-cover bg-center opacity-10 mix-blend-overlay pointer-events-none"
          style={{ backgroundImage: `url('https://images.unsplash.com/photo-1545167622-3a6ac756afa4?q=80&w=1600&auto=format&fit=crop')` }}
        />
        <div className="relative z-10 max-w-5xl mx-auto px-6 text-center">
          <p className="font-heading text-lg sm:text-2xl text-brand-cream/60 tracking-wide uppercase mb-8 sm:mb-12">
            Most online home tutoring sites focus on: basic tutor matching.
          </p>
          <div className="h-px w-24 bg-brand-cream/15 mx-auto mb-8 sm:mb-12" />
          <h2 className="font-drama italic text-3xl sm:text-5xl md:text-7xl leading-tight text-white font-light">
            We focus on: verified <span className="text-brand-clay not-italic font-heading font-bold">instructional excellence and private lessons.</span>
          </h2>
        </div>
      </section>

      {/* Stacking protocol cards (Fluid natural scroll on mobile; GSAP scrub stack on desktop) */}
      <section id="protocol" className="relative bg-brand-moss text-brand-cream py-16 sm:py-20 lg:min-h-screen flex flex-col justify-between overflow-hidden">
        <div className="max-w-7xl mx-auto px-6 w-full mb-8">
          <h2 className="font-heading font-bold text-3xl sm:text-5xl tracking-tight text-white mb-2">
            Vetting Protocol for Home Tutoring & Lessons
          </h2>
        </div>

        <div className="relative flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 flex flex-col gap-6 lg:gap-0 lg:block min-h-0 lg:min-h-[70vh]">
          {/* Card 1 */}
          <div className="protocol-stack relative lg:absolute lg:inset-0 flex items-center justify-center w-full">
            <div className="bg-brand-charcoal border border-brand-cream/10 rounded-3xl lg:rounded-[3rem] w-full p-6 sm:p-10 md:p-16 grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-center lg:min-h-[70vh] shadow-xl">
              <div className="space-y-6">
                <span className="font-mono text-xs text-brand-clay tracking-widest block">01 // VERIFICATION</span>
                <h3 className="font-heading font-bold text-3xl sm:text-5xl text-white">Background Vetting & ID Verification</h3>
                <p className="font-sans text-brand-cream/70 text-base leading-relaxed">
                  Every private tutor undergoes strict ID validation, degree credential checks, and background vetting to ensure maximum safety for child home tutoring.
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
                <span className="font-mono text-xs text-brand-clay tracking-widest block">02 // INSTRUCTION</span>
                <h3 className="font-heading font-bold text-3xl sm:text-5xl text-white">Pedagogical & AI Instruction Training</h3>
                <p className="font-sans text-brand-cream/70 text-base leading-relaxed">
                  Our educators undergo continuous training in digital class instruction, curriculum alignment, and leveraging AI tools for adaptive private lessons.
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
                    <span>VETTING: RUNNING</span>
                    <span>1.5 PRO READY</span>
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
                <span className="font-mono text-xs text-brand-clay tracking-widest block">03 // SETTLEMENT</span>
                <h3 className="font-heading font-bold text-3xl sm:text-5xl text-white">Secure Payment & Escrow Settlement</h3>
                <p className="font-sans text-brand-cream/70 text-base leading-relaxed">
                  Escrowed funds are released safely to the tutor's account only after successful lesson delivery, ensuring absolute trust and financial safety.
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

      {/* FAQ Section */}
      <section className="py-24 px-6 md:px-16 lg:px-24 bg-white border-b border-brand-moss/10">
        <div className="max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-16 items-start">
          
          {/* Left Column */}
          <div className="lg:col-span-5 space-y-6 lg:sticky lg:top-28">
            <div>
              <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-3">COMMON QUESTIONS</span>
              <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss leading-tight tracking-tight">
                Questions About Online Home Tutoring & Private Lessons.
              </h2>
              <p className="font-sans text-brand-charcoal/70 mt-6 text-sm leading-relaxed">
                Still have questions? Our team is on WhatsApp — tap the button below and we will answer in under 5 minutes.
              </p>
            </div>

            <a 
              href="https://wa.me/2340000000000" 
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
                q: "What if my child is not happy with the first lesson?",
                a: "Full refund on your first session with any teacher. No questions, no forms. Just let us know within 48 hours and your money is returned."
              },
              {
                q: "Can sessions be recorded?",
                a: "Yes, with consent from both teacher and parent. Recordings are stored securely and accessible for 30 days. They are automatically deleted after that. Access is private — only you and the teacher can view."
              },
              {
                q: "How do I know the teacher is really qualified?",
                a: "Every teacher on EduVista has submitted government-issued ID and qualification documents reviewed by our admin team. They have also completed our ELITE TEACHERS ACADEMY and hold a verified badge. Fewer than 1 in 5 applicants are accepted."
              },
              {
                q: "What happens if the teacher does not show up?",
                a: "Your payment is in escrow and is never released if the session does not happen. You receive a full refund automatically within 24 hours, with no forms to fill."
              },
              {
                q: "How is the teaching time tracked? Can it be manipulated?",
                a: "The session clock is server-side — it cannot be changed by the teacher or student. It logs every second and pauses if either party disconnects. The log is available to you to review after every session."
              },
              {
                q: "Can I pay in GBP, USD, or CAD?",
                a: "Yes. Select your currency in the top navigation. We accept NGN, USD, GBP, EUR, GHS, and CAD via Paystack. Your teacher earns in their currency — you pay in yours."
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
            <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-extrabold block">
              YOUR CHILD'S EDUCATION IS NOT SOMETHING TO LEAVE TO CHANCE
            </span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl md:text-5xl text-white leading-tight tracking-tight">
              Provide the Best Online Home Tutoring & Lessons for Your Child. <br />
              <span className="font-drama italic text-brand-clay font-light text-4xl sm:text-5xl md:text-6xl block mt-2">
                Start with an elite private lesson today.
              </span>
            </h2>
            <p className="font-sans text-brand-cream/80 text-sm sm:text-base max-w-2xl mx-auto leading-relaxed pt-2">
              Join families across Nigeria and the diaspora who trust EduVista Africa for their children's private tutoring. Verified teachers. Transparent progress. Payment protection. Always.
            </p>

            <div className="flex flex-col sm:flex-row gap-4 justify-center pt-6">
              <a 
                href="#marketplace"
                className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center justify-center gap-2 hover:bg-brand-clay/90"
              >
                Find My Child's Teacher →
              </a>
              <a 
                href="#marketplace" 
                className="btn-magnetic font-sans font-bold text-xs uppercase tracking-wider bg-transparent text-white border border-white/30 hover:bg-white/10 px-8 py-4 rounded-full"
              >
                View Verified Teachers
              </a>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-6 pt-8 text-[11px] text-brand-cream/60 font-medium">
              <span className="flex items-center gap-1.5">✓ First lesson money-back guarantee</span>
              <span className="flex items-center gap-1.5">✓ No subscription. No pre-payment.</span>
              <span className="flex items-center gap-1.5">✓ Pay in your currency</span>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing / Packages */}
      <section id="pricing" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-cream text-brand-charcoal">
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-16">
            <h2 className="font-heading font-bold text-3xl sm:text-5xl text-brand-moss tracking-tight">
              Begin Academic Acceleration
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-8 items-center max-w-6xl mx-auto">
            {/* Trial */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 flex flex-col justify-between h-[500px] custom-card-shadow hover-lift">
              <div className="space-y-6">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">Single session</span>
                  <h3 className="font-heading font-bold text-2xl text-brand-moss mt-1">Starter Session</h3>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="font-heading text-4xl font-bold text-brand-moss">
                    {formatCurrency(convertMinor(350000, selectedCurrency), selectedCurrency)}
                  </span>
                  <span className="font-mono text-xs text-brand-charcoal/50 block mt-1">/ one-time</span>
                </div>
                <ul className="space-y-3 font-sans text-xs text-brand-charcoal/80">
                  <li className="flex items-center gap-2">✓ 1-on-1 Private Lesson</li>
                  <li className="flex items-center gap-2">✓ Local Escrow Protection</li>
                  <li className="flex items-center gap-2">✓ 100% Refundable Guarantee</li>
                </ul>
              </div>
              <a href="#marketplace" className="btn-magnetic w-full py-3.5 px-6 rounded-full border border-brand-moss text-brand-moss font-bold hover:bg-brand-clay hover:border-brand-clay hover:text-white transition-colors text-xs uppercase tracking-wider text-center">
                Book Lesson Now
              </a>
            </div>

            {/* Performance */}
            <div className="bg-brand-moss border border-brand-moss rounded-[2.5rem] p-8 flex flex-col justify-between h-[540px] text-brand-cream relative shadow-2xl scale-105 z-10 border-2 border-brand-clay">
              <div className="absolute top-0 right-8 -translate-y-1/2 bg-brand-clay text-white font-mono text-[10px] tracking-widest uppercase font-bold py-1 px-4 rounded-full">
                RECOMMENDED
              </div>
              <div className="space-y-6">
                <div>
                  <span className="font-mono text-2xs text-brand-cream/50 block uppercase">8 Session Pack</span>
                  <h3 className="font-heading font-bold text-2xl text-white mt-1 font-bold">Performance Bundle</h3>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="font-heading text-4xl font-bold text-white">
                    {formatCurrency(convertMinor(2400000, selectedCurrency), selectedCurrency)}
                  </span>
                  <span className="font-mono text-xs text-brand-cream/50 block mt-1">/ month</span>
                </div>
                <ul className="space-y-3 font-sans text-xs text-brand-cream/90">
                  <li className="flex items-center gap-2">✓ 8 Live Private Classes</li>
                  <li className="flex items-center gap-2">✓ Attendance & Score Tracking</li>
                  <li className="flex items-center gap-2">✓ Cognitive Gemini Insights</li>
                  <li className="flex items-center gap-2">✓ Secure Escrow Release</li>
                </ul>
              </div>
              <a href="#marketplace" className="btn-magnetic w-full py-4 px-6 rounded-full bg-brand-clay text-white font-bold hover:bg-brand-clay/90 transition-colors shadow-lg text-xs uppercase tracking-wider text-center">
                Book Bundle
              </a>
            </div>

            {/* Academic Prep */}
            <div className="bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 flex flex-col justify-between h-[500px] custom-card-shadow hover-lift">
              <div className="space-y-6">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-brand-charcoal/50 block">16 Session Intensive</span>
                  <h3 className="font-heading font-bold text-2xl text-brand-moss mt-1 font-bold">Academic Prep</h3>
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="font-heading text-4xl font-bold text-brand-moss">
                    {formatCurrency(convertMinor(4500000, selectedCurrency), selectedCurrency)}
                  </span>
                  <span className="font-mono text-xs text-brand-charcoal/50 block mt-1">/ month</span>
                </div>
                <ul className="space-y-3 font-sans text-xs text-brand-charcoal/80">
                  <li className="flex items-center gap-2">✓ 16 Live Private Classes</li>
                  <li className="flex items-center gap-2">✓ Priorities Syllabus Mentorship</li>
                  <li className="flex items-center gap-2">✓ Mock WAEC/IGCSE Practice Tests</li>
                </ul>
              </div>
              <a href="#marketplace" className="btn-magnetic w-full py-3.5 px-6 rounded-full border border-brand-moss text-brand-moss font-bold hover:bg-brand-clay hover:border-brand-clay hover:text-white transition-colors text-xs uppercase tracking-wider text-center">
                Book Prep
              </a>
            </div>
          </div>

          {/* Pre-Footer Educator Callout: Register as a Tutor */}
          <div className="mt-16 bg-white border border-brand-moss/10 rounded-[2.5rem] p-8 sm:p-10 max-w-5xl mx-auto shadow-sm flex flex-col md:flex-row items-center justify-between gap-6 hover-lift">
            <div className="flex items-center gap-5">
              <div className="w-14 h-14 rounded-2xl bg-brand-clay/10 text-brand-clay flex items-center justify-center shrink-0">
                <Sparkles className="w-7 h-7 text-brand-clay" />
              </div>
              <div>
                <span className="font-mono text-[10px] uppercase tracking-widest text-brand-clay font-bold block mb-1">
                  TEACH WITH EDUVISTA AFRICA
                </span>
                <h3 className="font-heading font-bold text-2xl text-brand-moss">
                  Join Verified Private Educators
                </h3>
                <p className="font-sans text-xs text-brand-charcoal/70 mt-1 max-w-lg leading-relaxed">
                  Connect with motivated families seeking 1-on-1 online and home lessons. We manage invoicing, scheduling, and escrow protection so you can focus on teaching.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleOpenTeacherSignup}
              className="btn-magnetic shrink-0 font-sans font-bold text-xs uppercase tracking-wider bg-brand-clay hover:bg-brand-clay/90 text-white px-8 py-4 rounded-full shadow-lg shadow-brand-clay/20 flex items-center gap-2 cursor-pointer transition-all active:scale-95"
            >
              <span>Register as a Tutor</span>
              <ArrowRight className="w-4 h-4" />
            </button>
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
              Africa's Best Teachers. The World's Best Students. Connecting local educators with international tutoring standards.
            </p>
            {/* Legal Entity & Registration Badge */}
            <div className="p-3 bg-white/5 border border-white/10 rounded-2xl space-y-1">
              <span className="font-heading font-bold text-xs text-brand-cream flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Morichcare Educational Enterprise
              </span>
              <span className="font-mono text-[10px] text-brand-cream/70 block">
                Official Registration: <strong className="text-brand-clay">RC 2819279</strong>
              </span>
            </div>
            <div className="pt-2 font-mono text-[11px] text-brand-cream/70 flex items-center gap-1.5">
              <span>💬 WhatsApp:</span>
              <a href="https://wa.me/2348136451607" target="_blank" rel="noopener noreferrer" className="text-brand-clay hover:underline font-bold">+234 813 645 1607</a>
            </div>
          </div>
          
          <div>
            <h4 className="font-heading font-semibold text-xs text-brand-clay mb-4 uppercase tracking-widest">Products</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><a href="#directory" className="hover:text-brand-clay transition-colors block">Tutor Directory</a></li>
              <li><a href="#marketplace" className="hover:text-brand-clay transition-colors block">Find Teachers</a></li>
              <li><a href="#academy" className="hover:text-brand-clay transition-colors block">ELITE TEACHERS ACADEMY</a></li>
            </ul>
          </div>
          
          <div>
            <h4 className="font-heading font-semibold text-xs text-brand-clay mb-4 uppercase tracking-widest">Security</h4>
            <ul className="space-y-2.5 font-sans text-xs text-brand-cream/70">
              <li><span className="block text-brand-cream/70">Secure Escrows</span></li>
              <li><span className="block text-brand-cream/70">Biometric Verification</span></li>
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
            <h4 className="font-heading font-semibold text-xs text-brand-clay mb-4 uppercase tracking-widest text-[10px]">Curriculums</h4>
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
              SYSTEM ACTIVE // ESCROW PROTECTED // SECURED BY GEMINI AI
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
          />
        </Suspense>
      </ErrorBoundary>

      <Suspense fallback={<ModalLoadingFallback />}>
        <AuthModal 
          isOpen={isAuthOpen} 
          onClose={() => setIsAuthOpen(false)} 
          onSuccess={handleAuthSuccess}
          initialTab={authTab}
          initialRole={authRole}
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
        />
      </Suspense>

      {/* Mobile Sticky Floating Action Dock (Public/Home View Only) */}
      {currentView === 'home' && (
        <div className="fixed bottom-3 left-3 right-3 z-40 lg:hidden flex items-center justify-between gap-1.5 p-2 bg-brand-charcoal/90 backdrop-blur-md border border-white/15 rounded-full shadow-2xl animate-fade-in font-sans">
          <button
            type="button"
            onClick={() => {
              const el = document.getElementById('directory');
              if (el) el.scrollIntoView({ behavior: 'smooth' });
            }}
            className="flex-1 py-2 px-2.5 rounded-full bg-white/10 hover:bg-white/20 text-white font-heading font-bold text-[10px] uppercase tracking-wider text-center flex items-center justify-center gap-1 transition-all cursor-pointer"
          >
            <Search className="w-3 h-3 text-brand-clay" />
            <span>Find Tutors</span>
          </button>

          <button
            type="button"
            onClick={() => setIsRequestTutorOpen(true)}
            className="flex-1 py-2 px-2.5 rounded-full bg-brand-clay text-white font-heading font-bold text-[10px] uppercase tracking-wider text-center flex items-center justify-center gap-1 shadow-md shadow-brand-clay/30 active:scale-95 transition-all cursor-pointer"
          >
            <Sparkles className="w-3 h-3" />
            <span>Request Tutor</span>
          </button>

          <a
            href="https://wa.me/2348136451607?text=Hello%20EduVista%20Africa!%20I%20would%20like%20to%20inquire%20about%20booking%20a%20vetted%20home%20or%20online%20tutor%20for%20my%20child."
            target="_blank"
            rel="noopener noreferrer"
            className="py-2 px-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-heading font-bold text-[10px] uppercase tracking-wider text-center flex items-center justify-center gap-1 shadow-sm shrink-0 cursor-pointer"
          >
            <MessageSquare className="w-3 h-3 fill-current" />
            <span>WhatsApp</span>
          </a>
        </div>
      )}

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

            {/* Video Body */}
            <div className="aspect-video w-full bg-black relative">
              {watchingTeacherVideo.videoUrl.includes('youtube.com') || watchingTeacherVideo.videoUrl.includes('youtu.be') ? (
                <iframe 
                  className="w-full h-full"
                  src={watchingTeacherVideo.videoUrl.replace('watch?v=', 'embed/')} 
                  title="Teacher Intro Video"
                  frameBorder="0" 
                  allowFullScreen
                />
              ) : (
                <video 
                  controls 
                  autoPlay 
                  className="w-full h-full object-contain"
                  src={watchingTeacherVideo.videoUrl}
                >
                  Your browser does not support the video tag.
                </video>
              )}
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
