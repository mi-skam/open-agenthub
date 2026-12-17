// What following a running session costs the browser as more of its history is loaded: opens the
// Workspace of a live session (live.mjs), clicks "Load earlier" N times, then appends one turn per
// second to the transcript the pod serves and records, per turn, the time until it is on screen
// and the main-thread long tasks meanwhile. Run:
//   node render.mjs <chrome-headless-shell> <session-id> <transcript-file-of-live.mjs> <earlier-clicks>
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core')
const [chrome, id, file, clicksArg = '0'] = process.argv.slice(2)
const APP = process.env.APP || 'http://localhost:4173'
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] })
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } })
await page.addInitScript(() => {
  window.__long = []
  new PerformanceObserver(list => { for (const e of list.getEntries()) window.__long.push(e.duration) }).observe({ type: 'longtask', buffered: true })
})
await page.goto(`${APP}/s/${id}`)
await page.waitForSelector('[data-workspace-role]', { state: 'attached', timeout: 120_000 })
const count = () => page.evaluate(() => document.querySelectorAll('[data-workspace-conversation] .timeline > *').length)
for (let i = 0; i < Number(clicksArg); i++) {
  const button = await page.$('[data-load-earlier]:not([disabled])')
  if (!button) break
  const before = await count()
  await button.click()
  await page.waitForFunction(n => document.querySelectorAll('[data-workspace-conversation] .timeline > *').length > n, before)
}
await page.waitForTimeout(1500)
const entries = await count()
await page.evaluate(() => { window.__long = [] })
const shown = []
for (let turn = 0; turn < 8; turn++) {
  const marker = `follow-turn-${Date.now()}-${turn}`
  fs.appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: marker, message: { role: 'assistant', content: [{ type: 'text', text: marker }] } }) + '\n')
  const t = Date.now()
  await page.waitForFunction(m => document.body.innerText.includes(m), marker, { timeout: 30_000 })
  shown.push(Date.now() - t)
  await page.waitForTimeout(1000)
}
const long = await page.evaluate(() => window.__long)
console.log(JSON.stringify({ entries, domNodes: await page.evaluate(() => document.getElementsByTagName('*').length),
  turnShownMs: shown, longTasks: long.length, longTaskMaxMs: Math.round(Math.max(0, ...long)), longTaskTotalMs: Math.round(long.reduce((a, b) => a + b, 0)) }))
await browser.close()
