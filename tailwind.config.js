/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    './index.html',
    './assets/app.js',
  ],
  theme: {
    extend: {
      colors: {
        /* ---- 白色主题：页面 / 卡片 / 描边 / 文字 ---- */
        surface: '#f4f6fc',
        surface2: '#eaeef8',
        card: '#ffffff',
        line: '#e4e9f4',
        line2: '#d2dae9',
        ink: {
          DEFAULT: '#151b2e',
          soft: '#414c68',
          muted: '#7b8598',
          faint: '#a5adbe',
        },

        /* ---- 强调色（在白底上加深，保证对比度）---- */
        brand: {
          50: '#eef1ff',
          100: '#dfe4ff',
          300: '#8f9cf5',
          400: '#6b7bf0',
          500: '#4f5fe8',
          600: '#3f4ed4',
          700: '#3340b0',
        },
        viol: {
          400: '#9a7bff',
          500: '#7c4dff',
        },
        aqua: {
          300: '#5cc9de',
          400: '#0ea5c4',
        },
        gold: {
          300: '#e8b455',
          400: '#d99413',
        },
        coral: {
          400: '#f2587a',
        },
      },
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'PingFang SC',
               'Hiragino Sans GB', 'Microsoft YaHei', 'Source Han Sans SC', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Consolas', 'monospace'],
      },
      boxShadow: {
        glass: '0 18px 44px -22px rgba(31,45,90,.22)',
        glow: '0 10px 24px -12px rgba(79,95,232,.65)',
        board: '0 26px 60px -28px rgba(31,45,90,.42), 0 0 0 1px rgba(31,45,90,.06)',
        pop: '0 30px 70px -28px rgba(31,45,90,.35)',
      },
      keyframes: {
        floaty: {
          '0%,100%': { transform: 'translate3d(0,0,0) scale(1)' },
          '33%': { transform: 'translate3d(30px,26px,0) scale(1.07)' },
          '66%': { transform: 'translate3d(-24px,14px,0) scale(.95)' },
        },
        fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } },
        pop: {
          from: { transform: 'scale(.9)', opacity: '0' },
          to: { transform: 'scale(1)', opacity: '1' },
        },
        toastIn: {
          from: { opacity: '0', transform: 'translateY(14px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        toastOut: { to: { opacity: '0', transform: 'translateY(10px)' } },
        ringPulse: {
          '0%,100%': { boxShadow: '0 0 0 0 rgba(16,163,74,.5)' },
          '50%': { boxShadow: '0 0 0 6px rgba(16,163,74,0)' },
        },
      },
      animation: {
        floaty: 'floaty 24s ease-in-out infinite',
        fadeIn: 'fadeIn .2s ease',
        pop: 'pop .28s cubic-bezier(.2,.9,.3,1.08)',
        toastIn: 'toastIn .26s cubic-bezier(.2,.9,.3,1.1)',
        toastOut: 'toastOut .22s ease forwards',
        ringPulse: 'ringPulse 1.6s infinite',
      },
    },
  },
  plugins: [],
};
