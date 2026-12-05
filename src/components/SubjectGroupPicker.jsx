import { useState } from 'react';
import { ChevronDown, X } from 'lucide-react';
import { SUBJECT_GROUPS, ALL_SUBJECTS } from '../utils/subjectCatalogue';

// ── Subject picker (Emmanuel, 5 Dec 2026) ─────────────────────────────────
// One multi-select dropdown per catalogue category, with the chosen
// subjects shown as removable chips — replacing the ~47-pill wall the
// onboarding subjects step and the dashboard profile form used to
// render (every subject as a button, six groups tall, on a phone).
//
// Behaviour contract (unchanged from the pill wall):
//   - `selected` is the array of stored subject strings; toggling is
//     the caller's (`onToggle(subject)`), so stored values remain the
//     canonical catalogue strings, byte for byte.
//   - Selected values that are NOT in the catalogue (legacy records,
//     free-text "Other subject" additions) stay visible and removable
//     in their own row — never silently carried, never stranded.
//   - Every control keeps the ≥44px touch target standard.
export default function SubjectGroupPicker({ selected, onToggle, idPrefix = 'subject-picker' }) {
  const [openGroup, setOpenGroup] = useState(null);
  const known = new Set(ALL_SUBJECTS);
  const customSelected = selected.filter((s) => !known.has(s));

  const chip = (s) => (
    <button
      key={s}
      type="button"
      onClick={() => onToggle(s)}
      aria-label={`Remove ${s}`}
      className="min-h-[44px] inline-flex items-center gap-1.5 py-2 px-3 rounded-xl border border-brand-clay bg-brand-clay/5 text-brand-charcoal font-sans text-xs font-bold transition-all"
    >
      {s}
      <X className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
    </button>
  );

  return (
    <div className="space-y-3">
      {SUBJECT_GROUPS.map((group) => {
        const groupSelected = group.subjects.filter((s) => selected.includes(s));
        const open = openGroup === group.id;
        return (
          <div key={group.id} className="border border-brand-moss/10 rounded-2xl bg-white/60 overflow-hidden">
            <button
              type="button"
              id={`${idPrefix}-${group.id}-button`}
              aria-expanded={open}
              aria-controls={`${idPrefix}-${group.id}-panel`}
              onClick={() => setOpenGroup(open ? null : group.id)}
              className="w-full min-h-[44px] flex items-center justify-between gap-3 px-4 py-2.5 text-left"
            >
              <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/60 font-bold">{group.label}</span>
              <span className="inline-flex items-center gap-2 shrink-0">
                <span className="font-sans text-[11px] text-brand-charcoal/60">
                  {groupSelected.length > 0 ? `${groupSelected.length} selected` : 'None selected'}
                </span>
                <ChevronDown className={`w-4 h-4 text-brand-charcoal/50 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
              </span>
            </button>

            {groupSelected.length > 0 && (
              <div className="flex flex-wrap gap-2 px-4 pb-3">
                {groupSelected.map(chip)}
              </div>
            )}

            {open && (
              <div
                id={`${idPrefix}-${group.id}-panel`}
                role="group"
                aria-labelledby={`${idPrefix}-${group.id}-button`}
                className="border-t border-brand-moss/10 divide-y divide-brand-moss/5"
              >
                {group.subjects.map((s) => (
                  <label
                    key={s}
                    className="flex items-center gap-3 min-h-[44px] px-4 py-2 cursor-pointer font-sans text-xs text-brand-charcoal hover:bg-brand-moss/5"
                  >
                    <input
                      type="checkbox"
                      checked={selected.includes(s)}
                      onChange={() => onToggle(s)}
                      className="w-4 h-4 shrink-0 accent-brand-clay"
                    />
                    <span className={selected.includes(s) ? 'font-bold' : ''}>{s}</span>
                  </label>
                ))}
              </div>
            )}
          </div>
        );
      })}

      {customSelected.length > 0 && (
        <div>
          <span className="font-mono text-[10px] uppercase tracking-widest text-brand-charcoal/50 font-bold block mb-2">Other subjects</span>
          <div className="flex flex-wrap gap-2">
            {customSelected.map(chip)}
          </div>
        </div>
      )}
    </div>
  );
}
