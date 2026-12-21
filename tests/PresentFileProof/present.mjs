// Drives one agenthub_files server.mjs over stdio, as the agent CLI does, against the backend
// named by AGENTHUB_CALLBACK_URL / AGENTHUB_CALLBACK_TOKEN (a live session's own). Usage:
//   node present.mjs <server.mjs> <sample dir> <label>
// The sample dir must lie under AGENTHUB_WORKDIR or AGENTHUB_FILE_ROOT (the server refuses
// anything else). Prints one JSON line per call; never prints the token or any url.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const [serverPath, sampleDir, label] = process.argv.slice(2);
const runtime = process.env.RUNTIME || '/opt/session-agent';
const require = createRequire(path.join(runtime, 'package.json'));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

fs.mkdirSync(sampleDir, { recursive: true });
const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000' +
  '1f15c4890000000d49444154789c6360f8cf000000030101007a3a7d560000000049454e44ae426082', 'hex');
const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n'
  + '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';
fs.writeFileSync(path.join(sampleDir, 'proof.png'), png);
fs.writeFileSync(path.join(sampleDir, 'proof.pdf'), pdf);
fs.writeFileSync(path.join(sampleDir, 'proof.html'), '<!doctype html><title>proof</title><p>#695</p>\n');

const transport = new StdioClientTransport({
  command: process.execPath, args: [serverPath], env: { ...process.env, RUNTIME: runtime }, stderr: 'ignore'
});
const client = new Client({ name: 'present-file-proof', version: '1.0.0' });
await client.connect(transport);

const p = name => path.join(sampleDir, name);
const cases = [
  ['png by path', { path: p('proof.png') }],
  ['png by path again', { path: p('proof.png') }],
  ['pdf by path', { path: p('proof.pdf') }],
  ['html by path', { path: p('proof.html') }],
  ['png displayName with colon', { path: p('proof.png'), displayName: `${label}: before 10:53.png` }],
  ['png displayName with ?*"|<>', { path: p('proof.png'), displayName: `${label} "a|b" <c>?*.png` }],
  ['png displayName without extension', { path: p('proof.png'), displayName: `${label} login screen` }],
  ['png displayName with wrong extension', { path: p('proof.png'), displayName: `${label} shot.jpg` }],
  ['unknown fileId', { fileId: '0'.repeat(32) }]
];
let lastId;
for (const [name, args] of cases) {
  const result = await client.callTool({ name: 'present_file', arguments: args });
  const text = result.content?.[0]?.text ?? '';
  let body; try { body = JSON.parse(text); } catch { body = text; }
  if (!result.isError && body?.fileId) lastId = body.fileId;
  console.log(JSON.stringify({ label, case: name, isError: Boolean(result.isError), result: body }));
}
if (lastId) {
  for (const name of ['by id', 'by id again']) {
    const result = await client.callTool({ name: 'present_file', arguments: { fileId: lastId } });
    console.log(JSON.stringify({ label, case: name, isError: Boolean(result.isError), result: JSON.parse(result.content[0].text) }));
  }
}
const listed = await client.callTool({ name: 'list_files', arguments: {} });
const files = JSON.parse(listed.content[0].text).files.filter(f => f.name.startsWith(label) || f.name.startsWith('proof.'));
console.log(JSON.stringify({ label, case: 'stored names', result: files.slice(-12).map(f => [f.name, f.mimeType]) }));
await client.close();
