// Walks every step of the getting-started guide (#692) in the session browser against the real
// backend, at 1440/768/390 in light and dark, and records screenshots plus two layout checks per
// screen: horizontal overflow of the page, and controls smaller than the touch/pointer minimum
// (44 px on a phone, 24 px on a desktop; #654).
//
// Run: NODE_PATH=/opt/session-agent/node_modules CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 \
//      OUT=<dir> USER_NAME=bob [DEMOS=1] [KEYS=1] [THEMES=light,dark] [WIDTHS=1440,768,390] node shots.cjs
// KEYS=1 first runs a keyboard-only pass (focus order, Enter, Escape) and records where focus is.
// DEMOS=1 also starts both demo sessions once (light, 1440) and shows the assistant's question in
// Needs you. The question is posted the way the in-pod MCP server does, with the callback token
// read from the demo pod's spec on the rig's kube-apiserver: KUBE_URL, KUBE_TOKEN (and
// NODE_EXTRA_CA_CERTS for the rig's CA).
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')

const UI = process.env.UI, OUT = process.env.OUT, USER_NAME = process.env.USER_NAME || 'bob'
const THEMES = (process.env.THEMES || 'light,dark').split(',')
const WIDTHS = (process.env.WIDTHS || '1440,768,390').split(',').map(Number)
const HEIGHT = { 1440: 900, 768: 1024, 390: 844 }
fs.mkdirSync(OUT, { recursive: true })
const results = []
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function measure(page, width) {
  return page.evaluate(min => {
    const doc = document.scrollingElement
    const small = [...document.querySelectorAll('[data-onboarding-guide] button, [data-onboarding-guide] summary, [data-onboarding-guide] a, [data-guide-return] button')]
      .filter(el => el.offsetParent !== null)
      .map(el => { const r = el.getBoundingClientRect(); return { text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40), w: Math.round(r.width), h: Math.round(r.height) } })
      .filter(r => r.w < min || r.h < min)
    return { overflowX: doc.scrollWidth > window.innerWidth + 1, small }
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
  const errors = []
  page.on('pageerror', e => errors.push(String(e)))
  page.on('response', r => { if (r.status() >= 500) errors.push(`HTTP ${r.status()} ${r.url()}`) })

  async function shot(name, theme, width) {
    await sleep(250)
    const file = `${String(results.length).padStart(3, '0')}-${theme}-${width}-${name}.png`
    await page.screenshot({ path: path.join(OUT, file) })
    const m = await measure(page, width)
    results.push({ file, theme, width, name, ...m })
    console.log(`${m.overflowX || m.small.length ? 'WARN' : 'ok  '} ${file}${m.overflowX ? ' overflow-x' : ''}${m.small.length ? ' small:' + JSON.stringify(m.small) : ''}`)
  }

  async function view(theme, width) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT[width] || 900, deviceScaleFactor: 1, mobile: width <= 760 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width <= 760 })
    await page.evaluate(t => localStorage.setItem('agenthub.theme', t), theme).catch(() => {})
  }

  // Start signed out: clear the app's storage from a same-origin page that answers 200 (a 404
  // shows Chromium's error page, whose storage is not the app's).
  await page.goto(UI + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  // Sign in through the real PKCE flow of the local identity fixture.
  await page.goto(UI + '/')
  await page.waitForLoadState('networkidle').catch(() => {})
  const signIn = page.getByRole('button', { name: 'Sign in' })
  if (await signIn.isVisible().catch(() => false)) await signIn.click()
  const userLink = page.getByRole('link', { name: `Sign in as ${USER_NAME}` })
  if (await userLink.isVisible({ timeout: 8000 }).catch(() => false)) await userLink.click()
  await page.waitForSelector('[data-sidebar]', { timeout: 30000 })
  await sleep(1500)
  results.push({ name: 'auto-open', autoOpened: await page.locator('[data-onboarding-guide]').isVisible(), path: new URL(page.url()).pathname })
  console.log('auto-open on first visit:', JSON.stringify(results.at(-1)))

  const runDemos = process.env.DEMOS === '1'
  const demoIds = {}
  // The assistant demo's question, posted as the in-pod MCP server does, with the session's
  // callback token from its pod spec.
  async function askAsTheDemo(id) {
    const pod = await (await fetch(`${process.env.KUBE_URL}/api/v1/namespaces/agenthub-sessions/pods/session-${encodeURIComponent(id)}`,
      { headers: { Authorization: `Bearer ${process.env.KUBE_TOKEN}` } })).json()
    const token = pod.spec.containers.flatMap(c => c.env || []).find(e => e.name === 'AGENTHUB_CALLBACK_TOKEN')?.value
    const res = await fetch(`${process.env.BACKEND || 'http://127.0.0.1:8080'}/internal/sessions/${encodeURIComponent(id)}/decisions`, {
      method: 'POST', headers: { 'X-Agent-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Which of these do you want first?', options: ['A short research summary', 'A draft e-mail', 'A weekly to-do list'], allowText: true })
    })
    console.log('decision posted:', res.status)
  }

  // Keyboard only (light, 1440): focus lands on each step's heading, a goal opens with Enter, the
  // demo confirmation takes focus, Escape closes it and gives focus back, and Escape skips the
  // guide only from the first screen.
  if (process.env.KEYS === '1') {
    await view('light', 1440)
    await page.goto(UI + '/getting-started')
    await page.waitForSelector('[data-onboarding-guide]')
    const focused = () => page.evaluate(() => { const el = document.activeElement; return el?.id || el?.getAttribute('data-guide-path') || [...(el?.attributes || [])].map(a => a.name).find(n => n.startsWith('data-guide')) || el?.tagName })
    const keys = { start: await focused() }
    await page.keyboard.press('Tab'); keys.tab1 = await focused()
    await page.keyboard.press('Tab'); keys.tab2 = await focused()
    await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Shift+Tab'); await page.keyboard.press('Tab')
    keys.firstGoal = await focused()
    await page.focus('[data-guide-path="browser"]'); await page.keyboard.press('Enter'); await sleep(200)
    keys.afterEnter = await focused()
    keys.heading = (await page.locator('#guide-heading').textContent()).trim()
    await page.focus('[data-guide-next]'); await page.keyboard.press('Enter'); await sleep(200)
    const demoButton = page.locator('[data-guide-demo]')
    if (await demoButton.count()) {
      await demoButton.focus(); await page.keyboard.press('Enter'); await sleep(200)
      keys.confirmFocused = await page.evaluate(() => document.activeElement?.hasAttribute('data-guide-demo-confirm'))
      await shot('keys-demo-confirm-focused', 'light', 1440)
      await page.keyboard.press('Escape'); await sleep(200)
      keys.afterEscapeConfirm = { confirmOpen: await page.locator('[data-guide-demo-confirm]').count(), focus: await focused(), guideOpen: await page.locator('[data-onboarding-guide]').count() }
    }
    await page.keyboard.press('Escape'); await sleep(200)
    keys.escapeDeeper = { guideOpen: await page.locator('[data-onboarding-guide]').count() }
    await page.goto(UI + '/getting-started'); await page.waitForSelector('[data-onboarding-guide]')
    await page.keyboard.press('Escape'); await sleep(300)
    keys.escapeFirstScreen = { guideOpen: await page.locator('[data-onboarding-guide]').count() }
    results.push({ name: 'keyboard', ...keys })
    console.log('keyboard:', JSON.stringify(keys))
  }
  for (const theme of THEMES) for (const width of WIDTHS) {
    await view(theme, width)
    await page.goto(UI + '/getting-started')
    await page.waitForSelector('[data-onboarding-guide]')
    await shot('goal', theme, width)
    for (const key of ['build', 'browser', 'assistant']) {
      await page.goto(UI + '/getting-started')
      await page.waitForSelector('[data-onboarding-guide]')
      await page.click(`[data-guide-path="${key}"]`)
      for (let i = 0; i < 10; i++) {
        const heading = (await page.locator('#guide-heading').textContent()).trim()
        const step = heading.replace(/[^a-z]+/gi, '-').toLowerCase().slice(0, 40)
        await shot(`${key}-${i + 1}-${step}`, theme, width)
        const demo = page.locator('[data-guide-demo]')
        if (await demo.isVisible()) {
          await demo.click()
          await shot(`${key}-${i + 1}-demo-confirm`, theme, width)
          if (runDemos && theme === 'light' && width === 1440) {
            await page.click('[data-guide-demo-start]')
            await page.waitForSelector('[data-guide-return]', { timeout: 30000 })
            await sleep(2500)
            await shot(`${key}-${i + 1}-demo-session`, theme, width)
            demoIds[key] = decodeURIComponent(new URL(page.url()).pathname.split('/')[2] || '')
            results.push({ name: `${key}-demo-bar`, text: await page.locator('[data-guide-return]').innerText() })
            if (key === 'assistant') {
              await askAsTheDemo(demoIds[key])
              await page.waitForFunction(() => document.querySelector('[data-guide-return]')?.innerText.includes('Needs you'), null, { timeout: 30000 })
              await shot(`${key}-${i + 1}-demo-asked`, theme, width)
              await page.click('[data-guide-return-home]')
              await page.getByRole('button', { name: /A short research summary/ }).first().waitFor({ timeout: 15000 })
              await shot(`${key}-${i + 1}-home-needs-you`, theme, width)
              // Answer in the real inbox, as the person would.
              await page.getByRole('button', { name: /A short research summary/ }).first().click()
              await page.waitForSelector('[data-guide-return-continue]', { timeout: 30000 })
              await shot(`${key}-${i + 1}-demo-answered`, theme, width)
              results.push({ name: 'assistant-loop', text: await page.locator('[data-guide-return]').innerText() })
              await page.click('[data-guide-return-continue]')
              await page.waitForSelector('[data-onboarding-guide]')
              results.push({ name: 'assistant-loop-continued-to', heading: (await page.locator('#guide-heading').textContent()).trim() })
              continue
            }
            await page.click('[data-guide-return-open]')
            await page.waitForSelector('[data-onboarding-guide]')
            await shot(`${key}-${i + 1}-demo-running`, theme, width)
          } else {
            await page.click('[data-guide-demo-cancel]')
          }
        }
        const large = page.locator('[data-guide-large-team]')
        if (await large.isVisible()) {
          await large.click()
          await page.locator('[data-team-chart]').last().scrollIntoViewIfNeeded()
          await shot(`${key}-${i + 1}-large-team`, theme, width)
        }
        if ((await page.locator('[data-guide-next]').textContent()).includes('Done')) break
        await page.click('[data-guide-next]')
      }
    }
    if (runDemos && theme === 'light' && width === 1440) {
      await page.goto(UI + '/getting-started')
      await page.click('[data-guide-path="assistant"]')
      while (!(await page.locator('[data-guide-next]').textContent()).includes('Done')) await page.click('[data-guide-next]')
      await page.locator('[data-guide-remove-demos]').scrollIntoViewIfNeeded()
      await shot('team-remove-demos', theme, width)
      await page.click('[data-guide-remove-demos]')
      await sleep(1500)
      results.push({ name: 'demos-removed', remaining: await page.locator('[data-guide-remove-demos]').count() })
    }
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride')
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ results, errors }, null, 1))
  console.log('errors:', JSON.stringify(errors))
  process.exit(0)
})().catch(e => { console.error(e); process.exit(1) })
