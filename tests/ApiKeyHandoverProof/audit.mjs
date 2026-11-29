// Summarises what one user did against the API server, from its audit log (#590): every
// verb/resource/subresource/namespace with its response codes, and every refused request. Exits 1
// if anything was refused with 403, because that is a permission the chart's Role does not grant.
//   node audit.mjs <audit.log> <username> [since ISO timestamp]
import fs from 'node:fs'

const [file, user, since = ''] = process.argv.slice(2)
const rows = new Map()
const refused = []
for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  if (!line) continue
  const e = JSON.parse(line)
  // One request is logged at several stages; ResponseComplete carries the final code.
  if (e.stage !== 'ResponseComplete' || e.user?.username !== user || e.requestReceivedTimestamp < since) continue
  const o = e.objectRef ?? {}
  const what = `${e.verb} ${o.apiGroup ? o.apiGroup + '/' : ''}${o.resource ?? e.requestURI}${o.subresource ? '/' + o.subresource : ''} ns=${o.namespace ?? '-'}`
  const code = e.responseStatus?.code
  const row = rows.get(what) ?? new Map()
  row.set(code, (row.get(code) ?? 0) + 1)
  rows.set(what, row)
  if (code === 403) refused.push(`${what} name=${o.name ?? '-'}: ${e.responseStatus?.message ?? ''}`)
}
console.log(`requests by ${user}:`)
for (const [what, codes] of [...rows].sort(([a], [b]) => a.localeCompare(b)))
  console.log(`  ${what}  ${[...codes].map(([c, n]) => `${c}x${n}`).join(' ')}`)
console.log(refused.length ? `FAIL ${refused.length} request(s) refused (403):\n  ${refused.join('\n  ')}` : 'PASS no request refused (403)')
process.exit(refused.length ? 1 : 0)
