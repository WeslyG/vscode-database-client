// tailwind 4 moved its PostCSS plugin into a separate package; the framework itself is no
// longer a plugin, so the old require('tailwindcss') entry does nothing.
module.exports = {
  plugins: [
    require('@tailwindcss/postcss')
  ],
};
