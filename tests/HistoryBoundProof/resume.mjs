// Resume of a long session (#146 catch-up through the hub's resume endpoint): resumes a paused
// session through the real API, starts the real server.js for its pod (live.mjs) with only part
// of the transcript restored, waits for the agent's catch-up verdict, and checks that the file
// the CLI would resume is the original byte for byte. Pauses the session again afterwards.
// Run: node resume.mjs <repo> <session-id> <transcript.jsonl> [restore-fraction=0.9]
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
const [repo, id, file, fraction = '0.9'] = process.argv.slice(2)
const API = process.env.API || 'http://127.0.0.1:8080'
const sleep = ms => new Promise(r => setTimeout(r, ms))
const kubectl = (...a) => execFileSync(process.env.KUBECTL || 'kubectl', ['--kubeconfig', process.env.KUBECONFIG_ADMIN, '-n', 'agenthub-sessions', ...a], { encoding: 'utf8' })
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16)
const resumed = await fetch(`${API}/api/sessions/${id}/resume`, { method: 'POST' })
if (!resumed.ok) throw new Error('resume: ' + resumed.status + ' ' + await resumed.text())
for (let i = 0; ; i++) {
  try { if (JSON.parse(kubectl('get', 'pod', `session-${id}`, '-o', 'json')).status?.phase === 'Running') break } catch { }
  if (i > 60) throw new Error('pod did not come up')
  await sleep(500)
}
const live = spawn('node', [path.join(path.dirname(new URL(import.meta.url).pathname), 'live.mjs'), repo, id, file],
  { env: { ...process.env, RESTORE_FRACTION: fraction }, stdio: ['ignore', 'pipe', 'inherit'] })
const header = await new Promise(r => live.stdout.once('data', d => r(String(d))))
const [, log, placed] = header.match(/log (\S+), transcript (\S+)/)
const restoredBytes = fs.statSync(placed).size
const started = Date.now()
let verdict
while (!verdict && Date.now() - started < 30_000) {
  verdict = (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').match(/\[agent\] Transcript history: .*/)?.[0]
  if (!verdict) await sleep(200)
}
const result = {
  session: id, sourceBytes: fs.statSync(file).size, restoredBytes, verdict, verdictAfterMs: Date.now() - started,
  resumedFileBytes: fs.statSync(placed).size, identicalToSource: sha(placed) === sha(file)
}
console.log(JSON.stringify(result))
// The agent uploads once more as it stops; the next run needs its port back.
const exited = new Promise(r => live.once('exit', r))
live.kill('SIGTERM')
await Promise.race([exited, sleep(60_000)])
await fetch(`${API}/api/sessions/${id}/pause`, { method: 'POST' })
