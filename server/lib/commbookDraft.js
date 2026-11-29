// ── Communication Book Draft Assistant (L4-3) ──────────────────────────────
// Generates a DRAFT Communication Book entry for a teacher to review, edit
// and save through the normal save path. A draft is NEVER saved or sent by
// this module — it only returns field text to the client form.
//
// Grounding rule (the product's honesty contract): the draft may use ONLY
// real recorded facts — the session itself, the teacher's structured lesson
// notes (topic, grasp score, homework), the teacher's own previously
// written entries for the same student, and graded assignment records.
// Nothing else may be asserted about the student.
//
// Two paths:
//   - Gemini (GEMINI_API_KEY set): the model is instructed to use ONLY the
//     supplied facts and to leave a field empty when no fact supports it.
//     Output must be a JSON object with the entry's five fields.
//   - Scaffold (no key, API error, or unparseable output): neutral sentence
//     frames with the recorded facts slotted in, labelled aiGenerated:false.
//     The scaffold contains ZERO invented assessments — no engagement
//     judgement, no praise, no next-focus guess.

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent';
const LEGACY_CB_FILLER = 'Class completed successfully. Good participation and curriculum focus.';
export const PLACEHOLDER_NUDGE_AGE_MS = 24 * 60 * 60 * 1000;

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const clip = (v, n = 2000) => str(v).slice(0, n);

function formatSlot(slot) {
  if (!slot) return '';
  if (typeof slot === 'string') return slot;
  const day = str(slot.day);
  const time = str(slot.time);
  return [day, time].filter(Boolean).join(' ');
}

// An entry counts as teacher-written only when it is not a system
// placeholder, does not carry the legacy auto-filler sentence, and has a
// real summary.
export function isRealEntry(entry) {
  if (!entry || entry.isPlaceholder === true) return false;
  const summary = str(entry.classSummary);
  return summary.length > 0 && summary !== LEGACY_CB_FILLER;
}

// ── Fact assembly ───────────────────────────────────────────────────────────
// Everything the draft is allowed to say, pulled from real records only.
export function assembleDraftFacts(db, session) {
  const book = session.communicationBook || {};
  const notes = session.lessonNotes || null;

  const existing = isRealEntry(book)
    ? {
        classSummary: str(book.classSummary),
        topicsCovered: str(book.topicsCovered),
        studentEngagement: str(book.studentEngagement),
        homework: str(book.homework),
        nextFocus: str(book.nextFocus),
      }
    : null;

  // The teacher's own earlier reports for this student — continuity and
  // voice, and the only legitimate source for a "next focus" carry-over.
  const priorEntries = db
    .find('communication_books', (cb) =>
      cb.teacherId === session.teacherId &&
      cb.sessionId !== session.id &&
      str(cb.studentName).toLowerCase() === str(session.studentName).toLowerCase() &&
      isRealEntry(cb))
    .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
    .slice(0, 3)
    .map((cb) => ({
      classSummary: clip(cb.classSummary, 600),
      topicsCovered: str(cb.topicsCovered),
      nextFocus: str(cb.nextFocus),
      createdAt: cb.createdAt || null,
    }));

  // Graded work for this student with this teacher — real scores only.
  const recentAssessments = db
    .find('assignments', (a) =>
      str(a.studentName).toLowerCase() === str(session.studentName).toLowerCase() &&
      a.teacherId === session.teacherId &&
      a.status === 'Graded' &&
      typeof a.grade?.score === 'number')
    .sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
    .slice(0, 3)
    .map((a) => ({
      title: str(a.title),
      score: a.grade.score,
      feedback: clip(a.grade?.feedback, 300),
    }));

  return {
    studentName: str(session.studentName) || 'the student',
    subject: str(session.subject) || 'the lesson',
    teacherName: str(session.teacherName),
    slot: formatSlot(session.slot),
    lessonNotes: notes
      ? {
          topic: str(notes.topic),
          graspScore: typeof notes.graspScore === 'number' ? notes.graspScore : null,
          homework: str(notes.homework),
          homeworkDue: str(notes.homeworkDue),
          parentNotes: str(notes.parentNotes),
        }
      : null,
    existing,
    priorEntries,
    recentAssessments,
  };
}

// ── Scaffold draft (no AI) ──────────────────────────────────────────────────
// Neutral frames + recorded facts. Fields with no supporting fact stay
// empty for the teacher to write — the scaffold never guesses engagement,
// progress judgements, or next steps.
export function buildScaffoldDraft(facts) {
  const existing = facts.existing || {};
  const notes = facts.lessonNotes || {};
  const topic = notes.topic || existing.topicsCovered || '';

  const summaryParts = [];
  if (existing.classSummary) {
    summaryParts.push(existing.classSummary);
  } else if (topic) {
    summaryParts.push(`In this ${facts.subject} lesson, ${facts.studentName} covered ${topic}.`);
  } else {
    summaryParts.push(`${facts.subject} lesson with ${facts.studentName}.`);
  }
  if (!existing.classSummary && notes.graspScore != null) {
    summaryParts.push(`The teacher recorded a grasp score of ${notes.graspScore} for this lesson.`);
  }
  if (!existing.classSummary && notes.parentNotes) {
    summaryParts.push(notes.parentNotes);
  }
  if (!existing.classSummary && facts.recentAssessments.length > 0) {
    const a = facts.recentAssessments[0];
    summaryParts.push(`${facts.studentName}'s recent graded work includes "${a.title}" (score: ${a.score}).`);
  }

  let homework = existing.homework || notes.homework || '';
  if (homework && notes.homeworkDue && !existing.homework) {
    homework = `${homework} (due ${notes.homeworkDue})`;
  }

  return {
    classSummary: summaryParts.join(' '),
    topicsCovered: existing.topicsCovered || topic || facts.subject,
    // Never invented: engagement is the teacher's judgement to record.
    studentEngagement: existing.studentEngagement || '',
    homework,
    // Only ever carried from the teacher's own previous entry — never guessed.
    nextFocus: existing.nextFocus || facts.priorEntries[0]?.nextFocus || '',
  };
}

// ── Gemini prompt ───────────────────────────────────────────────────────────
export function buildDraftPrompt(facts) {
  return [
    'You are drafting a Communication Book lesson report for a tutoring platform.',
    'The teacher will review and edit this draft before it is saved — write in the teacher\'s first-person voice, warm and specific.',
    '',
    'STRICT GROUNDING RULES:',
    '- Use ONLY the facts in the JSON below. Do not invent scores, behaviours, attitudes, quotes, events, or progress judgements that are not in the facts.',
    '- The graspScore is a number the teacher recorded; you may describe it factually but must not convert it into praise or criticism beyond what the number itself says.',
    '- If no fact supports a field, return an empty string for that field. An empty field is better than an invented one.',
    '- "existingEntry" and "priorEntries" are the teacher\'s own earlier words — keep any existing entry content and stay consistent with prior entries.',
    '',
    'Respond with ONLY a JSON object (no markdown, no commentary) with exactly these string keys:',
    'classSummary, topicsCovered, studentEngagement, homework, nextFocus',
    '',
    'FACTS:',
    JSON.stringify(facts, null, 2),
  ].join('\n');
}

function parseGeminiDraft(text) {
  if (!text) return null;
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  let parsed;
  try {
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  } catch {
    return null;
  }
  const draft = {
    classSummary: clip(parsed.classSummary),
    topicsCovered: clip(parsed.topicsCovered),
    studentEngagement: clip(parsed.studentEngagement),
    homework: clip(parsed.homework),
    nextFocus: clip(parsed.nextFocus),
  };
  // A draft with no summary is not a draft — treat as failure so the
  // caller falls back to the honest scaffold.
  return draft.classSummary ? draft : null;
}

// ── Entry point ─────────────────────────────────────────────────────────────
// Returns { draft, aiGenerated, source } where source is 'gemini' or
// 'scaffold'. The scaffold is also the fallback for every Gemini failure,
// so the teacher always gets something honest to edit.
export async function generateCommBookDraft({ db, session, fetchImpl, apiKey } = {}) {
  const facts = assembleDraftFacts(db, session);
  const scaffold = buildScaffoldDraft(facts);
  const key = apiKey !== undefined ? apiKey : process.env.GEMINI_API_KEY;
  if (!key) {
    return { draft: scaffold, aiGenerated: false, source: 'scaffold', facts };
  }
  try {
    const doFetch = fetchImpl || fetch;
    const response = await doFetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ parts: [{ text: buildDraftPrompt(facts) }] }],
      }),
    });
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const draft = parseGeminiDraft(text);
    if (draft) {
      return { draft, aiGenerated: true, source: 'gemini', facts };
    }
    console.warn('CommBook draft: Gemini response unparseable — scaffold fallback used.');
  } catch (err) {
    console.error('CommBook draft: Gemini call failed — scaffold fallback used:', err.message || err);
  }
  return { draft: scaffold, aiGenerated: false, source: 'scaffold', facts };
}

// ── Placeholder nudge ───────────────────────────────────────────────────────
// Placeholder entries (session completed, teacher wrote nothing) older
// than 24h that have not yet been nudged about. Stamping
// `placeholderNudgedAt` on the entry is what makes the nudge fire once.
export function findStalePlaceholders(db, teacherId, now = new Date()) {
  const cutoff = now.getTime() - PLACEHOLDER_NUDGE_AGE_MS;
  return db.find('communication_books', (cb) =>
    cb.teacherId === teacherId &&
    cb.isPlaceholder === true &&
    !cb.placeholderNudgedAt &&
    new Date(cb.createdAt || 0).getTime() <= cutoff);
}
