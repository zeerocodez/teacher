// Teacher Lesson Tools (28 Dec 2026): lesson plans, lesson notes and
// the stationary whiteboard.
//
// Pinned here:
//  - plans/notes CRUD helpers (normalize/validate/upsert/remove/filter)
//    with field caps and title required;
//  - per-teacher localStorage persistence: one teacher never reads
//    another's plans or board, corrupt/wrong-version storage reads as
//    empty, quota failure reports ok:false instead of claiming saved;
//  - the in-progress draft round-trips (reload mid-writing) and an
//    empty draft is not stored;
//  - whiteboard data-URL validation (PNG only, size-capped) and
//    save/load/clear;
//  - pointer→canvas coordinate scaling (phone tap lands where the
//    finger is, clamped to the board);
//  - wiring: TeacherDashboard nav/section + continuity tab allowlist,
//    and the honest "saved on this device only" copy (no sync claim).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const {
  LESSON_FIELD_LIMITS,
  MAX_WHITEBOARD_DATA_URL_CHARS,
  canvasPoint,
  clampBrushSize,
  clearWhiteboard,
  draftHasContent,
  emptyLessonDraft,
  filterLessonItems,
  isValidWhiteboardDataUrl,
  lessonToolsStorageKey,
  lessonToolsTeacherKey,
  loadLessonTools,
  loadWhiteboard,
  normalizeLessonItem,
  parseLessonTools,
  parseWhiteboard,
  removeLessonItem,
  saveLessonTools,
  saveWhiteboard,
  upsertLessonItem,
  validateLessonDraft,
  whiteboardStorageKey,
} = await import('../src/utils/lessonTools.js');

const fakeStorage = () => {
  const map = new Map();
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
};

const plan = (overrides = {}) => normalizeLessonItem({
  id: 'p1',
  kind: 'plan',
  title: 'Fractions: adding unlike denominators',
  subject: 'Mathematics',
  classLevel: 'Primary 5',
  objectives: 'Add fractions with unlike denominators',
  activities: 'Starter, worked examples, practice',
  assessment: 'Exit ticket: 3 questions',
  notes: 'Watch for adding denominators straight across',
  createdAt: 1000,
  updatedAt: 2000,
  ...overrides,
});

// ── Item helpers ────────────────────────────────────────────────────

test('normalize: trims, keeps fields, defaults kind to plan', () => {
  const item = normalizeLessonItem({ id: 'x', kind: 'bogus', title: '  Waves  ', subject: ' Physics ' });
  assert.equal(item.title, 'Waves');
  assert.equal(item.subject, 'Physics');
  assert.equal(item.kind, 'plan');
  assert.equal(item.objectives, '');
});

test('normalize: no title or no id (and no makeId) is not an item', () => {
  assert.equal(normalizeLessonItem({ id: 'x', title: '   ' }), null);
  assert.equal(normalizeLessonItem({ title: 'Waves' }), null);
  assert.equal(normalizeLessonItem(null), null);
  assert.equal(normalizeLessonItem('Waves'), null);
  const made = normalizeLessonItem({ title: 'Waves' }, { makeId: () => 'made-1', now: 42 });
  assert.equal(made.id, 'made-1');
  assert.equal(made.createdAt, 42);
  assert.equal(made.updatedAt, 42);
});

test('normalize: fields are capped so one paste cannot fill the quota', () => {
  const item = plan({ title: 't'.repeat(500), activities: 'a'.repeat(50000) });
  assert.equal(item.title.length, LESSON_FIELD_LIMITS.title);
  assert.equal(item.activities.length, LESSON_FIELD_LIMITS.activities);
});

test('validate: only the title is required', () => {
  assert.deepEqual(validateLessonDraft(emptyLessonDraft('plan')), {
    title: 'Give it a title first — e.g. “Fractions: adding unlike denominators”.',
  });
  assert.deepEqual(validateLessonDraft({ ...emptyLessonDraft('note'), title: 'Covered waves' }), {});
});

test('upsert replaces by id and sorts newest first; remove deletes', () => {
  const older = plan({ id: 'a', title: 'Older', updatedAt: 100 });
  const newer = plan({ id: 'b', title: 'Newer', updatedAt: 300 });
  let items = upsertLessonItem([older], newer);
  assert.deepEqual(items.map((i) => i.id), ['b', 'a']);
  items = upsertLessonItem(items, plan({ id: 'a', title: 'Older, edited', updatedAt: 400 }));
  assert.deepEqual(items.map((i) => i.id), ['a', 'b']);
  assert.equal(items.length, 2, 'edit replaces, never duplicates');
  assert.deepEqual(removeLessonItem(items, 'a').map((i) => i.id), ['b']);
  assert.deepEqual(removeLessonItem(null, 'a'), []);
});

test('filter: kind chips and search across fields', () => {
  const items = [
    plan({ id: 'p', kind: 'plan' }),
    plan({ id: 'n', kind: 'note', title: 'Waves recap', subject: 'Physics', objectives: '', notes: 'Echo examples landed well' }),
  ];
  assert.deepEqual(filterLessonItems(items, { kind: 'plan' }).map((i) => i.id), ['p']);
  assert.deepEqual(filterLessonItems(items, { kind: 'note' }).map((i) => i.id), ['n']);
  assert.deepEqual(filterLessonItems(items, { query: 'physics' }).map((i) => i.id), ['n']);
  assert.deepEqual(filterLessonItems(items, { query: 'DENOMINATORS' }).map((i) => i.id), ['p']);
  assert.deepEqual(filterLessonItems(items, { query: 'geography' }), []);
});

// ── Persistence: plans/notes + draft ────────────────────────────────

test('plans round-trip per teacher; another teacher reads empty', () => {
  const storage = fakeStorage();
  assert.equal(saveLessonTools('teacher-1', { items: [plan()], draft: null }, storage).ok, true);
  const loaded = loadLessonTools('teacher-1', storage);
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].title, 'Fractions: adding unlike denominators');
  assert.equal(loaded.draft, null);
  assert.deepEqual(loadLessonTools('teacher-2', storage), { items: [], draft: null });
  assert.notEqual(lessonToolsStorageKey('teacher-1'), lessonToolsStorageKey('teacher-2'));
});

test('draft round-trips for reload-mid-writing; empty draft is dropped', () => {
  const storage = fakeStorage();
  const draft = { ...emptyLessonDraft('note'), title: 'Half-written', notes: 'remember the echo demo' };
  assert.equal(draftHasContent(draft), true);
  assert.equal(draftHasContent(emptyLessonDraft('plan')), false);
  saveLessonTools('t1', { items: [], draft }, storage);
  assert.equal(loadLessonTools('t1', storage).draft.title, 'Half-written');
  saveLessonTools('t1', { items: [], draft: emptyLessonDraft('plan') }, storage);
  assert.equal(loadLessonTools('t1', storage).draft, null);
});

test('corrupt / wrong-version / foreign storage reads as empty, never throws', () => {
  assert.deepEqual(parseLessonTools('not json', 't1'), { items: [], draft: null });
  assert.deepEqual(parseLessonTools('[]', 't1'), { items: [], draft: null });
  assert.deepEqual(parseLessonTools(JSON.stringify({ v: 99, teacherId: 't1', items: [plan()] }), 't1'), { items: [], draft: null });
  assert.deepEqual(parseLessonTools(JSON.stringify({ v: 1, teacherId: 'someone-else', items: [plan()] }), 't1'), { items: [], draft: null });
  assert.deepEqual(parseLessonTools(null, 't1'), { items: [], draft: null });
  // Duplicate ids in storage collapse to one.
  const dup = parseLessonTools(JSON.stringify({ v: 1, teacherId: 't1', items: [plan(), plan()] }), 't1');
  assert.equal(dup.items.length, 1);
});

test('quota/blocked storage reports ok:false instead of claiming saved', () => {
  const blocked = {
    getItem: () => { throw new Error('blocked'); },
    setItem: () => { throw new Error('quota'); },
    removeItem: () => { throw new Error('blocked'); },
  };
  assert.deepEqual(saveLessonTools('t1', { items: [plan()] }, blocked), { ok: false, error: 'quota' });
  assert.deepEqual(loadLessonTools('t1', blocked), { items: [], draft: null });
  assert.deepEqual(saveLessonTools('t1', { items: [] }, null), { ok: false, error: 'unavailable' });
});

test('teacher key: identity is sanitized, absent identity falls back', () => {
  assert.equal(lessonToolsTeacherKey(' uid/with spaces '), 'uid_with_spaces');
  assert.equal(lessonToolsTeacherKey(''), 'local-teacher');
  assert.equal(lessonToolsTeacherKey(undefined), 'local-teacher');
  assert.equal(lessonToolsTeacherKey('a@b.com'), 'a@b.com');
});

// ── Whiteboard persistence ──────────────────────────────────────────

const PNG = 'data:image/png;base64,iVBORw0KGgo=';

test('whiteboard: save/load/clear round-trip, per teacher', () => {
  const storage = fakeStorage();
  const saved = saveWhiteboard('teacher-1', PNG, storage);
  assert.equal(saved.ok, true);
  assert.equal(loadWhiteboard('teacher-1', storage).dataUrl, PNG);
  assert.equal(loadWhiteboard('teacher-1', storage).updatedAt, saved.updatedAt);
  assert.equal(loadWhiteboard('teacher-2', storage), null, "another teacher never sees this board");
  assert.notEqual(whiteboardStorageKey('teacher-1'), lessonToolsStorageKey('teacher-1'),
    'board and plans are separate entries — clearing one cannot touch the other');
  assert.equal(clearWhiteboard('teacher-1', storage).ok, true);
  assert.equal(loadWhiteboard('teacher-1', storage), null);
});

test('whiteboard: only bounded PNG data URLs are accepted', () => {
  assert.equal(isValidWhiteboardDataUrl(PNG), true);
  assert.equal(isValidWhiteboardDataUrl('data:image/jpeg;base64,abc'), false);
  assert.equal(isValidWhiteboardDataUrl('data:image/png;base64,'), false);
  assert.equal(isValidWhiteboardDataUrl('https://example.com/board.png'), false);
  assert.equal(isValidWhiteboardDataUrl(null), false);
  const huge = `data:image/png;base64,${'A'.repeat(MAX_WHITEBOARD_DATA_URL_CHARS)}`;
  assert.equal(isValidWhiteboardDataUrl(huge), false);
  const storage = fakeStorage();
  assert.deepEqual(saveWhiteboard('t1', huge, storage), { ok: false, error: 'too-large' });
  assert.equal(storage.map.size, 0, 'oversized board is refused before writing');
});

test('whiteboard: corrupt/foreign storage reads as no board', () => {
  assert.equal(parseWhiteboard('nope', 't1'), null);
  assert.equal(parseWhiteboard(JSON.stringify({ v: 1, teacherId: 'other', dataUrl: PNG }), 't1'), null);
  assert.equal(parseWhiteboard(JSON.stringify({ v: 2, teacherId: 't1', dataUrl: PNG }), 't1'), null);
  assert.equal(parseWhiteboard(JSON.stringify({ v: 1, teacherId: 't1', dataUrl: 'x' }), 't1'), null);
});

// ── Canvas coordinates ──────────────────────────────────────────────

test('canvasPoint scales CSS pixels into logical board coordinates', () => {
  const rect = { left: 10, top: 20, width: 400, height: 250 };
  // Centre of a phone-width board maps to the centre of 1600×1000.
  assert.deepEqual(
    canvasPoint({ clientX: 210, clientY: 145, rect, canvasWidth: 1600, canvasHeight: 1000 }),
    { x: 800, y: 500 },
  );
  // Corners clamp inside the board.
  assert.deepEqual(
    canvasPoint({ clientX: -50, clientY: 9999, rect, canvasWidth: 1600, canvasHeight: 1000 }),
    { x: 0, y: 1000 },
  );
  assert.equal(canvasPoint({ clientX: 0, clientY: 0, rect: { left: 0, top: 0, width: 0, height: 0 }, canvasWidth: 1600, canvasHeight: 1000 }), null);
  assert.equal(canvasPoint({}), null);
});

test('clampBrushSize bounds brush sizes', () => {
  assert.equal(clampBrushSize(6), 6);
  assert.equal(clampBrushSize(0), 1);
  assert.equal(clampBrushSize(500), 64);
  assert.equal(clampBrushSize('nope'), 6);
});

// ── Wiring pins ─────────────────────────────────────────────────────

test('teacher dashboard: Lesson Tools tab + section wired, tab survives reload', () => {
  const dash = readSrc('src/components/TeacherDashboard.jsx');
  assert.match(dash, /import TeacherLessonTools from '\.\/TeacherLessonTools';/);
  assert.match(dash, /\{ id: 'lesson-tools', label: 'Lesson Tools & Whiteboard' \}/);
  assert.match(dash, /activeTab === 'lesson-tools' && \(/);
  assert.match(dash, /<TeacherLessonTools\s+teacherId=\{currentUser\?\.uid/);
  const continuity = readSrc('src/utils/continuity.js');
  assert.match(continuity, /Teacher: \[[^\]]*'lesson-tools'[^\]]*\]/,
    'continuity allowlist must include the tab or reload drops it');
});

test('component: honest device-only persistence, whiteboard essentials present', () => {
  const src = readSrc('src/components/TeacherLessonTools.jsx');
  assert.match(src, /Saved on this device only/);
  assert.match(src, /not yet synced to EduVistar/);
  assert.doesNotMatch(src, /synced to your account|saved to the cloud/i);
  // Plans/notes CRUD + fields.
  for (const field of ['title', 'subject', 'classLevel', 'objectives', 'activities', 'assessment', 'notes']) {
    assert.match(src, new RegExp(field), `field ${field} present`);
  }
  assert.match(src, /New Lesson Plan/);
  assert.match(src, /New Lesson Note/);
  assert.match(src, /Yes, delete/);
  // Whiteboard: pointer (mouse+touch+pen), no scroll while drawing,
  // autosave + restore, undo/clear/download, colours/eraser/text.
  assert.match(src, /onPointerDown/);
  assert.match(src, /onPointerMove/);
  assert.match(src, /touch-none/);
  assert.match(src, /aspect-\[8\/5\]/, 'phone-responsive board box');
  assert.match(src, /saveWhiteboard\(teacherId, dataUrl\)/);
  assert.match(src, /loadWhiteboard\(teacherId\)/);
  assert.match(src, /Download PNG/);
  assert.match(src, /Eraser/);
  assert.match(src, /Undo/);
  assert.match(src, /Clear board/);
});
