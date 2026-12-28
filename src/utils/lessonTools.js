// Teacher Lesson Tools — lesson plans, lesson notes and the stationary
// whiteboard (28 Dec 2026).
//
// Persistence decision: there is no server endpoint or collection for a
// teacher's own lesson plans/notes (the only notes API,
// POST /api/sessions/notes, writes post-lesson notes onto ONE booked
// session for the parent report — a different thing). Rather than invent
// a new server collection inside this change, plans/notes and the
// whiteboard persist in localStorage, keyed PER TEACHER account, and the
// UI says so plainly: saved on this device/browser only, not synced to
// EduVistar servers or other devices. The shapes below are versioned so
// a future server sync can lift them as-is.
//
// Two separate entries per teacher:
//   eduvistar_lesson_tools_v1:<teacherId>  { v, teacherId, items, draft }
//   eduvistar_whiteboard_v1:<teacherId>    { v, teacherId, dataUrl, updatedAt }
// Separate so a large whiteboard PNG can never block saving a plan, and
// clearing the board never touches plans. Everything is defensive:
// corrupt/wrong-version/foreign-teacher storage reads as "nothing saved"
// and nothing here throws. Storage is injectable for tests.

export const LESSON_TOOLS_VERSION = 1;
export const LESSON_KINDS = ['plan', 'note'];

// Field caps: generous for real lesson writing, bounded so one runaway
// paste cannot fill the browser quota and silently break saving.
export const LESSON_FIELD_LIMITS = {
  title: 160,
  subject: 80,
  classLevel: 80,
  objectives: 4000,
  activities: 8000,
  assessment: 4000,
  notes: 8000,
};
export const MAX_LESSON_ITEMS = 200;
// ~3.5M chars of base64 ≈ 2.6 MB of PNG — under the typical 5 MB
// per-origin localStorage quota with room for plans beside it.
export const MAX_WHITEBOARD_DATA_URL_CHARS = 3_500_000;

function defaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

// The storage key segment for a teacher. Uids/emails are kept readable
// but stripped of anything that could blur one teacher's key into
// another's; an absent identity falls back to a single local bucket
// (the dashboard only renders for a signed-in teacher, so this is a
// safety net, not a normal path).
export function lessonToolsTeacherKey(teacherId) {
  const raw = typeof teacherId === 'string' ? teacherId.trim() : '';
  const safe = raw.replace(/[^A-Za-z0-9@._-]/g, '_').slice(0, 128);
  return safe || 'local-teacher';
}

export function lessonToolsStorageKey(teacherId) {
  return `eduvistar_lesson_tools_v1:${lessonToolsTeacherKey(teacherId)}`;
}

export function whiteboardStorageKey(teacherId) {
  return `eduvistar_whiteboard_v1:${lessonToolsTeacherKey(teacherId)}`;
}

function cleanField(value, limit) {
  return typeof value === 'string' ? value.slice(0, limit) : '';
}

export function emptyLessonDraft(kind = 'plan') {
  return {
    id: null,
    kind: LESSON_KINDS.includes(kind) ? kind : 'plan',
    title: '',
    subject: '',
    classLevel: '',
    objectives: '',
    activities: '',
    assessment: '',
    notes: '',
  };
}

// Normalize any input (form state or stored JSON) into a lesson item, or
// null when it cannot be one (no id / no title). `now`/`makeId` are
// injectable so tests are deterministic; the component passes neither.
export function normalizeLessonItem(input, { now = Date.now(), makeId } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const title = cleanField(input.title, LESSON_FIELD_LIMITS.title).trim();
  if (!title) return null;
  const id = typeof input.id === 'string' && input.id
    ? input.id.slice(0, 80)
    : (typeof makeId === 'function' ? makeId() : null);
  if (!id) return null;
  const createdAt = Number.isFinite(input.createdAt) ? input.createdAt : now;
  const updatedAt = Number.isFinite(input.updatedAt) ? input.updatedAt : now;
  return {
    id,
    kind: LESSON_KINDS.includes(input.kind) ? input.kind : 'plan',
    title,
    subject: cleanField(input.subject, LESSON_FIELD_LIMITS.subject).trim(),
    classLevel: cleanField(input.classLevel, LESSON_FIELD_LIMITS.classLevel).trim(),
    objectives: cleanField(input.objectives, LESSON_FIELD_LIMITS.objectives),
    activities: cleanField(input.activities, LESSON_FIELD_LIMITS.activities),
    assessment: cleanField(input.assessment, LESSON_FIELD_LIMITS.assessment),
    notes: cleanField(input.notes, LESSON_FIELD_LIMITS.notes),
    createdAt,
    updatedAt,
  };
}

// Form validation the UI shows inline. Only the title is required — a
// half-written plan the teacher wants to keep is still worth saving.
export function validateLessonDraft(draft) {
  const errors = {};
  if (!draft || typeof draft.title !== 'string' || !draft.title.trim()) {
    errors.title = 'Give it a title first — e.g. “Fractions: adding unlike denominators”.';
  }
  return errors;
}

export function sortLessonItems(items) {
  return [...(Array.isArray(items) ? items : [])].sort(
    (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0) || String(a.title).localeCompare(String(b.title)),
  );
}

// Insert or replace by id, newest first, capped. Returns a new array.
export function upsertLessonItem(items, item) {
  const list = Array.isArray(items) ? items.filter((i) => i && i.id !== item.id) : [];
  return sortLessonItems([item, ...list]).slice(0, MAX_LESSON_ITEMS);
}

export function removeLessonItem(items, id) {
  return (Array.isArray(items) ? items : []).filter((i) => i && i.id !== id);
}

// Kind filter ('all' | 'plan' | 'note') + free-text search across the
// fields a teacher would search by.
export function filterLessonItems(items, { kind = 'all', query = '' } = {}) {
  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  return sortLessonItems(items).filter((item) => {
    if (kind !== 'all' && item.kind !== kind) return false;
    if (!q) return true;
    const haystack = [item.title, item.subject, item.classLevel, item.objectives, item.activities, item.assessment, item.notes]
      .join('\n')
      .toLowerCase();
    return haystack.includes(q);
  });
}

// A draft worth restoring after a reload: any typed content at all.
export function draftHasContent(draft) {
  if (!draft || typeof draft !== 'object') return false;
  return ['title', 'subject', 'classLevel', 'objectives', 'activities', 'assessment', 'notes']
    .some((field) => typeof draft[field] === 'string' && draft[field].trim());
}

function normalizeDraft(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const draft = {
    ...emptyLessonDraft(raw.kind),
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : null,
    title: cleanField(raw.title, LESSON_FIELD_LIMITS.title),
    subject: cleanField(raw.subject, LESSON_FIELD_LIMITS.subject),
    classLevel: cleanField(raw.classLevel, LESSON_FIELD_LIMITS.classLevel),
    objectives: cleanField(raw.objectives, LESSON_FIELD_LIMITS.objectives),
    activities: cleanField(raw.activities, LESSON_FIELD_LIMITS.activities),
    assessment: cleanField(raw.assessment, LESSON_FIELD_LIMITS.assessment),
    notes: cleanField(raw.notes, LESSON_FIELD_LIMITS.notes),
  };
  return draftHasContent(draft) ? draft : null;
}

// Parse the stored root. Anything unusable — corrupt JSON, wrong
// version, another teacher's entry — reads as an empty store.
export function parseLessonTools(raw, teacherId) {
  const empty = { items: [], draft: null };
  if (typeof raw !== 'string' || !raw) return empty;
  let root;
  try {
    root = JSON.parse(raw);
  } catch {
    return empty;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return empty;
  if (root.v !== LESSON_TOOLS_VERSION) return empty;
  if (root.teacherId !== lessonToolsTeacherKey(teacherId)) return empty;
  const seen = new Set();
  const items = [];
  for (const entry of Array.isArray(root.items) ? root.items : []) {
    const item = normalizeLessonItem(entry);
    if (!item || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
    if (items.length >= MAX_LESSON_ITEMS) break;
  }
  return { items: sortLessonItems(items), draft: normalizeDraft(root.draft) };
}

export function loadLessonTools(teacherId, storage = defaultStorage()) {
  if (!storage) return { items: [], draft: null };
  try {
    return parseLessonTools(storage.getItem(lessonToolsStorageKey(teacherId)), teacherId);
  } catch {
    return { items: [], draft: null };
  }
}

// Returns { ok } — ok:false means the write did not land (quota /
// private mode / no storage) and the UI must say so rather than claim
// the plan is saved.
export function saveLessonTools(teacherId, { items = [], draft = null } = {}, storage = defaultStorage()) {
  if (!storage) return { ok: false, error: 'unavailable' };
  const root = {
    v: LESSON_TOOLS_VERSION,
    teacherId: lessonToolsTeacherKey(teacherId),
    items: sortLessonItems(items).slice(0, MAX_LESSON_ITEMS),
    draft: normalizeDraft(draft),
    updatedAt: Date.now(),
  };
  try {
    storage.setItem(lessonToolsStorageKey(teacherId), JSON.stringify(root));
    return { ok: true };
  } catch {
    return { ok: false, error: 'quota' };
  }
}

// ------------------------------------------------------------------
// Whiteboard
// ------------------------------------------------------------------

export function isValidWhiteboardDataUrl(dataUrl) {
  return typeof dataUrl === 'string'
    && dataUrl.startsWith('data:image/png;base64,')
    && dataUrl.length > 'data:image/png;base64,'.length
    && dataUrl.length <= MAX_WHITEBOARD_DATA_URL_CHARS;
}

export function parseWhiteboard(raw, teacherId) {
  if (typeof raw !== 'string' || !raw) return null;
  let root;
  try {
    root = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!root || typeof root !== 'object' || Array.isArray(root)) return null;
  if (root.v !== LESSON_TOOLS_VERSION) return null;
  if (root.teacherId !== lessonToolsTeacherKey(teacherId)) return null;
  if (!isValidWhiteboardDataUrl(root.dataUrl)) return null;
  return {
    dataUrl: root.dataUrl,
    updatedAt: Number.isFinite(root.updatedAt) ? root.updatedAt : null,
  };
}

export function loadWhiteboard(teacherId, storage = defaultStorage()) {
  if (!storage) return null;
  try {
    return parseWhiteboard(storage.getItem(whiteboardStorageKey(teacherId)), teacherId);
  } catch {
    return null;
  }
}

export function saveWhiteboard(teacherId, dataUrl, storage = defaultStorage()) {
  if (!storage) return { ok: false, error: 'unavailable' };
  if (!isValidWhiteboardDataUrl(dataUrl)) return { ok: false, error: 'too-large' };
  const updatedAt = Date.now();
  try {
    storage.setItem(whiteboardStorageKey(teacherId), JSON.stringify({
      v: LESSON_TOOLS_VERSION,
      teacherId: lessonToolsTeacherKey(teacherId),
      dataUrl,
      updatedAt,
    }));
    return { ok: true, updatedAt };
  } catch {
    return { ok: false, error: 'quota' };
  }
}

export function clearWhiteboard(teacherId, storage = defaultStorage()) {
  if (!storage) return { ok: false, error: 'unavailable' };
  try {
    storage.removeItem(whiteboardStorageKey(teacherId));
    return { ok: true };
  } catch {
    return { ok: false, error: 'unavailable' };
  }
}

// Map a pointer position (client coords) into the board's fixed logical
// canvas coordinates. The canvas bitmap never resizes with the screen —
// only its CSS box does — so a drawing survives rotation/resize and a
// phone tap lands where the finger is. Returns null for a degenerate box.
export function canvasPoint({ clientX, clientY, rect, canvasWidth, canvasHeight } = {}) {
  if (!rect || !(rect.width > 0) || !(rect.height > 0)) return null;
  if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return null;
  const x = ((clientX - rect.left) / rect.width) * canvasWidth;
  const y = ((clientY - rect.top) / rect.height) * canvasHeight;
  return {
    x: Math.min(Math.max(x, 0), canvasWidth),
    y: Math.min(Math.max(y, 0), canvasHeight),
  };
}

export function clampBrushSize(size) {
  const n = Number(size);
  if (!Number.isFinite(n)) return 6;
  return Math.min(Math.max(Math.round(n), 1), 64);
}
