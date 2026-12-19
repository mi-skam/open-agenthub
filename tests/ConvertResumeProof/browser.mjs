// #669 Chromium proof: the real web app (Vite) in real Chromium, through hub.mjs to the real
// backend conversation path (tests/CodexLiveProof/Host) and to the real Claude Code in the real
// session agent, resumed by rig.cjs (HOLD=1) after an autonomous run. Sends two messages from the
// Workspace composer, then records the conversation rows and the pending "sent" rows.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PW || new URL('../../browser-runtime/node_modules/playwright-core', import.meta.url).pathname)
const SHOTS = process.env.SHOTS || (process.env.RIG_HOME + '/shots')
const TAG = process.env.TAG || 'run'
const executablePath = fs.readdirSync(process.env.HOME + '/.cache/ms-playwright').filter(d => d.startsWith('chromium_headless_shell'))
  .map(d => process.env.HOME + '/.cache/ms-playwright/' + d + '/chrome-headless-shell-linux64/chrome-headless-shell')[0]
fs.mkdirSync(SHOTS, { recursive: true })
const t0 = Date.now()
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a)

const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', e => log('pageerror', e.message))
await page.addInitScript(() => localStorage.setItem('agenthub.preferredUi', 'workspace'))
await page.goto('http://localhost:5173/s/s1')
const composer = page.locator('[data-workspace-composer] textarea')
await composer.waitFor({ timeout: 30000 })
await page.waitForFunction(() => !document.querySelector('[data-workspace-composer] textarea')?.disabled, null, { timeout: 60000 })
await page.waitForTimeout(4000)

const state = () => page.evaluate(() => {
  const rows = [...document.querySelectorAll('[data-workspace-conversation] [data-workspace-role]')]
    .map(el => el.innerText.replace(/\s+/g, ' ').slice(0, 60))
  const pending = [...document.querySelectorAll('[data-pending-message]')].map(el => el.innerText.replace(/\s+/g, ' ').slice(0, 70))
  return { rows, pending }
})
async function send(text) { await composer.fill(text); await composer.press('Enter'); log('SENT', text) }
async function until(fn, ms) { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await page.waitForTimeout(250) } return false }
const has = text => state().then(s => s.rows.some(r => r.includes(text)))

await send('MSG-ONE first after convert')
await page.waitForTimeout(8000)
await send('MSG-TWO second after convert')
const reached = await until(() => has('ANSWER-').then(async any => any && await has('TO-MSG-TWO')), 45000)
const cleared = await until(async () => (await state()).pending.length === 0, 10000)
await page.waitForTimeout(2000)
const final = await state()
await page.screenshot({ path: `${SHOTS}/${TAG}-1440.png` })
await page.setViewportSize({ width: 390, height: 844 })
await page.waitForTimeout(1500)
await page.screenshot({ path: `${SHOTS}/${TAG}-390.png` })
log('RESULT', JSON.stringify({ tag: TAG, replyToMsgTwoShown: reached, pendingCleared: cleared,
  dividers: final.rows.filter(r => /Conversation cleared/.test(r)).length, rows: final.rows, pending: final.pending }))
await browser.close()
