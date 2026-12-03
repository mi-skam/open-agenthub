'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');

const bashPath = process.platform === 'win32'
  ? 'C:\\Program Files\\Git\\bin\\bash.exe'
  : 'bash';
const scriptPath = path.join(__dirname, '..', '..', 'common', 'setup-cli-auth.sh');

function toBashPath(windowsPath) {
  if (process.platform !== 'win32') return windowsPath;
  return windowsPath.replace(/^([A-Za-z]):\\/, (_, drive) => `/${drive.toLowerCase()}/`).replace(/\\/g, '/');
}

function runScript(credentials) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-auth-'));
  if (credentials !== null) {
    fs.writeFileSync(path.join(home, '.git-credentials'), credentials);
  }
  const result = spawnSync(bashPath, [toBashPath(scriptPath)], {
    env: { ...process.env, HOME: toBashPath(home) },
    encoding: 'utf8'
  });
  return { home, result };
}

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
}

test('writes gh hosts.yml for GitHub-style credentials', () => {
  const { home, result } = runScript('https://x-access-token:gho_abc123@github.com\n');
  assert.equal(result.status, 0, result.stderr);

  const hosts = readIfExists(path.join(home, '.config', 'gh', 'hosts.yml'));
  assert.ok(hosts, 'hosts.yml missing');
  assert.match(hosts, /^github\.com:/m);
  assert.match(hosts, /oauth_token: gho_abc123/);
  assert.match(hosts, /git_protocol: https/);
  assert.equal(readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml')), null);
});

test('writes glab config.yml for GitLab-style credentials', () => {
  const { home, result } = runScript('https://oauth2:glpat-xyz@gitlab.example.com\n');
  assert.equal(result.status, 0, result.stderr);

  const config = readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml'));
  assert.ok(config, 'config.yml missing');
  assert.match(config, /^hosts:/m);
  assert.match(config, /gitlab\.example\.com:/);
  assert.match(config, /token: glpat-xyz/);
  assert.equal(readIfExists(path.join(home, '.config', 'gh', 'hosts.yml')), null);
});

test('handles multiple hosts of both kinds', () => {
  const { home, result } = runScript([
    'https://x-access-token:gho_one@github.com',
    'https://x-access-token:ghe_two@github.corp.example',
    'https://oauth2:glpat-three@gitlab.com',
    ''
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);

  const hosts = readIfExists(path.join(home, '.config', 'gh', 'hosts.yml'));
  assert.match(hosts, /github\.com:/);
  assert.match(hosts, /github\.corp\.example:/);
  assert.match(hosts, /oauth_token: gho_one/);
  assert.match(hosts, /oauth_token: ghe_two/);

  const config = readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml'));
  assert.match(config, /gitlab\.com:/);
  assert.match(config, /token: glpat-three/);
});

// A PAT list can hold two GitLab hosts (a company instance and the public one). glab keeps one
// entry per host and picks the host from the git remote; outside a repository it falls back to
// the top-level `host:` key, which must therefore name a stored host rather than the default
// public instance.
test('writes one glab host entry per GitLab host and defaults glab to the first', () => {
  const { home, result } = runScript([
    'https://oauth2:glpat-work@gitlab.example.com',
    'https://oauth2:glpat-personal@gitlab.com',
    ''
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);

  const config = readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml'));
  assert.ok(config, 'config.yml missing');
  assert.match(config, /^host: gitlab\.example\.com$/m);
  assert.equal(config.match(/^host:/gm).length, 1, 'top-level host written once');
  assert.match(config, /^    gitlab\.example\.com:\n        token: glpat-work$/m);
  assert.match(config, /^    gitlab\.com:\n        token: glpat-personal$/m);
  assert.equal(config.match(/^        token: /gm).length, 2);
});

test('writes one gh host entry per GitHub host', () => {
  const { home, result } = runScript([
    'https://x-access-token:ghp_public@github.com',
    'https://x-access-token:ghp_ent@github.your-org.example',
    ''
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);

  const hosts = readIfExists(path.join(home, '.config', 'gh', 'hosts.yml'));
  assert.ok(hosts, 'hosts.yml missing');
  assert.match(hosts, /^github\.com:\n    oauth_token: ghp_public$/m);
  assert.match(hosts, /^github\.your-org\.example:\n    oauth_token: ghp_ent$/m);
});

test('percent-decodes escaped tokens', () => {
  const { home, result } = runScript('https://oauth2:glpat%2Dabc%3Ddef@gitlab.com\n');
  assert.equal(result.status, 0, result.stderr);

  const config = readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml'));
  assert.match(config, /token: glpat-abc=def/);
});

test('ignores malformed lines and unknown credential users', () => {
  const { home, result } = runScript([
    'not-a-url',
    'https://nouserinfo.example.com',
    'https://someone:tok@bitbucket.example.com',
    ''
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);

  assert.equal(readIfExists(path.join(home, '.config', 'gh', 'hosts.yml')), null);
  assert.equal(readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml')), null);
});

test('exits cleanly when no credential store exists', () => {
  const { result } = runScript(null);
  assert.equal(result.status, 0, result.stderr);
});

// No YAML parser is a dependency of the runtime, and both files are flat block mappings, so a
// duplicate key is found by tracking the keys seen at each indentation under the current parent.
function duplicateYamlKeys(text) {
  const duplicates = [];
  const scopes = [{ indent: -1, keys: new Set() }];
  for (const line of text.split('\n')) {
    const m = /^( *)([^ :][^:]*):/.exec(line);
    if (!m) continue;
    const indent = m[1].length;
    while (scopes.length > 1 && scopes[scopes.length - 1].indent >= indent) scopes.pop();
    const parent = scopes[scopes.length - 1];
    if (parent.keys.has(m[2])) duplicates.push(m[2]);
    parent.keys.add(m[2]);
    scopes.push({ indent, keys: new Set() });
  }
  return duplicates;
}

// Dummy OAuth access token: 64 hex characters without a prefix, the shape GitLab issues.
const OAUTH_TOKEN = 'a'.repeat(32) + '0123456789abcdef'.repeat(2);
const REFRESHED_TOKEN = 'b'.repeat(32) + 'fedcba9876543210'.repeat(2);

function glabConfig(home) {
  return readIfExists(path.join(home, '.config', 'glab-cli', 'config.yml'));
}

// glab sends a token as PRIVATE-TOKEN unless the host says is_oauth2, and GitLab answers an
// OAuth token sent that way with 401.
test('marks a GitLab OAuth token as is_oauth2', () => {
  const { home, result } = runScript(`https://oauth2:${OAUTH_TOKEN}@gitlab.example.com\n`);
  assert.equal(result.status, 0, result.stderr);

  const config = glabConfig(home);
  assert.match(config, new RegExp(`^    gitlab\\.example\\.com:\\n        token: ${OAUTH_TOKEN}\\n(        .*\\n)*        is_oauth2: "true"$`, 'm'));
  assert.deepEqual(duplicateYamlKeys(config), []);
});

test('leaves prefixed GitLab tokens unmarked', () => {
  for (const token of ['glpat-dummy', 'gldt-dummy', 'glcbt-dummy', 'glptt-dummy']) {
    const { home, result } = runScript(`https://oauth2:${token}@gitlab.example.com\n`);
    assert.equal(result.status, 0, result.stderr);

    const config = glabConfig(home);
    assert.match(config, new RegExp(`token: ${token}$`, 'm'));
    assert.doesNotMatch(config, /is_oauth2/, token);
  }
});

// A connected provider and a stored PAT for one host give two store lines. git answers with the
// first, and two entries would be a duplicate YAML key.
test('writes one glab entry per host, from the first (OAuth) line', () => {
  const { home, result } = runScript([
    `https://oauth2:${OAUTH_TOKEN}@gitlab.example.com`,
    'https://oauth2:glpat-dummy@gitlab.example.com',
    ''
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);

  const config = glabConfig(home);
  assert.deepEqual(duplicateYamlKeys(config), []);
  assert.equal(config.match(/^    gitlab\.example\.com:$/gm).length, 1);
  assert.match(config, new RegExp(`token: ${OAUTH_TOKEN}$`, 'm'));
  assert.doesNotMatch(config, /glpat-dummy/);
  assert.match(config, /is_oauth2: "true"/);
});

test('writes one gh entry per host, from the first line', () => {
  const { home, result } = runScript([
    'https://x-access-token:gho_first@github.com',
    'https://x-access-token:ghp_second@github.com',
    ''
  ].join('\n'));
  assert.equal(result.status, 0, result.stderr);

  const hosts = readIfExists(path.join(home, '.config', 'gh', 'hosts.yml'));
  assert.deepEqual(duplicateYamlKeys(hosts), []);
  assert.equal(hosts.match(/^github\.com:$/gm).length, 1);
  assert.match(hosts, /oauth_token: gho_first/);
  assert.doesNotMatch(hosts, /ghp_second/);
});

// A token refresh rewrites the store mid-session and runs the script again over the same HOME.
test('keeps is_oauth2 when a refreshed token is written', () => {
  const { home, result } = runScript(`https://oauth2:${OAUTH_TOKEN}@gitlab.example.com\n`);
  assert.equal(result.status, 0, result.stderr);

  fs.writeFileSync(path.join(home, '.git-credentials'), `https://oauth2:${REFRESHED_TOKEN}@gitlab.example.com\n`);
  const rerun = spawnSync(bashPath, [toBashPath(scriptPath)], {
    env: { ...process.env, HOME: toBashPath(home) },
    encoding: 'utf8'
  });
  assert.equal(rerun.status, 0, rerun.stderr);

  const config = glabConfig(home);
  assert.match(config, new RegExp(`token: ${REFRESHED_TOKEN}$`, 'm'));
  assert.doesNotMatch(config, new RegExp(OAUTH_TOKEN));
  assert.match(config, /is_oauth2: "true"/);
  assert.deepEqual(duplicateYamlKeys(config), []);
});
