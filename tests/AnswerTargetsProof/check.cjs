const { chromium } = require('playwright-core')
const { writeFileSync } = require('node:fs')
const { CDP, ORIGIN, SIDE, OUT } = process.env

function measure(element, minimum) {
  const { x, y, width, height } = element.getBoundingClientRect()
  let misses = 0
  // Inset one pixel to avoid rounding a fractional edge into the next control.
  for (let i = 1; i < minimum; i++) {
    for (let j = 1; j < minimum; j++) {
      const hit = document.elementFromPoint(x + (width - minimum) / 2 + i, y + (height - minimum) / 2 + j)
      if (!element.contains(hit)) misses++
    }
  }
  return { label: element.innerText || element.placeholder, width, height, bottom: y + height, misses }
}

async function run() {
  const browser = await chromium.connectOverCDP(CDP)
  const context = browser.contexts()[0]
  const page = context.pages()[0]
  const driver = await context.newCDPSession(page)
  const results = []
  page.setDefaultTimeout(6000)
  await page.goto(ORIGIN)
  for (const [width, height, enabled] of [[1440, 900, false], [768, 1024, true], [390, 844, true], [390, 844, false]]) {
    await page.setViewportSize({ width, height })
    await driver.send('Emulation.setTouchEmulationEnabled', { enabled, maxTouchPoints: 1 })
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => localStorage.setItem('agenthub.theme', t), theme)
      for (const banner of [false, true]) {
        await page.goto(ORIGIN + (banner ? '/s/s-claude' : '/'))
        const root = page.locator(banner ? '[data-decision-banner]' : '.inbox')
        await root.locator('input').fill('Tomorrow')
        if (!banner) await root.locator('[data-inbox-allow]').waitFor()
        await page.evaluate(() => document.fonts.ready)
        const targets = root.locator('.actions :is(button,input)')
        const name = [SIDE, width, enabled ? 'touch' : 'mouse', theme, banner ? 'banner' : 'home'].join('-')
        await page.screenshot({ path: OUT + '/' + name + '.png' })
        const controls = []
        const minimum = enabled ? 44 : 24
        for (const target of await targets.all()) controls.push(await target.evaluate(measure, minimum))
        const size = (await root.boundingBox()).height
        const valid = await page.evaluate(({ enabled, theme }) =>
          matchMedia('(pointer: coarse)').matches === enabled && document.documentElement.dataset.theme === theme &&
          document.documentElement.scrollWidth <= innerWidth, { enabled, theme })
        let keyboard = true
        for (const row of await root.locator('.actions').all()) {
          const fields = row.locator('button,input')
          await fields.first().focus()
          // Return by keyboard so the first button also matches :focus-visible.
          await page.keyboard.press('Tab')
          await page.keyboard.press('Shift+Tab')
          for (const [index, field] of (await fields.all()).entries()) {
            if (index) await page.keyboard.press('Tab')
            keyboard &&= await field.evaluate(el => {
              const style = getComputedStyle(el)
              return document.activeElement === el && (el.matches('input')
                ? style.borderColor === getComputedStyle(el.closest('.actions').querySelector('.primary')).borderColor
                : el.matches(':focus-visible') && parseFloat(style.outlineWidth) > 0)
            })
          }
        }
        const pass = keyboard && valid && controls.length === (banner ? 4 : 7) &&
          controls.every(c => !c.misses && c.bottom <= height && c.height === (enabled ? 44 : 26))
        results.push({ name, size, controls, keyboard, pass })
        console.log(name, size, controls.map(c => c.height + '/' + c.misses).join(' '), pass)
      }
    }
  }
  writeFileSync(OUT + '/' + SIDE + '.json', JSON.stringify(results, null, 2))
  await browser.close()
  if (SIDE === 'after' && results.some(r => !r.pass)) process.exitCode = 1
}
run().catch(error => { console.error(error); process.exit(1) })
