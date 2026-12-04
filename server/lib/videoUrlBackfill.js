// ── Intro-video URL entity backfill — planning/execution core ──────────────
// The CLI runner (scripts/backfill-video-urls.js) and the admin endpoint
// (POST /api/admin/video-url-backfill) are thin shells over these two
// functions so the logic can be tested against an in-memory fake with no
// database access.
//
// What it does: teacher records written while the old global HTML-entity
// encoder was live carry an intro-video URL with every "/" stored as
// "&#x2F;" ("https:&#x2F;&#x2F;res.cloudinary.com&#x2F;…"). That string is
// not a URL a browser can open, so the teacher's intro video can never
// play even though the underlying Cloudinary file is fine. The plan finds
// every record whose stored `videoUrl` still contains entity sequences
// and plans to replace it with the recursively decoded URL — the same
// repair decodeBioEntities applies to bios (src/utils/bioText.js), peeled
// layer by layer until the value is stable.
//
// Safety rules (mirroring the years-of-experience backfill):
//   - a record whose URL is already clean is NEVER touched;
//   - a record with no intro video on record is skipped and reported,
//     never guessed at;
//   - each planned change reports whether the decoded URL has a playable
//     shape (isPlayableIntroVideoUrl) so a decode that still would not
//     play is visible in the plan instead of being silently "repaired";
//   - planning changes nothing — only executeVideoUrlBackfill writes,
//     and only the changes the plan lists.

import { decodeBioEntities } from '../../src/utils/bioText.js';
import { isPlayableIntroVideoUrl } from '../../src/utils/avatar.js';

export function planVideoUrlBackfill(teachers) {
  const changes = [];
  const alreadyClean = [];
  const skipped = [];

  for (const teacher of teachers || []) {
    const entry = { id: teacher.id || teacher.uid, uid: teacher.uid, username: teacher.username || '', name: teacher.name || '' };
    const stored = teacher.videoUrl;

    if (typeof stored !== 'string' || stored.trim() === '') {
      skipped.push({ ...entry, reason: 'no intro video URL on record' });
      continue;
    }

    const decoded = decodeBioEntities(stored);
    if (decoded === stored) {
      alreadyClean.push({ ...entry, videoUrl: stored });
      continue;
    }

    changes.push({
      ...entry,
      from: stored,
      to: decoded,
      // The decoded value is the real URL the teacher uploaded; whether a
      // parent's browser can actually play it is a separate question the
      // plan answers honestly instead of assuming the decode fixed all.
      playableShape: isPlayableIntroVideoUrl(decoded),
    });
  }

  return { changes, alreadyClean, skipped };
}

export async function executeVideoUrlBackfill(plan, updateFn) {
  const applied = [];
  for (const change of plan.changes) {
    await updateFn(change.id, { videoUrl: change.to });
    applied.push(change);
  }
  return applied;
}
