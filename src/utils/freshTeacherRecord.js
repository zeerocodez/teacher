// Fetch-first teacher record loading (Commission 9, 5 Dec 2026).
//
// Live defect: a teacher added a 5:30 PM slot at 17:14; at 17:28 a
// parent's reschedule picker did not offer it, because the picker
// built its slots from the teachers prop loaded with the page and
// only fetched when the prop had no record at all. The booking
// modal's hydration helper had the same shape (fetch skipped
// whenever the passed record already carried an availability grid,
// however old).
//
// The rule now: whenever a surface is ABOUT to build slots from a
// teacher record, fetch the teacher's CURRENT record from the
// public profile endpoint first; the in-memory record is only the
// fallback for a failed fetch. The fresh record merges OVER the
// fallback so fields the public endpoint omits survive.

export async function fetchFreshTeacherRecord({ apiBase, teacherId, fallbackRecord = null, fetchImpl } = {}) {
  const doFetch = fetchImpl || ((...args) => fetch(...args));
  if (teacherId) {
    try {
      const res = await doFetch(`${apiBase}/teachers/${teacherId}`);
      if (res && res.ok) {
        const fresh = await res.json();
        if (fresh && typeof fresh === 'object') {
          return { ...(fallbackRecord || {}), ...fresh };
        }
      }
    } catch {
      // Network or parse failure — the fallback below is the answer.
    }
  }
  return fallbackRecord;
}
