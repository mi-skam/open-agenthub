# Login shells reset PATH after the entrypoint, including default Codex commands.
if [ "${AGENTHUB_COMMIT_TRAILER:-0}" = 1 ] && [ "$(command -v git)" = /usr/bin/git ]; then
  export PATH="/opt/session-agent/common/git-tools:$PATH"
fi
