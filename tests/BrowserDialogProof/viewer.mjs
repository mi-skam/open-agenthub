import { chromium } from '../../browser-runtime/node_modules/playwright-core/index.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const harness = new URL('../../frontend/dialog-proof.html', import.meta.url)
fs.writeFileSync(harness, fs.readFileSync(new URL('../BrowserPopoutProof/harness.html', import.meta.url), 'utf8')
  .replace("import './src/style.css'", "import './src/theme.css'\nimport './src/style.css'"))
process.on('exit', () => fs.unlinkSync(harness))
const viewer = await chromium.connectOverCDP(process.env.VIEWER || 'http://127.0.0.1:9224')
const runtime = await chromium.connectOverCDP('http://127.0.0.1:9223')
const context = viewer.contexts()[0]
const remote = runtime.contexts()[0].pages()[0]
// A second automation connection would otherwise answer before the supervisor.
remote.on('dialog', () => {})
const page = await context.newPage()
const origin = process.env.ORIGIN || 'http://localhost:5173'
if (!process.env.ORIGIN) await context.grantPermissions(['local-network-access'], { origin })
page.setDefaultTimeout(6000)
const cdp = await context.newCDPSession(page)
const before = process.argv.includes('--before')
const dialog = page.getByRole('dialog')
try {
  await page.goto(origin + '/dialog-proof.html')
  await page.getByText('Live · shared control').waitFor()
  await page.bringToFront()
  await remote.route('https://**/*', route => route.fulfill({ contentType: 'text/html', body: '<title>Notes</title>' }))
  await remote.goto('https://example.com/notes')
  await remote.setContent(`<body style="font:20px system-ui;margin:3rem"><h1>Project notes</h1>
    <button onclick="result=prompt('Name this notebook','Research')">Rename notebook</button>
    <button onclick="result=confirm('Remove notebook?')">Remove</button>
    <button onclick="alert('Saved');result='saved'">Save</button>
    <button onclick="onbeforeunload=e=>{e.preventDefault();e.returnValue=''}">Edit</button>`)
  for (const width of [1440,390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width === 390 })
    await page.waitForTimeout(900)
    await page.locator('canvas').focus()
    const click = remote.getByText('Rename notebook').click()
    if (before) await click
    else await page.getByRole('dialog', { name: 'example.com says' }).waitFor()
    for (const theme of ['light','dark']) {
      await page.evaluate(t => document.documentElement.dataset.theme = t, theme)
      await page.waitForTimeout(400)
      await page.screenshot({path: `${process.env.SHOTS}/${before?'before':'after'}-${width}-${theme}.png`})
    }
    if (before) {
      assert.equal(await dialog.count(), 0)
      assert.equal(await remote.evaluate(() => result), null)
      continue
    }
    for (const box of await dialog.locator('button,input').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()))) {
      console.log(width, box.width, box.height)
      const min = width === 390 ? 44 : 24
      assert(box.width >= min && box.height >= min && box.bottom <= innerHeightFor(width) && box.right <= width)
    }
    assert.equal(await page.locator('input:focus').inputValue(), 'Research')
    await page.keyboard.type('New notes')
    await page.keyboard.press('Enter')
    await click
    await dialog.waitFor({state:'hidden'})
    assert.equal(await remote.evaluate(() => result), 'New notes')
    assert.equal(await page.locator('canvas:focus').count(), 1)
  }
  if (!before) {
    for (const [label, key, expected] of [['Save','Enter','saved'],['Remove','Escape',false]]) {
      const click = remote.getByText(label).click()
      await dialog.waitFor()
      await page.keyboard.press(key)
      await click
      await dialog.waitFor({state:'hidden'})
      assert.equal(await remote.evaluate(() => result), expected)
    }
    await remote.getByText('Edit').click()
    const navigation = remote.reload({ timeout: 5000 }).catch(() => null)
    await dialog.waitFor()
    await page.getByRole('dialog', { name: 'example.com asks: Leave site?' }).waitFor()
    await dialog.getByText('Cancel').click()
    await navigation
    await remote.getByText('Edit').waitFor()
    await remote.evaluate(() => onbeforeunload = null)
    const longHost = 'project-'.repeat(7) + 'notes.example.com'
    await remote.goto('https://' + longHost + '/notes')
    await remote.setContent('<iframe src="/embedded"></iframe>')
    const child = remote.frames()[1]
    const alert = child.evaluate(() => window.alert('Nested question'))
    await page.getByRole('dialog', { name: longHost + ' says' }).waitFor()
    assert.equal(await dialog.locator('strong').getAttribute('title'), longHost)
    assert(await dialog.locator('bdi').evaluate(el => el.scrollWidth > el.clientWidth))
    await dialog.getByText('OK').click()
    await alert
  }
} finally {
  await page.close()
  await viewer.close()
  await runtime.close()
}
function innerHeightFor(width) { return width === 390 ? 844 : 900 }
