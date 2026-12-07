/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          moss: '#2E4036',      // Primary
          clay: '#B84A26',      // Accent (deepened from #CC5833 for WCAG AA: white-on-clay 5.19:1, clay-on-cream 4.55:1)
          'clay-light': '#E07A4E', // Terracotta tint for display/label text on dark (moss/charcoal) surfaces
          cream: '#F2F0E9',     // Background
          charcoal: '#1A1A1A',  // Text/Dark
          primary: '#2E4036',
          accent: '#B84A26',
          bg: '#F2F0E9',
          dark: '#1A1A1A'
        },
        // Concept skin (homepage visual match, Emmanuel 7 Dec 2026:
        // "the site was meant to look like the eduvistar.ai.studio
        // copy — make it look identical"): the AI Studio concept's
        // design language — white canvas, deep green lead, gold
        // highlights, near-black ink. Adopted by the homepage and the
        // shared header/footer chrome first, then by the teacher
        // dashboard + application (Phase 4 reskin, 7 Dec 2026 —
        // presentation only, behaviour frozen), then by the parent
        // dashboard (Phase 3) and the admin control room (Phase 5
        // reskin, 7 Dec 2026 — presentation only, behaviour frozen).
        // The brand tokens above now survive only in shared
        // components no phase has adopted yet.
        concept: {
          green: '#0B6B4F',      // Lead green (concept buttons, wordmark)
          deep: '#063F2E',       // Dark green (footer, hover states)
          gold: '#E2A81D',       // Banner lead-ins / eyebrows on green
          ink: '#111714',        // Near-black headline ink
          mist: '#F2F7F4',       // Pale green-grey section wash
          // CTA panels (Emmanuel, 7 Dec 2026: the concept's two-panel
          // close "as it is"): the teacher panel's violet eyebrow/button.
          violet: '#6D28D9',     // Teacher-panel eyebrow + button
          'violet-deep': '#5B21B6' // Teacher-panel button hover
        }
      },
      fontFamily: {
        // One family across the whole site (Emmanuel, 4 Dec 2026):
        // Poppins for sans, headings, display and mono alike — the
        // utility names stay, the typeface is a single voice. Files
        // are self-hosted; see the @font-face block in src/index.css.
        sans: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        heading: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        drama: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
        mono: ['"Poppins"', 'system-ui', '-apple-system', '"Segoe UI"', 'sans-serif'],
      },
      animation: {
        'pulse-slow': 'pulse-slow 2s ease-in-out infinite',
      },
      keyframes: {
        'pulse-slow': {
          '0%, 100%': { opacity: '1', transform: 'scale(1)' },
          '50%': { opacity: '0.6', transform: 'scale(1.2)' },
        }
      }
    },
  },
  plugins: [],
}
