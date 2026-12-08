import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { X, Users, Calendar, Clock, CheckCircle2, Shield } from 'lucide-react';
import { getTeacherAvatar, handleAvatarError } from '../utils/avatar';
import { TeacherGradeBadge } from './TeacherGradeBadge';
import { levelLabel, GRADE_LEVEL_GROUPS } from '../utils/gradeLevels';
import { ALL_SUBJECTS } from '../utils/subjectCatalogue';
import { BUNDLE_TIERS, discountedSessionCost } from '../utils/bundlePackages';

// ── Group Lessons (8 Dec 2026) ────────────────────────────────────────────
// Teacher-opened classes that parents book seats in. Prices are the
// class's published ₦ price per seat and are charged in ₦ — the card
// and the booking modal both show the exact ₦ figure the wallet is
// charged, computed with the same shared bundle table the server uses.

const API_BASE = '/api';

const authHeaders = () => {
  const token = localStorage.getItem('eduvista_token');
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
};

export const formatNgnMinor = (minor) => {
  const n = Number(minor || 0) / 100;
  return `₦${n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
};

const slotLabel = (gc) => gc?.slot ? `${gc.slot.day} · ${gc.slot.time}` : '';

export function GroupClassCard({ gc, onBook }) {
  const teacher = gc.teacher || { name: gc.teacherName || 'Tutor', uid: gc.teacherId };
  return (
    <div className="bg-white border border-black/10 rounded-3xl overflow-hidden shadow-sm flex flex-col">
      <div className="relative aspect-[6/5] bg-concept-mist/40 overflow-hidden">
        <img
          src={getTeacherAvatar(teacher.avatar, teacher.name)}
          alt={teacher.name || 'Tutor'}
          className="w-full h-full object-cover object-top"
          onError={handleAvatarError(teacher.name)}
        />
        <span className="absolute top-3 left-3 inline-flex items-center gap-1.5 bg-concept-deep text-white font-sans font-bold text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full">
          <Users className="w-3 h-3" /> Group Lesson
        </span>
        {gc.status === 'confirmed' && (
          <span className="absolute top-3 right-3 bg-emerald-600 text-white font-sans font-bold text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full">
            Confirmed
          </span>
        )}
      </div>
      <div className="p-5 flex flex-col gap-2.5 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-heading font-bold text-base text-concept-ink leading-snug">{teacher.name}</h3>
          {gc.teacher && <TeacherGradeBadge teacher={gc.teacher} showWhy={false} size="sm" />}
        </div>
        <p className="font-sans text-xs text-concept-ink/70">
          <b className="text-concept-ink">{gc.subject}</b> · {levelLabel(gc.level)}
        </p>
        {gc.description && (
          <p className="font-sans text-xs text-concept-ink/60 leading-relaxed line-clamp-2">{gc.description}</p>
        )}
        <div className="font-sans text-xs text-concept-ink/70 space-y-1 mt-auto">
          <p className="flex items-center gap-1.5"><Calendar className="w-3.5 h-3.5 text-concept-green" /> {slotLabel(gc)}</p>
          <p className="flex items-center gap-1.5"><Users className="w-3.5 h-3.5 text-concept-green" /> {gc.seatsLeft} of {gc.maxSeats} seats left</p>
        </div>
        <div className="flex items-center justify-between pt-3 border-t border-black/5 mt-1">
          <div>
            <span className="font-heading font-extrabold text-base text-concept-ink block">{formatNgnMinor(gc.pricePerSeat)}</span>
            <span className="font-mono text-[9px] uppercase tracking-widest text-concept-ink/50 font-bold">per seat · 60 minutes</span>
          </div>
          <button
            type="button"
            onClick={() => onBook && onBook(gc)}
            className="min-h-[44px] px-5 rounded-full bg-concept-green hover:bg-concept-deep text-white font-sans font-bold text-xs uppercase tracking-wider transition-all cursor-pointer"
          >
            Book a Seat
          </button>
        </div>
      </div>
    </div>
  );
}

// Directory / profile section: fetches the bookable group lessons
// (optionally one teacher's) and renders the card grid with a subject
// filter built from what is actually on offer.
export function GroupClassesSection({ onBookGroupClass, teacherId = null, heading = 'Group Lessons', subheading = 'Small classes opened by tutors — book a seat for your child. Each seat is held in its own escrow, just like a one-to-one lesson.' }) {
  const [classes, setClasses] = useState(null);
  const [subjectFilter, setSubjectFilter] = useState('All');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const qs = teacherId ? `?teacherId=${encodeURIComponent(teacherId)}` : '';
        const res = await fetch(`${API_BASE}/group-classes${qs}`);
        const data = res.ok ? await res.json() : { classes: [] };
        if (!cancelled) setClasses(Array.isArray(data.classes) ? data.classes : []);
      } catch {
        if (!cancelled) setClasses([]);
      }
    })();
    return () => { cancelled = true; };
  }, [teacherId]);

  const subjects = useMemo(() => {
    if (!classes) return [];
    return [...new Set(classes.map(c => c.subject))].sort();
  }, [classes]);

  const visible = useMemo(() => {
    if (!classes) return [];
    return subjectFilter === 'All' ? classes : classes.filter(c => c.subject === subjectFilter);
  }, [classes, subjectFilter]);

  if (classes === null) return null;
  if (classes.length === 0) {
    if (teacherId) return null; // A profile with no open classes shows nothing.
    return (
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
        <h2 className="font-heading font-bold text-2xl text-concept-ink mb-2">{heading}</h2>
        <p className="font-sans text-sm text-concept-ink/60 bg-concept-mist/40 border border-black/10 rounded-2xl px-4 py-4">
          No group lessons are open for booking right now. When a tutor opens a class, it will appear here.
        </p>
      </section>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <h2 className="font-heading font-bold text-2xl text-concept-ink">{heading}</h2>
      <p className="font-sans text-sm text-concept-ink/60 mt-1 mb-5 max-w-2xl">{subheading}</p>
      {subjects.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-6">
          {['All', ...subjects].map(s => (
            <button
              key={s}
              type="button"
              onClick={() => setSubjectFilter(s)}
              className={`min-h-[40px] px-4 rounded-full font-sans font-bold text-xs border transition-all cursor-pointer ${
                subjectFilter === s
                  ? 'bg-concept-deep text-white border-concept-deep'
                  : 'bg-white text-concept-ink border-black/15 hover:border-black/40'
              }`}
            >
              {s}
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {visible.map(gc => (
          <GroupClassCard key={gc.id} gc={gc} onBook={onBookGroupClass} />
        ))}
      </div>
      {visible.length === 0 && (
        <p className="font-sans text-sm text-concept-ink/60">No group lessons in {subjectFilter} right now.</p>
      )}
    </section>
  );
}

// The seat-booking modal: the same three shapes as one-to-one booking —
// a single lesson, the term series (every remaining lesson of the
// run), or a monthly bundle (the tier's count of consecutive lessons
// at the tier price). Totals mirror the server exactly.
export function GroupBookingModal({ gc, currentUser, students = [], defaultStudent = null, walletBalance = 0, onClose, onBooked }) {
  const [runClasses, setRunClasses] = useState(null);
  const [shape, setShape] = useState('single'); // 'single' | 'series' | 'bundle'
  const [tierId, setTierId] = useState('standard');
  const [startId, setStartId] = useState(gc ? gc.id : null);
  const [studentKey, setStudentKey] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(null);

  useEffect(() => {
    if (!gc) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/group-classes/run/${encodeURIComponent(gc.groupRunId || gc.id)}`);
        const data = res.ok ? await res.json() : { classes: [gc] };
        if (!cancelled) setRunClasses(Array.isArray(data.classes) && data.classes.length > 0 ? data.classes : [gc]);
      } catch {
        if (!cancelled) setRunClasses([gc]);
      }
    })();
    return () => { cancelled = true; };
  }, [gc]);

  useEffect(() => {
    if (!students || students.length === 0) return;
    const def = defaultStudent || students[0];
    const keyOf = (st) => String(st.uid || st.id || '');
    if (def && students.some(st => keyOf(st) === keyOf(def))) {
      setStudentKey(keyOf(def));
    } else {
      setStudentKey(keyOf(students[0]));
    }
  }, [students, defaultStudent]);

  const upcoming = useMemo(() => {
    if (!runClasses) return [];
    // The run view from the server already contains only upcoming,
    // bookable occurrences — the client just filters what it shows.
    return runClasses.filter(c => (c.status === 'open' || c.status === 'confirmed') && c.seatsLeft > 0);
  }, [runClasses]);

  const startIndex = useMemo(() => {
    const idx = upcoming.findIndex(c => c.id === startId);
    return idx === -1 ? 0 : idx;
  }, [upcoming, startId]);

  const tier = BUNDLE_TIERS[tierId];
  const chosen = useMemo(() => {
    if (upcoming.length === 0) return [];
    if (shape === 'single') return [upcoming[startIndex]];
    if (shape === 'series') return upcoming.slice(startIndex);
    return upcoming.slice(startIndex, startIndex + (tier ? tier.sessions : 0));
  }, [upcoming, startIndex, shape, tier]);

  const bundleShort = shape === 'bundle' && tier && chosen.length < tier.sessions;
  const perSeatMinor = shape === 'bundle' && tier
    ? (discountedSessionCost(gc.pricePerSeat, { tier }) ?? gc.pricePerSeat)
    : gc.pricePerSeat;
  const totalMinor = perSeatMinor * chosen.length;
  const insufficient = walletBalance < totalMinor;
  const selectedStudent = (students || []).find(st => String(st.uid || st.id || '') === studentKey) || null;

  if (!gc) return null;
  const teacher = gc.teacher || { name: gc.teacherName || 'Tutor' };

  const handleBook = async () => {
    setError('');
    if (!selectedStudent) { setError('Please choose the learner this seat is for.'); return; }
    if (chosen.length === 0) { setError('No upcoming lessons are available to book in this class.'); return; }
    if (bundleShort) { setError(`This bundle needs ${tier.sessions} upcoming lessons, but only ${chosen.length} remain in the run.`); return; }
    setIsProcessing(true);
    try {
      const studentId = selectedStudent.uid || selectedStudent.id;
      const isSingle = shape === 'single';
      const res = await fetch(isSingle ? `${API_BASE}/group-classes/${gc.id}/book-seat` : `${API_BASE}/group-classes/book-run`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify(isSingle
          ? { studentId, studentName: selectedStudent.name }
          : { runId: gc.groupRunId || gc.id, startOccurrenceId: chosen[0].id, shape, ...(shape === 'bundle' ? { tier: tierId } : {}), studentId, studentName: selectedStudent.name })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'This booking could not be completed. No payment was taken — please try again.');
        return;
      }
      setConfirmed({ seats: data.seats || [], totalMinor });
      if (typeof onBooked === 'function') onBooked(data);
    } catch (err) {
      setError(`Booking failed: ${err.message || 'connection error'}. Nothing was booked or charged.`);
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white border border-black/10 rounded-[2.5rem] w-full max-w-lg p-6 sm:p-8 shadow-2xl z-10 overflow-hidden max-h-[92vh] overflow-y-auto">
        <button onClick={onClose} className="absolute top-6 right-6 p-2 rounded-full hover:bg-concept-green/10 text-concept-ink transition-colors z-20">
          <X className="w-5 h-5" />
        </button>

        {confirmed ? (
          <div className="space-y-6 text-center animate-fade-up py-4">
            <div className="w-16 h-16 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto border-4 border-emerald-50">
              <CheckCircle2 className="w-10 h-10" />
            </div>
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Escrow Secured & Confirmed</span>
              <h3 className="font-heading font-bold text-2xl text-concept-ink">Seat Booked!</h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-1 max-w-sm mx-auto">
                {confirmed.seats.length} seat{confirmed.seats.length === 1 ? '' : 's'} in <b className="text-concept-ink">{gc.subject}</b> with {teacher.name} — {formatNgnMinor(confirmed.totalMinor)} locked in escrow. Each lesson is released only after you sign it off.
              </p>
            </div>
            <div className="bg-white border border-black/10 rounded-2xl p-5 text-left space-y-2 shadow-sm font-sans text-xs">
              {confirmed.seats.map(seat => (
                <div key={seat.id} className="flex justify-between items-center bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2">
                  <span className="font-bold text-concept-ink">{seat.slot?.day}</span>
                  <span className="font-mono text-[10px] text-concept-green">{seat.slot?.time}</span>
                </div>
              ))}
            </div>
            <button onClick={onClose} className="w-full py-3.5 bg-concept-deep hover:bg-concept-green text-white rounded-full font-sans font-bold text-xs uppercase tracking-wider shadow-md transition-all mt-2">
              Done & Return
            </button>
          </div>
        ) : (
          <>
            <div className="mb-5">
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">Group Lesson · Secure Check-out</span>
              <h3 className="font-heading font-bold text-2xl text-concept-ink">{gc.subject} with {teacher.name}</h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-1">
                {levelLabel(gc.level)} · {formatNgnMinor(gc.pricePerSeat)} per seat · 60 minutes each. All fees held safely in escrow.
              </p>
            </div>

            {/* Shape switcher — the same three shapes as one-to-one booking */}
            <div className="mb-5 p-1.5 bg-concept-green/5 border border-black/10 rounded-2xl grid grid-cols-3 gap-1.5 select-none font-sans">
              {[
                { id: 'single', label: 'Single Lesson' },
                { id: 'series', label: 'Term Series' },
                { id: 'bundle', label: 'Monthly Bundle' }
              ].map(s => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setShape(s.id)}
                  className={`min-h-[44px] py-2.5 px-2 rounded-full font-heading font-bold text-[11px] sm:text-xs uppercase tracking-wider transition-all cursor-pointer ${
                    shape === s.id ? 'bg-concept-deep text-white shadow-sm' : 'text-concept-ink hover:bg-concept-green/5'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>

            {shape === 'bundle' && (
              <div className="mb-5 grid grid-cols-3 gap-2.5 font-sans">
                {Object.values(BUNDLE_TIERS).map(t => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTierId(t.id)}
                    className={`p-3 rounded-2xl border-2 text-center transition-all cursor-pointer ${
                      tierId === t.id ? 'border-concept-green bg-concept-green/5 ring-1 ring-concept-green/30' : 'border-black/10 bg-white hover:border-black/30'
                    }`}
                  >
                    <span className="font-heading font-bold text-xs text-concept-ink block">{t.label}</span>
                    <span className="font-mono text-[9px] text-concept-ink/50 block">{t.sessions} lessons</span>
                    <span className="font-mono text-[9px] text-emerald-700 font-bold block">{t.multiplier === 1 ? 'Standard rate' : `${Math.round((1 - t.multiplier) * 100)}% OFF`}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="space-y-4 font-sans">
              <div>
                <label className="font-sans font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1.5">Learner</label>
                {students && students.length > 0 ? (
                  <select value={studentKey} onChange={(e) => setStudentKey(e.target.value)} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink focus:outline-none focus:border-concept-green">
                    {students.map(st => (
                      <option key={String(st.uid || st.id)} value={String(st.uid || st.id)}>{st.name}</option>
                    ))}
                  </select>
                ) : (
                  <p className="text-xs text-concept-ink/70 bg-amber-50/70 border border-amber-200 rounded-xl px-3 py-2.5">
                    Add a learner on your dashboard first — a group seat is booked for a named learner.
                  </p>
                )}
              </div>

              <div>
                <label className="font-sans font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1.5">
                  {shape === 'single' ? 'Lesson' : 'First lesson — the booking runs from here'}
                </label>
                <select value={upcoming[startIndex]?.id || ''} onChange={(e) => setStartId(e.target.value)} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink focus:outline-none focus:border-concept-green">
                  {upcoming.map(c => (
                    <option key={c.id} value={c.id}>{c.slot.day} · {c.slot.time} ({c.seatsLeft} seats left)</option>
                  ))}
                </select>
              </div>

              {chosen.length > 0 && (
                <div className="bg-concept-green/5 border border-black/10 rounded-2xl p-4">
                  <div className="max-h-40 overflow-y-auto pr-1 space-y-1.5 mb-3">
                    {chosen.map((c, idx) => (
                      <div key={c.id} className="flex items-center justify-between bg-white border border-black/10 rounded-lg px-3 py-2">
                        <span className="font-mono text-[10px] font-bold text-concept-green">Lesson {idx + 1}</span>
                        <span className="text-[11px] font-bold text-concept-ink">{c.slot.day}</span>
                        <span className="font-mono text-[10px] text-concept-ink/70">{c.slot.time}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-concept-ink/70">{chosen.length} seat{chosen.length === 1 ? '' : 's'} × {formatNgnMinor(perSeatMinor)}</span>
                    <span className="font-heading font-extrabold text-base text-concept-ink">{formatNgnMinor(totalMinor)}</span>
                  </div>
                  <p className="text-[10px] text-concept-ink/60 mt-2 leading-relaxed">
                    Every lesson is held in its own escrow and released only after it takes place and you sign it off. If only one learner has booked a lesson by 24 hours before it starts, that lesson runs as a one-to-one lesson at the same seat price — the amount held in escrow stays exactly the same.
                  </p>
                </div>
              )}

              {bundleShort && (
                <p className="text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded-xl px-3 py-2.5">
                  This bundle needs {tier.sessions} upcoming lessons, but only {chosen.length} remain in this run — choose the Term Series shape or a different start instead.
                </p>
              )}
              {insufficient && chosen.length > 0 && (
                <p className="text-[11px] text-amber-800 bg-amber-50/70 border border-amber-200 rounded-xl px-3 py-2.5">
                  Wallet balance insufficient — you need {formatNgnMinor(totalMinor - (walletBalance || 0))} more. Top up your wallet on your dashboard, then book again. Nothing is booked until the full amount is covered.
                </p>
              )}
              {error && (
                <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">{error}</div>
              )}

              <button
                onClick={handleBook}
                disabled={isProcessing || chosen.length === 0 || bundleShort || insufficient || !selectedStudent}
                className={`w-full py-3.5 min-h-[48px] rounded-full font-sans font-bold text-xs uppercase tracking-wider text-white shadow-lg transition-all ${
                  isProcessing || chosen.length === 0 || bundleShort || insufficient || !selectedStudent
                    ? 'bg-concept-green/40 cursor-not-allowed shadow-none'
                    : 'bg-concept-green hover:bg-concept-deep shadow-concept-green/20 cursor-pointer'
                }`}
              >
                {isProcessing ? 'Securing Escrow...' : `Pay ${formatNgnMinor(totalMinor)} & Lock Escrow`}
              </button>
              <div className="flex items-center justify-center gap-1.5 text-[10px] text-concept-ink/50">
                <Shield className="w-3.5 h-3.5 text-concept-ink/40" />
                <span>Paid from your EduVista wallet. Escrow releases only after each lesson is signed off.</span>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Teacher-side panel: open a class (single or weekly run), then manage
// occurrences — roster, class link, attendance, cancellation.
export function TeacherGroupPanel({ currentUser }) {
  const [mine, setMine] = useState(null);
  const [nowMs, setNowMs] = useState(0);
  const [form, setForm] = useState({
    subject: '', level: '', description: '', priceNgn: '', minSeats: 3, maxSeats: 8,
    shape: 'single', startDate: '', time: '16:00', lessons: 10
  });
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [formNotice, setFormNotice] = useState('');
  const [linkDrafts, setLinkDrafts] = useState({});
  const [attendanceDrafts, setAttendanceDrafts] = useState({});
  const [busyId, setBusyId] = useState(null);

  const loadMine = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/group-classes/mine`, { headers: authHeaders() });
      const data = res.ok ? await res.json() : { classes: [] };
      setMine(Array.isArray(data.classes) ? data.classes : []);
    } catch {
      setMine([]);
    }
  }, []);

  useEffect(() => { loadMine(); }, [loadMine]);
  useEffect(() => { setNowMs(Date.now()); }, [mine]);

  const set = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const handleCreate = async (e) => {
    e.preventDefault();
    setFormError('');
    setFormNotice('');
    const pricePerSeat = Math.round(Number(form.priceNgn) * 100);
    if (!form.subject) { setFormError('Please choose a subject.'); return; }
    if (!form.level) { setFormError('Please choose the class level.'); return; }
    if (!Number.isFinite(pricePerSeat) || pricePerSeat <= 0) { setFormError('Please set a price per seat in ₦.'); return; }
    if (!form.startDate || !form.time) { setFormError('Please choose the first lesson date and time.'); return; }
    // The form collects a 24h "HH:MM" time; the platform's slot times
    // are 12-hour labels — convert so the server's parser accepts it.
    const [hh, mm] = form.time.split(':').map(Number);
    const ampm = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    const timeLabel = `${h12}:${String(mm).padStart(2, '0')} ${ampm}`;
    setCreating(true);
    try {
      const res = await fetch(`${API_BASE}/group-classes`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          subject: form.subject,
          level: form.level,
          description: form.description,
          pricePerSeat,
          minSeats: Number(form.minSeats),
          maxSeats: Number(form.maxSeats),
          ...(form.shape === 'series'
            ? { recurrence: { startDate: form.startDate, time: timeLabel, lessons: Number(form.lessons) } }
            : { startDate: form.startDate, time: timeLabel })
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data.error || 'The class could not be created.');
        return;
      }
      setFormNotice(form.shape === 'series'
        ? `Your weekly group series is open — ${data.classes.length} lessons created.`
        : 'Your group lesson is open for booking.');
      await loadMine();
    } catch (err) {
      setFormError(`Could not create the class: ${err.message || 'connection error'}.`);
    } finally {
      setCreating(false);
    }
  };

  const handleCancel = async (gc) => {
    if (!window.confirm(`Cancel the ${gc.subject} group lesson on ${gc.slot.day}? Every booked seat will be refunded in full.`)) return;
    setBusyId(gc.id);
    try {
      const res = await fetch(`${API_BASE}/group-classes/${gc.id}/cancel`, { method: 'POST', headers: authHeaders() });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        window.alert(data.error || 'This class could not be cancelled.');
      }
      await loadMine();
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveLink = async (gc) => {
    const classLink = (linkDrafts[gc.id] || '').trim();
    if (!classLink) return;
    setBusyId(gc.id);
    try {
      const res = await fetch(`${API_BASE}/group-classes/${gc.id}/link`, {
        method: 'POST', headers: authHeaders(), body: JSON.stringify({ classLink })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        window.alert(data.error || 'The class link could not be saved.');
      }
      await loadMine();
    } finally {
      setBusyId(null);
    }
  };

  const handleSaveAttendance = async (gc) => {
    const draft = attendanceDrafts[gc.id] || {};
    const marks = gc.roster
      .filter(r => r.status === 'Scheduled' || r.status === 'In Progress' || r.status === 'Completed')
      .map(r => ({ sessionId: r.sessionId, attended: draft[r.sessionId] !== 'absent' }));
    if (marks.length === 0) return;
    setBusyId(gc.id);
    try {
      const res = await fetch(`${API_BASE}/group-classes/${gc.id}/attendance`, {
        method: 'POST', headers: authHeaders(), body: JSON.stringify({ marks })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        window.alert(data.error || 'Attendance could not be saved.');
      }
      await loadMine();
    } finally {
      setBusyId(null);
    }
  };

  const statusPill = (status) => {
    const styles = {
      open: 'bg-sky-100 text-sky-800',
      confirmed: 'bg-emerald-100 text-emerald-800',
      converted: 'bg-violet-100 text-violet-800',
      cancelled: 'bg-red-100 text-red-700',
      completed: 'bg-stone-200 text-stone-700'
    };
    return <span className={`font-mono text-[9px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full ${styles[status] || styles.open}`}>{status}</span>;
  };

  return (
    <section className="bg-white border border-black/10 rounded-3xl p-5 sm:p-6 shadow-sm font-sans">
      <div className="flex items-center gap-2 mb-1">
        <Users className="w-5 h-5 text-concept-green" />
        <h3 className="font-heading font-bold text-lg text-concept-ink">Group Lessons</h3>
      </div>
      <p className="text-xs text-concept-ink/60 mb-5 max-w-xl">
        Open a small class and parents book seats into it. Each seat is paid from the parent's wallet into its own escrow and released when that parent signs the lesson off. A lesson with two or more learners runs as a group lesson; if only one learner has booked by 24 hours before it starts, it runs as a one-to-one lesson at the same seat price instead — a class is never cancelled for low numbers.
      </p>

      <form onSubmit={handleCreate} className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-6">
        <div>
          <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Subject</label>
          <select value={form.subject} onChange={set('subject')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink">
            <option value="">Choose a subject…</option>
            {ALL_SUBJECTS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Level</label>
          <select value={form.level} onChange={set('level')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink">
            <option value="">Choose a level…</option>
            {GRADE_LEVEL_GROUPS.map(g => (
              <optgroup key={g.id} label={g.label}>
                {g.levels.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
              </optgroup>
            ))}
          </select>
        </div>
        <div>
          <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Price per seat (₦)</label>
          <input type="number" min="1" step="any" value={form.priceNgn} onChange={set('priceNgn')} placeholder="e.g. 1500" className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Min seats</label>
            <input type="number" min="2" max="12" value={form.minSeats} onChange={set('minSeats')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
          </div>
          <div>
            <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Max seats</label>
            <input type="number" min="2" max="12" value={form.maxSeats} onChange={set('maxSeats')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
          </div>
        </div>
        <div>
          <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Schedule</label>
          <div className="grid grid-cols-2 gap-2">
            {[{ id: 'single', label: 'One lesson' }, { id: 'series', label: 'Weekly series' }].map(s => (
              <button key={s.id} type="button" onClick={() => setForm(f => ({ ...f, shape: s.id }))}
                className={`min-h-[42px] px-3 rounded-xl border font-bold text-xs cursor-pointer ${form.shape === s.id ? 'bg-concept-deep text-white border-concept-deep' : 'bg-white text-concept-ink border-black/15'}`}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">First lesson date</label>
            <input type="date" value={form.startDate} onChange={set('startDate')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
          </div>
          <div>
            <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Start time</label>
            <input type="time" step="1800" value={form.time} onChange={set('time')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
          </div>
        </div>
        {form.shape === 'series' && (
          <div>
            <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Number of weekly lessons (4–16)</label>
            <input type="number" min="4" max="16" value={form.lessons} onChange={set('lessons')} className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
          </div>
        )}
        <div className="sm:col-span-2">
          <label className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-1">Who is this class for? (optional)</label>
          <input type="text" maxLength={600} value={form.description} onChange={set('description')} placeholder="e.g. Primary 4–6 pupils preparing for Common Entrance" className="w-full bg-concept-mist/30 border border-black/10 rounded-xl px-3 py-2.5 text-xs text-concept-ink" />
        </div>
        {formError && <div role="alert" className="sm:col-span-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800">{formError}</div>}
        {formNotice && <div className="sm:col-span-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-800">{formNotice}</div>}
        <div className="sm:col-span-2">
          <button type="submit" disabled={creating} className="min-h-[46px] px-6 rounded-full bg-concept-green hover:bg-concept-deep text-white font-bold text-xs uppercase tracking-wider transition-all disabled:opacity-40 cursor-pointer">
            {creating ? 'Opening…' : 'Open Group Lesson'}
          </button>
          <span className="text-[10px] text-concept-ink/50 ml-3">The first lesson must start at least 24 hours from now.</span>
        </div>
      </form>

      <h4 className="font-heading font-bold text-sm text-concept-ink mb-3">Your group lessons</h4>
      {mine === null ? (
        <p className="text-xs text-concept-ink/50">Loading…</p>
      ) : mine.length === 0 ? (
        <p className="text-xs text-concept-ink/50">You have not opened any group lessons yet.</p>
      ) : (
        <div className="space-y-3">
          {mine.map(gc => {
            const started = gc.slot?.dateString && nowMs > 0 && (new Date(`${gc.slot.dateString}T00:00:00`).getTime() <= nowMs);
            return (
              <div key={gc.id} className="border border-black/10 rounded-2xl p-4 bg-concept-mist/20">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div>
                    <span className="font-heading font-bold text-sm text-concept-ink">{gc.subject}</span>
                    <span className="text-xs text-concept-ink/60"> · {levelLabel(gc.level)} · {slotLabel(gc)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-concept-ink/60">{gc.seatsBooked}/{gc.maxSeats} seats · min {gc.minSeats}</span>
                    {statusPill(gc.status)}
                  </div>
                </div>
                {gc.roster.length > 0 ? (
                  <ul className="text-xs text-concept-ink/70 space-y-1 mb-3">
                    {gc.roster.map(r => (
                      <li key={r.sessionId} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-black/5 rounded-lg px-3 py-1.5">
                        <span className="font-bold text-concept-ink">{r.studentName || 'Learner'}</span>
                        <span className="font-mono text-[10px] text-concept-ink/50">
                          {r.status}{r.attendance ? ` · ${r.attendance}` : ''}{r.hasReport ? ' · report written' : ''}{r.escrowReleased ? ' · paid' : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-concept-ink/50 mb-3">No seats booked yet.</p>
                )}
                {(gc.status === 'open' || gc.status === 'confirmed') && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="url"
                      placeholder={gc.classLink || 'Paste this lesson’s class link (Zoom / Meet / Jitsi)'}
                      value={linkDrafts[gc.id] ?? ''}
                      onChange={(e) => setLinkDrafts(d => ({ ...d, [gc.id]: e.target.value }))}
                      className="flex-1 min-w-[220px] bg-white border border-black/10 rounded-xl px-3 py-2 text-xs text-concept-ink"
                    />
                    <button type="button" disabled={busyId === gc.id} onClick={() => handleSaveLink(gc)} className="min-h-[38px] px-4 rounded-full bg-white border border-black/20 font-bold text-[11px] text-concept-ink cursor-pointer disabled:opacity-40">
                      Save Link
                    </button>
                    <button type="button" disabled={busyId === gc.id} onClick={() => handleCancel(gc)} className="min-h-[38px] px-4 rounded-full bg-red-50 border border-red-200 font-bold text-[11px] text-red-700 cursor-pointer disabled:opacity-40">
                      Cancel Lesson
                    </button>
                  </div>
                )}
                {started && gc.status !== 'cancelled' && gc.roster.length > 0 && (
                  <div className="mt-3 bg-white border border-black/10 rounded-xl p-3">
                    <span className="font-bold text-[10px] uppercase tracking-wider text-concept-ink/60 block mb-2">Attendance — untick anyone who did not attend</span>
                    <div className="space-y-1.5 mb-2.5">
                      {gc.roster.filter(r => ['Scheduled', 'In Progress', 'Completed'].includes(r.status)).map(r => (
                        <label key={r.sessionId} className="flex items-center gap-2 text-xs text-concept-ink cursor-pointer">
                          <input
                            type="checkbox"
                            checked={(attendanceDrafts[gc.id]?.[r.sessionId] ?? (r.attendance === 'absent' ? 'absent' : 'attended')) !== 'absent'}
                            onChange={(e) => setAttendanceDrafts(d => ({ ...d, [gc.id]: { ...(d[gc.id] || {}), [r.sessionId]: e.target.checked ? 'attended' : 'absent' } }))}
                            className="rounded text-concept-green focus:ring-concept-green w-4 h-4"
                          />
                          {r.studentName || 'Learner'}
                        </label>
                      ))}
                    </div>
                    <button type="button" disabled={busyId === gc.id} onClick={() => handleSaveAttendance(gc)} className="min-h-[38px] px-4 rounded-full bg-concept-deep text-white font-bold text-[11px] cursor-pointer disabled:opacity-40">
                      Save Attendance
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <p className="text-[10px] text-concept-ink/40 mt-4 flex items-center gap-1.5">
        <Clock className="w-3 h-3" /> Signed in as {currentUser?.displayName || currentUser?.email || 'teacher'} — group seats also appear in your normal lesson list, where you complete each lesson and write each learner's report.
      </p>
    </section>
  );
}
