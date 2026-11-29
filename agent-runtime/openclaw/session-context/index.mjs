import capabilities from '../../common/platform-capabilities.js';

export default function register(api) {
  api.on('before_prompt_build', () => {
    // Reading the current environment keeps a restored session from carrying an earlier prompt.
    const appendSystemContext = capabilities.sessionSystemPrompt();
    if (appendSystemContext) return { appendSystemContext };
  });
}
