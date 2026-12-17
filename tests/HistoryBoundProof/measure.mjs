// Times what opening long sessions costs the real backend and records its memory peak:
// per session three Workspace conversation reads (offset=-1, as the web app's first page), eight
// concurrent reads of the largest stored and of the running session, and the resume endpoint a pod calls (#146). Start a FRESH
// backend before each run so VmHWM is this run's peak. Run:
//   node measure.mjs <backend-pid> <label> <name=id>... [--json out.json]
// Needs `pg` next to this file (callback tokens are read from the sessions table).
import fs from 'node:fs'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const pg = require('pg')
const args = process.argv.slice(2)
const ji = args.indexOf('--json'); const jsonOut = ji >= 0 ? args.splice(ji, 2)[1] : null
const [pid, label, ...pairs] = args
const API = process.env.API || 'http://127.0.0.1:8080'
const db = new pg.Client({ connectionString: process.env.PG || 'postgres://postgres@127.0.0.1:54329/agenthub620' })
await db.connect()
const hwm = () => Number(fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/VmHWM:\s+(\d+)/)[1]) / 1024
async function timed(url, headers = {}) {
  const t = performance.now()
  try {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(300_000) })
    const body = Buffer.from(await r.arrayBuffer())
    let entries, last
    try { const page = JSON.parse(body); entries = page.entries?.length; last = page.entries?.at(-1)?.text?.slice(0, 22) } catch { }
    return { status: r.status, bytes: body.length, ms: Math.round(performance.now() - t), entries, last }
  } catch (e) { return { status: 'error ' + e.name, ms: Math.round(performance.now() - t) } }
}
const out = { label, sessions: [] }
for (const pair of pairs) {
  const [name, id] = pair.split('=')
  const reads = []
  for (let i = 0; i < 3; i++) reads.push(await timed(`${API}/api/sessions/${id}/conversation?offset=-1`))
  const token = (await db.query('select callback_token from sessions where id=$1', [id])).rows[0]?.callback_token
  const resume = await timed(`${API}/internal/sessions/${id}/transcript`, { 'X-Agent-Token': token })
  const row = { name, id, reads, resume, peakMB: Math.round(hwm()) }
  out.sessions.push(row)
  console.log(JSON.stringify(row))
}
// Eight viewers at once, of the largest stored session and of the running one.
out.concurrent = []
for (const pair of [pairs.find(p => p.startsWith('claude2400=')), pairs[pairs.length - 1]].filter(Boolean)) {
  const [name, id] = pair.split('=')
  const reads = await Promise.all(Array.from({ length: 8 }, () => timed(`${API}/api/sessions/${id}/conversation?offset=-1`)))
  const row = { name, concurrent: reads.map(r => `${r.status} ${r.ms}ms`).join(', '), peakMB: Math.round(hwm()) }
  out.concurrent.push(row)
  console.log(JSON.stringify(row))
}
await db.end()
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(out, null, 2))
