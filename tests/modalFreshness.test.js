// Modal fresh availability — regression coverage (Commission 9,
// 5 Dec 2026).
//
// Live defect: a teacher added a 5:30 PM slot at 17:14; at 17:28 a
// parent's reschedule picker did not offer it. The picker built its
// slots from the teachers prop loaded with the page, fetching only
// when the prop had NO record; the booking modal's hydration helper
// had the same shape (fetch skipped whenever the passed record
// already carried an availability grid, however old).
//
// The rule now lives in src/utils/freshTeacherRecord.js: fetch the
// teacher's CURRENT record first; the in-memory record is only the
// fallback. These tests pin the helper's behaviour (the scenario
// above: availability saved after the parent session loaded appears
// without a page reload) and both call sites' use of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const { fetchFreshTeacherRecord } = await import('../src/utils/freshTeacherRecord.js');
const { generateUpcomingSlots } = await import('../src/utils/bookingSlots.js');

const staleRecord = {
  uid: 't1',
  name: 'Ada Teacher',
  availability: { Monday: ['9:00 AM'] },
};
const freshRecord = {
  uid: 't1',
  name: 'Ada Teacher',
  availability: { Monday: ['9:00 AM', '5:30 PM'] },
};
const okFetch = (record) => async () => ({ ok: true, json: async () => record });

test('availability saved after the page loaded is what the picker builds from', async () => {
  const record = await fetchFreshTeacherRecord({
    apiBase: 'https://example.test/api',
    teacherId: 't1',
    fallbackRecord: staleRecord,
    fetchImpl: okFetch(freshRecord),
  });
  assert.deepEqual(record.availability, freshRecord.availability, 'the fresh grid wins over the stale prop');
  // The exact live case: the 5:30 PM slot the teacher added at 17:14
  // is among the generated bookable slots (a future Monday).
  const slots = generateUpcomingSlots(record.availability, { timezone: 'Africa/Lagos' });
  assert.ok(slots.some((s) => s.time === '5:30 PM'), 'the newly added slot is offered without a reload');
});

test('a failed fetch falls back to the in-memory record; fields the endpoint omits survive the merge', async () => {
  const failed = await fetchFreshTeacherRecord({
    apiBase: 'https://example.test/api',
    teacherId: 't1',
    fallbackRecord: staleRecord,
    fetchImpl: async () => { throw new Error('offline'); },
  });
  assert.equal(failed, staleRecord);
  const merged = await fetchFreshTeacherRecord({
    apiBase: 'https://example.test/api',
    teacherId: 't1',
    fallbackRecord: { ...staleRecord, timezone: 'Africa/Lagos' },
    fetchImpl: okFetch(freshRecord),
  });
  assert.equal(merged.timezone, 'Africa/Lagos', 'fallback-only fields survive');
  assert.deepEqual(merged.availability, freshRecord.availability);
});

test('no teacher id means no fetch — the fallback is returned untouched', async () => {
  let calls = 0;
  const record = await fetchFreshTeacherRecord({
    apiBase: 'https://example.test/api',
    teacherId: null,
    fallbackRecord: staleRecord,
    fetchImpl: async () => { calls += 1; return { ok: true, json: async () => freshRecord }; },
  });
  assert.equal(record, staleRecord);
  assert.equal(calls, 0);
});

test('both slot-building surfaces load through the fetch-first helper', () => {
  const parent = readSrc('src/components/ParentDashboard.jsx');
  assert.match(parent, /fetchFreshTeacherRecord\(\{\s*apiBase: API_BASE,\s*teacherId: reschedulingSession\.teacherId/, 'the reschedule picker fetches first');
  assert.doesNotMatch(parent, /if \(fromProp && fromProp\.availability\) \{\s*applyRecord\(fromProp\)/, 'the prop-first short-circuit is gone');
  const app = readSrc('src/App.jsx');
  assert.match(app, /fetchFreshTeacherRecord\(\{ apiBase: API_BASE, teacherId: uid, fallbackRecord: teacher \}\)/, 'booking hydration fetches first');
  assert.doesNotMatch(app, /if \(!teacher \|\| teacher\.availability\) return teacher;/, 'the availability short-circuit is gone');
});
