// #604: the session's terminal comes back on its own after a network drop, a backend restart and
// a hidden tab, without a reload. Real backend (OIDC, real sign-in through the local issuer, see
// start.sh), real kube-apiserver; this script plays the kubelet and a session agent, and drives
// Chromium.
//
// The stand-in agent behaves like common/server.js where it matters here: every socket that
// attaches is first sent the whole scrollback, then live output. Its output is one marker line
// followed by a counter that redraws in place once a second, so the page can tell "live" (the
// counter moves) from "looks connected" (it does not), and a replay written on top of the old
// screen shows up as a second marker line.
//
// Scenarios (SCENARIOS=drop,restart,hidden-restart,hidden-silent-drop):
//   drop                the network goes away for DROP_S: the page sees "offline", every open
//                       connection goes silent without closing (net-proxy.mjs), then "online".
//   restart             the backend is stopped and started again (RESTART_S down).
//   hidden-restart      the same while the tab is hidden; the tab is shown 10 s after the backend
//                       is back.
//   hidden-silent-drop  the tab is hidden for HIDDEN_S (default 65) and meanwhile the network drops
//                       and returns without the page being told (no offline/online event: a
//                       laptop asleep on the same Wi-Fi). Only the time away says the socket is stale.
// Each is measured from the moment the page could recover ("restored") to the counter moving
// again; the budget is BUDGET_S (default 15), observed for up to OBSERVE_S (default 60).
//
// Hidden is SIMULATED: document.visibilityState is overridden in the page and a real
// visibilitychange event is dispatched. No browser available to the proof hides a page for real:
// headless-shell keeps a background tab "visible" and ignores Page.setWebLifecycleState, and the
// integrated browser runs with backgrounding disabled (a second tab, a minimised window and
// setWebLifecycleState all left it "visible" without an event). So what this shows is the
// page's reaction to the event, not Chrome's background throttling; freeze/resume and the
// back/forward cache are covered by unit tests only (lib/reconnect.test.js).
//
// Env: UI, CONTROL (net-proxy control, default http://127.0.0.1:5199), KUBECONFIG, KUBECTL,
// CHROME, PW_MODULE, OUT, LABEL, AGENT_PORT (7699), POD_IP (127.0.0.5), DROP_S, RESTART_S, HIDDEN_S.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { startBackend, stopBackend } from './backend-control.mjs'
const require = createRequire(import.meta.url)
const { WebSocketServer } = require('ws')
const { chromium } = require(process.env.PW_MODULE || 'playwright-core')

const UI = process.env.UI || 'http://localhost:5173'
const CONTROL = process.env.CONTROL || 'http://127.0.0.1:5199'
const OUT = process.env.OUT || '.'
const LABEL = process.env.LABEL || 'run'
const PORT = Number(process.env.AGENT_PORT || 7699)
const IP = process.env.POD_IP || '127.0.0.5'
const BUDGET_S = Number(process.env.BUDGET_S || 15)
const OBSERVE_S = Number(process.env.OBSERVE_S || 60)
const DROP_S = Number(process.env.DROP_S || 20)
const RESTART_S = Number(process.env.RESTART_S || 15)
const HIDDEN_S = Number(process.env.HIDDEN_S || 65)
const SCENARIOS = (process.env.SCENARIOS || 'drop,restart,hidden-restart,hidden-silent-drop').split(',')
const kubectl = (...args) => execFileSync(process.env.KUBECTL || 'kubectl', ['--kubeconfig', process.env.KUBECONFIG, '-n', 'agenthub-sessions', ...args], { encoding: 'utf8' })
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`) }
const t0 = Date.now()
const log = (...args) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...args)
const control = path => fetch(CONTROL + path, { method: 'POST' }).then(r => r.json())

// ---- stand-in agent -------------------------------------------------------------------------
let scrollback = 'HISTORY-MARKER stand-in agent\r\n'
let tick = 0
let attaches = 0
const clients = new Set()
const wss = new WebSocketServer({ host: IP, port: PORT, handleProtocols: () => 'tty' })
wss.on('connection', socket => {
  attaches += 1
  clients.add(socket)
  socket.on('close', () => clients.delete(socket))
  socket.on('message', () => {})
  socket.send(scrollback)
})
setInterval(() => {
  tick += 1
  const frame = `\r\x1b[Ktick ${tick}`
  scrollback += frame
  for (const socket of clients) socket.send(frame)
}, 1000)

// ---- page helpers ---------------------------------------------------------------------------
// See the header: the visibility is simulated, the event is a real DOM event.
function setVisibility(page, state) {
  return page.evaluate(value => {
    window.__proofVisibility = value
    if (!window.__proofVisibilityPatched) {
      window.__proofVisibilityPatched = true
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__proofVisibility })
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__proofVisibility === 'hidden' })
    }
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
}
async function openTerminal(page) {
  const tab = page.getByRole('button', { name: 'Terminal', exact: true }).first()
  await tab.waitFor({ timeout: 30000 })
  await tab.click()
}
async function screen(page) {
  return page.evaluate(() => {
    const rows = document.querySelector('.term-wrap .terminal-only .xterm-rows')?.innerText || ''
    const status = document.querySelector('[data-connection-status]')?.dataset.state || ''
    const ticks = [...rows.matchAll(/tick (\d+)/g)].map(m => Number(m[1]))
    return { status, markers: (rows.match(/HISTORY-MARKER/g) || []).length, tick: ticks.length ? Math.max(...ticks) : 0, visibility: document.visibilityState }
  })
}
// Recovered = the counter on screen moved past what the agent had sent when recovery became
// possible, i.e. live output reaches the page again.
async function measureRecovery(page, name, restoredAt) {
  const baseline = tick
  const deadline = restoredAt + OBSERVE_S * 1000
  let last
  while (Date.now() < deadline) {
    last = await screen(page)
    if (last.tick > baseline) break
    await sleep(250)
  }
  const recovered = last.tick > baseline
  const seconds = (Date.now() - restoredAt) / 1000
  await page.screenshot({ path: `${OUT}/${LABEL}-${name}.png` })
  check(`${name}: live output reaches the page again without a reload`, recovered && seconds <= BUDGET_S,
    recovered ? `${seconds.toFixed(1)} s after restore (status "${last.status}")` : `still at tick ${last.tick} (agent at ${tick}) ${OBSERVE_S} s after restore, status "${last.status}"`)
  check(`${name}: the replay redraws the screen instead of repeating the history`, last.markers === 1, `${last.markers} marker line(s) on screen`)
  return { recovered, seconds, ...last }
}

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()
  let loads = 0
  page.on('load', () => { loads += 1 })
  const sockets = []
  page.on('websocket', ws => {
    if (!ws.url().includes('/terminal')) return
    const entry = { opened: Date.now() - t0, closed: null }
    sockets.push(entry)
    ws.on('close', () => { entry.closed = Date.now() - t0 })
  })

  // Real sign-in: authorization code + PKCE against the local issuer, token checked by the backend.
  await page.goto(UI)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByText('Sign in as alice').click()
  await page.waitForSelector('.topbar', { timeout: 30000 })
  const created = await page.evaluate(async () => {
    const key = Object.keys(localStorage).find(k => k.startsWith('oidc.user:'))
    const token = JSON.parse(localStorage.getItem(key)).access_token
    const res = await fetch('/api/sessions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ title: '#604 resume', mode: 'Interactive', agent: 'Claude', authMode: 'ApiKey' }) })
    return { status: res.status, body: await res.json().catch(() => null) }
  })
  check('the session is created as the signed-in user', created.status < 300, String(created.status))
  const id = created.body.id
  const podName = `session-${id}`
  for (let i = 0; i < 100 && !kubectl('get', 'pod', podName, '-o', 'name', '--ignore-not-found').trim(); i++) await sleep(200)
  kubectl('patch', 'pod', podName, '--subresource=status', '--type=merge', '-p', JSON.stringify({ status: {
    phase: 'Running', podIP: IP, podIPs: [{ ip: IP }],
    conditions: [{ type: 'Ready', status: 'True' }, { type: 'ContainersReady', status: 'True' }] } }))
  log('session', id, 'running at', IP)

  await page.goto(`${UI}/s/${id}`)
  // The session's Terminal tab: the agent's PTY over the terminal WebSocket.
  await openTerminal(page)
  for (let i = 0; i < 120 && (await screen(page)).tick === 0; i++) await sleep(250)
  const first = await screen(page)
  check('the terminal is live before the scenarios', first.tick > 0 && first.markers === 1, JSON.stringify(first))
  const scenarioResults = {}

  for (const name of SCENARIOS) {
    log(`--- ${name}`)
    const loadsBefore = loads
    let restoredAt
    if (name === 'drop') {
      await context.setOffline(true)
      await control('/drop')
      log('network dropped for', DROP_S, 's')
      await sleep(DROP_S * 1000)
      await control('/restore')
      await context.setOffline(false)
      restoredAt = Date.now()
    } else if (name === 'restart' || name === 'hidden-restart') {
      const hidden = name === 'hidden-restart'
      if (hidden) { await setVisibility(page, 'hidden'); await sleep(5000) }
      const wrapper = await stopBackend()
      log('backend stopped for', RESTART_S, 's')
      await sleep(RESTART_S * 1000)
      await startBackend(wrapper, `${OUT}/backend-restart.log`)
      log('backend up again')
      if (hidden) { await sleep(10000); await setVisibility(page, 'visible'); log('tab shown') }
      restoredAt = Date.now()
    } else if (name === 'hidden-silent-drop') {
      await setVisibility(page, 'hidden')
      const hiddenAt = Date.now()
      await sleep(3000)
      await control('/drop')
      await sleep(10000)
      await control('/restore')
      log('network back, page not told; tab stays hidden for', HIDDEN_S, 's in total')
      await sleep(Math.max(0, HIDDEN_S * 1000 - (Date.now() - hiddenAt)))
      await setVisibility(page, 'visible')
      restoredAt = Date.now()
    }
    const result = await measureRecovery(page, name, restoredAt)
    result.reloaded = loads !== loadsBefore
    check(`${name}: recovered without a page load`, result.recovered && !result.reloaded, `page loads: ${loads - loadsBefore}`)
    scenarioResults[name] = result
    // The next scenario starts from a live page either way.
    if (!result.recovered) { await page.reload(); await openTerminal(page).catch(() => {}); await sleep(3000) }
  }

  log('terminal sockets', JSON.stringify(sockets.map(s => [s.opened / 1000, s.closed && s.closed / 1000])))
  log('agent attaches', attaches)
  fs.writeFileSync(`${OUT}/${LABEL}-results.json`, JSON.stringify({ results, scenarioResults, sockets, attaches }, null, 2))
  await browser.close()
  wss.close()
  const failed = results.filter(r => !r.ok).length
  console.log(`${results.length - failed}/${results.length} passed`)
  process.exit(failed ? 1 : 0)
})().catch(error => { console.error(error); process.exit(2) })
