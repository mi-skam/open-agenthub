// Runs in <head>, before the stylesheet applies and long before the app loads (#609). It sets
// data-theme on <html> from the stored choice so the first frame is already in the right theme;
// done from the app's own code instead, a light-theme user would see a dark page flash on every
// load and reload. A classic file rather than an inline script, so a Content-Security-Policy
// without 'unsafe-inline' does not silently turn it off. Keep the key and the resolution in step
// with src/lib/theme.js (src/lib/theme.test.js checks both).
(function () {
  var theme = 'dark'
  try {
    var saved = localStorage.getItem('agenthub.theme')
    if (saved === 'light' || saved === 'dark') theme = saved
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches === false) theme = 'light'
  } catch (e) { /* storage blocked: the dark default stays */ }
  document.documentElement.setAttribute('data-theme', theme)
})()
