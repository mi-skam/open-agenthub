import { createRequire } from 'node:module'
import { cpSync, mkdtempSync, symlinkSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../../agent-runtime/', import.meta.url))
const require = createRequire(join(root, 'session-agent/package.json'))
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const opt = mkdtempSync(join(tmpdir(), 'dialog-proof-'))
symlinkSync(join(root, 'session-agent/node_modules'), join(opt, 'node_modules'))
cpSync(join(root, 'browser'), join(opt, 'browser'), { recursive: true })
const server = createServer((req, res) => {
  res.setHeader('content-type', 'text/html')
  res.end(`<title>Ready</title>
    <button onclick="alert('Saved');document.title='saved'">alert</button>
    <button onclick="document.title=confirm('Remove?')">confirm</button>
    <button onclick="document.title=prompt('Name','Research')">prompt</button>
    <button onclick="onbeforeunload=e=>{e.preventDefault();e.returnValue=''};location.href='/next'">beforeunload</button>`)
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const client = new Client({ name: 'proof', version: '1' })
const transport = new StdioClientTransport({
  command: process.execPath, args: [join(opt, 'browser/server.mjs')],
  env: { ...process.env, AGENTHUB_CALLBACK_URL: 'http://127.0.0.1:8080/internal/sessions/popout',
    AGENTHUB_CALLBACK_TOKEN: 'proof-callback' }
})
async function call(name, args = {}, stale = false) {
  const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 5000 })
  const value = JSON.parse(result.content[0].text)
  if (stale) assert.equal(value.error, 'browser_backend_http_409')
  else assert(!result.isError, JSON.stringify(value))
  return value
}
try {
  await client.connect(transport)
  await call('browser_navigate', { url: 'http://127.0.0.1:' + server.address().port })
  let last
  for (const [type, title] of [['alert','saved'],['confirm','false'],['prompt','Notes'],['beforeunload','Ready']]) {
    const { ref } = (await call('browser_snapshot')).elements.find(e => e.name === type)
    const start = Date.now()
    const result = await call('browser_click', { ref })
    console.log(type, result, Date.now() - start)
    const { pending } = await call('browser_dialog')
    assert.equal(pending.type, type)
    assert.equal(pending.origin, 'http://127.0.0.1:' + server.address().port)
    if (last) await call('browser_dialog', { id:last, accept:true }, true)
    last = pending.id
    if (type === 'prompt') assert.equal(pending.defaultPrompt, 'Research')
    await call('browser_dialog', { id:last, accept:type !== 'confirm', promptText:type === 'prompt' ? 'Notes' : undefined })
    await new Promise(resolve => setTimeout(resolve, 300))
    const snapshot = await call('browser_snapshot')
    assert.equal(snapshot.title, title)
    if (type === 'beforeunload') assert(snapshot.url.endsWith('/next'))
    assert.equal((await call('browser_dialog')).pending, null)
  }
} finally {
  await client.close()
  server.close()
  rmSync(opt, { recursive:true, force:true })
}
