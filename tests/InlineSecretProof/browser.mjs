import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'

const { chromium } = createRequire(import.meta.url)('playwright-core')
const [executablePath, out, mode] = process.argv.slice(2)
const browser = await chromium.launch({ executablePath, args: ['--disable-gpu'] })
const page = await browser.newPage({ baseURL: 'http://127.0.0.1:5173' })
page.setDefaultTimeout(6000)
await page.goto('http://127.0.0.1:5173')
await page.locator('.task-btn').click()
await page.getByLabel('Project', { exact: true }).waitFor()
const add = page.getByRole('button', { name: '+ Add secret', exact: true })
const before = mode === 'before'
if (before) assert.equal(await add.count(), 0)
else await add.click()
for (const width of [1440, 390]) {
  await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.waitForSelector('html[data-theme=' + colorScheme + ']')
    await page.locator('[aria-label="Project"]').evaluate(el => el.scrollIntoView({ block: 'start' }))
    await page.waitForTimeout(300)
    await page.screenshot({ path: out + '/' + (before ? 'before' : 'after') + '-' + width + '-' + colorScheme + '.png' })
  }
}
if (before) { await browser.close(); process.exit(0) }
const form = page.locator('.inline-secret')
const name = form.getByLabel('Name')
const field = form.locator('input[type=password]')
const save = form.getByRole('button', { name: 'Save secret' })
const suffix = Date.now().toString(36)
const variable = 'TOKEN_' + suffix
const file = 'key-' + suffix
const marker = randomUUID()
let leaked = false
page.on('request', r => {
  if (r.url().includes(marker) || (!r.url().endsWith('/api/secrets') && r.postData()?.includes(marker))) leaked = true
})
page.on('console', m => { if (m.text().includes(marker)) leaked = true })
async function create(key, delivery, project = false) {
  await name.fill(key)
  await form.locator('select').first().selectOption(delivery)
  if (project) await form.locator('select').last().selectOption({ index: 1 })
  assert.ok(await save.isDisabled())
  await field.fill(marker)
  const response = page.waitForResponse(r => r.url().endsWith('/api/secrets') && r.request().method() === 'POST')
  await save.click()
  const res = await response
  assert.ok(res.ok())
  assert.ok(!(await res.text()).includes(marker))
  await add.waitFor()
  const secret = await res.json()
  const row = page.locator('[data-secret-grant="' + secret.id + '"] [aria-checked=true]')
  assert.equal(await row.getAttribute('data-grant-level'), project ? 'children' : 'session')
  return secret.id
}
const envId = await create(variable, 'env')
await add.click()
await name.fill(variable)
await field.fill(marker)
assert.ok(await save.isDisabled())
await form.getByRole('alert').waitFor()
await form.getByRole('button', { name: 'Cancel' }).click()
await add.click()
const fileId = await create(file, 'file')
await page.setViewportSize({ width: 1440, height: 900 })
const started = page.waitForResponse(r => r.url().endsWith('/api/sessions') && r.request().method() === 'POST')
await page.locator('[data-submit]').click()
const result = await started
assert.ok(result.ok(), 'session HTTP ' + result.status())
const { id } = await result.json()
console.log('session', id)
const session = await (await page.request.get('/api/sessions/' + id)).json()
for (const secretId of [envId, fileId])
  assert.ok(session.secretGrants.some(g => g.secretId === secretId && !g.inheritToChildren))
await page.locator('[aria-label=Settings]:visible').first().click()
await page.locator('[data-settings-tab=secrets]').click()
for (const key of [variable, file]) await page.locator('[data-secret="' + key + '"]').waitFor()
assert.ok(!(await page.locator('body').innerText()).includes(marker))
assert.ok(!leaked)
const kube = (...args) => execFileSync('kubectl', ['-n', 'agenthub-sessions', ...args], { encoding: 'utf8' })
const get = (kind, name) => JSON.parse(kube('get', kind, ...name ? [name] : [], '-o', 'json'))
const pod = get('pods', '').items.find(p => p.metadata.name.includes(id))
const agent = pod.spec.containers.find(c => c.env?.some(e => e.name === variable))
assert.equal(agent.env.find(e => e.name === variable).valueFrom.secretKeyRef.name, 'sessionenv-' + id)
assert.ok(pod.spec.volumes.some(v => v.secret?.secretName === 'sessionsecrets-' + id && agent.volumeMounts.some(m => m.name === v.name)))
for (const [prefix, key] of [['sessionenv-', variable], ['sessionsecrets-', file]])
  assert.ok(Buffer.from(get('secret', prefix + id).data[key], 'base64').toString() === marker)
console.log('PASS masked input, empty and duplicate validation, settings, grants, pod references and copy bytes')
await browser.close()
