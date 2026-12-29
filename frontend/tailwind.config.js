/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    screens: {
      'sm': '375px',   // Mobile breakpoint
      'md': '768px',   // Tablet breakpoint
      'lg': '1280px',  // Desktop breakpoint
    },
    extend: {
      fontFamily: {
        serif: ['"Source Serif 4"', 'Georgia', 'serif'],
        sans: ['"Inter"', 'system-ui', '-apple-system', 'sans-serif'],
      },
      colors: {
        forest: {
          DEFAULT: 'var(--brand-primary)',
          hover: 'var(--brand-primary-hover)',
          disabled: 'var(--brand-disabled)',
        },
        terracotta: {
          DEFAULT: 'var(--accent-primary)',
          mid: 'var(--accent-mid)',
        },
        cream: {
          card: 'var(--surface-card)',
          muted: 'var(--surface-muted)',
          empty: 'var(--surface-empty)',
          sage: 'var(--surface-sage-tint)',
        },
      },
      borderRadius: {
        'theme-card': 'var(--radius-card)',
        'theme-inner': 'var(--radius-inner)',
        'theme-bubble': 'var(--radius-bubble)',
        'theme-pill': 'var(--radius-pill)',
      },
      boxShadow: {
        'theme-card': 'var(--shadow-card)',
        'theme-control': 'var(--shadow-control)',
        brutal: '4px 4px 0px 0px #000000',
        'brutal-sm': '2px 2px 0px 0px #000000',
        'brutal-dark': '4px 4px 0px 0px #ffffff',
        'brutal-dark-sm': '2px 2px 0px 0px #ffffff',
      },
    },
  },
  plugins: [],
}
