import React, { useState, useEffect } from 'react';
import { getFlowDraft, saveFlowDraft, patchFlowDraft, clearFlowDraft } from '../utils/continuity';
import { EXPANSION_GROUPS } from '../utils/subjectCatalogue';
import { GRADE_LEVEL_GROUPS, SIBLING_LEVEL_GROUPS, ADULT_LEVEL_VALUE, normalizeLevelValue, isKnownLevel } from '../utils/gradeLevels';
import { getUserTimezone, getTimezoneAbbr, COMMON_TIMEZONES, isValidTimeZone } from '../utils/timezone';
import { CURRICULA, YEAR_GROUP_LABEL_MAX } from '../utils/curricula';
import { 
  X, 
  Sparkles, 
  Home, 
  Laptop, 
  MapPin, 
  Calendar, 
  Clock, 
  CheckCircle2, 
  Phone, 
  Mail, 
  User, 
  BookOpen, 
  ShieldCheck, 
  ArrowRight, 
  ArrowLeft,
  MessageSquare,
  Users
} from 'lucide-react';

// Preferred-time options: the stored VALUES are the pre-existing
// strings (requests already stored with them stay meaningful); labels
// differ only where the old <option> text did.
const PREFERRED_TIME_OPTIONS = [
  { value: 'After School (4:00 PM – 6:00 PM)', label: 'After School (4:00 PM – 6:00 PM)' },
  { value: 'Evenings (6:00 PM – 8:00 PM)', label: 'Evenings (6:00 PM – 8:00 PM)' },
  { value: 'Mornings / Homeschool (9:00 AM – 1:00 PM)', label: 'Mornings / Homeschooling (9:00 AM – 1:00 PM)' },
  { value: 'Weekends Only (Saturdays & Sundays)', label: 'Weekends Only (Saturdays & Sundays)' },
  { value: 'Flexible', label: 'Flexible / Discuss with Tutor' },
];

export default function RequestTutorModal({ isOpen, onClose, requestSeed = null, currentUser = null }) {
  // Session continuity: a request interrupted by a tab reload resumes
  // at the same step with the same answers (utils/continuity.js).
  const [draft] = useState(() => getFlowDraft('requestTutor'));
  const draftStep = draft && Number.isInteger(draft.step) ? Math.min(Math.max(draft.step, 1), 4) : 1;
  const [step, setStep] = useState(draftStep);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [matchCount, setMatchCount] = useState(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [emailError, setEmailError] = useState('');

  // Form Data
  const [studentClass, setStudentClass] = useState(() => draft?.studentClass ?? 'Primary (Ages 6–11)');
  const [selectedSubjects, setSelectedSubjects] = useState(() => (Array.isArray(draft?.selectedSubjects) && draft.selectedSubjects.length > 0 ? draft.selectedSubjects : ['Mathematics']));
  const [customSubjectInput, setCustomSubjectInput] = useState(() => draft?.customSubjectInput ?? '');

  // Sibling Bundle State (10% Discount)
  const [isSiblingBundle, setIsSiblingBundle] = useState(() => draft?.isSiblingBundle ?? false);
  // Drafts saved before the 3 Dec taxonomy fix can hold the old sibling
  // select's divergent strings — normalise them onto the canonical list
  // so the picker never opens on a value it cannot show.
  const [siblingGrade, setSiblingGrade] = useState(() => normalizeLevelValue(draft?.siblingGrade ?? 'Primary (Ages 6–11)'));
  const [siblingSubjects, setSiblingSubjects] = useState(() => draft?.siblingSubjects ?? '');

  const [lessonMode, setLessonMode] = useState(() => draft?.lessonMode ?? 'home'); // 'home' | 'online' | 'both'
  const [locationCity, setLocationCity] = useState(() => draft?.locationCity ?? 'Lagos');
  const [locationArea, setLocationArea] = useState(() => draft?.locationArea ?? '');

  const [frequency, setFrequency] = useState(() => draft?.frequency ?? '3 Days / Week (Recommended)');
  const [preferredTime, setPreferredTime] = useState(() => draft?.preferredTime ?? 'After School (4:00 PM – 6:00 PM)');
  const [budgetTier, setBudgetTier] = useState(() => draft?.budgetTier ?? 'standard'); // 'starter' | 'standard' | 'intensive'

  // Timezone (Emmanuel, 3 Dec 2026): students and teachers may be in
  // different zones — the request captures the requester's zone so the
  // schedule preferences are unambiguous. Defaults to the visitor's
  // detected zone; the selector lives on the schedule step.
  const [timezone, setTimezone] = useState(() => {
    const saved = draft?.timezone;
    return (typeof saved === 'string' && isValidTimeZone(saved)) ? saved : getUserTimezone();
  });

  // Curriculum (Emmanuel, 3 Dec 2026): the school system the lessons
  // should follow — asked of EVERY requester (many Lagos schools run
  // Cambridge; this is not diaspora-only) and emphasised when the
  // request comes from outside Africa/Lagos. Optional: no selection
  // sends nothing and the request stores no curriculum. The year-group
  // label is the requester's own words for the class ("Year 5").
  const [curriculum, setCurriculum] = useState(() => (typeof draft?.curriculum === 'string' ? draft.curriculum : ''));
  const [yearGroupLabel, setYearGroupLabel] = useState(() => (typeof draft?.yearGroupLabel === 'string' ? draft.yearGroupLabel : ''));
  const isOutsideLagos = timezone !== 'Africa/Lagos';

  // "Who are the lessons for?" fork (Emmanuel, 2 Dec 2026): 'child' is
  // the original parent flow; 'self' is an adult requesting lessons for
  // themselves. The choice is stored on the tutor request server-side.
  const [learnerType, setLearnerType] = useState(() => draft?.learnerType ?? 'child');
  const isSelfRequest = learnerType === 'self';
  const chooseLearnerType = (type) => {
    setLearnerType(type);
    // An adult picking "Myself" should not be left on a school-grade
    // default: move the level to the general Adults entry (they can
    // change it).
    if (type === 'self') setStudentClass(ADULT_LEVEL_VALUE);
  };

  const [parentName, setParentName] = useState(() => draft?.parentName ?? '');
  const [phone, setPhone] = useState(() => draft?.phone ?? '');
  const [email, setEmail] = useState(() => draft?.email ?? '');
  const [notes, setNotes] = useState(() => draft?.notes ?? '');

  // Progress Passport sharing (Phase 5): a signed-in parent filing a
  // request for one of their EXISTING learners may attach that learner's
  // passport summary (lessons so far, topics covered, current focus) so
  // the new tutor starts from where the learner actually is. Optional,
  // never in the continuity draft — the share choice is made fresh each
  // time — and the server re-verifies ownership before attaching
  // anything, so a stale or foreign id attaches nothing.
  const [myLearners, setMyLearners] = useState([]);
  const [passportStudentId, setPassportStudentId] = useState('');
  useEffect(() => {
    if (!isOpen || !currentUser?.uid) return;
    let cancelled = false;
    (async () => {
      try {
        const token = localStorage.getItem('eduvista_token');
        const res = await fetch(`/api/parents/dashboard/${currentUser.uid}`, {
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { 'Authorization': `Bearer ${token}` } : {})
          }
        });
        if (!res.ok) return;
        const data = await res.json().catch(() => ({}));
        if (!cancelled && Array.isArray(data.students)) setMyLearners(data.students);
      } catch { /* the picker simply does not render */ }
    })();
    return () => { cancelled = true; };
  }, [isOpen, currentUser?.uid]);

  // A "Myself" request maps naturally onto the account's self-learner
  // record — preselect it so its passport can travel with the request.
  useEffect(() => {
    if (learnerType === 'self' && !passportStudentId && myLearners.length > 0) {
      const self = myLearners.find(s => s && s.isSelf);
      if (self) setPassportStudentId(self.uid || self.id || '');
    }
  }, [learnerType, myLearners, passportStudentId]);

  // Demand-capture seed: arriving from a directory empty state (or a
  // homepage "new subjects" chip) opens the form with that subject
  // already selected — the request IS the recruitment signal for
  // subjects with no tutor yet. The seed carries a fresh identity per
  // open, so this applies exactly once per seeded open, and the
  // continuity draft persistence below then keeps it like any answer.
  // A goal-first arrival (Phase 6) may also carry the learner LEVEL —
  // applied the same way, and only when it is a canonical taxonomy
  // value, so a seed can never write an orphaned level into a request.
  useEffect(() => {
    if (isOpen && requestSeed) {
      if (Array.isArray(requestSeed.subjects) && requestSeed.subjects.length > 0) {
        setSelectedSubjects(requestSeed.subjects);
      }
      if (typeof requestSeed.level === 'string' && isKnownLevel(requestSeed.level)) {
        setStudentClass(normalizeLevelValue(requestSeed.level));
      }
    }
  }, [isOpen, requestSeed]);

  // Session continuity: persist the in-progress request while the
  // modal is open; stamp it closed (data kept for a manual re-open)
  // when the user deliberately closes it; drop it once submitted.
  useEffect(() => {
    if (isOpen) {
      saveFlowDraft('requestTutor', {
        open: true, step, studentClass, selectedSubjects, customSubjectInput,
        isSiblingBundle, siblingGrade, siblingSubjects, lessonMode,
        locationCity, locationArea, frequency, preferredTime, budgetTier,
        parentName, phone, email, notes, learnerType, timezone,
        curriculum, yearGroupLabel,
      });
    }
  }, [isOpen, step, studentClass, selectedSubjects, customSubjectInput,
      isSiblingBundle, siblingGrade, siblingSubjects, lessonMode,
      locationCity, locationArea, frequency, preferredTime, budgetTier,
      parentName, phone, email, notes, learnerType, timezone,
      curriculum, yearGroupLabel]);

  useEffect(() => {
    if (!isOpen && getFlowDraft('requestTutor')) {
      patchFlowDraft('requestTutor', { open: false });
    }
  }, [isOpen]);

  useEffect(() => {
    if (submitted) clearFlowDraft('requestTutor');
  }, [submitted]);

  const commonSubjects = [
    'Mathematics',
    'English Language & Phonics',
    'Sciences & STEM',
    'Coding & Programming',
    'Robotics',
    'Common Entrance Prep',
    'WAEC / JAMB Prep',
    'Cambridge IGCSE',
    'Yoruba Language',
    'Igbo Language',
    'Hausa Language',
    'Efik Language',
    'Ibibio Language',
    'Christian Religious Studies',
    'Nigerian Culture & Heritage'
  ];

  // Everything the subject step renders as a chip: the popular list above
  // plus the canonical expansion groups (utils/subjectCatalogue.js).
  // A selected subject outside this set (seeded from a directory filter,
  // or typed as a custom subject) is rendered separately below so the
  // parent can always see — and remove — what they actually selected.
  const listedSubjects = [...commonSubjects, ...EXPANSION_GROUPS.flatMap(g => g.subjects)];

  const toggleSubject = (s) => {
    setSelectedSubjects(prev => 
      prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]
    );
  };

  const handleAddCustomSubject = (e) => {
    e.preventDefault();
    if (customSubjectInput.trim()) {
      if (!selectedSubjects.includes(customSubjectInput.trim())) {
        setSelectedSubjects(prev => [...prev, customSubjectInput.trim()]);
      }
      setCustomSubjectInput('');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!parentName.trim() || !phone.trim()) {
      setErrorMsg('Please provide your name and WhatsApp/phone number.');
      return;
    }

    // Parent email is REQUIRED (Emmanuel, 2 Dec 2026): the match
    // acknowledgement, booking confirmations and invoices are
    // transactional emails — without a usable address the parent can
    // never receive them. The server enforces the same rule (400).
    const trimmedEmail = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setEmailError('Please enter a valid email address — we send your match updates, confirmations and invoices there.');
      return;
    }
    setEmailError('');

    setSubmitting(true);
    setErrorMsg('');

    const payload = {
      parentName,
      phone,
      email: trimmedEmail,
      learnerType,
      studentClass,
      subjects: selectedSubjects,
      isSiblingBundle,
      siblingGrade: isSiblingBundle ? siblingGrade : null,
      siblingSubjects: isSiblingBundle ? siblingSubjects : null,
      lessonMode: lessonMode === 'home' ? 'Home Tutoring (In-Person)' : (lessonMode === 'online' ? 'Online Tutoring (Global)' : 'Home or Online'),
      locationCity,
      locationArea,
      frequency,
      preferredTime,
      timezone,
      budget: budgetTier,
      notes,
      // Phase 5: present only when the parent picked one of their own
      // learners above; the server attaches that learner's passport
      // summary to the request after verifying ownership.
      ...(passportStudentId ? { studentId: passportStudentId } : {}),
      // Curriculum capture (3 Dec 2026): present only when the
      // requester actually answered — an unanswered field sends
      // nothing and the server stores no curriculum for the request.
      ...(curriculum ? { curriculum } : {}),
      ...(yearGroupLabel.trim() ? { yearGroupLabel: yearGroupLabel.trim() } : {})
    };

    try {
      const res = await fetch('/api/tutor-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        if (typeof data.matchCount === 'number') setMatchCount(data.matchCount);
        setSubmitted(true);
      } else {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || 'Failed to submit request. Please try again or message our WhatsApp advisor.');
      }
    } catch (err) {
      console.warn('API error, adopting local success state for concierge dispatch:', err);
      setSubmitted(true);
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  // The timezone selector offers the curated diaspora list; the
  // visitor's own detected zone is prepended when it is not listed, so
  // the current value is always selectable.
  const timezoneOptions = COMMON_TIMEZONES.some(z => z.value === timezone)
    ? COMMON_TIMEZONES
    : [{ value: timezone, label: `${timezone.replace(/_/g, ' ')} (your timezone)` }, ...COMMON_TIMEZONES];

  const whatsappMessage = encodeURIComponent(
    `Hello EduVista Africa! I just submitted a tutor request on eduvistar.com:\n\n` +
    (isSelfRequest ? `• Learner: ${parentName || 'Learner'} (booking for myself)\n` : `• Parent: ${parentName || 'Parent'}\n`) +
    `• Student 1 Level: ${studentClass}\n` +
    `• Student 1 Subjects: ${selectedSubjects.join(', ')}\n` +
    (isSiblingBundle ? `• Sibling Bundle (10% Off): Yes (${siblingGrade}${siblingSubjects ? ` - ${siblingSubjects}` : ''})\n` : '') +
    `• Delivery: ${lessonMode === 'home' ? `Home Lesson in ${locationCity} (${locationArea || 'Nearby'})` : 'Online Classes'}\n` +
    `• Schedule: ${frequency} — ${preferredTime}\n` +
    `• Timezone: ${timezone}\n\n` +
    `Please help connect me with 2 vetted tutors.`
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-brand-charcoal/60 backdrop-blur-xs" onClick={onClose} />

      {/* Modal Dialog */}
      <div className="relative bg-brand-cream border border-brand-moss/10 rounded-[2.5rem] w-full max-w-xl p-6 sm:p-8 shadow-2xl z-10 overflow-hidden max-h-[92vh] overflow-y-auto">
        
        {/* Close Button */}
        <button 
          onClick={onClose}
          className="absolute top-4 right-4 sm:top-6 sm:right-6 min-w-[44px] min-h-[44px] flex items-center justify-center p-2 rounded-full hover:bg-brand-moss/10 text-brand-charcoal transition-colors z-20 cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {submitted ? (
          /* SUCCESS SCREEN */
          <div className="space-y-6 text-center animate-fade-up py-4">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto border-4 border-emerald-50">
              <CheckCircle2 className="w-10 h-10" />
            </div>

            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">
                REQUEST RECEIVED
              </span>
              <h3 className="font-heading font-extrabold text-2xl text-brand-moss">
                Your Tutor Request Has Been Logged!
              </h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-2 max-w-sm mx-auto leading-relaxed">
                Thank you, <b className="text-brand-moss">{parentName}</b>. Our academic concierge team is reviewing tutors against your criteria — every tutor's grade and vetting checklist is public, so you can check anyone we propose.
              </p>
              {matchCount !== null && matchCount > 0 && (
                <p className="font-sans text-xs text-emerald-700 font-bold mt-2 max-w-sm mx-auto leading-relaxed">
                  Good news — our matching already found {matchCount} tutor{matchCount === 1 ? '' : 's'} who fit your criteria. An advisor will review them and contact you shortly.
                </p>
              )}
              {matchCount === 0 && (
                <p className="font-sans text-xs text-brand-charcoal/60 mt-2 max-w-sm mx-auto leading-relaxed">
                  No tutor matches every criterion just yet — an advisor will search the wider roster for you.
                </p>
              )}
            </div>

            {/* Request Summary Card */}
            <div className="bg-white border border-brand-moss/10 rounded-2xl p-5 text-left space-y-2.5 shadow-xs font-sans text-xs">
              <div className="flex justify-between items-center pb-2 border-b border-brand-moss/5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold">Class & Subjects</span>
                <span className="font-heading font-bold text-brand-moss">{studentClass}</span>
              </div>
              {isSiblingBundle && (
                <div className="flex justify-between items-center pb-2 border-b border-brand-moss/5">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold">Sibling Bundle (10% Off)</span>
                  <span className="font-heading font-bold text-brand-clay">{siblingGrade} {siblingSubjects ? `(${siblingSubjects})` : ''}</span>
                </div>
              )}
              <div className="flex justify-between items-center pb-2 border-b border-brand-moss/5">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold">Delivery Mode</span>
                <span className="font-heading font-bold text-brand-moss">
                  {lessonMode === 'home' ? `🏡 Home (${locationCity} - ${locationArea || 'General'})` : '💻 Online (Global)'}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold">Schedule</span>
                <span className="font-heading font-bold text-brand-clay">{frequency} · {getTimezoneAbbr(timezone)}</span>
              </div>
            </div>

            {/* Instant WhatsApp Escalation Button */}
            <div className="space-y-3 pt-2">
              <a
                href={`https://wa.me/2348136451607?text=${whatsappMessage}`}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-full font-heading font-bold text-xs uppercase tracking-wider shadow-lg shadow-emerald-600/20 flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <MessageSquare className="w-4 h-4 fill-current" />
                <span>Chat on WhatsApp</span>
              </a>
              <button
                onClick={onClose}
                className="w-full min-h-[44px] py-3 rounded-full text-brand-charcoal/70 hover:text-brand-moss font-sans text-xs font-medium cursor-pointer"
              >
                Return to Directory
              </button>
            </div>
          </div>
        ) : (
          /* MULTI-STEP WIZARD */
          <div>
            {/* Top Wizard Header */}
            <div className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> EduVista Concierge Matching
                </span>
                <span className="font-mono text-[10px] text-brand-moss font-bold bg-brand-moss/10 px-2.5 py-0.5 rounded-full">
                  Step {step} of 4
                </span>
              </div>
              <h3 className="font-heading font-extrabold text-2xl text-brand-moss">
                {step === 1 && (isSelfRequest ? "What do you need help with?" : "What does your child need help with?")}
                {step === 2 && "Choose Home or Online Classes"}
                {step === 3 && "Preferred Schedule & Frequency"}
                {step === 4 && "Where should we send your matches?"}
              </h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">
                {step === 1 && "Tell us the grade level and specific subjects you want to cover."}
                {step === 2 && "We offer vetted in-home tutors in your neighborhood and online classes worldwide."}
                {step === 3 && "How many days a week would you like the lessons to take place?"}
                {step === 4 && (isSelfRequest ? "Our education advisors will review your request and contact you with the best vetted matches for you." : "Our education advisors will review your request and contact you with the best vetted matches for your child.")}
              </p>
            </div>

            {/* Step Progress Bar */}
            <div className="grid grid-cols-4 gap-1.5 mb-6">
              {[1, 2, 3, 4].map(s => (
                <div 
                  key={s} 
                  className={`h-1.5 rounded-full transition-all ${
                    s <= step ? 'bg-brand-clay' : 'bg-brand-moss/10'
                  }`} 
                />
              ))}
            </div>

            {errorMsg && (
              <div className="mb-5 p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-sans">
                {errorMsg}
              </div>
            )}

            {/* STEP 1: CLASS LEVEL & SUBJECTS */}
            {step === 1 && (
              <div className="space-y-5 animate-fade-in font-sans">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">
                    Who are the lessons for?
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => chooseLearnerType('child')}
                      className={`min-h-[48px] py-3 px-3 rounded-xl border text-xs font-heading font-bold transition-all cursor-pointer ${
                        !isSelfRequest
                          ? 'border-brand-clay bg-brand-clay/5 text-brand-moss shadow-xs'
                          : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                      }`}
                    >
                      👨‍👩‍👦 My child
                    </button>
                    <button
                      type="button"
                      onClick={() => chooseLearnerType('self')}
                      className={`min-h-[48px] py-3 px-3 rounded-xl border text-xs font-heading font-bold transition-all cursor-pointer ${
                        isSelfRequest
                          ? 'border-brand-clay bg-brand-clay/5 text-brand-moss shadow-xs'
                          : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                      }`}
                    >
                      🙋 Myself
                    </button>
                  </div>
                </div>

                {/* Progress Passport sharing (Phase 5): signed-in parents
                    with existing learners can carry that learner's
                    passport summary into this request. Radio rows, not a
                    native select — same ≥48px tap-target rule as the
                    level picker below. */}
                {myLearners.length > 0 && (
                  <div>
                    <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">
                      Is this for one of your learners?
                    </span>
                    <div role="radiogroup" aria-label="Share a learner's Progress Passport summary" className="space-y-2">
                      <button
                        type="button"
                        role="radio"
                        aria-checked={passportStudentId === ''}
                        onClick={() => setPassportStudentId('')}
                        className={`w-full min-h-[48px] py-3 px-3.5 rounded-xl border text-left text-xs font-heading font-bold transition-all cursor-pointer ${
                          passportStudentId === ''
                            ? 'border-brand-clay bg-brand-clay/5 text-brand-moss shadow-xs'
                            : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                        }`}
                      >
                        No — a new learner / not sure yet
                      </button>
                      {myLearners.filter(s => s && (s.uid || s.id)).map(s => {
                        const sid = s.uid || s.id;
                        const selected = passportStudentId === sid;
                        return (
                          <button
                            key={sid}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            onClick={() => setPassportStudentId(sid)}
                            className={`w-full min-h-[48px] py-3 px-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                              selected
                                ? 'border-brand-clay bg-brand-clay/5 shadow-xs'
                                : 'border-brand-moss/10 bg-white hover:bg-brand-moss/5'
                            }`}
                          >
                            <span className="text-xs font-heading font-bold text-brand-moss block">
                              {s.name}{s.isSelf ? ' (You)' : ''}
                            </span>
                            <span className="text-[11px] font-sans text-brand-charcoal/60 block mt-0.5">
                              Share their Progress Passport summary — lessons so far, topics covered and current focus — with the new tutor.
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">
                    {isSelfRequest ? 'Your Level' : 'Student Grade / Level'}
                  </span>
                  {/* Level taxonomy (utils/gradeLevels.js): children, teens
                      and adults are SEPARATE groups (Emmanuel, 3 Dec
                      2026) — no kids-and-teens lumping, and adults get a
                      general entry, not a literacy-only catch-all.
                      Rendered as tappable rows, not a native <select>:
                      on phones the native picker dumps a cramped
                      full-screen overlay (Emmanuel's screenshots), while
                      rows give ≥48px tap targets and stay in context. */}
                  <div role="radiogroup" aria-label={isSelfRequest ? 'Your Level' : 'Student Grade / Level'} className="space-y-3.5">
                    {GRADE_LEVEL_GROUPS.map(group => (
                      <div key={group.id}>
                        <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-1.5">{group.label}</span>
                        <div className="space-y-1.5">
                          {group.levels.map(level => {
                            const active = studentClass === level.value;
                            return (
                              <button
                                key={level.value}
                                type="button"
                                role="radio"
                                aria-checked={active}
                                onClick={() => setStudentClass(level.value)}
                                className={`w-full min-h-[48px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left text-sm transition-all cursor-pointer ${
                                  active
                                    ? 'border-brand-clay bg-brand-clay/5 text-brand-moss font-bold shadow-xs'
                                    : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                                }`}
                              >
                                <span className={`w-[18px] h-[18px] rounded-full border-2 shrink-0 flex items-center justify-center ${active ? 'border-brand-clay' : 'border-brand-moss/30'}`}>
                                  {active && <span className="w-2 h-2 rounded-full bg-brand-clay" />}
                                </span>
                                <span className="leading-snug">{level.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Curriculum (Emmanuel, 3 Dec 2026): the school system
                    the lessons should follow — asked of every requester,
                    because many Lagos schools run Cambridge too. Same
                    tappable-row pattern as the level picker above. When
                    the requester's timezone is outside Africa/Lagos the
                    block is visually emphasised: matching a teacher who
                    knows the child's school system matters most there.
                    Optional — an unanswered field stores nothing. */}
                <div className={isOutsideLagos ? 'rounded-2xl border-2 border-brand-clay/40 bg-brand-clay/5 p-3.5' : ''}>
                  <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1">
                    Curriculum {isOutsideLagos && <span className="text-brand-clay">· Helps us match well</span>}
                  </span>
                  <span className="font-sans text-[11px] text-brand-charcoal/60 block mb-2 leading-relaxed">
                    {isOutsideLagos
                      ? 'You are requesting from outside Nigeria — tell us the curriculum so we can match a teacher who knows the school system behind these lessons.'
                      : 'The school system the lessons should follow, if any — it helps us match a teacher who already knows it.'}
                  </span>
                  <div role="radiogroup" aria-label="Curriculum" className="space-y-1.5">
                    {CURRICULA.map(c => {
                      const active = curriculum === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setCurriculum(c)}
                          className={`w-full min-h-[48px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left text-sm transition-all cursor-pointer ${
                            active
                              ? 'border-brand-clay bg-brand-clay/5 text-brand-moss font-bold shadow-xs'
                              : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                          }`}
                        >
                          <span className={`w-[18px] h-[18px] rounded-full border-2 shrink-0 flex items-center justify-center ${active ? 'border-brand-clay' : 'border-brand-moss/30'}`}>
                            {active && <span className="w-2 h-2 rounded-full bg-brand-clay" />}
                          </span>
                          <span className="leading-snug">{c}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="mt-3">
                    <label htmlFor="request-year-group" className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                      {isSelfRequest ? 'Your Class / Year Group (Optional)' : 'Class / Year Group at Their School (Optional)'}
                    </label>
                    <input
                      id="request-year-group"
                      type="text"
                      value={yearGroupLabel}
                      maxLength={YEAR_GROUP_LABEL_MAX}
                      onChange={(e) => setYearGroupLabel(e.target.value)}
                      placeholder="e.g. Year 5, Grade 4, Primary 5"
                      className="w-full min-h-[48px] bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal text-sm focus:outline-none focus:border-brand-clay"
                    />
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">
                    Subjects Needed (Select all that apply)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {commonSubjects.map(s => {
                      const active = selectedSubjects.includes(s);
                      return (
                        <button
                          key={s}
                          type="button"
                          onClick={() => toggleSubject(s)}
                          className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-medium transition-all cursor-pointer ${
                            active
                              ? 'border-brand-clay bg-brand-clay text-white shadow-xs font-bold'
                              : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                          }`}
                        >
                          {active ? '✓ ' : ''}{s}
                        </button>
                      );
                    })}
                  </div>

                  {/* Expansion groups (2 Dec 2026): languages, music, tech
                      skills, exam prep and digital/AI/sales subjects from
                      the canonical catalogue, grouped under headings.
                      Selecting one with no tutor yet is a demand signal —
                      the request is captured and matched as tutors join. */}
                  {EXPANSION_GROUPS.map(group => (
                    <div key={group.id} className="mt-4">
                      <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-2">{group.label}</span>
                      <div className="flex flex-wrap gap-2">
                        {group.subjects.map(s => {
                          const active = selectedSubjects.includes(s);
                          return (
                            <button
                              key={s}
                              type="button"
                              onClick={() => toggleSubject(s)}
                              className={`min-h-[44px] py-2 px-3 rounded-xl border text-xs font-medium transition-all cursor-pointer ${
                                active
                                  ? 'border-brand-clay bg-brand-clay text-white shadow-xs font-bold'
                                  : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                              }`}
                            >
                              {active ? '✓ ' : ''}{s}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}

                  {/* Selected subjects with no chip above (seeded from the
                      directory, or added as custom text) stay visible and
                      removable — never silently carried. */}
                  {selectedSubjects.filter(s => !listedSubjects.includes(s)).length > 0 && (
                    <div className="mt-4">
                      <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-2">Your selected subjects</span>
                      <div className="flex flex-wrap gap-2">
                        {selectedSubjects.filter(s => !listedSubjects.includes(s)).map(s => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => toggleSubject(s)}
                            className="min-h-[44px] py-2 px-3 rounded-xl border text-xs font-medium transition-all cursor-pointer border-brand-clay bg-brand-clay text-white shadow-xs font-bold"
                          >
                            ✓ {s}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Custom Subject Adder */}
                  <div className="flex gap-2 mt-3">
                    <input
                      type="text"
                      placeholder="Add another subject (e.g. Further Maths, French)"
                      value={customSubjectInput}
                      onChange={(e) => setCustomSubjectInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleAddCustomSubject(e); }}
                      className="flex-1 min-w-0 min-h-[44px] bg-white border border-brand-moss/10 rounded-xl px-3 py-2 text-xs text-brand-charcoal focus:outline-none focus:border-brand-clay"
                    />
                    <button
                      type="button"
                      onClick={handleAddCustomSubject}
                      className="min-h-[44px] py-2 px-4 rounded-xl bg-brand-moss text-white font-heading font-bold text-xs uppercase tracking-wider hover:bg-brand-moss/90 cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>

                {/* Sibling Bundle Option (10% Discount) — child flow only:
                    siblings do not apply when the learner is the requester. */}
                {!isSelfRequest && (
                <div className="p-3.5 rounded-2xl border border-dashed border-brand-clay/40 bg-brand-clay/5">
                  <div 
                    className="flex items-center justify-between cursor-pointer min-h-[44px]"
                    onClick={() => setIsSiblingBundle(!isSiblingBundle)}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className={`w-5 h-5 rounded-md flex items-center justify-center transition-colors ${
                        isSiblingBundle ? 'bg-brand-clay text-white' : 'border border-brand-moss/30 bg-white'
                      }`}>
                        {isSiblingBundle && <CheckCircle2 className="w-3.5 h-3.5" />}
                      </div>
                      <div>
                        <span className="font-heading font-bold text-xs text-brand-moss block">
                          👨‍👩‍👧 Sibling Bundle (2+ Learners)
                        </span>
                        <span className="text-[10px] text-brand-charcoal/70">
                          One vetted home/online tutor for multiple siblings & save 10% on monthly tuition
                        </span>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full bg-brand-clay/10 text-brand-clay font-mono text-[9px] font-bold shrink-0">
                      SAVE 10%
                    </span>
                  </div>

                  {isSiblingBundle && (
                    <div className="mt-3 pt-3 border-t border-brand-clay/20 grid grid-cols-1 sm:grid-cols-2 gap-3 animate-fade-in font-sans">
                      <div>
                        <label className="text-[10px] font-bold text-brand-moss block mb-1">
                          Sibling Grade / Level
                        </label>
                        <select
                          value={siblingGrade}
                          onChange={(e) => setSiblingGrade(e.target.value)}
                          className="w-full min-h-[44px] bg-white border border-brand-moss/10 rounded-lg px-2.5 py-2.5 text-xs text-brand-charcoal outline-none focus:border-brand-clay"
                        >
                          {/* Same canonical taxonomy as the main picker
                              (children + teens groups) — the sibling
                              select previously carried its own divergent
                              value strings. */}
                          {SIBLING_LEVEL_GROUPS.map(group => (
                            <optgroup key={group.id} label={group.label}>
                              {group.levels.map(level => (
                                <option key={level.value} value={level.value}>{level.label}</option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[10px] font-bold text-brand-moss block mb-1">
                          Sibling Subjects Needed
                        </label>
                        <input
                          type="text"
                          value={siblingSubjects}
                          onChange={(e) => setSiblingSubjects(e.target.value)}
                          placeholder="e.g. Phonics, Basic Maths"
                          className="w-full bg-white border border-brand-moss/10 rounded-lg px-2.5 py-1.5 text-xs text-brand-charcoal outline-none focus:border-brand-clay"
                        />
                      </div>
                    </div>
                  )}
                </div>
                )}

                <div className="pt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedSubjects.length === 0) {
                        setErrorMsg('Please select or add at least one subject.');
                        return;
                      }
                      setErrorMsg('');
                      setStep(2);
                    }}
                    className="min-h-[44px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md flex items-center gap-2 cursor-pointer"
                  >
                    <span>Next: Delivery Mode</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2: LESSON MODE & LOCATION */}
            {step === 2 && (
              <div className="space-y-5 animate-fade-in font-sans">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">
                    How would you like the lessons delivered?
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div
                      onClick={() => setLessonMode('home')}
                      className={`p-4 rounded-2xl border-2 transition-all cursor-pointer ${
                        lessonMode === 'home'
                          ? 'border-brand-clay bg-brand-clay/5 shadow-xs'
                          : 'border-brand-moss/10 bg-white hover:border-brand-moss/30'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 mb-1.5">
                        <div className="p-2 rounded-xl bg-brand-clay/10 text-brand-clay">
                          <Home className="w-4 h-4" />
                        </div>
                        <h4 className="font-heading font-bold text-sm text-brand-moss">Home Tutoring</h4>
                      </div>
                      <p className="text-[11px] text-brand-charcoal/70 leading-relaxed">
                        A vetted teacher visits your home in-person — their grade and vetting checklist are on their profile for you to check.
                      </p>
                    </div>

                    <div
                      onClick={() => setLessonMode('online')}
                      className={`p-4 rounded-2xl border-2 transition-all cursor-pointer ${
                        lessonMode === 'online'
                          ? 'border-brand-clay bg-brand-clay/5 shadow-xs'
                          : 'border-brand-moss/10 bg-white hover:border-brand-moss/30'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 mb-1.5">
                        <div className="p-2 rounded-xl bg-brand-moss/10 text-brand-moss">
                          <Laptop className="w-4 h-4" />
                        </div>
                        <h4 className="font-heading font-bold text-sm text-brand-moss">Online Classes</h4>
                      </div>
                      <p className="text-[11px] text-brand-charcoal/70 leading-relaxed">
                        Interactive 1-on-1 virtual class via live whiteboard & video.
                      </p>
                    </div>
                  </div>
                </div>

                {/* Location Inputs (if Home Tutoring chosen) */}
                {lessonMode === 'home' && (
                  <div className="space-y-4 pt-2 border-t border-brand-moss/10">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                          City
                        </label>
                        <select
                          value={locationCity}
                          onChange={(e) => setLocationCity(e.target.value)}
                          className="w-full min-h-[48px] bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal text-xs"
                        >
                          <option value="Lagos">Lagos State</option>
                          <option value="Abuja">Abuja (FCT)</option>
                          <option value="Port Harcourt">Port Harcourt (Rivers)</option>
                          <option value="Ibadan">Ibadan (Oyo)</option>
                          <option value="Other">Other City / State</option>
                        </select>
                      </div>
                      <div>
                        <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                          Area / Neighborhood
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="e.g. Lekki Phase 1, Ikeja GRA, Wuse 2"
                          value={locationArea}
                          onChange={(e) => setLocationArea(e.target.value)}
                          className="w-full min-h-[48px] bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal text-xs focus:outline-none focus:border-brand-clay"
                        />
                      </div>
                    </div>
                    <div className="p-3 bg-emerald-50 rounded-xl border border-emerald-200 text-emerald-800 text-[11px] flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>In-home tutors' profiles show exactly which checks are complete — government ID and documents — before you book.</span>
                    </div>
                  </div>
                )}

                <div className="pt-4 flex justify-between">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="min-h-[44px] py-3 px-5 rounded-full border border-brand-moss/20 hover:bg-brand-moss/5 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (lessonMode === 'home' && !locationArea.trim()) {
                        setErrorMsg('Please specify your area/neighborhood for in-home tutoring.');
                        return;
                      }
                      setErrorMsg('');
                      setStep(3);
                    }}
                    className="min-h-[44px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md flex items-center gap-2 cursor-pointer"
                  >
                    <span>Next: Schedule</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3: SCHEDULE & FREQUENCY */}
            {step === 3 && (
              <div className="space-y-5 animate-fade-in font-sans">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">
                    How many sessions per week?
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {[
                      { label: '2 Days / Week', sub: 'Starter pace (8 hrs/mo)' },
                      { label: '3 Days / Week (Recommended)', sub: 'Standard progress (12 hrs/mo)' },
                      { label: '4-5 Days / Week', sub: 'Intensive exam prep' }
                    ].map(f => (
                      <div
                        key={f.label}
                        onClick={() => setFrequency(f.label)}
                        className={`min-h-[56px] flex flex-col items-center justify-center p-3.5 rounded-2xl border-2 text-center cursor-pointer transition-all ${
                          frequency === f.label
                            ? 'border-brand-clay bg-brand-clay/5 font-bold text-brand-moss'
                            : 'border-brand-moss/10 bg-white text-brand-charcoal/80 hover:border-brand-moss/25'
                        }`}
                      >
                        <span className="block text-xs font-heading font-bold">{f.label}</span>
                        <span className="block text-[10px] text-brand-charcoal/50 mt-0.5">{f.sub}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div>
                  <label htmlFor="request-timezone" className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">
                    Your Timezone
                  </label>
                  {/* A native select is right here (a long zone list is
                      what it is for); the level and time-of-day pickers
                      moved to tappable rows because their short lists
                      dumped a cramped overlay on phones. */}
                  <select
                    id="request-timezone"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className="w-full min-h-[48px] bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal text-sm focus:outline-none focus:border-brand-clay"
                  >
                    {timezoneOptions.map(z => (
                      <option key={z.value} value={z.value}>{z.label}</option>
                    ))}
                  </select>
                  <p className="font-sans text-[11px] text-brand-charcoal/60 mt-1.5 leading-relaxed">
                    Students and teachers can be in different time zones — we match your schedule in yours.
                  </p>
                </div>

                <div>
                  <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1">
                    Preferred Time of Day
                  </span>
                  <span className="font-sans text-[11px] text-brand-charcoal/60 block mb-2">
                    Times in your timezone ({getTimezoneAbbr(timezone)})
                  </span>
                  <div role="radiogroup" aria-label="Preferred Time of Day" className="space-y-1.5">
                    {PREFERRED_TIME_OPTIONS.map(opt => {
                      const active = preferredTime === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setPreferredTime(opt.value)}
                          className={`w-full min-h-[48px] flex items-center gap-3 px-3.5 py-2.5 rounded-xl border text-left text-sm transition-all cursor-pointer ${
                            active
                              ? 'border-brand-clay bg-brand-clay/5 text-brand-moss font-bold shadow-xs'
                              : 'border-brand-moss/10 bg-white text-brand-charcoal hover:bg-brand-moss/5'
                          }`}
                        >
                          <span className={`w-[18px] h-[18px] rounded-full border-2 shrink-0 flex items-center justify-center ${active ? 'border-brand-clay' : 'border-brand-moss/30'}`}>
                            {active && <span className="w-2 h-2 rounded-full bg-brand-clay" />}
                          </span>
                          <span className="leading-snug">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-4 flex justify-between">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="min-h-[44px] py-3 px-5 rounded-full border border-brand-moss/20 hover:bg-brand-moss/5 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                  </button>
                  <button
                    type="button"
                    onClick={() => { setErrorMsg(''); setStep(4); }}
                    className="min-h-[44px] py-3 px-6 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-md flex items-center gap-2 cursor-pointer"
                  >
                    <span>Next: Contact Details</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 4: PARENT CONTACT */}
            {step === 4 && (
              <form onSubmit={handleSubmit} className="space-y-4 animate-fade-in font-sans">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                    {isSelfRequest ? 'Your Full Name *' : 'Parent / Guardian Full Name *'}
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-brand-charcoal/40 absolute left-3.5 top-3.5" />
                    <input
                      type="text"
                      required
                      placeholder={isSelfRequest ? 'e.g. Ngozi Adeleke' : 'e.g. Mrs. Ngozi Adeleke'}
                      value={parentName}
                      onChange={(e) => setParentName(e.target.value)}
                      className="w-full min-h-[44px] bg-white border border-brand-moss/10 rounded-xl pl-10 pr-4 py-3 text-brand-charcoal text-xs focus:outline-none focus:border-brand-clay"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                      WhatsApp / Phone Number *
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-brand-charcoal/40 absolute left-3.5 top-3.5" />
                      <input
                        type="tel"
                        required
                        placeholder="e.g. 08012345678"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full min-h-[44px] bg-white border border-brand-moss/10 rounded-xl pl-10 pr-4 py-3 text-brand-charcoal text-xs focus:outline-none focus:border-brand-clay font-mono"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                      Email Address *
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-brand-charcoal/40 absolute left-3.5 top-3.5" />
                      <input
                        type="email"
                        required
                        placeholder="e.g. parent@example.com"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); if (emailError) setEmailError(''); }}
                        className={`w-full min-h-[44px] bg-white border rounded-xl pl-10 pr-4 py-3 text-brand-charcoal text-xs focus:outline-none focus:border-brand-clay ${emailError ? 'border-rose-300' : 'border-brand-moss/10'}`}
                      />
                    </div>
                    {emailError && (
                      <p className="mt-1.5 font-sans text-[11px] leading-snug text-rose-700">{emailError}</p>
                    )}
                  </div>
                </div>

                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-1.5">
                    {isSelfRequest ? 'Your Goals (Optional)' : "Special Goals or Child's Needs (Optional)"}
                  </label>
                  <textarea
                    rows={2}
                    placeholder={isSelfRequest ? 'e.g. Preparing for IELTS; want to speak French confidently at work...' : 'e.g. Preparing for Loyola Jesuit exam; needs extra patience in fractions and phonics...'}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl p-3 text-brand-charcoal text-xs focus:outline-none focus:border-brand-clay resize-none"
                  />
                </div>

                <div className="p-3 bg-brand-cream/60 border border-brand-moss/10 rounded-xl text-[10px] text-brand-charcoal/70 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-brand-clay shrink-0" />
                  <span>No upfront payment required to request a match. Your lesson payment is held in escrow and only released when you confirm the lesson — if the lesson doesn't happen, you don't pay.</span>
                </div>

                <div className="pt-3 flex justify-between items-center">
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="min-h-[44px] py-3 px-5 rounded-full border border-brand-moss/20 hover:bg-brand-moss/5 text-brand-moss font-heading font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[48px] py-3.5 px-8 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-heading font-bold text-xs uppercase tracking-wider shadow-lg shadow-brand-clay/20 flex items-center gap-2 cursor-pointer transition-all"
                  >
                    {submitting ? 'Submitting Request...' : 'Find My Vetted Tutors →'}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

      </div>
    </div>
  );
}
