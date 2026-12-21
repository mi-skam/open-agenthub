// A suggestion and its accept button move nothing (#703), against a real backend and a live Claude CLI.
// Usage (see README.md): CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> \
//   OUT=<dir> SIDE=before|after node hint-layout.cjs
//
// For each screen and colour scheme it waits until the CLI's own prediction shows in the composer
// (sending turns until Claude offers one), records the form, the card, the text field, the control
// row and every control with the suggestion and its accept button shown, then presses Escape,
// which dismisses both, and records them again. Any difference is a layout jump. The row's hit
// areas come from ../WorkspaceFrameProof/composer-controls.cjs; the accept button gets the same
// pixel-by-pixel hit test here. Finally it taps (or clicks) the button on a fresh load and checks
// that the suggestion is in the draft and nothing was sent.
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
  { width: 390, height: 844, touch: true },
  { width: 360, height: 780, touch: true }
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
  const ghost = document.querySelector('[data-composer-suggestion]')
  const accept = document.querySelector('[data-suggestion-accept]')
  const field = form.querySelector('.composer-input').getBoundingClientRect()
  let button = null
  if (accept) {
    const r = accept.getBoundingClientRect(), touch = matchMedia('(pointer: coarse)').matches, size = touch ? 44 : 24
    // Every pixel of the promised square centred on the button must land on it.
    let misses = 0
    for (let dx = 0; dx < size; dx++) for (let dy = 0; dy < size; dy++) {
      const x = r.left + r.width / 2 - size / 2 + dx + 0.5, y = r.top + r.height / 2 - size / 2 + dy + 0.5
      const hit = document.elementFromPoint(x, y)
      if (!hit || !(hit === accept || accept.contains(hit))) misses++
    }
    const visible = [...accept.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim()
    button = { box: box(accept), visibleLabel: visible, name: accept.getAttribute('aria-label'), tabIndex: accept.tabIndex,
      clipped: accept.scrollWidth > accept.clientWidth + 1, insideField: r.left >= field.left - 0.5 && r.right <= field.right + 0.5,
      hitSize: size, hitMisses: misses }
  }
  const input = form.querySelector('textarea')
  const described = input.getAttribute('aria-describedby')
  const status = form.querySelector('[data-suggestion-status]')
  return { parts, ghost: ghost?.textContent || null, ghostOneLine: ghost ? ghost.getBoundingClientRect().height <= 24 : null, button,
    description: described ? document.getElementById(described)?.textContent : null,
    status: status && { role: status.getAttribute('role'), text: status.textContent },
    model: form.querySelector('[data-model-current]')?.textContent || null,
    microphone: !!form.querySelector('.composer-controls .voice-input') }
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
      // A tap (a click with a mouse) accepts into the draft and sends nothing.
      await page.goto(`${origin}/s/${session}`, { waitUntil: 'domcontentloaded' })
      await input.waitFor({ state: 'visible', timeout: 20000 })
      await page.locator('[data-suggestion-accept]').waitFor({ state: 'visible', timeout: 30000 })
      const userTurns = () => page.evaluate(() => document.querySelectorAll('[data-workspace-role=user]').length)
      const before = await userTurns()
      const b = await page.locator('[data-suggestion-accept]').boundingBox()
      const x = b.x + b.width / 2, y = b.y + b.height / 2
      if (screen.touch) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      } else await page.mouse.click(x, y)
      await page.waitForTimeout(2500)
      result.tap = { draft: await input.inputValue(), focused: await page.evaluate(() => document.activeElement?.tagName),
        sent: (await userTurns()) !== before, stopVisible: await page.evaluate(() => { const s = document.querySelector('[data-composer-stop]')
          return !!s && getComputedStyle(s).visibility !== 'hidden' }) }
      await page.screenshot({ path: path.join(out, label + '-3-accepted.png') })
      await input.fill('')
    } catch (e) {
      result.error = String(e.stack || e).slice(0, 400)
    }
    results.push(result)
    const bt = result.withHint?.button
    console.log(label, result.error || `model "${result.withHint.model}", mic ${result.withHint.microphone}, suggestion "${result.withHint.ghost}", ` +
      `button "${bt?.visibleLabel}" ${bt?.box?.[2]}x${bt?.box?.[3]} clipped=${bt?.clipped} hit ${bt?.hitSize}px misses=${bt?.hitMisses}, ` +
      `shifts ${JSON.stringify(result.shifts)}, tap -> draft "${result.tap.draft}" sent=${result.tap.sent}`)
  }
  fs.writeFileSync(path.join(out, `${side}.json`), JSON.stringify(results, null, 1))
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  await browser.close().catch(() => {})
  const failed = results.filter(r => { if (r.error) return true
    const h = r.withHint, w = r.withoutHint, bt = h.button
    return r.shifts.length || !h.ghost || !h.ghostOneLine || w.ghost || w.button || !bt || bt.clipped || !bt.insideField ||
      bt.hitMisses || bt.visibleLabel !== 'Tab: accept' || bt.tabIndex !== -1 || h.description !== `Suggested message: ${h.ghost}` ||
      w.description || h.status?.role !== 'status' || !h.status.text || w.status?.text ||
      (process.env.EXPECT_MIC && !h.microphone) || r.tap.draft !== h.ghost || r.tap.sent || r.tap.stopVisible ||
      [r.withHintMeasure, r.withoutHintMeasure].some(m => m.horizontalScroll || m.composerControls?.list.some(c => c.hitOk === false || c.overflows)) })
  console.log(failed.length ? `FAILED ${failed.map(r => r.label).join(', ')}` : 'all passed')
  process.exit(failed.length ? 1 : 0)
})()
