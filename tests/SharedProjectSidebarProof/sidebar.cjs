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
    const groups = page.locator('.shared-project')
    if (SIDE === 'before') {
      assert.equal(await groups.count(), 0)
      await shot('')
      continue
    }
    assert.equal(await groups.count(), 3)
    const release = groups.filter({ hasText: 'Release planning' })
    const toggle = release.locator('.group-title')
    assert.equal(await release.locator('[data-session-row]').count(), 2)
    assert.equal(await groups.locator('.acts, .group-controls').count(), 0)
    assert.equal(await groups.filter({ hasText: 'No project' }).count(), 1)
    assert.equal(await groups.locator('.owner:first-child').count(), 4)
    const box = await toggle.boundingBox()
    console.log(width, theme, box)
    assert.ok(box.width >= min && box.height >= min)
    if (!phone) {
      await toggle.hover()
      assert.deepEqual(await toggle.boundingBox(), box)
      await toggle.focus()
      await page.keyboard.press('Tab')
      await page.keyboard.press('Shift+Tab')
      assert.ok(await toggle.evaluate(el => el.matches(':focus-visible')))
    }
    await shot('')
    if (phone) await tap(toggle)
    else await page.keyboard.press('Enter')
    await release.locator('[data-session-row]').first().waitFor({ state: 'detached' })
    await page.reload()
    await toggle.waitFor({ state: 'attached' })
    if (phone) await tap(page.locator('[data-navigation-toggle]').first())
    await page.waitForTimeout(500)
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await shot('-collapsed')
    await toggle.click()
    await release.locator('[data-session-row]').first().waitFor()
  }
  process.exit(0)
})().catch(error => { console.error(error); process.exit(1) })
