// Run only against the local UsageProof host. A fresh owner isolates each monthly total.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hub = 'http://127.0.0.1:' + Number(process.argv[2] || 8080);
const model = 'http://127.0.0.1:' + Number(process.argv[3] || 18780);
const runner = fileURLToPath(new URL('run-claude.sh', import.meta.url));
async function request(path, body, method = body ? 'POST' : 'GET', status = 200) {
  const response = await fetch(hub + path, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  const text = await response.text();
  assert.equal(response.status, status, path + ' ' + text);
  return text && JSON.parse(text);
}

for (const [id, usd] of [
  ['claude-opus-5-6', 0.00422],
  ['claude-sonnet-5-6', 0.00211],
  ['claude-haiku-5-5', 0.0001085],
  ['claude-fable-5-2', 0.00832],
]) {
  const owner = crypto.randomUUID();
  await request('/__as/' + owner, {});
  await request('/__seed', { id: owner, owner, title: id, agent: 0, authMode: 2, mode: 1, token: 'tok-' + owner });
  const home = mkdtempSync(join(tmpdir(), 'pricing-'));
  try {
    execFileSync('bash', [runner, home, owner, owner, '-', 'apikey', hub, model],
      { env: { ...process.env, CLAUDE_PROOF_MODEL: id } });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  for (const path of ['/api/usage/sessions/' + owner, '/api/usage/summary']) {
    const row = await request(path);
    assert.deepEqual([row.inputTokens, row.outputTokens, row.cacheCreationTokens, row.cacheReadTokens],
      [400, 50, 300, 600]);
    for (const key of ['estimatedCostUsd', 'apiCostUsd'])
      assert.ok(Math.abs(row[key] - usd) < 1e-12, id + ' ' + key + '=' + row[key] + ', expected ' + usd);
  }
  for (const blocked of [false, true]) {
    const limitUsd = usd * (blocked ? 0.99 : 1.01);
    const limit = await request('/api/usage/limit', { limitUsd }, 'PUT');
    assert.ok(Math.abs(limit.monthApiCostUsd - usd) < 1e-12);
    assert.equal(limit.blocked, blocked);
    await request('/__can-start', { owner, agent: 0, authMode: 2, mode: 1 }, 'POST', blocked ? 409 : 200);
  }
  console.log(id, usd, 'session, summary, monthly spend and gate passed');
}
