// Header selector dropdowns (Emmanuel, 4 Dec 2026: "language switcher
// and currency selector collapse into a drop down"). His screenshot of
// the admin dashboard showed the header row overflowing the viewport —
// LOGOUT clipped off the right edge — because the segmented EN/FR/SW
// pill and the long "CHOOSE YOUR PREFERRED CURRENCY:" label were the
// two widest items in the bar. Both are now compact dropdown buttons
// (current value + chevron) opening menus in the account-menu pattern.
// These pins lock that in source: dropdowns not wide controls, every
// language/currency option still offered, selection behaviour
// unchanged, LOGOUT + BACK TO PUBLIC SITE present in the bar, and the
// flex-resilience tweaks (shrinkable nav group, truncating name block)
// that keep the row inside the viewport. (Verified in code — the
// build environment cannot render Emmanuel's logged-in window size.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const appJsx = readSrc('src/App.jsx');

test('header dropdowns: language is a compact dropdown button, not the segmented pill', () => {
  // State for the two menus exists.
  assert.ok(appJsx.includes('const [isLangMenuOpen, setIsLangMenuOpen] = useState(false)'), 'language menu state missing');
  assert.ok(appJsx.includes('const [isCurrencyMenuOpen, setIsCurrencyMenuOpen] = useState(false)'), 'currency menu state missing');

  // The button: first aria-label="Language" in the file is the desktop
  // dropdown button (the drawer select comes later in source).
  const btnIdx = appJsx.indexOf('aria-label="Language"');
  assert.notEqual(btnIdx, -1, 'language dropdown button missing');
  const btnWrap = appJsx.slice(Math.max(0, btnIdx - 700), btnIdx + 250);
  assert.ok(btnWrap.includes('<button'), 'language control must be a button');
  assert.ok(btnWrap.includes('aria-haspopup="menu"'), 'language button must declare a menu');
  assert.ok(btnWrap.includes('aria-expanded={isLangMenuOpen}'), 'language button must expose expanded state');
  assert.ok(btnWrap.includes('min-h-[44px]'), 'language button tap target must be at least 44px');
  assert.ok(btnWrap.includes('<Globe'), 'language button must carry the globe mark');

  // The old wide controls are gone: no "Lang:" label, no segmented pill.
  assert.ok(!appJsx.includes('Lang:'), 'the wide "Lang:" label is back');
  assert.ok(
    !appJsx.includes('bg-black/15 border border-white/10 rounded-full p-1 select-none'),
    'the segmented EN/FR/SW pill is back'
  );

  // The menu offers every language and applies + closes on selection.
  assert.ok(appJsx.includes("setLang(item.code); setIsLangMenuOpen(false);"), 'language selection must apply and close the menu');
  for (const [code, name] of [['en', 'English'], ['fr', 'Français'], ['sw', 'Kiswahili']]) {
    assert.ok(appJsx.includes(`{ code: '${code}'`), `language option ${code} missing`);
    assert.ok(appJsx.includes(name), `language name ${name} missing`);
  }
  // Esc closes the menu (account-menu pattern: overlay click-away too).
  assert.ok(appJsx.includes("if (e.key === 'Escape') setIsLangMenuOpen(false);"), 'language menu must close on Esc');
  assert.ok(appJsx.includes('onClick={() => setIsLangMenuOpen(false)}'), 'language menu must close on outside click');
});

test('header dropdowns: currency is a compact dropdown button, long label dropped', () => {
  // The long label is no longer rendered in the header.
  assert.ok(!appJsx.includes("t('chooseCurrency')"), 'the long currency label is back in the header');

  // The desktop control is a button + menu, not the native select: the
  // first aria-label="Preferred Currency" is the dropdown button.
  const btnIdx = appJsx.indexOf('aria-label="Preferred Currency"');
  assert.notEqual(btnIdx, -1, 'currency dropdown button missing');
  const btnWrap = appJsx.slice(Math.max(0, btnIdx - 700), btnIdx + 250);
  assert.ok(btnWrap.includes('<button'), 'currency control must be a button');
  assert.ok(!btnWrap.includes('<select'), 'desktop currency control must not be the wide native select');
  assert.ok(btnWrap.includes('aria-haspopup="menu"'), 'currency button must declare a menu');
  assert.ok(btnWrap.includes('aria-expanded={isCurrencyMenuOpen}'), 'currency button must expose expanded state');
  assert.ok(btnWrap.includes('min-h-[44px]'), 'currency button tap target must be at least 44px');

  // Every currency the old selector offered is still offered, with its
  // symbol label, and selection applies + closes exactly as before.
  for (const label of ['₦ NGN', '$ USD', '£ GBP', '€ EUR', '₵ GHS', '$ CAD']) {
    assert.ok(appJsx.includes(`label: '${label}'`), `currency option ${label} missing`);
  }
  assert.ok(
    appJsx.includes('handleCurrencyChange(curr.code); setIsCurrencyMenuOpen(false);'),
    'currency selection must apply via handleCurrencyChange and close the menu'
  );
  assert.ok(appJsx.includes("if (e.key === 'Escape') setIsCurrencyMenuOpen(false);"), 'currency menu must close on Esc');
  assert.ok(appJsx.includes('onClick={() => setIsCurrencyMenuOpen(false)}'), 'currency menu must close on outside click');

  // Opening one menu closes the other.
  assert.ok(appJsx.includes('setIsLangMenuOpen(!isLangMenuOpen); setIsCurrencyMenuOpen(false);'), 'opening language must close currency');
  assert.ok(appJsx.includes('setIsCurrencyMenuOpen(!isCurrencyMenuOpen); setIsLangMenuOpen(false);'), 'opening currency must close language');
});

test('header dropdowns: LOGOUT and BACK TO PUBLIC SITE stay in the bar; row cannot overflow', () => {
  // The desktop Logout button is still rendered in the header cluster.
  const logoutIdx = appJsx.indexOf('onClick={handleLogout}');
  assert.notEqual(logoutIdx, -1, 'desktop Logout button missing');
  const logoutBtn = appJsx.slice(logoutIdx, logoutIdx + 500);
  assert.ok(logoutBtn.includes('hidden lg:inline-block'), 'desktop Logout must render at lg+');
  assert.ok(logoutBtn.includes('Logout'), 'desktop Logout label missing');

  // The admin view toggle keeps both labels.
  assert.ok(appJsx.includes("'Back to Public Site' : 'Admin Dashboard'"), 'Back to Public Site toggle missing');

  // Flex resilience: the middle nav group may shrink (min-w-0) instead
  // of pushing the right cluster past the viewport, and the user-name
  // block truncates and yields below xl.
  // — RE-PINNED 7 Dec 2026 (concept visual match): the desktop nav is
  // now the concept's five-item centred group; it keeps the same
  // resilience contract — min-w-0 shrinkable, now also flex-1 with
  // justify-center so it absorbs slack instead of pushing the right
  // cluster out. The selector dropdowns moved to xl+ (hidden xl:flex)
  // to make room for the wider nav at lg; both stay reachable at
  // every width via the mobile drawer (pinned below).
  assert.ok(
    appJsx.includes('hidden lg:flex flex-1 items-center justify-center gap-5 xl:gap-9 min-w-0'),
    'desktop nav group must be shrinkable (min-w-0)'
  );
  const nameIdx = appJsx.indexOf('{currentUser.displayName}');
  const nameWrap = appJsx.slice(Math.max(0, nameIdx - 400), nameIdx + 100);
  assert.ok(nameWrap.includes('hidden xl:flex'), 'user-name block must yield below xl');
  assert.ok(nameWrap.includes('truncate'), 'user name must truncate instead of widening the bar');
});

test('header dropdowns: both selectors stay reachable in the mobile drawer', () => {
  const drawerIdx = appJsx.indexOf('Mobile menu drawer');
  assert.notEqual(drawerIdx, -1, 'mobile drawer missing');
  const drawer = appJsx.slice(drawerIdx);
  assert.ok(drawer.includes('aria-label="Language"'), 'drawer language selector missing');
  assert.ok(drawer.includes('aria-label="Currency"'), 'drawer currency selector missing');
  for (const code of ['NGN', 'USD', 'GBP', 'EUR', 'GHS', 'CAD']) {
    assert.ok(drawer.includes(`'${code}'`), `drawer currency ${code} missing`);
  }
});
