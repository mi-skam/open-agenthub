// The real runtime owns transcript upload, failure sanitising and the terminal callback.
// Only the CLI arguments differ from the image to point a fresh home at the model stand-in.
const { createCommonServer } = require('../../agent-runtime/common/server');
const agent = process.argv[2];
const driver = require('../../agent-runtime/' + agent + '/driver');
const id = process.env.AGENTHUB_CLAUDE_SESSION_ID;
const args = process.argv[3] === 'fail' ? ['--invalid-proof-option'] : agent === 'claude'
  ? ['-p', 'Check the job', '--session-id', id] : ['exec', '--skip-git-repo-check', 'Check the job'];
createCommonServer({ driver: { ...driver, buildCommand: () => ({ cmd: agent, args }) } });
