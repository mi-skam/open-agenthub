const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const { CDP, UI, OUT, SIDE } = process.env

;(async () => {
  const browser = await chromium.connectOverCDP(CDP)
  const context = browser.contexts()[0], page = context.pages()[0]
  await page.bringToFront()
  page.setDefaultTimeout(90000)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  async function tap(target) {
    const { x, y, width, height } = await target.boundingBox()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x + width / 2, y: y + height / 2 }] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  for (const width of [1440, 390]) for (const theme of ['light', 'dark']) {
    const phone = width === 390
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: phone ? 844 : 900, deviceScaleFactor: 1, mobile: phone })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: phone, maxTouchPoints: phone ? 5 : 1 })
    await page.goto(UI + '/__identity/keys')
    await page.evaluate(t => localStorage.setItem('agenthub.theme', t), theme)
    await page.goto(UI + '/')
    await page.locator('[data-toggle-group="shared"]').waitFor({ state: 'attached' })
    if (phone) await tap(page.locator('[data-navigation-toggle]').first())
    await page.waitForTimeout(600)
    const shot = suffix => page.screenshot({ path: `${OUT}/${SIDE}-${width}-${theme}${suffix}.png` })
    const min = phone ? 44 : 24
    const row = page.locator('[data-project-drop]').first()
    const title = row.locator('.group-title')
    const add = row.locator('[data-project-new]')
    await page.mouse.move(width - 1, 200)
    const idle = await row.boundingBox()
    if (!phone) await title.hover({ position: { x: 8, y: 10 } })
    await page.waitForTimeout(200)
    console.log(width, theme, idle, await row.boundingBox(), await add.count())
    if (SIDE === 'before') {
      assert.equal(await add.count(), 0)
      await shot('')
      continue
    }
    assert.deepEqual(await row.boundingBox(), idle)
    assert.equal(await page.locator('[data-project-new]').count(), 1)
    const id = await row.getAttribute('data-project-drop')
    const box = await add.boundingBox(), text = await title.boundingBox()
    assert.ok(box.width >= min && box.height >= min && text.x + text.width <= box.x)
    assert.equal(await add.evaluate(el => getComputedStyle(el.parentElement).opacity), '1')
    if (!phone) {
      await page.mouse.move(900, 600)
      await title.focus()
      await page.keyboard.press('Tab')
      assert.ok(await add.evaluate(el => el.matches(':focus-visible')))
      assert.deepEqual(await row.boundingBox(), idle)
    }
    await shot('')
    if (phone) await tap(add)
    else if (theme === 'light') await page.keyboard.press('Enter')
    else await add.click()
    const select = page.locator('select[aria-label="Project"]')
    await select.waitFor()
    assert.equal(await select.inputValue(), id)
    await shot('-form')
  }
  process.exit(0)
})().catch(error => { console.error(error); process.exit(1) })
