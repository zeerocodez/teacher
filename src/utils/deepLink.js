// Button deep-links (Emmanuel, 13 Dec 2026): clicking a next-action
// button — "Add Bank Account", "Edit Profile", "Top Up" — must land
// the user ON the section/form that completes the action, not at the
// top of a tab where they have to hunt for it. Switch tab, wait for
// the section to render, scroll it into view under the sticky header,
// flash a highlight ring, and focus its first field.
export function goToSection({ setActiveTab, tab, anchor, focus = true } = {}) {
  if (tab && setActiveTab) setActiveTab(tab);
  if (!anchor || typeof document === 'undefined') return;
  let tries = 0;
  const attempt = () => {
    const el = document.getElementById(anchor);
    if (!el) {
      if (++tries < 20) setTimeout(attempt, 50);
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    el.classList.add('deep-link-highlight');
    setTimeout(() => el.classList.remove('deep-link-highlight'), 2600);
    if (focus) {
      const field = el.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
      // preventScroll: the smooth scroll above owns positioning.
      if (field) setTimeout(() => field.focus({ preventScroll: true }), 450);
    }
  };
  // Let React render the newly-selected tab first.
  requestAnimationFrame(() => setTimeout(attempt, 30));
}
