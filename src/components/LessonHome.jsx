import { useEffect, useMemo, useState } from 'react';
import {
  X,
  Video,
  KeyRound,
  ShieldCheck,
  BookOpen,
  CheckCircle2,
  Clock,
  Link2,
  ExternalLink
} from 'lucide-react';
import LessonTimer from './LessonTimer';
import { LessonReportView, LessonReportForm, hasLessonReport, isLessonReportLocked } from './LessonReport';
import { lessonHomeRole, deriveLessonState, hasUsableClassLink, hasRealCommBookEntry, hasPendingStartConfirmation, startConfirmationCopy } from '../utils/lessonHome';

// The Lesson Home: one place per booked session where the parent and the
// tutor find everything the lesson needs — details, the meeting link,
// the arrival check-in (teacher requests → parent confirms with one
// tap; the arrival PIN is the fallback), the lesson clock, sign-off and
// the lesson report.
//
// It is a VIEW over the existing session record and the existing
// endpoints (link, handshake/verify, end, departure/signoff,
// communication-book): it adds no state of its own and never moves
// money — escrow still releases only on the parent's sign-off or the
// 24h backstop, exactly as on the dashboard cards.
//
// Mobile-first: lessons are joined from phones, so the panel is a
// full-screen sheet on small screens and every action is a full-width
// tap target at least 44px tall.
export default function LessonHome({
  session,
  sessions = [],
  viewerUid,
  formatCurrency,
  convertMinor,
  selectedCurrency,
  onClose,
  onRefresh,
  onEndLesson,
  onSignoff,
  onLeaveReview,
  onOpenCommBook,
  onViewCommBook
}) {
  const [, setTick] = useState(0);
  const [linkInput, setLinkInput] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkMsg, setLinkMsg] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinMsg, setPinMsg] = useState('');
  const [startBusy, setStartBusy] = useState(false);
  const [startMsg, setStartMsg] = useState('');
  const [reportFormOpen, setReportFormOpen] = useState(false);

  // Always render the freshest copy of the session the dashboard holds,
  // so actions taken here (or elsewhere) reflect without reopening.
  const live = useMemo(
    () => (Array.isArray(sessions) ? sessions.find(s => s && s.id === session?.id) : null) || session,
    [sessions, session]
  );

  // Re-derive the time-based state while the panel is open.
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && onClose) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (!live) return null;

  const role = lessonHomeRole(live, viewerUid);
  const state = deriveLessonState(live);
  const usableLink = hasUsableClassLink(live);
  const report = hasRealCommBookEntry(live) ? live.communicationBook : null;
  // Structured Lesson Report (Communication Book, spec 7 Dec 2026): the
  // teacher's post-lesson report. Shown to the parent directly above the
  // sign-off button so they read it before confirming; the teacher writes
  // and edits it from the Lesson Report section below until sign-off or
  // 24h after the lesson ended. It never gates the sign-off itself.
  const structuredReport = hasLessonReport(live) ? live.lessonReport : null;
  const lessonDelivered = live.lessonEnded === true || live.status === 'Completed';
  const reportLocked = isLessonReportLocked(live);
  const money = (minor) => (formatCurrency && convertMinor)
    ? formatCurrency(convertMinor(minor, selectedCurrency), selectedCurrency)
    : `₦${(Number(minor || 0) / 100).toLocaleString()}`;

  const getAuthHeaders = () => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  const handleSaveLink = async () => {
    const classLink = linkInput.trim();
    if (!classLink) { setLinkMsg('Paste the lesson link first (e.g. your Zoom or Google Meet link).'); return; }
    setLinkBusy(true);
    setLinkMsg('');
    try {
      const res = await fetch('/api/sessions/link', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ sessionId: live.id, classLink })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setLinkMsg('✓ Lesson link saved — the parent can join from here.');
        setLinkInput('');
        if (onRefresh) onRefresh();
      } else {
        setLinkMsg(data.error || 'Could not save the link. Please try again.');
      }
    } catch (err) {
      console.error(err);
      setLinkMsg('Connection failed. The link was not saved — please retry.');
    } finally {
      setLinkBusy(false);
    }
  };

  const handleVerifyPin = async () => {
    const pin = pinInput.trim();
    if (pin.length !== 4) { setPinMsg('Enter the 4-digit arrival PIN the parent gave you.'); return; }
    setPinBusy(true);
    setPinMsg('');
    try {
      const res = await fetch(`/api/sessions/${live.id}/handshake/verify`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ pin })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setPinMsg('✓ Arrival verified — the lesson clock has started.');
        setPinInput('');
        if (onRefresh) onRefresh();
      } else {
        setPinMsg(data.error || 'That PIN did not match. Please check with the parent.');
      }
    } catch (err) {
      console.error(err);
      setPinMsg('Connection failed. Arrival was not verified — please retry.');
    } finally {
      setPinBusy(false);
    }
  };

  // Confirm-button clock-in: teacher requests → parent confirms with one
  // tap. The PIN handlers above remain the fallback, unchanged.
  const postStartAction = async (action, busyMsg, okMsg) => {
    setStartBusy(true);
    setStartMsg('');
    try {
      const res = await fetch(`/api/sessions/${live.id}/handshake/${action}`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setStartMsg(okMsg);
        if (onRefresh) onRefresh();
      } else {
        setStartMsg(data.error || busyMsg);
      }
    } catch (err) {
      console.error(err);
      setStartMsg('Connection failed. Nothing was changed — please retry.');
    } finally {
      setStartBusy(false);
    }
  };
  const handleRequestStart = () => postStartAction('request', 'Could not send the request. Please try again.', '✓ Request sent — waiting for the parent to confirm.');
  const handleConfirmStart = () => postStartAction('confirm', 'Could not confirm. Please try again.', '✓ Lesson start confirmed — the lesson clock has started.');
  const handleDeclineStart = () => postStartAction('decline', 'Could not send your response. Please try again.', '✓ Noted — your tutor has been told.');

  const stateTone = {
    pending_confirmation: 'bg-amber-50 border-amber-200 text-amber-900',
    upcoming: 'bg-brand-moss/5 border-brand-moss/15 text-brand-moss',
    awaiting_arrival: 'bg-amber-50 border-amber-200 text-amber-900',
    in_progress: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    ended_awaiting_signoff: 'bg-amber-50 border-amber-200 text-amber-900',
    completed: 'bg-brand-moss/10 border-brand-moss/20 text-brand-moss',
    reschedule_pending: 'bg-amber-50 border-amber-200 text-amber-900',
    disputed: 'bg-rose-50 border-rose-200 text-rose-900',
    closed: 'bg-brand-charcoal/5 border-brand-charcoal/10 text-brand-charcoal/70',
    scheduled: 'bg-brand-moss/5 border-brand-moss/15 text-brand-moss',
    unknown: 'bg-brand-moss/5 border-brand-moss/15 text-brand-moss'
  }[state.key] || 'bg-brand-moss/5 border-brand-moss/15 text-brand-moss';

  const sectionTitle = 'font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-2';
  const bigButton = 'w-full min-h-[48px] py-3 px-4 rounded-2xl font-heading font-bold text-xs uppercase tracking-wider text-center transition-colors flex items-center justify-center gap-2 cursor-pointer';

  return (
    <div className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Lesson home">
      <div className="absolute inset-0 bg-brand-charcoal/60 backdrop-blur-2xs" onClick={onClose} />

      <div className="relative bg-brand-cream w-full sm:max-w-lg h-[100dvh] sm:h-auto sm:max-h-[92dvh] overflow-y-auto sm:rounded-[2rem] shadow-2xl text-brand-charcoal">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-brand-moss text-white px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className="font-mono text-[9px] uppercase tracking-widest text-white/60 block">Lesson Home</span>
            <h3 className="font-heading font-bold text-lg leading-snug truncate">
              {live.subject || 'Lesson'} · {live.studentName || 'Student'}
            </h3>
            <p className="font-sans text-[11px] text-white/75 truncate">
              {role === 'Parent'
                ? <>Tutor: <b className="text-white">{live.teacherName || 'Your tutor'}</b></>
                : <>Student: <b className="text-white">{live.studentName || '—'}</b>{live.parentName ? <> · Parent: <b className="text-white">{live.parentName}</b></> : null}</>}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close lesson home"
            className="shrink-0 w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {role === null ? (
          <div className="p-6">
            <p className="font-sans text-sm text-brand-charcoal/80 leading-relaxed">
              This lesson belongs to a different account. Only the parent who booked it and the assigned tutor can open its lesson home.
            </p>
          </div>
        ) : (
          <div className="p-5 space-y-5">
            {/* Honest state */}
            <div className={`border rounded-2xl px-4 py-3 flex items-center gap-2.5 ${stateTone}`}>
              <Clock className="w-4 h-4 shrink-0" />
              <span className="font-heading font-bold text-xs leading-snug">{state.label}</span>
            </div>

            {/* Details */}
            <div>
              <span className={sectionTitle}>Lesson Details</span>
              <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 space-y-2 text-xs font-sans shadow-2xs">
                <p><b className="text-brand-moss">When:</b> {live.slot?.day || '—'} at {live.slot?.time || '—'} · 60 minutes</p>
                {live.curriculum && <p><b className="text-brand-moss">Curriculum:</b> {live.curriculum}</p>}
                <p className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  {live.status === 'Completed'
                    ? <span><b>{money(live.cost)}</b> — lesson confirmed, escrow released to the tutor.</span>
                    : <span><b>{money(live.cost)}</b> held in escrow — released when the parent confirms the lesson, or automatically 24 hours after it.</span>}
                </p>
              </div>
            </div>

            {/* Meeting link */}
            <div>
              <span className={sectionTitle}>Lesson Link</span>
              {usableLink ? (
                <a
                  href={live.classLink}
                  target="_blank"
                  rel="noreferrer"
                  className={`${bigButton} bg-brand-moss hover:bg-brand-clay text-white shadow-md`}
                >
                  <Video className="w-4 h-4" /> Join the Lesson
                </a>
              ) : (
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-xs font-sans text-brand-charcoal/75 leading-relaxed shadow-2xs">
                  {role === 'Teacher'
                    ? 'You have not added a lesson link for this session yet. Add your Zoom, Google Meet or Teams link below so the parent can join from here. For a home lesson, the parent will check you in below instead — one tap, or the arrival PIN.'
                    : 'Your tutor has not added a lesson link yet — it will appear here once they do. For a home lesson, confirm your tutor\'s arrival below when they get here — one tap, or the arrival PIN.'}
                </div>
              )}
              {role === 'Teacher' && live.status !== 'Completed' && (
                <div className="mt-3">
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      value={linkInput}
                      onChange={e => setLinkInput(e.target.value)}
                      placeholder={usableLink ? 'Paste a new link to replace the current one' : 'Paste lesson link (Zoom / Meet / Teams)'}
                      className="flex-1 min-h-[48px] text-xs px-3.5 py-3 bg-white border border-brand-moss/20 rounded-2xl outline-none focus:border-brand-moss"
                    />
                    <button
                      type="button"
                      onClick={handleSaveLink}
                      disabled={linkBusy}
                      className="min-h-[48px] px-5 py-3 bg-brand-clay hover:bg-brand-moss text-white rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      <Link2 className="w-3.5 h-3.5 inline mr-1.5" />{linkBusy ? 'Saving…' : (usableLink ? 'Update Link' : 'Save Link')}
                    </button>
                  </div>
                  {usableLink && (
                    <p className="font-mono text-[10px] text-brand-charcoal/50 mt-2 break-all">
                      Current: <a href={live.classLink} target="_blank" rel="noreferrer" className="underline">{live.classLink}</a>
                    </p>
                  )}
                  {linkMsg && <p className="font-sans text-[11px] mt-2 text-brand-charcoal/80">{linkMsg}</p>}
                </div>
              )}
            </div>

            {/* Arrival check-in: confirm-button first, PIN as fallback */}
            {live.status !== 'Completed' && (() => {
              const startCopy = startConfirmationCopy(live);
              const startPending = hasPendingStartConfirmation(live);
              return (
              <div>
                <span className={sectionTitle}>Arrival Check-In</span>
                {live.handshakeVerified ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center gap-2.5 text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="font-sans text-xs leading-snug">
                      <b>Arrival verified.</b>{live.clockInTime ? <> Clocked in at {new Date(live.clockInTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.</> : ' The lesson clock has started.'}
                    </span>
                  </div>
                ) : role === 'Parent' ? (
                  <div className="space-y-3">
                    {startPending && (
                      <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 shadow-2xs">
                        <p className="font-heading font-bold text-sm text-amber-900 leading-snug">
                          🔔 {startCopy.parentHeadline} — {live.teacherName || 'your tutor'}
                        </p>
                        <p className="font-sans text-[11px] text-amber-900/80 leading-snug mt-1">{startCopy.parentDetail}</p>
                        <div className="flex flex-col sm:flex-row gap-2 mt-3">
                          <button
                            type="button"
                            onClick={handleConfirmStart}
                            disabled={startBusy}
                            className="flex-1 min-h-[48px] px-5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 inline mr-1.5" />{startBusy ? 'Working…' : startCopy.parentConfirm}
                          </button>
                          <button
                            type="button"
                            onClick={handleDeclineStart}
                            disabled={startBusy}
                            className="min-h-[48px] px-5 py-3 bg-white border border-rose-300 text-rose-700 hover:bg-rose-50 rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                          >
                            Tutor Hasn't Arrived
                          </button>
                        </div>
                        {startMsg && <p className="font-sans text-[11px] mt-2 text-amber-900/90">{startMsg}</p>}
                      </div>
                    )}
                    <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 flex items-center justify-between gap-3 shadow-2xs">
                      <p className="font-sans text-[11px] text-brand-charcoal/75 leading-snug">
                        {startPending
                          ? <>Or give {live.teacherName || 'your tutor'} this 4-digit code instead — it does the same thing.</>
                          : <>Give this 4-digit code to {live.teacherName || 'your tutor'} when they arrive — it verifies their presence and starts the lesson clock. They can also ask you to confirm with one tap here.</>}
                      </p>
                      <div className="bg-brand-cream border-2 border-brand-clay px-3.5 py-2 rounded-xl text-center shrink-0">
                        <span className="font-mono font-extrabold text-lg text-brand-clay tracking-widest block">
                          {live.arrivalPin || '— — — —'}
                        </span>
                        <span className="block text-[8px] font-mono text-brand-charcoal/50 uppercase">Arrival PIN</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 shadow-2xs">
                    {startPending ? (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2.5 mb-3">
                        <p className="font-sans text-[11px] text-amber-900 leading-snug">
                          ⏳ <b>Waiting for the parent to confirm…</b> The lesson clock starts with their tap. If they are not on their dashboard, enter their arrival PIN below instead.
                        </p>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleRequestStart}
                          disabled={startBusy}
                          className="w-full min-h-[48px] px-5 py-3 bg-amber-500 hover:bg-amber-600 text-white rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer mb-2"
                        >
                          <KeyRound className="w-3.5 h-3.5 inline mr-1.5" />{startBusy ? 'Sending…' : startCopy.teacherAction}
                        </button>
                        <p className="font-sans text-[11px] text-brand-charcoal/75 leading-snug mb-3">{startCopy.teacherHint}</p>
                      </>
                    )}
                    {startMsg && <p className="font-sans text-[11px] mb-3 text-brand-charcoal/80">{startMsg}</p>}
                    <p className="font-sans text-[11px] text-brand-charcoal/60 leading-snug mb-2">
                      Parent not on their dashboard? Enter their PIN instead:
                    </p>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={4}
                        value={pinInput}
                        onChange={e => setPinInput(e.target.value.replace(/\D/g, ''))}
                        placeholder="4-digit PIN"
                        className="flex-1 min-h-[48px] text-center font-mono font-bold tracking-[0.4em] text-base px-3.5 py-3 bg-brand-cream/60 border border-brand-moss/20 rounded-2xl outline-none focus:border-brand-moss"
                      />
                      <button
                        type="button"
                        onClick={handleVerifyPin}
                        disabled={pinBusy}
                        className="min-h-[48px] px-5 py-3 bg-brand-moss hover:bg-brand-clay text-white rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                      >
                        <KeyRound className="w-3.5 h-3.5 inline mr-1.5" />{pinBusy ? 'Checking…' : 'Verify Arrival'}
                      </button>
                    </div>
                    {pinMsg && <p className="font-sans text-[11px] mt-2 text-brand-charcoal/80">{pinMsg}</p>}
                  </div>
                )}
              </div>
              );
            })()}

            {/* Lesson clock (shared component — same clock as the cards) */}
            {(live.status === 'Scheduled' || live.status === 'In Progress') && (
              <div>
                <span className={sectionTitle}>Lesson Clock</span>
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 shadow-2xs">
                  <LessonTimer session={live} viewerRole={role} onEndLesson={onEndLesson} />
                  {!live.lessonEnded && state.key !== 'in_progress' && (
                    <p className="font-sans text-[11px] text-brand-charcoal/60 mt-1">The clock runs from the scheduled start; every lesson is 60 minutes.</p>
                  )}
                </div>
              </div>
            )}

            {/* Ended banner (mirrors the dashboard card wording) */}
            {live.lessonEnded && live.status !== 'Completed' && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs font-sans text-amber-900 leading-relaxed">
                {live.endedByRole === 'Teacher'
                  ? <><b>Ended by {role === 'Teacher' ? 'you' : 'your tutor'}</b> after {live.lessonElapsedMinutes ?? 0} of 60 minutes.</>
                  : <><b>Ended by {role === 'Parent' ? 'you' : 'the parent'}</b> after {live.lessonElapsedMinutes ?? 0} of 60 minutes.</>}
                {' '}Ending a lesson never moves money by itself — payment releases on the parent's sign-off below.
              </div>
            )}

            {/* Sign-off (parent only) */}
            {role === 'Parent' && state.key === 'ended_awaiting_signoff' && onSignoff && (
              <div>
                <span className={sectionTitle}>Confirm the Lesson</span>
                {structuredReport && (
                  <div className="mb-3">
                    <LessonReportView report={structuredReport} />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => onSignoff(live)}
                  className={`${bigButton} bg-emerald-700 hover:bg-emerald-800 text-white shadow-md`}
                >
                  <CheckCircle2 className="w-4 h-4" /> Sign Off & Release {money(live.cost)}
                </button>
                <p className="font-sans text-[11px] text-brand-charcoal/60 mt-2 leading-snug">
                  Only sign off if the lesson was delivered. If it was not, use the dispute option on your dashboard instead — the money stays in escrow while EduVistar reviews.
                </p>
              </div>
            )}
            {role === 'Teacher' && state.key === 'ended_awaiting_signoff' && (
              <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-xs font-sans text-brand-charcoal/75 leading-relaxed shadow-2xs">
                Waiting for the parent to confirm this lesson. Payment releases on their sign-off — or automatically 24 hours after the lesson if they do not respond.
              </div>
            )}

            {/* Review (parent only, completed lessons — Phase 3). A parent
                who skipped the review step at sign-off can still review
                from here; a reviewed lesson says so. The dashboard owns
                the review modal — this is only the doorway. */}
            {role === 'Parent' && state.key === 'completed' && (
              <div>
                <span className={sectionTitle}>Your Review</span>
                {live.reviewId ? (
                  <div className="bg-emerald-50 border border-emerald-200 rounded-2xl px-4 py-3 flex items-center gap-2.5 text-emerald-900">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span className="font-sans text-xs leading-snug">
                      <b>Thanks — you reviewed this lesson.</b> Your rating is on {live.teacherName || 'your tutor'}'s public profile.
                    </span>
                  </div>
                ) : onLeaveReview ? (
                  <button
                    type="button"
                    onClick={() => onLeaveReview(live)}
                    className={`${bigButton} bg-brand-clay hover:bg-brand-moss text-white shadow-md`}
                  >
                    ⭐ Leave a Review
                  </button>
                ) : null}
                {!live.reviewId && onLeaveReview && (
                  <p className="font-sans text-[11px] text-brand-charcoal/60 mt-2 leading-snug">
                    Your star rating and a few words appear on the tutor's public profile and help other parents choose.
                  </p>
                )}
              </div>
            )}

            {/* Lesson report / Communication Book */}
            <div>
              <span className={sectionTitle}>Lesson Report</span>
              {structuredReport && !reportFormOpen && (
                <div className="mb-3">
                  <LessonReportView report={structuredReport} />
                </div>
              )}
              {role === 'Teacher' && lessonDelivered && reportFormOpen && (
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 mb-3 shadow-2xs">
                  <LessonReportForm
                    session={live}
                    onSaved={() => { setReportFormOpen(false); if (onRefresh) onRefresh(); }}
                    onCancel={() => setReportFormOpen(false)}
                  />
                </div>
              )}
              {role === 'Teacher' && lessonDelivered && !reportFormOpen && !reportLocked && (
                <div className="mb-3">
                  <button
                    type="button"
                    onClick={() => setReportFormOpen(true)}
                    className={`${bigButton} bg-emerald-700 hover:bg-emerald-800 text-white shadow-md`}
                  >
                    <BookOpen className="w-4 h-4" /> {structuredReport ? 'Edit the Lesson Report' : 'Write the Lesson Report'}
                  </button>
                  <p className="font-sans text-[11px] text-brand-charcoal/60 mt-2 leading-snug">
                    The parent reads your report before signing off. You can edit it until they sign off or 24 hours after the lesson ended.
                  </p>
                </div>
              )}
              {role === 'Teacher' && lessonDelivered && !reportFormOpen && reportLocked && !structuredReport && (
                <p className="font-sans text-[11px] text-brand-charcoal/60 mb-3 leading-snug">
                  The window to write this lesson's report has closed — it locks 24 hours after the lesson or when the parent signs off.
                </p>
              )}
              {report ? (
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 space-y-2 text-xs font-sans shadow-2xs">
                  {report.classSummary && <p className="text-brand-charcoal/85 leading-relaxed">“{report.classSummary}”</p>}
                  {report.topicsCovered && <p><b className="text-brand-moss">Topics:</b> {report.topicsCovered}</p>}
                  {report.homework && <p className="text-amber-900 bg-amber-50 border border-amber-200/70 rounded-lg p-2 font-medium">✍️ <b>Homework:</b> {report.homework}</p>}
                  {report.nextFocus && <p><b className="text-brand-moss">Next focus:</b> {report.nextFocus}</p>}
                  {role === 'Parent' && onViewCommBook && (
                    <button
                      type="button"
                      onClick={onViewCommBook}
                      className="min-h-[44px] py-2.5 px-4 border border-brand-moss/20 hover:border-brand-clay text-brand-moss hover:text-brand-clay rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 inline mr-1.5" /> Open Communication Book
                    </button>
                  )}
                  {role === 'Teacher' && onOpenCommBook && (
                    <button
                      type="button"
                      onClick={() => onOpenCommBook(live)}
                      className="min-h-[44px] py-2.5 px-4 border border-brand-moss/20 hover:border-brand-clay text-brand-moss hover:text-brand-clay rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer"
                    >
                      <BookOpen className="w-3.5 h-3.5 inline mr-1.5" /> Edit the Report
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 text-xs font-sans text-brand-charcoal/75 leading-relaxed shadow-2xs">
                  {role === 'Teacher' ? (
                    <>
                      <p className="mb-3">No lesson report yet. After the lesson, write what was covered and any homework — the parent reads it in their Communication Book.</p>
                      {onOpenCommBook && (
                        <button
                          type="button"
                          onClick={() => onOpenCommBook(live)}
                          className="min-h-[44px] py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider transition-colors cursor-pointer"
                        >
                          <BookOpen className="w-3.5 h-3.5 inline mr-1.5" /> Write the Lesson Report
                        </button>
                      )}
                    </>
                  ) : live.status === 'Completed' ? (
                    'Your tutor has not added the lesson report yet — it will appear here and in your Communication Book once they do.'
                  ) : (
                    'The lesson report will appear here after the lesson, once your tutor writes it.'
                  )}
                </div>
              )}
            </div>

            {/* Teacher tool: Recordly (external, free — a link, not a dependency) */}
            {role === 'Teacher' && (
              <div className="bg-brand-moss/5 border border-brand-moss/10 rounded-2xl p-4">
                <span className={sectionTitle}>Teacher Tool</span>
                <p className="font-sans text-xs text-brand-charcoal/80 leading-relaxed mb-3">
                  <b>Record an intro or lesson recap (free tool).</b> Recordly is a free screen recorder that runs in your browser — record a short intro video or a recap of this lesson to share with the parent.
                </p>
                <a
                  href="https://recordly.site"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[44px] py-2.5 px-4 bg-white border border-brand-moss/20 hover:border-brand-clay text-brand-moss hover:text-brand-clay rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider transition-colors"
                >
                  Open Recordly <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
