// #724 on the real backend: a scheduled session's task on the waiting view and in the ⋯ details,
// editable in Edit session (patched into the CronJob; the next Job gets it, a run in progress keeps
// its own), prefilled in Duplicate, and neither shown to nor editable by a Viewer.
//
// Run (rig: ../OnboardingProof/README.md, kube-controller-manager with job,cronjob):
//   NODE_PATH=/opt/session-agent/node_modules CDP=http://<browser-pod>:9222 UI=https://<pod-ip>:5173 \
//   KUBECTL=$HOME/k8s/kubectl KUBECONFIG_ADMIN=<rig>/kubeconfig OUT=<dir> USER_NAME=bob VIEWER=alice node run.cjs
// SHOTS_ONLY=1 SESSION=<id> only takes the screenshots of an existing session (used for "before" on main).
const { chromium } = require('playwright-core')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const UI = process.env.UI, OUT = process.env.OUT, USER_NAME = process.env.USER_NAME || 'bob', VIEWER = process.env.VIEWER || 'alice'
// An argument list, not a shell line: the ids and names below come from API responses.
const KUBECTL = process.env.KUBECTL || 'kubectl'
const KUBE_ARGS = [...(process.env.KUBECONFIG_ADMIN ? ['--kubeconfig', process.env.KUBECONFIG_ADMIN] : []), '-n', 'agenthub-sessions']
const kubectl = (...args) => execFileSync(KUBECTL, [...KUBE_ARGS, ...args], { encoding: 'utf8' })
const THEMES = (process.env.THEMES || 'light,dark').split(','), WIDTHS = (process.env.WIDTHS || '1440,390').split(',').map(Number)
const HEIGHT = { 1440: 900, 390: 844 }
// Long on purpose (#728 review): opened, it is taller than its 40vh cap, so the keyboard has to be
// able to scroll it inside the ⋯ menu.
const OLD = 'Every morning: read the open issues labelled "triage" in the repository.\nGroup them by component, name duplicates, and suggest one owner per group.\nPost the summary as a comment on the pinned tracking issue.\nDo not close, label or assign anything yourself.\nIf the repository cannot be cloned, stop and say so.\nChecklist per component:\n'
  + Array.from({ length: 40 }, (_, i) => `${i + 1}. Component ${i + 1}: count open issues, oldest first, and name the owner.`).join('\n') + '\nEND OF TASK'
const NEW = 'Every morning: summarise yesterday\'s merged pull requests in three bullet points.'
fs.mkdirSync(OUT, { recursive: true })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const kube = (...args) => JSON.parse(kubectl(...args, '-o', 'json'))
const promptOf = spec => spec.containers.find(c => c.name === 'agent').env.find(e => e.name === 'AGENTHUB_PROMPT').value
const report = { checks: {}, shots: [], targets: [] }
const check = (name, ok, detail) => { report.checks[name] = { ok: !!ok, detail }; console.log(ok ? 'PASS' : 'FAIL', name, detail ?? '') }

;(async () => {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const ctx = browser.contexts()[0]
  for (const extra of ctx.pages().slice(1)) await extra.close()
  const page = ctx.pages()[0] || await ctx.newPage()
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Security.setIgnoreCertificateErrors', { ignore: true })
  const api = (fn, ...args) => page.evaluate(async ([fn, args]) => {
    try { return { ok: true, value: await (await import('/src/api.js')).api[fn](...args) } } catch (e) { return { ok: false, error: String(e.message || e) } }
  }, [fn, args])

  async function signIn(user) {
    await page.goto(UI + '/__identity/keys')
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
    await ctx.clearCookies()
    await page.goto(UI + '/')
    await page.waitForLoadState('networkidle').catch(() => {})
    const button = page.getByRole('button', { name: 'Sign in' })
    if (await button.isVisible().catch(() => false)) await button.click()
    await page.getByRole('link', { name: `Sign in as ${user}` }).click({ timeout: 15000 })
    await page.waitForSelector('[data-sidebar]', { timeout: 30000 })
    await sleep(800)
  }
  async function view(theme, width) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT[width], deviceScaleFactor: 1, mobile: width <= 760 })
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: width <= 760 })
    await page.evaluate(t => localStorage.setItem('agenthub.theme', t), theme)
  }
  async function shot(name, theme, width) {
    await sleep(300)
    const file = `${theme}-${width}-${name}.png`
    await page.screenshot({ path: path.join(OUT, file) })
    report.shots.push(file)
  }
  // Size and occlusion of the controls this change adds or sits next to (#654).
  async function targets(where, theme, width) {
    const found = await page.evaluate(min => [...document.querySelectorAll('[data-session-task-toggle], [data-edit-task], [data-duplicate-task], [data-submit], [data-stopped-resume]')]
      .filter(el => el.offsetParent !== null).map(el => {
        const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2
        const hit = x >= 0 && y >= 0 && x < innerWidth && y < innerHeight ? document.elementFromPoint(x, y) : null
        return { el: el.outerHTML.slice(0, 50), w: Math.round(r.width), h: Math.round(r.height), small: r.height < min,
          covered: !!hit && !(el.contains(hit) || hit.contains(el)), overflowX: document.scrollingElement.scrollWidth > innerWidth + 1 }
      }), width <= 760 ? 44 : 24)
    report.targets.push({ where, theme, width, found })
  }
  // waiting = false while a run is in progress: the session is then not on the waiting view.
  async function openSession(id, { waiting = true } = {}) {
    await page.goto(`${UI}/s/${id}`)
    await page.waitForSelector(waiting ? '[data-session-stopped]' : '[data-session-menu-toggle]', { timeout: 30000 })
    await page.waitForLoadState('networkidle').catch(() => {})
    await sleep(500)
  }
  async function openMenu() {
    await page.locator('[data-session-menu-toggle]').last().click()
    await page.waitForSelector('[data-session-info]', { state: 'visible' })
  }

  // Sharing is Enterprise: with LICENSE_KEY (a local P-256 key whose public half a throwaway build
  // carries, see README) the admin VIEWER activates a test licence first.
  if (process.env.LICENSE_KEY) {
    const crypto = require('node:crypto')
    const b64url = b => Buffer.from(b).toString('base64url')
    const head = b64url(JSON.stringify({ alg: 'ES256', typ: 'JWT' }))
    const claims = b64url(JSON.stringify({ lid: crypto.randomUUID(), org: 'Task proof', email: 'proof@example.com', seats: 10,
      plan: 'subscription', validUntil: new Date(Date.now() + 7 * 864e5).toISOString() }))
    const signature = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key: fs.readFileSync(process.env.LICENSE_KEY, 'utf8'), dsaEncoding: 'ieee-p1363' })
    await signIn(VIEWER)
    const activated = await api('activateLicense', `${head}.${claims}.${b64url(signature)}`)
    check('test licence active', activated.ok, activated.error)
  }
  await signIn(USER_NAME)
  let id = process.env.SESSION
  if (!process.env.SHOTS_ONLY) {
    await api('storeCredentials', { anthropicApiKey: 'sk-ant-proof-not-a-real-key' })
    // The New session form's payload for a Scheduled Claude session on an API key. Daily, so it stays
    // on the waiting view for the screenshots; switched to every minute for the Job check below.
    const created = await api('createSession', { title: 'Triage digest', mode: 'Scheduled', schedule: '0 6 * * *', timeZone: 'Etc/UTC',
      agent: 'Claude', authMode: 'ApiKey', prompt: OLD, autoApprove: true, repos: [] })
    if (!created.ok) throw new Error(created.error)
    id = created.value.id
    console.log('session', id)
    check('created: CronJob carries the task', promptOf(kube('get', 'cronjob', `session-${id}`).spec.jobTemplate.spec.template.spec) === OLD)
  }

  // 1. Waiting view and ⋯ details, every theme and width.
  for (const theme of THEMES) for (const width of WIDTHS) {
    await view(theme, width)
    await openSession(id)
    if (!process.env.SHOTS_ONLY && theme === 'light' && width === 1440) {
      check('waiting view: title', (await page.locator('[data-session-stopped] strong').innerText()) === 'Session is waiting for its schedule')
      check('waiting view: task shown, clamped', (await page.locator('[data-session-stopped] [data-session-task-text]').innerText()).startsWith('Every morning'),
        await page.locator('[data-session-stopped] [data-session-task-text]').evaluate(el => ({ clientHeight: el.clientHeight, scrollHeight: el.scrollHeight })))
    }
    await targets('waiting', theme, width)
    await shot('waiting', theme, width)
    if (!process.env.SHOTS_ONLY && theme === 'light')
      check(`waiting view ${width}: no "conversation above" without a conversation`, !(await page.locator('[data-session-stopped]').innerText()).includes('readable above'))
    const toggle = page.locator('[data-session-stopped] [data-session-task-toggle]')
    if (await toggle.count()) { await toggle.click(); await shot('waiting-show-all', theme, width); await toggle.click() }
    await openMenu()
    await shot('details-menu', theme, width)
    if (!process.env.SHOTS_ONLY) {
      // Edit is reachable at once, next to the task, on every width (#728 review).
      const bounds = await page.evaluate(() => {
        const r = el => { const b = document.querySelector(el)?.getBoundingClientRect(); return b && { top: Math.round(b.top), bottom: Math.round(b.bottom), h: Math.round(b.height) } }
        return { panel: r('[data-session-menu-panel]:not([style*="none"])'), edit: r('[data-task-edit]'), vh: innerHeight }
      })
      check(`details ${theme} ${width}: Edit task visible without scrolling`, bounds.edit && bounds.edit.top >= 0 && bounds.edit.bottom <= bounds.vh && bounds.edit.h >= (width <= 760 ? 44 : 24), bounds)
      // Opened task, keyboard only: reach its last line, close it, Escape back to ⋯.
      const menuTask = page.locator('[data-session-menu-panel] [data-session-task]').last()
      await menuTask.locator('[data-session-task-toggle]').focus()
      await page.keyboard.press('Enter')
      await sleep(300)
      await page.keyboard.press('Shift+Tab')
      const region = await page.evaluate(() => ({ focused: document.activeElement?.getAttribute('aria-label'), role: document.activeElement?.getAttribute('role') }))
      for (let i = 0; i < 3; i++) await page.keyboard.press('End')
      await sleep(400)
      const scrolled = await page.evaluate(() => { const el = document.activeElement; return { bottom: Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight - 1, lastLineShown: el.scrollHeight > el.clientHeight } })
      await shot('details-menu-task-open', theme, width)
      await page.keyboard.press('Tab')
      await page.keyboard.press('Enter')
      await sleep(200)
      const collapsed = await menuTask.locator('[data-session-task-text]').evaluate(el => el.classList.contains('clamped'))
      await page.keyboard.press('Escape')
      const back = await page.evaluate(() => document.activeElement?.hasAttribute('data-session-menu-toggle'))
      check(`details ${theme} ${width}: long task scrollable by keyboard, closes, Escape returns`,
        region.focused === 'Task, full text' && region.role === 'region' && scrolled.bottom && scrolled.lastLineShown && collapsed && back, { region, scrolled, collapsed, back })
      await openMenu()
    }
    await page.keyboard.press('Escape')
    await openMenu()
    await page.locator('[data-edit-session]').click()
    await page.waitForSelector('[data-edit-task], [data-system-prompt]', { timeout: 15000 })
    await page.locator('[data-edit-task], [data-system-prompt]').first().evaluate(el => el.scrollIntoView({ block: 'center' }))
    await targets('edit', theme, width)
    await shot('edit', theme, width)
  }
  if (process.env.SHOTS_ONLY) { fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2)); await browser.close(); return }

  // 2. Wait for the first run, then edit the task in the dialog while that run is "in progress"
  //    (no kubelet: its pod stays Pending, so the run never ends by itself).
  check('schedule switched to every minute', (await api('updateSession', id, { schedule: '* * * * *' })).ok)
  let firstJob
  for (let i = 0; i < 90 && !firstJob; i++) { firstJob = kube('get', 'jobs', '-l', `agenthub.dev/session=${id}`).items[0]; if (!firstJob) await sleep(2000) }
  check('first Job created by the CronJob controller with the old task', firstJob && promptOf(firstJob.spec.template.spec) === OLD, firstJob?.metadata.name)

  await view('light', 1440)
  await openSession(id, { waiting: false })
  await openMenu()
  await page.locator('[data-edit-session]').click()
  const field = page.locator('[data-edit-task]')
  check('edit: task prefilled and editable', (await field.inputValue()) === OLD && !(await field.getAttribute('readonly')))
  // Changed elsewhere (here: the API from the same page, as another tab or an MCP client would)
  // while the dialog is open and the field untouched: the app's refresh brings the new text in.
  const waitForField = async want => { for (let i = 0; i < 30 && (await field.inputValue()) !== want; i++) await sleep(500); return (await field.inputValue()) === want }
  check('edit: an untouched task follows a change made elsewhere', (await api('updateSession', id, { prompt: 'Changed elsewhere 1' })).ok && await waitForField('Changed elsewhere 1'))
  // Edited here, then changed elsewhere: held, and the dialog asks.
  await field.fill(NEW)
  check('edit: changed elsewhere during an edit', (await api('updateSession', id, { prompt: 'Changed elsewhere 2' })).ok)
  await page.waitForSelector('[data-edit-task-conflict]', { timeout: 20000 }).catch(() => {})
  await page.locator('[data-edit-task-conflict]').scrollIntoViewIfNeeded().catch(() => {})
  await shot('edit-conflict', 'light', 1440)
  check('edit: conflict notice shown, Save held, own text kept', await page.locator('[data-edit-task-conflict]').isVisible()
    && await page.locator('[data-submit]').isDisabled() && (await field.inputValue()) === NEW)
  await page.locator('[data-edit-task-keep]').click()
  await field.fill('  ')
  check('edit: blank task blocks Save', await page.locator('[data-submit]').isDisabled())
  await field.fill(NEW)
  await shot('edit-changed', 'light', 1440)
  const patch = page.waitForResponse(r => r.url().endsWith(`/api/sessions/${id}`) && r.request().method() === 'PATCH')
  await page.locator('[data-submit]').click()
  const response = await patch
  check('edit: PATCH accepted', response.status() === 200, { status: response.status(), sent: JSON.parse(response.request().postData()).prompt })
  const cron = kube('get', 'cronjob', `session-${id}`)
  check('CronJob template now has the new task', promptOf(cron.spec.jobTemplate.spec.template.spec) === NEW)
  check('run in progress keeps the old task', promptOf(kube('get', 'job', firstJob.metadata.name).spec.template.spec) === OLD)
  check('session_get / GET returns the new task', (await api('getSession', id)).value.prompt === NEW)

  // The run "finishes" (deleted, as a kubelet-less stand-in), so Forbid lets the next one start.
  kubectl('delete', 'job', firstJob.metadata.name, '--cascade=foreground', '--wait=true')
  let nextJob
  for (let i = 0; i < 60 && !nextJob; i++) {
    nextJob = kube('get', 'jobs', '-l', `agenthub.dev/session=${id}`).items.find(j => j.metadata.name !== firstJob.metadata.name)
    if (!nextJob) await sleep(3000)
  }
  check('next Job gets the new task', nextJob && promptOf(nextJob.spec.template.spec) === NEW, nextJob?.metadata.name)
  const pods = kube('get', 'pods', '-l', `agenthub.dev/session=${id}`).items.filter(p => p.metadata.labels['job-name'] === nextJob?.metadata.name)
  check('next run\'s pod env has the new task', pods.length && promptOf(pods[0].spec) === NEW, pods[0]?.metadata.name)

  // Back to daily and the run cleared, so the session waits for its schedule again.
  check('schedule back to daily', (await api('updateSession', id, { schedule: '0 6 * * *' })).ok)
  kubectl('delete', 'jobs', '-l', `agenthub.dev/session=${id}`, '--cascade=foreground', '--wait=true')
  await sleep(5000)
  await openSession(id)
  await shot('waiting-after-edit', 'light', 1440)
  check('waiting view shows the new task', (await page.locator('[data-session-stopped] [data-session-task-text]').innerText()) === NEW)

  // 3. Duplicate: the task prefilled and editable, every theme and width. Opened once from the
  //    sidebar; the theme is switched in place (a reload would leave the page).
  await view('light', 1440)
  await page.goto(UI + '/'); await page.waitForSelector(`[data-session-row="${id}"]`)
  await page.locator(`[data-session-row="${id}"] button.act[aria-label="Duplicate session"]`).evaluate(el => el.click()) // the row button the touch layout shows; the desktop one sits in the row menu
  await page.waitForSelector('[data-duplicate-task]')
  for (const theme of THEMES) for (const width of WIDTHS) {
    await view(theme, width)
    await page.evaluate(async t => (await import('/src/lib/theme.js')).applyTheme(t), theme)
    await page.locator('[data-duplicate-task]').evaluate(el => el.scrollIntoView({ block: 'center' }))
    await targets('duplicate', theme, width)
    await shot('duplicate', theme, width)
    if (width <= 760) {
      // Every control of the form at 44 px on a phone, and Tab never leaves focus under the sticky footer.
      const sizes = await page.evaluate(() => [...document.querySelectorAll('.embed-inner :is(input:not([type=checkbox]):not([type=radio]), select, button, label.check)')]
        .filter(el => el.offsetParent !== null && !el.closest('.embed-inner > .row')).map(el => ({ el: (el.textContent || el.getAttribute('placeholder') || el.tagName).trim().slice(0, 30), h: Math.round(el.getBoundingClientRect().height) }))
        .filter(x => x.h < 44))
      check(`duplicate ${theme} ${width}: controls at least 44 px`, sizes.length === 0, sizes)
      await page.locator('.embed-inner input').first().focus()
      const hidden = []
      for (let i = 0; i < 25; i++) {
        await page.keyboard.press('Tab'); await sleep(120)
        const pos = await page.evaluate(() => { const a = document.activeElement, row = document.querySelector('.embed-inner > .row')
          if (!a || !row || row.contains(a) || !a.closest('.embed-inner')) return null
          return { el: (a.textContent || a.tagName).trim().slice(0, 30), bottom: Math.round(a.getBoundingClientRect().bottom), footer: Math.round(row.getBoundingClientRect().top) } })
        if (pos && pos.bottom > pos.footer) hidden.push(pos)
      }
      check(`duplicate ${theme} ${width}: focus never under the footer`, hidden.length === 0, hidden)
    }
  }
  await page.evaluate(async () => (await import('/src/lib/theme.js')).applyTheme('light'))
  await view('light', 1440)
  check('duplicate: task prefilled', (await page.locator('[data-duplicate-task]').inputValue()) === NEW)
  check('duplicate: hint says it is a second recurring session, with the next run', /^The copy is a second recurring session: it runs this task on the same schedule, next /.test(await page.locator('[data-duplicate-task-hint]').innerText())
    && (await page.locator('[data-duplicate-task]').getAttribute('aria-describedby')) === 'duplicate-task-hint')
  await page.locator('[data-duplicate-task]').fill('Copy: summarise open security advisories.')
  const dup = page.waitForResponse(r => r.url().includes(`/api/sessions/${id}/duplicate`))
  await page.locator('[data-submit]').click()
  const copy = await (await dup).json()
  check('duplicate: copy created with the edited task', copy.prompt === 'Copy: summarise open security advisories.'
    && promptOf(kube('get', 'cronjob', `session-${copy.id}`).spec.jobTemplate.spec.template.spec) === copy.prompt, copy.id)

  // 4. A Viewer: share the session, then look and try to change it as that user.
  const share = await api('createShareUser', id, { recipient: VIEWER, role: 'Viewer' })
  check('share as Viewer', share.ok, share.error)
  await signIn(VIEWER)
  const seen = await api('getSession', id)
  check('Viewer: session readable, no task in the record', seen.ok && seen.value.accessRole === 'Viewer' && !('prompt' in seen.value), seen.error || Object.keys(seen.value || {}))
  const refused = await api('updateSession', id, { prompt: 'Hijacked' })
  check('Viewer: PATCH prompt refused', !refused.ok, refused.error)
  check('Viewer: CronJob unchanged', promptOf(kube('get', 'cronjob', `session-${id}`).spec.jobTemplate.spec.template.spec) === NEW)
  await view('light', 1440)
  await openSession(id)
  check('Viewer: no task on the waiting view', (await page.locator('[data-session-task]').count()) === 0)
  check('Viewer: no Edit session in ⋯', (await openMenu(), await page.locator('[data-edit-session]').count()) === 0)
  await shot('viewer-waiting', 'light', 1440)

  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ id, copy: copy.id, ...report }, null, 2))
  const failed = Object.entries(report.checks).filter(([, c]) => !c.ok)
  console.log(failed.length ? `FAILED: ${failed.map(([n]) => n).join(', ')}` : 'ALL CHECKS PASSED')
  await browser.close()
})().catch(e => { console.error(e); process.exit(1) })
