// Lesson countdown respects the date (Emmanuel, 4 Dec 2026, live
// money-loop run): the classroom card for the Sat 5 Dec 11:00 AM lesson
// showed "STARTS IN 1H 36M" on the morning of 4 Dec — about a day early.
// Root cause: the booked slot's dateString had been produced by
// Date#toISOString() on a local-midnight date in Lagos (UTC+1), which is
// the PREVIOUS day in UTC, and every slot-start implementation preferred
// that shifted dateString over the display day the parent actually saw
// and picked ("Sat, Dec 5, 2026"). The display day now wins whenever it
// carries a full calendar date — parsed from its own components, never
// Date.parse (which shifts the same way in a UTC+ zone) — in BOTH mirror
// implementations (client lessonTime.js, server security.js) and in the
// BookingModal's booked-slot check, which now imports the shared util
// instead of carrying a third copy.
//
// RE-PINNED 4 Dec 2026 (time-anchor fix, Emmanuel's decision): the
// instants below moved one hour earlier — the slot's wall time is now
// read in Africa/Lagos (11:00 AM Lagos = 10:00 UTC), not on the old
// zone-naive UTC anchor. See tests/timeAnchor.test.js for the full
// anchor pins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const client = await import('../src/utils/lessonTime.js');
const server = await import('../server/lib/security.js');

// The morning's actual booking shape: display day Sat Dec 5, shifted
// dateString Dec 4, 11:00 AM. The TRUE start is 11:00 in Lagos =
// 10:00 UTC (time-anchor fix, 4 Dec 2026).
const EMMANUEL_SLOT = { day: 'Sat, Dec 5, 2026', dateString: '2026-12-04', time: '11:00 AM' };
const TRUE_START = Date.UTC(2026, 11, 5, 10, 0, 0);

test('the display day wins over a shifted dateString — client and server agree', () => {
  assert.equal(client.slotStartMs(EMMANUEL_SLOT), TRUE_START);
  // Lagos midnight of Dec 5 = Dec 4 23:00 UTC = start − 11h of wall time.
  assert.equal(server.slotDayStartMs(EMMANUEL_SLOT), TRUE_START - 11 * 3600000);
  assert.equal(server.slotIntervalMs(EMMANUEL_SLOT).start, TRUE_START);
});

test('the countdown for the 5 Dec lesson, seen on 4 Dec, reads a day and change — not 1H 36M', () => {
  const now = Date.UTC(2026, 11, 4, 9, 24, 0); // 10:24 in Lagos, when the screenshot was taken
  const timing = client.getLessonTiming({ slot: EMMANUEL_SLOT }, now);
  assert.equal(timing.phase, 'before');
  // 10:24 Fri → 11:00 Sat Lagos is 24h 36m of true remaining time.
  assert.equal(client.formatStartsIn(timing.startMs - now), '1d 0h');
});

test('when day and dateString agree, the wall time still reads in Lagos', () => {
  const slot = { day: 'Mon, Dec 8, 2026', dateString: '2026-12-08', time: '4:00 PM' };
  assert.equal(client.slotStartMs(slot), Date.UTC(2026, 11, 8, 15, 0, 0));
  assert.equal(server.slotIntervalMs(slot).start, Date.UTC(2026, 11, 8, 15, 0, 0));
});

test('dateString-only and weekday-only behaviour is unchanged', () => {
  assert.equal(client.slotStartMs({ dateString: '2026-12-08', time: '9:00 AM' }), Date.UTC(2026, 11, 8, 8, 0, 0));
  assert.equal(server.slotIntervalMs({ dateString: '2026-12-08', time: '9:00 AM' }).start, Date.UTC(2026, 11, 8, 8, 0, 0));
  // A weekday-only label beside a dateString: the dateString rules.
  assert.equal(client.slotStartMs({ day: 'Saturday', dateString: '2026-12-05', time: '11:00 AM' }), Date.UTC(2026, 11, 5, 10, 0, 0));
  // A weekday-only label alone places nothing (legacy unknown phase).
  assert.equal(client.slotStartMs({ day: 'Saturday', time: '11:00 AM' }), null);
  assert.equal(server.slotDayStartMs({ day: 'Saturday' }), null);
});

test('parseDisplayDayMs reads full labels and rejects everything else', () => {
  for (const parse of [client.parseDisplayDayMs, server.parseDisplayDayMs]) {
    assert.equal(parse('Sat, Dec 5, 2026'), Date.UTC(2026, 11, 5));
    assert.equal(parse('Saturday, December 5, 2026'), Date.UTC(2026, 11, 5));
    assert.equal(parse('Mon, Dec 8, 2026'), Date.UTC(2026, 11, 8));
    assert.equal(parse('Saturday'), null);
    assert.equal(parse('Tomorrow'), null);
    assert.equal(parse('2026-12-05'), null);
    assert.equal(parse(''), null);
    assert.equal(parse(null), null);
    assert.equal(parse(undefined), null);
  }
});

test('BookingModal uses the shared slotStartMs — no private third copy', () => {
  const modal = readSrc('src/components/BookingModal.jsx');
  assert.match(modal, /import \{ slotStartMs \} from '\.\.\/utils\/lessonTime';/);
  assert.equal(modal.includes('const slotStartMs = (s) =>'), false);
  assert.equal(modal.includes('Date.parse(s.day)'), false);
});
