import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        navy: {
          50: '#f0f5fa',
          100: '#dce8f5',
          200: '#b9d1ea',
          300: '#8ab0d9',
          400: '#5a8ac4',
          500: '#3a6cae',
          600: '#2b5692',
          700: '#234577',
          800: '#1b3660',
          900: '#0f2a4a',
          950: '#0a1c33',
        },
      },
      boxShadow: {
        card: '0 1px 3px rgba(15, 42, 74, 0.08), 0 4px 16px rgba(15, 42, 74, 0.06)',
        'card-lg': '0 4px 6px rgba(15, 42, 74, 0.07), 0 12px 32px rgba(15, 42, 74, 0.10)',
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
    },
  },
  plugins: [],
};

export default config;