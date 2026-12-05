// ── Weekly Parent Progress Digest (L4-5) ───────────────────────────────────
// Builds a per-parent, per-child weekly digest from REAL records only and
// delivers it as an in-app notification (type 'weekly_digest') that the
// parent dashboard renders as a digest card. Runs from the existing daily
// escrow cron on Mondays (UTC) — see maybeRunWeeklyDigests.
//
// Honesty contract (same as the rest of L4):
//   - Every number in the digest is counted from stored records: completed
//     sessions, Communication Book entries the teacher actually wrote,
//     graded assignments. Placeholder entries are reported as "report
//     pending" — their (empty) content is never summarised as teaching.
//   - The optional narrative paragraph is written by Gemini from the
//     assembled facts with a facts-only prompt. Without GEMINI_API_KEY (or
//     on any Gemini failure) there is NO narrative — the digest is the
//     structured facts themselves, never dressed up as prose.
//   - A child with no completed lesson in the window is omitted; a parent
//     with no child active in the window gets no digest at all.
//   - One digest per parent per ISO week: re-runs are no-ops.

// NOTE: isRealEntry is defined locally (mirroring server/lib/commbookDraft.js
// on the L4-3 branch) because this branch's stack does not include L4-3 yet.
// When the commbook-draft stack lands on this lineage, replace this copy
// with `import { isRealEntry } from './commbookDraft.js'`.
const LEGACY_CB_FILLER = 'Class completed successfully. Good participation and curriculum focus.';
function isRealEntry(entry) {
  if (!entry || entry.isPlaceholder === true) return false;
  const summary = typeof entry.classSummary === 'string' ? entry.classSummary.trim() : '';
  return summary.length > 0 && summary !== LEGACY_CB_FILLER;
}

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent';
export const DIGEST_WINDOW_DAYS = 7;

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const clip = (v, n = 400) => str(v).slice(0, n);
const inWindow = (value, startMs, endMs) => {
  const t = new Date(value || 0).getTime();
  return Number.isFinite(t) && t >= startMs && t <= endMs;
};
const uniq = (arr) => [...new Set(arr.filter(Boolean))];

// ── Calendar helpers ────────────────────────────────────────────────────────
export function isMondayUTC(date) {
  return date.getUTCDay() === 1;
}

// ISO-8601 week key, e.g. '2026-W49'. Used as the per-parent dedupe key.
export function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - dayNum + 3); // Thursday of this week
  const isoYear = d.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
  const week = 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 24 * 3600 * 1000));
  return `${isoYear}-W${String(week).padStart(2, '0')}`;
}

// ── Fact assembly ───────────────────────────────────────────────────────────
// Returns an array of per-child fact objects for one parent, or [] when the
// parent had no completed session in the window (→ no digest).
export function assembleParentDigestFacts(db, parentId, windowStart, windowEnd) {
  const startMs = windowStart.getTime();
  const endMs = windowEnd.getTime();

  const completedSessions = db.find('sessions', (s) =>
    s.parentId === parentId &&
    s.status === 'Completed' &&
    inWindow(s.completedAt, startMs, endMs));
  if (completedSessions.length === 0) return [];

  // Attendance denominator: lessons that reached an outcome in the window —
  // completed (by completedAt) plus cancelled (by last update). Sessions
  // still pending/scheduled have no outcome yet and are not counted either
  // way; the digest never presents a rate it cannot ground.
  const cancelledSessions = db.find('sessions', (s) =>
    s.parentId === parentId &&
    s.status === 'Cancelled' &&
    inWindow(s.updatedAt, startMs, endMs));

  const childKey = (s) => s.studentId || str(s.studentName).toLowerCase();
  const byChild = new Map();
  const groupFor = (s) => {
    const key = childKey(s);
    if (!byChild.has(key)) {
      byChild.set(key, {
        studentId: s.studentId || null,
        studentName: str(s.studentName) || 'Your child',
        completed: [],
        cancelled: 0,
      });
    }
    return byChild.get(key);
  };
  for (const s of completedSessions) groupFor(s).completed.push(s);
  for (const s of cancelledSessions) groupFor(s).cancelled += 1;

  const allEntries = db.find('communication_books', (cb) => cb.parentId === parentId);
  const allAssignments = db.find('assignments', () => true);

  const children = [];
  for (const group of byChild.values()) {
    if (group.completed.length === 0) continue; // cancelled-only child: no digest section
    const sessionIds = new Set(group.completed.map((s) => s.id));

    // Communication Book: real entries tied to this week's completed
    // sessions are listed; every completed session WITHOUT a real entry
    // counts as a report still pending (placeholder or missing alike).
    const entriesForSessions = allEntries.filter((cb) => sessionIds.has(cb.sessionId));
    const realEntries = entriesForSessions.filter(isRealEntry);
    const sessionsWithRealEntry = new Set(realEntries.map((cb) => cb.sessionId));
    const reportsPending = group.completed.filter((s) => !sessionsWithRealEntry.has(s.id)).length;

    // Assignment matching is ownership-scoped (Phase 6, 5 Dec 2026):
    // the digest is EMAILED to the parent, so a name-only match could
    // post another family's child's grades to this inbox. Stamped
    // records decide by their stamps; unstamped legacy records match
    // only inside this family's own linkage — the name confirmed by
    // one of this child's own teachers (from the group's sessions).
    const groupTeacherIds = new Set(group.completed.map((s) => s.teacherId).filter(Boolean));
    const graded = allAssignments
      .filter((a) => {
        if (a.studentId) { if (!group.studentId || a.studentId !== group.studentId) return false; }
        else if (a.parentId) {
          if (a.parentId !== parentId) return false;
          if (str(a.studentName).toLowerCase() !== group.studentName.toLowerCase()) return false;
        }
        else if (!(groupTeacherIds.has(a.teacherId) && str(a.studentName).toLowerCase() === group.studentName.toLowerCase())) return false;
        return a.status === 'Graded' &&
          typeof a.grade?.score === 'number' &&
          inWindow(a.updatedAt || a.createdAt, startMs, endMs);
      })
      .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
      .map((a) => ({ title: str(a.title) || 'Assignment', score: a.grade.score, feedback: clip(a.grade?.feedback, 200) }));
    const averageScore = graded.length > 0
      ? Math.round(graded.reduce((sum, g) => sum + g.score, 0) / graded.length)
      : null;

    const attendanceTotal = group.completed.length + group.cancelled;
    children.push({
      studentId: group.studentId,
      studentName: group.studentName,
      sessionsCompleted: group.completed.length,
      subjects: uniq(group.completed.map((s) => str(s.subject))),
      teachers: uniq(group.completed.map((s) => str(s.teacherName))),
      lessons: group.completed
        .slice()
        .sort((a, b) => new Date(a.completedAt || 0) - new Date(b.completedAt || 0))
        .map((s) => ({ subject: str(s.subject), teacherName: str(s.teacherName), completedAt: s.completedAt || null })),
      attendance: {
        completed: group.completed.length,
        cancelled: group.cancelled,
        total: attendanceTotal,
        rate: attendanceTotal > 0 ? Math.round((group.completed.length / attendanceTotal) * 100) : null,
      },
      reportEntries: realEntries.map((cb) => ({
        subject: str(cb.subject),
        teacherName: str(cb.teacherName),
        topicsCovered: str(cb.topicsCovered),
        summary: clip(cb.classSummary, 400),
        createdAt: cb.createdAt || null,
      })),
      reportsPending,
      graded,
      averageScore,
    });
  }
  return children;
}

// ── Plain-text rendering (notification body + email) ────────────────────────
// Built from the facts alone — this text exists whether or not a Gemini
// narrative was generated, and it never adds claims beyond the facts.
export function buildDigestPlainText(digest) {
  const lines = [`Weekly progress digest for the week of ${digest.weekStart.slice(0, 10)}.`];
  for (const child of digest.children) {
    lines.push('');
    lines.push(`${child.studentName}:`);
    const subjects = child.subjects.length ? ` (${child.subjects.join(', ')})` : '';
    lines.push(`- ${child.sessionsCompleted} lesson${child.sessionsCompleted === 1 ? '' : 's'} completed${subjects}.`);
    if (child.attendance.cancelled > 0) {
      lines.push(`- Attendance: ${child.attendance.completed} of ${child.attendance.total} lessons took place (${child.attendance.cancelled} cancelled).`);
    } else {
      lines.push(`- Attendance: all ${child.attendance.completed} lesson${child.attendance.completed === 1 ? '' : 's'} took place.`);
    }
    if (child.reportEntries.length > 0) {
      lines.push(`- ${child.reportEntries.length} lesson report${child.reportEntries.length === 1 ? '' : 's'} written by the teacher.`);
    }
    if (child.reportsPending > 0) {
      lines.push(`- ${child.reportsPending} lesson report${child.reportsPending === 1 ? ' is' : 's are'} still pending from the teacher.`);
    }
    if (child.graded.length > 0) {
      const items = child.graded.map((g) => `${g.title} — ${g.score}`).join('; ');
      lines.push(`- Graded work: ${items}. Average score: ${child.averageScore}.`);
    }
    if (child.narrative) {
      lines.push(child.narrative);
    }
  }
  return lines.join('\n');
}

// ── Gemini narrative (optional, facts-only) ─────────────────────────────────
export function buildDigestNarrativePrompt(childFacts) {
  const { narrative, narrativeSource, ...facts } = childFacts;
  return [
    'You are writing ONE short paragraph (3–4 sentences) of a weekly progress digest for a parent on a tutoring platform.',
    'Write warmly and plainly, in the second person about their child.',
    '',
    'STRICT GROUNDING RULES:',
    '- Use ONLY the facts in the JSON below. Do not invent scores, behaviours, attitudes, quotes, events, or progress judgements that are not in the facts.',
    '- attendance.rate is the share of lessons that took place out of lessons that reached an outcome (completed or cancelled) this week — describe it only in those terms.',
    '- reportEntries are reports the teacher actually wrote; reportsPending counts lessons whose report the teacher has NOT written yet — if it is above zero, note factually that a report is still on its way, without criticising the teacher.',
    '- Do not promise future results or compare the child to other children.',
    '',
    'Respond with ONLY the paragraph text — no markdown, no heading, no bullet points.',
    '',
    'FACTS:',
    JSON.stringify(facts, null, 2),
  ].join('\n');
}

// Returns the narrative string, or null when no key is configured or the
// call fails — null means "facts only", never a dressed-up substitute.
export async function generateChildNarrative({ childFacts, fetchImpl, apiKey } = {}) {
  const key = apiKey !== undefined ? apiKey : process.env.GEMINI_API_KEY;
  if (!key) return null;
  try {
    const doFetch = fetchImpl || fetch;
    const response = await doFetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildDigestNarrativePrompt(childFacts) }] }],
      }),
    });
    const data = await response.json();
    const text = str(data.candidates?.[0]?.content?.parts?.[0]?.text);
    if (!text) return null;
    return clip(text.replace(/\s*\n+\s*/g, ' '), 900);
  } catch (err) {
    console.error('Weekly digest: Gemini narrative failed — facts-only digest used:', err.message || err);
    return null;
  }
}

// ── Sweep ───────────────────────────────────────────────────────────────────
// Generates and stores one digest notification per eligible parent for the
// ISO week containing `now`. `sendEmail(parentId, digest, plainText)` is an
// optional injected best-effort email hook (server.js wires the real mail
// path); its failures are counted, never thrown. Per-parent failures are
// isolated so one bad record cannot stop the sweep.
export async function runWeeklyDigestSweep({ db, now = new Date(), fetchImpl, apiKey, sendEmail } = {}) {
  const digestWeek = isoWeekKey(now);
  const windowEnd = new Date(now);
  const windowStart = new Date(now.getTime() - DIGEST_WINDOW_DAYS * 24 * 3600 * 1000);

  const parentIds = uniq(
    db.find('sessions', (s) =>
      s.status === 'Completed' && inWindow(s.completedAt, windowStart.getTime(), windowEnd.getTime())
    ).map((s) => s.parentId)
  );

  const summary = { digestWeek, parentsConsidered: parentIds.length, created: 0, skippedExisting: 0, emailed: 0, emailFailed: 0, errors: 0 };

  for (const parentId of parentIds) {
    try {
      const existing = db.findOne('notifications', (n) =>
        n.userId === parentId && n.type === 'weekly_digest' && n.digestWeek === digestWeek);
      if (existing) {
        summary.skippedExisting += 1;
        continue;
      }

      const childFacts = assembleParentDigestFacts(db, parentId, windowStart, windowEnd);
      if (childFacts.length === 0) continue;

      const children = [];
      for (const facts of childFacts) {
        const narrative = await generateChildNarrative({ childFacts: facts, fetchImpl, apiKey });
        children.push({ ...facts, narrative, narrativeSource: narrative ? 'gemini' : 'none' });
      }

      const digest = {
        digestWeek,
        weekStart: windowStart.toISOString(),
        weekEnd: windowEnd.toISOString(),
        generatedAt: now.toISOString(),
        children,
      };
      const body = buildDigestPlainText(digest);

      await db.insert('notifications', {
        userId: parentId,
        type: 'weekly_digest',
        title: 'Your Weekly Progress Digest',
        body,
        digest,
        digestWeek,
        read: false,
      });
      summary.created += 1;

      if (sendEmail) {
        try {
          const sent = await sendEmail(parentId, digest, body);
          if (sent) summary.emailed += 1;
        } catch (emailErr) {
          summary.emailFailed += 1;
          console.error(`Weekly digest: email copy failed for parent ${parentId}:`, emailErr.message || emailErr);
        }
      }
    } catch (err) {
      summary.errors += 1;
      console.error(`Weekly digest: failed for parent ${parentId}:`, err.message || err);
    }
  }
  return summary;
}

// Monday gate used by the daily cron: any other day is a cheap no-op.
export async function maybeRunWeeklyDigests(options = {}) {
  const now = options.now || new Date();
  if (!isMondayUTC(now)) {
    return { ran: false, reason: 'not_monday' };
  }
  const summary = await runWeeklyDigestSweep({ ...options, now });
  return { ran: true, ...summary };
}
