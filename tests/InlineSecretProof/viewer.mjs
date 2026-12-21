import assert from 'node:assert/strict'

// Use the disposable two-user host so a successful read proves the viewer really has access.
const request = (user, path, method = 'GET', body) => fetch('http://127.0.0.1:8089/api/' + path, {
  method, headers: { Cookie: 'proof-user=' + user, 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body)
})
const { id } = await (await request('alice', 'proof/release')).json()
const share = await request('alice', 'ee/projects/' + id + '/shares', 'PUT',
  { subjectType: 'user', subject: 'bob', role: 'Viewer' })
assert.ok(share.ok)
const session = await (await request('bob', 'sessions/prep')).json()
assert.equal(session.accessRole, 'Viewer')
for (const path of ['sessions/prep', 'projects/' + id]) {
  const update = await request('bob', path, 'PATCH', path.startsWith('sessions')
    ? { secretGrants: [{ secretId: '0123456789abcdef', inheritToChildren: false }] }
    : { secretIds: [] })
  assert.ok([403, 404].includes(update.status), path + ' HTTP ' + update.status)
  console.log('PASS viewer denied', path, update.status)
}
