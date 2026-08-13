/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        primary: '#534AB7',
        'primary-light': '#EEEDFE',
        'primary-dark': '#3C3489',
      },
    },
  },
  plugins: [],
}
