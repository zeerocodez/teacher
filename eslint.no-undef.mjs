// Permanent regression gate for the missing-import incident class.
//
// The Vite build does NOT fail on free variables: a component can call
// useState() or render <ShieldCheck /> with no import and it ships,
// crashing at runtime ("X is not defined") — this took the production
// homepage down (TeacherGradeBadge, 28 Nov 2026) and broke the booking
// modal (BookingModal, ShieldCheck) and an auth fallback (AuthModal,
// firebaseUser/token). The main ESLint config does not enable no-undef,
// so this standalone config exists purely to enforce it over the whole
// source tree. It is exercised by tests/no_undef.test.js (npm test / CI).
import globals from 'globals';

export default [
  {
    files: ['src/**/*.{js,jsx}', 'server.js', 'api/**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node, ...globals.es2022 },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: { 'no-undef': 'error' },
  },
];
