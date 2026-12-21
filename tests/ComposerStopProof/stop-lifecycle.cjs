// Stop only while a turn runs (#686), against a real backend and a live agent turn.
// Usage (see README.md): CDP=http://<browser-pod>:9222 UI_HOST=<pod-ip> SESSION=<id> KIND=terminal|chat \
//   OUT=<dir> SIDE=before|after node stop-lifecycle.cjs
//
// For each screen and colour scheme it sends one message from the composer and samples the row
// every 50 ms: when Stop becomes visible after the send, and when it disappears after the turn.
// It also records where every other control of the row sits while idle, while the turn runs and
// after it, so a control that moves when Stop comes and goes shows up as a shift. Hit areas are
// measured by the hit test in ../WorkspaceFrameProof/composer-controls.cjs.
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/session-agent/node_modules/playwright-core')
const { measure } = require('../WorkspaceFrameProof/composer-controls.cjs')
const fs = require('node:fs')
const path = require('node:path')

const origin = `https://${process.env.UI_HOST}:${Number(process.env.PORT || 5173)}`
const session = process.env.SESSION
const kind = process.env.KIND || 'terminal'
const side = process.env.SIDE || 'after'
const out = process.env.OUT || path.join(process.cwd(), 'out')
const user = process.env.PROOF_USER || 'alice'
// How long a turn may take: the rig's mock model runs a tool that sleeps 10 s.
const TURN_MS = Number(process.env.TURN_MS || 60000)
const screens = [
  { width: 1440, height: 900, touch: false },
  { width: 390, height: 844, touch: true }
].filter(s => !process.env.WIDTHS || process.env.WIDTHS.split(',').includes(String(s.width)))
const schemes = (process.env.SCHEMES || 'light,dark').split(',')
// FOCUS=end: send with Enter, Tab to Stop and wait for the turn to end. FOCUS=space: the same,
// then Space on Stop interrupts the turn. Either way focus must land in the text field.
const focus = process.env.FOCUS || ''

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

// The state of the composer row: Stop as a person and a screen reader meet it, and the left edge
// of every other control.
function rowState() {
  const row = document.querySelector('.composer-controls') || document.querySelector('.message-composer .composer-row')
  if (!row) return null
  const stop = row.querySelector('[data-composer-stop], [data-chat-stop]')
  const send = row.querySelector('[data-composer-send], [data-chat-send]')
  let stopState = { present: false, visible: false }
  if (stop) {
    const r = stop.getBoundingClientRect(); const s = getComputedStyle(stop)
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
    stopState = { present: true, visible: s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0,
      ariaHidden: stop.getAttribute('aria-hidden'), tabIndex: stop.tabIndex, disabled: stop.disabled,
      hitAtCentre: !!hit && (hit === stop || stop.contains(hit)), color: s.color, box: [Math.round(r.left), Math.round(r.width)] }
  }
  const others = [...row.children].filter(el => el !== stop && el.getBoundingClientRect().width > 0 && !el.classList.contains('controls-gap') && !el.classList.contains('row-gap'))
    .map(el => ({ name: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 24),
      left: Math.round(el.getBoundingClientRect().left * 10) / 10, top: Math.round(el.getBoundingClientRect().top * 10) / 10,
      width: Math.round(el.getBoundingClientRect().width * 10) / 10 }))
  // The text field and the row itself: a strip mounted under the composer moved both up (#686).
  const input = document.querySelector('[data-workspace-composer] textarea, [data-chat-input]')
  others.push({ name: 'row', left: Math.round(row.getBoundingClientRect().left * 10) / 10, top: Math.round(row.getBoundingClientRect().top * 10) / 10,
    width: Math.round(row.getBoundingClientRect().width * 10) / 10 })
  if (input) others.push({ name: 'text field', left: Math.round(input.getBoundingClientRect().left * 10) / 10,
    top: Math.round(input.getBoundingClientRect().top * 10) / 10, width: Math.round(input.getBoundingClientRect().width * 10) / 10 })
  // The prompt-suggestion hint (a line between the text field and the row) shows only at an idle
  // prompt with a suggestion; it moves the text field by its own height, not because of Stop.
  const hint = document.querySelector('.suggestion-hint')
  return { suggestionHint: !!hint && hint.getBoundingClientRect().height > 0, stop: stopState, send: send && { label: send.getAttribute('aria-label'), path: send.querySelector('svg path')?.getAttribute('d') },
    others, rowHeight: Math.round(row.getBoundingClientRect().height) }
}

function shifts(a, b) {
  const moved = []
  for (const c of a.others) {
    if (c.name === 'text field' && a.suggestionHint !== b.suggestionHint) continue
    const d = b.others.find(x => x.name === c.name)
    if (!d) moved.push({ name: c.name, gone: true })
    else if (Math.abs(d.left - c.left) > 0.5 || Math.abs(d.top - c.top) > 0.5 || Math.abs(d.width - c.width) > 0.5)
      moved.push({ name: c.name, from: [c.left, c.top, c.width], to: [d.left, d.top, d.width] })
  }
  return moved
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
  let n = 0
  for (const screen of screens) for (const scheme of schemes) {
    n += 1
    const label = `${side}-${kind}-${screen.width}-${scheme}${focus ? '-focus-' + focus : ''}`
    const result = { label, kind, width: screen.width, scheme, touch: screen.touch }
    try {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: screen.width, height: screen.height, deviceScaleFactor: 1, mobile: screen.touch })
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: screen.touch, maxTouchPoints: screen.touch ? 5 : 1 })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })
      await page.goto(`${origin}/s/${session}`, { waitUntil: 'domcontentloaded' })
      const input = page.locator('[data-workspace-composer] textarea, [data-chat-input]').first()
      await input.waitFor({ state: 'visible', timeout: 20000 })
      // Idle: the conversation is loaded, and the agent is up with its previous turn over.
      const idleSince = Date.now()
      for (;;) {
        const s = await page.evaluate(rowState)
        const loading = await page.evaluate(() => /Loading conversation/.test(document.body.innerText))
        if (s && !s.stop.visible && !loading && Date.now() - idleSince > 2500) break
        if (Date.now() - idleSince > TURN_MS) throw new Error('never idle')
        await page.waitForTimeout(250)
      }
      result.idle = await page.evaluate(rowState)
      result.idleMeasure = await measure(page)
      await page.screenshot({ path: path.join(out, label + '-1-idle.png') })
      await input.click()
      await input.fill(`Run check ${n} (${label})`)
      const sentAt = Date.now()
      if (focus) await page.keyboard.press('Enter')
      else await page.locator('[data-composer-send], [data-chat-send]').first().click()
      let shown = null
      while (Date.now() - sentAt < TURN_MS) {
        const s = await page.evaluate(rowState)
        if (s?.stop.visible) { shown = s; break }
        await page.waitForTimeout(50)
      }
      result.stopShownAfterMs = shown ? Date.now() - sentAt : null
      if (!shown) throw new Error('Stop never appeared')
      if (focus) {
        // Reach Stop with Tab from the control before it, as a keyboard user does.
        await page.evaluate(() => {
          const stop = document.querySelector('[data-composer-stop], [data-chat-stop]')
          const all = [...stop.closest('.composer-controls, .composer-row').querySelectorAll('button, select, [tabindex]')]
            .filter(el => el.tabIndex >= 0 && !el.disabled && el.getBoundingClientRect().width > 0)
          all[all.indexOf(stop) - 1].focus()
        })
        await page.keyboard.press('Tab')
        result.stopFocusedByTab = await page.evaluate(() => document.activeElement?.matches('[data-composer-stop], [data-chat-stop]'))
        if (focus === 'space') { await page.waitForTimeout(1500); await page.keyboard.press('Space'); result.pressedSpaceAtMs = Date.now() - sentAt }
      }
      await page.waitForTimeout(focus === 'space' ? 0 : 600)
      result.running = await page.evaluate(rowState)
      result.runningMeasure = await measure(page)
      result.shiftIdleToRunning = shifts(result.idle, result.running)
      await page.screenshot({ path: path.join(out, label + '-2-running.png') })
      let gone = null
      while (Date.now() - sentAt < TURN_MS) {
        const s = await page.evaluate(rowState)
        if (!s.stop.visible) { gone = s; break }
        await page.waitForTimeout(50)
      }
      result.stopGoneAfterSendMs = gone ? Date.now() - sentAt : null
      if (!gone) throw new Error('Stop never disappeared')
      if (focus) {
        await page.waitForTimeout(300)
        result.focusAfterEnd = await page.evaluate(() => { const el = document.activeElement
          return el?.matches('[data-workspace-composer] textarea, [data-chat-input]') ? 'text field' : (el?.tagName || 'none') + (el?.getAttribute('aria-label') ? ' ' + el.getAttribute('aria-label') : '') })
      }
      result.lastAssistantText = await page.evaluate(() => {
        const all = [...document.querySelectorAll('[data-workspace-role=assistant], .bubble.assistant')]
        return all.length ? all[all.length - 1].textContent.trim().replace(/\s+/g, ' ').slice(0, 80) : null
      })
      await page.waitForTimeout(600)
      result.ended = await page.evaluate(rowState)
      result.endedMeasure = await measure(page)
      result.shiftRunningToEnded = shifts(result.running, result.ended)
      await page.screenshot({ path: path.join(out, label + '-3-ended.png') })
    } catch (e) {
      result.error = String(e.stack || e).slice(0, 400)
    }
    results.push(result)
    console.log(label, result.error || `stop +${result.stopShownAfterMs} ms, gone +${result.stopGoneAfterSendMs} ms, shifts ${result.shiftIdleToRunning.length}/${result.shiftRunningToEnded.length}`)
  }
  fs.writeFileSync(path.join(out, `${side}-${kind}${focus ? '-focus-' + focus : ''}.json`), JSON.stringify(results, null, 1))
  await cdp.send('Emulation.clearDeviceMetricsOverride').catch(() => {})
  await browser.close().catch(() => {})
  const failed = results.filter(r => r.error || (focus && (!r.stopFocusedByTab || r.focusAfterEnd !== 'text field')) ||
    r.idle.stop.visible || (!focus && !r.running.stop.visible) || (!focus && !r.running.stop.hitAtCentre) ||
    r.ended.stop.visible || r.idle.stop.tabIndex !== -1 || r.shiftIdleToRunning.length || r.shiftRunningToEnded.length ||
    [r.idleMeasure, r.runningMeasure, r.endedMeasure].some(m => m.horizontalScroll || m.composerControls?.list.some(c => c.hitOk === false || c.overflows)))
  console.log(failed.length ? `FAILED ${failed.map(r => r.label).join(', ')}` : 'all passed')
  process.exit(failed.length ? 1 : 0)
})()
