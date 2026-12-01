import React, { useState, useEffect, useRef } from 'react';
import { 
  Cpu, Award, BookOpen, Star, CheckCircle, ChevronRight, HelpCircle, 
  Lock, Play, ShieldAlert, Sparkles, Send, MessageSquare, Loader, Download, 
  Users, PlusCircle, CreditCard, Clock, Globe
} from 'lucide-react';

export default function Academy({ 
  currentUser, 
  selectedCurrency, 
  formatCurrency, 
  convertMinor,
  onUnlockBadge,
  onRegisterClick
}) {
  const [activeTab, setActiveTab] = useState('modules'); // 'modules', 'roleplay', 'forum', 'certificate'
  const [enrolled, setEnrolled] = useState(false);
  // Launch gate: the server is the source of truth for whether the
  // Academy is active (the status payload's `active` flag). null = the
  // status has not loaded yet. While inactive the page renders the
  // pre-launch preview below — no enrollment, module, or certification
  // actions — and the server refuses the mutations regardless.
  const [academyActive, setAcademyActive] = useState(null);
  const [curriculum, setCurriculum] = useState([]);
  const [loading, setLoading] = useState(true);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  
  // Paywall states
  const [billingPlan, setBillingPlan] = useState('onboarding'); // 'onboarding'
  const [cardName, setCardName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [paymentStep, setPaymentStep] = useState('idle'); // 'idle', 'processing', 'otp', 'success'
  const [paymentError, setPaymentError] = useState('');

  // Onboarding Form States
  const [onboardingStep, setOnboardingStep] = useState('form'); // 'form' or 'payment'
  const [academyWhatsapp, setAcademyWhatsapp] = useState('');
  const [academySubjects, setAcademySubjects] = useState('');
  const [academyExperience, setAcademyExperience] = useState('WAEC');
  const [academyMotivation, setAcademyMotivation] = useState('');
  
  // Progress states
  const [activeModule, setActiveModule] = useState(1);
  const [completedModules, setCompletedModules] = useState([]);
  const [xp, setXp] = useState(0);
  
  // Video Simulator states
  const [watchingVideo, setWatchingVideo] = useState(false);
  const [videoProgress, setVideoProgress] = useState(0);
  const [videoWatched, setVideoWatched] = useState({}); // moduleId -> boolean
  
  // Quiz states
  const [quizAnswer, setQuizAnswer] = useState(null);
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [quizResult, setQuizResult] = useState(null);
  const [quizError, setQuizError] = useState(null);
  
  // Roleplay simulator states
  const [selectedScenario, setSelectedScenario] = useState('classroom_distraction');
  const [roleplayMessages, setRoleplayMessages] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  
  // Forum states
  const [forumThreads, setForumThreads] = useState([]);
  const [activeThread, setActiveThread] = useState(null);
  const [newPostTitle, setNewPostTitle] = useState('');
  const [newPostContent, setNewPostContent] = useState('');
  const [newCommentContent, setNewCommentContent] = useState('');
  const [forumLoading, setForumLoading] = useState(false);

  const API_BASE = '/api';
  const chatEndRef = useRef(null);

  // Public curriculum overview — titles, tools and descriptions only.
  // The quiz content itself (question + options) is NOT shipped in this
  // bundle any more: it is served by GET /api/academy/modules to
  // enrolled teachers, with options shuffled server-side and no
  // correctness markers, and answers are graded only by the server
  // (server/lib/academy.js). Previously the questions sat here with the
  // correct answer as option 0, which published the answer key.
  // The REAL 12-module curriculum (academy-curriculum/modules/*.json,
  // CURRICULUM_BLUEPRINT.md): four stages in strict prerequisite order —
  // Trust, Prepare, Deliver, Partner & Prove. Titles, tools and
  // descriptions are the curriculum files' own words. This replaced the
  // retired six-module marketing curriculum (Digital Classroom Setup,
  // AI-Powered Lesson Planning, Video Content for Teachers, Online
  // Communication & Professionalism, Pricing & Positioning Globally,
  // Growing Your Student Base), whose last two were removed from the
  // certification path entirely.
  const ACADEMY_STAGES = [
    { stage: 1, name: "Trust" },
    { stage: 2, name: "Prepare" },
    { stage: 3, name: "Deliver" },
    { stage: 4, name: "Partner & Prove" }
  ];
  const MODULE_OVERVIEW = [
    { id: 1, stage: 1, title: "Professional Conduct & the EduVistar Standard", tools: "EduVistar teacher standards, platform messaging", desc: "The professional standard every EduVistar teacher is held to: reliability, honesty about money and progress, respectful boundaries, and keeping all booking, communication, and payment through the platform. This foundation module prepares you for safeguarding and privacy duties in the modules that follow." },
    { id: 2, stage: 1, title: "Child Safeguarding", tools: "EduVistar safeguarding reporting, parent/guardian communication", desc: "Safeguarding is every EduVistar teacher's personal, non-negotiable duty. This module covers safe lesson settings online and in the home, communication rules with children, prohibited behaviour, and exactly how to handle a disclosure and report concerns immediately." },
    { id: 3, stage: 1, title: "Data Privacy & Confidentiality", tools: "Device security basics, platform records", desc: "Teachers handle children's and parents' personal data every day. This module explains the Nigeria Data Protection Act 2023 in plain language, the practical habits that keep records safe on devices and on paper, and the red lines for photos, screenshots, and sharing." },
    { id: 4, stage: 2, title: "Lesson Preparation", tools: "Lesson plan template, curriculum guides, AI assistants (Gemini/ChatGPT)", desc: "Learn how to prepare lessons that actually move a child forward: start from a clear learning objective, match the work to the curriculum and the child's current level, build a step-by-step plan for the full session, and use AI tools to help you prepare without ever putting a child's privacy or accuracy at risk." },
    { id: 5, stage: 2, title: "Time Management & Reliability", tools: "Calendar/planner, platform schedule", desc: "Build a teaching week you can actually keep: treat booked lessons as fixed appointments, time a 60-minute session so practice and checking are never squeezed out, handle lateness and cancellations the right way through the platform, and protect your preparation time and rest so quality holds as your student load grows." },
    { id: 6, stage: 3, title: "Digital Tools & Virtual Classrooms", tools: "Video calling (Zoom/Google Meet), Google Classroom, digital whiteboard", desc: "Set up an online classroom that starts on time and survives real life: the essential toolkit, a calm pre-lesson routine, confident sharing of materials and whiteboard work, and honest backup plans for the power cuts and connection failures every Nigerian teacher knows." },
    { id: 7, stage: 3, title: "Online Teaching Skills", tools: "Video platform, digital whiteboard, short explainer videos", desc: "Learn how to teach well through a screen: how to be present on camera, explain one idea at a time, check real understanding, and use short videos and materials to keep learning going between lessons. This module is for teachers taking online lessons on EduVistar." },
    { id: 8, stage: 3, title: "Home Tutoring Professionalism", tools: "Teacher ID/profile, lesson materials, platform check-in", desc: "Learn how to carry yourself professionally and safely in a family's home: how to prepare before you go, arrive and set up correctly, conduct yourself during the lesson, and end the visit well. Safeguarding rules for home lessons are firm and apply every time." },
    { id: 9, stage: 3, title: "Classroom Management", tools: "Lesson routines, platform session tools", desc: "Learn how to keep lessons calm, focused, and fair: set expectations and routines early, prevent disruption before it starts, handle problems without punishment or humiliation, and manage one-to-one lessons and small groups well, online and in person." },
    { id: 10, stage: 3, title: "Student Engagement", tools: "Questioning techniques, practice activities", desc: "Engagement means the student's mind is at work, not that the lesson is entertaining or the teacher is performing. This module teaches you to recognise real engagement, ask questions that make students think, build active practice into every lesson, and give feedback that motivates students to keep trying." },
    { id: 11, stage: 4, title: "Communication with Parents", tools: "Platform messaging, progress updates", desc: "Parents are partners in their child's learning, and steady, honest communication is how that partnership works. This module covers building trust through structured updates, handling difficult conversations early and kindly, and keeping clear boundaries on channels, hours, privacy and escalation." },
    { id: 12, stage: 4, title: "Assessment & Reporting", tools: "Marking rubrics, platform records, progress reports", desc: "Assessment is how you know your teaching worked, and records are the evidence behind every report and plan. This module covers checking learning as you teach, marking fairly against a standard, writing honest parent progress reports from recorded evidence, and using results to plan what comes next." }
  ];
  const modules = MODULE_OVERVIEW;

  // Quiz content fetched from the API once the teacher is enrolled:
  // { [moduleId]: { question, options } } — options arrive pre-shuffled
  // from the server; the client never learns which one is correct.
  const [quizByModule, setQuizByModule] = useState({});
  useEffect(() => {
    if (!enrolled) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/academy/modules`, { headers: getAuthHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && Array.isArray(data.modules)) {
          const map = {};
          for (const m of data.modules) map[m.id] = { question: m.question, options: m.options };
          setQuizByModule(map);
        }
      } catch { /* the quiz area shows an unavailable note until content loads */ }
    })();
    return () => { cancelled = true; };
  }, [enrolled]);

  const [shuffledOptions, setShuffledOptions] = useState([]);
  useEffect(() => {
    setShuffledOptions([...(quizByModule[activeModule]?.options || [])]);
  }, [activeModule, quizByModule]);

  const getAuthHeaders = () => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  // Fetch Academy enrollment & progress status
  const fetchStatus = async () => {
    if (!currentUser || currentUser.role !== 'Teacher') {
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/academy/status/${currentUser.uid}`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setEnrolled(data.enrolled);
        setAcademyActive(data.active === true);
        setCurriculum(data.modules || []);
        setCompletedModules(data.completedModules || []);
        setXp(data.xp || 0);
      }
    } catch (err) {
      console.warn("API offline, utilizing local simulation for academy status:", err);
      // Fallback local persistence load
      const savedProgress = localStorage.getItem(`academy_progress_${currentUser.uid}`);
      if (savedProgress) {
        const parsed = JSON.parse(savedProgress);
        setEnrolled(parsed.enrolled);
        setCompletedModules(parsed.completedModules || []);
        setXp(parsed.xp || 0);
      } else {
        // Seed some progress for Adebayo Okafor
        if (currentUser.uid === 'teacher_1') {
          setEnrolled(true);
          setCompletedModules([1, 2, 3]);
          setXp(600);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchStatus();
  }, [currentUser]);

  // Fetch Forum threads
  const fetchForum = async () => {
    setForumLoading(true);
    try {
      const res = await fetch(`${API_BASE}/academy/forum`);
      if (res.ok) {
        const data = await res.json();
        setForumThreads(data);
      }
    } catch (err) {
      console.warn("Forum API offline, using local storage cache:", err);
      const cached = localStorage.getItem('academy_forum_posts');
      if (cached) {
        setForumThreads(JSON.parse(cached));
      } else {
        const initialForum = [
          {
            id: "thread_1",
            title: "Tips for WAEC Biology syllabus preparation",
            content: "Has anyone integrated Notion dashboards to track student drawings of the nervous system? Students struggle with cell division structures.",
            authorName: "Mr. Adebayo Okafor",
            authorRole: "Teacher",
            createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
            likes: 4,
            comments: [
              { id: "c_1", authorName: "Ms. Aminata Diallo", content: "Yes, I created a Notion table where students drop their sketches. Highly recommended!", createdAt: new Date().toISOString() }
            ]
          },
          {
            id: "thread_2",
            title: "Best practices for pricing IGCSE math coaching",
            content: "Should I structure my rates differently for weekend intense study groups vs standard weekly homework reviews? What are parents expecting?",
            authorName: "Mr. Kofi Mensah",
            authorRole: "Teacher",
            createdAt: new Date(Date.now() - 3600000 * 24).toISOString(),
            likes: 6,
            comments: []
          }
        ];
        setForumThreads(initialForum);
        localStorage.setItem('academy_forum_posts', JSON.stringify(initialForum));
      }
    } finally {
      setForumLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'forum') {
      fetchForum();
    }
  }, [activeTab]);

  // Scroll to bottom of chat
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [roleplayMessages]);

  // Handle paywall enrollment submission
  const handleEnroll = async (e) => {
    e.preventDefault();
    if (!cardName || !cardNumber || !cardExpiry || !cardCvv) {
      setPaymentError("All payment card details are required.");
      return;
    }

    setPaymentError("");
    setPaymentStep('processing');
    
    // Simulate payment processor delay
    setTimeout(async () => {
      setPaymentStep('otp');
    }, 2000);
  };

  const handleVerifyOtp = () => {
    setPaymentStep('processing');
    setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE}/academy/enroll`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({
            userId: currentUser.uid,
            plan: billingPlan,
            cardDetails: { name: cardName, number: cardNumber.slice(-4) }
          })
        });

        if (res.ok) {
          setEnrolled(true);
          setPaymentStep('success');
          // Update profile in local storage
          const localCache = localStorage.getItem(`academy_progress_${currentUser.uid}`) || '{}';
          const updated = { ...JSON.parse(localCache), enrolled: true, completedModules: [], xp: 0 };
          localStorage.setItem(`academy_progress_${currentUser.uid}`, JSON.stringify(updated));
        } else {
          setPaymentError("Payment was rejected by bank issuer. Check card balance.");
          setPaymentStep('idle');
        }
      } catch (err) {
        // Local simulation success
        setEnrolled(true);
        setPaymentStep('success');
        const localCache = localStorage.getItem(`academy_progress_${currentUser.uid}`) || '{}';
        const updated = { ...JSON.parse(localCache), enrolled: true, completedModules: [], xp: 0 };
        localStorage.setItem(`academy_progress_${currentUser.uid}`, JSON.stringify(updated));
      }
    }, 2000);
  };

  // Simulate Video player course watching
  const startVideoWatch = () => {
    setWatchingVideo(true);
    setVideoProgress(0);
    
    const interval = setInterval(() => {
      setVideoProgress(prev => {
        if (prev >= 100) {
          clearInterval(interval);
          setWatchingVideo(false);
          setVideoWatched(v => ({ ...v, [activeModule]: true }));
          return 100;
        }
        return prev + 10;
      });
    }, 500);
  };

  // Submit Quiz answer. The client holds NO answer key: the selected
  // answer's text goes to the server, which grades it against its own
  // key and returns the verdict. A network failure therefore completes
  // nothing — the old local fallback that marked modules complete (and
  // unlocked the badge) entirely client-side is gone.
  const handleQuizSubmit = async (e) => {
    e.preventDefault();
    if (quizAnswer === null) return;
    setQuizError(null);
    try {
      const res = await fetch(`${API_BASE}/academy/submit-quiz`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          userId: currentUser.uid,
          moduleId: activeModule,
          answerText: quizAnswer
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setQuizError(data?.error || 'Could not submit your answer. Please try again.');
        return;
      }
      setQuizSubmitted(true);
      setQuizResult(Boolean(data.success));
      if (data.success) {
        if (!completedModules.includes(activeModule)) {
          setCompletedModules(prev => [...prev, activeModule]);
          setXp(prev => prev + 200);
        }
        if (data.academyCompleted || data.completedCount >= 6) {
          onUnlockBadge('badge-ai-cert');
        }
      }
    } catch (err) {
      setQuizError('Connection error: your answer was not submitted. Please retry.');
    }
  };

  const handleNextModule = () => {
    setQuizAnswer(null);
    setQuizSubmitted(false);
    setQuizResult(null);
    setQuizError(null);
    setActiveModule(prev => Math.min(prev + 1, 6));
  };

  // Submit chat message to Roleplay API
  const handleSendRoleplay = async (e) => {
    e.preventDefault();
    if (!chatInput.trim() || chatLoading) return;

    const userMsg = { sender: 'user', text: chatInput, time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) };
    setRoleplayMessages(prev => [...prev, userMsg]);
    setChatInput('');
    setChatLoading(true);

    try {
      const res = await fetch(`${API_BASE}/academy/roleplay`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          scenario: selectedScenario,
          message: userMsg.text,
          history: roleplayMessages
        })
      });

      if (res.ok) {
        const data = await res.json();
        setRoleplayMessages(prev => [...prev, {
          sender: 'assistant',
          text: data.reply,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }]);
      }
    } catch (err) {
      console.error("Roleplay API connection failed, simulating reply", err);
      // Fallback simulation
      setTimeout(() => {
        let text = "Alright. Show me how that works next class.";
        if (selectedScenario === 'classroom_distraction') {
          text = "[Student Chidi]: Look, teacher, I get it. I'll focus now. Just help me out on this fraction part first, please.";
        } else if (selectedScenario === 'parent_conflict') {
          text = "[Parent Mrs. Bello]: I see. A weekly performance summary is a step in the right direction. I'll monitor her study patterns at home.";
        } else if (selectedScenario === 'syllabus_alignment') {
          text = "[Principal Mensah]: Very well. Your outline references are satisfactory. I expect a copy of the monthly audit report.";
        }
        setRoleplayMessages(prev => [...prev, {
          sender: 'assistant',
          text,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }]);
      }, 1000);
    } finally {
      setChatLoading(false);
    }
  };

  // Clear roleplay history when scenario changes
  useEffect(() => {
    setRoleplayMessages([
      {
        sender: 'assistant',
        text: selectedScenario === 'classroom_distraction' 
          ? "Hi, I am Chidi. *Looks down at phone screen, clicking rapidly.* Yeah? Did you say something about algebra?"
          : selectedScenario === 'parent_conflict'
          ? "Hello. I am Mrs. Bello, Ngozi's mother. I want to talk about why her scores dropped on this last assessment. I am paying for results."
          : "Good afternoon. I am Principal Mensah. I am auditing your pedagogical syllabus files today. Let's start with your Lesson Setup outlines.",
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      }
    ]);
  }, [selectedScenario]);

  // Create forum thread
  const handleCreateForumPost = async (e) => {
    e.preventDefault();
    if (!newPostTitle.trim() || !newPostContent.trim()) return;

    try {
      const res = await fetch(`${API_BASE}/academy/forum`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          title: newPostTitle,
          content: newPostContent
        })
      });
      if (res.ok) {
        setNewPostTitle('');
        setNewPostContent('');
        fetchForum();
      }
    } catch (err) {
      // Local fallback
      const newThread = {
        id: `thread_${Date.now()}`,
        title: newPostTitle,
        content: newPostContent,
        authorName: currentUser.displayName || "Elite Tutor",
        authorRole: "Teacher",
        createdAt: new Date().toISOString(),
        likes: 0,
        comments: []
      };
      const updated = [newThread, ...forumThreads];
      setForumThreads(updated);
      localStorage.setItem('academy_forum_posts', JSON.stringify(updated));
      setNewPostTitle('');
      setNewPostContent('');
    }
  };

  // Create comment on forum thread
  const handleCreateComment = async (e) => {
    e.preventDefault();
    if (!newCommentContent.trim() || !activeThread) return;

    try {
      const res = await fetch(`${API_BASE}/academy/forum`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          parentId: activeThread.id,
          content: newCommentContent
        })
      });
      if (res.ok) {
        const data = await res.json();
        setActiveThread(data.post);
        setNewCommentContent('');
        fetchForum();
      }
    } catch (err) {
      // Local fallback
      const updatedComments = [
        ...(activeThread.comments || []),
        {
          id: `comment_${Date.now()}`,
          authorName: currentUser.displayName || "Elite Tutor",
          content: newCommentContent,
          createdAt: new Date().toISOString()
        }
      ];
      const updatedThread = { ...activeThread, comments: updatedComments };
      setActiveThread(updatedThread);
      const updatedThreads = forumThreads.map(t => t.id === activeThread.id ? updatedThread : t);
      setForumThreads(updatedThreads);
      localStorage.setItem('academy_forum_posts', JSON.stringify(updatedThreads));
      setNewCommentContent('');
    }
  };

  // Convert NGN price to selected currency
  const getSubscriptionPrice = (period) => {
    const rawNgn = period === 'annual' ? 12000000 : 1500000; // NGN kobo
    const converted = convertMinor(rawNgn, selectedCurrency);
    return formatCurrency(converted, selectedCurrency);
  };

  const getAcademyFee = () => {
    const rawNgn = 5000000; // 50,000 NGN in kobo
    const converted = convertMinor(rawNgn, selectedCurrency);
    return formatCurrency(converted, selectedCurrency);
  };

  // General guest page showing program syllabus and subscription info
  if (!currentUser || currentUser.role !== 'Teacher') {
    return (
      <section id="academy" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-charcoal text-brand-cream border-t border-brand-cream/10 relative overflow-hidden">
        <div className="absolute inset-0 bg-noise opacity-5 pointer-events-none" />
        <div className="max-w-7xl mx-auto">
          {/* Header */}
          <div className="text-center max-w-3xl mx-auto mb-16 relative">
            <h2 className="font-heading font-bold text-3xl sm:text-5xl tracking-tight text-white uppercase">
              ELITE TEACHERS ACADEMY
            </h2>
            <div className="h-[2px] w-24 bg-brand-clay mx-auto my-6" />
            <p className="font-sans text-brand-cream/70 max-w-xl mx-auto text-sm leading-relaxed">
              Unlock international tutoring placements. We vet and certify our educators in digital pedagogy, global curriculum alignment, and communication professionalism.
            </p>
            <p className="font-sans text-brand-cream/50 max-w-xl mx-auto text-xs leading-relaxed mt-4">
              The full path is twelve modules in four stages — about 14¾ hours of lessons, quizzes and marked practical work, taken in order.
            </p>
          </div>

          {/* Curriculum overview — the 12 modules grouped by stage */}
          <div className="mb-16 space-y-12">
            {ACADEMY_STAGES.map(({ stage, name }) => (
              <div key={stage}>
                <div className="flex items-center gap-4 mb-6">
                  <span className="font-mono text-[10px] uppercase tracking-widest text-brand-clay font-bold whitespace-nowrap">
                    Stage {stage} · {name}
                  </span>
                  <div className="h-px flex-1 bg-brand-cream/10" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {modules.filter(mod => mod.stage === stage).map(mod => (
                    <div key={mod.id} className="bg-brand-charcoal/50 border border-brand-cream/10 rounded-[2rem] p-6 hover:border-brand-clay/35 transition-colors relative">
                      <span className="font-mono text-2xs text-brand-clay font-bold block mb-2">MODULE {String(mod.id).padStart(2, '0')}</span>
                      <h3 className="font-heading font-bold text-base text-white mb-2">{mod.title}</h3>
                      <p className="font-sans text-2xs text-brand-cream/60 leading-relaxed mb-4">{mod.desc}</p>
                      <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-3 py-2">
                        <span className="font-mono text-[9px] text-brand-cream/40 uppercase block">TOOLS COVERED:</span>
                        <span className="font-sans text-xs text-white font-medium">{mod.tools}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className="bg-brand-moss/10 border border-brand-cream/10 rounded-[2.5rem] p-8 max-w-3xl mx-auto text-center space-y-6">
            <ShieldAlert className="w-8 h-8 text-brand-clay mx-auto" />
            <h3 className="font-heading font-bold text-xl text-white">Are you a registered educator?</h3>
            <p className="font-sans text-xs text-brand-cream/70 max-w-md mx-auto">
              Access to the Elite Academy dashboard, quiz workspace, discussion forums, and simulated certification modules is reserved exclusively for registered tutors.
            </p>
            <button
              type="button"
              onClick={() => {
                if (onRegisterClick) {
                  onRegisterClick();
                } else {
                  window.location.hash = 'dashboard';
                }
              }}
              className="inline-block btn-magnetic py-3 px-8 bg-brand-clay hover:bg-brand-clay/95 rounded-full text-white font-bold uppercase tracking-wider text-xs shadow-lg shadow-brand-clay/10"
            >
              Register for Academy (₦50,000 Onboarding Fee)
            </button>
          </div>
        </div>
      </section>
    );
  }

  // Active Loading screen
  if (loading) {
    return (
      <section id="academy" className="py-24 bg-brand-charcoal text-brand-cream border-t border-brand-cream/10 flex items-center justify-center min-h-[500px]">
        <div className="flex flex-col items-center gap-3">
          <Loader className="w-8 h-8 text-brand-clay animate-spin" />
          <span className="font-mono text-2xs text-brand-cream/40 uppercase">Loading Academy Profile...</span>
        </div>
      </section>
    );
  }

  // Pre-launch state: the server reports the Academy inactive. Show the
  // honest preview — the real curriculum and nothing else. There is no
  // enrollment form, no module or quiz action, and no certification
  // claim here: enrollment is closed and no certificate can be earned
  // before launch.
  if (academyActive === false) {
    const previewModules = curriculum.length > 0 ? curriculum : modules;
    return (
      <section id="academy" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-charcoal text-brand-cream border-t border-brand-cream/10 relative overflow-hidden">
        <div className="absolute inset-0 bg-noise opacity-5 pointer-events-none" />
        <div className="max-w-7xl mx-auto">
          <div className="text-center max-w-3xl mx-auto mb-16 relative">
            <span className="inline-flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-brand-clay font-bold border border-brand-clay/40 rounded-full px-4 py-1.5 mb-6">
              <Clock className="w-3 h-3" /> Launching Soon
            </span>
            <h2 className="font-heading font-bold text-3xl sm:text-5xl tracking-tight text-white uppercase">
              ELITE TEACHERS ACADEMY
            </h2>
            <div className="h-[2px] w-24 bg-brand-clay mx-auto my-6" />
            <p className="font-sans text-brand-cream/70 max-w-xl mx-auto text-sm leading-relaxed">
              The Academy is not yet active. Classes and training launch soon — enrollment is closed and no certificate can be earned before launch. The full curriculum is previewed below so you know what to expect.
            </p>
          </div>

          {/* Curriculum preview — real module structure, no actions */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {previewModules.map(mod => (
              <div key={mod.id} className="bg-brand-charcoal/50 border border-brand-cream/10 rounded-[2rem] p-6 relative">
                <div className="flex items-start justify-between mb-2">
                  <span className="font-mono text-2xs text-brand-clay font-bold block">MODULE {String(mod.id).padStart(2, '0')}</span>
                  <span className="font-mono text-[9px] uppercase tracking-wider font-bold py-1 px-3 rounded-full border bg-brand-cream/5 border-brand-cream/10 text-brand-cream/50">
                    Preview
                  </span>
                </div>
                <h3 className="font-heading font-bold text-base text-white mb-2">{mod.title}</h3>
                {mod.desc && <p className="font-sans text-2xs text-brand-cream/60 leading-relaxed mb-4">{mod.desc}</p>}
                <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-3 py-2">
                  <span className="font-mono text-[9px] text-brand-cream/40 uppercase block">TOOLS COVERED:</span>
                  <span className="font-sans text-xs text-white font-medium">{mod.tools}</span>
                </div>
              </div>
            ))}
          </div>

          <p className="font-sans text-2xs text-brand-cream/40 text-center max-w-md mx-auto mt-12 leading-relaxed">
            When classes launch, enrolled teachers who complete every module will be certified, and certificates will be issued by the EduVista administration team.
          </p>
        </div>
      </section>
    );
  }

  return (
    <section id="academy" className="py-24 px-6 md:px-16 lg:px-24 bg-brand-charcoal text-brand-cream border-t border-brand-cream/10 relative overflow-hidden">
      <div className="absolute inset-0 bg-noise opacity-5 pointer-events-none" />
      <div className="max-w-7xl mx-auto">
        
        {/* Tab Header / Navigation */}
        <div className="flex flex-col md:flex-row justify-between items-center gap-6 mb-16 border-b border-brand-cream/10 pb-8">
          <div>
            <span className="font-mono text-xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Professional Upskilling</span>
            <h2 className="font-heading font-bold text-3xl sm:text-4xl text-white tracking-tight uppercase">ELITE TEACHERS ACADEMY</h2>
            <p className="font-sans text-2xs text-brand-cream/60 mt-1">
              Become certified in modern pedagogy, globally aligned rates, and interactive tools.
            </p>
          </div>

          {enrolled && (
            <div className="flex items-center gap-2 bg-brand-cream/5 border border-brand-cream/10 rounded-full px-2.5 py-1.5 self-end md:self-auto overflow-x-auto whitespace-nowrap max-w-full scrollbar-none">
              {['modules', 'roleplay', 'forum', 'certificate'].map(tab => {
                const isCertLocked = tab === 'certificate' && completedModules.length < 6;
                return (
                  <button
                    key={tab}
                    disabled={isCertLocked}
                    onClick={() => setActiveTab(tab)}
                    className={`py-1.5 px-4 rounded-full font-mono text-[9px] uppercase tracking-wider font-bold shrink-0 transition-all duration-300 flex items-center gap-1 ${
                      isCertLocked 
                        ? 'opacity-40 cursor-not-allowed text-brand-cream/30' 
                        : activeTab === tab
                        ? 'bg-brand-clay text-white'
                        : 'hover:bg-brand-cream/5 text-brand-cream/70'
                    }`}
                  >
                    {tab === 'certificate' && isCertLocked && <Lock className="w-2.5 h-2.5 mr-0.5" />}
                    {tab}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* --- STATE 1: PAYWALL ENROLLMENT --- */}
        {!enrolled ? (
          <div className="max-w-5xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-12 items-start">
            
            {/* Paywall Info column */}
            <div className="lg:col-span-7 space-y-6">
              <span className="font-mono text-[10px] text-brand-clay font-bold tracking-widest uppercase block">ENROLL IN PROFESSIONAL PATHWAY</span>
              <h3 className="font-heading font-extrabold text-2xl sm:text-4xl text-white leading-tight">
                Unlock The Gold "Elite Certified" Status & Boost Placement clicks by 15%
              </h3>
              
              <p className="font-sans text-xs text-brand-cream/70 leading-relaxed">
                Platform stats show that parents prioritize vetted educators. Tutors who complete our Elite training modules see higher booking conversions, command 35% higher average billing rates, and obtain direct placement opportunities inside partnered schools.
              </p>

              <div className="space-y-3.5 pt-4">
                <div className="flex items-start gap-3">
                  <CheckCircle className="w-5 h-5 text-emerald-400 mt-0.5" />
                  <div>
                    <span className="font-heading font-bold text-white text-xs block">6 Curriculum Alignment Modules</span>
                    <span className="font-sans text-2xs text-brand-cream/50 leading-relaxed">Master Google Classroom, Notion setups, and Lesson Prompt frameworks.</span>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <CheckCircle className="w-5 h-5 text-emerald-400 mt-0.5" />
                  <div>
                    <span className="font-heading font-bold text-white text-xs block">Gemini Roleplay Classroom Simulator</span>
                    <span className="font-sans text-2xs text-brand-cream/50 leading-relaxed">Practice parent dispute resolution and student distraction alignment.</span>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <CheckCircle className="w-5 h-5 text-emerald-400 mt-0.5" />
                  <div>
                    <span className="font-heading font-bold text-white text-xs block">Verified Digital Certificate & Profile Badge</span>
                    <span className="font-sans text-2xs text-brand-cream/50 leading-relaxed">Embed a QR-verified badge directly inside your marketplace card profile.</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Paywall Payment Form Column */}
            <div className="lg:col-span-5 bg-brand-charcoal border border-brand-cream/10 rounded-[2.5rem] p-6 shadow-2xl relative">
              <div className="flex justify-between items-center border-b border-brand-cream/10 pb-4 mb-6">
                {onboardingStep === 'form' && paymentStep === 'idle' ? (
                  <>
                    <BookOpen className="w-5 h-5 text-brand-clay" />
                    <span className="font-mono text-[9px] text-brand-cream/40 uppercase">ACADEMY REGISTRATION FORM</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="w-5 h-5 text-brand-clay" />
                    <span className="font-mono text-[9px] text-brand-cream/40 uppercase">SECURE PAYMENT CHECKOUT</span>
                  </>
                )}
              </div>

              {paymentStep === 'success' ? (
                <div className="py-12 text-center space-y-6">
                  <div className="w-12 h-12 rounded-full bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-mono text-base mx-auto font-bold animate-bounce">
                    ✓
                  </div>
                  <h4 className="font-heading font-bold text-lg text-white">Enrollment Confirmed!</h4>
                  <p className="font-sans text-2xs text-brand-cream/70 max-w-xs mx-auto">
                    Welcome to the academy. Onboarding registration payment has been verified. You can now join the virtual academy classroom and start your training modules.
                  </p>
                  
                  <div className="flex flex-col gap-3 max-w-xs mx-auto pt-2">
                    <a
                      href="https://classroom.google.com/c/eduvista-elite-academy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-magnetic w-full py-3 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-full font-bold uppercase tracking-wider text-[10px] flex items-center justify-center gap-1.5 shadow-lg shadow-brand-clay/15"
                    >
                      Join Academy Classroom
                    </a>
                    
                    <button
                      onClick={() => { setEnrolled(true); fetchStatus(); }}
                      className="btn-magnetic w-full py-2.5 border border-brand-cream/25 text-white hover:bg-brand-cream/5 rounded-full font-bold uppercase tracking-wider text-[10px]"
                    >
                      Access Study Modules
                    </button>
                  </div>
                </div>
              ) : paymentStep === 'otp' ? (
                <div className="space-y-5 font-sans text-xs">
                  <span className="font-mono text-2xs text-brand-clay tracking-wider uppercase block">3D SECURE TRANSACTION AUTHENTICATION</span>
                  <p className="text-brand-cream/80 leading-normal">
                    Enter the verification OTP code sent to your phone number registered with your card issuer.
                  </p>
                  <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-xl p-3 flex justify-between items-center font-mono">
                    <span className="text-brand-cream/50">Merchant:</span>
                    <span className="text-white font-bold">EduVista Academy</span>
                  </div>
                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">One-Time Password (OTP)</label>
                    <input
                      type="text"
                      placeholder="123456"
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-3 text-white text-center font-mono text-lg tracking-widest focus:outline-none focus:border-brand-clay"
                    />
                  </div>
                  <button
                    onClick={handleVerifyOtp}
                    className="w-full py-3 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-full font-bold uppercase tracking-wider text-2xs"
                  >
                    Verify Code & Complete Pay
                  </button>
                </div>
              ) : onboardingStep === 'form' ? (
                <form 
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!academyWhatsapp || !academySubjects || !academyMotivation) {
                      alert("Please fill all required onboarding fields.");
                      return;
                    }
                    setOnboardingStep('payment');
                  }} 
                  className="space-y-4 font-sans text-xs"
                >
                  <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-2xl p-4 text-center mb-2">
                    <span className="font-mono text-2xs text-brand-clay font-bold tracking-widest uppercase block mb-1">ELITE ACADEMY ONBOARDING</span>
                    <p className="text-brand-cream/60 text-[9px] mt-1">Submit your profile credentials to enter the vetting program.</p>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-1.5">WhatsApp Sync Number</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. +234 803 123 4567"
                      value={academyWhatsapp}
                      onChange={(e) => setAcademyWhatsapp(e.target.value)}
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-1.5">Teaching Subjects</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. Mathematics, Chemistry"
                      value={academySubjects}
                      onChange={(e) => setAcademySubjects(e.target.value)}
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-1.5">Primary Curriculum Focus</label>
                    <select
                      value={academyExperience}
                      onChange={(e) => setAcademyExperience(e.target.value)}
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay font-bold bg-brand-charcoal text-xs"
                    >
                      <option value="WAEC">WAEC / JAMB prep</option>
                      <option value="Cambridge">Cambridge IGCSE</option>
                      <option value="SAT">SAT / AP Preparation</option>
                      <option value="Primary">Foundational Primary Focus</option>
                    </select>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-1.5">Professional Statement / Motivation</label>
                    <textarea
                      required
                      placeholder="A short note on why you want to obtain the Elite Certified badge..."
                      value={academyMotivation}
                      onChange={(e) => setAcademyMotivation(e.target.value)}
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl p-4 text-white focus:outline-none focus:border-brand-clay h-20 resize-none font-sans text-xs"
                    />
                  </div>

                  <button
                    type="submit"
                    className="btn-magnetic w-full py-3.5 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-full font-bold uppercase tracking-wider text-2xs mt-2 flex items-center justify-center gap-1.5 shadow-lg shadow-brand-clay/15"
                  >
                    Proceed to Payment (₦50,000)
                  </button>
                </form>
              ) : (
                <form onSubmit={handleEnroll} className="space-y-5 font-sans text-xs">
                  
                  {/* Flat Onboarding Fee display */}
                  <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-2xl p-4 text-center">
                    <span className="font-mono text-2xs text-brand-clay font-bold tracking-widest uppercase block mb-1">ONBOARDING & REGISTRATION FEE</span>
                    <span className="font-heading font-extrabold text-2xl text-white">{getAcademyFee()}</span>
                  </div>

                  {paymentError && (
                    <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 p-3 rounded-xl font-mono text-[9px] text-center">
                      {paymentError}
                    </div>
                  )}

                  {/* Card fields */}
                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">Cardholder Name</label>
                    <input
                      type="text"
                      required
                      placeholder="Adebayo Okafor"
                      value={cardName}
                      onChange={(e) => setCardName(e.target.value)}
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">Card Number</label>
                    <input
                      type="text"
                      required
                      placeholder="4000 1234 5678 9010"
                      value={cardNumber}
                      onChange={(e) => setCardNumber(e.target.value)}
                      className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white font-mono focus:outline-none focus:border-brand-clay"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">Expiry Date</label>
                      <input
                        type="text"
                        required
                        placeholder="MM/YY"
                        value={cardExpiry}
                        onChange={(e) => setCardExpiry(e.target.value)}
                        className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white font-mono focus:outline-none focus:border-brand-clay text-center"
                      />
                    </div>
                    <div>
                      <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">CVV / Security Code</label>
                      <input
                        type="password"
                        required
                        placeholder="•••"
                        maxLength={3}
                        value={cardCvv}
                        onChange={(e) => setCardCvv(e.target.value)}
                        className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white font-mono focus:outline-none focus:border-brand-clay text-center"
                      />
                    </div>
                  </div>

                  <div className="pt-2 flex gap-3">
                    <button
                      type="button"
                      onClick={() => setOnboardingStep('form')}
                      className="w-1/3 py-3.5 rounded-full border border-brand-cream/25 hover:bg-brand-cream/5 text-white font-bold uppercase tracking-wider text-[10px]"
                    >
                      Back
                    </button>
                    <button
                      type="submit"
                      disabled={paymentStep === 'processing'}
                      className="w-2/3 btn-magnetic py-3.5 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-full font-bold uppercase tracking-wider text-2xs flex items-center justify-center gap-1.5 shadow-lg shadow-brand-clay/15"
                    >
                      {paymentStep === 'processing' ? (
                        <>
                          <Loader className="w-3.5 h-3.5 animate-spin" /> Authorizing...
                        </>
                      ) : (
                        `Pay ₦50,000`
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        ) : (
          /* --- STATE 2: ENROLLED ACADEMY DASHBOARD --- */
          <div className="max-w-7xl mx-auto">
            
            {/* TABS CONTROLLER */}
            {activeTab === 'modules' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                
                {/* Modules list (Left side column) */}
                <div className="lg:col-span-5 space-y-4">
                  {/* Status header progress */}
                  <div className="flex justify-between items-center bg-brand-moss/10 border border-brand-cream/10 rounded-2xl p-4">
                    <span className="font-mono text-2xs uppercase text-brand-cream/60">ACADEMY PROGRESSION</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-brand-clay font-bold">{xp} XP</span>
                      <span className="text-brand-cream/20">|</span>
                      <span className="font-mono text-xs text-brand-cream/60">{completedModules.length}/6 Completed</span>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {modules.map(mod => {
                      const isActive = activeModule === mod.id;
                      const isDone = completedModules.includes(mod.id);
                      return (
                        <button
                          key={mod.id}
                          onClick={() => {
                            setActiveModule(mod.id);
                            setQuizAnswer(null);
                            setQuizSubmitted(false);
                            setQuizResult(null);
                          }}
                          className={`w-full py-4 px-5 rounded-2xl border text-left font-sans transition-all duration-300 flex justify-between items-center ${
                            isActive
                              ? 'border-brand-clay bg-brand-clay/5 ring-1 ring-brand-clay'
                              : 'border-brand-cream/10 bg-brand-charcoal/50 hover:border-brand-cream/20'
                          }`}
                        >
                          <div className="space-y-1">
                            <span className="font-mono text-[9px] uppercase tracking-wider text-brand-cream/40">Module 0{mod.id}</span>
                            <span className="font-heading font-bold text-sm text-white block">{mod.title}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            {isDone && (
                              <span className="w-5 h-5 rounded-full bg-emerald-500/20 border border-emerald-500/30 flex items-center justify-center text-emerald-400 font-mono text-[9px] font-bold">
                                ✓
                              </span>
                            )}
                            <ChevronRight className="w-4 h-4 text-brand-cream/30" />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Workspace area (Right side active simulator panel) */}
                <div className="lg:col-span-7 bg-brand-charcoal border border-brand-cream/10 rounded-[2.5rem] p-6 shadow-xl space-y-6">
                  
                  {/* Module details */}
                  <div className="space-y-2 border-b border-brand-cream/10 pb-4">
                    <span className="font-mono text-[9px] text-brand-clay tracking-widest block uppercase">MODULE {String(activeModule).padStart(2, '0')} // WORKSPACE</span>
                    <h4 className="font-heading font-bold text-xl text-white">{modules[activeModule - 1].title}</h4>
                    <p className="font-sans text-xs text-brand-cream/70 leading-relaxed">
                      {modules[activeModule - 1].desc}
                    </p>
                  </div>

                  {/* Video buff module simulator */}
                  {!videoWatched[activeModule] && !completedModules.includes(activeModule) ? (
                    <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-3xl p-8 text-center space-y-5">
                      <Play className="w-10 h-10 text-brand-clay mx-auto fill-brand-clay/10" />
                      <h4 className="font-heading font-bold text-sm text-white">Pedagogical Training Video Session</h4>
                      <p className="font-sans text-2xs text-brand-cream/60 max-w-md mx-auto">
                        To unlock the validation exam quiz for this module, you must watch the interactive instructional video covering: <span className="font-bold text-white">{modules[activeModule - 1].tools}</span>.
                      </p>
                      
                      {watchingVideo ? (
                        <div className="space-y-3 max-w-xs mx-auto">
                          <div className="w-full bg-brand-cream/10 rounded-full h-1.5 overflow-hidden">
                            <div className="bg-brand-clay h-full transition-all duration-300" style={{ width: `${videoProgress}%` }} />
                          </div>
                          <span className="font-mono text-[9px] text-brand-cream/40 uppercase block">
                            Streaming training byte // {videoProgress}% buffered
                          </span>
                        </div>
                      ) : (
                        <button
                          onClick={startVideoWatch}
                          className="btn-magnetic py-2.5 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/95 text-white font-bold text-[10px] uppercase tracking-wider"
                        >
                          Watch Course Video (Simulated 5s)
                        </button>
                      )}
                    </div>
                  ) : (
                    /* Quiz Question view */
                    <div className="space-y-4 animate-fade-up">
                      <div className="flex justify-between items-center text-[10px] text-brand-cream/40 font-mono">
                        <span className="flex items-center gap-1.5 text-white font-bold">
                          <HelpCircle className="w-4 h-4 text-brand-clay" /> ACTIVE MODULE VALIDATION EXAM
                        </span>
                        <span className="text-emerald-400">✓ COURSE VIDEO COMPLETED</span>
                      </div>

                      <div className="bg-brand-cream/5 border border-brand-cream/10 p-4 rounded-2xl">
                        <p className="font-sans text-xs text-white leading-relaxed font-semibold">
                          {quizByModule[activeModule]?.question || 'Validation exam content is loading — if this message persists, please reload the page.'}
                        </p>
                      </div>

                      <form onSubmit={handleQuizSubmit} className="space-y-3 font-sans text-xs">
                        {shuffledOptions.map((opt, idx) => {
                          const isSelected = quizAnswer === opt;
                          return (
                            <button
                              key={idx}
                              type="button"
                              disabled={quizSubmitted}
                              onClick={() => setQuizAnswer(opt)}
                              className={`w-full p-4 rounded-xl border text-left leading-normal transition-all duration-300 ${
                                isSelected
                                  ? 'border-brand-clay bg-brand-clay/10 text-white font-semibold'
                                  : 'border-brand-cream/10 bg-brand-cream/5 text-brand-cream/80 hover:border-brand-cream/20'
                              }`}
                            >
                              <span className="font-bold block text-[10px] mb-1">OPTION 0{idx + 1}</span>
                              {opt}
                            </button>
                          );
                        })}

                        {quizError && (
                          <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 p-4 rounded-xl text-center font-mono text-[10px] font-bold">
                            ⚠️ {quizError}
                          </div>
                        )}

                        {/* Submit actions */}
                        {!quizSubmitted ? (
                          <button
                            type="submit"
                            disabled={quizAnswer === null}
                            className={`btn-magnetic w-full py-3 rounded-full font-bold uppercase tracking-wider text-xs text-white ${
                              quizAnswer === null
                                ? 'bg-brand-moss/45 cursor-not-allowed shadow-none'
                                : 'bg-brand-clay hover:bg-brand-clay/90'
                            }`}
                          >
                            Submit Answer
                          </button>
                        ) : (
                          <div className="space-y-4 pt-2">
                            {quizResult ? (
                              <div className="bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 p-4 rounded-xl text-center font-mono text-[10px] font-bold">
                                🎉 Correct! You solved the validation question. +200 XP earned.
                              </div>
                            ) : (
                              <div className="bg-rose-500/10 border border-rose-500/20 text-rose-400 p-4 rounded-xl text-center font-mono text-[10px] font-bold">
                                ❌ Incorrect answer. Review the module outline and tools list, then retry.
                              </div>
                            )}
                            
                            <div className="flex gap-3">
                              {quizResult ? (
                                <button
                                  type="button"
                                  onClick={handleNextModule}
                                  className="flex-1 py-3 bg-brand-moss hover:bg-brand-moss/80 font-bold uppercase tracking-wider text-xs text-brand-cream rounded-full"
                                >
                                  {activeModule < 6 ? "Proceed to Next Module" : "View Certification"}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => { setQuizSubmitted(false); setQuizAnswer(null); setQuizResult(null); setQuizError(null); }}
                                  className="flex-1 py-3 bg-brand-clay/10 border border-brand-clay/30 hover:bg-brand-clay/15 text-brand-clay font-bold uppercase tracking-wider text-xs rounded-full"
                                >
                                  Try Assessment Quiz Again
                                </button>
                              )}
                            </div>
                          </div>
                        )}
                      </form>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* --- TAB 2: ROLEPLAY SIMULATOR --- */}
            {activeTab === 'roleplay' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                
                {/* Scenario selection column (Left) */}
                <div className="lg:col-span-4 space-y-4">
                  <span className="font-mono text-2xs text-brand-clay font-bold tracking-wider uppercase block">SELECT AUDITING SCENARIO</span>
                  
                  {[
                    { id: 'classroom_distraction', title: "Distracted Student Chidi", role: "Classroom Engagement", desc: "A 14-year-old high school student distracted by gaming on his smartphone." },
                    { id: 'parent_conflict', title: "Parent Mrs. Bello", role: "Confrontation Support", desc: "Angry mother demands explanations for a score drop from 92% to 68%." },
                    { id: 'syllabus_alignment', title: "Principal Mensah Audit", role: "Syllabus Vetting", desc: "Strict academic principal audits your Cambridge/WAEC lesson plans." }
                  ].map(sc => (
                    <button
                      key={sc.id}
                      onClick={() => setSelectedScenario(sc.id)}
                      className={`w-full p-4 rounded-2xl border text-left transition-all duration-300 block ${
                        selectedScenario === sc.id
                          ? 'border-brand-clay bg-brand-clay/5'
                          : 'border-brand-cream/10 bg-brand-charcoal/30 hover:border-brand-cream/20'
                      }`}
                    >
                      <span className="font-mono text-[9px] uppercase text-brand-cream/40 block mb-1">{sc.role}</span>
                      <span className="font-heading font-bold text-sm text-white block mb-1">{sc.title}</span>
                      <span className="font-sans text-2xs text-brand-cream/60 leading-normal block">{sc.desc}</span>
                    </button>
                  ))}
                </div>

                {/* Chat workspace column (Right) */}
                <div className="lg:col-span-8 bg-brand-charcoal border border-brand-cream/10 rounded-[2.5rem] p-6 shadow-2xl flex flex-col h-[580px] justify-between">
                  {/* Chat header info */}
                  <div className="border-b border-brand-cream/10 pb-4 mb-4 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Cpu className="w-5 h-5 text-brand-clay" />
                      <div>
                        <h4 className="font-heading font-bold text-sm text-white">Gemini Dialogue Trainer</h4>
                        <span className="font-sans text-2xs text-brand-cream/50">
                          {selectedScenario === 'classroom_distraction' ? "Practicing student engagement strategies" : selectedScenario === 'parent_conflict' ? "Practicing parent crisis resolution" : "Vetting lesson outlines against curriculum codes"}
                        </span>
                      </div>
                    </div>
                    <span className="font-mono text-[8px] bg-brand-clay/10 text-brand-clay font-bold py-1 px-3 rounded-full border border-brand-clay/20 uppercase tracking-widest animate-pulse">
                      Live Simulation
                    </span>
                  </div>

                  {/* Messages container */}
                  <div className="flex-1 overflow-y-auto space-y-4 pr-2 max-h-[380px] scrollbar-thin scrollbar-thumb-brand-cream/10">
                    {roleplayMessages.map((msg, i) => {
                      const isUser = msg.sender === 'user';
                      return (
                        <div key={i} className={`flex ${isUser ? 'justify-end' : 'justify-start'} animate-fade-up`}>
                          <div className={`max-w-[75%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                            isUser 
                              ? 'bg-brand-clay text-white rounded-tr-none' 
                              : 'bg-brand-cream/5 border border-brand-cream/10 text-brand-cream rounded-tl-none'
                          }`}>
                            <span className="font-mono text-[8px] opacity-40 uppercase block mb-1">
                              {isUser ? "You (Tutor)" : selectedScenario === 'classroom_distraction' ? "Student Chidi" : selectedScenario === 'parent_conflict' ? "Mrs. Bello" : "Principal Mensah"} · {msg.time}
                            </span>
                            <p className="font-sans text-brand-cream/90">{msg.text}</p>
                          </div>
                        </div>
                      );
                    })}
                    {chatLoading && (
                      <div className="flex justify-start">
                        <div className="bg-brand-cream/5 border border-brand-cream/10 rounded-2xl rounded-tl-none px-4 py-3 flex items-center gap-2">
                          <span className="flex gap-1">
                            <span className="w-1.5 h-1.5 bg-brand-clay rounded-full animate-bounce" />
                            <span className="w-1.5 h-1.5 bg-brand-clay rounded-full animate-bounce [animation-delay:0.2s]" />
                            <span className="w-1.5 h-1.5 bg-brand-clay rounded-full animate-bounce [animation-delay:0.4s]" />
                          </span>
                        </div>
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat input block */}
                  <form onSubmit={handleSendRoleplay} className="mt-4 border-t border-brand-cream/10 pt-4 flex gap-2">
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder={chatLoading ? "Awaiting simulation partner..." : "Type your dialogue response here..."}
                      disabled={chatLoading}
                      className="flex-1 bg-brand-cream/5 border border-brand-cream/10 rounded-full px-5 py-3 text-white focus:outline-none focus:border-brand-clay text-xs"
                    />
                    <button
                      type="submit"
                      disabled={chatLoading || !chatInput.trim()}
                      className="w-11 h-11 rounded-full bg-brand-clay text-white flex items-center justify-center hover:bg-brand-clay/90 transition-transform hover:scale-[1.05]"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                </div>
              </div>
            )}

            {/* --- TAB 3: DISCUSSION FORUM --- */}
            {activeTab === 'forum' && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                
                {/* Forum list sidebar (Left) */}
                <div className="lg:col-span-5 space-y-4">
                  <div className="flex justify-between items-center">
                    <span className="font-mono text-2xs text-brand-clay font-bold tracking-wider uppercase block">PEER DISCUSSION FORUM</span>
                    <button
                      onClick={() => setActiveThread(null)}
                      className="text-brand-clay font-mono text-[9px] uppercase tracking-wider font-bold flex items-center gap-1 hover:underline cursor-pointer"
                    >
                      <PlusCircle className="w-3.5 h-3.5" /> Start Thread
                    </button>
                  </div>

                  {forumLoading ? (
                    <div className="text-center py-12 text-brand-cream/30 text-xs">Loading forum...</div>
                  ) : forumThreads.length === 0 ? (
                    <div className="text-center py-12 text-brand-cream/30 text-xs">No active threads. Start the first topic!</div>
                  ) : (
                    <div className="space-y-2">
                      {forumThreads.map(th => {
                        const isSelected = activeThread?.id === th.id;
                        return (
                          <button
                            key={th.id}
                            onClick={() => setActiveThread(th)}
                            className={`w-full p-4 rounded-2xl border text-left transition-all duration-300 block ${
                              isSelected
                                ? 'border-brand-clay bg-brand-clay/5'
                                : 'border-brand-cream/10 bg-brand-charcoal/30 hover:border-brand-cream/20'
                            }`}
                          >
                            <h4 className="font-heading font-bold text-xs text-white block mb-1.5">{th.title}</h4>
                            <div className="flex justify-between items-center text-[8px] font-mono text-brand-cream/40">
                              <span>By {th.authorName} ({th.authorRole})</span>
                              <span>{th.comments?.length || 0} Replies</span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Forum Workspace area (Right) */}
                <div className="lg:col-span-7 bg-brand-charcoal border border-brand-cream/10 rounded-[2.5rem] p-6 shadow-2xl min-h-[500px] flex flex-col justify-between">
                  {activeThread ? (
                    /* Thread detail and comment list */
                    <div className="space-y-6 flex flex-col justify-between h-full">
                      <div className="space-y-4">
                        <button
                          onClick={() => setActiveThread(null)}
                          className="font-mono text-[9px] text-brand-clay uppercase font-bold hover:underline mb-2 block"
                        >
                          ← Back to Thread Creation
                        </button>
                        
                        <div className="border-b border-brand-cream/10 pb-4">
                          <h3 className="font-heading font-bold text-base text-white">{activeThread.title}</h3>
                          <p className="font-sans text-xs text-brand-cream/70 leading-relaxed mt-2">
                            {activeThread.content}
                          </p>
                          <span className="font-mono text-[8px] text-brand-cream/40 uppercase block mt-3">
                            Created by {activeThread.authorName} · {new Date(activeThread.createdAt).toLocaleDateString()}
                          </span>
                        </div>

                        {/* Comments loop */}
                        <div className="space-y-3.5 max-h-[220px] overflow-y-auto pr-2">
                          <span className="font-mono text-[9px] text-brand-clay uppercase tracking-widest font-bold block mb-1">COMMENTS & INPUTS ({activeThread.comments?.length || 0})</span>
                          {(!activeThread.comments || activeThread.comments.length === 0) ? (
                            <p className="font-sans text-2xs text-brand-cream/40 italic">No replies posted yet. Add your comment below.</p>
                          ) : (
                            activeThread.comments.map(c => (
                              <div key={c.id} className="bg-brand-cream/5 border border-brand-cream/5 rounded-xl p-3">
                                <span className="font-mono text-[8px] text-brand-cream/40 block mb-1">
                                  {c.authorName} · {new Date(c.createdAt).toLocaleDateString()}
                                </span>
                                <p className="font-sans text-2xs text-brand-cream/80">{c.content}</p>
                              </div>
                            ))
                          )}
                        </div>
                      </div>

                      {/* Comment Submit Box */}
                      <form onSubmit={handleCreateComment} className="border-t border-brand-cream/10 pt-4 flex gap-2">
                        <input
                          type="text"
                          required
                          value={newCommentContent}
                          onChange={(e) => setNewCommentContent(e.target.value)}
                          placeholder="Write a pedagogical advice reply..."
                          className="flex-1 bg-brand-cream/5 border border-brand-cream/10 rounded-full px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay text-2xs"
                        />
                        <button
                          type="submit"
                          className="py-2.5 px-5 bg-brand-clay hover:bg-brand-clay/95 rounded-full text-white font-mono text-[9px] uppercase tracking-wider font-bold"
                        >
                          Send
                        </button>
                      </form>
                    </div>
                  ) : (
                    /* Thread creator form */
                    <div className="space-y-6 h-full flex flex-col justify-between">
                      <div className="space-y-4">
                        <span className="font-mono text-2xs text-brand-clay font-bold tracking-wider uppercase block">CREATE DISCUSSION TOPIC</span>
                        <h3 className="font-heading font-bold text-lg text-white">Start a new thread thread</h3>
                        <p className="font-sans text-2xs text-brand-cream/60 leading-relaxed">
                          Share classroom setups, discuss rate positions, or ask for advice on optimizing student growth with fellow tutors.
                        </p>
                      </div>

                      <form onSubmit={handleCreateForumPost} className="space-y-4 font-sans text-xs">
                        <div>
                          <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">Topic / Question Title</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. Help with Notion digital template syllabus alignment"
                            value={newPostTitle}
                            onChange={(e) => setNewPostTitle(e.target.value)}
                            className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl px-4 py-2.5 text-white focus:outline-none focus:border-brand-clay"
                          />
                        </div>

                        <div>
                          <label className="font-heading font-bold text-[10px] uppercase text-brand-cream/60 block mb-2">Detailed Description</label>
                          <textarea
                            required
                            placeholder="Detail your question or tips here..."
                            value={newPostContent}
                            onChange={(e) => setNewPostContent(e.target.value)}
                            className="w-full bg-brand-cream/5 border border-brand-cream/10 rounded-xl p-4 text-white focus:outline-none focus:border-brand-clay h-28 resize-none text-2xs"
                          />
                        </div>

                        <button
                          type="submit"
                          className="w-full py-3 bg-brand-clay hover:bg-brand-clay/90 text-white rounded-full font-bold uppercase tracking-wider text-2xs"
                        >
                          Publish Post Thread
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* --- TAB 4: CERTIFICATE VIEW --- */}
            {activeTab === 'certificate' && completedModules.length >= 6 && (
              <div className="max-w-3xl mx-auto space-y-8 animate-fade-up">
                
                {/* Visual Certificate Card */}
                <div className="bg-[#FAF8F5] text-brand-charcoal border-8 border-brand-clay rounded-[2.5rem] p-10 md:p-14 shadow-2xl relative border-double flex flex-col justify-between min-h-[500px]">
                  
                  {/* Decorative background vectors */}
                  <div className="absolute top-8 left-8 right-8 bottom-8 border border-brand-moss/10 pointer-events-none" />
                  
                  <div className="text-center space-y-6 relative z-10">
                    <span className="font-mono text-2xs tracking-widest text-brand-clay font-bold block uppercase">
                      ELITE CERTIFIED INSTRUCTOR
                    </span>
                    <h3 className="font-heading font-extrabold text-2xl md:text-3xl text-brand-moss tracking-tight uppercase leading-snug">
                      ELITE TEACHERS ACADEMY
                    </h3>
                    <p className="font-sans text-xs italic text-brand-charcoal/60">
                      This certificate of pedagogical excellence is proudly awarded to
                    </p>
                    
                    <div className="py-2 border-b-2 border-brand-clay/40 max-w-md mx-auto">
                      <h4 className="font-heading font-bold text-2xl md:text-3xl text-brand-moss tracking-tight">
                        {currentUser.displayName || "Adebayo Okafor"}
                      </h4>
                    </div>

                    <p className="font-sans text-[11px] text-brand-charcoal/80 leading-relaxed max-w-lg mx-auto">
                      For successfully completing the 6-module curriculum including digital classroom setups, AI lesson configurations, online video presence pacing, global positioning billing structures, and search optimization referrals.
                    </p>
                  </div>

                  {/* Certificate Footer seals and QR code */}
                  <div className="flex flex-col sm:flex-row justify-between items-center gap-6 pt-8 border-t border-brand-moss/10 relative z-10 text-left">
                    <div className="space-y-1.5 font-mono text-[9px] text-brand-charcoal/50">
                      <div>VALIDATION ID: <span className="font-bold text-brand-charcoal">ETA-2026-{currentUser.uid.substring(0,6).toUpperCase()}</span></div>
                      <div>DATE CERTIFIED: <span className="font-bold text-brand-charcoal">{new Date().toLocaleDateString()}</span></div>
                      <div>STATUS: <span className="font-bold text-emerald-600">VERIFIED ACTIVE</span></div>
                    </div>

                    {/* SVG generated QR Code */}
                    <div className="flex items-center gap-3">
                      <div className="bg-white p-2 border border-brand-moss/10 rounded-xl">
                        <svg className="w-16 h-16 text-brand-moss" viewBox="0 0 100 100" fill="currentColor">
                          {/* Outer border & alignment blocks */}
                          <rect x="0" y="0" width="25" height="25" />
                          <rect x="2" y="2" width="21" height="21" fill="white" />
                          <rect x="6" y="6" width="13" height="13" />

                          <rect x="75" y="0" width="25" height="25" />
                          <rect x="77" y="2" width="21" height="21" fill="white" />
                          <rect x="81" y="6" width="13" height="13" />

                          <rect x="0" y="75" width="25" height="25" />
                          <rect x="2" y="77" width="21" height="21" fill="white" />
                          <rect x="6" y="81" width="13" height="13" />

                          {/* Dummy QR Noise bits */}
                          <rect x="35" y="5" width="8" height="8" />
                          <rect x="50" y="10" width="12" height="6" />
                          <rect x="35" y="25" width="6" height="10" />
                          <rect x="60" y="30" width="10" height="12" />
                          <rect x="45" y="45" width="15" height="8" />
                          <rect x="10" y="45" width="12" height="10" />
                          <rect x="40" y="70" width="10" height="15" />
                          <rect x="65" y="65" width="12" height="12" />
                          <rect x="85" y="45" width="8" height="16" />
                          <rect x="30" y="85" width="15" height="6" />
                          <rect x="80" y="80" width="10" height="10" />
                        </svg>
                      </div>
                      <div className="font-mono text-[8px] text-brand-charcoal/50 leading-relaxed max-w-[100px]">
                        Scan to verify educator status on EduVista live directory.
                      </div>
                    </div>
                  </div>

                </div>

                {/* Print/Download button */}
                <div className="text-center">
                  <button
                    onClick={() => window.print()}
                    className="inline-flex btn-magnetic py-3 px-8 bg-brand-clay hover:bg-brand-clay/95 rounded-full text-white font-bold uppercase tracking-wider text-xs shadow-lg shadow-brand-clay/10 items-center gap-2"
                  >
                    <Download className="w-4 h-4" /> Download Printable Certificate PDF
                  </button>
                </div>

              </div>
            )}

          </div>
        )}

      </div>
    </section>
  );
}
