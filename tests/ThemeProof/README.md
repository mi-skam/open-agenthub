# Theme proof (#609)

`theme-proof.mjs` opens the real frontend in Chromium and, for the light and the dark theme at
1440 and 390 px width, takes a screenshot of each main screen and runs an axe-core WCAG 2 A/AA
scan (`wcag2a`, `wcag2aa`, `wcag21aa`) on it. It then checks the first paint: with the app's own
script refused, the page must already carry the chosen theme (stored choice, or the system's when
nothing is stored) and its background.

Screens: sign-in, Home (with a decision and an approval in "Needs you"), Sessions, Workspace (conversation, pending approval, composer with
auto approve on, browser pane chrome), Workspace with an open question, Terminal (an ANSI and
24-bit colour sample sent over a mocked WebSocket), Files, Files → Changes (diff), New session,
Settings → Interface, Admin → Users.

The API and the terminal sockets are answered inside the browser (`page.route`,
`routeWebSocket`) with fixed data from the script. No backend runs, and nothing is sent to a real
instance. That makes this a proof of what the frontend draws, not of backend behaviour.

## Run

```bash
cd frontend && npm ci && npx vite build && npx vite preview --port 4173 --strictPort &
cd browser-runtime && npm ci --ignore-scripts && npx playwright-core install chromium-headless-shell
npm i --prefix /tmp/axe axe-core@4.10.3

PLAYWRIGHT_CORE=$PWD/browser-runtime/node_modules/playwright-core \
CHROME=$(ls -d ~/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell) \
UI_URL=http://127.0.0.1:4173 OUT=/tmp/theme-proof AXE_JS=/tmp/axe/node_modules/axe-core/axe.min.js \
node tests/ThemeProof/theme-proof.mjs
```

Use `vite preview` (the built page), not the dev server: there the stylesheet is a `<link>` in
`<head>`, as in production, so the first-paint check can read the background colour. `ONLY=home,workspace`
limits the screens, `THEMES=dark` the themes (for a before/after run against an older build). A session pod without system libraries needs the rootless Chromium library
setup first (`LD_LIBRARY_PATH`, `FONTCONFIG_FILE`). The output directory gets the screenshots and
`results.json`; neither belongs in the repository.
