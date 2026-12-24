// #602 in Chromium: the real app signs in through a real PKCE flow (identity.mjs), sends its ID
// token because the real backend (Ee:Groups:Source=idToken) asks for it, root creates an AgentHub
// group in the admin area, and alice shares a project with it, picking it apart from an
// identity-provider group of the same name. See README.md for the processes this expects.
//   CDP=<endpoint> UI=http://localhost:5173 RELAY=http://127.0.0.1:5173 LICENSE_KEY=<pem> PSQL=<psql> \
//   PROOF_DB=<conn> OUT=<screenshot dir> PW_MODULE=<playwright-core> node browser.cjs
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')

const ui = process.env.UI
const relay = process.env.RELAY || ui
const out = process.env.OUT || __dirname
let passed = 0
const check = (value, label) => { assert.ok(value, label); console.log('PASS', ++passed, label) }
const psqlConn = (process.env.PROOF_DB || '').replace(/;/g, ' ').replace('Host=', 'host=').replace('Port=', 'port=')
  .replace('Username=', 'user=').replace('Database=', 'dbname=')
const groupsOf = user => execFileSync(process.env.PSQL || 'psql', [psqlConn, '-tAc',
  `SELECT coalesce(string_agg(group_name, ',' ORDER BY group_name), '') FROM group_memberships WHERE owner = '${user}'`],
  { encoding: 'utf8' }).trim()

async function mint(user) { return (await fetch(`${relay}/__identity/mint?user=${user}`)).json() }
async function api(user, method, path, body) {
  const tokens = await mint(user)
  const res = await fetch(`${relay}/api${path}`, { method, body: body && JSON.stringify(body),
    headers: { authorization: `Bearer ${tokens.access_token}`, 'x-agenthub-id-token': tokens.id_token, 'content-type': 'application/json' } })
  const text = await res.text()
  try { return { status: res.status, body: JSON.parse(text) } } catch { return { status: res.status, body: text } }
}

;(async () => {
  // --- Seed through the real API: licence, a known bob and carol, alice's project.
  const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url')
  const head = b64({ alg: 'ES256', typ: 'JWT' })
  const claims = b64({ lid: crypto.randomUUID(), org: 'Groups proof', email: 'proof@example.com', seats: 10,
    plan: 'subscription', validUntil: new Date(Date.now() + 7 * 864e5).toISOString() })
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`),
    { key: fs.readFileSync(process.env.LICENSE_KEY, 'utf8'), dsaEncoding: 'ieee-p1363' }).toString('base64url')
  check((await api('root', 'POST', '/admin/license', { token: `${head}.${claims}.${sig}` })).status === 200, 'test licence active')
  for (const user of ['bob', 'carol']) await api(user, 'GET', '/admin/access')
  check(groupsOf('carol') === 'finance', 'carol is in the identity-provider group "finance" (from her ID token)')

  const browser = await chromium.connectOverCDP(process.env.CDP)
  const page = browser.contexts()[0].pages()[0]
  await page.setViewportSize({ width: 1440, height: 1000 })
  const errors = []; page.on('pageerror', e => errors.push(String(e)))
  // The visible browser is in another pod; forward its loopback origin so Chromium has the
  // secure context PKCE's WebCrypto needs. Requests and responses pass through unchanged.
  const idTokenHeaders = []
  await page.route(ui + '/**', async route => {
    const request = route.request()
    // Only authenticated calls; /api/config is fetched before sign-in and carries neither token.
    if (request.url().includes('/api/') && request.headers().authorization) idTokenHeaders.push(!!request.headers()['x-agenthub-id-token'])
    const response = await fetch(request.url().replace(ui, relay), {
      method: request.method(), headers: request.headers(), body: request.postDataBuffer() || undefined, redirect: 'manual' })
    const headers = Object.fromEntries(response.headers)
    delete headers['content-encoding']; delete headers['content-length']
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
  })

  async function signIn(user, path = '/') {
    await page.goto(ui + '/')
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
    await page.goto(ui + path)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('link', { name: `Sign in as ${user}`, exact: true }).click()
    await page.waitForFunction(() => !location.pathname.startsWith('/auth/callback'))
  }

  // --- 1. alice signs in for real; the app sends its ID token and the backend reads its groups.
  await signIn('alice')
  for (let i = 0; i < 60 && idTokenHeaders.length < 3; i++) await page.waitForTimeout(250)
  check(idTokenHeaders.length > 0 && idTokenHeaders.every(Boolean), `every API request of the app carried the ID token (${idTokenHeaders.length} requests)`)
  check(groupsOf('alice') === 'id-team', 'alice\'s groups are the ID token\'s ("id-team"), not the access token\'s ("acc-team")')
  const project = (await api('alice', 'POST', '/projects', { name: 'Budget' })).body
  check(!!project.id, 'alice has a project')

  // --- 2. root creates the AgentHub group "finance" in Admin → Usage limits & groups.
  await signIn('root', '/settings/limits')
  await page.locator('[data-group-roles]').waitFor()
  await page.fill('[data-new-managed-group]', 'finance')
  await page.click('[data-create-group]')
  const panel = page.locator('[data-group-members="agenthub:finance"]')
  await panel.locator('[data-new-member]').waitFor()
  await panel.locator('[data-new-member]').fill('alice')
  await panel.locator('[data-add-member]').click()
  await panel.locator('[data-group-member="alice"]').waitFor()
  check(true, 'root added alice to the AgentHub group in the UI')
  await page.locator('[data-group-row="agenthub:finance"] select').selectOption('user')
  await page.waitForFunction(() => document.querySelector('[data-group-row="agenthub:finance"] select')?.value === 'user')
  const agenthubRow = await page.locator('[data-group-row="agenthub:finance"]').innerText()
  const idpRow = await page.locator('[data-group-row="finance"]').innerText()
  check(agenthubRow.includes('AgentHub') && agenthubRow.includes('1 member'), `the AgentHub row reads: ${agenthubRow.replace(/\s+/g, ' ')}`)
  check(idpRow.includes('identity provider') && !idpRow.includes('Delete'), `the IdP row reads: ${idpRow.replace(/\s+/g, ' ')}`)
  await page.locator('[data-group-roles]').screenshot({ path: `${out}/602-admin-groups.png` })
  check(groupsOf('alice') === 'agenthub:finance,id-team', 'alice is in "agenthub:finance" at once')

  // --- 3. alice shares her project and can tell the two "finance" groups apart.
  await signIn('alice')
  await page.click(`[data-project-menu="${project.id}"] .menu-btn`)
  await page.locator(`[data-project-share-open="${project.id}"]`).click({ force: true })
  await page.locator('[data-project-share-kind]').selectOption('group')
  await page.locator('[data-project-share-subject]').focus()
  const options = page.locator('[aria-label="Your groups"] [role=option]')
  await options.first().waitFor()
  const labels = (await options.allInnerTexts()).map(t => t.trim())
  check(labels.includes('finance · AgentHub') && labels.includes('id-team · identity provider'), `the picker offers: ${labels.join(' | ')}`)
  check(!labels.some(l => l.startsWith('finance · identity provider')), 'not the IdP "finance" alice is not in')
  await page.screenshot({ path: `${out}/602-share-picker.png` })
  await options.filter({ hasText: 'finance · AgentHub' }).click()
  await page.locator('[data-project-share-add]').click()
  const entry = page.locator('[data-project-share-entry="group:agenthub:finance"]')
  await entry.waitFor()
  check((await entry.innerText()).includes('AgentHub'), `the share list reads: ${(await entry.innerText()).replace(/\s+/g, ' ')}`)
  await page.screenshot({ path: `${out}/602-share-added.png` })
  const stored = (await api('alice', 'GET', `/ee/projects/${project.id}/shares`)).body
  check(stored.some(s => s.subjectType === 'group' && s.subject === 'agenthub:finance'), 'the stored share names the AgentHub group\'s key')

  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join('; ') : ''}`)
  console.log(`\nall ${passed} browser checks passed`)
  process.exit(0)
})().catch(async error => {
  console.error('FAIL', error)
  try { const page = (await chromium.connectOverCDP(process.env.CDP)).contexts()[0].pages()[0]; console.error('at', page.url()); await page.screenshot({ path: `${out}/602-failure.png` }) } catch { }
  process.exit(1)
})
