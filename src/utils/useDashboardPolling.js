import { useEffect, useRef } from 'react';

// Live dashboard polling (persona review §8, Emmanuel 5 Dec 2026:
// "we need to keep refreshing to see changes. can this be done
// automatically").
//
// Parent and teacher dashboards used to fetch once on mount: a
// booking confirmed on the other side changed nothing on screen
// until a manual reload — the teacher at 17:13 on 5 Dec could not
// even SEE a real booking without logging out and back in. The
// server endpoints already force fresh reads per load, so polling
// the same fetch is safe. This module is the shared mechanism:
//
//   • ~30s cadence, plus an immediate refetch when the tab becomes
//     visible again or the window regains focus;
//   • paused while the tab is hidden (no interval work at all);
//   • HARD RULE — a tick is SKIPPED, never deferred-and-applied,
//     whenever the user is mid-anything: a modal is open, an action
//     request is in flight, or focus sits inside a text field.
//     The refetch itself only replaces server data through the
//     dashboards' existing setState paths — it never remounts a
//     list, never rewrites a form field, never moves scroll.
//
// The controller is environment-injected so its cadence/pause/skip
// semantics are unit-testable without a DOM; the hook below wires
// it to the real window/document.

export function isEditableFocus(doc) {
  const el = doc && doc.activeElement;
  if (!el) return false;
  const tag = String(el.tagName || '').toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
}

export function createDashboardPoller({ refetch, shouldSkip = () => false, intervalMs = 30000, env }) {
  let timer = null;
  let running = false;

  const tick = () => {
    if (!running) return;
    if (env.isHidden()) return; // hidden tab: pause entirely
    if (env.isEditableFocus()) return; // user is typing — never clobber
    if (shouldSkip()) return; // modal open / action in flight
    refetch();
  };

  const onVisibilityChange = () => { if (!env.isHidden()) tick(); };
  const onFocus = () => tick();

  return {
    start() {
      if (running) return;
      running = true;
      timer = env.setInterval(tick, intervalMs);
      env.addEventListener('visibilitychange', onVisibilityChange);
      env.addEventListener('focus', onFocus);
    },
    stop() {
      running = false;
      if (timer !== null) env.clearInterval(timer);
      timer = null;
      env.removeEventListener('visibilitychange', onVisibilityChange);
      env.removeEventListener('focus', onFocus);
    },
    // Exposed for tests: one interval tick, exactly as the timer fires it.
    tick,
  };
}

function browserEnv() {
  const doc = typeof document !== 'undefined' ? document : null;
  const win = typeof window !== 'undefined' ? window : null;
  return {
    isHidden: () => (doc ? doc.hidden === true : false),
    isEditableFocus: () => isEditableFocus(doc),
    setInterval: (fn, ms) => (win ? win.setInterval(fn, ms) : null),
    clearInterval: (id) => { if (win) win.clearInterval(id); },
    addEventListener: (type, fn) => {
      if (type === 'visibilitychange') { if (doc) doc.addEventListener(type, fn); }
      else if (win) win.addEventListener(type, fn);
    },
    removeEventListener: (type, fn) => {
      if (type === 'visibilitychange') { if (doc) doc.removeEventListener(type, fn); }
      else if (win) win.removeEventListener(type, fn);
    },
  };
}

// useDashboardPolling(refetch, { shouldSkip, intervalMs })
// refetch/shouldSkip are read through refs, so callers pass their
// per-render closures directly — the poller always sees the latest
// state (which modal is open, which action is in flight).
export function useDashboardPolling(refetch, { shouldSkip, intervalMs = 30000 } = {}) {
  const refetchRef = useRef(refetch);
  const skipRef = useRef(shouldSkip);

  // Keep both refs at the latest closures. Written in an effect, not
  // during render (react-hooks/refs, CI-green fix 7 Dec 2026): the
  // poller reads the refs only on a tick / focus / visibility event —
  // all after commit, when this effect has already run — so it still
  // always sees the latest state, exactly as the render-time writes
  // guaranteed.
  useEffect(() => {
    refetchRef.current = refetch;
    skipRef.current = shouldSkip;
  });

  useEffect(() => {
    const poller = createDashboardPoller({
      refetch: () => refetchRef.current(),
      shouldSkip: () => (skipRef.current ? skipRef.current() : false),
      intervalMs,
      env: browserEnv(),
    });
    poller.start();
    return () => poller.stop();
  }, [intervalMs]);
}
