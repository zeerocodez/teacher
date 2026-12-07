import { useState } from 'react';
import { BookOpen, CheckCircle2, Lock } from 'lucide-react';

// The structured Lesson Report (Communication Book, spec 7 Dec 2026):
// written by the teacher after a lesson ends, read by the parent on the
// sign-off screen and in lesson history. It NEVER gates escrow — sign-off
// and the 24h backstop work exactly the same with or without a report.
// The teacher may edit until the parent signs off or 24 hours after the
// lesson ended, whichever first; then it locks. These helpers mirror
// server/lib/lessonReport.js — the server is authoritative.

export const LESSON_REPORT_EDIT_WINDOW_MS = 24 * 60 * 60 * 1000;

export function hasLessonReport(session) {
  return Boolean(session?.lessonReport?.topicsCovered);
}

export function lessonReportDeadlineMs(session) {
  if (!session) return null;
  const endedMs = session.lessonEndedAt ? Date.parse(session.lessonEndedAt) : NaN;
  if (Number.isFinite(endedMs)) return endedMs + LESSON_REPORT_EDIT_WINDOW_MS;
  const completedMs = session.completedAt ? Date.parse(session.completedAt) : NaN;
  if (Number.isFinite(completedMs)) return completedMs + LESSON_REPORT_EDIT_WINDOW_MS;
  const releaseMs = session.autoReleaseAt ? Date.parse(session.autoReleaseAt) : NaN;
  if (Number.isFinite(releaseMs)) return releaseMs;
  return null;
}

export function isLessonReportLocked(session, nowMs = Date.now()) {
  if (!session) return true;
  if (session.escrowReleased === true || session.parentSignedOff === true) return true;
  const deadline = lessonReportDeadlineMs(session);
  return deadline !== null && nowMs >= deadline;
}

function reportDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

export function LessonReportView({ report }) {
  if (!report) return null;
  return (
    <div className="bg-white border border-brand-moss/10 rounded-2xl p-4 space-y-2 text-xs font-sans shadow-2xs text-left">
      <span className="font-heading font-bold text-2xs uppercase tracking-wider text-brand-moss flex items-center gap-1">
        <BookOpen className="w-3 h-3 text-brand-clay" /> Lesson Report
      </span>
      {report.topicsCovered && <p><b className="text-brand-moss">Topics covered:</b> {report.topicsCovered}</p>}
      {report.strengths && <p><b className="text-brand-moss">Strengths observed:</b> {report.strengths}</p>}
      {report.areasToImprove && <p><b className="text-brand-moss">Areas to improve:</b> {report.areasToImprove}</p>}
      {report.homework && (
        <p className="text-amber-900 bg-amber-50 border border-amber-200/70 rounded-lg p-2 font-medium">
          ✍️ <b>Homework / practice:</b> {report.homework}
        </p>
      )}
      {report.note && <p className="text-brand-charcoal/85 leading-relaxed"><b className="text-brand-moss">Teacher's note:</b> {report.note}</p>}
      {report.submittedAt && (
        <p className="font-mono text-[9px] text-brand-charcoal/45 uppercase tracking-wider">
          Written {reportDate(report.submittedAt)}
          {report.updatedAt && report.updatedAt !== report.submittedAt ? ` · Edited ${reportDate(report.updatedAt)}` : ''}
        </p>
      )}
    </div>
  );
}

const FIELD_DEFS = [
  { name: 'topicsCovered', label: 'Topics covered', required: true, placeholder: 'What did you teach in this lesson?' },
  { name: 'strengths', label: 'Strengths observed', required: true, placeholder: 'What did the student do well?' },
  { name: 'areasToImprove', label: 'Areas to improve', required: true, placeholder: 'What should the student keep working on?' },
  { name: 'homework', label: 'Homework / practice assigned', required: false, placeholder: 'Optional — practice for before the next lesson' },
  { name: 'note', label: "Teacher's note", required: false, placeholder: 'Optional — anything else the parent should know' },
];

export function LessonReportForm({ session, onSaved, onCancel }) {
  const existing = session?.lessonReport || {};
  const [values, setValues] = useState(() => Object.fromEntries(
    FIELD_DEFS.map(f => [f.name, existing[f.name] || ''])
  ));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const locked = isLessonReportLocked(session);

  if (locked) {
    return (
      <div className="space-y-3">
        {hasLessonReport(session) && <LessonReportView report={session.lessonReport} />}
        <p className="font-sans text-[11px] text-brand-charcoal/60 leading-snug flex items-start gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0 mt-px" />
          This report is locked — the parent has signed off or the 24-hour edit window has passed, so it can no longer be changed.
        </p>
      </div>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    const missing = FIELD_DEFS.filter(f => f.required && !values[f.name].trim());
    if (missing.length) {
      setMsg(`Please complete: ${missing.map(f => f.label).join(', ')}.`);
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const token = localStorage.getItem('eduvista_token');
      const res = await fetch(`/api/sessions/${session.id}/report`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(values)
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        if (onSaved) onSaved(data.lessonReport);
      } else {
        setMsg(data.error || 'Could not save the report. Please try again.');
      }
    } catch (err) {
      console.error(err);
      setMsg('Connection failed. The report was not saved — please retry.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3 text-left">
      <p className="font-sans text-[11px] text-brand-charcoal/65 leading-snug">
        The parent reads this report before signing off the lesson. You can edit it until they sign off or 24 hours after the lesson ended, whichever comes first.
      </p>
      {FIELD_DEFS.map(f => (
        <label key={f.name} className="block">
          <span className="font-heading font-bold text-[10px] uppercase tracking-wider text-brand-moss block mb-1">
            {f.label}{f.required ? ' *' : ' (optional)'}
          </span>
          <textarea
            rows={2}
            value={values[f.name]}
            onChange={e => setValues(v => ({ ...v, [f.name]: e.target.value }))}
            placeholder={f.placeholder}
            maxLength={2000}
            className="w-full text-xs px-3.5 py-2.5 bg-white border border-brand-moss/20 rounded-xl outline-none focus:border-brand-moss resize-y"
          />
        </label>
      ))}
      {msg && <p className="font-sans text-[11px] text-rose-700 leading-snug">{msg}</p>}
      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="submit"
          disabled={busy}
          className="flex-1 min-h-[48px] px-5 py-3 bg-emerald-700 hover:bg-emerald-800 text-white rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer flex items-center justify-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4" /> {busy ? 'Saving…' : (hasLessonReport(session) ? 'Save Changes' : 'Save Lesson Report')}
        </button>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="min-h-[48px] px-5 py-3 bg-white border border-brand-moss/20 text-brand-moss rounded-2xl font-heading font-bold text-xs uppercase tracking-wider transition-colors disabled:opacity-50 cursor-pointer"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
