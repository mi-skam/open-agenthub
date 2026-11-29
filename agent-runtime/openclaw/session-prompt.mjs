import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import capabilities from '../common/platform-capabilities.js';

const pluginId = 'agenthub-session-context';
const pluginPath = fileURLToPath(new URL('./session-context/index.mjs', import.meta.url));

const [configPath, agentDir] = process.argv.slice(2);
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const plugins = config.plugins ??= {};
const load = plugins.load ??= {};
const entries = plugins.entries ??= {};

// Use the image's plugin on every start so an older state archive cannot supply its code.
load.paths = [...new Set([pluginPath, ...(load.paths ?? [])])];
entries[pluginId] = { enabled: true, hooks: { allowPromptInjection: true } };
// An empty allowlist lets OpenClaw apply its normal defaults for all other plugins.
if (plugins.allow?.length) plugins.allow = [...new Set([...plugins.allow, pluginId])];
if (plugins.deny) plugins.deny = plugins.deny.filter(id => id !== pluginId);

fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });

// Older runtimes wrote the managed prompt here. A later gateway must not pick it up on resume.
fs.rmSync(path.join(agentDir, 'APPEND_SYSTEM.md'), { force: true });

// OpenClaw loads environment overrides from restored config. Even an empty context needs a
// nonempty transport value so that config cannot fill it in after the entrypoint starts the CLI.
process.stdout.write(JSON.stringify(capabilities.sessionSystemPrompt()));
