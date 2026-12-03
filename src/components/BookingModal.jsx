import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getFlowDraft, patchFlowDraft, clearFlowDraft } from '../utils/continuity';
import { X, Calendar, CreditCard, Shield, ShieldCheck, Clock, Lock, CheckCircle2, Download, ExternalLink, Users, Sparkles } from 'lucide-react';
import { getTeacherAvatar, handleAvatarError } from '../utils/avatar';
import {
  getUserTimezone,
  getTimezoneAbbr,
  convertZoneTime,
  generateGoogleCalendarUrl,
  downloadIcsCalendarInvite
} from '../utils/timezone';

export default function BookingModal({ 
  isOpen, 
  onClose, 
  teacher, 
  selectedCurrency, 
  walletBalance, 
  onBook, 
  formatCurrency, 
  convertMinor,
  bookedSessions = [],
  preselectedSlots = [],
  // True when the learner being booked for is the account holder
  // themselves ("For Myself"): sibling framing does not apply.
  isSelfLearner = false
}) {
  const [bookingType, setBookingType] = useState('package'); // 'package' | 'single' | 'series'
  const [selectedPackage, setSelectedPackage] = useState('standard'); // 'starter' | 'standard' | 'intensive'
  // Phase 4 — weekly term series: same teacher, learner and time every
  // week for this many lessons (server bounds: 4–16). Wallet-only.
  const [seriesLessons, setSeriesLessons] = useState(10);
  const [recurringDays, setRecurringDays] = useState(['Monday', 'Wednesday', 'Friday']);
  const [selectedSlots, setSelectedSlots] = useState([]);
  const [selectedSubject, setSelectedSubject] = useState('');
  const [selectedCurriculum, setSelectedCurriculum] = useState('');
  const [isSiblingBundle, setIsSiblingBundle] = useState(false);
  const [confirmedBooking, setConfirmedBooking] = useState(null);

  const userTimezone = useMemo(() => getUserTimezone(), []);
  const timezoneAbbr = useMemo(() => getTimezoneAbbr(userTimezone), [userTimezone]);
  // Slot wall-clock times are expressed in the TEACHER's stored
  // timezone (default Africa/Lagos — the platform's original
  // assumption), not hardcoded WAT: a teacher in Nairobi or London
  // publishes availability in their own zone (Emmanuel, 3 Dec 2026).
  // Display conversion only — the booking/timing engine is unchanged.
  const teacherTimezone = teacher?.timezone || 'Africa/Lagos';
  const teacherTzAbbr = useMemo(() => getTimezoneAbbr(teacherTimezone), [teacherTimezone]);

  const [paymentMethod, setPaymentMethod] = useState('bank');
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    if (teacher) {
      setSelectedSubject(teacher.subjects?.[0] || 'Private Lesson');
      setSelectedCurriculum(teacher.curricula?.[0] || 'Standard Curriculum');
      // If wallet does not have enough balance, default to Direct Bank Transfer so checkout is immediately ready
      const requiredRate = Number(teacher.rate) || 400000;
      if ((walletBalance || 0) < requiredRate) {
        setPaymentMethod('bank');
      } else {
        setPaymentMethod('wallet');
      }
    }
  }, [teacher, walletBalance]);

  // Credit Card Gateway States
  const [showCardForm, setShowCardForm] = useState(false);
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [cardName, setCardName] = useState('');
  
  // OTP Verification States
  const [showOtpForm, setShowOtpForm] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [paymentStatusText, setPaymentStatusText] = useState('');

  const activeCurrency = selectedCurrency || localStorage.getItem('eduvista_currency') || 'NGN';
  const safeFormatCurrency = typeof formatCurrency === 'function' ? formatCurrency : ((val, curr = activeCurrency) => {
    const syms = { NGN: '₦', USD: '$', GBP: '£', EUR: '€', CAD: 'CA$', GHS: 'GH₵' };
    const sym = syms[curr] || '₦';
    return `${sym}${(Number(val) || 0).toLocaleString()}`;
  });
  const safeConvertMinor = typeof convertMinor === 'function' ? convertMinor : ((amountMinor) => Math.round(Number(amountMinor || 0) / 100));

  const teacherRateMinor = Number(teacher?.rate) || 400000;
  const baseActiveRateMinor = teacherRateMinor;

  // Apply 10% Sibling bundle discount if selected
  const activeRateMinor = isSiblingBundle
    ? Math.round(baseActiveRateMinor * 0.9)
    : baseActiveRateMinor;

  const convertedRateMinor = safeConvertMinor(activeRateMinor, activeCurrency);
  const formattedRate = safeFormatCurrency(convertedRateMinor, activeCurrency);

  // Generate upcoming slots based on teacher availability mapped to actual calendar dates
  const generateUpcomingSlots = (availability) => {
    const slotsList = [];
    const today = new Date();
    const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const defaultDailySlots = ['9:00 AM', '11:00 AM', '2:00 PM', '4:00 PM', '6:00 PM'];
    
    // Loop over the next 14 days
    for (let i = 1; i <= 14; i++) {
      const futureDate = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
      const weekday = dayNames[futureDate.getDay()];
      const dateString = futureDate.toISOString().split('T')[0];
      const formattedDay = futureDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      
      // Match availability keys case-insensitively
      let times = [];
      const isTomorrow = i === 1;
      if (availability && Object.keys(availability).length > 0) {
        if (isTomorrow && (availability['Tomorrow'] || availability['tomorrow'])) {
          times = availability['Tomorrow'] || availability['tomorrow'] || [];
        } else {
          const matchedKey = Object.keys(availability).find(k => k.toLowerCase() === weekday.toLowerCase());
          if (matchedKey) {
            times = availability[matchedKey] || [];
          }
        }
      }
      
      // Default open slots if none set for this day
      if (!Array.isArray(times) || times.length === 0) {
        times = defaultDailySlots;
      }
      
      times.forEach(time => {
        slotsList.push({
          day: formattedDay,
          time: time,
          dateString: dateString
        });
      });
    }
    return slotsList;
  };

  // Construct availability slots list
  const slots = useMemo(() => {
    if (!teacher) return [];
    
    // Convert teacher weekly availability to actual dates
    const upcoming = generateUpcomingSlots(teacher.availability || {});
    
    // Merge preselected slots to make sure they are included
    const allSlots = [...upcoming];
    if (preselectedSlots && preselectedSlots.length > 0) {
      preselectedSlots.forEach(ps => {
        const exists = allSlots.some(s => s.dateString === ps.dateString && s.time === ps.time);
        if (!exists) {
          allSlots.push({
            day: ps.day,
            time: ps.time,
            dateString: ps.dateString
          });
        }
      });
    }

    // Fallback if none defined
    if (allSlots.length === 0) {
      const today = new Date();
      for (let i = 1; i <= 3; i++) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + i);
        allSlots.push({
          day: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
          time: i === 1 ? "10:00 AM" : "3:30 PM",
          dateString: d.toISOString().split('T')[0]
        });
      }
    }

    // Sort slots by dateString then time
    allSlots.sort((a, b) => {
      const dDiff = a.dateString.localeCompare(b.dateString);
      if (dDiff !== 0) return dDiff;
      return a.time.localeCompare(b.time);
    });

    return allSlots.map((s, idx) => ({ id: idx + 1, ...s }));
  }, [teacher, preselectedSlots]);

  // Synchronize state when the modal opens or preselectedSlots change
  useEffect(() => {
    if (isOpen && slots.length > 0) {
      if (preselectedSlots && preselectedSlots.length > 0) {
        const matchingIds = slots.filter(s =>
          preselectedSlots.some(ps => ps.dateString === s.dateString && ps.time === s.time)
        ).map(s => s.id);
        setSelectedSlots(matchingIds.length > 0 ? matchingIds : [slots[0].id]);
      } else {
        setSelectedSlots(slots.length > 0 ? [slots[0].id] : []);
      }
      setConfirmedBooking(null);
    }
  }, [isOpen, preselectedSlots, slots]);

  // Session continuity: restore the selections from an interrupted
  // booking (utils/continuity.js) once per open, after the sync above
  // has applied its defaults. Slots are matched by (dateString, time)
  // — the modal's slot ids are positional and do not survive a reload.
  const bookingRestoredForRef = useRef(null);
  useEffect(() => {
    if (!isOpen) {
      bookingRestoredForRef.current = null;
      return;
    }
    if (!teacher || slots.length === 0) return;
    const teacherUid = teacher.uid || teacher.id;
    if (!teacherUid || bookingRestoredForRef.current === teacherUid) return;
    bookingRestoredForRef.current = teacherUid;
    const draft = getFlowDraft('booking');
    const sel = draft && draft.teacherUid === teacherUid ? draft.selections : null;
    if (!sel) return;
    if (sel.bookingType === 'package' || sel.bookingType === 'single' || sel.bookingType === 'series') {
      setBookingType(sel.bookingType);
      if (sel.bookingType === 'series') setPaymentMethod('wallet');
    }
    if (Number.isInteger(sel.seriesLessons) && sel.seriesLessons >= 4 && sel.seriesLessons <= 16) setSeriesLessons(sel.seriesLessons);
    if (['starter', 'standard', 'intensive'].includes(sel.selectedPackage)) setSelectedPackage(sel.selectedPackage);
    if (Array.isArray(sel.recurringDays) && sel.recurringDays.length > 0) setRecurringDays(sel.recurringDays);
    if (typeof sel.selectedSubject === 'string' && sel.selectedSubject) setSelectedSubject(sel.selectedSubject);
    if (typeof sel.selectedCurriculum === 'string' && sel.selectedCurriculum) setSelectedCurriculum(sel.selectedCurriculum);
    if (typeof sel.isSiblingBundle === 'boolean') setIsSiblingBundle(sel.isSiblingBundle);
    if (Array.isArray(sel.slots) && sel.slots.length > 0) {
      const ids = slots.filter(s =>
        sel.slots.some(ps => ps && ps.dateString === s.dateString && ps.time === s.time)
      ).map(s => s.id);
      if (ids.length > 0) setSelectedSlots(ids);
    }
  }, [isOpen, teacher, slots]);

  // Session continuity: persist the selections (and ONLY the
  // selections — payment method, card and OTP state are never saved)
  // into the booking draft App owns the identity fields of.
  useEffect(() => {
    if (!isOpen || !teacher || confirmedBooking) return;
    const teacherUid = teacher.uid || teacher.id;
    if (!teacherUid) return;
    patchFlowDraft('booking', {
      selections: {
        bookingType,
        selectedPackage,
        seriesLessons,
        recurringDays,
        selectedSubject,
        selectedCurriculum,
        isSiblingBundle,
        slots: selectedSlots
          .map(id => {
            const s = slots.find(x => x.id === id);
            return s ? { dateString: s.dateString, time: s.time } : null;
          })
          .filter(Boolean),
      },
    });
  }, [isOpen, teacher, confirmedBooking, bookingType, selectedPackage, seriesLessons,
      recurringDays, selectedSlots, selectedSubject, selectedCurriculum,
      isSiblingBundle, slots]);

  // A completed booking ends the draft — there is nothing to resume.
  useEffect(() => {
    if (confirmedBooking) clearFlowDraft('booking');
  }, [confirmedBooking]);

  const packageSessionsCount = selectedPackage === 'starter' ? 8 : (selectedPackage === 'intensive' ? 16 : 12);
  const packageMultiplier = selectedPackage === 'starter' ? 1.0 : (selectedPackage === 'intensive' ? 0.90 : 0.95);

  const numSelected = bookingType === 'package'
    ? packageSessionsCount
    : bookingType === 'series'
      ? seriesLessons
      : (selectedSlots.length > 0 ? selectedSlots.length : 1);

  // A series is priced exactly as the server prices it: the teacher's
  // full hourly rate × the number of lessons. No package multiplier and
  // no sibling discount — the money model has neither.
  const totalRateMinor = bookingType === 'package'
    ? Math.round(activeRateMinor * packageSessionsCount * packageMultiplier)
    : bookingType === 'series'
      ? baseActiveRateMinor * seriesLessons
      : activeRateMinor * (selectedSlots.length > 0 ? selectedSlots.length : 1);

  // The series' occurrence list, expanded client-side for PREVIEW only
  // (the server expands authoritatively from the same pattern): weekly
  // from the selected first lesson, in the teacher's zone wall-clock.
  const seriesPreviewSlots = useMemo(() => {
    if (bookingType !== 'series') return [];
    const first = slots.find(s => s.id === selectedSlots[0]);
    if (!first || !first.dateString) return [];
    const [y, m, d] = first.dateString.split('-').map(Number);
    const out = [];
    for (let i = 0; i < seriesLessons; i++) {
      const date = new Date(y, m - 1, d + i * 7);
      out.push({
        day: date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }),
        dateString: date.toISOString().split('T')[0],
        time: first.time,
      });
    }
    return out;
  }, [bookingType, slots, selectedSlots, seriesLessons]);

  const formattedTotalRate = safeFormatCurrency(safeConvertMinor(totalRateMinor, activeCurrency), activeCurrency);

  // A slot renders unavailable when an ACTIVE booking for this teacher
  // overlaps its 60-minute window (mirrors the server rule in
  // server/lib/security.js). Cancelled / rejected / refunded / expired
  // bookings free their slot; back-to-back hours do not block each other.
  const INACTIVE_BOOKING_STATUSES = ['Cancelled', 'Rejected', 'Refunded', 'Expired'];
  const slotStartMs = (s) => {
    if (!s || !s.time) return null;
    const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i.exec(String(s.time).trim());
    if (!m) return null;
    let hours = Number(m[1]);
    const meridiem = m[3] ? m[3].toUpperCase() : null;
    if (meridiem) hours = (hours % 12) + (meridiem === 'PM' ? 12 : 0);
    else if (hours > 23) return null;
    let dayStart = null;
    if (s.dateString) {
      const dm = /^(\d{4})-(\d{2})-(\d{2})/.exec(s.dateString);
      if (dm) dayStart = Date.UTC(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]));
    }
    if (dayStart === null && s.day) {
      const parsed = Date.parse(s.day);
      if (Number.isFinite(parsed)) {
        const d = new Date(parsed);
        dayStart = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
      }
    }
    if (dayStart === null) return null;
    return dayStart + (hours * 60 + Number(m[2])) * 60000;
  };
  const isSlotBooked = (slot) => {
    const slotStart = slotStartMs(slot);
    return (bookedSessions || []).some(session => {
      if (!(session.teacherId === teacher?.id || session.teacherId === teacher?.uid)) return false;
      if (INACTIVE_BOOKING_STATUSES.includes(session.status)) return false;
      if (!session.slot) return false;
      const bookedStart = slotStartMs(session.slot);
      if (slotStart !== null && bookedStart !== null) {
        const bookedEnd = bookedStart + (Number(session.slot.durationMinutes) > 0 ? Number(session.slot.durationMinutes) : 60) * 60000;
        return slotStart < bookedEnd && bookedStart < slotStart + 60 * 60000;
      }
      // Legacy fallback for unparseable slots: same day + same time string.
      return (session.slot.dateString === slot.dateString || session.slot.day === slot.day || (session.slot.day && slot.dateString && session.slot.day.includes(slot.dateString))) &&
        session.slot.time === slot.time;
    });
  };

  // Format Card Number (adds spaces every 4 digits)
  const handleCardNumberChange = (e) => {
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 16) value = value.slice(0, 16);
    const matches = value.match(/\d{1,4}/g);
    const matchString = matches ? matches.join(' ') : '';
    setCardNumber(matchString);
  };

  // Format Card Expiry (adds slash after 2 digits)
  const handleCardExpiryChange = (e) => {
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 4) value = value.slice(0, 4);
    if (value.length >= 3) {
      value = `${value.slice(0, 2)}/${value.slice(2)}`;
    }
    setCardExpiry(value);
  };

  // Format CVV (max 3 digits)
  const handleCardCvvChange = (e) => {
    let value = e.target.value.replace(/\D/g, '');
    if (value.length > 3) value = value.slice(0, 3);
    setCardCvv(value);
  };

  const resolveSlotsData = (activeSlotList) => {
    let resolved = (activeSlotList || []).map(item => {
      if (typeof item === 'object' && item !== null && item.day && item.time) return item;
      return slots.find(s => s.id === item || s.id === Number(item));
    }).filter(Boolean);

    if (resolved.length === 0 && slots.length > 0) {
      resolved = [slots[0]];
    }
    return resolved;
  };

  const [bookingError, setBookingError] = useState('');
  const handlePay = async () => {
    const activeSlotList = selectedSlots.length > 0 ? selectedSlots : (slots.length > 0 ? [slots[0].id] : []);
    if (activeSlotList.length === 0 && slots.length === 0) { setBookingError('Please select at least one lesson slot.'); return; }
    setBookingError('');
    if (bookingType === 'series') {
      // Weekly term series — wallet only. Only the pattern (first
      // lesson's date + time, lesson count) is sent; the server expands
      // it and creates every lesson atomically, or none at all.
      const firstSlot = resolveSlotsData(activeSlotList)[0];
      if (!firstSlot) { setBookingError('Please select the first lesson of your series.'); return; }
      setIsProcessing(true);
      try {
        const ok = await onBook(totalRateMinor, [firstSlot], 'wallet', {
          subject: selectedSubject,
          curriculum: selectedCurriculum,
          bookingType: 'series',
          recurrence: { startDate: firstSlot.dateString, time: firstSlot.time, lessons: seriesLessons }
        });
        if (ok === false) {
          setBookingError('This series could not be booked. No payment was taken — please check the message above and try again.');
          return;
        }
        setConfirmedBooking({
          slotsData: seriesPreviewSlots.length > 0 ? seriesPreviewSlots : [firstSlot],
          subject: selectedSubject,
          curriculum: selectedCurriculum,
          rateMinor: totalRateMinor,
          bookingType: 'series',
          seriesLessons
        });
        resetStates();
      } catch (err) {
        setBookingError(`Booking failed: ${err.message || 'connection error'}. Nothing was booked or charged.`);
      } finally {
        setIsProcessing(false);
      }
      return;
    }
    if (paymentMethod === 'card') {
      setShowCardForm(true);
    } else {
      // Wallet / bank payment — await the REAL server result. The confirmed
      // screen is shown ONLY when the booking actually succeeded; a failure
      // surfaces here as an error and nothing is marked booked.
      setIsProcessing(true);
      try {
        const slotsData = resolveSlotsData(activeSlotList);
        const ok = await onBook(totalRateMinor, slotsData, paymentMethod, {
          subject: selectedSubject,
          curriculum: selectedCurriculum,
          bookingType,
          selectedPackage,
          packageSessionsCount: bookingType === 'package' ? packageSessionsCount : 1,
          isSiblingBundle
        });
        if (ok === false) {
          setBookingError('This booking could not be completed. No payment was taken — please check the message above and try again.');
          return;
        }
        setConfirmedBooking({
          slotsData,
          subject: selectedSubject,
          curriculum: selectedCurriculum,
          rateMinor: totalRateMinor,
          bookingType,
          selectedPackage,
          packageSessionsCount: bookingType === 'package' ? packageSessionsCount : 1
        });
        resetStates();
      } catch (err) {
        setBookingError(`Booking failed: ${err.message || 'connection error'}. Nothing was booked or charged.`);
      } finally {
        setIsProcessing(false);
      }
    }
  };

  // Simulated Card Payment Gateway Checkout Submit
  const handleCardPaymentSubmit = (e) => {
    e.preventDefault();
    setIsProcessing(true);
    setPaymentStatusText("Contacting Paystack checkout server...");
    
    setTimeout(() => {
      setPaymentStatusText("Authorizing transaction with the bank...");
      setTimeout(() => {
        setPaymentStatusText("Verifying 3D Secure verification protocol...");
        setShowOtpForm(true);
        setIsProcessing(false);
      }, 1200);
    }, 1200);
  };

  // OTP Verification Submit
  const handleOtpVerifySubmit = (e) => {
    e.preventDefault();
    if (!otpCode || otpCode.length < 4) {
      alert("Please enter a valid verification code.");
      return;
    }

    setIsProcessing(true);
    setPaymentStatusText("Validating OTP code...");

    setTimeout(() => {
      setPaymentStatusText("Securing escrow booking deposit...");
      setTimeout(async () => {
        const activeSlotList = selectedSlots.length > 0 ? selectedSlots : (slots.length > 0 ? [slots[0].id] : []);
        const slotsData = resolveSlotsData(activeSlotList);
        const ok = await onBook(totalRateMinor, slotsData, 'card', {
          subject: selectedSubject,
          curriculum: selectedCurriculum,
          bookingType,
          selectedPackage,
          packageSessionsCount: bookingType === 'package' ? packageSessionsCount : 1,
          isSiblingBundle
        });
        setIsProcessing(false);
        if (ok === false) { setShowOtpForm(false); setBookingError('Card booking could not be completed by the server. You have not been charged by this portal — please try again.'); return; }
        setConfirmedBooking({
          slotsData,
          subject: selectedSubject,
          curriculum: selectedCurriculum,
          rateMinor: totalRateMinor,
          bookingType,
          selectedPackage,
          packageSessionsCount: bookingType === 'package' ? packageSessionsCount : 1
        });
        resetStates();
      }, 1000);
    }, 1200);
  };

  const resetStates = () => {
    setShowCardForm(false);
    setShowOtpForm(false);
    setCardNumber('');
    setCardExpiry('');
    setCardCvv('');
    setCardName('');
    setOtpCode('');
    setPaymentStatusText('');
  };

  const isWalletInsufficient = paymentMethod === 'wallet' && walletBalance < totalRateMinor;

  if (!isOpen || !teacher) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-brand-charcoal/60 backdrop-blur-sm" onClick={onClose} />

      {/* Modal Card */}
      <div className="relative bg-brand-cream border border-brand-moss/10 rounded-[2.5rem] w-full max-w-lg p-6 sm:p-8 shadow-2xl z-10 overflow-hidden max-h-[92vh] overflow-y-auto">
        
        {/* Close Button */}
        <button 
          onClick={onClose}
          className="absolute top-6 right-6 p-2 rounded-full hover:bg-brand-moss/10 text-brand-charcoal transition-colors z-20"
        >
          <X className="w-5 h-5" />
        </button>

        {/* SCREEN: Booking Confirmed & 2-Way Calendar Sync */}
        {confirmedBooking ? (
          <div className="space-y-6 text-center animate-fade-up py-4">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto border-4 border-emerald-50">
              <CheckCircle2 className="w-10 h-10" />
            </div>

            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">
                ESCROW SECURED & CONFIRMED
              </span>
              <h3 className="font-heading font-bold text-2xl text-brand-moss">Lesson Successfully Booked!</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1 max-w-sm mx-auto">
                Your lesson with <b className="text-brand-moss">{teacher.name}</b> has been booked and funds locked in escrow protection.
              </p>
            </div>

            {/* Session Summary Card */}
            <div className="bg-white border border-brand-moss/10 rounded-2xl p-5 text-left space-y-3 shadow-sm font-sans text-xs">
              <div className="flex items-center gap-3 pb-3 border-b border-brand-moss/5">
                <img
                  src={getTeacherAvatar(teacher.avatar, teacher.name)}
                  alt={teacher.name}
                  className="w-11 h-11 rounded-full object-cover border border-brand-moss/10"
                  onError={handleAvatarError(teacher.name)}
                />
                <div>
                  <h4 className="font-heading font-bold text-sm text-brand-moss">{teacher.name}</h4>
                  <span className="text-[11px] text-brand-charcoal/60 block">
                    {confirmedBooking.subject} · {confirmedBooking.curriculum}
                  </span>
                </div>
              </div>

              {/* Booked Slots Details */}
              <div className="space-y-2">
                <span className="font-mono text-[9px] uppercase tracking-wider text-brand-charcoal/50 block font-bold">
                  Scheduled Time Slots (Automatically Converted to {timezoneAbbr})
                </span>
                {confirmedBooking.slotsData.map((slot, idx) => {
                  const timeInfo = convertZoneTime(slot.time, slot.dateString, teacherTimezone, userTimezone);
                  return (
                    <div key={idx} className="bg-brand-cream/30 border border-brand-moss/10 rounded-xl p-3 flex justify-between items-center">
                      <div>
                        <span className="font-bold text-brand-moss block">{slot.day}</span>
                        <span className="font-mono text-[10px] text-brand-clay">
                          {timeInfo.localTime} ({timezoneAbbr})
                        </span>
                      </div>
                      {!timeInfo.isSourceZone && (
                        <span className="font-mono text-[9px] text-brand-charcoal/50 bg-white px-2 py-1 rounded">
                          Tutor: {timeInfo.sourceTime} {timeInfo.sourceAbbr}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 2-WAY CALENDAR SYNC ACTIONS */}
            <div className="space-y-3 pt-2">
              <span className="font-mono text-[9px] uppercase tracking-widest text-brand-charcoal/60 block font-bold">
                1-CLICK CALENDAR SYNCHRONIZATION
              </span>
              
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Google Calendar Direct Add */}
                <a
                  href={generateGoogleCalendarUrl({
                    tutorName: teacher.name,
                    subject: confirmedBooking.subject,
                    dateString: confirmedBooking.slotsData[0]?.dateString,
                    timeWatString: confirmedBooking.slotsData[0]?.time,
                    fromTz: teacherTimezone
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="py-3 px-4 rounded-xl bg-white hover:bg-brand-moss/5 border border-brand-moss/20 text-brand-moss font-sans font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all"
                >
                  <Calendar className="w-4 h-4 text-blue-600" />
                  <span>Google Calendar</span>
                </a>

                {/* Download .ics for Apple iCal & Outlook */}
                <button
                  type="button"
                  onClick={() => downloadIcsCalendarInvite({
                    tutorName: teacher.name,
                    subject: confirmedBooking.subject,
                    dateString: confirmedBooking.slotsData[0]?.dateString,
                    timeWatString: confirmedBooking.slotsData[0]?.time,
                    fromTz: teacherTimezone
                  })}
                  className="py-3 px-4 rounded-xl bg-white hover:bg-brand-moss/5 border border-brand-moss/20 text-brand-moss font-sans font-bold text-xs flex items-center justify-center gap-2 shadow-sm transition-all"
                >
                  <Download className="w-4 h-4 text-brand-clay" />
                  <span>Apple / Outlook (.ics)</span>
                </button>
              </div>
            </div>

            {/* Done button */}
            <button
              onClick={onClose}
              className="w-full py-3.5 bg-brand-moss hover:bg-brand-moss/90 text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider shadow-md transition-all mt-4"
            >
              Done & Return to Dashboard
            </button>
          </div>
        ) : showOtpForm ? (
          /* SCREEN: 3D Secure OTP Form Screen */
          <div className="space-y-6 animate-fade-up">
            <div className="text-center">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">
                Verified by 3DS Core
              </span>
              <h3 className="font-heading font-bold text-2xl text-brand-moss">Bank OTP Verification</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1 max-w-xs mx-auto">
                Enter the One-Time Password sent to your registered mobile phone or authenticator app.
              </p>
            </div>

            {paymentStatusText && (
              <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-xl p-3 text-center text-xs font-mono text-brand-moss animate-pulse">
                {paymentStatusText}
              </div>
            )}

            <form onSubmit={handleOtpVerifySubmit} className="space-y-4 font-sans text-xs">
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2 text-center">
                  One-Time Password (OTP)
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 123456"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  className="w-full bg-white border border-brand-moss/20 rounded-xl px-4 py-3 font-mono text-brand-charcoal text-center text-lg tracking-widest focus:outline-none focus:border-brand-clay"
                  disabled={isProcessing}
                />
              </div>

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isProcessing || !otpCode}
                  className="btn-magnetic w-full py-4 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-2"
                >
                  {isProcessing ? 'Verifying...' : 'Submit Verification Code'}
                </button>
              </div>
            </form>
          </div>
        ) : showCardForm ? (
          /* SCREEN: Card Credentials Form Screen */
          <div className="space-y-6">
            <div className="mb-4">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Paystack Integration</span>
              <h3 className="font-heading font-bold text-2xl text-brand-moss">Credit / Debit Card Checkout</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">
                Enter your card credentials below. Payments are held in a secure local timed escrow.
              </p>
            </div>

            {/* Virtual Card Preview */}
            <div className="bg-brand-moss text-brand-cream p-6 rounded-2xl shadow-md space-y-6 relative overflow-hidden">
              <div className="absolute top-0 right-0 w-32 h-32 bg-brand-clay/10 rounded-full blur-xl pointer-events-none" />
              <div className="flex justify-between items-center">
                <span className="font-heading font-bold text-xs uppercase tracking-widest opacity-60">EduVista Secure Card</span>
                <Lock className="w-4 h-4 text-brand-clay" />
              </div>
              <div className="space-y-1">
                <span className="font-mono text-base tracking-widest block min-h-[24px]">
                  {cardNumber || '•••• •••• •••• ••••'}
                </span>
                <div className="flex justify-between text-2xs uppercase tracking-wider opacity-60">
                  <span>Cardholder Name</span>
                  <span>Expires</span>
                </div>
                <div className="flex justify-between font-sans font-bold text-xs">
                  <span className="truncate max-w-[70%]">{cardName || 'YOUR FULL NAME'}</span>
                  <span>{cardExpiry || 'MM/YY'}</span>
                </div>
              </div>
            </div>

            {paymentStatusText && (
              <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-xl p-3.5 text-center text-xs font-mono text-brand-moss animate-pulse">
                {paymentStatusText}
              </div>
            )}

            <form onSubmit={handleCardPaymentSubmit} className="space-y-4 font-sans text-xs">
              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Cardholder Name</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Ngozi Adeleke"
                  value={cardName}
                  onChange={(e) => setCardName(e.target.value.toUpperCase())}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  disabled={isProcessing}
                />
              </div>

              <div>
                <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Card Number</label>
                <input
                  type="text"
                  required
                  placeholder="e.g. 4000 1234 5678 9010"
                  value={cardNumber}
                  onChange={handleCardNumberChange}
                  className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 font-mono text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm"
                  disabled={isProcessing}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">Expiration Date</label>
                  <input
                    type="text"
                    required
                    placeholder="MM/YY"
                    value={cardExpiry}
                    onChange={handleCardExpiryChange}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 font-mono text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm text-center"
                    disabled={isProcessing}
                  />
                </div>
                <div>
                  <label className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2">CVV / Security Code</label>
                  <input
                    type="password"
                    required
                    placeholder="e.g. 123"
                    value={cardCvv}
                    onChange={handleCardCvvChange}
                    className="w-full bg-white border border-brand-moss/10 rounded-xl px-4 py-3 font-mono text-brand-charcoal focus:outline-none focus:border-brand-clay text-sm text-center"
                    disabled={isProcessing}
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowCardForm(false)}
                  className="w-1/3 py-4 rounded-full border border-brand-moss/20 hover:bg-brand-moss/5 text-brand-moss font-bold text-xs uppercase tracking-wider transition-colors"
                  disabled={isProcessing}
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={isProcessing}
                  className="w-2/3 py-4 rounded-full bg-brand-clay hover:bg-brand-clay/90 text-white font-bold text-xs uppercase tracking-wider shadow-lg flex items-center justify-center gap-2"
                >
                  {isProcessing ? 'Authorizing...' : `Pay ${formattedRate}`}
                </button>
              </div>
            </form>
          </div>
        ) : (
          /* SCREEN: Standard Lesson Booking & Method Selection Screen */
          <>
            {/* Header */}
            <div className="mb-5">
              <span className="font-mono text-2xs uppercase tracking-widest text-brand-clay font-bold block mb-1">Secure Check-out</span>
              <h3 className="font-heading font-bold text-2xl text-brand-moss">Book Tutoring with {teacher.name}</h3>
              <p className="font-sans text-xs text-brand-charcoal/70 mt-1">
                Choose a monthly retainer package, a single test class, or a weekly term series. All fees held safely in escrow.
              </p>
            </div>

            {/* Booking Plan Model Switcher (Monthly Retainer vs Single Lesson vs Term Series) */}
            <div className="mb-5 p-1.5 bg-brand-moss/5 border border-brand-moss/10 rounded-2xl grid grid-cols-3 gap-1.5 select-none font-sans">
              <button
                type="button"
                onClick={() => setBookingType('package')}
                className={`min-h-[44px] py-2.5 px-2 rounded-xl font-heading font-bold text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  bookingType === 'package'
                    ? 'bg-brand-moss text-white shadow-sm'
                    : 'text-brand-moss hover:bg-brand-moss/5'
                }`}
              >
                <span>📦 Monthly Retainers</span>
              </button>
              <button
                type="button"
                onClick={() => setBookingType('single')}
                className={`min-h-[44px] py-2.5 px-2 rounded-xl font-heading font-bold text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  bookingType === 'single'
                    ? 'bg-brand-moss text-white shadow-sm'
                    : 'text-brand-moss hover:bg-brand-moss/5'
                }`}
              >
                <span>🗓️ Single Lesson</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setBookingType('series');
                  // Series are wallet-only and priced at the teacher's
                  // full rate — no card flow, no bundle discount.
                  setPaymentMethod('wallet');
                  setIsSiblingBundle(false);
                  setSelectedSlots(prev => prev.slice(0, 1));
                }}
                className={`min-h-[44px] py-2.5 px-2 rounded-xl font-heading font-bold text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                  bookingType === 'series'
                    ? 'bg-brand-moss text-white shadow-sm'
                    : 'text-brand-moss hover:bg-brand-moss/5'
                }`}
              >
                <span>🔁 Term Series</span>
              </button>
            </div>

            {/* Monthly Retainer Packages Cards */}
            {bookingType === 'package' && (
              <div className="mb-5 space-y-2 font-sans">
                <span className="font-heading font-bold text-2xs uppercase tracking-wider text-brand-moss block">
                  Select Your Monthly Tuition Package
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {[
                    { id: 'starter', label: 'Starter Plan', sessions: 8, freq: '2x / week', badge: 'Standard' },
                    { id: 'standard', label: 'Standard Plan', sessions: 12, freq: '3x / week', badge: '⭐ 5% OFF · Popular' },
                    { id: 'intensive', label: 'Intensive Prep', sessions: 16, freq: '4x / week', badge: '🚀 10% OFF' }
                  ].map(pkg => {
                    const isSelected = selectedPackage === pkg.id;
                    const mult = pkg.id === 'starter' ? 1.0 : (pkg.id === 'intensive' ? 0.90 : 0.95);
                    const costMinor = Math.round(activeRateMinor * pkg.sessions * mult);
                    const formattedPkgCost = safeFormatCurrency(safeConvertMinor(costMinor, activeCurrency), activeCurrency);

                    return (
                      <div
                        key={pkg.id}
                        onClick={() => setSelectedPackage(pkg.id)}
                        className={`p-3.5 rounded-2xl border-2 transition-all cursor-pointer text-center relative ${
                          isSelected
                            ? 'border-brand-clay bg-brand-clay/5 shadow-xs ring-1 ring-brand-clay/30'
                            : 'border-brand-moss/10 bg-white hover:border-brand-moss/30'
                        }`}
                      >
                        <span className="font-heading font-bold text-xs text-brand-moss block">{pkg.label}</span>
                        <span className="font-mono text-[10px] text-brand-clay font-bold block mt-0.5">{pkg.freq}</span>
                        <span className="font-mono text-[9px] text-brand-charcoal/50 block mb-1.5">{pkg.sessions} classes/mo</span>
                        <div className="pt-1.5 border-t border-brand-moss/5">
                          <span className="font-heading font-extrabold text-xs text-brand-moss block">{formattedPkgCost}</span>
                          <span className="font-mono text-[8px] text-emerald-700 block font-bold">{pkg.badge}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Lesson Info */}
            <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-2xl p-4 mb-5 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full overflow-hidden bg-brand-moss/10">
                  <img 
                    src={getTeacherAvatar(teacher.avatar, teacher.name)} 
                    alt={teacher.name || 'Tutor'} 
                    className="w-full h-full object-cover" 
                    onError={handleAvatarError(teacher.name)}
                  />
                </div>
                <div>
                  <span className="font-heading font-bold text-sm text-brand-moss">
                    {bookingType === 'package' ? `${packageSessionsCount} Classes · ${selectedPackage.toUpperCase()} Monthly Retainer` : bookingType === 'series' ? `${seriesLessons} Weekly Lessons · Term Series` : `${selectedSubject || '1-on-1'} Single Session`}
                  </span>
                  <span className="font-sans text-xs text-brand-charcoal/60 block">
                    {bookingType === 'package' ? 'Full Monthly Escrow Protection' : bookingType === 'series' ? `Same time every week · 60 minutes each · ${teacherTzAbbr}` : `60 minutes · ${selectedCurriculum || 'WAEC/Cambridge'}`}
                  </span>
                </div>
              </div>
              <div className="text-right">
                <span className="font-heading font-bold text-base text-brand-moss block">{formattedTotalRate}</span>
                <span className="font-mono text-[9px] uppercase tracking-widest text-emerald-700 block font-bold">100% Escrow Protected</span>
              </div>
            </div>

            {/* Sibling Bundle Discount Toggle — child bookings only;
                hidden when the learner is the account holder, and in
                series mode (a series is priced at the teacher's full
                rate × lessons — the money model has no bundle rate). */}
            {!isSelfLearner && (
            bookingType !== 'series' ? (
            <div className="mb-5 bg-amber-50/70 border border-amber-200/80 rounded-2xl p-3.5 flex items-center justify-between cursor-pointer select-none">
              <label className="flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isSiblingBundle}
                  onChange={(e) => setIsSiblingBundle(e.target.checked)}
                  className="rounded text-brand-clay focus:ring-brand-clay w-4 h-4 border-amber-300"
                />
                <div>
                  <span className="font-heading font-bold text-xs text-amber-900 block flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" /> Family Sibling Package (10% Discount)
                  </span>
                  <span className="font-sans text-[10px] text-amber-800/80 block">
                    Booking concurrent classes for 2 or more siblings? Apply 10% bundle savings.
                  </span>
                </div>
              </label>
              {isSiblingBundle && (
                <span className="font-mono text-[9px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full shrink-0">
                  10% OFF
                </span>
              )}
            </div>
            ) : null
            )}

            {/* Custom Lesson & Class Type selectors */}
            <div className="mb-5 bg-white border border-brand-moss/10 rounded-2xl p-4 space-y-3 shadow-sm">
              <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block">
                🏷️ Select Lesson & Class Type
              </span>
              <div className="grid grid-cols-2 gap-4 font-sans">
                <div>
                  <label className="font-sans font-bold text-[9px] uppercase tracking-wider text-brand-charcoal/60 block mb-1">Subject / Lesson</label>
                  <select
                    value={selectedSubject}
                    onChange={(e) => setSelectedSubject(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-3 py-2 text-xs font-sans text-brand-charcoal focus:outline-none focus:border-brand-clay"
                  >
                    {teacher.subjects && teacher.subjects.map(sub => (
                      <option key={sub} value={sub}>{sub}</option>
                    ))}
                    {(!teacher.subjects || teacher.subjects.length === 0) && (
                      <option value="Private Lesson">Private Lesson</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="font-sans font-bold text-[9px] uppercase tracking-wider text-brand-charcoal/60 block mb-1">Class Type / Curriculum</label>
                  <select
                    value={selectedCurriculum}
                    onChange={(e) => setSelectedCurriculum(e.target.value)}
                    className="w-full bg-brand-cream/30 border border-brand-moss/10 rounded-xl px-3 py-2 text-xs font-sans text-brand-charcoal focus:outline-none focus:border-brand-clay"
                  >
                    {teacher.curricula && teacher.curricula.map(curr => (
                      <option key={curr} value={curr}>{curr}</option>
                    ))}
                    {(!teacher.curricula || teacher.curricula.length === 0) && (
                      <option value="Standard Curriculum">Standard Curriculum</option>
                    )}
                  </select>
                </div>
              </div>
            </div>

            {/* Select Slots with Automatic Timezone Localization */}
            <div className="mb-6">
              <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-brand-clay" /> 
                  {bookingType === 'package' ? '1. Select First Class Date & Start Slot' : bookingType === 'series' ? '1. Select the First Lesson — the Series Repeats Weekly' : '1. Select Availability Slot'}
                </span>
                <span className="font-mono text-[9px] bg-brand-moss/10 px-2 py-0.5 rounded-full text-brand-moss font-bold">
                  🌍 {timezoneAbbr}
                </span>
              </span>

              {/* Timezone conversion info ribbon */}
              <div className="bg-brand-cream/40 border border-brand-moss/10 rounded-xl px-3 py-1.5 mb-2.5 flex items-center justify-between text-[10px] font-mono text-brand-charcoal/70">
                <span>Your Time: <b>{userTimezone} ({timezoneAbbr})</b></span>
                <span className="text-brand-charcoal/50 text-[9px]">Tutor: {teacherTimezone.replace(/_/g, ' ')} ({teacherTzAbbr})</span>
              </div>

              <div className="grid grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1">
                {slots.map(slot => {
                  const isSelected = selectedSlots.includes(slot.id);
                  const booked = isSlotBooked(slot);
                  const timeInfo = convertZoneTime(slot.time, slot.dateString, teacherTimezone, userTimezone);

                  return (
                    <button
                      key={slot.id}
                      disabled={booked}
                      onClick={() => {
                        if (bookingType === 'series') {
                          // A series has exactly one anchor: the first
                          // lesson. Every later lesson is +7 days.
                          setSelectedSlots([slot.id]);
                          return;
                        }
                        setSelectedSlots(prev =>
                          prev.includes(slot.id)
                            ? prev.filter(id => id !== slot.id)
                            : [...prev, slot.id]
                        );
                      }}
                      className={`min-h-[52px] py-3 px-3.5 rounded-xl border text-left font-sans transition-all duration-300 ${
                        booked
                          ? 'border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed opacity-50'
                          : isSelected
                            ? 'border-brand-clay bg-brand-clay/5 text-brand-charcoal ring-2 ring-brand-clay/30'
                            : 'border-brand-moss/10 bg-white hover:border-brand-moss/40 text-brand-charcoal/80'
                      }`}
                    >
                      <span className="text-xs font-bold block flex justify-between items-center font-heading">
                        <span className="truncate">{slot.day}</span>
                        {booked && <span className="text-[8px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded font-mono uppercase font-bold shrink-0">Booked</span>}
                      </span>
                      
                      {/* Local Time + Tutor's own-zone time */}
                      <span className="text-[10px] text-brand-charcoal/80 mt-1 block flex items-center gap-1 font-mono">
                        <Clock className="w-3 h-3 text-brand-clay shrink-0" />
                        <b className="text-brand-moss">{timeInfo.localTime}</b>
                        {!timeInfo.isSourceZone && (
                          <span className="text-brand-charcoal/50 text-[8px]">({timeInfo.sourceTime} {timeInfo.sourceAbbr})</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Phase 4 — Term Series configuration: lesson count +
                the full occurrence preview, so the parent sees every
                date (and the exact total) before any escrow is locked. */}
            {bookingType === 'series' && (
              <div className="mb-6 bg-white border border-brand-moss/10 rounded-2xl p-4 shadow-sm font-sans">
                <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3">
                  🔁 Your Weekly Series
                </span>
                <div className="flex items-center justify-between gap-3 mb-3">
                  <span className="text-xs text-brand-charcoal/70">
                    Number of weekly lessons<br />
                    <span className="text-[10px] text-brand-charcoal/50">A school term runs about 10–14 weeks (min 4, max 16).</span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-label="Fewer lessons"
                      disabled={seriesLessons <= 4}
                      onClick={() => setSeriesLessons(n => Math.max(4, n - 1))}
                      className="w-11 h-11 rounded-full border border-brand-moss/20 text-brand-moss font-bold text-lg flex items-center justify-center disabled:opacity-30 cursor-pointer"
                    >−</button>
                    <span className="font-heading font-extrabold text-lg text-brand-moss w-8 text-center">{seriesLessons}</span>
                    <button
                      type="button"
                      aria-label="More lessons"
                      disabled={seriesLessons >= 16}
                      onClick={() => setSeriesLessons(n => Math.min(16, n + 1))}
                      className="w-11 h-11 rounded-full border border-brand-moss/20 text-brand-moss font-bold text-lg flex items-center justify-center disabled:opacity-30 cursor-pointer"
                    >+</button>
                  </div>
                </div>
                {seriesPreviewSlots.length > 0 ? (
                  <>
                    <div className="max-h-44 overflow-y-auto pr-1 space-y-1.5">
                      {seriesPreviewSlots.map((s, idx) => {
                        const timeInfo = convertZoneTime(s.time, s.dateString, teacherTimezone, userTimezone);
                        return (
                          <div key={s.dateString} className="flex items-center justify-between bg-brand-cream/40 border border-brand-moss/10 rounded-lg px-3 py-2">
                            <span className="font-mono text-[10px] font-bold text-brand-clay">Lesson {idx + 1}</span>
                            <span className="text-[11px] font-bold text-brand-moss">{s.day}</span>
                            <span className="font-mono text-[10px] text-brand-charcoal/70">{timeInfo.localTime} ({timezoneAbbr})</span>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-[10px] text-brand-charcoal/60 mt-2.5 leading-relaxed">
                      Every lesson is booked individually and held in its own escrow — if the tutor declines one week, only that lesson is refunded. The full series total is secured from your wallet up front.
                    </p>
                  </>
                ) : (
                  <p className="text-[11px] text-brand-charcoal/60">Select the first lesson above and every weekly date will be listed here.</p>
                )}
              </div>
            )}

            {/* 100% Tutor Fit & Peace-of-Mind Guarantee Banner */}
            <div className="bg-emerald-50/90 border border-emerald-300 rounded-2xl p-4 mb-5 space-y-2 text-[11px] font-sans text-emerald-950 shadow-xs">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                <span className="font-heading font-bold text-xs uppercase tracking-wider text-emerald-900">
                  EduVista 100% Tutor Fit & Free Replacement Guarantee
                </span>
              </div>
              <ul className="space-y-1.5 text-2xs text-emerald-900/90 pl-1 list-disc list-inside">
                <li><b>1st Lesson Fit Guarantee:</b> If your child and tutor don't click during the first lesson, we will re-assign another vetted educator and credit your wallet for a free replacement lesson.</li>
                <li><b>100% Escrow Protection:</b> Lesson fees are securely locked in platform escrow and released to the tutor only after verified session completion.</li>
                <li><b>Vetted & Audited Security:</b> NIN identity checked, university degrees audited, and 2 professional guarantors on file for child safety.</li>
              </ul>
            </div>

            {/* Payment Processor */}
            <div className="mb-6">
              <span className="font-heading font-bold text-xs uppercase tracking-wider text-brand-moss block mb-3 flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5 text-brand-clay" /> 2. Choose Payment Method
              </span>
              <div className="space-y-2">
                {bookingType === 'series' && (
                  <p className="text-[11px] text-brand-charcoal/70 bg-brand-moss/5 border border-brand-moss/10 rounded-xl px-3 py-2.5 leading-relaxed">
                    Term series are paid from your EduVista wallet: the full series total is held in escrow up front, and each lesson is released to the tutor only after it takes place.
                  </p>
                )}
                {/* Direct Bank Transfer Option (Flutterwave MFB) */}
                {bookingType !== 'series' && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('bank')}
                  className={`w-full py-3 px-4 rounded-xl border text-left font-sans transition-all duration-300 flex items-center justify-between ${
                    paymentMethod === 'bank'
                      ? 'border-brand-moss bg-brand-moss/5 ring-1 ring-brand-moss'
                      : 'border-brand-moss/10 bg-white hover:border-brand-moss/30'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block text-brand-charcoal flex items-center gap-1.5">
                      🏦 Direct Bank Transfer
                      <span className="bg-emerald-100 text-emerald-800 border border-emerald-200 font-mono text-[8px] font-bold py-0.5 px-1.5 rounded">Fast Escrow</span>
                    </span>
                    <span className="text-[10px] text-brand-charcoal/60 mt-0.5 block">
                      Transfer directly to Flutterwave MFB · Morichcare Educational Services
                    </span>
                  </div>
                </button>
                )}

                {bookingType !== 'series' && paymentMethod === 'bank' && (
                  <div className="bg-brand-moss/5 border border-brand-moss/15 rounded-xl p-3.5 space-y-2 animate-fade-in font-sans text-xs">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-brand-clay font-bold block">
                      Official EduVista Payment Account
                    </span>
                    <div className="bg-white border border-brand-moss/10 p-2.5 rounded-lg space-y-1 font-mono text-[10px]">
                      <div className="flex justify-between items-center">
                        <span className="text-brand-charcoal/50">BANK NAME:</span>
                        <span className="font-bold text-brand-moss">Flutterwave MFB</span>
                      </div>
                      <div className="flex justify-between items-center">
                        <span className="text-brand-charcoal/50">ACCOUNT NAME:</span>
                        <span className="font-bold text-brand-moss">Morichcare Educational Services</span>
                      </div>
                      <div className="flex justify-between items-center pt-1 border-t border-brand-moss/5">
                        <span className="text-brand-charcoal/50">ACCOUNT NUMBER:</span>
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-brand-clay text-xs tracking-wider">9811117173</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigator.clipboard?.writeText('9811117173');
                              setCopiedAccount(true);
                              setTimeout(() => setCopiedAccount(false), 2500);
                            }}
                            className={`px-2 py-0.5 text-[8px] rounded font-bold transition-colors ${
                              copiedAccount 
                                ? 'bg-emerald-600 text-white' 
                                : 'bg-brand-clay/10 text-brand-clay hover:bg-brand-clay hover:text-white'
                            }`}
                          >
                            {copiedAccount ? 'Copied ✓' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    </div>
                    <p className="text-[10px] text-brand-charcoal/60 italic">
                      After transfer, click below to confirm your booking. Your educator will be notified immediately.
                    </p>
                  </div>
                )}

                {/* Credit Card Option (Paystack simulation) — not offered
                    for series in v1 (wallet-only, see report). */}
                {bookingType !== 'series' && (
                <button
                  type="button"
                  onClick={() => setPaymentMethod('card')}
                  className={`w-full py-3 px-4 rounded-xl border text-left font-sans transition-all duration-300 flex items-center justify-between ${
                    paymentMethod === 'card'
                      ? 'border-brand-moss bg-brand-moss/5 ring-1 ring-brand-moss'
                      : 'border-brand-moss/10 bg-white hover:border-brand-moss/30'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block text-brand-charcoal">
                      💳 Credit / Debit Card (Instant Gateway)
                    </span>
                    <span className="text-[10px] text-brand-charcoal/60 mt-0.5 block">
                      Local Nigerian & International Cards, Apple Pay, Mobile Money
                    </span>
                  </div>
                </button>
                )}

                {/* Wallet Payment Option */}
                <button
                  type="button"
                  onClick={() => setPaymentMethod('wallet')}
                  className={`w-full py-3 px-4 rounded-xl border text-left font-sans transition-all duration-300 flex items-center justify-between ${
                    paymentMethod === 'wallet'
                      ? 'border-brand-moss bg-brand-moss/5 ring-1 ring-brand-moss'
                      : 'border-brand-moss/10 bg-white hover:border-brand-moss/30'
                  }`}
                >
                  <div>
                    <span className="text-xs font-bold block text-brand-charcoal">EduVista Balance Wallet</span>
                    <span className="text-[10px] text-brand-charcoal/60 mt-0.5 block">
                      Available: {safeFormatCurrency(safeConvertMinor(walletBalance, activeCurrency), activeCurrency)}
                    </span>
                  </div>
                  {isWalletInsufficient && (
                    <span className="font-mono text-[9px] uppercase tracking-wider text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full font-bold">
                      Low Balance
                    </span>
                  )}
                </button>
                {paymentMethod === 'wallet' && isWalletInsufficient && (
                  <div className="text-[11px] text-amber-800 mt-1.5 px-3 py-2 font-sans flex justify-between items-center bg-amber-50/70 border border-amber-200 rounded-xl">
                    {bookingType === 'series' ? (
                      <span>Wallet balance insufficient for the full series. Top up your wallet, or choose fewer lessons — no lessons are booked until the whole series is covered.</span>
                    ) : (
                      <>
                        <span>Wallet balance insufficient for this booking.</span>
                        <button
                          type="button"
                          onClick={() => setPaymentMethod('bank')}
                          className="font-heading font-extrabold text-[10px] uppercase tracking-wider text-brand-clay hover:underline cursor-pointer"
                        >
                          Use Bank Transfer Instead →
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>

            {bookingError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] font-sans text-red-800">{bookingError}</div>
            )}
            {/* Footer actions */}
            <div className="space-y-3">
              <button
                onClick={handlePay}
                disabled={((selectedSlots.length === 0 && bookingType !== 'package') || isWalletInsufficient || isProcessing)}
                className={`btn-magnetic w-full py-3.5 min-h-[48px] rounded-full font-sans font-bold text-xs uppercase tracking-wider text-white shadow-lg transition-all cursor-pointer ${
                  ((selectedSlots.length === 0 && bookingType !== 'package') || isWalletInsufficient)
                    ? 'bg-brand-moss/40 cursor-not-allowed shadow-none'
                    : 'bg-brand-clay hover:bg-brand-clay/90 shadow-brand-clay/20'
                }`}
              >
                {isProcessing
                  ? "Securing Escrow..."
                  : bookingType === 'series'
                    ? selectedSlots.length > 0
                      ? `Pay ${formattedTotalRate} & Lock Escrow for ${seriesLessons} Lessons`
                      : "Select the First Lesson"
                    : (selectedSlots.length > 0 || bookingType === 'package')
                      ? paymentMethod === 'card'
                        ? `Pay ${formattedTotalRate} with Card`
                        : paymentMethod === 'bank'
                        ? `I Have Transferred ${formattedTotalRate} · Confirm`
                        : `Pay ${formattedTotalRate} & Lock Escrow`
                      : "Select a Start Slot"
                }
              </button>
              
              <div className="flex items-center justify-center gap-1.5 text-[10px] text-brand-charcoal/50">
                <Shield className="w-3.5 h-3.5 text-brand-moss/40" />
                <span>Escrow lock: funds released automatically post-lesson validation.</span>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
