const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const UI = process.env.UI, OUT = process.env.OUT, USER_NAME = process.env.USER_NAME || 'carol'
const TZ_NAME = process.env.TZ_NAME || 'Europe/Berlin'
const THEMES = (process.env.THEMES || 'light,dark').split(',')
const WIDTHS = (process.env.WIDTHS || '1440,390').split(',').map(Number)
const HEIGHT = { 1440: 900, 768: 1024, 390: 844 }
fs.mkdirSync(OUT, { recursive: true })
const results = []
const sleep = ms => new Promise(r => setTimeout(r, ms))

async function measure(page, width) {
  return page.evaluate(min => {
    const doc = document.scrollingElement
    // The guide, the bar over a page it opened, and New session's choice controls (#654). Text
    // inputs are measured for height only: their width is the column's.
    const targets = [...document.querySelectorAll([
      '[data-onboarding-guide] button', '[data-onboarding-guide] summary', '[data-onboarding-guide] a', '[data-onboarding-guide] label.choice',
      '[data-guide-return] button', '.embed-inner button', '.embed-inner summary', '.embed-inner select', '.embed-inner input:not([type=checkbox]):not([type=radio])'
    ].join(','))].filter(el => el.offsetParent !== null)
    const label = el => (el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.tagName).trim().slice(0, 40)
    const small = targets
      .map(el => { const r = el.getBoundingClientRect(); return { text: label(el), w: Math.round(r.width), h: Math.round(r.height), field: el.matches('input, select') } })
      .filter(r => r.h < min || (!r.field && r.w < min))
    // Occlusion: a target whose centre is on screen must be what a tap there hits.
    // A control scrolled under a sticky header or footer is not covered: scrolling reaches it.
    const pinned = node => { for (let n = node; n && n !== document.body; n = n.parentElement) { const p = getComputedStyle(n).position; if (p === 'sticky' || p === 'fixed') return true } return false }
    const covered = targets.filter(el => {
      const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
      if (x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) return false
      for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
        if (!/(auto|scroll|hidden)/.test(getComputedStyle(n).overflowY)) continue
        const c = n.getBoundingClientRect()
        if (y < c.top || y > c.bottom || x < c.left || x > c.right) return false
      }
      const hit = document.elementFromPoint(x, y)
      if (!hit || el.contains(hit) || hit.contains(el)) return false
      if (hit.closest('[data-glossary-pop]')) return !el.closest('[data-glossary]')
      return !pinned(hit) && !hit.closest('.guide-head, .guide-foot, [data-guide-return], .phone-bar')
    }).map(el => ({ text: label(el), by: (document.elementFromPoint(el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2, el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2)?.closest('[data-glossary-pop], [class]')?.className || '').toString().slice(0, 40) }))
    const pops = [...document.querySelectorAll('[data-glossary-pop]')].map(el => {
      const r = el.getBoundingClientRect()
      return { left: Math.round(r.left), right: Math.round(r.right), inside: r.left >= 0 && r.right <= window.innerWidth }
    })
    return { overflowX: doc.scrollWidth > window.innerWidth + 1, targets: targets.length, small, covered, pops }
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
    const bad = m.overflowX || m.small.length || m.covered.length || m.pops.some(p => !p.inside)
    console.log(`${bad ? 'WARN' : 'ok  '} ${file} (${m.targets} targets)${m.overflowX ? ' overflow-x' : ''}${m.small.length ? ' small:' + JSON.stringify(m.small) : ''}${m.covered.length ? ' covered:' + JSON.stringify(m.covered) : ''}${m.pops.some(p => !p.inside) ? ' pop-outside:' + JSON.stringify(m.pops) : ''}`)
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
  const scrollTo = sel => page.locator(sel).first().evaluate(el => el.scrollIntoView({ block: 'start' }))

  await page.goto(UI + '/__identity/keys')
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.goto(UI + '/')
  await page.waitForLoadState('networkidle').catch(() => {})
  const signIn = page.getByRole('button', { name: 'Sign in' })
  if (await signIn.isVisible().catch(() => false)) await signIn.click()
  const userLink = page.getByRole('link', { name: `Sign in as ${USER_NAME}` })
  await userLink.click()
  await page.waitForSelector('[data-sidebar]', { timeout: 30000 })
  await sleep(1000)
  await page.evaluate(async () => (await import('/src/api.js')).api.storeCredentials({ anthropicApiKey: 'sk-ant-proof-not-a-real-key' }))
  let id
  for (const theme of THEMES) for (const width of WIDTHS) {
    await view(theme, width)
    await guide()
    await page.click('[data-guide-template="personal"] [data-guide-template-weekday]')
    await scrollTo('[data-guide-template="personal"]')
    await shot('guide', theme, width)
    await page.click('[data-guide-template-start="personal"]')
    await page.click('[data-auth-option="ApiKey"]')
    await page.fill('[data-new-task]', 'Compare kettle prices. Do not buy anything.')
    await page.locator('[data-new-schedule-local]').evaluate(el => el.scrollIntoView({block:'center'}))
    await shot('new', theme, width)
    if (!id) {
      await page.click('[data-submit]')
      await page.waitForURL(/\/s\//)
      id = new URL(page.url()).pathname.split('/')[2]
      console.log('created', id)
    } else await page.goto(UI + '/s/' + id)
    await page.waitForSelector('[data-sidebar]', {state:'attached'})
    await page.waitForLoadState('networkidle')
    await page.evaluate(id => document.querySelector('#app').__vue_app__._instance.setupState.openEdit(id), id)
    await page.waitForSelector('[data-schedule]')
    await shot('edit', theme, width)
    if (await page.locator('[data-time-zone]').count()) {
      assert.equal(await page.inputValue('[data-time-zone]'), TZ_NAME)
      assert.equal(await page.inputValue('[data-schedule]'), '0 8 * * 1-5')
      await page.focus('[data-schedule]')
      await page.keyboard.press('Tab')
      assert(await page.locator('[data-time-zone]:focus-visible').count())
      await page.keyboard.type('America/New_York')
      await page.keyboard.press('Tab')
      await page.locator('[data-next-run]').filter({ hasText: 'your time' }).waitFor()
      console.log(await page.innerText('[data-next-run]'))
      const rect = await page.locator('[data-submit]').boundingBox()
      assert(rect.y >= 0 && rect.y + rect.height <= HEIGHT[width])
    }
  }
  assert.deepEqual(errors, [])
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
