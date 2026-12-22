const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { CDP, UI_HOST, SESSION, CHAT, OUT, SIDE } = process.env
const origin = 'https://' + UI_HOST + ':5173'
const menu = '[data-session-bar] [data-session-menu-toggle]'
const drawer = '.terminal-drawer:visible'
const close = drawer + ' [data-drawer-close]'

async function signIn(page, user) {
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' })
  for (let i = 0; i < 80; i++) {
    const who = await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (k.startsWith('oidc.user:')) return JSON.parse(localStorage.getItem(k)).profile?.preferred_username
      return null
    }).catch(() => null)
    if (who === user && !new URL(page.url()).search.includes('code=')) { await page.waitForTimeout(1200); return }
    const link = page.getByRole('link', { name: `Sign in as ${user}` })
    if (await link.count()) await link.click().catch(() => {})
    else {
      const button = page.getByRole('button', { name: /^sign in$/i })
      if (await button.count()) await button.first().click().catch(() => {})
    }
    await page.waitForTimeout(250)
  }
  throw new Error('sign-in as ' + user + ' did not complete')
}

async function positions(page) {
  return page.evaluate(() => ['.conversation-scroll, [data-chat-scroll]', '.workspace-composer, .message-composer']
    .map(selector => document.querySelector(selector).getBoundingClientRect().top))
}

async function run() {
  const browser = await chromium.connectOverCDP(CDP)
  const context = browser.contexts()[0]
  const page = await context.newPage()
  await page.bringToFront()
  page.setDefaultTimeout(5000)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  let escapes = 0
  page.on('websocket', socket => socket.on('framesent', ({ payload }) => {
    if (String(payload).includes('"data":"\\u001b"')) escapes++
  }))
  try {
    await signIn(page, 'alice')
    for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
      const mobile = width === 390
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: mobile ? 844 : 900, deviceScaleFactor: 1, mobile })
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: 5 })
      await page.emulateMedia({ colorScheme: theme })
      const press = async selector => {
        const target = page.locator(selector)
        if (!mobile) return target.click()
        await target.scrollIntoViewIfNeeded()
        const box = await target.boundingBox()
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await page.waitForTimeout(150)
      }
      for (const [mode, id] of [['terminal', SESSION], ['chat', CHAT]]) {
        if (!id) continue
        await page.goto(origin + '/s/' + id)
        await page.waitForSelector(menu)
        await page.waitForTimeout(1300)
        for (const kind of mode === 'chat' ? ['shell'] : ['agent', 'shell']) {
          const name = [SIDE, mode, kind, width, theme].join('-')
          const item = '[data-drawer-' + kind + ']'
          const opener = mode === 'chat' ? '.message-composer ' + item : menu
          const toggle = async () => {
            await press(opener)
            if (opener === menu) await press('[data-session-menu-panel] ' + item)
          }
          const initial = await positions(page)
          await toggle()
          await page.waitForSelector(drawer)
          await page.waitForTimeout(600)
          const open = await positions(page)
          await page.screenshot({ path: OUT + '/' + name + '.png' })
          const box = await page.locator(close).count() ? await page.locator(close).boundingBox() : null
          console.log(name, initial, open, box)
          if (SIDE === 'before') {
            assert.equal(box, null)
            await toggle()
            await page.waitForSelector(drawer, { state: 'hidden' })
            continue
          }
          assert.deepEqual(open, initial)
          assert.deepEqual([box.width, box.height], mobile ? [44, 44] : [24, 24])
          assert.equal(await page.locator(close).getAttribute('aria-label'), kind === 'agent' ? 'Close terminal' : 'Close shell')
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
          const closed = async () => {
            await page.waitForSelector(drawer, { state: 'hidden' })
            assert.deepEqual(await positions(page), initial)
            assert(await page.locator(opener).evaluate(el => el === document.activeElement))
          }
          await press(close)
          await closed()
          await toggle()
          const input = page.locator(drawer + ' .xterm-helper-textarea:visible')
          await input.focus()
          const count = escapes
          await page.keyboard.press('Escape')
          await page.waitForTimeout(200)
          assert(await page.locator(drawer).isVisible())
          assert(escapes > count)
          await press(close)
          await closed()
          await page.locator(menu).press('Enter')
          await page.locator('[data-session-menu-panel] ' + item).press('Enter')
          assert(await page.locator(close).evaluate(el => el.matches(':focus-visible')))
          await page.keyboard.press('Escape')
          await page.waitForSelector(drawer, { state: 'hidden' })
          assert(await page.locator(menu).evaluate(el => el === document.activeElement))
          await toggle()
          await toggle()
          await closed()
        }
      }
    }
    await page.close()
  } catch (error) {
    console.error(page.url(), (await page.locator('body').innerText()).slice(-600))
    throw error
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
