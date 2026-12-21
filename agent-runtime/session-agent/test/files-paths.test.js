const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

test('upload source must remain below workspace or managed output', async t => {
  const { allowedSource } = await import('../../files/paths.mjs');
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agenthub-paths-'));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const managed = path.join(root, 'managed');
  const outside = path.join(root, 'secret.txt');
  await fs.promises.mkdir(path.join(workspace, 'out'), { recursive: true });
  await fs.promises.mkdir(managed);
  await fs.promises.writeFile(path.join(workspace, 'out', 'report.pdf'), 'pdf');
  await fs.promises.writeFile(path.join(managed, 'image.png'), 'png');
  await fs.promises.writeFile(outside, 'secret');

  assert.equal(await allowedSource(path.join(workspace, 'out', 'report.pdf'), { workspace, managedRoot: managed }),
    await fs.promises.realpath(path.join(workspace, 'out', 'report.pdf')));
  assert.equal(await allowedSource(path.join(managed, 'image.png'), { workspace, managedRoot: managed }),
    await fs.promises.realpath(path.join(managed, 'image.png')));
  await assert.rejects(() => allowedSource(outside, { workspace, managedRoot: managed }), /file_source_not_allowed/);
});

test('upload source rejects a symlink that resolves outside an allowed root', async t => {
  const { allowedSource } = await import('../../files/paths.mjs');
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agenthub-paths-link-'));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const managed = path.join(root, 'managed');
  const outside = path.join(root, 'outside');
  await fs.promises.mkdir(workspace);
  await fs.promises.mkdir(managed);
  await fs.promises.mkdir(outside);
  await fs.promises.writeFile(path.join(outside, 'secret.txt'), 'secret');
  await fs.promises.symlink(outside, path.join(workspace, 'link'), 'junction');

  await assert.rejects(() => allowedSource(path.join(workspace, 'link', 'secret.txt'),
    { workspace, managedRoot: managed }), /file_source_not_allowed/);
});

test('upload source rejects workspace secrets and runtime-owned files', async t => {
  const { allowedSource } = await import('../../files/paths.mjs');
  const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'agenthub-paths-secret-'));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, 'workspace');
  const managed = path.join(root, 'managed');
  await fs.promises.mkdir(path.join(workspace, '.agenthub'), { recursive: true });
  await fs.promises.mkdir(managed);
  for (const relative of ['.mcp.json', '.env', 'auth.json', 'credentials.json',
    '.agenthub/internal.txt', 'private.pem', 'deploy.key']) {
    const target = path.join(workspace, relative);
    await fs.promises.mkdir(path.dirname(target), { recursive: true });
    await fs.promises.writeFile(target, 'secret');
    await assert.rejects(() => allowedSource(target, { workspace, managedRoot: managed }),
      /file_source_not_allowed/);
  }
  await fs.promises.writeFile(path.join(managed, '.mcp.json'), 'generated output');
  assert.equal(await allowedSource(path.join(managed, '.mcp.json'), { workspace, managedRoot: managed }),
    await fs.promises.realpath(path.join(managed, '.mcp.json')));
});

test('display names lose the characters the backend refuses instead of failing the upload', async () => {
  const { safeDisplayName } = await import('../../files/paths.mjs');
  // "Before: main.png" reached the backend as is and came back as a bare HTTP 400 (#695).
  assert.equal(safeDisplayName('Before: main.png'), 'Before_ main.png');
  assert.equal(safeDisplayName('a<b>c"d|e?f*.pdf'), 'a_b_c_d_e_f_.pdf');
  assert.equal(safeDisplayName('dir/sub\\shot 10:53.png'), 'shot 10_53.png');
  assert.equal(safeDisplayName('plain name.html'), 'plain name.html');
  assert.throws(() => safeDisplayName('bad\u0085name.png'), /invalid_file_name/);
  assert.throws(() => safeDisplayName('..'), /invalid_file_name/);
});
