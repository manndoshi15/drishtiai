/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#141210',
        panel: '#1E1B18',
        lane: '#262220',
        line: '#312C27',
        text: '#EDE8E1',
        dim: '#8B8179',
        calm: '#5C8A6B',
        warn: '#C9A227',
        alert: '#B4534A',
        accent: '#6E8FA8',
      },
      fontFamily: {
        sans: ['Inter', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      spacing: {
        // 8px scale is Tailwind default; keep explicit aliases for clarity
      },
      transitionDuration: {
        DEFAULT: '200ms',
      },
    },
  },
  plugins: [],
}
