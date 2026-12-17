// A real German recording through POST /api/dictation, as the composer sends it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
const ns = process.env.RELEASE_NAMESPACE ?? 'agenthub';
const kubectl = (...args) => execFileSync('kubectl', args, { encoding: 'utf8' });
const key = Buffer.from(JSON.parse(kubectl('-n', ns, 'get', 'secret', 'agenthub-api-key', '-o', 'json')).data['api-key'], 'base64').toString();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Multilingual read-speech test set (CC BY 4.0), German test split: audio is Ogg/Opus, which the
// composer also produces on some browsers. Rows 120/121 are 20 s each, row 26 is 10 s.
async function clip(row) {
  const url = `https://datasets-server.huggingface.co/rows?dataset=facebook/multilingual_librispeech&config=german&split=test&offset=${row}&length=1`;
  const { rows } = await (await fetch(url)).json();
  const audio = Buffer.from(await (await fetch(rows[0].row.audio[0].src)).arrayBuffer());
  return { audio, reference: rows[0].row.transcript };
}
const words = s => s.toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean);
function wer(reference, hypothesis) {
  const r = words(reference), h = words(hypothesis);
  let previous = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const current = [i];
    for (let j = 1; j <= h.length; j++)
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    previous = current;
  }
  return previous[h.length] / r.length;
}
async function dictate(audio) {
  const started = Date.now();
  const response = await fetch('http://127.0.0.1:18881/api/dictation?language=de', {
    method: 'POST', body: audio, headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'audio/ogg' } });
  const body = await response.text();
  return { status: response.status, body, seconds: (Date.now() - started) / 1000 };
}

for (let n = 0; n < 60; n++) {
  try { if ((await fetch('http://127.0.0.1:18881/healthz')).ok) break; } catch {}
  await sleep(1000);
}
const samples = await Promise.all([120, 121, 26].map(clip));
for (const sample of samples) {
  const result = await dictate(sample.audio);
  assert.equal(result.status, 200, result.body);
  const { text } = JSON.parse(result.body);
  const error = wer(sample.reference, text);
  console.log(`single: ${result.seconds.toFixed(1)} s, WER ${error.toFixed(2)}: ${text.trim()}`);
  assert.ok(error < 0.35, `transcript too far from the reference: ${sample.reference}`);
}
// Three at once: the server transcribes one at a time, so the last one waits for the others.
const parallel = await Promise.all(samples.map(sample => dictate(sample.audio)));
for (const result of parallel) {
  assert.equal(result.status, 200, result.body);
  console.log(`concurrent: ${result.seconds.toFixed(1)} s`);
}
console.log('PASS: German dictation through the backend and the bundled service');
