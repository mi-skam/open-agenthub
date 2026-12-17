// Stops the proof's real backend and starts it again with the same command line and environment
// (read from /proc), so a scenario can restart it without knowing how it was launched.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export function findBackendWrapper() {
  for (const pid of fs.readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
    try {
      const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean)
      if (cmd.some(a => a.endsWith('SessionResourcesProof/backend.mjs')) && fs.readlinkSync(`/proc/${pid}/exe`).endsWith('/node')) {
        const env = Object.fromEntries(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').filter(Boolean).map(kv => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)]))
        return { pid: Number(pid), cmd, env, cwd: fs.readlinkSync(`/proc/${pid}/cwd`) }
      }
    } catch { /* gone or not ours */ }
  }
  return null
}
export async function backendUp() {
  try { return (await fetch('http://127.0.0.1:8080/api/config')).ok } catch { return false }
}
export async function stopBackend() {
  const wrapper = findBackendWrapper()
  if (!wrapper) throw new Error('backend wrapper not found')
  process.kill(wrapper.pid, 'SIGTERM')
  for (let i = 0; i < 100 && await backendUp(); i++) await sleep(200)
  return wrapper
}
export async function startBackend(wrapper, logFile) {
  const out = fs.openSync(logFile, 'a')
  spawn(wrapper.cmd[0], wrapper.cmd.slice(1), { env: wrapper.env, cwd: wrapper.cwd, detached: true, stdio: ['ignore', out, out] }).unref()
  for (let i = 0; i < 300 && !await backendUp(); i++) await sleep(200)
}

