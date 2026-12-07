import { useState } from 'react';
import { getTeacherGrade, GRADE_EXPLAINER } from '../utils/teacherGrade';

const STYLES = {
  gold: 'bg-gradient-to-r from-amber-500 to-yellow-400 text-[#2A1E05] border border-yellow-200 shadow-sm',
  emerald: 'bg-emerald-600 text-white border border-emerald-300 shadow-sm',
  neutral: 'bg-stone-200 text-stone-700 border border-stone-300',
};
const CHIP = {
  gold: 'bg-amber-50 text-amber-900 border-amber-200',
  emerald: 'bg-emerald-50 text-emerald-900 border-emerald-200',
  neutral: 'bg-stone-50 text-stone-700 border-stone-200',
};

// Prominent grade badge + "Why this grade?" checklist. The whole point:
// a parent can SEE the grade and the exact criteria behind it, in one tap.
// `overlay` (teacher cards, 7 Dec 2026): the opened checklist floats
// over the card instead of pushing its content down, so a grid of
// uniform cards keeps its geometry when a parent expands one card.
export function TeacherGradeBadge({ teacher, showWhy = true, size = 'md', overlay = false }) {
  const [open, setOpen] = useState(false);
  const g = getTeacherGrade(teacher);
  const pad = size === 'lg' ? 'px-4 py-2 text-base' : 'px-3 py-1 text-xs';
  return (
    <div className={`inline-flex flex-col gap-1${overlay ? ' relative' : ''}`}>
      <div className="inline-flex items-center gap-2">
        <span className={`inline-flex items-center gap-1.5 rounded-full font-extrabold tracking-wide ${pad} ${STYLES[g.colour]}`} aria-label={g.label}>
          <span aria-hidden="true">{g.grade === 'Grade A' ? '★' : g.grade === 'Grade B' ? '✓' : '◐'}</span>
          {g.label}
        </span>
        {showWhy && (
          <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
            className={`rounded-full border px-2.5 py-1 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center text-[11px] font-bold underline-offset-2 hover:underline ${CHIP[g.colour]}`}>
            Why this grade?
          </button>
        )}
      </div>
      {showWhy && open && (
        <div className={overlay
          ? 'absolute left-0 top-full z-30 mt-1 w-72 max-w-[80vw] rounded-xl border border-stone-200 bg-white p-3 text-left shadow-lg'
          : 'mt-1 max-w-md rounded-xl border border-stone-200 bg-white p-3 text-left shadow-lg z-10'}>
          <p className="text-xs font-bold text-stone-800 mb-2">{g.label}{g.adminOverride ? ' (set by admin — criteria shown for transparency)' : ''}</p>
          <ul className="space-y-1">
            {g.criteria.map(c => (
              <li key={c.key} className="flex items-start gap-2 text-xs">
                <span aria-hidden="true" className={c.met ? 'text-emerald-600 font-bold' : 'text-stone-400 font-bold'}>{c.met ? '✓' : '○'}</span>
                <span className={c.met ? 'text-stone-800' : 'text-stone-500'}>{c.label}</span>
              </li>
            ))}
          </ul>
          {g.nextGrade && g.missingForNext.length > 0 && (
            <p className="mt-2 text-[11px] text-stone-500">To reach {g.nextGrade}: {g.missingForNext.map(m => m.label).join('; ')}.</p>
          )}
        </div>
      )}
    </div>
  );
}

export function GradeCriteriaList({ teacher }) {
  const g = getTeacherGrade(teacher);
  return (
    <div>
      <ul className="space-y-2">
        {g.criteria.map(c => (
          <li key={c.key} className="flex items-start gap-3 rounded-lg border border-stone-100 bg-stone-50 px-3 py-2">
            <span aria-hidden="true" className={`mt-0.5 font-extrabold ${c.met ? 'text-emerald-600' : 'text-stone-400'}`}>{c.met ? '✓' : '○'}</span>
            <span>
              <span className="block text-sm font-semibold text-stone-800">{c.label}</span>
              <span className="block text-xs text-stone-500">{c.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function HowGradesWork() {
  return (
    <section aria-label="How EduVistar teacher grades work" className="rounded-2xl border border-stone-200 bg-white p-5">
      <h3 className="text-base font-extrabold text-[#1C2B22]">How teacher grades work</h3>
      <p className="mt-1 text-sm text-stone-600">Every teacher carries one grade, worked out from the same checklist everywhere on EduVistar. Tap “Why this grade?” on any teacher to see exactly which criteria they have met.</p>
      <div className="mt-3 grid gap-3 md:grid-cols-3">
        {GRADE_EXPLAINER.map(e => (
          <div key={e.grade} className="rounded-xl bg-stone-50 border border-stone-100 p-3">
            <p className="text-sm font-bold text-stone-800">{e.label}</p>
            <p className="mt-1 text-xs leading-relaxed text-stone-600">{e.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
export default TeacherGradeBadge;
