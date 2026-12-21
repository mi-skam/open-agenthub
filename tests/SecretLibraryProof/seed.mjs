import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

async function api(path, body) {
  const response = await fetch('http://127.0.0.1:8080/api/' + path, body && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  assert.ok(response.ok, path + ' ' + response.status)
  return response.json()
}
const secrets = await api('secrets')
if (!secrets.length) {
  for (let i = 1; i <= 15; i++) {
    await api('secrets', { name: 'LIBRARY_KEY_' + String(i).padStart(2, '0'), delivery: i % 2 ? 'env' : 'file', value: randomUUID() })
  }
}
const library = await api('secrets')
assert.equal(library.length, 15)
const secretIds = library.filter(s => /_0[12]$/.test(s.name)).map(s => s.id)
assert.equal(secretIds.length, 2)
const project = (await api('projects')).find(p => p.name === 'Library proof') ||
  await api('projects', { name: 'Library proof', secretIds })
if (!(await api('sessions')).length) {
  await api('sessions', { mode: 'Interactive', agent: 'Claude', name: 'Library review', projectId: project.id })
}
