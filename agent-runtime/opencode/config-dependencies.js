'use strict';

const fs = require('node:fs');
const path = require('node:path');

// OpenCode 1.18.35 runs its npm installer in both writable config roots, even with only
// the local policy plugin. Registry retries can hold up the next prompt. The plugin has
// no SDK dependency, so keep these installs offline without changing npm in the workspace.
function prepareConfigDirectories(home) {
  for (const dir of [path.join(home, '.config', 'opencode'), path.join(home, '.opencode')]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      fs.writeFileSync(path.join(dir, '.npmrc'), 'offline=true\n', { flag: 'wx', mode: 0o600 });
    } catch (error) {
      // A restored session may already have its own registry settings.
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

if (require.main === module) prepareConfigDirectories(process.env.HOME);
module.exports = { prepareConfigDirectories };
