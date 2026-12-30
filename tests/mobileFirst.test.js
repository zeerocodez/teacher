// Mobile-first pass (Emmanuel, 4 Dec 2026: "Make it mobile first").
// The phone is the primary device — he reviews everything on it and
// the audience is mobile-first — so the public site's phone layout
// is designed first, not shrunk from desktop. The audit walked the
// homepage, the directory and the public teacher profile at
// 360–400px in source. What already passed is pinned elsewhere
// (homepageItalki: header targets; homepagePremiumPolish: sticky
// bar + hover gating). These pins lock THIS pass's fixes:
//
//   - the hero's first headline line measured ~397px wide in the
//     real Poppins 700 at text-4xl and wrapped, orphaning "tutor";
//     it now sets at 28px on phones (one line, ~309px) and returns
//     to the settled scale from 480px up;
//     — corrected later the same day (Emmanuel, 20:28 WAT): the
//     headline is his agreed copy, "Find an extraordinary tutor"
//     (the "Find" restored), which measures ~371px at 28px and
//     ~318px at 24px — both over a 360px phone's 312px content
//     width — and ~305px at 23px, so the phone size steps down to
//     23px and the restored line also sets on one line; the
//     settled scale from 480px up is unchanged;
//   - the header notification bell was a ~34px target and its
//     w-80 dropdown ran off the left edge of a 360px screen — the
//     bell is 44px now and the panel pins to the viewport below sm;
//   - the toast could size past the viewport — it is inset-x on
//     phones, anchored right from sm up;
//   - TeacherCard Book/View/video actions were ~37px — now 44px;
//   - directory controls (mode switch, stage pills, filter selects,
//     search, sort, pagination, list actions) were 26–40px — the
//     interactive set is 44px+ (48px for the filter selects/search);
//   - the profile booking calendar's day cells were 28px circles —
//     they now fill their grid track at 40px tall, slot chips are
//     44px, the mobile tab switcher and sticky Book bar are 44/48px
//     and the sticky bar respects the safe-area inset.
// Verified in code, like every pass before it — the on-device
// eyeball is Emmanuel's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const ROOT = process.cwd();
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const appJsx = readSrc('src/App.jsx');
const directory = readSrc('src/components/TutorDirectory.jsx');
const profile = readSrc('src/components/TeacherPublicProfile.jsx');

test('mobile-first hero: headline fits phones without overflow (re-pinned 25 Dec 2026)', () => {
  // RE-PINNED 25 Dec 2026: Emmanuel replaced the hero copy with the
  // longer "Every step of their journey and every stage of their
  // growth. We are here!" — the headline scale stepped down
  // (42px -> 32px phone, 48px -> 36px from 480px, 60px -> 48px
  // desktop) so the longer copy fits phone width without overflow.
  // The guarantee is unchanged: one balanced tight-leading block,
  // big and bold on phones, no horizontal overflow.
  const span = appJsx.match(/<h1 className="hero-fade[^"]*text-balance leading-\[1\.08\][^"]*">/);
  assert.ok(span, 'hero headline must be one balanced tight-leading block');
  assert.ok(span[0].includes('text-[2rem]'), 'phone headline must be 32px for the longer 25 Dec copy');
  assert.ok(span[0].includes('min-[480px]:text-4xl'), '36px from 480px');
  assert.ok(span[0].includes('md:text-5xl'), 'desktop scale for the longer copy');
  assert.ok(appJsx.includes('<BrandLogo compact className="h-8 min-[390px]:h-9 min-[430px]:h-11"'), 'mobile logo sized without header overflow');
});

test('mobile-first header: bell is a 44px target and its panel cannot clip off a phone screen', () => {
  const bell = appJsx.match(/onClick=\{\(\) => setShowNotificationsDropdown\(!showNotificationsDropdown\)\}\s*className="([^"]*)"/);
  assert.ok(bell, 'notification bell button must exist');
  assert.ok(bell[1].includes('min-w-[44px]') && bell[1].includes('min-h-[44px]'), 'bell tap target must be at least 44px');
  assert.ok(appJsx.includes('max-sm:fixed max-sm:left-4 max-sm:right-4'), 'notifications panel must pin to the viewport below sm');
  assert.ok(appJsx.includes('max-sm:w-auto'), 'notifications panel must not keep its fixed w-80 on phones');
});

test('mobile-first toast: inset on both sides on phones, right-anchored from sm', () => {
  assert.ok(appJsx.includes('fixed bottom-6 right-6 left-6 sm:left-auto'), 'toast must be inset-x on phones');
});

test('mobile-first cards: TeacherCard actions are 44px targets', () => {
  // RE-PINNED 7 Dec 2026 (teacher-card concept match, Emmanuel): the
  // card was redesigned to the AI Studio concept — Book Lesson is now
  // the concept-green pill in the pinned price row, View Profile a
  // ghost pill beneath it, and the intro-video action is the white
  // overlay pill on the photo. The 44px touch-target guarantee this
  // test exists to protect is unchanged; only the class strings moved.
  assert.ok(directory.includes('min-h-[44px] py-2.5 px-5 rounded-full bg-concept-green'), 'Book Lesson must be 44px tall');
  assert.ok(directory.includes('min-h-[44px] py-2.5 px-4 rounded-full border border-stone-200'), 'View Profile must be 44px tall');
  assert.ok(directory.includes('min-h-[44px]') && directory.includes('rounded-full bg-white/95 px-4 py-2'), 'intro-video pill must be 44px tall');
});

test('mobile-first directory: filter and navigation controls are 44px+', () => {
  // RE-PINNED 30 Dec 2026 (Modesayo Find Tutors DNG bar): the filter
  // bar was rebuilt exactly like DNG — five labelled selects + Search
  // Tutors at 52px, second row (search / price / more / matchmaker /
  // sort) at 52px, More-filters mode + stage buttons at 48px. The
  // 44px+ touch-target guarantee is unchanged and now exceeded.
  assert.ok(directory.includes('min-h-[52px] w-full lg:w-auto px-6 rounded-full bg-[#104760]'), 'Search Tutors must be 52px');
  assert.ok((directory.match(/min-h-\[52px\] rounded-xl border border-black\/15 bg-white px-3 py-3/g) || []).length >= 5, 'the five DNG filter selects must be 52px');
  assert.ok(directory.includes('min-h-[48px] px-4 rounded-full font-sans font-bold text-xs uppercase tracking-wider'), 'mode switch buttons must be 48px');
  assert.ok(directory.includes('min-h-[48px] inline-flex items-center px-4 rounded-full'), 'stage pills must be 48px');
  assert.ok(directory.includes('min-h-[52px] rounded-full border border-black/15 bg-white pl-11'), 'name search must be 52px');
  assert.ok(directory.includes('min-w-[44px] min-h-[44px] px-2.5 py-2 rounded-xl'), 'pagination numbers must be 44px');
  assert.ok(directory.includes('min-h-[44px] py-2 px-5 rounded-full bg-concept-green'), 'list-view Book must be 44px');
});

test('mobile-first profile: booking calendar and sticky bar targets', () => {
  assert.ok(profile.includes('h-10 w-full rounded-full text-[11px] font-mono'), 'calendar day cells must fill their track at 40px tall');
  assert.ok(!profile.includes('h-7 w-7 rounded-full'), 'the 28px day circles must be gone');
  assert.ok(profile.includes('min-h-[44px] inline-flex items-center py-1.5 px-4 rounded-xl border font-mono'), 'slot chips must be 44px');
  assert.ok(profile.includes('pb-[calc(0.75rem+env(safe-area-inset-bottom))]'), 'sticky bar must respect the safe-area inset');
  // RE-PINNED 7 Dec 2026 (Phase 2 public-pages reskin): the sticky
  // Book Lesson Now CTA moved from brand clay to concept green, the
  // Phase 1 primary-CTA colour. The 48px guarantee is unchanged.
  assert.ok(profile.includes('btn-magnetic min-h-[48px] px-5 py-2.5 rounded-full bg-concept-green'), 'sticky Book Lesson Now must be 48px');
  const tabs = profile.match(/min-h-\[44px\] py-2\.5 px-3 rounded-xl font-heading/g) || [];
  assert.equal(tabs.length, 3, 'all three mobile profile tabs must be 44px');
});
