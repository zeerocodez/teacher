import React, { useEffect, useState } from 'react';
import { 
  Star, 
  ShieldCheck, 
  Video, 
  Calendar, 
  ArrowLeft, 
  Heart, 
  Languages, 
  MapPin, 
  Award, 
  CheckCircle2, 
  Zap, 
  ChevronLeft, 
  ChevronRight,
  ChevronDown,
  ChevronUp,
  User,
  Users,
  Clock,
  BookOpen,
  Sparkles,
  MessageSquare,
  Play,
  ArrowRight,
  X,
  Copy,
  Check,
  Globe,
  Link2
} from 'lucide-react';
import { getTeacherAvatar, handleAvatarError, isRealTeacherCover, resolveIntroVideoUrl } from '../utils/avatar';
import TeacherVideoPlayer from './TeacherVideoPlayer';
import PublicRateCard from './PublicRateCard';
import { hasPlayableIntroVideo } from '../utils/teacherGrade';
import { teacherReferralUrl } from '../utils/teacherUsername';
import { socialLinkHref } from '../utils/socialLinks';
import { buildTeacherSeoTitle, buildTeacherSeoDescription, HOMEPAGE_TITLE, HOMEPAGE_DESCRIPTION } from '../utils/teacherSeo';
import { curriculumLabel } from '../utils/curricula';
import { teacherRateUsdMinor, formatUsdMinor, usdMinorToNgnMinor } from '../utils/dualPricing';
import { useFxRates } from '../utils/useFxRates';
import { declaredGradeLevels, formatGradeLevels } from '../utils/homeLevels';
import { GroupClassesSection } from './GroupLessons';

export default function TeacherPublicProfile({
  username,
  onBack,
  onBookClick,
  onBookGroupClass,
  selectedCurrency,
  formatCurrency,
  convertMinor,
  bookedSessions = [],
  // Dual pricing (4 Dec 2026): an international viewer sees the
  // teacher's USD rate as the headline price where one is set, with
  // the ₦ charge it converts to kept visible.
  viewerInternational = false
}) {
  const activeCurrency = selectedCurrency || localStorage.getItem('eduvista_currency') || 'NGN';
  const safeFormatCurrency = typeof formatCurrency === 'function' ? formatCurrency : ((val, curr = activeCurrency) => {
    const syms = { NGN: '₦', USD: '$', GBP: '£', EUR: '€', CAD: 'CA$', GHS: 'GH₵' };
    const sym = syms[curr] || '₦';
    return `${sym}${(Number(val) || 0).toLocaleString()}`;
  });
  const safeConvertMinor = typeof convertMinor === 'function' ? convertMinor : ((amountMinor) => Math.round(Number(amountMinor || 0) / 100));

  const [teacher, setTeacher] = useState(null);

  // Live FX: the ₦ conversion below runs at the server's resolved
  // rate when it has landed (the constant inside the helper until then).
  const fx = useFxRates();
  // Dual pricing display: for an international viewer, the teacher's
  // USD rate (when set) is the headline price on the booking surfaces;
  // the ₦ amount it converts to — what the wallet is actually charged —
  // is shown with it. Teachers without a USD rate keep today's display.
  const intlUsdRate = viewerInternational ? teacherRateUsdMinor(teacher) : null;
  const intlChargedNgn = intlUsdRate !== null ? usdMinorToNgnMinor(intlUsdRate, fx?.usdPerNgn) : null;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reviews, setReviews] = useState([]);
  const [referralCopied, setReferralCopied] = useState(false);

  // Accordion drop-down open/close states
  const [openSections, setOpenSections] = useState({
    video: true,
    about: true,
    booking: true,
    trophies: true,
    reviews: true
  });

  const toggleSection = (sectionKey) => {
    setOpenSections(prev => ({
      ...prev,
      [sectionKey]: !prev[sectionKey]
    }));
  };

  // Mobile tab selector: 'about' | 'booking' | 'all'
  const [mobileTab, setMobileTab] = useState('about');

  // Availability calendar states
  const [calendarMonth, setCalendarMonth] = useState(new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [selectedDate, setSelectedDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d;
  });
  const [selectedSlots, setSelectedSlots] = useState([]); // Array of { day, time, dateString }

  const API_BASE = import.meta.env.VITE_API_BASE || '/api';

  const getDaysInMonth = (d) => {
    return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  };

  const getStartDayOfMonth = (d) => {
    return new Date(d.getFullYear(), d.getMonth(), 1).getDay();
  };

  // Availability is REAL only: a date is bookable solely when the teacher's
  // own availability data covers it. No invented open dates, no invented slots.
  const isTeacherAvailableOnDate = (d) => {
    // Past dates are not available
    const today = new Date();
    today.setHours(0,0,0,0);
    const checkDate = new Date(d);
    checkDate.setHours(0,0,0,0);
    if (checkDate < today) return false;

    if (!teacher || !teacher.availability || Object.keys(teacher.availability).length === 0) {
      return false;
    }

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayOfWeek = dayNames[d.getDay()];
    const oneDayMs = 24 * 60 * 60 * 1000;
    const isTomorrow = checkDate.getTime() - today.getTime() === oneDayMs;

    if (isTomorrow && (teacher.availability['Tomorrow'] || teacher.availability['tomorrow'])) {
      const slots = teacher.availability['Tomorrow'] || teacher.availability['tomorrow'];
      return Array.isArray(slots) && slots.length > 0;
    }
    const matchedKey = Object.keys(teacher.availability).find(k => k.toLowerCase() === dayOfWeek.toLowerCase());
    return Boolean(matchedKey && Array.isArray(teacher.availability[matchedKey]) && teacher.availability[matchedKey].length > 0);
  };

  const getSlotsForDate = (d) => {
    if (!teacher || !teacher.availability || Object.keys(teacher.availability).length === 0) {
      return [];
    }

    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const dayOfWeek = dayNames[d.getDay()];

    // Check tomorrow first
    const today = new Date();
    today.setHours(0,0,0,0);
    const checkDate = new Date(d);
    checkDate.setHours(0,0,0,0);
    const oneDayMs = 24 * 60 * 60 * 1000;
    const isTomorrow = checkDate.getTime() - today.getTime() === oneDayMs;

    if (isTomorrow && (teacher.availability['Tomorrow'] || teacher.availability['tomorrow'])) {
      const slots = teacher.availability['Tomorrow'] || teacher.availability['tomorrow'];
      return Array.isArray(slots) ? slots : [];
    }

    // Match weekday
    const matchedKey = Object.keys(teacher.availability).find(k => k.toLowerCase() === dayOfWeek.toLowerCase());
    if (matchedKey && Array.isArray(teacher.availability[matchedKey]) && teacher.availability[matchedKey].length > 0) {
      return teacher.availability[matchedKey];
    }
    return [];
  };

  const handleSlotToggle = (time) => {
    if (!selectedDate) return;
    const dateString = selectedDate.toISOString().split('T')[0];
    const dayName = selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
    const isSelected = selectedSlots.some(s => s.dateString === dateString && s.time === time);
    
    if (isSelected) {
      setSelectedSlots(prev => prev.filter(s => !(s.dateString === dateString && s.time === time)));
    } else {
      setSelectedSlots(prev => [...prev, { day: dayName, time, dateString }]);
    }
  };

  const isSlotSelected = (time) => {
    if (!selectedDate) return false;
    const dateString = selectedDate.toISOString().split('T')[0];
    return selectedSlots.some(s => s.dateString === dateString && s.time === time);
  };

  const isCalendarSlotBooked = (dateString, time) => {
    // Mirrors the server slot rule: an ACTIVE booking (not cancelled /
    // rejected / refunded / expired) holding this teacher's slot makes it
    // unavailable. Slot identity here is the calendar day + start time of
    // a fixed 60-minute lesson.
    return (bookedSessions || []).some(session =>
      (session.teacherId === teacher?.id || session.teacherId === teacher?.uid) &&
      !['Cancelled', 'Rejected', 'Refunded', 'Expired'].includes(session.status) &&
      session.slot &&
      (session.slot.dateString === dateString || session.slot.day === dateString || (session.slot.day && session.slot.day.includes(dateString))) &&
      session.slot.time === time
    );
  };

  useEffect(() => {
    const fetchProfile = async () => {
      if (!username || !username.trim()) {
        setLoading(false);
        setError('No tutor username was provided.');
        return;
      }

      const cleanUsername = decodeURIComponent(username).replace(/^@/, '').trim();
      setLoading(true);
      setError('');

      try {
        const response = await fetch(`${API_BASE}/teachers/by-username/${encodeURIComponent(cleanUsername)}`);
        if (response.ok) {
          const data = await response.json();
          // Guarantee real photo if empty
          if (!data.avatar || data.avatar.includes('ui-avatars')) {
            data.avatar = getTeacherAvatar(data.avatar, data.name);
          }
          setTeacher(data);
          
          // SEO metadata on mount — composed by the same shared helper
          // the server head injection uses, so the browser tab and the
          // crawler-facing head always carry identical strings.
          document.title = buildTeacherSeoTitle(data);

          // Update or insert SEO meta description tag
          let metaDesc = document.querySelector('meta[name="description"]');
          if (!metaDesc) {
            metaDesc = document.createElement('meta');
            metaDesc.setAttribute('name', 'description');
            document.head.appendChild(metaDesc);
          }
          metaDesc.setAttribute('content', buildTeacherSeoDescription(data));
        } else {
          // No demo/seed fallback: a missing teacher is an honest not-found.
          const errData = await response.json().catch(() => ({}));
          setError(errData.error || 'Tutor public profile page not found.');
        }
      } catch (err) {
        console.warn("Failed to load tutor profile for username:", cleanUsername, err);
        setError('This tutor profile could not be loaded. Please check your connection and try again.');
      } finally {
        setLoading(false);
      }
    };
    fetchProfile();
  }, [username]);

  useEffect(() => {
    if (!teacher) return;
    const teacherId = teacher.uid || teacher.id;
    fetch(`${API_BASE}/teachers/${teacherId}/reviews`)
      .then(res => res.json())
      .then(data => {
        if (data.reviews && data.reviews.length > 0) {
          // Real reviews only — missing fields stay missing, never dressed
          // up as a glowing 5-star "verified" review.
          setReviews(data.reviews.map(r => ({
            parent: r.parentName || 'Parent',
            text: r.comment || '',
            score: (r.rating != null && Number.isFinite(Number(r.rating))) ? Number(r.rating) : null,
            date: r.date,
            dimensions: r.dimensions
          })));
        } else if (Array.isArray(data) && data.length > 0) {
          setReviews(data);
        } else if (teacher.reviews && teacher.reviews.length > 0) {
          setReviews(teacher.reviews);
        }
      })
      .catch(err => {
        console.warn("Failed to fetch live reviews:", err);
        if (teacher.reviews) setReviews(teacher.reviews);
      });
  }, [teacher]);

  // Clean up SEO tags when unmounting
  useEffect(() => {
    return () => {
      document.title = HOMEPAGE_TITLE;
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) {
        metaDesc.setAttribute('content', HOMEPAGE_DESCRIPTION);
      }
    };
  }, [username]);

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center font-mono text-xs">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 rounded-full border-2 border-concept-green border-t-transparent animate-spin mx-auto" />
          <span>Synchronizing Tutor SEO Profile Registry...</span>
        </div>
      </div>
    );
  }

  if (error || !teacher) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6 text-center">
        <div className="w-16 h-16 rounded-full bg-concept-green/10 text-concept-green flex items-center justify-center mb-4">
          <BookOpen className="w-8 h-8 text-concept-green" />
        </div>
        <h2 className="font-heading font-bold text-2xl text-concept-ink mb-2">Tutor Profile Not Found</h2>
        <p className="font-sans text-xs text-brand-charcoal/70 max-w-sm mb-6 leading-relaxed">
          {error || 'This educator profile is unverified or the address may have moved. Browse our directory of vetted online and in-person teachers.'}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button 
            type="button"
            onClick={onBack} 
            className="min-h-[44px] py-2.5 px-6 rounded-full bg-white border border-black/15 text-brand-charcoal font-sans font-bold text-xs uppercase tracking-wider flex items-center gap-2 hover:bg-concept-mist transition-all cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" /> Return to Homepage
          </button>
          <button
            type="button"
            onClick={() => {
              onBack();
              setTimeout(() => {
                const el = document.getElementById('directory');
                if (el) el.scrollIntoView({ behavior: 'smooth' });
              }, 120);
            }}
            className="min-h-[44px] py-2.5 px-6 rounded-full bg-concept-green text-white font-sans font-bold text-xs uppercase tracking-wider flex items-center gap-2 hover:bg-concept-deep transition-all shadow-md shadow-concept-green/25 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" /> Browse All Tutors
          </button>
        </div>
      </div>
    );
  }

  // Teacher avatar helper
  const teacherAvatarSrc = getTeacherAvatar(teacher.avatar, teacher.name);

  // No trust/grade wording renders on this page at all (Emmanuel,
  // 9 Dec 2026): the trust-wording derivation and the grade badge are gone from
  // the parent view; derivation continues server-side and in
  // teacher/admin surfaces.

  // The rating shown in the header (Phase 3): the server's honest
  // average when it sent one; otherwise the average of the real review
  // scores fetched above; otherwise null — an unrated teacher shows NO
  // number here, never a default 5.0.
  const reviewScoreValues = (Array.isArray(reviews) ? reviews : [])
    .map(r => Number(r?.overallRating ?? r?.score))
    .filter(n => Number.isFinite(n) && n > 0);
  const displayRating = (teacher.rating != null && Number.isFinite(Number(teacher.rating)))
    ? Number(teacher.rating)
    : (reviewScoreValues.length > 0
      ? Number((reviewScoreValues.reduce((a, b) => a + b, 0) / reviewScoreValues.length).toFixed(1))
      : null);

  // No badge pills on the public profile (Emmanuel, 9 Dec 2026):
  // the stored badges array ('badge-verified', 'badge-ai-cert', …)
  // is verification/grading machinery and no longer renders here at
  // all — neither as header chips nor as a badge cabinet. The
  // record's badges data is untouched for teacher/admin surfaces.

  // The public rate card's booking button hands over to the booking panel:
  // on mobile that panel lives behind the Booking tab, so switch to it
  // first, then scroll it into view once it has rendered.
  const handleRateCardBook = () => {
    setMobileTab('booking');
    setOpenSections(prev => ({ ...prev, booking: true }));
    setTimeout(() => {
      const el = document.getElementById('booking-calendar-card');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
  };

  // Render the Booking and Classes component block
  const renderBookingAndClasses = () => (
    <div id="booking-calendar-card" className="bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 shadow-lg space-y-6">
      {/* Dropdown Header */}
      <button 
        type="button"
        onClick={() => toggleSection('booking')}
        className="w-full flex items-center justify-between text-left group"
      >
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-concept-green/10 text-concept-green flex items-center justify-center shrink-0">
            <Calendar className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-heading font-bold text-lg sm:text-xl text-concept-ink group-hover:text-concept-green transition-colors">
              Booking and classes
            </h3>
            <span className="font-sans text-xs text-brand-charcoal/50 block">
              Availability calendar, lesson slots & rates
            </span>
          </div>
        </div>
        <div className="p-2 rounded-full hover:bg-concept-mist text-brand-charcoal/50 transition-transform">
          {openSections.booking ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
        </div>
      </button>

      {/* Collapsible Content */}
      {openSections.booking && (
        <div className="space-y-6 pt-2 animate-fade-in border-t border-black/5">
          {/* Rate Header Card */}
          <div className="bg-concept-mist p-4 rounded-2xl border border-black/5 flex items-center justify-between">
            <div>
              <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/60 font-bold block mb-1">{intlUsdRate !== null ? 'INTERNATIONAL HOURLY RATE' : 'STANDARD HOURLY RATE'}</span>
              <div className="flex items-baseline gap-1">
                <span className="font-heading text-2xl sm:text-3xl font-extrabold text-concept-ink">
                  {intlUsdRate !== null
                    ? formatUsdMinor(intlUsdRate)
                    : Number(teacher?.rate) > 0
                      ? safeFormatCurrency(safeConvertMinor(Number(teacher.rate), activeCurrency), activeCurrency)
                      : 'Rate on Inquiry'
                  }
                </span>
                {(intlUsdRate !== null || Number(teacher?.rate) > 0) && <span className="font-mono text-xs text-brand-charcoal/60">/ hour</span>}
              </div>
              {intlUsdRate !== null && intlChargedNgn !== null && (
                <span className="font-sans text-[11px] text-brand-charcoal/60 block mt-1">
                  ≈ ₦{(intlChargedNgn / 100).toLocaleString('en-US')} per hour · charged in ₦ from your wallet
                </span>
              )}
            </div>
            <div className="text-right font-sans text-xs text-brand-charcoal/60">
              <span className="inline-block bg-emerald-100 text-emerald-800 text-[10px] font-bold px-2.5 py-1 rounded-full uppercase tracking-wider mb-1">
                ✓ Paid through escrow
              </span>
              <span className="block text-[11px]">60 min 1-on-1 private lesson</span>
            </div>
          </div>

          {/* Quick info row */}
          <div className="space-y-2 font-sans text-xs">
            <div className="flex justify-between text-brand-charcoal/70 py-1 border-b border-black/5">
              <span>Spoken Languages:</span>
              <span className="font-bold flex items-center gap-1">
                <Languages className="w-3.5 h-3.5 text-concept-green" /> 
                {Array.isArray(teacher.languages) ? teacher.languages.join(', ') : (teacher.languages || 'English')}
              </span>
            </div>
            {/* No vetting-status row (9 Dec 2026): verification
                status is not parent-facing content. */}
          </div>

          {/* Interactive Availability Calendar */}
          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h4 className="font-heading font-bold text-concept-ink text-xs uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-concept-green" /> Select Date & Slot
              </h4>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCalendarMonth(prev => new Date(prev.getFullYear(), prev.getMonth() - 1, 1))}
                  className="min-w-[40px] min-h-[40px] max-sm:min-w-[44px] max-sm:min-h-[44px] flex items-center justify-center p-1 rounded-full hover:bg-concept-mist text-concept-deep cursor-pointer"
                  aria-label="Previous Month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono text-[10px] font-bold text-concept-ink min-w-[90px] text-center">
                  {calendarMonth.toLocaleDateString('default', { month: 'short', year: 'numeric' })}
                </span>
                <button
                  type="button"
                  onClick={() => setCalendarMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + 1, 1))}
                  className="min-w-[40px] min-h-[40px] max-sm:min-w-[44px] max-sm:min-h-[44px] flex items-center justify-center p-1 rounded-full hover:bg-concept-mist text-concept-deep cursor-pointer"
                  aria-label="Next Month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Calendar Grid */}
            <div className="border border-black/5 rounded-2xl p-3 bg-concept-mist/60">
              {/* Day Labels */}
              <div className="grid grid-cols-7 gap-1 text-center font-mono text-[9px] text-brand-charcoal/40 font-bold mb-2">
                {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((l, idx) => (
                  <span key={idx}>{l}</span>
                ))}
              </div>

              {/* Days Numbers — mobile-first (4 Dec 2026): the day
                  cells were 28px circles in ~34px tracks, the single
                  most-tapped control in the booking flow and the
                  hardest to hit. Each cell now fills its track at
                  40px tall — the largest target the 7-column grid
                  honestly allows at phone widths. */}
              <div className="grid grid-cols-7 gap-1">
                {/* Blank lead offsets */}
                {Array.from({ length: getStartDayOfMonth(calendarMonth) }).map((_, i) => (
                  <div key={`blank-${i}`} />
                ))}

                {/* Day Cells */}
                {(() => {
                  const daysInMonth = getDaysInMonth(calendarMonth);
                  const cells = [];
                  for (let day = 1; day <= daysInMonth; day++) {
                    const cellDate = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), day);
                    const available = isTeacherAvailableOnDate(cellDate);
                    const isSelected = selectedDate && 
                                       selectedDate.getDate() === day && 
                                       selectedDate.getMonth() === calendarMonth.getMonth() && 
                                       selectedDate.getFullYear() === calendarMonth.getFullYear();
                    
                    cells.push(
                      <button
                        key={day}
                        disabled={!available}
                        type="button"
                        onClick={() => {
                          setSelectedDate(cellDate);
                        }}
                        className={`h-10 w-full rounded-full text-[11px] font-mono flex items-center justify-center transition-all ${
                          isSelected
                            ? 'bg-concept-green text-white font-bold shadow-sm'
                            : available
                            ? 'bg-emerald-50 border border-emerald-300 text-emerald-800 hover:bg-emerald-100 font-bold'
                            : 'text-brand-charcoal/20 cursor-not-allowed'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  }
                  return cells;
                })()}
              </div>
            </div>

            {/* Slots Panel */}
            {selectedDate && (
              <div className="bg-concept-mist border border-black/5 p-3.5 rounded-2xl animate-fade-up space-y-2">
                <span className="font-mono text-[9px] uppercase tracking-wider font-bold text-concept-deep block">
                  Available Slots ({selectedDate.toLocaleDateString('default', { weekday: 'short', month: 'short', day: 'numeric' })}):
                </span>
                {getSlotsForDate(selectedDate).length === 0 ? (
                  <span className="text-[10px] text-brand-charcoal/50 italic block">No slots scheduled for this day. Please pick another date.</span>
                ) : (
                  <div className="flex gap-1.5 flex-wrap">
                    {getSlotsForDate(selectedDate).map(time => {
                      const dateString = selectedDate.toISOString().split('T')[0];
                      const booked = isCalendarSlotBooked(dateString, time);
                      const activeSelected = isSlotSelected(time);
                      return (
                        <button
                          key={time}
                          disabled={booked}
                          type="button"
                          onClick={() => handleSlotToggle(time)}
                          className={`min-h-[44px] inline-flex items-center py-1.5 px-4 rounded-xl border font-mono text-[11px] transition-all ${
                            booked
                              ? 'border-gray-200 bg-gray-150 text-gray-400 cursor-not-allowed opacity-50 line-through'
                              : activeSelected
                              ? 'bg-concept-green border-concept-green text-white font-bold shadow-sm'
                              : 'border-black/15 bg-white hover:border-concept-green hover:text-concept-green text-brand-charcoal'
                          }`}
                        >
                          {time} {booked && "(Booked)"}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Selected Sessions Summary Basket */}
            {selectedSlots.length > 0 && (
              <div className="bg-concept-green/5 border border-concept-green/10 rounded-2xl p-4 space-y-2 font-sans text-xs">
                <span className="font-heading font-bold text-concept-deep uppercase text-[10px] tracking-wider block">
                  Selected Sessions ({selectedSlots.length}):
                </span>
                <div className="max-h-36 overflow-y-auto space-y-1.5 pr-1">
                  {selectedSlots.map((s, idx) => (
                    <div key={idx} className="flex justify-between items-center bg-white border border-black/5 rounded-xl px-3 py-2 shadow-xs">
                      <span>{s.day} at <strong className="text-concept-ink">{s.time}</strong></span>
                      <button 
                        type="button"
                        onClick={() => setSelectedSlots(prev => prev.filter((_, i) => i !== idx))} 
                        className="text-red-500 hover:text-red-700 font-bold ml-2 text-[10px] uppercase tracking-wider inline-flex items-center min-h-[36px] px-2 -my-1 cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Direct Primary CTA button */}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                if (selectedSlots.length > 0) {
                  onBookClick(teacher, null, selectedSlots);
                } else {
                  // Only ever book a slot the teacher actually offers — no
                  // invented fallback time. The slots panel above already
                  // tells the parent to pick another date when none exist.
                  const targetDate = selectedDate || new Date();
                  const available = getSlotsForDate(targetDate);
                  if (!available[0]) return;
                  const dayName = targetDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
                  const dateString = targetDate.toISOString().split('T')[0];
                  onBookClick(teacher, null, [{ day: dayName, time: available[0], dateString }]);
                }
              }}
              className="btn-magnetic w-full py-4 font-sans font-bold text-xs uppercase tracking-wider rounded-full shadow-lg flex items-center justify-center gap-2 bg-concept-green hover:bg-concept-deep text-white shadow-concept-green/25 transition-all cursor-pointer"
            >
              <CheckCircle2 className="w-4.5 h-4.5" /> 
              {selectedSlots.length > 0 
                ? `Book Selected Sessions (${selectedSlots.length})` 
                : 'Book Lesson Now'
              }
            </button>
          </div>

          {/* Escrow note (promise audit, 3 Dec 2026): the fit-guarantee
              badge that stood here is REMOVED — it promised a staffed
              re-match service and a wallet credit the platform does not
              operate. What remains is the mechanism, stated plainly. */}
          <div className="p-3 bg-emerald-50 border border-emerald-200/90 rounded-2xl text-center font-sans space-y-1">
            <div className="flex items-center justify-center gap-1.5 text-emerald-900 font-bold text-[11px]">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <span>Booked through escrow</span>
            </div>
            <p className="text-[10px] text-emerald-800/80 leading-relaxed">
              Every lesson is booked through escrow — your payment is held and released to the tutor only after the lesson is signed off, or automatically after 24 hours.
            </p>
          </div>
        </div>
      )}
    </div>
  );

  // Shareable EduVistar referral link for this verified profile, plus
  // the tutor's ONE public social destination behind "View online
  // presence" (Modesayo, 28 Dec 2026 — replacing the WhatsApp share
  // button). The raw social map never reaches this page; the server
  // derives onlinePresenceUrl, re-validated here before it links out.
  const referralUrl = teacherReferralUrl(teacher.username || username);
  const onlinePresenceHref = socialLinkHref(teacher.onlinePresenceUrl);
  const handleCopyReferral = async () => {
    try {
      await navigator.clipboard.writeText(referralUrl);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = referralUrl;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); } catch { /* clipboard unavailable */ }
      document.body.removeChild(ta);
    }
    setReferralCopied(true);
    setTimeout(() => setReferralCopied(false), 2000);
  };

  return (
    <article className="bg-concept-mist min-h-screen pb-24 text-brand-charcoal">
      
      {/* Cover Image Banner */}
      <div className="h-44 sm:h-64 md:h-80 w-full relative overflow-hidden">
        {isRealTeacherCover(teacher.coverImage) ? (
          <div
            className="absolute inset-0 bg-cover bg-center"
            style={{ backgroundImage: `url(${teacher.coverImage})` }}
          />
        ) : (
          // Neutral branded placeholder — never a stock photo presented as
          // the teacher's own classroom.
          <div className="absolute inset-0 bg-gradient-to-br from-concept-deep via-concept-green to-concept-green/80" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-concept-mist via-concept-deep/40 to-black/30" />
        
        {/* Back navigation button */}
        <button 
          onClick={onBack} 
          className="absolute top-4 sm:top-6 left-4 sm:left-12 min-h-[44px] py-2 px-4 sm:py-2.5 sm:px-5 bg-white/95 hover:bg-white backdrop-blur-md text-concept-deep font-sans font-bold text-xs uppercase tracking-wider rounded-full flex items-center gap-2 border border-black/10 shadow-md transition-all z-20"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Home
        </button>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 md:px-12 -mt-14 sm:-mt-20 md:-mt-24 relative z-10 space-y-6">
        
        {/* Main header block card with prominent, reactive mobile picture */}
        <div className="bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 md:p-10 shadow-lg flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
          <div className="flex flex-col sm:flex-row items-center sm:items-start text-center sm:text-left gap-5 w-full md:w-auto">
            {/* Tutor Picture */}
            <div className="relative shrink-0">
              <img 
                src={teacherAvatarSrc} 
                alt={teacher.name || 'Tutor'} 
                className="w-24 h-24 sm:w-28 sm:h-28 rounded-3xl sm:rounded-[2rem] object-cover object-top border-4 border-white shadow-md mx-auto sm:mx-0"
                onError={handleAvatarError(teacher.name)}
              />
              {/* No status dot on the avatar (9 Dec 2026): it read as
                  a presence/verification indicator, and the platform
                  has no presence data to back one. */}
            </div>

            {/* Tutor Details */}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mb-1">
                <h1 className="font-heading font-bold text-xl sm:text-3xl text-concept-ink leading-tight tracking-tight">
                  {teacher.name}
                </h1>
                {/* No grade/verified icon beside the name (9 Dec 2026). */}
              </div>
              <p className="font-sans text-sm text-concept-green font-medium">
                Professional Instructor in {Array.isArray(teacher.subjects) && teacher.subjects.length > 0 ? teacher.subjects.join(' · ') : (teacher.subjects || 'Private Lessons')}
              </p>
              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 mt-2 font-mono text-[10px] uppercase tracking-wider text-brand-charcoal/70">
                <div className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-brand-charcoal/40" />
                  <span>{teacher.location || 'Nigeria'}</span>
                </div>
                <span className="text-brand-charcoal/20">|</span>
                {(reviews.length > 0 || (teacher.reviewsCount || 0) > 0) ? (
                  <div className="flex items-center gap-1">
                    <Star className="w-3.5 h-3.5 fill-current text-concept-green" />
                    <span className="font-bold text-concept-ink">{displayRating != null ? displayRating.toFixed(1) : 'Not yet rated'}</span>
                    <span className="text-brand-charcoal/50">({reviews.length || teacher.reviewsCount} reviews)</span>
                  </div>
                ) : (
                  <div className="flex items-center gap-1 font-bold text-brand-charcoal/50">
                    <span>Not yet rated</span>
                  </div>
                )}
                {(teacher.completedSessionsCount || 0) > 0 && (
                  <>
                    <span className="text-brand-charcoal/20">|</span>
                    <div className="flex items-center gap-1">
                      <BookOpen className="w-3.5 h-3.5 text-brand-charcoal/40" />
                      <span>{teacher.completedSessionsCount} lesson{teacher.completedSessionsCount === 1 ? '' : 's'} taught</span>
                    </div>
                  </>
                )}
                {(teacher.studentsTaught || 0) > 0 && (
                  <>
                    <span className="text-brand-charcoal/20">|</span>
                    <div className="flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-brand-charcoal/40" />
                      <span>{teacher.studentsTaught} student{teacher.studentsTaught === 1 ? '' : 's'} taught</span>
                    </div>
                  </>
                )}
                {/* No educator/credentials labels here (9 Dec 2026):
                    the trust-wording labels that rendered in this row
                    are grading machinery, not parent content. */}
              </div>

              {/* Quick Action: Video Intro Pill */}
              {hasPlayableIntroVideo(teacher) && (
                <div className="mt-3 flex justify-center sm:justify-start">
                  <button
                    type="button"
                    onClick={() => {
                      const videoEl = document.getElementById('tutor-video-section');
                      if (videoEl) {
                        videoEl.scrollIntoView({ behavior: 'smooth' });
                        setOpenSections(prev => ({ ...prev, video: true }));
                      }
                    }}
                    className="inline-flex items-center gap-2 min-h-[44px] px-4 py-1.5 rounded-full bg-concept-green/10 hover:bg-concept-green text-concept-green hover:text-white font-sans font-bold text-[10px] uppercase tracking-wider transition-all duration-300 shadow-xs cursor-pointer group"
                  >
                    <Play className="w-3.5 h-3.5 fill-current text-concept-green group-hover:text-white transition-colors" />
                    <span>Watch Short Video Intro</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* No badge chips beside the header (9 Dec 2026) — the
              stored badges are verification machinery, not parent
              content. */}
        </div>

        {/* Public rate card — the share card's composition as a native
            profile section (photo, grade badge, subjects, rate), with the
            booking action kept primary. Sits above the mobile tab switcher
            so it is visible whichever tab a parent lands on. */}
        <PublicRateCard
          teacher={teacher}
          activeCurrency={activeCurrency}
          formatCurrency={safeFormatCurrency}
          convertMinor={safeConvertMinor}
          onBook={handleRateCardBook}
        />

        {/* Mobile View Navigation Dropdown/Pill Switcher */}
        <div className="flex lg:hidden bg-white/90 backdrop-blur-md p-1.5 rounded-2xl border border-black/5 shadow-sm gap-1">
          <button
            type="button"
            onClick={() => setMobileTab('about')}
            className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl font-heading font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all ${
              mobileTab === 'about'
                ? 'bg-concept-green text-white shadow-sm'
                : 'text-brand-charcoal/70 hover:text-concept-green'
            }`}
          >
            <User className="w-4 h-4" /> About
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('booking')}
            className={`flex-1 min-h-[44px] py-2.5 px-3 rounded-xl font-heading font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all ${
              mobileTab === 'booking'
                ? 'bg-concept-green text-white shadow-sm'
                : 'text-brand-charcoal/70 hover:text-concept-green'
            }`}
          >
            <Calendar className="w-4 h-4" /> Booking & Classes
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('all')}
            className={`min-h-[44px] py-2.5 px-3 rounded-xl font-heading font-bold text-xs uppercase tracking-wider flex items-center justify-center transition-all ${
              mobileTab === 'all'
                ? 'bg-concept-ink text-white shadow-sm'
                : 'text-brand-charcoal/50 hover:text-brand-charcoal'
            }`}
          >
            View All
          </button>
        </div>

        {/* Weekly availability (SabiTeach adoption, 9 Dec 2026): a
            read-only strip of the teacher's OWN declared weekly
            grid — the same real availability the booking calendar
            reads. Renders ONLY when the server flags the grid as
            declared (availabilityDeclared); the display-default grid
            substituted for undeclared teachers is never presented
            as their availability. Days with no declared slots show
            a dash, not an invented time. */}
        {teacher.availabilityDeclared === true && teacher.availability && Object.values(teacher.availability).some(slots => Array.isArray(slots) && slots.length > 0) && (
          <section className="mb-8 bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 shadow-sm" aria-label="Weekly availability">
            <h3 className="font-heading font-bold text-lg sm:text-xl text-concept-ink mb-1">Weekly availability</h3>
            <p className="font-sans text-xs text-brand-charcoal/50 mb-4">The times {teacher.name} teaches each week. Pick a day in the booking panel to see open dates.</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map(day => {
                const slots = Array.isArray(teacher.availability[day]) ? teacher.availability[day] : [];
                return (
                  <div key={day} className="rounded-2xl bg-concept-mist/60 px-3.5 py-3">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block mb-1.5">{day}</span>
                    {slots.length > 0 ? (
                      <span className="flex flex-wrap gap-1">
                        {slots.map(slot => (
                          <span key={slot} className="font-sans text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EAF6FC] text-[#104760]">{slot}</span>
                        ))}
                      </span>
                    ) : (
                      <span className="font-sans text-[11px] text-brand-charcoal/40">No lessons</span>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Share / referral + online presence (Modesayo, 28 Dec 2026):
            a shareable EduVistar referral link to this verified
            profile (copy link), and — instead of the WhatsApp share
            button she asked to remove — "View online presence"
            leading to the tutor's social media page. The raw social
            URL is never printed on the profile. */}
        {referralUrl && (
          <section className="mb-8 bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 shadow-sm" aria-label="Share this tutor">
            <h3 className="font-heading font-bold text-lg sm:text-xl text-concept-ink mb-1">Share this tutor</h3>
            <p className="font-sans text-xs text-brand-charcoal/50 mb-4">Know a parent who needs a tutor? Send them this EduVistar link — they can view this profile and book safely on EduVistar.</p>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex items-center gap-2 bg-concept-mist/60 border border-black/5 rounded-xl px-4 py-3 flex-1 min-w-0">
                <Link2 className="w-4 h-4 text-concept-green shrink-0" />
                <span className="font-mono text-xs text-concept-ink truncate">{referralUrl.replace(/^https:\/\//, '')}</span>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <button type="button" onClick={handleCopyReferral} className={`inline-flex items-center justify-center gap-1.5 min-h-[44px] py-2.5 px-4 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${referralCopied ? 'bg-emerald-600 text-white' : 'bg-concept-green text-white hover:bg-concept-deep'}`}>
                  {referralCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{referralCopied ? 'Copied!' : 'Copy Link'}</span>
                </button>
                {onlinePresenceHref && (
                  <a href={onlinePresenceHref} target="_blank" rel="noreferrer" className="inline-flex items-center justify-center gap-1.5 min-h-[44px] py-2.5 px-4 rounded-xl text-[11px] font-bold bg-[#12805C] text-white hover:opacity-90 transition-all">
                    <Globe className="w-3.5 h-3.5" />
                    <span>View online presence</span>
                  </a>
                )}
              </div>
            </div>
          </section>
        )}

        {/* Content Layout Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          
          {/* Left Column: Teacher Info (About, Video, Parent Reviews) */}
          <div className={`space-y-6 lg:col-span-8 ${mobileTab === 'booking' ? 'hidden lg:block' : 'block'}`}>
            
            {/* Section: Teacher Video Introduction */}
            {hasPlayableIntroVideo(teacher) && (
              <div id="tutor-video-section" className="bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 shadow-sm space-y-4">
                <button
                  type="button"
                  onClick={() => toggleSection('video')}
                  className="w-full flex items-center justify-between text-left group"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-concept-green/10 text-concept-green flex items-center justify-center shrink-0">
                      <Video className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="font-heading font-bold text-lg sm:text-xl text-concept-ink group-hover:text-concept-green transition-colors flex items-center gap-2">
                        <span>Video Introduction</span>
                        <span className="font-mono text-[9px] uppercase px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                          Intro Video
                        </span>
                      </h3>
                      <span className="font-sans text-xs text-brand-charcoal/50 block">
                        Watch {teacher.name}'s short teaching preview
                      </span>
                    </div>
                  </div>
                  <div className="p-2 rounded-full hover:bg-concept-mist text-brand-charcoal/50 transition-transform">
                    {openSections.video ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                  </div>
                </button>

                {openSections.video && (
                  <div className="pt-3 border-t border-black/5 space-y-3 animate-fade-in">
                    <TeacherVideoPlayer videoUrl={resolveIntroVideoUrl(teacher)} teacherName={teacher.name} />

                    <div className="flex items-center justify-between text-[11px] font-sans text-brand-charcoal/60 px-1 pt-1">
                      <span className="flex items-center gap-1.5 text-emerald-700 font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5" /> {teacher.name}'s own introduction video
                      </span>
                    </div>

                    {/* Book for Classes CTA button immediately under video */}
                    <div className="pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (selectedSlots.length > 0) {
                            onBookClick(teacher, null, selectedSlots);
                          } else {
                            const targetDate = selectedDate || new Date();
                            const available = getSlotsForDate(targetDate);
                            if (!available[0]) {
                              // No real slot to book — send the parent to the
                              // availability calendar instead of inventing one.
                              setOpenSections(prev => ({ ...prev, booking: true }));
                              const bookingEl = document.getElementById('booking-calendar-card');
                              if (bookingEl) bookingEl.scrollIntoView({ behavior: 'smooth' });
                              return;
                            }
                            const dayName = targetDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
                            const dateString = targetDate.toISOString().split('T')[0];
                            onBookClick(teacher, null, [{ day: dayName, time: available[0], dateString }]);
                          }
                        }}
                        className="btn-magnetic w-full py-3.5 px-6 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-lg shadow-concept-green/25 flex items-center justify-center gap-2 transition-all active:scale-[0.98] cursor-pointer"
                      >
                        <Calendar className="w-4 h-4" />
                        <span>Book Classes with {teacher.name}</span>
                        <ArrowRight className="w-4 h-4 ml-1" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Dropdown 1: About Tutor — strictly profile-sourced: the whole
                section is omitted when the teacher has no bio. No fallback
                copy stands in for the teacher's own words. */}
            {teacher.bio && teacher.bio.trim() && (
            <div className="bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 shadow-sm space-y-4">
              <button
                type="button"
                onClick={() => toggleSection('about')}
                className="w-full flex items-center justify-between text-left group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-concept-green/10 text-concept-green flex items-center justify-center shrink-0">
                    <User className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="font-heading font-bold text-lg sm:text-xl text-concept-ink group-hover:text-concept-green transition-colors">
                      About
                    </h3>
                    <span className="font-sans text-xs text-brand-charcoal/50 block">
                      Teacher bio and background, in their own words
                    </span>
                  </div>
                </div>
                <div className="p-2 rounded-full hover:bg-concept-mist text-brand-charcoal/50 transition-transform">
                  {openSections.about ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                </div>
              </button>

              {openSections.about && (
                <div className="pt-3 border-t border-black/5 space-y-5 animate-fade-in">
                  <p className="font-sans text-brand-charcoal/80 text-sm leading-relaxed whitespace-pre-line">
                    {teacher.bio}
                  </p>

                  {/* Subjects & Curricula tags — only what the profile holds */}
                  {((Array.isArray(teacher.subjects) && teacher.subjects.length > 0) || (Array.isArray(teacher.curricula) && teacher.curricula.length > 0) || declaredGradeLevels(teacher)) && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                    {Array.isArray(teacher.subjects) && teacher.subjects.length > 0 && (
                    <div className="bg-concept-mist p-3.5 rounded-2xl border border-black/5">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block mb-2">Specialized Subjects</span>
                      <div className="flex gap-1.5 flex-wrap">
                        {teacher.subjects.map(subj => (
                          <span key={subj} className="bg-white px-2.5 py-1 rounded-lg text-xs font-medium text-brand-charcoal border border-black/10">
                            {subj}
                          </span>
                        ))}
                      </div>
                    </div>
                    )}
                    {Array.isArray(teacher.curricula) && teacher.curricula.length > 0 && (
                    <div className="bg-concept-mist p-3.5 rounded-2xl border border-black/5">
                      {/* "Teaches" badges (3 Dec 2026): exactly the
                          curricula the teacher selected on their profile
                          — canonical labels via utils/curricula.js,
                          legacy stored strings verbatim. The section
                          renders ONLY when at least one is on record:
                          no empty section, no implied capability. */}
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block mb-2">Teaches</span>
                      <div className="flex gap-1.5 flex-wrap">
                        {teacher.curricula.map(curr => (
                          <span key={curr} className="bg-white px-2.5 py-1 rounded-lg text-xs font-medium text-concept-green border border-concept-green/20">
                            {curriculumLabel(curr)}
                          </span>
                        ))}
                      </div>
                    </div>
                    )}
                    {declaredGradeLevels(teacher) && (
                    <div className="bg-concept-mist p-3.5 rounded-2xl border border-black/5">
                      {/* Classes taught (4 Dec 2026): the teacher's own
                          per-class declaration, rendered readably
                          (ranges collapsed) by utils/homeLevels.js.
                          Renders ONLY when a declaration is on record —
                          the profile states what the teacher declared,
                          never a band inferred from their curricula. */}
                      <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 font-bold block mb-2">Classes Taught</span>
                      <p className="font-sans text-xs font-medium text-brand-charcoal">
                        Teaches: {formatGradeLevels(teacher.gradeLevels)}
                      </p>
                    </div>
                    )}
                  </div>
                  )}


                </div>
              )}
            </div>
            )}

            {/* Mobile Booking Dropdown: Show right here when in 'all' view on small screens */}
            <div className="block lg:hidden">
              {mobileTab === 'all' && renderBookingAndClasses()}
            </div>

            {/* No badge cabinet (Emmanuel, 9 Dec 2026): the cabinet
                of earned badges — "verified badges, identity checks
                & academic tiers" — is verification machinery parents
                no longer see, and its identity-check claim was
                never true. */}
            {/* Dropdown 3: Parent Assessment Reviews */}
            <div className="bg-white border border-black/5 rounded-3xl sm:rounded-[2.5rem] p-5 sm:p-8 shadow-sm space-y-4">
              <button
                type="button"
                onClick={() => toggleSection('reviews')}
                className="w-full flex items-center justify-between text-left group"
              >
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-800 flex items-center justify-center shrink-0">
                    <MessageSquare className="w-5 h-5 text-emerald-700" />
                  </div>
                  <div>
                    <h3 className="font-heading font-bold text-lg sm:text-xl text-concept-ink group-hover:text-concept-green transition-colors">
                      Parent Assessment Reviews
                    </h3>
                    <span className="font-sans text-xs text-brand-charcoal/50 block">
                      {reviews.length} parent ratings & feedback
                    </span>
                  </div>
                </div>
                <div className="p-2 rounded-full hover:bg-concept-mist text-brand-charcoal/50 transition-transform">
                  {openSections.reviews ? <ChevronUp className="w-5 h-5" /> : <ChevronDown className="w-5 h-5" />}
                </div>
              </button>

              {openSections.reviews && (
                <div className="pt-3 border-t border-black/5 space-y-4 animate-fade-in">
                  {(!reviews || reviews.length === 0) ? (
                    <div className="py-6 text-center font-sans text-brand-charcoal/50 text-xs">
                      No reviews yet — reviews appear here after a parent rates a completed lesson.
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {reviews.map((rev, index) => (
                        <div key={rev.id || index} className="bg-concept-mist border border-black/5 rounded-2xl p-4 sm:p-5 space-y-3">
                          <div className="flex justify-between items-start">
                            <div>
                              <h4 className="font-heading font-bold text-concept-ink text-sm">{rev.parentName || rev.parent || 'Parent'}</h4>
                              {(() => {
                                const revScore = Number(rev.overallRating ?? rev.score);
                                if (!Number.isFinite(revScore) || revScore <= 0) return null;
                                return (
                                  <div className="flex gap-0.5 text-concept-green mt-1">
                                    {Array.from({ length: Math.max(0, Math.min(5, Math.round(revScore))) }).map((_, i) => (
                                      <Star key={i} className="w-3.5 h-3.5 fill-current" />
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                            <span className="font-mono text-[9px] text-brand-charcoal/40 uppercase">
                              {rev.createdAt ? new Date(rev.createdAt).toLocaleDateString() : rev.date || 'Recent'}
                            </span>
                          </div>

                          {/* 5 Dimensions */}
                          {rev.dimensions && (
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-black/5">
                              {Object.entries(rev.dimensions).map(([dim, score]) => (
                                <div key={dim}>
                                  <div className="flex justify-between font-mono text-[8px] text-brand-charcoal/60 uppercase mb-0.5">
                                    <span>{dim}</span>
                                    <span>{score}/5</span>
                                  </div>
                                  <div className="w-full bg-black/5 rounded-full h-1.5">
                                    <div className="bg-concept-green h-1.5 rounded-full" style={{ width: `${(score / 5) * 100}%` }} />
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                          
                          {(rev.comment || rev.text) && (
                            <p className="font-sans text-xs text-brand-charcoal/80 leading-relaxed italic bg-white p-3 rounded-xl border border-black/5 shadow-xs">
                              "{rev.comment || rev.text}"
                            </p>
                          )}

                          {rev.reply && (
                            <div className="bg-concept-green/5 border border-concept-green/10 rounded-xl p-3 ml-4 mt-2">
                              <h5 className="font-heading font-bold text-[10px] text-concept-deep uppercase tracking-wider mb-1 flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Tutor Reply
                              </h5>
                              <p className="font-sans text-xs text-brand-charcoal/70 leading-relaxed">{rev.reply}</p>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

          </div>

          {/* Right Column / Mobile Booking Tab: Booking and Classes Dropdown Card */}
          <div className={`lg:col-span-4 ${mobileTab === 'about' ? 'hidden lg:block' : 'block'} lg:sticky lg:top-24`}>
            {renderBookingAndClasses()}
          </div>

        </div>

      </div>

      {/* Sticky Mobile Booking CTA Bar */}
      <div className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-black/10 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-[0_-4px_20px_rgba(0,0,0,0.08)]">
        <div className="max-w-md mx-auto flex items-center justify-between gap-3">
          <div>
            <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 block font-bold">{intlUsdRate !== null ? 'International Rate' : 'Standard Rate'}</span>
            <span className="font-heading font-extrabold text-base text-concept-ink">
              {intlUsdRate !== null
                ? formatUsdMinor(intlUsdRate)
                : Number(teacher?.rate) > 0
                  ? safeFormatCurrency(safeConvertMinor(Number(teacher.rate), activeCurrency), activeCurrency)
                  : 'Rate on Inquiry'
              }
              {(intlUsdRate !== null || Number(teacher?.rate) > 0) && <span className="font-sans text-2xs text-brand-charcoal/60 font-normal"> / hr</span>}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setMobileTab('all');
              setOpenSections(prev => ({ ...prev, booking: true }));
              setTimeout(() => {
                const bookingEl = document.getElementById('booking-calendar-card');
                if (bookingEl) {
                  bookingEl.scrollIntoView({ behavior: 'smooth' });
                } else {
                  window.scrollTo({ top: 380, behavior: 'smooth' });
                }
              }, 50);
            }}
            className="btn-magnetic min-h-[48px] px-5 py-2.5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider shadow-md shadow-concept-green/25 transition-all cursor-pointer inline-flex items-center"
          >
            Book Lesson Now →
          </button>
        </div>
      </div>

      {/* Group lessons this teacher has opened (8 Dec 2026) — renders
          nothing when the teacher has none. */}
      {teacher && (teacher.uid || teacher.id) && (
        <GroupClassesSection
          teacherId={teacher.uid || teacher.id}
          onBookGroupClass={onBookGroupClass}
          heading={`${teacher.name ? teacher.name.split(' ')[0] : 'This tutor'}'s Group Lessons`}
          subheading="Small classes this tutor has opened — book a seat for your child."
        />
      )}

    </article>
  );
}
