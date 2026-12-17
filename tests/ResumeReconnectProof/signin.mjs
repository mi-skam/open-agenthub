// #603: what the page shows after a real OIDC sign-in. Signs in through the local issuer (PKCE,
// real tokens, real backend JWT validation), then for WATCH_S seconds records every failed
// response, console error and any error text in the top bar, banners, toasts and the sidebar.
// With STOP_S the real backend is stopped 3 s in and started again STOP_S later, to show what a
// failing session-list poll does to the page. VIEWPORT=390x844 looks at it the way a phone does,
// where the sidebar is stacked at the top of the screen.
// Env: UI, CHROME, PW_MODULE, OUT, LABEL, WATCH_S (default 20), STOP_S, VIEWPORT (default 1400x900).
import { createRequire } from 'node:module'
import fs from 'node:fs'
import { startBackend, stopBackend } from './backend-control.mjs'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')
const UI = process.env.UI || 'http://localhost:5173'
const OUT = process.env.OUT || '.'
const WATCH_S = Number(process.env.WATCH_S || 20)
const LABEL = process.env.LABEL || 'signin'
const [width, height] = (process.env.VIEWPORT || '1400x900').split('x').map(Number)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const t0 = Date.now()
const at = () => ((Date.now() - t0) / 1000).toFixed(1)

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width, height } })
const events = []
page.on('response', r => { if (r.status() >= 400) events.push([at(), 'HTTP ' + r.status(), r.url().replace(UI, '')]) })
page.on('requestfailed', r => events.push([at(), 'failed', r.url().replace(UI, ''), r.failure()?.errorText]))
page.on('console', m => { if (m.type() === 'error') events.push([at(), 'console', m.text().slice(0, 300)]) })
page.on('pageerror', e => events.push([at(), 'pageerror', String(e).slice(0, 300)]))

await page.goto(UI)
await page.getByRole('button', { name: 'Sign in' }).click()
await page.getByText('Sign in as alice').click()
await page.waitForSelector('.topbar', { timeout: 30000 })
console.log(`[${at()}] signed in`)

// Everything on screen that reads like an error, wherever it is rendered.
const readErrors = () => page.evaluate(() => {
  const pick = sel => [...document.querySelectorAll(sel)].map(el => el.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean)
  return {
    topbar: pick('.topbar'),
    banners: pick('.banner'),
    toasts: pick('[data-toast]'),
    errParagraphs: pick('.err, [role=alert]')
  }
})
const snapshots = []
const stopAt = Number(process.env.STOP_S || 0)
let wrapper
let toastShot = false
for (let s = 0; s < WATCH_S; s++) {
  if (stopAt && s === 3) { wrapper = await stopBackend(); console.log(`[${at()}] backend stopped`) }
  if (stopAt && s === 3 + stopAt) { await startBackend(wrapper, `${OUT}/backend-restart.log`); console.log(`[${at()}] backend started again`) }
  const now = await readErrors()
  const key = JSON.stringify(now)
  if (snapshots.at(-1)?.key !== key) { snapshots.push({ t: at(), key, ...now }); console.log(`[${at()}]`, key) }
  if (!toastShot && now.toasts.length) { toastShot = true; await page.screenshot({ path: `${OUT}/${LABEL}-toast.png` }) }
  if (s === 1) await page.screenshot({ path: `${OUT}/${LABEL}-after.png` })
  if (stopAt && s === 2 + stopAt) await page.screenshot({ path: `${OUT}/${LABEL}-backend-down.png` })
  await sleep(1000)
}
await page.screenshot({ path: `${OUT}/${LABEL}-end.png` })
console.log('failed requests / console errors:')
for (const e of events) console.log('  ', e.join(' '))
fs.writeFileSync(`${OUT}/${LABEL}-results.json`, JSON.stringify({ events, snapshots }, null, 2))
await browser.close()
