// The prompt-suggestion hint moves nothing (#703), against a real backend and a live Claude CLI.
// Usage (see README.md): CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> \
//   OUT=<dir> SIDE=before|after node hint-layout.cjs
//
// For each screen and colour scheme it waits until the CLI's own prediction shows in the composer
// (sending turns until Claude offers one), records the form, the card, the text field, the control
// row and every control with the hint shown, then presses Escape, which dismisses the suggestion
// and with it the hint, and records them again. Any difference is a layout jump. Hit areas come
// from the hit test in ../WorkspaceFrameProof/composer-controls.cjs.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const { measure } = require('../WorkspaceFrameProof/composer-controls.cjs')
const fs = require('node:fs')
const path = require('node:path')

const origin = `https://${process.env.UI_HOST}:${Number(process.env.PORT || 5173)}`
const session = process.env.SESSION
const side = process.env.SIDE || 'after'
const out = process.env.OUT || path.join(process.cwd(), 'out')
const user = process.env.PROOF_USER || 'alice'
const TURN_MS = Number(process.env.TURN_MS || 60000)
const screens = [
  { width: 1440, height: 900, touch: false },
  { width: 390, height: 844, touch: true }
].filter(s => !process.env.WIDTHS || process.env.WIDTHS.split(',').includes(String(s.width)))
const schemes = (process.env.SCHEMES || 'light,dark').split(',')

async function signIn(page) {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  for (let i = 0; i < 80; i++) {
    const who = await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('oidc.user:')) return JSON.parse(localStorage.getItem(k)).profile?.preferred_username
      return null
    }).catch(() => null)
    if (who === user && !new URL(page.url()).search.includes('code=')) return
    const link = page.getByRole('link', { name: `Sign in as ${user}` })
    if (await link.count()) await link.click().catch(() => {})
    else {
      const button = page.getByRole('button', { name: /^sign in$/i })
      if (await button.count()) await button.first().click().catch(() => {})
    }
    await page.waitForTimeout(250)
  }
  throw new Error('sign-in did not complete')
}

function layout() {
  const box = el => { if (!el) return null; const r = el.getBoundingClientRect()
    return [r.left, r.top, r.width, r.height].map(v => Math.round(v * 10) / 10) }
  const form = document.querySelector('[data-workspace-composer]')
  const row = form?.querySelector('.composer-controls')
  if (!row) return null
  const parts = { form: box(form), card: box(form.querySelector('.composer-card')),
    'text field': box(form.querySelector('textarea')), row: box(row) }
  for (const el of row.children) {
    if (el.classList.contains('controls-gap') || el.getBoundingClientRect().width === 0) continue
    const name = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 24)
    parts[name] = box(el)
  }
  const hint = document.querySelector('.suggestion-hint')
  const ghost = document.querySelector('[data-composer-suggestion]')
  const hr = hint?.getBoundingClientRect()
  // A hint that overlaps a control would steal its clicks or hide its label.
  const overlaps = hint && hint.textContent.trim() ? [...row.children].filter(el => el !== hint && el.getBoundingClientRect().width > 0)
    .filter(el => { const r = el.getBoundingClientRect(); return r.left < hr.right - 0.5 && r.right > hr.left + 0.5 && r.top < hr.bottom && r.bottom > hr.top })
    .map(el => el.getAttribute('aria-label') || el.className) : []
  // The words the hint shows: a phone hides "to accept suggestion" from sight, not from a screen reader.
  const shown = hint ? [...hint.childNodes].filter(n => n.nodeType === 3 || (n.nodeType === 1 && n.getBoundingClientRect().width > 1)).map(n => n.textContent).join('').trim() : ''
  return { parts, ghost: ghost?.textContent || null,
    hint: hint && { text: hint.textContent, shown, role: hint.getAttribute('role'), inRow: hint.parentElement === row, box: box(hint),
      visibleWidth: Math.round(hint.clientWidth), fullWidth: Math.round(hint.scrollWidth), color: getComputedStyle(hint).color, overlaps } }
}

function shifts(a, b) {
  const moved = []
  for (const [name, r] of Object.entries(a.parts)) {
    const s = b.parts[name]
    if (!s) moved.push({ name, gone: true })
    else if (r.some((v, i) => Math.abs(v - s[i]) > 0.5)) moved.push({ name, from: r, to: s })
  }
  for (const name of Object.keys(b.parts)) if (!a.parts[name]) moved.push({ name, appeared: true })
  return moved
}

async function idle(page) {
  const since = Date.now()
  for (;;) {
    const busy = await page.evaluate(() => {
      const stop = document.querySelector('[data-composer-stop]')
      return /Loading conversation/.test(document.body.innerText) || (!!stop && getComputedStyle(stop).visibility !== 'hidden' && stop.getBoundingClientRect().width > 0)
    })
    if (!busy && Date.now() - since > 2500) return
    if (Date.now() - since > TURN_MS) throw new Error('never idle')
    await page.waitForTimeout(250)
  }
}

// Claude offers a prediction only after it has a conversation; until one shows, send a turn.
async function suggestion(page, input, label) {
  for (let turn = 0; turn < 4; turn++) {
    const until = Date.now() + 20000
    while (Date.now() < until) {
      if (await page.locator('[data-composer-suggestion]').count()) return turn
      await page.waitForTimeout(250)
    }
    await input.click()
    await input.fill(`Run the check (${label}, turn ${turn + 1})`)
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1500)
    await idle(page)
  }
  throw new Error('Claude offered no suggestion')
}

;(async () => {
  fs.mkdirSync(out, { recursive: true })
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  for (const extra of ctx.pages().slice(1)) await extra.close().catch(() => {})
  const page = ctx.pages()[0] || await ctx.newPage()
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  await signIn(page)
  const results = []
  for (const screen of screens) for (const scheme of schemes) {
    const label = `${side}-${screen.width}-${scheme}`
    const result = { label, width: screen.width, scheme, touch: screen.touch }
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: screen.width, height: screen.height, deviceScaleFactor: 1, mobile: screen.touch })
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: screen.touch, maxTouchPoints: screen.touch ? 5 : 1 })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      await page.goto(`${origin}/s/${session}`, { waitUntil: 'domcontentloaded' })
      const input = page.locator('[data-workspace-composer] textarea').first()
      await input.waitFor({ state: 'visible', timeout: 20000 })
      await idle(page)
      result.turnsSent = await suggestion(page, input, label)
      await page.waitForTimeout(500)
      result.withHint = await page.evaluate(layout)
      result.withHintMeasure = await measure(page)
      await page.screenshot({ path: path.join(out, label + '-1-hint.png') })
      await input.focus()
      await page.keyboard.press('Escape')
      await page.waitForTimeout(500)
      result.withoutHint = await page.evaluate(layout)
      result.withoutHintMeasure = await measure(page)
      await page.screenshot({ path: path.join(out, label + '-2-dismissed.png') })
      result.shifts = shifts(result.withHint, result.withoutHint)
    } catch (e) {
      result.error = String(e.stack || e).slice(0, 400)
    }
    results.push(result)
    console.log(label, result.error || `suggestion "${result.withHint.ghost}", hint "${result.withHint.hint?.shown}" ` +
      `${result.withHint.hint?.visibleWidth}/${result.withHint.hint?.fullWidth} px, shifts ${JSON.stringify(result.shifts)}`)
  }
  fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(results, null, 1))
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  await browser.close().catch(() => {})
  const failed = results.filter(r => r.error || r.shifts.length || !r.withHint.ghost || r.withoutHint.ghost ||
    !r.withHint.hint?.text.trim() || r.withoutHint.hint?.text.trim() || r.withHint.hint.role !== 'status' || r.withHint.hint.visibleWidth < r.withHint.hint.fullWidth || r.withHint.hint.overlaps.length ||
    [r.withHintMeasure, r.withoutHintMeasure].some(m => m.horizontalScroll || m.composerControls?.list.some(c => c.hitOk === false || c.overflows)))
  console.log(failed.length ? `FAILED ${failed.map(r => r.label).join(', ')}` : 'all passed')
  process.exit(failed.length ? 1 : 0)
})()
