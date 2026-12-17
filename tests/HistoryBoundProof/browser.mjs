// Opens sessions in real Chromium against the real backend (through the built web app served by
// `vite preview`, which proxies /api like production's ingress) and reports what opening costs:
// time until the newest message is on screen, bytes the browser fetched from /api, rendered
// conversation entries, DOM size and JS heap. With --earlier N it also clicks "Load earlier" N
// times and times each click. Run:
//   node browser.mjs <chrome-headless-shell> <workspace|terminal> <session-id>... [--earlier N] [--json out.json] [--shots dir]
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core')
const args = process.argv.slice(2)
const flag = name => { const i = args.indexOf(name); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v }
const earlierClicks = Number(flag('--earlier') || 0)
const jsonOut = flag('--json')
const shots = flag('--shots')
const [chrome, ui, ...ids] = args
const APP = process.env.APP || 'http://localhost:4173'
const browser = await chromium.launch({ executablePath: chrome, args: ['--no-sandbox'] })
const results = []
for (const id of ids) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addInitScript(mode => { try { localStorage.setItem('agenthub.preferredUi', mode) } catch { } }, ui)
  const page = await context.newPage()
  const api = []
  page.on('response', async res => {
    const url = new URL(res.url())
    if (!url.pathname.startsWith('/api/sessions/' + id)) return
    let size = 0
    try { size = (await res.body()).length } catch { }
    api.push({ path: url.pathname.replace('/api/sessions/' + id, '') + url.search, size, ms: Math.round(res.request().timing().responseEnd) })
  })
  const started = Date.now()
  await page.goto(`${APP}/s/${id}`)
  let shown
  if (ui === 'workspace') {
    await page.waitForFunction(() => document.querySelector('[data-workspace-conversation] .timeline [data-workspace-role], [data-workspace-conversation] .timeline pre, [data-conversation-empty], [data-workspace-conversation] [role=alert]'), null, { timeout: 120_000 })
    shown = Date.now() - started
  } else {
    // The ended terminal replays the stored scrollback into xterm; done when rows hold text.
    await page.waitForFunction(() => [...document.querySelectorAll('.xterm-rows > div')].some(r => r.textContent.trim().length > 0), null, { timeout: 120_000 })
    shown = Date.now() - started
  }
  await page.waitForTimeout(1500)
  if (shots) await page.screenshot({ path: `${shots}/${ui}-${id}.png` })
  const shownText = await page.evaluate(() => ({ error: document.querySelector('[data-workspace-conversation] [role=alert]')?.textContent?.trim() || null,
    newest: [...document.querySelectorAll('[data-workspace-role=assistant]')].at(-1)?.textContent?.trim().slice(0, 40) || null,
    first: document.querySelector('[data-conversation-boundary]')?.textContent?.trim() || null }))
  const metrics = await page.evaluate(() => ({
    entries: document.querySelectorAll('[data-workspace-conversation] .timeline > *').length,
    domNodes: document.getElementsByTagName('*').length,
    heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576)
  }))
  const clicks = []
  for (let i = 0; i < earlierClicks; i++) {
    const button = await page.$('[data-load-earlier]:not([disabled])')
    if (!button) break
    const before = await page.evaluate(() => document.querySelectorAll('[data-workspace-conversation] .timeline > *').length)
    const t = Date.now()
    await button.click()
    await page.waitForFunction(n => document.querySelectorAll('[data-workspace-conversation] .timeline > *').length > n, before, { timeout: 120_000 })
    clicks.push(Date.now() - t)
  }
  // A live poll re-renders the list; time one forced re-render with everything loaded so far.
  const after = await page.evaluate(() => ({
    entries: document.querySelectorAll('[data-workspace-conversation] .timeline > *').length,
    domNodes: document.getElementsByTagName('*').length,
    heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576)
  }))
  const r = { id, ui, shownMs: shown, ...shownText, apiBytes: api.reduce((a, b) => a + b.size, 0), requests: api, ...metrics, earlierClicksMs: clicks, afterEarlier: after }
  results.push(r)
  console.log(JSON.stringify(r))
  await context.close()
}
await browser.close()
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 2))
