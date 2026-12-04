// ── Stale-session chunk recovery ────────────────────────────────────────────
// After a production deploy, a browser session that loaded the app from the
// previous build can request lazy chunks that no longer exist on the server
// ("Failed to fetch dynamically imported module: …/TeacherDashboard-*.js").
// The session's data is fine — only its copy of the code is stale — and the
// one reliable fix is a full page load, which picks up the current build.
//
// This module is the single mechanism for that recovery, shared by:
//   - lazyWithRecovery() — wraps every React.lazy call site in App.jsx;
//   - installChunkRecovery() — the window 'vite:preloadError' listener
//     installed once in main.jsx;
//   - ErrorBoundary — asks tryRecoverFromChunkError() before showing its
//     error panel, so a chunk failure from any other dynamic import also
//     gets the one-reload chance.
//
// The reload is guarded by a sessionStorage timestamp: at most ONE automatic
// reload per window. If the chunk still fails after that reload (a genuinely
// broken build, not a stale session), the guard refuses and the failure
// falls through to the error boundary exactly as before — no reload loops,
// and no error is ever swallowed silently: every path ends in a reload or
// in the boundary's panel.

import { lazy } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'eduvista_chunk_autoreload_at';
export const CHUNK_RELOAD_WINDOW_MS = 30_000;

// The real messages browsers produce for a failed dynamic import / chunk
// load. Deliberately narrow: a generic network or runtime error must NOT
// match, so unrelated failures keep today's error-boundary behaviour.
const CHUNK_MESSAGE_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /failed to load dynamically imported module/i,
  /error loading dynamically imported module/i,
  /importing a module script failed/i, // Safari
  /loading chunk \S+ failed/i, // webpack-style chunk errors
  /unable to preload css/i, // Vite CSS preload for a stale chunk
  // Lazy-boundary module-shape failure (seen live 4 Dec 2026, root-caused
  // the same day): when a lazy chunk's import failed, Vite's preload
  // helper dispatched 'vite:preloadError' and this module's own listener
  // preventDefault()ed it — which Vite treats as "handled", RESOLVING
  // the import to `undefined` instead of rejecting it. React.lazy stored
  // that undefined as the loaded module and threw this TypeError reading
  // `.default`. The listener no longer preventDefaults (see
  // installChunkRecovery below) and lazyWithRecovery converts an
  // undefined resolution back into a chunk error, so the current build
  // cannot manufacture this signature. The pattern is retained so that
  // sessions still running the pre-fix build — whose listener DOES
  // manufacture it — classify it as the chunk failure it is and take the
  // same one-reload recovery. The match stays pinned to the 'default'
  // property read so ordinary undefined-property TypeErrors in app code
  // (e.g. reading 'map') still do NOT match.
  /cannot read properties of undefined \(reading 'default'\)/i, // Chrome / Edge / Brave
  /cannot read property 'default' of undefined/i, // older Chrome
];

export function isChunkLoadError(error) {
  if (!error) return false;
  if (error.name === 'ChunkLoadError') return true;
  const message = typeof error.message === 'string' ? error.message : String(error);
  return CHUNK_MESSAGE_PATTERNS.some((pattern) => pattern.test(message));
}

function defaultStorage() {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function defaultReload() {
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

// Factory with injectable seams (storage / clock / reload) so the decision
// logic is unit-testable without a browser. The app uses the default
// instance below; tests build their own.
export function createChunkRecovery({ storage, now, reload } = {}) {
  const store = storage !== undefined ? storage : defaultStorage();
  const clock = typeof now === 'function' ? now : () => Date.now();
  const doReload = typeof reload === 'function' ? reload : defaultReload;
  // In-page memory of the last recovery, layered under the stored
  // timestamp: the stored value is what survives the reload itself, this
  // covers storage being unavailable (e.g. storage disabled).
  let memoryLastReloadAt = null;

  function lastReloadAt() {
    let stored = null;
    try {
      const raw = store ? store.getItem(CHUNK_RELOAD_STORAGE_KEY) : null;
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed)) stored = parsed;
    } catch {
      // Storage unavailable — fall through with the in-memory value.
    }
    if (stored === null) return memoryLastReloadAt;
    if (memoryLastReloadAt === null) return stored;
    return Math.max(stored, memoryLastReloadAt);
  }

  // Returns true when a recovery reload has been triggered (the caller
  // should stop — the page is going away). Returns false for non-chunk
  // errors and when the guard window is still active; the caller then
  // follows the normal error path.
  function tryRecover(error) {
    if (!isChunkLoadError(error)) return false;
    const t = clock();
    const last = lastReloadAt();
    if (last !== null && t - last < CHUNK_RELOAD_WINDOW_MS) return false;
    memoryLastReloadAt = t;
    try {
      if (store) store.setItem(CHUNK_RELOAD_STORAGE_KEY, String(t));
    } catch {
      // Storage unavailable — the in-memory timestamp above still guards
      // this page; cross-reload guarding is best-effort in that case.
    }
    doReload();
    return true;
  }

  return { isChunkLoadError, tryRecover };
}

const defaultRecovery = createChunkRecovery();

export function tryRecoverFromChunkError(error) {
  return defaultRecovery.tryRecover(error);
}

// React.lazy with the recovery applied: a chunk failure that the guard
// allows triggers the one reload and leaves Suspense showing its fallback
// (a promise that never settles) instead of throwing to the error
// boundary for a failure the reload is about to fix. Anything else —
// non-chunk errors, or a chunk failure inside the guard window — is
// rethrown unchanged.
//
// An importer that RESOLVES to undefined/null is a chunk failure too:
// a dynamic import must resolve to a module namespace object, so an
// empty resolution means the load failed and the error was swallowed
// upstream (the pre-fix 'vite:preloadError' listener did exactly this —
// see installChunkRecovery). Left alone, React.lazy would store the
// undefined as the module and throw the opaque
// "Cannot read properties of undefined (reading 'default')" TypeError —
// AFTER this module's listener had already spent the one guarded
// reload, stranding the user on the error panel (the live 4 Dec 2026
// homepage crash). Convert the empty resolution back into the chunk
// error it really is, so the standard recovery below applies.
export function lazyWithRecovery(importer) {
  return lazy(() =>
    importer()
      .then((mod) => {
        if (mod === undefined || mod === null) {
          throw new Error(
            'Failed to fetch dynamically imported module: the import resolved to ' +
              (mod === null ? 'null' : 'undefined') +
              ' (chunk load failure swallowed upstream)'
          );
        }
        return mod;
      })
      .catch((error) => {
        if (defaultRecovery.tryRecover(error)) {
          return new Promise(() => {});
        }
        throw error;
      })
  );
}

// Vite dispatches 'vite:preloadError' on window when a dynamic import's
// preload fails. This listener's only job is to start the guarded reload
// for import paths that do NOT go through lazyWithRecovery (which has
// its own catch); for lazy paths the reload started here is the same one
// the catch would start, and the guard deduplicates.
//
// It must NEVER call the event's preventDefault. Vite's preload helper
// treats a prevented event as "the failure was handled" and RESOLVES
// the import to `undefined` instead of rejecting it. React.lazy then
// stores that undefined as the loaded module and throws
// "Cannot read properties of undefined (reading 'default')" — while the
// guard, already spent by this listener's reload, refuses the error
// boundary's recovery attempt and strands the user on the error panel
// (root cause of the live 4 Dec 2026 homepage crash: a carrier-aborted
// HomeTutorGrid chunk fetch on a plain homepage load). Leaving the
// event unprevented makes Vite rethrow the REAL chunk error, which
// lazyWithRecovery's catch turns into the guarded reload plus a
// never-settling promise (Suspense fallback) — the designed flow. When
// the guard refuses, the real error reaches the boundary with its true
// message instead of the manufactured TypeError.
export function installChunkRecovery(target) {
  const win = target || (typeof window !== 'undefined' ? window : null);
  if (!win || typeof win.addEventListener !== 'function') return false;
  win.addEventListener('vite:preloadError', (event) => {
    const payload = (event && event.payload) || new Error('Failed to fetch dynamically imported module');
    defaultRecovery.tryRecover(payload);
  });
  return true;
}
