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
