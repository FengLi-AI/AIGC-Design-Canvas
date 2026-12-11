/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        cobalt: {
          50: '#EFF6FF',
          100: '#DBEAFE',
          200: '#BFDBFE',
          border: '#3B84EA',
          500: '#217EE8',
          600: '#2076E5',
          700: '#175ED9',
          800: '#224FE2',
        },
        ink: {
          primary: '#141414',
          secondary: '#525252',
          muted: '#8A8A8E',
        },
        surface: {
          pure: '#FFFFFF',
          subtle: '#F6F6F7',
          muted: '#F1F1F3',
        },
      },
      boxShadow: {
        'card': '0 1px 2px rgba(0, 0, 0, 0.03), 0 6px 20px rgba(0, 0, 0, 0.04)',
        'card-hover': '0 4px 12px rgba(0, 0, 0, 0.05), 0 12px 28px rgba(0, 0, 0, 0.06)',
        'pill': '0 2px 10px rgba(0, 0, 0, 0.05), 0 0 0 1px rgba(0, 0, 0, 0.055)',
        'float': '0 12px 32px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(0, 0, 0, 0.055)',
        'modal': '0 24px 60px rgba(0, 0, 0, 0.14), 0 0 0 1px rgba(0, 0, 0, 0.06)',
      },
    },
  },
  plugins: [],
};
