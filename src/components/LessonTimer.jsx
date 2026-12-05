import React, { useEffect, useState } from 'react';
import { getLessonTiming, formatCountdown, formatStartsIn, LESSON_DURATION_MINUTES } from '../utils/lessonTime';
import { countdownChipState } from '../utils/lessonHome';

// Live lesson clock + End Lesson action, shared by the parent and teacher
// session cards so both parties see the same countdown (computed from the
// booked slot via src/utils/lessonTime.js — the same math the server uses).
//
// Renders only for live-relevant sessions (Scheduled / In Progress,
// including ended-awaiting-sign-off). Ending a lesson is a record, not a
// settlement: the server stamps who ended it and the elapsed minutes, and
// escrow still moves only on the parent's sign-off or the 24h backstop.
const LIVE_STATUSES = ['Scheduled', 'In Progress'];
const FINAL_FIVE_MS = 5 * 60 * 1000;

export default function LessonTimer({ session, viewerRole, onEndLesson }) {
  const [now, setNow] = useState(() => Date.now());
  const relevant = Boolean(session) && LIVE_STATUSES.includes(session.status);
  const ended = Boolean(session?.lessonEnded);

  useEffect(() => {
    if (!relevant || ended) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [relevant, ended]);

  if (!relevant) return null;
  const timing = getLessonTiming(session, now);
  // The chip follows the lesson's LIVE state (utils/lessonHome
  // countdownChipState): a lesson clocked in before its slot is in
  // progress — it must never sit under a "Starts in" countdown.
  const chipState = countdownChipState(session, now);
  if (chipState === 'hidden') return null;

  const chipBase = 'font-mono text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border inline-flex items-center gap-1.5';

  if (chipState === 'ended') {
    return (
      <span className={`${chipBase} bg-brand-moss/10 border-brand-moss/20 text-brand-moss`}>
        ⏱ Lesson ended · {session.lessonElapsedMinutes ?? 0} of {LESSON_DURATION_MINUTES} minutes
      </span>
    );
  }

  const handleEndClick = () => {
    if (!onEndLesson) return;
    const message = viewerRole === 'Teacher'
      ? 'End this lesson now? The parent will be asked to confirm the lesson and release payment.'
      : 'End this lesson now? You will be asked to confirm the lesson and release payment to your tutor.';
    if (window.confirm(message)) onEndLesson(session);
  };

  const endButton = onEndLesson ? (
    <button
      type="button"
      onClick={handleEndClick}
      className="py-1.5 px-3 bg-brand-clay hover:bg-brand-moss text-white rounded-xl font-heading font-bold text-[10px] uppercase tracking-wider text-center transition-colors cursor-pointer"
      title="End this lesson now and ask the parent to confirm it"
    >
      End Lesson
    </button>
  ) : null;

  if (chipState === 'starts_in') {
    return (
      <span className={`${chipBase} bg-brand-moss/5 border-brand-moss/15 text-brand-charcoal/70`}>
        ⏰ Starts in {formatStartsIn(timing.startMs - now)}
      </span>
    );
  }

  if (chipState === 'live' && timing.phase === 'before') {
    // Begun early: the lesson is running ahead of its slot, so there
    // is no honest slot-based countdown to show — the live state is
    // the truth, with the end action the live phase offers.
    return (
      <span className="inline-flex items-center gap-2 flex-wrap">
        <span className={`${chipBase} bg-emerald-50 border-emerald-200 text-emerald-800`}>
          ⏱ Lesson in progress
        </span>
        {endButton}
      </span>
    );
  }

  if (chipState === 'live' && timing.phase === 'live') {
    const remainingMs = timing.endMs - now;
    const finalFive = remainingMs <= FINAL_FIVE_MS;
    return (
      <span className="inline-flex items-center gap-2 flex-wrap">
        <span className={`${chipBase} ${finalFive ? 'bg-amber-100 border-amber-300 text-amber-800' : 'bg-emerald-50 border-emerald-200 text-emerald-800'}`}>
          ⏱ Lesson ends in {formatCountdown(remainingMs)}
        </span>
        {endButton}
      </span>
    );
  }

  if (chipState === 'live') {
    // Begun, with a slot the timing engine cannot place: the live
    // state is still the truth (never "time is over" by default).
    return (
      <span className="inline-flex items-center gap-2 flex-wrap">
        <span className={`${chipBase} bg-emerald-50 border-emerald-200 text-emerald-800`}>
          ⏱ Lesson in progress
        </span>
        {endButton}
      </span>
    );
  }

  // phase === 'over': the 60 minutes have elapsed but the lesson has not
  // been ended or signed off yet — either party may still end it.
  return (
    <span className="inline-flex items-center gap-2 flex-wrap">
      <span className={`${chipBase} bg-rose-50 border-rose-200 text-rose-800`}>
        ⏱ Lesson time is over
      </span>
      {endButton}
    </span>
  );
}
