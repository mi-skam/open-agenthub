// Chromium proof of the Workspace layout (#579). Two builds of the web app run side by side: main
// (BEFORE_URL, Vite from a worktree of main) and this branch (AFTER_URL). Both talk to one stand-in
// hub on :8080 that forwards the model, approval and auto-approve routes to the proof host (host/:
// the REAL SessionsController and SessionModelsController on Postgres, :8081) and the terminal
// socket to the REAL session agent (common/server.js + Codex driver) running the REAL pinned Codex
// CLI against the recording mock of ../ModelSwitchProof. Everything else gets a canned answer; the
// conversation is a fixed long one, so both builds show the same text.
//
// Measures, per build, window size (1366x768, 1440x900) and state (idle, pending approval,
// auto-approve on): the session bar's height, the conversation's visible height and the number of
// conversation text lines fully in view. Then, on this branch only: a pending approval next to the
// composer, its details, Allow through the real controller and the decided line; auto approve
// switched on from the composer after its confirmation (Escape cancels it), the pending request
// allowed by the real PATCH, and off again; "Allow everything" asking first; the model switched from
// the composer on the live path (the CLI confirms; the next turn reaches the new model with the first
// turn still in it); keyboard reach; a viewer and a collaborator; 390 px.
//
// usage: node browser-proof.mjs <out dir>
// env:   CLIS (dir with node_modules/.bin/codex), PLAYWRIGHT_CORE=<dir of playwright-core>,
//        CHROME=<chrome-headless-shell>, HOST_URL=http://127.0.0.1:8081,
//        BEFORE_URL=http://localhost:5174, AFTER_URL=http://localhost:5173
import http from 'node:http'
import net from 'node:net'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { MARKER, prepareAgent, startMock } from '../ModelSwitchProof/fixtures.mjs'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_CORE)
const here = path.dirname(new URL(import.meta.url).pathname)
const RUNTIME = path.resolve(process.env.PROOF_RUNTIME || path.join(here, '../../agent-runtime'))
const CLIS = path.join(process.env.CLIS || '.', 'node_modules/.bin')
const HOST = process.env.HOST_URL || 'http://127.0.0.1:8081'
const BEFORE = process.env.BEFORE_URL || 'http://localhost:5174'
const AFTER = process.env.AFTER_URL || 'http://localhost:5173'
const SESSION = 'room-session'
const out = path.resolve(process.argv[2] || 'room-out')
fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(path.join(out, 'tmp'), { recursive: true })
const results = []
const measures = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

// ---- the real session agent with the real Codex CLI ----
const mock = await startMock({ slowMs: 12_000 })
const requests = () => mock.requests()
const home = fs.mkdtempSync(path.join(out, 'home-'))
const work = fs.mkdtempSync(path.join(out, 'work-'))
const prepared = prepareAgent('codex', { home, work, port: mock.port, clis: CLIS })
const token = 'room-proof-callback-token-0123456789'
const agentPort = Number(process.env.AGENT_PORT || 27691)
const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|AGENTHUB|ANTHROPIC|OPENAI|CODEX|OPENCODE|CURSOR|OPENCLAW|RUNTIME$)/.test(k)))
const agent = spawn(process.execPath, [path.join(RUNTIME, 'common', 'server.js')], {
  cwd: work,
  stdio: ['ignore', fs.openSync(path.join(out, 'session-agent.log'), 'w'), fs.openSync(path.join(out, 'session-agent.log'), 'a')],
  env: {
    ...base, ...prepared.env, HOME: home, TERM: 'xterm-256color', TMPDIR: path.join(out, 'tmp'), PATH: CLIS + ':' + process.env.PATH,
    AGENTHUB_DRIVER: path.join(RUNTIME, 'codex', 'driver.js'), AGENTHUB_PORT: String(agentPort), AGENTHUB_MODE: 'interactive',
    AGENTHUB_WORKDIR: work, AGENTHUB_CALLBACK_URL: `http://127.0.0.1:8080/internal/sessions/${SESSION}`,
    AGENTHUB_CALLBACK_TOKEN: token, AGENTHUB_SESSION_ID: SESSION,
    // Never this pod's own watcher or restore marker: the session agent signals the pid it finds.
    AGENTHUB_AUTH_WATCHER_PIDFILE: path.join(out, 'watcher.pid'), AGENTHUB_STATE_RESTORED: '0',
    // node-pty and ws come from the session agent's own install, as in the image.
    NODE_PATH: process.env.SESSION_AGENT_MODULES || '/opt/session-agent/node_modules'
  }
})

// ---- a long conversation, the same for both builds ----
const paragraph = i => `Step ${i}: I read the module, ran the focused tests and adjusted the handler so the retry keeps its ` +
  `original deadline. The change is small, but it touches the place where a reconnect used to reset the timer, ` +
  `so I also added a case for a reconnect in the middle of a retry.\n\nNext I will check the callers and update the notes.`
const entries = Array.from({ length: 24 }, (_, i) => i % 2
  ? { role: 'assistant', text: paragraph(i) }
  : { role: 'user', text: `Please continue with part ${i / 2 + 1} and tell me what changed.` })
const conversation = { source: 'native', entries, text: '', offset: 0, nextOffset: entries.length, length: entries.length }

// ---- the stand-in hub ----
let user = 'alice'
const roles = { alice: undefined, bob: 'Viewer', carol: 'Collaborator' }
async function sessionJson() {
  const row = await (await fetch(HOST + '/__session')).json()
  return { id: SESSION, title: 'Refactor the retry handler in the sync service', owner: 'alice', mode: 'Interactive', agent: 'Codex', authMode: 'ApiKey',
    phase: 'Running', status: 'Running', uiMode: 'terminal', podIp: '127.0.0.1', modelName: row.modelName, autoApprove: row.autoApprove,
    runAsRoot: true, repoUrl: 'https://git.example.com/team/sync-service.git', accessRole: roles[user],
    sharedBy: roles[user] ? 'alice' : undefined, browser: { phase: 'Stopped' }, effectiveSecrets: [] }
}
// Request ids are new per run: the store keeps a decided request, and an id reused from an earlier
// run would come back decided instead of pending.
const RUN = Date.now().toString(36)
const permissionId = n => `p${RUN}x${n}`
// Forwarded routes, each to a fixed path: nothing in the request decides where the stand-in connects.
const HOST_ROUTES = Object.fromEntries([
  `/api/sessions/${SESSION}/models`, `/api/sessions/${SESSION}/model`, `/api/sessions/${SESSION}/permissions`,
  ...Array.from({ length: 30 }, (_, i) => `/api/sessions/${SESSION}/permissions/${permissionId(i + 1)}`)
].map(route => [route, route]))
function forward(req, res, route) {
  const proxied = http.request(new URL(HOST_ROUTES[route], HOST), { method: req.method, headers: { ...req.headers, host: new URL(HOST).host } }, answer => {
    res.writeHead(answer.statusCode, answer.headers)
    answer.pipe(res)
  })
  proxied.on('error', () => { res.writeHead(502); res.end() })
  req.pipe(proxied)
}
const PATCH_SESSION = `/api/sessions/${SESSION}`
const json = (res, body, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
const front = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0]
  if (Object.hasOwn(HOST_ROUTES, url)) return forward(req, res, url)
  if (url === PATCH_SESSION && req.method === 'PATCH') {
    const proxied = http.request(new URL(PATCH_SESSION, HOST), { method: 'PATCH', headers: { ...req.headers, host: new URL(HOST).host } }, answer => {
      res.writeHead(answer.statusCode, answer.headers); answer.pipe(res)
    })
    proxied.on('error', () => { res.writeHead(502); res.end() })
    return req.pipe(proxied)
  }
  if (url === PATCH_SESSION) return json(res, await sessionJson())
  if (url === '/api/sessions') return json(res, roles[user] ? [] : [await sessionJson()])
  if (url === '/api/sessions/shared') return json(res, roles[user] ? [await sessionJson()] : [])
  if (url === '/api/config') return json(res, { authority: '' })
  if (url === '/api/agents/allowed') return json(res, { agents: ['Claude', 'Codex', 'Cursor', 'OpenClaw', 'OpenCode'] })
  if (url === '/api/credentials') return json(res, { codexApiKey: true })
  if (url === '/api/credentials/accounts') return json(res, {})
  if (url.startsWith('/internal/')) { req.resume(); return json(res, url.endsWith('/messages') ? { messages: [] } : {}) }
  if (req.method === 'GET' && url.endsWith('/conversation')) return json(res, conversation)
  if (req.method === 'GET' && url.endsWith('/transcript')) return json(res, { items: [], offset: 0, total: 0, source: 'scrollback' })
  if (req.method === 'GET') return json(res, [])
  req.resume()
  json(res, {})
})
front.on('upgrade', (req, socket, head) => {
  if (!req.url.startsWith(`/ws/sessions/${SESSION}/terminal`)) return socket.destroy()
  const upstream = net.connect(agentPort, '127.0.0.1', () => {
    upstream.write(`GET / HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${k === 'host' ? '127.0.0.1:' + agentPort : v}`).join('\r\n') + '\r\n\r\n')
    if (head?.length) upstream.write(head)
    upstream.pipe(socket)
    socket.pipe(upstream)
  })
  upstream.on('error', () => socket.destroy())
  socket.on('error', () => upstream.destroy())
})
// Vite's proxy target is localhost:8080, which Node resolves to ::1 first; loopback only, both families.
const front6 = http.createServer((req, res) => front.emit('request', req, res))
front6.on('upgrade', (req, socket, head) => front.emit('upgrade', req, socket, head))
await new Promise(resolve => front.listen(8080, '127.0.0.1', resolve))
await new Promise(resolve => front6.listen(8080, '::1', resolve))
const as = async name => { user = name; await fetch(HOST + '/__as/' + name, { method: 'POST' }) }
await fetch(HOST + '/__seed?token=' + token, { method: 'POST' })
await as('alice')
const hostJson = async (p, init) => (await fetch(HOST + p, init)).json()
const setAuto = on => fetch(HOST + PATCH_SESSION, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoApprove: on }) })
let permissionSeq = 0
async function newPermission() {
  const id = permissionId(++permissionSeq)
  const summary = 'npm run test:integration -- --runInBand --reporter=verbose --testPathPattern=sync/retry && git diff --stat'
  await fetch(`${HOST}/__permission?id=${id}&tool=Bash&summary=${encodeURIComponent(summary)}`, { method: 'POST' })
  return id
}
const decide = (id, decision) => fetch(`${HOST}/api/sessions/${SESSION}/permissions/${id}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ decision }) })

// ---- Chromium ----
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
const errors = []
page.on('pageerror', error => errors.push(error.message))
await page.addInitScript(() => localStorage.setItem('agenthub.preferredUi', 'workspace'))

async function open(baseUrl) {
  await page.goto(`${baseUrl}/s/${SESSION}`)
  await page.waitForSelector('[data-workspace-conversation] [data-workspace-role]', { timeout: 60_000 })
  // Connected, not only accepting: a composer that queues for a starting agent shows an extra hint line.
  if (roles[user] !== 'Viewer') await page.waitForSelector('[data-connection-status][data-state="connected"]', { timeout: 90_000 })
  await wait(2_500)
  await page.evaluate(() => { const s = document.querySelector('.conversation-scroll'); s.scrollTop = s.scrollHeight })
  await wait(400)
}
// Conversation text lines fully inside the scroller's visible box, counted from the rendered line boxes.
const measure = () => page.evaluate(() => {
  const scroller = document.querySelector('.conversation-scroll')
  const box = scroller.getBoundingClientRect()
  const tops = new Set()
  const walker = document.createTreeWalker(scroller, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent.trim()) continue
    const range = document.createRange()
    range.selectNodeContents(node)
    for (const rect of range.getClientRects())
      if (rect.height >= 4 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1) tops.add(Math.round(rect.top))
  }
  const height = selector => Math.round(document.querySelector(selector)?.getBoundingClientRect().height || 0)
  return { lines: tops.size, conversationPx: Math.round(box.height), barPx: height('.term-bar'), composerPx: height('[data-workspace-composer]'),
    overflowX: document.documentElement.scrollWidth > window.innerWidth }
})

try {
  // Let the agent come up once before the first measurement.
  await open(AFTER)
  await wait(10_000)

  // ---- before/after measurements ----
  for (const [build, url] of [['before', BEFORE], ['after', AFTER]]) {
    for (const [w, h] of [[1366, 768], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h })
      for (const state of ['idle', 'approval', 'auto-on']) {
        await setAuto(false)
        let pending = null
        if (state === 'approval') pending = await newPermission()
        if (state === 'auto-on') await setAuto(true)
        await open(url)
        if (state === 'approval') await page.waitForSelector('.perm', { timeout: 10_000 })
        const m = await measure()
        measures.push({ build, viewport: `${w}x${h}`, state, ...m })
        await page.screenshot({ path: path.join(out, `${build}-${w}x${h}-${state}.png`) })
        if (pending) await decide(pending, 'deny')
      }
    }
  }
  await setAuto(false)
  console.log('==== measurements')
  console.table(measures)
  for (const vp of ['1366x768', '1440x900']) for (const state of ['idle', 'approval', 'auto-on']) {
    const b = measures.find(m => m.build === 'before' && m.viewport === vp && m.state === state)
    const a = measures.find(m => m.build === 'after' && m.viewport === vp && m.state === state)
    check(`${vp} ${state}: more conversation lines in view (${b.lines} → ${a.lines})`, a.lines > b.lines, `${b.conversationPx}px → ${a.conversationPx}px`)
  }

  // ---- this branch: a pending approval next to the composer ----
  await page.setViewportSize({ width: 1366, height: 768 })
  const p = await newPermission()
  await open(AFTER)
  await page.waitForSelector('[data-approval]', { timeout: 10_000 })
  const order = await page.evaluate(() => {
    const at = s => document.querySelector(s)?.getBoundingClientRect()
    const conv = at('.conversation-scroll'), tray = at('[data-approvals]'), comp = at('[data-workspace-composer]')
    return { below: tray.top >= conv.bottom - 1, above: tray.bottom <= comp.top + 1, rowPx: Math.round(at('[data-approval]').height) }
  })
  check('the pending approval sits between the conversation and the composer, one row', order.below && order.above && order.rowPx <= 40, JSON.stringify(order))
  await page.click('[data-approval-details]')
  check('its details open in place', await page.getAttribute('[data-approval]', 'data-expanded') === 'true')
  await page.screenshot({ path: path.join(out, 'after-approval-details.png') })
  await page.click('[data-approval] .perm-actions button:has-text("Allow")')
  await page.waitForSelector('[data-decided-approval]', { timeout: 10_000 })
  check('Allow reached the real controller', (await hostJson(`/__permission/${p}`)).decision === 'allow')
  check('the decided approval is one line in the conversation', /Allowed · The agent wants to use Bash/.test(await page.textContent('[data-decided-approval]')))
  await page.screenshot({ path: path.join(out, 'after-approval-decided.png') })

  // ---- auto approve from the composer ----
  const q = await newPermission()
  await page.waitForSelector('[data-approval]', { timeout: 10_000 })
  await page.click('[data-workspace-composer] [data-auto-approve-toggle]')
  const confirmText = await page.textContent('[data-workspace-composer] [data-auto-approve-confirm]')
  check('turning auto approve on asks first, with the root warning', /runs as root/.test(confirmText), confirmText)
  check('the confirmation takes focus', await page.evaluate(() => document.activeElement?.hasAttribute('data-auto-approve-confirm-on')))
  await page.screenshot({ path: path.join(out, 'after-auto-approve-confirm.png') })
  await page.keyboard.press('Escape')
  check('Escape cancels and nothing changes', await page.locator('[data-auto-approve-confirm]').count() === 0 && (await hostJson('/__session')).autoApprove === false)
  await page.click('[data-workspace-composer] [data-auto-approve-toggle]')
  await page.click('[data-auto-approve-confirm-on]')
  await page.waitForSelector('[data-workspace-composer] [data-auto-approve-state][data-on="true"]', { timeout: 10_000 })
  await wait(1_000)
  check('the real PATCH stored the flag', (await hostJson('/__session')).autoApprove === true)
  check('and allowed the pending request', (await hostJson(`/__permission/${q}`)).decision === 'allow')
  const badge = await page.evaluate(() => { const el = document.querySelector('[data-auto-approve-toggle]'); return { text: el.innerText, title: el.title, color: getComputedStyle(el).color } })
  check('the composer shows "Auto-approve on" in the warning colour, root warning in its tooltip', /Auto-approve on$/.test(badge.text) && /root/.test(badge.title), JSON.stringify(badge))
  await page.screenshot({ path: path.join(out, 'after-auto-approve-on.png') })
  await page.click('nav.tabs button:has-text("Terminal")')
  await page.waitForSelector('.term-bar [data-auto-approve-state][data-on="true"]', { timeout: 10_000 })
  check('the terminal tab keeps it in the session bar', true)
  await page.screenshot({ path: path.join(out, 'after-terminal-tab-auto-on.png') })
  await page.click('[data-open-workspace]')
  await page.click('[data-workspace-composer] [data-auto-approve-toggle]')
  await page.waitForSelector('[data-workspace-composer] [data-auto-approve-state][data-on="false"]', { timeout: 10_000 })
  await wait(800)
  check('one click turns it off', (await hostJson('/__session')).autoApprove === false)

  // ---- "Allow everything" asks first too ----
  const r = await newPermission()
  await page.waitForSelector('[data-approval]', { timeout: 10_000 })
  await page.click('[data-approval] [data-auto-approve]')
  check('"Allow everything" asks first, with the root warning', /runs as root/.test(await page.textContent('[data-approvals] [data-auto-approve-confirm]')) &&
    (await hostJson('/__session')).autoApprove === false)
  await page.screenshot({ path: path.join(out, 'after-allow-everything-confirm.png') })
  await page.click('[data-approvals] [data-auto-approve-confirm-cancel]')
  await decide(r, 'deny')

  // ---- the model, switched from the composer on the live path ----
  const composer = page.locator('[data-workspace-composer] textarea')
  await composer.fill(`Remember the word ${MARKER}. Reply briefly.`)
  await composer.press('Enter')
  for (let i = 0; i < 60 && !requests().some(x => x.stream); i++) await wait(500)
  await wait(4_000)
  const start = requests().filter(x => x.stream).at(-1)?.model
  check('first turn reached the start model', !!start, start)
  // Keyboard: from the message box, Tab reaches the model chip.
  await composer.focus()
  let reached = false
  for (let i = 0; i < 4 && !reached; i++) {
    await page.keyboard.press('Tab')
    reached = await page.evaluate(() => document.activeElement?.hasAttribute('data-model-switch-toggle'))
  }
  check('Tab from the message box reaches the model picker', reached)
  await page.keyboard.press('Enter')
  await page.waitForSelector('[data-model-switch-option]', { timeout: 90_000 })
  const pop = await page.evaluate(() => {
    const pop = document.querySelector('[data-model-switch-pop]').getBoundingClientRect()
    const comp = document.querySelector('[data-workspace-composer] .composer-card').getBoundingClientRect()
    return { opensUp: pop.bottom <= comp.bottom, onScreen: pop.top >= 0 && pop.bottom <= innerHeight }
  })
  check('the picker opens upwards from the composer, on screen', pop.opensUp && pop.onScreen, JSON.stringify(pop))
  const target = (await page.locator('[data-model-switch-option]').evaluateAll(els => els.map(e => e.getAttribute('data-model-switch-option')))).find(id => id !== start)
  await page.click(`[data-model-switch-option="${target}"]`)
  await page.screenshot({ path: path.join(out, 'after-model-picker.png') })
  await page.click('[data-model-switch-apply]')
  await page.waitForSelector('[data-model-switch-result]', { timeout: 40_000 })
  const confirmation = await page.textContent('[data-model-switch-result]')
  check('the CLI confirmed the live switch', new RegExp(`Now on ${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\. The agent said`).test(confirmation), confirmation)
  check('the composer shows the new model', (await page.textContent('[data-workspace-composer] [data-model-current]')).trim() === target)
  await page.screenshot({ path: path.join(out, 'after-model-switched.png') })
  await page.keyboard.press('Escape')
  check('Escape closes the picker', await page.locator('[data-model-switch-pop]').count() === 0)
  const before = requests().length
  await composer.fill('Which word did I ask you to remember?')
  await composer.press('Enter')
  for (let i = 0; i < 60 && !requests().slice(before).some(x => x.stream); i++) await wait(500)
  await wait(3_000)
  const second = requests().slice(before).filter(x => x.stream).at(-1)
  check('the next turn reached the new model, the first turn still in it', second?.model === target && second?.markerInRequest === true, JSON.stringify(second))
  check('the session bar holds no model chip', await page.locator('.term-bar [data-model-switch]').count() === 0)

  // ---- a viewer, a collaborator ----
  const v = await newPermission()
  await as('bob')
  await open(AFTER)
  // In the bar, or in ⋯ when the bar is compact (#712): count the visible one, opening ⋯ if needed.
  let readonlyModel = await page.locator('[data-session-bar] [data-model-readonly]:visible').count()
  if (!readonlyModel) {
    await page.click('[data-session-bar] [data-session-menu-toggle]')
    readonlyModel = await page.locator('[data-menu-session-controls] [data-model-readonly]:visible').count()
    await page.keyboard.press('Escape')
  }
  check('a viewer sees the model read-only, no switch, no auto-approve control, no approval buttons',
    readonlyModel === 1 && await page.locator('[data-model-switch-toggle]').count() === 0 &&
    await page.locator('[data-auto-approve-toggle]').count() === 0 && await page.locator('[data-approval]').count() === 0)
  await page.screenshot({ path: path.join(out, 'after-viewer.png') })
  await as('carol')
  await open(AFTER)
  check('a collaborator gets the model switch, but neither the auto-approve toggle nor approvals',
    await page.locator('[data-workspace-composer] [data-model-switch-toggle]').count() === 1 &&
    await page.locator('[data-auto-approve-toggle]').count() === 0 && await page.locator('[data-approval]').count() === 0)
  await as('alice')
  await decide(v, 'deny')

  // ---- 390 px ----
  await page.setViewportSize({ width: 390, height: 844 })
  const narrowPermission = await newPermission()
  await open(AFTER)
  await page.waitForSelector('[data-approval]', { timeout: 10_000 })
  const narrow = await page.evaluate(() => {
    const controls = document.querySelector('[data-workspace-composer] .composer-controls')
    const tops = new Set([...controls.children].filter(el => el.getBoundingClientRect().width).map(el => Math.round(el.getBoundingClientRect().top / 8)))
    return { overflowX: document.documentElement.scrollWidth > innerWidth, controlRows: tops.size }
  })
  check('at 390 px nothing overflows and the composer controls keep one row', !narrow.overflowX && narrow.controlRows === 1, JSON.stringify(narrow))
  check('at 390 px the auto-approve toggle keeps its accessible name', await page.getByRole('button', { name: 'Auto-approve', exact: true }).count() === 1)
  await page.screenshot({ path: path.join(out, 'after-390.png') })
  await decide(narrowPermission, 'deny')
  check('no page errors', errors.length === 0, errors.join(' | '))
} catch (error) {
  check('the run finished', false, error.message.split('\n')[0])
  await page.screenshot({ path: path.join(out, 'failure.png') }).catch(() => {})
  console.log('==== page text\n' + (await page.textContent('body').catch(() => '')).slice(0, 2000))
}
console.log('==== measurements JSON\n' + JSON.stringify(measures))
console.log(JSON.stringify(results, null, 2))
await browser.close()
agent.kill('SIGTERM')
await wait(3_000)
try { agent.kill('SIGKILL') } catch {}
front.close()
front6.close()
mock.close()
console.log(`${results.filter(r => r.ok).length}/${results.length} passed`)
process.exit(results.every(r => r.ok) ? 0 : 1)
