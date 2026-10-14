/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{ts,tsx,js,jsx}',
  ],
  theme: {
    extend: {
      boxShadow: {
        '3xl': '0 35px 60px -12px rgba(0, 0, 0, 0.25)',
      },
      borderRadius: {
        'lg': '0.375rem', // mapping lg to md size
        'xl': '0.5rem',   // mapping xl to lg size
        '2xl': '0.75rem', // mapping 2xl to xl size
        '3xl': '1rem',    // mapping 3xl to 2xl size
      },
      fontFamily: {
        sans: ['Montserrat', 'Inter', 'sans-serif'],
      },
    }
  },
  plugins: []
};
