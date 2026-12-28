import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen, Check, ClipboardList, Copy, Download, Eraser, MonitorSmartphone,
  NotebookPen, Pencil, PenLine, Plus, Presentation, Save, Search, Trash2,
  Type, Undo2, X,
} from 'lucide-react';
import {
  LESSON_FIELD_LIMITS,
  canvasPoint,
  clampBrushSize,
  clearWhiteboard,
  emptyLessonDraft,
  filterLessonItems,
  loadLessonTools,
  loadWhiteboard,
  normalizeLessonItem,
  removeLessonItem,
  saveLessonTools,
  saveWhiteboard,
  upsertLessonItem,
  validateLessonDraft,
} from '../utils/lessonTools';
import { templateLessonDraft } from '../utils/dngGaps';

// Teacher Lesson Tools (28 Dec 2026): lesson plans, lesson notes and a
// stationary whiteboard, modelled on the DNG teacher tools.
//
// Persistence is per-teacher localStorage (see utils/lessonTools.js for
// why: no server collection exists for a teacher's own plans/notes, and
// /api/sessions/notes is the per-booking parent report, not this). The
// banner below says so in plain words — nothing here claims cloud sync.
// Plans/notes can be exported as JSON and the board as a PNG, so a
// teacher is never locked into one browser.

const inputClass = 'w-full rounded-xl border border-concept-deep/15 bg-white px-3.5 py-2.5 font-sans text-sm text-concept-ink placeholder:text-concept-ink/35 focus:outline-none focus:border-concept-green focus:ring-2 focus:ring-concept-gold/30';
const labelClass = 'block font-heading text-[10px] font-bold uppercase tracking-wider text-concept-deep mb-1.5';

function formatUpdated(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString('en-GB', {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TeacherLessonTools({ teacherId, subjects = [] }) {
  const [mode, setMode] = useState(() => (typeof window !== 'undefined' && window.location.hash === '#lesson-tools-whiteboard' ? 'whiteboard' : 'plans'));
  const [initial] = useState(() => loadLessonTools(teacherId));
  const [items, setItems] = useState(initial.items);
  const [draft, setDraft] = useState(initial.draft || emptyLessonDraft('plan'));
  const [formOpen, setFormOpen] = useState(Boolean(initial.draft));
  const [draftRestored, setDraftRestored] = useState(Boolean(initial.draft));
  const [kindFilter, setKindFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [errors, setErrors] = useState({});
  const [notice, setNotice] = useState('');
  const [saveError, setSaveError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [expandedId, setExpandedId] = useState(null);
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const loadedForRef = useRef(teacherId);
  const formRef = useRef(null);

  // A different teacher signing in on the same browser must see their
  // own plans, never the previous teacher's (keys are per-teacher; this
  // reloads state when the identity prop changes).
  useEffect(() => {
    if (loadedForRef.current === teacherId) return;
    loadedForRef.current = teacherId;
    const stored = loadLessonTools(teacherId);
    setItems(stored.items);
    setDraft(stored.draft || emptyLessonDraft('plan'));
    setFormOpen(Boolean(stored.draft));
    setDraftRestored(Boolean(stored.draft));
    setConfirmDeleteId(null);
    setExpandedId(null);
    setNotice('');
    setSaveError('');
  }, [teacherId]);

  const persist = useCallback((nextItems, nextDraft) => {
    const result = saveLessonTools(teacherId, { items: nextItems, draft: nextDraft });
    setSaveError(result.ok
      ? ''
      : 'Could not save on this device (browser storage is full or blocked). Your work is still on screen — export it below so you do not lose it.');
    return result.ok;
  }, [teacherId]);

  // Draft autosave: a half-written plan survives the phone browser
  // discarding/reloading the tab, like the rest of the dashboard.
  useEffect(() => {
    if (!formOpen) return undefined;
    const timer = setTimeout(() => {
      saveLessonTools(teacherId, { items: itemsRef.current, draft });
    }, 500);
    return () => clearTimeout(timer);
  }, [draft, formOpen, teacherId]);

  const openForm = (kind, item = null) => {
    setErrors({});
    setDraftRestored(false);
    setNotice('');
    setDraft(item ? { ...emptyLessonDraft(item.kind), ...item } : emptyLessonDraft(kind));
    setFormOpen(true);
    requestAnimationFrame(() => {
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const closeForm = () => {
    setFormOpen(false);
    setDraft(emptyLessonDraft('plan'));
    setErrors({});
    setDraftRestored(false);
    persist(itemsRef.current, null);
  };

  const handleSave = (e) => {
    e.preventDefault();
    const validation = validateLessonDraft(draft);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;
    const existing = draft.id ? itemsRef.current.find((i) => i.id === draft.id) : null;
    const item = normalizeLessonItem(
      { ...draft, createdAt: existing?.createdAt, updatedAt: Date.now() },
      { makeId: () => `lesson-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` },
    );
    if (!item) return;
    const nextItems = upsertLessonItem(itemsRef.current, item);
    setItems(nextItems);
    const ok = persist(nextItems, null);
    setFormOpen(false);
    setDraft(emptyLessonDraft('plan'));
    setKindFilter('all');
    setExpandedId(item.id);
    setNotice(ok
      ? `${item.kind === 'plan' ? 'Lesson plan' : 'Lesson note'} “${item.title}” saved on this device.`
      : '');
  };

  const handleDelete = (item) => {
    const nextItems = removeLessonItem(itemsRef.current, item.id);
    setItems(nextItems);
    persist(nextItems, formOpen ? draft : null);
    setConfirmDeleteId(null);
    if (expandedId === item.id) setExpandedId(null);
    setNotice(`“${item.title}” deleted.`);
  };

  const handleDuplicate = (item) => {
    const copy = normalizeLessonItem(
      { ...item, id: null, title: `${item.title} (copy)`, createdAt: Date.now(), updatedAt: Date.now() },
      { makeId: () => `lesson-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}` },
    );
    if (!copy) return;
    const nextItems = upsertLessonItem(itemsRef.current, copy);
    setItems(nextItems);
    persist(nextItems, formOpen ? draft : null);
    setNotice(`Copied as “${copy.title}” — edit it to make it your own.`);
  };

  const handleExport = () => {
    const payload = {
      exportedFrom: 'EduVistar Teacher Lesson Tools',
      exportedAt: new Date().toISOString(),
      items: itemsRef.current,
    };
    downloadBlob(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
      'eduvistar-lesson-plans-and-notes.json',
    );
  };

  const [drafting, setDrafting] = useState(false);
  const handleAiDraft = async () => {
    setDrafting(true);
    const topic = draft.title || draft.subject || 'today’s topic';
    try {
      const token = localStorage.getItem('eduvista_token');
      const res = await fetch('/api/teachers/lesson-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ subject: draft.subject, topic, level: draft.classLevel, kind: draft.kind }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.draft) throw new Error('draft unavailable');
      setDraft((d) => ({ ...d, ...data.draft, kind: d.kind, id: d.id }));
      setNotice(data.message || 'Draft loaded — review and edit before saving.');
    } catch {
      const fb = templateLessonDraft({ subject: draft.subject, topic, level: draft.classLevel, kind: draft.kind });
      setDraft((d) => ({ ...d, ...fb.draft, kind: d.kind, id: d.id }));
      setNotice('AI lesson help could not be reached — template draft loaded instead. Not AI-generated; edit before saving.');
    } finally { setDrafting(false); }
  };

  const visible = filterLessonItems(items, { kind: kindFilter, query });
  const planCount = items.filter((i) => i.kind === 'plan').length;
  const noteCount = items.length - planCount;
  const subjectOptions = [...new Set((subjects || []).filter(Boolean))];

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-5 sm:p-6 md:p-8 shadow-sm space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
          <div>
            <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">TEACHER TOOLS</span>
            <h3 className="font-heading font-bold text-xl text-concept-deep mt-0.5">Lesson Tools</h3>
            <p className="font-sans text-xs text-concept-ink/60 mt-1 max-w-xl leading-relaxed">
              Prepare lesson plans and lesson notes, and teach from a whiteboard that stays
              exactly where you left it.
            </p>
          </div>
          <div className="flex rounded-full border border-concept-deep/10 bg-concept-green/5 p-1 shrink-0" role="tablist" aria-label="Lesson tools">
            {[
              { id: 'plans', label: 'Plans & Notes', icon: NotebookPen },
              { id: 'whiteboard', label: 'Whiteboard', icon: Presentation },
            ].map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-full px-4 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors ${
                  mode === id ? 'bg-concept-green text-white shadow-md' : 'text-concept-deep hover:bg-concept-green/5'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-start gap-2.5 rounded-2xl border border-concept-gold/40 bg-concept-gold/10 px-4 py-3">
          <MonitorSmartphone className="w-4 h-4 text-concept-green shrink-0 mt-0.5" />
          <p className="font-sans text-[11px] leading-relaxed text-concept-ink/80">
            <strong className="font-heading">Saved on this device only.</strong>{' '}
            Your plans, notes and whiteboard are stored in this browser under your teacher
            account and survive reloads here — they are not yet synced to EduVistar or your
            other devices. Use Export / Download PNG to keep a copy elsewhere.
          </p>
        </div>

        {saveError && (
          <p role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 font-sans text-xs text-rose-900">{saveError}</p>
        )}
        {notice && !saveError && (
          <p role="status" className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 font-sans text-xs text-emerald-900">
            <Check className="w-4 h-4 shrink-0" /> {notice}
          </p>
        )}

        {mode === 'whiteboard' ? (
          <StationaryWhiteboard teacherId={teacherId} />
        ) : (
          <>
            <div className="flex flex-col md:flex-row md:items-center gap-3">
              <div className="flex gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openForm('plan')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-concept-green hover:bg-concept-deep text-white px-4 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors"
                >
                  <Plus className="w-4 h-4" /> New Lesson Plan
                </button>
                <button
                  type="button"
                  onClick={() => openForm('note')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-concept-deep/20 hover:border-concept-green text-concept-deep px-4 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors"
                >
                  <Plus className="w-4 h-4" /> New Lesson Note
                </button>
              </div>
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-concept-ink/40 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search title, subject, class…"
                  aria-label="Search lesson plans and notes"
                  className={`${inputClass} pl-10`}
                />
              </div>
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={handleExport}
                  className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-concept-deep/15 hover:border-concept-green text-concept-deep px-4 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors shrink-0"
                >
                  <Download className="w-4 h-4" /> Export
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2" aria-label="Filter by type">
              {[
                { id: 'all', label: `All (${items.length})` },
                { id: 'plan', label: `Lesson plans (${planCount})` },
                { id: 'note', label: `Lesson notes (${noteCount})` },
              ].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setKindFilter(chip.id)}
                  aria-pressed={kindFilter === chip.id}
                  className={`min-h-[44px] sm:min-h-0 rounded-full px-4 py-2 font-heading text-[11px] font-bold uppercase tracking-wider border transition-colors ${
                    kindFilter === chip.id
                      ? 'bg-concept-deep text-white border-concept-deep'
                      : 'border-concept-deep/15 text-concept-deep hover:border-concept-green'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
            </div>

            {formOpen && (
              <form
                ref={formRef}
                onSubmit={handleSave}
                className="rounded-[1.5rem] border border-concept-green/30 bg-concept-mist/60 p-4 sm:p-6 space-y-4 scroll-mt-28"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h4 className="font-heading font-bold text-base text-concept-deep">
                      {draft.id ? 'Edit' : 'New'} {draft.kind === 'plan' ? 'lesson plan' : 'lesson note'}
                    </h4>
                    <p className="font-sans text-[11px] text-concept-ink/60 mt-0.5">
                      {draftRestored
                        ? 'Draft restored from this device — pick up where you left off.'
                        : 'Draft autosaves on this device as you type.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={closeForm}
                    aria-label="Close editor and discard draft"
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full text-concept-ink/60 hover:text-concept-ink hover:bg-white transition-colors"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex rounded-full border border-concept-deep/10 bg-white p-1 w-full sm:w-auto sm:inline-flex" aria-label="Type">
                  {[
                    { id: 'plan', label: 'Lesson plan', icon: ClipboardList },
                    { id: 'note', label: 'Lesson note', icon: NotebookPen },
                  ].map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={draft.kind === id}
                      onClick={() => setDraft((d) => ({ ...d, kind: id }))}
                      className={`flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-full px-4 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors ${
                        draft.kind === id ? 'bg-concept-green text-white' : 'text-concept-deep hover:bg-concept-green/5'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" /> {label}
                    </button>
                  ))}
                </div>

                <button type="button" disabled={drafting} onClick={handleAiDraft} className="min-h-[44px] px-4 rounded-full bg-concept-deep text-white font-heading font-bold text-[11px] uppercase tracking-wider disabled:opacity-50">
                  {drafting ? 'Drafting…' : '✨ AI draft from title/subject'}
                </button>
                <div>
                  <label htmlFor="lesson-tool-title" className={labelClass}>Title *</label>
                  <input
                    id="lesson-tool-title"
                    value={draft.title}
                    maxLength={LESSON_FIELD_LIMITS.title}
                    onChange={(e) => setDraft((d) => ({ ...d, title: e.target.value }))}
                    placeholder={draft.kind === 'plan' ? 'e.g. Fractions: adding unlike denominators' : 'e.g. Fractions lesson — what we covered'}
                    className={inputClass}
                  />
                  {errors.title && <p role="alert" className="font-sans text-[11px] text-rose-700 mt-1.5">{errors.title}</p>}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="lesson-tool-subject" className={labelClass}>Subject</label>
                    <input
                      id="lesson-tool-subject"
                      value={draft.subject}
                      maxLength={LESSON_FIELD_LIMITS.subject}
                      onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
                      placeholder="e.g. Mathematics"
                      list="lesson-tool-subjects"
                      className={inputClass}
                    />
                    <datalist id="lesson-tool-subjects">
                      {subjectOptions.map((s) => <option key={s} value={s} />)}
                    </datalist>
                  </div>
                  <div>
                    <label htmlFor="lesson-tool-class" className={labelClass}>Class / level</label>
                    <input
                      id="lesson-tool-class"
                      value={draft.classLevel}
                      maxLength={LESSON_FIELD_LIMITS.classLevel}
                      onChange={(e) => setDraft((d) => ({ ...d, classLevel: e.target.value }))}
                      placeholder="e.g. Primary 5 · JSS 2 · Year 9"
                      className={inputClass}
                    />
                  </div>
                </div>

                {[
                  {
                    field: 'objectives', label: 'Objectives', rows: 3,
                    placeholder: draft.kind === 'plan'
                      ? 'By the end of the lesson, the learner will be able to…'
                      : 'What the learner was meant to take away…',
                  },
                  {
                    field: 'activities', label: draft.kind === 'plan' ? 'Activities / teaching steps' : 'Activities / what we did', rows: 5,
                    placeholder: 'Starter, main teaching, practice, wrap-up — with timings if useful…',
                  },
                  {
                    field: 'assessment', label: 'Assessment', rows: 3,
                    placeholder: 'Questions, tasks or homework that check understanding…',
                  },
                  {
                    field: 'notes', label: 'Notes', rows: 4,
                    placeholder: draft.kind === 'plan'
                      ? 'Materials, examples, misconceptions to watch for…'
                      : 'How it went, what to revisit next lesson…',
                  },
                ].map(({ field, label, rows, placeholder }) => (
                  <div key={field}>
                    <label htmlFor={`lesson-tool-${field}`} className={labelClass}>{label}</label>
                    <textarea
                      id={`lesson-tool-${field}`}
                      value={draft[field]}
                      rows={rows}
                      maxLength={LESSON_FIELD_LIMITS[field]}
                      onChange={(e) => setDraft((d) => ({ ...d, [field]: e.target.value }))}
                      placeholder={placeholder}
                      className={`${inputClass} leading-relaxed resize-y`}
                    />
                  </div>
                ))}

                <div className="flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
                  <button
                    type="button"
                    onClick={closeForm}
                    className="min-h-[44px] rounded-xl border border-concept-deep/15 hover:border-concept-deep px-5 font-heading text-[11px] font-bold uppercase tracking-wider text-concept-ink transition-colors"
                  >
                    Discard draft
                  </button>
                  <button
                    type="submit"
                    className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-concept-green hover:bg-concept-deep text-white px-6 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors"
                  >
                    <Save className="w-4 h-4" /> Save {draft.kind === 'plan' ? 'lesson plan' : 'lesson note'}
                  </button>
                </div>
              </form>
            )}

            {items.length === 0 && !formOpen ? (
              <div className="rounded-[1.5rem] border border-dashed border-concept-deep/20 bg-concept-mist/40 px-5 py-10 text-center space-y-3">
                <BookOpen className="w-8 h-8 text-concept-green mx-auto" />
                <p className="font-heading font-bold text-concept-deep">No lesson plans or notes yet</p>
                <p className="font-sans text-xs text-concept-ink/60 max-w-md mx-auto leading-relaxed">
                  Plan a lesson before you teach it, or note what happened after — objectives,
                  activities, assessment and your own notes, kept together per class.
                </p>
                <button
                  type="button"
                  onClick={() => openForm('plan')}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-concept-green hover:bg-concept-deep text-white px-5 font-heading text-[11px] font-bold uppercase tracking-wider transition-colors"
                >
                  <Plus className="w-4 h-4" /> Create your first lesson plan
                </button>
              </div>
            ) : visible.length === 0 ? (
              <p className="rounded-[1.5rem] border border-concept-deep/10 bg-concept-mist/40 px-5 py-8 text-center font-sans text-xs text-concept-ink/60">
                Nothing matches {query ? `“${query}”` : 'this filter'} — try a different search or filter.
              </p>
            ) : (
              <ul className="space-y-3">
                {visible.map((item) => {
                  const expanded = expandedId === item.id;
                  const preview = item.objectives || item.activities || item.notes;
                  return (
                    <li key={item.id} className="rounded-[1.5rem] border border-concept-deep/10 bg-white p-4 sm:p-5 shadow-sm">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[9px] font-bold uppercase tracking-wider ${
                            item.kind === 'plan' ? 'bg-concept-green/10 text-concept-green' : 'bg-concept-gold/15 text-concept-deep'
                          }`}>
                            {item.kind === 'plan' ? <ClipboardList className="w-3 h-3" /> : <NotebookPen className="w-3 h-3" />}
                            {item.kind === 'plan' ? 'Lesson plan' : 'Lesson note'}
                          </span>
                          <h4 className="font-heading font-bold text-sm sm:text-base text-concept-deep mt-1.5 break-words">{item.title}</h4>
                          <p className="font-sans text-[11px] text-concept-ink/55 mt-0.5">
                            {[item.subject, item.classLevel].filter(Boolean).join(' · ')}
                            {(item.subject || item.classLevel) && item.updatedAt ? ' · ' : ''}
                            {item.updatedAt ? `Updated ${formatUpdated(item.updatedAt)}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setExpandedId(expanded ? null : item.id)}
                          aria-expanded={expanded}
                          className="min-h-[44px] shrink-0 rounded-full px-3 font-heading text-[10px] font-bold uppercase tracking-wider text-concept-green hover:bg-concept-green/5 transition-colors"
                        >
                          {expanded ? 'Hide' : 'Open'}
                        </button>
                      </div>

                      {!expanded && preview && (
                        <p className="font-sans text-xs text-concept-ink/65 leading-relaxed mt-2 line-clamp-2 whitespace-pre-line">{preview}</p>
                      )}

                      {expanded && (
                        <div className="mt-3 space-y-3 border-t border-concept-deep/5 pt-3">
                          {[
                            ['Objectives', item.objectives],
                            ['Activities', item.activities],
                            ['Assessment', item.assessment],
                            ['Notes', item.notes],
                          ].filter(([, value]) => value?.trim()).map(([label, value]) => (
                            <div key={label}>
                              <span className={labelClass}>{label}</span>
                              <p className="font-sans text-xs sm:text-sm text-concept-ink/80 leading-relaxed whitespace-pre-line break-words">{value}</p>
                            </div>
                          ))}
                          {![item.objectives, item.activities, item.assessment, item.notes].some((v) => v?.trim()) && (
                            <p className="font-sans text-xs text-concept-ink/50">Only a title so far — edit to add objectives, activities, assessment and notes.</p>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 mt-4">
                        <button
                          type="button"
                          onClick={() => openForm(item.kind, item)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-concept-green hover:bg-concept-deep text-white px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDuplicate(item)}
                          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-concept-deep/15 hover:border-concept-green text-concept-deep px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
                        >
                          <Copy className="w-3.5 h-3.5" /> Duplicate
                        </button>
                        {confirmDeleteId === item.id ? (
                          <>
                            <span className="font-sans text-[11px] text-rose-800">Delete “{item.title}” for good?</span>
                            <button
                              type="button"
                              onClick={() => handleDelete(item)}
                              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" /> Yes, delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="min-h-[44px] rounded-xl border border-concept-deep/15 px-4 font-heading text-[10px] font-bold uppercase tracking-wider text-concept-ink transition-colors"
                            >
                              Keep it
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 hover:border-rose-400 text-rose-700 px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------
// Stationary whiteboard: a fixed logical canvas (1600×1000) whose CSS
// box scales to the screen. The bitmap never resizes, so rotating a
// phone or resizing the window cannot crop or blur the drawing, and
// pointer coordinates are scaled into logical space (canvasPoint).
// Every finished stroke/text/undo/clear autosaves a PNG data URL to
// this teacher's localStorage entry, so the board is exactly as left
// after a reload, a tab discard, or switching dashboard tabs.
// ------------------------------------------------------------------

const BOARD_WIDTH = 1600;
const BOARD_HEIGHT = 1000;
const BOARD_COLORS = [
  { value: '#1A1A1A', label: 'Black' },
  { value: '#104760', label: 'Deep blue' },
  { value: '#33A8DC', label: 'Sky blue' },
  { value: '#DC6733', label: 'Orange' },
  { value: '#C81E1E', label: 'Red' },
  { value: '#15803D', label: 'Green' },
];
const BRUSH_SIZES = [
  { value: 3, label: 'Fine', textPx: 30 },
  { value: 6, label: 'Medium', textPx: 42 },
  { value: 12, label: 'Bold', textPx: 58 },
];
const MAX_UNDO_SNAPSHOTS = 15;

function StationaryWhiteboard({ teacherId }) {
  const canvasRef = useRef(null);
  const drawingRef = useRef(null); // { pointerId, last, lastMid }
  const undoStackRef = useRef([]);
  const interactedRef = useRef(false);
  const dirtyRef = useRef(false);
  const [tool, setTool] = useState('pen'); // 'pen' | 'eraser' | 'text'
  const [color, setColor] = useState(BOARD_COLORS[0].value);
  const [brush, setBrush] = useState(6);
  const [textValue, setTextValue] = useState('');
  const [canUndo, setCanUndo] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [status, setStatus] = useState('Board ready — draw with mouse, finger or stylus.');
  const [statusError, setStatusError] = useState(false);

  const setBoardStatus = (message, isError = false) => {
    setStatus(message);
    setStatusError(isError);
  };

  const snapshot = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      undoStackRef.current.push(canvas.toDataURL('image/png'));
      if (undoStackRef.current.length > MAX_UNDO_SNAPSHOTS) undoStackRef.current.shift();
      setCanUndo(true);
    } catch {
      // Snapshot failure only costs undo, never the drawing itself.
    }
  }, []);

  const autosave = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let dataUrl;
    try {
      dataUrl = canvas.toDataURL('image/png');
    } catch {
      setBoardStatus('Could not save the board on this device. Download the PNG to keep it.', true);
      return;
    }
    const result = saveWhiteboard(teacherId, dataUrl);
    if (result.ok) {
      dirtyRef.current = false;
      setBoardStatus(`Saved on this device · ${formatUpdated(result.updatedAt)} — it will be here when you come back.`);
    } else {
      dirtyRef.current = true;
      setBoardStatus(
        result.error === 'too-large'
          ? 'This board is too detailed to autosave in browser storage. Download the PNG to keep it.'
          : 'Could not autosave (browser storage is full or blocked). Download the PNG to keep this board.',
        true,
      );
    }
  }, [teacherId]);

  // Restore the saved board for this teacher. If the teacher starts
  // drawing before the saved image decodes, their stroke wins — the
  // restore never paints over fresh work.
  useEffect(() => {
    interactedRef.current = false;
    dirtyRef.current = false;
    undoStackRef.current = [];
    setCanUndo(false);
    setConfirmClear(false);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return undefined;
    ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    const saved = loadWhiteboard(teacherId);
    if (!saved) {
      setBoardStatus('Blank board — draw with mouse, finger or stylus. It autosaves on this device.');
      return undefined;
    }
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled || interactedRef.current) return;
      ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      ctx.drawImage(img, 0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      setBoardStatus(`Restored your saved board${saved.updatedAt ? ` from ${formatUpdated(saved.updatedAt)}` : ''} — exactly as you left it.`);
    };
    img.onerror = () => {
      if (!cancelled) setBoardStatus('Your saved board could not be read, so this is a blank board.', true);
    };
    img.src = saved.dataUrl;
    return () => { cancelled = true; };
  }, [teacherId]);

  // Last-chance save when the tab is hidden/discarded mid-lesson.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current) autosave();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [autosave]);

  const pointFromEvent = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    return canvasPoint({
      clientX: e.clientX,
      clientY: e.clientY,
      rect: canvas.getBoundingClientRect(),
      canvasWidth: BOARD_WIDTH,
      canvasHeight: BOARD_HEIGHT,
    });
  };

  const strokeStyle = (ctx) => {
    const size = clampBrushSize(brush);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.fillStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = size * 4;
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = size;
    }
  };

  const placeText = (point) => {
    const text = textValue.trim();
    if (!text) {
      setBoardStatus('Type the text first, then tap the board where it should go.', true);
      return;
    }
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    snapshot();
    interactedRef.current = true;
    const textPx = BRUSH_SIZES.find((b) => b.value === brush)?.textPx || 42;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = color;
    ctx.font = `600 ${textPx}px Inter, system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.fillText(text.slice(0, 120), point.x, point.y, BOARD_WIDTH - point.x - 8);
    dirtyRef.current = true;
    autosave();
  };

  const onPointerDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const point = pointFromEvent(e);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!point || !canvas || !ctx) return;
    e.preventDefault();
    setConfirmClear(false);
    if (tool === 'text') {
      placeText(point);
      return;
    }
    snapshot();
    interactedRef.current = true;
    try { canvas.setPointerCapture(e.pointerId); } catch { /* older browsers */ }
    strokeStyle(ctx);
    // A tap with no movement still leaves a dot.
    ctx.beginPath();
    ctx.arc(point.x, point.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    drawingRef.current = { pointerId: e.pointerId, last: point, lastMid: point };
    dirtyRef.current = true;
  };

  const onPointerMove = (e) => {
    const drawing = drawingRef.current;
    if (!drawing || drawing.pointerId !== e.pointerId) return;
    const point = pointFromEvent(e);
    const ctx = canvasRef.current?.getContext('2d');
    if (!point || !ctx) return;
    e.preventDefault();
    strokeStyle(ctx);
    const mid = { x: (drawing.last.x + point.x) / 2, y: (drawing.last.y + point.y) / 2 };
    ctx.beginPath();
    ctx.moveTo(drawing.lastMid.x, drawing.lastMid.y);
    ctx.quadraticCurveTo(drawing.last.x, drawing.last.y, mid.x, mid.y);
    ctx.stroke();
    drawing.last = point;
    drawing.lastMid = mid;
  };

  const endStroke = (e) => {
    const drawing = drawingRef.current;
    if (!drawing || drawing.pointerId !== e.pointerId) return;
    drawingRef.current = null;
    autosave();
  };

  const handleUndo = () => {
    const previous = undoStackRef.current.pop();
    setCanUndo(undoStackRef.current.length > 0);
    const ctx = canvasRef.current?.getContext('2d');
    if (!previous || !ctx) return;
    interactedRef.current = true;
    const img = new Image();
    img.onload = () => {
      ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      ctx.drawImage(img, 0, 0, BOARD_WIDTH, BOARD_HEIGHT);
      dirtyRef.current = true;
      autosave();
    };
    img.src = previous;
  };

  const handleClear = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    snapshot();
    interactedRef.current = true;
    ctx.clearRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    clearWhiteboard(teacherId);
    dirtyRef.current = false;
    setConfirmClear(false);
    setBoardStatus('Board cleared. Undo can still bring it back until you leave this tab.');
  };

  const handleDownload = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const out = document.createElement('canvas');
    out.width = BOARD_WIDTH;
    out.height = BOARD_HEIGHT;
    const ctx = out.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, BOARD_WIDTH, BOARD_HEIGHT);
    ctx.drawImage(canvas, 0, 0);
    out.toBlob((blob) => {
      if (blob) downloadBlob(blob, 'eduvistar-whiteboard.png');
    }, 'image/png');
  };

  const toolButton = (id, label, Icon) => (
    <button
      type="button"
      aria-pressed={tool === id}
      onClick={() => setTool(id)}
      className={`min-h-[44px] inline-flex items-center gap-1.5 rounded-xl px-3.5 font-heading text-[10px] font-bold uppercase tracking-wider border transition-colors ${
        tool === id
          ? 'bg-concept-green text-white border-concept-green'
          : 'border-concept-deep/15 text-concept-deep hover:border-concept-green'
      }`}
    >
      <Icon className="w-4 h-4" /> {label}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {toolButton('pen', 'Pen', PenLine)}
        {toolButton('eraser', 'Eraser', Eraser)}
        {toolButton('text', 'Text', Type)}
        <span className="mx-1 hidden sm:inline-block h-6 w-px bg-concept-deep/10" aria-hidden="true" />
        <div className="flex items-center gap-1.5" role="group" aria-label="Pen colour">
          {BOARD_COLORS.map((c) => (
            <button
              key={c.value}
              type="button"
              aria-label={`${c.label} pen`}
              aria-pressed={color === c.value && tool !== 'eraser'}
              onClick={() => { setColor(c.value); if (tool === 'eraser') setTool('pen'); }}
              className={`h-11 w-11 sm:h-9 sm:w-9 rounded-full border-2 transition-transform ${
                color === c.value ? 'border-concept-deep scale-110' : 'border-black/10 hover:scale-105'
              }`}
              style={{ backgroundColor: c.value }}
            />
          ))}
        </div>
        <span className="mx-1 hidden sm:inline-block h-6 w-px bg-concept-deep/10" aria-hidden="true" />
        <div className="flex items-center gap-1.5" role="group" aria-label="Brush size">
          {BRUSH_SIZES.map((b) => (
            <button
              key={b.value}
              type="button"
              aria-pressed={brush === b.value}
              onClick={() => setBrush(b.value)}
              className={`min-h-[44px] rounded-xl px-3 font-heading text-[10px] font-bold uppercase tracking-wider border transition-colors ${
                brush === b.value
                  ? 'bg-concept-deep text-white border-concept-deep'
                  : 'border-concept-deep/15 text-concept-deep hover:border-concept-green'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>

      {tool === 'text' && (
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          <input
            value={textValue}
            maxLength={120}
            onChange={(e) => setTextValue(e.target.value)}
            placeholder="Type text, then tap the board to place it"
            aria-label="Text to place on the whiteboard"
            className={`${inputClass} flex-1`}
          />
          <p className="font-sans text-[11px] text-concept-ink/60 shrink-0">
            Placed in the selected colour and size. Tap again to place another copy.
          </p>
        </div>
      )}

      <div className="rounded-[1.5rem] border-2 border-concept-deep/15 bg-white shadow-inner overflow-hidden">
        <canvas
          ref={canvasRef}
          width={BOARD_WIDTH}
          height={BOARD_HEIGHT}
          role="img"
          aria-label="Whiteboard. Draw with mouse, finger or stylus; your board autosaves on this device."
          className="block w-full aspect-[8/5] touch-none select-none cursor-crosshair bg-white"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={endStroke}
          onPointerCancel={endStroke}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleUndo}
          disabled={!canUndo}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-concept-deep/15 hover:border-concept-green text-concept-deep px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors disabled:opacity-40 disabled:pointer-events-none"
        >
          <Undo2 className="w-4 h-4" /> Undo
        </button>
        <button
          type="button"
          onClick={handleDownload}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-concept-green hover:bg-concept-deep text-white px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
        >
          <Download className="w-4 h-4" /> Download PNG
        </button>
        {confirmClear ? (
          <>
            <span className="font-sans text-[11px] text-rose-800">Clear the whole board?</span>
            <button
              type="button"
              onClick={handleClear}
              className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
            >
              <Trash2 className="w-4 h-4" /> Yes, clear
            </button>
            <button
              type="button"
              onClick={() => setConfirmClear(false)}
              className="min-h-[44px] rounded-xl border border-concept-deep/15 px-4 font-heading text-[10px] font-bold uppercase tracking-wider text-concept-ink transition-colors"
            >
              Keep board
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            className="min-h-[44px] inline-flex items-center gap-1.5 rounded-xl border border-rose-200 hover:border-rose-400 text-rose-700 px-4 font-heading text-[10px] font-bold uppercase tracking-wider transition-colors"
          >
            <Trash2 className="w-4 h-4" /> Clear board
          </button>
        )}
        <p
          role="status"
          className={`font-sans text-[11px] leading-relaxed sm:ml-auto ${statusError ? 'text-rose-700 font-bold' : 'text-concept-ink/55'}`}
        >
          {status}
        </p>
      </div>
    </div>
  );
}
