// The #700 additions to the getting-started guide on the real backend, in the session browser:
// ready-made tasks by job, the "every weekday at 8:00" toggle through New session into a real
// scheduled session (and its CronJob on the rig's kube-apiserver), the glossary toggletips, the
// "Where to find my answer tomorrow" shortcut to Home, the suggested path and the example result
// row. Every screen is measured for horizontal overflow and for controls under 44 px (phone) or
// 24 px (desktop), and every open glossary card for staying inside the window.
//
// Run: NODE_PATH=/opt/session-agent/node_modules CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 \
//      KUBE_URL=https://127.0.0.1:16443 KUBE_TOKEN=admintoken NODE_EXTRA_CA_CERTS=<k8s rig>/ca.crt \
//      OUT=<dir> USER_NAME=dave [TZ_NAME=Europe/Berlin] [THEMES=light,dark] [WIDTHS=1440,768,390] node templates.cjs
// The browser's time zone is pinned (TZ_NAME) so the 8:00 → UTC conversion is a known value.
// Use a user without stored credentials: the script first records the "no saved sign-in" note,
// then stores a fake Anthropic API key (a Kubernetes secret on the rig) and creates the session.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')

const UI = process.env.UI, OUT = process.env.OUT, USER_NAME = process.env.USER_NAME || 'dave'
const TZ_NAME = process.env.TZ_NAME || 'Europe/Berlin'
const THEMES = (process.env.THEMES || 'light,dark').split(',')
const WIDTHS = (process.env.WIDTHS || '1440,768,390').split(',').map(Number)
const HEIGHT = { 1440: 900, 768: 1024, 390: 844 }
fs.mkdirSync(OUT, { recursive: true })
const results = []
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function measure(page, width) {
  return page.evaluate(min => {
    const doc = document.scrollingElement
    const small = [...document.querySelectorAll('[data-onboarding-guide] button, [data-onboarding-guide] summary, [data-onboarding-guide] a, [data-onboarding-guide] label.choice, [data-guide-return] button')]
      .filter(el => el.offsetParent !== null)
      .map(el => { const r = el.getBoundingClientRect(); return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) } })
      .filter(r => r.w < min || r.h < min)
    const pops = [...document.querySelectorAll('[data-glossary-pop]')].map(el => {
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), inside: r.left >= 0 && r.right <= window.innerWidth }
    })
    return { overflowX: doc.scrollWidth > window.innerWidth + 1, small, pops }
  }, width <= 760 ? 44 : 24)
}

(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  for (const extra of ctx.pages().slice(1)) await extra.close()
  const page = ctx.pages()[0] || await ctx.newPage()
  await page.bringToFront()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: TZ_NAME })
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('response', r => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`) })

  async function shot(name, theme, width, { full = false } = {}) {
    await sleep(250)
    const file = `${String(results.length).padStart(3, '0')}-${theme}-${width}-${name}.png`
    await page.screenshot({ path: path.join(OUT, file), fullPage: full })
    const m = await measure(page, width)
    results.push({ file, theme, width, name, ...m })
    const bad = m.overflowX || m.small.length || m.pops.some(p => !p.inside)
    console.log(`${bad ? 'WARN' : 'ok  '} ${file}${m.overflowX ? ' overflow-x' : ''}${m.small.length ? ' small:' + JSON.stringify(m.small) : ''}${m.pops.some(p => !p.inside) ? ' pop-outside:' + JSON.stringify(m.pops) : ''}`)
  }
  async function view(theme, width) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT[width] || 900, deviceScaleFactor: 1, mobile: width <= 760 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width <= 760 })
    await page.evaluate(t => localStorage.setItem('agenthub.theme', t), theme).catch(() => {})
  }
  async function guide() {
    await page.goto(UI + '/getting-started')
    await page.waitForSelector('[data-onboarding-guide]')
    // The guide reads the stored credentials after it opens; the sign-in note depends on them.
    await page.waitForLoadState('networkidle').catch(() => {})
    await sleep(400)
  }
  const body = () => page.locator('.guide-body')
  const scrollTo = sel => page.locator(sel).first().evaluate(el => el.scrollIntoView({ block: 'start' }))

  await page.goto(UI + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto(UI + '/')
  await page.waitForLoadState('networkidle').catch(() => {})
  const signIn = page.getByRole('button', { name: 'Sign in' })
  if (await signIn.isVisible().catch(() => false)) await signIn.click()
  const userLink = page.getByRole('link', { name: `Sign in as ${USER_NAME}` })
  if (await userLink.isVisible({ timeout: 8000 }).catch(() => false)) await userLink.click()
  await page.waitForSelector('[data-sidebar]', { timeout: 30000 })
  await sleep(1000)

  // Keyboard (light, 1440): Tab reaches the glossary word, Enter opens it, Escape closes it and
  // leaves the guide open; a second Escape on the first screen skips the guide as before.
  await view('light', 1440)
  await guide()
  const keys = {}
  keys.firstPath = await page.locator('[data-guide-path]').first().getAttribute('data-guide-path')
  keys.suggestedOn = await page.locator('[data-guide-suggested]').evaluate(el => el.closest('[data-guide-path]').getAttribute('data-guide-path'))
  let hops = 0
  for (; hops < 12; hops++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate(() => !!document.activeElement?.closest('[data-glossary]'))) break
  }
  keys.tabsToGlossary = hops + 1
  keys.focusedTerm = await page.evaluate(() => document.activeElement?.closest('[data-glossary]')?.getAttribute('data-glossary'))
  keys.focusVisible = await page.evaluate(() => document.activeElement?.matches(':focus-visible'))
  await page.keyboard.press('Enter'); await sleep(150)
  keys.openAfterEnter = await page.locator('[data-glossary-pop]').count()
  keys.popText = (await page.locator('[data-glossary-pop]').first().innerText().catch(() => '')).slice(0, 80)
  await shot('keys-glossary-open', 'light', 1440)
  await page.keyboard.press('Escape'); await sleep(150)
  keys.afterEscape = { pop: await page.locator('[data-glossary-pop]').count(), guide: await page.locator('[data-onboarding-guide]').count(),
    focusStays: await page.evaluate(() => !!document.activeElement?.closest('[data-glossary]')) }
  await page.keyboard.press('Escape'); await sleep(300)
  keys.secondEscape = { guide: await page.locator('[data-onboarding-guide]').count() }
  results.push({ name: 'keyboard', ...keys })
  console.log('keyboard:', JSON.stringify(keys))

  // Mouse hover: opens, and the pointer can move onto the card without it closing.
  await guide()
  const term = page.locator('[data-glossary="agent"] button')
  const box = await term.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await sleep(150)
  const hover = { openOnHover: await page.locator('[data-glossary-pop]').count() }
  const popBox = await page.locator('[data-glossary-pop]').boundingBox()
  await page.mouse.move(box.x + box.width / 2, popBox.y + 6, { steps: 6 }); await sleep(150)
  await page.mouse.move(popBox.x + popBox.width / 2, popBox.y + popBox.height / 2, { steps: 6 }); await sleep(150)
  hover.stillOpenOnCard = await page.locator('[data-glossary-pop]').count()
  await page.mouse.move(5, 5); await sleep(150)
  hover.closedAfterLeaving = (await page.locator('[data-glossary-pop]').count()) === 0
  results.push({ name: 'hover', ...hover })
  console.log('hover:', JSON.stringify(hover))

  // A ready-made task, every weekday at 8:00, through New session into a real scheduled session.
  await guide()
  await scrollTo('[data-guide-template="personal"]')
  await page.click('[data-guide-template="personal"] [data-guide-template-weekday]')
  await shot('template-weekday-note-no-login', 'light', 1440)
  const needsLoginBefore = await page.locator('[data-guide-template-needs-login]').count()
  // A scheduled run cannot sign in by itself; the backend fails it without a stored credential.
  // Store a (fake) API key for this user through the app's own API module, as Settings does.
  await page.evaluate(async () => { const m = await import('/src/api.js'); await m.api.storeCredentials({ anthropicApiKey: 'sk-ant-proof-not-a-real-key' }) })
  await guide()
  await scrollTo('[data-guide-template="personal"]')
  await page.click('[data-guide-template="personal"] [data-guide-template-weekday]')
  await shot('template-weekday-note', 'light', 1440)
  const needsLoginAfter = await page.locator('[data-guide-template-needs-login]').count()
  const note = await page.locator('[data-guide-template-schedule-note]').innerText()
  await page.click('[data-guide-template-start="personal"]')
  await page.waitForSelector('[data-submit]')
  await sleep(800)
  const form = {
    needsLoginBefore, needsLoginAfter,
    note,
    title: await page.locator('input').first().inputValue().catch(() => ''),
    mode: (await page.locator('[data-mode-option].on, [data-mode-option][aria-pressed="true"]').first().innerText().catch(() => '')).trim(),
    schedule: await page.locator('input.mono.short').inputValue(),
    localHint: await page.locator('[data-new-schedule-local]').innerText(),
    prompt: (await page.locator('textarea.task').inputValue()).slice(0, 60)
  }
  // The form says by itself that a scheduled run needs a stored login; with only a key stored,
  // the person picks "API key", as here.
  form.readinessSubscription = (await page.locator('[data-readiness]').innerText().catch(() => '')).trim()
  await page.click('[data-auth-option="ApiKey"]')
  form.readinessApiKey = (await page.locator('[data-readiness]').innerText().catch(() => '')).trim()
  await page.locator('[data-new-schedule-local]').scrollIntoViewIfNeeded()
  await shot('new-session-from-template', 'light', 1440)
  await page.click('[data-submit]')
  await page.waitForURL(/\/s\//, { timeout: 30000 }).catch(() => {})
  await sleep(1500)
  const sessionId = decodeURIComponent(new URL(page.url()).pathname.split('/')[2] || '')
  form.sessionId = sessionId
  if (process.env.KUBE_URL && sessionId) {
    const res = await fetch(`${process.env.KUBE_URL}/apis/batch/v1/namespaces/agenthub-sessions/cronjobs`, { headers: { Authorization: `Bearer ${process.env.KUBE_TOKEN}` } })
    const list = await res.json()
    const cj = (list.items || []).find(c => JSON.stringify(c.metadata).includes(sessionId))
    form.phase = await page.evaluate(async id => { const m = await import('/src/api.js'); const all = await m.api.listSessions(); const s = all.find(x => x.id === id); return s && { phase: s.phase, failureReason: s.failureReason, authMode: s.authMode, title: s.title } }, sessionId)
    form.cronJob = cj ? { name: cj.metadata.name, schedule: cj.spec.schedule, timeZone: cj.spec.timeZone } : { found: false, status: res.status, count: (list.items || []).length }
  }
  results.push({ name: 'template-to-scheduled-session', ...form })
  console.log('template → session:', JSON.stringify(form))

  // Back in the guide after a reload: the card says Started (stored on the server, not the tab).
  await page.evaluate(() => localStorage.removeItem('agenthub.onboarding'))
  await guide()
  const started = await page.locator('[data-guide-template="personal"] [data-guide-template-started]').count()
  // "Where to find my answer tomorrow" → Home, where the task is listed with its schedule.
  await scrollTo('[data-guide-answer]')
  await shot('answer-tomorrow', 'light', 1440)
  await page.click('[data-guide-answer-home]')
  await sleep(1200)
  const home = {
    startedAfterReload: started,
    path: new URL(page.url()).pathname,
    listed: await page.locator('.list .row', { hasText: 'Keep an eye on a price' }).count(),
    row: (await page.locator('.list .row').first().innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 120),
    bar: await page.locator('[data-guide-return]').count()
  }
  await shot('home-from-answer', 'light', 1440)
  results.push({ name: 'answer-home', ...home })
  console.log('answer → home:', JSON.stringify(home))

  // Every theme and width: the screens #700 touched.
  for (const theme of THEMES) for (const width of WIDTHS) {
    await view(theme, width)
    await guide()
    await shot('goal-top', theme, width)
    await scrollTo('.templates')
    await shot('goal-templates', theme, width)
    await page.click('[data-guide-template="office"] [data-guide-template-weekday]')
    await page.click('[data-guide-template="office"] summary')
    await scrollTo('[data-guide-template="office"]')
    await shot('template-open', theme, width)
    await scrollTo('[data-guide-answer]')
    await shot('goal-answer', theme, width)
    // Every glossary word on the first screen, opened one at a time (a tap on a phone).
    for (const t of await page.locator('[data-glossary]').all()) {
      await t.evaluate(el => el.scrollIntoView({ block: 'center' }))
      await t.locator('button').click(); await sleep(150)
      const key = await t.getAttribute('data-glossary')
      await shot(`glossary-${key}`, theme, width)
      await t.locator('button').click(); await sleep(100)
    }
    // The assistant path: its first task with the example row, and the schedule step.
    await guide()
    await page.click('[data-guide-path="assistant"]')
    for (let i = 0; i < 10; i++) {
      const heading = (await page.locator('#guide-heading').textContent()).trim()
      const term = page.locator('[data-glossary]').first()
      if (await term.count()) {
        await term.evaluate(el => el.scrollIntoView({ block: 'center' }))
        await term.locator('button').click(); await sleep(150)
        await shot(`assistant-${i + 1}-glossary-${await term.getAttribute('data-glossary')}`, theme, width)
        await term.locator('button').click()
      }
      if (heading === 'Your first real task') { await scrollTo('[data-guide-example-result]'); await shot('assistant-example-row', theme, width) }
      if (heading === 'Make it regular') { await scrollTo('[data-guide-answer]'); await shot('schedule-answer', theme, width) }
      if ((await page.locator('[data-guide-next]').textContent()).includes('Done')) break
      await page.click('[data-guide-next]')
    }
    // New session as the template leaves it, at this width.
    await guide()
    await page.click('[data-guide-template="research"] [data-guide-template-weekday]')
    await page.click('[data-guide-template-start="research"]')
    await page.waitForSelector('[data-new-schedule-local]')
    await page.locator('[data-new-schedule-local]').scrollIntoViewIfNeeded()
    await shot('new-session-schedule', theme, width)
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: '' }).catch(() => {})
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, errors }, null, 1))
  const screens = results.filter(r => r.file)
  console.log(`screens: ${screens.length}, overflow: ${screens.filter(r => r.overflowX).length}, small: ${screens.filter(r => r.small.length).length}, pop outside: ${screens.filter(r => r.pops.some(p => !p.inside)).length}`)
  console.log('errors:', JSON.stringify(errors))
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })
