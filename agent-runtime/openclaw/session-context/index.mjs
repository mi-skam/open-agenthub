export default function register(api) {
  api.on('before_prompt_build', () => {
    const context = process.env.AGENTHUB_OPENCLAW_SYSTEM_CONTEXT;
    if (!context) return;
    const appendSystemContext = JSON.parse(context);
    if (appendSystemContext) return { appendSystemContext };
  });
}
