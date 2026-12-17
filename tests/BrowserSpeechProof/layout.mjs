import assert from 'node:assert/strict'
import { chromium } from '../../browser-runtime/node_modules/playwright-core/index.mjs'

const origin = 'https://127.0.0.1:8443'
const browser = await chromium.launch({ executablePath: process.env.CHROME })
const stage = process.env.BASELINE ? 'before' : 'after'
try {
  for (const width of [390, 1440]) for (const theme of ['light', 'dark']) {
    const page = await browser.newPage({ ignoreHTTPSErrors: true, colorScheme: theme,
      viewport: { width, height: width === 390 ? 844 : 900 }, hasTouch: width === 390, isMobile: width === 390 })
    const sessions = await (await page.request.get(origin + '/api/sessions')).json()
    const session = sessions.find(s => s.title === 'Dictation terminal')
    await page.goto(origin + '/s/' + session.id)
    const field = page.getByRole('textbox', { name: 'Message the agent' })
    await field.fill('Review the latest changes')
    await field.press('Tab')
    await page.keyboard.press('Tab')
    await page.evaluate(() => document.fonts.ready)
    const mic = page.locator('.voice-input')
    assert.ok(await mic.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'))
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    const buttons = await page.locator('.workspace-composer button:visible').evaluateAll(nodes => nodes.map(el => {
      const { x, y, width, height } = el.getBoundingClientRect()
      return [el.className, x, y, width, height]
    }))
    console.log(stage, width, theme, buttons)
    await page.screenshot({path: `${process.env.SHOTS}/speech-${stage}-${width}-${theme}.png`})
    if (stage === 'after') {
      const target = width === 390 ? 44 : 24
      for (const [name, x, y, w, h] of buttons) {
        assert.ok(w >= target && h >= target && x >= 0 && x + w <= width && y >= 0 && y + h <= page.viewportSize().height, name)
      }
      assert.deepEqual(buttons[0].slice(3), buttons[1].slice(3))
    }
    if (stage === 'after') {
      const chat = sessions.find(s => s.title === 'Dictation chat')
      await page.goto(origin + '/s/' + chat.id)
      await field.fill('Review the latest changes')
      await field.press('Tab')
      await page.keyboard.press('Tab')
      assert.ok(await mic.evaluate(el => el.matches(':focus-visible')))
      for (const button of await page.locator('.message-composer button:visible').all()) {
        const { x, y, width: w, height: h } = await button.boundingBox()
        const target = width === 390 ? 44 : 24
        assert.ok(w >= target && h >= target && x >= 0 && x + w <= width && y >= 0 && y + h <= page.viewportSize().height)
      }
    }
    await page.close()
  }
} finally {
  await browser.close()
}
