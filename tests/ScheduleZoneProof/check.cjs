const assert = require('node:assert/strict')
const { chromium } = require('playwright-core')
const { execFileSync } = require('node:child_process')

async function check() {
  const browser = await chromium.connectOverCDP(process.env.CDP)
  const page = browser.contexts()[0].pages()[0]
  assert.equal(new URL(page.url()).origin, process.env.UI)
  const request = (method, ...args) => page.evaluate(async ([method, args]) => {
    const { api } = await import('/src/api.js')
    const { id, schedule, timeZone, nextRunAt } = await api[method](...args)
    return { id, schedule, timeZone, nextRunAt }
  }, [method, args])
  const verify = async (id, zone, hour) => {
    const s = await request('getSession', id)
    console.log(s)
    const job = JSON.parse(execFileSync('kubectl', ['-n', 'agenthub-sessions', 'get', 'cronjob', 'session-' + id, '-o', 'json']))
    assert.equal(s.timeZone, zone)
    assert.equal(job.spec.timeZone, zone)
    assert.equal(job.spec.schedule, s.schedule)
    assert.equal(s.schedule, '0 ' + hour + ' * * 1-5')
    const run = new Date(s.nextRunAt)
    assert(run > new Date())
    const local = new Intl.DateTimeFormat('en-GB', { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(run)
    assert.match(local, new RegExp('^(Mon|Tue|Wed|Thu|Fri).*0' + hour + ':00$'))
  }
  await verify(process.env.LEGACY_ID, 'Etc/UTC', 7)
  const payload = { title: 'Schedule proof', mode: 'Scheduled', authMode: 'ApiKey', prompt: 'Report the time.', schedule: '0 8 * * 1-5' }
  await assert.rejects(request('createSession', { ...payload, timeZone: 'Earth/Nowhere' }), /IANA/)
  const { id } = await request('createSession', { ...payload, timeZone: 'Europe/Berlin' })
  await verify(id, 'Europe/Berlin', 8)
  await request('updateSession', id, { timeZone: 'America/New_York' })
  await verify(id, 'America/New_York', 8)
  await request('updateSession', id, { schedule: '0 9 * * 1-5' })
  await assert.rejects(request('updateSession', id, { timeZone: 'Earth/Nowhere' }), /IANA/)
  await verify(id, 'America/New_York', 9)
  await browser.close()
}
check().catch(error => { console.error(error); process.exit(1) })
