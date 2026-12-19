import { createApp } from 'vue'
import App from './App.vue'
import { initAuth } from './api.js'
import { applyTheme, watchSystemTheme } from './lib/theme.js'
import { watchKeyboardInset } from './lib/viewport-keyboard.js'
import '@xterm/xterm/css/xterm.css'
import './fonts.js'
import './theme.css'
import './style.css'

// Again here, besides public/theme-boot.js: a page whose boot script did not run (blocked, or an
// old cached index.html) still ends up in the chosen theme, only a moment later.
applyTheme()
watchSystemTheme()
watchKeyboardInset()

// Initialize OIDC first (runtime config + possible callback), then mount the app.
initAuth().then(async () => {
  const root = location.pathname === '/browser-popout'
    ? (await import('./components/BrowserPopout.vue')).default : App
  createApp(root).mount('#app')
})
