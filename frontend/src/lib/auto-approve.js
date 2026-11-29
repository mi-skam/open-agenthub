// The words every "turn auto approve on" path shows before it acts (#579): the composer's toggle
// and an approval's "Allow everything" ask the same question with the same root warning, so no
// path turns it on with less said than another.
export const AUTO_APPROVE_QUESTION = 'Auto approve every tool for the rest of this session?'

export function autoApproveWarning(runAsRoot) {
  return runAsRoot
    ? 'This container runs as root, so the agent may run any command as root, unattended.'
    : 'Recommended only for non-root containers.'
}
