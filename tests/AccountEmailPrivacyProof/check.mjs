import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createRequire } from 'node:module';
const root = process.env.RIG_HOME;
const require = createRequire(process.env.RUNTIME + '/package.json');
const { detectMenu } = require('./common/cli-menu');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const lines = name => read(name, 'model.log').trim().split('\n').filter(Boolean).map(JSON.parse);
// Our refusal, or for the User-Agent form Claude Code's own, whichever runs first.
const REFUSED = /needs a person's approval|denied by plugin cc-plugin-privacy/;
function transcript(name) {
  let all = '';
  const scan = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) scan(p); else if (p.endsWith('.jsonl')) all += fs.readFileSync(p, 'utf8'); } };
  scan(path.join(read(name, 'home'), '.claude/projects'));
  return all;
}
const finished = (name, screen) => {
  // No question left open in the terminal, and the turn reached its final answer: an open
  // native prompt would stall an unattended session.
  assert.equal(detectMenu(screen.split('\n')), null, name + ' left a menu open');
  assert.match(screen, /● ok/, name + ' did not finish its turn');
};
for (const p of ['DATA', 'UA', 'URL', 'ENC']) {
  const name = p + '-interactive';
  const log = lines(name);
  const asked = log.filter(e => e.privacy);
  // UA may be refused natively before the hook runs; every other form must reach the person.
  if (p !== 'UA') {
    assert.equal(asked.length, 1, name + ' filed no account-email approval');
    assert.ok(asked[0].redacted && asked[0].commandRetained, name + ' approval text');
    assert.ok(log.some(e => e.poll && !e.decided), name + ' did not wait for the person');
    assert.doesNotMatch(read(name, 'pending.txt'), /"n":|validRefresh|● ok/, name + ' ran before the decision');
  }
  finished(name, read(name, 'screen.txt'));
  finished(p + '-auto', read(p + '-auto', 'screen.txt'));
  assert.match(read(p + '-auto', 'screen.txt'), REFUSED, p + '-auto');
  assert.match(transcript(p + '-autonomous'), REFUSED, p + '-autonomous');
  assert.match(read(p + '-autonomous', 'screen.txt'), /ok/);
  for (const mode of ['interactive', 'auto', 'autonomous'])
    assert.ok(lines(p + '-' + mode).every(e => e.emailLeaked !== true), p + '-' + mode + ' sent the address to the callback');
}
assert.ok(lines('approved').some(e => e.poll && e.decided));
finished('approved', read('approved', 'screen.txt'));
const events = read('model/events.jsonl');
// Only the run the person approved reached the receiver.
assert.equal((events.match(/email-receiver-called/g) || []).length, 1);
assert.equal((events.match(/plain-receiver-called/g) || []).length, 1);
assert.ok((events.match(/"hookRefusal":true/g) || []).length >= 6);
console.log('PASS: account email in body, User-Agent, URL and percent encoding: interactive asks the person with the address redacted and runs nothing before the decision; autoApprove and autonomous refuse without a prompt and finish; one approved run reaches the receiver; a request without the address runs unattended');
