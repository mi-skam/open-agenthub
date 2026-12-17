import assert from 'node:assert/strict'
import { chromium } from '../../browser-runtime/node_modules/playwright-core/index.mjs'

const origin = 'https://127.0.0.1:8443'
const browser = await chromium.launch({ executablePath: process.env.CHROME })
try {
  const context = await browser.newContext({ ignoreHTTPSErrors: true })
  const sessions = await (await context.request.get(origin + '/api/sessions')).json()
  for (const mode of ['terminal', 'chat']) {
    const session = sessions.find(s => s.title === 'Dictation ' + mode)
    for (const role of ['Viewer', 'Collaborator', 'link', 'policy', 'denied', 'insecure']) {
      const page = await context.newPage()
      page.setDefaultTimeout(5000)
      let path = '/s/' + session.id
      // Only the access metadata is varied. No enterprise identities are needed.
      let base = origin
      if (role === 'insecure') {
        base = 'http://example.com'
        await page.routeWebSocket('ws://example.com/**', socket => socket.close())
        await page.route(base + '/**', async route => {
          const response = await route.fetch({ url: route.request().url().replace(base, origin) })
          await route.fulfill({ response })
        })
      } else if (role === 'denied') {
        await context.grantPermissions([], { origin })
        page.on('dialog', d => d.accept())
      } else if (role === 'link') {
        path = '/shared/proof'
        await page.route('**/api/shared/proof/session', route => route.fulfill({ json: { ...session, accessRole: 'Collaborator' } }))
      } else if (role === 'policy') {
        await page.route(origin + path, async route => {
          const response = await route.fetch()
          await route.fulfill({ response, headers: { ...response.headers(), 'permissions-policy': 'microphone=()' } })
        })
      } else {
        await page.route('**/api/sessions', route => route.fulfill({ json: [{ ...session, accessRole: role }] }))
      }
      await page.goto(base + path)
      await page.locator('[data-open-workspace]').waitFor()
      const mic = page.locator('.voice-input')
      if (role === 'Viewer') await page.locator('.readonly').waitFor()
      else await page.getByRole('textbox', { name: 'Message the agent' }).waitFor()
      if (role === 'Viewer' || role === 'link') assert.equal(await mic.count(), 0)
      else if (role === 'denied') {
        await mic.click()
        await page.getByText(/Microphone access denied/).waitFor()
        await context.clearPermissions()
      } else if (role === 'insecure') {
        assert.ok(await mic.isDisabled())
        assert.match(await mic.getAttribute('title'), /HTTPS/)
      } else if (role === 'policy') {
        assert.ok(await mic.isDisabled())
        assert.match(await mic.getAttribute('title'), /page policy/)
      } else {
        assert.ok(await mic.isEnabled())
        if (mode === 'terminal') {
          await page.getByRole('button', { name: 'Terminal', exact: true }).click()
          assert.equal(await mic.count(), 0)
        }
      }
      console.log(mode, role, 'passed')
      await page.close()
    }
  }
} finally {
  await browser.close()
}
