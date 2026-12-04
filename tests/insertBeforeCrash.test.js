// insertBefore NotFoundError — production crash fix (1 Dec 2026).
//
// SYMPTOM: the error boundary intermittently showed "Something went wrong
// loading this section" with "Failed to execute 'insertBefore' on 'Node':
// The node before which the new node is to be inserted is not a child of
// this node." — on the homepage and in a session that ended in the Admin
// Control Room.
//
// ROOT CAUSE: GSAP ScrollTrigger pinning of the homepage #protocol section
// (src/App.jsx, protocol pin effect). On creation, ScrollTrigger's
// _swapPinIn() moves the pinned element into a GSAP-created .pin-spacer
// div (pin.parentNode.insertBefore(spacer, pin); spacer.appendChild(pin)).
// React's fiber tree still records the section as a direct child of the
// homepage wrapper, so any later commit that inserts a sibling BEFORE the
// section — the lazy Academy <Suspense> directly above it resolving is the
// proven trigger — calls wrapper.insertBefore(node, sectionEl) with
// sectionEl no longer a child of the wrapper and the browser throws
// NotFoundError inside React DOM's commitPlacement.
//
// FIX (1 Dec 2026): the section's parent was a React-rendered wrapper div
// passed to ScrollTrigger as a native pinSpacer, so _swapPinIn skipped
// the reparenting entirely and React's sibling model stayed true.
//
// ── UPDATE 4 Dec 2026 (Emmanuel's italki-pattern homepage redesign):
// the #protocol stacking-cards section itself was removed from the
// homepage under the redesign directive — section, pin effect and React
// spacer are all gone, so the crash instance is eliminated together
// with the feature. This is an owner-directed feature removal, NOT a
// fix-by-deletion of the crash: the pins below therefore assert the
// ABSENCE of the whole pinning mechanism, and the crash-class scan +
// the GSAP contract test stay live — if a ScrollTrigger pin ever
// returns to src/, it must arrive with a React-owned pinSpacer or the
// scan fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSrc = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const app = readSrc('src/App.jsx');

test('protocol pin: section, pin effect and spacer were removed with the redesign (4 Dec 2026)', () => {
  assert.ok(!app.includes('id="protocol"'), 'the removed #protocol section is back');
  assert.ok(!app.includes('protocol-stack'), 'the removed protocol stacking cards are back');
  assert.ok(!app.includes('protocolSpacerRef'), 'the protocol pin spacer ref is back');
  assert.ok(!app.includes('protocol-pin-spacer'), 'the protocol pin-spacer wrapper is back');
  assert.ok(!app.includes('pinSpacer'), 'a pinSpacer config is back — a ScrollTrigger pin has returned');
  assert.ok(!app.includes("trigger: '#protocol'"), 'the protocol ScrollTrigger config is back');
});

test('no ScrollTrigger pin anywhere in src (the crash class, not just the instance)', () => {
  const srcDir = path.join(ROOT, 'src');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(jsx?|tsx?)$/.test(entry.name)) files.push(full);
    }
  };
  walk(srcDir);
  let pinCount = 0;
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    let idx = src.indexOf('pin:');
    while (idx !== -1) {
      // The whole enclosing scrollTrigger block: pinSpacer may sit a
      // comment's length below `pin: true`, so scan generously both ways.
      const context = src.slice(Math.max(0, idx - 300), idx + 1000);
      if (/pin:\s*true/.test(src.slice(idx, idx + 20))) {
        pinCount += 1;
        assert.match(context, /pinSpacer:/,
          `${path.relative(ROOT, file)}: a ScrollTrigger pin without a React-owned pinSpacer reparents a React node and reintroduces the insertBefore crash`);
      }
      idx = src.indexOf('pin:', idx + 1);
    }
  }
  assert.equal(pinCount, 0, 'no ScrollTrigger pin exists after the protocol section was removed (4 Dec 2026)');
});

// Contract test against the installed GSAP: with a native (supplied)
// spacer whose element is already the pin's parent, _swapPinIn performs
// no reparenting, and _swapPinOut restores styles only — it never moves
// or removes DOM nodes. Kept live after the redesign: if a pin ever
// returns, this contract is what its pinSpacer integration relies on.
const gsapTriggerPath = path.join(ROOT, 'node_modules', 'gsap', 'ScrollTrigger.js');
test('gsap contract: a native pinSpacer that is already the pin parent is never reparented', { skip: !fs.existsSync(gsapTriggerPath) && 'gsap not installed in this checkout' }, () => {
  const gsapSrc = fs.readFileSync(gsapTriggerPath, 'utf8');
  assert.match(gsapSrc, /if \(pin\.parentNode !== spacer\) \{\s*pin\.parentNode\.insertBefore\(spacer, pin\);/,
    '_swapPinIn must keep the parent-check that skips reparenting for native spacers');
  assert.match(gsapSrc, /spacerIsNative/, 'ScrollTrigger must keep the native-spacer code path');
});
